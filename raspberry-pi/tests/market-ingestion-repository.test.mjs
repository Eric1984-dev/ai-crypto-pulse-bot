import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import {
  CANDLE_WRITE_QUERY_TIMEOUT_MS,
  MAX_SNAPSHOT_MARKETS_PER_BATCH,
  MarketIngestionRepository
} from "../src/repositories/market-ingestion-repository.mjs";
import { withWriteTransaction } from "../src/database/write-transaction.mjs";

const logger = { error() {} };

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
      return { rows: [], rowCount: 1 };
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

function createLogCapture() {
  const errors = [];
  return {
    errors,
    error(message) {
      errors.push(JSON.parse(message));
    }
  };
}

function snapshot(symbol = "BTC-EUR") {
  return {
    symbol,
    price: 100,
    volume: 3,
    daily_change: 2,
    high_24h: 110,
    low_24h: 90,
    bid: 99.9,
    ask: 100.1,
    captured_at: "2026-11-10T12:00:00.000Z"
  };
}

function candle(symbol = "BTC-EUR", timestamp = "2026-11-10T12:00:00.000Z") {
  return {
    symbol,
    interval: "1m",
    open: 100,
    high: 110,
    low: 90,
    close: 105,
    volume: 3,
    timestamp
  };
}

test("write transactions explicitly enable writes, commit success, and roll back failures", async () => {
  const successPool = createPool();
  await withWriteTransaction(successPool, async (client) => {
    await client.query("SELECT 1");
  }, { logger });
  assert.equal(successPool.calls[0].sql, "BEGIN READ WRITE");
  assert.equal(successPool.calls.at(-1).sql, "RELEASE");
  assert.ok(successPool.calls.some(({ sql }) => sql === "COMMIT"));

  const failurePool = createPool({
    query: async (sql) => {
      if (sql === "SELECT 1") {
        throw Object.assign(new Error("failure"), { code: "XX000" });
      }
      return { rows: [], rowCount: 0 };
    }
  });
  await assert.rejects(withWriteTransaction(failurePool, (client) => client.query("SELECT 1"), { logger }));
  assert.ok(failurePool.calls.some(({ sql }) => sql === "ROLLBACK"));
});

test("write transactions apply the operation timeout floor to transaction boundaries", async () => {
  for (const [poolTimeout, expectedTimeout] of [[8_000, 15_000], [20_000, 20_000]]) {
    const pool = createPool({ queryTimeoutMs: poolTimeout });
    await withWriteTransaction(pool, (client) => client.query("SELECT 1"), {
      logger,
      operationName: "upsert_candles",
      queryTimeoutMillis: CANDLE_WRITE_QUERY_TIMEOUT_MS
    });

    const boundaries = pool.calls.filter(({ sql }) =>
      sql === "BEGIN READ WRITE" || sql === "COMMIT");
    assert.equal(boundaries.length, 2);
    assert.ok(boundaries.every(({ queryConfig }) =>
      queryConfig.query_timeout === expectedTimeout));
  }
});

test("write transactions discard timed-out clients instead of waiting on rollback", async () => {
  const calls = [];
  const logger = createLogCapture();
  const timeout = new Error("Query read timeout");
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql === "SELECT 1") {
        throw timeout;
      }
      return { rows: [], rowCount: 0 };
    },
    release(error) {
      calls.push(error === timeout ? "DISCARD" : "RELEASE");
    }
  };
  const pool = {
    async connect() {
      return client;
    }
  };

  await assert.rejects(
    withWriteTransaction(pool, (connection) => connection.query("SELECT 1"), { logger }),
    (caught) => caught === timeout
  );

  assert.deepEqual(calls, ["BEGIN READ WRITE", "SELECT 1", "DISCARD"]);
  assert.equal(logger.errors.length, 1);
  assert.equal(logger.errors[0].phase, "operation");
  assert.equal(logger.errors[0].code, "POSTGRES_QUERY_TIMEOUT");
});

test("write transaction logs safe pool-acquisition diagnostics and timing", async () => {
  const logger = createLogCapture();
  const error = Object.assign(new Error("timeout password=do-not-log"), {
    code: "ETIMEDOUT"
  });
  const pool = {
    async connect() {
      throw error;
    }
  };

  await assert.rejects(
    withWriteTransaction(pool, async () => {}, {
      logger,
      operationName: "resolve_candle_gaps"
    }),
    (caught) => caught === error
  );

  assert.equal(logger.errors.length, 1);
  const [diagnostic] = logger.errors;
  assert.equal(diagnostic.event, "postgres_write_transaction_failed");
  assert.equal(diagnostic.operationName, "resolve_candle_gaps");
  assert.equal(diagnostic.phase, "pool_acquire");
  assert.equal(diagnostic.code, "POSTGRES_CONNECTION_TIMEOUT");
  assert.equal(diagnostic.category, "timeout");
  assert.equal(diagnostic.causeCode, "ETIMEDOUT");
  assert.ok(Number.isInteger(diagnostic.poolAcquireMs));
  assert.ok(Number.isInteger(diagnostic.phaseDurationMs));
  assert.ok(Number.isInteger(diagnostic.transactionElapsedMs));
  assert.doesNotMatch(JSON.stringify(diagnostic), /do-not-log|password=/i);
});

test("write transaction logs query-phase SQLSTATE and timings without SQL or parameters", async () => {
  const logger = createLogCapture();
  const failurePool = createPool({
    query: async (sql) => {
      if (sql === "SELECT 1") {
        throw Object.assign(new Error("permission denied; token=do-not-log"), {
          code: "42501"
        });
      }
      return { rows: [], rowCount: 0 };
    }
  });

  await assert.rejects(
    withWriteTransaction(
      failurePool,
      (client) => client.query("SELECT 1"),
      { logger, operationName: "resolve_candle_gaps" }
    )
  );

  assert.equal(logger.errors.length, 1);
  const [diagnostic] = logger.errors;
  assert.equal(diagnostic.event, "postgres_write_transaction_failed");
  assert.equal(diagnostic.operationName, "resolve_candle_gaps");
  assert.equal(diagnostic.phase, "operation");
  assert.equal(diagnostic.code, "POSTGRES_PERMISSION_DENIED");
  assert.equal(diagnostic.causeCode, "42501");
  assert.ok(Number.isInteger(diagnostic.poolAcquireMs));
  assert.ok(Number.isInteger(diagnostic.phaseDurationMs));
  assert.ok(Number.isInteger(diagnostic.transactionElapsedMs));
  assert.doesNotMatch(JSON.stringify(diagnostic), /do-not-log|token=|SELECT 1/i);
});

test("candle checkpoint reads are bounded, parameterized, and accept missing history", async () => {
  const pool = createPool({
    query: async (sql, values) => ({
      rows: [{ symbol: "BTC-EUR", latest_timestamp: new Date("2026-11-10T12:00:00Z") }],
      rowCount: 1
    })
  });
  const repository = new MarketIngestionRepository(pool, { logger });
  const checkpoints = await repository.getLatestCandleCheckpoints(
    ["BTC-EUR", "ETH-EUR"],
    "1m"
  );
  assert.equal(checkpoints.get("BTC-EUR"), Date.parse("2026-11-10T12:00:00Z"));
  assert.equal(checkpoints.has("ETH-EUR"), false);
  const query = pool.calls.find(({ sql }) => sql.includes("FROM unnest($1::text[])"));
  assert.deepEqual(query.values, [["BTC-EUR", "ETH-EUR"], "1m"]);
  assert.match(query.sql, /CROSS JOIN LATERAL/);
  assert.match(query.sql, /candle\.symbol = requested\.symbol/);
  assert.match(query.sql, /ORDER BY candle\."timestamp" DESC\s+LIMIT 1/);
  assert.match(query.sql, /candle\.interval = \$2/);
  assert.doesNotMatch(query.sql, /MAX\s*\(/i);
  assert.doesNotMatch(query.sql, /SELECT\s+\*/i);
});

test("candle checkpoint lateral lookup returns each requested market's latest interval candle", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Candles" (
        symbol text NOT NULL,
        interval text NOT NULL,
        "timestamp" timestamptz NOT NULL
      );
      CREATE UNIQUE INDEX "AI_Crypto_Bot_Candles_symbol_interval_timestamp_key"
        ON public."AI_Crypto_Bot_Candles" (symbol, interval, "timestamp");
      INSERT INTO public."AI_Crypto_Bot_Candles" (symbol, interval, "timestamp")
      VALUES
        ('BTC-EUR', '1m', '2026-11-10T12:00:00Z'),
        ('BTC-EUR', '1m', '2026-11-10T12:01:00Z'),
        ('BTC-EUR', '5m', '2026-11-10T12:05:00Z'),
        ('ETH-EUR', '1m', '2026-11-10T12:02:00Z');
    `);
    const repository = new MarketIngestionRepository({
      async connect() {
        return {
          query: (sql, values) => database.query(sql, values),
          release() {}
        };
      }
    }, { logger });

    const checkpoints = await repository.getLatestCandleCheckpoints(
      ["BTC-EUR", "ETH-EUR", "SOL-EUR"],
      "1m"
    );

    assert.deepEqual(checkpoints, new Map([
      ["BTC-EUR", Date.parse("2026-11-10T12:01:00Z")],
      ["ETH-EUR", Date.parse("2026-11-10T12:02:00Z")]
    ]));
  } finally {
    await database.close();
  }
});

test("retryable candle-gap lookup returns the earliest eligible gap per market", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Candle_Gaps" (
        symbol text NOT NULL,
        interval text NOT NULL,
        gap_start_at timestamptz NOT NULL,
        retry_after_at timestamptz NOT NULL,
        observed_condition text NOT NULL,
        cause_code text,
        resolved_at timestamptz
      );
      CREATE UNIQUE INDEX "AI_Crypto_Bot_Candle_Gaps_start_unique"
        ON public."AI_Crypto_Bot_Candle_Gaps" (symbol, interval, gap_start_at);
      INSERT INTO public."AI_Crypto_Bot_Candle_Gaps"
        (symbol, interval, gap_start_at, retry_after_at, observed_condition,
         cause_code, resolved_at)
      VALUES
        ('BTC-EUR', '1m', '2026-11-10T12:00:00Z', '2026-11-10T12:05:00Z',
          'CANDLE_OMITTED', NULL, NULL),
        ('BTC-EUR', '1m', '2026-11-10T12:01:00Z', '2026-11-10T12:02:00Z',
          'PROVIDER_REQUEST_FAILED', 'PROVIDER_TIMEOUT', NULL),
        ('BTC-EUR', '1m', '2026-11-10T12:02:00Z', '2026-11-10T12:00:00Z',
          'PROVIDER_REQUEST_FAILED', 'PROVIDER_TIMEOUT', '2026-11-10T12:03:00Z'),
        ('BTC-EUR', '5m', '2026-11-10T12:00:00Z', '2026-11-10T12:00:00Z',
          'PROVIDER_REQUEST_FAILED', 'PROVIDER_TIMEOUT', NULL),
        ('ETH-EUR', '1m', '2026-11-09T12:03:00Z', '2026-11-10T12:00:00Z',
          'PROVIDER_REQUEST_FAILED', 'PROVIDER_TIMEOUT', NULL),
        ('ETH-EUR', '1m', '2026-11-10T12:03:00Z', '2026-11-10T12:00:00Z',
          'PROVIDER_REQUEST_FAILED', 'PROVIDER_TIMEOUT', NULL);
    `);
    const repository = new MarketIngestionRepository({
      async connect() {
        return {
          query: (sql, values) => database.query(sql, values),
          release() {}
        };
      }
    }, { logger });

    const checkpoints = await repository.getRetryableCandleGapCheckpoints(
      ["BTC-EUR", "ETH-EUR", "SOL-EUR"],
      "1m",
      "2026-11-10T12:04:00.000Z",
      new Map([
        ["BTC-EUR", Date.parse("2026-11-10T12:03:00Z")],
        ["ETH-EUR", Date.parse("2026-11-10T12:03:00Z")]
      ])
    );

    assert.deepEqual(checkpoints, new Map([
      ["BTC-EUR", Date.parse("2026-11-10T12:01:00Z")],
      ["ETH-EUR", Date.parse("2026-11-10T12:03:00Z")]
    ]));
  } finally {
    await database.close();
  }
});

test("snapshot persistence uses explicit columns and the existing symbol key", async () => {
  const pool = createPool();
  const repository = new MarketIngestionRepository(pool, { logger });
  assert.equal(await repository.upsertSnapshots([snapshot()]), 1);

  const query = pool.calls.find(({ sql }) => sql.startsWith("\n  INSERT INTO"));
  assert.match(query.sql, /AI_Crypto_Bot_Market_Data/);
  assert.match(query.sql, /ON CONFLICT \(symbol\) DO UPDATE/);
  assert.match(query.sql, /\(symbol, price, volume, daily_change, high_24h, low_24h, captured_at, bid, ask\)/);
  assert.equal(query.values[0], "BTC-EUR");
  assert.doesNotMatch(query.sql, /BTC-EUR/);
});

test("snapshot persistence accepts a bounded multi-market write and rejects oversized batches", async () => {
  const pool = createPool({
    query: async (sql, values) => ({
      rows: [],
      rowCount: sql.includes("ON CONFLICT (symbol) DO UPDATE") ? values.length / 9 : 1
    })
  });
  const repository = new MarketIngestionRepository(pool, { logger });
  const snapshots = Array.from({ length: MAX_SNAPSHOT_MARKETS_PER_BATCH }, (_, index) =>
    snapshot(`MARKET${index}-EUR`));

  assert.equal(await repository.upsertSnapshots(snapshots), MAX_SNAPSHOT_MARKETS_PER_BATCH);
  const query = pool.calls.find(({ sql }) => sql.includes("ON CONFLICT (symbol) DO UPDATE"));
  assert.equal(query.values.length, MAX_SNAPSHOT_MARKETS_PER_BATCH * 9);
  await assert.rejects(
    repository.upsertSnapshots([...snapshots, snapshot("EXTRA-EUR")]),
    RangeError
  );
});

test("candle gaps are validated, upserted, and scheduled for a bounded retry", async () => {
  const pool = createPool({ queryTimeoutMs: 8_000 });
  const repository = new MarketIngestionRepository(pool, { logger });
  const gap = {
    symbol: "BTC-EUR",
    interval: "1m",
    gap_start_at: "2026-11-10T12:00:00.000Z",
    gap_end_at: "2026-11-10T12:03:00.000Z",
    observed_condition: "CANDLE_OMITTED",
    cause_code: null,
    detected_at: "2026-11-10T12:05:00.000Z",
    last_detected_at: "2026-11-10T12:05:00.000Z",
    retry_after_at: "2026-11-10T12:20:00.000Z"
  };

  assert.equal(await repository.recordCandleGaps([gap]), 1);
  const insert = pool.calls.find(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_Candle_Gaps"'));
  assert.match(insert.sql, /ON CONFLICT \(symbol, interval, gap_start_at\) DO UPDATE/);
  const timedQueries = pool.calls.filter(({ sql }) =>
    sql === "BEGIN READ WRITE" || sql === "COMMIT"
      || sql.includes('INSERT INTO public."AI_Crypto_Bot_Candle_Gaps"'));
  assert.ok(timedQueries.every(({ queryConfig }) =>
    queryConfig.query_timeout === CANDLE_WRITE_QUERY_TIMEOUT_MS));
  assert.equal(insert.values[0], gap.symbol);
  assert.equal(insert.values[5], null);
  assert.match(insert.sql, /last_detected_at\s*<=\s*EXCLUDED\.last_detected_at\s*-\s*INTERVAL '1 hour'/);
  await assert.rejects(repository.recordCandleGaps([{
    ...gap,
    gap_end_at: "2026-11-10T12:01:30.000Z"
  }]), { code: "INVALID_STORED_DATA" });
});

test("repeated unresolved gap observations do not rewrite the ledger more than hourly", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Candle_Gaps" (
        symbol text NOT NULL,
        interval text NOT NULL,
        gap_start_at timestamptz NOT NULL,
        gap_end_at timestamptz NOT NULL,
        observed_condition text NOT NULL,
        cause_code text,
        detected_at timestamptz NOT NULL,
        last_detected_at timestamptz NOT NULL,
        retry_after_at timestamptz NOT NULL,
        resolved_at timestamptz
      );
      CREATE UNIQUE INDEX "AI_Crypto_Bot_Candle_Gaps_start_unique"
        ON public."AI_Crypto_Bot_Candle_Gaps" (symbol, interval, gap_start_at);
    `);
    const pool = {
      async connect() {
        return {
          query: (sql, values) => database.query(sql, values),
          release() {}
        };
      }
    };
    const repository = new MarketIngestionRepository(pool, { logger });
    const gap = {
      symbol: "BTC-EUR",
      interval: "1m",
      gap_start_at: "2026-11-10T12:00:00.000Z",
      gap_end_at: "2026-11-10T12:03:00.000Z",
      observed_condition: "CANDLE_OMITTED",
      cause_code: null,
      detected_at: "2026-11-10T12:05:00.000Z",
      last_detected_at: "2026-11-10T12:05:00.000Z",
      retry_after_at: "2026-11-10T12:20:00.000Z"
    };

    assert.equal(await repository.recordCandleGaps([gap]), 1);
    assert.equal(await repository.recordCandleGaps([{
      ...gap,
      detected_at: "2026-11-10T12:20:00.000Z",
      last_detected_at: "2026-11-10T12:20:00.000Z"
    }]), 0);
    let rows = await database.query(`
      SELECT last_detected_at
      FROM public."AI_Crypto_Bot_Candle_Gaps"
      WHERE symbol = 'BTC-EUR'
    `);
    assert.equal(Date.parse(rows.rows[0].last_detected_at), Date.parse(gap.last_detected_at));

    assert.equal(await repository.recordCandleGaps([{
      ...gap,
      detected_at: "2026-11-10T13:06:00.000Z",
      last_detected_at: "2026-11-10T13:06:00.000Z"
    }]), 1);
    rows = await database.query(`
      SELECT last_detected_at
      FROM public."AI_Crypto_Bot_Candle_Gaps"
      WHERE symbol = 'BTC-EUR'
    `);
    assert.equal(Date.parse(rows.rows[0].last_detected_at), Date.parse("2026-11-10T13:06:00.000Z"));
  } finally {
    await database.close();
  }
});

test("successful candle omission clears stale failure causes and disables retry", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Candle_Gaps" (
        symbol text NOT NULL,
        interval text NOT NULL,
        gap_start_at timestamptz NOT NULL,
        gap_end_at timestamptz NOT NULL,
        observed_condition text NOT NULL,
        cause_code text,
        detected_at timestamptz NOT NULL,
        last_detected_at timestamptz NOT NULL,
        retry_after_at timestamptz NOT NULL,
        resolved_at timestamptz,
        retry_count integer NOT NULL DEFAULT 0,
        last_retry_at timestamptz
      );
      CREATE UNIQUE INDEX "AI_Crypto_Bot_Candle_Gaps_start_unique"
        ON public."AI_Crypto_Bot_Candle_Gaps" (symbol, interval, gap_start_at);
    `);
    const pool = {
      async connect() {
        return {
          query: (sql, values) => database.query(sql, values),
          release() {}
        };
      }
    };
    const repository = new MarketIngestionRepository(pool, { logger });
    const failedGap = {
      symbol: "BTC-EUR",
      interval: "1m",
      gap_start_at: "2026-11-10T12:00:00.000Z",
      gap_end_at: "2026-11-10T12:01:00.000Z",
      observed_condition: "PROVIDER_REQUEST_FAILED",
      cause_code: "PROVIDER_TIMEOUT",
      detected_at: "2026-11-10T12:00:00.000Z",
      last_detected_at: "2026-11-10T12:00:00.000Z",
      retry_after_at: "2026-11-10T12:15:00.000Z"
    };
    await repository.recordCandleGaps([failedGap]);

    const checkpoints = new Map([
      ["BTC-EUR", Date.parse("2026-11-10T12:01:00.000Z")]
    ]);
    assert.equal((await repository.getRetryableCandleGapCheckpoints(
      ["BTC-EUR"],
      "1m",
      "2026-11-10T13:00:00.000Z",
      checkpoints
    )).has("BTC-EUR"), true);

    await repository.recordCandleGaps([{
      ...failedGap,
      observed_condition: "CANDLE_OMITTED",
      cause_code: null,
      detected_at: "2026-11-10T12:05:00.000Z",
      last_detected_at: "2026-11-10T12:05:00.000Z"
    }]);

    const stored = await database.query(`
      SELECT observed_condition, cause_code
      FROM public."AI_Crypto_Bot_Candle_Gaps"
      WHERE symbol = 'BTC-EUR'
    `);
    assert.equal(stored.rows[0].observed_condition, "CANDLE_OMITTED");
    assert.equal(stored.rows[0].cause_code, null);
    assert.equal((await repository.getRetryableCandleGapCheckpoints(
      ["BTC-EUR"],
      "1m",
      "2026-11-10T13:00:00.000Z",
      checkpoints
    )).has("BTC-EUR"), false);
  } finally {
    await database.close();
  }
});

test("snapshot persistence falls back safely when the legacy unique constraint is absent", async () => {
  let rejectedConflictTarget = false;
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes("ON CONFLICT (symbol)")) {
        rejectedConflictTarget = true;
        throw Object.assign(new Error("missing unique key"), { code: "42P10" });
      }
      if (sql.includes("LOCK TABLE")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith("\n    UPDATE")) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith("\n    INSERT")) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    }
  });
  const repository = new MarketIngestionRepository(pool, { logger });
  assert.equal(await repository.upsertSnapshots([snapshot()]), 1);
  assert.equal(rejectedConflictTarget, true);
  assert.ok(pool.calls.some(({ sql }) => sql.includes("LOCK TABLE")
    && sql.includes("SHARE ROW EXCLUSIVE MODE")));
  assert.ok(pool.calls.some(({ sql }) => sql.includes("WHERE NOT EXISTS")));
  assert.ok(pool.calls.filter(({ sql }) => sql === "BEGIN READ WRITE").length === 2);
});

test("candle persistence is idempotent and splits a market response into bounded writes", async () => {
  const pool = createPool();
  const repository = new MarketIngestionRepository(pool, { logger });
  const candles = Array.from({ length: 205 }, (_, index) =>
    candle("BTC-EUR", new Date(Date.parse("2026-11-10T12:00:00Z") + index * 60000).toISOString()));

  assert.equal(await repository.upsertCandles(candles), 3);
  const writes = pool.calls.filter(({ sql }) => sql.includes("ON CONFLICT (symbol, interval, \"timestamp\")"));
  assert.equal(writes.length, 3);
  assert.deepEqual(writes.map(({ values }) => values.length), [800, 800, 40]);
  assert.ok(writes.every(({ sql }) => /DO UPDATE/.test(sql)));
});

test("a timed-out candle upsert retries once as two smaller idempotent writes", async () => {
  const attemptedSizes = [];
  const warnings = [];
  const pool = createPool({
    query: async (sql, values) => {
      if (sql.includes('ON CONFLICT (symbol, interval, "timestamp")')) {
        const rowCount = values.length / 8;
        attemptedSizes.push(rowCount);
        if (rowCount > 50) {
          throw new Error("Query read timeout");
        }
        return { rows: [], rowCount };
      }
      return { rows: [], rowCount: 0 };
    }
  });
  const repository = new MarketIngestionRepository(pool, {
    logger: {
      error() {},
      warn(message) {
        warnings.push(JSON.parse(message));
      }
    }
  });
  const candles = Array.from({ length: 100 }, (_, index) =>
    candle("BTC-EUR", new Date(Date.parse("2026-11-10T12:00:00Z")
      + index * 60000).toISOString()));

  assert.equal(await repository.upsertCandles(candles), 100);
  assert.deepEqual(attemptedSizes, [100, 50, 50]);
  assert.deepEqual(warnings, [{
    event: "market_candle_upsert_timeout_split",
    component: "market-ingestion-repository",
    code: "POSTGRES_QUERY_TIMEOUT",
    batchSize: 100,
    retryBatchSizes: [50, 50]
  }]);
});

test("candle upserts use at least 15 seconds without lowering a longer pool timeout", async () => {
  for (const [poolTimeout, expectedTimeout] of [[8_000, 15_000], [20_000, 20_000]]) {
    const pool = createPool({ queryTimeoutMs: poolTimeout });
    const repository = new MarketIngestionRepository(pool, { logger });

    await repository.upsertCandles([candle()]);

    const write = pool.calls.find(({ sql }) =>
      sql.includes('ON CONFLICT (symbol, interval, "timestamp")'));
    assert.equal(write.queryConfig.query_timeout, expectedTimeout);
    const transactionQueries = pool.calls.filter(({ sql }) =>
      sql === "BEGIN READ WRITE" || sql === "COMMIT"
      || sql.includes('ON CONFLICT (symbol, interval, "timestamp")')
      || sql.includes('UPDATE public."AI_Crypto_Bot_Candle_Gaps" AS gap'));
    assert.ok(transactionQueries.every(({ queryConfig }) =>
      queryConfig.query_timeout === expectedTimeout));
  }
  assert.equal(CANDLE_WRITE_QUERY_TIMEOUT_MS, 15_000);
});

test("candle persistence batches five markets and resolves contiguous candle ranges", async () => {
  const pool = createPool();
  const repository = new MarketIngestionRepository(pool, { logger });
  const symbols = ["BTC-EUR", "ETH-EUR", "SOL-EUR", "XRP-EUR", "ADA-EUR"];
  const startTimestamp = Date.parse("2026-11-10T12:00:00Z");
  const candles = symbols.flatMap((symbol, index) => [
    candle(symbol, new Date(startTimestamp + index * 60000).toISOString()),
    candle(symbol, new Date(startTimestamp + (index + 2) * 60000).toISOString())
  ]);

  assert.equal(await repository.upsertCandles(candles), 1);

  const upsert = pool.calls.find(({ sql }) =>
    sql.includes('ON CONFLICT (symbol, interval, "timestamp")'));
  assert.equal(upsert.values.length, candles.length * 8);
  const gapResolutions = pool.calls.filter(({ sql }) =>
    sql.includes('UPDATE public."AI_Crypto_Bot_Candle_Gaps" AS gap'));
  assert.equal(gapResolutions.length, 1);
  assert.match(gapResolutions[0].sql, /candidate_gaps AS MATERIALIZED/i);
  assert.match(gapResolutions[0].sql, /complete_gaps AS MATERIALIZED/i);
  assert.match(gapResolutions[0].sql, /CROSS JOIN LATERAL/i);
  assert.match(gapResolutions[0].sql, /gap\.symbol = ANY\(\$6::text\[\]\)/);
  assert.doesNotMatch(gapResolutions[0].sql, /UPDATE[\s\S]*FROM unnest\(/i);
  assert.match(gapResolutions[0].sql, /SELECT count\(\*\)/i);
  assert.doesNotMatch(gapResolutions[0].sql, /generate_series/i);
  assert.match(gapResolutions[0].sql, /gap\.gap_start_at <= requested\.max_timestamp/);
  assert.match(gapResolutions[0].sql, /gap\.gap_end_at > requested\.min_timestamp/);
  assert.match(
    gapResolutions[0].sql,
    /gap\.gap_start_at >= requested\.min_timestamp\s+- \(\$7::bigint \* INTERVAL '1 second'\)/
  );
  assert.deepEqual(gapResolutions[0].values, [
    "1m",
    symbols.flatMap((symbol) => [symbol, symbol]),
    symbols.flatMap((_, index) => [
      new Date(startTimestamp + index * 60000).toISOString(),
      new Date(startTimestamp + (index + 2) * 60000).toISOString()
    ]),
    symbols.flatMap((_, index) => [
      new Date(startTimestamp + index * 60000).toISOString(),
      new Date(startTimestamp + (index + 2) * 60000).toISOString()
    ]),
    60,
    symbols,
    30000
  ]);
});

test("candle gap resolution failures retain the failed database operation", async () => {
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes('UPDATE public."AI_Crypto_Bot_Candle_Gaps"')) {
        throw new Error("Query read timeout");
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const repository = new MarketIngestionRepository(pool, { logger });

  await assert.rejects(repository.upsertCandles([candle()]), (error) =>
    error.code === "POSTGRES_WRITE_FAILED"
    && error.operationName === "resolve_candle_gaps");
});

test("candle gap resolution checks only ranges overlapped by newly received candles", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Candles" (
        symbol text NOT NULL,
        interval text NOT NULL,
        open numeric NOT NULL,
        high numeric NOT NULL,
        low numeric NOT NULL,
        close numeric NOT NULL,
        volume numeric NOT NULL,
        "timestamp" timestamptz NOT NULL,
        UNIQUE (symbol, interval, "timestamp")
      );
      CREATE TABLE public."AI_Crypto_Bot_Candle_Gaps" (
        symbol text NOT NULL,
        interval text NOT NULL,
        gap_start_at timestamptz NOT NULL,
        gap_end_at timestamptz NOT NULL,
        resolved_at timestamptz
      );
      INSERT INTO public."AI_Crypto_Bot_Candles"
        (symbol, interval, open, high, low, close, volume, "timestamp")
      VALUES
        ('BTC-EUR', '1m', 100, 110, 90, 105, 3, '2026-11-10T12:00:00Z'),
        ('BTC-EUR', '1m', 100, 110, 90, 105, 3, '2026-11-10T12:01:00Z'),
        ('BTC-EUR', '1m', 100, 110, 90, 105, 3, '2026-11-10T12:02:00Z'),
        ('BTC-EUR', '1m', 100, 110, 90, 105, 3, '2026-11-10T12:10:00Z'),
        ('BTC-EUR', '1m', 100, 110, 90, 105, 3, '2026-11-10T12:11:00Z'),
        ('BTC-EUR', '1m', 100, 110, 90, 105, 3, '2026-11-10T12:12:00Z');
      INSERT INTO public."AI_Crypto_Bot_Candle_Gaps"
        (symbol, interval, gap_start_at, gap_end_at)
      VALUES
        ('BTC-EUR', '1m', '2026-11-10T12:00:00Z', '2026-11-10T12:05:00Z'),
        ('BTC-EUR', '1m', '2026-11-10T12:04:00Z', '2026-11-10T12:07:00Z'),
        ('BTC-EUR', '1m', '2026-11-10T12:10:00Z', '2026-11-10T12:13:00Z');
    `);
    const repository = new MarketIngestionRepository({
      async connect() {
        return {
          query: (sql, values) => database.query(sql, values),
          release() {}
        };
      }
    }, { logger });

    await repository.upsertCandles([
      candle("BTC-EUR", "2026-11-10T12:03:00.000Z"),
      candle("BTC-EUR", "2026-11-10T12:04:00.000Z"),
      candle("BTC-EUR", "2026-11-10T12:10:00.000Z"),
      candle("BTC-EUR", "2026-11-10T12:12:00.000Z")
    ]);

    const gaps = await database.query(`
      SELECT gap_start_at, resolved_at IS NOT NULL AS resolved
      FROM public."AI_Crypto_Bot_Candle_Gaps"
      ORDER BY gap_start_at
    `);
    assert.deepEqual(gaps.rows.map((gap) => gap.resolved), [true, false, true]);

    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Candles"
        (symbol, interval, open, high, low, close, volume, "timestamp")
      VALUES
        ('BTC-EUR', '1m', 100, 110, 90, 105, 3, '2026-11-10T12:05:00Z'),
        ('BTC-EUR', '1m', 100, 110, 90, 105, 3, '2026-11-10T12:06:00Z'),
        ('BTC-EUR', '1m', 100, 110, 90, 105, 3, '2026-11-10T12:07:00Z')
    `);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Candle_Gaps"
        (symbol, interval, gap_start_at, gap_end_at)
      VALUES ('BTC-EUR', '1m', '2026-11-10T12:05:00Z', '2026-11-10T12:08:00Z')
    `);
    await repository.upsertCandles([
      candle("BTC-EUR", "2026-11-10T12:04:00.000Z"),
      candle("BTC-EUR", "2026-11-10T12:09:00.000Z")
    ]);

    const untouchedGap = await database.query(`
      SELECT resolved_at IS NOT NULL AS resolved
      FROM public."AI_Crypto_Bot_Candle_Gaps"
      WHERE gap_start_at = '2026-11-10T12:05:00Z'
    `);
    assert.equal(untouchedGap.rows[0].resolved, false);
  } finally {
    await database.close();
  }
});

test("candle gap resolution failures log operation, cause and timing", async () => {
  const logs = [];
  const pool = createPool({
    query: async (sql) => {
      if (sql.includes('UPDATE public."AI_Crypto_Bot_Candle_Gaps"')) {
        throw new Error("Query read timeout");
      }
      return { rows: [], rowCount: 1 };
    }
  });
  const repository = new MarketIngestionRepository(pool, {
    logger: { error: (message) => logs.push(JSON.parse(message)) }
  });

  await assert.rejects(repository.upsertCandles([candle()]), { code: "POSTGRES_WRITE_FAILED" });

  const log = logs.find(({ event, target }) =>
    event === "market_data_storage_failed" && target === "candle_gap_resolution");
  assert.equal(log.operationName, "resolve_candle_gaps");
  assert.equal(log.interval, "1m");
  assert.equal(log.markets, 1);
  assert.equal(log.code, "POSTGRES_QUERY_TIMEOUT");
  assert.equal(log.failureCode, "POSTGRES_QUERY_TIMEOUT");
  assert.ok(Number.isInteger(log.durationMs) && log.durationMs >= 0);
});

test("candle gap resolution ignores open gaps older than the 500-candle retry horizon", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Candles" (
        symbol text NOT NULL,
        interval text NOT NULL,
        open numeric NOT NULL,
        high numeric NOT NULL,
        low numeric NOT NULL,
        close numeric NOT NULL,
        volume numeric NOT NULL,
        "timestamp" timestamptz NOT NULL,
        UNIQUE (symbol, interval, "timestamp")
      );
      CREATE TABLE public."AI_Crypto_Bot_Candle_Gaps" (
        symbol text NOT NULL,
        interval text NOT NULL,
        gap_start_at timestamptz NOT NULL,
        gap_end_at timestamptz NOT NULL,
        resolved_at timestamptz
      );
      INSERT INTO public."AI_Crypto_Bot_Candles"
        (symbol, interval, open, high, low, close, volume, "timestamp")
      SELECT 'BTC-EUR', '1m', 100, 110, 90, 105, 3,
             '2026-11-10T02:00:00Z'::timestamptz + (n * INTERVAL '1 minute')
      FROM generate_series(0, 604) AS n;
      INSERT INTO public."AI_Crypto_Bot_Candle_Gaps"
        (symbol, interval, gap_start_at, gap_end_at)
      VALUES
        ('BTC-EUR', '1m', '2026-11-10T02:00:00Z', '2026-11-10T12:05:00Z'),
        ('BTC-EUR', '1m', '2026-11-10T10:00:00Z', '2026-11-10T12:05:00Z');
    `);
    const repository = new MarketIngestionRepository({
      async connect() {
        return {
          query: (sql, values) => database.query(sql, values),
          release() {}
        };
      }
    }, { logger });

    await repository.upsertCandles([candle("BTC-EUR", "2026-11-10T12:04:00.000Z")]);

    const gaps = await database.query(`
      SELECT gap_start_at, resolved_at IS NOT NULL AS resolved
      FROM public."AI_Crypto_Bot_Candle_Gaps"
      ORDER BY gap_start_at
    `);
    assert.deepEqual(gaps.rows.map((gap) => gap.resolved), [false, true]);
  } finally {
    await database.close();
  }
});

test("candle persistence rejects batches larger than five markets before connecting", async () => {
  const pool = createPool();
  const repository = new MarketIngestionRepository(pool, { logger });
  const candles = Array.from({ length: 6 }, (_, index) =>
    candle(`MKT${String(index).padStart(3, "0")}-EUR`));

  await assert.rejects(repository.upsertCandles(candles), RangeError);
  const excessiveMarketHistory = Array.from({ length: 501 }, (_, index) =>
    candle("BTC-EUR", new Date(Date.parse("2026-11-10T12:00:00Z") + index * 60000).toISOString()));
  await assert.rejects(repository.upsertCandles(excessiveMarketHistory), RangeError);
  await assert.rejects(repository.upsertCandles([
    candle("BTC-EUR"),
    { ...candle("ETH-EUR"), interval: "5m" }
  ]), { code: "INVALID_STORED_DATA" });
  assert.equal(pool.calls.length, 0);
});

test("candle upserts skip unchanged rows and persist corrected candle values", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Candles" (
        symbol text NOT NULL,
        interval text NOT NULL,
        open numeric NOT NULL,
        high numeric NOT NULL,
        low numeric NOT NULL,
        close numeric NOT NULL,
        volume numeric NOT NULL,
        "timestamp" timestamptz NOT NULL,
        UNIQUE (symbol, interval, "timestamp")
      );
      CREATE TABLE public."AI_Crypto_Bot_Candle_Gaps" (
        symbol text NOT NULL,
        interval text NOT NULL,
        gap_start_at timestamptz NOT NULL,
        gap_end_at timestamptz NOT NULL,
        resolved_at timestamptz
      );
    `);
    const repository = new MarketIngestionRepository({
      async connect() {
        return {
          query: (sql, values) => database.query(sql, values),
          release() {}
        };
      }
    }, { logger });
    const original = candle();

    assert.equal(await repository.upsertCandles([original]), 1);
    assert.equal(await repository.upsertCandles([original]), 0);
    assert.equal(await repository.upsertCandles([{
      ...original,
      close: 106
    }]), 1);

    const stored = await database.query(`
      SELECT close
      FROM public."AI_Crypto_Bot_Candles"
      WHERE symbol = $1 AND interval = $2 AND "timestamp" = $3::timestamptz
    `, [original.symbol, original.interval, original.timestamp]);
    assert.equal(stored.rows[0].close, "106");
  } finally {
    await database.close();
  }
});

test("duplicate candle inputs are rejected before any database connection", async () => {
  const pool = createPool();
  const repository = new MarketIngestionRepository(pool, { logger });

  await assert.rejects(repository.upsertCandles([candle(), candle()]), {
    code: "INVALID_STORED_DATA"
  });
  assert.equal(pool.calls.length, 0);
});

test("scanner event inserts are bounded and use only explicit event columns", async () => {
  const pool = createPool();
  const repository = new MarketIngestionRepository(pool, { logger });
  assert.equal(await repository.insertScannerEvents([{
    symbol: "BTC-EUR",
    event_type: "CANDLE_DATA_MISSING",
    reason: "No valid candles were returned."
  }]), 1);

  const query = pool.calls.find(({ sql }) => sql.includes("AI_Crypto_Bot_Scanner_Events"));
  assert.match(query.sql, /\(symbol, event_type, reason\)/);
  assert.deepEqual(query.values, [
    "BTC-EUR",
    "CANDLE_DATA_MISSING",
    "No valid candles were returned."
  ]);
});
