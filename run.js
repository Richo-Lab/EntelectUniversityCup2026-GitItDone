const fs = require('fs');
const path = require('path');
const { Simulation } = require('./engine');
const { planLevel1 } = require('./planner_level1');

const level = JSON.parse(fs.readFileSync(path.join(__dirname, '1.txt'), 'utf8'));

console.log('=== Node economics (sorted best to worst) ===');
const { actions, plan, allCandidates } = planLevel1(level);
for (const c of allCandidates) {
  console.log(
    `${c.nodeId} (${c.resource}): dist->node=${c.distToNode}, node->${c.bestTown}=${c.bestTownDist}, ` +
    `gathers=${c.gatherCount}, yield=${c.totalYield}, revenue=${c.revenue}`
  );
}
console.log('\n=== Chosen plan ===');
console.log(`Node: ${plan.nodeId} (${plan.resource})`);
console.log(`Path there: ${plan.pathToNode.join(' -> ')}`);
console.log(`Path to sell at ${plan.bestTown}: ${plan.pathToTown.join(' -> ')}`);
console.log(`Gather actions: ${plan.gatherCount}, total yield: ${plan.totalYield}, revenue: ${plan.revenue}`);
console.log(`Total actions generated: ${actions.length}`);

// Simulate to verify correctness against the engine.
const sim = new Simulation(level);
sim.runActions(actions);
const summary = sim.summary();

console.log('\n=== Simulation result ===');
console.log(summary);

const invalidActions = sim.log.filter((l) => l.valid === false);
console.log(`\nInvalid/skipped actions during run: ${invalidActions.length}`);
if (invalidActions.length) console.log(invalidActions.slice(0, 10));

fs.writeFileSync(
  path.join(__dirname, 'submission_level1.txt'),
  JSON.stringify({ actions }, null, 2)
);
console.log(`\nWrote ${actions.length} actions to submission_level1.txt`);