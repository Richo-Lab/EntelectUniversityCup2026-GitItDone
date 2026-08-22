class ActionResult {
  constructor({ valid, type, ticks, enteloot_delta = 0, gained = {}, spent = {}, reason = null }) {
    this.valid = valid;
    this.type = type;
    this.ticks = ticks;
    this.enteloot_delta = enteloot_delta;
    this.gained = gained;
    this.spent = spent;
    this.reason = reason;
  }
}

function invalidResult(type, reason, ticks = 1) {
  return new ActionResult({ valid: false, type, ticks, reason });
}

class TravelAction {
  constructor({ destination, fast = false }) {
    this.type = 'travel';
    this.destination = destination;
    this.fast = fast;
  }

  execute(state, world) {
    const edge = world.findEdge(state.location, this.destination, this.fast);
    if (!edge) {
      return invalidResult('travel', `no ${this.fast ? 'fast ' : ''}route from ${state.location} to ${this.destination}`);
    }
    const toll = this.fast ? edge.toll : 0;
    if (state.enteloot < toll) {
      return invalidResult('travel', 'insufficient enteloot for toll');
    }

    let weight = edge.weight;
    if (state.hasBoots) {
      weight = Math.max(1, weight - 1);
    }

    state.enteloot -= toll;
    state.location = this.destination;
    return new ActionResult({ valid: true, type: 'travel', ticks: weight, enteloot_delta: -toll });
  }
}

class GatherAction {
  constructor() {
    this.type = 'gather';
  }

  execute(state, world) {
    if (!world.isNode(state.location)) {
      return invalidResult('gather', 'not currently at a resource node');
    }
    const node = world.getNode(state.location);
    state.inventory.add(node.resource, node.yield);

    let gatherTicks = node.gatherTime;
    if (state.hasPickaxe) {
      gatherTicks = Math.max(1, gatherTicks - 1);
    }

    return new ActionResult({
      valid: true,
      type: 'gather',
      ticks: gatherTicks,
      gained: { [node.resource]: node.yield },
    });
  }
}

class BuyAction {
  constructor({ item, quantity }) {
    this.type = 'buy';
    this.item = item;
    this.quantity = quantity;
  }

  execute(state, world, config) {
    if (!Number.isInteger(this.quantity) || this.quantity <= 0) {
      return invalidResult('buy', 'invalid quantity');
    }
    if (!world.isTown(state.location)) {
      return invalidResult('buy', 'not currently at a town');
    }
    const town = world.getTown(state.location);
    if (!town.producesResource(this.item)) {
      return invalidResult('buy', `${state.location} does not sell ${this.item}`);
    }
    let resourceDef;
    try {
      resourceDef = config.getResource(this.item);
    } catch (e) {
      return invalidResult('buy', `unknown resource: ${this.item}`);
    }
    if (resourceDef.buy_price == null) {
      return invalidResult('buy', `${this.item} cannot be bought`);
    }
    const cost = resourceDef.buy_price * this.quantity;
    if (state.enteloot < cost) {
      return invalidResult('buy', 'insufficient enteloot');
    }
    state.enteloot -= cost;
    state.inventory.add(this.item, this.quantity);
    return new ActionResult({
      valid: true,
      type: 'buy',
      ticks: 1,
      enteloot_delta: -cost,
      gained: { [this.item]: this.quantity },
    });
  }
}

class SellAction {
  constructor({ item, quantity }) {
    this.type = 'sell';
    this.item = item;
    this.quantity = quantity;
  }

  execute(state, world, config) {
    if (!Number.isInteger(this.quantity) || this.quantity <= 0) {
      return invalidResult('sell', 'invalid quantity');
    }
    if (!world.isTown(state.location)) {
      return invalidResult('sell', 'not currently at a town');
    }
    if (!state.inventory.has(this.item, this.quantity)) {
      return invalidResult('sell', `not enough ${this.item} in inventory`);
    }

    const town = world.getTown(state.location);
    let unitPrice = 0;

    if (town.itemRates && this.item in town.itemRates) {
      unitPrice = town.itemRates[this.item];
    } else {
      try {
        unitPrice = config.getResource(this.item).sell_price;
      } catch (e) {
        return invalidResult('sell', `${this.item} cannot be sold at ${town.name}`);
      }
    }

    const total = unitPrice * this.quantity;
    state.inventory.remove(this.item, this.quantity);
    state.enteloot += total;

    return new ActionResult({
      valid: true,
      type: 'sell',
      ticks: 1,
      enteloot_delta: total,
      spent: { [this.item]: this.quantity },
    });
  }
}

class CraftAction {
  constructor({ item, quantity }) {
    this.type = 'craft';
    this.item = item;
    this.quantity = quantity;
  }

  execute(state, world, config) {
    if (!Number.isInteger(this.quantity) || this.quantity <= 0) {
      return invalidResult('craft', 'invalid quantity');
    }
    if (!world.isTown(state.location)) {
      return invalidResult('craft', 'not currently at a town');
    }

    // Handle tool crafting
    const toolDef = config.TOOLS ? config.TOOLS[this.item] : null;
    const craftable = config.getCraftable(this.item) || toolDef;

    if (!craftable) {
      return invalidResult('craft', `unknown craftable item or tool: ${this.item}`);
    }

    if (toolDef) {
      if (this.item === 'boots' && state.hasBoots) return invalidResult('craft', 'boots already crafted');
      if (this.item === 'pickaxe' && state.hasPickaxe) return invalidResult('craft', 'pickaxe already crafted');
    }

    const totalInputs = {};
    for (const [res, count] of Object.entries(craftable.inputs)) {
      totalInputs[res] = count * this.quantity;
    }

    if (!state.inventory.hasAll(totalInputs)) {
      return invalidResult('craft', 'insufficient materials for crafting');
    }

    const town = world.getTown(state.location);
    const ticksPerItem = town.hasAffinity('crafting') ? 1 : 2;
    const totalTicks = ticksPerItem * this.quantity;

    state.inventory.removeAll(totalInputs);
    
    if (toolDef) {
      if (this.item === 'boots') state.hasBoots = true;
      if (this.item === 'pickaxe') state.hasPickaxe = true;
      state.tools.add(this.item);
    } else {
      state.inventory.add(this.item, this.quantity);
    }

    return new ActionResult({
      valid: true,
      type: 'craft',
      ticks: totalTicks,
      spent: totalInputs,
      gained: toolDef ? { [this.item]: 1 } : { [this.item]: this.quantity },
    });
  }
}

class BuildAction {
  constructor({ upgrade }) {
    this.type = 'build';
    this.upgrade = upgrade;
  }

  execute(state, world, config) {
    if (!world.isTown(state.location)) {
      return invalidResult('build', 'not currently at a town');
    }

    const upgradeDef = config.findUpgrade(this.upgrade);
    if (!upgradeDef) {
      return invalidResult('build', `unknown upgrade: ${this.upgrade}`);
    }

    const town = world.getTown(state.location);
    if (town.upgrades.includes(this.upgrade)) {
      return invalidResult('build', `upgrade ${this.upgrade} already built in ${town.name}`);
    }

    const entelootCost = upgradeDef.enteloot_cost || upgradeDef.enteloot || 0;
    if (state.enteloot < entelootCost) {
      return invalidResult('build', 'insufficient enteloot');
    }
    if (!state.inventory.hasAll(upgradeDef.components || {})) {
      return invalidResult('build', 'insufficient components');
    }

    if (upgradeDef.prerequisite) {
      const { type, count, upgrade: reqUpgrade } = upgradeDef.prerequisite;
      if (type === 'any_production_upgrades') {
        const prodCount = town.upgrades.filter((u) => config.findUpgrade(u)?.category === 'production').length;
        if (prodCount < count) {
          return invalidResult('build', `prerequisite not met: needs ${count} production upgrade(s)`);
        }
      } else if (type === 'specific_upgrade') {
        if (!town.upgrades.includes(reqUpgrade)) {
          return invalidResult('build', `prerequisite not met: needs ${reqUpgrade}`);
        }
      }
    }

    state.enteloot -= entelootCost;
    state.inventory.removeAll(upgradeDef.components || {});
    town.upgrades.push(this.upgrade);

    return new ActionResult({
      valid: true,
      type: 'build',
      ticks: upgradeDef.build_time || 3,
      enteloot_delta: -entelootCost,
      spent: upgradeDef.components || {},
    });
  }
}

class UpkeepAction {
  constructor() {
    this.type = 'upkeep';
  }

  execute(state, world, config) {
    if (!world.isTown(state.location)) {
      return invalidResult('upkeep', 'not currently at a town');
    }
    const town = world.getTown(state.location);
    let duration = 50;
    if (town.upgrades.includes('fire-station')) {
      duration = Math.floor(duration * 1.5); // 75 ticks
    }
    state.upkeepTimers[town.name] = state.tick + duration;

    return new ActionResult({
      valid: true,
      type: 'upkeep',
      ticks: 5,
    });
  }
}

const REQUIRED_FIELDS = {
  travel: ['destination'],
  gather: [],
  buy: ['item', 'quantity'],
  sell: ['item', 'quantity'],
  craft: ['item', 'quantity'],
  build: ['upgrade'],
  upkeep: [],
};

const FEATURE_GATE = {
  craft: 'craft',
  build: 'build',
  upkeep: 'upkeep',
};

class ActionParser {
  constructor(config, levelNumber) {
    this.config = config;
    this.levelNumber = levelNumber;
  }

  parse(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.type !== 'string') {
      return { action: null, invalidReason: 'malformed entry (missing/invalid type field)' };
    }

    const { type } = raw;
    if (!(type in REQUIRED_FIELDS)) {
      return { action: null, invalidReason: `unrecognized action type: ${type}` };
    }

    const gate = FEATURE_GATE[type];
    if (gate && !this.config.isUnlockedAt(this.levelNumber, gate)) {
      return { action: null, invalidReason: `${type} is not unlocked at level ${this.levelNumber}` };
    }

    for (const field of REQUIRED_FIELDS[type]) {
      if (!(field in raw)) {
        return { action: null, invalidReason: `missing required field: ${field}` };
      }
    }

    switch (type) {
      case 'travel':
        if (typeof raw.destination !== 'string') {
          return { action: null, invalidReason: 'destination must be a string' };
        }
        if ('fast' in raw && typeof raw.fast !== 'boolean') {
          return { action: null, invalidReason: 'fast must be a boolean' };
        }
        return { action: new TravelAction({ destination: raw.destination, fast: !!raw.fast }) };

      case 'gather':
        return { action: new GatherAction() };

      case 'buy':
        if (typeof raw.item !== 'string' || typeof raw.quantity !== 'number') {
          return { action: null, invalidReason: 'item must be a string and quantity a number' };
        }
        return { action: new BuyAction({ item: raw.item, quantity: raw.quantity }) };

      case 'sell':
        if (typeof raw.item !== 'string' || typeof raw.quantity !== 'number') {
          return { action: null, invalidReason: 'item must be a string and quantity a number' };
        }
        return { action: new SellAction({ item: raw.item, quantity: raw.quantity }) };

      case 'craft':
        if (typeof raw.item !== 'string' || typeof raw.quantity !== 'number') {
          return { action: null, invalidReason: 'item must be a string and quantity a number' };
        }
        return { action: new CraftAction({ item: raw.item, quantity: raw.quantity }) };

      case 'build':
        if (typeof raw.upgrade !== 'string') {
          return { action: null, invalidReason: 'upgrade must be a string' };
        }
        return { action: new BuildAction({ upgrade: raw.upgrade }) };

      case 'upkeep':
        return { action: new UpkeepAction() };

      default:
        return { action: null, invalidReason: `${type} action not yet implemented` };
    }
  }
}

module.exports = {
  ActionResult,
  TravelAction,
  GatherAction,
  BuyAction,
  SellAction,
  CraftAction,
  BuildAction,
  UpkeepAction,
  ActionParser,
};