const SCALE = 1_000_000_000_000n;
const ONE_MINUTE_MS = 60 * 1000;
const FOUR_HOUR_MS = 4 * 60 * 60 * 1000;
const FOUR_HOUR_FRESHNESS_MS = 8 * 60 * 60 * 1000;
const MEANREV_ACTIVATION_BASIS_POINTS = 70;
const MEANREV_TRAILING_DISTANCE_BASIS_POINTS = 25;
const MEANREV_STOP_LOSS_BASIS_POINTS = 60;
const LEGACY_MEANREV_ENTRY_FEE_BASIS_POINTS = 15;
const EXIT_NET_FACTOR_NUMERATOR = 9_965_025n;
const EXIT_NET_FACTOR_DENOMINATOR = 10_000_000n;
const ATR_STRATEGIES = new Set([
  "3.0.0-ema-4h",
  "3.0.0-donchian-regime",
  "3.1.0-ema-1h",
  "3.1.0-donchian-1h"
]);
const ATR_PROFIT_PROTECTION_STRATEGIES = new Set([
  "3.1.0-ema-1h",
  "3.1.0-donchian-1h"
]);
const XSMOM_STRATEGY_VERSIONS = new Set([
  "3.0.0-xsmom-slow",
  "3.1.0-xsmom-daily",
  "3.1.1-xsmom-daily"
]);
const MEANREV_STRATEGY_VERSION = "3.1.0-meanrev-15m";
const INVENTORY_SCALPER_STRATEGY_VERSION = "3.2.0-inventory-scalper";
const CRASH_REBOUND_STRATEGY_VERSION = "3.3.0-crash-rebound";
// Crash Rebound keeps only a wide hard stop here; its 12% trailing stop and 72-hour time
// stop are strategy SELL decisions on closed hourly candles (paper-strategy-engine).
export const CRASH_REBOUND_MAXIMUM_LOSS_BASIS_POINTS = 1000;
const DEEP_DIP_STRATEGY_VERSION = "3.4.0-deep-dip";
// Deep Dip likewise keeps only a wide hard stop here; its 7% target and 48-hour time stop
// are strategy SELL decisions on closed 15-minute candles (paper-strategy-engine).
export const DEEP_DIP_MAXIMUM_LOSS_BASIS_POINTS = 1500;
const TREND_PULLBACK_STRATEGY_VERSION = "3.5.0-trend-pullback";
// Trend Pullback keeps a 6% hard stop here; its 4% trailing stop on closed hourly closes
// and 144-hour time stop are strategy SELL decisions (paper-strategy-engine).
export const TREND_PULLBACK_MAXIMUM_LOSS_BASIS_POINTS = 600;
const WIDE_HARD_STOP_BASIS_POINTS = new Map([
  [CRASH_REBOUND_STRATEGY_VERSION, CRASH_REBOUND_MAXIMUM_LOSS_BASIS_POINTS],
  [DEEP_DIP_STRATEGY_VERSION, DEEP_DIP_MAXIMUM_LOSS_BASIS_POINTS],
  [TREND_PULLBACK_STRATEGY_VERSION, TREND_PULLBACK_MAXIMUM_LOSS_BASIS_POINTS]
]);
const MINIMUM_ATR_CANDLES = 15;
const INVENTORY_SCALPER_ONE_HOUR_MS = 60 * 60 * 1000;
const INVENTORY_SCALPER_ONE_HOUR_FRESHNESS_MS = 2 * INVENTORY_SCALPER_ONE_HOUR_MS;

export const POSITION_EXIT_POLICY = Object.freeze({
  version: "POSITION_EXIT_POLICY_V3_3_1",
  maximumLossBasisPoints: 500,
  atrMultipleNumerator: 5,
  atrMultipleDenominator: 2,
  profitProtectionActivationBasisPoints: 50,
  minimumProtectedProfitBasisPoints: 25,
  xsmomAtrMultipleNumerator: 3,
  xsmomAtrMultipleDenominator: 2,
  partialProfitTakeBasisPoints: 100,
  partialProfitTakeNumerator: 1,
  partialProfitTakeDenominator: 2,
  stopInterval: "1m",
  atrInterval: "4h",
  minimumAtrCandles: MINIMUM_ATR_CANDLES
});

export function assessPositionExit(
  position,
  marketPrice,
  oneMinuteCandles,
  fourHourCandles,
  now,
  marketPriceIsFresh = true,
  oneHourCandles = []
) {
  if (position.strategy_version === INVENTORY_SCALPER_STRATEGY_VERSION) {
    return assessInventoryScalperPositionExit(
      position,
      marketPrice,
      oneMinuteCandles,
      oneHourCandles,
      now,
      marketPriceIsFresh
    );
  }
  if (position.strategy_version === MEANREV_STRATEGY_VERSION) {
    return assessMeanRevPositionExit(position, marketPrice, oneMinuteCandles, now);
  }
  if (WIDE_HARD_STOP_BASIS_POINTS.has(position.strategy_version)) {
    return assessCrashReboundPositionExit(
      position,
      marketPrice,
      oneMinuteCandles,
      now,
      marketPriceIsFresh,
      WIDE_HARD_STOP_BASIS_POINTS.get(position.strategy_version)
    );
  }
  const mark = decimalToScaled(marketPrice);
  const nowMs = timestampMilliseconds(now);
  const economics = getPositionEconomics(position);
  const hardStop = maximumLossPrice(economics);
  let highWater = decimalToScaled(position.high_water_price ?? position.current_price);
  let existingStop = position.trailing_stop_price === null
    || position.trailing_stop_price === undefined
    ? null
    : decimalToScaled(position.trailing_stop_price);
  const atrQuality = validateFourHourCandles(fourHourCandles, nowMs);
  const atr = atrQuality.valid ? calculateAtr(fourHourCandles) : null;
  const isXsmom = XSMOM_STRATEGY_VERSIONS.has(position.strategy_version);
  const usesAtrProfitProtection = ATR_PROFIT_PROTECTION_STRATEGIES.has(
    position.strategy_version
  );
  const usesProfitProtection = isXsmom || usesAtrProfitProtection;
  const breakEvenStop = usesProfitProtection
    ? minimumNetExitPrice(economics, economics.entryCostBasis)
    : null;
  const minimumProfitStop = usesProfitProtection
    ? minimumNetExitPrice(
      economics,
      economics.entryCostBasis
        + economics.entryCostBasis
          * BigInt(POSITION_EXIT_POLICY.minimumProtectedProfitBasisPoints)
          / 10_000n
    )
    : null;
  const partialProfitTakePrice = position.profit_partial_taken === true
    ? null
    : minimumNetExitPrice(
      economics,
      economics.entryCostBasis
        + economics.entryCostBasis
          * BigInt(POSITION_EXIT_POLICY.partialProfitTakeBasisPoints)
          / 10_000n
    );
  let profitProtectionArmed = isXsmom && (
    (existingStop !== null && existingStop >= breakEvenStop)
    || hasReachedNetProfitActivation(economics, highWater)
  );
  if (usesAtrProfitProtection) {
    profitProtectionArmed = existingStop !== null
      && existingStop >= minimumProfitStop;
  }
  let useAtr = ATR_STRATEGIES.has(position.strategy_version)
    || (isXsmom && profitProtectionArmed);
  let dataQuality = atrQuality.reason;
  let lastExitCheckedAt = position.last_exit_checked_at ?? position.created_at;
  let stop = maxNullable(existingStop, hardStop);
  let stopReason = stop === hardStop ? "MAX_POSITION_LOSS_EXIT" : "ATR_TRAILING_EXIT";

  if (profitProtectionArmed && minimumProfitStop > stop) {
    stop = minimumProfitStop;
    stopReason = "ATR_TRAILING_EXIT";
  }

  if (useAtr && atr !== null && atr > 0n) {
    const candidateStop = calculateAtrStop(highWater, atr, isXsmom);
    if (candidateStop > stop) {
      stop = candidateStop;
      stopReason = "ATR_TRAILING_EXIT";
    }
  } else if (useAtr && atrQuality.valid) {
    dataQuality = "ZERO_ATR";
  }

  const minuteQuality = validateOneMinuteCandles(
    oneMinuteCandles,
    lastExitCheckedAt,
    nowMs
  );
  let partialProfitTrigger = null;
  if (minuteQuality.reason !== "VALID" && minuteQuality.reason !== "NO_NEW_1M_CANDLES") {
    dataQuality = minuteQuality.reason;
  } else if (minuteQuality.reason === "NO_NEW_1M_CANDLES"
    && atrQuality.valid && dataQuality === "VALID") {
    dataQuality = minuteQuality.reason;
  }
  for (const candle of minuteQuality.candles) {
    const low = decimalToScaled(candle.low);
    if (low <= stop) {
      const open = decimalToScaled(candle.open);
      return assessment({
        highWater,
        stop,
        atr,
        stopReason,
        dataQuality,
        shouldExit: true,
        exitPrice: scaledToDecimal(open < stop ? open : stop),
        triggerCandleAt: candle.timestamp,
        lastExitCheckedAt: candle.timestamp,
        triggerSource: "1M_CANDLE"
      });
    }
    const high = decimalToScaled(candle.high);
    highWater = maxScaled(highWater, high);
    const candleReachedProfitActivation = isXsmom
      ? hasReachedNetProfitActivation(economics, highWater)
      : usesAtrProfitProtection
        && hasReachedNetProfitActivation(economics, high);
    if (!profitProtectionArmed && candleReachedProfitActivation) {
      profitProtectionArmed = true;
      useAtr = true;
      if (minimumProfitStop > stop) {
        stop = minimumProfitStop;
        stopReason = "ATR_TRAILING_EXIT";
      }
    }
    if (useAtr && atr !== null && atr > 0n) {
      const candidateStop = calculateAtrStop(highWater, atr, isXsmom);
      if (candidateStop > stop) {
        stop = candidateStop;
        stopReason = "ATR_TRAILING_EXIT";
      }
    }
    lastExitCheckedAt = candle.timestamp;
    if (partialProfitTrigger === null && partialProfitTakePrice !== null
      && high >= partialProfitTakePrice) {
      partialProfitTrigger = candle.timestamp;
    }
  }

  highWater = maxScaled(highWater, mark);
  const markReachedProfitActivation = isXsmom
    ? hasReachedNetProfitActivation(economics, highWater)
    : usesAtrProfitProtection && marketPriceIsFresh
      && hasReachedNetProfitActivation(economics, mark);
  if (!profitProtectionArmed && markReachedProfitActivation) {
    profitProtectionArmed = true;
    useAtr = true;
    if (minimumProfitStop > stop) {
      stop = minimumProfitStop;
      stopReason = "ATR_TRAILING_EXIT";
    }
  }
  if (useAtr && atr !== null && atr > 0n) {
    const candidateStop = calculateAtrStop(highWater, atr, isXsmom);
    if (candidateStop > stop) {
      stop = candidateStop;
      stopReason = "ATR_TRAILING_EXIT";
    }
  }
  const shouldExit = mark <= stop
    && (!usesAtrProfitProtection || !profitProtectionArmed || marketPriceIsFresh);
  const candlePartialProfit = !shouldExit && partialProfitTrigger !== null;
  const markPartialProfit = !shouldExit && !candlePartialProfit
    && partialProfitTakePrice !== null
    && mark >= partialProfitTakePrice;
  const shouldTakePartialProfit = candlePartialProfit || markPartialProfit;
  return assessment({
    highWater,
    stop,
    atr,
    stopReason,
    dataQuality,
    shouldExit,
    shouldTakePartialProfit,
    exitPrice: shouldExit
      ? scaledToDecimal(mark)
      : candlePartialProfit
        ? scaledToDecimal(partialProfitTakePrice)
        : markPartialProfit ? scaledToDecimal(mark) : null,
    partialProfitTakePrice: partialProfitTakePrice === null
      ? null
      : scaledToDecimal(partialProfitTakePrice),
    triggerCandleAt: candlePartialProfit ? partialProfitTrigger : null,
    lastExitCheckedAt,
    triggerSource: shouldExit ? "MARK_PRICE"
      : candlePartialProfit ? "1M_CANDLE"
        : markPartialProfit ? "MARK_PRICE" : null
  });
}

function assessInventoryScalperPositionExit(
  position,
  marketPrice,
  oneMinuteCandles,
  oneHourCandles,
  now,
  marketPriceIsFresh
) {
  const nowMs = timestampMilliseconds(now);
  const mark = decimalToScaled(marketPrice);
  const target = decimalToScaled(position.target_price);
  const stop = decimalToScaled(position.stop_price);
  const expiryMs = timestampMilliseconds(position.expiry_timestamp);
  const lastExitCheckedAt = position.last_exit_checked_at ?? position.created_at;
  const minuteQuality = validateOneMinuteCandles(
    oneMinuteCandles,
    lastExitCheckedAt,
    nowMs
  );
  const highWater = maxScaled(
    decimalToScaled(position.high_water_price ?? position.current_price),
    marketPriceIsFresh ? mark : decimalToScaled(position.current_price)
  );
  let exitReason = "INVENTORY_SCALPER_HARD_STOP_EXIT";
  let exitPrice = null;
  let triggerCandleAt = null;
  let triggerSource = null;
  let checkedAt = lastExitCheckedAt;
  let dataQuality = minuteQuality.reason;

  for (const candle of minuteQuality.candles) {
    const low = decimalToScaled(candle.low);
    const high = decimalToScaled(candle.high);
    if (low <= stop) {
      exitPrice = decimalToScaled(candle.open) < stop
        ? candle.open
        : scaledToDecimal(stop);
      exitReason = "INVENTORY_SCALPER_HARD_STOP_EXIT";
      triggerCandleAt = candle.timestamp;
      triggerSource = "1M_CANDLE";
      checkedAt = candle.timestamp;
      break;
    }
    if (high >= target) {
      exitPrice = scaledToDecimal(target);
      exitReason = "INVENTORY_SCALPER_TARGET_EXIT";
      triggerCandleAt = candle.timestamp;
      triggerSource = "1M_CANDLE";
      checkedAt = candle.timestamp;
      break;
    }
    checkedAt = candle.timestamp;
  }

  if (exitPrice === null && marketPriceIsFresh && mark <= stop) {
    exitPrice = scaledToDecimal(mark);
    exitReason = "INVENTORY_SCALPER_HARD_STOP_EXIT";
    triggerSource = "MARK_PRICE";
  } else if (exitPrice === null && marketPriceIsFresh && mark >= target) {
    exitPrice = scaledToDecimal(mark);
    exitReason = "INVENTORY_SCALPER_TARGET_EXIT";
    triggerSource = "MARK_PRICE";
  }

  if (exitPrice === null && expiryMs <= nowMs) {
    if (marketPriceIsFresh) {
      exitPrice = scaledToDecimal(mark);
      exitReason = "INVENTORY_SCALPER_TIME_STOP_EXIT";
      triggerSource = "MARK_PRICE";
    } else {
      dataQuality = "STALE_MARKET_DATA";
    }
  }

  if (exitPrice === null && marketPriceIsFresh) {
    const regime = assessInventoryScalperOneHourRegime(oneHourCandles, nowMs);
    if (regime.valid && !regime.closeAboveEma) {
      exitPrice = scaledToDecimal(mark);
      exitReason = "INVENTORY_SCALPER_REGIME_EXIT";
      triggerSource = "MARK_PRICE";
    } else if (!regime.valid && dataQuality === "VALID") {
      dataQuality = regime.reason;
    }
  }

  return Object.freeze({
    highWaterPrice: scaledToDecimal(highWater),
    trailingStopPrice: null,
    atr: null,
    exitReason,
    dataQuality,
    shouldExit: exitPrice !== null,
    shouldTakePartialProfit: false,
    exitPrice,
    partialProfitTakePrice: null,
    triggerCandleAt,
    lastExitCheckedAt: checkedAt,
    triggerSource
  });
}

function assessInventoryScalperOneHourRegime(candles, nowMs) {
  if (!Array.isArray(candles) || candles.length < 50) {
    return { valid: false, reason: "INVENTORY_SCALPER_1H_DATA_UNAVAILABLE" };
  }
  const selected = normalizeAndSort(candles).slice(-50);
  for (let index = 0; index < selected.length; index += 1) {
    const candle = selected[index];
    const timestamp = timestampMilliseconds(candle.timestamp);
    if (timestamp + INVENTORY_SCALPER_ONE_HOUR_MS > nowMs
      || timestamp % INVENTORY_SCALPER_ONE_HOUR_MS !== 0
      || !validOhlc(candle)) {
      return { valid: false, reason: "INVENTORY_SCALPER_INVALID_1H_CANDLE" };
    }
    if (index > 0
      && timestamp - timestampMilliseconds(selected[index - 1].timestamp)
        !== INVENTORY_SCALPER_ONE_HOUR_MS) {
      return { valid: false, reason: "INVENTORY_SCALPER_GAPPED_1H_CANDLES" };
    }
  }
  const latestCloseTime = timestampMilliseconds(selected.at(-1).timestamp)
    + INVENTORY_SCALPER_ONE_HOUR_MS;
  if (nowMs - latestCloseTime > INVENTORY_SCALPER_ONE_HOUR_FRESHNESS_MS) {
    return { valid: false, reason: "INVENTORY_SCALPER_STALE_1H_CANDLES" };
  }
  const closes = selected.map(({ close }) => decimalToScaled(close));
  const alphaNumerator = 2n;
  const alphaDenominator = 51n;
  let ema = closes[0];
  for (const close of closes.slice(1)) {
    ema = (close * alphaNumerator + ema * (alphaDenominator - alphaNumerator))
      / alphaDenominator;
  }
  return {
    valid: true,
    closeAboveEma: closes.at(-1) > ema
  };
}

function readMeanRevEntryFeeBasisPoints(position) {
  const value = position.entry_fee_basis_points;
  if (value === undefined || value === null) {
    return LEGACY_MEANREV_ENTRY_FEE_BASIS_POINTS;
  }
  const basisPoints = Number(value);
  if (!Number.isSafeInteger(basisPoints) || basisPoints < 0) {
    throw new TypeError("A mean-reversion position has an invalid entry fee.");
  }
  return basisPoints;
}

function assessCrashReboundPositionExit(
  position,
  marketPrice,
  oneMinuteCandles,
  now,
  marketPriceIsFresh,
  maximumLossBasisPoints = CRASH_REBOUND_MAXIMUM_LOSS_BASIS_POINTS
) {
  const mark = decimalToScaled(marketPrice);
  const nowMs = timestampMilliseconds(now);
  const economics = getPositionEconomics(position);
  const stop = maximumLossPrice(economics, maximumLossBasisPoints);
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
        atr: null,
        stopReason: "MAX_POSITION_LOSS_EXIT",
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
    atr: null,
    stopReason: "MAX_POSITION_LOSS_EXIT",
    dataQuality,
    shouldExit,
    exitPrice: shouldExit ? scaledToDecimal(mark) : null,
    lastExitCheckedAt,
    triggerSource: shouldExit ? "MARK_PRICE" : null
  });
}

function assessMeanRevPositionExit(position, marketPrice, oneMinuteCandles, now) {
  const mark = decimalToScaled(marketPrice);
  const nowMs = timestampMilliseconds(now);
  const entryCostBasis = decimalToScaled(position.entry_price);
  const entryFeeBasisPoints = readMeanRevEntryFeeBasisPoints(position);
  const entryPrice = entryCostBasis * 10_000n
    / BigInt(10_000 + entryFeeBasisPoints);
  const hardStop = entryPrice
    * BigInt(10_000 - MEANREV_STOP_LOSS_BASIS_POINTS)
    / 10_000n;
  const activationPrice = entryPrice
    * BigInt(10_000 + MEANREV_ACTIVATION_BASIS_POINTS)
    / 10_000n;
  const existingStop = position.trailing_stop_price === null
    || position.trailing_stop_price === undefined
    ? null
    : decimalToScaled(position.trailing_stop_price);
  let highWater = maxScaled(
    decimalToScaled(position.high_water_price ?? position.current_price),
    entryPrice
  );
  let stop = maxNullable(existingStop, hardStop);
  let stopReason = stop > hardStop
    ? "MEANREV_TRAILING_TP_EXIT"
    : "MEANREV_STOP_LOSS_EXIT";
  let lastExitCheckedAt = position.last_exit_checked_at ?? position.created_at;
  const minuteQuality = validateOneMinuteCandles(
    oneMinuteCandles,
    lastExitCheckedAt,
    nowMs
  );
  const dataQuality = minuteQuality.reason;

  for (const candle of minuteQuality.candles) {
    const low = decimalToScaled(candle.low);
    if (low <= stop) {
      const open = decimalToScaled(candle.open);
      return assessment({
        highWater,
        stop,
        atr: null,
        stopReason,
        dataQuality,
        shouldExit: true,
        exitPrice: scaledToDecimal(open < stop ? open : stop),
        triggerCandleAt: candle.timestamp,
        lastExitCheckedAt: candle.timestamp,
        triggerSource: "1M_CANDLE"
      });
    }

    highWater = maxScaled(highWater, decimalToScaled(candle.high));
    if (highWater >= activationPrice) {
      const candidateStop = highWater
        * BigInt(10_000 - MEANREV_TRAILING_DISTANCE_BASIS_POINTS)
        / 10_000n;
      if (candidateStop > stop) {
        stop = candidateStop;
        stopReason = "MEANREV_TRAILING_TP_EXIT";
      }
    }
    lastExitCheckedAt = candle.timestamp;
  }

  highWater = maxScaled(highWater, mark);
  if (highWater >= activationPrice) {
    const candidateStop = highWater
      * BigInt(10_000 - MEANREV_TRAILING_DISTANCE_BASIS_POINTS)
      / 10_000n;
    if (candidateStop > stop) {
      stop = candidateStop;
      stopReason = "MEANREV_TRAILING_TP_EXIT";
    }
  }
  const shouldExit = mark <= stop;
  return assessment({
    highWater,
    stop,
    atr: null,
    stopReason,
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
  atr,
  stopReason,
  dataQuality,
  shouldExit,
  shouldTakePartialProfit = false,
  exitPrice,
  partialProfitTakePrice = null,
  triggerCandleAt = null,
  lastExitCheckedAt,
  triggerSource = null
}) {
  return Object.freeze({
    highWaterPrice: scaledToDecimal(highWater),
    trailingStopPrice: scaledToDecimal(stop),
    atr: atr === null ? null : scaledToDecimal(atr),
    exitReason: stopReason,
    dataQuality,
    shouldExit,
    shouldTakePartialProfit,
    exitPrice,
    partialProfitTakePrice,
    triggerCandleAt,
    lastExitCheckedAt,
    triggerSource
  });
}

function validateFourHourCandles(candles, nowMs) {
  if (!Array.isArray(candles) || candles.length < MINIMUM_ATR_CANDLES) {
    return { valid: false, reason: "INSUFFICIENT_4H_CANDLES" };
  }
  const selected = normalizeAndSort(candles).slice(-MINIMUM_ATR_CANDLES);
  for (let index = 0; index < selected.length; index += 1) {
    const candle = selected[index];
    const timestamp = timestampMilliseconds(candle.timestamp);
    if (timestamp + FOUR_HOUR_MS > nowMs || timestamp % FOUR_HOUR_MS !== 0
      || !validOhlc(candle)) {
      return { valid: false, reason: "INVALID_4H_CANDLE" };
    }
    if (index > 0
      && timestamp - timestampMilliseconds(selected[index - 1].timestamp) !== FOUR_HOUR_MS) {
      return { valid: false, reason: "GAPPED_4H_CANDLES" };
    }
  }
  const latestCloseTime = timestampMilliseconds(selected.at(-1).timestamp) + FOUR_HOUR_MS;
  if (nowMs - latestCloseTime > FOUR_HOUR_FRESHNESS_MS) {
    return { valid: false, reason: "STALE_4H_CANDLES" };
  }
  return { valid: true, reason: "VALID" };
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

function calculateAtr(candles) {
  const recent = normalizeAndSort(candles).slice(-MINIMUM_ATR_CANDLES);
  let total = 0n;
  for (let index = 1; index < recent.length; index += 1) {
    const previousClose = decimalToScaled(recent[index - 1].close);
    const high = decimalToScaled(recent[index].high);
    const low = decimalToScaled(recent[index].low);
    total += maxScaled(
      maxScaled(high - low, absolute(high - previousClose)),
      absolute(low - previousClose)
    );
  }
  return total / BigInt(recent.length - 1);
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

function maximumLossPrice(
  economics,
  maximumLossBasisPoints = POSITION_EXIT_POLICY.maximumLossBasisPoints
) {
  const { entryCostBasis } = economics;
  const maximumLoss = entryCostBasis
    * BigInt(maximumLossBasisPoints)
    / 10_000n;
  const minimumNetProceeds = entryCostBasis - maximumLoss;
  return minimumNetExitPrice(economics, minimumNetProceeds);
}

function minimumNetExitPrice(economics, minimumNetProceeds) {
  return ceilDivide(
    minimumNetProceeds * SCALE,
    economics.amountAfterExitCosts
  ) + 1n;
}

function hasReachedNetProfitActivation(economics, price) {
  const activationProfit = economics.entryCostBasis
    * BigInt(POSITION_EXIT_POLICY.profitProtectionActivationBasisPoints)
    / 10_000n;
  const estimatedNetProceeds = economics.amount * price / SCALE
    * EXIT_NET_FACTOR_NUMERATOR / EXIT_NET_FACTOR_DENOMINATOR;
  return estimatedNetProceeds >= economics.entryCostBasis + activationProfit;
}

function calculateAtrStop(highWater, atr, isXsmom) {
  const numerator = BigInt(isXsmom
    ? POSITION_EXIT_POLICY.xsmomAtrMultipleNumerator
    : POSITION_EXIT_POLICY.atrMultipleNumerator);
  const denominator = BigInt(isXsmom
    ? POSITION_EXIT_POLICY.xsmomAtrMultipleDenominator
    : POSITION_EXIT_POLICY.atrMultipleDenominator);
  return highWater - atr * numerator / denominator;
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

function maxNullable(left, right) {
  return left === null || right > left ? right : left;
}

function maxScaled(left, right) {
  return left > right ? left : right;
}

function absolute(value) {
  return value < 0n ? -value : value;
}

function ceilDivide(numerator, denominator) {
  return (numerator + denominator - 1n) / denominator;
}
