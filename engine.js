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

  // Assumption 5 & 6: town production/Enteloot accrue on the global clock
  // regardless of player location, and are auto-stored/accessible. We credit
  // the delta since last credited, for every town, every time the clock moves.
  creditPassiveIncome() {
    const { state, world } = this;
    for (const town of Object.values(world.towns)) {
      for (const resource of Object.keys(town.production.resources || {})) {
        const total = town.accumulatedResource(state.tick, resource);
        const key = `${town.name}:${resource}`;
        const claimed = state.claimedProduction[key] || 0;
        if (total > claimed) {
          state.inventory.add(resource, total - claimed);
          state.claimedProduction[key] = total;
        }
      }
      const totalE = town.accumulatedEnteloot(state.tick);
      const claimedE = state.claimedEnteloot[town.name] || 0;
      if (totalE > claimedE) {
        state.enteloot += totalE - claimedE;
        state.claimedEnteloot[town.name] = totalE;
      }
    }
  }

  // Best-effort tick cost estimate BEFORE executing, so we can apply the
  // total_ticks cutoff (Assumption 1) even for actions whose validity we
  // haven't checked yet. If the action turns out invalid it only costs 1
  // tick regardless, so estimates only matter for actions that could still
  // legitimately run to completion.
  estimateTicks(action) {
    switch (action.type) {
      case 'travel': {
        const edge = this.world.findEdge(this.state.location, action.destination, action.fast);
        return edge ? edge.weight : 1;
      }
      case 'gather':
        return this.world.isNode(this.state.location) ? this.world.getNode(this.state.location).gatherTime : 1;
      case 'buy':
      case 'sell':
      default:
        return 1;
    }
  }

  run(parsedActions) {
    const totalTicks = this.level.run.total_ticks;
    this.creditPassiveIncome(); // covers tick 0

    for (let i = 0; i < parsedActions.length; i++) {
      const parsed = parsedActions[i];

      if (this.state.tick >= totalTicks) break; // run already ended cleanly

      // Malformed / unrecognized entry -> invalid, 1 tick, per Assumption 4.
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

      // Assumption 1: if this action's tick cost would push past total_ticks,
      // it does not execute - clock advances to total_ticks and the run ends.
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
