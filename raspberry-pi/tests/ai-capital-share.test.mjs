import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_CAPITAL_SHARES, AI_CAPITAL_SHARE_HOLD_MS, aiShareRoomEur, createCapitalShareState, evaluateCapitalShare
} from "../src/services/ai-capital-share.mjs";

const H = 3_600_000;

test("the share follows the market situation: strong 75%, mixed 65%, weak 55%, unknown counts as mixed", () => {
  const at = (down) => evaluateCapitalShare(createCapitalShareState(), { downPercent: down, pausePercent: 55, nowMs: 0 });
  assert.equal(at(20).share, 0.75);
  assert.equal(at(45).share, 0.65);
  assert.equal(at(70).share, 0.55);
  assert.equal(at(null).situation, "MIXED");
  assert.ok(AI_CAPITAL_SHARES.WEAK > 0.5, "the AI always keeps the largest share");
});

test("a change of situation counts only after three hours", () => {
  const state = createCapitalShareState();
  const ev = (down, nowMs) => evaluateCapitalShare(state, { downPercent: down, pausePercent: 55, nowMs });
  assert.equal(ev(20, 0).situation, "STRONG");
  assert.equal(ev(70, 1 * H).situation, "STRONG");
  assert.equal(ev(70, 3 * H).situation, "STRONG");
  assert.equal(ev(70, 1 * H + AI_CAPITAL_SHARE_HOLD_MS).situation, "WEAK");
  // a short flip back resets the timer
  assert.equal(ev(20, 5 * H).situation, "WEAK");
  assert.equal(ev(70, 6 * H).situation, "WEAK");
});

test("the euro room is the share of the capital minus what the AI holds", () => {
  assert.equal(aiShareRoomEur({ share: 0.75, startingBalance: 1000, aiInvestedEur: 300 }), 450);
  assert.equal(aiShareRoomEur({ share: 0.55, startingBalance: 1000, aiInvestedEur: 700 }), 0);
  assert.equal(aiShareRoomEur({ share: NaN, startingBalance: 1000, aiInvestedEur: 0 }), 0);
});
