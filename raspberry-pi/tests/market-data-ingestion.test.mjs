import test from "node:test";
import assert from "node:assert/strict";
import {
  BitvavoProviderError
} from "../src/services/bitvavo-public-client.mjs";
import {
  createMarketDataIngestionService,
  parseCandleRows,
  parseTickerSnapshot,
  SUPPORTED_INGESTION_INTERVALS
} from "../src/services/market-data-ingestion.mjs";

const now = new Date("2026-11-10T12:00:00.000Z");
const nowMs = now.getTime();
const logger = { info() {}, error() {} };
const INTERVAL_MS = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "1d": 24 * 60 * 60_000
};

function watchedMarkets(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
    symbol: `MKT${String(index).padStart(3, "0")}-EUR`,
    enabled: true,
    priority: index + 1
  }));
}

function ticker(market) {
  return {
    market,
    open: "100",
    last: "105",
    high: "110",
    low: "90",
    volume: "10",
    bid: "104.9",
    ask: "105.1"
  };
}

function rawCandle(interval, timestamp =
  Math.floor(nowMs / INTERVAL_MS[interval]) * INTERVAL_MS[interval] - INTERVAL_MS[interval]) {
  return [timestamp, "100", "110", "90", "105", "4"];
}

function createHarness({
  markets = watchedMarkets(2),
  checkpoints = new Map(),
  retryableGaps = new Map(),
  tickers = markets.map(({ symbol }) => ticker(symbol)),
  fetchCandles,
  fetchTicker,
  failSnapshotWriteFor,
  failCandleBatchWrite = false,
  failCandleBatchQueryTimeout = false,
  failCandleGapWrite = false,
  readDelayMs = 0,
  writeDelayMs = 0,
  loggerOverride = logger
} = {}) {
  const calls = {
    marketReads: 0,
    snapshots: [],
    snapshotBatches: [],
    candles: [],
    candleUpsertBatches: [],
    events: [],
    candleRequests: [],
    targetedTickerRequests: [],
    gaps: [],
    gapRetries: [],
    retryableGapReads: [],
    activeReads: 0,
    maxConcurrentReads: 0,
    activeWrites: 0,
    maxConcurrentWrites: 0,
    activeDatabaseOperations: 0,
    maxConcurrentDatabaseOperations: 0
  };
  async function trackedDatabaseOperation(operation, delayMs) {
    calls.activeDatabaseOperations += 1;
    calls.maxConcurrentDatabaseOperations = Math.max(
      calls.maxConcurrentDatabaseOperations,
      calls.activeDatabaseOperations
    );
    try {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      return await operation();
    } finally {
      calls.activeDatabaseOperations -= 1;
    }
  }
  async function trackedRead(operation) {
    calls.activeReads += 1;
    calls.maxConcurrentReads = Math.max(calls.maxConcurrentReads, calls.activeReads);
    try {
      return await trackedDatabaseOperation(operation, readDelayMs);
    } finally {
      calls.activeReads -= 1;
    }
  }
  async function trackedWrite(operation) {
    calls.activeWrites += 1;
    calls.maxConcurrentWrites = Math.max(
      calls.maxConcurrentWrites,
      calls.activeWrites
    );
    try {
      return await trackedDatabaseOperation(operation, writeDelayMs);
    } finally {
      calls.activeWrites -= 1;
    }
  }
  const watchedMarketsRepository = {
    async listEnabled() {
      calls.marketReads += 1;
      return markets;
    }
  };
  const ingestionRepository = {
    async getLatestCandleCheckpoints(symbols, interval) {
      return trackedRead(async () => {
        assert.ok(symbols.length <= 5);
        return new Map(symbols
          .filter((symbol) => checkpoints.has(`${symbol}:${interval}`))
          .map((symbol) => [symbol, checkpoints.get(`${symbol}:${interval}`)]));
      });
    },
    async getRetryableCandleGapCheckpoints(
      symbols,
      interval,
      checkedAt,
      latestCheckpoints
    ) {
      calls.retryableGapReads.push({
        symbols: [...symbols],
        interval,
        checkedAt,
        latestCheckpoints: new Map(latestCheckpoints)
      });
      return trackedRead(async () => new Map(symbols
        .filter((symbol) => retryableGaps.has(`${symbol}:${interval}`))
        .map((symbol) => [symbol, retryableGaps.get(`${symbol}:${interval}`)])));
    },
    async markCandleGapRetried(symbol, interval, gapStartAt, retriedAt) {
      await trackedWrite(async () => {
        calls.gapRetries.push({ symbol, interval, gapStartAt, retriedAt });
      });
    },
    async recordCandleGaps(rows) {
      return trackedWrite(async () => {
        if (failCandleGapWrite) {
          const error = new Error("A PostgreSQL market-data write failed.", {
            cause: new Error("Query read timeout")
          });
          error.name = "MarketIngestionStorageError";
          error.code = "POSTGRES_WRITE_FAILED";
          error.component = "postgres-write-transaction";
          throw error;
        }
        calls.gaps.push(...rows);
        return rows.length;
      });
    },
    async upsertSnapshots(rows) {
      return trackedWrite(async () => {
        if (failSnapshotWriteFor && rows.some(({ symbol }) => symbol === failSnapshotWriteFor)) {
          throw Object.assign(new Error("constraint failure"), { code: "23514" });
        }
        calls.snapshotBatches.push(rows.length);
        calls.snapshots.push(...rows);
        return rows.length;
      });
    },
    async upsertCandles(rows) {
      return trackedWrite(async () => {
        calls.candleUpsertBatches.push(rows.length);
        if (failCandleBatchWrite && new Set(rows.map(({ symbol }) => symbol)).size > 1) {
          throw Object.assign(new Error("batch constraint failure"), { code: "23514" });
        }
        if (failCandleBatchQueryTimeout && new Set(rows.map(({ symbol }) => symbol)).size > 1) {
          const error = new Error("A PostgreSQL market-data write failed.", {
            cause: new Error("Query read timeout")
          });
          error.name = "MarketIngestionStorageError";
          error.code = "POSTGRES_WRITE_FAILED";
          error.component = "postgres-write-transaction";
          throw error;
        }
        for (const row of rows) {
          const key = `${row.symbol}\u0000${row.interval}\u0000${row.timestamp}`;
          const existingIndex = calls.candles.findIndex((candle) =>
            `${candle.symbol}\u0000${candle.interval}\u0000${candle.timestamp}` === key);
          if (existingIndex === -1) {
            calls.candles.push(row);
          } else {
            calls.candles[existingIndex] = row;
          }
          const checkpointKey = `${row.symbol}:${row.interval}`;
          const timestamp = Date.parse(row.timestamp);
          if (timestamp > (checkpoints.get(checkpointKey) ?? -1)) {
            checkpoints.set(checkpointKey, timestamp);
          }
        }
        return rows.length;
      });
    },
    async insertScannerEvents(events) {
      return trackedWrite(async () => {
        calls.events.push(...events);
        return events.length;
      });
    }
  };
  const bitvavoClient = {
    async fetchTickers() {
      return tickers;
    },
    async fetchTicker(symbol) {
      calls.targetedTickerRequests.push(symbol);
      if (fetchTicker) {
        return fetchTicker(symbol, calls);
      }
      return tickers.find((item) => item.market === symbol);
    },
    async fetchCandles(symbol, interval, options) {
      calls.candleRequests.push({ symbol, interval, ...options });
      if (fetchCandles) {
        return fetchCandles(symbol, interval, options, calls);
      }
      return [rawCandle(interval)];
    }
  };
  const service = createMarketDataIngestionService({
    watchedMarketsRepository,
    ingestionRepository,
    bitvavoClient,
    now: () => now,
    logger: loggerOverride
  });
  return { service, calls };
}

test("full 102-market ingestion completes every snapshot and interval batch with bounded concurrency", async () => {
  const markets = watchedMarkets(102);
  let activeRequests = 0;
  let maximumConcurrentRequests = 0;
  const harness = createHarness({
    markets,
    fetchCandles: async (symbol, interval) => {
      activeRequests += 1;
      maximumConcurrentRequests = Math.max(maximumConcurrentRequests, activeRequests);
      await new Promise((resolve) => setTimeout(resolve, 1));
      activeRequests -= 1;
      return [rawCandle(interval)];
    }
  });

  test("snapshot-only ingestion refreshes snapshots without requesting candles", async () => {
    const harness = createHarness();

    const result = await harness.service.run({ intervals: [] });

    assert.equal(result.status, "completed");
    assert.equal(result.snapshots.persisted, 2);
    assert.deepEqual(result.candles, []);
    assert.equal(harness.calls.candleRequests.length, 0);
  });

  test("position exit refresh requests only the open-position symbols and 1m candles", async () => {
    const markets = watchedMarkets(3);
    const harness = createHarness({ markets });
    const symbol = markets[1].symbol;

    const result = await harness.service.refreshPositionExitData({ symbols: [symbol] });

    assert.equal(result.status, "completed");
    assert.equal(result.markets, 1);
    assert.equal(result.providerRequests, 2);
    assert.deepEqual(harness.calls.targetedTickerRequests, [symbol]);
    assert.equal(harness.calls.marketReads, 0);
    assert.deepEqual(harness.calls.snapshots.map(({ symbol: stored }) => stored), [symbol]);
    assert.deepEqual(harness.calls.candleRequests.map(({ symbol: requested, interval }) =>
      ({ symbol: requested, interval })), [{ symbol, interval: "1m" }]);
    assert.equal(harness.calls.candles.length, 1);
  });

  test("position exit refresh skips historical candle-gap retries", async () => {
    const market = watchedMarkets(1)[0];
    const latestCandle = nowMs - INTERVAL_MS["1m"];
    const oldGap = latestCandle - 60 * INTERVAL_MS["1m"];
    const harness = createHarness({
      markets: [market],
      checkpoints: new Map([[`${market.symbol}:1m`, latestCandle]]),
      retryableGaps: new Map([[`${market.symbol}:1m`, oldGap]])
    });

    const result = await harness.service.refreshPositionExitData({ symbols: [market.symbol] });

    assert.equal(result.status, "completed");
    assert.deepEqual(harness.calls.candleRequests.map(({ start }) => start), [latestCandle]);
    assert.deepEqual(harness.calls.retryableGapReads, []);
    assert.deepEqual(harness.calls.gapRetries, []);
  });

  test("position exit refresh rejects duplicate, invalid, and excessive symbol lists", async () => {
    const harness = createHarness();
    await assert.rejects(
      harness.service.refreshPositionExitData({ symbols: ["BTC-EUR", "BTC-EUR"] }),
      TypeError
    );
    await assert.rejects(
      harness.service.refreshPositionExitData({ symbols: ["BAD/SYMBOL"] }),
      TypeError
    );
    await assert.rejects(
      harness.service.refreshPositionExitData({
        symbols: Array.from({ length: 33 }, (_, index) => `MKT${index}-EUR`)
      }),
      TypeError
    );
    assert.equal(harness.calls.targetedTickerRequests.length, 0);
  });

  test("position exit refresh does not request candles after a global current-ticker failure", async () => {
    const harness = createHarness({
      markets: watchedMarkets(1),
      fetchTicker: async () => {
        throw new BitvavoProviderError("RATE_LIMITED", "rate limited");
      }
    });

    const result = await harness.service.refreshPositionExitData({
      symbols: [watchedMarkets(1)[0].symbol]
    });

    assert.equal(result.status, "partial");
    assert.equal(result.snapshots.status, "partial");
    assert.equal(result.candles[0].errorCode, "PROVIDER_UNAVAILABLE");
    assert.equal(harness.calls.candleRequests.length, 0);
  });

  const result = await harness.service.run();

  assert.equal(result.status, "completed");
  assert.equal(result.markets, 102);
  assert.equal(result.batchSize, 5);
  assert.equal(result.batchCount, 21);
  assert.equal(result.snapshots.persisted, 102);
  assert.equal(harness.calls.marketReads, 1);
  assert.equal(harness.calls.snapshots.length, 102);
  assert.equal(harness.calls.snapshotBatches.length, 3);
  assert.deepEqual(harness.calls.snapshotBatches, [50, 50, 2]);
  assert.equal(harness.calls.candleRequests.length, 102 * 6);
  assert.equal(harness.calls.candles.length, 102 * 6);
  assert.equal(maximumConcurrentRequests, 10);
  assert.deepEqual(result.candles.map(({ interval, batchCount, refreshed }) =>
    ({ interval, batchCount, refreshed })), SUPPORTED_INGESTION_INTERVALS.map((interval) =>
    ({ interval, batchCount: 21, refreshed: 102 })));
  assert.ok(harness.calls.candleRequests.every(({ limit, start }) => limit === 150 && start === null));
  assert.equal(harness.calls.events.length, 0);
});

test("runtime can ingest candles first and refresh snapshots in a later snapshot-only pass", async () => {
  const harness = createHarness({ markets: watchedMarkets(2) });

  const candleResult = await harness.service.run({
    intervals: ["1m"],
    includeSnapshots: false
  });

  assert.equal(candleResult.status, "completed");
  assert.equal(candleResult.snapshots.status, "skipped");
  assert.equal(candleResult.snapshots.attempted, 0);
  assert.equal(candleResult.snapshots.persisted, 0);
  assert.equal(candleResult.candles[0].refreshed, 2);
  assert.equal(harness.calls.snapshots.length, 0);
  assert.equal(harness.calls.candleRequests.length, 2);
  assert.ok(candleResult.durationMs >= 0);

  const candleRequestCount = harness.calls.candleRequests.length;
  const snapshotResult = await harness.service.run({ intervals: [] });

  assert.equal(snapshotResult.status, "completed");
  assert.equal(snapshotResult.snapshots.persisted, 2);
  assert.equal(snapshotResult.candles.length, 0);
  assert.equal(harness.calls.snapshots.length, 2);
  assert.equal(harness.calls.candleRequests.length, candleRequestCount);
  assert.ok(snapshotResult.durationMs >= 0);
});

test("a due exit check is served between ingestion batch waves, never beside candle work", async () => {
  const markets = watchedMarkets(25);
  let inFlightCandleRequests = 0;
  const events = [];
  const harness = createHarness({
    markets,
    fetchCandles: async (symbol, interval) => {
      inFlightCandleRequests += 1;
      events.push("candle");
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlightCandleRequests -= 1;
      return [rawCandle(interval)];
    }
  });
  const inFlightAtCheckpoint = [];

  const result = await harness.service.run({
    intervals: ["1m"],
    includeSnapshots: false,
    onCheckpoint: async () => {
      inFlightAtCheckpoint.push(inFlightCandleRequests);
      events.push("checkpoint");
    }
  });

  assert.equal(result.status, "completed");
  assert.equal(result.candles[0].refreshed, 25);
  // 25 markets = 5 batches of 5 = 3 waves of at most 2 batches: one checkpoint before each wave.
  assert.equal(inFlightAtCheckpoint.length, 3);
  assert.ok(inFlightAtCheckpoint.every((count) => count === 0));
  assert.equal(events[0], "checkpoint");
  assert.equal(events.filter((event) => event === "candle").length, 25);
  // Candle requests of later waves come after an earlier checkpoint: the check never waits
  // for the whole interval to finish.
  const firstCandle = events.indexOf("candle");
  const secondCheckpoint = events.indexOf("checkpoint", 1);
  assert.ok(secondCheckpoint > firstCandle);
  assert.ok(events.slice(secondCheckpoint).includes("candle"));
});

test("a failing exit checkpoint is recorded as a warning and does not stop ingestion", async () => {
  const harness = createHarness({ markets: watchedMarkets(12) });
  let calls = 0;

  const result = await harness.service.run({
    intervals: ["1m"],
    includeSnapshots: false,
    onCheckpoint: async () => {
      calls += 1;
      throw new Error("exit check failed");
    }
  });

  assert.equal(calls, 2);
  assert.equal(result.status, "completed");
  assert.equal(result.candles[0].refreshed, 12);
  assert.equal(result.warnings.length, 2);
});

test("ingestion without a checkpoint behaves as before and a non-function checkpoint is rejected", async () => {
  const harness = createHarness({ markets: watchedMarkets(6) });

  const result = await harness.service.run({ intervals: ["1m"], includeSnapshots: false });
  assert.equal(result.candles[0].refreshed, 6);
  assert.deepEqual(result.warnings, []);

  await assert.rejects(
    () => harness.service.run({ intervals: ["1m"], onCheckpoint: "not a function" }),
    TypeError
  );
});

test("candle requests stay concurrent while single-connection database writes are serialized", async () => {
  const markets = watchedMarkets(5);
  let activeRequests = 0;
  let maximumConcurrentRequests = 0;
  const harness = createHarness({
    markets,
    writeDelayMs: 2,
    fetchCandles: async (_symbol, interval) => {
      activeRequests += 1;
      maximumConcurrentRequests = Math.max(maximumConcurrentRequests, activeRequests);
      await new Promise((resolve) => setTimeout(resolve, 5));
      activeRequests -= 1;
      return [rawCandle(interval)];
    }
  });

  const result = await harness.service.run({ intervals: ["1m"] });

  assert.equal(result.status, "completed");
  assert.equal(maximumConcurrentRequests, 5);
  assert.equal(harness.calls.maxConcurrentWrites, 1);
});

test("parallel candle batches serialize all repository operations on the worker connection", async () => {
  const harness = createHarness({
    markets: watchedMarkets(25),
    readDelayMs: 2,
    writeDelayMs: 1
  });

  const result = await harness.service.run({ intervals: ["1m"], includeSnapshots: false });

  assert.equal(result.status, "completed");
  assert.equal(harness.calls.maxConcurrentDatabaseOperations, 1);
});

test("candle writes are grouped by bounded market batch and report database timing", async () => {
  const entries = [];
  const harness = createHarness({
    markets: watchedMarkets(6),
    loggerOverride: {
      info(message) {
        entries.push(JSON.parse(message));
      },
      error() {}
    }
  });

  const result = await harness.service.run({ intervals: ["1m"], includeSnapshots: false });

  assert.equal(result.status, "completed");
  assert.equal(result.candles[0].refreshed, 6);
  assert.deepEqual(harness.calls.candleUpsertBatches, [5, 1]);
  const batchEvents = entries.filter(({ event }) => event === "market_candle_batch_completed");
  assert.equal(batchEvents.length, 2);
  assert.ok(batchEvents.every(({ databaseTimings }) =>
    databaseTimings.candle_checkpoint.count === 1
      && databaseTimings.candle_upsert_batch.count === 1
      && Number.isInteger(databaseTimings.candle_upsert_batch.queueWaitMs)
      && Number.isInteger(databaseTimings.candle_upsert_batch.operationMs)));
});

test("a failed grouped candle write falls back to isolated per-market writes", async () => {
  const harness = createHarness({
    markets: watchedMarkets(5),
    failCandleBatchWrite: true
  });

  const result = await harness.service.run({ intervals: ["1m"], includeSnapshots: false });

  assert.equal(result.status, "completed");
  assert.equal(result.candles[0].refreshed, 5);
  assert.equal(result.candles[0].failed, 0);
  assert.deepEqual(harness.calls.candleUpsertBatches, [5, 1, 1, 1, 1, 1]);
});

test("a PostgreSQL write timeout stops candle fallback retries", async () => {
  const failureLogs = [];
  const harness = createHarness({
    markets: watchedMarkets(5),
    failCandleBatchQueryTimeout: true,
    loggerOverride: {
      info() {},
      error(message) {
        failureLogs.push(JSON.parse(message));
      }
    }
  });

  const result = await harness.service.run({ intervals: ["1m"], includeSnapshots: false });
  const diagnostic = failureLogs.find(({ event, stage }) =>
    event === "market_data_ingestion_failure" && stage === "candle-storage");

  assert.equal(result.candles[0].status, "database-unavailable");
  assert.equal(result.candles[0].failed, 5);
  assert.equal(result.failureCode, "POSTGRES_QUERY_TIMEOUT");
  assert.deepEqual(harness.calls.candleUpsertBatches, [5]);
  assert.equal(diagnostic.interval, "1m");
  assert.equal(diagnostic.batch, 0);
  assert.equal(diagnostic.batchCount, 1);
  assert.equal(diagnostic.symbolCount, 5);
  assert.deepEqual(diagnostic.symbols, watchedMarkets(5).map(({ symbol }) => symbol).sort());
  assert.ok(Date.parse(diagnostic.candleTimestampStart) <= Date.parse(diagnostic.candleTimestampEnd));
  const storageEvents = harness.calls.events.filter(({ event_type }) =>
    event_type === "CANDLE_DATA_STORAGE_ERROR");
  assert.equal(storageEvents.length, 5);
  assert.ok(storageEvents.every(({ reason }) =>
    reason.includes("upsert_candles: POSTGRES_QUERY_TIMEOUT")
    && !reason.includes("Query read timeout")));
});

test("a candle-gap write timeout fails ingestion with its specific failure code", async () => {
  const failureLogs = [];
  const harness = createHarness({
    markets: watchedMarkets(1),
    checkpoints: new Map([["MKT000-EUR:1m", nowMs - 4 * 60_000]]),
    fetchCandles: async (_symbol, interval) => [
      rawCandle(interval, nowMs - 2 * 60_000)
    ],
    failCandleGapWrite: true,
    loggerOverride: {
      info() {},
      error(message) {
        failureLogs.push(JSON.parse(message));
      }
    }
  });

  const result = await harness.service.run({ intervals: ["1m"], includeSnapshots: false });
  const diagnostic = failureLogs.find(({ event, stage }) =>
    event === "market_data_ingestion_failure" && stage === "candle-gap-storage");

  assert.equal(result.status, "failed");
  assert.equal(result.candles[0].status, "database-unavailable");
  assert.equal(result.failureCode, "POSTGRES_QUERY_TIMEOUT");
  assert.equal(diagnostic.code, "POSTGRES_QUERY_TIMEOUT");
  const storageEvents = harness.calls.events.filter(({ event_type }) =>
    event_type === "CANDLE_DATA_STORAGE_ERROR");
  assert.equal(storageEvents.length, 1);
  assert.ok(storageEvents.every(({ reason }) =>
    reason.includes("record_candle_gaps: POSTGRES_QUERY_TIMEOUT")
    && !reason.includes("Query read timeout")));
});

test("candle batch logs include wall time and provider latency percentiles", async () => {
  const entries = [];
  const markets = watchedMarkets(6);
  const harness = createHarness({
    markets,
    loggerOverride: {
      info(message) {
        entries.push(JSON.parse(message));
      },
      error() {}
    }
  });

  await harness.service.run({ intervals: ["1m"], includeSnapshots: false });

  const batchEvents = entries.filter(({ event }) => event === "market_candle_batch_completed");
  assert.equal(batchEvents.length, 2);
  assert.deepEqual(batchEvents.map(({ batch }) => batch).sort((a, b) => a - b), [0, 1]);
  assert.ok(batchEvents.every(({ durationMs, providerRequests, providerRequestDurationMs }) =>
    Number.isInteger(durationMs)
      && providerRequests > 0
      && providerRequestDurationMs.p50 >= 0
      && providerRequestDurationMs.p95 >= providerRequestDurationMs.p50
      && providerRequestDurationMs.max >= providerRequestDurationMs.p95));
});

test("a new market bootstraps at most 150 closed candles for its interval", async () => {
  const markets = watchedMarkets(1);
  const targetTimestamp = Math.floor(nowMs / INTERVAL_MS["1m"]) * INTERVAL_MS["1m"]
    - INTERVAL_MS["1m"];
  const harness = createHarness({
    markets,
    fetchCandles: async (_symbol, _interval, { limit }) =>
      Array.from({ length: limit }, (_, index) =>
        rawCandle("1m", targetTimestamp - (limit - index - 1) * INTERVAL_MS["1m"]))
  });

  const result = await harness.service.run({ intervals: ["1m"] });

  assert.equal(result.status, "completed");
  assert.equal(harness.calls.candleRequests.length, 1);
  assert.equal(harness.calls.candleRequests[0].limit, 150);
  assert.equal(harness.calls.candles.length, 150);
  assert.equal(new Set(harness.calls.candles.map(({ timestamp }) => timestamp)).size, 150);
  assert.equal(harness.calls.candles.at(-1).timestamp, new Date(targetTimestamp).toISOString());
});

test("initial bootstrap records omitted candles before the first returned candle", async () => {
  const market = watchedMarkets(1)[0];
  const targetTimestamp = Math.floor(nowMs / INTERVAL_MS["1m"]) * INTERVAL_MS["1m"]
    - INTERVAL_MS["1m"];
  const harness = createHarness({
    markets: [market],
    fetchCandles: async () => [rawCandle("1m", targetTimestamp)]
  });

  await harness.service.run({ intervals: ["1m"] });

  assert.deepEqual(harness.calls.gaps.map((gap) => ({
    start: gap.gap_start_at,
    end: gap.gap_end_at,
    condition: gap.observed_condition,
    cause: gap.cause_code
  })), [{
    start: new Date(targetTimestamp - 149 * INTERVAL_MS["1m"]).toISOString(),
    end: new Date(targetTimestamp).toISOString(),
    condition: "CANDLE_OMITTED",
    cause: null
  }]);
});

test("checkpointed intervals resume from the latest stored timestamp and skip not-yet-due candles", async () => {
  const markets = watchedMarkets(2);
  const latest = nowMs - 3 * INTERVAL_MS["1m"];
  const recent = nowMs - 30_000;
  const harness = createHarness({
    markets,
    checkpoints: new Map([
      [`${markets[0].symbol}:1m`, latest],
      [`${markets[1].symbol}:1m`, recent]
    ]),
    fetchCandles: async (_symbol, _interval, { start }) => [
      rawCandle("1m", start),
      rawCandle("1m", start + INTERVAL_MS["1m"]),
      rawCandle("1m", start + 2 * INTERVAL_MS["1m"])
    ]
  });

  const result = await harness.service.run({ intervals: ["1m"] });

  assert.equal(result.status, "completed");
  assert.equal(result.candles[0].refreshed, 1);
  assert.equal(result.candles[0].unchanged, 1);
  assert.equal(harness.calls.candleRequests.length, 1);
  assert.deepEqual(
    { start: harness.calls.candleRequests[0].start, limit: harness.calls.candleRequests[0].limit },
    { start: latest, limit: 4 }
  );
  assert.equal(harness.calls.candles.length, 3);
});

test("candle omission ranges are persisted with unknown cause and exact exclusive bounds", async () => {
  const market = watchedMarkets(1)[0];
  const firstStored = Date.parse("2026-11-10T11:55:00.000Z");
  const harness = createHarness({
    markets: [market],
    checkpoints: new Map([[`${market.symbol}:1m`, firstStored]]),
    fetchCandles: async () => [
      rawCandle("1m", firstStored + 60_000),
      rawCandle("1m", firstStored + 180_000),
      rawCandle("1m", firstStored + 240_000)
    ]
  });

  await harness.service.run({ intervals: ["1m"] });

  assert.deepEqual(harness.calls.gaps.map((gap) => [
    gap.gap_start_at,
    gap.gap_end_at,
    gap.observed_condition,
    gap.cause_code
  ]), [[
    "2026-11-10T11:57:00.000Z",
    "2026-11-10T11:58:00.000Z",
    "CANDLE_OMITTED",
    null
  ]]);
});

test("retryable candle gaps are refetched from their start with bounded retry scheduling", async () => {
  const market = watchedMarkets(1)[0];
  const gapStart = Date.parse("2026-11-10T11:57:00.000Z");
  const harness = createHarness({
    markets: [market],
    checkpoints: new Map([[`${market.symbol}:1m`, Date.parse("2026-11-10T11:59:00.000Z")]]),
    retryableGaps: new Map([[`${market.symbol}:1m`, gapStart]]),
    fetchCandles: async (_symbol, _interval, { start }) => {
      assert.equal(start, gapStart);
      return [
        rawCandle("1m", gapStart),
        rawCandle("1m", gapStart + 60_000)
      ];
    }
  });

  const result = await harness.service.run({ intervals: ["1m"] });

  assert.equal(result.candles[0].gapRetries, 1);
  assert.equal(harness.calls.gapRetries.length, 1);
  assert.equal(harness.calls.gapRetries[0].gapStartAt, new Date(gapStart).toISOString());
  assert.equal(
    harness.calls.retryableGapReads[0].latestCheckpoints.get(market.symbol),
    Date.parse("2026-11-10T11:59:00.000Z")
  );
});

test("existing markets catch up in bounded pages without missing or duplicating candles", async () => {
  const markets = watchedMarkets(1);
  const interval = "1m";
  const duration = INTERVAL_MS[interval];
  const targetTimestamp = Math.floor(nowMs / duration) * duration - duration;
  const firstTimestamp = targetTimestamp - 1000 * duration;
  const checkpoints = new Map([[`${markets[0].symbol}:${interval}`, firstTimestamp]]);
  const harness = createHarness({
    markets,
    checkpoints,
    fetchCandles: async (_symbol, requestedInterval, { limit, start }) =>
      Array.from({ length: limit }, (_, index) =>
        rawCandle(requestedInterval, start + index * duration))
  });

  for (let attempt = 0; attempt < 5
    && checkpoints.get(`${markets[0].symbol}:${interval}`) < targetTimestamp; attempt += 1) {
    const result = await harness.service.run({ intervals: [interval] });
    assert.equal(result.status, "completed");
  }

  const requested = harness.calls.candleRequests;
  assert.ok(requested.length > 1);
  assert.ok(requested.every(({ limit }) => limit <= 500));
  assert.equal(requested[0].limit, 500);
  assert.equal(requested[0].start, firstTimestamp);
  assert.equal(checkpoints.get(`${markets[0].symbol}:${interval}`), targetTimestamp);
  const timestamps = harness.calls.candles.map(({ timestamp }) => Date.parse(timestamp)).sort((a, b) => a - b);
  const expected = Array.from({ length: 1001 }, (_, index) => firstTimestamp + index * duration);
  assert.deepEqual(timestamps, expected);
});

test("one-minute ingestion logs candle close age and local observation time", async () => {
  const markets = watchedMarkets(2);
  const progressLogs = [];
  const harness = createHarness({
    markets,
    fetchCandles: async (symbol, interval) => [
      rawCandle(interval, nowMs - (symbol === markets[0].symbol ? 6 : 2) * 60_000)
    ],
    loggerOverride: {
      info(message) {
        progressLogs.push(JSON.parse(message));
      },
      error() {}
    }
  });

  await harness.service.run({ intervals: ["1m"] });

  const summary = progressLogs.find(({ event }) =>
    event === "market_candle_observation_summary");
  assert.equal(summary.interval, "1m");
  assert.equal(summary.observedAt, now.toISOString());
  assert.equal(summary.observationCount, 2);
  assert.equal(summary.ageSinceCloseMs.p50, 60_000);
  assert.equal(summary.ageSinceCloseMs.p95, 300_000);
  assert.equal(summary.ageSinceCloseMs.max, 300_000);
  assert.deepEqual(summary.oldestObserved[0], {
    symbol: markets[0].symbol,
    candleAt: new Date(nowMs - 6 * 60_000).toISOString(),
    observedAt: now.toISOString(),
    ageSinceCloseMs: 300_000
  });
});

test("invalid candle checkpoints log a complete diagnostic instead of UNKNOWN", async () => {
  const markets = watchedMarkets(1);
  const failureLogs = [];
  const harness = createHarness({
    markets,
    checkpoints: new Map([[`${markets[0].symbol}:1m`, nowMs + 1]]),
    loggerOverride: {
      info() {},
      error(message) {
        failureLogs.push(JSON.parse(message));
      }
    }
  });

  const result = await harness.service.run({ intervals: ["1m"] });
  const diagnostic = failureLogs.find(({ event, stage }) =>
    event === "market_data_ingestion_failure" && stage === "candle-refresh");

  assert.equal(result.status, "partial");
  assert.equal(result.candles[0].failed, 1);
  assert.equal(diagnostic.code, "INVALID_CANDLE_CHECKPOINT");
  assert.equal(diagnostic.category, "data_validation");
  assert.equal(diagnostic.component, "market-data-ingestion");
  assert.match(diagnostic.message, /checkpoint is invalid or lies in the future/);
  assert.equal("stack" in diagnostic, false);
});

test("a market-specific provider failure does not block other markets or persist stale replacements", async () => {
  const markets = watchedMarkets(3);
  const failingSymbol = markets[1].symbol;
  const harness = createHarness({
    markets,
    fetchCandles: async (symbol, interval) => {
      if (symbol === failingSymbol) {
        throw new BitvavoProviderError("MARKET_NOT_FOUND", "not found");
      }
      return [rawCandle(interval)];
    }
  });

  const result = await harness.service.run({ intervals: ["5m"] });

  assert.equal(result.status, "partial");
  assert.equal(result.candles[0].refreshed, 2);
  assert.equal(result.candles[0].failed, 1);
  assert.equal(result.candles[0].marketNotFound, 1);
  assert.equal(harness.calls.candles.length, 2);
  assert.ok(harness.calls.events.some(({ symbol, event_type }) =>
    symbol === failingSymbol && event_type === "MARKET_NOT_FOUND"));
});

test("one invalid snapshot does not discard other watched-market snapshots", async () => {
  const markets = watchedMarkets(2);
  const harness = createHarness({
    markets,
    tickers: [
      ticker(markets[0].symbol),
      { ...ticker(markets[1].symbol), high: "101" }
    ],
    fetchCandles: async (_symbol, interval) => [rawCandle(interval)]
  });

  const result = await harness.service.run({ intervals: ["1m"] });

  assert.equal(result.status, "partial");
  assert.equal(result.snapshots.persisted, 1);
  assert.equal(result.snapshots.failed, 1);
  assert.deepEqual(harness.calls.snapshots.map(({ symbol }) => symbol), [markets[0].symbol]);
  assert.equal(result.candles[0].refreshed, 2);
});

test("a storage failure is retried per market and a failing market does not discard its batch peers", async () => {
  const markets = watchedMarkets(3);
  const harness = createHarness({
    markets,
    failSnapshotWriteFor: markets[1].symbol
  });

  const result = await harness.service.run({ intervals: ["1m"] });

  assert.equal(result.snapshots.persisted, 2);
  assert.equal(result.snapshots.failed, 1);
  assert.equal(result.candles[0].refreshed, 3);
  assert.ok(harness.calls.events.some(({ symbol, event_type }) =>
    symbol === markets[1].symbol && event_type === "MARKET_DATA_STORAGE_ERROR"));
});

test("unsupported intervals fail before market or provider access", async () => {
  const harness = createHarness();

  await assert.rejects(harness.service.run({ intervals: ["3m"] }), /supported intervals/);
  assert.equal(harness.calls.marketReads, 0);
  assert.equal(harness.calls.candleRequests.length, 0);
});

test("ticker and candle parsers reject invalid values and collapse identical duplicate candles", () => {
  assert.equal(parseTickerSnapshot({ ...ticker("BTC-EUR"), open: "0" }, now.toISOString()), null);
  assert.equal(parseTickerSnapshot({
    ...ticker("BTC-EUR"),
    bid: "106",
    ask: "105"
  }, now.toISOString()), null);
  const snapshot = parseTickerSnapshot(ticker("BTC-EUR"), now.toISOString());
  assert.equal(snapshot.bid, 104.9);
  assert.equal(snapshot.ask, 105.1);
  const timestamp = Math.floor(nowMs / INTERVAL_MS["1m"]) * INTERVAL_MS["1m"]
    - INTERVAL_MS["1m"];
  const openTimestamp = timestamp + INTERVAL_MS["1m"];
  const parsed = parseCandleRows([
    rawCandle("1m", timestamp),
    rawCandle("1m", timestamp),
    [timestamp + 1, "100", "110", "90", "105", "4"],
    rawCandle("1m", openTimestamp)
  ], {
    symbol: "BTC-EUR",
    interval: "1m",
    limit: 4,
    nowMs
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].timestamp, new Date(timestamp).toISOString());
});

test("daily candle ingestion excludes the active UTC-day candle until its close", () => {
  const dayStart = Date.parse("2026-11-13T00:00:00.000Z");
  const activeCandle = rawCandle("1d", dayStart);
  assert.deepEqual(parseCandleRows([activeCandle], {
    symbol: "BTC-EUR",
    interval: "1d",
    limit: 1,
    nowMs: dayStart + 2 * 60 * 1000
  }), []);
  const closed = parseCandleRows([activeCandle], {
    symbol: "BTC-EUR",
    interval: "1d",
    limit: 1,
    nowMs: dayStart + INTERVAL_MS["1d"]
  });
  assert.equal(closed.length, 1);
  assert.equal(closed[0].timestamp, new Date(dayStart).toISOString());
});

test("conflicting duplicate provider candles fail the affected market", () => {
  const timestamp = Math.floor(nowMs / INTERVAL_MS["1m"]) * INTERVAL_MS["1m"]
    - INTERVAL_MS["1m"];
  assert.throws(() => parseCandleRows([
    rawCandle("1m", timestamp),
    [timestamp, "100", "110", "90", "106", "4"]
  ], {
    symbol: "BTC-EUR",
    interval: "1m",
    limit: 2,
    nowMs
  }), { code: "INVALID_PROVIDER_RESPONSE" });
});
