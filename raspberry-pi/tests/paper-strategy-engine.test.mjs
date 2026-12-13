import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzePaperStrategies,
  MIN_DAILY_TURNOVER_EUR,
  PAPER_STRATEGIES,
  XSMOM_MAX_ENTRY_RETURN_3D_PCT,
  XSMOM_REBALANCE_INTERVAL_MS
} from "../src/services/paper-strategy-engine.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";

const NOW = new Date("2026-03-20T12:00:00.000Z");
// Strategy logic tests cover every registered strategy, including those switched off in production.
const ALL_STRATEGY_VERSIONS = PAPER_STRATEGIES.map(({ version }) => version);

function createMarketData(symbol, {
  hourly = "flat",
  daily = "up",
  currentHourlyVolume = 200,
  dailyVolume = 2000,
  staleHourly = false
} = {}) {
  const candles = [
    ...createCandles(symbol, "15m", 60, "flat", NOW, 150, false, 100),
    ...createCandles(symbol, "1h", 60, hourly, NOW, currentHourlyVolume, staleHourly),
    ...createCandles(symbol, "1d", 60, daily, NOW, dailyVolume, false, dailyVolume)
  ];
  return {
    market: { symbol, enabled: true, priority: 1 },
    candles,
    snapshot: {
      symbol,
      price: 120,
      volume: 6000,
      bid: 119.95,
      ask: 120.05,
      captured_at: new Date(NOW.getTime() - 30_000)
    }
  };
}

function createCandles(
  symbol,
  interval,
  count,
  direction,
  now,
  latestVolume,
  stale = false,
  baseVolume = 100
) {
  const intervalMs = CANDLE_INTERVAL_MS[interval];
  const newestStart = Math.floor(now.getTime() / intervalMs) * intervalMs
    - intervalMs
    - (stale ? intervalMs * 3 : 0);
  return Array.from({ length: count }, (_, index) => {
    const trend = direction === "up"
      ? index * 0.3
      : direction === "down"
        ? -index * 0.3
        : 0;
    const close = 100 + trend;
    const open = close - 0.05;
    return {
      symbol,
      interval,
      open,
      high: Math.max(open, close) + 0.5,
      low: Math.min(open, close) - 0.5,
      close,
      volume: index === count - 1 ? latestVolume : baseVolume,
      timestamp: new Date(newestStart - (count - index - 1) * intervalMs)
    };
  });
}

function analyze(rows, options = {}) {
  const markets = rows.map(({ market }) => market);
  const candlesBySymbol = new Map(rows.map(({ market, candles }) => [market.symbol, candles]));
  const snapshotsBySymbol = new Map(rows.map(({ market, snapshot }) => [market.symbol, snapshot]));
  return analyzePaperStrategies({
    markets,
    candlesBySymbol,
    snapshotsBySymbol,
    now: NOW,
    activeStrategyVersions: ALL_STRATEGY_VERSIONS,
    ...options
  });
}

function decisionFor(result, strategyVersion, symbol) {
  return result.decisions.find((decision) =>
    decision.strategy_version === strategyVersion && decision.symbol === symbol
  );
}

function createScalperMarketData(symbol, {
  stale5m = false,
  staleHourly = false
} = {}) {
  const data = createMarketData(symbol, {
    hourly: "up",
    daily: "flat",
    staleHourly
  });
  const intervalMs = CANDLE_INTERVAL_MS["5m"];
  const newestStart = Math.floor(NOW.getTime() / intervalMs) * intervalMs
    - intervalMs * (stale5m ? 4 : 1);
  const fiveMinuteCandles = Array.from({ length: 14 }, (_, index) => {
    const close = index < 6 ? 98.5 : 101.5;
    return {
      symbol,
      interval: "5m",
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: 100,
      timestamp: new Date(newestStart - (15 - index) * intervalMs)
    };
  });
  fiveMinuteCandles.push(
    {
      symbol,
      interval: "5m",
      open: 101.5,
      high: 101.6,
      low: 98.4,
      close: 98.45,
      volume: 200,
      timestamp: new Date(newestStart - intervalMs)
    },
    {
      symbol,
      interval: "5m",
      open: 98.45,
      high: 99.4,
      low: 98.4,
      close: 99.2,
      volume: 200,
      timestamp: new Date(newestStart)
    }
  );
  data.candles.push(...fiveMinuteCandles);
  data.snapshot = {
    ...data.snapshot,
    price: 98.6,
    volume: 20_000,
    bid: 98.59,
    ask: 98.61
  };
  return data;
}

test("EMA 1h requires an upward cross, volume confirmation, and daily EMA50 trend", () => {
  const symbol = "SOL-EUR";
  const data = createMarketData(symbol, { hourly: "cross-up" });
  data.candles = data.candles.map((candle) => {
    if (candle.interval !== "1h" || candle.timestamp.getTime() !== Math.max(
      ...data.candles.filter(({ interval }) => interval === "1h")
        .map(({ timestamp }) => timestamp.getTime())
    )) {
      return candle;
    }
    return { ...candle, close: 120, high: 121, volume: 200 };
  });

  const buy = analyze([data]);
  assert.equal(decisionFor(buy, PAPER_STRATEGIES[0].version, symbol).decision, "BUY");

  const noVolume = createMarketData(symbol, { currentHourlyVolume: 50 });
  noVolume.candles = noVolume.candles.map((candle, index, values) => {
    if (candle.interval !== "1h") return candle;
    const hourlyIndex = values.filter(({ interval }) => interval === "1h")
      .findIndex(({ timestamp }) => timestamp.getTime() === candle.timestamp.getTime());
    if (hourlyIndex === 59) {
      return { ...candle, close: 120, high: 121, volume: 50 };
    }
    return candle;
  });
  assert.notEqual(
    decisionFor(analyze([noVolume]), PAPER_STRATEGIES[0].version, symbol).decision,
    "BUY"
  );

  const noDailyTrend = createMarketData(symbol, {
    hourly: "flat",
    daily: "down"
  });
  noDailyTrend.candles = noDailyTrend.candles.map((candle) =>
    candle.interval === "1h" && candle.timestamp.getTime()
      === Math.max(...noDailyTrend.candles
        .filter(({ interval }) => interval === "1h")
        .map(({ timestamp }) => timestamp.getTime()))
      ? { ...candle, close: 120, high: 121, volume: 200 }
      : candle
  );
  assert.notEqual(
    decisionFor(analyze([noDailyTrend]), PAPER_STRATEGIES[0].version, symbol).decision,
    "BUY"
  );
});

test("1h Donchian breakout entries require both BTC and ETH daily EMA50 regimes", () => {
  const rows = ["BTC-EUR", "ETH-EUR", "SOL-EUR"].map((symbol) =>
    createMarketData(symbol, { hourly: "flat", daily: "up" })
  );
  const target = rows.find(({ market }) => market.symbol === "SOL-EUR");
  target.candles = target.candles.map((candle) => {
    if (candle.interval !== "1h") return candle;
    const latest = Math.max(...target.candles
      .filter(({ interval }) => interval === "1h")
      .map(({ timestamp }) => timestamp.getTime()));
    return candle.timestamp.getTime() === latest
      ? { ...candle, close: 125, high: 126 }
      : candle;
  });
  assert.equal(
    decisionFor(analyze(rows), PAPER_STRATEGIES[1].version, "SOL-EUR").decision,
    "BUY"
  );

  const bearishBtc = rows.map((row) => row.market.symbol === "BTC-EUR"
    ? createMarketData("BTC-EUR", { daily: "down" })
    : row);
  const blocked = decisionFor(analyze(bearishBtc), PAPER_STRATEGIES[1].version, "SOL-EUR");
  assert.equal(blocked.decision, "HOLD");
  assert.match(blocked.reason, /BTC_ETH_REGIME_OFF/);
});

test("daily cross-sectional momentum holds the top eight and exits at rank 9 or worse", () => {
  const rows = [
    ...Array.from({ length: 12 }, (_, index) =>
      createMarketData(`COIN${String(index + 1).padStart(2, "0")}-EUR`, {
        daily: "up"
      })
    ),
    createMarketData("BTC-EUR", { daily: "up" }),
    createMarketData("ETH-EUR", { daily: "up" })
  ];
  rows.slice(0, 12).forEach(({ candles }, index) => {
    candles.filter(({ interval }) => interval === "1d").forEach((candle, candleIndex) => {
      const close = 100 + candleIndex * (index + 1) * 0.03;
      candle.close = close;
      candle.open = close - 0.05;
      candle.high = close + 0.5;
      candle.low = close - 0.5;
      candle.volume = 2000;
    });
  });
  const ranked = analyze(rows);
  const crossVersion = PAPER_STRATEGIES[2].version;
  const crossDecisions = ranked.decisions.filter(({ strategy_version }) =>
    strategy_version === crossVersion
  );
  const rankSix = crossDecisions.find(({ indicators }) => indicators.rank === 6).symbol;
  const rankEight = crossDecisions.find(({ indicators }) => indicators.rank === 8).symbol;
  const rankNine = crossDecisions.find(({ indicators }) => indicators.rank === 9).symbol;
  const held = analyze(rows, {
    openPositions: [
      { symbol: rankSix, strategy_version: crossVersion },
      { symbol: rankEight, strategy_version: crossVersion },
      { symbol: rankNine, strategy_version: crossVersion }
    ]
  });

  assert.equal(decisionFor(held, crossVersion, rankSix).decision, "HOLD");
  assert.match(decisionFor(held, crossVersion, rankSix).reason, /HYSTERESIS/);
  assert.equal(decisionFor(held, crossVersion, rankEight).decision, "HOLD");
  assert.equal(decisionFor(held, crossVersion, rankNine).decision, "SELL");
  assert.match(decisionFor(held, crossVersion, rankNine).reason, /XSMOM_OUTSIDE_TOP_8/);
  assert.equal(
    crossDecisions.filter(({ decision }) => decision === "BUY").length,
    5
  );
});

test("XSMOM preserves the observed 32% winner and blocks only above the 40% entry cap", () => {
  function decisionAtReturn(finalClose) {
    const data = createMarketData("PUMP-EUR");
    const dailyCandles = data.candles.filter(({ interval }) => interval === "1d");
    Object.assign(dailyCandles.at(-4), {
      open: 100,
      high: 100,
      low: 100,
      close: 100
    });
    Object.assign(dailyCandles.at(-1), {
      open: finalClose,
      high: finalClose,
      low: finalClose,
      close: finalClose
    });

    return decisionFor(
      analyze([
        data,
        createMarketData("BTC-EUR", { daily: "up" }),
        createMarketData("ETH-EUR", { daily: "up" })
      ]),
      PAPER_STRATEGIES[2].version,
      "PUMP-EUR"
    );
  }

  const observedWinner = decisionAtReturn(132.276);
  assert.equal(observedWinner.decision, "BUY", observedWinner.reason);
  assert.equal(observedWinner.indicators.return3dPct, 32.276);

  const atCap = decisionAtReturn(140);
  assert.equal(atCap.decision, "BUY", atCap.reason);

  const overCap = decisionAtReturn(140.01);
  assert.equal(overCap.decision, "HOLD", overCap.reason);
  assert.match(overCap.reason, /XSMOM_3D_RETURN_OVEREXTENDED/);
  assert.equal(overCap.indicators.return3dPct, 40.01);
  assert.equal(
    overCap.indicators.maxEntryReturn3dPct,
    XSMOM_MAX_ENTRY_RETURN_3D_PCT
  );
});

test("stablecoins, low-turnover markets, stale candles, and stale snapshots are excluded", () => {
  const stable = createMarketData("USDC-EUR");
  const illiquid = createMarketData("LOW-EUR", { dailyVolume: 1 });
  const stale = createMarketData("STALE-EUR", { staleHourly: true });
  const staleSnapshot = createMarketData("OLD-EUR");
  staleSnapshot.snapshot.captured_at = new Date(NOW.getTime() - 16 * 60 * 1000);
  const result = analyze([stable, illiquid, stale, staleSnapshot]);
  const excluded = new Map(result.excludedMarkets.map(({ symbol, reason }) => [symbol, reason]));

  assert.equal(excluded.get("USDC-EUR"), "STABLECOIN_MARKET");
  assert.equal(excluded.get("LOW-EUR"), "LOW_DAILY_TURNOVER");
  assert.ok(MIN_DAILY_TURNOVER_EUR >= 100_000);
  assert.equal(excluded.get("STALE-EUR"), "STALE_1H_CANDLES");
  assert.equal(excluded.get("OLD-EUR"), "STALE_MARKET_DATA");
  assert.ok(result.staleMarkets.some(({ symbol }) => symbol === "STALE-EUR"));
});

test("a cross-sectional signal error is isolated from EMA and Donchian decisions", () => {
  const result = analyze([createMarketData("SOL-EUR")], {
    latestXsmomTradeAt: "invalid timestamp"
  });

  assert.deepEqual(result.strategyErrors.map(({ strategyVersion }) => strategyVersion), [
    PAPER_STRATEGIES[2].version
  ]);
  assert.ok(decisionFor(result, PAPER_STRATEGIES[0].version, "SOL-EUR"));
  assert.ok(decisionFor(result, PAPER_STRATEGIES[1].version, "SOL-EUR"));
  assert.equal(decisionFor(result, PAPER_STRATEGIES[2].version, "SOL-EUR").reason
    .startsWith("STRATEGY_ERROR"), true);
});

test("daily cross-sectional momentum does not rebalance before the one-day interval", () => {
  const rows = Array.from({ length: 6 }, (_, index) =>
    createMarketData(`COIN${index + 1}-EUR`)
  );
  const lastTradeAt = new Date(NOW.getTime() - XSMOM_REBALANCE_INTERVAL_MS + 1000);
  const result = analyze(rows, { latestXsmomTradeAt: lastTradeAt });

  assert.equal(result.xsmomRebalanceDue, false);
  assert.ok(result.decisions
    .filter(({ strategy_version }) => strategy_version === PAPER_STRATEGIES[2].version)
    .every(({ reason }) => reason.startsWith("XSMOM_REBALANCE_NOT_DUE")));
});

test("persistent XSMOM clock ignores a recent SELL and is due at the 24-hour boundary", () => {
  const rows = Array.from({ length: 6 }, (_, index) =>
    createMarketData(`COIN${index + 1}-EUR`)
  );
  const result = analyze(rows, {
    xsmomRebalanceClockMode: "persistent",
    lastXsmomRebalanceAt: new Date(NOW.getTime() - XSMOM_REBALANCE_INTERVAL_MS),
    latestXsmomTradeAt: new Date(NOW.getTime() - 60_000)
  });

  assert.equal(result.xsmomRebalanceDue, true);
  assert.ok(result.decisions
    .filter(({ strategy_version }) => strategy_version === PAPER_STRATEGIES[2].version)
    .every(({ indicators }) => indicators.rebalanceDue === true));
});

test("persistent XSMOM clock treats empty state as due even after a recent trade", () => {
  const rows = Array.from({ length: 6 }, (_, index) =>
    createMarketData(`COIN${index + 1}-EUR`)
  );
  const result = analyze(rows, {
    xsmomRebalanceClockMode: "persistent",
    lastXsmomRebalanceAt: null,
    latestXsmomTradeAt: new Date(NOW.getTime() - 60_000)
  });

  assert.equal(result.xsmomRebalanceDue, true);
});

test("a future persistent XSMOM timestamp fails closed without a strategy error", () => {
  const result = analyze([createMarketData("SOL-EUR")], {
    xsmomRebalanceClockMode: "persistent",
    lastXsmomRebalanceAt: new Date(NOW.getTime() + 1)
  });

  assert.equal(result.xsmomRebalanceDue, false);
  assert.equal(result.strategyErrors.some(({ strategyVersion }) =>
    strategyVersion === PAPER_STRATEGIES[2].version), false);
  assert.equal(
    decisionFor(result, PAPER_STRATEGIES[2].version, "SOL-EUR").indicators.rebalanceDue,
    false
  );
});

test("legacy XSMOM decision JSON remains byte-for-byte unchanged", () => {
  const result = analyze([createMarketData("SOL-EUR")], {
    latestXsmomTradeAt: new Date(NOW.getTime() - 60_000)
  });
  const xsmomDecision = decisionFor(result, PAPER_STRATEGIES[2].version, "SOL-EUR");

  assert.equal(JSON.stringify(xsmomDecision),
    "{\"symbol\":\"SOL-EUR\",\"decision\":\"HOLD\",\"confidence\":0,"
    + "\"reason\":\"XSMOM_REBALANCE_NOT_DUE: CryptoPulse Cross-Sectional Momentum Daily "
    + "(3.1.1-xsmom-daily).\",\"indicators\":{\"strategyVersion\":\"3.1.1-xsmom-daily\","
    + "\"universeEligible\":true,\"exclusionReason\":null,\"marketData\":{\"available\":true,"
    + "\"reason\":null,\"capturedAt\":\"2026-03-20T11:59:30.000Z\"},\"return3dPct\":0.7705,"
    + "\"return7dPct\":1.8166,\"rank\":1,\"rebalanceDue\":false,"
    + "\"positiveAbsoluteMomentum\":true,\"maxEntryReturn3dPct\":40},"
    + "\"strategy_name\":\"CryptoPulse Cross-Sectional Momentum Daily\","
    + "\"strategy_version\":\"3.1.1-xsmom-daily\"}");
});

test("mean-reversion buys oversold 15m RSI only with above-average volume", () => {
  const data = createMarketData("SOL-EUR");
  data.snapshot.captured_at = new Date(NOW.getTime() - 5_000);
  const fifteenMinuteCandles = data.candles.filter(({ interval }) => interval === "15m");
  fifteenMinuteCandles.slice(-15).forEach((candle, index) => {
    candle.close = 115 - index * 2;
    candle.open = candle.close + 0.2;
    candle.high = candle.open + 0.2;
    candle.low = candle.close - 0.2;
    candle.volume = index === 14 ? 150 : 100;
  });
  const reclaim = fifteenMinuteCandles.at(-1);
  reclaim.open = 89.5;
  reclaim.close = 90;
  reclaim.high = 90.2;
  reclaim.low = 89.3;
  const result = analyze([data]);
  const decision = decisionFor(result, PAPER_STRATEGIES[3].version, "SOL-EUR");

  assert.equal(decision.decision, "HOLD");
  assert.match(decision.reason, /MEANREV_ENTRIES_DISABLED/);
  assert.ok(decision.indicators.rsi14 < 30);
  assert.equal(decision.indicators.volumeAboveAverage, true);
  assert.equal(decision.indicators.reversalConfirmed, true);

  fifteenMinuteCandles.at(-1).volume = 100;
  const volumeBlocked = decisionFor(analyze([data]), PAPER_STRATEGIES[3].version, "SOL-EUR");
  assert.equal(volumeBlocked.decision, "HOLD");
  assert.match(volumeBlocked.reason, /MEANREV_ENTRY_NOT_CONFIRMED/);
  assert.equal(volumeBlocked.indicators.volumeAboveAverage, false);
});

test("mean-reversion requires an oversold, high-volume candle to reclaim the previous high", () => {
  const symbol = "USDC-EUR";
  const data = {
    market: { symbol, enabled: true, priority: 1 },
    candles: createCandles(symbol, "15m", 60, "flat", NOW, 150, false, 100),
    snapshot: {
      symbol,
      price: 100,
      volume: 6000,
      bid: 99.95,
      ask: 100.05,
      captured_at: new Date(NOW.getTime() - 5_000)
    }
  };
  data.candles.slice(-15).forEach((candle, index) => {
    candle.close = 115 - index * 2;
    candle.open = candle.close + 0.2;
    candle.high = candle.open + 0.2;
    candle.low = candle.close - 0.2;
    candle.volume = index === 14 ? 150 : 100;
  });
  const reclaim = data.candles.filter(({ interval }) => interval === "15m").at(-1);
  reclaim.open = 89.5;
  reclaim.close = 90;
  reclaim.high = 90.2;
  reclaim.low = 89.3;
  const eligible = decisionFor(
    analyze([data]),
    PAPER_STRATEGIES[3].version,
    symbol
  );
  assert.equal(eligible.decision, "HOLD");
  assert.equal(eligible.indicators.reversalConfirmed, true);
  assert.ok(eligible.indicators.rsi14 > eligible.indicators.previousRsi14);
  assert.match(eligible.reason, /MEANREV_ENTRIES_DISABLED/);

  data.snapshot.volume = 5000;
  assert.match(decisionFor(analyze([data]), PAPER_STRATEGIES[3].version, symbol).reason,
    /MEANREV_LOW_24H_TURNOVER/);
  data.snapshot.volume = 6000;
  data.snapshot.ask = 100.2;
  assert.match(decisionFor(analyze([data]), PAPER_STRATEGIES[3].version, symbol).reason,
    /MEANREV_SPREAD_TOO_WIDE/);
});

test("mean-reversion rejects oversold high-volume signals without a completed-candle reversal", () => {
  const symbol = "SOL-EUR";
  const data = createMarketData(symbol);
  data.snapshot.captured_at = new Date(NOW.getTime() - 5_000);
  data.candles.filter(({ interval }) => interval === "15m").slice(-15)
    .forEach((candle, index) => {
      candle.close = 115 - index * 2;
      candle.open = candle.close + 0.2;
      candle.high = candle.open + 0.2;
      candle.low = candle.close - 0.2;
      candle.volume = index === 14 ? 150 : 100;
    });

  const decision = decisionFor(
    analyze([data]),
    PAPER_STRATEGIES[3].version,
    symbol
  );

  assert.equal(decision.decision, "HOLD");
  assert.equal(decision.indicators.volumeAboveAverage, true);
  assert.equal(decision.indicators.reversalConfirmed, false);
});

test("mean-reversion does not create a BUY from a market snapshot older than fifteen seconds", () => {
  const symbol = "SOL-EUR";
  const data = createMarketData(symbol);
  data.snapshot.captured_at = new Date(NOW.getTime() - 15_001);
  data.candles.filter(({ interval }) => interval === "15m").slice(-15)
    .forEach((candle, index) => {
      candle.close = 115 - index * 2;
      candle.open = candle.close + 0.2;
      candle.high = candle.open + 0.2;
      candle.low = candle.close - 0.2;
      candle.volume = index === 14 ? 150 : 100;
    });

  const decision = decisionFor(
    analyze([data]),
    PAPER_STRATEGIES[3].version,
    symbol
  );

  assert.equal(decision.decision, "WAIT");
  assert.match(decision.reason, /STALE_MARKET_DATA/);
  assert.equal(decision.indicators.meanRevUniverseEligible, false);
});

test("Inventory Scalper emits a deterministic BUY for a fresh 5m reclaim in bullish BTC and 1h regimes", () => {
  const market = createScalperMarketData("SOL-EUR");
  const btc = createScalperMarketData("BTC-EUR");
  const first = analyze([market, btc]);
  const repeated = analyze([market, btc]);
  const decision = decisionFor(
    first,
    "3.2.0-inventory-scalper",
    "SOL-EUR"
  );

  assert.equal(
    decision.decision,
    "BUY",
    `${decision.reason} ${JSON.stringify(decision.indicators)}`
  );
  assert.match(decision.reason, /^INVENTORY_SCALPER_5M_PULLBACK_RECLAIM/);
  assert.ok(decision.indicators.rsi14 > decision.indicators.previousRsi14);
  assert.equal(decision.indicators.targetNetProfitPct, 0.5);
  assert.deepEqual(
    first.decisions.map(({ symbol, strategy_version, decision: action, reason }) =>
      [symbol, strategy_version, action, reason]
    ),
    repeated.decisions.map(({ symbol, strategy_version, decision: action, reason }) =>
      [symbol, strategy_version, action, reason]
    )
  );
});

test("Inventory Scalper fails closed for stale BTC regime data and stale 5m candles", () => {
  const market = createScalperMarketData("SOL-EUR");
  const staleBtc = createScalperMarketData("BTC-EUR", { staleHourly: true });
  const btcBlocked = decisionFor(
    analyze([market, staleBtc]),
    "3.2.0-inventory-scalper",
    "SOL-EUR"
  );
  assert.equal(btcBlocked.decision, "WAIT");
  assert.match(btcBlocked.reason, /BTC_REGIME_DATA_UNAVAILABLE/);

  const staleMarket = createScalperMarketData("SOL-EUR", { stale5m: true });
  const freshBtc = createScalperMarketData("BTC-EUR");
  const candleBlocked = decisionFor(
    analyze([staleMarket, freshBtc]),
    "3.2.0-inventory-scalper",
    "SOL-EUR"
  );
  assert.equal(candleBlocked.decision, "WAIT");
  assert.match(candleBlocked.reason, /INVENTORY_SCALPER_STALE_5M_CANDLES/);
});

test("XSMOM entries follow the same BTC and ETH daily EMA50 regime as Donchian", () => {
  const target = createMarketData("SOL-EUR", { daily: "up" });
  const bullish = [
    target,
    createMarketData("BTC-EUR", { daily: "up" }),
    createMarketData("ETH-EUR", { daily: "up" })
  ];
  const xsmom = PAPER_STRATEGIES[2].version;
  const donchian = PAPER_STRATEGIES[1].version;

  const open = decisionFor(analyze(bullish), xsmom, "SOL-EUR");
  assert.equal(open.decision, "BUY", open.reason);

  const bearishBtc = [target, createMarketData("BTC-EUR", { daily: "down" }), bullish[2]];
  const btcOff = decisionFor(analyze(bearishBtc), xsmom, "SOL-EUR");
  assert.equal(btcOff.decision, "HOLD");
  assert.match(btcOff.reason, /BTC_ETH_REGIME_OFF/);
  assert.equal(btcOff.indicators.regimeBullish, false);
  assert.equal(btcOff.indicators.btcAboveDailyEma50, false);
  assert.equal(btcOff.indicators.ethAboveDailyEma50, true);

  const bearishEth = [target, bullish[1], createMarketData("ETH-EUR", { daily: "down" })];
  assert.match(decisionFor(analyze(bearishEth), xsmom, "SOL-EUR").reason, /BTC_ETH_REGIME_OFF/);

  const sameRegime = decisionFor(analyze(bearishBtc), donchian, "SOL-EUR");
  assert.match(sameRegime.reason, /BTC_ETH_REGIME_OFF/);
});

test("XSMOM holds with the Donchian data-unavailable code when BTC or ETH is missing", () => {
  const xsmom = PAPER_STRATEGIES[2].version;
  const missing = decisionFor(
    analyze([createMarketData("SOL-EUR", { daily: "up" })]),
    xsmom,
    "SOL-EUR"
  );
  assert.equal(missing.decision, "HOLD");
  assert.match(missing.reason, /BTC_ETH_REGIME_DATA_UNAVAILABLE/);
  assert.equal(missing.indicators.regimeAvailable, false);

  const staleEth = createMarketData("ETH-EUR", { daily: "up", staleHourly: true });
  const withStale = decisionFor(
    analyze([
      createMarketData("SOL-EUR", { daily: "up" }),
      createMarketData("BTC-EUR", { daily: "up" }),
      staleEth
    ]),
    xsmom,
    "SOL-EUR"
  );
  assert.equal(withStale.decision, "HOLD");
  assert.match(withStale.reason, /BTC_ETH_REGIME_DATA_UNAVAILABLE/);
});

test("the XSMOM regime gate does not change exits of held positions", () => {
  const xsmom = PAPER_STRATEGIES[2].version;
  const rows = [
    createMarketData("SOL-EUR", { daily: "up" }),
    createMarketData("BTC-EUR", { daily: "down" }),
    createMarketData("ETH-EUR", { daily: "down" })
  ];
  const held = decisionFor(
    analyze(rows, { openPositions: [{ symbol: "SOL-EUR", strategy_version: xsmom }] }),
    xsmom,
    "SOL-EUR"
  );
  assert.equal(held.decision, "HOLD");
  assert.match(held.reason, /XSMOM_HYSTERESIS_HOLD/);
});

test("mean-reversion keeps managing held positions while new entries stay disabled", () => {
  const data = createMarketData("SOL-EUR");
  data.snapshot.captured_at = new Date(NOW.getTime() - 5_000);
  const held = decisionFor(
    analyze([data], {
      openPositions: [{ symbol: "SOL-EUR", strategy_version: PAPER_STRATEGIES[3].version }]
    }),
    PAPER_STRATEGIES[3].version,
    "SOL-EUR"
  );
  assert.equal(held.decision, "HOLD");
  assert.match(held.reason, /MEANREV_POSITION_HELD/);
});
