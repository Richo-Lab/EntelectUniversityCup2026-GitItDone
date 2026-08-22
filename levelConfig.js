const fh = require('./fileHandler');

/**
 * Loads a level file (e.g. level1.json). Level files vary only in
 * run params, towns, nodes and routes - everything else lives in GlobalConfig.
 */
async function loadLevelConfig(filePath, levelNumber) {
  const data = await fh.readJson(filePath);

  return {
    levelNumber,
    run: data.run,       // { total_ticks, starting_town, starting_enteloot }
    towns: data.towns,   // raw town dicts
    nodes: data.nodes,   // raw node dicts
    routes: data.routes, // raw route list
  };
}

module.exports = { loadLevelConfig };
