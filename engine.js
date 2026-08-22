// engine.js — Age of Enteland simulation engine
// Implements the run according to problem_statement/hackathon.md (see resources.json + level files).

import fs from "fs";

const RAW_RESOURCES = new Set(["wheat", "wood", "stone", "clay", "fish", "sheep", "ore"]);

function loadJSON(path) {
  return JSON.parse(fs.readFileSync(path, "utf-8"));
}

export function loadConstants(path = "./resources.json") {
  return loadJSON(path);
}

export function loadLevel(path) {
  return loadJSON(path);
}

// Merge level_unlocks cumulatively up to `level`
function unlockedActions(constants, level) {
  const set = new Set();
  for (let l = 1; l <= level; l++) {
    const arr = constants.level_unlocks[String(l)] || [];
    arr.forEach((a) => set.add(a));
  }
  return set;
}

export class Simulation {
  /**
   * @param {object} level - parsed level JSON (run/towns/nodes/routes)
   * @param {object} constants - parsed resources.json (global constants)
   * @param {number} level_number - 1-4, controls which mechanics are unlocked
   */
  constructor(level, constants, level_number = 1) {
    this.level = level;
    this.constants = constants;
    this.levelNumber = level_number;
    this.unlocked = unlockedActions(constants, level_number);

    this.totalTicks = level.run.total_ticks;
    this.tick = 0;
    this.location = level.run.starting_town;
    this.enteloot = level.run.starting_enteloot;
    this.inventory = {}; // resource/good/component name -> qty
    this.toolsOwned = new Set(); // boots, pickaxe
    this.log = [];
    this.ended = false;

    // Per-town runtime state
    this.towns = {};
    for (const [name, t] of Object.entries(level.towns)) {
      this.towns[name] = {
        def: t,
        upgrades: new Set(t.upgrades || []),
        lastResourceCycles: {}, // resource -> cycles already credited
        lastEnteloetCycles: 0,
        upkeepActiveUntil: -1, // tick at which upkeep boost expires (-1 = inactive)
      };
      for (const res of Object.keys(t.production.resources)) {
        this.towns[name].lastResourceCycles[res] = 0;
      }
    }

    // Build a routing index: vertex -> [{to, weight, toll, fast}]
    this.graph = {};
    const addEdge = (a, b, weight, toll, fast) => {
      if (!this.graph[a]) this.graph[a] = [];
      this.graph[a].push({ to: b, weight, toll, fast });
    };
    for (const r of level.routes) {
      const [a, b] = r.between;
      const fast = !!r.fast; // level files in this pack don't use fast, but support it
      addEdge(a, b, r.weight, r.toll || 0, fast);
      addEdge(b, a, r.weight, r.toll || 0, fast);
    }

    this.nodes = level.nodes || {};

    // Credit initial (tick 0) production — always 0 cycles, but sets baseline
    this._creditPassive();
  }

  vertexIsTown(v) {
    return !!this.level.towns[v];
  }
  vertexIsNode(v) {
    return !!this.nodes[v];
  }

  invGet(item) {
    return this.inventory[item] || 0;
  }
  invAdd(item, qty) {
    this.inventory[item] = (this.inventory[item] || 0) + qty;
  }
  invRemove(item, qty) {
    this.inventory[item] = (this.inventory[item] || 0) - qty;
  }

  // ---- passive systems (production, enteloot, upkeep decay) ----
  _currentAmount(townName, resource) {
    const town = this.towns[townName];
    let amount = town.def.production.resources[resource];
    // production_double upgrades
    for (const upName of town.upgrades) {
      const up = this.constants.upgrades.production[upName];
      if (up && up.effect.type === "production_double" && up.effect.resource === resource) {
        amount = amount * 2;
      }
    }
    return Math.floor(amount);
  }

  _currentEnteloetAmount(townName) {
    const town = this.towns[townName];
    let amount = town.def.enteloot.amount;
    let pctBonus = 0;
    let rateDelta = 0;
    for (const upName of town.upgrades) {
      const up = this.constants.upgrades.civic[upName];
      if (!up) continue;
      if (up.effect.type === "enteloot_amount_pct") pctBonus += up.effect.value;
      if (up.effect.type === "enteloot_rate_delta") rateDelta += up.effect.value;
    }
    amount = amount * (1 + pctBonus);
    // upkeep: doubles enteloot production while active
    if (town.upkeepActiveUntil >= this.tick) {
      amount = amount * 2;
    }
    return Math.floor(amount);
  }

  _currentEnteloetRate(townName) {
    const town = this.towns[townName];
    let rate = town.def.enteloot.rate;
    for (const upName of town.upgrades) {
      const up = this.constants.upgrades.civic[upName];
      if (up && up.effect.type === "enteloot_rate_delta") {
        rate = Math.max(up.effect.min ?? 1, rate + up.effect.value);
      }
    }
    return rate;
  }

  // Credit all towns' production + enteloot up to this.tick (incremental cycle crediting)
  _creditPassive() {
    for (const [name, town] of Object.entries(this.towns)) {
      const rate = town.def.production.rate;
      const cyclesNow = Math.floor(this.tick / rate);
      for (const resource of Object.keys(town.def.production.resources)) {
        const prevCycles = town.lastResourceCycles[resource];
        const newCycles = cyclesNow - prevCycles;
        if (newCycles > 0) {
          const amount = this._currentAmount(name, resource);
          this.invAdd(resource, newCycles * amount);
          town.lastResourceCycles[resource] = cyclesNow;
        }
      }
      const eRate = this._currentEnteloetRate(name);
      const eCyclesNow = Math.floor(this.tick / eRate);
      const prevE = town.lastEnteloetCycles;
      const newE = eCyclesNow - prevE;
      if (newE > 0) {
        const amount = this._currentEnteloetAmount(name);
        this.enteloot += newE * amount;
        town.lastEnteloetCycles = eCyclesNow;
      }
    }
  }

  // Advance the global clock by `ticks`, crediting passive systems along the way.
  // Returns false if the run has already ended (cutoff reached).
  _advance(ticks) {
    if (this.ended) return false;
    if (this.tick + ticks > this.totalTicks) {
      // Assumption 1: skip the action, cut clock to total_ticks, credit passive systems for remainder
      this.tick = this.totalTicks;
      this._creditPassive();
      this.ended = true;
      return false;
    }
    this.tick += ticks;
    this._creditPassive();
    return true;
  }

  _craftTimePerItem(townName) {
    const town = this.towns[townName];
    const hasAffinity = (town.def.affinities || []).includes("crafting");
    return hasAffinity ? this.constants.constants.craft_time_affinity : this.constants.constants.craft_time_base;
  }

  _findRecipe(item) {
    if (this.constants.recipes[item]) return { kind: "recipe", def: this.constants.recipes[item] };
    if (this.constants.components[item]) return { kind: "component", def: this.constants.components[item] };
    if (this.constants.tools[item]) return { kind: "tool", def: this.constants.tools[item] };
    return null;
  }

  _logInvalid(action, reason) {
    this.log.push({ tick: this.tick, action, valid: false, reason });
  }
  _logValid(action, extra) {
    this.log.push({
      tick: this.tick,
      action,
      valid: true,
      enteloot: this.enteloot,
      ...extra,
    });
  }

  // Execute a single action per Assumption 3/4. Returns nothing; mutates state & log.
  execute(action) {
    if (this.ended) return;

    if (!action || typeof action !== "object" || typeof action.type !== "string") {
      this._advance(this.constants.constants.invalid_action_ticks);
      this._logInvalid(action, "malformed action");
      return;
    }

    const type = action.type;
    const handlers = {
      travel: () => this._doTravel(action),
      gather: () => this._doGather(action),
      buy: () => this._doBuy(action),
      sell: () => this._doSell(action),
      craft: () => this._doCraft(action),
      build: () => this._doBuild(action),
      upkeep: () => this._doUpkeep(action),
    };

    if (!handlers[type] || !this.unlocked.has(type)) {
      this._advance(this.constants.constants.invalid_action_ticks);
      this._logInvalid(action, `unknown or locked action type '${type}'`);
      return;
    }

    handlers[type]();
  }

  runAll(actions) {
    for (const a of actions) {
      if (this.ended) break;
      this.execute(a);
    }
    if (!this.ended) {
      // if actions run out before total_ticks, that's fine — run simply ends at last tick used.
    }
    return this.summary();
  }

  // ---- action implementations ----

  _doTravel(action) {
    const dest = action.destination;
    const fast = !!action.fast;
    if (typeof dest !== "string") {
      this._advance(1);
      return this._logInvalid(action, "missing/invalid destination");
    }
    const edges = (this.graph[this.location] || []).filter((e) => e.to === dest && e.fast === fast);
    if (edges.length === 0) {
      this._advance(1);
      return this._logInvalid(action, `no ${fast ? "fast " : ""}route from ${this.location} to ${dest}`);
    }
    const edge = edges[0];
    if (fast && this.enteloot < edge.toll) {
      this._advance(1);
      return this._logInvalid(action, "cannot afford fast route toll");
    }

    // tools: boots reduce travel time by 1 (min 1) per edge
    let weight = edge.weight;
    if (this.toolsOwned.has("boots")) weight = Math.max(1, weight - 1);

    const startTick = this.tick;
    if (!this._advance(weight)) {
      return this._logInvalid(action, "action would exceed total_ticks — run ended");
    }
    if (fast) this.enteloot -= edge.toll;
    this.location = dest;
    this._logValid(action, { ticksUsed: this.tick - startTick, from: this.location, to: dest });
  }

  _doGather(action) {
    const node = this.nodes[this.location];
    if (!node) {
      this._advance(1);
      return this._logInvalid(action, "not at a resource node");
    }
    let gatherTime = node["gather-time"];
    if (this.toolsOwned.has("pickaxe")) gatherTime = Math.max(1, gatherTime - 1);
    if (!this._advance(gatherTime)) {
      return this._logInvalid(action, "action would exceed total_ticks — run ended");
    }
    this.invAdd(node.resource, node.yield);
    this._logValid(action, { gained: { [node.resource]: node.yield } });
  }

  _doBuy(action) {
    const { item, quantity } = action;
    if (typeof item !== "string" || !Number.isInteger(quantity) || quantity <= 0) {
      this._advance(1);
      return this._logInvalid(action, "invalid item/quantity");
    }
    const town = this.towns[this.location];
    if (!town) {
      this._advance(1);
      return this._logInvalid(action, "not at a town");
    }
    if (!(item in town.def.production.resources)) {
      this._advance(1);
      return this._logInvalid(action, `${this.location} does not sell ${item}`);
    }
    const priceInfo = this.constants.resources[item];
    if (!priceInfo || priceInfo.buy_price == null) {
      this._advance(1);
      return this._logInvalid(action, `${item} cannot be bought`);
    }
    const cost = priceInfo.buy_price * quantity;
    if (this.enteloot < cost) {
      this._advance(1);
      return this._logInvalid(action, "insufficient enteloot");
    }
    if (!this._advance(1)) return this._logInvalid(action, "action would exceed total_ticks — run ended");
    this.enteloot -= cost;
    this.invAdd(item, quantity);
    this._logValid(action, { spent: cost, gained: { [item]: quantity } });
  }

  _doSell(action) {
    const { item, quantity } = action;
    if (typeof item !== "string" || !Number.isInteger(quantity) || quantity <= 0) {
      this._advance(1);
      return this._logInvalid(action, "invalid item/quantity");
    }
    const town = this.towns[this.location];
    if (!town) {
      this._advance(1);
      return this._logInvalid(action, "not at a town");
    }
    if (this.invGet(item) < quantity) {
      this._advance(1);
      return this._logInvalid(action, `insufficient ${item} in inventory`);
    }
    let unitPrice;
    if (RAW_RESOURCES.has(item)) {
      unitPrice = this.constants.resources[item].sell_price;
    } else if (town.def["item-rates"] && item in town.def["item-rates"]) {
      unitPrice = town.def["item-rates"][item];
    } else {
      this._advance(1);
      return this._logInvalid(action, `${item} is not sellable here`);
    }
    if (!this._advance(1)) return this._logInvalid(action, "action would exceed total_ticks — run ended");
    this.invRemove(item, quantity);
    const proceeds = unitPrice * quantity;
    this.enteloot += proceeds;
    this._logValid(action, { earned: proceeds });
  }

  _doCraft(action) {
    const { item, quantity } = action;
    if (typeof item !== "string" || !Number.isInteger(quantity) || quantity <= 0) {
      this._advance(1);
      return this._logInvalid(action, "invalid item/quantity");
    }
    const town = this.towns[this.location];
    if (!town) {
      this._advance(1);
      return this._logInvalid(action, "not at a town");
    }
    const found = this._findRecipe(item);
    if (!found) {
      this._advance(1);
      return this._logInvalid(action, `unknown craftable '${item}'`);
    }
    if (found.def.min_level && this.levelNumber < found.def.min_level) {
      this._advance(1);
      return this._logInvalid(action, `${item} requires level ${found.def.min_level}`);
    }
    if (found.kind === "tool") {
      if (quantity !== 1) {
        this._advance(1);
        return this._logInvalid(action, "tools must be crafted one at a time");
      }
      if (this.toolsOwned.has(item)) {
        this._advance(1);
        return this._logInvalid(action, `${item} already crafted this run`);
      }
    }
    // check inputs affordable
    for (const [inp, qtyNeeded] of Object.entries(found.def.inputs)) {
      if (this.invGet(inp) < qtyNeeded * quantity) {
        this._advance(1);
        return this._logInvalid(action, `insufficient ${inp} for ${item}`);
      }
    }
    const perItem = found.kind === "tool" ? this._craftTimePerItem(this.location) : this._craftTimePerItem(this.location);
    const cost = perItem * quantity;
    if (!this._advance(cost)) return this._logInvalid(action, "action would exceed total_ticks — run ended");
    for (const [inp, qtyNeeded] of Object.entries(found.def.inputs)) {
      this.invRemove(inp, qtyNeeded * quantity);
    }
    if (found.kind === "tool") {
      this.toolsOwned.add(item);
    } else {
      this.invAdd(item, quantity);
    }
    this._logValid(action, { crafted: { [item]: quantity }, ticksUsed: cost });
  }

  _prereqMet(town, prereq) {
    if (!prereq) return true;
    if (prereq.type === "any_production_upgrades") {
      let count = 0;
      for (const u of town.upgrades) if (this.constants.upgrades.production[u]) count++;
      return count >= prereq.count;
    }
    if (prereq.type === "specific_upgrade") {
      return town.upgrades.has(prereq.upgrade);
    }
    return false;
  }

  _doBuild(action) {
    const { upgrade } = action;
    if (typeof upgrade !== "string") {
      this._advance(1);
      return this._logInvalid(action, "invalid upgrade");
    }
    const town = this.towns[this.location];
    if (!town) {
      this._advance(1);
      return this._logInvalid(action, "not at a town");
    }
    const def = this.constants.upgrades.production[upgrade] || this.constants.upgrades.civic[upgrade];
    if (!def) {
      this._advance(1);
      return this._logInvalid(action, `unknown upgrade '${upgrade}'`);
    }
    if (def.min_level && this.levelNumber < def.min_level) {
      this._advance(1);
      return this._logInvalid(action, `${upgrade} requires level ${def.min_level}`);
    }
    if (town.upgrades.has(upgrade)) {
      this._advance(1);
      return this._logInvalid(action, `${upgrade} already built in ${this.location}`);
    }
    if (!this._prereqMet(town, def.prerequisite)) {
      this._advance(1);
      return this._logInvalid(action, `prerequisite not met for ${upgrade}`);
    }
    for (const [comp, qty] of Object.entries(def.components)) {
      if (this.invGet(comp) < qty) {
        this._advance(1);
        return this._logInvalid(action, `insufficient ${comp} for ${upgrade}`);
      }
    }
    if (this.enteloot < def.enteloot_cost) {
      this._advance(1);
      return this._logInvalid(action, "insufficient enteloot");
    }
    if (!this._advance(def.build_time)) return this._logInvalid(action, "action would exceed total_ticks — run ended");
    for (const [comp, qty] of Object.entries(def.components)) this.invRemove(comp, qty);
    this.enteloot -= def.enteloot_cost;
    town.upgrades.add(upgrade);
    this._logValid(action, { built: upgrade, town: this.location });
  }

  _doUpkeep(action) {
    const town = this.towns[this.location];
    if (!town) {
      this._advance(1);
      return this._logInvalid(action, "not at a town");
    }
    const cost = this.constants.constants.upkeep_action_ticks;
    if (!this._advance(cost)) return this._logInvalid(action, "action would exceed total_ticks — run ended");
    let duration = this.constants.constants.upkeep_boost_duration_ticks;
    if (town.upgrades.has("fire-station")) {
      duration = Math.floor(duration * 1.5); // +50% duration
    }
    town.upkeepActiveUntil = this.tick + duration;
    this._logValid(action, { upkeepUntil: town.upkeepActiveUntil });
  }

  summary() {
    return {
      finalTick: this.tick,
      totalTicks: this.totalTicks,
      enteloot: this.enteloot,
      inventory: { ...this.inventory },
      location: this.location,
      upgradesBuilt: Object.fromEntries(
        Object.entries(this.towns).map(([n, t]) => [n, [...t.upgrades]])
      ),
      toolsOwned: [...this.toolsOwned],
      invalidActions: this.log.filter((l) => !l.valid).length,
      validActions: this.log.filter((l) => l.valid).length,
    };
  }
}
