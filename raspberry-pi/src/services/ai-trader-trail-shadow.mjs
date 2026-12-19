// Shadow test (record and compare only, never trades): what would an AI Trader position have
// returned if, at its target, it had NOT been sold but had followed a trailing stop instead?
//
// Rule under test: after the target is reached the stop becomes the higher of
//   - the highest price since the target minus `trailPct`, and
//   - the target price minus `floorPct`;
// it only moves up. The position is closed at that stop, or at the close of the window.
// Fees and slippage are charged like the paper executor does (0.25% fee + 0.10% slippage per side).
export const TARGET_TRAIL_RULE = Object.freeze({ trailPct: 3, floorPct: 3, windowHours: 24 });
const FEE = 0.0025;
const SLIPPAGE = 0.001;

// candles: 15m candles after the real exit, oldest first, { timestamp, high, low, close }.
export function simulateTargetTrail({ targetPrice, candles, rule = TARGET_TRAIL_RULE }) {
  if (!(targetPrice > 0) || !Array.isArray(candles)) {
    throw new TypeError("A target price and candles are required.");
  }
  let highest = targetPrice;
  let stop = targetPrice * (1 - rule.floorPct / 100);
  const startMs = candles.length ? new Date(candles[0].timestamp).getTime() : 0;
  let last = null;
  for (const candle of candles) {
    if (new Date(candle.timestamp).getTime() - startMs >= rule.windowHours * 3_600_000) {
      break;
    }
    last = candle;
    // A candle that opens above the stop and dips to it exits at the stop; the high of the same
    // candle is not counted before the check, which is the cautious order.
    if (candle.low <= stop) {
      return { price: Math.min(stop, candle.high), reason: "TRAIL_STOP", exitAt: candle.timestamp };
    }
    highest = Math.max(highest, candle.high);
    stop = Math.max(stop, highest * (1 - rule.trailPct / 100));
  }
  return last
    ? { price: last.close, reason: "WINDOW_END", exitAt: last.timestamp }
    : { price: targetPrice, reason: "NO_DATA", exitAt: null };
}

// Money effect of selling at `hypotheticalPrice` instead of `actualPrice` (both before slippage).
export function trailShadowDeltaEur({ quantity, actualPrice, hypotheticalPrice }) {
  return quantity * (hypotheticalPrice - actualPrice) * (1 - SLIPPAGE) * (1 - FEE);
}
