// Automatic position exits that run every runtime cycle, independent of strategy decisions.
// Every active strategy (Crash Rebound, Deep Dip, Trend Pullback, Squeeze Breakout) keeps only a wide hard
// stop here; its trailing stop, target and time stop are strategy SELL decisions on closed
// candles (paper-strategy-engine). The ATR trailing stop, partial profit take and the
// Mean Reversion / Inventory Scalper exits belonged to retired strategies and were removed
// (see docs/STRATEGY_RESEARCH_REGISTER.md).
const SCALE = 1_000_000_000_000n;
const ONE_MINUTE_MS = 60 * 1000;
const EXIT_NET_FACTOR_NUMERATOR = 9_965_025n;
const EXIT_NET_FACTOR_DENOMINATOR = 10_000_000n;
const CRASH_REBOUND_STRATEGY_VERSION = "3.3.0-crash-rebound";
// Crash Rebound: 12% trailing stop and 72-hour time stop on closed hourly candles.
export const CRASH_REBOUND_MAXIMUM_LOSS_BASIS_POINTS = 1000;
const DEEP_DIP_STRATEGY_VERSION = "3.4.0-deep-dip";
// Deep Dip: 6% target and 48-hour time stop on closed 15-minute candles.
export const DEEP_DIP_MAXIMUM_LOSS_BASIS_POINTS = 1500;
const TREND_PULLBACK_STRATEGY_VERSION = "3.5.1-trend-pullback";
// Trend Pullback: tiered trailing stop on closed hourly closes, profit floor and 144-hour time stop (engine side).
export const TREND_PULLBACK_MAXIMUM_LOSS_BASIS_POINTS = 600;
const SQUEEZE_BREAKOUT_STRATEGY_VERSION = "3.6.0-squeeze-breakout";
// Squeeze Breakout: ten-day time stop on the strategy side; only the hard stop lives here.
export const SQUEEZE_BREAKOUT_MAXIMUM_LOSS_BASIS_POINTS = 600;
const AI_TRADER_STRATEGY_VERSION = "4.0.0-ai-trader";
// AI Trader: the model sets its own target, stop and hold time (checked every analysis cycle);
// this 8% hard stop on 1-minute candles is the safety net behind them.
export const AI_TRADER_MAXIMUM_LOSS_BASIS_POINTS = 800;
const HARD_STOP_BASIS_POINTS = new Map([
  [CRASH_REBOUND_STRATEGY_VERSION, CRASH_REBOUND_MAXIMUM_LOSS_BASIS_POINTS],
  [DEEP_DIP_STRATEGY_VERSION, DEEP_DIP_MAXIMUM_LOSS_BASIS_POINTS],
  [TREND_PULLBACK_STRATEGY_VERSION, TREND_PULLBACK_MAXIMUM_LOSS_BASIS_POINTS],
  [SQUEEZE_BREAKOUT_STRATEGY_VERSION, SQUEEZE_BREAKOUT_MAXIMUM_LOSS_BASIS_POINTS],
  [AI_TRADER_STRATEGY_VERSION, AI_TRADER_MAXIMUM_LOSS_BASIS_POINTS]
]);

export const POSITION_EXIT_POLICY = Object.freeze({
  version: "POSITION_EXIT_POLICY_V4_0_0",
  // Fallback hard stop for a position of any other (retired) strategy version.
  maximumLossBasisPoints: 500,
  stopInterval: "1m"
});

export function getHardStopBasisPoints(strategyVersion) {
  return HARD_STOP_BASIS_POINTS.get(strategyVersion)
    ?? POSITION_EXIT_POLICY.maximumLossBasisPoints;
}

export function assessPositionExit(
  position,
  marketPrice,
  oneMinuteCandles,
  now,
  marketPriceIsFresh = true
) {
  const mark = decimalToScaled(marketPrice);
  const nowMs = timestampMilliseconds(now);
  const economics = getPositionEconomics(position);
  const stop = maximumLossPrice(economics, getHardStopBasisPoints(position.strategy_version));
  let highWater = decimalToScaled(position.high_water_price ?? position.current_price);
  let lastExitCheckedAt = position.last_exit_checked_at ?? position.created_at;
  const minuteQuality = validateOneMinuteCandles(oneMinuteCandles, lastExitCheckedAt, nowMs);
  const dataQuality = minuteQuality.reason;
  for (const candle of minuteQuality.candles) {
    const low = decimalToScaled(candle.low);
    if (low <= stop) {
      const open = decimalToScaled(candle.open);
      return assessment({
        highWater,
        stop,
        dataQuality,
        shouldExit: true,
        exitPrice: scaledToDecimal(open < stop ? open : stop),
        triggerCandleAt: candle.timestamp,
        lastExitCheckedAt: candle.timestamp,
        triggerSource: "1M_CANDLE"
      });
    }
    highWater = maxScaled(highWater, decimalToScaled(candle.high));
    lastExitCheckedAt = candle.timestamp;
  }
  if (marketPriceIsFresh) {
    highWater = maxScaled(highWater, mark);
  }
  const shouldExit = marketPriceIsFresh && mark <= stop;
  return assessment({
    highWater,
    stop,
    dataQuality,
    shouldExit,
    exitPrice: shouldExit ? scaledToDecimal(mark) : null,
    lastExitCheckedAt,
    triggerSource: shouldExit ? "MARK_PRICE" : null
  });
}

function assessment({
  highWater,
  stop,
  dataQuality,
  shouldExit,
  exitPrice,
  triggerCandleAt = null,
  lastExitCheckedAt,
  triggerSource = null
}) {
  return Object.freeze({
    highWaterPrice: scaledToDecimal(highWater),
    trailingStopPrice: scaledToDecimal(stop),
    exitReason: "MAX_POSITION_LOSS_EXIT",
    dataQuality,
    shouldExit,
    exitPrice,
    triggerCandleAt,
    lastExitCheckedAt,
    triggerSource
  });
}

function validateOneMinuteCandles(candles, checkedAt, nowMs) {
  if (!Array.isArray(candles)) {
    return { candles: [], reason: "INVALID_1M_CANDLES" };
  }
  const checkedAtMs = checkedAt ? timestampMilliseconds(checkedAt) : 0;
  const ordered = normalizeAndSort(candles)
    .filter(({ timestamp }) => timestampMilliseconds(timestamp) > checkedAtMs);
  const valid = [];
  let previousTimestamp = null;
  let hasGap = false;
  for (const candle of ordered) {
    const timestamp = timestampMilliseconds(candle.timestamp);
    if (timestamp % ONE_MINUTE_MS !== 0 || timestamp + ONE_MINUTE_MS > nowMs
      || !validOhlc(candle)) {
      return { candles: valid, reason: "INVALID_1M_CANDLE" };
    }
    const gapAfterCursor = previousTimestamp === null
      && timestamp - checkedAtMs > ONE_MINUTE_MS;
    const gapBetweenCandles = previousTimestamp !== null
      && timestamp - previousTimestamp !== ONE_MINUTE_MS;
    if (gapAfterCursor || gapBetweenCandles) {
      hasGap = true;
    }
    valid.push(candle);
    previousTimestamp = timestamp;
  }
  return {
    candles: valid,
    reason: hasGap ? "GAPPED_1M_CANDLES" : valid.length ? "VALID" : "NO_NEW_1M_CANDLES"
  };
}

function getPositionEconomics(position) {
  const amount = decimalToScaled(position.amount);
  const entryCostBasis = position.entry_cost_basis === undefined
    ? amount * decimalToScaled(position.entry_price) / SCALE
    : decimalToScaled(position.entry_cost_basis);
  const amountAfterExitCosts = amount * EXIT_NET_FACTOR_NUMERATOR
    / EXIT_NET_FACTOR_DENOMINATOR;
  if (amount <= 0n || entryCostBasis <= 0n || amountAfterExitCosts <= 0n) {
    throw new TypeError("An open paper position must have a positive cost basis and amount.");
  }
  return { amount, entryCostBasis, amountAfterExitCosts };
}

function maximumLossPrice(economics, maximumLossBasisPoints) {
  const { entryCostBasis } = economics;
  const maximumLoss = entryCostBasis
    * BigInt(maximumLossBasisPoints)
    / 10_000n;
  const minimumNetProceeds = entryCostBasis - maximumLoss;
  return ceilDivide(minimumNetProceeds * SCALE, economics.amountAfterExitCosts) + 1n;
}

function validOhlc(candle) {
  const open = decimalToScaled(candle.open);
  const high = decimalToScaled(candle.high);
  const low = decimalToScaled(candle.low);
  const close = decimalToScaled(candle.close);
  return low > 0n && open > 0n && high >= maxScaled(open, close)
    && low <= open && low <= close;
}

function normalizeAndSort(candles) {
  return [...new Map(candles.map((candle) => [
    new Date(timestampMilliseconds(candle.timestamp)).toISOString(),
    { ...candle, timestamp: new Date(timestampMilliseconds(candle.timestamp)).toISOString() }
  ])).values()].sort((left, right) =>
    timestampMilliseconds(left.timestamp) - timestampMilliseconds(right.timestamp)
  );
}

function decimalToScaled(value) {
  const text = typeof value === "number" ? String(value) : value;
  const match = typeof text === "string"
    ? /^(-?)(\d+)(?:\.(\d{1,12}))?$/.exec(text)
    : null;
  if (!match) {
    throw new TypeError("A valid decimal value is required by the position exit policy.");
  }
  const fraction = (match[3] || "").padEnd(12, "0");
  const scaled = BigInt(match[2]) * SCALE + BigInt(fraction || "0");
  return match[1] === "-" ? -scaled : scaled;
}

function scaledToDecimal(value) {
  const sign = value < 0n ? "-" : "";
  const absoluteValue = value < 0n ? -value : value;
  const whole = absoluteValue / SCALE;
  const fraction = (absoluteValue % SCALE).toString().padStart(12, "0");
  return `${sign}${whole}.${fraction}`;
}

function timestampMilliseconds(value) {
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new TypeError("A valid candle timestamp is required by the position exit policy.");
  }
  return timestamp;
}

function maxScaled(left, right) {
  return left > right ? left : right;
}

function ceilDivide(numerator, denominator) {
  return (numerator + denominator - 1n) / denominator;
}
