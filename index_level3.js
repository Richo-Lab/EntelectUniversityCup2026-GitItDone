const fs = require('fs');
const { solve, gameConfig } = require('./level3_solver');

function normKey(key) {
  return String(key).replace(/-/g, '_');
}

const rawData = JSON.parse(fs.readFileSync('3.txt', 'utf8'));

gameConfig.total_ticks = rawData.run.total_ticks;
gameConfig.starting_enteloot = rawData.run.starting_enteloot;
gameConfig.starting_town = rawData.run.starting_town;

gameConfig.towns = Object.entries(rawData.towns).map(([townName, data]) => ({
  id: townName,
  name: townName,
  affinity: data.affinities && data.affinities.length > 0 ? data.affinities[0] : null,
  affinities: data.affinities || [],
  produces: Object.keys((data.production && data.production.resources) || {}).map(normKey),
  trickle: { rate: data.enteloot.rate, amount: data.enteloot.amount },
  itemRates: Object.fromEntries(
    Object.entries(data['item-rates'] || {}).map(([item, price]) => [normKey(item), price])
  )
}));

gameConfig.nodeTypes = {};
gameConfig.nodes = Object.entries(rawData.nodes).map(([nodeId, data]) => {
  const type = data.type;
  const gatherTime = data['gather-time'] != null ? data['gather-time'] : (type === 'mine' ? 3 : 2);
  gameConfig.nodeTypes[type] = {
    resource: normKey(data.resource),
    yieldPerAction: data.yield,
    yieldPer2Ticks: data.yield,
    gatherTime
  };
  return { id: nodeId, type, resource: normKey(data.resource) };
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
console.log(`Total Score: ${finalState.finalScore()}`);
console.log(`Successfully wrote ${submissionPayload.actions.length} actions to submission_level3.txt!`);
