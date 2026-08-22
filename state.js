class Inventory {
  constructor() {
    this.items = {};
  }

  get(item) {
    return this.items[item] || 0;
  }

  add(item, qty) {
    this.items[item] = this.get(item) + qty;
  }

  remove(item, qty) {
    if (this.get(item) < qty) throw new Error(`Not enough ${item} in inventory`);
    this.items[item] -= qty;
  }

  has(item, qty) {
    return this.get(item) >= qty;
  }

  hasAll(map) {
    return Object.entries(map).every(([item, qty]) => this.has(item, qty));
  }

  removeAll(map) {
    for (const [item, qty] of Object.entries(map)) this.remove(item, qty);
  }

  addAll(map) {
    for (const [item, qty] of Object.entries(map)) this.add(item, qty);
  }

  snapshot() {
    return { ...this.items };
  }
}

class PlayerState {
  constructor(levelConfig) {
    this.tick = 0;
    this.location = levelConfig.run.starting_town;
    this.enteloot = levelConfig.run.starting_enteloot;
    this.inventory = new Inventory();
    this.tools = new Set();

    // Bookkeeping for passive income credited so far (Assumptions 5 & 6):
    // production/enteloot accrue on the global clock regardless of where the
    // player is, and are auto-stored/accessible. We track how much of each
    // town's trickle has already been credited so we only add the delta.
    this.claimedProduction = {}; // `${town}:${resource}` -> amount already credited
    this.claimedEnteloot = {};   // town -> amount already credited
  }
}

module.exports = { Inventory, PlayerState };
