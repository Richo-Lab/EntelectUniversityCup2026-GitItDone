/**
 * NOTE: the spec describes Level 1 scoring qualitatively only:
 *   "Contribution to the score is your generation of Enteloot, as well as
 *    the value of the items you hold at the end. A multiplier will be
 *    applied based on the number of items you sold."
 * No exact formula/coefficients are given. This module isolates that
 * assumption in one place so it's easy to swap once the real formula
 * (or a scoring API response) is available - nothing else in the engine
 * depends on these specifics.
 */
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

  const enteloot_generated = state.enteloot; // Enteloot held at final tick

  // Placeholder multiplier curve - replace once the exact formula is known.
  const sellMultiplier = 1 + itemsSold * 0.01;

  return {
    enteloot_generated,
    heldValue,
    itemsSold,
    sellMultiplier,
    score: Math.floor((enteloot_generated + heldValue) * sellMultiplier),
  };
}

module.exports = { scoreLevel1 };
