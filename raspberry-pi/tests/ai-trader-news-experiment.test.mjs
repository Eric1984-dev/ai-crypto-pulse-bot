import assert from "node:assert/strict";
import test from "node:test";
import { MIN_PER_GROUP, summarizeNewsExperiment } from "../src/services/ai-trader-news-experiment.mjs";

const row = (extra) => ({ symbol: "AAA-EUR", bought_at: "2026-12-31T10:00:00Z", eur: 100, pnl: 1, thesis: "plain", arm: "CONTROL", shown: 0, ...extra });

test("buys from before the news log have no arm and are ignored", () => {
  const summary = summarizeNewsExperiment([row({ arm: null }), row({})]);
  assert.equal(summary.notUsed.trades, 1);
});

test("with too few closed trades there is no verdict", () => {
  const summary = summarizeNewsExperiment([row({ thesis: "[news] a", arm: "NEWS", shown: 1 }), row({})]);
  assert.equal(summary.usedVersusNot.verdict, "TOO_FEW");
  assert.equal(summary.shownVersusHidden.verdict, "TOO_FEW");
  assert.equal(summary.recent.length, 1);
});

test("a clear difference with enough trades gives BETTER or WORSE, a small one NO_DIFFERENCE", () => {
  const make = (n, pnl, extra) => Array.from({ length: n }, (_, i) => row({ pnl: pnl + (i % 3) * 0.2, ...extra }));
  const better = summarizeNewsExperiment([...make(MIN_PER_GROUP, 3, { thesis: "[news] x", arm: "NEWS", shown: 1 }), ...make(MIN_PER_GROUP, -1, {})]);
  assert.equal(better.usedVersusNot.verdict, "BETTER");
  assert.equal(better.shownVersusHidden.verdict, "BETTER");
  const worse = summarizeNewsExperiment([...make(MIN_PER_GROUP, -3, { thesis: "[news] x", arm: "NEWS", shown: 1 }), ...make(MIN_PER_GROUP, 1, {})]);
  assert.equal(worse.usedVersusNot.verdict, "WORSE");
  const noisy = [...Array.from({ length: 10 }, (_, i) => row({ pnl: i % 2 ? 5 : -5, thesis: "[news] x", arm: "NEWS", shown: 1 })), ...Array.from({ length: 10 }, (_, i) => row({ pnl: i % 2 ? 5 : -4.5 }))];
  assert.equal(summarizeNewsExperiment(noisy).usedVersusNot.verdict, "NO_DIFFERENCE");
});

test("open trades are counted but not in the averages", () => {
  const summary = summarizeNewsExperiment([row({ pnl: null }), row({ pnl: 2 })]);
  assert.deepEqual([summary.notUsed.trades, summary.notUsed.closed, summary.notUsed.open, summary.notUsed.avgPct], [2, 1, 1, 2]);
});
