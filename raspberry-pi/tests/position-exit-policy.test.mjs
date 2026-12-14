import assert from "node:assert/strict";
import test from "node:test";
import {
  assessPositionExit,
  CRASH_REBOUND_MAXIMUM_LOSS_BASIS_POINTS,
  DEEP_DIP_MAXIMUM_LOSS_BASIS_POINTS,
  getHardStopBasisPoints,
  POSITION_EXIT_POLICY,
  TREND_PULLBACK_MAXIMUM_LOSS_BASIS_POINTS
} from "../src/services/position-exit-policy.mjs";

const NOW = new Date("2026-01-01T12:00:00.000Z");
const ONE_MINUTE_MS = 60 * 1000;
// Net factor after the modeled 0.25% fee and 0.10% slippage on exit.
const EXIT_NET_FACTOR = 0.9965025;

function oneMinuteCandles(lows, { open = "100", high = "101" } = {}) {
  return lows.map((low, index) => ({
    open,
    high,
    low,
    close: low > open ? low : open,
    timestamp: new Date(NOW.getTime() - (lows.length - index) * ONE_MINUTE_MS)
  }));
}

function position(overrides = {}) {
  return {
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    high_water_price: "100",
    trailing_stop_price: null,
    current_price: "100",
    strategy_version: "3.5.1-trend-pullback",
    last_exit_checked_at: new Date(NOW.getTime() - 3 * ONE_MINUTE_MS),
    created_at: new Date(NOW.getTime() - 60 * ONE_MINUTE_MS),
    ...overrides
  };
}

function expectedStop(basisPoints) {
  return (100 * (1 - basisPoints / 10_000)) / EXIT_NET_FACTOR;
}

test("each active strategy has its own wide hard stop; retired versions fall back to 5%", () => {
  assert.equal(POSITION_EXIT_POLICY.version, "POSITION_EXIT_POLICY_V4_0_0");
  assert.equal(getHardStopBasisPoints("3.3.0-crash-rebound"), CRASH_REBOUND_MAXIMUM_LOSS_BASIS_POINTS);
  assert.equal(getHardStopBasisPoints("3.4.0-deep-dip"), DEEP_DIP_MAXIMUM_LOSS_BASIS_POINTS);
  assert.equal(getHardStopBasisPoints("3.5.1-trend-pullback"), TREND_PULLBACK_MAXIMUM_LOSS_BASIS_POINTS);
  assert.deepEqual(
    [CRASH_REBOUND_MAXIMUM_LOSS_BASIS_POINTS, DEEP_DIP_MAXIMUM_LOSS_BASIS_POINTS,
      TREND_PULLBACK_MAXIMUM_LOSS_BASIS_POINTS],
    [1000, 1500, 600]
  );
  assert.equal(getHardStopBasisPoints("3.1.0-ema-1h"), 500);
  assert.equal(getHardStopBasisPoints("unknown"), POSITION_EXIT_POLICY.maximumLossBasisPoints);

  for (const [version, basisPoints] of [
    ["3.3.0-crash-rebound", 1000],
    ["3.4.0-deep-dip", 1500],
    ["3.5.1-trend-pullback", 600],
    ["3.2.0-inventory-scalper", 500]
  ]) {
    const result = assessPositionExit(position({ strategy_version: version }), "100", [], NOW);
    assert.equal(result.shouldExit, false, version);
    assert.ok(
      Math.abs(Number(result.trailingStopPrice) - expectedStop(basisPoints)) < 1e-9,
      `${version} stop ${result.trailingStopPrice}`
    );
    assert.equal(result.exitReason, "MAX_POSITION_LOSS_EXIT");
  }
});

test("a fresh mark at or below the hard stop closes the position at the mark", () => {
  const result = assessPositionExit(position(), "93.5", [], NOW, true);
  assert.equal(result.shouldExit, true);
  assert.equal(result.exitPrice, "93.500000000000");
  assert.equal(result.triggerSource, "MARK_PRICE");
  assert.equal(result.triggerCandleAt, null);
});

test("a stale mark never triggers an exit and does not raise the high-water mark", () => {
  const result = assessPositionExit(position(), "80", [], NOW, false);
  assert.equal(result.shouldExit, false);
  assert.equal(result.exitPrice, null);
  assert.equal(result.highWaterPrice, "100.000000000000");
  const higher = assessPositionExit(position(), "120", [], NOW, false);
  assert.equal(higher.highWaterPrice, "100.000000000000");
});

test("a closed 1-minute candle through the stop exits at the stop, or at the open on a gap", () => {
  const stop = expectedStop(600);
  const touched = assessPositionExit(position(), "99", oneMinuteCandles(["99", "93"]), NOW);
  assert.equal(touched.shouldExit, true);
  assert.equal(touched.triggerSource, "1M_CANDLE");
  assert.ok(Math.abs(Number(touched.exitPrice) - stop) < 1e-9);
  assert.equal(touched.triggerCandleAt, touched.lastExitCheckedAt);

  const gapped = assessPositionExit(
    position(),
    "90",
    oneMinuteCandles(["90"], { open: "91", high: "91" }),
    NOW
  );
  assert.equal(gapped.shouldExit, true);
  assert.equal(gapped.exitPrice, "91.000000000000");
});

test("1-minute candles advance the high-water mark and the exit-check cursor", () => {
  const candles = oneMinuteCandles(["99", "99.5"], { high: "104" });
  const result = assessPositionExit(position(), "102", candles, NOW);
  assert.equal(result.shouldExit, false);
  assert.equal(result.dataQuality, "VALID");
  assert.equal(result.highWaterPrice, "104.000000000000");
  assert.equal(
    new Date(result.lastExitCheckedAt).toISOString(),
    new Date(NOW.getTime() - ONE_MINUTE_MS).toISOString()
  );
});

test("candle data quality is reported without blocking the mark-price check", () => {
  const none = assessPositionExit(position(), "100", [], NOW);
  assert.equal(none.dataQuality, "NO_NEW_1M_CANDLES");

  const gapped = oneMinuteCandles(["99", "99"]);
  gapped[0].timestamp = new Date(NOW.getTime() - 3 * ONE_MINUTE_MS);
  gapped[1].timestamp = new Date(NOW.getTime() - ONE_MINUTE_MS);
  const gap = assessPositionExit(
    position({ last_exit_checked_at: new Date(NOW.getTime() - 4 * ONE_MINUTE_MS) }),
    "93",
    gapped,
    NOW
  );
  assert.equal(gap.dataQuality, "GAPPED_1M_CANDLES");
  assert.equal(gap.shouldExit, true, "the fresh mark below the stop still exits");

  const invalid = assessPositionExit(position(), "100", "not candles", NOW);
  assert.equal(invalid.dataQuality, "INVALID_1M_CANDLES");
});

test("invalid positions and prices are rejected", () => {
  assert.throws(() => assessPositionExit(position({ amount: "0" }), "100", [], NOW), TypeError);
  assert.throws(() => assessPositionExit(position(), "abc", [], NOW), TypeError);
  assert.throws(() => assessPositionExit(position(), "100", [], "not a date"), TypeError);
});
