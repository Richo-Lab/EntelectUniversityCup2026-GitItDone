'use strict';

const gameConfig = {
  total_ticks: 5000,
  prices: {
    wheat: { sell: 2, buy: 4 }, wood: { sell: 3, buy: 5 }, stone: { sell: 3, buy: 5 },
    clay: { sell: 4, buy: 6 }, fish: { sell: 4, buy: 6 }, sheep: { sell: 5, buy: 8 }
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
    nets: { costs: { rope: 1, fencing: 1 } }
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
    school: { costs: { bricks: 6, planks: 3, kiln_glass: 2 }, enteloot: 2000, ticks: 5, score: 5000, requires: 'rec_center' },
    library: { costs: { bricks: 5, planks: 5, kiln_glass: 2 }, enteloot: 2500, ticks: 5, score: 6000, requires: 'school' }
  },
  buildTicks: 3, craftTicks: 2, affinityCraftTicks: 1, transactionTicks: 1
};

// --- GRAPH & PATHFINDING ---
function buildGraph(cfg) {
  const adj = new Map();
  const addNode = (id) => { if (!adj.has(id)) adj.set(id, []); };
  cfg.towns.forEach(t => addNode(t.id));
  cfg.nodes.forEach(n => addNode(n.id));
  for (const e of cfg.edges) {
    addNode(e.from); addNode(e.to);
    adj.get(e.from).push({ to: e.to, weight: e.weight, toll: e.toll || 0 });
    adj.get(e.to).push({ to: e.from, weight: e.weight, toll: e.toll || 0 });
  }
  return adj;
}

function allPairsShortestPaths(cfg) {
  const adj = buildGraph(cfg);
  const table = new Map();
  for (const source of adj.keys()) {
    const dist = new Map([[source, 0]]), toll = new Map([[source, 0]]), queue = [[0, source]];
    const visited = new Set();
    while (queue.length) {
      queue.sort((a, b) => a[0] - b[0]);
      const [d, u] = queue.shift();
      if (visited.has(u)) continue;
      visited.add(u);
      for (const { to, weight, toll: t } of (adj.get(u) || [])) {
        const nd = d + weight;
        if (!dist.has(to) || nd < dist.get(to)) {
          dist.set(to, nd); toll.set(to, (toll.get(u) || 0) + t);
          queue.push([nd, to]);
        }
      }
    }
    table.set(source, { dist, toll });
  }
  return table;
}

function resolveRawCost(cfg, itemName, qty = 1, memo = new Map()) {
  const key = itemName + ':' + qty;
  if (memo.has(key)) return memo.get(key);
  const raw = {};
  const recipe = cfg.craftedGoods[itemName] || cfg.components[itemName];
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
    this.townUpgrades = {}; this.civicUnlocked = {}; this.trickleCollected = {};
    for (const t of cfg.towns) {
      this.townUpgrades[t.id] = new Set(); this.civicUnlocked[t.id] = new Set(); this.trickleCollected[t.id] = 0;
    }
  }
  remainingTicks() { return this.cfg.total_ticks - this.tick; }
  collectTrickle(uptoTick) {
    for (const t of this.cfg.towns) {
      let m = 1; if (this.civicUnlocked[t.id].has('rec_center')) m *= 1.2; if (this.civicUnlocked[t.id].has('library')) m *= 1.5;
      let rateRed = this.civicUnlocked[t.id].has('school') ? 2 : 0;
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

// --- CORE ACTIONS ---
function travelTo(state, targetId) {
  if (state.location === targetId) return true;
  const info = state.paths.get(state.location);
  const ticks = info.dist.get(targetId), toll = info.toll.get(targetId) || 0;
  if (ticks === undefined || ticks > state.remainingTicks() || state.enteloot < toll) return false;
  state.advanceTicks(ticks); state.enteloot -= toll; state.location = targetId;
  state.actions.push({ type: "travel", destination: targetId });
  state.log.push(`t=${state.tick}: travel -> ${targetId}`);
  return true;
}

function ensureItem(state, itemName, targetQty, targetTownId) {
  const cfg = state.cfg;
  const currentQty = state.inventory[itemName] || 0;
  if (currentQty >= targetQty) return true;
  const deficit = targetQty - currentQty;

  // --- ACQUIRE RAW RESOURCES ---
  if (cfg.prices[itemName]) {
    let bestOption = null;
    let minTicks = Infinity;

    // 1. Gather from Nodes
    const nodeType = Object.entries(cfg.nodeTypes).find(([, info]) => info.resource === itemName)?.[0];
    if (nodeType) {
      for (const node of cfg.nodes.filter(n => n.type === nodeType)) {
        const dist = state.location === node.id ? 0 : (state.paths.get(state.location)?.dist.get(node.id) ?? Infinity);
        const toll = state.location === node.id ? 0 : (state.paths.get(state.location)?.toll.get(node.id) ?? 0);
        if (dist === Infinity || state.enteloot < toll) continue;

        const yieldPer2 = cfg.nodeTypes[node.type].yieldPer2Ticks;
        const gatherTicks = Math.ceil(deficit / yieldPer2) * 2;
        const totalTicks = dist + gatherTicks;
        if (totalTicks < minTicks && totalTicks <= state.remainingTicks()) {
          minTicks = totalTicks;
          bestOption = { type: 'gather', target: node.id, dist, toll, ticks: gatherTicks, gained: (gatherTicks/2)*yieldPer2 };
        }
      }
    }

    // 2. Buy from producing Towns
    const buyCost = deficit * cfg.prices[itemName].buy;
    if (buyCost <= state.enteloot) {
      for (const town of cfg.towns.filter(t => t.produces && t.produces.includes(itemName))) {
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

    if (!bestOption) return false;

    // Execute Acquisition
    if (bestOption.dist > 0 && !travelTo(state, bestOption.target)) return false;

    if (bestOption.type === 'gather') {
      state.advanceTicks(bestOption.ticks); state.add(itemName, bestOption.gained);
      for (let i = 0; i < bestOption.ticks / 2; i++) state.actions.push({ type: "gather" });
      state.log.push(`t=${state.tick}: gathered ${bestOption.gained} ${itemName} at ${bestOption.target}`);
    } else {
      state.advanceTicks(cfg.transactionTicks); state.enteloot -= bestOption.cost; state.add(itemName, deficit);
      state.actions.push({ type: "buy", item: itemName, quantity: deficit });
      state.log.push(`t=${state.tick}: bought ${deficit} ${itemName} at ${bestOption.target}`);
    }
    return true;
  }

  // --- ACQUIRE CRAFTED COMPONENTS ---
  const recipe = cfg.craftedGoods[itemName] || cfg.components[itemName];
  if (!recipe) return false;

  // Resolve base inputs first
  const rawTotals = resolveRawCost(cfg, itemName, deficit);
  for (const [res, amt] of Object.entries(rawTotals)) {
    if (!ensureItem(state, res, (state.inventory[res] || 0) + amt, targetTownId)) return false;
  }

  // Must return to a town to craft
  if (!travelTo(state, targetTownId)) return false;

  const town = cfg.towns.find(t => t.id === targetTownId);
  const perTicks = (town && town.affinity === itemName) ? cfg.affinityCraftTicks : cfg.craftTicks;
  const totalTicks = perTicks * deficit;
  
  if (totalTicks > state.remainingTicks()) return false;

  state.advanceTicks(totalTicks); state.consume(recipe.costs, deficit); state.add(itemName, deficit);
  state.actions.push({ type: "craft", item: itemName, quantity: deficit });
  state.log.push(`t=${state.tick}: crafted ${deficit}x ${itemName} at ${targetTownId}`);
  return true;
}

function buildProductionUpgrade(state, town, name) {
  const up = state.cfg.productionUpgrades[name];
  if (state.townUpgrades[town.id].has(name) || state.enteloot < up.enteloot) return false;
  for (const [ing, amt] of Object.entries(up.costs)) if (!ensureItem(state, ing, amt, town.id)) return false;
  
  if (!travelTo(state, town.id) || state.cfg.buildTicks > state.remainingTicks()) return false;
  
  state.advanceTicks(state.cfg.buildTicks); state.consume(up.costs, 1);
  state.enteloot -= up.enteloot; state.score += up.score; state.townUpgrades[town.id].add(name);
  town.trickle.amount *= 2; 
  state.actions.push({ type: "build", upgrade: name });
  state.log.push(`t=${state.tick}: BUILD ${name} at ${town.id}`);
  return true;
}

function buildCivicUpgrade(state, town, name) {
  const up = state.cfg.civicUpgrades[name];
  if (state.civicUnlocked[town.id].has(name) || state.enteloot < up.enteloot) return false;
  const reqOk = up.requires === 'anyProduction' ? state.townUpgrades[town.id].size > 0 : state.civicUnlocked[town.id].has(up.requires);
  if (!reqOk) return false;

  for (const [ing, amt] of Object.entries(up.costs)) if (!ensureItem(state, ing, amt, town.id)) return false;
  
  if (!travelTo(state, town.id) || up.ticks > state.remainingTicks()) return false;
  
  state.advanceTicks(up.ticks); state.consume(up.costs, 1);
  state.enteloot -= up.enteloot; state.score += up.score; state.civicUnlocked[town.id].add(name);
  state.actions.push({ type: "build", upgrade: name });
  state.log.push(`t=${state.tick}: BUILD CIVIC ${name} at ${town.id}`);
  return true;
}

// --- LEVEL 2: INFRASTRUCTURE RUSH ---
function infrastructureRush(state) {
  for (const town of state.cfg.towns) {
    for (const name of Object.keys(state.cfg.productionUpgrades)) {
      if (state.townUpgrades[town.id].size > 0) continue; 
      const up = state.cfg.productionUpgrades[name];
      greedyRollout(state, (s) => s.enteloot >= up.enteloot + 300);
      buildProductionUpgrade(state, town, name);
      if (state.townUpgrades[town.id].size > 0) break; 
    }
  }
}

// --- GREEDY PROFIT ROLLOUT ---
function generateCandidates(state) {
  const cfg = state.cfg, candidates = [], here = state.location, remaining = state.remainingTicks();
  if (remaining <= 0) return candidates;

  // GATHER
  for (const node of cfg.nodes) {
    const nodeInfo = cfg.nodeTypes[node.type], travelTicks = state.paths.get(here).dist.get(node.id);
    const gatherBudget = Math.min(100, remaining - travelTicks);
    if (gatherBudget < 2) continue;
    const usableTicks = gatherBudget - (gatherBudget % 2), qty = (usableTicks / 2) * nodeInfo.yieldPer2Ticks;
    candidates.push({
      ticks: travelTicks + usableTicks, value: qty * cfg.prices[nodeInfo.resource].sell,
      apply(s) {
        if (travelTicks > 0) travelTo(s, node.id);
        s.advanceTicks(usableTicks); s.add(nodeInfo.resource, qty);
        for (let i = 0; i < usableTicks / 2; i++) s.actions.push({ type: "gather" });
      }
    });
  }

  // CRAFT (Only if currently at a town)
  const currentTown = cfg.towns.find(t => t.id === here);
  if (currentTown) {
    for (const [name, recipe] of Object.entries(cfg.craftedGoods)) {
      const maxByStock = Math.min(...Object.entries(recipe.costs).map(([ing, amt]) => Math.floor((state.inventory[ing] || 0) / amt)));
      if (maxByStock > 0) {
        const perTicks = currentTown.affinity === name ? cfg.affinityCraftTicks : cfg.craftTicks;
        const batch = Math.min(maxByStock, Math.floor(remaining / perTicks));
        if (batch > 0) {
          candidates.push({
            ticks: batch * perTicks, value: batch * recipe.sell[0],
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
  const paths = allPairsShortestPaths(cfg);
  const state = new GameState(JSON.parse(JSON.stringify(cfg)), paths);
  infrastructureRush(state);
  greedyRollout(state); 
  return state;
}

module.exports = { solve, gameConfig, GameState };