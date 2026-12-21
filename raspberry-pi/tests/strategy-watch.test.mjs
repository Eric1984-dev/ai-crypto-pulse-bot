import assert from "node:assert/strict";
import test from "node:test";
import {
  applyExecutionOutcomes,
  buildDeepDipWatch,
  buildTrendPullbackWatch,
  STRATEGY_WATCH_MAX_AGE_MS
} from "../src/services/strategy-watch.mjs";
import { AiDecisionsRepository } from "../src/repositories/ai-decisions-repository.mjs";

const NOW = Date.parse("2026-12-14T10:00:00.000Z");
const CYCLE = new Date(NOW - 60_000).toISOString();
const OLDER = new Date(NOW - 6 * 60_000).toISOString();
const DD = "3.4.0-deep-dip";
const TP = "3.5.1-trend-pullback";

function row(strategyVersion, symbol, decision, reason, indicators, createdAt = CYCLE) {
  return {
    symbol,
    decision,
    reason: `${reason}: test.`,
    indicators,
    strategy_version: strategyVersion,
    created_at: createdAt
  };
}

test("Deep Dip watch reports the deepest drop against the 18% trigger", () => {
  const watch = buildDeepDipWatch([
    row(DD, "SOL-EUR", "HOLD", "DEEP_DIP_NOT_CLOSE", { dropPct: 7.2 }),
    row(DD, "ADA-EUR", "HOLD", "DEEP_DIP_WATCHING", { dropPct: 13.5 }, OLDER)
  ], NOW);
  assert.equal(watch.status, "WAITING");
  assert.equal(watch.triggerPct, 18);
  assert.equal(watch.watchPct, 12);
  assert.equal(watch.lookbackHours, 12);
  assert.equal(watch.closest.symbol, "SOL-EUR", "rows from an older cycle are ignored");
  assert.equal(watch.closest.progressPct, 40);
  assert.deepEqual(watch.candidates, []);
  assert.equal(watch.triggeredCount, 0);
  assert.equal(watch.maxSimultaneousTriggers, 4);
  assert.equal(watch.maxOpenPositions, 8);
  assert.equal(watch.minTurnover24hEur, 200_000);
  assert.equal(watch.maxSpreadPercent, 0.25);
  assert.equal(watch.targetPct, 6);
  assert.equal(watch.hardStopPct, 15);
  assert.equal(watch.maxHoldHours, 48);
});

test("Deep Dip watch takes the simultaneous trigger count from the engine", () => {
  const watch = buildDeepDipWatch([
    row(DD, "SOL-EUR", "HOLD", "DEEP_DIP_MARKET_WIDE_CRASH", { dropPct: 21, simultaneousTriggers: 6 }),
    row(DD, "ADA-EUR", "HOLD", "DEEP_DIP_MARKET_WIDE_CRASH", { dropPct: 19, simultaneousTriggers: 6 })
  ], NOW);
  assert.equal(watch.triggeredCount, 6, "the engine counts coins that were not recorded");
  assert.equal(buildDeepDipWatch([], NOW).triggeredCount, null);
});

test("Deep Dip watch lists close coins, a buy, and held positions", () => {
  const close = buildDeepDipWatch([
    row(DD, "SOL-EUR", "HOLD", "DEEP_DIP_WATCHING", { dropPct: 14 }),
    row(DD, "ADA-EUR", "HOLD", "DEEP_DIP_WATCHING", { dropPct: 16.2 }),
    row(DD, "XRP-EUR", "HOLD", "DEEP_DIP_POSITION_HELD", { dropPct: 20 })
  ], NOW);
  assert.equal(close.status, "CLOSE");
  assert.deepEqual(close.candidates.map(({ symbol }) => symbol), ["ADA-EUR", "SOL-EUR"]);
  assert.equal(close.closest.symbol, "ADA-EUR", "held positions are not candidates");
  assert.equal(close.heldCount, 1);

  const buying = buildDeepDipWatch([
    row(DD, "SOL-EUR", "BUY", "DEEP_DIP_TRIGGERED", { dropPct: 19 })
  ], NOW);
  assert.equal(buying.status, "BUYING");
  assert.equal(buying.closest.progressPct, 100);
});

test("Trend Pullback watch shows the Bitcoin trend, rising coins and the RSI distance", () => {
  const watch = buildTrendPullbackWatch([
    row(TP, "BTC-EUR", "HOLD", "TREND_PULLBACK_NO_SIGNAL", {
      regimeOn: true, regimeAvailable: true, btcClose: 90000, btcSma144h: 88000, risingCount: 7,
      risePct: null, rsi: null
    }),
    row(TP, "SOL-EUR", "HOLD", "TREND_PULLBACK_WATCHING", {
      regimeOn: true, risePct: 14, rsi: 41.5, previousRsi: 44
    }),
    row(TP, "ADA-EUR", "HOLD", "TREND_PULLBACK_WATCHING", {
      regimeOn: true, risePct: 22, rsi: 39, previousRsi: 38
    })
  ], NOW);
  assert.equal(watch.status, "CLOSE");
  assert.deepEqual(watch.regime, { on: true, available: true, btcClose: 90000, btcAverage: 88000 });
  assert.equal(watch.risingCount, 7);
  assert.deepEqual(watch.candidates.map(({ symbol }) => symbol), ["ADA-EUR", "SOL-EUR"]);
  assert.equal(watch.candidates[0].progressPct, 86, "RSI 39 is 6 of the 7 points from 45 to 38");
  assert.equal(watch.candidates[0].rsiFalling, false);
  assert.equal(watch.candidates[1].progressPct, 50);
  assert.equal(watch.trailingStopPct, 4);
  assert.deepEqual([watch.tightTrailFromGainPct, watch.tightTrailPct, watch.tighterTrailFromGainPct, watch.tighterTrailPct,
    watch.floorBreakEvenFromGainPct, watch.floorBreakEvenPct, watch.floorProfitFromGainPct, watch.floorProfitPct], [6, 3, 10, 2.5, 999, 0.7, 999, 2]);
  assert.equal(watch.hardStopPct, 6);
  assert.equal(watch.maxHoldHours, 144);
  assert.equal(watch.maxOpenPositions, 8);
  assert.equal(watch.minTurnover24hEur, 200_000);
});

test("a BUY signal the executor skipped is not BUYING: the watch drops to CLOSE and lists it", () => {
  const buying = buildTrendPullbackWatch([
    row(TP, "BTC-EUR", "HOLD", "TREND_PULLBACK_NO_SIGNAL", { regimeOn: true, regimeAvailable: true, btcClose: 90000, btcSma144h: 88000, risingCount: 7 }),
    row(TP, "TAO-EUR", "BUY", "TREND_PULLBACK_BUY", { regimeOn: true, risePct: 14, rsi: 36, previousRsi: 40 }),
    row(TP, "LINK-EUR", "BUY", "TREND_PULLBACK_BUY", { regimeOn: true, risePct: 12, rsi: 35, previousRsi: 39 })
  ], NOW);
  assert.equal(buying.status, "BUYING");
  const after = new Date(NOW - 30_000).toISOString();
  const skipped = (symbol, reasonCode) => ({ symbol, outcome: "SKIPPED", reasonCode, evaluatedAt: after });
  // Both signals skipped: nothing is being bought.
  const blocked = applyExecutionOutcomes(buying, [skipped("TAO-EUR", "COOLDOWN_ACTIVE"), skipped("LINK-EUR", "MARKET_OCCUPIED_BY_OTHER_STRATEGY")]);
  assert.equal(blocked.status, "CLOSE");
  assert.deepEqual(blocked.blockedBuys.map(({ symbol, reasonCode }) => [symbol, reasonCode]),
    [["LINK-EUR", "MARKET_OCCUPIED_BY_OTHER_STRATEGY"], ["TAO-EUR", "COOLDOWN_ACTIVE"]]);
  // One signal still executable, or executed: still BUYING.
  assert.equal(applyExecutionOutcomes(buying, [skipped("TAO-EUR", "COOLDOWN_ACTIVE")]).status, "BUYING");
  assert.equal(applyExecutionOutcomes(buying, [skipped("TAO-EUR", "COOLDOWN_ACTIVE"),
    { symbol: "LINK-EUR", outcome: "EXECUTED", reasonCode: "TRADE_EXECUTED", evaluatedAt: after }]).status, "BUYING");
  // Outcomes older than the analysis (the executor has not looked at it yet), unreadable outcomes and
  // non-BUYING watches change nothing.
  const stale = [skipped("TAO-EUR", "COOLDOWN_ACTIVE"), skipped("LINK-EUR", "COOLDOWN_ACTIVE")]
    .map((item) => ({ ...item, evaluatedAt: new Date(NOW - 10 * 60_000).toISOString() }));
  assert.equal(applyExecutionOutcomes(buying, stale), buying);
  assert.equal(applyExecutionOutcomes(buying, null), buying);
  assert.equal(applyExecutionOutcomes(blocked, []), blocked);
});

test("Trend Pullback watch is blocked while Bitcoin trades below its average", () => {
  const watch = buildTrendPullbackWatch([
    row(TP, "BTC-EUR", "HOLD", "TREND_PULLBACK_NO_SIGNAL", { regimeOn: false, risingCount: 2 }),
    row(TP, "SOL-EUR", "HOLD", "TREND_PULLBACK_REGIME_OFF", { regimeOn: false, risePct: 15, rsi: 30 })
  ], NOW);
  assert.equal(watch.status, "BLOCKED");
  assert.equal(watch.regime.on, false);
  assert.equal(watch.candidates[0].progressPct, 100);
});

test("watches report missing or stale analysis as unavailable", () => {
  assert.equal(buildDeepDipWatch([], NOW).reason, "NO_DECISIONS");
  const stale = new Date(NOW - STRATEGY_WATCH_MAX_AGE_MS - 1).toISOString();
  const watch = buildTrendPullbackWatch([
    row(TP, "BTC-EUR", "HOLD", "TREND_PULLBACK_NO_SIGNAL", { regimeOn: true }, stale)
  ], NOW);
  assert.equal(watch.status, "UNAVAILABLE");
  assert.equal(watch.reason, "STALE_DECISIONS");
  assert.equal(buildDeepDipWatch([row(TP, "BTC-EUR", "HOLD", "X", {})], NOW).status, "UNAVAILABLE",
    "decisions of another strategy do not count");
});

test("listRecentForStrategy runs one bounded read-only query per strategy", async () => {
  const queries = [];
  const pool = {
    async connect() {
      return {
        async query(sql, values) {
          queries.push({ sql, values });
          if (/^\s*(BEGIN|COMMIT|ROLLBACK|SET)/i.test(sql)) {
            return { rows: [] };
          }
          return {
            rows: [{
              id: "00000000-0000-4000-8000-000000000001",
              symbol: "SOL-EUR",
              decision: "HOLD",
              confidence: "0",
              reason: "DEEP_DIP_NOT_CLOSE: test.",
              indicators: { dropPct: 5 },
              strategy_name: "CryptoPulse Deep Dip 15m",
              strategy_version: DD,
              created_at: new Date(CYCLE)
            }]
          };
        },
        release() {}
      };
    }
  };
  const repository = new AiDecisionsRepository(pool, { logger: { error() {}, warn() {} } });
  const rows = await repository.listRecentForStrategy({ strategyVersion: DD, since: new Date(NOW - 60_000) });
  assert.equal(rows[0].symbol, "SOL-EUR");
  const select = queries.find(({ sql }) => /DISTINCT ON/.test(sql));
  assert.match(select.sql, /strategy_version = \$1/);
  assert.match(select.sql, /LIMIT \$3/);
  assert.deepEqual(select.values, [DD, new Date(NOW - 60_000).toISOString(), 200]);
  await assert.rejects(repository.listRecentForStrategy({ strategyVersion: "x'; drop", since: new Date() }),
    TypeError);
});
