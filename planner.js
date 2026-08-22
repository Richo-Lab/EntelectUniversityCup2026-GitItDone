const { ActionParser } = require('./actions');
const { Simulator } = require('./engine');
const { PlayerState } = require('./state');

// The node with the best asymptotic profit rate (yield * sell_price / gather_time).
// Travel cost is amortized over repeated gathers at the same node, so once you're
// there this ratio dominates - it's the number that matters for "which node do I
// camp at", independent of how far away it is.
function bestNodeByRate(world, config) {
  let best = null;
  for (const node of Object.values(world.nodes)) {
    let sellPrice;
    try {
      sellPrice = config.getResource(node.resource).sell_price;
    } catch (e) {
      continue; // resource not sellable (shouldn't happen for gatherables, but be safe)
    }
    const rate = (node.yield * sellPrice) / node.gatherTime;
    if (!best || rate > best.rate) best = { node, rate };
  }
  return best;
}

function nearestTown(world, from) {
  let best = null;
  for (const townName of Object.keys(world.towns)) {
    const path = world.shortestPath(from, townName);
    if (!path) continue;
    if (!best || path.ticks < best.ticks) best = { town: townName, ...path };
  }
  return best;
}

function emitTravelPath(actionsOut, path) {
  for (const edge of path.edges) {
    actionsOut.push({ type: 'travel', destination: edge.to, fast: edge.fast });
  }
}

/**
 * Greedy Level 1 planner:
 *   1. Find the resource node with the best asymptotic profit-per-tick rate.
 *   2. Travel there, gather as many times as the remaining tick budget allows
 *      (reserving enough ticks to haul back to a town and sell).
 *   3. Travel to the nearest town and sell everything gathered.
 *   4. Repeat until there isn't enough budget left for another full round trip.
 *   5. Sell off any leftover inventory (e.g. passive town trickle collected
 *      along the way) if standing in a town at the end.
 *
 * Every batch of actions is run through a scratch Simulator as it's built, so
 * decisions are grounded in the engine's real mechanics (tick cutoff, passive
 * trickle credit, invalid-action handling) rather than a hand-rolled forecast
 * of them - what you get back is guaranteed to reproduce identically when the
 * same actions are fed through a fresh Simulator (determinism, per the spec).
 */
function planLevel1(level, world, config) {
  const scratchState = new PlayerState(level);
  const sim = new Simulator(scratchState, world, config, level);
  const parser = new ActionParser(config, level.levelNumber);
  const actionsOut = [];
  const totalTicks = level.run.total_ticks;

  const best = bestNodeByRate(world, config);

  if (best) {
    while (true) {
      const remaining = totalTicks - scratchState.tick;
      if (remaining <= 2) break;

      const toNode = world.shortestPath(scratchState.location, best.node.id);
      const backToTown = nearestTown(world, best.node.id);
      if (!toNode || !backToTown) break; // node unreachable from here

      const reserve = toNode.ticks + backToTown.ticks + 1; // +1 for the sell action
      if (remaining <= reserve) break; // not enough budget for a full round trip

      const budgetForGathering = remaining - reserve;
      const gatherCount = Math.max(1, Math.floor(budgetForGathering / best.node.gatherTime));

      const stepActions = [];
      emitTravelPath(stepActions, toNode);
      for (let i = 0; i < gatherCount; i++) stepActions.push({ type: 'gather' });
      emitTravelPath(stepActions, backToTown);
      stepActions.push({ type: 'sell', item: best.node.resource, quantity: gatherCount * best.node.yield });

      const parsed = stepActions.map((a) => parser.parse(a));
      sim.run(parsed);
      actionsOut.push(...stepActions);

      const batchLog = sim.log.slice(-parsed.length);
      if (batchLog.some((e) => !e.valid)) break; // don't compound a broken plan
    }
  }

  // Sell off whatever's left in the bag if we ended up at a town.
  if (world.isTown(scratchState.location)) {
    for (const [item, qty] of Object.entries(scratchState.inventory.snapshot())) {
      if (qty > 0) {
        const sellAction = { type: 'sell', item, quantity: qty };
        sim.run([parser.parse(sellAction)]);
        actionsOut.push(sellAction);
      }
    }
  }

  return actionsOut;
}

module.exports = { planLevel1, bestNodeByRate, nearestTown };
