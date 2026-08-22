const path = require('path');
const fs = require('fs');

const { loadGlobalConfig } = require('./globalConfig');
const { loadLevelConfig } = require('./levelConfig');
const { WorldMap } = require('./worldMap');
const { PlayerState } = require('./state');
const { ActionParser } = require('./actions');
const { Simulator } = require('./engine');
const { scoreLevel2 } = require('./scorer');
const { planLevel2 } = require('./planner');

async function main() {
  console.log("Starting Level 2 Planner...");

  const dataDir = path.join(__dirname, 'data');
  const outDir = path.join(__dirname, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  const LEVEL_NUMBER = 2;

  const config = await loadGlobalConfig(path.join(dataDir, 'resources.json'));
  const level = await loadLevelConfig(path.join(dataDir, 'level2.json'), LEVEL_NUMBER);

  const world = new WorldMap(level);
  const plannedActions = planLevel2(level, world, config);

  const submission = { actions: plannedActions };
  const submissionPath = path.join(outDir, 'level2_submission.txt');
  fs.writeFileSync(submissionPath, JSON.stringify(submission, null, 2));

  const state = new PlayerState(level);
  const parser = new ActionParser(config, LEVEL_NUMBER);
  const parsedActions = plannedActions.map((a) => parser.parse(a));
  const sim = new Simulator(state, world, config, level);
  const log = sim.run(parsedActions);

  const result = scoreLevel2(state, log, config);

  console.log("--- FINAL RESULTS ---");
  console.log(`Ticks used: ${state.tick} / ${level.run.total_ticks}`);
  console.log(`Final Enteloot: ${state.enteloot}`);
  console.log(`Infrastructure Score: ${result.infrastructureScore}`);
  console.log(`Total Score: ${result.score}`);

  fs.writeFileSync(path.join(outDir, 'level2_log.json'), JSON.stringify(log, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});