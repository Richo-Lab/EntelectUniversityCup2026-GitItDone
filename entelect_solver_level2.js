'use strict';

const TOLL_TICK_EQUIV = 8;
const EARLY_GAME_TICKS = 1000;

const gameConfig = {
  total_ticks: 5000,
  prices: {
    wheat: { sell: 2, buy: 4 }, wood: { sell: 3, buy: 5 }, stone: { sell: 3, buy: 5 },
    clay: { sell: 4, buy: 6 }, fish: { sell: 4, buy: 6 }, sheep: { sell: 5, buy: 8 }
  },
  craftedGoods: {
    bread: { costs: { wheat: 3 } }, 'fish-n-chips': { costs: { fish: 2, wheat: 1 } },
    stew: { costs: { sheep: 1, fish: 1, wheat: 1 } }, 'wooden-crafts': { costs: { wood: 4 } },
    furniture: { costs: { wood: 3, sheep: 1 } }, 'stone-works': { costs: { stone: 5 } },
    'roof-tiles': { costs: { clay: 3, stone: 2 } }, 'wool-garments': { costs: { sheep: 3 } },
    pottery: { costs: { clay: 4, wood: 1 } }
  },
  components: {
    planks: { costs: { wood: 2 } }, thatch: { costs: { wheat: 2 } },
    'stone-blocks': { costs: { stone: 3 } }, mortar: { costs: { clay: 1, stone: 1 } },
    bricks: { costs: { clay: 2, mortar: 1 } }, rope: { costs: { sheep: 2 } },
    fencing: { costs: { wood: 2, rope: 1 } }, 'kiln-glass': { costs: { clay: 2, wood: 2 } },
    nets: { costs: { rope: 1, fencing: 1 } }
  },
  productionUpgrades: {
    farmhouse: { resource: 'sheep', costs: { planks: 3, thatch: 2 }, enteloot: 500, score: 1000 },
    'fertilised-fields': { resource: 'wheat', costs: { fencing: 2, thatch: 2 }, enteloot: 500, score: 1000 },
    woodlands: { resource: 'wood', costs: { fencing: 2, rope: 2 }, enteloot: 500, score: 1000 },
    quarry: { resource: 'stone', costs: { 'stone-blocks': 3, planks: 2 }, enteloot: 600, score: 1000 },
    pier: { resource: 'fish', costs: { planks: 4, nets: 2 }, enteloot: 600, score: 1000 },
    'pottery-house': { resource: 'clay', costs: { bricks: 4, planks: 2 }, enteloot: 700, score: 1000 }
  },
  civicUpgrades: {
    'rec-center': { costs: { planks: 4, bricks: 3, rope: 1 }, enteloot: 1200, ticks: 4, score: 3000, requires: 'anyProduction' },
    'fire-station': { costs: { bricks: 5, 'stone-blocks': 3, rope: 2 }, enteloot: 1800, ticks: 4, score: 4000, requires: '2_production' },
    school: { costs: { bricks: 6, planks: 3, 'kiln-glass': 2 }, enteloot: 2000, ticks: 5, score: 5000, requires: 'rec-center' },
    library: { costs: { bricks: 5, planks: 5, 'kiln-glass': 2 }, enteloot: 2500, ticks: 5, score: 6000, requires: 'school' }
  },
  buildTicks: 3, craftTicks: 2, affinityCraftTicks: 1, transactionTicks: 1
};

const CHEAP_PRODUCTION = ['farmhouse', 'fertilised-fields', 'woodlands', 'quarry', 'pier', 'pottery-house'];

function townHasCraftingAffinity(town) {
  if (!town) return false;
  if (town.affinity === 'crafting') return true;
  return Array.isArray(town.affinities) && town.affinities.includes('crafting');
}
function craftTicksFor(state, town) {
  return townHasCraftingAffinity(town) ? state.cfg.affinityCraftTicks : state.cfg.craftTicks;
}
function townProduces(town, resource) {
  return !!(town.produces && town.produces.includes(resource));
}
function spendEnteloot(state, amount) {
  if (amount <= 0) return true;
  if (state.enteloot < amount) return false;
  state.enteloot -= amount;
  return true;
}
function pathMetrics(state, fromId, toId) {
  if (fromId === toId) return { ticks: 0, toll: 0 };
  const info = state.paths.get(fromId);
  if (!info || !info.dist.has(toId)) return { ticks: Infinity, toll: Infinity };
  return { ticks: info.dist.get(toId), toll: info.toll.get(toId) || 0 };
}
function effectiveCost(ticks, toll) { return ticks + toll / TOLL_TICK_EQUIV; }

function buildGraph(cfg) {
  const adj = new Map();
  const addNode = (id) => { if (!adj.has(id)) adj.set(id, []); };
  (cfg.towns || []).forEach(t => addNode(t.id));
  (cfg.nodes || []).forEach(n => addNode(n.id));
  for (const e of (cfg.edges || [])) {
    addNode(e.from); addNode(e.to);
    const toll = e.toll || 0;
    adj.get(e.from).push({ to: e.to, weight: e.weight, toll });
    adj.get(e.to).push({ to: e.from, weight: e.weight, toll });
  }
  return adj;
}

function allPairsShortestPaths(cfg) {
  const adj = buildGraph(cfg);
  const table = new Map();
  for (const source of adj.keys()) {
    const dist = new Map([[source, 0]]);
    const toll = new Map([[source, 0]]);
    const prev = new Map();
    const queue = [[0, source]];
    const visited = new Set();
    while (queue.length) {
      queue.sort((a, b) => a[0] - b[0]);
      const [d, u] = queue.shift();
      if (visited.has(u)) continue;
      visited.add(u);
      const edges = adj.get(u) || [];
      for (const { to, weight, toll: t } of edges) {
        const nd = d + weight;
        const nt = (toll.get(u) || 0) + t;
        const better = !dist.has(to) || nd < dist.get(to) || (nd === dist.get(to) && nt < (toll.get(to) || Infinity));
        if (better) {
          dist.set(to, nd);
          toll.set(to, nt);
          prev.set(to, { from: u, to, ticks: weight, toll: t });
          queue.push([nd, to]);
        }
      }
    }
    table.set(source, { dist, toll, prev });
  }
  return table;
}

class GameState {
  constructor(cfg, paths) {
    this.cfg = cfg;
    this.paths = paths;
    this.tick = 0;
    this.location = cfg.starting_town || cfg.towns[0].id;
    this.inventory = {};
    this.enteloot = cfg.starting_enteloot || 0;
    this.score = 0;
    this.actions = [];
    this.townUpgrades = {};
    this.civicUnlocked = {};
    this.boostedResources = {};
    this.lastProdTick = {};
    for (const t of cfg.towns) {
      this.townUpgrades[t.id] = new Set();
      this.civicUnlocked[t.id] = new Set();
      this.boostedResources[t.id] = new Set();
      this.lastProdTick[t.id] = 0;
    }
  }
  remainingTicks() { return this.cfg.total_ticks - this.tick; }
  civicEntelootMult(townId) {
    let m = 1;
    if (this.civicUnlocked[townId].has('rec-center')) m += 0.20;
    if (this.civicUnlocked[townId].has('school')) m += 0.50;
    if (this.civicUnlocked[townId].has('library')) m += 0.50;
    return m;
  }
  applyProduction(fromTick, toTick) {
    if (toTick <= fromTick) return;
    for (const t of this.cfg.towns) {
      const eRate = Math.max(1, t.trickle.rate);
      const eCycles = Math.floor(toTick / eRate) - Math.floor(fromTick / eRate);
      if (eCycles > 0) {
        this.enteloot += Math.floor(eCycles * t.trickle.amount * this.civicEntelootMult(t.id));
      }
      const prod = t.production;
      if (!prod || !prod.resources) continue;
      const pRate = Math.max(1, prod.rate);
      const pCycles = Math.floor(toTick / pRate) - Math.floor(fromTick / pRate);
      if (pCycles <= 0) continue;
      for (const [res, amt] of Object.entries(prod.resources)) {
        const boosted = this.boostedResources[t.id].has(res) ? 2 : 1;
        this.add(res, pCycles * amt * boosted);
      }
    }
  }
  advanceTicks(n) {
    if (n <= 0) return;
    if (this.tick + n > this.cfg.total_ticks) n = this.cfg.total_ticks - this.tick;
    if (n <= 0) return;
    const from = this.tick;
    this.tick += n;
    this.applyProduction(from, this.tick);
  }
  add(item, qty) { this.inventory[item] = (this.inventory[item] || 0) + qty; }
  consume(costs, mult = 1) {
    for (const [item, amt] of Object.entries(costs)) {
      this.inventory[item] = (this.inventory[item] || 0) - amt * mult;
    }
  }
  hasCosts(costs, mult = 1) {
    for (const [item, amt] of Object.entries(costs)) {
      if ((this.inventory[item] || 0) < amt * mult) return false;
    }
    return true;
  }
  inventoryValue() {
    let v = 0;
    for (const [item, qty] of Object.entries(this.inventory)) {
      if (qty <= 0) continue;
      if (this.cfg.prices[item]) v += qty * this.cfg.prices[item].sell;
    }
    return v;
  }
  finalScore() {
    const spread = Object.values(this.townUpgrades).filter(s => s.size > 0).length;
    return Math.floor(this.enteloot + this.inventoryValue() + this.score * (12 + spread * 0.5) + spread * 600);
  }
}

function reconstructHops(state, fromId, toId) {
  const info = state.paths.get(fromId);
  if (!info || !info.prev) return null;
  const hops = [];
  let cur = toId;
  const guard = new Set();
  while (cur !== fromId) {
    if (guard.has(cur)) return null;
    guard.add(cur);
    const step = info.prev.get(cur);
    if (!step) return null;
    hops.push(step);
    cur = step.from;
  }
  hops.reverse();
  return hops;
}

function travelTo(state, targetId) {
  if (state.location === targetId) return true;
  const { ticks, toll } = pathMetrics(state, state.location, targetId);
  if (ticks === Infinity || ticks > state.remainingTicks() || state.enteloot < toll) return false;
  const hops = reconstructHops(state, state.location, targetId);
  if (!hops || !hops.length) return false;
  for (const hop of hops) {
    if (hop.ticks > state.remainingTicks() || state.enteloot < hop.toll) return false;
    state.advanceTicks(hop.ticks);
    if (!spendEnteloot(state, hop.toll)) return false;
    state.location = hop.to;
    state.actions.push({ type: 'travel', destination: hop.to });
  }
  return state.location === targetId;
}

function yieldPerGather(state, node) {
  const info = state.cfg.nodeTypes[node.type];
  return node.yield || (info && (info.yieldPerAction != null ? info.yieldPerAction : info.yieldPer2Ticks)) || 1;
}
function gatherTicksPerAction(state, nodeType) {
  const info = state.cfg.nodeTypes && state.cfg.nodeTypes[nodeType];
  return (info && info.gatherTime) != null ? info.gatherTime : 2;
}

function doGather(state, node, gathers) {
  if (gathers <= 0) return true;
  const perAction = gatherTicksPerAction(state, node.type);
  const ticks = gathers * perAction;
  if (ticks > state.remainingTicks()) return false;
  const resource = node.resource || state.cfg.nodeTypes[node.type].resource;
  state.advanceTicks(ticks);
  state.add(resource, gathers * yieldPerGather(state, node));
  for (let i = 0; i < gathers; i++) state.actions.push({ type: 'gather' });
  return true;
}

function nearestByDist(state, ids) {
  let best = null, bestScore = Infinity;
  for (const id of ids) {
    const { ticks, toll } = pathMetrics(state, state.location, id);
    if (ticks === Infinity || state.enteloot < toll) continue;
    const score = effectiveCost(ticks, toll);
    if (score < bestScore) { bestScore = score; best = id; }
  }
  return best;
}

function nearestAffinityTown(state) {
  const affinity = state.cfg.towns.filter(townHasCraftingAffinity);
  const pool = affinity.length ? affinity : state.cfg.towns;
  const id = nearestByDist(state, pool.map(t => t.id));
  return state.cfg.towns.find(t => t.id === id) || pool[0] || null;
}

function craftTownFor(state, preferredTownId) {
  const preferred = preferredTownId && state.cfg.towns.find(t => t.id === preferredTownId);
  if (townHasCraftingAffinity(preferred)) return preferred;
  return nearestAffinityTown(state);
}

function ensureItem(state, itemName, targetQty, preferredTownId) {
  const cfg = state.cfg;
  if ((state.inventory[itemName] || 0) >= targetQty) return true;
  const deficit = targetQty - (state.inventory[itemName] || 0);
  if (deficit <= 0) return true;

  if (cfg.prices[itemName]) {
    let bestOption = null, bestScore = Infinity;
    const buyPrice = cfg.prices[itemName].buy;
    const matchingNodes = (cfg.nodes || []).filter(n =>
      n.resource === itemName || (cfg.nodeTypes[n.type] && cfg.nodeTypes[n.type].resource === itemName)
    );
    for (const node of matchingNodes) {
      const { ticks: dist, toll } = pathMetrics(state, state.location, node.id);
      if (dist === Infinity || state.enteloot < toll) continue;
      const yld = yieldPerGather(state, node);
      const perAction = gatherTicksPerAction(state, node.type);
      const gathers = Math.ceil(deficit / yld);
      const totalTicks = dist + gathers * perAction;
      const score = effectiveCost(totalTicks, toll);
      if (score < bestScore && totalTicks <= state.remainingTicks()) {
        bestScore = score;
        bestOption = { type: 'gather', target: node.id, node, dist, gathers };
      }
    }
    if (buyPrice != null) {
      const buyCost = deficit * buyPrice;
      for (const town of cfg.towns.filter(t => townProduces(t, itemName))) {
        const { ticks: dist, toll } = pathMetrics(state, state.location, town.id);
        if (dist === Infinity) continue;
        const totalTicks = dist + cfg.transactionTicks;
        const score = effectiveCost(totalTicks, toll) + buyCost / 12;
        if (score < bestScore && totalTicks <= state.remainingTicks() && state.enteloot >= toll + buyCost) {
          bestScore = score;
          bestOption = { type: 'buy', target: town.id, dist, cost: buyCost, qty: deficit };
        }
      }
    }
    if (!bestOption) return false;
    if (bestOption.dist > 0 && !travelTo(state, bestOption.target)) return false;
    if (bestOption.type === 'gather') return doGather(state, bestOption.node, bestOption.gathers);
    if (!spendEnteloot(state, bestOption.cost)) return false;
    state.advanceTicks(cfg.transactionTicks);
    state.add(itemName, bestOption.qty);
    state.actions.push({ type: 'buy', item: itemName, quantity: bestOption.qty });
    return true;
  }

  const recipe = cfg.craftedGoods[itemName] || cfg.components[itemName];
  if (!recipe) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if (!ensureItem(state, ing, (state.inventory[ing] || 0) + amt * deficit, preferredTownId)) return false;
  }
  const craftTown = craftTownFor(state, preferredTownId);
  if (!craftTown || !travelTo(state, craftTown.id)) return false;
  const perTicks = craftTicksFor(state, craftTown);
  if (perTicks * deficit > state.remainingTicks()) return false;
  if (!state.hasCosts(recipe.costs, deficit)) return false;
  state.advanceTicks(perTicks * deficit);
  state.consume(recipe.costs, deficit);
  state.add(itemName, deficit);
  state.actions.push({ type: 'craft', item: itemName, quantity: deficit });
  return true;
}

function civicRequirementMet(state, town, up) {
  if (!up.requires) return true;
  if (up.requires === 'anyProduction') return state.townUpgrades[town.id].size > 0;
  if (up.requires === '2_production') return state.townUpgrades[town.id].size >= 2;
  return state.civicUnlocked[town.id].has(up.requires);
}

function buildProductionUpgrade(state, town, name) {
  const up = state.cfg.productionUpgrades[name];
  if (!up || state.townUpgrades[town.id].has(name)) return false;
  if (state.enteloot < up.enteloot) return false;
  for (const [ing, amt] of Object.entries(up.costs)) {
    if (!ensureItem(state, ing, amt, town.id)) return false;
  }
  if (!travelTo(state, town.id) || state.cfg.buildTicks > state.remainingTicks()) return false;
  if (state.enteloot < up.enteloot || !state.hasCosts(up.costs, 1)) return false;
  state.advanceTicks(state.cfg.buildTicks);
  state.consume(up.costs, 1);
  if (!spendEnteloot(state, up.enteloot)) return false;
  state.score += up.score;
  state.townUpgrades[town.id].add(name);
  state.boostedResources[town.id].add(up.resource);
  state.actions.push({ type: 'build', upgrade: name });
  return true;
}

function buildCivicUpgrade(state, town, name) {
  const up = state.cfg.civicUpgrades[name];
  if (!up || state.civicUnlocked[town.id].has(name)) return false;
  if (!civicRequirementMet(state, town, up) || state.enteloot < up.enteloot) return false;
  for (const [ing, amt] of Object.entries(up.costs)) {
    if (!ensureItem(state, ing, amt, town.id)) return false;
  }
  if (!travelTo(state, town.id) || up.ticks > state.remainingTicks()) return false;
  if (state.enteloot < up.enteloot || !state.hasCosts(up.costs, 1)) return false;
  state.advanceTicks(up.ticks);
  state.consume(up.costs, 1);
  if (!spendEnteloot(state, up.enteloot)) return false;
  state.score += up.score;
  state.civicUnlocked[town.id].add(name);
  state.actions.push({ type: 'build', upgrade: name });
  return true;
}

function bestSellTown(state, item) {
  const cfg = state.cfg;
  const isRaw = cfg.prices[item] !== undefined;
  let best = null, bestScore = -Infinity;
  for (const town of cfg.towns) {
    const price = isRaw ? cfg.prices[item].sell : (town.itemRates ? town.itemRates[item] : 0);
    if (!price) continue;
    const { ticks, toll } = pathMetrics(state, state.location, town.id);
    if (ticks === Infinity || ticks + cfg.transactionTicks > state.remainingTicks() || state.enteloot < toll) continue;
    const score = price / Math.max(1, effectiveCost(ticks + cfg.transactionTicks, toll));
    if (score > bestScore) bestScore = score, best = { town, price, ticks, toll };
  }
  return best;
}

function sellItem(state, item, qty) {
  const available = Math.floor(state.inventory[item] || 0);
  qty = Math.min(qty, available);
  if (qty <= 0) return false;
  const dest = bestSellTown(state, item);
  if (!dest) return false;
  if (dest.ticks > 0 && !travelTo(state, dest.town.id)) return false;
  if (state.cfg.transactionTicks > state.remainingTicks()) return false;
  const have = Math.floor(state.inventory[item] || 0);
  qty = Math.min(qty, have);
  if (qty <= 0) return false;
  state.advanceTicks(state.cfg.transactionTicks);
  state.enteloot += qty * dest.price;
  state.inventory[item] -= qty;
  state.actions.push({ type: 'sell', item, quantity: qty });
  return true;
}

function liquidate(state) {
  const entries = Object.entries(state.inventory).filter(([, q]) => q > 0);
  entries.sort((a, b) => {
    const va = (state.cfg.prices[a[0]] && state.cfg.prices[a[0]].sell) || 40;
    const vb = (state.cfg.prices[b[0]] && state.cfg.prices[b[0]].sell) || 40;
    return (b[1] * vb) - (a[1] * va);
  });
  for (const [item] of entries) {
    if (state.remainingTicks() <= 2) break;
    const qty = Math.floor(state.inventory[item] || 0);
    if (qty > 0) sellItem(state, item, qty);
  }
}

function matchingUpgradeNames(town, cfg) {
  return CHEAP_PRODUCTION.filter(name => {
    const up = cfg.productionUpgrades[name];
    return up && townProduces(town, up.resource);
  });
}

function productionPayback(town, name, cfg, remainingTicks) {
  const up = cfg.productionUpgrades[name];
  if (!up || !town.production || !town.production.resources[up.resource]) return -1;
  const amt = town.production.resources[up.resource];
  const cycles = Math.floor(remainingTicks / Math.max(1, town.production.rate));
  const extra = cycles * amt * (cfg.prices[up.resource] ? cfg.prices[up.resource].sell : 4);
  return extra - up.enteloot + up.score;
}

function townsByPayback(state) {
  return [...state.cfg.towns].sort((a, b) => {
    const ua = matchingUpgradeNames(a, state.cfg)[0];
    const ub = matchingUpgradeNames(b, state.cfg)[0];
    const pa = ua ? productionPayback(a, ua, state.cfg, state.remainingTicks()) : -1;
    const pb = ub ? productionPayback(b, ub, state.cfg, state.remainingTicks()) : -1;
    return pb - pa;
  });
}

function townsByEntelootDensity(state) {
  return [...state.cfg.towns].sort((a, b) => (b.trickle.amount / b.trickle.rate) - (a.trickle.amount / a.trickle.rate));
}

function potteryLoop(state, maxCycles = 4) {
  const sellCandidates = state.cfg.towns
    .filter(t => t.itemRates && t.itemRates.pottery)
    .sort((a, b) => (b.itemRates.pottery || 0) - (a.itemRates.pottery || 0));
  const affinitySellers = sellCandidates.filter(townHasCraftingAffinity);
  const sellTown = affinitySellers[0] || sellCandidates[0] || nearestAffinityTown(state);
  if (!sellTown) return;
  for (let c = 0; c < maxCycles; c++) {
    if (state.remainingTicks() < 40) break;
    if (!ensureItem(state, 'clay', (state.inventory.clay || 0) + 24, sellTown.id)) break;
    if (!ensureItem(state, 'wood', (state.inventory.wood || 0) + 6, sellTown.id)) break;
    if (!travelTo(state, sellTown.id)) break;
    const batch = Math.min(6, Math.floor((state.inventory.clay || 0) / 4), Math.floor((state.inventory.wood || 0) / 1));
    if (batch <= 0) break;
    const per = craftTicksFor(state, sellTown);
    if (per * batch > state.remainingTicks()) break;
    state.advanceTicks(per * batch);
    state.consume({ clay: 4, wood: 1 }, batch);
    state.add('pottery', batch);
    state.actions.push({ type: 'craft', item: 'pottery', quantity: batch });
    sellItem(state, 'pottery', batch);
  }
}

function clayDump(state) {
  const clayNodes = (state.cfg.nodes || []).filter(n => n.resource === 'clay');
  clayNodes.sort((a, b) => yieldPerGather(state, b) - yieldPerGather(state, a));
  const node = clayNodes[0];
  if (!node || state.remainingTicks() < 20) return;
  if (!travelTo(state, node.id)) return;
  const gathers = Math.min(20, Math.floor(state.remainingTicks() / 4));
  if (gathers < 4) return;
  doGather(state, node, gathers);
  sellItem(state, 'clay', Math.floor(state.inventory.clay || 0));
}

function earnUntil(state, target, tickCap = Infinity) {
  let guard = 0;
  while (state.enteloot < target && state.tick < tickCap && state.remainingTicks() > 30 && guard < 12) {
    const before = state.enteloot;
    potteryLoop(state, 2);
    if (state.enteloot < target) clayDump(state);
    if (state.enteloot <= before) guard++;
    else guard = 0;
  }
}

function firstUpgradeFor(town, cfg) {
  const names = matchingUpgradeNames(town, cfg);
  return names[0] || null;
}

function infrastructureRush(state) {
  const ordered = townsByPayback(state);

  // Pass 1 — one matching production upgrade in EVERY town (spread multiplier).
  // Force this during the first 1000 ticks so doubled trickle compounds.
  for (const town of ordered) {
    if (state.townUpgrades[town.id].size > 0) continue;
    const name = firstUpgradeFor(town, state.cfg);
    if (!name) continue;
    const up = state.cfg.productionUpgrades[name];
    if (state.tick < EARLY_GAME_TICKS) {
      earnUntil(state, up.enteloot + 50, EARLY_GAME_TICKS);
    } else {
      earnUntil(state, up.enteloot + 80, state.cfg.total_ticks);
    }
    buildProductionUpgrade(state, town, name);
  }

  // Catch any town that still has no production (retry once).
  for (const town of ordered) {
    if (state.townUpgrades[town.id].size > 0) continue;
    const name = firstUpgradeFor(town, state.cfg);
    if (!name) continue;
    earnUntil(state, state.cfg.productionUpgrades[name].enteloot + 80);
    buildProductionUpgrade(state, town, name);
  }

  // Pass 2 — second matching production upgrades, round-robin (no civic yet).
  for (const town of ordered) {
    if (state.remainingTicks() < 80) break;
    const names = matchingUpgradeNames(town, state.cfg);
    for (const name of names) {
      if (state.townUpgrades[town.id].has(name)) continue;
      const up = state.cfg.productionUpgrades[name];
      earnUntil(state, up.enteloot + 100);
      buildProductionUpgrade(state, town, name);
      break;
    }
  }

  // Pass 3 — civic chains on high-enteloot hubs after spread is locked in.
  const civicOrder = ['rec-center', 'fire-station', 'school', 'library'];
  const hubs = townsByEntelootDensity(state);
  for (const name of civicOrder) {
    for (const town of hubs) {
      if (state.remainingTicks() < 80) break;
      const up = state.cfg.civicUpgrades[name];
      if (!civicRequirementMet(state, town, up)) continue;
      earnUntil(state, up.enteloot + 200);
      buildCivicUpgrade(state, town, name);
    }
  }
}

function greedyRollout(state) {
  const hubs = townsByEntelootDensity(state);
  for (let pass = 0; pass < 4; pass++) {
    if (state.remainingTicks() < 80) break;
    potteryLoop(state, 3);
    for (const town of hubs) {
      for (const name of ['rec-center', 'fire-station', 'school', 'library']) {
        const up = state.cfg.civicUpgrades[name];
        if (!civicRequirementMet(state, town, up)) continue;
        if (state.enteloot < up.enteloot + 50) earnUntil(state, up.enteloot + 50);
        if (state.enteloot >= up.enteloot) buildCivicUpgrade(state, town, name);
      }
      const names = matchingUpgradeNames(town, state.cfg);
      for (const name of names) {
        if (!state.townUpgrades[town.id].has(name) && state.enteloot >= state.cfg.productionUpgrades[name].enteloot) {
          buildProductionUpgrade(state, town, name);
        }
      }
    }
  }
  while (state.remainingTicks() > 50) {
    const before = state.tick;
    potteryLoop(state, 3);
    if (state.tick === before) {
      clayDump(state);
      if (state.tick === before) break;
    }
  }
}

function solve(cfg = gameConfig) {
  const cloned = JSON.parse(JSON.stringify(cfg));
  const state = new GameState(cloned, allPairsShortestPaths(cloned));
  infrastructureRush(state);
  greedyRollout(state);
  liquidate(state);
  return state;
}

module.exports = { solve, gameConfig, GameState, allPairsShortestPaths };
