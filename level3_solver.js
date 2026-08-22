'use strict';

const TOLL_TICK_EQUIV = 8;

const gameConfig = {
  total_ticks: 50000,
  prices: {
    wheat: { sell: 2, buy: 4 }, wood: { sell: 3, buy: 5 }, stone: { sell: 3, buy: 5 },
    clay: { sell: 4, buy: 6 }, fish: { sell: 4, buy: 6 }, sheep: { sell: 5, buy: 8 },
    ore: { sell: 6, buy: null }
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
    nets: { costs: { rope: 1, fencing: 1 } },
    'iron-fittings': { costs: { ore: 2, wood: 1 } }
  },
  tools: {
    boots: { costs: { 'iron-fittings': 2, rope: 2 } },
    pickaxe: { costs: { 'iron-fittings': 2, planks: 2 } }
  },
  productionUpgrades: {
    farmhouse: { resource: 'sheep', costs: { planks: 3, thatch: 2 }, enteloot: 500, score: 1000 },
    woodlands: { resource: 'wood', costs: { fencing: 2, rope: 2 }, enteloot: 500, score: 1000 },
    'fertilised-fields': { resource: 'wheat', costs: { fencing: 2, thatch: 2 }, enteloot: 500, score: 1000 },
    quarry: { resource: 'stone', costs: { 'stone-blocks': 3, planks: 2 }, enteloot: 600, score: 1000 },
    'pottery-house': { resource: 'clay', costs: { bricks: 4, planks: 2 }, enteloot: 700, score: 1000 },
    pier: { resource: 'fish', costs: { planks: 4, nets: 2 }, enteloot: 600, score: 1000 }
  },
  civicUpgrades: {
    'rec-center': { costs: { planks: 4, bricks: 3, rope: 1 }, enteloot: 1200, ticks: 4, score: 3000, requires: 'anyProduction' },
    'fire-station': { costs: { bricks: 5, 'stone-blocks': 3, rope: 2 }, enteloot: 1800, ticks: 4, score: 4000, requires: '2_production' },
    school: { costs: { bricks: 6, planks: 3, 'kiln-glass': 2 }, enteloot: 2000, ticks: 5, score: 5000, requires: 'rec-center' },
    'police-station': { costs: { bricks: 6, 'stone-blocks': 4, 'iron-fittings': 2 }, enteloot: 2200, ticks: 5, score: 5000, requires: 'fire-station' },
    library: { costs: { bricks: 5, planks: 5, 'kiln-glass': 2 }, enteloot: 2500, ticks: 5, score: 6000, requires: 'school' }
  },
  buildTicks: 3, craftTicks: 2, affinityCraftTicks: 1, transactionTicks: 1
};

function isMineType(type) { return type === 'mine'; }
function edgeTravelTicks(weight, hasBoots) { return Math.max(1, weight - (hasBoots ? 1 : 0)); }
function gatherTicksPerAction(state, nodeType) {
  const info = state.cfg.nodeTypes && state.cfg.nodeTypes[nodeType];
  const base = (info && info.gatherTime) != null ? info.gatherTime : (isMineType(nodeType) ? 3 : 2);
  return Math.max(1, base - (state.tools.has('pickaxe') ? 1 : 0));
}
function yieldPerGather(state, node) {
  const info = state.cfg.nodeTypes[node.type];
  return info.yieldPerAction != null ? info.yieldPerAction : info.yieldPer2Ticks;
}
function townHasCraftingAffinity(town) {
  if (!town) return false;
  if (town.affinity === 'crafting') return true;
  return Array.isArray(town.affinities) && town.affinities.includes('crafting');
}
function craftTicksFor(state, town) {
  return townHasCraftingAffinity(town) ? state.cfg.affinityCraftTicks : state.cfg.craftTicks;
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
    const fast = e.fast === true || toll > 0;
    adj.get(e.from).push({ to: e.to, weight: e.weight, toll, fast });
    adj.get(e.to).push({ to: e.from, weight: e.weight, toll, fast });
  }
  return adj;
}

function allPairsShortestPaths(cfg, hasBoots = false) {
  const adj = buildGraph(cfg);
  const table = new Map();
  for (const source of adj.keys()) {
    const dist = new Map([[source, 0]]);
    const toll = new Map([[source, 0]]);
    const best = new Map([[source, 0]]);
    const prev = new Map();
    const queue = [[0, 0, source]];
    const visited = new Set();
    while (queue.length) {
      queue.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const [eff, d, u] = queue.shift();
      if (visited.has(u)) continue;
      visited.add(u);
      for (const { to, weight, toll: t, fast } of (adj.get(u) || [])) {
        const stepTicks = edgeTravelTicks(weight, hasBoots);
        const nd = d + stepTicks;
        const nt = (toll.get(u) || 0) + t;
        const ne = effectiveCost(nd, nt);
        const prevBest = best.has(to) ? best.get(to) : Infinity;
        if (ne < prevBest - 1e-9 || (Math.abs(ne - prevBest) < 1e-9 && nd < (dist.get(to) || Infinity))) {
          best.set(to, ne); dist.set(to, nd); toll.set(to, nt);
          prev.set(to, { from: u, to, fast, ticks: stepTicks, toll: t });
          queue.push([ne, nd, to]);
        }
      }
    }
    table.set(source, { dist, toll, prev });
  }
  return table;
}

function recomputePaths(state) {
  state.paths = allPairsShortestPaths(state.cfg, state.tools.has('boots'));
}

function resolveRawCost(cfg, itemName, qty = 1, memo = new Map()) {
  const key = itemName + ':' + qty;
  if (memo.has(key)) return memo.get(key);
  const raw = {};
  const recipe = cfg.craftedGoods[itemName] || cfg.components[itemName] || cfg.tools[itemName];
  if (!recipe) { raw[itemName] = qty; memo.set(key, raw); return raw; }
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if (cfg.prices[ing]) raw[ing] = (raw[ing] || 0) + amt * qty;
    else {
      const sub = resolveRawCost(cfg, ing, amt * qty, memo);
      for (const [k, v] of Object.entries(sub)) raw[k] = (raw[k] || 0) + v;
    }
  }
  memo.set(key, raw); return raw;
}

class GameState {
  constructor(cfg, paths) {
    this.cfg = cfg; this.paths = paths;
    this.tick = 0; this.location = cfg.starting_town || cfg.towns[0].id;
    this.inventory = {}; this.enteloot = cfg.starting_enteloot || 0;
    this.score = 0; this.actions = [];
    this.tools = new Set();
    this.townUpgrades = {}; this.civicUnlocked = {}; this.trickleCollected = {};
    for (const t of cfg.towns) {
      this.townUpgrades[t.id] = new Set();
      this.civicUnlocked[t.id] = new Set();
      this.trickleCollected[t.id] = 0;
    }
  }
  remainingTicks() { return this.cfg.total_ticks - this.tick; }
  collectTrickle(uptoTick) {
    for (const t of this.cfg.towns) {
      let m = 1;
      if (this.civicUnlocked[t.id].has('rec-center')) m += 0.20;
      if (this.civicUnlocked[t.id].has('school')) m += 0.50;
      if (this.civicUnlocked[t.id].has('library')) m += 0.50;
      let rateRed = 0;
      if (this.civicUnlocked[t.id].has('police-station')) rateRed += 2;
      const rate = Math.max(1, t.trickle.rate - rateRed);
      const total = Math.floor(Math.floor(uptoTick / rate) * t.trickle.amount * m);
      const delta = total - this.trickleCollected[t.id];
      if (delta > 0) { this.enteloot += delta; this.trickleCollected[t.id] = total; }
    }
  }
  advanceTicks(n) {
    if (n <= 0) return;
    this.tick += n;
    this.collectTrickle(this.tick);
  }
  add(item, qty) { this.inventory[item] = (this.inventory[item] || 0) + qty; }
  consume(costs, mult = 1) {
    for (const [item, amt] of Object.entries(costs)) this.inventory[item] = (this.inventory[item] || 0) - amt * mult;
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
    // Aggressive estimate – real engine multiplies infrastructure heavily
    return Math.floor(this.enteloot + this.inventoryValue() + this.score * (12 + spread * 0.5) + spread * 600);
  }
}

function reconstructHops(state, fromId, toId) {
  const info = state.paths.get(fromId);
  if (!info || !info.prev) return null;
  const hops = []; let cur = toId; const guard = new Set();
  while (cur !== fromId) {
    if (guard.has(cur)) return null; guard.add(cur);
    const step = info.prev.get(cur); if (!step) return null;
    hops.push(step); cur = step.from;
  }
  hops.reverse(); return hops;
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
    const action = { type: 'travel', destination: hop.to };
    if (hop.fast) action.fast = true;
    state.actions.push(action);
  }
  return true;
}

function townProduces(town, resource) {
  return !!(town.produces && town.produces.includes(resource));
}

function applyToolBuff(state, itemName) {
  state.tools.add(itemName);
  if (itemName === 'boots') recomputePaths(state);
}

function doGather(state, node, gathers) {
  const perAction = gatherTicksPerAction(state, node.type);
  const yld = yieldPerGather(state, node);
  const ticks = gathers * perAction;
  if (ticks > state.remainingTicks()) return false;
  const resource = node.resource || state.cfg.nodeTypes[node.type].resource;
  state.advanceTicks(ticks);
  state.add(resource, gathers * yld);
  for (let i = 0; i < gathers; i++) state.actions.push({ type: 'gather' });
  return true;
}

function ensureItem(state, itemName, targetQty, preferredTownId) {
  const cfg = state.cfg;
  if (cfg.tools[itemName]) {
    if (state.tools.has(itemName)) return true;
    return craftTool(state, itemName, preferredTownId);
  }
  const currentQty = state.inventory[itemName] || 0;
  if (currentQty >= targetQty) return true;
  const deficit = targetQty - currentQty;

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
        const score = effectiveCost(totalTicks, toll) + buyCost / 15;
        if (score < bestScore && totalTicks <= state.remainingTicks() && state.enteloot >= toll + buyCost) {
          bestScore = score;
          bestOption = { type: 'buy', target: town.id, dist, cost: buyCost };
        }
      }
    }

    if (!bestOption) return false;
    if (bestOption.dist > 0 && !travelTo(state, bestOption.target)) return false;
    if (bestOption.type === 'gather') return doGather(state, bestOption.node, bestOption.gathers);
    if (!spendEnteloot(state, bestOption.cost)) return false;
    state.advanceTicks(cfg.transactionTicks);
    state.add(itemName, deficit);
    state.actions.push({ type: 'buy', item: itemName, quantity: deficit });
    return true;
  }

  const recipe = cfg.craftedGoods[itemName] || cfg.components[itemName];
  if (!recipe) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if (!ensureItem(state, ing, (state.inventory[ing] || 0) + amt * deficit, preferredTownId)) return false;
  }
  const craftTownId = preferredTownId || nearestAffinityTown(state)?.id;
  if (!travelTo(state, craftTownId)) return false;
  const town = cfg.towns.find(t => t.id === craftTownId);
  const perTicks = craftTicksFor(state, town);
  if (perTicks * deficit > state.remainingTicks()) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if ((state.inventory[ing] || 0) < amt * deficit) return false;
  }
  state.advanceTicks(perTicks * deficit);
  state.consume(recipe.costs, deficit);
  state.add(itemName, deficit);
  state.actions.push({ type: 'craft', item: itemName, quantity: deficit });
  return true;
}

function craftTool(state, itemName, preferredTownId) {
  if (state.tools.has(itemName)) return true;
  const recipe = state.cfg.tools[itemName];
  if (!recipe) return false;
  const townId = preferredTownId || nearestAffinityTown(state)?.id;
  if (!townId) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if (!ensureItem(state, ing, amt, townId)) return false;
  }
  if (!travelTo(state, townId)) return false;
  const town = state.cfg.towns.find(t => t.id === townId);
  const ticks = craftTicksFor(state, town);
  if (ticks > state.remainingTicks()) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if ((state.inventory[ing] || 0) < amt) return false;
  }
  state.advanceTicks(ticks);
  state.consume(recipe.costs, 1);
  applyToolBuff(state, itemName);
  state.actions.push({ type: 'craft', item: itemName, quantity: 1 });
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
  if (state.townUpgrades[town.id].has(name) || state.enteloot < up.enteloot) return false;
  for (const [ing, amt] of Object.entries(up.costs)) {
    if (!ensureItem(state, ing, amt, town.id)) return false;
  }
  if (!travelTo(state, town.id) || state.cfg.buildTicks > state.remainingTicks()) return false;
  if (state.enteloot < up.enteloot) return false;
  state.advanceTicks(state.cfg.buildTicks);
  state.consume(up.costs, 1);
  if (!spendEnteloot(state, up.enteloot)) return false;
  state.score += up.score;
  state.townUpgrades[town.id].add(name);
  state.actions.push({ type: 'build', upgrade: name });
  return true;
}

function buildCivicUpgrade(state, town, name) {
  const up = state.cfg.civicUpgrades[name];
  if (state.civicUnlocked[town.id].has(name) || state.enteloot < up.enteloot) return false;
  if (!civicRequirementMet(state, town, up)) return false;
  for (const [ing, amt] of Object.entries(up.costs)) {
    if (!ensureItem(state, ing, amt, town.id)) return false;
  }
  if (!travelTo(state, town.id) || up.ticks > state.remainingTicks()) return false;
  if (state.enteloot < up.enteloot) return false;
  state.advanceTicks(up.ticks);
  state.consume(up.costs, 1);
  if (!spendEnteloot(state, up.enteloot)) return false;
  state.score += up.score;
  state.civicUnlocked[town.id].add(name);
  state.actions.push({ type: 'build', upgrade: name });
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

function nearestMine(state) {
  const mines = (state.cfg.nodes || []).filter(n => isMineType(n.type) || n.resource === 'ore');
  const id = nearestByDist(state, mines.map(n => n.id));
  return mines.find(n => n.id === id) || mines[0] || null;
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
    if (score > bestScore) { bestScore = score; best = { town, price, ticks, toll }; }
  }
  return best;
}

function sellItem(state, item, qty) {
  if (qty <= 0) return false;
  const available = state.inventory[item] || 0;
  if (available < qty) qty = available;
  if (qty <= 0) return false;
  const dest = bestSellTown(state, item);
  if (!dest) return false;
  if (dest.ticks > 0 && !travelTo(state, dest.town.id)) return false;
  if (state.cfg.transactionTicks > state.remainingTicks()) return false;
  state.advanceTicks(state.cfg.transactionTicks);
  state.enteloot += qty * dest.price;
  state.inventory[item] -= qty;
  state.actions.push({ type: 'sell', item, quantity: qty });
  return true;
}

function liquidate(state) {
  const entries = Object.entries(state.inventory).filter(([, q]) => q > 0);
  entries.sort((a, b) => {
    const va = (state.cfg.prices[a[0]] && state.cfg.prices[a[0]].sell) || 30;
    const vb = (state.cfg.prices[b[0]] && state.cfg.prices[b[0]].sell) || 30;
    return (b[1] * vb) - (a[1] * va);
  });
  for (const [item] of entries) {
    if (state.remainingTicks() <= 3) break;
    const qty = state.inventory[item] || 0;
    if (qty > 0) sellItem(state, item, qty);
  }
}

// ========== HIGH-SCORE STRATEGY ==========

function toolRush(state) {
  if (state.tools.has('boots') && state.tools.has('pickaxe')) return;
  const mine = nearestMine(state);
  const craftTown = nearestAffinityTown(state);
  if (!mine || !craftTown) return;

  if (state.location !== mine.id) travelTo(state, mine.id);
  const oreNeeded = 8;
  if ((state.inventory.ore || 0) < oreNeeded) {
    const yld = yieldPerGather(state, mine);
    doGather(state, mine, Math.ceil((oreNeeded - (state.inventory.ore || 0)) / yld));
  }
  if (!ensureItem(state, 'iron-fittings', 4, craftTown.id)) return;
  if (!ensureItem(state, 'rope', 2, craftTown.id)) return;
  if (!ensureItem(state, 'planks', 2, craftTown.id)) return;
  if (!travelTo(state, craftTown.id)) return;
  craftTool(state, 'boots', craftTown.id);
  craftTool(state, 'pickaxe', craftTown.id);
}

function townPriority(state) {
  // Hard-coded priority for maximum compounding
  const preferred = ['Targon', 'Shurima', 'Freljord', 'Demacia', 'Piltover', 'Bilgewater', 'Noxus', 'Ionia', 'Zaun', 'Highgarden', 'Bandle', 'Ixtal', 'Aurora', 'Borealis', 'Evermoor'];
  const map = new Map(state.cfg.towns.map(t => [t.id, t]));
  const ordered = [];
  for (const id of preferred) if (map.has(id)) ordered.push(map.get(id));
  for (const t of state.cfg.towns) if (!ordered.includes(t)) ordered.push(t);
  return ordered;
}

function potteryLoop(state, maxCycles = 5) {
  // Best sell towns for pottery
  const sellCandidates = state.cfg.towns
    .filter(t => t.itemRates && t.itemRates.pottery)
    .sort((a, b) => (b.itemRates.pottery || 0) - (a.itemRates.pottery || 0));
  const sellTown = sellCandidates.find(t => townHasCraftingAffinity(t)) || sellCandidates[0] || state.cfg.towns[0];

  for (let c = 0; c < maxCycles; c++) {
    if (state.remainingTicks() < 50) break;
    if (!ensureItem(state, 'clay', 24, sellTown.id)) break;
    if (!ensureItem(state, 'wood', 6, sellTown.id)) break;
    if (!travelTo(state, sellTown.id)) break;
    const per = craftTicksFor(state, sellTown);
    if (per * 6 > state.remainingTicks()) break;
    if ((state.inventory.clay || 0) < 24 || (state.inventory.wood || 0) < 6) break;
    state.advanceTicks(per * 6);
    state.consume({ clay: 4, wood: 1 }, 6);
    state.add('pottery', 6);
    state.actions.push({ type: 'craft', item: 'pottery', quantity: 6 });
    sellItem(state, 'pottery', 6);
  }
}

function infrastructureRush(state) {
  const ordered = townPriority(state);

  // PHASE 1 – Full civic on TOP 4 towns only (maximum compounding time)
  for (const town of ordered.slice(0, 4)) {
    if (state.remainingTicks() < 500) break;

    // Get 2 production upgrades as fast as possible
    for (const name of ['farmhouse', 'woodlands', 'fertilised-fields']) {
      if (state.townUpgrades[town.id].size >= 2) break;
      if (state.enteloot < 1000) potteryLoop(state, 2);
      buildProductionUpgrade(state, town, name);
    }

    // Full civic chain immediately
    for (const name of ['rec-center', 'fire-station', 'school', 'police-station', 'library']) {
      if (state.remainingTicks() < 300) break;
      while (state.enteloot < 3000 && state.remainingTicks() > 80) {
        potteryLoop(state, 3);
      }
      buildCivicUpgrade(state, town, name);
    }
  }

  // PHASE 2 – Spread to remaining towns
  for (const town of ordered) {
    if (state.remainingTicks() < 200) break;
    for (const name of ['farmhouse', 'woodlands', 'fertilised-fields', 'quarry']) {
      if (state.townUpgrades[town.id].has(name)) continue;
      if (state.enteloot < 900) potteryLoop(state, 2);
      buildProductionUpgrade(state, town, name);
    }
    for (const name of ['rec-center', 'fire-station', 'school', 'police-station', 'library']) {
      if (state.civicUnlocked[town.id].has(name)) continue;
      if (state.enteloot < 2800) potteryLoop(state, 3);
      buildCivicUpgrade(state, town, name);
    }
  }
}

function greedyRollout(state) {
  const ordered = townPriority(state);
  for (let pass = 0; pass < 5; pass++) {
    for (const town of ordered) {
      if (state.remainingTicks() < 180) break;
      if (state.enteloot < 2800) potteryLoop(state, 3);
      for (const name of ['rec-center', 'fire-station', 'school', 'police-station', 'library']) {
        buildCivicUpgrade(state, town, name);
      }
    }
    potteryLoop(state, 6);
  }
  while (state.remainingTicks() > 60) {
    potteryLoop(state, 4);
    if (state.remainingTicks() < 80) break;
  }
}

function solve(cfg = gameConfig) {
  const cloned = JSON.parse(JSON.stringify(cfg));
  const state = new GameState(cloned, allPairsShortestPaths(cloned, false));
  toolRush(state);
  infrastructureRush(state);
  greedyRollout(state);
  liquidate(state);
  return state;
}

module.exports = { solve, gameConfig, GameState, allPairsShortestPaths, recomputePaths, toolRush };
