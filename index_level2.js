const fs = require('fs');
const { solve, gameConfig } = require('./entelect_solver_level2');

const rawData = JSON.parse(fs.readFileSync('2.txt', 'utf8'));

gameConfig.total_ticks = rawData.run.total_ticks;
gameConfig.starting_enteloot = rawData.run.starting_enteloot;
gameConfig.starting_town = rawData.run.starting_town;

gameConfig.towns = Object.entries(rawData.towns).map(([townName, data]) => ({
  id: townName,
  name: townName,
  affinity: data.affinities && data.affinities.length > 0 ? data.affinities[0] : null,
  affinities: data.affinities || [],
  produces: Object.keys((data.production && data.production.resources) || {}),
  production: {
    rate: data.production.rate,
    resources: { ...data.production.resources }
  },
  trickle: { rate: data.enteloot.rate, amount: data.enteloot.amount },
  itemRates: data['item-rates'] || {}
}));

gameConfig.nodeTypes = {};
gameConfig.nodes = Object.entries(rawData.nodes).map(([nodeId, data]) => {
  const type = data.type;
  const gatherTime = data['gather-time'] != null ? data['gather-time'] : 2;
  gameConfig.nodeTypes[type] = {
    resource: data.resource,
    yieldPerAction: data.yield,
    yieldPer2Ticks: data.yield,
    gatherTime
  };
  return { id: nodeId, type, resource: data.resource, yield: data.yield };
});

gameConfig.edges = rawData.routes.map(route => ({
  from: route.between[0],
  to: route.between[1],
  weight: route.weight,
  toll: route.toll || 0
}));

function buildAdj(routes) {
  const adj = {};
  const add = (a, b, w, toll) => {
    if (!adj[a]) adj[a] = [];
    adj[a].push({ to: b, weight: w, toll: toll || 0 });
  };
  for (const r of routes) {
    const [a, b] = r.between;
    add(a, b, r.weight, r.toll);
    add(b, a, r.weight, r.toll);
  }
  return adj;
}

function validateActions(level, actions, cfg) {
  const adj = buildAdj(level.routes);
  const towns = level.towns;
  const nodes = level.nodes;
  let loc = level.run.starting_town;
  let tick = 0;
  let loot = level.run.starting_enteloot;
  const inv = {};
  const upgrades = {};
  const civic = {};
  const boosted = {};
  for (const id of Object.keys(towns)) {
    upgrades[id] = new Set();
    civic[id] = new Set();
    boosted[id] = new Set();
  }
  const prices = cfg.prices;
  const recipes = { ...cfg.craftedGoods, ...cfg.components };
  const prodUp = cfg.productionUpgrades;
  const civUp = cfg.civicUpgrades;
  const problems = [];

  const add = (item, n) => { inv[item] = (inv[item] || 0) + n; };
  const applyProd = (from, to) => {
    if (to <= from) return;
    for (const [id, t] of Object.entries(towns)) {
      const eRate = Math.max(1, t.enteloot.rate);
      const eCycles = Math.floor(to / eRate) - Math.floor(from / eRate);
      let m = 1;
      if (civic[id].has('rec-center')) m += 0.20;
      if (civic[id].has('school')) m += 0.50;
      if (civic[id].has('library')) m += 0.50;
      if (eCycles > 0) loot += Math.floor(eCycles * t.enteloot.amount * m);
      const pRate = Math.max(1, t.production.rate);
      const pCycles = Math.floor(to / pRate) - Math.floor(from / pRate);
      if (pCycles <= 0) continue;
      for (const [res, amt] of Object.entries(t.production.resources || {})) {
        add(res, pCycles * amt * (boosted[id].has(res) ? 2 : 1));
      }
    }
  };
  const step = (n) => {
    const from = tick;
    tick += n;
    applyProd(from, tick);
  };

  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    if (tick >= level.run.total_ticks) {
      problems.push(`Action ${i} after tick cap`);
      break;
    }
    if (a.type === 'travel') {
      if (a.destination === loc) {
        problems.push(`Action ${i}: travel to current location ${loc}`);
        continue;
      }
      const edge = (adj[loc] || []).filter(e => e.to === a.destination).sort((x, y) => x.weight - y.weight)[0];
      if (!edge) {
        problems.push(`Action ${i}: no route ${loc} -> ${a.destination}`);
        continue;
      }
      if (loot < edge.toll) {
        problems.push(`Action ${i}: toll would make Enteloot negative`);
        continue;
      }
      step(edge.weight);
      loot -= edge.toll;
      loc = a.destination;
    } else if (a.type === 'gather') {
      const node = nodes[loc];
      if (!node) {
        problems.push(`Action ${i}: gather not at node (${loc})`);
        continue;
      }
      step(node['gather-time'] || 2);
      add(node.resource, node.yield);
    } else if (a.type === 'buy') {
      const town = towns[loc];
      if (!town || !town.production.resources[a.item]) {
        problems.push(`Action ${i}: buy ${a.item} at non-producer ${loc}`);
        continue;
      }
      const cost = a.quantity * prices[a.item].buy;
      if (loot < cost) {
        problems.push(`Action ${i}: buy would make Enteloot negative`);
        continue;
      }
      step(1);
      loot -= cost;
      add(a.item, a.quantity);
    } else if (a.type === 'sell') {
      const have = inv[a.item] || 0;
      if (have < a.quantity) {
        problems.push(`Action ${i}: sell ${a.quantity} ${a.item} but only ${have}`);
        continue;
      }
      const isRaw = !!prices[a.item];
      const price = isRaw ? prices[a.item].sell : (towns[loc] && towns[loc]['item-rates'][a.item]);
      if (!price) {
        problems.push(`Action ${i}: cannot sell ${a.item} at ${loc}`);
        continue;
      }
      step(1);
      inv[a.item] -= a.quantity;
      loot += a.quantity * price;
    } else if (a.type === 'craft') {
      if (!towns[loc]) {
        problems.push(`Action ${i}: craft not at town (${loc})`);
        continue;
      }
      const recipe = recipes[a.item];
      if (!recipe) {
        problems.push(`Action ${i}: unknown recipe ${a.item}`);
        continue;
      }
      let ok = true;
      for (const [ing, amt] of Object.entries(recipe.costs)) {
        if ((inv[ing] || 0) < amt * a.quantity) ok = false;
      }
      if (!ok) {
        problems.push(`Action ${i}: insufficient inputs for ${a.quantity}x ${a.item}`);
        continue;
      }
      const aff = (towns[loc].affinities || []).includes('crafting');
      step((aff ? 1 : 2) * a.quantity);
      for (const [ing, amt] of Object.entries(recipe.costs)) inv[ing] -= amt * a.quantity;
      add(a.item, a.quantity);
    } else if (a.type === 'build') {
      if (!towns[loc]) {
        problems.push(`Action ${i}: build not at town (${loc})`);
        continue;
      }
      const up = prodUp[a.upgrade] || civUp[a.upgrade];
      if (!up) {
        problems.push(`Action ${i}: unknown upgrade ${a.upgrade}`);
        continue;
      }
      if (loot < up.enteloot) {
        problems.push(`Action ${i}: cannot afford ${a.upgrade}`);
        continue;
      }
      let ok = true;
      for (const [ing, amt] of Object.entries(up.costs)) {
        if ((inv[ing] || 0) < amt) ok = false;
      }
      if (!ok) {
        problems.push(`Action ${i}: insufficient components for ${a.upgrade}`);
        continue;
      }
      const ticks = prodUp[a.upgrade] ? 3 : up.ticks;
      step(ticks);
      for (const [ing, amt] of Object.entries(up.costs)) inv[ing] -= amt;
      loot -= up.enteloot;
      if (prodUp[a.upgrade]) {
        upgrades[loc].add(a.upgrade);
        boosted[loc].add(prodUp[a.upgrade].resource);
      } else {
        civic[loc].add(a.upgrade);
      }
    }
    if (loot < 0) problems.push(`Action ${i}: Enteloot dropped below 0 (${loot})`);
  }

  const spread = Object.values(upgrades).filter(s => s.size > 0).length;
  return { problems, tick, loot, loc, spread, upgrades, civic };
}

console.log('Starting Level 2 Planner...');
const finalState = solve(gameConfig);

const submissionPayload = { actions: finalState.actions || [] };
fs.writeFileSync('submission_level2.txt', JSON.stringify(submissionPayload, null, 2));

const check = validateActions(rawData, submissionPayload.actions, gameConfig);
console.log('--- FINAL RESULTS ---');
console.log(`Ticks used: ${finalState.tick} / ${rawData.run.total_ticks}`);
console.log(`Enteloot (solver): ${finalState.enteloot}`);
console.log(`Infrastructure Score: ${finalState.score}`);
console.log(`Towns with production: ${Object.entries(finalState.townUpgrades).filter(([, s]) => s.size).map(([id, s]) => id + ':' + s.size).join(', ')}`);
console.log(`Total Score (est): ${finalState.finalScore()}`);
console.log(`Actions: ${submissionPayload.actions.length}`);
console.log(`Validator: ${check.problems.length} invalid, spread=${check.spread}, tick=${check.tick}, loot=${check.loot}`);
if (check.problems.length) {
  console.log('First invalid actions:');
  for (const p of check.problems.slice(0, 15)) console.log('  ' + p);
}
