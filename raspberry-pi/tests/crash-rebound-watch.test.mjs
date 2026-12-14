import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCrashReboundWatch,
  CRASH_REBOUND_WATCH_MAX_AGE_MS
} from "../src/services/crash-rebound-watch.mjs";
import { CRASH_REBOUND_STRATEGY_VERSION } from "../src/services/paper-strategy-engine.mjs";
import { readSafeAgentErrorMessage } from "../src/repositories/runtime-status-repository.mjs";

const NOW = Date.parse("2026-12-14T08:05:00.000Z");
const AT = "2026-12-14T08:00:00.000Z";

function decision(symbol, rank, overrides = {}, indicatorOverrides = {}) {
  return {
    symbol,
    decision: "HOLD",
    reason: "CRASH_REBOUND_NO_TRIGGER: CryptoPulse Crash Rebound 1h (3.3.0-crash-rebound).",
    strategy_version: CRASH_REBOUND_STRATEGY_VERSION,
    created_at: AT,
    indicators: {
      btcDrawdownPct: -5,
      btcClose: 45000,
      btcHigh72h: 47368.42,
      btcTriggerPrice: 37894.74,
      bounceTargetPrice: null,
      episodeArmed: false,
      episodeLow: null,
      armedUntil: null,
      rank,
      reboundPct: 10 - rank,
      ...indicatorOverrides
    },
    ...overrides
  };
}

test("watch reports the distance to the crash trigger and ranks the would-be basket", () => {
  const rows = ["SOL-EUR", "XRP-EUR", "BTC-EUR", "ETH-EUR", "ADA-EUR", "DOT-EUR"]
    .map((symbol, index) => decision(symbol, index + 1));
  const watch = buildCrashReboundWatch(rows, NOW);
  assert.equal(watch.status, "WAITING");
  assert.equal(watch.btc.drawdownPct, -5);
  assert.equal(watch.btc.distanceToTriggerPct, 15.79);
  assert.deepEqual(watch.candidates.map(({ symbol, inBasket }) => [symbol, inBasket]), [
    ["SOL-EUR", true], ["XRP-EUR", true], ["BTC-EUR", true],
    ["ETH-EUR", true], ["ADA-EUR", true], ["DOT-EUR", false]
  ]);
  assert.equal(watch.evaluatedAt, AT);
});

test("watch states follow the engine: armed, triggered, in position, unavailable, stale", () => {
  const armed = buildCrashReboundWatch([decision("SOL-EUR", 1, {}, {
    btcDrawdownPct: -22, episodeArmed: true, episodeLow: 36000, bounceTargetPrice: 37080
  })], NOW);
  assert.equal(armed.status, "ARMED");
  assert.equal(armed.btc.bounceTargetPrice, 37080);

  const triggered = buildCrashReboundWatch([
    decision("SOL-EUR", 1, { decision: "BUY", reason: "CRASH_REBOUND_TRIGGERED: x" })
  ], NOW);
  assert.equal(triggered.status, "TRIGGERED");

  const held = buildCrashReboundWatch([
    decision("SOL-EUR", 1, { reason: "CRASH_REBOUND_POSITION_HELD: x" })
  ], NOW);
  assert.equal(held.status, "IN_POSITION");

  const unavailable = buildCrashReboundWatch([decision("SOL-EUR", null, {
    decision: "WAIT", reason: "CRASH_REBOUND_STALE_BTC_CANDLES: x"
  }, { btcDrawdownPct: null })], NOW);
  assert.equal(unavailable.status, "UNAVAILABLE");
  assert.equal(unavailable.reason, "CRASH_REBOUND_STALE_BTC_CANDLES");

  const stale = buildCrashReboundWatch([decision("SOL-EUR", 1)],
    Date.parse(AT) + CRASH_REBOUND_WATCH_MAX_AGE_MS + 1);
  assert.equal(stale.status, "UNAVAILABLE");
  assert.equal(stale.reason, "STALE_DECISIONS");

  assert.equal(buildCrashReboundWatch([], NOW).reason, "NO_DECISIONS");
  assert.equal(buildCrashReboundWatch([decision("SOL-EUR", 1, {
    strategy_version: "3.1.0-ema-1h"
  })], NOW).status, "UNAVAILABLE", "other strategies are ignored");
});

test("only fixed, sanitized agent error sentences reach the dashboard", () => {
  assert.equal(
    readSafeAgentErrorMessage("Runtime cycle failed during ai-analysis (POSTGRES_READ_FAILED)."),
    "Runtime cycle failed during ai-analysis (POSTGRES_READ_FAILED)."
  );
  for (const unsafe of [
    "password=secret@host",
    "connect ECONNREFUSED 127.0.0.1:5432 \"quoted\"",
    "x".repeat(201),
    "",
    null
  ]) {
    assert.equal(readSafeAgentErrorMessage(unsafe), null);
  }
});
