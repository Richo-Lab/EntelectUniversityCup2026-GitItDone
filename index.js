// index.js
const fs = require('fs');
const path = require('path');
const fh = require('./fileHandler');
const { planLevel1, assertPlanValid } = require('./level1_solver');

async function Main() {
  console.log('Starting planner for Level 1...');

  const level = await fh.readJson('1.txt');
  const { actions, plan, allCandidates } = planLevel1(level);
  console.log(`Best node: ${plan.nodeId} (${plan.resource}) gathers=${plan.gatherCount} score=${plan.score}`);
  console.log(`Candidates: ${allCandidates.map((c) => `${c.nodeId}:${c.score}`).join(', ')}`);

  const { sim, summary, score } = assertPlanValid(level, actions, plan);

  const outFile = 'submission_level1.txt';
  fs.writeFileSync(path.join(__dirname, outFile), JSON.stringify({ actions }, null, 2));

  console.log('--- FINAL RESULTS ---');
  console.log(`Ticks used: ${summary.finalTick} / ${summary.totalTicks}`);
  console.log(`Final Enteloot: ${summary.finalEnteloot}`);
  console.log(`Held inventory value: ${summary.totalInventoryValue}`);
  console.log(`Total sale revenue: ${summary.totalSaleRevenue}`);
  console.log(`Official score: ${score}`);
  console.log(`Sells: ${plan.dumpCount} at ${summary.location}`);
  console.log(`Successfully wrote ${actions.length} actions to ${outFile}!`);

  const invalid = sim.log.filter((l) => l.valid === false);
  if (invalid.length) {
    console.warn(`\nWARNING: ${invalid.length} invalid/skipped actions during the run.`);
  }
}

Main().catch((err) => {
  console.error('Run failed:', err);
  process.exit(1);
});