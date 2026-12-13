import {
  queryWithMinimumTimeout,
  withWriteTransaction
} from "../database/write-transaction.mjs";
import {
  queryReadOnly,
  readTimestamp,
  RepositoryDataError
} from "./postgres-read.mjs";
import { performance } from "node:perf_hooks";
import { createIngestionFailureDiagnostic } from "../services/ingestion-diagnostics.mjs";
import { describeFailure } from "../services/failure-code.mjs";
import { CANDLE_INTERVAL_MS } from "../services/candle-intervals.mjs";

export const MAX_INGESTION_MARKETS_PER_BATCH = 5;
export const MAX_SNAPSHOT_MARKETS_PER_BATCH = 50;
export const MAX_CANDLES_PER_MARKET_REQUEST = 500;
export const CANDLE_WRITE_BATCH_SIZE = 100;
export const CANDLE_WRITE_QUERY_TIMEOUT_MS = 15_000;
const MIN_CANDLE_UPSERT_TIMEOUT_RETRY_SIZE = 25;
const MAX_CANDLES_PER_INGESTION_BATCH =
  MAX_CANDLES_PER_MARKET_REQUEST * MAX_INGESTION_MARKETS_PER_BATCH;
const MARKET_SYMBOL_PATTERN = /^[A-Z0-9]+-[A-Z0-9]+$/;
const CANDLE_INTERVALS = Object.freeze(["1m", "5m", "15m", "1h", "4h", "1d"]);
const CANDLE_CHECKPOINT_SQL = `
  SELECT requested.symbol, latest_candle.latest_timestamp
  FROM unnest($1::text[]) AS requested(symbol)
  CROSS JOIN LATERAL (
    SELECT candle."timestamp" AS latest_timestamp
    FROM public."AI_Crypto_Bot_Candles" AS candle
    WHERE candle.symbol = requested.symbol
      AND candle.interval = $2
    ORDER BY candle."timestamp" DESC
    LIMIT 1
  ) AS latest_candle
  ORDER BY requested.symbol ASC
`;
const SNAPSHOT_UPSERT_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Market_Data"
    (symbol, price, volume, daily_change, high_24h, low_24h, captured_at, bid, ask)
  VALUES %VALUES%
  ON CONFLICT (symbol) DO UPDATE
  SET price = EXCLUDED.price,
      volume = EXCLUDED.volume,
      daily_change = EXCLUDED.daily_change,
      high_24h = EXCLUDED.high_24h,
      low_24h = EXCLUDED.low_24h,
      captured_at = EXCLUDED.captured_at,
      bid = EXCLUDED.bid,
      ask = EXCLUDED.ask
`;
const CANDLE_UPSERT_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Candles" AS stored
    (symbol, interval, open, high, low, close, volume, "timestamp")
  VALUES %VALUES%
  ON CONFLICT (symbol, interval, "timestamp") DO UPDATE
  SET open = EXCLUDED.open,
      high = EXCLUDED.high,
      low = EXCLUDED.low,
      close = EXCLUDED.close,
      volume = EXCLUDED.volume
  WHERE (stored.open, stored.high, stored.low, stored.close, stored.volume)
    IS DISTINCT FROM
    (EXCLUDED.open, EXCLUDED.high, EXCLUDED.low, EXCLUDED.close, EXCLUDED.volume)
`;
const SNAPSHOT_LOCK_SQL = `
  LOCK TABLE public."AI_Crypto_Bot_Market_Data" IN SHARE ROW EXCLUSIVE MODE
`;
const CANDLE_LOCK_SQL = `
  LOCK TABLE public."AI_Crypto_Bot_Candles" IN SHARE ROW EXCLUSIVE MODE
`;
const RETRYABLE_CANDLE_GAPS_SQL = `
  SELECT requested.symbol, retryable_gap.gap_start_at
  FROM unnest($1::text[], $4::timestamptz[])
    AS requested(symbol, earliest_retryable_at)
  CROSS JOIN LATERAL (
    SELECT gap.gap_start_at
    FROM public."AI_Crypto_Bot_Candle_Gaps" AS gap
    WHERE gap.symbol = requested.symbol
      AND gap.interval = $2
      AND gap.resolved_at IS NULL
      AND gap.retry_after_at <= $3::timestamptz
      AND (
        gap.observed_condition = 'PROVIDER_REQUEST_FAILED'
        OR gap.cause_code IS NOT NULL
      )
      AND gap.gap_start_at >= requested.earliest_retryable_at
    ORDER BY gap.gap_start_at ASC
    LIMIT 1
  ) AS retryable_gap
  ORDER BY requested.symbol ASC
`;
const MARK_CANDLE_GAP_RETRIED_SQL = `
  UPDATE public."AI_Crypto_Bot_Candle_Gaps"
  SET retry_count = retry_count + 1,
      last_retry_at = $4::timestamptz,
      retry_after_at = $4::timestamptz + INTERVAL '1 hour'
  WHERE symbol = $1
    AND interval = $2
    AND gap_start_at = $3::timestamptz
    AND resolved_at IS NULL
`;

export class MarketIngestionStorageError extends Error {
  constructor(cause, operationName) {
    super("A PostgreSQL market-data write failed.", { cause });
    this.name = "MarketIngestionStorageError";
    this.code = "POSTGRES_WRITE_FAILED";
    this.component = "postgres-write-transaction";
    this.operationName = operationName;
  }
}

export class MarketCheckpointError extends Error {
  constructor(reason) {
    super("The stored candle checkpoint does not match the ingestion request.");
    this.name = "MarketCheckpointError";
    this.code = "INVALID_CANDLE_CHECKPOINT";
    this.component = "market-ingestion-repository";
    this.reason = reason;
  }
}

export class MarketIngestionRepository {
  constructor(pool, { logger = console } = {}) {
    this.pool = pool;
    this.logger = logger;
  }

  async getLatestCandleCheckpoints(symbols, interval) {
    validateMarketBatch(symbols);
    validateInterval(interval);
    if (symbols.length === 0) {
      return new Map();
    }

    const result = await queryReadOnly(
      this.pool,
      CANDLE_CHECKPOINT_SQL,
      [symbols, interval],
      { logger: this.logger, operationName: "candle_checkpoint" }
    );
    const requestedSymbols = new Set(symbols);
    const checkpoints = new Map();
    for (const row of result.rows) {
      if (typeof row.symbol !== "string"
        || !requestedSymbols.has(row.symbol)
        || checkpoints.has(row.symbol)) {
        throw new MarketCheckpointError("unexpected or repeated symbol");
      }
      checkpoints.set(
        row.symbol,
        Date.parse(readTimestamp(row.latest_timestamp, "candle checkpoint"))
      );
    }
    return checkpoints;
  }

  async getRetryableCandleGapCheckpoints(
    symbols,
    interval,
    checkedAt,
    latestCheckpoints
  ) {
    validateMarketBatch(symbols);
    validateInterval(interval);
    if (!Number.isFinite(Date.parse(checkedAt))) {
      throw new TypeError("A valid candle-gap retry timestamp is required.");
    }
    if (!(latestCheckpoints instanceof Map)) {
      throw new TypeError("Latest candle checkpoints are required for gap retries.");
    }
    if (symbols.length === 0) {
      return new Map();
    }
    const checkedAtMs = Date.parse(checkedAt);
    const maximumLookbackMs = MAX_CANDLES_PER_MARKET_REQUEST * CANDLE_INTERVAL_MS[interval];
    const earliestRetryableAt = symbols.map((symbol) => {
      const checkpoint = latestCheckpoints.get(symbol);
      const anchor = checkpoint === undefined ? checkedAtMs : checkpoint;
      if (!Number.isSafeInteger(anchor) || anchor < 0) {
        throw new TypeError("A valid latest candle checkpoint is required for gap retries.");
      }
      return new Date(Math.max(0, anchor - maximumLookbackMs)).toISOString();
    });
    const result = await queryReadOnly(
      this.pool,
      RETRYABLE_CANDLE_GAPS_SQL,
      [symbols, interval, checkedAt, earliestRetryableAt],
      { logger: this.logger, operationName: "retryable_gap_checkpoint" }
    );
    const requestedSymbols = new Set(symbols);
    const checkpoints = new Map();
    for (const row of result.rows) {
      if (typeof row.symbol !== "string"
        || !requestedSymbols.has(row.symbol)
        || checkpoints.has(row.symbol)) {
        throw new MarketCheckpointError("unexpected or repeated retryable gap symbol");
      }
      checkpoints.set(
        row.symbol,
        Date.parse(readTimestamp(row.gap_start_at, "retryable candle gap"))
      );
    }
    return checkpoints;
  }

  async markCandleGapRetried(symbol, interval, gapStartAt, retriedAt) {
    validateCandleGapRetry(symbol, interval, gapStartAt, retriedAt);
    try {
      const result = await withWriteTransaction(
        this.pool,
        (client) => queryWithMinimumTimeout(client, MARK_CANDLE_GAP_RETRIED_SQL, [
          symbol,
          interval,
          gapStartAt,
          retriedAt
        ], CANDLE_WRITE_QUERY_TIMEOUT_MS),
        {
          logger: this.logger,
          operationName: "mark_candle_gap_retried",
          queryTimeoutMillis: CANDLE_WRITE_QUERY_TIMEOUT_MS
        }
      );
      if (result.rowCount !== 1) {
        throw new MarketCheckpointError("retryable candle gap disappeared before retry");
      }
    } catch (error) {
      if (error instanceof MarketCheckpointError) {
        throw error;
      }
      this.logWriteFailure(error, "candle_gap_retry");
      throw new MarketIngestionStorageError(error, "mark_candle_gap_retried");
    }
  }

  async upsertSnapshots(rows) {
    validateSnapshotRows(rows);
    if (rows.length === 0) {
      return 0;
    }
    return this.writeWithConstraintFallback(
      rows,
      SNAPSHOT_UPSERT_SQL,
      SNAPSHOT_LOCK_SQL,
      buildSnapshotValues,
      fallbackSnapshotUpsert,
      "upsert_snapshots"
    );
  }

  async upsertCandles(rows) {
    validateCandleRows(rows);
    if (rows.length === 0) {
      return 0;
    }

    let persisted = 0;
    for (let offset = 0; offset < rows.length; offset += CANDLE_WRITE_BATCH_SIZE) {
      const batch = rows.slice(offset, offset + CANDLE_WRITE_BATCH_SIZE);
      try {
        persisted += await this.writeCandleBatch(batch);
      } catch (error) {
        if (batch.length < MIN_CANDLE_UPSERT_TIMEOUT_RETRY_SIZE * 2
          || !isPostgresQueryTimeout(error)) {
          throw error;
        }
        const midpoint = Math.ceil(batch.length / 2);
        const retryBatches = [batch.slice(0, midpoint), batch.slice(midpoint)];
        this.logCandleUpsertTimeoutSplit(batch.length, retryBatches);
        for (const retryBatch of retryBatches) {
          persisted += await this.writeCandleBatch(retryBatch);
        }
      }
    }
    await this.resolveCandleGaps(rows);
    return persisted;
  }

  async writeCandleBatch(batch) {
    return this.writeWithConstraintFallback(
      batch,
      CANDLE_UPSERT_SQL,
      CANDLE_LOCK_SQL,
      buildCandleValues,
      fallbackCandleUpsert,
      "upsert_candles",
      CANDLE_WRITE_QUERY_TIMEOUT_MS
    );
  }

  logCandleUpsertTimeoutSplit(batchSize, retryBatches) {
    const log = typeof this.logger.warn === "function" ? this.logger.warn : this.logger.error;
    if (typeof log !== "function") {
      return;
    }
    log.call(this.logger, JSON.stringify({
      event: "market_candle_upsert_timeout_split",
      component: "market-ingestion-repository",
      code: "POSTGRES_QUERY_TIMEOUT",
      batchSize,
      retryBatchSizes: retryBatches.map(({ length }) => length)
    }));
  }

  async recordCandleGaps(rows) {
    validateCandleGaps(rows);
    if (rows.length === 0) {
      return 0;
    }
    let persisted = 0;
    for (let offset = 0; offset < rows.length; offset += CANDLE_WRITE_BATCH_SIZE) {
      const batch = rows.slice(offset, offset + CANDLE_WRITE_BATCH_SIZE);
      const values = buildCandleGapValues(batch);
      const recordStartedAt = performance.now();
      try {
        const result = await withWriteTransaction(this.pool, (client) =>
          queryWithMinimumTimeout(client, `
          INSERT INTO public."AI_Crypto_Bot_Candle_Gaps" AS stored
            (symbol, interval, gap_start_at, gap_end_at, observed_condition,
             cause_code, detected_at, last_detected_at, retry_after_at)
          VALUES ${values.sql}
          ON CONFLICT (symbol, interval, gap_start_at) DO UPDATE
          SET gap_end_at = GREATEST(
                stored.gap_end_at,
                EXCLUDED.gap_end_at
              ),
              observed_condition = EXCLUDED.observed_condition,
              cause_code = EXCLUDED.cause_code,
              last_detected_at = GREATEST(
                stored.last_detected_at,
                EXCLUDED.last_detected_at
              )
          WHERE stored.resolved_at IS NULL
            AND (
              stored.gap_end_at < EXCLUDED.gap_end_at
              OR stored.observed_condition IS DISTINCT FROM EXCLUDED.observed_condition
              OR stored.cause_code IS DISTINCT FROM EXCLUDED.cause_code
              OR stored.last_detected_at
                <= EXCLUDED.last_detected_at - INTERVAL '1 hour'
            )
        `, values.parameters, CANDLE_WRITE_QUERY_TIMEOUT_MS), {
          logger: this.logger,
          operationName: "record_candle_gaps",
          queryTimeoutMillis: CANDLE_WRITE_QUERY_TIMEOUT_MS
        });
        persisted += result.rowCount;
      } catch (error) {
        this.logWriteFailure(error, "candle_gaps", {
          operationName: "record_candle_gaps",
          rows: batch.length,
          durationMs: Math.max(0, Math.round(performance.now() - recordStartedAt))
        });
        throw new MarketIngestionStorageError(error, "record_candle_gaps");
      }
    }
    return persisted;
  }

  async resolveCandleGaps(rows) {
    const groups = new Map();
    for (const row of rows) {
      const markets = groups.get(row.interval) || new Map();
      const timestamps = markets.get(row.symbol) || [];
      timestamps.push(Date.parse(row.timestamp));
      markets.set(row.symbol, timestamps);
      groups.set(row.interval, markets);
    }
    for (const [interval, markets] of groups.entries()) {
      const requestedRanges = [];
      const intervalDurationMs = CANDLE_INTERVAL_MS[interval];
      for (const [symbol, marketTimestamps] of markets.entries()) {
        const timestamps = [...new Set(marketTimestamps)].sort((left, right) => left - right);
        let rangeStart = timestamps[0];
        let rangeEnd = rangeStart;
        const appendRange = () => requestedRanges.push({
          symbol,
          minTimestamp: new Date(rangeStart).toISOString(),
          maxTimestamp: new Date(rangeEnd).toISOString()
        });
        for (const timestamp of timestamps.slice(1)) {
          if (timestamp !== rangeEnd + intervalDurationMs) {
            appendRange();
            rangeStart = timestamp;
          }
          rangeEnd = timestamp;
        }
        appendRange();
      }
      const resolveStartedAt = performance.now();
      try {
        await withWriteTransaction(this.pool, (client) =>
          queryWithMinimumTimeout(client, `
          WITH requested_ranges AS (
            SELECT requested.symbol, requested.min_timestamp, requested.max_timestamp
            FROM unnest(
              $2::text[],
              $3::timestamptz[],
              $4::timestamptz[]
            ) AS requested(symbol, min_timestamp, max_timestamp)
          ),
          candidate_gaps AS MATERIALIZED (
            SELECT DISTINCT
              candidate.symbol,
              candidate.interval,
              candidate.gap_start_at,
              candidate.gap_end_at
            FROM requested_ranges AS requested
            CROSS JOIN LATERAL (
              SELECT gap.symbol, gap.interval, gap.gap_start_at, gap.gap_end_at
              FROM public."AI_Crypto_Bot_Candle_Gaps" AS gap
              WHERE gap.interval = $1
                AND gap.symbol = ANY($6::text[])
                AND gap.symbol = requested.symbol
                AND gap.resolved_at IS NULL
                AND gap.gap_start_at <= requested.max_timestamp
                AND gap.gap_start_at >= requested.min_timestamp
                  - ($7::bigint * INTERVAL '1 second')
                AND gap.gap_end_at > requested.min_timestamp
            ) AS candidate
          ),
          complete_gaps AS MATERIALIZED (
            SELECT candidate.symbol, candidate.interval, candidate.gap_start_at
            FROM candidate_gaps AS candidate
            WHERE (
              SELECT count(*)
              FROM public."AI_Crypto_Bot_Candles" AS candle
              WHERE candle.symbol = candidate.symbol
                AND candle.interval = candidate.interval
                AND candle."timestamp" >= candidate.gap_start_at
                AND candle."timestamp" < candidate.gap_end_at
            ) = floor(
              EXTRACT(EPOCH FROM (candidate.gap_end_at - candidate.gap_start_at))
                / $5::numeric
            )::bigint
          )
          UPDATE public."AI_Crypto_Bot_Candle_Gaps" AS gap
          SET resolved_at = now()
          FROM complete_gaps AS complete
          WHERE gap.symbol = complete.symbol
            AND gap.interval = complete.interval
            AND gap.gap_start_at = complete.gap_start_at
        `, [
          interval,
          requestedRanges.map(({ symbol }) => symbol),
          requestedRanges.map(({ minTimestamp }) => minTimestamp),
          requestedRanges.map(({ maxTimestamp }) => maxTimestamp),
          intervalDurationSeconds(interval),
          [...markets.keys()],
          MAX_CANDLES_PER_MARKET_REQUEST * intervalDurationSeconds(interval)
        ], CANDLE_WRITE_QUERY_TIMEOUT_MS), {
          logger: this.logger,
          operationName: "resolve_candle_gaps",
          queryTimeoutMillis: CANDLE_WRITE_QUERY_TIMEOUT_MS
        });
      } catch (error) {
        this.logWriteFailure(error, "candle_gap_resolution", {
          operationName: "resolve_candle_gaps",
          interval,
          markets: markets.size,
          ranges: requestedRanges.length,
          durationMs: Math.max(0, Math.round(performance.now() - resolveStartedAt))
        });
        throw new MarketIngestionStorageError(error, "resolve_candle_gaps");
      }
    }
  }

  async insertScannerEvents(events) {
    if (!Array.isArray(events) || events.length > MAX_INGESTION_MARKETS_PER_BATCH) {
      throw new RangeError("Scanner events must be written in bounded market batches.");
    }
    for (const event of events) {
      if (!event || !MARKET_SYMBOL_PATTERN.test(event.symbol)
        || typeof event.event_type !== "string" || event.event_type.trim() === ""
        || typeof event.reason !== "string" || event.reason.trim() === "") {
        throw new TypeError("A valid scanner event is required.");
      }
    }
    if (events.length === 0) {
      return 0;
    }

    const values = buildValues(events, [
      { name: "symbol", type: "text" },
      { name: "event_type", type: "text" },
      { name: "reason", type: "text" }
    ]);
    try {
      return await withWriteTransaction(
        this.pool,
        async (client) => (await client.query(`
          INSERT INTO public."AI_Crypto_Bot_Scanner_Events"
            (symbol, event_type, reason)
          VALUES ${values.sql}
        `, values.parameters)).rowCount,
        { logger: this.logger, operationName: "insert_scanner_events" }
      );
    } catch (error) {
      this.logWriteFailure(error, "scanner_events");
      throw new MarketIngestionStorageError(error, "insert_scanner_events");
    }
  }

  async writeWithConstraintFallback(
    rows,
    upsertSql,
    lockSql,
    buildValuesForRows,
    fallback,
    operationName = "upsert_market_data",
    queryTimeoutMillis = null
  ) {
    const values = buildValuesForRows(rows);
    try {
      return await withWriteTransaction(
        this.pool,
        async (client) => {
          const text = upsertSql.replace("%VALUES%", values.sql);
          return (await queryWithMinimumTimeout(
            client,
            text,
            values.parameters,
            queryTimeoutMillis
          )).rowCount;
        },
        { logger: this.logger, operationName, queryTimeoutMillis }
      );
    } catch (error) {
      if (error?.code !== "42P10") {
        this.logWriteFailure(error, "market_data");
        throw new MarketIngestionStorageError(error, operationName);
      }
    }

    try {
      return await withWriteTransaction(
        this.pool,
        async (client) => {
          await queryWithMinimumTimeout(
            client,
            lockSql,
            undefined,
            queryTimeoutMillis
          );
          return fallback(client, values, queryTimeoutMillis);
        },
        {
          logger: this.logger,
          operationName: `${operationName}_legacy_fallback`,
          queryTimeoutMillis
        }
      );
    } catch (error) {
      this.logWriteFailure(error, "market_data_legacy_constraint_fallback");
      throw new MarketIngestionStorageError(error, `${operationName}_legacy_fallback`);
    }
  }

  logWriteFailure(error, target, context = {}) {
    this.logger.error(JSON.stringify({
      event: "market_data_storage_failed",
      target,
      ...context,
      ...describeFailure(error),
      ...createIngestionFailureDiagnostic(error, {
        component: "postgres-write-transaction"
      })
    }));
  }
}

async function fallbackSnapshotUpsert(client, values) {
  const updated = await client.query(`
    UPDATE public."AI_Crypto_Bot_Market_Data" AS stored
    SET price = incoming.price,
        volume = incoming.volume,
        daily_change = incoming.daily_change,
        high_24h = incoming.high_24h,
        low_24h = incoming.low_24h,
        captured_at = incoming.captured_at,
        bid = incoming.bid,
        ask = incoming.ask
    FROM (VALUES ${values.sql}) AS incoming
      (symbol, price, volume, daily_change, high_24h, low_24h, captured_at, bid, ask)
    WHERE stored.symbol = incoming.symbol
  `, values.parameters);
  const inserted = await client.query(`
    INSERT INTO public."AI_Crypto_Bot_Market_Data"
      (symbol, price, volume, daily_change, high_24h, low_24h, captured_at, bid, ask)
    SELECT incoming.symbol, incoming.price, incoming.volume, incoming.daily_change,
           incoming.high_24h, incoming.low_24h, incoming.captured_at,
           incoming.bid, incoming.ask
    FROM (VALUES ${values.sql}) AS incoming
      (symbol, price, volume, daily_change, high_24h, low_24h, captured_at, bid, ask)
    WHERE NOT EXISTS (
      SELECT 1
      FROM public."AI_Crypto_Bot_Market_Data" AS stored
      WHERE stored.symbol = incoming.symbol
    )
  `, values.parameters);
  return updated.rowCount + inserted.rowCount;
}

async function fallbackCandleUpsert(client, values, queryTimeoutMillis) {
  const updated = await queryWithMinimumTimeout(client, `
    UPDATE public."AI_Crypto_Bot_Candles" AS stored
    SET open = incoming.open,
        high = incoming.high,
        low = incoming.low,
        close = incoming.close,
        volume = incoming.volume
    FROM (VALUES ${values.sql}) AS incoming
      (symbol, interval, open, high, low, close, volume, "timestamp")
    WHERE stored.symbol = incoming.symbol
      AND stored.interval = incoming.interval
      AND stored."timestamp" = incoming."timestamp"
  `, values.parameters, queryTimeoutMillis);
  const inserted = await queryWithMinimumTimeout(client, `
    INSERT INTO public."AI_Crypto_Bot_Candles"
      (symbol, interval, open, high, low, close, volume, "timestamp")
    SELECT incoming.symbol, incoming.interval, incoming.open, incoming.high,
           incoming.low, incoming.close, incoming.volume, incoming."timestamp"
    FROM (VALUES ${values.sql}) AS incoming
      (symbol, interval, open, high, low, close, volume, "timestamp")
    WHERE NOT EXISTS (
      SELECT 1
      FROM public."AI_Crypto_Bot_Candles" AS stored
      WHERE stored.symbol = incoming.symbol
        AND stored.interval = incoming.interval
        AND stored."timestamp" = incoming."timestamp"
    )
  `, values.parameters, queryTimeoutMillis);
  return updated.rowCount + inserted.rowCount;
}

function buildSnapshotValues(rows) {
  return buildValues(rows, [
    { name: "symbol", type: "text" },
    { name: "price", type: "numeric" },
    { name: "volume", type: "numeric" },
    { name: "daily_change", type: "numeric" },
    { name: "high_24h", type: "numeric" },
    { name: "low_24h", type: "numeric" },
    { name: "captured_at", type: "timestamptz" },
    { name: "bid", type: "numeric" },
    { name: "ask", type: "numeric" }
  ]);
}

function buildCandleGapValues(rows) {
  return buildValues(rows, [
    { name: "symbol", type: "text" },
    { name: "interval", type: "text" },
    { name: "gap_start_at", type: "timestamptz" },
    { name: "gap_end_at", type: "timestamptz" },
    { name: "observed_condition", type: "text" },
    { name: "cause_code", type: "text" },
    { name: "detected_at", type: "timestamptz" },
    { name: "last_detected_at", type: "timestamptz" },
    { name: "retry_after_at", type: "timestamptz" }
  ]);
}

function buildCandleValues(rows) {
  return buildValues(rows, [
    { name: "symbol", type: "text" },
    { name: "interval", type: "text" },
    { name: "open", type: "numeric" },
    { name: "high", type: "numeric" },
    { name: "low", type: "numeric" },
    { name: "close", type: "numeric" },
    { name: "volume", type: "numeric" },
    { name: "timestamp", type: "timestamptz" }
  ]);
}

function buildValues(rows, columns) {
  const parameters = [];
  const tuples = rows.map((row) => {
    const placeholders = columns.map(({ name, type }) => {
      parameters.push(row[name] === undefined ? null : row[name]);
      return `$${parameters.length}::${type}`;
    });
    return `(${placeholders.join(", ")})`;
  });
  return { sql: tuples.join(", "), parameters };
}

function isPostgresQueryTimeout(error) {
  return createIngestionFailureDiagnostic(error, {
    component: "postgres-write-transaction"
  }).code === "POSTGRES_QUERY_TIMEOUT";
}

function validateMarketBatch(symbols) {
  if (!Array.isArray(symbols)
    || symbols.length > MAX_INGESTION_MARKETS_PER_BATCH
    || symbols.some((symbol) => typeof symbol !== "string" || !MARKET_SYMBOL_PATTERN.test(symbol))
    || new Set(symbols).size !== symbols.length) {
    throw new TypeError("A unique, bounded watched-market batch is required.");
  }
}

function validateInterval(interval) {
  if (!CANDLE_INTERVALS.includes(interval)) {
    throw new TypeError("A supported candle interval is required.");
  }
}

function validateSnapshotRows(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_SNAPSHOT_MARKETS_PER_BATCH) {
    throw new RangeError("Snapshots must be persisted in bounded market batches.");
  }
  const symbols = new Set();
  for (const row of rows) {
    if (!row || typeof row.symbol !== "string" || !MARKET_SYMBOL_PATTERN.test(row.symbol)
      || symbols.has(row.symbol)
      || !Number.isFinite(row.price) || row.price <= 0
      || !Number.isFinite(row.volume) || row.volume < 0
      || !Number.isFinite(row.daily_change)
      || !Number.isFinite(row.high_24h) || row.high_24h <= 0
      || !Number.isFinite(row.low_24h) || row.low_24h <= 0
      || row.low_24h > row.high_24h
      || row.high_24h < row.price || row.low_24h > row.price
      || !validOptionalPositiveNumber(row.bid)
      || !validOptionalPositiveNumber(row.ask)
      || (row.bid !== null && row.bid !== undefined
        && row.ask !== null && row.ask !== undefined && row.bid > row.ask)
      || !Number.isFinite(Date.parse(row.captured_at))) {
      throw new RepositoryDataError("invalid market snapshot write");
    }
    symbols.add(row.symbol);
  }
}

function validateCandleGaps(rows) {
  if (!Array.isArray(rows)
    || rows.length > MAX_CANDLES_PER_MARKET_REQUEST * MAX_INGESTION_MARKETS_PER_BATCH) {
    throw new RangeError("Candle-gap records must be bounded to one market batch.");
  }
  const keys = new Set();
  for (const row of rows) {
    const intervalMs = CANDLE_INTERVAL_MS[row?.interval];
    const start = Date.parse(row?.gap_start_at);
    const end = Date.parse(row?.gap_end_at);
    const detectedAt = Date.parse(row?.detected_at);
    const retryAfterAt = Date.parse(row?.retry_after_at);
    const lastDetectedAt = Date.parse(row?.last_detected_at);
    const key = row && `${row.symbol}\u0000${row.interval}\u0000${row.gap_start_at}`;
    if (!row || typeof row.symbol !== "string" || !MARKET_SYMBOL_PATTERN.test(row.symbol)
      || !Number.isSafeInteger(intervalMs)
      || !Number.isFinite(start) || !Number.isFinite(end) || start >= end
      || start % intervalMs !== 0 || end % intervalMs !== 0
      || !["CANDLE_OMITTED", "PROVIDER_REQUEST_FAILED",
        "PROVIDER_RETURNED_NO_CLOSED_CANDLES"].includes(row.observed_condition)
      || (row.cause_code !== null
        && (typeof row.cause_code !== "string" || !/^[A-Z0-9_]{1,64}$/.test(row.cause_code)))
      || !Number.isFinite(detectedAt) || !Number.isFinite(lastDetectedAt)
      || !Number.isFinite(retryAfterAt) || keys.has(key)) {
      throw new RepositoryDataError("invalid candle gap write");
    }
    keys.add(key);
  }
}

function validateCandleGapRetry(symbol, interval, gapStartAt, retriedAt) {
  const intervalMs = CANDLE_INTERVAL_MS[interval];
  const start = Date.parse(gapStartAt);
  if (typeof symbol !== "string" || !MARKET_SYMBOL_PATTERN.test(symbol)
    || !Number.isSafeInteger(intervalMs)
    || !Number.isFinite(start) || start % intervalMs !== 0
    || !Number.isFinite(Date.parse(retriedAt))) {
    throw new TypeError("A valid candle-gap retry is required.");
  }
}

function validOptionalPositiveNumber(value) {
  return value === null || value === undefined
    || Number.isFinite(Number(value)) && Number(value) > 0;
}

function intervalDurationSeconds(interval) {
  return CANDLE_INTERVAL_MS[interval] / 1000;
}

function validateCandleRows(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_CANDLES_PER_INGESTION_BATCH) {
    throw new RangeError("Candle writes must be bounded to one five-market ingestion batch.");
  }
  const keys = new Set();
  const marketCounts = new Map();
  const symbols = new Set();
  let interval = null;
  for (const row of rows) {
    if (!row || typeof row.symbol !== "string" || !MARKET_SYMBOL_PATTERN.test(row.symbol)
      || !CANDLE_INTERVALS.includes(row.interval)) {
      throw new RepositoryDataError("invalid candle symbol or interval");
    }
    if (interval !== null && interval !== row.interval) {
      throw new RepositoryDataError("mixed interval candle batch");
    }
    interval = row.interval;
    symbols.add(row.symbol);
    if (symbols.size > MAX_INGESTION_MARKETS_PER_BATCH) {
      throw new RangeError("Candle writes must be bounded to one five-market ingestion batch.");
    }
    const marketCount = (marketCounts.get(row.symbol) || 0) + 1;
    if (marketCount > MAX_CANDLES_PER_MARKET_REQUEST) {
      throw new RangeError("Candle writes exceed the per-market response limit.");
    }
    marketCounts.set(row.symbol, marketCount);
    const timestamp = Date.parse(row.timestamp);
    const key = `${row.symbol}\u0000${row.interval}\u0000${timestamp}`;
    if (!Number.isFinite(timestamp) || keys.has(key)
      || !Number.isFinite(row.open) || row.open <= 0
      || !Number.isFinite(row.high) || row.high <= 0
      || !Number.isFinite(row.low) || row.low <= 0
      || !Number.isFinite(row.close) || row.close <= 0
      || !Number.isFinite(row.volume) || row.volume < 0
      || row.high < row.low || row.high < row.open || row.high < row.close
      || row.low > row.open || row.low > row.close) {
      throw new RepositoryDataError("invalid or duplicate candle write");
    }
    keys.add(key);
  }
}
