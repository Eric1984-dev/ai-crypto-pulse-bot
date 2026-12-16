import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzePaperStrategies,
  measureSqueezeBreakout,
  SQUEEZE_BREAKOUT_RULES,
  SQUEEZE_BREAKOUT_STRATEGY_VERSION
} from "../src/services/paper-strategy-engine.mjs";
import { buildSqueezeBreakoutWatch } from "../src/services/strategy-watch.mjs";
import { assessPositionExit } from "../src/services/position-exit-policy.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";

const NOW = new Date("2026-12-05T00:10:00.000Z");
const HOUR = CANDLE_INTERVAL_MS["1h"];
const DAY = CANDLE_INTERVAL_MS["1d"];
const SQ = SQUEEZE_BREAKOUT_STRATEGY_VERSION;

// A quiet Bitcoin: 1% daily candles around 100, so every seven-day range is about 1%.
const flatDay = () => ({ open: 100, high: 100.5, low: 99.5, close: 100 });
const risingDay = (close) => ({ open: 100, high: close * 1.002, low: 99.5, close });

function dailySeries(symbol, days) {
  const newestStart = Math.floor(NOW.getTime() / DAY) * DAY - DAY;
  return days.map((day, index) => ({
    symbol,
    interval: "1d",
    ...day,
    volume: 5000,
    timestamp: new Date(newestStart - (days.length - 1 - index) * DAY)
  }));
}

function hourlySeries(symbol, volume) {
  const newestStart = Math.floor(NOW.getTime() / HOUR) * HOUR - HOUR;
  return Array.from({ length: 60 }, (_, index) => ({
    symbol,
    interval: "1h",
    open: 100,
    high: 100.1,
    low: 99.9,
    close: 100,
    volume,
    timestamp: new Date(newestStart - (59 - index) * HOUR)
  }));
}

function marketRow(symbol, days, { volume = 100, spread = 0.001, now = NOW } = {}) {
  return {
    market: { symbol, enabled: true, priority: 1 },
    candles: [...hourlySeries(symbol, volume), ...dailySeries(symbol, days)],
    snapshot: {
      symbol,
      price: 100,
      volume: 100000,
      bid: 100 * (1 - spread / 2),
      ask: 100 * (1 + spread / 2),
      captured_at: new Date(now.getTime() - 30_000)
    }
  };
}

const quietDays = (count = 60) => Array.from({ length: count }, flatDay);
// Event on the newest closed day: a close above the previous five-day high after a quiet week.
const eventDays = () => [...quietDays(59), risingDay(102)];

const ALTS = [
  ["AAA-EUR", 500], ["BBB-EUR", 400], ["CCC-EUR", 300], ["DDD-EUR", 250], ["EEE-EUR", 200], ["FFF-EUR", 150]
];

function analyze(rows, { openPositions = [], now = NOW } = {}) {
  return analyzePaperStrategies({
    markets: rows.map(({ market }) => market),
    candlesBySymbol: new Map(rows.map(({ market, candles }) => [market.symbol, candles])),
    snapshotsBySymbol: new Map(rows.map(({ market, snapshot }) => [market.symbol, snapshot])),
    openPositions,
    activeStrategyVersions: [SQ],
    now
  });
}

const decisionFor = (result, symbol) => result.decisions.find((decision) =>
  decision.strategy_version === SQ && decision.symbol === symbol);
const universe = (btcDays) => [
  marketRow("BTC-EUR", btcDays, { volume: 1000 }),
  ...ALTS.map(([symbol, volume]) => marketRow(symbol, quietDays(), { volume }))
];

test("a quiet week followed by a close above the five-day high is a breakout event", () => {
  const result = analyze(universe(eventDays()));
  assert.deepEqual(result.strategyErrors, []);
  const reference = decisionFor(result, "BTC-EUR");
  assert.equal(reference.indicators.eventToday, true);
  assert.equal(reference.indicators.windowOpen, true);
  assert.equal(reference.indicators.daysSinceEvent, 0);
  assert.ok(reference.indicators.btcRangePct <= SQUEEZE_BREAKOUT_RULES.maxRangePct);
});

test("the five most liquid markets are bought, ranked by 24-hour turnover", () => {
  const result = analyze(universe(eventDays()));
  const buys = result.decisions.filter(({ decision }) => decision === "BUY");
  // BTC-EUR has the highest turnover, then AAA..DDD; EEE and FFF are outside the top five.
  assert.deepEqual(buys.map(({ symbol }) => symbol).sort(),
    ["AAA-EUR", "BBB-EUR", "BTC-EUR", "CCC-EUR", "DDD-EUR"]);
  assert.equal(decisionFor(result, "BTC-EUR").indicators.rank, 1);
  assert.equal(decisionFor(result, "AAA-EUR").indicators.rank, 2);
  assert.equal(decisionFor(result, "EEE-EUR"), undefined, "markets outside the top five are not recorded");
  assert.ok(buys.every(({ reason, confidence }) =>
    reason.startsWith("SQUEEZE_BREAKOUT_TRIGGERED") && confidence === 100));
});

test("a market with a wide spread is left out of the top five", () => {
  const rows = universe(eventDays());
  rows[1] = marketRow("AAA-EUR", quietDays(), { volume: 500, spread: 0.01 });
  const result = analyze(rows);
  assert.equal(decisionFor(result, "AAA-EUR"), undefined);
  assert.equal(decisionFor(result, "EEE-EUR").decision, "BUY", "the next market moves up");
});

test("a quiet Bitcoin without a breakout only watches", () => {
  const result = analyze(universe(quietDays()));
  const reference = decisionFor(result, "BTC-EUR");
  assert.equal(reference.decision, "HOLD");
  assert.match(reference.reason, /^SQUEEZE_BREAKOUT_SQUEEZE_ACTIVE:/);
  assert.equal(reference.indicators.squeezeActive, true);
  assert.equal(reference.indicators.eventToday, false);
  assert.ok(result.decisions.every(({ decision }) => decision !== "BUY"));
  assert.equal(result.decisions.filter(({ strategy_version: version }) => version === SQ).length, 1,
    "only the Bitcoin reference row is recorded on a normal day");
});

test("a wide Bitcoin range is not a squeeze", () => {
  const wide = quietDays();
  wide[55] = { open: 100, high: 112, low: 99.5, close: 100 };
  wide[59] = risingDay(113);
  const result = analyze(universe(wide));
  const reference = decisionFor(result, "BTC-EUR");
  assert.match(reference.reason, /^SQUEEZE_BREAKOUT_NO_SIGNAL:/);
  assert.equal(reference.indicators.squeezeActive, false);
  assert.ok(result.decisions.every(({ decision }) => decision !== "BUY"));
});

test("events are at least seven days apart", () => {
  // Event three days ago, another close above the five-day high today: not a new event.
  const days = [...quietDays(56), risingDay(102), risingDay(102), risingDay(102), risingDay(103)];
  const measure = measureSqueezeBreakout(
    universe(days)[0].market && {
      candles: new Map([["1d", { candles: normalized(days) }]])
    },
    NOW
  );
  assert.equal(measure.available, true);
  assert.equal(measure.eventToday, false);
  assert.equal(measure.daysSinceEvent, 3);
  assert.equal(measure.squeezeActive, true);
});

function normalized(days) {
  return dailySeries("BTC-EUR", days).map((row) => ({
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    volume: row.volume,
    timestamp: row.timestamp.toISOString()
  }));
}

test("buys are only made within an hour of the daily close", () => {
  const later = new Date(NOW.getTime() + 2 * HOUR);
  const rows = [
    marketRow("BTC-EUR", eventDays(), { volume: 1000, now: later }),
    ...ALTS.map(([symbol, volume]) => marketRow(symbol, quietDays(), { volume, now: later }))
  ];
  // Shift the hourly series so they stay fresh at the later time.
  const shifted = rows.map((row) => ({
    ...row,
    candles: row.candles.map((candle) => candle.interval === "1h"
      ? { ...candle, timestamp: new Date(candle.timestamp.getTime() + 2 * HOUR) }
      : candle)
  }));
  const result = analyze(shifted, { now: later });
  const reference = decisionFor(result, "BTC-EUR");
  assert.match(reference.reason, /^SQUEEZE_BREAKOUT_WINDOW_CLOSED:/);
  assert.ok(result.decisions.every(({ decision }) => decision !== "BUY"));
});

test("without fresh Bitcoin daily candles nothing is bought", () => {
  const stale = eventDays().slice(0, -1);
  const rows = universe(stale);
  const result = analyze(rows);
  assert.ok(result.decisions.every(({ decision }) => decision !== "BUY"));
  assert.equal(measureSqueezeBreakout(null, NOW).available, false);
});

test("a held position is closed by the ten-day time stop only", () => {
  const rows = universe(quietDays());
  const held = (hours) => [{
    symbol: "AAA-EUR",
    strategy_version: SQ,
    created_at: new Date(NOW.getTime() - hours * HOUR).toISOString(),
    entry_price: 100
  }];
  const fresh = decisionFor(analyze(rows, { openPositions: held(100) }), "AAA-EUR");
  assert.equal(fresh.decision, "HOLD");
  assert.match(fresh.reason, /^SQUEEZE_BREAKOUT_POSITION_HELD:/);
  const expired = decisionFor(analyze(rows, { openPositions: held(241) }), "AAA-EUR");
  assert.equal(expired.decision, "SELL");
  assert.match(expired.reason, /^SQUEEZE_BREAKOUT_TIME_STOP:/);
});

test("the exit policy stops a Squeeze Breakout position at a 6% loss", () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000001",
    symbol: "AAA-EUR",
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    current_price: "100",
    high_water_price: "100",
    trailing_stop_price: null,
    created_at: new Date(NOW.getTime() - 3 * HOUR).toISOString(),
    last_exit_checked_at: new Date(NOW.getTime() - 3 * 60_000).toISOString(),
    strategy_version: SQ
  };
  const minute = (low) => [{
    timestamp: new Date(NOW.getTime() - 60_000).toISOString(),
    open: "100", high: "100", low, close: "100", volume: "1"
  }];
  assert.equal(assessPositionExit(position, "100", minute("95"), NOW).shouldExit, false);
  const stopped = assessPositionExit(position, "93", minute("93.5"), NOW);
  assert.equal(stopped.shouldExit, true);
  assert.equal(stopped.exitReason, "MAX_POSITION_LOSS_EXIT");
});

test("the watch reports the Bitcoin range, the event state and the candidates", () => {
  const createdAt = NOW.toISOString();
  const row = (symbol, indicators, reason, decision) => ({
    symbol, decision, strategy_version: SQ, created_at: createdAt,
    reason: `${reason}: CryptoPulse Squeeze Breakout 1d (${SQ}).`, indicators
  });
  const base = { regimeAvailable: true, btcRangePct: 4.2, btcClose: 102, btcPriorHigh: 100.5,
    squeezeActive: true, eventToday: false, windowOpen: false, daysSinceEvent: 9 };
  const calm = buildSqueezeBreakoutWatch([row("BTC-EUR", base, "SQUEEZE_BREAKOUT_SQUEEZE_ACTIVE", "HOLD")],
    NOW.getTime());
  assert.equal(calm.status, "CLOSE");
  assert.equal(calm.btc.rangePct, 4.2);
  assert.equal(calm.btc.daysSinceEvent, 9);
  assert.equal(calm.maxRangePct, 6);

  const fired = buildSqueezeBreakoutWatch([
    row("BTC-EUR", { ...base, eventToday: true, windowOpen: true, daysSinceEvent: 0, rank: 1, turnover24hEur: 5e6 },
      "SQUEEZE_BREAKOUT_TRIGGERED", "BUY"),
    row("ETH-EUR", { ...base, eventToday: true, windowOpen: true, rank: 2, turnover24hEur: 3e6 },
      "SQUEEZE_BREAKOUT_TRIGGERED", "BUY")
  ], NOW.getTime());
  assert.equal(fired.status, "BUYING");
  assert.deepEqual(fired.candidates.map(({ symbol }) => symbol), ["BTC-EUR", "ETH-EUR"]);

  const plain = buildSqueezeBreakoutWatch([row("BTC-EUR",
    { ...base, squeezeActive: false, btcRangePct: 12 }, "SQUEEZE_BREAKOUT_NO_SIGNAL", "HOLD")], NOW.getTime());
  assert.equal(plain.status, "WAITING");

  const stale = buildSqueezeBreakoutWatch([row("BTC-EUR", base, "SQUEEZE_BREAKOUT_NO_SIGNAL", "HOLD")],
    NOW.getTime() + 60 * 60_000);
  assert.equal(stale.status, "UNAVAILABLE");
  assert.equal(buildSqueezeBreakoutWatch([], NOW.getTime()).status, "UNAVAILABLE");
});
