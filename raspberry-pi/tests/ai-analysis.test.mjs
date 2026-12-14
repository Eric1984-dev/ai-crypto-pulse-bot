import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_DECISION_INTERVAL,
  PAPER_STRATEGIES,
  PAPER_STRATEGY_INTERVALS
} from "../src/services/ai-engine.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";
import { createAiAnalysisService } from "../src/services/ai-analysis-service.mjs";

const NOW = new Date("2026-03-20T12:00:00.000Z");
const MARKET_SYMBOLS = ["BTC-EUR", "ETH-EUR", "SOL-EUR", "ADA-EUR", "XRP-EUR"];

function createCandles(symbol, interval, count = 60) {
  const intervalMs = CANDLE_INTERVAL_MS[interval];
  const latestStart = Math.floor(NOW.getTime() / intervalMs) * intervalMs - intervalMs;
  return Array.from({ length: count }, (_, index) => {
    const close = 100 + index * 0.3;
    return {
      symbol,
      interval,
      open: close - 0.05,
      high: close + 0.5,
      low: close - 0.5,
      close,
      volume: interval === "1d" ? 2000 : index === count - 1 ? 200 : 100,
      timestamp: new Date(latestStart - (count - index - 1) * intervalMs)
    };
  });
}

function createFixture({
  marketSymbols = ["SOL-EUR"],
  failInterval = null,
  failError = null,
  failContext = false,
  latestXsmomTradeAt = null,
  lastXsmomRebalanceAt = null,
  xsmomRebalanceClockMode = "legacy",
  persistResult = null,
  snapshotAgeMs = 5_000,
  nowValues = null,
  refreshMarketSnapshots = null,
  staleCandles = false
} = {}) {
  const markets = marketSymbols.map((symbol, index) => ({
    id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
    symbol,
    enabled: true,
    priority: index + 1
  }));
  const candlesBySymbol = new Map(marketSymbols.map((symbol) => [
    symbol,
    PAPER_STRATEGY_INTERVALS.flatMap((interval) => createCandles(symbol, interval))
      .map((candle) => staleCandles
        ? { ...candle, timestamp: new Date(candle.timestamp.getTime() - 30 * 24 * 60 * 60 * 1000) }
        : candle)
  ]));
  const snapshots = marketSymbols.map((symbol) => ({
    symbol,
    price: 120,
    volume: 6000,
    daily_change: 2,
    high_24h: 121,
    low_24h: 99,
    bid: 119.95,
    ask: 120.05,
    captured_at: new Date(NOW.getTime() - snapshotAgeMs)
  }));
  const calls = [];
  const persisted = [];
  const analysisRuns = [];
  const completedRuns = [];
  const failedRuns = [];
  const logs = [];
  const events = [];
  let persistCalls = 0;
  let nowIndex = 0;
  const watchedMarketsRepository = {
    async listEnabled() {
      return markets;
    }
  };
  const aiAnalysisRepository = {
    async startAnalysisRun(run) {
      analysisRuns.push(run);
    },
    async completeAnalysisRun(run) {
      completedRuns.push(run);
    },
    async failAnalysisRun(run) {
      failedRuns.push(run);
    },
    async listSnapshots() {
      events.push("read-snapshots");
      return snapshots;
    },
    async listPaperStrategyContext({ xsmomRebalanceClockMode: requestedClockMode } = {}) {
      events.push("read-strategy-context");
      if (failContext) {
        throw new Error("strategy context failure");
      }
      return {
        openPositions: [],
        latestXsmomTradeAt,
        lastXsmomRebalanceAt,
        requestedClockMode
      };
    },
    async listLatestCandles(requestedSymbols, interval, { limit, batchIndex }) {
      calls.push({ symbols: [...requestedSymbols], interval, limit, batchIndex });
      events.push(`read-candles:${batchIndex}:${interval}`);
      if (interval === failInterval) {
        throw failError || new Error("database failure");
      }
      return requestedSymbols.flatMap((symbol) =>
        candlesBySymbol.get(symbol).filter((candle) => candle.interval === interval)
      );
    },
    async insertDecisions(decisions, context) {
      persistCalls += 1;
      persisted.push({ decisions, context });
      return persistResult || { stored: decisions.length, duplicates: 0 };
    }
  };
  return {
    service: createAiAnalysisService({
      watchedMarketsRepository,
      aiAnalysisRepository,
      refreshMarketSnapshots,
      xsmomRebalanceClockMode,
      activeStrategyVersions: PAPER_STRATEGIES.map(({ version }) => version),
      logger: {
        info(message) {
          logs.push(JSON.parse(message));
        },
        warn(message) {
          logs.push(JSON.parse(message));
        },
        error(message) {
          logs.push(JSON.parse(message));
        }
      },
      now: () => {
        const value = nowValues?.[Math.min(nowIndex, nowValues.length - 1)] ?? NOW;
        nowIndex += 1;
        return value;
      },
      strategyFingerprint: async () => "a".repeat(64)
    }),
    snapshots,
    calls,
    persisted,
    analysisRuns,
    completedRuns,
    failedRuns,
    logs,
    events,
    get persistCalls() {
      return persistCalls;
    }
  };
}

// Deep Dip and Trend Pullback record decisions only for markets near their trigger; the flat fixture markets
// are quiet, so every other strategy decides once per market.
const DECIDING_STRATEGIES = PAPER_STRATEGIES.filter(({ version }) =>
  !["3.4.0-deep-dip", "3.5.1-trend-pullback"].includes(version));
// Trend Pullback always records one BTC-EUR row with its Bitcoin regime for the dashboard.
// (Deep Dip's deepest-drop row needs 97 contiguous 15m candles, which the fixture lacks.)
const REFERENCE_ROWS = 1;

test("AI service analyzes enabled markets in bounded strategy-interval batches", async () => {
  const fixture = createFixture({ marketSymbols: MARKET_SYMBOLS });

  const result = await fixture.service.run();

  assert.equal(result.status, "completed");
  assert.match(result.analysisRunId, /^[0-9a-f-]{36}$/i);
  assert.equal(result.strategyHash, "a".repeat(64));
  assert.equal(result.analyzedMarkets, MARKET_SYMBOLS.length);
  assert.equal(result.decisionsGenerated,
    MARKET_SYMBOLS.length * DECIDING_STRATEGIES.length + REFERENCE_ROWS);
  assert.equal(result.decisionsStored,
    MARKET_SYMBOLS.length * DECIDING_STRATEGIES.length + REFERENCE_ROWS);
  assert.deepEqual(new Set(fixture.calls.map(({ interval }) => interval)),
    new Set(PAPER_STRATEGY_INTERVALS));
  assert.ok(fixture.calls.every(({ symbols, limit }) => symbols.length <= 4 && limit === 150));
  assert.deepEqual(
    [...new Set(fixture.calls.map(({ batchIndex }) => batchIndex))],
    Array.from({ length: Math.ceil(MARKET_SYMBOLS.length / 4) }, (_, index) => index)
  );
  assert.equal(fixture.persistCalls, 1);
  const { decisions, context } = fixture.persisted[0];
  assert.equal(decisions.length, MARKET_SYMBOLS.length * DECIDING_STRATEGIES.length + REFERENCE_ROWS);
  assert.equal(context.analysisRunId, result.analysisRunId);
  assert.deepEqual(
    [...new Set(decisions.map(({ strategy_version }) => strategy_version))].sort(),
    [...DECIDING_STRATEGIES.map(({ version }) => version), "3.5.1-trend-pullback"].sort()
  );
  assert.deepEqual(
    decisions.filter(({ strategy_version }) => strategy_version === "3.5.1-trend-pullback")
      .map(({ symbol }) => symbol),
    ["BTC-EUR"]
  );
  assert.ok(decisions.every((decision) => decision.interval === AI_DECISION_INTERVAL
    && decision.indicators.interval === AI_DECISION_INTERVAL
    && decision.timestamp === NOW.toISOString()
    && decision.analysis_run_id === result.analysisRunId
    && decision.market_price === 120
    && decision.market_snapshot_at.getTime() === NOW.getTime() - 5_000
    && decision.market_bid === 119.95
    && decision.market_ask === 120.05));
  assert.equal(fixture.analysisRuns.length, 1);
  assert.equal(fixture.analysisRuns[0].strategyHash, result.strategyHash);
  assert.deepEqual(fixture.completedRuns[0].marketUniverse, MARKET_SYMBOLS);
  assert.equal(fixture.failedRuns.length, 0);
  assert.equal(result.staleMarketDataDecisions, 0);
  assert.deepEqual(result.snapshotAgeMs, {
    snapshotCount: MARKET_SYMBOLS.length,
    average: 5_000,
    p95: 5_000,
    max: 5_000
  });
  assert.ok(result.snapshotAgeMs.max < 15_000);
  assert.deepEqual(fixture.logs.find(({ event }) =>
    event === "ai_market_snapshot_freshness"), {
    event: "ai_market_snapshot_freshness",
    component: "ai-analysis-service",
    analysisRunId: result.analysisRunId,
    evaluatedAt: NOW.toISOString(),
    snapshotCount: MARKET_SYMBOLS.length,
    snapshotAgeMs: { average: 5_000, p95: 5_000, max: 5_000 },
    staleMarketDataDecisions: 0
  });
});

test("snapshot data that ages past one minute during analysis is still blocked", async () => {
  const fixture = createFixture({
    snapshotAgeMs: 30_000,
    nowValues: [
      NOW,
      new Date(NOW.getTime() + 31_000),
      new Date(NOW.getTime() + 32_000)
    ]
  });

  const result = await fixture.service.run();

  assert.equal(result.snapshotAgeMs.max, 61_000);
  assert.equal(result.staleMarketDataDecisions, 2);
  assert.ok(fixture.persisted[0].decisions.some(({ decision, reason }) =>
    decision === "WAIT" && reason.startsWith("STALE_MARKET_DATA:")));
  const freshnessLog = fixture.logs.find(({ event }) =>
    event === "ai_market_snapshot_freshness");
  assert.equal(freshnessLog.staleMarketDataDecisions, 2);
  assert.equal(freshnessLog.snapshotAgeMs.max, 61_000);
});

test("runtime refreshes quotes after candle reads and before strategy evaluation", async () => {
  const fixture = createFixture({
    refreshMarketSnapshots: async () => {
      fixture.events.push("refresh-market-snapshots");
      for (const snapshot of fixtureSnapshots) {
        snapshot.captured_at = new Date(NOW.getTime() - 5_000);
      }
      return { status: "completed" };
    }
  });
  const fixtureSnapshots = fixture.snapshots;

  const result = await fixture.service.run();

  const lastCandleReadIndex = fixture.events.map((event) => event.startsWith("read-candles:"))
    .lastIndexOf(true);
  const refreshIndex = fixture.events.indexOf("refresh-market-snapshots");
  const snapshotReadIndex = fixture.events.indexOf("read-snapshots");
  assert.ok(lastCandleReadIndex < refreshIndex);
  assert.ok(refreshIndex < snapshotReadIndex);
  assert.equal(result.snapshotAgeMs.max, 5_000);
  assert.equal(result.staleMarketDataDecisions, 0);
  assert.equal(fixture.persisted[0].decisions[0].market_snapshot_at.getTime(),
    NOW.getTime() - 5_000);
});

test("identical inputs produce deterministic IDs across all three strategy versions", async () => {
  const fixture = createFixture();

  await fixture.service.run();
  await fixture.service.run();

  const first = fixture.persisted[0].decisions.map(({ id }) => id);
  const second = fixture.persisted[1].decisions.map(({ id }) => id);
  assert.deepEqual(second, first);
  assert.notEqual(fixture.analysisRuns[0].analysisRunId, fixture.analysisRuns[1].analysisRunId);
  assert.equal(fixture.failedRuns.length, 0);
});

test("strategy errors are logged and do not prevent other strategy decisions from persisting", async () => {
  const fixture = createFixture({ latestXsmomTradeAt: "invalid timestamp" });

  const result = await fixture.service.run();

  assert.equal(result.decisionsGenerated, DECIDING_STRATEGIES.length);
  assert.equal(fixture.persistCalls, 1);
  assert.ok(fixture.persisted[0].decisions.some(({ strategy_version }) =>
    strategy_version === PAPER_STRATEGIES[0].version
  ));
  assert.ok(fixture.persisted[0].decisions.some(({ strategy_version }) =>
    strategy_version === PAPER_STRATEGIES[1].version
  ));
  assert.ok(fixture.persisted[0].decisions.find(({ strategy_version }) =>
    strategy_version === PAPER_STRATEGIES[2].version
  ).reason.startsWith("STRATEGY_ERROR"));
  assert.ok(fixture.logs.some(({ event, strategyVersion }) =>
    event === "ai_strategy_signal_failed" && strategyVersion === PAPER_STRATEGIES[2].version
  ));
  assert.equal(fixture.completedRuns[0].xsmomRebalance, undefined);
});

test("persistent XSMOM clock advances only after a complete rebalance decision set", async () => {
  const fixture = createFixture({
    marketSymbols: MARKET_SYMBOLS,
    xsmomRebalanceClockMode: "persistent",
    lastXsmomRebalanceAt: null,
    latestXsmomTradeAt: new Date(NOW.getTime() - 60_000)
  });

  const result = await fixture.service.run();

  assert.equal(result.xsmomRebalanceDue, true);
  assert.equal(fixture.completedRuns[0].xsmomRebalance.clockMode, "persistent");
  assert.equal(fixture.completedRuns[0].xsmomRebalance.rebalanceDue, true);
  assert.equal(
    fixture.completedRuns[0].xsmomRebalance.decisionCount,
    MARKET_SYMBOLS.length
  );
  const clockLog = fixture.logs.find(({ event }) => event === "ai_xsmom_rebalance_clock");
  assert.equal(clockLog.mode, "persistent");
  assert.equal(clockLog.lastClockTimestamp, null);
  assert.equal(clockLog.stateUpdateRequested, true);
});

test("persistent XSMOM clock does not advance when no market was evaluated", async () => {
  const fixture = createFixture({
    marketSymbols: MARKET_SYMBOLS,
    xsmomRebalanceClockMode: "persistent",
    lastXsmomRebalanceAt: null,
    staleCandles: true
  });

  const result = await fixture.service.run();

  assert.equal(result.status, "completed");
  assert.equal(result.xsmomRebalanceDue, true);
  assert.equal(fixture.completedRuns.length, 1);
  assert.equal(fixture.completedRuns[0].xsmomRebalance, undefined);
  const clockLog = fixture.logs.find(({ event }) => event === "ai_xsmom_rebalance_clock");
  assert.equal(clockLog.eligibleMarketCount, 0);
  assert.equal(clockLog.stateUpdateRequested, false);
});

test("failed analysis does not complete or advance the persistent XSMOM clock", async () => {
  const fixture = createFixture({
    failInterval: "1h",
    xsmomRebalanceClockMode: "persistent",
    lastXsmomRebalanceAt: null
  });

  await assert.rejects(fixture.service.run(), /database failure/);

  assert.equal(fixture.completedRuns.length, 0);
  assert.equal(fixture.failedRuns.length, 1);
});

test("incomplete persisted decision set fails instead of advancing the XSMOM clock", async () => {
  const fixture = createFixture({
    xsmomRebalanceClockMode: "persistent",
    lastXsmomRebalanceAt: null,
    persistResult: { stored: DECIDING_STRATEGIES.length - 1, duplicates: 0 }
  });

  await assert.rejects(fixture.service.run(), { code: "AI_ANALYSIS_DECISION_SET_INCOMPLETE" });

  assert.equal(fixture.completedRuns.length, 0);
  assert.equal(fixture.failedRuns.length, 1);
});

test("a candle read failure fails before decisions are persisted", async () => {
  const fixture = createFixture({ failInterval: "1h" });

  await assert.rejects(fixture.service.run(), /database failure/);
  assert.equal(fixture.persistCalls, 0);
  assert.equal(fixture.failedRuns.length, 1);
  assert.equal(fixture.failedRuns[0].failureCode, "AI_ANALYSIS_FAILED");
});

test("a PostgreSQL read failure persists a composite failure code and logs its cause", async () => {
  const failError = Object.assign(
    new Error("A PostgreSQL read operation failed.", {
      cause: new Error("Query read timeout")
    }),
    { code: "POSTGRES_READ_FAILED", operationName: "ai_analysis_candles_1h_batch_0_size_4" }
  );
  const fixture = createFixture({ failInterval: "1h", failError });

  await assert.rejects(fixture.service.run(), { code: "POSTGRES_READ_FAILED" });

  assert.equal(
    fixture.failedRuns[0].failureCode,
    "POSTGRES_READ_FAILED__POSTGRES_QUERY_TIMEOUT"
  );
  const log = fixture.logs.find(({ event }) => event === "ai_analysis_run_failed");
  assert.equal(log.operationName, "ai_analysis_candles_1h_batch_0_size_4");
  assert.equal(log.failureCode, "POSTGRES_READ_FAILED__POSTGRES_QUERY_TIMEOUT");
  assert.ok(Number.isInteger(log.durationMs) && log.durationMs >= 0);
});

test("strategy context errors fail closed before signal generation", async () => {
  const fixture = createFixture({ failContext: true });

  await assert.rejects(fixture.service.run(), /strategy context failure/);
  assert.equal(fixture.persistCalls, 0);
  assert.equal(fixture.failedRuns.length, 1);
  assert.deepEqual(PAPER_STRATEGY_INTERVALS, ["5m", "15m", "1h", "1d"]);
});
