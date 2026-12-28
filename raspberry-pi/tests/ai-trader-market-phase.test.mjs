import assert from "node:assert/strict";
import test from "node:test";
import {
  MARKET_PHASE_FRESH_MS, PHASE_ENTRY_RESTRICTIONS, parseMarketPhase, phaseBlocksEntry, pushOffForPhase, resolveMarketPhase,
  restrictedStrategyVersions
} from "../src/services/ai-trader-market-phase.mjs";

const NOW = Date.parse("2026-12-21T20:00:00Z");
const row = (minutesAgo, phase, view = "view") => ({ started_at: new Date(NOW - minutesAgo * 60_000).toISOString(), market_view: view, market_phase: phase });

test("a phase is one of OK, LATE or RISK_OFF; anything else is unknown", () => {
  assert.deepEqual(["ok", " Late ", "risk-off", "RISK OFF", "RISK_OFF"].map(parseMarketPhase), ["OK", "LATE", "RISK_OFF", "RISK_OFF", "RISK_OFF"]);
  for (const bad of [undefined, null, "", "panic", 3, {}]) {
    assert.equal(parseMarketPhase(bad), null);
  }
});

test("the push is off in LATE and RISK_OFF only", () => {
  assert.deepEqual(["OK", "LATE", "RISK_OFF", null].map(pushOffForPhase), [false, true, true, false]);
});

test("the phase in force is the newest stated one, fresh for 45 minutes, with the list of changes", () => {
  const rows = [row(5, null), row(10, "RISK_OFF", "falling"), row(40, "RISK_OFF"), row(75, "LATE", "stalling"), row(130, "OK"), row(140, "OK")];
  const resolved = resolveMarketPhase(rows, NOW);
  assert.deepEqual([resolved.phase, resolved.fresh, resolved.reason], ["RISK_OFF", true, "falling"], "a review without a phase does not replace it");
  assert.deepEqual(resolved.changes.map((item) => item.phase), ["RISK_OFF", "LATE", "OK"], "newest first, one entry per change");
  assert.equal(resolved.evaluatedAt, new Date(NOW - 10 * 60_000).toISOString());
  assert.equal(resolveMarketPhase([row(MARKET_PHASE_FRESH_MS / 60_000 + 1, "LATE")], NOW).fresh, false, "older than 45 minutes");
  assert.equal(resolveMarketPhase([row(MARKET_PHASE_FRESH_MS / 60_000 - 1, "LATE")], NOW).fresh, true);
  assert.deepEqual([resolveMarketPhase([], NOW).phase, resolveMarketPhase(null, NOW).fresh], [null, false]);
  assert.equal(resolveMarketPhase([row(1, "OK")], NOW, { historyLimit: 0 }).changes.length, 0);
});

test("only Trend Pullback and Squeeze Breakout are restricted, only in RISK_OFF, only on a fresh phase", () => {
  assert.deepEqual(Object.keys(PHASE_ENTRY_RESTRICTIONS).sort(), ["3.5.1-trend-pullback", "3.6.0-squeeze-breakout"]);
  const fresh = (phase) => resolveMarketPhase([row(5, phase)], NOW);
  assert.equal(phaseBlocksEntry("3.5.1-trend-pullback", fresh("RISK_OFF")), "MARKET_PHASE_RISK_OFF");
  assert.equal(phaseBlocksEntry("3.6.0-squeeze-breakout", fresh("RISK_OFF")), "MARKET_PHASE_RISK_OFF");
  for (const phase of ["OK", "LATE"]) {
    assert.equal(phaseBlocksEntry("3.5.1-trend-pullback", fresh(phase)), null, phase + " does not stop Trend Pullback");
  }
  for (const version of ["3.4.0-deep-dip", "4.0.0-ai-trader", "3.3.0-crash-rebound", "unknown"]) {
    assert.equal(phaseBlocksEntry(version, fresh("RISK_OFF")), null, version + " is never restricted");
  }
  assert.equal(phaseBlocksEntry("3.5.1-trend-pullback", resolveMarketPhase([row(60, "RISK_OFF")], NOW)), null, "stale phase");
  assert.equal(phaseBlocksEntry("3.5.1-trend-pullback", resolveMarketPhase([], NOW)), null, "unknown phase");
  assert.equal(phaseBlocksEntry("3.5.1-trend-pullback", null), null);
});

test("Trend Pullback pauses in RISK_OFF only from 70% of markets down over 24 h; Squeeze Breakout always", () => {
  const at = (down24, phase = "RISK_OFF") => resolveMarketPhase([{ ...row(5, phase), down24 }], NOW);
  for (const down24 of ["70", "93"]) {
    assert.equal(phaseBlocksEntry("3.5.1-trend-pullback", at(down24)), "MARKET_PHASE_RISK_OFF", down24);
  }
  for (const down24 of ["69.9", "55", "0"]) {
    assert.equal(phaseBlocksEntry("3.5.1-trend-pullback", at(down24)), null, down24);
    assert.equal(phaseBlocksEntry("3.6.0-squeeze-breakout", at(down24)), "MARKET_PHASE_RISK_OFF", down24);
  }
  assert.equal(phaseBlocksEntry("3.5.1-trend-pullback", at(null)), "MARKET_PHASE_RISK_OFF", "an unknown number keeps the pause");
  assert.equal(phaseBlocksEntry("3.5.1-trend-pullback", at("90", "LATE")), null, "a high number alone pauses nothing");
  assert.deepEqual(restrictedStrategyVersions(at("60")), ["3.6.0-squeeze-breakout"]);
  assert.deepEqual(restrictedStrategyVersions(at("80")).sort(), ["3.5.1-trend-pullback", "3.6.0-squeeze-breakout"]);
  assert.deepEqual(restrictedStrategyVersions(resolveMarketPhase([], NOW)), []);
});

test("resolveMarketPhase passes the stored market numbers on and tolerates missing ones", () => {
  const now = Date.parse("2026-12-21T23:20:00Z");
  const rows = [
    { started_at: "2026-12-21T23:10:00Z", market_view: "WEAK", market_phase: "RISK_OFF", down24: "93", down4h: "57.4", median6h: "-0.8" },
    { started_at: "2026-12-21T22:40:00Z", market_view: "x", market_phase: "LATE", down24: null, down4h: "", median6h: "abc" }
  ];
  const resolved = resolveMarketPhase(rows, now);
  assert.deepEqual(resolved.numbers, { down24: 93, down4h: 57.4, median6h: -0.8 });
  assert.deepEqual(resolved.changes[1].numbers, { down24: null, down4h: null, median6h: null });
});
