const fh = require("./fileHandler.js");

async function globalConfig(){
    let data = await fh.readJson();

    const RESOURCE_PRICES = data.resources;
    const RECIPES = data.recipes;
    const CONSTANTS = data.constants;
    const COMPONENTS = data.components;

    const NODES = data.node_types;
}

class GameState {
    constructor(startingTown, startingEnteloot) {
        this.currentTick = 0;
        this.currentLocation = startingTown;
        this.enteloot = startingEnteloot;
        this.inventory = new Map(); // e.g., 'wheat' => 12
        this.hasBoots = false;
        this.hasPickaxe = false;
    }

    getPassiveProduction(town) {
        const cycles = Math.floor(this.currentTick / town.production.rate);
        const accumulated = {};
        for (const [res, amount] of Object.entries(town.production.resources)) {
        accumulated[res] = cycles * amount;
        }
        return accumulated;
    }

    getPassiveEnteloot(town) {
        const cycles = Math.floor(this.currentTick / town.enteloot.rate);
        return cycles * town.enteloot.amount;
    }
}

module.exports = {GameState}