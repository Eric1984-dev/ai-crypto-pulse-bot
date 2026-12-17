import assert from "node:assert/strict";
import test from "node:test";
import { buildWeeklyBenchmark } from "../src/services/benchmark-comparison.mjs";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-17T20:00:00Z");
const start = new Date(now.getTime() - 7 * DAY);

function snap(offsetDays, value, cash) {
  return { capturedAt: new Date(start.getTime() + offsetDays * DAY), portfolioValue: value, availableBalance: cash };
}
const prices = (btc0, btc1, alt0, alt1) => ({
  [start.toISOString()]: new Map([["BTC-EUR", btc0], ["ALT-EUR", alt0]]),
  [now.toISOString()]: new Map([["BTC-EUR", btc1], ["ALT-EUR", alt1]])
});

test("alpha compares the portfolio with the basket scaled by average exposure", () => {
  const result = buildWeeklyBenchmark({
    now,
    weeks: 1,
    snapshots: [snap(0, 2000, 1000), snap(3, 2020, 1000), snap(7, 2040, 1000)],
    closedTrades: [],
    prices: prices(100, 104, 10, 11) // BTC +4%, ALT +10% -> basket +7%
  });
  const week = result.windows[0];
  assert.equal(week.status, "OK");
  assert.equal(week.portfolioReturnPct, 2);
  assert.equal(week.basketReturnPct, 7);
  assert.equal(week.btcReturnPct, 4);
  assert.equal(week.averageExposurePct, 50.5); // (0.5 + 0.50495 + 0.50980)/3
  assert.equal(week.exposureMatchedBasketPct, 3.53);
  assert.equal(week.alphaPct, -1.53);
  assert.equal(week.verdict, "LAGGED");
  assert.equal(week.thinSample, true);
  assert.equal(week.marketsAdvancing, 2);
});

test("a window without prices or before the portfolio existed has no data or is partial", () => {
  const empty = buildWeeklyBenchmark({ now, weeks: 1, snapshots: [], prices: {} });
  assert.equal(empty.windows[0].status, "NO_DATA");
  const partial = buildWeeklyBenchmark({
    now, weeks: 1,
    snapshots: [snap(2, 2000, 2000), snap(7, 2010, 1500)],
    prices: prices(100, 100, 10, 10)
  });
  assert.equal(partial.windows[0].status, "PARTIAL");
  assert.equal(partial.summary.weeksScored, 1);
});

test("invalid parameters are rejected", () => {
  assert.throws(() => buildWeeklyBenchmark({ now, weeks: 0, snapshots: [], prices: {} }), TypeError);
  assert.throws(() => buildWeeklyBenchmark({ now, weeks: 13, snapshots: [], prices: {} }), TypeError);
});
