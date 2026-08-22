function scoreLevel1(state, log, config) {
  const itemsSold = log
    .filter((e) => e.type === 'sell' && e.valid)
    .reduce((sum, e) => sum + Object.values(e.spent || {}).reduce((a, b) => a + b, 0), 0);

  const heldValue = Object.entries(state.inventory.snapshot()).reduce((sum, [item, qty]) => {
    let sellPrice = 0;
    try {
      sellPrice = config.getResource(item).sell_price;
    } catch (e) {
      sellPrice = 0;
    }
    return sum + sellPrice * qty;
  }, 0);

  const enteloot_generated = state.enteloot;
  const sellMultiplier = 1 + itemsSold * 0.01;

  return {
    enteloot_generated,
    heldValue,
    itemsSold,
    sellMultiplier,
    score: Math.floor((enteloot_generated + heldValue) * sellMultiplier),
  };
}

function scoreLevel2(state, log, config) {
  let infrastructureScore = 0;
  let townsWithUpgrades = 0;

  const townsMap = state.towns || (state.level && state.level.towns) || {};
  const townEntries = Object.values(townsMap);

  for (const town of townEntries) {
    if (town.upgrades && town.upgrades.length > 0) {
      townsWithUpgrades += 1;
      for (const upgradeKey of town.upgrades) {
        const upgradeDef = config.findUpgrade(upgradeKey);
        if (upgradeDef && upgradeDef.score_value) {
          infrastructureScore += upgradeDef.score_value;
        }
      }
    }
  }

  const totalTowns = townEntries.length;
  const distributionMultiplier = totalTowns > 0 ? 1 + (townsWithUpgrades / totalTowns) : 1;

  const heldValue = Object.entries(state.inventory.snapshot()).reduce((sum, [item, qty]) => {
    let price = 0;
    try {
      price = config.getResource(item).sell_price;
    } catch (e) {
      price = 0;
    }
    return sum + price * qty;
  }, 0);

  const enteloot = state.enteloot || 0;
  const baseScore = infrastructureScore + enteloot + heldValue;
  const score = Math.floor(baseScore * distributionMultiplier);

  return {
    infrastructureScore,
    townsWithUpgrades,
    totalTowns,
    distributionMultiplier,
    enteloot,
    heldValue,
    score,
  };
}

function scoreLevel3(state, log, config) {
  return scoreLevel2(state, log, config);
}

function scoreLevel4(state, log, config) {
  return scoreLevel2(state, log, config);
}

module.exports = { scoreLevel1, scoreLevel2, scoreLevel3, scoreLevel4 };
