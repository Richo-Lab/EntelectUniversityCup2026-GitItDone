// solver.js — greedy heuristic action generator (Level 1 mechanics: travel, gather, buy, sell)
//
// Strategy per loop iteration:
//   1. From current location, BFS shortest paths to every node and every town.
//   2. Score each node by (yield * sell_price) / (round-trip travel ticks + gather ticks),
//      i.e. Enteloot earned per tick if we gather once and sell the raw resource at the
//      best-paying nearby town.
//   3. Travel to the best node, gather repeatedly a fixed batch size, travel to the best
//      sell town for that resource, sell everything, repeat until ticks run low.
//
// This is intentionally simple — see README "What to extend first" for how to improve it
// (multi-resource routes, crafting-aware scoring, upgrade investment, etc).

// Dijkstra (weights are travel ticks, not uniform, so plain BFS is wrong) — returns both
// distances and predecessor pointers so callers can reconstruct the hop-by-hop path.
function shortestPaths(graph, start) {
  const dist = { [start]: 0 };
  const prev = {};
  const visited = new Set();
  const queue = [start];
  while (queue.length) {
    // pick the unvisited vertex with smallest known distance (fine for these small maps)
    queue.sort((a, b) => dist[a] - dist[b]);
    const cur = queue.shift();
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const edge of graph[cur] || []) {
      const nd = dist[cur] + edge.weight;
      if (dist[edge.to] === undefined || nd < dist[edge.to]) {
        dist[edge.to] = nd;
        prev[edge.to] = { from: cur, edge };
        queue.push(edge.to);
      }
    }
  }
  return { dist, prev };
}

function bfsShortestPaths(graph, start) {
  return shortestPaths(graph, start).dist;
}

// Reconstruct the ordered list of destinations (one per hop) from start to target.
function pathHops(prev, start, target) {
  if (start === target) return [];
  const hops = [];
  let cur = target;
  while (cur !== start) {
    const p = prev[cur];
    if (!p) return null; // unreachable
    hops.unshift(p.edge.to === cur ? cur : cur); // destination of this hop is `cur`
    cur = p.from;
  }
  return hops;
}

function buildGraph(level) {
  const graph = {};
  const addEdge = (a, b, weight, toll) => {
    if (!graph[a]) graph[a] = [];
    graph[a].push({ to: b, weight, toll: toll || 0, fast: false });
  };
  for (const r of level.routes) {
    const [a, b] = r.between;
    addEdge(a, b, r.weight, r.toll);
    addEdge(b, a, r.weight, r.toll);
  }
  return graph;
}

// find the town closest to `node` (by shortest path from the node) that produces the best
// sell price for `resource` among towns that DON'T produce it (per spec: towns pay more for
// goods/resources they don't make themselves is the *item-rate* rule; raw resources sell at a
// single fixed global sell_price everywhere, so for raw resources any nearby town works).
function bestSellTownForRaw(graph, fromNode, towns) {
  const { dist, prev } = shortestPaths(graph, fromNode);
  let best = null;
  for (const townName of Object.keys(towns)) {
    const d = dist[townName];
    if (d === undefined) continue;
    if (!best || d < best.dist) best = { town: townName, dist: d, prev };
  }
  return best;
}

export function greedySolve(level, constants, { batchSize = 4, tickSafetyMargin = 3 } = {}) {
  const graph = buildGraph(level);
  const totalTicks = level.run.total_ticks;
  const actions = [];
  let tick = 0;
  let location = level.run.starting_town;
  const nodes = level.nodes;
  const sellPrice = (res) => constants.resources[res].sell_price;

  while (tick < totalTicks - tickSafetyMargin) {
    const { dist, prev } = shortestPaths(graph, location);

    // score every node: (batch value) / (ticks to complete the loop)
    let best = null;
    for (const [nodeId, node] of Object.entries(nodes)) {
      const dToNode = dist[nodeId];
      if (dToNode === undefined) continue;
      const sellSpot = bestSellTownForRaw(graph, nodeId, level.towns);
      if (!sellSpot) continue;
      const gatherTicks = node["gather-time"] * batchSize;
      const totalTripTicks = dToNode + gatherTicks + sellSpot.dist + 1; // +1 for the sell action
      if (tick + totalTripTicks > totalTicks) continue;
      const qty = node.yield * batchSize;
      const value = qty * sellPrice(node.resource);
      const perTick = value / totalTripTicks;
      if (!best || perTick > best.perTick) {
        best = { nodeId, node, dToNode, sellSpot, totalTripTicks, qty, value, perTick, pathToNodePrev: prev };
      }
    }

    if (!best) break; // nothing profitable left in the remaining budget

    // travel to node, one hop per edge
    for (const hop of pathHops(best.pathToNodePrev, location, best.nodeId) || []) {
      actions.push({ type: "travel", destination: hop });
    }
    // gather batchSize times
    for (let i = 0; i < batchSize; i++) actions.push({ type: "gather" });
    // travel to sell town, one hop per edge
    for (const hop of pathHops(best.sellSpot.prev, best.nodeId, best.sellSpot.town) || []) {
      actions.push({ type: "travel", destination: hop });
    }
    actions.push({ type: "sell", item: best.node.resource, quantity: best.qty });

    tick += best.totalTripTicks;
    location = best.sellSpot.town;
  }

  return actions;
}
