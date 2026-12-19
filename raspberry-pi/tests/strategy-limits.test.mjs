import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DEFAULT_STRATEGY_LIMITS,
  createStrategyLimitsStore
} from "../src/services/strategy-limits.mjs";

test("strategy limits default to the built-in rules, save, validate and reset", () => {
  const file = join(mkdtempSync(join(tmpdir(), "cp-limits-")), "sub", "limits.json");
  const store = createStrategyLimitsStore({ filePath: file });
  assert.deepEqual({ ...store.limits() }, { ...DEFAULT_STRATEGY_LIMITS });
  assert.equal(DEFAULT_STRATEGY_LIMITS["portfolio-total"], 32);
  assert.equal(DEFAULT_STRATEGY_LIMITS["ai-trader"], 10);
  store.save({ "ai-trader": "4", "deep-dip": 0, "portfolio-total": 40 }, "op");
  const limits = store.limits();
  assert.equal(limits["ai-trader"], 4);
  assert.equal(limits["deep-dip"], 0);
  assert.equal(limits["portfolio-total"], 40);
  assert.equal(limits["trend-pullback"], DEFAULT_STRATEGY_LIMITS["trend-pullback"]);
  assert.equal(store.view().changedBy, "op");
  assert.throws(() => store.save({ "ai-trader": 21 }), { code: "INVALID_STRATEGY_LIMITS" });
  assert.throws(() => store.save({ "ai-trader": 1.5 }), { code: "INVALID_STRATEGY_LIMITS" });
  assert.throws(() => store.save({ nonsense: 1 }), { code: "INVALID_STRATEGY_LIMITS" });
  assert.equal(store.limits()["ai-trader"], 4, "a rejected change leaves the saved limits alone");
  store.reset();
  assert.equal(existsSync(file), false);
  assert.deepEqual({ ...store.limits() }, { ...DEFAULT_STRATEGY_LIMITS });
});
