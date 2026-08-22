// planner_level1.js
// Level 1 heuristic planner.
//
// STRATEGY RATIONALE:
// Under this spec, town trickle (both resources and Enteloot) is credited to
// the player automatically regardless of location (see engine.js notes), and
// buying is never profitable in isolation since buy price > sell price for
// every resource. So the only lever the player has at Level 1 is:
//    travel -> gather (repeatedly) -> travel to a town -> sell (in bulk)
// Because nodes never deplete and yield/price are linear (no diminishing
// returns), and because `sell` costs a flat 1 tick regardless of quantity,
// the most tick-efficient plan is to pay the round-trip travel cost ONCE,
// spend the rest of the budget gathering at the single best node, then sell
// everything in one action. We pick the node that maximizes total Enteloot
// revenue after accounting for its own round-trip overhead.

const { Simulation, RESOURCES, buildGraph, shortestPaths, reconstructPath } = require('./engine');

function planLevel1(level) {
  const adjacency = buildGraph(level.routes);
  const startTown = level.run.starting_town;
  const totalTicks = level.run.total_ticks;
  const townNames = Object.keys(level.towns);
  const nodeIds = Object.keys(level.nodes);

  const fromStart = shortestPaths(adjacency, startTown);

  // Evaluate every reachable node.
  const candidates = [];
  for (const nodeId of nodeIds) {
    const node = level.nodes[nodeId];
    const distToNode = fromStart.dist[nodeId];
    if (distToNode === undefined) continue; // unreachable from start

    const fromNode = shortestPaths(adjacency, nodeId);
    // nearest town to sell at, from this node
    let bestTown = null;
    let bestTownDist = Infinity;
    for (const t of townNames) {
      const d = fromNode.dist[t];
      if (d !== undefined && d < bestTownDist) {
        bestTownDist = d;
        bestTown = t;
      }
    }
    if (bestTown === null) continue; // node can't reach any town (shouldn't happen)

    const overhead = distToNode + bestTownDist + 1; // +1 for the final sell action
    const availableForGathering = totalTicks - overhead;
    if (availableForGathering < node['gather-time']) continue; // not viable at all

    const gatherCount = Math.floor(availableForGathering / node['gather-time']);
    const totalYield = gatherCount * node.yield;
    const sellPrice = RESOURCES[node.resource].sell;
    const revenue = totalYield * sellPrice;

    candidates.push({
      nodeId, resource: node.resource, distToNode, bestTown, bestTownDist,
      overhead, gatherCount, totalYield, sellPrice, revenue,
      pathToNode: reconstructPath(fromStart.prev, startTown, nodeId),
      pathToTown: reconstructPath(fromNode.prev, nodeId, bestTown),
    });
  }

  candidates.sort((a, b) => b.revenue - a.revenue);
  if (!candidates.length) {
    throw new Error('No node reachable from starting town within the tick budget.');
  }
  const best = candidates[0];

  // Build the action list.
  const actions = [];
  // Travel start -> node, hop by hop (path may cross other nodes/towns).
  for (let i = 1; i < best.pathToNode.length; i++) {
    actions.push({ type: 'travel', destination: best.pathToNode[i] });
  }
  for (let i = 0; i < best.gatherCount; i++) {
    actions.push({ type: 'gather' });
  }
  for (let i = 1; i < best.pathToTown.length; i++) {
    actions.push({ type: 'travel', destination: best.pathToTown[i] });
  }
  actions.push({ type: 'sell', item: best.resource, quantity: best.totalYield });

  return { actions, plan: best, allCandidates: candidates };
}

module.exports = { planLevel1 };