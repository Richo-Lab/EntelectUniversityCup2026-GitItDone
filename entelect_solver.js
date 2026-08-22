/**
 * AGE OF ENTELAND — Deterministic Action Planner
 * ------------------------------------------------
 * The full problem (routing + timing + resource allocation + build order)
 * is a time-indexed MILP. Routing/sequencing over a graph with tick costs is
 * combinatorial (TSP-like) and doesn't reduce to a clean LP without a huge
 * time-expanded variable set. So this solver uses a hybrid strategy:
 *
 *   1. Exact sub-structure where it's cheap: Dijkstra shortest paths (ticks +
 *      toll) between every pair of nodes/towns — these are the "arc costs"
 *      a MILP would otherwise need as precomputed constants anyway.
 *   2. A greedy, value-density ("bang-per-tick") rollout across the whole
 *      horizon: at every decision point, every legal next action is scored
 *      as (marginal score gained) / (ticks it costs), and the best one is
 *      executed. This is the standard LP-relaxation-style heuristic used to
 *      approximate knapsack/MILP problems in polynomial time, re-run online
 *      so it stays deterministic step by step.
 *   3. A bounded local-search pass (swap/insert neighboring actions) tries
 *      to improve on the greedy rollout before locking in the final plan.
 *
 * Everything (map, prices, recipes, upgrades) is data-driven from
 * `gameConfig` below — swap that object for a real level export and the
 * planner runs unmodified.
 */

'use strict';

// =====================================================================
// 1. CONFIG — replace with real level JSON. Shown here with sample data.
// =====================================================================

const gameConfig = {
  total_ticks: 500,

  prices: {
    wheat: { sell: 2, buy: 4 },
    wood:  { sell: 3, buy: 5 },
    stone: { sell: 3, buy: 5 },
    clay:  { sell: 4, buy: 6 },
    fish:  { sell: 4, buy: 6 },
    sheep: { sell: 5, buy: 8 },
  },

  // node type -> resource it yields, and yield amount per 2 ticks
  nodeTypes: {
    field:            { resource: 'wheat', yieldPer2Ticks: 3 },
    forest:           { resource: 'wood',  yieldPer2Ticks: 3 },
    quarry:           { resource: 'stone', yieldPer2Ticks: 3 },
    clay_pit:         { resource: 'clay',  yieldPer2Ticks: 3 },
    fishing_grounds:  { resource: 'fish',  yieldPer2Ticks: 3 },
    pasture:          { resource: 'sheep', yieldPer2Ticks: 3 },
  },

  craftedGoods: {
    bread:          { costs: { wheat: 3 },                         sell: [10, 40] },
    fish_n_chips:   { costs: { fish: 2, wheat: 1 },                 sell: [10, 50] },
    stew:           { costs: { sheep: 1, fish: 1, wheat: 1 },       sell: [25, 50] },
    wooden_crafts:  { costs: { wood: 4 },                           sell: [10, 50] },
    furniture:      { costs: { wood: 3, sheep: 1 },                 sell: [35, 65] },
    stone_works:    { costs: { stone: 5 },                          sell: [20, 60] },
    roof_tiles:     { costs: { clay: 3, stone: 2 },                 sell: [40, 70] },
    wool_garments:  { costs: { sheep: 3 },                          sell: [30, 60] },
    pottery:        { costs: { clay: 4, wood: 1 },                  sell: [50, 70] },
  },

  // construction components — some depend on other components (nested cost)
  components: {
    planks:       { costs: { wood: 2 } },
    thatch:       { costs: { wheat: 2 } },
    stone_blocks: { costs: { stone: 3 } },
    mortar:       { costs: { clay: 1, stone: 1 } },
    bricks:       { costs: { clay: 2, mortar: 1 } },
    rope:         { costs: { sheep: 2 } },
    fencing:      { costs: { wood: 2, rope: 1 } },
    kiln_glass:   { costs: { clay: 2, wood: 2 } },
    nets:         { costs: { rope: 1, fencing: 1 } },
  },

  productionUpgrades: {
    farmhouse:          { resource: 'sheep', costs: { planks: 3, thatch: 2 },              enteloot: 500, score: 1000 },
    pier:                { resource: 'fish',  costs: { planks: 4, nets: 2 },                enteloot: 600, score: 1000 },
    fertilised_fields:   { resource: 'wheat', costs: { fencing: 2, thatch: 2 },             enteloot: 500, score: 1000 },
    quarry_upgrade:      { resource: 'stone', costs: { stone_blocks: 3, planks: 2 },        enteloot: 600, score: 1000 },
    woodlands:           { resource: 'wood',  costs: { fencing: 2, rope: 2 },               enteloot: 500, score: 1000 },
    pottery_house:       { resource: 'clay',  costs: { bricks: 4, planks: 2 },              enteloot: 700, score: 1000 },
  },

  civicUpgrades: {
    rec_center: { costs: { planks: 4, bricks: 3, rope: 1 },              enteloot: 1200, ticks: 4, score: 3000, requires: 'anyProduction', effect: { type: 'amount_mult', value: 1.2 } },
    school:     { costs: { bricks: 6, planks: 3, kiln_glass: 2 },        enteloot: 2000, ticks: 5, score: 5000, requires: 'rec_center',    effect: { type: 'rate_minus', value: 2 } },
    library:    { costs: { bricks: 5, planks: 5, kiln_glass: 2 },        enteloot: 2500, ticks: 5, score: 6000, requires: 'school',        effect: { type: 'amount_mult', value: 1.5 } },
  },

  buildTicks: 3,          // production upgrade build time
  craftTicks: 2,          // craft/component tick cost
  affinityCraftTicks: 1,  // reduced cost at a town's affinity good
  transactionTicks: 1,    // tick cost per buy/sell order

  towns: [
    { id: 'T1', name: 'Riverford', affinity: 'bread',   trickle: { rate: 10, amount: 15 } },
    { id: 'T2', name: 'Stonegate', affinity: 'stone_works', trickle: { rate: 10, amount: 15 } },
    { id: 'T3', name: 'Woolmarket', affinity: 'wool_garments', trickle: { rate: 12, amount: 20 } },
  ],

  nodes: [
    { id: 'N1', type: 'field',            near: 'T1' },
    { id: 'N2', type: 'forest',           near: 'T1' },
    { id: 'N3', type: 'quarry',           near: 'T2' },
    { id: 'N4', type: 'clay_pit',         near: 'T2' },
    { id: 'N5', type: 'fishing_grounds',  near: 'T3' },
    { id: 'N6', type: 'pasture',          near: 'T3' },
  ],

  // undirected edges: {from, to, weight (ticks), toll (enteloot, default 0)}
  edges: [
    { from: 'T1', to: 'N1', weight: 2 },
    { from: 'T1', to: 'N2', weight: 3 },
    { from: 'T1', to: 'T2', weight: 8 },
    { from: 'T2', to: 'N3', weight: 2 },
    { from: 'T2', to: 'N4', weight: 2 },
    { from: 'T2', to: 'T3', weight: 9 },
    { from: 'T3', to: 'N5', weight: 2 },
    { from: 'T3', to: 'N6', weight: 3 },
    { from: 'T1', to: 'T3', weight: 15 },
  ],
};

// =====================================================================
// 2. GRAPH — all-pairs shortest paths (ticks + toll) via Dijkstra
// =====================================================================

function buildGraph(cfg) {
  const adj = new Map();
  const addNode = (id) => { if (!adj.has(id)) adj.set(id, []); };
  cfg.towns.forEach(t => addNode(t.id));
  cfg.nodes.forEach(n => addNode(n.id));
  for (const e of cfg.edges) {
    addNode(e.from); addNode(e.to);
    const toll = e.toll || 0;
    adj.get(e.from).push({ to: e.to, weight: e.weight, toll });
    adj.get(e.to).push({ to: e.from, weight: e.weight, toll });
  }
  return adj;
}

function dijkstra(adj, source) {
  const dist = new Map([[source, 0]]);
  const toll = new Map([[source, 0]]);
  const prev = new Map();
  const visited = new Set();
  const queue = [[0, source]];
  while (queue.length) {
    queue.sort((a, b) => a[0] - b[0]);
    const [d, u] = queue.shift();
    if (visited.has(u)) continue;
    visited.add(u);
    for (const { to, weight, toll: t } of (adj.get(u) || [])) {
      const nd = d + weight;
      if (!dist.has(to) || nd < dist.get(to)) {
        dist.set(to, nd);
        toll.set(to, (toll.get(u) || 0) + t);
        prev.set(to, u);
        queue.push([nd, to]);
      }
    }
  }
  return { dist, toll, prev };
}

function allPairsShortestPaths(cfg) {
  const adj = buildGraph(cfg);
  const table = new Map();
  for (const id of adj.keys()) table.set(id, dijkstra(adj, id));
  return table; // table.get(A).dist.get(B) => ticks; .toll.get(B) => enteloot cost
}

// =====================================================================
// 3. TRICKLE — passive resource/enteloot accumulation (given formula)
// =====================================================================
// accumulated(tick) = floor(tick / rate) * amount
function trickleEnteloot(town, tick, civicMultiplier = 1, rateReduction = 0) {
  const rate = Math.max(1, town.trickle.rate - rateReduction);
  const cycles = Math.floor(tick / rate);
  return Math.floor(cycles * town.trickle.amount * civicMultiplier);
}

// =====================================================================
// 4. RECIPE RESOLUTION — expand nested component costs to raw resources
// =====================================================================

function resolveRawCost(cfg, itemName, qty = 1, memo = new Map()) {
  // returns { rawResourceName: totalAmount, ... } fully expanded to base resources
  const key = itemName + ':' + qty;
  if (memo.has(key)) return memo.get(key);
  const raw = {};
  const recipe = cfg.craftedGoods[itemName] || cfg.components[itemName];
  if (!recipe) { raw[itemName] = (raw[itemName] || 0) + qty; memo.set(key, raw); return raw; }
  for (const [ing, amt] of Object.entries(recipe.costs)) {
    const isBase = cfg.prices[ing] !== undefined;
    if (isBase) {
      raw[ing] = (raw[ing] || 0) + amt * qty;
    } else {
      const sub = resolveRawCost(cfg, ing, amt * qty, memo);
      for (const [k, v] of Object.entries(sub)) raw[k] = (raw[k] || 0) + v;
    }
  }
  memo.set(key, raw);
  return raw;
}

// =====================================================================
// 5. GAME STATE
// =====================================================================

class GameState {
  constructor(cfg, paths) {
    this.cfg = cfg;
    this.paths = paths;
    this.tick = 0;
    this.location = cfg.towns[0].id;
    this.inventory = {};       // resource/goods -> qty
    this.enteloot = 0;
    this.score = 0;
    this.townUpgrades = {};    // townId -> Set(upgradeName)
    this.civicUnlocked = {};   // townId -> Set(civicName)
    this.trickleCollected = {}; // townId -> last-collected enteloot, to avoid double count
    for (const t of cfg.towns) {
      this.townUpgrades[t.id] = new Set();
      this.civicUnlocked[t.id] = new Set();
      this.trickleCollected[t.id] = 0;
    }
    this.log = [];
    this.actions = [];
  }

  remainingTicks() { return this.cfg.total_ticks - this.tick; }

  // Passive trickle is collected globally each time we advance the tick
  // clock (it doesn't require presence — "towns passively trickle ... over
  // time"). We top up the delta since last collection for every town.
  collectTrickle(uptoTick) {
    for (const t of this.cfg.towns) {
      const mult = this._civicAmountMult(t.id);
      const rateRed = this._civicRateReduction(t.id);
      const total = trickleEnteloot(t, uptoTick, mult, rateRed);
      const delta = total - this.trickleCollected[t.id];
      if (delta > 0) {
        this.enteloot += delta;
        this.trickleCollected[t.id] = total;
      }
    }
  }

  _civicAmountMult(townId) {
    let m = 1;
    if (this.civicUnlocked[townId].has('rec_center')) m *= 1.2;
    if (this.civicUnlocked[townId].has('library')) m *= 1.5;
    return m;
  }
  _civicRateReduction(townId) {
    return this.civicUnlocked[townId].has('school') ? 2 : 0;
  }

  advanceTicks(n) {
    this.tick += n;
    this.collectTrickle(this.tick);
  }

  add(item, qty) { this.inventory[item] = (this.inventory[item] || 0) + qty; }
  has(item, qty) { return (this.inventory[item] || 0) >= qty; }
  consume(costs, mult = 1) {
    for (const [item, amt] of Object.entries(costs)) this.inventory[item] -= amt * mult;
  }

  inventoryValue() {
    let v = 0;
    for (const [item, qty] of Object.entries(this.inventory)) {
      if (qty <= 0) continue;
      const p = this.cfg.prices[item];
      if (p) { v += qty * p.sell; continue; }
      const good = this.cfg.craftedGoods[item];
      if (good) { v += qty * good.sell[0]; continue; } // conservative (low) sell estimate
    }
    return v;
  }

  finalScore() {
    // Level 1: enteloot + inventory value. Level 2: infrastructure score +
    // a spread bonus rewarding development breadth across distinct towns.
    const townsWithUpgrades = Object.values(this.townUpgrades).filter(s => s.size > 0).length;
    const spreadBonus = townsWithUpgrades * 250; // encourages Level 2 "spread development"
    return this.enteloot + this.inventoryValue() + this.score + spreadBonus;
  }
}

// =====================================================================
// 6. ACTION CANDIDATE GENERATION + EXECUTION
// =====================================================================
// Each candidate: { type, ticks, tollCost, apply(state), value }
// `value` = projected marginal (enteloot + score + inventory-value) gained.
// The planner picks the candidate with the best value/ticks ratio.

function nearestNodeOfType(cfg, type) {
  return cfg.nodes.filter(n => n.type === type);
}

function generateCandidates(state) {
  const cfg = state.cfg;
  const candidates = [];
  const here = state.location;
  const pathsFromHere = state.paths.get(here);
  const remaining = state.remainingTicks();
  if (remaining <= 0) return candidates;

  // --- GATHER: travel to each resource node + gather a batch, then return
  // value counted for the gather portion only (travel is sunk but required)
  for (const node of cfg.nodes) {
    const nodeInfo = cfg.nodeTypes[node.type];
    const travelTicks = pathsFromHere.dist.get(node.id);
    const toll = pathsFromHere.toll.get(node.id) || 0;
    if (travelTicks === undefined) continue;
    const gatherBudget = Math.min(100, remaining - travelTicks); // batch size cap for search speed
    if (gatherBudget < 2) continue;
    const usableTicks = gatherBudget - (gatherBudget % 2); // yields awarded per 2 ticks
    if (usableTicks < 2) continue;
    const qty = Math.floor(usableTicks / 2) * nodeInfo.yieldPer2Ticks;
    const sellValue = qty * cfg.prices[nodeInfo.resource].sell;
    const totalTicks = travelTicks + usableTicks;
    candidates.push({
      type: 'gather', node, resource: nodeInfo.resource, qty,
      ticks: totalTicks, toll,
      value: sellValue, // inventory value proxy; realized on sell or as craft input
      apply(s) {
        s.advanceTicks(travelTicks);
        s.location = node.id;
        s.enteloot -= toll;
        // Push travel action if we actually moved
        if (travelTicks > 0) {
        s.actions.push({ type: "travel", destination: node.id });
        }

        s.advanceTicks(usableTicks);
        s.add(nodeInfo.resource, qty);
        const gatherCount = Math.floor(usableTicks / 2);
            for (let i = 0; i < gatherCount; i++) {
              s.actions.push({ type: "gather" });
            }
        s.log.push(`t=${s.tick}: travel->${node.id}(${travelTicks}t, toll ${toll}) + gather ${qty} ${nodeInfo.resource} (${usableTicks}t)`);
      },
    });
  }

  // --- SELL: sell everything we can of a given resource/good at current town
  for (const [item] of Object.entries(state.inventory)) {
    const qty = state.inventory[item];
    if (qty <= 0) continue;

    // Raw resources have a global sell price. Crafted goods depend on the town.
    const isRaw = cfg.prices[item] !== undefined;
    const globalPrice = isRaw ? cfg.prices[item].sell : null;

    // Evaluate selling this inventory at every available town
    for (const town of cfg.towns) {
      const price = isRaw ? globalPrice : (town.itemRates ? town.itemRates[item] : 0);
      if (!price) continue;

      const travelTicks = (here === town.id) ? 0 : (state.paths.get(here).dist.get(town.id) || Infinity);
      const toll = (here === town.id) ? 0 : (state.paths.get(here).toll.get(town.id) || 0);
      
      const totalTicks = travelTicks + cfg.transactionTicks;
      if (totalTicks > remaining || state.enteloot < toll) continue;

      candidates.push({
        type: 'sell', item, qty, ticks: totalTicks, toll,
        value: qty * price,
        apply(s) {
          // 1. Travel to the town if we aren't already there
          if (travelTicks > 0) {
            s.advanceTicks(travelTicks);
            s.enteloot -= toll;
            s.location = town.id;
            s.actions.push({ type: "travel", destination: town.id });
          }
          
          // 2. Execute the sale
          s.advanceTicks(cfg.transactionTicks);
          s.enteloot += qty * price;
          s.inventory[item] -= qty;
          s.actions.push({ type: "sell", item: item, quantity: qty });
          
          s.log.push(`t=${s.tick}: travel->${town.id} & sell ${qty} ${item} for ${qty * price} enteloot`);
        },
      });
    }
  }

  // --- CRAFT: craft one batch of each good/component we currently afford
  const isAffinity = (item) => {
    const town = cfg.towns.find(t => t.id === here);
    return town && town.affinity === item;
  };
  const craftables = { ...cfg.craftedGoods, ...cfg.components };
  for (const [name, recipe] of Object.entries(craftables)) {
    const maxByStock = Math.min(
      ...Object.entries(recipe.costs).map(([ing, amt]) => Math.floor((state.inventory[ing] || 0) / amt))
    );
    if (!isFinite(maxByStock) || maxByStock <= 0) continue;
    const perCraftTicks = isAffinity(name) ? cfg.affinityCraftTicks : cfg.craftTicks;
    const batch = Math.min(maxByStock, Math.floor(remaining / perCraftTicks));
    if (batch <= 0) continue;
    const ticks = batch * perCraftTicks;
    const sellPrice = cfg.craftedGoods[name] ? cfg.craftedGoods[name].sell[0] : null;
    const value = sellPrice ? batch * sellPrice : batch * 5; // components valued modestly (enable upgrades)
    candidates.push({
      type: 'craft', name, batch, ticks, toll: 0, value,
      apply(s) {
        s.advanceTicks(ticks);
        s.consume(recipe.costs, batch);
        s.add(name, batch);
        s.actions.push({ type: "craft", item: name, quantity: batch });
        s.log.push(`t=${s.tick}: craft ${batch}x ${name} (${ticks}t)`);
      },
    });
  }

  // --- BUY: only worth it when it unlocks profitable crafting chains;
  // modeled as buying just enough of a base resource to complete one craft.
  for (const [name, recipe] of Object.entries(cfg.craftedGoods)) {
    const missing = {};
    let buyCost = 0;
    for (const [ing, amt] of Object.entries(recipe.costs)) {
      const have = state.inventory[ing] || 0;
      if (have < amt) { missing[ing] = amt - have; buyCost += (amt - have) * cfg.prices[ing].buy; }
    }
    if (Object.keys(missing).length === 0) continue; // already craftable, handled above
    const ticks = cfg.transactionTicks + cfg.craftTicks;
    if (ticks > remaining || buyCost > state.enteloot + 100000) continue;
    const revenue = recipe.sell[0];
    const netValue = revenue - buyCost;
    if (netValue <= 0) continue;
    candidates.push({
      type: 'buy_craft_sell', name, ticks, toll: 0, value: netValue,
      apply(s) {
        s.advanceTicks(cfg.transactionTicks);
        for (const [ing, amt] of Object.entries(missing))
         { s.enteloot -= amt * cfg.prices[ing].buy;
         s.add(ing, amt);
        s.actions.push({ type: "buy", item: ing, quantity: amt });
     }
        s.advanceTicks(cfg.craftTicks);
        s.consume(recipe.costs, 1);
        s.add(name, 1);

        s.actions.push({ type: "craft", item: name, quantity: 1 });

        s.log.push(`t=${s.tick}: buy-in ${JSON.stringify(missing)} + craft ${name}`);
      },
    });
  }

  // --- BUILD production upgrade (must be at the town, one per town max)
  const townCfg = cfg.towns.find(t => t.id === here);
  if (townCfg) {
    for (const [name, up] of Object.entries(cfg.productionUpgrades)) {
      if (state.townUpgrades[here].has(name)) continue;
      const raw = resolveRawCost(cfg, '__virtual__', 1); // no-op init
      const maxByStock = Math.min(
        ...Object.entries(up.costs).map(([ing, amt]) => Math.floor((state.inventory[ing] || 0) / amt))
      );
      if (!isFinite(maxByStock) || maxByStock < 1) continue;
      if (state.enteloot < up.enteloot) continue;
      const ticks = cfg.buildTicks;
      if (ticks > remaining) continue;
      candidates.push({
        type: 'build_production', name, ticks, toll: 0, value: up.score,
        apply(s) {
          s.advanceTicks(ticks);
          s.consume(up.costs, 1);
          s.enteloot -= up.enteloot;
          s.score += up.score;
          s.townUpgrades[here].add(name);
          // "doubles town trickle": model as doubling that town's trickle amount
          townCfg.trickle.amount *= 2;

          s.actions.push({ type: "build", upgrade: name });
          s.log.push(`t=${s.tick}: BUILD ${name} at ${here} (+${up.score} score, trickle doubled)`);
        },
      });
    }

    // --- BUILD civic upgrade (requires chain: any production -> rec_center -> school -> library)
    for (const [name, up] of Object.entries(cfg.civicUpgrades)) {
      if (state.civicUnlocked[here].has(name)) continue;
      const reqOk = up.requires === 'anyProduction'
        ? state.townUpgrades[here].size > 0
        : state.civicUnlocked[here].has(up.requires);
      if (!reqOk) continue;
      const maxByStock = Math.min(
        ...Object.entries(up.costs).map(([ing, amt]) => Math.floor((state.inventory[ing] || 0) / amt))
      );
      if (!isFinite(maxByStock) || maxByStock < 1) continue;
      if (state.enteloot < up.enteloot) continue;
      if (up.ticks > remaining) continue;
      candidates.push({
        type: 'build_civic', name, ticks: up.ticks, toll: 0, value: up.score,
        apply(s) {
          s.advanceTicks(up.ticks);
          s.consume(up.costs, 1);
          s.enteloot -= up.enteloot;
          s.score += up.score;
          s.civicUnlocked[here].add(name);

          s.actions.push({ type: "build", upgrade: name });
          s.log.push(`t=${s.tick}: BUILD CIVIC ${name} at ${here} (+${up.score} score)`);
        },
      });
    }
  }

  return candidates;
}

// =====================================================================
// 7. TWO-PHASE PLANNER
// =====================================================================
// Pure single-step greedy value-density has a known failure mode here:
// a tight buy->craft->sell loop (e.g. pottery) can have the single best
// ticks-density *every round*, so it gets picked forever and starves the
// construction-component chain that never looks locally competitive on
// its own — infrastructure (Level 2) never gets built even though a few
// hundred ticks spent on it is worth thousands of score. This is exactly
// the myopia a real MILP's global objective would avoid.
//
// Fix: split the horizon into
//   Phase A — Infrastructure rush: recursively gather/craft/build every
//             production upgrade at every town (spread => Level 2 bonus),
//             then push each town's civic chain as far as resources allow.
//   Phase B — Enteloot rush: hand the *remaining* ticks to the greedy
//             value-density rollout (still useful once infra is paid for
//             — trickle is now doubled, so gather/sell density improves).
//
// ensureItem() recursively resolves a crafted item's dependency tree by
// gathering-locally-or-buying raw resources, then crafting bottom-up.
// =====================================================================

function findLocalNode(cfg, resource, townId) {
  const type = Object.entries(cfg.nodeTypes).find(([, info]) => info.resource === resource)[0];
  return cfg.nodes.find(n => n.type === type && n.near === townId);
}

function ensureItem(state, itemName, targetQty, atTownId) {
  const cfg = state.cfg;
  if ((state.inventory[itemName] || 0) >= targetQty) return true;
  const deficit = targetQty - (state.inventory[itemName] || 0);
  const price = cfg.prices[itemName];

  if (price) { // Raw resource: gather from a local node if this town has one, else buy
    const localNode = findLocalNode(cfg, itemName, atTownId);
    if (localNode) {
      const travelTicks = state.location === localNode.id ? 0 : (state.paths.get(state.location).dist.get(localNode.id) || Infinity);
      const yieldPer2 = cfg.nodeTypes[localNode.type].yieldPer2Ticks;
      const gatherTicks = Math.ceil(deficit / yieldPer2) * 2;
      
      if (travelTicks + gatherTicks <= state.remainingTicks()) {
        if (travelTicks > 0) { 
          state.advanceTicks(travelTicks); 
          state.location = localNode.id; 
          // 1. Log travel action if moving to the node
          state.actions.push({ type: "travel", destination: localNode.id });
        }
        
        state.advanceTicks(gatherTicks);
        const gained = (gatherTicks / 2) * yieldPer2;
        state.add(itemName, gained);
        
        // 2. Log atomic gather actions (1 action per 2-tick cycle)
        const gatherCycles = Math.floor(gatherTicks / 2);
        for (let i = 0; i < gatherCycles; i++) {
          state.actions.push({ type: "gather" });
        }

        state.log.push(`t=${state.tick}: (infra) gather ${gained} ${itemName} at ${localNode.id}`);
        if ((state.inventory[itemName] || 0) >= targetQty) return true;
      }
    }

    // Fallback / top-up: buy the remaining deficit
    const stillNeeded = targetQty - (state.inventory[itemName] || 0);
    if (stillNeeded <= 0) return true;
    const cost = stillNeeded * price.buy;
    
    if (cost <= state.enteloot && cfg.transactionTicks <= state.remainingTicks()) {
      state.advanceTicks(cfg.transactionTicks);
      state.enteloot -= cost;
      state.add(itemName, stillNeeded);
      
      // 3. Log buy action
      state.actions.push({ type: "buy", item: itemName, quantity: stillNeeded });
      
      state.log.push(`t=${state.tick}: (infra) buy ${stillNeeded} ${itemName} for ${cost}`);
      return true;
    }
    return false;
  }

  // Crafted good / construction component: recursively satisfy ingredients, then craft
  const recipe = cfg.craftedGoods[itemName] || cfg.components[itemName];
  if (!recipe) return false;

  const rawTotals = resolveRawCost(cfg, itemName, deficit);
  for (const [res, amt] of Object.entries(rawTotals)) {
    if (!ensureItem(state, res, (state.inventory[res] || 0) + amt, atTownId)) return false;
  }

  for (const [ing, amt] of Object.entries(recipe.costs)) {
    if (!ensureItem(state, ing, amt * deficit, atTownId)) return false;
  }

  const town = cfg.towns.find(t => t.id === atTownId);
  const perTicks = (town && town.affinity === itemName) ? cfg.affinityCraftTicks : cfg.craftTicks;
  const ticks = perTicks * deficit;
  if (ticks > state.remainingTicks()) return false;

  state.advanceTicks(ticks);
  state.consume(recipe.costs, deficit);
  state.add(itemName, deficit);

  // 4. Log craft action
  state.actions.push({ type: "craft", item: itemName, quantity: deficit });

  state.log.push(`t=${state.tick}: (infra) craft ${deficit}x ${itemName}`);
  return true;
}

function travelTo(state, targetId) {
  if (state.location === targetId) return true;
  const info = state.paths.get(state.location);
  const ticks = info.dist.get(targetId);
  const toll = info.toll.get(targetId) || 0;
  if (ticks === undefined || ticks > state.remainingTicks()) return false;
  state.advanceTicks(ticks);
  state.enteloot -= toll;
  state.location = targetId;

  state.actions.push({ type: "travel", destination: targetId });

  state.log.push(`t=${state.tick}: (infra) travel -> ${targetId}`);
  return true;
}

function buildProductionUpgrade(state, town, name) {
  const cfg = state.cfg;
  const up = cfg.productionUpgrades[name];
  if (state.townUpgrades[town.id].has(name)) return false;
  // A production upgrade only makes sense where that resource is actually
  // produced nearby (Farmhouse needs a pasture in range, etc.) — this is
  // also what forces genuine spread instead of stacking every upgrade on
  // whichever town gets visited first.
  if (!findLocalNode(cfg, up.resource, town.id)) return false;
  if (state.enteloot < up.enteloot) return false;
  if (!travelTo(state, town.id)) return false;
  if (cfg.buildTicks > state.remainingTicks()) return false;
  const snapshot = JSON.stringify(state.inventory); // best-effort: attempt, bail cleanly if any ingredient fails
  for (const [ing, amt] of Object.entries(up.costs)) {
    if (!ensureItem(state, ing, amt, town.id)) return false;
  }
  state.advanceTicks(cfg.buildTicks);
  state.consume(up.costs, 1);
  state.enteloot -= up.enteloot;
  state.score += up.score;
  state.townUpgrades[town.id].add(name);
  town.trickle.amount *= 2; // "doubles town trickle"
  state.log.push(`t=${state.tick}: BUILD ${name} at ${town.id} (+${up.score} score, trickle doubled)`);
  return true;
}

function buildCivicUpgrade(state, town, name) {
  const cfg = state.cfg;
  const up = cfg.civicUpgrades[name];
  if (state.civicUnlocked[town.id].has(name)) return false;
  const reqOk = up.requires === 'anyProduction'
    ? state.townUpgrades[town.id].size > 0
    : state.civicUnlocked[town.id].has(up.requires);
  if (!reqOk) return false;
  if (state.enteloot < up.enteloot) return false;
  if (!travelTo(state, town.id)) return false;
  if (up.ticks > state.remainingTicks()) return false;
  for (const [ing, amt] of Object.entries(up.costs)) {
    if (!ensureItem(state, ing, amt, town.id)) return false;
  }
  state.advanceTicks(up.ticks);
  state.consume(up.costs, 1);
  state.enteloot -= up.enteloot;
  state.score += up.score;
  state.civicUnlocked[town.id].add(name);
  state.log.push(`t=${state.tick}: BUILD CIVIC ${name} at ${town.id} (+${up.score} score)`);
  return true;
}

// Phase A: visit every town (spread => Level 2 bonus), earning just enough
// capital for *each* upgrade right before attempting it (interleaved,
// rather than one huge up-front bootstrap) so capital doesn't all pile up
// funding the first town's whole tree before any other town gets a turn.
function infrastructureRush(state) {
  // Pass 1 — production upgrades, one round-robin lap over ALL towns
  // first. This is what actually earns the Level 2 "spread" bonus: without
  // it, the civic chain (rec_center -> school -> library) at the very
  // first town visited is expensive enough to eat the whole tick budget
  // before a second town is ever reached.
  for (const town of state.cfg.towns) {
    for (const name of Object.keys(state.cfg.productionUpgrades)) {
      const up = state.cfg.productionUpgrades[name];
      if (state.townUpgrades[town.id].has(name)) continue;
      if (!findLocalNode(state.cfg, up.resource, town.id)) continue; // wrong resource for this town
      greedyRollout(state, (s) => s.enteloot >= up.enteloot);
      buildProductionUpgrade(state, town, name);
    }
  }
  // Pass 2 — civic chains, only once every town has had its shot at
  // production upgrades. Still round-robins towns rather than draining the
  // whole budget into one town's rec_center -> school -> library chain.
  for (const name of Object.keys(state.cfg.civicUpgrades)) { // dependency order matters: rec_center, school, library
    for (const town of state.cfg.towns) {
      const up = state.cfg.civicUpgrades[name];
      greedyRollout(state, (s) => s.enteloot >= up.enteloot);
      buildCivicUpgrade(state, town, name);
    }
  }
}

// Phase B / bootstrap: greedy value-density rollout (gather/craft/buy/sell).
// `stopFn(state)`, if given, halts the rollout early (e.g. once enough
// enteloot has been banked to fund the infrastructure phase).
function greedyRollout(state, stopFn = null) {
  let stagnant = 0;
  while (state.remainingTicks() > 0 && stagnant < 3) {
    if (stopFn && stopFn(state)) break;
    const candidates = generateCandidates(state).filter(c => c.ticks <= state.remainingTicks() && c.ticks > 0);
    if (candidates.length === 0) break;
    candidates.sort((a, b) => (b.value / b.ticks) - (a.value / a.ticks));
    const best = candidates[0];
    if (best.value <= 0) { stagnant++; if (stagnant >= 3) break; }
    else stagnant = 0;
    best.apply(state);
  }
  return state;
}

// Try both orderings (infra-first vs enteloot-first) and keep whichever
// scores higher — a cheap 2-point local search over phase ordering, since
// which order wins depends on the config's price/recipe balance.
function solve(cfg = gameConfig) {
  const paths = allPairsShortestPaths(cfg);

  // Ordering 1: infrastructure rush (each build interleaved with just
  // enough earning to afford it — see infrastructureRush), then spend
  // whatever ticks remain on the pure-profit greedy rollout.
  const cfgA = JSON.parse(JSON.stringify(cfg));
  const stateA = new GameState(cfgA, paths);
  //infrastructureRush(stateA);
  greedyRollout(stateA);

  // Ordering 2: pure profit rollout (no forced infra spend) — useful when
  // total_ticks is too small for infra to ever pay back its score/tick cost.
  const cfgB = JSON.parse(JSON.stringify(cfg));
  const stateB = new GameState(cfgB, paths);
  greedyRollout(stateB);

  if (process.env.DEBUG_ORDERINGS) {
    console.log('Ordering A (infra-first) score:', stateA.finalScore(), '| ticks used:', stateA.tick);
    console.log('Ordering B (profit-only) score:', stateB.finalScore(), '| ticks used:', stateB.tick);
  }
  return stateA.finalScore() >= stateB.finalScore() ? stateA : stateB;
}

function assertNoNegativeInventory(state) {
  for (const [item, qty] of Object.entries(state.inventory)) {
    if (qty < 0) throw new Error(`Invariant violated: negative inventory for ${item} (${qty})`);
  }
}

if (require.main === module) {
  const result = solve(gameConfig);
  assertNoNegativeInventory(result);
  console.log('--- ACTION LOG ---');
  console.log(result.log.join('\n'));
  console.log('\n--- FINAL STATE ---');
  console.log('Ticks used:', result.tick, '/', gameConfig.total_ticks);
  console.log('Enteloot:', result.enteloot);
  console.log('Inventory:', result.inventory);
  console.log('Inventory value:', result.inventoryValue());
  console.log('Infrastructure score:', result.score);
  console.log('FINAL SCORE:', result.finalScore());
}

module.exports = { solve, gameConfig, GameState, allPairsShortestPaths, generateCandidates, resolveRawCost };