export const PAPER_STRATEGIES = Object.freeze([
  Object.freeze({
    name: "CryptoPulse EMA 1h",
    version: "3.1.0-ema-1h",
    family: "ema",
    priority: 1,
    active: false
  }),
  Object.freeze({
    name: "CryptoPulse Donchian 1h Regime",
    version: "3.1.0-donchian-1h",
    family: "donchian",
    priority: 2,
    active: false
  }),
  Object.freeze({
    name: "CryptoPulse Cross-Sectional Momentum Daily",
    version: "3.1.1-xsmom-daily",
    family: "xsmom",
    priority: 3,
    active: false
  }),
  Object.freeze({
    name: "CryptoPulse Mean Reversion 15m",
    version: "3.1.0-meanrev-15m",
    family: "meanrev",
    priority: 0,
    active: false
  }),
  Object.freeze({
    name: "CryptoPulse Inventory Scalper 5m",
    version: "3.2.0-inventory-scalper",
    family: "inventory-scalper",
    priority: 4,
    active: false
  }),
  Object.freeze({
    name: "CryptoPulse Crash Rebound 1h",
    version: "3.3.0-crash-rebound",
    family: "crash-rebound",
    priority: 5,
    active: true
  }),
  Object.freeze({
    name: "CryptoPulse Deep Dip 15m",
    version: "3.4.0-deep-dip",
    family: "deep-dip",
    priority: 6,
    active: true
  }),
  Object.freeze({
    name: "CryptoPulse Trend Pullback 1h",
    version: "3.5.1-trend-pullback",
    family: "trend-pullback",
    priority: 7,
    active: true
  })
]);

// Only active strategies may open new positions. Inactive strategies stay registered so
// their history remains readable and any position they still hold keeps exit management.
export const ACTIVE_PAPER_STRATEGIES = Object.freeze(PAPER_STRATEGIES.filter(({ active }) => active));
export const ACTIVE_PAPER_STRATEGY_VERSIONS = Object.freeze(
  ACTIVE_PAPER_STRATEGIES.map(({ version }) => version)
);

export const LEGACY_PAPER_STRATEGIES = Object.freeze([
  Object.freeze({ version: "3.0.0-ema-4h", family: "ema" }),
  Object.freeze({ version: "3.0.0-donchian-regime", family: "donchian" }),
  Object.freeze({ version: "3.0.0-xsmom-slow", family: "xsmom" }),
  Object.freeze({ version: "3.1.0-xsmom-daily", family: "xsmom" }),
  // 3.5.0 ran on 2026-12-14 without opening a position; replaced by 3.5.1.
  Object.freeze({ version: "3.5.0-trend-pullback", family: "trend-pullback" })
]);
export const ALL_PAPER_STRATEGIES = Object.freeze([
  ...PAPER_STRATEGIES,
  ...LEGACY_PAPER_STRATEGIES
]);
export const PAPER_STRATEGY_INTERVALS = Object.freeze(["5m", "15m", "1h", "1d"]);
export const MIN_DAILY_TURNOVER_EUR = 100_000;
export const XSMOM_REBALANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const XSMOM_MAX_ENTRY_RETURN_3D_PCT = 40;
export const MEANREV_ENTRIES_ENABLED = false;
export const MEANREV_MIN_DAILY_TURNOVER_EUR = 500_000;
export const MEANREV_MAX_SPREAD_PERCENT = 0.15;
export const MEANREV_MARKET_DATA_MAX_AGE_MS = 15 * 1000;
export const INVENTORY_SCALPER_STRATEGY_VERSION = "3.2.0-inventory-scalper";
export const INVENTORY_SCALPER_MARKET_DATA_MAX_AGE_MS = 60 * 1000;
export const INVENTORY_SCALPER_MIN_DAILY_TURNOVER_EUR = 1_000_000;
export const INVENTORY_SCALPER_MAX_SPREAD_PERCENT = 0.05;
export const INVENTORY_SCALPER_TARGET_NET_PROFIT_PCT = 0.5;
export const INVENTORY_SCALPER_MAX_STOP_DISTANCE_PCT = 0.75;
export const CRASH_REBOUND_STRATEGY_VERSION = "3.3.0-crash-rebound";
// Research basis: docs/reports/CRASH_REBOUND_STRATEGY_RESEARCH_2026-12-14.md
export const CRASH_REBOUND_RULES = Object.freeze({
  markets: Object.freeze([
    "BTC-EUR", "ETH-EUR", "SOL-EUR", "XRP-EUR", "ADA-EUR", "LINK-EUR",
    "DOGE-EUR", "LTC-EUR", "AVAX-EUR", "DOT-EUR", "BCH-EUR", "XLM-EUR"
  ]),
  drawdownLookbackHours: 72,
  drawdownTriggerPct: 20,
  armWindowHours: 72,
  bouncePct: 3,
  episodeCooldownHours: 72,
  basketSize: 5,
  trailingStopPct: 12,
  hardStopPct: 10,
  maxHoldHours: 72,
  entryWindowMs: 60 * 60 * 1000
});
export const DEEP_DIP_STRATEGY_VERSION = "3.4.0-deep-dip";
// Research basis: docs/reports/DEEP_DIP_STRATEGY_RESEARCH_2026-12-15.md
export const DEEP_DIP_RULES = Object.freeze({
  dropLookbackCandles: 48,
  dropTriggerPct: 18,
  watchDropPct: 12,
  // More simultaneous triggers than this is a market-wide crash: Crash Rebound's domain.
  maxSimultaneousTriggers: 4,
  turnoverCandles: 96,
  minTurnover24hEur: 200_000,
  maxSpreadPercent: 0.25,
  targetPct: 6,
  hardStopPct: 15,
  maxHoldHours: 48,
  maxOpenPositions: 4
});
export const TREND_PULLBACK_STRATEGY_VERSION = "3.5.1-trend-pullback";
// Research basis: docs/reports/TREND_PULLBACK_STRATEGY_RESEARCH_2026-12-14.md and
// docs/reports/MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md (3.5.1: 8% rise, five positions).
export const TREND_PULLBACK_RULES = Object.freeze({
  // Momentum: the latest hourly close against the daily close seven closed days back.
  riseLookbackDays: 7,
  minRisePct: 8,
  // Trend: the latest hourly close above the EMA20 of closed daily closes.
  dailyTrendEmaPeriod: 20,
  // Pullback: a falling hourly Wilder RSI14 at or below this level.
  rsiPeriod: 14,
  maxRsi: 38,
  // Decisions are recorded for markets that are rising and trending with RSI at or below
  // this level, so the dashboard can show what is close to triggering.
  watchRsi: 45,
  // Regime: BTC-EUR's latest hourly close above its 144-hour simple average.
  regimeSymbol: "BTC-EUR",
  regimeSmaHours: 144,
  turnoverCandles: 24,
  minTurnover24hEur: 200_000,
  maxSpreadPercent: 0.25,
  trailingStopPct: 4,
  hardStopPct: 6,
  maxHoldHours: 144,
  maxOpenPositions: 5
});

const STABLECOIN_BASES = new Set([
  "AEUR",
  "DAI",
  "EURS",
  "EURC",
  "EURCV",
  "EURT",
  "FDUSD",
  "PYUSD",
  "USDC",
  "USDE",
  "USDP",
  "USDT",
  "TUSD",
  "XEUR"
]);
const ONE_HOUR_MS = 60 * 60 * 1000;
const FOUR_HOUR_MS = 4 * 60 * 60 * 1000;
const DAILY_MS = 24 * 60 * 60 * 1000;
const FIVE_MINUTE_MS = 5 * 60 * 1000;
const FIFTEEN_MINUTE_MS = 15 * 60 * 1000;
const MARKET_DATA_MAX_AGE_MS = 15 * 60 * 1000;
const FIVE_MINUTE_MAX_AGE_MS = 10 * 60 * 1000;
const FIFTEEN_MINUTE_MAX_AGE_MS = 30 * 60 * 1000;
const ONE_HOUR_MAX_AGE_MS = 2 * ONE_HOUR_MS;
const DAILY_MAX_AGE_MS = 72 * 60 * 60 * 1000;
const MIN_ONE_HOUR_CANDLES = 56;
const MIN_DAILY_CANDLES = 50;
const MIN_TURNOVER_CANDLES = 20;
const MEANREV_RSI_PERIOD = 14;
const MEANREV_VOLUME_PERIOD = 20;
const EMA_STRATEGY = PAPER_STRATEGIES[0];
const DONCHIAN_STRATEGY = PAPER_STRATEGIES[1];
const XSMOM_STRATEGY = PAPER_STRATEGIES[2];
const MEANREV_STRATEGY = PAPER_STRATEGIES[3];
const INVENTORY_SCALPER_STRATEGY = PAPER_STRATEGIES[4];
const CRASH_REBOUND_STRATEGY = PAPER_STRATEGIES[5];
const DEEP_DIP_STRATEGY = PAPER_STRATEGIES[6];
const TREND_PULLBACK_STRATEGY = PAPER_STRATEGIES[7];
const CRASH_REBOUND_MARKETS = new Set(CRASH_REBOUND_RULES.markets);
const STRATEGY_FAMILY_BY_VERSION = new Map(
  ALL_PAPER_STRATEGIES.map(({ version, family }) => [version, family])
);

export function getPaperStrategyFamily(version) {
  return STRATEGY_FAMILY_BY_VERSION.get(version) || null;
}

export function analyzePaperStrategies({
  markets,
  candlesBySymbol,
  snapshotsBySymbol,
  openPositions = [],
  latestXsmomTradeAt = null,
  lastXsmomRebalanceAt = null,
  xsmomRebalanceClockMode = "legacy",
  activeStrategyVersions = ACTIVE_PAPER_STRATEGY_VERSIONS,
  now = new Date()
}) {
  const analysisTime = readTime(now);
  if (!Array.isArray(markets) || !(candlesBySymbol instanceof Map)
    || !(snapshotsBySymbol instanceof Map) || !Array.isArray(openPositions)) {
    throw new TypeError("Paper strategy inputs are invalid.");
  }
  if (!Array.isArray(activeStrategyVersions)) {
    throw new TypeError("The active paper strategy versions are invalid.");
  }
  const activeVersions = new Set(activeStrategyVersions);
  if (!["legacy", "persistent"].includes(xsmomRebalanceClockMode)) {
    throw new TypeError("The XSMOM rebalance clock mode is invalid.");
  }

  const openPositionByStrategy = new Map(openPositions.map((position) => [
    `${position.strategy_version}:${position.symbol}`,
    position
  ]));
  const contexts = markets.map(({ symbol }) => createMarketContext({
    symbol,
    candles: candlesBySymbol.get(symbol) || [],
    snapshot: snapshotsBySymbol.get(symbol) || null,
    now: analysisTime
  }));
  const marketContexts = new Map(contexts.map((context) => [context.symbol, context]));
  const eligible = contexts.filter(({ eligible: isEligible }) => isEligible);
  const decisions = [];
  const strategyErrors = [];
  let xsmomRebalanceDue = false;

  for (const strategy of PAPER_STRATEGIES) {
    const strategyDecisions = [];
    try {
      let strategyState = Object.freeze({ marketContexts });
      if (strategy.version === XSMOM_STRATEGY.version) {
        xsmomRebalanceDue = xsmomRebalanceClockMode === "persistent"
          ? isPersistentXsmomRebalanceDue(lastXsmomRebalanceAt, analysisTime)
          : isXsmomRebalanceDue(latestXsmomTradeAt, analysisTime);
        strategyState = Object.freeze({
          ranks: rankXsmomMarkets(eligible),
          rebalanceDue: xsmomRebalanceDue,
          marketContexts
        });
      }
      if (strategy.version === CRASH_REBOUND_STRATEGY.version) {
        strategyState = Object.freeze({
          marketContexts,
          crashRebound: assessCrashRebound(marketContexts, openPositions, analysisTime)
        });
      }
      if (strategy.version === DEEP_DIP_STRATEGY.version) {
        strategyState = Object.freeze({
          marketContexts,
          deepDip: assessDeepDip(contexts, analysisTime)
        });
      }
      if (strategy.version === TREND_PULLBACK_STRATEGY.version) {
        strategyState = Object.freeze({
          marketContexts,
          trendPullback: assessTrendPullback(contexts, marketContexts, analysisTime)
        });
      }
      for (const context of contexts) {
        const heldPosition = openPositionByStrategy.get(`${strategy.version}:${context.symbol}`);
        if (!heldPosition && (!activeVersions.has(strategy.version)
          || (strategy.version === CRASH_REBOUND_STRATEGY.version
            && !CRASH_REBOUND_MARKETS.has(context.symbol))
          // Deep Dip and Trend Pullback record decisions only near or at their trigger, plus
          // one reference row each (the deepest drop; the BTC regime) for the dashboard's
          // "how close is a buy" view. Quiet markets would otherwise add a row every cycle.
          || (strategy.version === DEEP_DIP_STRATEGY.version
            && !strategyState.deepDip.signals.has(context.symbol)
            && strategyState.deepDip.closest?.symbol !== context.symbol)
          || (strategy.version === TREND_PULLBACK_STRATEGY.version
            && !strategyState.trendPullback.signals.has(context.symbol)
            && context.symbol !== TREND_PULLBACK_RULES.regimeSymbol))) {
          continue;
        }
        strategyDecisions.push(createStrategyDecision(
          strategy,
          context,
          heldPosition,
          strategyState
        ));
      }
      decisions.push(...strategyDecisions);
    } catch (error) {
      strategyErrors.push(Object.freeze({
        strategyVersion: strategy.version,
        code: safeErrorCode(error)
      }));
      for (const context of contexts) {
        decisions.push(createDecision(strategy, context, "WAIT", "STRATEGY_ERROR", {
          errorCode: safeErrorCode(error)
        }));
      }
    }
  }

  return Object.freeze({
    decisions: Object.freeze(decisions),
    eligibleMarketCount: eligible.length,
    staleMarkets: Object.freeze(contexts
      .filter(({ exclusionReason }) => exclusionReason
        && !["STABLECOIN_MARKET", "LOW_DAILY_TURNOVER"].includes(exclusionReason))
      .map(({ symbol, exclusionReason }) => Object.freeze({
        symbol,
        reason: exclusionReason
      }))),
    excludedMarkets: Object.freeze(contexts
      .filter(({ exclusionReason }) => exclusionReason)
      .map(({ symbol, exclusionReason }) => Object.freeze({
        symbol,
        reason: exclusionReason
      }))),
    strategyErrors: Object.freeze(strategyErrors),
    xsmomRebalanceDue
  });
}

function createMarketContext({ symbol, candles, snapshot, now }) {
  const normalized = normalizeCandles(candles, symbol, now);
  const marketData = validateSnapshot(snapshot, now);
  const fifteenMinute = normalized.get("15m");
  const oneHour = normalized.get("1h");
  const daily = normalized.get("1d");
  let exclusionReason = null;
  const base = symbol.split("-")[0];

  if (STABLECOIN_BASES.has(base)) {
    exclusionReason = "STABLECOIN_MARKET";
  } else if (!marketData.available) {
    exclusionReason = marketData.reason;
  } else if (oneHour.candles.length < MIN_ONE_HOUR_CANDLES
    || daily.candles.length < MIN_DAILY_CANDLES) {
    exclusionReason = "INSUFFICIENT_CLOSED_CANDLES";
  } else if (!isFresh(oneHour.candles.at(-1), ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, now)) {
    exclusionReason = "STALE_1H_CANDLES";
  } else if (!isFresh(daily.candles.at(-1), DAILY_MS, DAILY_MAX_AGE_MS, now)) {
    exclusionReason = "STALE_1D_CANDLES";
  } else if (oneHour.invalidCount + daily.invalidCount > 0) {
    exclusionReason = "INVALID_CANDLES";
  } else if (medianDailyTurnover(daily.candles) < MIN_DAILY_TURNOVER_EUR) {
    exclusionReason = "LOW_DAILY_TURNOVER";
  }

  return Object.freeze({
    symbol,
    now,
    candles: normalized,
    marketData,
    eligible: exclusionReason === null,
    exclusionReason,
    dailyEma50: calculateEma(daily.candles.map(({ close }) => close), 50)
  });
}

function createStrategyDecision(strategy, context, heldPosition, strategyState) {
  if (strategy.version === CRASH_REBOUND_STRATEGY.version) {
    return analyzeCrashReboundStrategy(context, heldPosition, strategyState.crashRebound);
  }
  if (strategy.version === DEEP_DIP_STRATEGY.version) {
    return analyzeDeepDipStrategy(context, heldPosition, strategyState.deepDip);
  }
  if (strategy.version === TREND_PULLBACK_STRATEGY.version) {
    return analyzeTrendPullbackStrategy(context, heldPosition, strategyState.trendPullback);
  }
  if (strategy.version === MEANREV_STRATEGY.version) {
    return analyzeMeanRevStrategy(context, heldPosition);
  }
  if (strategy.version === INVENTORY_SCALPER_STRATEGY.version) {
    return analyzeInventoryScalperStrategy(context, heldPosition, strategyState.marketContexts);
  }
  if (!context.eligible) {
    return createDecision(strategy, context, "WAIT", context.exclusionReason, {
      universeEligible: false,
      dailyTurnoverEur: medianDailyTurnover(context.candles.get("1d").candles)
    });
  }

  function analyzeInventoryScalperStrategy(context, heldPosition, marketContexts) {
    const candles5m = context.candles.get("5m").candles;
    const candles1h = context.candles.get("1h").candles;
    const snapshot = context.marketData;
    const btc = contextLookup(marketContexts, "BTC-EUR");
    const fiveMinuteTail = contiguousCandleTail(candles5m, FIVE_MINUTE_MS);
    const regime = assessOneHourRegime(candles1h, context.now);
    const btcRegime = assessOneHourRegime(btc?.candles.get("1h").candles || [], context.now);
    const turnover = snapshot.price !== null && snapshot.volume !== null
      ? snapshot.price * snapshot.volume
      : 0;
    const spreadPercent = snapshot.available
      ? meanRevSpreadPercent(snapshot)
      : null;
    const commonIndicators = {
      btcCloseAboveEma50: btcRegime.available ? btcRegime.closeAboveEma : null,
      btcEma50NotFalling: btcRegime.available ? btcRegime.emaNotFalling : null,
      closeAboveEma50: regime.available ? regime.closeAboveEma : null,
      ema50NotFalling: regime.available ? regime.emaNotFalling : null,
      dailyTurnoverEur: snapshot.price !== null && snapshot.volume !== null
        ? round(turnover)
        : null,
      spreadPercent: spreadPercent === null ? null : round(spreadPercent),
      targetNetProfitPct: INVENTORY_SCALPER_TARGET_NET_PROFIT_PCT
    };
    let exclusionReason = null;
    if (heldPosition) {
      return createDecision(
        INVENTORY_SCALPER_STRATEGY,
        context,
        "HOLD",
        "INVENTORY_SCALPER_POSITION_HELD",
        commonIndicators
      );
    }
    if (!snapshot.available
      || context.now.getTime() - Date.parse(snapshot.capturedAt)
        > INVENTORY_SCALPER_MARKET_DATA_MAX_AGE_MS) {
      exclusionReason = snapshot.available ? "STALE_MARKET_DATA" : snapshot.reason;
    } else if (snapshot.volume === null || snapshot.volume < 0) {
      exclusionReason = "INVENTORY_SCALPER_TURNOVER_UNAVAILABLE";
    } else if (snapshot.bid === null || snapshot.ask === null
      || snapshot.bid <= 0 || snapshot.ask < snapshot.bid) {
      exclusionReason = "INVENTORY_SCALPER_SPREAD_UNAVAILABLE";
    } else if (spreadPercent === null
      || spreadPercent > INVENTORY_SCALPER_MAX_SPREAD_PERCENT) {
      exclusionReason = "INVENTORY_SCALPER_SPREAD_TOO_WIDE";
    } else if (turnover < INVENTORY_SCALPER_MIN_DAILY_TURNOVER_EUR) {
      exclusionReason = "INVENTORY_SCALPER_LOW_TURNOVER";
    } else if (btc === null || !btcRegime.available) {
      exclusionReason = "BTC_REGIME_DATA_UNAVAILABLE";
    } else if (!btcRegime.closeAboveEma || !btcRegime.emaNotFalling) {
      exclusionReason = "BTC_REGIME_OFF";
    } else if (!regime.available) {
      exclusionReason = regime.reason;
    } else if (!regime.closeAboveEma || !regime.emaNotFalling) {
      exclusionReason = "INVENTORY_SCALPER_1H_REGIME_OFF";
    } else if (fiveMinuteTail.length < 16) {
      exclusionReason = "INVENTORY_SCALPER_INSUFFICIENT_5M_CANDLES";
    } else if (!isFresh(
      fiveMinuteTail.at(-1),
      FIVE_MINUTE_MS,
      FIVE_MINUTE_MAX_AGE_MS,
      context.now
    )) {
      exclusionReason = "INVENTORY_SCALPER_STALE_5M_CANDLES";
    }

    const trigger = exclusionReason
      ? null
      : createInventoryScalperTrigger(fiveMinuteTail, snapshot.ask);
    const indicators = {
      ...commonIndicators,
      fiveMinuteCandles: fiveMinuteTail.length,
      rsi14: trigger?.rsi ?? null,
      previousRsi14: trigger?.previousRsi ?? null,
      anchorPrice: trigger ? round(trigger.anchor) : null,
      lowerBandPrice: trigger ? round(trigger.lowerBand) : null,
      signalSwingLow: trigger ? round(trigger.swingLow) : null,
      stopPrice: trigger ? round(trigger.stopPrice) : null,
      expectedNetAtAnchorPct: trigger ? round(trigger.expectedNetPct) : null,
      pullbackBelowLowerBand: trigger?.pullbackBelowLowerBand ?? false,
      reclaimAboveLowerBand: trigger?.reclaimAboveLowerBand ?? false
    };
    if (exclusionReason) {
      return createDecision(
        INVENTORY_SCALPER_STRATEGY,
        context,
        "WAIT",
        exclusionReason,
        indicators
      );
    }
    if (!trigger?.valid) {
      return createDecision(
        INVENTORY_SCALPER_STRATEGY,
        context,
        "HOLD",
        trigger?.reason || "INVENTORY_SCALPER_RECLAIM_NOT_CONFIRMED",
        indicators
      );
    }
    return createDecision(
      INVENTORY_SCALPER_STRATEGY,
      context,
      "BUY",
      "INVENTORY_SCALPER_5M_PULLBACK_RECLAIM",
      indicators
    );
  }

  function createInventoryScalperTrigger(candles, entryAsk) {
    const referenceCandles = candles.slice(-14, -2);
    const pullback = candles.at(-2);
    const reclaim = candles.at(-1);
    const volume = referenceCandles.reduce((sum, candle) => sum + candle.volume, 0);
    if (referenceCandles.length !== 12 || volume <= 0) {
      return { valid: false, reason: "INVENTORY_SCALPER_INVALID_VOLUME_ANCHOR" };
    }
    const weightedTypicalTotal = referenceCandles.reduce((sum, candle) =>
      sum + ((candle.high + candle.low + candle.close) / 3) * candle.volume, 0);
    const anchor = weightedTypicalTotal / volume;
    const variance = referenceCandles.reduce((sum, candle) => {
      const typical = (candle.high + candle.low + candle.close) / 3;
      return sum + ((typical - anchor) ** 2) * candle.volume;
    }, 0) / volume;
    const lowerBand = anchor - Math.sqrt(variance);
    const closes = candles.map(({ close }) => close);
    const previousRsi = calculateWilderRsi(closes.slice(0, -1), MEANREV_RSI_PERIOD);
    const rsi = calculateWilderRsi(closes, MEANREV_RSI_PERIOD);
    const pullbackBelowLowerBand = pullback.low < lowerBand;
    const reclaimAboveLowerBand = reclaim.close > lowerBand
      && reclaim.close > pullback.close;
    const swingLow = Math.min(pullback.low, reclaim.low);
    const atr = calculateSimpleAtr(candles.slice(-15));
    const stopPrice = swingLow - atr * 0.1;
    const maxStopDistance = Math.min(
      atr,
      entryAsk * INVENTORY_SCALPER_MAX_STOP_DISTANCE_PCT / 100
    );
    const stopDistance = entryAsk - stopPrice;
    const stopValid = atr > 0 && stopPrice > 0
      && stopDistance > 0 && stopDistance <= maxStopDistance;
    const expectedNetPct = entryAsk > 0
      ? ((anchor * 0.999 * 0.9975) / (entryAsk * 1.001 * 1.0025) - 1) * 100
      : Number.NEGATIVE_INFINITY;
    const costViable = expectedNetPct >= INVENTORY_SCALPER_TARGET_NET_PROFIT_PCT;
    const valid = pullbackBelowLowerBand && reclaimAboveLowerBand
      && previousRsi !== null
      && rsi !== null && rsi > previousRsi
      && stopValid && costViable;
    return {
      valid,
      reason: !stopValid
        ? "INVENTORY_SCALPER_STOP_DISTANCE_INVALID"
        : !costViable
          ? "INVENTORY_SCALPER_TARGET_NOT_ECONOMIC"
          : "INVENTORY_SCALPER_RECLAIM_NOT_CONFIRMED",
      anchor,
      lowerBand,
      swingLow,
      stopPrice,
      rsi,
      previousRsi,
      expectedNetPct,
      pullbackBelowLowerBand,
      reclaimAboveLowerBand
    };
  }

  function assessOneHourRegime(candles, now) {
    const recent = Array.isArray(candles)
      ? contiguousCandleTail(candles, ONE_HOUR_MS)
      : [];
    if (recent.length < MIN_ONE_HOUR_CANDLES) {
      return { available: false, reason: "INVENTORY_SCALPER_1H_DATA_UNAVAILABLE" };
    }
    const latest = recent.at(-1);
    if (!isFresh(latest, ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, now)) {
      return { available: false, reason: "INVENTORY_SCALPER_STALE_1H_CANDLES" };
    }
    const ema = calculateEmaSeries(recent.map(({ close }) => close), 50);
    const currentEma = ema.at(-1);
    const previousEma = ema.at(-2);
    if (!Number.isFinite(currentEma) || !Number.isFinite(previousEma)) {
      return { available: false, reason: "INVENTORY_SCALPER_1H_DATA_UNAVAILABLE" };
    }
    return {
      available: true,
      closeAboveEma: latest.close > currentEma,
      emaNotFalling: currentEma >= previousEma,
      currentEma,
      previousEma
    };
  }

  function contiguousCandleTail(candles, intervalMs) {
    if (candles.length === 0) {
      return [];
    }
    let start = candles.length - 1;
    for (let index = candles.length - 1; index > 0; index -= 1) {
      if (Date.parse(candles[index].timestamp) - Date.parse(candles[index - 1].timestamp)
        !== intervalMs) {
        start = index;
        break;
      }
      start = index - 1;
    }
    return candles.slice(start);
  }

  function calculateSimpleAtr(candles) {
    if (candles.length < 2) {
      return 0;
    }
    const ranges = [];
    for (let index = 1; index < candles.length; index += 1) {
      const candle = candles[index];
      const previousClose = candles[index - 1].close;
      ranges.push(Math.max(
        candle.high - candle.low,
        Math.abs(candle.high - previousClose),
        Math.abs(candle.low - previousClose)
      ));
    }
    return ranges.reduce((sum, range) => sum + range, 0) / ranges.length;
  }

  if (strategy.version === EMA_STRATEGY.version) {
    return analyzeEmaStrategy(context, heldPosition);
  }
  if (strategy.version === DONCHIAN_STRATEGY.version) {
    return analyzeDonchianStrategy(context, heldPosition, strategyState.marketContexts);
  }
  if (strategy.version === XSMOM_STRATEGY.version) {
    return analyzeXsmomStrategy(context, heldPosition, strategyState);
  }
  throw new TypeError("The paper strategy version is not supported.");
}

function analyzeMeanRevStrategy(context, heldPosition) {
  const candles = context.candles.get("15m").candles;
  const marketFailure = meanRevMarketExclusion(context.marketData, context.now);
  const contiguousCandles = contiguousFifteenMinuteTail(candles);
  const recent = contiguousCandles.slice(-(MEANREV_VOLUME_PERIOD + 1));
  let exclusionReason = marketFailure;
  if (!exclusionReason && candles.length < MEANREV_VOLUME_PERIOD + 1) {
    exclusionReason = "INSUFFICIENT_15M_CANDLES";
  } else if (!exclusionReason && recent.length < MEANREV_VOLUME_PERIOD + 1) {
    exclusionReason = "GAPPED_15M_CANDLES";
  } else if (!exclusionReason
    && !isFresh(recent.at(-1), FIFTEEN_MINUTE_MS, FIFTEEN_MINUTE_MAX_AGE_MS,
      context.now)) {
    exclusionReason = "STALE_15M_CANDLES";
  }

  const rsi = recent.length >= MEANREV_RSI_PERIOD + 1
    ? calculateWilderRsi(contiguousCandles.map(({ close }) => close), MEANREV_RSI_PERIOD)
    : null;
  const previousRsi = recent.length >= MEANREV_RSI_PERIOD + 2
    ? calculateWilderRsi(
      contiguousCandles.slice(0, -1).map(({ close }) => close),
      MEANREV_RSI_PERIOD
    )
    : null;
  const current = recent.at(-1) || null;
  const previous = recent.at(-2) || null;
  const priorVolumes = recent.slice(0, -1).map(({ volume }) => volume);
  const averageVolume = priorVolumes.length === MEANREV_VOLUME_PERIOD
    ? priorVolumes.reduce((sum, volume) => sum + volume, 0) / priorVolumes.length
    : null;
  const volumeConfirmed = current !== null && averageVolume !== null
    && averageVolume > 0 && current.volume > averageVolume;
  const reversalConfirmed = current !== null && previous !== null
    && rsi !== null && previousRsi !== null && rsi > previousRsi
    && current.close > previous.high;
  const indicators = {
    rsi14: rsi === null ? null : round(rsi),
    previousRsi14: previousRsi === null ? null : round(previousRsi),
    currentVolume: current?.volume ?? null,
    averageVolume20: averageVolume === null ? null : round(averageVolume),
    volumeAboveAverage: volumeConfirmed,
    previousCandleHigh: previous === null ? null : round(previous.high),
    reversalConfirmed,
    dailyTurnoverEur: context.marketData.price !== null
      && context.marketData.volume !== null
      ? round(context.marketData.price * context.marketData.volume)
      : null,
    spreadPercent: meanRevSpreadPercent(context.marketData),
    meanRevUniverseEligible: exclusionReason === null
  };
  if (exclusionReason) {
    return createDecision(
      MEANREV_STRATEGY,
      context,
      "WAIT",
      exclusionReason,
      indicators
    );
  }
  if (heldPosition) {
    return createDecision(
      MEANREV_STRATEGY,
      context,
      "HOLD",
      "MEANREV_POSITION_HELD",
      indicators
    );
  }
  if (rsi !== null && rsi < 30 && volumeConfirmed && reversalConfirmed) {
    if (!MEANREV_ENTRIES_ENABLED) {
      return createDecision(
        MEANREV_STRATEGY,
        context,
        "HOLD",
        "MEANREV_ENTRIES_DISABLED",
        indicators
      );
    }
    return createDecision(
      MEANREV_STRATEGY,
      context,
      "BUY",
      "MEANREV_RSI_VOLUME_REVERSAL_CONFIRMATION",
      indicators
    );
  }
  return createDecision(
    MEANREV_STRATEGY,
    context,
    "HOLD",
    "MEANREV_ENTRY_NOT_CONFIRMED",
    indicators
  );
}

function contiguousFifteenMinuteTail(candles) {
  if (candles.length === 0) {
    return [];
  }
  let start = candles.length - 1;
  for (let index = candles.length - 1; index > 0; index -= 1) {
    if (Date.parse(candles[index].timestamp) - Date.parse(candles[index - 1].timestamp)
      !== FIFTEEN_MINUTE_MS) {
      start = index;
      break;
    }
    start = index - 1;
  }
  return candles.slice(start);
}

function meanRevMarketExclusion(marketData, now) {
  const { price, volume, bid, ask } = marketData;
  if (!marketData.available) {
    return marketData.reason;
  }
  const snapshotAge = now.getTime() - Date.parse(marketData.capturedAt);
  if (!Number.isFinite(snapshotAge)
    || snapshotAge < 0
    || snapshotAge > MEANREV_MARKET_DATA_MAX_AGE_MS) {
    return "STALE_MARKET_DATA";
  }
  if (price === null || volume === null || volume < 0) {
    return "MEANREV_TURNOVER_UNAVAILABLE";
  }
  if (price * volume <= MEANREV_MIN_DAILY_TURNOVER_EUR) {
    return "MEANREV_LOW_24H_TURNOVER";
  }
  if (bid === null || ask === null || bid <= 0 || ask < bid) {
    return "MEANREV_SPREAD_UNAVAILABLE";
  }
  if (meanRevSpreadPercent(marketData) >= MEANREV_MAX_SPREAD_PERCENT) {
    return "MEANREV_SPREAD_TOO_WIDE";
  }
  return null;
}

function meanRevSpreadPercent(marketData) {
  const { bid, ask } = marketData;
  if (bid === null || ask === null || bid <= 0 || ask < bid) {
    return null;
  }
  const midpoint = (bid + ask) / 2;
  return midpoint > 0 ? (ask - bid) / midpoint * 100 : null;
}

function calculateWilderRsi(values, period) {
  if (values.length < period + 1) {
    return null;
  }
  let averageGain = 0;
  let averageLoss = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = values[index] - values[index - 1];
    averageGain += Math.max(change, 0);
    averageLoss += Math.max(-change, 0);
  }
  averageGain /= period;
  averageLoss /= period;
  for (let index = period + 1; index < values.length; index += 1) {
    const change = values[index] - values[index - 1];
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (averageLoss === 0) {
    return averageGain === 0 ? 50 : 100;
  }
  return 100 - 100 / (1 + averageGain / averageLoss);
}

function analyzeEmaStrategy(context, heldPosition) {
  const candles = context.candles.get("1h").candles;
  const closes = candles.map(({ close }) => close);
  const fast = calculateEmaSeries(closes, 12);
  const slow = calculateEmaSeries(closes, 26);
  const current = candles.at(-1);
  const crossUp = fast.at(-2) <= slow.at(-2) && fast.at(-1) > slow.at(-1);
  const crossDown = fast.at(-2) >= slow.at(-2) && fast.at(-1) < slow.at(-1);
  const daily = context.candles.get("1d").candles;
  const dailyTrendPositive = daily.at(-1).close > context.dailyEma50;
  const priorVolumes = candles.slice(-21, -1).map(({ volume }) => volume);
  const averageVolume = priorVolumes.reduce((sum, value) => sum + value, 0)
    / priorVolumes.length;
  const volumeConfirmed = averageVolume > 0 && current.volume >= averageVolume;
  const indicators = {
    ema12: round(fast.at(-1)),
    ema26: round(slow.at(-1)),
    dailyClose: round(daily.at(-1).close),
    dailyEma50: round(context.dailyEma50),
    volumeRatio: averageVolume > 0 ? round(current.volume / averageVolume) : null,
    entryChecks: {
      crossUp,
      volumeConfirmed,
      dailyTrendPositive
    }
  };

  if (heldPosition && crossDown) {
    return createDecision(EMA_STRATEGY, context, "SELL", "EMA_CROSS_DOWN_1H", indicators);
  }
  if (heldPosition) {
    return createDecision(EMA_STRATEGY, context, "HOLD", "EMA_POSITION_HELD", indicators);
  }
  if (crossUp && volumeConfirmed && dailyTrendPositive) {
    return createDecision(EMA_STRATEGY, context, "BUY", "EMA_CROSS_UP_1H", indicators);
  }
  return createDecision(EMA_STRATEGY, context, "HOLD", "EMA_ENTRY_NOT_CONFIRMED", indicators);
}

function assessBtcEthRegime(marketContexts) {
  const btc = contextLookup(marketContexts, "BTC-EUR");
  const eth = contextLookup(marketContexts, "ETH-EUR");
  const regimeAvailable = Boolean(btc?.eligible && eth?.eligible);
  const btcAboveDailyEma50 = btc
    ? btc.candles.get("1d").candles.at(-1).close > btc.dailyEma50
    : null;
  const ethAboveDailyEma50 = eth
    ? eth.candles.get("1d").candles.at(-1).close > eth.dailyEma50
    : null;
  return {
    btcAboveDailyEma50,
    ethAboveDailyEma50,
    regimeAvailable,
    regimeBullish: regimeAvailable && btcAboveDailyEma50 === true
      && ethAboveDailyEma50 === true
  };
}

function analyzeDonchianStrategy(context, heldPosition, marketContexts) {
  const candles = context.candles.get("1h").candles;
  const previous = candles.slice(0, -1);
  const current = candles.at(-1);
  const high55 = Math.max(...previous.slice(-55).map(({ high }) => high));
  const low20 = Math.min(...previous.slice(-20).map(({ low }) => low));
  const {
    btcAboveDailyEma50,
    ethAboveDailyEma50,
    regimeAvailable,
    regimeBullish
  } = assessBtcEthRegime(marketContexts);
  const indicators = {
    close1h: round(current.close),
    prior55High: round(high55),
    prior20Low: round(low20),
    btcAboveDailyEma50,
    ethAboveDailyEma50,
    regimeAvailable,
    regimeBullish
  };

  if (heldPosition && !regimeBullish) {
    return createDecision(
      DONCHIAN_STRATEGY,
      context,
      "SELL",
      "BTC_ETH_REGIME_OFF",
      indicators
    );
  }
  if (heldPosition && current.close < low20) {
    return createDecision(
      DONCHIAN_STRATEGY,
      context,
      "SELL",
      "DONCHIAN_CLOSE_BELOW_20_BAR_LOW",
      indicators
    );
  }
  if (heldPosition) {
    return createDecision(DONCHIAN_STRATEGY, context, "HOLD", "DONCHIAN_POSITION_HELD", indicators);
  }
  if (!regimeBullish) {
    return createDecision(
      DONCHIAN_STRATEGY,
      context,
      "HOLD",
      regimeAvailable ? "BTC_ETH_REGIME_OFF" : "BTC_ETH_REGIME_DATA_UNAVAILABLE",
      indicators
    );
  }
  if (current.close > high55) {
    return createDecision(
      DONCHIAN_STRATEGY,
      context,
      "BUY",
      "DONCHIAN_BREAKOUT_55_1H",
      indicators
    );
  }
  return createDecision(
    DONCHIAN_STRATEGY,
    context,
    "HOLD",
    "DONCHIAN_BREAKOUT_NOT_CONFIRMED",
    indicators
  );
}

function analyzeXsmomStrategy(context, heldPosition, state) {
  const rank = state.ranks.get(context.symbol) || null;
  const daily = context.candles.get("1d").candles;
  const return3d = percentageChange(daily.at(-4).close, daily.at(-1).close);
  const return7d = percentageChange(daily.at(-8).close, daily.at(-1).close);
  const indicators = {
    return3dPct: round(return3d),
    return7dPct: round(return7d),
    rank,
    rebalanceDue: state.rebalanceDue,
    positiveAbsoluteMomentum: return3d > 0 && return7d > 0,
    maxEntryReturn3dPct: XSMOM_MAX_ENTRY_RETURN_3D_PCT
  };

  if (!state.rebalanceDue) {
    return createDecision(
      XSMOM_STRATEGY,
      context,
      "HOLD",
      "XSMOM_REBALANCE_NOT_DUE",
      indicators
    );
  }
  if (heldPosition) {
    if (rank === null || rank > 8) {
      return createDecision(
        XSMOM_STRATEGY,
        context,
        "SELL",
        "XSMOM_OUTSIDE_TOP_8",
        indicators
      );
    }
    return createDecision(XSMOM_STRATEGY, context, "HOLD", "XSMOM_HYSTERESIS_HOLD", indicators);
  }
  if (rank !== null && rank <= 5) {
    const regime = assessBtcEthRegime(state.marketContexts);
    if (!regime.regimeBullish) {
      return createDecision(
        XSMOM_STRATEGY,
        context,
        "HOLD",
        regime.regimeAvailable ? "BTC_ETH_REGIME_OFF" : "BTC_ETH_REGIME_DATA_UNAVAILABLE",
        {
          ...indicators,
          btcAboveDailyEma50: regime.btcAboveDailyEma50,
          ethAboveDailyEma50: regime.ethAboveDailyEma50,
          regimeAvailable: regime.regimeAvailable,
          regimeBullish: regime.regimeBullish
        }
      );
    }
    if (return3d > XSMOM_MAX_ENTRY_RETURN_3D_PCT) {
      return createDecision(
        XSMOM_STRATEGY,
        context,
        "HOLD",
        "XSMOM_3D_RETURN_OVEREXTENDED",
        indicators
      );
    }
    return createDecision(XSMOM_STRATEGY, context, "BUY", "XSMOM_TOP_5", indicators);
  }
  return createDecision(XSMOM_STRATEGY, context, "HOLD", "XSMOM_OUTSIDE_TOP_5", indicators);
}

function rankXsmomMarkets(contexts) {
  const ranked = contexts.map((context) => {
    const candles = context.candles.get("1d").candles;
    const return3d = percentageChange(candles.at(-4).close, candles.at(-1).close);
    const return7d = percentageChange(candles.at(-8).close, candles.at(-1).close);
    return {
      symbol: context.symbol,
      score: (return3d + return7d) / 2,
      eligible: return3d > 0 && return7d > 0
    };
  }).filter(({ eligible }) => eligible)
    .sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol));
  return new Map(ranked.map(({ symbol }, index) => [symbol, index + 1]));
}

// Crash Rebound: after Bitcoin falls at least 20% below its 72-hour high, wait for a
// confirmed bounce (a green hourly close at least 3% above the episode low), then buy
// the strongest rebounders in a fixed liquid basket. Exits: 12% trailing stop on closed
// hourly candles, 72-hour time stop (strategy SELL) and a 10% hard stop (exit policy).
export function detectCrashReboundEpisode(btcHourlyCandles, now) {
  const rules = CRASH_REBOUND_RULES;
  const tail = contiguousTail(btcHourlyCandles, ONE_HOUR_MS);
  if (tail.length < rules.drawdownLookbackHours + 1) {
    return Object.freeze({ available: false, reason: "CRASH_REBOUND_BTC_DATA_UNAVAILABLE" });
  }
  if (!isFresh(tail.at(-1), ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, now)) {
    return Object.freeze({ available: false, reason: "CRASH_REBOUND_STALE_BTC_CANDLES" });
  }
  let armed = null;
  let cooldownUntil = Number.NEGATIVE_INFINITY;
  let lastTrigger = null;
  let drawdownPct = null;
  let latestWindowHigh = null;
  for (let index = rules.drawdownLookbackHours - 1; index < tail.length; index += 1) {
    const candle = tail[index];
    const openTime = Date.parse(candle.timestamp);
    let windowHigh = Number.NEGATIVE_INFINITY;
    for (let cursor = index - rules.drawdownLookbackHours + 1; cursor <= index; cursor += 1) {
      windowHigh = Math.max(windowHigh, tail[cursor].high);
    }
    drawdownPct = (candle.close / windowHigh - 1) * 100;
    latestWindowHigh = windowHigh;
    if (openTime < cooldownUntil) {
      continue;
    }
    if (!armed && drawdownPct <= -rules.drawdownTriggerPct) {
      armed = { at: openTime, low: candle.low };
    }
    if (!armed) {
      continue;
    }
    armed.low = Math.min(armed.low, candle.low);
    if (openTime - armed.at > rules.armWindowHours * ONE_HOUR_MS) {
      armed = null;
    } else if (candle.close >= armed.low * (1 + rules.bouncePct / 100)
      && candle.close > candle.open) {
      lastTrigger = { index, openTime, low: armed.low, drawdownPct };
      armed = null;
      cooldownUntil = openTime + rules.episodeCooldownHours * ONE_HOUR_MS;
    }
  }
  const latest = tail.at(-1);
  const latestCloseTime = Date.parse(latest.timestamp) + ONE_HOUR_MS;
  const triggered = lastTrigger !== null
    && lastTrigger.index === tail.length - 1
    && now.getTime() - latestCloseTime <= rules.entryWindowMs;
  return Object.freeze({
    available: true,
    reason: null,
    triggered,
    drawdownPct,
    armed: armed !== null,
    episodeLow: lastTrigger ? lastTrigger.low : armed ? armed.low : null,
    triggerBarAt: lastTrigger ? new Date(lastTrigger.openTime).toISOString() : null,
    // Human-readable distances for the dashboard watch panel; not used for decisions.
    btcClose: latest.close,
    btcHigh72h: latestWindowHigh,
    btcTriggerPrice: latestWindowHigh * (1 - rules.drawdownTriggerPct / 100),
    bounceTargetPrice: armed ? armed.low * (1 + rules.bouncePct / 100) : null,
    armedUntil: armed
      ? new Date(armed.at + (rules.armWindowHours + 1) * ONE_HOUR_MS).toISOString()
      : null
  });
}

function assessCrashRebound(marketContexts, openPositions, now) {
  const btc = contextLookup(marketContexts, "BTC-EUR");
  const episode = btc
    ? detectCrashReboundEpisode(btc.candles.get("1h").candles, now)
    : Object.freeze({ available: false, reason: "CRASH_REBOUND_BTC_DATA_UNAVAILABLE" });
  const positionOpen = openPositions.some(({ strategy_version: version }) =>
    version === CRASH_REBOUND_STRATEGY_VERSION);
  const lookback = CRASH_REBOUND_RULES.drawdownLookbackHours;
  const ranked = [];
  for (const symbol of CRASH_REBOUND_RULES.markets) {
    const context = contextLookup(marketContexts, symbol);
    if (!context || !context.eligible) {
      continue;
    }
    const tail = contiguousTail(context.candles.get("1h").candles, ONE_HOUR_MS);
    if (tail.length < lookback + 1
      || !isFresh(tail.at(-1), ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, now)) {
      continue;
    }
    const window = tail.slice(-(lookback + 1));
    const low = Math.min(...window.map((candle) => candle.low));
    ranked.push({ symbol, reboundPct: (tail.at(-1).close / low - 1) * 100 });
  }
  ranked.sort((left, right) => right.reboundPct - left.reboundPct
    || left.symbol.localeCompare(right.symbol));
  return Object.freeze({
    episode,
    positionOpen,
    ranks: new Map(ranked.map(({ symbol, reboundPct }, index) => [symbol, {
      rank: index + 1,
      reboundPct
    }]))
  });
}

function analyzeCrashReboundStrategy(context, heldPosition, state) {
  const rules = CRASH_REBOUND_RULES;
  const episode = state.episode;
  const ranking = state.ranks.get(context.symbol) || null;
  const indicators = {
    btcDrawdownPct: episode.available ? round(episode.drawdownPct) : null,
    btcDrawdownTriggerPct: rules.drawdownTriggerPct,
    episodeArmed: episode.available ? episode.armed : null,
    episodeLow: episode.available && episode.episodeLow !== null ? round(episode.episodeLow) : null,
    triggerBarAt: episode.available ? episode.triggerBarAt : null,
    btcClose: episode.available ? round(episode.btcClose) : null,
    btcHigh72h: episode.available ? round(episode.btcHigh72h) : null,
    btcTriggerPrice: episode.available ? round(episode.btcTriggerPrice) : null,
    bounceTargetPrice: episode.available && episode.bounceTargetPrice !== null
      ? round(episode.bounceTargetPrice)
      : null,
    armedUntil: episode.available ? episode.armedUntil : null,
    rank: ranking ? ranking.rank : null,
    reboundPct: ranking ? round(ranking.reboundPct) : null,
    basketSize: rules.basketSize
  };
  if (heldPosition) {
    return assessCrashReboundExit(context, heldPosition, indicators);
  }
  if (!context.eligible) {
    return createDecision(CRASH_REBOUND_STRATEGY, context, "WAIT", context.exclusionReason, indicators);
  }
  if (!episode.available) {
    return createDecision(CRASH_REBOUND_STRATEGY, context, "WAIT", episode.reason, indicators);
  }
  if (!episode.triggered) {
    return createDecision(CRASH_REBOUND_STRATEGY, context, "HOLD", "CRASH_REBOUND_NO_TRIGGER", indicators);
  }
  if (state.positionOpen) {
    return createDecision(CRASH_REBOUND_STRATEGY, context, "HOLD", "CRASH_REBOUND_EPISODE_ACTIVE", indicators);
  }
  if (!ranking || ranking.rank > rules.basketSize) {
    return createDecision(CRASH_REBOUND_STRATEGY, context, "HOLD", "CRASH_REBOUND_NOT_IN_BASKET", indicators);
  }
  return createDecision(CRASH_REBOUND_STRATEGY, context, "BUY", "CRASH_REBOUND_TRIGGERED", indicators);
}

function assessCrashReboundExit(context, heldPosition, indicators) {
  const rules = CRASH_REBOUND_RULES;
  const openedAt = heldPosition.created_at instanceof Date
    ? heldPosition.created_at.getTime()
    : Date.parse(heldPosition.created_at);
  const entryPrice = finiteNumber(heldPosition.entry_price);
  const tail = contiguousTail(context.candles.get("1h").candles, ONE_HOUR_MS);
  if (!Number.isFinite(openedAt) || entryPrice === null || entryPrice <= 0) {
    return createDecision(CRASH_REBOUND_STRATEGY, context, "HOLD",
      "CRASH_REBOUND_POSITION_DATA_UNAVAILABLE", indicators);
  }
  if (tail.length === 0 || !isFresh(tail.at(-1), ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, context.now)) {
    return createDecision(CRASH_REBOUND_STRATEGY, context, "HOLD",
      "CRASH_REBOUND_STALE_1H_CANDLES", indicators);
  }
  const entryBarOpen = Math.floor(openedAt / ONE_HOUR_MS) * ONE_HOUR_MS;
  const sinceEntry = tail.filter(({ timestamp }) => Date.parse(timestamp) >= entryBarOpen);
  const highWater = Math.max(entryPrice, ...sinceEntry.map(({ high }) => high));
  const trailingStop = highWater * (1 - rules.trailingStopPct / 100);
  const latestClose = tail.at(-1).close;
  const heldHours = (context.now.getTime() - openedAt) / ONE_HOUR_MS;
  const exitIndicators = {
    ...indicators,
    highWaterPrice: round(highWater),
    trailingStopPrice: round(trailingStop),
    latestClose: round(latestClose),
    heldHours: round(heldHours)
  };
  if (latestClose <= trailingStop) {
    return createDecision(CRASH_REBOUND_STRATEGY, context, "SELL",
      "CRASH_REBOUND_TRAILING_STOP", exitIndicators);
  }
  if (heldHours >= rules.maxHoldHours) {
    return createDecision(CRASH_REBOUND_STRATEGY, context, "SELL",
      "CRASH_REBOUND_TIME_STOP", exitIndicators);
  }
  return createDecision(CRASH_REBOUND_STRATEGY, context, "HOLD",
    "CRASH_REBOUND_POSITION_HELD", exitIndicators);
}

// Deep Dip: buy a liquid market whose closed 15-minute close is at least 18% below its
// close twelve hours earlier, as long as at most four liquid markets trigger at once (a
// wider wave is a market-wide crash, left to Crash Rebound). Exits: a closed 15-minute
// close 6% above entry (strategy SELL), a 48-hour time stop (strategy SELL) and a 15%
// hard stop (exit policy).
export function measureDeepDip(fifteenMinuteCandles, now) {
  const rules = DEEP_DIP_RULES;
  const tail = contiguousTail(fifteenMinuteCandles, FIFTEEN_MINUTE_MS);
  const required = Math.max(rules.dropLookbackCandles, rules.turnoverCandles) + 1;
  if (tail.length < required
    || !isFresh(tail.at(-1), FIFTEEN_MINUTE_MS, FIFTEEN_MINUTE_MAX_AGE_MS, now)) {
    return null;
  }
  const latest = tail.at(-1);
  const reference = tail.at(-1 - rules.dropLookbackCandles);
  if (!(reference.close > 0) || !(latest.close > 0)) {
    return null;
  }
  const turnover24hEur = tail.slice(-1 - rules.turnoverCandles, -1)
    .reduce((sum, { close, volume }) => sum + close * volume, 0);
  return Object.freeze({
    dropPct: (1 - latest.close / reference.close) * 100,
    referenceClose: reference.close,
    latestClose: latest.close,
    triggerPrice: reference.close * (1 - rules.dropTriggerPct / 100),
    candleAt: latest.timestamp,
    turnover24hEur: Number.isFinite(turnover24hEur) ? turnover24hEur : 0
  });
}

function assessDeepDip(contexts, now) {
  const rules = DEEP_DIP_RULES;
  const signals = new Map();
  let closest = null;
  for (const context of contexts) {
    if (!context.eligible) {
      continue;
    }
    const measure = measureDeepDip(context.candles.get("15m").candles, now);
    if (!measure || measure.turnover24hEur < rules.minTurnover24hEur) {
      continue;
    }
    if (measure.dropPct >= rules.watchDropPct) {
      signals.set(context.symbol, measure);
    }
    if (!closest || measure.dropPct > closest.measure.dropPct
      || (measure.dropPct === closest.measure.dropPct && context.symbol < closest.symbol)) {
      closest = { symbol: context.symbol, measure };
    }
  }
  const triggered = [...signals]
    .filter(([, measure]) => measure.dropPct >= rules.dropTriggerPct)
    .sort(([leftSymbol, left], [rightSymbol, right]) => right.dropPct - left.dropPct
      || leftSymbol.localeCompare(rightSymbol));
  return Object.freeze({
    signals,
    // The liquid market with the deepest drop right now, even below the watch level.
    closest: closest ? Object.freeze(closest) : null,
    watchingCount: signals.size,
    triggeredCount: triggered.length,
    ranks: new Map(triggered.map(([symbol], index) => [symbol, index + 1]))
  });
}

function analyzeDeepDipStrategy(context, heldPosition, state) {
  const rules = DEEP_DIP_RULES;
  const measure = state.signals.get(context.symbol)
    || (state.closest?.symbol === context.symbol ? state.closest.measure : null);
  const spreadPercent = deepDipSpreadPercent(context.marketData);
  const indicators = {
    dropPct: measure ? round(measure.dropPct) : null,
    dropTriggerPct: rules.dropTriggerPct,
    referenceClose: measure ? round(measure.referenceClose) : null,
    latestClose: measure ? round(measure.latestClose) : null,
    triggerPrice: measure ? round(measure.triggerPrice) : null,
    candleAt: measure ? measure.candleAt : null,
    turnover24hEur: measure ? Math.round(measure.turnover24hEur) : null,
    spreadPercent: spreadPercent === null ? null : round(spreadPercent),
    rank: state.ranks.get(context.symbol) ?? null,
    simultaneousTriggers: state.triggeredCount,
    watchDropPct: rules.watchDropPct,
    watchingCount: state.watchingCount,
    maxSimultaneousTriggers: rules.maxSimultaneousTriggers,
    targetPct: rules.targetPct,
    hardStopPct: rules.hardStopPct,
    maxHoldHours: rules.maxHoldHours
  };
  if (heldPosition) {
    return assessDeepDipExit(context, heldPosition, indicators);
  }
  if (!context.eligible) {
    return createDecision(DEEP_DIP_STRATEGY, context, "WAIT", context.exclusionReason, indicators);
  }
  if (!measure) {
    return createDecision(DEEP_DIP_STRATEGY, context, "HOLD", "DEEP_DIP_NO_SIGNAL", indicators);
  }
  if (measure.dropPct < rules.watchDropPct) {
    return createDecision(DEEP_DIP_STRATEGY, context, "HOLD", "DEEP_DIP_NOT_CLOSE", indicators);
  }
  if (spreadPercent === null || spreadPercent > rules.maxSpreadPercent) {
    return createDecision(DEEP_DIP_STRATEGY, context, "WAIT", "DEEP_DIP_WIDE_SPREAD", indicators);
  }
  if (measure.dropPct < rules.dropTriggerPct) {
    return createDecision(DEEP_DIP_STRATEGY, context, "HOLD", "DEEP_DIP_WATCHING", indicators);
  }
  if (state.triggeredCount > rules.maxSimultaneousTriggers) {
    return createDecision(DEEP_DIP_STRATEGY, context, "HOLD", "DEEP_DIP_MARKET_WIDE_CRASH", indicators);
  }
  return createDecision(DEEP_DIP_STRATEGY, context, "BUY", "DEEP_DIP_TRIGGERED", indicators);
}

function assessDeepDipExit(context, heldPosition, indicators) {
  const rules = DEEP_DIP_RULES;
  const openedAt = heldPosition.created_at instanceof Date
    ? heldPosition.created_at.getTime()
    : Date.parse(heldPosition.created_at);
  const entryPrice = finiteNumber(heldPosition.entry_price);
  if (!Number.isFinite(openedAt) || entryPrice === null || entryPrice <= 0) {
    return createDecision(DEEP_DIP_STRATEGY, context, "HOLD",
      "DEEP_DIP_POSITION_DATA_UNAVAILABLE", indicators);
  }
  const tail = contiguousTail(context.candles.get("15m").candles, FIFTEEN_MINUTE_MS);
  if (tail.length === 0
    || !isFresh(tail.at(-1), FIFTEEN_MINUTE_MS, FIFTEEN_MINUTE_MAX_AGE_MS, context.now)) {
    return createDecision(DEEP_DIP_STRATEGY, context, "HOLD",
      "DEEP_DIP_STALE_15M_CANDLES", indicators);
  }
  const targetPrice = entryPrice * (1 + rules.targetPct / 100);
  // Only candles that closed after the entry count; the first close at or above the
  // target triggers the exit even if a missed cycle means it is no longer the latest.
  const closedSinceEntry = tail.filter(({ timestamp }) =>
    Date.parse(timestamp) + FIFTEEN_MINUTE_MS > openedAt);
  const bestClose = closedSinceEntry.reduce((best, { close }) => Math.max(best, close), 0);
  const heldHours = (context.now.getTime() - openedAt) / ONE_HOUR_MS;
  const exitIndicators = {
    ...indicators,
    entryPrice: round(entryPrice),
    targetPrice: round(targetPrice),
    bestCloseSinceEntry: closedSinceEntry.length ? round(bestClose) : null,
    latestClose: round(tail.at(-1).close),
    heldHours: round(heldHours)
  };
  if (closedSinceEntry.length > 0 && bestClose >= targetPrice) {
    return createDecision(DEEP_DIP_STRATEGY, context, "SELL",
      "DEEP_DIP_TARGET_REACHED", exitIndicators);
  }
  if (heldHours >= rules.maxHoldHours) {
    return createDecision(DEEP_DIP_STRATEGY, context, "SELL",
      "DEEP_DIP_TIME_STOP", exitIndicators);
  }
  return createDecision(DEEP_DIP_STRATEGY, context, "HOLD",
    "DEEP_DIP_POSITION_HELD", exitIndicators);
}

// Trend Pullback: buy a liquid coin that rose at least 10% over seven days and still trades
// above its daily EMA20 when its hourly RSI14 falls to 38 or lower, but only while BTC-EUR
// trades above its 144-hour average (momentum only pays when the market cooperates).
// Exits: a 4% trailing stop on closed hourly closes and a 144-hour time stop (strategy
// SELLs) and a 6% hard stop (exit policy).
export function measureTrendPullback(context, now) {
  const rules = TREND_PULLBACK_RULES;
  const hourly = contiguousTail(context.candles.get("1h").candles, ONE_HOUR_MS);
  const daily = contiguousTail(context.candles.get("1d").candles, DAILY_MS);
  if (hourly.length < Math.max(rules.rsiPeriod + 2, rules.turnoverCandles + 1)
    || daily.length < Math.max(rules.riseLookbackDays, rules.dailyTrendEmaPeriod)
    || !isFresh(hourly.at(-1), ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, now)
    // The rise is measured against closed days, so yesterday's daily candle must be in.
    || !isFresh(daily.at(-1), DAILY_MS, DAILY_MS, now)) {
    return null;
  }
  const closes = hourly.map(({ close }) => close);
  const latestClose = closes.at(-1);
  const referenceClose = daily.at(-rules.riseLookbackDays).close;
  const dailyEma = calculateEma(daily.map(({ close }) => close), rules.dailyTrendEmaPeriod);
  const rsi = calculateWilderRsi(closes, rules.rsiPeriod);
  const previousRsi = calculateWilderRsi(closes.slice(0, -1), rules.rsiPeriod);
  const turnover24hEur = hourly.slice(-1 - rules.turnoverCandles, -1)
    .reduce((sum, { close, volume }) => sum + close * volume, 0);
  if (!(referenceClose > 0) || dailyEma === null || rsi === null || previousRsi === null) {
    return null;
  }
  return Object.freeze({
    risePct: (latestClose / referenceClose - 1) * 100,
    referenceClose,
    latestClose,
    dailyEma,
    rsi,
    previousRsi,
    rsiFalling: rsi < previousRsi,
    candleAt: hourly.at(-1).timestamp,
    turnover24hEur: Number.isFinite(turnover24hEur) ? turnover24hEur : 0
  });
}

export function measureTrendPullbackRegime(regimeContext, now) {
  const rules = TREND_PULLBACK_RULES;
  const hourly = regimeContext
    ? contiguousTail(regimeContext.candles.get("1h").candles, ONE_HOUR_MS)
    : [];
  if (hourly.length < rules.regimeSmaHours
    || !isFresh(hourly.at(-1), ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, now)) {
    return Object.freeze({ on: false, available: false, close: null, sma: null });
  }
  const window = hourly.slice(-rules.regimeSmaHours);
  const sma = window.reduce((sum, { close }) => sum + close, 0) / window.length;
  const close = hourly.at(-1).close;
  return Object.freeze({ on: close > sma, available: true, close, sma });
}

// Momentum pays most in smaller coins that wake up, which the shared 20-day median daily
// turnover filter excludes. Trend Pullback replaces only that filter with its own liquidity
// gate (24-hour turnover and spread); stablecoins and missing, stale or invalid data stay out.
function isTrendPullbackUniverse(context) {
  return context.eligible || context.exclusionReason === "LOW_DAILY_TURNOVER";
}

function assessTrendPullback(contexts, marketContexts, now) {
  const rules = TREND_PULLBACK_RULES;
  const regime = measureTrendPullbackRegime(marketContexts.get(rules.regimeSymbol), now);
  const signals = new Map();
  // Liquid coins that rose enough and trade above their daily EMA20, at any RSI.
  let risingCount = 0;
  for (const context of contexts) {
    if (!isTrendPullbackUniverse(context)) {
      continue;
    }
    const measure = measureTrendPullback(context, now);
    if (measure && measure.risePct >= rules.minRisePct
      && measure.latestClose > measure.dailyEma
      && measure.turnover24hEur >= rules.minTurnover24hEur) {
      risingCount += 1;
      if (measure.rsi <= rules.watchRsi) {
        signals.set(context.symbol, measure);
      }
    }
  }
  const triggered = [...signals]
    .filter(([, measure]) => measure.rsi <= rules.maxRsi && measure.rsiFalling)
    .sort(([leftSymbol, left], [rightSymbol, right]) => right.risePct - left.risePct
      || leftSymbol.localeCompare(rightSymbol));
  return Object.freeze({
    signals,
    regime,
    risingCount,
    triggeredCount: triggered.length,
    ranks: new Map(triggered.map(([symbol], index) => [symbol, index + 1]))
  });
}

function analyzeTrendPullbackStrategy(context, heldPosition, state) {
  const rules = TREND_PULLBACK_RULES;
  const measure = state.signals.get(context.symbol) || null;
  const spreadPercent = deepDipSpreadPercent(context.marketData);
  const indicators = {
    risePct: measure ? round(measure.risePct) : null,
    minRisePct: rules.minRisePct,
    referenceClose: measure ? round(measure.referenceClose) : null,
    latestClose: measure ? round(measure.latestClose) : null,
    dailyEma20: measure ? round(measure.dailyEma) : null,
    rsi: measure ? round(measure.rsi) : null,
    previousRsi: measure ? round(measure.previousRsi) : null,
    maxRsi: rules.maxRsi,
    candleAt: measure ? measure.candleAt : null,
    turnover24hEur: measure ? Math.round(measure.turnover24hEur) : null,
    spreadPercent: spreadPercent === null ? null : round(spreadPercent),
    regimeOn: state.regime.on,
    regimeAvailable: state.regime.available,
    btcClose: round(state.regime.close),
    btcSma144h: round(state.regime.sma),
    risingCount: state.risingCount,
    watchRsi: rules.watchRsi,
    rank: state.ranks.get(context.symbol) ?? null,
    trailingStopPct: rules.trailingStopPct,
    hardStopPct: rules.hardStopPct,
    maxHoldHours: rules.maxHoldHours
  };
  if (heldPosition) {
    return assessTrendPullbackExit(context, heldPosition, indicators);
  }
  if (!isTrendPullbackUniverse(context)) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "WAIT", context.exclusionReason,
      indicators);
  }
  if (!measure) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "HOLD",
      "TREND_PULLBACK_NO_SIGNAL", indicators);
  }
  if (!state.regime.on) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "HOLD",
      "TREND_PULLBACK_REGIME_OFF", indicators);
  }
  if (measure.rsi > rules.maxRsi || !measure.rsiFalling) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "HOLD",
      "TREND_PULLBACK_WATCHING", indicators);
  }
  if (spreadPercent === null || spreadPercent > rules.maxSpreadPercent) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "WAIT",
      "TREND_PULLBACK_WIDE_SPREAD", indicators);
  }
  return createDecision(TREND_PULLBACK_STRATEGY, context, "BUY",
    "TREND_PULLBACK_TRIGGERED", indicators);
}

function assessTrendPullbackExit(context, heldPosition, indicators) {
  const rules = TREND_PULLBACK_RULES;
  const openedAt = heldPosition.created_at instanceof Date
    ? heldPosition.created_at.getTime()
    : Date.parse(heldPosition.created_at);
  const entryPrice = finiteNumber(heldPosition.entry_price);
  if (!Number.isFinite(openedAt) || entryPrice === null || entryPrice <= 0) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "HOLD",
      "TREND_PULLBACK_POSITION_DATA_UNAVAILABLE", indicators);
  }
  const tail = contiguousTail(context.candles.get("1h").candles, ONE_HOUR_MS);
  if (tail.length === 0
    || !isFresh(tail.at(-1), ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, context.now)) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "HOLD",
      "TREND_PULLBACK_STALE_1H_CANDLES", indicators);
  }
  // The trailing stop walks the hourly closes since entry, starting from the entry price,
  // so a missed cycle cannot skip a close that already broke the trail.
  const closedSinceEntry = tail.filter(({ timestamp }) =>
    Date.parse(timestamp) + ONE_HOUR_MS > openedAt);
  let highWater = entryPrice;
  let trailBroken = false;
  for (const { close } of closedSinceEntry) {
    highWater = Math.max(highWater, close);
    if (close <= highWater * (1 - rules.trailingStopPct / 100)) {
      trailBroken = true;
      break;
    }
  }
  const heldHours = (context.now.getTime() - openedAt) / ONE_HOUR_MS;
  const exitIndicators = {
    ...indicators,
    entryPrice: round(entryPrice),
    highWaterClose: round(highWater),
    trailingStopPrice: round(highWater * (1 - rules.trailingStopPct / 100)),
    latestClose: round(tail.at(-1).close),
    heldHours: round(heldHours)
  };
  if (trailBroken) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "SELL",
      "TREND_PULLBACK_TRAILING_STOP", exitIndicators);
  }
  if (heldHours >= rules.maxHoldHours) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "SELL",
      "TREND_PULLBACK_TIME_STOP", exitIndicators);
  }
  return createDecision(TREND_PULLBACK_STRATEGY, context, "HOLD",
    "TREND_PULLBACK_POSITION_HELD", exitIndicators);
}

function deepDipSpreadPercent(marketData) {
  const bid = finiteNumber(marketData?.bid);
  const ask = finiteNumber(marketData?.ask);
  if (!marketData?.available || bid === null || ask === null || bid <= 0 || ask < bid) {
    return null;
  }
  return (ask - bid) / ((ask + bid) / 2) * 100;
}

function contiguousTail(candles, intervalMs) {
  if (!Array.isArray(candles) || candles.length === 0) {
    return [];
  }
  let start = candles.length - 1;
  while (start > 0
    && Date.parse(candles[start].timestamp) - Date.parse(candles[start - 1].timestamp) === intervalMs) {
    start -= 1;
  }
  return candles.slice(start);
}

function createDecision(strategy, context, decision, reason, details) {
  return Object.freeze({
    symbol: context.symbol,
    decision,
    confidence: decision === "BUY" || decision === "SELL" ? 100 : 0,
    reason: `${reason}: ${strategy.name} (${strategy.version}).`,
    indicators: Object.freeze({
      strategyVersion: strategy.version,
      universeEligible: context.eligible,
      exclusionReason: context.exclusionReason,
      marketData: Object.freeze({
        available: context.marketData.available,
        reason: context.marketData.reason,
        capturedAt: context.marketData.capturedAt
      }),
      ...(details || {})
    }),
    strategy_name: strategy.name,
    strategy_version: strategy.version
  });
}

function normalizeCandles(rows, symbol, now) {
  const grouped = new Map(PAPER_STRATEGY_INTERVALS.map((interval) => [interval, {
    candles: [],
    invalidCount: 0
  }]));
  if (!Array.isArray(rows)) {
    return grouped;
  }
  for (const row of rows) {
    const group = row && grouped.get(row.interval);
    if (!group || row.symbol !== symbol) {
      continue;
    }
    const candle = normalizeCandle(row, now);
    if (!candle) {
      group.invalidCount += 1;
      continue;
    }
    group.candles.push(candle);
  }
  for (const group of grouped.values()) {
    const unique = new Map(group.candles.map((candle) => [candle.timestamp, candle]));
    group.candles = [...unique.values()].sort((left, right) =>
      Date.parse(left.timestamp) - Date.parse(right.timestamp)
    );
  }
  return grouped;
}

function normalizeCandle(row, now) {
  const intervalMs = row.interval === "5m" ? FIVE_MINUTE_MS
    : row.interval === "15m" ? FIFTEEN_MINUTE_MS
    : row.interval === "1h" ? ONE_HOUR_MS
    : row.interval === "4h" ? FOUR_HOUR_MS
      : row.interval === "1d" ? DAILY_MS : null;
  const timestamp = row.timestamp instanceof Date
    ? row.timestamp.toISOString()
    : typeof row.timestamp === "string" && Number.isFinite(Date.parse(row.timestamp))
      ? new Date(row.timestamp).toISOString()
      : null;
  const open = finiteNumber(row.open);
  const high = finiteNumber(row.high);
  const low = finiteNumber(row.low);
  const close = finiteNumber(row.close);
  const volume = finiteNumber(row.volume);
  if (!intervalMs || !timestamp || open === null || high === null || low === null || close === null
    || volume === null || open <= 0 || close <= 0 || volume < 0
    || high < Math.max(open, close, low) || low > Math.min(open, close)
    || Date.parse(timestamp) % intervalMs !== 0
    || Date.parse(timestamp) + intervalMs > now.getTime()) {
    return null;
  }
  return { open, high, low, close, volume, timestamp };
}

function validateSnapshot(snapshot, now) {
  if (!snapshot) {
    return { available: false, reason: "MISSING_MARKET_DATA", capturedAt: null };
  }
  const price = finiteNumber(snapshot.price);
  const volume = finiteNumber(snapshot.volume);
  const bid = finiteNumber(snapshot.bid);
  const ask = finiteNumber(snapshot.ask);
  const timestamp = snapshot.captured_at instanceof Date
    ? snapshot.captured_at.getTime()
    : Date.parse(snapshot.captured_at);
  if (price === null || price <= 0 || !Number.isFinite(timestamp)) {
    return { available: false, reason: "INVALID_MARKET_DATA", capturedAt: null };
  }
  if (now.getTime() < timestamp || now.getTime() - timestamp > MARKET_DATA_MAX_AGE_MS) {
    return {
      available: false,
      reason: "STALE_MARKET_DATA",
      capturedAt: new Date(timestamp).toISOString()
    };
  }
  return {
    available: true,
    reason: null,
    price,
    volume,
    bid,
    ask,
    capturedAt: new Date(timestamp).toISOString()
  };
}

function isFresh(candle, intervalMs, maxAgeMs, now) {
  const closeTime = Date.parse(candle.timestamp) + intervalMs;
  const age = now.getTime() - closeTime;
  return age >= 0 && age <= maxAgeMs;
}

function medianDailyTurnover(candles) {
  const turnover = candles.slice(-MIN_TURNOVER_CANDLES)
    .map(({ close, volume }) => close * volume)
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  if (turnover.length < MIN_TURNOVER_CANDLES) {
    return 0;
  }
  return (turnover[9] + turnover[10]) / 2;
}

function calculateEma(values, period) {
  return calculateEmaSeries(values, period).at(-1) ?? null;
}

function calculateEmaSeries(values, period) {
  const result = Array(values.length).fill(null);
  if (values.length < period) {
    return result;
  }
  const multiplier = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  result[period - 1] = ema;
  for (let index = period; index < values.length; index += 1) {
    ema = values[index] * multiplier + ema * (1 - multiplier);
    result[index] = ema;
  }
  return result;
}

function isXsmomRebalanceDue(lastTradeAt, now) {
  if (lastTradeAt === null) {
    return true;
  }
  const timestamp = lastTradeAt instanceof Date
    ? lastTradeAt.getTime()
    : Date.parse(lastTradeAt);
  if (!Number.isFinite(timestamp) || timestamp > now.getTime()) {
    throw new TypeError("The latest cross-sectional momentum trade timestamp is invalid.");
  }
  return now.getTime() - timestamp >= XSMOM_REBALANCE_INTERVAL_MS;
}

function isPersistentXsmomRebalanceDue(lastRebalanceAt, now) {
  if (lastRebalanceAt === null) {
    return true;
  }
  const timestamp = lastRebalanceAt instanceof Date
    ? lastRebalanceAt.getTime()
    : Date.parse(lastRebalanceAt);
  if (!Number.isFinite(timestamp)) {
    throw new TypeError("The persistent XSMOM rebalance timestamp is invalid.");
  }
  if (timestamp > now.getTime()) {
    return false;
  }
  return now.getTime() - timestamp >= XSMOM_REBALANCE_INTERVAL_MS;
}

function contextLookup(contexts, symbol) {
  return contexts.get(symbol) || null;
}

function percentageChange(start, end) {
  return start > 0 ? (end / start - 1) * 100 : 0;
}

function finiteNumber(value) {
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function round(value) {
  return Number.isFinite(value) ? Number(value.toFixed(4)) : null;
}

function safeErrorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/.test(error.code)
    ? error.code
    : "STRATEGY_SIGNAL_FAILED";
}

function readTime(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError("The paper-strategy clock returned an invalid timestamp.");
  }
  return date;
}
