const fs = require('fs');
// Import the solver and the default configuration from Claude's script
const { solve, gameConfig } = require('./entelect_solver');

// 1. Load the official Level 1 JSON data from your text file
const rawData = JSON.parse(fs.readFileSync('1.txt', 'utf8'));

// 2. Map the base run parameters
gameConfig.total_ticks = rawData.run.total_ticks;
gameConfig.starting_enteloot = rawData.run.starting_enteloot;
// Claude's script hardcoded starting town as cfg.towns[0].id. We will set the location dynamically below.

// 3. Convert the 'towns' object into an array
gameConfig.towns = Object.entries(rawData.towns).map(([townName, data]) => {
  return {
    id: townName,
    name: townName,
    // The official JSON uses an array for affinities, we grab the first one if it exists
    affinity: data.affinities.length > 0 ? data.affinities[0] : null,
    trickle: { rate: data.enteloot.rate, amount: data.enteloot.amount },
    itemRates: data["item-rates"] 
  };
});

// 4. Convert the 'nodes' object into an array and align types
gameConfig.nodeTypes = {}; // Reset node types to dynamically build from your map
gameConfig.nodes = Object.entries(rawData.nodes).map(([nodeId, data]) => {
  
  // Register this node's exact yield and resource type into the global config
  gameConfig.nodeTypes[data.type] = {
    resource: data.resource,
    yieldPer2Ticks: data.yield
  };

  return {
    id: nodeId,
    type: data.type,
    resource: data.resource
  };
});

// 5. Convert the 'routes' array into the 'edges' array
gameConfig.edges = rawData.routes.map(route => {
  return {
    from: route.between[0],
    to: route.between[1],
    weight: route.weight,
    toll: route.toll || 0
  };
});

// 6. Run the solver
console.log("Starting planner for Level 1...");
const finalState = solve(gameConfig);


// 7. Extract the action array and write the submission file
const submissionPayload = {
  actions: finalState.actions || []
};

fs.writeFileSync('submission_level1.txt', JSON.stringify(submissionPayload, null, 2));

console.log('--- FINAL RESULTS ---');
console.log(`Ticks used: ${finalState.tick} / ${rawData.run.total_ticks}`);
console.log(`Final Enteloot: ${finalState.enteloot}`);
console.log(`Total Score: ${finalState.finalScore()}`);
console.log(`Successfully wrote ${submissionPayload.actions.length} actions to submission_level1.txt!`);