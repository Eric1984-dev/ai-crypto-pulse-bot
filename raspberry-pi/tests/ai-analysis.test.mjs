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
  failContext = false,
  latestXsmomTradeAt = null
} = {}) {
  const markets = marketSymbols.map((symbol, index) => ({
    id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
    symbol,
    enabled: true,
    priority: index + 1
  }));
  const candlesBySymbol = new Map(marketSymbols.map((symbol) => [
    symbol,
    ["4h", "1d"].flatMap((interval) => createCandles(symbol, interval))
  ]));
  const snapshots = marketSymbols.map((symbol) => ({
    symbol,
    price: 120,
    volume: 2000,
    daily_change: 2,
    high_24h: 121,
    low_24h: 99,
    captured_at: new Date(NOW.getTime() - 30_000)
  }));
  const calls = [];
  const persisted = [];
  const logs = [];
  let persistCalls = 0;
  const watchedMarketsRepository = {
    async listEnabled() {
      return markets;
    }
  };
  const aiAnalysisRepository = {
    async listSnapshots() {
      return snapshots;
    },
    async listPaperStrategyContext() {
      if (failContext) {
        throw new Error("strategy context failure");
      }
      return { openPositions: [], latestXsmomTradeAt };
    },
    async listLatestCandles(requestedSymbols, interval, { limit }) {
      calls.push({ symbols: [...requestedSymbols], interval, limit });
      if (interval === failInterval) {
        throw new Error("database failure");
      }
      return requestedSymbols.flatMap((symbol) =>
        candlesBySymbol.get(symbol).filter((candle) => candle.interval === interval)
      );
    },
    async insertDecisions(decisions) {
      persistCalls += 1;
      persisted.push(decisions);
      return { stored: decisions.length, duplicates: 0 };
    }
  };
  return {
    service: createAiAnalysisService({
      watchedMarketsRepository,
      aiAnalysisRepository,
      logger: {
        warn(message) {
          logs.push(JSON.parse(message));
        },
        error(message) {
          logs.push(JSON.parse(message));
        }
      },
      now: () => NOW
    }),
    calls,
    persisted,
    logs,
    get persistCalls() {
      return persistCalls;
    }
  };
}

test("AI service analyzes enabled markets in bounded 4h/1d batches and stores three strategies", async () => {
  const fixture = createFixture({ marketSymbols: MARKET_SYMBOLS });

  const result = await fixture.service.run();

  assert.equal(result.status, "completed");
  assert.equal(result.analyzedMarkets, MARKET_SYMBOLS.length);
  assert.equal(result.decisionsGenerated, MARKET_SYMBOLS.length * PAPER_STRATEGIES.length);
  assert.equal(result.decisionsStored, MARKET_SYMBOLS.length * PAPER_STRATEGIES.length);
  assert.deepEqual(new Set(fixture.calls.map(({ interval }) => interval)), new Set(["4h", "1d"]));
  assert.ok(fixture.calls.every(({ symbols, limit }) => symbols.length <= 4 && limit === 150));
  assert.equal(fixture.persistCalls, 1);
  const decisions = fixture.persisted[0];
  assert.equal(decisions.length, MARKET_SYMBOLS.length * PAPER_STRATEGIES.length);
  assert.deepEqual(
    [...new Set(decisions.map(({ strategy_version }) => strategy_version))].sort(),
    PAPER_STRATEGIES.map(({ version }) => version).sort()
  );
  assert.ok(decisions.every((decision) => decision.interval === AI_DECISION_INTERVAL
    && decision.indicators.interval === AI_DECISION_INTERVAL
    && decision.timestamp === NOW.toISOString()));
  assert.equal(result.waitCount, 0);
});

test("identical inputs produce deterministic IDs across all three strategy versions", async () => {
  const fixture = createFixture();

  await fixture.service.run();
  await fixture.service.run();

  const first = fixture.persisted[0].map(({ id }) => id);
  const second = fixture.persisted[1].map(({ id }) => id);
  assert.deepEqual(second, first);
});

test("strategy errors are logged and do not prevent other strategy decisions from persisting", async () => {
  const fixture = createFixture({ latestXsmomTradeAt: "invalid timestamp" });

  const result = await fixture.service.run();

  assert.equal(result.decisionsGenerated, 3);
  assert.equal(fixture.persistCalls, 1);
  assert.ok(fixture.persisted[0].some(({ strategy_version }) =>
    strategy_version === PAPER_STRATEGIES[0].version
  ));
  assert.ok(fixture.persisted[0].some(({ strategy_version }) =>
    strategy_version === PAPER_STRATEGIES[1].version
  ));
  assert.ok(fixture.persisted[0].find(({ strategy_version }) =>
    strategy_version === PAPER_STRATEGIES[2].version
  ).reason.startsWith("STRATEGY_ERROR"));
  assert.ok(fixture.logs.some(({ event, strategyVersion }) =>
    event === "ai_strategy_signal_failed" && strategyVersion === PAPER_STRATEGIES[2].version
  ));
});

test("a candle read failure fails before decisions are persisted", async () => {
  const fixture = createFixture({ failInterval: "4h" });

  await assert.rejects(fixture.service.run(), /database failure/);
  assert.equal(fixture.persistCalls, 0);
});

test("strategy context errors fail closed before signal generation", async () => {
  const fixture = createFixture({ failContext: true });

  await assert.rejects(fixture.service.run(), /strategy context failure/);
  assert.equal(fixture.persistCalls, 0);
  assert.deepEqual(PAPER_STRATEGY_INTERVALS, ["4h", "1d"]);
});
