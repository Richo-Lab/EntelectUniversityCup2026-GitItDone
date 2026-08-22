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
const HIGH_VALUE_GOODS = [
  'pottery', 'roof-tiles', 'stone-works', 'furniture', 'wool-garments',
  'stew', 'wooden-crafts', 'bread', 'fish-n-chips'
];
const CIVIC_ORDER = ['rec-center', 'fire-station', 'school', 'library'];

function townHasCraftingAffinity(town) {
  if (!town) return false;
  if (town.affinity === 'crafting') return true;
  return Array.isArray(town.affinities) && town.affinities.includes('crafting');
}
function craftTicksFor(state, town) {
  return townHasCraftingAffinity(town) ? state.cfg.affinityCraftTicks : state.cfg.craftTicks;
}
function townProduces(town, resource) {
  if (!town) return false;
  if (Array.isArray(town.produces) && town.produces.includes(resource)) return true;
  const produced = town.production && town.production.resources;
  return !!(produced && Object.prototype.hasOwnProperty.call(produced, resource));
}

function normalizeConfig(cfg) {
  for (const t of cfg.towns || []) {
    const fromProd = Object.keys((t.production && t.production.resources) || {});
    if (!Array.isArray(t.produces) || t.produces.length === 0) t.produces = fromProd;
    if (!t.affinities && t.affinity) t.affinities = [t.affinity];
  }
  return cfg;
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

function nodesForResource(state, resource) {
  const types = state.cfg.nodeTypes || {};
  return (state.cfg.nodes || []).filter(n =>
    n.resource === resource || (types[n.type] && types[n.type].resource === resource)
  );
}

function ensureItem(state, itemName, targetQty, preferredTownId) {
  const cfg = state.cfg;
  if ((state.inventory[itemName] || 0) >= targetQty) return true;
  const deficit = targetQty - (state.inventory[itemName] || 0);
  if (deficit <= 0) return true;

  if (cfg.prices[itemName]) {
    let bestOption = null, bestScore = Infinity;
    const buyPrice = cfg.prices[itemName] && cfg.prices[itemName].buy;
    const matchingNodes = nodesForResource(state, itemName);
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
      const producers = cfg.towns.filter(t => townProduces(t, itemName));
      for (const town of producers) {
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
    // Always prefer walking to a gather node when buy mapping is missing / empty.
    if (!bestOption && matchingNodes.length) {
      const node = matchingNodes[0];
      const { ticks: dist, toll } = pathMetrics(state, state.location, node.id);
      if (dist !== Infinity && state.enteloot >= toll && dist <= state.remainingTicks()) {
        const yld = yieldPerGather(state, node);
        const gathers = Math.ceil(deficit / yld);
        bestOption = { type: 'gather', target: node.id, node, dist, gathers };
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
    const need = amt * deficit;
    if ((state.inventory[ing] || 0) < need) {
      if (!ensureItem(state, ing, need, preferredTownId)) return false;
    }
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

function flattenRaw(cfg, item, qty, out = {}) {
  if (cfg.prices[item]) {
    out[item] = (out[item] || 0) + qty;
    return out;
  }
  const recipe = cfg.craftedGoods[item] || cfg.components[item];
  if (!recipe) return out;
  for (const [ing, amt] of Object.entries(recipe.costs)) flattenRaw(cfg, ing, amt * qty, out);
  return out;
}

function estimateGatherPlan(state, resource, qty, fromId) {
  const have = state.inventory[resource] || 0;
  const need = Math.max(0, qty - have);
  if (need <= 0) return { ticks: 0, toll: 0, loc: fromId, ok: true, buyCost: 0 };
  let best = null;
  for (const node of nodesForResource(state, resource)) {
    const { ticks, toll } = pathMetrics(state, fromId, node.id);
    if (ticks === Infinity || state.enteloot < toll) continue;
    const yld = Math.max(1, yieldPerGather(state, node));
    const per = gatherTicksPerAction(state, node.type);
    const gathers = Math.ceil(need / yld);
    const total = ticks + gathers * per;
    const score = effectiveCost(total, toll);
    if (!best || score < best.score) best = { ticks: total, toll, loc: node.id, score, ok: true, buyCost: 0 };
  }
  const buyPrice = state.cfg.prices[resource] && state.cfg.prices[resource].buy;
  if (buyPrice != null) {
    for (const town of state.cfg.towns) {
      if (!townProduces(town, resource)) continue;
      const { ticks, toll } = pathMetrics(state, fromId, town.id);
      if (ticks === Infinity) continue;
      const buyCost = need * buyPrice;
      if (state.enteloot < toll + buyCost) continue;
      const total = ticks + state.cfg.transactionTicks;
      const score = effectiveCost(total, toll) + buyCost / 12;
      if (!best || score < best.score) best = { ticks: total, toll, loc: town.id, score, ok: true, buyCost };
    }
  }
  return best || { ticks: Infinity, toll: Infinity, loc: fromId, ok: false, buyCost: 0 };
}

function estimateSupplyChain(state, goodName, batch, town) {
  const recipe = state.cfg.craftedGoods[goodName];
  const price = town.itemRates && town.itemRates[goodName];
  if (!recipe || !price || batch <= 0) return null;
  const raw = flattenRaw(state.cfg, goodName, batch);
  let loc = state.location;
  let ticks = 0;
  let toll = 0;
  let buyCost = 0;
  for (const [res, amt] of Object.entries(raw)) {
    const plan = estimateGatherPlan(state, res, amt, loc);
    if (!plan.ok) return null;
    ticks += plan.ticks;
    toll += plan.toll;
    buyCost += plan.buyCost || 0;
    loc = plan.loc;
  }
  const toTown = pathMetrics(state, loc, town.id);
  if (toTown.ticks === Infinity) return null;
  const craftTicks = craftTicksFor(state, town) * batch;
  ticks += toTown.ticks + craftTicks + state.cfg.transactionTicks;
  toll += toTown.toll;
  if (ticks > state.remainingTicks() || ticks <= 0) return null;
  const value = price * batch - toll - buyCost;
  return { name: goodName, town, batch, ticks, value, recipe };
}

function executeSupplyChain(state, plan) {
  const recipe = plan.recipe || state.cfg.craftedGoods[plan.name];
  if (!recipe) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if (!ensureItem(state, ing, amt * plan.batch, plan.town.id)) return false;
  }
  if (!travelTo(state, plan.town.id)) return false;
  const per = craftTicksFor(state, plan.town);
  if (per * plan.batch > state.remainingTicks()) return false;
  const batch = Math.min(
    plan.batch,
    ...Object.entries(recipe.costs).map(([ing, amt]) => Math.floor((state.inventory[ing] || 0) / amt))
  );
  if (batch <= 0) return false;
  state.advanceTicks(per * batch);
  state.consume(recipe.costs, batch);
  state.add(plan.name, batch);
  state.actions.push({ type: 'craft', item: plan.name, quantity: batch });
  return sellItem(state, plan.name, batch);
}

function generateCandidates(state) {
  const cfg = state.cfg;
  const candidates = [];
  const remaining = state.remainingTicks();
  if (remaining <= 0) return candidates;

  const batches = remaining > 400 ? [8, 4] : remaining > 120 ? [4, 2] : [2, 1];
  for (const name of HIGH_VALUE_GOODS) {
    const recipe = cfg.craftedGoods[name];
    if (!recipe) continue;
    for (const town of cfg.towns) {
      if (!town.itemRates || !town.itemRates[name]) continue;
      for (const batch of batches) {
        const plan = estimateSupplyChain(state, name, batch, town);
        if (!plan || plan.value <= 0) continue;
        candidates.push({
          type: 'supply_chain',
          name,
          townId: town.id,
          ticks: plan.ticks,
          value: plan.value,
          apply: (s) => executeSupplyChain(s, plan)
        });
      }
    }
  }

  const gatherWindow = Math.min(16, Math.floor(remaining / 2));
  for (const node of cfg.nodes || []) {
    const resource = node.resource || (cfg.nodeTypes[node.type] && cfg.nodeTypes[node.type].resource);
    if (!resource || !cfg.prices[resource]) continue;
    const { ticks: travelTicks, toll } = pathMetrics(state, state.location, node.id);
    if (travelTicks === Infinity || state.enteloot < toll) continue;
    const per = gatherTicksPerAction(state, node.type);
    if (travelTicks + per > remaining) continue;
    const gathers = Math.max(1, Math.floor(Math.min(gatherWindow, remaining - travelTicks - cfg.transactionTicks) / per));
    if (gathers <= 0) continue;
    const qty = gathers * yieldPerGather(state, node);
    const sellTicks = cfg.transactionTicks;
    const dest = bestSellTownFrom(state, resource, node.id);
    const extraTravel = dest ? dest.ticks : 8;
    const price = dest ? dest.price : cfg.prices[resource].sell;
    const ticks = travelTicks + gathers * per + extraTravel + sellTicks;
    if (ticks > remaining) continue;
    candidates.push({
      type: 'gather_sell',
      resource,
      ticks,
      value: qty * price - toll,
      apply(s) {
        if (s.location !== node.id && !travelTo(s, node.id)) return;
        if (!doGather(s, node, gathers)) return;
        sellItem(s, resource, Math.floor(s.inventory[resource] || 0));
      }
    });
  }

  for (const [item, qty] of Object.entries(state.inventory)) {
    if (qty <= 0) continue;
    const dest = bestSellTown(state, item);
    if (!dest) continue;
    candidates.push({
      type: 'sell',
      item,
      ticks: dest.ticks + cfg.transactionTicks,
      value: qty * dest.price - dest.toll,
      apply(s) { sellItem(s, item, Math.floor(s.inventory[item] || 0)); }
    });
  }

  return candidates;
}

function bestSellTownFrom(state, item, fromId) {
  const saved = state.location;
  state.location = fromId;
  const dest = bestSellTown(state, item);
  state.location = saved;
  return dest;
}

function pickBestCandidate(state) {
  const cands = generateCandidates(state).filter(c => c.ticks > 0 && c.ticks <= state.remainingTicks());
  if (!cands.length) return null;
  cands.sort((a, b) => (b.value / Math.max(1, b.ticks)) - (a.value / Math.max(1, a.ticks)));
  return cands[0];
}

function executeBestCandidate(state) {
  const best = pickBestCandidate(state);
  const before = state.tick;
  if (!best || best.value <= 0) {
    clayDump(state);
    return state.tick > before;
  }
  best.apply(state);
  if (state.tick === before) clayDump(state);
  return state.tick > before;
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

function clayDump(state) {
  const clayNodes = nodesForResource(state, 'clay');
  clayNodes.sort((a, b) => yieldPerGather(state, b) - yieldPerGather(state, a));
  const node = clayNodes[0];
  if (!node || state.remainingTicks() < 20) return false;
  const before = state.tick;
  if (!travelTo(state, node.id)) return false;
  const gathers = Math.min(12, Math.floor(state.remainingTicks() / 4));
  if (gathers < 2) return false;
  doGather(state, node, gathers);
  sellItem(state, 'clay', Math.floor(state.inventory.clay || 0));
  return state.tick > before;
}

function earnUntil(state, target, tickCap = Infinity) {
  let stall = 0;
  while (state.enteloot < target && state.tick < tickCap && state.remainingTicks() > 30 && stall < 20) {
    const before = state.enteloot;
    if (!executeBestCandidate(state) && state.enteloot <= before) stall++;
    else if (state.enteloot <= before) stall++;
    else stall = 0;
  }
}

function firstUpgradeFor(town, cfg) {
  return matchingUpgradeNames(town, cfg)[0] || CHEAP_PRODUCTION[0] || null;
}

function productionQueueFor(town, cfg) {
  const matched = matchingUpgradeNames(town, cfg);
  const rest = CHEAP_PRODUCTION.filter(n => !matched.includes(n));
  return [...matched, ...rest];
}

function forceBuildProduction(state, town, name) {
  const up = state.cfg.productionUpgrades[name];
  if (!up) return false;
  if (state.townUpgrades[town.id].has(name)) return true;
  let stall = 0;
  while (!state.townUpgrades[town.id].has(name) && state.remainingTicks() > 70 && stall < 24) {
    const t0 = state.tick;
    if (state.enteloot < up.enteloot) {
      const cap = state.tick < EARLY_GAME_TICKS ? EARLY_GAME_TICKS : state.cfg.total_ticks;
      earnUntil(state, up.enteloot + 40, cap);
    }
    if (buildProductionUpgrade(state, town, name)) return true;
    if (state.tick === t0) {
      if (!executeBestCandidate(state)) stall++;
      else stall = 0;
    } else {
      stall = 0;
    }
  }
  return state.townUpgrades[town.id].has(name);
}

function forceOneProduction(state, town) {
  if (state.townUpgrades[town.id].size > 0) return true;
  for (const name of productionQueueFor(town, state.cfg)) {
    if (state.remainingTicks() < 70) return false;
    if (forceBuildProduction(state, town, name)) return true;
    if (state.townUpgrades[town.id].size > 0) return true;
  }
  return state.townUpgrades[town.id].size > 0;
}

function infrastructureRush(state) {
  const ordered = townsByPayback(state);

  for (const town of ordered) {
    if (state.remainingTicks() < 80) break;
    forceOneProduction(state, town);
  }

  for (const town of ordered) {
    if (state.remainingTicks() < 80) break;
    if (state.townUpgrades[town.id].size > 0) continue;
    forceOneProduction(state, town);
  }

  for (const town of ordered) {
    if (state.remainingTicks() < 90) break;
    const names = productionQueueFor(town, state.cfg).filter(n => !state.townUpgrades[town.id].has(n));
    if (!names.length) continue;
    forceBuildProduction(state, town, names[0]);
  }

  const hubs = townsByEntelootDensity(state);
  for (const name of CIVIC_ORDER) {
    for (const town of hubs) {
      if (state.remainingTicks() < 90) break;
      const up = state.cfg.civicUpgrades[name];
      if (!civicRequirementMet(state, town, up) || state.civicUnlocked[town.id].has(name)) continue;
      earnUntil(state, up.enteloot + 160);
      buildCivicUpgrade(state, town, name);
    }
  }
}

function greedyRollout(state) {
  const hubs = townsByEntelootDensity(state);
  let idle = 0;
  while (state.remainingTicks() > 40 && idle < 8) {
    const beforeTick = state.tick;
    const beforeLoot = state.enteloot;

    for (const town of hubs) {
      if (state.remainingTicks() < 50) break;
      for (const name of CIVIC_ORDER) {
        const up = state.cfg.civicUpgrades[name];
        if (!civicRequirementMet(state, town, up) || state.civicUnlocked[town.id].has(name)) continue;
        if (state.enteloot < up.enteloot) break;
        buildCivicUpgrade(state, town, name);
      }
      for (const name of productionQueueFor(town, state.cfg)) {
        const up = state.cfg.productionUpgrades[name];
        if (state.townUpgrades[town.id].has(name) || state.enteloot < up.enteloot) continue;
        buildProductionUpgrade(state, town, name);
        break;
      }
    }

    executeBestCandidate(state);
    if (state.tick === beforeTick && state.enteloot <= beforeLoot) idle++;
    else idle = 0;
  }
}

function solve(cfg = gameConfig) {
  const cloned = normalizeConfig(JSON.parse(JSON.stringify(cfg)));
  const state = new GameState(cloned, allPairsShortestPaths(cloned));
  infrastructureRush(state);
  greedyRollout(state);
  liquidate(state);
  return state;
}

module.exports = { solve, gameConfig, GameState, allPairsShortestPaths, generateCandidates, ensureItem };
