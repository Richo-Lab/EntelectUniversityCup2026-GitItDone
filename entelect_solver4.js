'use strict';

const TOLL_TICK_EQUIV = 15;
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

function isMineType(type) {
  return type === 'mine';
}

function edgeTravelTicks(weight, hasBoots) {
  return Math.max(1, weight - (hasBoots ? 1 : 0));
}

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

function craftTicksFor(state, town, itemName) {
  if (!town) return state.cfg.craftTicks;
  if (town.affinity === itemName) return state.cfg.affinityCraftTicks;
  if (Array.isArray(town.affinities) && town.affinities.includes(itemName)) return state.cfg.affinityCraftTicks;
  if (townHasCraftingAffinity(town)) return state.cfg.affinityCraftTicks;
  return state.cfg.craftTicks;
}

function spendEnteloot(state, amount) {
  if (amount < 0) return false;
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

function effectiveCost(ticks, toll) {
  return ticks + toll / TOLL_TICK_EQUIV;
}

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

function cmpHeap(x, y) {
  return x[0] - y[0] || x[1] - y[1];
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
      for (const edge of (adj.get(u) || [])) {
        const stepTicks = edgeTravelTicks(edge.weight, hasBoots);
        const nd = d + stepTicks;
        const nt = (toll.get(u) || 0) + edge.toll;
        const ne = eff - d + nd + edge.toll / TOLL_TICK_EQUIV;
        const prevBest = best.has(edge.to) ? best.get(edge.to) : Infinity;
        if (ne < prevBest - 1e-9 || (Math.abs(ne - prevBest) < 1e-9 && nd < (dist.get(edge.to) || Infinity))) {
          best.set(edge.to, ne);
          dist.set(edge.to, nd);
          toll.set(edge.to, nt);
          prev.set(edge.to, { from: u, to: edge.to, fast: edge.fast, ticks: stepTicks, toll: edge.toll });
          heap.push([ne, nd, edge.to]);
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
    if (cfg.prices[ing]) { raw[ing] = (raw[ing] || 0) + amt * qty; }
    else {
      const sub = resolveRawCost(cfg, ing, amt * qty, memo);
      for (const [k, v] of Object.entries(sub)) raw[k] = (raw[k] || 0) + v;
    }
  }
  memo.set(key, raw); return raw;
}

function civicMultiplier(state, townId) {
  let m = 1;
  if (state.civicUnlocked[townId].has('rec-center')) m *= 1.2;
  if (state.civicUnlocked[townId].has('school')) m *= 1.5;
  if (state.civicUnlocked[townId].has('library')) m *= 1.5;
  return m;
}

function townEntelootRate(state, town) {
  let rateRed = 0;
  if (state.civicUnlocked[town.id].has('police-station')) rateRed += 2;
  return Math.max(1, town.trickle.rate - rateRed);
}

function nextCycleTick(tick, rate) {
  return (Math.floor(tick / rate) + 1) * rate;
}

class GameState {
  constructor(cfg, paths) {
    this.cfg = cfg; this.paths = paths;
    this.tick = 0; this.location = cfg.starting_town || cfg.towns[0].id;
    this.inventory = {}; this.enteloot = cfg.starting_enteloot || 0;
    this.score = 0; this.log = []; this.actions = [];
    this.tools = new Set();
    this.townUpgrades = {}; this.civicUnlocked = {}; this.trickleCollected = {};
    this.upkeepExpiry = {};
    this.lastCollectTick = 0;
    for (const t of cfg.towns) {
      this.townUpgrades[t.id] = new Set();
      this.civicUnlocked[t.id] = new Set();
      this.trickleCollected[t.id] = 0;
      this.upkeepExpiry[t.id] = 0;
    }
  }
  remainingTicks() { return this.cfg.total_ticks - this.tick; }
  collectTrickle(uptoTick) {
    const fromTick = this.lastCollectTick;
    if (uptoTick <= fromTick) return;
    for (const t of this.cfg.towns) {
      const m = civicMultiplier(this, t.id);
      const rate = townEntelootRate(this, t);
      let cycleTick = (Math.floor(fromTick / rate) + 1) * rate;
      while (cycleTick <= uptoTick) {
        let amount = t.trickle.amount * m;
        if ((this.upkeepExpiry[t.id] || 0) >= cycleTick) amount *= 2;
        const gained = Math.floor(amount);
        if (gained > 0) {
          this.enteloot += gained;
          this.trickleCollected[t.id] += gained;
        }
        cycleTick += rate;
      }
    }
    this.lastCollectTick = uptoTick;
  }
  advanceTicks(n) {
    if (n <= 0) return;
    this.tick += n;
    this.collectTrickle(this.tick);
  }
  add(item, qty) { this.inventory[item] = (this.inventory[item] || 0) + qty; }
  consume(costs, mult = 1) { for (const [item, amt] of Object.entries(costs)) this.inventory[item] -= amt * mult; }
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
    return this.enteloot + this.inventoryValue() + this.score + (spread * 250);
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
  if (!hops || hops.length === 0) return false;

  for (const hop of hops) {
    if (hop.ticks > state.remainingTicks() || state.enteloot < hop.toll) return false;
    state.advanceTicks(hop.ticks);
    if (!spendEnteloot(state, hop.toll)) return false;
    state.location = hop.to;
    const action = { type: 'travel', destination: hop.to };
    if (hop.fast) action.fast = true;
    state.actions.push(action);
    state.log.push(`t=${state.tick}: travel -> ${hop.to}${hop.fast ? ' (fast)' : ''}`);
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
  state.log.push(`t=${state.tick}: gathered ${gathers * yld} ${resource} at ${node.id}`);
  return true;
}

function executeUpkeep(state, town) {
  if (state.location !== town.id && !travelTo(state, town.id)) return false;
  if (UPKEEP_TICKS > state.remainingTicks()) return false;
  state.advanceTicks(UPKEEP_TICKS);
  state.upkeepExpiry[town.id] = state.tick + UPKEEP_DURATION;
  state.actions.push({ type: 'upkeep' });
  state.log.push(`t=${state.tick}: upkeep at ${town.id} (expires ${state.upkeepExpiry[town.id]})`);
  return true;
}

function planUpkeep(state, town) {
  const rate = townEntelootRate(state, town);
  const next = nextCycleTick(state.tick, rate);
  if (next > state.cfg.total_ticks) return null;
  if ((state.upkeepExpiry[town.id] || 0) >= next) return null;

  const { ticks: travel, toll } = pathMetrics(state, state.location, town.id);
  if (travel === Infinity || state.enteloot < toll) return null;

  const actionTicks = travel + UPKEEP_TICKS;
  if (actionTicks > state.remainingTicks()) return null;
  const ticksUntil = next - state.tick;
  if (actionTicks > ticksUntil) return null;

  const completeTick = state.tick + actionTicks;
  if (completeTick + UPKEEP_DURATION < next) return null;

  const slack = ticksUntil - travel;
  const inWindow = slack >= UPKEEP_WINDOW_MIN && slack <= UPKEEP_WINDOW_MAX;
  const m = civicMultiplier(state, town.id);
  const bonus = Math.floor(town.trickle.amount * m);

  return { town, travel, toll, ticks: actionTicks, ticksUntil, slack, inWindow, bonus, next };
}

function pickUpkeepTarget(state, urgentOnly) {
  let best = null;
  let bestScore = -Infinity;
  for (const town of state.cfg.towns) {
    const plan = planUpkeep(state, town);
    if (!plan) continue;
    if (urgentOnly && !plan.inWindow && plan.slack > UPKEEP_WINDOW_MAX) continue;
    const score = (plan.inWindow ? 1e9 : 0) + plan.bonus / Math.max(1, plan.ticks) - plan.travel * 0.01;
    if (score > bestScore) {
      bestScore = score;
      best = plan;
    }
  }
  return best;
}

function tryUrgentUpkeep(state) {
  const plan = pickUpkeepTarget(state, true);
  if (!plan) return false;
  if (!plan.inWindow && plan.slack > UPKEEP_WINDOW_MAX) return false;
  return executeUpkeep(state, plan.town);
}

function ensureItem(state, itemName, targetQty, targetTownId) {
  const cfg = state.cfg;
  if (cfg.tools[itemName]) {
    if (state.tools.has(itemName)) return true;
    return craftTool(state, itemName, targetTownId);
  }

  const currentQty = state.inventory[itemName] || 0;
  if (currentQty >= targetQty) return true;
  const deficit = targetQty - currentQty;

  if (cfg.prices[itemName]) {
    let bestOption = null;
    let bestScore = Infinity;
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
      const gatherTicks = gathers * perAction;
      const totalTicks = dist + gatherTicks;
      const score = effectiveCost(totalTicks, toll);
      if (score < bestScore && totalTicks <= state.remainingTicks()) {
        bestScore = score;
        bestOption = { type: 'gather', target: node.id, node, dist, toll, gathers, ticks: gatherTicks, gained: gathers * yld };
      }
    }

    if (buyPrice != null) {
      const buyCost = deficit * buyPrice;
      if (buyCost <= state.enteloot) {
        for (const town of cfg.towns.filter(t => townProduces(t, itemName))) {
          const { ticks: dist, toll } = pathMetrics(state, state.location, town.id);
          if (dist === Infinity || (state.enteloot - toll) < buyCost) continue;
          const totalTicks = dist + cfg.transactionTicks;
          const score = effectiveCost(totalTicks, toll);
          if (score < bestScore && totalTicks <= state.remainingTicks()) {
            bestScore = score;
            bestOption = { type: 'buy', target: town.id, dist, toll, cost: buyCost };
          }
        }
      }
    }

    if (!bestOption) return false;
    if (bestOption.dist > 0 && !travelTo(state, bestOption.target)) return false;

    if (bestOption.type === 'gather') {
      return doGather(state, bestOption.node, bestOption.gathers);
    }
    if (!spendEnteloot(state, bestOption.cost)) return false;
    state.advanceTicks(cfg.transactionTicks); state.add(itemName, deficit);
    state.actions.push({ type: 'buy', item: itemName, quantity: deficit });
    state.log.push(`t=${state.tick}: bought ${deficit} ${itemName} at ${bestOption.target}`);
    return true;
  }

  const recipe = cfg.craftedGoods[itemName] || cfg.components[itemName];
  if (!recipe) return false;

  for (const [ing, amt] of Object.entries(recipe.costs)) {
    const need = (state.inventory[ing] || 0) + amt * deficit;
    if (!ensureItem(state, ing, need, targetTownId)) return false;
  }

  if (!travelTo(state, targetTownId)) return false;

  const town = cfg.towns.find(t => t.id === targetTownId);
  const perTicks = craftTicksFor(state, town, itemName);
  const totalTicks = perTicks * deficit;
  if (totalTicks > state.remainingTicks()) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if ((state.inventory[ing] || 0) < amt * deficit) return false;
  }

  state.advanceTicks(totalTicks); state.consume(recipe.costs, deficit); state.add(itemName, deficit);
  state.actions.push({ type: 'craft', item: itemName, quantity: deficit });
  state.log.push(`t=${state.tick}: crafted ${deficit}x ${itemName} at ${targetTownId}`);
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
  const ticks = craftTicksFor(state, town, itemName);
  if (ticks > state.remainingTicks()) return false;
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if ((state.inventory[ing] || 0) < amt) return false;
  }

  state.advanceTicks(ticks);
  state.consume(recipe.costs, 1);
  applyToolBuff(state, itemName);
  state.actions.push({ type: 'craft', item: itemName, quantity: 1 });
  state.log.push(`t=${state.tick}: crafted 1x ${itemName} at ${townId}`);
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
  for (const [ing, amt] of Object.entries(up.costs)) if (!ensureItem(state, ing, amt, town.id)) return false;

  if (!travelTo(state, town.id) || state.cfg.buildTicks > state.remainingTicks()) return false;
  if (state.enteloot < up.enteloot) return false;

  state.advanceTicks(state.cfg.buildTicks); state.consume(up.costs, 1);
  if (!spendEnteloot(state, up.enteloot)) return false;
  state.score += up.score; state.townUpgrades[town.id].add(name);
  town.trickle.amount *= 2;
  state.actions.push({ type: 'build', upgrade: name });
  state.log.push(`t=${state.tick}: BUILD ${name} at ${town.id}`);
  return true;
}

function buildCivicUpgrade(state, town, name) {
  const up = state.cfg.civicUpgrades[name];
  if (state.civicUnlocked[town.id].has(name) || state.enteloot < up.enteloot) return false;
  if (!civicRequirementMet(state, town, up)) return false;

  for (const [ing, amt] of Object.entries(up.costs)) if (!ensureItem(state, ing, amt, town.id)) return false;

  if (!travelTo(state, town.id) || up.ticks > state.remainingTicks()) return false;
  if (state.enteloot < up.enteloot) return false;

  state.advanceTicks(up.ticks); state.consume(up.costs, 1);
  if (!spendEnteloot(state, up.enteloot)) return false;
  state.score += up.score; state.civicUnlocked[town.id].add(name);
  state.actions.push({ type: 'build', upgrade: name });
  state.log.push(`t=${state.tick}: BUILD CIVIC ${name} at ${town.id}`);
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
  const dest = bestSellTown(state, item);
  if (!dest) return false;
  if (dest.ticks > 0 && !travelTo(state, dest.town.id)) return false;
  if (state.cfg.transactionTicks > state.remainingTicks()) return false;
  state.advanceTicks(state.cfg.transactionTicks);
  state.enteloot += qty * dest.price;
  state.inventory[item] -= qty;
  state.actions.push({ type: 'sell', item, quantity: qty });
  state.log.push(`t=${state.tick}: sold ${qty} ${item} @ ${dest.price}`);
  return true;
}

function liquidate(state) {
  const entries = Object.entries(state.inventory).filter(([, q]) => q > 0);
  entries.sort((a, b) => (b[1] * ((state.cfg.prices[b[0]] && state.cfg.prices[b[0]].sell) || 20)) -
    (a[1] * ((state.cfg.prices[a[0]] && state.cfg.prices[a[0]].sell) || 20)));
  for (const [item, qty] of entries) {
    if (state.remainingTicks() <= 1) break;
    tryUrgentUpkeep(state);
    sellItem(state, item, state.inventory[item] || qty);
  }
}

function toolRush(state) {
  if (state.tools.has('boots') && state.tools.has('pickaxe')) return;

  const mine = nearestMine(state);
  const craftTown = nearestAffinityTown(state);
  if (!mine || !craftTown) return;

  if (state.location !== mine.id) travelTo(state, mine.id);
  if (!ensureItem(state, 'iron-fittings', 4, craftTown.id)) return;
  if (!ensureItem(state, 'rope', 2, craftTown.id)) return;
  if (!ensureItem(state, 'planks', 2, craftTown.id)) return;

  if (!travelTo(state, craftTown.id)) return;
  craftTool(state, 'boots', craftTown.id);
  craftTool(state, 'pickaxe', craftTown.id);
}

function infrastructureRush(state) {
  for (const town of state.cfg.towns) {
    if (state.remainingTicks() < 200) break;
    tryUrgentUpkeep(state);
    for (const name of Object.keys(state.cfg.productionUpgrades)) {
      if (state.townUpgrades[town.id].size >= 2) break;
      const up = state.cfg.productionUpgrades[name];
      marketLoop(state, (s) => s.enteloot >= up.enteloot + 400, 8);
      buildProductionUpgrade(state, town, name);
    }
    for (const name of Object.keys(state.cfg.civicUpgrades)) {
      if (state.remainingTicks() < 200) break;
      const up = state.cfg.civicUpgrades[name];
      marketLoop(state, (s) => s.enteloot >= up.enteloot + 300, 6);
      buildCivicUpgrade(state, town, name);
    }
  }
}

function estimateRecipeValue(state, town, name, recipe) {
  const price = town.itemRates && town.itemRates[name];
  if (!price) return 0;
  const raw = resolveRawCost(state.cfg, name, 1);
  let inputValue = 0;
  for (const [res, amt] of Object.entries(raw)) {
    inputValue += (state.cfg.prices[res] ? state.cfg.prices[res].sell : 0) * amt;
  }
  return price - inputValue;
}

function pickBestCraft(state) {
  let best = null, bestDensity = 0;
  for (const town of state.cfg.towns) {
    for (const [name, recipe] of Object.entries(state.cfg.craftedGoods)) {
      const margin = estimateRecipeValue(state, town, name, recipe);
      if (margin <= 0) continue;
      const { ticks, toll } = pathMetrics(state, state.location, town.id);
      if (ticks === Infinity) continue;
      const cTicks = craftTicksFor(state, town, name);
      const density = margin / Math.max(1, cTicks + effectiveCost(ticks, toll) * 0.05);
      if (density > bestDensity) {
        bestDensity = density;
        best = { town, name, recipe, margin, cTicks };
      }
    }
  }
  return best;
}

function generateCandidates(state) {
  const cfg = state.cfg, candidates = [], here = state.location, remaining = state.remainingTicks();
  if (remaining <= 0) return candidates;
  const gatherWindow = Math.min(24, remaining);

  const upkeepPlan = pickUpkeepTarget(state, false);
  if (upkeepPlan) {
    const valueScale = upkeepPlan.inWindow ? 1000 : 50;
    candidates.push({
      ticks: upkeepPlan.ticks,
      value: upkeepPlan.bonus * valueScale,
      apply(s) { executeUpkeep(s, upkeepPlan.town); }
    });
  }

  for (const node of cfg.nodes) {
    const nodeInfo = cfg.nodeTypes[node.type];
    if (!nodeInfo) continue;
    const { ticks: travelTicks, toll: travelToll } = pathMetrics(state, here, node.id);
    if (travelTicks === Infinity || state.enteloot < travelToll) continue;
    const perAction = gatherTicksPerAction(state, node.type);
    if (travelTicks + perAction > remaining) continue;
    const gathers = Math.max(1, Math.floor(Math.min(gatherWindow, remaining - travelTicks) / perAction));
    if (gathers <= 0) continue;
    const usableTicks = gathers * perAction;
    const yld = yieldPerGather(state, node);
    const qty = gathers * yld;
    const sell = cfg.prices[nodeInfo.resource] ? cfg.prices[nodeInfo.resource].sell : 0;
    candidates.push({
      ticks: travelTicks + usableTicks, value: qty * sell - travelToll,
      apply(s) {
        if (travelTicks > 0) travelTo(s, node.id);
        doGather(s, node, gathers);
      }
    });
  }

  const currentTown = cfg.towns.find(t => t.id === here);
  if (currentTown) {
    for (const [name, recipe] of Object.entries(cfg.craftedGoods)) {
      const maxByStock = Math.min(...Object.entries(recipe.costs).map(([ing, amt]) => Math.floor((state.inventory[ing] || 0) / amt)));
      if (maxByStock > 0) {
        const perTicks = craftTicksFor(state, currentTown, name);
        const batch = Math.min(maxByStock, Math.floor(remaining / perTicks));
        if (batch > 0) {
          const unitPrice = (currentTown.itemRates && currentTown.itemRates[name]) || 0;
          const sellTicks = unitPrice ? cfg.transactionTicks : 0;
          candidates.push({
            ticks: batch * perTicks + sellTicks, value: batch * unitPrice,
            apply(s) {
              s.advanceTicks(batch * perTicks); s.consume(recipe.costs, batch); s.add(name, batch);
              s.actions.push({ type: 'craft', item: name, quantity: batch });
              if (unitPrice) sellItem(s, name, batch);
            }
          });
        }
      }
    }
  }

  for (const [item, qty] of Object.entries(state.inventory)) {
    if (qty <= 0) continue;
    const dest = bestSellTown(state, item);
    if (!dest) continue;
    candidates.push({
      ticks: dest.ticks + cfg.transactionTicks, value: qty * dest.price - dest.toll,
      apply(s) { sellItem(s, item, s.inventory[item] || qty); }
    });
  }
  return candidates;
}

function marketLoop(state, stopFn = null, maxCycles = 50) {
  let cycles = 0;
  while (state.remainingTicks() > 40 && cycles < maxCycles) {
    if (stopFn && stopFn(state)) break;
    cycles++;

    if (tryUrgentUpkeep(state)) continue;

    const craft = pickBestCraft(state);
    if (craft && craft.margin >= 20) {
      const batch = 6;
      let ok = true;
      for (const [ing, amt] of Object.entries(craft.recipe.costs)) {
        const need = (state.inventory[ing] || 0) + amt * batch;
        if (!ensureItem(state, ing, need, craft.town.id)) { ok = false; break; }
      }
      if (ok && travelTo(state, craft.town.id)) {
        const ticks = craft.cTicks * batch;
        if (ticks <= state.remainingTicks()) {
          state.advanceTicks(ticks);
          state.consume(craft.recipe.costs, batch);
          state.add(craft.name, batch);
          state.actions.push({ type: 'craft', item: craft.name, quantity: batch });
          sellItem(state, craft.name, batch);
          continue;
        }
      }
    }

    const candidates = generateCandidates(state).filter(c => c.ticks <= state.remainingTicks() && c.ticks > 0);
    if (candidates.length === 0) break;
    candidates.sort((a, b) => (b.value / b.ticks) - (a.value / a.ticks));
    if (candidates[0].value <= 0) break;
    candidates[0].apply(state);
  }
  return state;
}

function greedyRollout(state, stopFn = null) {
  return marketLoop(state, stopFn, 8000);
}

function solve(cfg = gameConfig) {
  const cloned = JSON.parse(JSON.stringify(cfg));
  const state = new GameState(cloned, allPairsShortestPaths(cloned, false));
  toolRush(state);
  tryUrgentUpkeep(state);
  infrastructureRush(state);
  greedyRollout(state);
  liquidate(state);
  return state;
}

module.exports = {
  solve, gameConfig, GameState, allPairsShortestPaths, recomputePaths, toolRush, executeUpkeep
};
