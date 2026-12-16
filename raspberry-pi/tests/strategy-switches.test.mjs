import assert from "node:assert/strict";
import test from "node:test";
import {
  buildStrategySwitchView,
  disabledVersionsFrom,
  StrategySwitchValidationError,
  validateStrategySwitchRequest
} from "../src/services/strategy-switches.mjs";

test("every strategy is enabled until a switch row says otherwise", () => {
  const view = buildStrategySwitchView([]);
  assert.deepEqual(view.map(({ key }) => key),
    ["crash-rebound", "deep-dip", "trend-pullback", "squeeze-breakout", "ai-trader"]);
  assert.ok(view.every(({ enabled }) => enabled === true));
  assert.equal(disabledVersionsFrom(view).size, 0);
});

test("the newest row per strategy decides, and unknown rows are ignored", () => {
  const view = buildStrategySwitchView([
    { strategy_key: "trend-pullback", enabled: false, reason: "too many losses", created_at: new Date("2026-12-16T08:00:00Z") },
    { strategy_key: "unknown", enabled: false },
    { strategy_key: "deep-dip", enabled: "no" }
  ]);
  assert.equal(view.find(({ key }) => key === "trend-pullback").enabled, false);
  assert.equal(view.find(({ key }) => key === "trend-pullback").changedAt, "2026-12-16T08:00:00.000Z");
  assert.equal(view.find(({ key }) => key === "deep-dip").enabled, true);
  assert.deepEqual([...disabledVersionsFrom(view)], ["3.5.1-trend-pullback"]);
});

test("switch requests are validated strictly", () => {
  assert.deepEqual(
    validateStrategySwitchRequest({ strategy: "deep-dip", enabled: false, reason: " loses \n money " }),
    { strategyKey: "deep-dip", enabled: false, reason: "loses   money" }
  );
  for (const body of [
    null, [], {}, { strategy: "deep-dip" }, { strategy: "x", enabled: true },
    { strategy: "deep-dip", enabled: "yes" },
    { strategy: "deep-dip", enabled: true, extra: 1 },
    { strategy: "deep-dip", enabled: true, reason: "x".repeat(201) }
  ]) {
    assert.throws(() => validateStrategySwitchRequest(body), StrategySwitchValidationError);
  }
});
