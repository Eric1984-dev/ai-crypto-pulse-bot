import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_PAPER_STRATEGY_VERSIONS,
  ALL_PAPER_STRATEGIES,
  analyzePaperStrategies,
  getPaperStrategyFamily,
  LEGACY_PAPER_STRATEGIES,
  MIN_DAILY_TURNOVER_EUR,
  PAPER_STRATEGIES,
  PAPER_STRATEGY_INTERVALS
} from "../src/services/paper-strategy-engine.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";

const NOW = new Date("2026-03-20T12:00:00.000Z");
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

test("the registry holds exactly the five active strategies in priority order", () => {
  assert.deepEqual(PAPER_STRATEGIES.map(({ version, family, priority, active }) =>
    [version, family, priority, active]), [
    ["3.3.0-crash-rebound", "crash-rebound", 5, true],
    ["3.4.0-deep-dip", "deep-dip", 6, true],
    ["3.5.1-trend-pullback", "trend-pullback", 7, true],
    ["3.6.0-squeeze-breakout", "squeeze-breakout", 8, true],
    ["4.0.0-ai-trader", "ai-trader", 9, true]
  ]);
  assert.deepEqual(ACTIVE_PAPER_STRATEGY_VERSIONS, PAPER_STRATEGIES.map(({ version }) => version));
  assert.deepEqual(PAPER_STRATEGY_INTERVALS, ["15m", "1h", "1d"]);
});

test("retired versions stay known by family so stored history still validates", () => {
  assert.deepEqual(LEGACY_PAPER_STRATEGIES.map(({ version }) => version).sort(), [
    "3.0.0-donchian-regime",
    "3.0.0-ema-4h",
    "3.0.0-xsmom-slow",
    "3.1.0-donchian-1h",
    "3.1.0-ema-1h",
    "3.1.0-meanrev-15m",
    "3.1.0-xsmom-daily",
    "3.1.1-xsmom-daily",
    "3.2.0-inventory-scalper",
    "3.5.0-trend-pullback"
  ]);
  assert.equal(ALL_PAPER_STRATEGIES.length, PAPER_STRATEGIES.length + LEGACY_PAPER_STRATEGIES.length);
  assert.equal(getPaperStrategyFamily("3.1.1-xsmom-daily"), "xsmom");
  assert.equal(getPaperStrategyFamily("3.5.0-trend-pullback"), "trend-pullback");
  assert.equal(getPaperStrategyFamily("9.9.9-unknown"), null);
});

test("a held position of a retired version gets no strategy decision", () => {
  const result = analyze([createMarketData("SOL-EUR")], {
    openPositions: [{
      symbol: "SOL-EUR",
      strategy_version: "3.1.0-meanrev-15m",
      created_at: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(),
      entry_price: 100
    }]
  });
  assert.deepEqual(result.strategyErrors, []);
  assert.equal(decisionFor(result, "3.1.0-meanrev-15m", "SOL-EUR"), undefined);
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
