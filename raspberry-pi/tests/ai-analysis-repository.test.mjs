import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_DECISION_WRITE_QUERY_TIMEOUT_MS,
  AI_DECISION_WRITE_BATCH_SIZE,
  AiAnalysisRepository
} from "../src/repositories/ai-analysis-repository.mjs";

const logger = { error() {} };
const ANALYSIS_RUN_ID = "00000000-0000-4000-8000-000000000099";

function createPool({ query, queryTimeoutMs } = {}) {
  const calls = [];
  const client = {
    ...(queryTimeoutMs === undefined
      ? {}
      : { connectionParameters: { query_timeout: queryTimeoutMs } }),
    async query(input, values = []) {
      const queryConfig = typeof input === "object" ? input : null;
      const sql = queryConfig ? queryConfig.text : input;
      const queryValues = queryConfig ? queryConfig.values || [] : values;
      calls.push({
        sql,
        values: queryValues,
        ...(queryConfig ? { queryConfig } : {})
      });
      if (query) {
        return query(sql, queryValues);
      }
      return { rows: [], rowCount: 0 };
    },
    release(error) {
      calls.push({ sql: "RELEASE", values: error ? [error.code] : [] });
    }
  };
  return {
    calls,
    async connect() {
      return client;
    }
  };
}

function decision(index = 1) {
  return {
    id: `00000000-0000-8000-8000-${String(index).padStart(12, "0")}`,
    symbol: "BTC-EUR",
    interval: "1h",
    decision: "BUY",
    confidence: 75.25,
    indicators: {
      interval: "1h",
      timeframes: { "1d": { trend: { direction: "bullish" } } }
    },
    reason: "Daily trend and confirmation are positive.",
    timestamp: "2026-03-20T12:00:00.000Z",
    strategy_name: "CryptoPulse EMA 1h",
    strategy_version: "3.1.0-ema-1h",
    market_price: 100,
    market_snapshot_at: "2026-03-20T11:59:30.000Z",
    market_bid: 99.9,
    market_ask: 100.1
  };
}

test("AI reads use bounded parameterized queries with explicit source columns", async () => {
  const pool = createPool({
    query: async (sql, values) => {
      if (sql.includes('FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market')) {
        return { rows: [{ symbol: "BTC-EUR", price: "100" }] };
      }
      if (sql.includes('FROM unnest($1::text[])')) {
        return { rows: [{ symbol: "BTC-EUR", interval: "1m", close: "100" }] };
      }
      return { rows: [] };
    }
  });
  const repository = new AiAnalysisRepository(pool, { logger });

  const snapshots = await repository.listSnapshots(["BTC-EUR"]);
  const candles = await repository.listLatestCandles(["BTC-EUR"], "1m");
  const snapshotQuery = pool.calls.find(({ sql }) =>
    sql.includes('FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market'));
  const candleQuery = pool.calls.find(({ sql }) => sql.includes("FROM unnest($1::text[])"));

  assert.equal(snapshots.length, 1);
  assert.equal(candles.length, 1);
  assert.deepEqual(snapshotQuery.values, [["BTC-EUR"], 500]);
  assert.deepEqual(candleQuery.values, [["BTC-EUR"], "1m", 150]);
  assert.match(snapshotQuery.sql, /watched_market\.enabled IS TRUE/);
  assert.match(snapshotQuery.sql, /market_data\.bid/);
  assert.match(snapshotQuery.sql, /market_data\.ask/);
  assert.match(candleQuery.sql, /stored_candle\."timestamp" DESC/);
  assert.match(candleQuery.sql, /LIMIT \$3/);
  assert.ok(pool.calls.every(({ sql }) => !/SELECT\s+\*/i.test(sql)));
});

test("AI read failures identify the operation without logging query values", async () => {
  const logs = [];
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes('FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market')) {
        throw Object.assign(new Error("private query details"), {
          code: "POSTGRES_QUERY_TIMEOUT"
        });
      }
      return { rows: [] };
    }
  });
  const repository = new AiAnalysisRepository(pool, {
    logger: { error: (message) => logs.push(JSON.parse(message)) }
  });

  await assert.rejects(repository.listSnapshots(["BTC-EUR"]));

  assert.equal(logs.length, 1);
  assert.equal(logs[0].operationName, "ai_analysis_market_snapshots");
  assert.ok(Number.isInteger(logs[0].durationMs));
  assert.doesNotMatch(JSON.stringify(logs[0]), /BTC-EUR|private query details/);
});

test("candle read failures identify interval and batch ordinal without logging symbols", async () => {
  const logs = [];
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes("FROM unnest($1::text[])")) {
        throw Object.assign(new Error("private query details"), {
          code: "POSTGRES_QUERY_TIMEOUT"
        });
      }
      return { rows: [] };
    }
  });
  const repository = new AiAnalysisRepository(pool, {
    logger: { error: (message) => logs.push(JSON.parse(message)) }
  });

  await assert.rejects(repository.listLatestCandles(["BTC-EUR"], "1d", { batchIndex: 12 }));

  assert.equal(logs.length, 1);
  assert.equal(logs[0].operationName, "ai_analysis_candles_1d_batch_12_size_1");
  assert.ok(Number.isInteger(logs[0].durationMs));
  assert.doesNotMatch(JSON.stringify(logs[0]), /BTC-EUR|private query details/);
});

test("analysis run lifecycle persists the strategy fingerprint and explicit terminal state", async () => {
  const pool = createPool({
    query: async (sql) => sql.includes("UPDATE public.\"AI_Crypto_Bot_Analysis_Runs\"")
      ? { rows: [{ analysis_run_id: ANALYSIS_RUN_ID }], rowCount: 1 }
      : { rows: [], rowCount: 1 }
  });
  const repository = new AiAnalysisRepository(pool, { logger });
  const startedAt = new Date("2026-03-20T12:00:00.000Z");
  await repository.startAnalysisRun({
    analysisRunId: ANALYSIS_RUN_ID,
    startedAt,
    strategyHash: "a".repeat(64),
    strategyVersions: [{ name: "CryptoPulse EMA 1h", version: "3.1.0-ema-1h" }]
  });
  await repository.completeAnalysisRun({
    analysisRunId: ANALYSIS_RUN_ID,
    completedAt: new Date("2026-03-20T12:00:01.000Z"),
    marketUniverse: ["BTC-EUR"],
    analyzedMarkets: 1,
    decisionsGenerated: 3,
    decisionsStored: 2
  });
  const runInsert = pool.calls.find(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_Analysis_Runs"'));
  const runUpdate = pool.calls.find(({ sql }) =>
    sql.includes("UPDATE public.\"AI_Crypto_Bot_Analysis_Runs\""));

  assert.equal(runInsert.values[0], ANALYSIS_RUN_ID);
  assert.equal(runInsert.values[2], "a".repeat(64));
  assert.match(runUpdate.sql, /status = 'COMPLETED'/);
  assert.deepEqual(runUpdate.values[2], JSON.stringify(["BTC-EUR"]));

  await repository.failAnalysisRun({
    analysisRunId: ANALYSIS_RUN_ID,
    completedAt: new Date("2026-03-20T12:00:02.000Z"),
    failureCode: "AI_ANALYSIS_FAILED",
    marketUniverse: ["BTC-EUR"]
  });
  assert.ok(pool.calls.some(({ sql }) => sql.includes("status = 'FAILED'")));
});

test("AI decision writes use one bounded transaction and the existing primary key", async () => {
  const input = [decision(1)];
  const pool = createPool({
    query: async (sql, values) => {
      if (sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"')) {
        return { rows: [{ id: values[0] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  });
  const repository = new AiAnalysisRepository(pool, { logger });

  assert.deepEqual(await repository.insertDecisions(input, {
    analysisRunId: ANALYSIS_RUN_ID
  }), { stored: 1, duplicates: 0 });
  const insert = pool.calls.find(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"'));
  assert.ok(pool.calls.some(({ sql }) => sql === "BEGIN READ WRITE"));
  assert.ok(pool.calls.some(({ sql }) => sql === "COMMIT"));
  assert.match(insert.sql, /\(id, symbol, decision, confidence, indicators, reason,/);
  assert.match(insert.sql, /strategy_name, strategy_version, created_at, analysis_run_id,/);
  assert.match(insert.sql, /ON CONFLICT \(id\) DO NOTHING/);
  assert.doesNotMatch(insert.sql, /DO UPDATE|interval,/i);
  assert.equal(insert.values[0], input[0].id);
  assert.equal(insert.values[4], JSON.stringify(input[0].indicators));
  assert.equal(insert.values[8], input[0].timestamp);
  assert.equal(insert.values[9], ANALYSIS_RUN_ID);
  assert.equal(insert.values[10], input[0].market_price);
  const decisionWriteCalls = pool.calls.filter(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"')
    || sql.includes('INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions"'));
  assert.equal(decisionWriteCalls.length, 2);
  assert.ok(decisionWriteCalls.every(({ queryConfig }) =>
    queryConfig.query_timeout === AI_DECISION_WRITE_QUERY_TIMEOUT_MS));
  assert.ok(pool.calls.some(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions"')));
  assert.doesNotMatch(insert.sql, /BTC-EUR|Daily trend/);
});

test("AI decision writes retain a configured query timeout above the minimum", async () => {
  const pool = createPool({
    queryTimeoutMs: 20_000,
    query: async (sql, values) => sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"')
      ? { rows: [{ id: values[0] }], rowCount: 1 }
      : { rows: [], rowCount: 0 }
  });
  const repository = new AiAnalysisRepository(pool, { logger });

  await repository.insertDecisions([decision()], { analysisRunId: ANALYSIS_RUN_ID });

  const decisionWriteCalls = pool.calls.filter(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"')
    || sql.includes('INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions"'));
  assert.ok(decisionWriteCalls.every(({ queryConfig }) =>
    queryConfig.query_timeout === 20_000));
});

test("failed AI decision writes identify their PostgreSQL operation", async () => {
  const logs = [];
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"')) {
        throw new Error("Query read timeout");
      }
      return { rows: [], rowCount: 0 };
    }
  });
  const repository = new AiAnalysisRepository(pool, {
    logger: { error: (message) => logs.push(JSON.parse(message)) }
  });

  await assert.rejects(repository.insertDecisions([decision()], {
    analysisRunId: ANALYSIS_RUN_ID
  }), { code: "AI_DECISION_WRITE_FAILED" });

  assert.equal(
    logs.find(({ event }) => event === "postgres_write_transaction_failed").operationName,
    "ai_decision_batch"
  );
  assert.equal(
    logs.find(({ event }) => event === "postgres_write_transaction_failed").code,
    "POSTGRES_QUERY_TIMEOUT"
  );
});

test("failed AI decision writes log the failing step, rows and timing", async () => {
  const logs = [];
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes('INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions"')) {
        throw new Error("Query read timeout");
      }
      return sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"')
        ? { rows: [{ id: decision().id }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
  });
  const repository = new AiAnalysisRepository(pool, {
    logger: { error: (message) => logs.push(JSON.parse(message)) }
  });

  await assert.rejects(repository.insertDecisions([decision()], {
    analysisRunId: ANALYSIS_RUN_ID
  }), { code: "AI_DECISION_WRITE_FAILED", operationName: "ai_decision_batch" });

  const log = logs.find(({ event }) => event === "ai_decision_write_step_failed");
  assert.equal(log.step, "link_decisions");
  assert.equal(log.operationName, "ai_decision_batch");
  assert.equal(log.batchRows, 1);
  assert.equal(log.failureCode, "POSTGRES_QUERY_TIMEOUT");
  assert.ok(Number.isInteger(log.stepDurationMs) && log.stepDurationMs >= 0);
});

test("decision primary-key conflicts are accepted only for identical payloads", async () => {
  const original = decision(7);
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM public."AI_Crypto_Bot_AI_Decisions"')) {
        return {
          rows: [{
            id: original.id,
            symbol: original.symbol,
            decision: original.decision,
            confidence: String(original.confidence),
            indicators: original.indicators,
            reason: original.reason,
            strategy_name: original.strategy_name,
            strategy_version: original.strategy_version,
            market_price: String(original.market_price),
            market_snapshot_at: new Date(original.market_snapshot_at),
            market_bid: String(original.market_bid),
            market_ask: String(original.market_ask)
          }]
        };
      }
      return { rows: [], rowCount: 0 };
    }
  });
  const repository = new AiAnalysisRepository(pool, { logger });

  assert.deepEqual(await repository.insertDecisions([original], {
    analysisRunId: ANALYSIS_RUN_ID
  }), { stored: 0, duplicates: 1 });
  const select = pool.calls.find(({ sql }) =>
    sql.includes('FROM public."AI_Crypto_Bot_AI_Decisions"'));
  assert.deepEqual(select.values, [[original.id]]);
  assert.match(select.sql, /id = ANY\(\$1::uuid\[\]\)/);
});

test("decision ID conflicts with a changed payload fail and roll back", async () => {
  const original = decision(8);
  const changed = { ...original, reason: "Different analysis result." };
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM public."AI_Crypto_Bot_AI_Decisions"')) {
        return {
          rows: [{
            id: original.id,
            symbol: original.symbol,
            decision: original.decision,
            confidence: original.confidence,
            indicators: original.indicators,
            reason: original.reason,
            strategy_name: original.strategy_name,
            strategy_version: original.strategy_version,
            market_price: original.market_price,
            market_snapshot_at: original.market_snapshot_at,
            market_bid: original.market_bid,
            market_ask: original.market_ask
          }]
        };
      }
      return { rows: [], rowCount: 0 };
    }
  });
  const repository = new AiAnalysisRepository(pool, { logger });

  await assert.rejects(repository.insertDecisions([changed], {
    analysisRunId: ANALYSIS_RUN_ID
  }), {
    code: "AI_DECISION_ID_COLLISION"
  });
  assert.ok(pool.calls.some(({ sql }) => sql === "ROLLBACK"));
  assert.ok(!pool.calls.some(({ sql }) => sql === "COMMIT"));
});

test("AI decision persistence splits writes into bounded batches", async () => {
  const decisions = Array.from({ length: 780 }, (_, index) =>
    ({ ...decision(index + 20), symbol: `MARKET${index}-EUR` }));
  const pool = createPool({
    query: async (sql, values) => {
      if (sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"')) {
        return {
          rows: values.filter((_, index) => index % 14 === 0).map((id) => ({ id })),
          rowCount: values.length / 14
        };
      }
      return { rows: [], rowCount: 0 };
    }
  });
  const repository = new AiAnalysisRepository(pool, { logger });

  assert.deepEqual(await repository.insertDecisions(decisions, {
    analysisRunId: ANALYSIS_RUN_ID
  }), {
    stored: decisions.length,
    duplicates: 0
  });
  const writes = pool.calls.filter(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_AI_Decisions"'));
  assert.equal(writes.length, 4);
  assert.deepEqual(writes.map(({ values }) => values.length), [3500, 3500, 3500, 420]);
  const links = pool.calls.filter(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions"'));
  assert.equal(links.length, 4);
  assert.deepEqual(links.map(({ values }) => values.length), [500, 500, 500, 60]);
});

test("invalid AI decision input is rejected before opening a database transaction", async () => {
  const pool = createPool();
  const repository = new AiAnalysisRepository(pool, { logger });
  await assert.rejects(repository.insertDecisions([{ ...decision(), interval: "5m" }]), {
    code: "INVALID_STORED_DATA"
  });
  await assert.rejects(repository.insertDecisions([decision(1), decision(2)]), {
    code: "INVALID_STORED_DATA"
  });
  await assert.rejects(repository.listLatestCandles(["BTC-EUR"], "2h"), /supported AI analysis interval/);
  await assert.rejects(
    repository.listLatestCandles(["BTC-EUR"], "1d", { batchIndex: -1 }),
    /nonnegative AI candle batch index/
  );
  assert.equal(pool.calls.length, 0);
});

test("legacy XSMOM positions remain valid and share the new daily rebalance clock", async () => {
  const portfolioId = "00000000-0000-4000-8000-000000000100";
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes('LEFT JOIN public."AI_Crypto_Bot_Positions"')) {
        return {
          rows: [{
            portfolio_id: portfolioId,
            symbol: "BTC-EUR",
            strategy_version: "3.0.0-xsmom-slow",
            created_at: new Date("2026-03-18T10:00:00.000Z"),
            entry_price: "41234.5"
          }]
        };
      }
      if (sql.includes('MAX(trade.created_at)')) {
        return { rows: [{ latest_trade_at: "2026-03-19T12:00:00.000Z" }] };
      }
      return { rows: [] };
    }
  });
  const repository = new AiAnalysisRepository(pool, { logger });

  const context = await repository.listPaperStrategyContext();
  const tradeQuery = pool.calls.find(({ sql }) => sql.includes("MAX(trade.created_at)"));

  assert.deepEqual(context.openPositions, [{
    symbol: "BTC-EUR",
    strategy_version: "3.0.0-xsmom-slow",
    created_at: "2026-03-18T10:00:00.000Z",
    entry_price: 41234.5
  }]);
  assert.equal(context.latestXsmomTradeAt, "2026-03-19T12:00:00.000Z");
  assert.deepEqual(tradeQuery.values, [
    portfolioId,
    ["3.0.0-xsmom-slow", "3.1.0-xsmom-daily", "3.1.1-xsmom-daily"]
  ]);
  assert.match(tradeQuery.sql, /strategy_version = ANY\(\$2::text\[\]\)/);
});

test("persistent XSMOM context reads only stored rebalance state and survives repository restart", async () => {
  const portfolioId = "00000000-0000-4000-8000-000000000100";
  const persistedAt = "2026-03-19T12:00:00.000Z";
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes('LEFT JOIN public."AI_Crypto_Bot_Positions"')) {
        return { rows: [{ portfolio_id: portfolioId, symbol: null }] };
      }
      if (sql.includes('AI_Crypto_Bot_Strategy_Rebalance_State')) {
        return { rows: [{ last_rebalance_at: persistedAt }] };
      }
      if (sql.includes('MAX(trade.created_at)')) {
        return { rows: [{ latest_trade_at: "2026-03-20T11:59:00.000Z" }] };
      }
      return { rows: [] };
    }
  });
  const firstRepository = new AiAnalysisRepository(pool, { logger });
  const restartedRepository = new AiAnalysisRepository(pool, { logger });

  const beforeRestart = await firstRepository.listPaperStrategyContext({
    xsmomRebalanceClockMode: "persistent"
  });
  const afterRestart = await restartedRepository.listPaperStrategyContext({
    xsmomRebalanceClockMode: "persistent"
  });

  assert.equal(beforeRestart.lastXsmomRebalanceAt.toISOString(), persistedAt);
  assert.equal(afterRestart.lastXsmomRebalanceAt.toISOString(), persistedAt);
  assert.equal(beforeRestart.latestXsmomTradeAt, undefined);
  assert.equal(afterRestart.latestXsmomTradeAt, undefined);
  assert.equal(pool.calls.filter(({ sql }) =>
    sql.includes('AI_Crypto_Bot_Strategy_Rebalance_State')).length, 2);
  assert.equal(pool.calls.some(({ sql }) => sql.includes('MAX(trade.created_at)')), false);
});

test("persistent clock update is part of successful run completion and checks linked decisions", async () => {
  const pool = createPool({
    query: async (sql) => sql.includes('UPDATE public."AI_Crypto_Bot_Analysis_Runs"')
      ? { rows: [{ analysis_run_id: ANALYSIS_RUN_ID }], rowCount: 1 }
      : sql.includes('INSERT INTO public."AI_Crypto_Bot_Strategy_Rebalance_State"')
        ? { rows: [{ portfolio_id: "00000000-0000-4000-8000-000000000100" }], rowCount: 1 }
        : { rows: [], rowCount: 0 }
  });
  const repository = new AiAnalysisRepository(pool, { logger });

  await repository.completeAnalysisRun({
    analysisRunId: ANALYSIS_RUN_ID,
    completedAt: new Date("2026-03-20T12:00:01.000Z"),
    marketUniverse: ["BTC-EUR"],
    analyzedMarkets: 1,
    decisionsGenerated: 4,
    decisionsStored: 4,
    xsmomRebalance: {
      clockMode: "persistent",
      strategyVersion: "3.1.1-xsmom-daily",
      rebalanceDue: true,
      decisionCount: 1
    }
  });

  const stateWrite = pool.calls.find(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_Strategy_Rebalance_State"'));
  assert.ok(stateWrite);
  assert.ok(pool.calls.indexOf(stateWrite) > pool.calls.findIndex(({ sql }) =>
    sql.includes('UPDATE public."AI_Crypto_Bot_Analysis_Runs"')));
  assert.ok(pool.calls.some(({ sql }) => sql === "COMMIT"));
  assert.match(stateWrite.sql, /AI_Crypto_Bot_Analysis_Run_Decisions/);
  assert.match(stateWrite.sql, /AI_Crypto_Bot_AI_Decisions/);
  assert.deepEqual(stateWrite.values, [
    ANALYSIS_RUN_ID,
    "3.1.1-xsmom-daily",
    new Date("2026-03-20T12:00:01.000Z"),
    "00000000-0000-4000-8000-000000000100",
    1
  ]);
});
