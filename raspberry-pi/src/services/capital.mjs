// The capital model (operator decision 2026-12-19, paper and live alike): the bot may use the whole
// starting capital, in positions of POSITION_SIZE_EUR each, and never the profit it has made.
// Profit that has been realized stays in cash and is locked: usable capital is the starting capital
// minus what is currently invested, and never more than the cash that is really there (after
// losses the cash is the limit).
export const POSITION_SIZE_EUR = 150;
// A position smaller than a third of the trade size is not worth opening (also keeps live orders
// above the exchange minimum of EUR 5).
export const minPositionFor = (sizeEur) => Math.max(10, sizeEur / 3);

export function computeCapital({ startingBalance, availableBalance, openPositions }) {
  const starting = Number(startingBalance);
  const cash = Number(availableBalance);
  if (!Number.isFinite(starting) || starting < 0 || !Number.isFinite(cash) || cash < 0) {
    throw new TypeError("The portfolio capital data is invalid.");
  }
  let invested = 0;
  for (const position of openPositions) {
    const amount = Number(position.amount);
    const entryPrice = Number(position.entry_price ?? position.current_price);
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) {
      throw new TypeError("An open position has invalid exposure data.");
    }
    invested += amount * entryPrice;
  }
  return Object.freeze({
    startingBalance: starting,
    cash,
    invested,
    usable: Math.max(0, Math.min(cash, starting - invested)),
    lockedProfit: Math.max(0, cash + invested - starting)
  });
}
