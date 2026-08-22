// level1_solver.js
// Level 1: travel / gather / sell / town trickle only.
//
// Official score (from the judge log):
//   100 * (final Enteloot + held-item value) + 150 * total sale revenue
//
// Sale revenue is counted on top of Enteloot, so converting inventory into
// sales is worth +150 score per Enteloot of goods sold. The plan is still a
// single round-trip to the best node, then a full dump of every resource
// leftover town ticks are spent on a 1-unit buy so the clock reaches
// total_ticks (passive Enteloot/resource cycles still fire on unused budget
// only if an action advances the tick).

const { Simulation, RESOURCES, buildGraph, shortestPaths, reconstructPath } = require('./engine');

const SCORE_WALLET = 100;
const SCORE_SALES = 150;

function officialScore(enteloot, heldValue, saleRevenue) {
  return SCORE_WALLET * (enteloot + heldValue) + SCORE_SALES * saleRevenue;
}

function nearestTown(townNames, fromNodePaths) {
  let bestTown = null;
  let bestTownDist = Infinity;
  for (const town of townNames) {
    const d = fromNodePaths.dist[town];
    if (d !== undefined && d < bestTownDist) {
      bestTownDist = d;
      bestTown = town;
    }
  }
  return { bestTown, bestTownDist };
}

function emitTravelHops(actions, path) {
  for (let i = 1; i < path.length; i++) {
    actions.push({ type: 'travel', destination: path[i] });
  }
}

function resourceTypesPresent(level) {
  const types = new Set();
  for (const town of Object.values(level.towns)) {
    for (const res of Object.keys((town.production && town.production.resources) || {})) {
      types.add(res);
    }
  }
  for (const node of Object.values(level.nodes)) types.add(node.resource);
  return [...types];
}

function tryBuyOne(sim) {
  if (sim.ended || sim.wouldExceedBudget(1) || !sim.isTown(sim.location)) return null;
  const town = sim.level.towns[sim.location];
  const produced = Object.keys((town.production && town.production.resources) || {});
  produced.sort((a, b) => (RESOURCES[a].buy || 999) - (RESOURCES[b].buy || 999));
  const item = produced.find((i) => RESOURCES[i] && RESOURCES[i].buy != null);
  if (!item) return null;
  if (sim.currentEnteloot() < RESOURCES[item].buy) return null;
  const action = { type: 'buy', item, quantity: 1 };
  sim.execute(action);
  const last = sim.log[sim.log.length - 1];
  if (!last || !last.valid) return null;
  return action;
}

function typesWithStock(sim) {
  return Object.keys(RESOURCES).filter((item) => sim.currentInventory(item) > 0).length;
}

// Spend leftover town ticks: buy first while we still have time to dump, so
// the bought unit can be sold (sale-revenue bonus). Then dump everything.
// Any final leftover tick is a buy just to advance the clock (trickle).
function finishAtTown(sim) {
  const actions = [];
  while (!sim.ended && sim.tick < sim.totalTicks) {
    const remaining = sim.totalTicks - sim.tick;
    const surplus = remaining - typesWithStock(sim);
    if (surplus <= 0) break;
    const bought = tryBuyOne(sim);
    if (!bought) break;
    actions.push(bought);
  }
  actions.push(...dumpInventorySells(sim));
  while (!sim.ended && sim.tick < sim.totalTicks) {
    const bought = tryBuyOne(sim);
    if (!bought) break;
    actions.push(bought);
  }
  return actions;
}

// Sell every resource currently in inventory. Repeats a pass so trickle that
// accrues between sells is also dumped. Each sell is 1 tick and must be in a town.
function dumpInventorySells(sim) {
  const actions = [];
  const items = Object.keys(RESOURCES);
  let progress = true;
  while (progress && !sim.ended && sim.tick < sim.totalTicks) {
    progress = false;
    const ranked = items
      .map((item) => ({ item, qty: sim.currentInventory(item), value: sim.currentInventory(item) * (RESOURCES[item].sell || 0) }))
      .filter((r) => r.qty > 0)
      .sort((a, b) => b.value - a.value);
    for (const row of ranked) {
      if (sim.ended || sim.wouldExceedBudget(1)) break;
      if (!sim.isTown(sim.location)) break;
      const qty = sim.currentInventory(row.item);
      if (qty <= 0) continue;
      const action = { type: 'sell', item: row.item, quantity: qty };
      sim.execute(action);
      const last = sim.log[sim.log.length - 1];
      if (last && last.valid) {
        actions.push(action);
        progress = true;
      }
    }
  }
  return actions;
}

function runCandidate(level, pathToNode, gatherCount, pathToTown) {
  const sim = new Simulation(level);
  const actions = [];
  emitTravelHops(actions, pathToNode);
  for (let i = 0; i < gatherCount; i++) actions.push({ type: 'gather' });
  emitTravelHops(actions, pathToTown);
  sim.runActions(actions);

  const invalidBeforeDump = sim.log.filter((l) => l.valid === false);
  if (invalidBeforeDump.length || !sim.isTown(sim.location)) {
    return null;
  }

  const dump = finishAtTown(sim);
  actions.push(...dump);

  const invalid = sim.log.filter((l) => l.valid === false);
  if (invalid.length) return null;

  const summary = sim.summary();
  const score = officialScore(
    summary.finalEnteloot,
    summary.totalInventoryValue,
    summary.totalSaleRevenue
  );

  return { actions, sim, summary, score, dumpCount: dump.length };
}

function evaluateNode(level, nodeId, fromStart, townNames, totalTicks, adjacency) {
  const node = level.nodes[nodeId];
  const distToNode = fromStart.dist[nodeId];
  if (distToNode === undefined) return null;

  const fromNode = shortestPaths(adjacency, nodeId);
  const { bestTown, bestTownDist } = nearestTown(townNames, fromNode);
  if (bestTown === null) return null;

  const pathToNode = reconstructPath(fromStart.prev, level.run.starting_town, nodeId);
  const pathToTown = reconstructPath(fromNode.prev, nodeId, bestTown);
  if (!pathToNode || !pathToTown) return null;

  const presentTypes = resourceTypesPresent(level).length;
  // Leave 1..presentTypes+2 ticks for the end-of-run dump; pick the split
  // that maximises official score (extra gather vs extra sell).
  let best = null;
  const maxReserve = presentTypes + 2;
  for (let sellReserve = 1; sellReserve <= maxReserve; sellReserve++) {
    const gatherBudget = totalTicks - distToNode - bestTownDist - sellReserve;
    if (gatherBudget < node['gather-time']) continue;
    const gatherCount = Math.floor(gatherBudget / node['gather-time']);
    if (gatherCount < 1) continue;

    const result = runCandidate(level, pathToNode, gatherCount, pathToTown);
    if (!result) continue;

    const candidate = {
      nodeId,
      resource: node.resource,
      gatherTime: node['gather-time'],
      yieldPerGather: node.yield,
      distToNode,
      bestTown,
      bestTownDist,
      gatherCount,
      sellReserve,
      dumpCount: result.dumpCount,
      totalYield: gatherCount * node.yield,
      sellPrice: RESOURCES[node.resource].sell,
      totalProfit: gatherCount * node.yield * RESOURCES[node.resource].sell,
      totalTicksUsed: result.summary.finalTick,
      pathToNode,
      pathToTown,
      score: result.score,
      summary: result.summary,
      actions: result.actions,
    };

    if (!best || candidate.score > best.score) best = candidate;
  }
  return best;
}

function pickBestCandidate(candidates) {
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.summary.totalSaleRevenue - a.summary.totalSaleRevenue;
  });
  return candidates[0];
}

function planLevel1(level) {
  const adjacency = buildGraph(level.routes);
  const totalTicks = level.run.total_ticks;
  const townNames = Object.keys(level.towns);
  const fromStart = shortestPaths(adjacency, level.run.starting_town);

  const candidates = [];
  for (const nodeId of Object.keys(level.nodes)) {
    const scored = evaluateNode(level, nodeId, fromStart, townNames, totalTicks, adjacency);
    if (scored) candidates.push(scored);
  }

  if (!candidates.length) {
    throw new Error('No node reachable from starting town within the tick budget.');
  }

  const plan = pickBestCandidate(candidates);
  return { actions: plan.actions, plan, allCandidates: candidates };
}

function assertPlanValid(level, actions, plan) {
  const sim = new Simulation(level);
  sim.runActions(actions);
  const summary = sim.summary();
  const invalid = sim.log.filter((l) => l.valid === false);

  const sells = sim.log.filter((l) => l.type === 'sell' && l.valid === true);
  if (!sells.length) {
    throw new Error('Plan must include at least one sell action.');
  }
  if (!sim.isTown(sim.location)) {
    throw new Error(`Final location ${sim.location} is not a town; sell is only legal in a town.`);
  }
  if (summary.finalTick > summary.totalTicks) {
    throw new Error(`Tick clock exceeded budget: ${summary.finalTick} / ${summary.totalTicks}`);
  }
  if (invalid.length) {
    throw new Error(`${invalid.length} invalid actions; first: ${invalid[0].reason}`);
  }

  const score = officialScore(
    summary.finalEnteloot,
    summary.totalInventoryValue,
    summary.totalSaleRevenue
  );
  return { sim, summary, invalid, score };
}

module.exports = {
  planLevel1,
  evaluateNode,
  assertPlanValid,
  officialScore,
  SCORE_WALLET,
  SCORE_SALES,
};
