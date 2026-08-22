'use strict';

const TOLL_TICK_EQUIV = 8;
const EARLY_GAME_TICKS = 8000;
const MAX_CRAFT_BATCH = 8;
const UPKEEP_TICKS = 5;
const UPKEEP_DURATION = 50;
const UPKEEP_WINDOW_MIN = 40;
const UPKEEP_WINDOW_MAX = 45;

const gameConfig = {
  total_ticks: 100000,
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

const CHEAP_PRODUCTION = ['farmhouse', 'fertilised-fields', 'woodlands', 'quarry', 'pier', 'pottery-house'];
const CIVIC_ORDER = ['rec-center', 'fire-station', 'school', 'library', 'police-station'];

function isMineType(type) { return type === 'mine'; }
function edgeTravelTicks(weight, hasBoots) { return Math.max(1, weight - (hasBoots ? 1 : 0)); }
function gatherTicksPerAction(state, node) {
  const type = typeof node === 'string' ? node : node.type;
  const info = state.cfg.nodeTypes && state.cfg.nodeTypes[type];
  const base = (node && node.gatherTime != null) ? node.gatherTime
    : ((info && info.gatherTime) != null ? info.gatherTime : (isMineType(type) ? 3 : 2));
  return Math.max(1, base - (state.tools.has('pickaxe') ? 1 : 0));
}
function yieldPerGather(state, node) {
  if (node.yield != null) return node.yield;
  const info = state.cfg.nodeTypes[node.type];
  return info && (info.yieldPerAction != null ? info.yieldPerAction : info.yieldPer2Ticks) || 1;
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

function cmpHeap(x, y) { return x[0] - y[0] || x[1] - y[1]; }
class MinHeap {
  constructor() { this.a = []; }
  get length() { return this.a.length; }
  push(item) { this.a.push(item); this._up(this.a.length - 1); }
  pop() {
    const a = this.a;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop();
    if (a.length) { a[0] = last; this._down(0); }
    return top;
  }
  _up(i) {
    const a = this.a;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (cmpHeap(a[p], a[i]) <= 0) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  _down(i) {
    const a = this.a, n = a.length;
    while (true) {
      let s = i;
      const l = i * 2 + 1, r = l + 1;
      if (l < n && cmpHeap(a[l], a[s]) < 0) s = l;
      if (r < n && cmpHeap(a[r], a[s]) < 0) s = r;
      if (s === i) break;
      [a[s], a[i]] = [a[i], a[s]];
      i = s;
    }
  }
}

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
    const heap = new MinHeap();
    heap.push([0, 0, source]);
    const visited = new Set();
    while (heap.length) {
      const [eff, d, u] = heap.pop();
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
          heap.push([ne, nd, to]);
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

class GameState {
  constructor(cfg, paths) {
    this.cfg = cfg; this.paths = paths;
    this.tick = 0; this.location = cfg.starting_town || cfg.towns[0].id;
    this.inventory = {}; this.enteloot = cfg.starting_enteloot || 0;
    this.score = 0; this.actions = [];
    this.tools = new Set();
    this.townUpgrades = {}; this.civicUnlocked = {};
    this.boostedResources = {};
    this.upkeepExpiry = {};
    for (const t of cfg.towns) {
      this.townUpgrades[t.id] = new Set();
      this.civicUnlocked[t.id] = new Set();
      this.boostedResources[t.id] = new Set();
      this.upkeepExpiry[t.id] = 0;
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
      let rateRed = 0;
      if (this.civicUnlocked[t.id].has('police-station')) rateRed += 2;
      const eRate = Math.max(1, t.trickle.rate - rateRed);
      let cycleTick = (Math.floor(fromTick / eRate) + 1) * eRate;
      const m = this.civicEntelootMult(t.id);
      while (cycleTick <= toTick) {
        let amount = t.trickle.amount * m;
        if ((this.upkeepExpiry[t.id] || 0) >= cycleTick) amount *= 2;
        this.enteloot += Math.floor(amount);
        cycleTick += eRate;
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
  const hops = []; let cur = toId; const guard = new Set();
  while (cur !== fromId) {
    if (guard.has(cur)) return null; guard.add(cur);
    const step = info.prev.get(cur); if (!step) return null;
    hops.push(step); cur = step.from;
  }
  hops.reverse(); return hops;
}

function isTownId(state, id) {
  return state.cfg.towns.some(t => t.id === id);
}

function upkeepDurationFor(state, townId) {
  let d = UPKEEP_DURATION;
  if (state.civicUnlocked[townId].has('fire-station')) d = Math.floor(d * 1.5);
  return d;
}

function townEntelootRate(state, town) {
  let rateRed = 0;
  if (state.civicUnlocked[town.id].has('police-station')) rateRed += 2;
  return Math.max(1, town.trickle.rate - rateRed);
}

function executeUpkeep(state, town) {
  if (!town) return false;
  if (state.location !== town.id) {
    if (!travelTo(state, town.id, { skipUpkeep: true })) return false;
  }
  if (state.location !== town.id || !isTownId(state, state.location)) return false;
  if (UPKEEP_TICKS > state.remainingTicks()) return false;
  state.advanceTicks(UPKEEP_TICKS);
  state.upkeepExpiry[town.id] = state.tick + upkeepDurationFor(state, town.id);
  state.actions.push({ type: 'upkeep' });
  return true;
}

function planUpkeep(state, town) {
  const rate = townEntelootRate(state, town);
  const next = (Math.floor(state.tick / rate) + 1) * rate;
  if (next > state.cfg.total_ticks) return null;
  if ((state.upkeepExpiry[town.id] || 0) >= next) return null;
  const { ticks: travel, toll } = pathMetrics(state, state.location, town.id);
  if (travel === Infinity || state.enteloot < toll) return null;
  const actionTicks = travel + UPKEEP_TICKS;
  if (actionTicks > state.remainingTicks()) return null;
  const ticksUntil = next - state.tick;
  if (actionTicks > ticksUntil) return null;
  const completeTick = state.tick + actionTicks;
  if (completeTick + upkeepDurationFor(state, town.id) < next) return null;
  const slack = ticksUntil - travel;
  const inWindow = slack >= UPKEEP_WINDOW_MIN && slack <= UPKEEP_WINDOW_MAX;
  const bonus = Math.floor(town.trickle.amount * state.civicEntelootMult(town.id));
  return { town, travel, ticks: actionTicks, ticksUntil, slack, inWindow, bonus };
}

function tryUrgentUpkeep(state) {
  let best = null;
  for (const town of state.cfg.towns) {
    const plan = planUpkeep(state, town);
    if (!plan) continue;
    if (!plan.inWindow && plan.slack > UPKEEP_WINDOW_MAX) continue;
    if (!best || (plan.inWindow && !best.inWindow) || plan.bonus > best.bonus) best = plan;
  }
  if (!best) return false;
  return executeUpkeep(state, best.town);
}

function travelTo(state, targetId, opts) {
  if (!(opts && opts.skipUpkeep)) tryUrgentUpkeep(state);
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
  return state.location === targetId;
}

function townProduces(town, resource) {
  return !!(town.produces && town.produces.includes(resource))
    || !!(town.production && town.production.resources && town.production.resources[resource]);
}

function applyToolBuff(state, itemName) {
  state.tools.add(itemName);
  if (itemName === 'boots') recomputePaths(state);
}

function doGather(state, node, gathers) {
  if (gathers <= 0) return true;
  tryUrgentUpkeep(state);
  const perAction = gatherTicksPerAction(state, node);
  const yld = yieldPerGather(state, node);
  const ticks = gathers * perAction;
  if (ticks > state.remainingTicks()) return false;
  if (state.location !== node.id && !travelTo(state, node.id)) return false;
  const resource = node.resource || state.cfg.nodeTypes[node.type].resource;
  state.advanceTicks(ticks);
  state.add(resource, gathers * yld);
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

function nearestMine(state) {
  const mines = (state.cfg.nodes || []).filter(n => isMineType(n.type) || n.resource === 'ore');
  const id = nearestByDist(state, mines.map(n => n.id));
  return mines.find(n => n.id === id) || mines[0] || null;
}

function ensureItem(state, itemName, targetQty, preferredTownId) {
  const cfg = state.cfg;
  tryUrgentUpkeep(state);
  if (cfg.tools[itemName]) {
    if (state.tools.has(itemName)) return true;
    return craftTool(state, itemName, preferredTownId);
  }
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
      const perAction = gatherTicksPerAction(state, node);
      const gathers = Math.ceil(deficit / yld);
      const totalTicks = dist + gathers * perAction;
      const score = effectiveCost(totalTicks, toll) - yld * 0.15;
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
    if (!isTownId(state, state.location)) return false;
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
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    const need = amt * deficit;
    if ((state.inventory[ing] || 0) < need) {
      if (!ensureItem(state, ing, need, preferredTownId)) return false;
    }
  }
  const craftTown = craftTownFor(state, preferredTownId);
  if (!craftTown || !travelTo(state, craftTown.id)) return false;
  let remaining = deficit;
  const perTicks = craftTicksFor(state, craftTown);
  while (remaining > 0) {
    tryUrgentUpkeep(state);
    if (state.location !== craftTown.id && !travelTo(state, craftTown.id)) return false;
    const batch = Math.min(MAX_CRAFT_BATCH, remaining);
    if (perTicks * batch > state.remainingTicks()) return false;
    if (!state.hasCosts(recipe.costs, batch)) return false;
    state.advanceTicks(perTicks * batch);
    state.consume(recipe.costs, batch);
    state.add(itemName, batch);
    state.actions.push({ type: 'craft', item: itemName, quantity: batch });
    remaining -= batch;
  }
  return true;
}

function craftTool(state, itemName, preferredTownId) {
  if (state.tools.has(itemName)) return true;
  const recipe = state.cfg.tools[itemName];
  if (!recipe) return false;
  const town = craftTownFor(state, preferredTownId);
  if (!town) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if (!ensureItem(state, ing, amt, town.id)) return false;
  }
  if (!travelTo(state, town.id)) return false;
  const ticks = craftTicksFor(state, town);
  if (ticks > state.remainingTicks() || !state.hasCosts(recipe.costs, 1)) return false;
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
  if (!up || state.townUpgrades[town.id].has(name)) return false;
  tryUrgentUpkeep(state);
  if (state.enteloot < up.enteloot + 40) return false;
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
  if (!civicRequirementMet(state, town, up) || state.enteloot < up.enteloot + 80) return false;
  tryUrgentUpkeep(state);
  for (const [ing, amt] of Object.entries(up.costs)) {
    if (!ensureItem(state, ing, amt, town.id)) return false;
  }
  if (!travelTo(state, town.id) || up.ticks > state.remainingTicks()) return false;
  if (!civicRequirementMet(state, town, up)) return false;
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
    if (score > bestScore) { bestScore = score; best = { town, price, ticks, toll }; }
  }
  return best;
}

function sellItem(state, item, qty) {
  qty = Math.floor(Math.min(qty, state.inventory[item] || 0));
  if (qty <= 0) return false;
  tryUrgentUpkeep(state);
  const dest = bestSellTown(state, item);
  if (!dest) return false;
  if (dest.ticks > 0 && !travelTo(state, dest.town.id)) return false;
  if (state.cfg.transactionTicks > state.remainingTicks()) return false;
  if (!isTownId(state, state.location)) return false;
  qty = Math.floor(Math.min(qty, state.inventory[item] || 0));
  if (qty <= 0) return false;
  state.advanceTicks(state.cfg.transactionTicks);
  state.enteloot += qty * dest.price;
  state.inventory[item] -= qty;
  state.actions.push({ type: 'sell', item, quantity: qty });
  return true;
}

function matchingUpgradeNames(town, cfg) {
  return CHEAP_PRODUCTION.filter(name => {
    const up = cfg.productionUpgrades[name];
    return up && townProduces(town, up.resource);
  });
}

function productionPayback(town, name, cfg, remainingTicks) {
  const up = cfg.productionUpgrades[name];
  if (!up || !town.production || !town.production.resources || !town.production.resources[up.resource]) return -1;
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

function craftAndSell(state, item, qty, preferredTownId) {
  if (qty <= 0) return false;
  const recipe = state.cfg.craftedGoods[item];
  if (!recipe) return false;
  const town = craftTownFor(state, preferredTownId);
  if (!town) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if ((state.inventory[ing] || 0) < amt * qty) {
      if (!ensureItem(state, ing, amt * qty, town.id)) return false;
    }
  }
  if (!travelTo(state, town.id)) return false;
  let remaining = qty;
  const per = craftTicksFor(state, town);
  while (remaining > 0) {
    tryUrgentUpkeep(state);
    if (state.location !== town.id && !travelTo(state, town.id)) break;
    const batch = Math.min(MAX_CRAFT_BATCH, remaining);
    if (per * batch > state.remainingTicks() || !state.hasCosts(recipe.costs, batch)) break;
    state.advanceTicks(per * batch);
    state.consume(recipe.costs, batch);
    state.add(item, batch);
    state.actions.push({ type: 'craft', item, quantity: batch });
    remaining -= batch;
  }
  const made = qty - remaining;
  if (made > 0) sellItem(state, item, made);
  return made > 0;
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
    tryUrgentUpkeep(state);
    const haveClay = state.inventory.clay || 0;
    const haveWood = state.inventory.wood || 0;
    let batch = Math.min(MAX_CRAFT_BATCH, Math.floor(haveClay / 4), Math.floor(haveWood / 1));
    if (batch <= 0) {
      if (!ensureItem(state, 'clay', (state.inventory.clay || 0) + 24, sellTown.id)) break;
      if (!ensureItem(state, 'wood', (state.inventory.wood || 0) + 6, sellTown.id)) break;
      batch = Math.min(MAX_CRAFT_BATCH, Math.floor((state.inventory.clay || 0) / 4), Math.floor((state.inventory.wood || 0) / 1));
    }
    if (batch <= 0) break;
    if (!craftAndSell(state, 'pottery', batch, sellTown.id)) break;
  }
}

function convertStockpile(state) {
  tryUrgentUpkeep(state);
  const recipes = [
    { item: 'pottery', costs: { clay: 4, wood: 1 } },
    { item: 'roof-tiles', costs: { clay: 3, stone: 2 } },
    { item: 'furniture', costs: { wood: 3, sheep: 1 } },
    { item: 'wooden-crafts', costs: { wood: 4 } },
    { item: 'fish-n-chips', costs: { fish: 2, wheat: 1 } },
    { item: 'stew', costs: { sheep: 1, fish: 1, wheat: 1 } },
    { item: 'wool-garments', costs: { sheep: 3 } },
    { item: 'stone-works', costs: { stone: 5 } },
    { item: 'bread', costs: { wheat: 3 } }
  ];
  const town = nearestAffinityTown(state);
  if (!town || !travelTo(state, town.id)) return false;
  let progressed = false;
  for (const rec of recipes) {
    if (state.remainingTicks() < 25) break;
    tryUrgentUpkeep(state);
    const maxByIng = Object.entries(rec.costs).map(([ing, amt]) => Math.floor((state.inventory[ing] || 0) / amt));
    const canMake = Math.min(MAX_CRAFT_BATCH, ...maxByIng);
    if (canMake <= 0) continue;
    if (craftAndSell(state, rec.item, canMake, town.id)) progressed = true;
  }
  return progressed;
}

function earnUntil(state, target, tickCap = Infinity) {
  let guard = 0;
  while (state.enteloot < target && state.tick < tickCap && state.remainingTicks() > 40 && guard < 10) {
    tryUrgentUpkeep(state);
    const before = state.enteloot;
    potteryLoop(state, 2);
    if (state.enteloot <= before) {
      if (!convertStockpile(state) && state.enteloot <= before) guard++;
      else guard = 0;
    } else guard = 0;
  }
}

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

function firstUpgradeFor(town, cfg) {
  const names = matchingUpgradeNames(town, cfg);
  return names[0] || CHEAP_PRODUCTION[0];
}

function infrastructureRush(state) {
  const ordered = townsByPayback(state);

  for (const town of ordered) {
    tryUrgentUpkeep(state);
    if (state.townUpgrades[town.id].size > 0) continue;
    const name = firstUpgradeFor(town, state.cfg);
    if (!name) continue;
    const up = state.cfg.productionUpgrades[name];
    const cap = state.tick < EARLY_GAME_TICKS ? EARLY_GAME_TICKS : state.cfg.total_ticks;
    earnUntil(state, up.enteloot + 80, cap);
    buildProductionUpgrade(state, town, name);
  }

  for (const town of ordered) {
    tryUrgentUpkeep(state);
    if (state.townUpgrades[town.id].size > 0) continue;
    const name = firstUpgradeFor(town, state.cfg);
    if (!name) continue;
    earnUntil(state, state.cfg.productionUpgrades[name].enteloot + 100);
    buildProductionUpgrade(state, town, name);
  }

  for (const town of ordered) {
    if (state.remainingTicks() < 200) break;
    tryUrgentUpkeep(state);
    if (state.townUpgrades[town.id].size >= 2) continue;
    const names = matchingUpgradeNames(town, state.cfg).filter(n => !state.townUpgrades[town.id].has(n));
    const name = names[0] || CHEAP_PRODUCTION.find(n => !state.townUpgrades[town.id].has(n));
    if (!name) continue;
    const up = state.cfg.productionUpgrades[name];
    earnUntil(state, up.enteloot + 120);
    buildProductionUpgrade(state, town, name);
  }

  const hubs = townsByEntelootDensity(state);
  for (const name of CIVIC_ORDER) {
    for (const town of hubs) {
      if (state.remainingTicks() < 150) break;
      tryUrgentUpkeep(state);
      const up = state.cfg.civicUpgrades[name];
      if (!civicRequirementMet(state, town, up)) continue;
      if (state.civicUnlocked[town.id].has(name)) continue;
      earnUntil(state, up.enteloot + 250);
      buildCivicUpgrade(state, town, name);
    }
  }

  for (const town of ordered) {
    if (state.remainingTicks() < 120) break;
    tryUrgentUpkeep(state);
    for (const name of CHEAP_PRODUCTION) {
      if (state.townUpgrades[town.id].has(name)) continue;
      const up = state.cfg.productionUpgrades[name];
      if (state.enteloot < up.enteloot + 80) earnUntil(state, up.enteloot + 80);
      buildProductionUpgrade(state, town, name);
    }
  }
}

function greedyRollout(state) {
  const hubs = townsByEntelootDensity(state);
  for (let pass = 0; pass < 6; pass++) {
    if (state.remainingTicks() < 120) break;
    tryUrgentUpkeep(state);
    convertStockpile(state);
    for (const town of hubs) {
      for (const name of CIVIC_ORDER) {
        const up = state.cfg.civicUpgrades[name];
        if (!civicRequirementMet(state, town, up)) continue;
        if (state.civicUnlocked[town.id].has(name)) continue;
        if (state.enteloot < up.enteloot + 80) earnUntil(state, up.enteloot + 80);
        buildCivicUpgrade(state, town, name);
      }
      for (const name of matchingUpgradeNames(town, state.cfg)) {
        if (!state.townUpgrades[town.id].has(name) && state.enteloot >= state.cfg.productionUpgrades[name].enteloot + 40) {
          buildProductionUpgrade(state, town, name);
        }
      }
    }
  }
  while (state.remainingTicks() > 60) {
    const before = state.tick;
    tryUrgentUpkeep(state);
    if (!convertStockpile(state)) potteryLoop(state, 3);
    if (state.tick === before) {
      if (!tryUrgentUpkeep(state)) break;
    }
  }
}

function liquidate(state) {
  tryUrgentUpkeep(state);
  convertStockpile(state);
  const order = ['pottery', 'roof-tiles', 'furniture', 'wooden-crafts', 'fish-n-chips', 'stew',
    'wool-garments', 'stone-works', 'bread', 'ore', 'sheep', 'fish', 'clay', 'wood', 'stone', 'wheat'];
  for (const item of order) {
    const qty = Math.floor(state.inventory[item] || 0);
    if (qty > 0 && state.remainingTicks() > 3) sellItem(state, item, qty);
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

module.exports = { solve, gameConfig, GameState, allPairsShortestPaths, recomputePaths, toolRush, executeUpkeep };
