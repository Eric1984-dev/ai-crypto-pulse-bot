export const PAPER_STRATEGIES = Object.freeze([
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
  }),
  Object.freeze({
    name: "CryptoPulse Squeeze Breakout 1d",
    version: "3.6.0-squeeze-breakout",
    family: "squeeze-breakout",
    priority: 8,
    active: true
  }),
  // The AI Trader is inert unless the model service stores signals (AI_TRADER_ENABLED=true).
  Object.freeze({
    name: "CryptoPulse AI Trader",
    version: "4.0.0-ai-trader",
    family: "ai-trader",
    priority: 9,
    active: true
  })
]);

// Only active strategies may open new positions. Every registered strategy is active; the
// retired strategies below were removed from the engine (see docs/STRATEGY_RESEARCH_REGISTER.md).
export const ACTIVE_PAPER_STRATEGIES = Object.freeze(PAPER_STRATEGIES.filter(({ active }) => active));
export const ACTIVE_PAPER_STRATEGY_VERSIONS = Object.freeze(
  ACTIVE_PAPER_STRATEGIES.map(({ version }) => version)
);

// Retired versions: no engine code, no open positions. Kept so stored history stays
// recognisable (family lookup and version validation).
export const LEGACY_PAPER_STRATEGIES = Object.freeze([
  Object.freeze({ version: "3.0.0-ema-4h", family: "ema" }),
  Object.freeze({ version: "3.0.0-donchian-regime", family: "donchian" }),
  Object.freeze({ version: "3.0.0-xsmom-slow", family: "xsmom" }),
  Object.freeze({ version: "3.1.0-xsmom-daily", family: "xsmom" }),
  Object.freeze({ version: "3.1.0-ema-1h", family: "ema" }),
  Object.freeze({ version: "3.1.0-donchian-1h", family: "donchian" }),
  Object.freeze({ version: "3.1.1-xsmom-daily", family: "xsmom" }),
  Object.freeze({ version: "3.1.0-meanrev-15m", family: "meanrev" }),
  Object.freeze({ version: "3.2.0-inventory-scalper", family: "inventory-scalper" }),
  // 3.5.0 ran on 2026-12-14 without opening a position; replaced by 3.5.1.
  Object.freeze({ version: "3.5.0-trend-pullback", family: "trend-pullback" })
]);
export const ALL_PAPER_STRATEGIES = Object.freeze([
  ...PAPER_STRATEGIES,
  ...LEGACY_PAPER_STRATEGIES
]);
export const PAPER_STRATEGY_INTERVALS = Object.freeze(["15m", "1h", "1d"]);
export const MIN_DAILY_TURNOVER_EUR = 100_000;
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
  maxOpenPositions: 8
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
  // Profit protection (2026-12-21, docs/reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md). Once the best hourly close
  // since entry is this far above the entry, the trailing stop tightens: 3% from +6%, 2.5% from +10%.
  tightTrailFromGainPct: 6,
  tightTrailPct: 3,
  tighterTrailFromGainPct: 10,
  tighterTrailPct: 2.5,
  // Profit floor, checked on the live price every engine cycle: once the position's high-water mark
  // is +3% above the entry the position is sold if the price returns to entry +0.7%; from +5% the
  // floor is entry +2%. SWITCHED OFF (operator decision 2026-12-21): the from-gains are 999. In the replay
  // the floor cost about EUR 100 of profit over two years and changed only one of the 17 Trend Pullback
  // trades since 2026-12-14 in a useful way. To switch it on, set the from-gains to 3 and 5.
  floorBreakEvenFromGainPct: 999,
  floorBreakEvenPct: 0.7,
  floorProfitFromGainPct: 999,
  floorProfitPct: 2,
  hardStopPct: 6,
  maxHoldHours: 144,
  maxOpenPositions: 8
});

export const SQUEEZE_BREAKOUT_STRATEGY_VERSION = "3.6.0-squeeze-breakout";
// Research basis: docs/reports/SQUEEZE_BREAKOUT_STRATEGY_RESEARCH_2026-12-16.md
export const SQUEEZE_BREAKOUT_RULES = Object.freeze({
  // Bitcoin sets the market state: a quiet week (the daily high-to-low range of the previous
  // seven closed days is at most maxRangePct) followed by a daily close above the previous
  // five-day high is one breakout event.
  regimeSymbol: "BTC-EUR",
  rangeDays: 7,
  maxRangePct: 6,
  breakoutLookbackDays: 5,
  // A new event needs at least this many days since the previous event.
  eventCooldownDays: 7,
  // On an event day the most liquid markets are bought, within an hour of the daily close.
  topMarkets: 5,
  entryWindowMs: 60 * 60 * 1000,
  turnoverCandles: 24,
  minTurnover24hEur: 200_000,
  maxSpreadPercent: 0.25,
  hardStopPct: 6,
  maxHoldHours: 240,
  maxOpenPositions: 8
});

export const AI_TRADER_STRATEGY_VERSION = "4.0.0-ai-trader";
// A language model proposes trades (ENTRY), tightens or retargets them (ADJUST) and may call an
// exit (EXIT); the model service stores those proposals as signals. This engine only turns
// stored, validated signals into deterministic BUY / SELL decisions, so the Risk Manager and the
// paper executor stay the only path to a trade. Without signals the strategy does nothing.
export const AI_TRADER_RULES = Object.freeze({
  maxSpreadPercent: 0.3,
  // A BUY is only issued while the market is still close to the price the model analysed.
  maxPriceBelowReferencePct: 2,
  maxPriceAboveReferencePct: 1.5,
  minTargetPct: 2,
  maxTargetPct: 25,
  minStopPct: 2,
  maxStopPct: 10,
  minHoldHours: 4,
  maxHoldHours: 240,
  // Plan used for a held position whose model plan cannot be found.
  fallbackTargetPct: 8,
  fallbackStopPct: 5,
  fallbackHoldHours: 72,
  maxOpenPositions: 10,
  // Entry budget (euro) the AI Trader may have invested at once: ten positions of about 150.
  reserveEur: 1550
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
const DAILY_MS = 24 * 60 * 60 * 1000;
const FIFTEEN_MINUTE_MS = 15 * 60 * 1000;
const MARKET_DATA_MAX_AGE_MS = 15 * 60 * 1000;
const FIFTEEN_MINUTE_MAX_AGE_MS = 30 * 60 * 1000;
const ONE_HOUR_MAX_AGE_MS = 2 * ONE_HOUR_MS;
const DAILY_MAX_AGE_MS = 72 * 60 * 60 * 1000;
const MIN_ONE_HOUR_CANDLES = 56;
const MIN_DAILY_CANDLES = 50;
const MIN_TURNOVER_CANDLES = 20;
const strategyByVersion = (version) => PAPER_STRATEGIES.find((strategy) => strategy.version === version);
const CRASH_REBOUND_STRATEGY = strategyByVersion(CRASH_REBOUND_STRATEGY_VERSION);
const DEEP_DIP_STRATEGY = strategyByVersion(DEEP_DIP_STRATEGY_VERSION);
const TREND_PULLBACK_STRATEGY = strategyByVersion(TREND_PULLBACK_STRATEGY_VERSION);
const SQUEEZE_BREAKOUT_STRATEGY = strategyByVersion(SQUEEZE_BREAKOUT_STRATEGY_VERSION);
const AI_TRADER_STRATEGY = strategyByVersion(AI_TRADER_STRATEGY_VERSION);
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
  aiTraderSignals = [],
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

  for (const strategy of PAPER_STRATEGIES) {
    const strategyDecisions = [];
    try {
      let strategyState = Object.freeze({ marketContexts });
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
      if (strategy.version === SQUEEZE_BREAKOUT_STRATEGY.version) {
        strategyState = Object.freeze({
          marketContexts,
          squeezeBreakout: assessSqueezeBreakout(contexts, marketContexts, analysisTime)
        });
      }
      if (strategy.version === AI_TRADER_STRATEGY.version) {
        strategyState = Object.freeze({
          marketContexts,
          aiTrader: assessAiTrader(aiTraderSignals, openPositions, analysisTime)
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
            && context.symbol !== TREND_PULLBACK_RULES.regimeSymbol)
          // Squeeze Breakout records the Bitcoin reference row and, on an event day, the
          // markets it buys.
          || (strategy.version === SQUEEZE_BREAKOUT_STRATEGY.version
            && !strategyState.squeezeBreakout.ranks.has(context.symbol)
            && context.symbol !== SQUEEZE_BREAKOUT_RULES.regimeSymbol)
          // The AI Trader records only the markets the model currently has an open proposal for.
          || (strategy.version === AI_TRADER_STRATEGY.version
            && !strategyState.aiTrader.entries.has(context.symbol)))) {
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
    strategyErrors: Object.freeze(strategyErrors)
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
    exclusionReason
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
  if (strategy.version === SQUEEZE_BREAKOUT_STRATEGY.version) {
    return analyzeSqueezeBreakoutStrategy(context, heldPosition, strategyState.squeezeBreakout);
  }
  if (strategy.version === AI_TRADER_STRATEGY.version) {
    return analyzeAiTraderStrategy(context, heldPosition, strategyState.aiTrader);
  }
  throw new TypeError("The paper strategy version is not supported.");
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

// Trend Pullback: buy a liquid coin that rose at least 8% over seven days and still trades
// above its daily EMA20 when its hourly RSI14 falls to 38 or lower, but only while BTC-EUR
// trades above its 144-hour average (momentum only pays when the market cooperates).
// Exits (strategy SELLs): a 4% trailing stop on closed hourly closes that tightens to 3% above a
// +6% peak and 2.5% above +10%, a profit floor on the live price (entry +0.7% after a +3% peak,
// entry +2% after +5%), a 144-hour time stop; plus a 6% hard stop (exit policy).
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

// Trailing percentage for a position whose best hourly close is `gain` (a fraction) above the entry.
function trendPullbackTrailPct(gain) {
  const rules = TREND_PULLBACK_RULES;
  if (gain * 100 >= rules.tighterTrailFromGainPct) {
    return rules.tighterTrailPct;
  }
  return gain * 100 >= rules.tightTrailFromGainPct ? rules.tightTrailPct : rules.trailingStopPct;
}

// The price below which a position that once reached `peakPrice` must not end, or null while no step applies.
export function trendPullbackFloorPrice(entryPrice, peakPrice) {
  const rules = TREND_PULLBACK_RULES;
  const peakGainPct = (peakPrice / entryPrice - 1) * 100;
  if (peakGainPct >= rules.floorProfitFromGainPct) {
    return entryPrice * (1 + rules.floorProfitPct / 100);
  }
  return peakGainPct >= rules.floorBreakEvenFromGainPct
    ? entryPrice * (1 + rules.floorBreakEvenPct / 100) : null;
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
    if (close <= highWater * (1 - trendPullbackTrailPct(highWater / entryPrice - 1) / 100)) {
      trailBroken = true;
      break;
    }
  }
  const heldHours = (context.now.getTime() - openedAt) / ONE_HOUR_MS;
  const activeTrailPct = trendPullbackTrailPct(highWater / entryPrice - 1);
  // Profit floor: the position's high-water mark (kept from 1-minute candles by the exit monitor) and the
  // live bid decide, so a fast fall inside one hour is caught without waiting for the hourly close.
  const storedHighWater = finiteNumber(heldPosition.high_water_price);
  const livePrice = context.marketData.available
    ? (finiteNumber(context.marketData.bid) ?? context.marketData.price) : null;
  const peakPrice = Math.max(entryPrice, highWater, storedHighWater ?? 0, livePrice ?? 0);
  const floor = trendPullbackFloorPrice(entryPrice, peakPrice);
  const exitIndicators = {
    ...indicators,
    entryPrice: round(entryPrice),
    highWaterClose: round(highWater),
    trailingStopPrice: round(highWater * (1 - activeTrailPct / 100)),
    trailingStopPct: activeTrailPct,
    peakPrice: round(peakPrice),
    peakGainPct: round((peakPrice / entryPrice - 1) * 100),
    profitFloorPrice: floor === null ? null : round(floor),
    latestClose: round(tail.at(-1).close),
    heldHours: round(heldHours)
  };
  if (trailBroken) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "SELL",
      "TREND_PULLBACK_TRAILING_STOP", exitIndicators);
  }
  if (floor !== null && livePrice !== null && livePrice <= floor) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "SELL",
      "TREND_PULLBACK_PROFIT_FLOOR", exitIndicators);
  }
  if (heldHours >= rules.maxHoldHours) {
    return createDecision(TREND_PULLBACK_STRATEGY, context, "SELL",
      "TREND_PULLBACK_TIME_STOP", exitIndicators);
  }
  return createDecision(TREND_PULLBACK_STRATEGY, context, "HOLD",
    "TREND_PULLBACK_POSITION_HELD", exitIndicators);
}

// Squeeze Breakout: after a quiet week in Bitcoin (daily range of the previous seven closed
// days at most 6%), a daily close above the previous five-day high starts a breakout event.
// The five most liquid markets are bought within an hour of that daily close and held for
// ten days; the exits are a 6% hard stop (exit policy) and a time stop (strategy SELL).
// Events are at least seven days apart and are derived from the daily history, so the
// analysis needs no stored state.
export function measureSqueezeBreakout(regimeContext, now) {
  const rules = SQUEEZE_BREAKOUT_RULES;
  const unavailable = Object.freeze({
    available: false,
    eventToday: false,
    windowOpen: false,
    squeezeActive: false,
    rangePct: null,
    close: null,
    priorHigh: null,
    daysSinceEvent: null,
    closedAt: null
  });
  const daily = regimeContext
    ? contiguousTail(regimeContext.candles.get("1d").candles, DAILY_MS)
    : [];
  if (daily.length < rules.rangeDays + rules.eventCooldownDays + 2
    || !isFresh(daily.at(-1), DAILY_MS, DAILY_MS, now)) {
    return unavailable;
  }
  const measureAt = (index) => {
    const prior = daily.slice(index - rules.rangeDays, index);
    const high = Math.max(...prior.map((candle) => candle.high));
    const low = Math.min(...prior.map((candle) => candle.low));
    const priorHigh = Math.max(...daily.slice(index - rules.breakoutLookbackDays, index)
      .map((candle) => candle.high));
    const rangePct = low > 0 ? (high / low - 1) * 100 : Number.POSITIVE_INFINITY;
    return {
      rangePct,
      priorHigh,
      squeezed: rangePct <= rules.maxRangePct,
      breakout: daily[index].close > priorHigh
    };
  };
  let lastEventIndex = -Infinity;
  for (let index = rules.rangeDays; index < daily.length; index += 1) {
    const measure = measureAt(index);
    if (measure.squeezed && measure.breakout
      && index - lastEventIndex >= rules.eventCooldownDays) {
      lastEventIndex = index;
    }
  }
  const lastIndex = daily.length - 1;
  const latest = measureAt(lastIndex);
  const closedAt = Date.parse(daily[lastIndex].timestamp) + DAILY_MS;
  const eventToday = lastEventIndex === lastIndex;
  return Object.freeze({
    available: true,
    eventToday,
    windowOpen: eventToday && now.getTime() - closedAt <= rules.entryWindowMs,
    squeezeActive: latest.squeezed,
    rangePct: latest.rangePct,
    close: daily[lastIndex].close,
    priorHigh: latest.priorHigh,
    daysSinceEvent: Number.isFinite(lastEventIndex) ? lastIndex - lastEventIndex : null,
    closedAt: new Date(closedAt).toISOString()
  });
}

function measureSqueezeBreakoutTurnover(context, now) {
  const rules = SQUEEZE_BREAKOUT_RULES;
  const hourly = contiguousTail(context.candles.get("1h").candles, ONE_HOUR_MS);
  if (hourly.length < rules.turnoverCandles
    || !isFresh(hourly.at(-1), ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, now)) {
    return null;
  }
  const turnover = hourly.slice(-rules.turnoverCandles)
    .reduce((sum, { close, volume }) => sum + close * volume, 0);
  return Number.isFinite(turnover) ? turnover : null;
}

function assessSqueezeBreakout(contexts, marketContexts, now) {
  const rules = SQUEEZE_BREAKOUT_RULES;
  const regime = measureSqueezeBreakout(marketContexts.get(rules.regimeSymbol), now);
  const turnovers = new Map();
  const ranks = new Map();
  if (regime.available && regime.eventToday) {
    const ranked = [];
    for (const context of contexts) {
      const spread = deepDipSpreadPercent(context.marketData);
      const turnover = context.eligible ? measureSqueezeBreakoutTurnover(context, now) : null;
      if (turnover !== null) {
        turnovers.set(context.symbol, turnover);
      }
      if (turnover !== null && turnover >= rules.minTurnover24hEur
        && spread !== null && spread <= rules.maxSpreadPercent) {
        ranked.push([context.symbol, turnover]);
      }
    }
    ranked.sort(([leftSymbol, left], [rightSymbol, right]) => right - left
      || leftSymbol.localeCompare(rightSymbol));
    ranked.slice(0, rules.topMarkets)
      .forEach(([symbol], index) => ranks.set(symbol, index + 1));
  }
  return Object.freeze({ regime, ranks, turnovers });
}

function analyzeSqueezeBreakoutStrategy(context, heldPosition, state) {
  const rules = SQUEEZE_BREAKOUT_RULES;
  const spreadPercent = deepDipSpreadPercent(context.marketData);
  const regime = state.regime;
  const indicators = {
    btcRangePct: regime.available ? round(regime.rangePct) : null,
    maxRangePct: rules.maxRangePct,
    btcClose: round(regime.close),
    btcPriorHigh: round(regime.priorHigh),
    squeezeActive: regime.squeezeActive,
    eventToday: regime.eventToday,
    windowOpen: regime.windowOpen,
    daysSinceEvent: regime.daysSinceEvent,
    regimeAvailable: regime.available,
    dailyClosedAt: regime.closedAt,
    rank: state.ranks.get(context.symbol) ?? null,
    turnover24hEur: state.turnovers.has(context.symbol)
      ? Math.round(state.turnovers.get(context.symbol)) : null,
    spreadPercent: spreadPercent === null ? null : round(spreadPercent),
    topMarkets: rules.topMarkets,
    hardStopPct: rules.hardStopPct,
    maxHoldHours: rules.maxHoldHours
  };
  if (heldPosition) {
    return assessSqueezeBreakoutExit(context, heldPosition, indicators);
  }
  if (!context.eligible) {
    return createDecision(SQUEEZE_BREAKOUT_STRATEGY, context, "WAIT", context.exclusionReason,
      indicators);
  }
  if (!regime.available) {
    return createDecision(SQUEEZE_BREAKOUT_STRATEGY, context, "WAIT",
      "SQUEEZE_BREAKOUT_REGIME_UNAVAILABLE", indicators);
  }
  if (!regime.eventToday) {
    return createDecision(SQUEEZE_BREAKOUT_STRATEGY, context, "HOLD",
      regime.squeezeActive ? "SQUEEZE_BREAKOUT_SQUEEZE_ACTIVE" : "SQUEEZE_BREAKOUT_NO_SIGNAL",
      indicators);
  }
  if (!regime.windowOpen) {
    return createDecision(SQUEEZE_BREAKOUT_STRATEGY, context, "HOLD",
      "SQUEEZE_BREAKOUT_WINDOW_CLOSED", indicators);
  }
  if (!state.ranks.has(context.symbol)) {
    return createDecision(SQUEEZE_BREAKOUT_STRATEGY, context, "HOLD",
      "SQUEEZE_BREAKOUT_NOT_TOP_MARKET", indicators);
  }
  return createDecision(SQUEEZE_BREAKOUT_STRATEGY, context, "BUY",
    "SQUEEZE_BREAKOUT_TRIGGERED", indicators);
}

function assessSqueezeBreakoutExit(context, heldPosition, indicators) {
  const rules = SQUEEZE_BREAKOUT_RULES;
  const openedAt = heldPosition.created_at instanceof Date
    ? heldPosition.created_at.getTime()
    : Date.parse(heldPosition.created_at);
  if (!Number.isFinite(openedAt)) {
    return createDecision(SQUEEZE_BREAKOUT_STRATEGY, context, "HOLD",
      "SQUEEZE_BREAKOUT_POSITION_DATA_UNAVAILABLE", indicators);
  }
  const heldHours = (context.now.getTime() - openedAt) / ONE_HOUR_MS;
  const exitIndicators = { ...indicators, heldHours: round(heldHours) };
  if (heldHours >= rules.maxHoldHours) {
    return createDecision(SQUEEZE_BREAKOUT_STRATEGY, context, "SELL",
      "SQUEEZE_BREAKOUT_TIME_STOP", exitIndicators);
  }
  return createDecision(SQUEEZE_BREAKOUT_STRATEGY, context, "HOLD",
    "SQUEEZE_BREAKOUT_POSITION_HELD", exitIndicators);
}

function readSignalTime(value) {
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function normalizeAiTraderSignals(signals) {
  const normalized = [];
  for (const signal of Array.isArray(signals) ? signals : []) {
    const createdAt = readSignalTime(signal?.created_at);
    const kind = signal?.kind;
    if (!signal || typeof signal.symbol !== "string" || createdAt === null
      || !["ENTRY", "ADJUST", "EXIT"].includes(kind)) {
      continue;
    }
    normalized.push(Object.freeze({
      id: signal.id ?? null,
      symbol: signal.symbol,
      kind,
      createdAt,
      validUntil: readSignalTime(signal.valid_until),
      referencePrice: finiteNumber(signal.reference_price),
      targetPct: finiteNumber(signal.target_pct),
      stopPct: finiteNumber(signal.stop_pct),
      maxHoldHours: finiteNumber(signal.max_hold_hours),
      confidence: finiteNumber(signal.confidence),
      thesis: typeof signal.thesis === "string" ? signal.thesis.slice(0, 240) : null
    }));
  }
  return normalized.sort((left, right) => left.createdAt - right.createdAt);
}

// entries: symbol -> newest unexpired ENTRY signal not followed by an EXIT for that market,
//          ranked by model confidence (rank 1 = most confident).
// plans:   symbol -> { entry, target, stop, hold } of every symbol a held position needs.
function assessAiTrader(rawSignals, openPositions, now) {
  const signals = normalizeAiTraderSignals(rawSignals);
  const nowMs = now.getTime();
  const newestEntry = new Map();
  for (const signal of signals) {
    if (signal.kind === "ENTRY"
      && signal.referencePrice !== null && signal.referencePrice > 0
      && signal.validUntil !== null && signal.validUntil > nowMs && signal.createdAt <= nowMs) {
      newestEntry.set(signal.symbol, signal);
    } else if (signal.kind === "EXIT" && newestEntry.get(signal.symbol)?.createdAt < signal.createdAt) {
      newestEntry.delete(signal.symbol);
    }
  }
  const ranked = [...newestEntry.values()]
    .sort((left, right) => (right.confidence ?? 0) - (left.confidence ?? 0)
      || left.symbol.localeCompare(right.symbol));
  const entries = new Map(ranked.map((signal, index) => [signal.symbol, { ...signal, rank: index + 1 }]));

  const plans = new Map();
  for (const position of openPositions) {
    if (position.strategy_version !== AI_TRADER_STRATEGY_VERSION) {
      continue;
    }
    const openedAt = readSignalTime(position.created_at);
    const entryPrice = finiteNumber(position.entry_price);
    if (openedAt === null || entryPrice === null || entryPrice <= 0) {
      continue;
    }
    const symbolSignals = signals.filter(({ symbol }) => symbol === position.symbol);
    const entry = symbolSignals.filter(({ kind, createdAt }) => kind === "ENTRY" && createdAt <= openedAt).at(-1);
    const rules = AI_TRADER_RULES;
    let targetPct = entry?.targetPct ?? rules.fallbackTargetPct;
    let stopPrice = entryPrice * (1 - (entry?.stopPct ?? rules.fallbackStopPct) / 100);
    let holdHours = entry?.maxHoldHours ?? rules.fallbackHoldHours;
    let exitRequested = null;
    for (const signal of symbolSignals.filter(({ createdAt }) => createdAt > openedAt)) {
      if (signal.kind === "EXIT") {
        exitRequested = signal;
      } else if (signal.kind === "ADJUST") {
        if (signal.targetPct !== null) {
          targetPct = signal.targetPct;
        }
        // A stop can only be tightened: the highest stop ever set wins. A negative stop
        // distance places the stop above the entry price to lock in profit.
        if (signal.stopPct !== null) {
          stopPrice = Math.max(stopPrice, entryPrice * (1 - signal.stopPct / 100));
        }
      }
    }
    plans.set(position.symbol, Object.freeze({
      planFound: Boolean(entry),
      targetPrice: entryPrice * (1 + targetPct / 100),
      targetPct,
      stopPrice,
      holdHours,
      exitRequested
    }));
  }
  return Object.freeze({ entries, plans });
}

function analyzeAiTraderStrategy(context, heldPosition, state) {
  const spreadPercent = deepDipSpreadPercent(context.marketData);
  if (heldPosition) {
    return assessAiTraderExit(context, heldPosition, state, spreadPercent);
  }
  const signal = state.entries.get(context.symbol);
  const rules = AI_TRADER_RULES;
  const indicators = {
    rank: signal?.rank ?? null,
    signalId: signal?.id ?? null,
    modelConfidence: signal?.confidence ?? null,
    referencePrice: signal?.referencePrice ?? null,
    targetPct: signal?.targetPct ?? null,
    stopPct: signal?.stopPct ?? null,
    maxHoldHours: signal?.maxHoldHours ?? null,
    validUntil: signal ? new Date(signal.validUntil).toISOString() : null,
    thesis: signal?.thesis ?? null,
    spreadPercent: spreadPercent === null ? null : round(spreadPercent)
  };
  if (!context.eligible) {
    return createDecision(AI_TRADER_STRATEGY, context, "WAIT", context.exclusionReason, indicators);
  }
  const price = finiteNumber(context.marketData.ask) ?? context.marketData.price;
  const moved = (price / signal.referencePrice - 1) * 100;
  indicators.priceVsReferencePct = round(moved);
  if (moved < -rules.maxPriceBelowReferencePct || moved > rules.maxPriceAboveReferencePct) {
    return createDecision(AI_TRADER_STRATEGY, context, "HOLD", "AI_TRADER_PRICE_MOVED", indicators);
  }
  if (spreadPercent === null || spreadPercent > rules.maxSpreadPercent) {
    return createDecision(AI_TRADER_STRATEGY, context, "HOLD", "AI_TRADER_WIDE_SPREAD", indicators);
  }
  const entrySummary = `Bought on AI plan #${signal.rank}: target +${signal.targetPct}%, stop -${signal.stopPct}%, `
    + `max hold ${signal.maxHoldHours}h; price ${round(moved)}% vs analysed price, spread ${round(spreadPercent)}%. `
    + `AI thesis: ${truncate(signal.thesis)}`;
  return createAiTraderDecision(context, "BUY", "AI_TRADER_TRIGGERED", indicators, {
    confidence: aiTraderConfidence(signal.confidence), summary: entrySummary
  });
}

// Decision confidence for the audit trail. BUY carries the model's own confidence, floored at the
// Risk Manager's minimum of 70 so the existing gate behaves exactly as before; the unfloored
// value stays in indicators.modelConfidence. Rule-based exits are certain, so they stay 100.
function aiTraderConfidence(modelConfidence) {
  const value = finiteNumber(modelConfidence);
  return value === null ? 100 : Math.min(100, Math.max(70, Math.round(value)));
}

function truncate(text, max = 160) {
  const value = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  return value.length > max ? `${value.slice(0, max - 1)}…` : value || "none given";
}

function createAiTraderDecision(context, decision, reason, indicators, { confidence, summary }) {
  const base = createDecision(AI_TRADER_STRATEGY, context, decision, reason, indicators);
  return Object.freeze({
    ...base,
    confidence: confidence ?? base.confidence,
    reason: `${reason}: ${summary} (${AI_TRADER_STRATEGY.name} ${AI_TRADER_STRATEGY.version}).`
  });
}

function assessAiTraderExit(context, heldPosition, state, spreadPercent) {
  const plan = state.plans.get(context.symbol);
  const openedAt = readSignalTime(heldPosition.created_at);
  const baseIndicators = {
    spreadPercent: spreadPercent === null ? null : round(spreadPercent),
    planFound: plan?.planFound ?? false
  };
  if (!plan || openedAt === null) {
    return createDecision(AI_TRADER_STRATEGY, context, "HOLD",
      "AI_TRADER_POSITION_DATA_UNAVAILABLE", baseIndicators);
  }
  const heldHours = (context.now.getTime() - openedAt) / ONE_HOUR_MS;
  const indicators = {
    ...baseIndicators,
    heldHours: round(heldHours),
    targetPrice: round(plan.targetPrice),
    targetPct: round(plan.targetPct),
    stopPrice: round(plan.stopPrice),
    maxHoldHours: plan.holdHours
  };
  if (plan.exitRequested) {
    return createAiTraderDecision(context, "SELL", "AI_TRADER_MODEL_EXIT", {
      ...indicators,
      thesis: plan.exitRequested.thesis
    }, {
      confidence: finiteNumber(plan.exitRequested.confidence) === null ? 100
        : Math.min(100, Math.max(0, Math.round(plan.exitRequested.confidence))),
      summary: `AI called an exit after ${round(heldHours)}h: ${truncate(plan.exitRequested.thesis)}`
    });
  }
  if (heldHours >= plan.holdHours) {
    return createAiTraderDecision(context, "SELL", "AI_TRADER_TIME_STOP", indicators, {
      summary: `Held ${round(heldHours)}h, the planned maximum of ${plan.holdHours}h`
    });
  }
  if (!context.marketData.available) {
    return createDecision(AI_TRADER_STRATEGY, context, "HOLD",
      "AI_TRADER_MARKET_DATA_UNAVAILABLE", indicators);
  }
  // Sell orders fill on the bid; use the quote the position would really sell into.
  const bid = finiteNumber(context.marketData.bid) ?? context.marketData.price;
  indicators.bid = round(bid);
  if (bid >= plan.targetPrice) {
    return createAiTraderDecision(context, "SELL", "AI_TRADER_TARGET_REACHED", indicators, {
      summary: `Bid ${round(bid)} reached target ${round(plan.targetPrice)} (+${round(plan.targetPct)}%) after ${round(heldHours)}h`
    });
  }
  if (bid <= plan.stopPrice) {
    return createAiTraderDecision(context, "SELL", "AI_TRADER_STOP_REACHED", indicators, {
      summary: `Bid ${round(bid)} fell to stop ${round(plan.stopPrice)} after ${round(heldHours)}h`
    });
  }
  return createDecision(AI_TRADER_STRATEGY, context, "HOLD", "AI_TRADER_POSITION_HELD", indicators);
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
  const intervalMs = row.interval === "15m" ? FIFTEEN_MINUTE_MS
    : row.interval === "1h" ? ONE_HOUR_MS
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

function contextLookup(contexts, symbol) {
  return contexts.get(symbol) || null;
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

// Used by the AI Trader model service (brief and cadence) and the dashboard.
export { assessAiTrader as resolveAiTraderSignals };
export function isStablecoinSymbol(symbol) {
  return typeof symbol === "string" && STABLECOIN_BASES.has(symbol.split("-")[0]);
}
