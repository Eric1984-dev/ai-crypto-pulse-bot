import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_PAPER_STRATEGY_VERSIONS,
  analyzePaperStrategies,
  measureTrendPullback,
  measureTrendPullbackRegime,
  PAPER_STRATEGIES,
  TREND_PULLBACK_RULES,
  TREND_PULLBACK_STRATEGY_VERSION
} from "../src/services/paper-strategy-engine.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assessPositionExit } from "../src/services/position-exit-policy.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";

const NOW = new Date("2026-12-05T03:10:00.000Z");
const HOUR = CANDLE_INTERVAL_MS["1h"];
const DAY = CANDLE_INTERVAL_MS["1d"];
const TP = TREND_PULLBACK_STRATEGY_VERSION;

// Daily closes: flat at 100 until seven closed days ago, then a climb to 121 (+21%).
const RISING_DAYS = [...Array(53).fill(100), 100, 104, 108, 112, 116, 119, 121];
// 140 hours climbing to 121, then ten hours sliding by `step` per hour.
function pullbackPath(step) {
  return [
    ...Array.from({ length: 140 }, (_, index) => 100 + 21 * (index + 1) / 140),
    ...Array.from({ length: 10 }, (_, index) => 121 - step * (index + 1))
  ];
}
const DEEP_PULLBACK = pullbackPath(0.3); // hourly RSI about 31 and falling
const SHALLOW_PULLBACK = pullbackPath(0.2); // hourly RSI about 41: watching (above 38)
const BTC_UP = Array.from({ length: 150 }, (_, index) => 100 + 21 * (index + 1) / 150);
const BTC_DOWN = [...BTC_UP].reverse();

function series(symbol, interval, closes, { volume, staleBars = 0 } = {}) {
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

function marketRow(symbol, hourlyCloses, {
  volume = 100,
  dailyCloses = RISING_DAYS,
  dailyVolume = 5000,
  spread = 0.001,
  staleBars = 0
} = {}) {
  const price = hourlyCloses.at(-1);
  return {
    market: { symbol, enabled: true, priority: 1 },
    candles: [
      ...series(symbol, "1h", hourlyCloses, { volume, staleBars }),
      ...series(symbol, "1d", dailyCloses, { volume: dailyVolume })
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

const btc = (closes = BTC_UP) => marketRow("BTC-EUR", closes, {
  dailyCloses: Array(60).fill(100),
  volume: 1000
});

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

function tpDecision(result, symbol) {
  return result.decisions.find((decision) =>
    decision.strategy_version === TP && decision.symbol === symbol);
}

function context(rows) {
  const toIso = (candles) => candles.map((candle) => ({
    ...candle,
    timestamp: candle.timestamp.toISOString()
  }));
  return {
    candles: new Map([
      ["1h", { candles: toIso(rows.candles.filter(({ interval }) => interval === "1h")) }],
      ["1d", { candles: toIso(rows.candles.filter(({ interval }) => interval === "1d")) }]
    ])
  };
}

test("Trend Pullback is registered as an active strategy with its researched rules", () => {
  assert.ok(ACTIVE_PAPER_STRATEGY_VERSIONS.includes(TP));
  assert.equal(PAPER_STRATEGIES.find(({ version }) => version === TP).family, "trend-pullback");
  assert.deepEqual(
    [TREND_PULLBACK_RULES.riseLookbackDays, TREND_PULLBACK_RULES.minRisePct,
      TREND_PULLBACK_RULES.dailyTrendEmaPeriod, TREND_PULLBACK_RULES.maxRsi,
      TREND_PULLBACK_RULES.regimeSmaHours, TREND_PULLBACK_RULES.minTurnover24hEur,
      TREND_PULLBACK_RULES.trailingStopPct, TREND_PULLBACK_RULES.hardStopPct,
      TREND_PULLBACK_RULES.maxHoldHours, TREND_PULLBACK_RULES.maxOpenPositions],
    [7, 8, 20, 38, 144, 200_000, 4, 6, 144, 8]
  );
});

test("measureTrendPullback reads the seven-day rise, daily EMA20, hourly RSI and turnover", () => {
  const row = marketRow("SOL-EUR", DEEP_PULLBACK);
  const measure = measureTrendPullback(context(row), NOW);
  assert.equal(measure.referenceClose, 100, "the daily close seven closed days back");
  assert.equal(measure.latestClose, 118);
  assert.ok(Math.abs(measure.risePct - 18) < 1e-9);
  assert.ok(measure.dailyEma > 100 && measure.dailyEma < 118);
  assert.ok(measure.rsi < 38 && measure.rsiFalling);
  // Turnover uses the 24 hourly candles before the latest one, never the latest itself.
  const expected = row.candles.filter(({ interval }) => interval === "1h").slice(-25, -1)
    .reduce((sum, { close, volume }) => sum + close * volume, 0);
  assert.ok(Math.abs(measure.turnover24hEur - expected) < 1e-6);

  assert.equal(measureTrendPullback(context(marketRow("SOL-EUR", DEEP_PULLBACK, { staleBars: 3 })), NOW),
    null, "stale hourly candles produce no measurement");
  assert.equal(measureTrendPullback(context(marketRow("SOL-EUR", DEEP_PULLBACK.slice(-10))), NOW),
    null, "too little hourly history produces no measurement");
});

test("measureTrendPullbackRegime compares BTC with its 144-hour average", () => {
  const on = measureTrendPullbackRegime(context(btc()), NOW);
  assert.equal(on.on, true);
  assert.equal(on.available, true);
  const off = measureTrendPullbackRegime(context(btc(BTC_DOWN)), NOW);
  assert.equal(off.on, false);
  const short = measureTrendPullbackRegime(context(btc(BTC_UP.slice(-100))), NOW);
  assert.deepEqual([short.on, short.available], [false, false]);
  assert.deepEqual([measureTrendPullbackRegime(undefined, NOW).on], [false]);
});

test("Trend Pullback buys a falling RSI pullback in a rising coin and ranks the strongest riser first", () => {
  const result = analyze([
    btc(),
    marketRow("SOL-EUR", DEEP_PULLBACK),
    marketRow("ADA-EUR", DEEP_PULLBACK, { dailyCloses: [...RISING_DAYS.slice(0, -7), 95, 104, 108, 112, 116, 119, 121] }),
    marketRow("XRP-EUR", SHALLOW_PULLBACK),
    marketRow("LTC-EUR", Array(150).fill(100), { dailyCloses: Array(60).fill(100) })
  ]);
  assert.deepEqual(result.strategyErrors, []);
  const ada = tpDecision(result, "ADA-EUR");
  const sol = tpDecision(result, "SOL-EUR");
  assert.equal(ada.decision, "BUY");
  assert.equal(ada.confidence, 100);
  assert.match(ada.reason, /^TREND_PULLBACK_TRIGGERED:/);
  assert.equal(ada.indicators.rank, 1, "ADA rose 24% against SOL's 18%");
  assert.equal(sol.decision, "BUY");
  assert.equal(sol.indicators.rank, 2);
  assert.equal(sol.indicators.regimeOn, true);
  assert.equal(sol.indicators.trailingStopPct, 4);
  assert.equal(sol.indicators.hardStopPct, 6);

  const xrp = tpDecision(result, "XRP-EUR");
  assert.equal(xrp.decision, "HOLD");
  assert.match(xrp.reason, /^TREND_PULLBACK_WATCHING:/);
  assert.ok(xrp.indicators.rsi > 38 && xrp.indicators.rsi <= 45);
  assert.equal(tpDecision(result, "LTC-EUR"), undefined, "quiet markets record no decision");
});

test("Trend Pullback holds while BTC trades below its 144-hour average", () => {
  const result = analyze([btc(BTC_DOWN), marketRow("SOL-EUR", DEEP_PULLBACK)]);
  const sol = tpDecision(result, "SOL-EUR");
  assert.equal(sol.decision, "HOLD");
  assert.match(sol.reason, /^TREND_PULLBACK_REGIME_OFF:/);
  assert.equal(sol.indicators.regimeOn, false);

  const missing = analyze([marketRow("SOL-EUR", DEEP_PULLBACK)]);
  assert.match(tpDecision(missing, "SOL-EUR").reason, /^TREND_PULLBACK_REGIME_OFF:/,
    "without BTC data the regime counts as off");
});

test("Trend Pullback skips coins below the daily EMA20, thin or wide markets and stablecoins", () => {
  const result = analyze([
    btc(),
    marketRow("BELOW-EUR", DEEP_PULLBACK, { dailyCloses: [...Array(53).fill(100), 100, 140, 150, 150, 150, 150, 150] }),
    marketRow("THIN-EUR", DEEP_PULLBACK, { volume: 50 }),
    marketRow("WIDE-EUR", DEEP_PULLBACK, { spread: 0.005 }),
    marketRow("USDC-EUR", DEEP_PULLBACK)
  ]);
  assert.equal(tpDecision(result, "BELOW-EUR"), undefined, "a close below the daily EMA20 is no trend");
  assert.equal(tpDecision(result, "THIN-EUR"), undefined, "24-hour turnover below 200k EUR is outside");
  assert.equal(tpDecision(result, "USDC-EUR"), undefined, "stablecoins are never evaluated");
  const wide = tpDecision(result, "WIDE-EUR");
  assert.equal(wide.decision, "WAIT");
  assert.match(wide.reason, /^TREND_PULLBACK_WIDE_SPREAD:/);
});

test("Trend Pullback trades waking coins that the 20-day median turnover filter excludes", () => {
  // 5 coins a day at about 100 EUR: a 500 EUR median daily turnover, far below 100k EUR,
  // but the last 24 hours traded about 280k EUR.
  const result = analyze([btc(), marketRow("WAKE-EUR", DEEP_PULLBACK, { dailyVolume: 5 })]);
  assert.ok(result.excludedMarkets.some(({ symbol, reason }) =>
    symbol === "WAKE-EUR" && reason === "LOW_DAILY_TURNOVER"));
  const wake = tpDecision(result, "WAKE-EUR");
  assert.equal(wake.decision, "BUY");
  assert.match(wake.reason, /^TREND_PULLBACK_TRIGGERED:/);
});

test("Trend Pullback opens no positions while inactive", () => {
  const result = analyze([btc(), marketRow("SOL-EUR", DEEP_PULLBACK)], [], ["3.3.0-crash-rebound"]);
  assert.equal(tpDecision(result, "SOL-EUR"), undefined);
});

test("Trend Pullback sells on a 4% trailing stop over hourly closes or after 144 hours", () => {
  const entryAt = (hoursAgo) => new Date(NOW.getTime() - hoursAgo * HOUR).toISOString();
  const flat = (value) => Array(150).fill(value);
  // SOL: entry at 100, closes climb to 110 and fall back to 105 (110 * 0.96 = 105.6).
  const trailed = [...flat(100).slice(0, 140), 102, 104, 106, 108, 110, 109, 108, 107, 106, 105];
  // XRP: the 120 closes happened before the entry at 110; afterwards it holds near 110.
  const earlyPeak = [...flat(120).slice(0, 145), 110, 110, 109, 110, 111];
  const result = analyze([
    btc(),
    marketRow("SOL-EUR", trailed),
    marketRow("XRP-EUR", earlyPeak),
    marketRow("ADA-EUR", flat(100)),
    marketRow("DOT-EUR", flat(100), { staleBars: 3 })
  ], [
    { symbol: "SOL-EUR", strategy_version: TP, created_at: entryAt(10.1), entry_price: 100 },
    { symbol: "XRP-EUR", strategy_version: TP, created_at: entryAt(5.1), entry_price: 110 },
    { symbol: "ADA-EUR", strategy_version: TP, created_at: entryAt(144.2), entry_price: 100 },
    { symbol: "DOT-EUR", strategy_version: TP, created_at: entryAt(5), entry_price: 100 }
  ]);
  const sol = tpDecision(result, "SOL-EUR");
  assert.equal(sol.decision, "SELL");
  assert.match(sol.reason, /^TREND_PULLBACK_TRAILING_STOP:/);
  assert.equal(sol.indicators.highWaterClose, 110);

  const xrp = tpDecision(result, "XRP-EUR");
  assert.equal(xrp.decision, "HOLD", "closes before the entry do not set the high-water mark");
  assert.match(xrp.reason, /^TREND_PULLBACK_POSITION_HELD:/);
  assert.equal(xrp.indicators.highWaterClose, 111);

  const ada = tpDecision(result, "ADA-EUR");
  assert.equal(ada.decision, "SELL");
  assert.match(ada.reason, /^TREND_PULLBACK_TIME_STOP:/);

  const dot = tpDecision(result, "DOT-EUR");
  assert.equal(dot.decision, "HOLD");
  assert.match(dot.reason, /^TREND_PULLBACK_STALE_1H_CANDLES:/);
});

test("Trend Pullback positions use a 6% hard stop in the exit policy", () => {
  const position = {
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    high_water_price: "100",
    trailing_stop_price: null,
    current_price: "100",
    strategy_version: TP,
    last_exit_checked_at: new Date(NOW.getTime() - 2 * 60_000),
    created_at: new Date(NOW.getTime() - HOUR)
  };
  const minute = (low) => [{
    open: "100", high: "101", low, close: "100", timestamp: new Date(NOW.getTime() - 60_000)
  }];
  const inside = assessPositionExit(position, "97", minute("95"), NOW);
  assert.equal(inside.shouldExit, false, "a 5% dip stays inside the 6% Trend Pullback stop");

  const stopped = assessPositionExit(position, "94", minute("93.5"), NOW);
  assert.equal(stopped.shouldExit, true);
  assert.equal(stopped.exitReason, "MAX_POSITION_LOSS_EXIT");
  assert.ok(Number(stopped.exitPrice) > 93.5 && Number(stopped.exitPrice) < 94.5);
});

test("Trend Pullback always records the BTC regime and how many coins are rising", () => {
  const runner = Array.from({ length: 150 }, (_, index) => 100 + 18 * (index + 1) / 150);
  const result = analyze([
    btc(),
    marketRow("SOL-EUR", DEEP_PULLBACK),
    marketRow("RUN-EUR", runner),
    marketRow("LTC-EUR", Array(150).fill(100), { dailyCloses: Array(60).fill(100) })
  ]);
  const reference = tpDecision(result, "BTC-EUR");
  assert.equal(reference.decision, "HOLD");
  assert.match(reference.reason, /^TREND_PULLBACK_NO_SIGNAL:/);
  assert.equal(reference.indicators.regimeOn, true);
  assert.equal(reference.indicators.risingCount, 3, "BTC, SOL and RUN rose at least 10% and trend up");
  assert.equal(reference.indicators.maxRsi, 38);
  assert.equal(reference.indicators.watchRsi, 45);
  assert.equal(tpDecision(result, "RUN-EUR"), undefined, "a rising coin without a dip records no row");

  const off = analyze([btc(BTC_DOWN)]);
  assert.equal(tpDecision(off, "BTC-EUR").indicators.regimeOn, false);
});

// Profit protection (2026-12-21): the trailing stop tightens after a big gain, and a profit floor on the
// live price keeps a position that was well in profit from ending near break-even or in a loss.
function heldRow(symbol, closes, livePrice, capturedAt = null) {
  const row = marketRow(symbol, closes);
  if (livePrice !== undefined) {
    row.snapshot = { ...row.snapshot, price: livePrice, bid: livePrice * 0.9995, ask: livePrice * 1.0005 };
  }
  if (capturedAt) {
    row.snapshot.captured_at = capturedAt;
  }
  return row;
}
const heldAt = (hoursAgo, extra = {}) => ({
  strategy_version: TP, created_at: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(), entry_price: 100, ...extra
});
const history = (tail) => [...Array(150 - tail.length).fill(100), ...tail];

test("Trend Pullback tightens its trailing stop to 3% above a +6% peak and 2.5% above +10%", () => {
  // Best close 112 (+12%): trail 2.5% = 109.2, so a close at 109 sells (the old 4% trail was 107.5).
  const big = history([102, 105, 108, 112, 111, 110.5, 110, 109]);
  // Best close 107 (+7%): trail 3% = 103.79, so a close at 103.5 sells (the old 4% trail was 102.7).
  const medium = history([102, 104, 106, 107, 106, 105, 104, 103.5]);
  // Best close 112, latest 109.5 is still above the 2.5% trail of 109.2.
  const holding = history([102, 105, 108, 112, 111, 110.5, 110, 109.5]);
  const result = analyze([
    btc(),
    heldRow("BIG-EUR", big),
    heldRow("MID-EUR", medium),
    heldRow("HOLD-EUR", holding)
  ], ["BIG-EUR", "MID-EUR", "HOLD-EUR"].map((symbol) => ({ symbol, ...heldAt(8.1) })));
  const bigDecision = tpDecision(result, "BIG-EUR");
  assert.equal(bigDecision.decision, "SELL");
  assert.match(bigDecision.reason, /^TREND_PULLBACK_TRAILING_STOP:/);
  assert.equal(bigDecision.indicators.trailingStopPct, 2.5);
  const mediumDecision = tpDecision(result, "MID-EUR");
  assert.equal(mediumDecision.decision, "SELL");
  assert.equal(mediumDecision.indicators.trailingStopPct, 3);
  const holdDecision = tpDecision(result, "HOLD-EUR");
  assert.equal(holdDecision.decision, "HOLD");
  assert.equal(holdDecision.indicators.trailingStopPct, 2.5);
});

// The profit floor is switched off by default (from-gains 999, operator decision 2026-12-21). Its code stays covered by
// running the same engine source with the floor on, the way the replay in research-engine/ does.
const floorOnSource = fs.readFileSync(new URL("../src/services/paper-strategy-engine.mjs", import.meta.url), "utf8")
  .replace(/floorBreakEvenFromGainPct: 999/, "floorBreakEvenFromGainPct: 3")
  .replace(/floorProfitFromGainPct: 999/, "floorProfitFromGainPct: 5");
const floorOnPath = path.join(os.tmpdir(), `trend-pullback-floor-on-${process.pid}.mjs`);
fs.writeFileSync(floorOnPath, floorOnSource.replace(/from "\.\//g, `from "${pathToFileURL(path.resolve("src/services")).href}/`));
const floorEngine = await import(pathToFileURL(floorOnPath).href);
fs.unlinkSync(floorOnPath);
function analyzeFloor(rows, openPositions = []) {
  return floorEngine.analyzePaperStrategies({
    markets: rows.map(({ market }) => market),
    candlesBySymbol: new Map(rows.map(({ market, candles }) => [market.symbol, candles])),
    snapshotsBySymbol: new Map(rows.map(({ market, snapshot }) => [market.symbol, snapshot])),
    openPositions, now: NOW
  });
}

test("Trend Pullback profit floor is switched off by default", () => {
  assert.deepEqual([TREND_PULLBACK_RULES.floorBreakEvenFromGainPct, TREND_PULLBACK_RULES.floorProfitFromGainPct], [999, 999]);
  const flat = history([]);
  const result = analyze([btc(), heldRow("A-EUR", flat, 101.9)], [{ symbol: "A-EUR", ...heldAt(5, { high_water_price: 106 }) }]);
  assert.equal(tpDecision(result, "A-EUR").decision, "HOLD", "a +6% peak and a live price of +1.9% do not sell while the floor is off");
  assert.equal(tpDecision(result, "A-EUR").indicators.profitFloorPrice, null);
});

test("Trend Pullback profit floor (switched on in a copy of the engine): entry +2% after a +5% peak, entry +0.7% after a +3% peak, live price", () => {
  const flat = history([]);
  const cases = [
    // [symbol, stored high-water price, live price, expected decision]
    ["A-EUR", 106, 101.9, "SELL"], // peak +6%: floor 102, live 101.9
    ["B-EUR", 106, 102.5, "HOLD"], // above the floor
    ["C-EUR", 104, 100.6, "SELL"], // peak +4%: floor 100.7, live 100.6
    ["D-EUR", 104, 101, "HOLD"],
    ["E-EUR", 102, 98, "HOLD"] // peak only +2%: no floor, the trail (96) and the hard stop decide
  ];
  const result = analyzeFloor([btc(), ...cases.map(([symbol, , live]) => heldRow(symbol, flat, live))],
    cases.map(([symbol, high]) => ({ symbol, ...heldAt(5, { high_water_price: high }) })));
  for (const [symbol, , , expected] of cases) {
    const decision = tpDecision(result, symbol);
    assert.equal(decision.decision, expected, symbol);
    if (expected === "SELL") {
      assert.match(decision.reason, /^TREND_PULLBACK_PROFIT_FLOOR:/);
    }
  }
  assert.equal(tpDecision(result, "A-EUR").indicators.profitFloorPrice, 102);
  assert.equal(tpDecision(result, "E-EUR").indicators.profitFloorPrice, null);
});

test("Trend Pullback profit floor needs fresh market data and never sells on a missing high-water mark", () => {
  const flat = history([]);
  const stale = new Date(NOW.getTime() - 2 * HOUR);
  const result = analyzeFloor([
    btc(),
    heldRow("OLD-EUR", flat, 100.2, stale), // stale quote: the floor does not act on it
    heldRow("NEW-EUR", flat, 100.2) // no stored high-water mark: no peak, no floor
  ], [
    { symbol: "OLD-EUR", ...heldAt(5, { high_water_price: 106 }) },
    { symbol: "NEW-EUR", ...heldAt(5) }
  ]);
  assert.equal(tpDecision(result, "OLD-EUR").decision, "HOLD");
  assert.equal(tpDecision(result, "NEW-EUR").decision, "HOLD");
});
