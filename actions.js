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
    state.enteloot -= toll;
    state.location = this.destination;
    return new ActionResult({ valid: true, type: 'travel', ticks: edge.weight, enteloot_delta: -toll });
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
    return new ActionResult({
      valid: true,
      type: 'gather',
      ticks: node.gatherTime,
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
    // Level 1: crafting is disabled, so only raw resources are sellable,
    // at their fixed global sell price (item-rates only apply to crafted goods).
    let sellPrice;
    try {
      sellPrice = config.getResource(this.item).sell_price;
    } catch (e) {
      return invalidResult('sell', `${this.item} is not a sellable resource at this level`);
    }
    const total = sellPrice * this.quantity;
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

// Fields required on the raw JSON entry for each action type, per the spec's
// action-fields table. Used for Assumption 4 (malformed entry -> invalid).
const REQUIRED_FIELDS = {
  travel: ['destination'],
  gather: [],
  buy: ['item', 'quantity'],
  sell: ['item', 'quantity'],
  craft: ['item', 'quantity'],
  build: ['upgrade'],
  upkeep: [],
};

// Which level_unlocks feature name gates each action type (only entries that
// need gating beyond level 1 are listed).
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

  /**
   * Returns { action } on success, or { action: null, invalidReason } if the
   * entry should be treated as an invalid action (per Assumption 4) -
   * NOT a parse failure of the whole submission.
   */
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

      // craft / build / upkeep: not part of Level 1, but the parser already
      // rejects them via FEATURE_GATE above until a later module adds
      // their Action classes here.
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
  ActionParser,
};
