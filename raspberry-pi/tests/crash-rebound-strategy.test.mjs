import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_PAPER_STRATEGY_VERSIONS,
  analyzePaperStrategies,
  CRASH_REBOUND_RULES,
  CRASH_REBOUND_STRATEGY_VERSION,
  detectCrashReboundEpisode
} from "../src/services/paper-strategy-engine.mjs";
import { assessPositionExit } from "../src/services/position-exit-policy.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";

const NOW = new Date("2026-12-05T03:10:00.000Z");
const HOUR = CANDLE_INTERVAL_MS["1h"];
const CR = CRASH_REBOUND_STRATEGY_VERSION;

// 100 flat hours, a 24% crash over six hours, then the given final bar(s).
const CRASH_PATH = [...Array(100).fill(100), 96, 92, 88, 84, 80, 76];

function hourlyCandles(symbol, closes, { stale = false } = {}) {
  const newestStart = Math.floor(NOW.getTime() / HOUR) * HOUR - HOUR - (stale ? 3 * HOUR : 0);
  return closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1];
    return {
      symbol,
      interval: "1h",
      open,
      high: Math.max(open, close) * 1.002,
      low: Math.min(open, close) * 0.998,
      close,
      volume: 100,
      timestamp: new Date(newestStart - (closes.length - 1 - index) * HOUR)
    };
  });
}

function normalized(candles) {
  return candles.map((candle) => ({ ...candle, timestamp: candle.timestamp.toISOString() }));
}

function marketRow(symbol, closes) {
  const day = CANDLE_INTERVAL_MS["1d"];
  const newestDay = Math.floor(NOW.getTime() / day) * day - day;
  const daily = Array.from({ length: 60 }, (_, index) => ({
    symbol,
    interval: "1d",
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 5000,
    timestamp: new Date(newestDay - (59 - index) * day)
  }));
  return {
    market: { symbol, enabled: true, priority: 1 },
    candles: [...hourlyCandles(symbol, closes), ...daily],
    snapshot: {
      symbol,
      price: closes.at(-1),
      volume: 100000,
      bid: closes.at(-1) * 0.9995,
      ask: closes.at(-1) * 1.0005,
      captured_at: new Date(NOW.getTime() - 30_000)
    }
  };
}

function analyze(rows, openPositions = []) {
  return analyzePaperStrategies({
    markets: rows.map(({ market }) => market),
    candlesBySymbol: new Map(rows.map(({ market, candles }) => [market.symbol, candles])),
    snapshotsBySymbol: new Map(rows.map(({ market, snapshot }) => [market.symbol, snapshot])),
    openPositions,
    now: NOW
  });
}

function crDecision(result, symbol) {
  return result.decisions.find((decision) =>
    decision.strategy_version === CR && decision.symbol === symbol);
}

// Lowest bar low in CRASH_PATH is 76 * 0.998; a final bar at low * (1 + r) gives rebound r.
const EPISODE_LOW = 76 * 0.998;
function reboundPath(reboundPct) {
  return [...CRASH_PATH, Number((EPISODE_LOW * (1 + reboundPct / 100)).toFixed(4))];
}

test("Crash Rebound fires once on the first green hourly close 3% above a 20%+ crash low", () => {
  const triggered = detectCrashReboundEpisode(normalized(hourlyCandles("BTC-EUR", [...CRASH_PATH, 78.5])), NOW);
  assert.equal(triggered.available, true);
  assert.equal(triggered.triggered, true);
  assert.ok(triggered.drawdownPct < -20);
  assert.equal(triggered.episodeLow, EPISODE_LOW);

  const red = detectCrashReboundEpisode(normalized(hourlyCandles("BTC-EUR", [...CRASH_PATH, 75])), NOW);
  assert.equal(red.triggered, false);
  assert.equal(red.armed, true);
  assert.ok(Math.abs(red.btcTriggerPrice - red.btcHigh72h * 0.8) < 1e-9);
  assert.equal(red.btcClose, 75);
  assert.ok(Math.abs(red.bounceTargetPrice - red.episodeLow * 1.03) < 1e-9);
  assert.ok(Date.parse(red.armedUntil) > NOW.getTime(), "a bounce is still awaited");
  assert.equal(triggered.bounceTargetPrice, null, "no bounce is awaited after the trigger");

  const later = detectCrashReboundEpisode(normalized(hourlyCandles("BTC-EUR", [...CRASH_PATH, 78.5, 79])), NOW);
  assert.equal(later.triggered, false, "the signal belongs to the trigger bar only");

  const shallow = [...Array(100).fill(100), 97, 94, 91, 88, 85, 88];
  assert.equal(detectCrashReboundEpisode(normalized(hourlyCandles("BTC-EUR", shallow)), NOW).triggered, false);

  const stale = detectCrashReboundEpisode(
    normalized(hourlyCandles("BTC-EUR", [...CRASH_PATH, 78.5], { stale: true })), NOW);
  assert.deepEqual([stale.available, stale.reason], [false, "CRASH_REBOUND_STALE_BTC_CANDLES"]);

  const short = detectCrashReboundEpisode(normalized(hourlyCandles("BTC-EUR", [100, 90, 80])), NOW);
  assert.deepEqual([short.available, short.reason], [false, "CRASH_REBOUND_BTC_DATA_UNAVAILABLE"]);

  const late = detectCrashReboundEpisode(
    normalized(hourlyCandles("BTC-EUR", [...CRASH_PATH, 78.5])),
    new Date(NOW.getTime() + 2 * HOUR)
  );
  assert.equal(late.available, false, "a stale trigger bar is never acted on");
});

test("Crash Rebound buys the five strongest rebounders of its liquid basket only", () => {
  const rows = [
    marketRow("BTC-EUR", reboundPath(3.5)),
    marketRow("ETH-EUR", reboundPath(10)),
    marketRow("SOL-EUR", reboundPath(8)),
    marketRow("XRP-EUR", reboundPath(6)),
    marketRow("ADA-EUR", reboundPath(5)),
    marketRow("LINK-EUR", reboundPath(4.5)),
    marketRow("DOGE-EUR", reboundPath(2)),
    marketRow("PEPE-EUR", reboundPath(30))
  ];
  const result = analyze(rows);
  assert.deepEqual(result.strategyErrors, []);
  for (const symbol of ["ETH-EUR", "SOL-EUR", "XRP-EUR", "ADA-EUR", "LINK-EUR"]) {
    const decision = crDecision(result, symbol);
    assert.equal(decision.decision, "BUY", symbol);
    assert.match(decision.reason, /^CRASH_REBOUND_TRIGGERED:/);
    assert.equal(decision.confidence, 100);
  }
  assert.equal(crDecision(result, "ETH-EUR").indicators.rank, 1);
  assert.equal(crDecision(result, "BTC-EUR").decision, "HOLD");
  assert.match(crDecision(result, "BTC-EUR").reason, /^CRASH_REBOUND_NOT_IN_BASKET:/);
  assert.match(crDecision(result, "DOGE-EUR").reason, /^CRASH_REBOUND_NOT_IN_BASKET:/);
  assert.equal(crDecision(result, "PEPE-EUR"), undefined, "markets outside the basket get no decision rows");
  assert.equal(CRASH_REBOUND_RULES.basketSize, 5);
});

test("Crash Rebound does not start a second episode while one of its positions is open", () => {
  const rows = [marketRow("BTC-EUR", reboundPath(3.5)), marketRow("ETH-EUR", reboundPath(10))];
  const result = analyze(rows, [{
    symbol: "SOL-EUR",
    strategy_version: CR,
    created_at: new Date(NOW.getTime() - 3 * HOUR).toISOString(),
    entry_price: 50
  }]);
  assert.match(crDecision(result, "ETH-EUR").reason, /^CRASH_REBOUND_EPISODE_ACTIVE:/);
});

test("Crash Rebound sells on a 12% trailing stop or after 72 hours and holds otherwise", () => {
  const flat = Array(150).fill(100);
  const trailing = [...Array(144).fill(100), 100, 110, 112, 100, 98, 97];
  const rows = [
    marketRow("BTC-EUR", flat),
    marketRow("ETH-EUR", trailing),
    marketRow("SOL-EUR", flat),
    marketRow("XRP-EUR", flat)
  ];
  const position = (symbol, hoursAgo) => ({
    symbol,
    strategy_version: CR,
    created_at: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
    entry_price: 100
  });
  const result = analyze(rows, [position("ETH-EUR", 5.5), position("SOL-EUR", 73), position("XRP-EUR", 2)]);
  const eth = crDecision(result, "ETH-EUR");
  assert.equal(eth.decision, "SELL");
  assert.match(eth.reason, /^CRASH_REBOUND_TRAILING_STOP:/);
  assert.ok(eth.indicators.highWaterPrice > 112);
  assert.match(crDecision(result, "SOL-EUR").reason, /^CRASH_REBOUND_TIME_STOP:/);
  assert.equal(crDecision(result, "SOL-EUR").decision, "SELL");
  assert.equal(crDecision(result, "XRP-EUR").decision, "HOLD");
  assert.match(crDecision(result, "XRP-EUR").reason, /^CRASH_REBOUND_POSITION_HELD:/);
  assert.match(crDecision(result, "BTC-EUR").reason, /^CRASH_REBOUND_NO_TRIGGER:/);
});

test("Crash Rebound positions use a 10% hard stop without ATR or partial profit taking", () => {
  const position = {
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    high_water_price: "100",
    trailing_stop_price: null,
    current_price: "100",
    strategy_version: CR,
    last_exit_checked_at: new Date(NOW.getTime() - 2 * 60_000),
    created_at: new Date(NOW.getTime() - HOUR)
  };
  const minute = (low, high = "104") => [{
    open: "100", high, low, close: "100", timestamp: new Date(NOW.getTime() - 60_000)
  }];
  const quiet = assessPositionExit(position, "103", minute("92"), [], NOW);
  assert.equal(quiet.shouldExit, false, "an 8% dip stays inside the wide crash stop");
  assert.equal(quiet.shouldTakePartialProfit, false, "no forced half sale at +1%");
  assert.equal(quiet.atr, null);
  assert.equal(quiet.highWaterPrice, "104.000000000000");

  const stopped = assessPositionExit(position, "95", minute("89.9"), [], NOW);
  assert.equal(stopped.shouldExit, true);
  assert.equal(stopped.exitReason, "MAX_POSITION_LOSS_EXIT");
  assert.equal(stopped.triggerSource, "1M_CANDLE");
  assert.ok(Number(stopped.exitPrice) > 90 && Number(stopped.exitPrice) < 90.4);
});

test("Crash Rebound, Deep Dip and Trend Pullback are the only active strategies; inactive strategies only manage held positions", () => {
  assert.deepEqual(ACTIVE_PAPER_STRATEGY_VERSIONS, [CR, "3.4.0-deep-dip", "3.5.0-trend-pullback"]);
  const flat = Array(150).fill(100);
  const rows = [marketRow("BTC-EUR", flat), marketRow("ETH-EUR", flat), marketRow("PEPE-EUR", flat)];
  const result = analyze(rows, [{
    symbol: "ETH-EUR",
    strategy_version: "3.1.0-ema-1h",
    created_at: new Date(NOW.getTime() - 3 * HOUR).toISOString(),
    entry_price: 100
  }]);
  assert.deepEqual(result.strategyErrors, []);
  // Trend Pullback always records its BTC-EUR regime reference row; it never trades from it.
  const nonCrashRebound = result.decisions.filter(({ strategy_version: version, symbol }) => version !== CR
    && !(version === "3.5.0-trend-pullback" && symbol === "BTC-EUR"));
  assert.deepEqual(
    nonCrashRebound.map(({ strategy_version: version, symbol }) => `${version}:${symbol}`),
    ["3.1.0-ema-1h:ETH-EUR"],
    "an inactive strategy only evaluates the position it still holds"
  );
  assert.notEqual(nonCrashRebound[0].decision, "BUY");
  assert.ok(result.decisions.every(({ decision }) => decision !== "BUY"));
});
