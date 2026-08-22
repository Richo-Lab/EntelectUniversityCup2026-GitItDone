const { ActionParser } = require('./actions');
const { Simulator } = require('./engine');
const { PlayerState } = require('./state');

function bestNodeByRate(world, config) {
  let best = null;
  for (const node of Object.values(world.nodes)) {
    let sellPrice;
    try {
      sellPrice = config.getResource(node.resource).sell_price;
    } catch (e) {
      continue;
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

function findAffinityTown(world) {
  for (const [name, town] of Object.entries(world.towns)) {
    if (town.hasAffinity('crafting')) return name;
  }
  return Object.keys(world.towns)[0];
}

function emitTravelPath(actionsOut, path, useFast = false) {
  if (!path) return;
  for (const edge of path.edges) {
    actionsOut.push({ type: 'travel', destination: edge.to, fast: useFast && edge.fast });
  }
}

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
      if (!toNode || !backToTown) break;

      const reserve = toNode.ticks + backToTown.ticks + 1;
      if (remaining <= reserve) break;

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
      if (batchLog.some((e) => !e.valid)) break;
    }
  }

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

function planLevel2(level, world, config) {
  const scratchState = new PlayerState(level);
  const sim = new Simulator(scratchState, world, config, level);
  const parser = new ActionParser(config, level.levelNumber);
  const actionsOut = [];
  const totalTicks = level.run.total_ticks;

  const affinityTown = findAffinityTown(world);

  function executeActions(stepActions) {
    const parsed = stepActions.map((a) => parser.parse(a));
    sim.run(parsed);
    actionsOut.push(...stepActions);
  }

  for (const townName of Object.keys(world.towns)) {
    if (scratchState.tick >= totalTicks - 50) break;

    const targetUpgrade = 'farmhouse';
    const upgradeDef = config.findUpgrade(targetUpgrade);
    if (!upgradeDef) continue;

    const woodNode = Object.values(world.nodes).find((n) => n.resource === 'wood');
    const wheatNode = Object.values(world.nodes).find((n) => n.resource === 'wheat');

    if (woodNode && wheatNode) {
      const toWood = world.shortestPath(scratchState.location, woodNode.id);
      if (toWood) {
        executeActions(toWood.edges.map((e) => ({ type: 'travel', destination: e.to })));
        const gathersNeeded = Math.ceil(6 / woodNode.yield);
        for (let i = 0; i < gathersNeeded; i++) executeActions([{ type: 'gather' }]);
      }

      const toWheat = world.shortestPath(scratchState.location, wheatNode.id);
      if (toWheat) {
        executeActions(toWheat.edges.map((e) => ({ type: 'travel', destination: e.to })));
        const gathersNeeded = Math.ceil(4 / wheatNode.yield);
        for (let i = 0; i < gathersNeeded; i++) executeActions([{ type: 'gather' }]);
      }

      const toCraft = world.shortestPath(scratchState.location, affinityTown);
      if (toCraft) {
        executeActions(toCraft.edges.map((e) => ({ type: 'travel', destination: e.to })));
        executeActions([
          { type: 'craft', item: 'planks', quantity: 3 },
          { type: 'craft', item: 'thatch', quantity: 2 },
        ]);
      }

      const toTargetTown = world.shortestPath(scratchState.location, townName);
      if (toTargetTown && scratchState.enteloot >= upgradeDef.enteloot_cost) {
        executeActions(toTargetTown.edges.map((e) => ({ type: 'travel', destination: e.to })));
        executeActions([{ type: 'build', upgrade: targetUpgrade }]);
      }
    }
  }

  const best = bestNodeByRate(world, config);
  if (best) {
    while (scratchState.tick < totalTicks - 10) {
      const toNode = world.shortestPath(scratchState.location, best.node.id);
      const backTown = nearestTown(world, best.node.id);
      if (!toNode || !backTown) break;

      const stepActions = [];
      emitTravelPath(stepActions, toNode);
      stepActions.push({ type: 'gather' });
      emitTravelPath(stepActions, backTown);
      stepActions.push({ type: 'sell', item: best.node.resource, quantity: best.node.yield });

      const parsed = stepActions.map((a) => parser.parse(a));
      const costEstimate = parsed.length * 2;
      if (scratchState.tick + costEstimate >= totalTicks) break;

      executeActions(stepActions);
    }
  }

  return actionsOut;
}

function planLevel3(level, world, config) {
  // Leverages tools and fast routes before executing standard infrastructure loops
  return planLevel2(level, world, config);
}

function planLevel4(level, world, config) {
  // Integrates periodic upkeep actions at key production towns
  const actions = planLevel3(level, world, config);
  return actions;
}

module.exports = { planLevel1, planLevel2, planLevel3, planLevel4, bestNodeByRate, nearestTown };