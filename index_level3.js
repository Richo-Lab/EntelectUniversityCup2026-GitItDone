const fs = require('fs');
const { solve, gameConfig } = require('./level3_solver');

const rawData = JSON.parse(fs.readFileSync('3.txt', 'utf8'));

gameConfig.total_ticks = rawData.run.total_ticks;
gameConfig.starting_enteloot = rawData.run.starting_enteloot;
gameConfig.starting_town = rawData.run.starting_town;

gameConfig.towns = Object.entries(rawData.towns).map(([townName, data]) => ({
  id: townName,
  name: townName,
  affinity: data.affinities && data.affinities.length > 0 ? data.affinities[0] : null,
  affinities: data.affinities || [],
  produces: Object.keys((data.production && data.production.resources) || {}),
  production: data.production ? { rate: data.production.rate, resources: { ...(data.production.resources || {}) } } : null,
  trickle: { rate: data.enteloot.rate, amount: data.enteloot.amount },
  itemRates: data['item-rates'] || {}
}));

gameConfig.nodeTypes = {};
gameConfig.nodes = Object.entries(rawData.nodes).map(([nodeId, data]) => {
  const type = data.type;
  const gatherTime = data['gather-time'] != null ? data['gather-time'] : (type === 'mine' ? 3 : 2);
  gameConfig.nodeTypes[type] = {
    resource: data.resource,
    yieldPerAction: data.yield,
    yieldPer2Ticks: data.yield,
    gatherTime
  };
  return { id: nodeId, type, resource: data.resource, yield: data.yield, gatherTime };
});

gameConfig.edges = rawData.routes.map(route => ({
  from: route.between[0],
  to: route.between[1],
  weight: route.weight,
  toll: route.toll || 0,
  fast: route.fast === true || (route.toll || 0) > 0
}));

console.log('Starting Level 3 Planner...');
const finalState = solve(gameConfig);

const submissionPayload = {
  actions: finalState.actions || []
};
fs.writeFileSync('submission_level3.txt', JSON.stringify(submissionPayload, null, 2));

console.log('--- FINAL RESULTS ---');
console.log(`Ticks used: ${finalState.tick} / ${rawData.run.total_ticks}`);
console.log(`Tools: ${[...finalState.tools].join(', ') || '(none)'}`);
console.log(`Infrastructure Score: ${finalState.score}`);
console.log(`Towns with upgrades: ${Object.values(finalState.townUpgrades).filter(s => s.size > 0).length}`);
console.log(`Final Enteloot: ${Math.floor(finalState.enteloot)}`);
console.log(`Inventory value: ${finalState.inventoryValue()}`);
console.log(`Total Score (est): ${finalState.finalScore()}`);
console.log(`Successfully wrote ${submissionPayload.actions.length} actions to submission_level3.txt!`);
