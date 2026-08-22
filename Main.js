const path = require('path');
const fs = require('fs');

const { loadGlobalConfig } = require('./globalConfig');
const { loadLevelConfig } = require('./levelConfig');
const { WorldMap } = require('./worldMap');
const { PlayerState } = require('./state');
const { ActionParser } = require('./actions');
const { Simulator } = require('./engine');
const { scoreLevel1 } = require('./scorer');
const { planLevel1 } = require('./planner');

async function main() {
  const dataDir = path.join(__dirname, 'data');
  const outDir = path.join(__dirname, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  const LEVEL_NUMBER = 1;

  // 1. Load config (once) and level data.
  const config = await loadGlobalConfig(path.join(dataDir, 'resources.json'));
  const level = await loadLevelConfig(path.join(dataDir, 'level1.json'), LEVEL_NUMBER);

  // 2. Build the world graph.
  const world = new WorldMap(level);

  // 3. Plan the run.
  const plannedActions = planLevel1(level, world, config);

  // 4. Write the submission file exactly in the required format.
  const submission = { actions: plannedActions };
  const submissionPath = path.join(outDir, 'level1_submission.txt');
  fs.writeFileSync(submissionPath, JSON.stringify(submission, null, 2));

  // 5. Re-run the plan through a FRESH simulator - this is what the grader
  //    will do, so we verify our own plan reproduces identically (determinism).
  const state = new PlayerState(level);
  const parser = new ActionParser(config, LEVEL_NUMBER);
  const parsedActions = plannedActions.map((a) => parser.parse(a));
  const sim = new Simulator(state, world, config, level);
  const log = sim.run(parsedActions);

  // 6. Score.
  const result = scoreLevel1(state, log, config);

  // 7. Report.
  console.log(`Actions submitted: ${plannedActions.length}`);
  console.log(`Invalid actions:   ${log.filter((e) => !e.valid).length}`);
  console.log(`Final tick:        ${state.tick} / ${level.run.total_ticks}`);
  console.log(`Final location:    ${state.location}`);
  console.log(`Final Enteloot:    ${state.enteloot}`);
  console.log(`Final inventory:   ${JSON.stringify(state.inventory.snapshot())}`);
  console.log('--- Score (Level 1, best-effort formula, see scorer.js) ---');
  console.log(result);
  console.log(`\nSubmission written to: ${submissionPath}`);

  // Optional: full per-action log for debugging.
  fs.writeFileSync(path.join(outDir, 'level1_log.json'), JSON.stringify(log, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
