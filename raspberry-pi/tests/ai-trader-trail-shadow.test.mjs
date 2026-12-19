import assert from "node:assert/strict";
import test from "node:test";
import { simulateTargetTrail, trailShadowDeltaEur } from "../src/services/ai-trader-trail-shadow.mjs";
import { buildTrailShadowReport } from "../src/report-ai-trader-trail-shadow.mjs";

const T0 = Date.parse("2026-12-18T10:00:00Z");
const candle = (index, high, low, close) => ({ timestamp: new Date(T0 + index * 900_000).toISOString(), high, low, close });

test("the stop follows the highest price and exits 3% below it", () => {
  const result = simulateTargetTrail({ targetPrice: 100, candles: [
    candle(0, 104, 101, 103), candle(1, 110, 103, 109), candle(2, 109, 105, 106), candle(3, 107, 106.5, 107)
  ] });
  // highest 110 -> stop 106.7; candle 2 low 105 is at or below it
  assert.equal(result.reason, "TRAIL_STOP");
  assert.ok(Math.abs(result.price - 106.7) < 1e-9);
});

test("the stop never falls below the floor and a falling market exits near the target", () => {
  const result = simulateTargetTrail({ targetPrice: 100, candles: [candle(0, 100.5, 96, 97)] });
  assert.equal(result.reason, "TRAIL_STOP");
  assert.ok(Math.abs(result.price - 97) < 1e-9);
});

test("without a stop hit the position closes at the end of the window and gaps never exit above the candle high", () => {
  const quiet = simulateTargetTrail({ targetPrice: 100, candles: [candle(0, 102, 99, 101), candle(1, 102, 100, 101.5)] });
  assert.deepEqual([quiet.reason, quiet.price], ["WINDOW_END", 101.5]);
  const gap = simulateTargetTrail({ targetPrice: 100, candles: [candle(0, 90, 85, 88)] });
  assert.equal(gap.price, 90);
  assert.equal(simulateTargetTrail({ targetPrice: 100, candles: [] }).reason, "NO_DATA");
  assert.throws(() => simulateTargetTrail({ targetPrice: 0, candles: [] }), TypeError);
});

test("the money effect charges fee and slippage on the extra sale", () => {
  const delta = trailShadowDeltaEur({ quantity: 10, actualPrice: 100, hypotheticalPrice: 106 });
  assert.ok(Math.abs(delta - 60 * 0.999 * 0.9975) < 1e-9);
});

test("the report judges only finished windows and reads nothing but data", async () => {
  const sqls = [];
  const pool = { async connect() { return { async query(sql, values) {
    sqls.push(sql);
    if (/AI_Crypto_Bot_Trades/.test(sql)) {
      return { rows: [
        { symbol: "AAA-EUR", exit_at: "2026-12-18T10:00:00Z", exit_price: "100", quantity: "10", realized_pnl: "5" },
        { symbol: "BBB-EUR", exit_at: "2026-12-19T12:00:00Z", exit_price: "50", quantity: "1", realized_pnl: "1" }] };
    }
    if (/Candles/.test(sql)) {
      return { rows: [{ timestamp: "2026-12-18T10:15:00Z", high: "110", low: "104", close: "108" }] };
    }
    return { rows: [] };
  }, release() {} }; } };
  const report = await buildTrailShadowReport(pool, { now: new Date("2026-12-19T13:00:00Z"), logger: { info() {}, warn() {}, error() {} } });
  assert.equal(report.judged, 1);
  assert.equal(report.pending, 1);
  assert.equal(report.rows[0].symbol, "AAA-EUR");
  assert.ok(sqls.length >= 2);
});
