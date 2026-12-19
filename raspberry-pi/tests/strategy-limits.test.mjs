import assert from "node:assert/strict";
import { mkdtempSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DEFAULT_STRATEGY_LIMITS,
  createStrategyLimitsStore
} from "../src/services/strategy-limits.mjs";

test("strategy limits are separate for paper and live, validated, and resettable", () => {
  const dir = mkdtempSync(join(tmpdir(), "cp-limits-"));
  const file = join(dir, "sub", "limits.json");
  const store = createStrategyLimitsStore({ filePath: file });
  assert.deepEqual({ ...store.limits("PAPER") }, { ...DEFAULT_STRATEGY_LIMITS });
  assert.equal(DEFAULT_STRATEGY_LIMITS["portfolio-total"], 32);
  assert.equal(DEFAULT_STRATEGY_LIMITS["ai-trader"], 10);
  store.save("LIVE", { "ai-trader": "2", "deep-dip": 0, "portfolio-total": 6 }, "op");
  assert.equal(store.limits("LIVE")["ai-trader"], 2);
  assert.equal(store.limits("LIVE")["deep-dip"], 0);
  assert.equal(store.limits("LIVE")["portfolio-total"], 6);
  assert.equal(store.limits("PAPER")["ai-trader"], 10, "paper is untouched by a live change");
  store.save("PAPER", { "ai-trader": 7 }, "op");
  assert.equal(store.limits("LIVE")["ai-trader"], 2);
  assert.equal(store.view("LIVE").changedBy, "op");
  assert.throws(() => store.save("LIVE", { "ai-trader": 21 }), { code: "INVALID_STRATEGY_LIMITS" });
  assert.throws(() => store.save("LIVE", { "ai-trader": 1.5 }), { code: "INVALID_STRATEGY_LIMITS" });
  assert.throws(() => store.save("LIVE", { nonsense: 1 }), { code: "INVALID_STRATEGY_LIMITS" });
  assert.throws(() => store.save("OTHER", { "ai-trader": 1 }), { code: "INVALID_STRATEGY_LIMITS" });
  assert.equal(store.limits("LIVE")["ai-trader"], 2, "a rejected change leaves the saved limits alone");
  store.reset("LIVE");
  assert.equal(store.limits("LIVE")["ai-trader"], 10);
  assert.equal(store.limits("PAPER")["ai-trader"], 7);
  store.reset("PAPER");
  assert.equal(existsSync(file), false);
});

test("a limits file from before the paper/live split counts as paper", () => {
  const dir = mkdtempSync(join(tmpdir(), "cp-limits-"));
  const file = join(dir, "limits.json");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify({ limits: { "ai-trader": 5 }, changedAt: "x", changedBy: "old" }));
  const store = createStrategyLimitsStore({ filePath: file });
  assert.equal(store.limits("PAPER")["ai-trader"], 5);
  assert.equal(store.limits("LIVE")["ai-trader"], 10);
});
