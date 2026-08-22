'use strict';

const gameConfig = {
  total_ticks: 50000,
  prices: {
    wheat: { sell: 2, buy: 4 }, wood: { sell: 3, buy: 5 }, stone: { sell: 3, buy: 5 },
    clay: { sell: 4, buy: 6 }, fish: { sell: 4, buy: 6 }, sheep: { sell: 5, buy: 8 },
    ore: { sell: 6, buy: null }
  },
  craftedGoods: {
    bread: { costs: { wheat: 3 } }, fish_n_chips: { costs: { fish: 2, wheat: 1 } },
    stew: { costs: { sheep: 1, fish: 1, wheat: 1 } }, wooden_crafts: { costs: { wood: 4 } },
    furniture: { costs: { wood: 3, sheep: 1 } }, stone_works: { costs: { stone: 5 } },
    roof_tiles: { costs: { clay: 3, stone: 2 } }, wool_garments: { costs: { sheep: 3 } },
    pottery: { costs: { clay: 4, wood: 1 } }
  },
  components: {
    planks: { costs: { wood: 2 } }, thatch: { costs: { wheat: 2 } },
    stone_blocks: { costs: { stone: 3 } }, mortar: { costs: { clay: 1, stone: 1 } },
    bricks: { costs: { clay: 2, mortar: 1 } }, rope: { costs: { sheep: 2 } },
    fencing: { costs: { wood: 2, rope: 1 } }, kiln_glass: { costs: { clay: 2, wood: 2 } },
    nets: { costs: { rope: 1, fencing: 1 } },
    iron_fittings: { costs: { ore: 2, wood: 1 } }
  },
  tools: {
    boots: { costs: { iron_fittings: 2, rope: 2 } },
    pickaxe: { costs: { iron_fittings: 2, planks: 2 } }
  },
  productionUpgrades: {
    farmhouse: { resource: 'sheep', costs: { planks: 3, thatch: 2 }, enteloot: 500, score: 1000 },
    pier: { resource: 'fish', costs: { planks: 4, nets: 2 }, enteloot: 600, score: 1000 },
    fertilised_fields: { resource: 'wheat', costs: { fencing: 2, thatch: 2 }, enteloot: 500, score: 1000 },
    quarry: { resource: 'stone', costs: { stone_blocks: 3, planks: 2 }, enteloot: 600, score: 1000 },
    woodlands: { resource: 'wood', costs: { fencing: 2, rope: 2 }, enteloot: 500, score: 1000 },
    pottery_house: { resource: 'clay', costs: { bricks: 4, planks: 2 }, enteloot: 700, score: 1000 }
  },
  civicUpgrades: {
    rec_center: { costs: { planks: 4, bricks: 3, rope: 1 }, enteloot: 1200, ticks: 4, score: 3000, requires: 'anyProduction' },
    fire_station: { costs: { bricks: 5, stone_blocks: 3, rope: 2 }, enteloot: 1800, ticks: 4, score: 4000, requires: '2_production' },
    school: { costs: { bricks: 6, planks: 3, kiln_glass: 2 }, enteloot: 2000, ticks: 5, score: 5000, requires: 'rec_center' },
    police_station: { costs: { bricks: 6, stone_blocks: 4, iron_fittings: 2 }, enteloot: 2200, ticks: 5, score: 5000, requires: 'fire_station' },
    library: { costs: { bricks: 5, planks: 5, kiln_glass: 2 }, enteloot: 2500, ticks: 5, score: 6000, requires: 'school' }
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
  return Array.isArray(town.affinities) && town.affinities.some(a => a === 'crafting' || a === town.affinity);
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

// --- GRAPH & PATHFINDING ---
function buildGraph(cfg) {
  const adj = new Map();
  const addNode = (id) => { if (!adj.has(id)) adj.set(id, []); };
  (cfg.towns || []).forEach(t => addNode(t.id));
  (cfg.nodes || []).forEach(n => addNode(n.id));
  for (const e of (cfg.edges || [])) {
    addNode(e.from); addNode(e.to);
    const toll = e.toll || 0;
    const fast = e.fast === true || toll > 0;
    const edge = { to: e.to, weight: e.weight, toll, fast };
    const rev = { to: e.from, weight: e.weight, toll, fast };
    adj.get(e.from).push(edge);
    adj.get(e.to).push(rev);
  }
  return adj;
}

function allPairsShortestPaths(cfg, hasBoots = false) {
  const adj = buildGraph(cfg);
  const table = new Map();
  for (const source of adj.keys()) {
    const dist = new Map([[source, 0]]);
    const toll = new Map([[source, 0]]);
    const prev = new Map();
    const queue = [[0, source]];
    const visited = new Set();
    while (queue.length) {
      queue.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
      const [d, u] = queue.shift();
      if (visited.has(u)) continue;
      visited.add(u);
      for (const { to, weight, toll: t, fast } of (adj.get(u) || [])) {
        const stepTicks = edgeTravelTicks(weight, hasBoots);
        const nd = d + stepTicks;
        const nt = (toll.get(u) || 0) + t;
        const better = !dist.has(to) || nd < dist.get(to) ||
          (nd === dist.get(to) && nt < (toll.get(to) || 0));
        if (better) {
          dist.set(to, nd);
          toll.set(to, nt);
          prev.set(to, { from: u, to, fast, ticks: stepTicks, toll: t });
          queue.push([nd, to]);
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

// --- STATE MANAGEMENT ---
class GameState {
  constructor(cfg, paths) {
    this.cfg = cfg; this.paths = paths;
    this.tick = 0; this.location = cfg.starting_town || cfg.towns[0].id;
    this.inventory = {}; this.enteloot = cfg.starting_enteloot || 0;
    this.score = 0; this.log = []; this.actions = [];
    this.tools = new Set();
    this.townUpgrades = {}; this.civicUnlocked = {}; this.trickleCollected = {};
    for (const t of cfg.towns) {
      this.townUpgrades[t.id] = new Set(); this.civicUnlocked[t.id] = new Set(); this.trickleCollected[t.id] = 0;
    }
  }
  remainingTicks() { return this.cfg.total_ticks - this.tick; }
  collectTrickle(uptoTick) {
    for (const t of this.cfg.towns) {
      let m = 1;
      if (this.civicUnlocked[t.id].has('rec_center')) m *= 1.2;
      if (this.civicUnlocked[t.id].has('school')) m *= 1.5;
      if (this.civicUnlocked[t.id].has('library')) m *= 1.5;
      let rateRed = 0;
      if (this.civicUnlocked[t.id].has('police_station')) rateRed += 2;
      const rate = Math.max(1, t.trickle.rate - rateRed);
      const total = Math.floor(Math.floor(uptoTick / rate) * t.trickle.amount * m);
      const delta = total - this.trickleCollected[t.id];
      if (delta > 0) { this.enteloot += delta; this.trickleCollected[t.id] = total; }
    }
  }
  advanceTicks(n) { this.tick += n; this.collectTrickle(this.tick); }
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

// --- CORE ACTIONS ---
function travelTo(state, targetId) {
  if (state.location === targetId) return true;
  const info = state.paths.get(state.location);
  const ticks = info && info.dist.get(targetId);
  const toll = (info && info.toll.get(targetId)) || 0;
  if (ticks === undefined || ticks > state.remainingTicks() || state.enteloot < toll) return false;

  const hops = reconstructHops(state, state.location, targetId);
  if (!hops || hops.length === 0) return false;

  for (const hop of hops) {
    if (hop.ticks > state.remainingTicks() || state.enteloot < hop.toll) return false;
    state.advanceTicks(hop.ticks);
    if (!spendEnteloot(state, hop.toll)) return false;
    state.location = hop.to;
    const action = { type: "travel", destination: hop.to };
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

function ensureItem(state, itemName, targetQty, targetTownId) {
  const cfg = state.cfg;
  if (cfg.tools[itemName]) {
    if (state.tools.has(itemName)) return true;
    return craftTool(state, itemName, targetTownId);
  }

  const currentQty = state.inventory[itemName] || 0;
  if (currentQty >= targetQty) return true;
  const deficit = targetQty - currentQty;

  // --- ACQUIRE RAW RESOURCES ---
  if (cfg.prices[itemName]) {
    let bestOption = null;
    let minTicks = Infinity;
    const buyPrice = cfg.prices[itemName].buy;

    const matchingNodes = (cfg.nodes || []).filter(n =>
      n.resource === itemName || (cfg.nodeTypes[n.type] && cfg.nodeTypes[n.type].resource === itemName)
    );
    for (const node of matchingNodes) {
      const dist = state.location === node.id ? 0 : (state.paths.get(state.location)?.dist.get(node.id) ?? Infinity);
      const toll = state.location === node.id ? 0 : (state.paths.get(state.location)?.toll.get(node.id) ?? 0);
      if (dist === Infinity || state.enteloot < toll) continue;

      const yld = yieldPerGather(state, node);
      const perAction = gatherTicksPerAction(state, node.type);
      const gathers = Math.ceil(deficit / yld);
      const gatherTicks = gathers * perAction;
      const totalTicks = dist + gatherTicks;
      if (totalTicks < minTicks && totalTicks <= state.remainingTicks()) {
        minTicks = totalTicks;
        bestOption = { type: 'gather', target: node.id, dist, toll, gathers, ticks: gatherTicks, gained: gathers * yld };
      }
    }

    // Ore can NEVER be bought. Other resources only at towns that produce them.
    if (buyPrice != null) {
      const buyCost = deficit * buyPrice;
      if (buyCost <= state.enteloot) {
        for (const town of cfg.towns.filter(t => townProduces(t, itemName))) {
          const dist = state.location === town.id ? 0 : (state.paths.get(state.location)?.dist.get(town.id) ?? Infinity);
          const toll = state.location === town.id ? 0 : (state.paths.get(state.location)?.toll.get(town.id) ?? 0);
          if (dist === Infinity || (state.enteloot - toll) < buyCost) continue;

          const totalTicks = dist + cfg.transactionTicks;
          if (totalTicks < minTicks && totalTicks <= state.remainingTicks()) {
            minTicks = totalTicks;
            bestOption = { type: 'buy', target: town.id, dist, toll, cost: buyCost };
          }
        }
      }
    }

    if (!bestOption) return false;

    if (bestOption.dist > 0 && !travelTo(state, bestOption.target)) return false;

    if (bestOption.type === 'gather') {
      state.advanceTicks(bestOption.ticks); state.add(itemName, bestOption.gained);
      for (let i = 0; i < bestOption.gathers; i++) state.actions.push({ type: "gather" });
      state.log.push(`t=${state.tick}: gathered ${bestOption.gained} ${itemName} at ${bestOption.target}`);
    } else {
      if (!spendEnteloot(state, bestOption.cost)) return false;
      state.advanceTicks(cfg.transactionTicks); state.add(itemName, deficit);
      state.actions.push({ type: "buy", item: itemName, quantity: deficit });
      state.log.push(`t=${state.tick}: bought ${deficit} ${itemName} at ${bestOption.target}`);
    }
    return true;
  }

  // --- ACQUIRE CRAFTED COMPONENTS ---
  const recipe = cfg.craftedGoods[itemName] || cfg.components[itemName];
  if (!recipe) return false;

  const rawTotals = resolveRawCost(cfg, itemName, deficit);
  for (const [res, amt] of Object.entries(rawTotals)) {
    if (!ensureItem(state, res, (state.inventory[res] || 0) + amt, targetTownId)) return false;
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
  state.actions.push({ type: "craft", item: itemName, quantity: deficit });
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
  state.actions.push({ type: "craft", item: itemName, quantity: 1 });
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
  state.actions.push({ type: "build", upgrade: name });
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
  state.actions.push({ type: "build", upgrade: name });
  state.log.push(`t=${state.tick}: BUILD CIVIC ${name} at ${town.id}`);
  return true;
}

function nearestByDist(state, ids) {
  let best = null, bestD = Infinity;
  for (const id of ids) {
    const d = state.location === id ? 0 : (state.paths.get(state.location)?.dist.get(id) ?? Infinity);
    const toll = state.location === id ? 0 : (state.paths.get(state.location)?.toll.get(id) ?? 0);
    if (d === Infinity || state.enteloot < toll) continue;
    if (d < bestD) { bestD = d; best = id; }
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

// --- PHASE 0: TOOL RUSH ---
function toolRush(state) {
  if (state.tools.has('boots') && state.tools.has('pickaxe')) return;

  const mine = nearestMine(state);
  const craftTown = nearestAffinityTown(state);
  if (!mine || !craftTown) return;

  // Mine ore first (cannot be bought), then cover remaining raws for:
  // 4x iron_fittings (ore:8, wood:4), 2x rope (sheep:4), 2x planks (wood:4)
  if (!travelTo(state, mine.id)) return;
  if (!ensureItem(state, 'ore', 8, craftTown.id)) return;
  if (!ensureItem(state, 'wood', 8, craftTown.id)) return;
  if (!ensureItem(state, 'sheep', 4, craftTown.id)) return;

  if (!ensureItem(state, 'iron_fittings', 4, craftTown.id)) return;
  if (!ensureItem(state, 'rope', 2, craftTown.id)) return;
  if (!ensureItem(state, 'planks', 2, craftTown.id)) return;

  if (!travelTo(state, craftTown.id)) return;
  craftTool(state, 'boots', craftTown.id);
  craftTool(state, 'pickaxe', craftTown.id);
}

// --- LEVEL 3: INFRASTRUCTURE RUSH ---
function infrastructureRush(state) {
  for (const town of state.cfg.towns) {
    for (const name of Object.keys(state.cfg.productionUpgrades)) {
      if (state.townUpgrades[town.id].size >= 2) break;
      const up = state.cfg.productionUpgrades[name];
      greedyRollout(state, (s) => s.enteloot >= up.enteloot + 300);
      buildProductionUpgrade(state, town, name);
    }
    for (const name of Object.keys(state.cfg.civicUpgrades)) {
      const up = state.cfg.civicUpgrades[name];
      greedyRollout(state, (s) => s.enteloot >= up.enteloot + 200);
      buildCivicUpgrade(state, town, name);
    }
  }
}

// --- GREEDY PROFIT ROLLOUT ---
function generateCandidates(state) {
  const cfg = state.cfg, candidates = [], here = state.location, remaining = state.remainingTicks();
  if (remaining <= 0) return candidates;

  // GATHER
  for (const node of cfg.nodes) {
    const nodeInfo = cfg.nodeTypes[node.type];
    if (!nodeInfo) continue;
    const travelTicks = state.paths.get(here).dist.get(node.id);
    const travelToll = state.paths.get(here).toll.get(node.id) || 0;
    if (travelTicks === undefined || state.enteloot < travelToll) continue;
    const perAction = gatherTicksPerAction(state, node.type);
    const gatherBudget = Math.min(100, remaining - travelTicks);
    if (gatherBudget < perAction) continue;
    const gathers = Math.floor(gatherBudget / perAction);
    const usableTicks = gathers * perAction;
    const yld = yieldPerGather(state, node);
    const qty = gathers * yld;
    const sell = cfg.prices[nodeInfo.resource] ? cfg.prices[nodeInfo.resource].sell : 0;
    candidates.push({
      ticks: travelTicks + usableTicks, value: qty * sell,
      apply(s) {
        if (travelTicks > 0) travelTo(s, node.id);
        s.advanceTicks(usableTicks); s.add(nodeInfo.resource, qty);
        for (let i = 0; i < gathers; i++) s.actions.push({ type: "gather" });
      }
    });
  }

  // CRAFT (Only if currently at a town)
  const currentTown = cfg.towns.find(t => t.id === here);
  if (currentTown) {
    for (const [name, recipe] of Object.entries(cfg.craftedGoods)) {
      const maxByStock = Math.min(...Object.entries(recipe.costs).map(([ing, amt]) => Math.floor((state.inventory[ing] || 0) / amt)));
      if (maxByStock > 0) {
        const perTicks = craftTicksFor(state, currentTown, name);
        const batch = Math.min(maxByStock, Math.floor(remaining / perTicks));
        if (batch > 0) {
          const unitPrice = (currentTown.itemRates && currentTown.itemRates[name]) || (recipe.sell && recipe.sell[0]) || 0;
          candidates.push({
            ticks: batch * perTicks, value: batch * unitPrice,
            apply(s) {
              s.advanceTicks(batch * perTicks); s.consume(recipe.costs, batch); s.add(name, batch);
              s.actions.push({ type: "craft", item: name, quantity: batch });
            }
          });
        }
      }
    }
  }

  // SELL
  for (const [item, qty] of Object.entries(state.inventory)) {
    if (qty <= 0) continue;
    const isRaw = cfg.prices[item] !== undefined, globalPrice = isRaw ? cfg.prices[item].sell : null;
    for (const town of cfg.towns) {
      const price = isRaw ? globalPrice : (town.itemRates ? town.itemRates[item] : 0);
      if (!price) continue;
      const travelTicks = (here === town.id) ? 0 : state.paths.get(here).dist.get(town.id);
      const travelToll = (here === town.id) ? 0 : (state.paths.get(here).toll.get(town.id) || 0);
      if (travelTicks === undefined || state.enteloot < travelToll) continue;
      if (travelTicks + cfg.transactionTicks > remaining) continue;
      candidates.push({
        ticks: travelTicks + cfg.transactionTicks, value: qty * price,
        apply(s) {
          if (travelTicks > 0) travelTo(s, town.id);
          s.advanceTicks(cfg.transactionTicks); s.enteloot += qty * price; s.inventory[item] -= qty;
          s.actions.push({ type: "sell", item, quantity: qty });
        }
      });
    }
  }
  return candidates;
}

function greedyRollout(state, stopFn = null) {
  let stagnant = 0;
  while (state.remainingTicks() > 0 && stagnant < 3) {
    if (stopFn && stopFn(state)) break;
    const candidates = generateCandidates(state).filter(c => c.ticks <= state.remainingTicks() && c.ticks > 0);
    if (candidates.length === 0) break;
    candidates.sort((a, b) => (b.value / b.ticks) - (a.value / a.ticks));
    if (candidates[0].value <= 0) stagnant++; else stagnant = 0;
    candidates[0].apply(state);
  }
  return state;
}

function solve(cfg = gameConfig) {
  const cloned = JSON.parse(JSON.stringify(cfg));
  const state = new GameState(cloned, allPairsShortestPaths(cloned, false));
  toolRush(state);
  infrastructureRush(state);
  greedyRollout(state);
  return state;
}

module.exports = {
  solve, gameConfig, GameState, allPairsShortestPaths, recomputePaths, toolRush
};
