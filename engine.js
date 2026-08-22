// engine.js
// Faithful simulator for Age of Enteland, Level 1 scope (travel / gather / buy / sell).
// Built to match the official spec (specification__1_.pdf) exactly, action-for-action.
//
// KEY MODELLING DECISIONS (spec is ambiguous on a few points -- documented here):
//
// 1. Trickle is GLOBAL, not location-gated.
//    Assumption 6 ("Auto storage of generated resources") says accumulated
//    production/Enteloot "are automatically assigned and accessible to the
//    player" -- and the worked trickle example ("At tick 47 the player has
//    accumulated 8 wheat and 8 sheep") never requires the player to be at
//    that town. So at any tick t, for every town:
//        cycles = floor(t / rate)
//        town's contribution = cycles * amount
//    and the player's resource/Enteloot pools are the SUM of every town's
//    contribution (plus gathered/bought minus sold/spent), independent of
//    where the player physically is. This is computed lazily (on demand)
//    rather than incrementally, so it is exact at every tick.
//
// 2. Parallel edges with identical (fast=false) status: the data has one
//    duplicate pair (N5<->N4, weights 3 and 2, both standard/no toll). Since
//    the action interface only lets the player pick a destination + fast
//    flag (not a specific weight), we resolve ties by taking the cheapest
//    edge matching the requested fast-ness. This can only help the player,
//    never hurt correctness.
//
// 3. Craft / Build / Upkeep are disabled at Level 1 (per the spec's level
//    breakdown). Submitting one is treated as an invalid action: skipped,
//    logs, costs 1 tick -- consistent with Assumption 4's handling of
//    unmet prerequisites.

const RESOURCES = {
  wheat: { sell: 2, buy: 4 },
  wood: { sell: 3, buy: 5 },
  stone: { sell: 3, buy: 5 },
  clay: { sell: 4, buy: 6 },
  fish: { sell: 4, buy: 6 },
  sheep: { sell: 5, buy: 8 },
  ore: { sell: 6, buy: null }, // cannot be bought
};

function buildGraph(routes) {
  // adjacency[vertex] = array of {to, weight, toll, fast}
  const adjacency = {};
  const addEdge = (a, b, weight, toll, fast) => {
    if (!adjacency[a]) adjacency[a] = [];
    adjacency[a].push({ to: b, weight, toll: toll || 0, fast: !!fast });
  };
  for (const r of routes) {
    const [a, b] = r.between;
    addEdge(a, b, r.weight, r.toll, r.fast);
    addEdge(b, a, r.weight, r.toll, r.fast);
  }
  return adjacency;
}

// Dijkstra shortest path by ticks (ignores tolls/fast for level 1 -- no fast routes exist there).
function shortestPaths(adjacency, source) {
  const dist = { [source]: 0 };
  const prev = {};
  const visited = new Set();
  const queue = new Set(Object.keys(adjacency));
  queue.add(source);

  while (queue.size) {
    let u = null;
    let best = Infinity;
    for (const v of queue) {
      if (dist[v] !== undefined && dist[v] < best) {
        best = dist[v];
        u = v;
      }
    }
    if (u === null) break;
    queue.delete(u);
    visited.add(u);
    const edges = adjacency[u] || [];
    for (const e of edges) {
      const alt = dist[u] + e.weight;
      if (dist[e.to] === undefined || alt < dist[e.to]) {
        dist[e.to] = alt;
        prev[e.to] = u;
      }
    }
  }
  return { dist, prev };
}

function reconstructPath(prev, source, target) {
  if (source === target) return [source];
  const path = [target];
  let cur = target;
  while (cur !== source) {
    cur = prev[cur];
    if (cur === undefined) return null; // unreachable
    path.push(cur);
  }
  return path.reverse();
}

class Simulation {
  constructor(level) {
    this.level = level; // parsed level JSON (run/towns/nodes/routes)
    this.townNames = Object.keys(level.towns);
    this.nodeIds = Object.keys(level.nodes);
    this.adjacency = buildGraph(level.routes);

    this.tick = 0;
    this.totalTicks = level.run.total_ticks;
    this.location = level.run.starting_town;
    this.startingEnteloot = level.run.starting_enteloot;

    this.spentEnteloot = 0; // manual spend (buys, tolls)
    this.gathered = {};      // resource -> units gathered manually
    this.boughtQty = {};     // resource -> units bought
    this.soldQty = {};       // resource -> units sold (raw resources only, L1)
    this.itemsSoldCount = 0;

    this.log = [];
    this.ended = false; // true once we've hit total_ticks cutoff
  }

  // ---- lazy trickle accounting ----
  trickleEnteloot(atTick) {
    let total = 0;
    for (const name of this.townNames) {
      const e = this.level.towns[name].enteloot;
      total += Math.floor(atTick / e.rate) * e.amount;
    }
    return total;
  }

  trickleResource(resource, atTick) {
    let total = 0;
    for (const name of this.townNames) {
      const t = this.level.towns[name];
      const prod = t.production;
      if (prod.resources && prod.resources[resource] !== undefined) {
        total += Math.floor(atTick / prod.rate) * prod.resources[resource];
      }
    }
    return total;
  }

  currentEnteloot() {
    return this.startingEnteloot + this.trickleEnteloot(this.tick) - this.spentEnteloot;
  }

  currentInventory(resource) {
    const trickle = this.trickleResource(resource, this.tick);
    const gathered = this.gathered[resource] || 0;
    const bought = this.boughtQty[resource] || 0;
    const sold = this.soldQty[resource] || 0;
    return trickle + gathered + bought - sold;
  }

  // ---- helpers ----
  townProduces(townName, resource) {
    const t = this.level.towns[townName];
    return !!(t.production.resources && t.production.resources[resource] !== undefined);
  }

  findEdge(from, to, fast) {
    const edges = this.adjacency[from] || [];
    const candidates = edges.filter((e) => e.to === to && !!e.fast === !!fast);
    if (!candidates.length) return null;
    // resolve duplicate parallel edges by taking the cheapest
    candidates.sort((a, b) => a.weight - b.weight);
    return candidates[0];
  }

  isNode(vertex) {
    return this.nodeIds.includes(vertex);
  }
  isTown(vertex) {
    return this.townNames.includes(vertex);
  }

  logAction(entry) {
    this.log.push({ tick: this.tick, ...entry });
  }

  // Applies the global-cutoff rule (Assumption 1): if an action's tick cost
  // would push the clock past total_ticks, it does not execute -- it's
  // skipped/logged and the clock jumps to total_ticks.
  wouldExceedBudget(tickCost) {
    return this.tick + tickCost > this.totalTicks;
  }

  invalid(reason, action) {
    this.logAction({ type: action.type, valid: false, reason, ticksSpent: 1 });
    this.tick += 1;
    if (this.tick > this.totalTicks) this.tick = this.totalTicks;
  }

  cutoff(action) {
    this.logAction({ type: action.type, valid: false, reason: 'tick-budget cutoff', ticksSpent: 0 });
    this.tick = this.totalTicks;
    this.ended = true;
  }

  execute(action) {
    if (this.ended) return; // no more actions matter, clock already at cap

    if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
      return this.invalid('malformed action', action || {});
    }

    switch (action.type) {
      case 'travel':
        return this.doTravel(action);
      case 'gather':
        return this.doGather(action);
      case 'buy':
        return this.doBuy(action);
      case 'sell':
        return this.doSell(action);
      case 'craft':
      case 'build':
      case 'upkeep':
        return this.invalid(`${action.type} disabled at this level`, action);
      default:
        return this.invalid('unknown action type', action);
    }
  }

  doTravel(action) {
    const dest = action.destination;
    if (typeof dest !== 'string') return this.invalid('missing/invalid destination', action);
    const fast = !!action.fast;
    const edge = this.findEdge(this.location, dest, fast);
    if (!edge) return this.invalid('no such route', action);

    if (this.wouldExceedBudget(edge.weight)) return this.cutoff(action);

    if (edge.toll > 0) {
      if (this.currentEnteloot() < edge.toll) return this.invalid('cannot afford toll', action);
    }

    this.tick += edge.weight;
    if (edge.toll > 0) this.spentEnteloot += edge.toll;
    this.location = dest;
    this.logAction({
      type: 'travel', valid: true, destination: dest, fast,
      ticksSpent: edge.weight, tollPaid: edge.toll,
    });
  }

  doGather(action) {
    if (!this.isNode(this.location)) return this.invalid('not at a resource node', action);
    const node = this.level.nodes[this.location];
    const gatherTime = node['gather-time'];
    if (this.wouldExceedBudget(gatherTime)) return this.cutoff(action);

    this.tick += gatherTime;
    this.gathered[node.resource] = (this.gathered[node.resource] || 0) + node.yield;
    this.logAction({
      type: 'gather', valid: true, node: this.location, resource: node.resource,
      yield: node.yield, ticksSpent: gatherTime,
    });
  }

  doBuy(action) {
    const { item, quantity } = action;
    if (typeof item !== 'string' || typeof quantity !== 'number' || quantity <= 0) {
      return this.invalid('missing/invalid item or quantity', action);
    }
    if (!this.isTown(this.location)) return this.invalid('not at a town', action);
    if (!this.townProduces(this.location, item)) return this.invalid('town does not sell this resource', action);
    const priceInfo = RESOURCES[item];
    if (!priceInfo || priceInfo.buy == null) return this.invalid('resource cannot be bought', action);

    if (this.wouldExceedBudget(1)) return this.cutoff(action);

    const cost = priceInfo.buy * quantity;
    if (this.currentEnteloot() < cost) return this.invalid('insufficient enteloot', action);

    this.tick += 1;
    this.spentEnteloot += cost;
    this.boughtQty[item] = (this.boughtQty[item] || 0) + quantity;
    this.logAction({ type: 'buy', valid: true, item, quantity, cost, ticksSpent: 1 });
  }

  doSell(action) {
    const { item, quantity } = action;
    if (typeof item !== 'string' || typeof quantity !== 'number' || quantity <= 0) {
      return this.invalid('missing/invalid item or quantity', action);
    }
    if (!this.isTown(this.location)) return this.invalid('not at a town', action);
    const priceInfo = RESOURCES[item];
    if (!priceInfo) return this.invalid('unknown item (crafted goods disabled at this level)', action);
    if (this.currentInventory(item) < quantity) return this.invalid('insufficient inventory', action);

    if (this.wouldExceedBudget(1)) return this.cutoff(action);

    const revenue = priceInfo.sell * quantity;
    this.tick += 1;
    this.spentEnteloot -= revenue; // negative spend == gain
    this.soldQty[item] = (this.soldQty[item] || 0) + quantity;
    this.itemsSoldCount += quantity;
    this.logAction({ type: 'sell', valid: true, item, quantity, revenue, ticksSpent: 1 });
  }

  runActions(actions) {
    for (const a of actions) {
      if (this.ended) {
        this.log.push({ tick: this.totalTicks, type: a.type, valid: false, reason: 'run already ended (tick budget exhausted)', ticksSpent: 0 });
        continue;
      }
      this.execute(a);
    }
    if (!this.ended && this.tick < this.totalTicks) {
      // ran out of actions before ticks ran out -- passive systems still
      // fire because trickle is computed lazily against this.tick; nothing
      // else to do here, final state is simply read at this.tick.
    }
  }

  summary() {
    const inventoryValue = {};
    let totalInventoryValue = 0;
    for (const r of Object.keys(RESOURCES)) {
      const qty = this.currentInventory(r);
      if (qty > 0) {
        const value = qty * RESOURCES[r].sell;
        inventoryValue[r] = { qty, value };
        totalInventoryValue += value;
      }
    }
    let totalSaleRevenue = 0;
    for (const [item, qty] of Object.entries(this.soldQty)) {
      if (qty > 0 && RESOURCES[item]) totalSaleRevenue += qty * RESOURCES[item].sell;
    }
    return {
      finalTick: this.tick,
      totalTicks: this.totalTicks,
      finalEnteloot: this.currentEnteloot(),
      totalEnteletGenerated: this.trickleEnteloot(this.tick), // passive-only
      itemsSoldCount: this.itemsSoldCount,
      totalSaleRevenue,
      inventoryValue,
      totalInventoryValue,
      location: this.location,
    };
  }
}

module.exports = { Simulation, RESOURCES, buildGraph, shortestPaths, reconstructPath };