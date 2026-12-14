import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_PAPER_STRATEGY_VERSIONS,
  analyzePaperStrategies,
  DEEP_DIP_RULES,
  DEEP_DIP_STRATEGY_VERSION,
  measureDeepDip,
  PAPER_STRATEGIES
} from "../src/services/paper-strategy-engine.mjs";
import { assessPositionExit } from "../src/services/position-exit-policy.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";

const NOW = new Date("2026-12-05T03:10:00.000Z");
const HOUR = CANDLE_INTERVAL_MS["1h"];
const DAY = CANDLE_INTERVAL_MS["1d"];
const DD = DEEP_DIP_STRATEGY_VERSION;

// 140 flat quarter-hours at 100, then a slide to the given final close over ten bars.
function dipPath(finalClose, flat = 100) {
  const slide = Array.from({ length: 10 }, (_, index) =>
    Number((flat + (finalClose - flat) * (index + 1) / 10).toFixed(6)));
  return [...Array(140).fill(flat), ...slide];
}

function series(symbol, interval, closes, { volume = 30, staleBars = 0 } = {}) {
  const step = CANDLE_INTERVAL_MS[interval];
  const newestStart = Math.floor(NOW.getTime() / step) * step - step - staleBars * step;
  return closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1];
    return {
      symbol,
      interval,
      open,
      high: Math.max(open, close) * 1.001,
      low: Math.min(open, close) * 0.999,
      close,
      volume,
      timestamp: new Date(newestStart - (closes.length - 1 - index) * step)
    };
  });
}

function marketRow(symbol, quarterCloses, { volume = 30, spread = 0.001, staleBars = 0 } = {}) {
  const daily = Array.from({ length: 60 }, (_, index) => ({
    symbol,
    interval: "1d",
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 5000,
    timestamp: new Date(Math.floor(NOW.getTime() / DAY) * DAY - DAY - (59 - index) * DAY)
  }));
  const price = quarterCloses.at(-1);
  return {
    market: { symbol, enabled: true, priority: 1 },
    candles: [
      ...series(symbol, "15m", quarterCloses, { volume, staleBars }),
      ...series(symbol, "1h", Array(150).fill(price)),
      ...daily
    ],
    snapshot: {
      symbol,
      price,
      volume: 100000,
      bid: price * (1 - spread / 2),
      ask: price * (1 + spread / 2),
      captured_at: new Date(NOW.getTime() - 30_000)
    }
  };
}

function analyze(rows, openPositions = [], activeStrategyVersions = undefined) {
  return analyzePaperStrategies({
    markets: rows.map(({ market }) => market),
    candlesBySymbol: new Map(rows.map(({ market, candles }) => [market.symbol, candles])),
    snapshotsBySymbol: new Map(rows.map(({ market, snapshot }) => [market.symbol, snapshot])),
    openPositions,
    ...(activeStrategyVersions ? { activeStrategyVersions } : {}),
    now: NOW
  });
}

function ddDecision(result, symbol) {
  return result.decisions.find((decision) =>
    decision.strategy_version === DD && decision.symbol === symbol);
}

function iso(candles) {
  return candles.map((candle) => ({ ...candle, timestamp: candle.timestamp.toISOString() }));
}

test("Deep Dip is registered as an active strategy next to Crash Rebound", () => {
  assert.ok(ACTIVE_PAPER_STRATEGY_VERSIONS.includes(DD));
  assert.ok(ACTIVE_PAPER_STRATEGY_VERSIONS.includes("3.3.0-crash-rebound"));
  assert.equal(PAPER_STRATEGIES.find(({ version }) => version === DD).family, "deep-dip");
  assert.deepEqual(
    [DEEP_DIP_RULES.dropLookbackCandles, DEEP_DIP_RULES.dropTriggerPct,
      DEEP_DIP_RULES.maxSimultaneousTriggers, DEEP_DIP_RULES.targetPct,
      DEEP_DIP_RULES.hardStopPct, DEEP_DIP_RULES.maxHoldHours, DEEP_DIP_RULES.maxOpenPositions],
    [48, 18, 4, 6, 15, 48, 4]
  );
});

test("measureDeepDip compares the latest close with the close twelve hours earlier", () => {
  const measure = measureDeepDip(iso(series("SOL-EUR", "15m", dipPath(80))), NOW);
  assert.ok(Math.abs(measure.dropPct - 20) < 1e-9);
  assert.equal(measure.referenceClose, 100);
  assert.equal(measure.latestClose, 80);
  assert.ok(Math.abs(measure.triggerPrice - 82) < 1e-9);
  // Turnover uses the 96 candles before the latest one, never the latest candle itself.
  const expected = series("SOL-EUR", "15m", dipPath(80)).slice(-97, -1)
    .reduce((sum, { close, volume }) => sum + close * volume, 0);
  assert.ok(Math.abs(measure.turnover24hEur - expected) < 1e-6);

  assert.equal(measureDeepDip(iso(series("SOL-EUR", "15m", dipPath(80).slice(-60))), NOW), null,
    "fewer than 97 contiguous candles is not enough history");
  assert.equal(measureDeepDip(iso(series("SOL-EUR", "15m", dipPath(80), { staleBars: 3 })), NOW), null,
    "stale 15-minute candles produce no measurement");
});

test("Deep Dip buys an 18% twelve-hour drop and ranks the deepest drop first", () => {
  const result = analyze([
    marketRow("SOL-EUR", dipPath(81)),
    marketRow("ADA-EUR", dipPath(76)),
    marketRow("XRP-EUR", dipPath(86)),
    marketRow("LTC-EUR", dipPath(95))
  ]);
  assert.deepEqual(result.strategyErrors, []);
  const ada = ddDecision(result, "ADA-EUR");
  const sol = ddDecision(result, "SOL-EUR");
  assert.equal(ada.decision, "BUY");
  assert.equal(ada.confidence, 100);
  assert.match(ada.reason, /^DEEP_DIP_TRIGGERED:/);
  assert.equal(ada.indicators.rank, 1);
  assert.equal(sol.decision, "BUY");
  assert.equal(sol.indicators.rank, 2);
  assert.equal(sol.indicators.simultaneousTriggers, 2);
  assert.equal(sol.indicators.targetPct, 6);
  assert.equal(sol.indicators.hardStopPct, 15);

  const xrp = ddDecision(result, "XRP-EUR");
  assert.equal(xrp.decision, "HOLD");
  assert.match(xrp.reason, /^DEEP_DIP_WATCHING:/);
  assert.equal(xrp.indicators.rank, null);
  assert.equal(ddDecision(result, "LTC-EUR"), undefined, "quiet markets record no Deep Dip decision");
});

test("Deep Dip stands aside when more than four liquid markets trigger together", () => {
  const symbols = ["AAA-EUR", "BBB-EUR", "CCC-EUR", "DDD-EUR", "EEE-EUR"];
  const crash = analyze(symbols.map((symbol) => marketRow(symbol, dipPath(78))));
  for (const symbol of symbols) {
    const decision = ddDecision(crash, symbol);
    assert.equal(decision.decision, "HOLD");
    assert.match(decision.reason, /^DEEP_DIP_MARKET_WIDE_CRASH:/);
    assert.equal(decision.indicators.simultaneousTriggers, 5);
  }
  const four = analyze(symbols.slice(0, 4).map((symbol) => marketRow(symbol, dipPath(78))));
  assert.ok(symbols.slice(0, 4).every((symbol) => ddDecision(four, symbol).decision === "BUY"));
});

test("Deep Dip skips thin, wide and ineligible markets", () => {
  const result = analyze([
    marketRow("THIN-EUR", dipPath(78), { volume: 10 }),
    marketRow("WIDE-EUR", dipPath(78), { spread: 0.005 }),
    marketRow("USDC-EUR", dipPath(78))
  ]);
  assert.equal(ddDecision(result, "THIN-EUR"), undefined, "turnover below 200k EUR is outside the universe");
  assert.equal(ddDecision(result, "USDC-EUR"), undefined, "stablecoins are never evaluated");
  const wide = ddDecision(result, "WIDE-EUR");
  assert.equal(wide.decision, "WAIT");
  assert.match(wide.reason, /^DEEP_DIP_WIDE_SPREAD:/);
  assert.ok(wide.indicators.spreadPercent > 0.25);
});

test("Deep Dip opens no positions while inactive", () => {
  const result = analyze([marketRow("SOL-EUR", dipPath(78))], [], ["3.3.0-crash-rebound"]);
  assert.equal(ddDecision(result, "SOL-EUR"), undefined);
});

test("Deep Dip sells at a closed 15-minute close 6% above entry or after 48 hours", () => {
  const entryAt = (hoursAgo) => new Date(NOW.getTime() - hoursAgo * HOUR).toISOString();
  // SOL recovered from 80 to 86 after an entry at 80: +7.5% → target (84.8).
  const recovered = [...Array(140).fill(80), ...Array.from({ length: 10 }, (_, i) => 80 + (i + 1) * 0.6)];
  // XRP entered at 80; the 90 closes happened before the entry → no target.
  const earlyPeak = [...Array(140).fill(80), 90, 90, 90, 90, 82, 82, 82, 82, 82, 82];
  const result = analyze([
    marketRow("SOL-EUR", recovered),
    marketRow("XRP-EUR", earlyPeak),
    marketRow("ADA-EUR", Array(150).fill(81)),
    marketRow("DOT-EUR", Array(150).fill(81), { staleBars: 3 })
  ], [
    { symbol: "SOL-EUR", strategy_version: DD, created_at: entryAt(3), entry_price: 80 },
    { symbol: "XRP-EUR", strategy_version: DD, created_at: entryAt(1.4), entry_price: 80 },
    { symbol: "ADA-EUR", strategy_version: DD, created_at: entryAt(48.1), entry_price: 80 },
    { symbol: "DOT-EUR", strategy_version: DD, created_at: entryAt(5), entry_price: 80 }
  ]);
  const sol = ddDecision(result, "SOL-EUR");
  assert.equal(sol.decision, "SELL");
  assert.match(sol.reason, /^DEEP_DIP_TARGET_REACHED:/);
  assert.ok(Math.abs(sol.indicators.targetPrice - 84.8) < 1e-9);

  const xrp = ddDecision(result, "XRP-EUR");
  assert.equal(xrp.decision, "HOLD", "closes before the entry do not count toward the target");
  assert.match(xrp.reason, /^DEEP_DIP_POSITION_HELD:/);

  const ada = ddDecision(result, "ADA-EUR");
  assert.equal(ada.decision, "SELL");
  assert.match(ada.reason, /^DEEP_DIP_TIME_STOP:/);

  const dot = ddDecision(result, "DOT-EUR");
  assert.equal(dot.decision, "HOLD");
  assert.match(dot.reason, /^DEEP_DIP_STALE_15M_CANDLES:/);
});

test("Deep Dip positions use a 15% hard stop in the exit policy", () => {
  const position = {
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    high_water_price: "100",
    trailing_stop_price: null,
    current_price: "100",
    strategy_version: DD,
    last_exit_checked_at: new Date(NOW.getTime() - 2 * 60_000),
    created_at: new Date(NOW.getTime() - HOUR)
  };
  const minute = (low) => [{
    open: "100", high: "101", low, close: "100", timestamp: new Date(NOW.getTime() - 60_000)
  }];
  const inside = assessPositionExit(position, "95", minute("88"), [], NOW);
  assert.equal(inside.shouldExit, false, "a 12% dip stays inside the 15% Deep Dip stop");
  assert.equal(inside.shouldTakePartialProfit, false);

  const stopped = assessPositionExit(position, "90", minute("84.5"), [], NOW);
  assert.equal(stopped.shouldExit, true);
  assert.equal(stopped.exitReason, "MAX_POSITION_LOSS_EXIT");
  assert.ok(Number(stopped.exitPrice) > 85 && Number(stopped.exitPrice) < 85.4);
});

test("Deep Dip records the deepest liquid drop even when no coin is close", () => {
  const result = analyze([
    marketRow("LTC-EUR", dipPath(95)),
    marketRow("XLM-EUR", dipPath(97)),
    marketRow("THIN-EUR", dipPath(90), { volume: 10 })
  ]);
  const ltc = ddDecision(result, "LTC-EUR");
  assert.equal(ltc.decision, "HOLD");
  assert.match(ltc.reason, /^DEEP_DIP_NOT_CLOSE:/);
  assert.ok(Math.abs(ltc.indicators.dropPct - 5) < 1e-9);
  assert.equal(ltc.indicators.dropTriggerPct, 18);
  assert.equal(ltc.indicators.watchDropPct, 12);
  assert.equal(ltc.indicators.watchingCount, 0);
  assert.equal(ddDecision(result, "XLM-EUR"), undefined, "only the deepest drop is recorded");
  assert.equal(ddDecision(result, "THIN-EUR"), undefined, "thin markets are never the reference");
});
