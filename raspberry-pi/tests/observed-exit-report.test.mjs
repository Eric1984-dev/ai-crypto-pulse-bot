import assert from "node:assert/strict";
import test from "node:test";
import { exitAdvantageEur, OBSERVED_VERDICTS_SQL, summarizeObservedExits } from "../src/services/observed-exit-report.mjs";

const row = (overrides) => ({
  position_id: 1, symbol: "AAA-EUR", strategy_version: "3.5.1-trend-pullback", status: "HOLD",
  started_at: "2026-12-22T10:00:00Z", price: 100, pnl_pct: 0, reason: null, quantity: 1.5,
  sell_price: null, sold_at: null, realized_pnl: null, open_price: 100, ...overrides
});

test("an EXIT call that the strategy later paid for scores positive, a wrong one negative, costs included", () => {
  assert.ok(exitAdvantageEur({ quantity: 1.5, verdictPrice: 100, outcomePrice: 90 }) > 14.9);
  assert.ok(exitAdvantageEur({ quantity: 1.5, verdictPrice: 100, outcomePrice: 110 }) < -14.9);
  const report = summarizeObservedExits([
    row({ position_id: 1, status: "HOLD", started_at: "2026-12-22T09:00:00Z", sell_price: 90 }),
    row({ position_id: 1, status: "EXIT", started_at: "2026-12-22T10:00:00Z", sell_price: 90, reason: "turning" }),
    row({ position_id: 1, status: "EXIT", started_at: "2026-12-22T11:00:00Z", price: 95, sell_price: 90 }),
    row({ position_id: 2, symbol: "BBB-EUR", status: "EXIT", price: 50, quantity: 3, sell_price: 55 }),
    row({ position_id: 3, symbol: "CCC-EUR", status: "HOLD", sell_price: 80 }),
    row({ position_id: 4, symbol: "DDD-EUR", status: "EXIT", price: 10, quantity: 10, open_price: 9 })
  ]);
  assert.equal(report.positionsWithExitCall, 3);
  assert.equal(report.positionsOnlyHeld, 1);
  assert.equal(report.closedCalls, 2);
  assert.equal(report.openCalls, 1);
  assert.equal(report.exitCallsBetter, 2);
  const first = report.calls.find(({ symbol }) => symbol === "AAA-EUR");
  assert.equal(first.exitVotes, 2);
  assert.equal(first.verdictAt, "2026-12-22T10:00:00.000Z", "only the first EXIT counts as the exit call");
  assert.equal(report.calls.find(({ symbol }) => symbol === "BBB-EUR").advantageEur < 0, true);
  assert.equal(report.byStrategy["3.5.1-trend-pullback"].calls, 3);
});

test("the report query is read-only and has no writes", () => {
  assert.doesNotMatch(OBSERVED_VERDICTS_SQL, /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/i);
  assert.match(OBSERVED_VERDICTS_SQL, /'OBSERVE'/);
});
