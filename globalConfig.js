const fh = require('./fileHandler');

/**
 * Loads resources.json - the constants that are IDENTICAL across every level
 * (resources, recipes, components, upgrades, tools, node types, level unlocks).
 * Load this ONCE at program start and pass the returned object by reference
 * to everything else (WorldMap, Actions, Scorer, Planner).
 */
async function loadGlobalConfig(filePath) {
  const data = await fh.readJson(filePath);

  const RESOURCE_PRICES = data.resources;
  const RECIPES = data.recipes;
  const COMPONENTS = data.components;
  const NODE_TYPES = data.node_types;
  const CONSTANTS = data.constants;
  const UPGRADES = data.upgrades;
  const TOOLS = data.tools;
  const LEVEL_UNLOCKS = data.level_unlocks;

  return {
    RESOURCE_PRICES,
    RECIPES,
    COMPONENTS,
    NODE_TYPES,
    CONSTANTS,
    UPGRADES,
    TOOLS,
    LEVEL_UNLOCKS,

    getResource(name) {
      const r = RESOURCE_PRICES[name];
      if (!r) throw new Error(`Unknown resource: ${name}`);
      return r; // { sell_price, buy_price }
    },

    getRecipe(name) {
      const r = RECIPES[name];
      if (!r) throw new Error(`Unknown recipe: ${name}`);
      return r;
    },

    getComponent(name) {
      const c = COMPONENTS[name];
      if (!c) throw new Error(`Unknown component: ${name}`);
      return c;
    },

    // Recipes and components share the same shape (inputs/craft_time) -
    // crafting logic can treat them almost identically via this helper.
    getCraftable(name) {
      return RECIPES[name] || COMPONENTS[name] || null;
    },

    getNodeType(name) {
      const n = NODE_TYPES[name];
      if (!n) throw new Error(`Unknown node type: ${name}`);
      return n;
    },

    findUpgrade(name) {
      if (UPGRADES.production[name]) return { category: 'production', ...UPGRADES.production[name] };
      if (UPGRADES.civic[name]) return { category: 'civic', ...UPGRADES.civic[name] };
      return null;
    },

    getTool(name) {
      const t = TOOLS[name];
      if (!t) throw new Error(`Unknown tool: ${name}`);
      return t;
    },

    // e.g. isUnlockedAt(3, "fast_routes")
    isUnlockedAt(level, feature) {
      let unlocked = [];
      for (let l = 1; l <= level; l++) {
        unlocked = unlocked.concat(LEVEL_UNLOCKS[String(l)] || []);
      }
      return unlocked.includes(feature);
    },
  };
}

module.exports = { loadGlobalConfig };
