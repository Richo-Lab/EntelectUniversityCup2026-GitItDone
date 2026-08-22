// run.js — CLI runner
//   node run.js <levelFile> [level_number] [actionsFile]
//
// Examples:
//   node run.js levels/level1.json 1
//   node run.js levels/level1.json 1 my-actions.json

import fs from "fs";
import { Simulation, loadConstants, loadLevel } from "./engine.js";
import { greedySolve } from "./solver.js";

const [, , levelPath, levelNumArg, actionsPath] = process.argv;

if (!levelPath) {
  console.error("Usage: node run.js <levelFile> [levelNumber] [actionsFile]");
  process.exit(1);
}

const levelNumber = levelNumArg ? parseInt(levelNumArg, 10) : 1;
const constants = loadConstants("./resources.json");
const level = loadLevel(levelPath);

let actions;
if (actionsPath) {
  actions = JSON.parse(fs.readFileSync(actionsPath, "utf-8")).actions;
  console.log(`Loaded ${actions.length} actions from ${actionsPath}`);
} else {
  console.log("No actions file supplied — generating with the greedy solver...");
  actions = greedySolve(level, constants);
  fs.writeFileSync("./output-actions.json", JSON.stringify({ actions }, null, 2));
  console.log(`Solver produced ${actions.length} actions -> output-actions.json`);
}

const sim = new Simulation(level, constants, levelNumber);
const summary = sim.runAll(actions);

fs.writeFileSync("./output-log.json", JSON.stringify(sim.log, null, 2));

console.log("\n=== Run summary ===");
console.log(`Ticks used: ${summary.finalTick} / ${summary.totalTicks}`);
console.log(`Enteloot:   ${summary.enteloot}`);
console.log(`Valid actions:   ${summary.validActions}`);
console.log(`Invalid actions: ${summary.invalidActions}`);
console.log("Inventory:", summary.inventory);
if (levelNumber >= 2) {
  console.log("Upgrades built:", summary.upgradesBuilt);
}
if (levelNumber >= 3) {
  console.log("Tools owned:", summary.toolsOwned);
}
console.log("\nFull per-action log written to output-log.json");
