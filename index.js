// index.js
const fs = require('fs');
const path = require('path');
const fh = require('./fileHandler');
const { Simulation } = require('./engine');
const { planLevel1 } = require('./planner_level1');

async function Main() {
  console.log('Starting planner for Level 1...');

  const level = await fh.readJson('1.txt');
  const { actions } = planLevel1(level);

  const sim = new Simulation(level);
  sim.runActions(actions);
  const summary = sim.summary();

  // Level 1 has no Infrastructure Score (that's a Level 2+ concept driven by
  // built upgrades). Total Score here is just the final Enteloot balance --
  // update this once the real Level 1 scoring weights are confirmed.
  const totalScore = summary.finalEnteloot;

  const outFile = 'submission_level1.txt';
  fs.writeFileSync(path.join(__dirname, outFile), JSON.stringify({ actions }, null, 2));

  console.log('--- FINAL RESULTS ---');
  console.log(`Ticks used: ${summary.finalTick} / ${summary.totalTicks}`);
  console.log(`Final Enteloot: ${summary.finalEnteloot}`);
  console.log(`Total Score: ${totalScore}`);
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