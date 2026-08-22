class LogEntry {
  constructor(fields) {
    Object.assign(this, fields);
  }
}

class Simulator {
  constructor(state, world, config, level) {
    this.state = state;
    this.world = world;
    this.config = config;
    this.level = level;
    this.log = [];
  }

  creditPassiveIncome() {
    const { state, world } = this;
    for (const town of Object.values(world.towns)) {
      for (const resource of Object.keys(town.production.resources || {})) {
        let amount = town.production.resources[resource];
        const hasDouble = town.upgrades.some((u) => {
          const uDef = this.config.findUpgrade(u);
          return uDef && uDef.effect && uDef.effect.type === 'production_double' && uDef.effect.resource === resource;
        });
        if (hasDouble) amount *= 2;

        const cycles = Math.floor(state.tick / town.production.rate);
        const total = cycles * amount;
        const key = `${town.name}:${resource}`;
        const claimed = state.claimedProduction[key] || 0;
        if (total > claimed) {
          state.inventory.add(resource, total - claimed);
          state.claimedProduction[key] = total;
        }
      }

      // Enteloot passive generation
      let entelootRate = town.enteloot.rate;
      if (town.upgrades.includes('police-station')) {
        entelootRate = Math.max(1, entelootRate - 2);
      }

      let pctBonus = 0;
      for (const u of town.upgrades) {
        const uDef = this.config.findUpgrade(u);
        if (uDef && uDef.effect && uDef.effect.type === 'enteloot_amount_pct') {
          pctBonus += uDef.effect.value;
        }
      }

      let baseAmount = town.enteloot.amount * (1 + pctBonus);
      if (state.upkeepTimers[town.name] && state.upkeepTimers[town.name] >= state.tick) {
        baseAmount *= 2;
      }
      baseAmount = Math.floor(baseAmount);

      const cyclesE = Math.floor(state.tick / entelootRate);
      const totalE = cyclesE * baseAmount;
      const claimedE = state.claimedEnteloot[town.name] || 0;
      if (totalE > claimedE) {
        state.enteloot += totalE - claimedE;
        state.claimedEnteloot[town.name] = totalE;
      }
    }
  }

  estimateTicks(action) {
    switch (action.type) {
      case 'travel': {
        const edge = this.world.findEdge(this.state.location, action.destination, action.fast);
        if (!edge) return 1;
        return this.state.hasBoots ? Math.max(1, edge.weight - 1) : edge.weight;
      }
      case 'gather': {
        if (!this.world.isNode(this.state.location)) return 1;
        const gTime = this.world.getNode(this.state.location).gatherTime;
        return this.state.hasPickaxe ? Math.max(1, gTime - 1) : gTime;
      }
      case 'craft': {
        if (!this.world.isTown(this.state.location)) return 1;
        const town = this.world.getTown(this.state.location);
        const craftable = this.config.getCraftable(action.item) || (this.config.TOOLS ? this.config.TOOLS[action.item] : null);
        if (!craftable) return 1;
        const baseTime = town.hasAffinity('crafting') ? 1 : 2;
        return baseTime * action.quantity;
      }
      case 'build': {
        const upgradeDef = this.config.findUpgrade(action.upgrade);
        return upgradeDef ? (upgradeDef.build_time || 3) : 1;
      }
      case 'upkeep':
        return 5;
      case 'buy':
      case 'sell':
      default:
        return 1;
    }
  }

  run(parsedActions) {
    const totalTicks = this.level.run.total_ticks;
    this.creditPassiveIncome();

    for (let i = 0; i < parsedActions.length; i++) {
      const parsed = parsedActions[i];

      if (this.state.tick >= totalTicks) break;

      if (!parsed.action) {
        const tickBefore = this.state.tick;
        this.state.tick = Math.min(this.state.tick + 1, totalTicks);
        this.creditPassiveIncome();
        this.log.push(new LogEntry({
          index: i,
          type: 'invalid',
          valid: false,
          ticks: this.state.tick - tickBefore,
          tickBefore,
          tickAfter: this.state.tick,
          enteloot_after: this.state.enteloot,
          reason: parsed.invalidReason,
        }));
        continue;
      }

      const action = parsed.action;
      const tickBefore = this.state.tick;
      const projectedCost = this.estimateTicks(action);

      if (tickBefore + projectedCost > totalTicks) {
        this.state.tick = totalTicks;
        this.creditPassiveIncome();
        this.log.push(new LogEntry({
          index: i,
          type: action.type,
          valid: false,
          ticks: totalTicks - tickBefore,
          tickBefore,
          tickAfter: this.state.tick,
          enteloot_after: this.state.enteloot,
          reason: 'action would exceed total_ticks; run cut off',
        }));
        break;
      }

      const result = action.execute(this.state, this.world, this.config);
      this.state.tick = result.valid
        ? Math.min(tickBefore + result.ticks, totalTicks)
        : Math.min(tickBefore + 1, totalTicks);

      this.creditPassiveIncome();

      this.log.push(new LogEntry({
        index: i,
        type: action.type,
        valid: result.valid,
        ticks: this.state.tick - tickBefore,
        tickBefore,
        tickAfter: this.state.tick,
        enteloot_delta: result.enteloot_delta,
        enteloot_after: this.state.enteloot,
        gained: result.gained,
        spent: result.spent,
        reason: result.reason,
      }));
    }

    return this.log;
  }
}

module.exports = { Simulator, LogEntry };
