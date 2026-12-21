import { performance } from "node:perf_hooks";
import { validateEnabledWatchedMarkets } from "./watched-markets.mjs";
import {
  MAX_CANDLES_PER_MARKET_REQUEST,
  MAX_INGESTION_MARKETS_PER_BATCH,
  MAX_SNAPSHOT_MARKETS_PER_BATCH
} from "../repositories/market-ingestion-repository.mjs";
import {
  CANDLE_INTERVAL_MS,
  isCandleClosed,
  isCandleTimestampAligned
} from "./candle-intervals.mjs";
import { BitvavoProviderError } from "./bitvavo-public-client.mjs";
import { createIngestionFailureDiagnostic } from "./ingestion-diagnostics.mjs";

export const SUPPORTED_INGESTION_INTERVALS = Object.freeze(["1m", "5m", "15m", "1h", "4h", "1d"]);
export const MAX_INGESTION_WORKERS = 5;
export const INITIAL_CANDLE_BOOTSTRAP_LIMIT = 150;
export const MAX_POSITION_EXIT_MARKETS = 32;
const MAX_CONCURRENT_INGESTION_BATCHES = 2;
const MAX_CANDLE_CATCH_UP_LIMIT = MAX_CANDLES_PER_MARKET_REQUEST;
const MARKET_SYMBOL_PATTERN = /^[A-Z0-9]+-[A-Z0-9]+$/;
const GLOBAL_PROVIDER_FAILURES = new Set([
  "PROVIDER_EMPTY",
  "RATE_LIMITED",
  "PROVIDER_UNAVAILABLE"
]);
const FATAL_DATABASE_CODES = new Set([
  "42501",
  "42P01",
  "42703",
  "08000",
  "08003",
  "08006",
  "08001",
  "57P01",
  "57P02",
  "57P03",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT"
]);

export class MarketDataIngestionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MarketDataIngestionError";
    this.code = code;
    this.component = "market-data-ingestion";
  }
}

export function createMarketDataIngestionService({
  watchedMarketsRepository,
  ingestionRepository,
  bitvavoClient,
  now = () => new Date(),
  logger = console,
  batchSize = MAX_INGESTION_MARKETS_PER_BATCH,
  concurrency = MAX_INGESTION_WORKERS
} = {}) {
  if (!watchedMarketsRepository || typeof watchedMarketsRepository.listEnabled !== "function"
    || !ingestionRepository
    || typeof ingestionRepository.getLatestCandleCheckpoints !== "function"
    || typeof ingestionRepository.getRetryableCandleGapCheckpoints !== "function"
    || typeof ingestionRepository.markCandleGapRetried !== "function"
    || typeof ingestionRepository.recordCandleGaps !== "function"
    || typeof ingestionRepository.upsertSnapshots !== "function"
    || typeof ingestionRepository.upsertCandles !== "function"
    || !bitvavoClient
    || typeof bitvavoClient.fetchTickers !== "function"
    || typeof bitvavoClient.fetchCandles !== "function") {
    throw new TypeError("Watched-market, ingestion repository, and Bitvavo adapters are required.");
  }
  if (batchSize !== MAX_INGESTION_MARKETS_PER_BATCH
    || concurrency < 1 || concurrency > MAX_INGESTION_WORKERS) {
    throw new RangeError("Market ingestion batch and concurrency limits cannot be increased.");
  }

  let pendingDatabaseOperation = Promise.resolve();

  return Object.freeze({ run, refreshPositionExitData });

  function serializeDatabaseOperation(operation, timings = null, operationName = null) {
    const queuedAt = performance.now();
    const currentOperation = pendingDatabaseOperation.then(async () => {
      const startedAt = performance.now();
      try {
        return await operation();
      } finally {
        if (timings && operationName) {
          const entry = timings[operationName] || {
            count: 0,
            queueWaitMs: 0,
            operationMs: 0
          };
          entry.count += 1;
          entry.queueWaitMs += Math.max(0, startedAt - queuedAt);
          entry.operationMs += Math.max(0, performance.now() - startedAt);
          timings[operationName] = entry;
        }
      }
    });
    pendingDatabaseOperation = currentOperation.then(() => undefined, () => undefined);
    return currentOperation;
  }

  async function run({
    intervals = SUPPORTED_INGESTION_INTERVALS,
    includeSnapshots = true,
    onCheckpoint
  } = {}) {
    validateIntervals(intervals);
    if (typeof includeSnapshots !== "boolean") {
      throw new TypeError("Snapshot ingestion selection must be a boolean.");
    }
    if (onCheckpoint !== undefined && typeof onCheckpoint !== "function") {
      throw new TypeError("The ingestion checkpoint must be a function.");
    }
    const startedAt = performance.now();
    const markets = validateEnabledWatchedMarkets(await watchedMarketsRepository.listEnabled());
    const result = {
      status: "completed",
      markets: markets.length,
      batchSize,
      batchCount: Math.ceil(markets.length / batchSize),
      snapshots: {
        status: includeSnapshots ? "completed" : "skipped",
        attempted: includeSnapshots ? markets.length : 0,
        persisted: 0,
        missing: 0,
        failed: 0,
        skipped: 0
      },
      candles: [],
      failureCode: null,
      providerRequests: 0,
      warnings: []
    };
    const finish = () => {
      result.durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      return result;
    };
    let providerUnavailable = false;
    let databaseUnavailable = false;
    if (includeSnapshots) {
      const snapshotStage = await ingestSnapshots(markets, result);
      providerUnavailable = snapshotStage.providerUnavailable;
      databaseUnavailable = snapshotStage.databaseUnavailable;
    }
    if (databaseUnavailable) {
      for (const interval of intervals) {
        result.candles.push(skippedInterval(interval, markets.length, "DATABASE_UNAVAILABLE"));
      }
      result.status = "failed";
      return finish();
    }

    for (const interval of intervals) {
      if (databaseUnavailable || providerUnavailable) {
        result.candles.push(skippedInterval(
          interval,
          markets.length,
          databaseUnavailable ? "DATABASE_UNAVAILABLE" : "PROVIDER_UNAVAILABLE"
        ));
        continue;
      }
      const intervalResult = await ingestInterval(markets, interval, result, { onCheckpoint });
      result.candles.push(intervalResult);
      providerUnavailable ||= intervalResult.providerUnavailable;
      databaseUnavailable ||= intervalResult.databaseUnavailable;
    }

    if (databaseUnavailable) {
      result.status = "failed";
    } else if (providerUnavailable
      || result.snapshots.failed
      || result.snapshots.missing
      || result.candles.some((item) => item.failed || item.missing || item.skipped)) {
      result.status = "partial";
    }
    return finish();
  }

  async function refreshPositionExitData({ symbols } = {}) {
    validatePositionExitSymbols(symbols);
    if (typeof bitvavoClient.fetchTicker !== "function") {
      throw new TypeError("The Bitvavo client must support single-market ticker requests.");
    }

    const markets = symbols.map((symbol) => Object.freeze({ symbol }));
    const result = {
      status: "completed",
      markets: markets.length,
      batchSize,
      batchCount: Math.ceil(markets.length / batchSize),
      snapshots: {
        status: "completed",
        attempted: markets.length,
        persisted: 0,
        missing: 0,
        failed: 0,
        skipped: 0
      },
      candles: [],
      failureCode: null,
      providerRequests: 0,
      warnings: []
    };
    if (markets.length === 0) {
      return result;
    }

    const snapshotStage = await ingestPositionSnapshots(markets, result);
    if (snapshotStage.databaseUnavailable || snapshotStage.providerUnavailable) {
      result.candles.push(skippedInterval(
        "1m",
        markets.length,
        snapshotStage.databaseUnavailable ? "DATABASE_UNAVAILABLE" : "PROVIDER_UNAVAILABLE"
      ));
      result.status = snapshotStage.databaseUnavailable ? "failed" : "partial";
      return result;
    }

    const intervalResult = await ingestInterval(markets, "1m", result, {
      retryGaps: false
    });
    result.candles.push(intervalResult);
    if (intervalResult.databaseUnavailable) {
      result.status = "failed";
    } else if (result.snapshots.failed
      || result.snapshots.missing
      || result.snapshots.skipped
      || intervalResult.providerUnavailable
      || intervalResult.failed
      || intervalResult.missing
      || intervalResult.skipped) {
      result.status = "partial";
    }
    return result;
  }

  async function ingestPositionSnapshots(markets, result) {
    let providerUnavailable = false;
    let databaseUnavailable = false;
    const marketBatches = chunks(markets, batchSize);
    for (let batchIndex = 0; batchIndex < marketBatches.length; batchIndex += 1) {
      const batch = marketBatches[batchIndex];
      const outcomes = await mapLimited(batch, concurrency, async (market) => {
        try {
          result.providerRequests += 1;
          const ticker = await bitvavoClient.fetchTicker(market.symbol);
          const parsed = ticker?.market === market.symbol
            ? parseTickerSnapshot(ticker, currentTimestamp())
            : null;
          if (!parsed) {
            throw new BitvavoProviderError(
              "INVALID_PROVIDER_RESPONSE",
              "Bitvavo returned an invalid 24-hour ticker for this open position."
            );
          }
          return { status: "valid", row: parsed };
        } catch (error) {
          if (error instanceof BitvavoProviderError
            && GLOBAL_PROVIDER_FAILURES.has(error.code)) {
            providerUnavailable = true;
          }
          return { status: "failed", error };
        }
      });

      const validRows = [];
      const failureEvents = [];
      for (let index = 0; index < outcomes.length; index += 1) {
        const market = batch[index];
        const outcome = outcomes[index];
        if (outcome.status === "valid") {
          validRows.push(outcome.row);
          continue;
        }
        result.snapshots.failed += 1;
        failureEvents.push(scannerEvent(
          market.symbol,
          safeErrorCode(outcome.error),
          "The current ticker for this open position could not be validated."
        ));
        recordFailure(outcome.error, {
          stage: "position-exit-snapshot",
          symbol: market.symbol
        });
      }

      if (validRows.length > 0) {
        try {
          result.snapshots.persisted += await serializeDatabaseOperation(
            () => ingestionRepository.upsertSnapshots(validRows)
          );
        } catch (error) {
          if (isFatalDatabaseError(error)) {
            databaseUnavailable = true;
            setDatabaseFailureCode(result, error);
            result.snapshots.failed += validRows.length;
            recordFailure(error, {
              stage: "position-exit-snapshot-storage",
              batch: batchIndex
            });
          } else {
            for (const row of validRows) {
              try {
                result.snapshots.persisted += await serializeDatabaseOperation(
                  () => ingestionRepository.upsertSnapshots([row])
                );
              } catch (marketError) {
                result.snapshots.failed += 1;
                failureEvents.push(scannerEvent(
                  row.symbol,
                  "MARKET_DATA_STORAGE_ERROR",
                  "The validated position ticker could not be stored."
                ));
                recordFailure(marketError, {
                  stage: "position-exit-snapshot-storage",
                  symbol: row.symbol
                });
                if (isFatalDatabaseError(marketError)) {
                  databaseUnavailable = true;
                  setDatabaseFailureCode(result, marketError);
                  break;
                }
              }
            }
          }
        }
      }

      await writeFailureEvents(failureEvents);
      if (providerUnavailable || databaseUnavailable) {
        result.snapshots.skipped += markets.length - (batchIndex + 1) * batchSize;
        break;
      }
    }

    if (result.snapshots.failed || result.snapshots.skipped) {
      result.snapshots.status = databaseUnavailable ? "failed" : "partial";
    }
    if (providerUnavailable) {
      result.warnings.push("A targeted ticker request failed globally; the 1m candle refresh was skipped.");
    }
    return { providerUnavailable, databaseUnavailable };
  }

  async function ingestSnapshots(markets, result) {
    let providerUnavailable = false;
    let databaseUnavailable = false;
    let tickers;
    try {
      result.providerRequests += 1;
      tickers = await bitvavoClient.fetchTickers();
    } catch (error) {
      result.snapshots.status = "failed";
      result.snapshots.failed = markets.length;
      result.snapshots.errorCode = safeErrorCode(error);
      providerUnavailable ||= error instanceof BitvavoProviderError
        && GLOBAL_PROVIDER_FAILURES.has(error.code);
      recordFailure(error, { stage: "snapshots" });
      result.warnings.push("Snapshot provider request failed; stored snapshots were left unchanged.");
      return { providerUnavailable, databaseUnavailable };
    }

    const tickerIndex = indexTickers(tickers);
    const capturedAt = currentTimestamp();
    const rowsBySymbol = new Map();
    const failureEvents = [];
    for (const market of markets) {
      if (tickerIndex.duplicates.has(market.symbol)) {
        result.snapshots.failed += 1;
        const error = new BitvavoProviderError(
          "INVALID_PROVIDER_RESPONSE",
          "Bitvavo returned duplicate ticker rows for this watched market."
        );
        failureEvents.push(scannerEvent(
          market.symbol,
          "MARKET_DATA_INVALID",
          error.message
        ));
        recordFailure(error, { stage: "snapshot-validation", symbol: market.symbol });
        continue;
      }
      const ticker = tickerIndex.bySymbol.get(market.symbol);
      if (!ticker) {
        result.snapshots.missing += 1;
        const error = new BitvavoProviderError(
          "MARKET_DATA_MISSING",
          "Bitvavo returned no 24-hour ticker for this watched market."
        );
        failureEvents.push(scannerEvent(
          market.symbol,
          "MARKET_DATA_MISSING",
          error.message
        ));
        recordFailure(error, { stage: "snapshot-validation", symbol: market.symbol });
        continue;
      }
      const parsed = parseTickerSnapshot(ticker, capturedAt);
      if (!parsed) {
        result.snapshots.failed += 1;
        const error = new BitvavoProviderError(
          "INVALID_PROVIDER_RESPONSE",
          "Bitvavo returned an invalid 24-hour ticker for this watched market."
        );
        failureEvents.push(scannerEvent(
          market.symbol,
          "MARKET_DATA_INVALID",
          error.message
        ));
        recordFailure(error, { stage: "snapshot-validation", symbol: market.symbol });
        continue;
      }
      rowsBySymbol.set(market.symbol, parsed);
    }

    const batches = chunks(markets, MAX_SNAPSHOT_MARKETS_PER_BATCH);
    for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
      const prepared = batches[batchIndex]
        .map(({ symbol }) => rowsBySymbol.get(symbol))
        .filter(Boolean);
      if (!prepared.length || databaseUnavailable) {
        continue;
      }
      try {
        result.snapshots.persisted += await serializeDatabaseOperation(
          () => ingestionRepository.upsertSnapshots(prepared)
        );
      } catch (error) {
        if (isFatalDatabaseError(error)) {
          databaseUnavailable = true;
          setDatabaseFailureCode(result, error);
          result.snapshots.failed += prepared.length;
          recordFailure(error, { stage: "snapshot-storage", batch: batchIndex });
          break;
        }
        for (const row of prepared) {
          try {
            result.snapshots.persisted += await serializeDatabaseOperation(
              () => ingestionRepository.upsertSnapshots([row])
            );
          } catch (marketError) {
            result.snapshots.failed += 1;
            failureEvents.push(scannerEvent(
              row.symbol,
              "MARKET_DATA_STORAGE_ERROR",
              "The validated market snapshot could not be stored."
            ));
            recordFailure(marketError, { stage: "snapshot-storage", symbol: row.symbol });
            if (isFatalDatabaseError(marketError)) {
              databaseUnavailable = true;
              setDatabaseFailureCode(result, marketError);
              break;
            }
          }
        }
        if (databaseUnavailable) {
          break;
        }
      }
      logProgress("market_snapshot_batch_completed", {
        batch: batchIndex,
        batchCount: batches.length,
        persisted: prepared.length
      });
    }

    result.snapshots.skipped = databaseUnavailable
      ? markets.length - result.snapshots.persisted - result.snapshots.missing - result.snapshots.failed
      : 0;
    if (result.snapshots.missing || result.snapshots.failed || result.snapshots.skipped) {
      result.snapshots.status = databaseUnavailable ? "failed" : "partial";
    }
    await writeFailureEvents(failureEvents);
    return { providerUnavailable, databaseUnavailable };
  }

  async function ingestInterval(
    markets,
    interval,
    overall,
    { retryGaps = true, onCheckpoint } = {}
  ) {
    const intervalResult = {
      interval,
      status: "completed",
      batchCount: Math.ceil(markets.length / batchSize),
      attempted: 0,
      refreshed: 0,
      unchanged: 0,
      missing: 0,
      failed: 0,
      // Failed markets that Bitvavo no longer lists; retrying the interval cannot fix them.
      marketNotFound: 0,
      skipped: 0,
      gapsRecorded: 0,
      gapRetries: 0,
      candlesPersisted: 0,
      providerUnavailable: false,
      databaseUnavailable: false
    };
    const candleObservations = [];
    const marketBatches = chunks(markets, batchSize);

    async function processMarketBatch(marketBatch, batchIndex) {
      if (intervalResult.providerUnavailable || intervalResult.databaseUnavailable) {
        return;
      }

      const batchStartedAt = performance.now();
      const providerDurationsMs = [];
      const databaseTimings = {};
      let checkpoints;
      try {
        checkpoints = await serializeDatabaseOperation(() =>
          ingestionRepository.getLatestCandleCheckpoints(
            marketBatch.map(({ symbol }) => symbol),
            interval
          ), databaseTimings, "candle_checkpoint");
      } catch (error) {
        intervalResult.attempted += marketBatch.length;
        intervalResult.failed += marketBatch.length;
        intervalResult.databaseUnavailable = true;
        setDatabaseFailureCode(overall, error);
        recordFailure(error, { stage: "candle-checkpoint", interval, batch: batchIndex });
        await writeFailureEvents(marketBatch.map(({ symbol }) => scannerEvent(
          symbol,
          "CANDLE_DATA_STORAGE_ERROR",
          databaseFailureReason(
            "The latest stored candle checkpoint could not be read",
            error,
            "candle_checkpoint"
          )
        )));
        return;
      }

      const batchTime = currentTimeMs();
      let retryableGaps = new Map();
      if (retryGaps) {
        try {
          retryableGaps = await serializeDatabaseOperation(() =>
            ingestionRepository.getRetryableCandleGapCheckpoints(
              marketBatch.map(({ symbol }) => symbol),
              interval,
              new Date(batchTime).toISOString(),
              checkpoints
            ), databaseTimings, "retryable_gap_checkpoint");
        } catch (error) {
          intervalResult.attempted += marketBatch.length;
          intervalResult.failed += marketBatch.length;
          intervalResult.databaseUnavailable = true;
          setDatabaseFailureCode(overall, error);
          recordFailure(error, { stage: "candle-gap-checkpoint", interval, batch: batchIndex });
          return;
        }
      }

      const outcomes = await mapLimited(marketBatch, concurrency, async (market) => {
        if (intervalResult.providerUnavailable || intervalResult.databaseUnavailable) {
          return { status: "skipped" };
        }
        intervalResult.attempted += 1;
        const latestTimestamp = checkpoints.get(market.symbol);
        const intervalDuration = CANDLE_INTERVAL_MS[interval];
        const referenceTime = currentTimeMs();
        const retryGapTimestamp = retryableGaps.get(market.symbol);
        const fetchStart = retryGapTimestamp ?? latestTimestamp;
        if (latestTimestamp !== undefined) {
          if (!Number.isSafeInteger(latestTimestamp) || latestTimestamp > referenceTime) {
            const error = new MarketDataIngestionError(
              "INVALID_CANDLE_CHECKPOINT",
              "The stored candle checkpoint is invalid or lies in the future."
            );
            return { status: "failed", errorCode: error.code, error };
          }
          const elapsed = referenceTime - latestTimestamp;
          if (retryGapTimestamp === undefined && elapsed < intervalDuration) {
            return { status: "unchanged" };
          }
        }
        if (retryGapTimestamp !== undefined
          && (!Number.isSafeInteger(retryGapTimestamp)
            || retryGapTimestamp > referenceTime
            || retryGapTimestamp % intervalDuration !== 0)) {
          const error = new MarketDataIngestionError(
            "INVALID_CANDLE_GAP_CHECKPOINT",
            "The retryable candle gap checkpoint is invalid or lies in the future."
          );
          return { status: "failed", errorCode: error.code, error };
        }

        const limit = fetchStart === undefined
          ? INITIAL_CANDLE_BOOTSTRAP_LIMIT
          : Math.min(
            MAX_CANDLE_CATCH_UP_LIMIT,
            Math.max(2, Math.floor((referenceTime - fetchStart) / intervalDuration) + 1)
          );
        if (retryGapTimestamp !== undefined) {
          try {
            await serializeDatabaseOperation(() => ingestionRepository.markCandleGapRetried(
              market.symbol,
              interval,
              new Date(retryGapTimestamp).toISOString(),
              new Date(referenceTime).toISOString()
            ), databaseTimings, "candle_gap_retry");
          } catch (error) {
            if (isFatalDatabaseError(error)) {
              intervalResult.databaseUnavailable = true;
              setDatabaseFailureCode(overall, error);
            }
            recordFailure(error, {
              stage: "candle-gap-retry",
              interval,
              batch: batchIndex,
              symbol: market.symbol
            });
            return { status: "failed", errorCode: safeErrorCode(error), error };
          }
        }
        let providerRequestCompleted = false;
        let providerRequestStartedAt = null;
        let providerRequestDurationRecorded = false;
        try {
          providerRequestStartedAt = performance.now();
          overall.providerRequests += 1;
          const providerRows = await bitvavoClient.fetchCandles(market.symbol, interval, {
            limit,
            start: fetchStart ?? null
          });
          providerDurationsMs.push(Math.max(
            0,
            Math.round(performance.now() - providerRequestStartedAt)
          ));
          providerRequestDurationRecorded = true;
          const observedAtMs = currentTimeMs();
          providerRequestCompleted = true;
          const candles = parseCandleRows(providerRows, {
            symbol: market.symbol,
            interval,
            limit,
            nowMs: referenceTime
          });
          if (candles.length === 0) {
            const gaps = createCandleGapRecords({
              symbol: market.symbol,
              interval,
              candles,
              baselineTimestamp: retryGapTimestamp === undefined
                ? latestTimestamp
                : retryGapTimestamp - intervalDuration,
              requestedStart: fetchStart,
              limit,
              nowMs: referenceTime,
              detectedAt: new Date(referenceTime).toISOString(),
              observedCondition: "PROVIDER_RETURNED_NO_CLOSED_CANDLES",
              causeCode: null,
              responseComplete: true
            });
            const error = new BitvavoProviderError(
              "CANDLE_DATA_MISSING",
              `Bitvavo returned no valid ${interval} candles for this watched market.`
            );
            return { status: "missing", errorCode: error.code, error, gaps };
          }
          const gaps = createCandleGapRecords({
            symbol: market.symbol,
            interval,
            candles,
            baselineTimestamp: retryGapTimestamp === undefined
              ? latestTimestamp
              : retryGapTimestamp - intervalDuration,
            requestedStart: fetchStart,
            limit,
            nowMs: referenceTime,
            detectedAt: new Date(referenceTime).toISOString(),
            observedCondition: "CANDLE_OMITTED",
            causeCode: null,
            responseComplete: Array.isArray(providerRows) && providerRows.length < limit
          });
          const latestCandle = candles[candles.length - 1];
          return {
            status: "refreshed",
            candles,
            gaps,
            gapRetried: retryGapTimestamp !== undefined,
            candleObservation: interval === "1m" ? {
              symbol: market.symbol,
              candleAt: latestCandle.timestamp,
              observedAt: new Date(observedAtMs).toISOString(),
              ageSinceCloseMs: observedAtMs
                - (Date.parse(latestCandle.timestamp) + intervalDuration)
            } : null
          };
        } catch (error) {
          if (providerRequestStartedAt !== null && !providerRequestDurationRecorded) {
            providerDurationsMs.push(Math.max(
              0,
              Math.round(performance.now() - providerRequestStartedAt)
            ));
          }
          let gaps = [];
          if (!providerRequestCompleted || error instanceof BitvavoProviderError) {
            gaps = createCandleGapRecords({
              symbol: market.symbol,
              interval,
              candles: [],
              baselineTimestamp: retryGapTimestamp === undefined
                ? latestTimestamp
                : retryGapTimestamp - intervalDuration,
              requestedStart: fetchStart,
              limit,
              nowMs: referenceTime,
              detectedAt: new Date(referenceTime).toISOString(),
              observedCondition: "PROVIDER_REQUEST_FAILED",
              causeCode: safeErrorCode(error),
              responseComplete: true
            });
          }
          if (isFatalDatabaseError(error)) {
            intervalResult.databaseUnavailable = true;
            setDatabaseFailureCode(overall, error);
          }
          if (error instanceof BitvavoProviderError
            && GLOBAL_PROVIDER_FAILURES.has(error.code)) {
            intervalResult.providerUnavailable = true;
          }
          return { status: "failed", errorCode: safeErrorCode(error), error, gaps };
        }
      });

      const candleOutcomes = outcomes.filter(({ status }) => status === "refreshed");
      let databaseFailure = outcomes.find(({ error }) =>
        error && isFatalDatabaseError(error))?.error || null;
      if (databaseFailure) {
        intervalResult.databaseUnavailable = true;
        setDatabaseFailureCode(overall, databaseFailure);
        for (const outcome of candleOutcomes) {
          outcome.storageError = databaseFailure;
        }
      }
      const candleRows = databaseFailure
        ? []
        : candleOutcomes.flatMap(({ candles }) => candles);
      if (candleRows.length > 0) {
        try {
          intervalResult.candlesPersisted += await serializeDatabaseOperation(
            () => ingestionRepository.upsertCandles(candleRows),
            databaseTimings,
            "candle_upsert_batch"
          );
        } catch (error) {
          if (isFatalDatabaseError(error)) {
            intervalResult.databaseUnavailable = true;
            databaseFailure = error;
            setDatabaseFailureCode(overall, error);
            intervalResult.failureCode = overall.failureCode;
            recordFailure(error, {
              stage: "candle-storage",
              ...summarizeCandleStorageContext(
                candleRows,
                interval,
                batchIndex,
                marketBatches.length
              )
            });
          }
          for (const outcome of candleOutcomes) {
            if (databaseFailure) {
              outcome.storageError = databaseFailure;
              continue;
            }
            if (!isFatalDatabaseError(error)) {
              try {
                intervalResult.candlesPersisted += await serializeDatabaseOperation(
                  () => ingestionRepository.upsertCandles(outcome.candles),
                  databaseTimings,
                  "candle_upsert_fallback"
                );
                continue;
              } catch (fallbackError) {
                outcome.storageError = fallbackError;
                if (isFatalDatabaseError(fallbackError)) {
                  intervalResult.databaseUnavailable = true;
                  databaseFailure = fallbackError;
                  setDatabaseFailureCode(overall, fallbackError);
                }
                recordFailure(fallbackError, {
                  stage: "candle-storage",
                  interval,
                  symbol: outcome.candles[0].symbol
                });
                continue;
              }
            }
            outcome.storageError = error;
            recordFailure(error, {
              stage: "candle-storage",
              interval,
              symbol: outcome.candles[0].symbol
            });
          }
        }
      }

      for (const outcome of outcomes) {
        if (!outcome.gaps?.length || outcome.storageError) {
          continue;
        }
        if (intervalResult.databaseUnavailable) {
          outcome.storageError = databaseFailure;
          continue;
        }
        try {
          intervalResult.gapsRecorded += await serializeDatabaseOperation(
            () => ingestionRepository.recordCandleGaps(outcome.gaps),
            databaseTimings,
            "candle_gap_record"
          );
        } catch (error) {
          outcome.storageError = error;
          outcome.storageOperationName =
            findDatabaseOperationName(error) || "record_candle_gaps";
          if (isFatalDatabaseError(error)) {
            intervalResult.databaseUnavailable = true;
            databaseFailure = error;
            setDatabaseFailureCode(overall, error);
          }
          recordFailure(error, {
            stage: "candle-gap-storage",
            interval,
            batch: batchIndex,
            batchCount: marketBatches.length,
            symbol: outcome.gaps[0].symbol,
            ...summarizeCandleGapContext(outcome.gaps)
          });
        }
      }

      const failureEvents = [];
      for (let index = 0; index < marketBatch.length; index += 1) {
        const market = marketBatch[index];
        const outcome = outcomes[index];
        if (outcome.storageError) {
          intervalResult.failed += 1;
          failureEvents.push(scannerEvent(
            market.symbol,
            "CANDLE_DATA_STORAGE_ERROR",
            databaseFailureReason(
              "The validated candle data could not be stored",
              outcome.storageError,
              outcome.storageOperationName || "upsert_candles"
            )
          ));
        } else if (outcome.status === "refreshed") {
          intervalResult.refreshed += 1;
          if (outcome.candleObservation) {
            candleObservations.push(outcome.candleObservation);
          }
          if (outcome.gapRetried) {
            intervalResult.gapRetries += 1;
          }
        } else if (outcome.status === "unchanged") {
          intervalResult.unchanged += 1;
        } else if (outcome.status === "missing") {
          intervalResult.missing += 1;
          failureEvents.push(scannerEvent(
            market.symbol,
            "CANDLE_DATA_MISSING",
            outcome.error.message
          ));
          recordFailure(outcome.error, { stage: "candle-validation", interval, symbol: market.symbol });
        } else if (outcome.status === "failed") {
          intervalResult.failed += 1;
          if (outcome.error instanceof BitvavoProviderError && outcome.error.code === "MARKET_NOT_FOUND") {
            intervalResult.marketNotFound += 1;
          }
          failureEvents.push(scannerEvent(
            market.symbol,
            outcome.error instanceof BitvavoProviderError
              ? outcome.error.code
              : "CANDLE_DATA_STORAGE_ERROR",
            `The ${interval} candle refresh failed; existing candle history was left unchanged.`
          ));
          recordFailure(outcome.error, { stage: "candle-refresh", interval, symbol: market.symbol });
        } else {
          intervalResult.skipped += 1;
        }
      }
      await writeFailureEvents(failureEvents, databaseTimings);
      logProgress("market_candle_batch_completed", {
        interval,
        batch: batchIndex,
        batchCount: marketBatches.length,
        attempted: outcomes.filter(({ status }) => status !== "skipped").length,
        durationMs: Math.max(0, Math.round(performance.now() - batchStartedAt)),
        providerRequests: providerDurationsMs.length,
        providerRequestDurationMs: summarizeDurations(providerDurationsMs),
        databaseTimings: summarizeDatabaseTimings(databaseTimings)
      });
    }

    for (let batchOffset = 0;
      batchOffset < marketBatches.length;
      batchOffset += MAX_CONCURRENT_INGESTION_BATCHES) {
      if (intervalResult.providerUnavailable || intervalResult.databaseUnavailable) {
        break;
      }
      // Between waves nothing else runs in this stage, so a due open-position exit check
      // can be served here without overlapping ingestion work (the check is a no-op when
      // no slot is waiting). Without this a stop or target waited for the whole ingestion.
      if (onCheckpoint) {
        try {
          await onCheckpoint();
        } catch (error) {
          overall.warnings.push("An exit-check checkpoint failed during candle ingestion.");
          recordFailure(error, { stage: "exit-checkpoint", interval });
        }
      }
      const batchWave = marketBatches.slice(
        batchOffset,
        batchOffset + MAX_CONCURRENT_INGESTION_BATCHES
      );
      await Promise.all(batchWave.map((marketBatch, waveOffset) =>
        processMarketBatch(marketBatch, batchOffset + waveOffset)));
    }

    intervalResult.skipped = markets.length - intervalResult.attempted;
    if (intervalResult.databaseUnavailable) {
      intervalResult.status = "database-unavailable";
    } else if (intervalResult.providerUnavailable) {
      intervalResult.status = "provider-unavailable";
    } else if (intervalResult.failed || intervalResult.missing || intervalResult.skipped) {
      intervalResult.status = "partial";
    } else if (intervalResult.unchanged === markets.length) {
      intervalResult.status = "up-to-date";
    }
    if (interval === "1m") {
      const sortedAges = candleObservations
        .map(({ ageSinceCloseMs }) => ageSinceCloseMs)
        .sort((left, right) => left - right);
      const nearestRank = (percentile) => sortedAges.length
        ? sortedAges[Math.ceil(sortedAges.length * percentile) - 1]
        : null;
      const oldestObserved = [...candleObservations]
        .sort((left, right) => right.ageSinceCloseMs - left.ageSinceCloseMs)
        .slice(0, 5);
      logProgress("market_candle_observation_summary", {
        interval,
        observedAt: currentTimestamp(),
        requestedMarkets: markets.length,
        refreshed: intervalResult.refreshed,
        unchanged: intervalResult.unchanged,
        missing: intervalResult.missing,
        failed: intervalResult.failed,
        observationCount: candleObservations.length,
        ageSinceCloseMs: {
          p50: nearestRank(0.5),
          p95: nearestRank(0.95),
          max: sortedAges.length ? sortedAges[sortedAges.length - 1] : null
        },
        oldestObserved
      });
    }
    return intervalResult;
  }

  async function writeFailureEvents(events, timings = null) {
    if (typeof ingestionRepository.insertScannerEvents !== "function") {
      return;
    }
    for (const batch of chunks(events, batchSize)) {
      if (!batch.length) {
        continue;
      }
      try {
        await serializeDatabaseOperation(
          () => ingestionRepository.insertScannerEvents(batch),
          timings,
          timings ? "scanner_event_write" : null
        );
      } catch (error) {
        recordFailure(error, { stage: "scanner-event-storage" });
        logger.error(JSON.stringify({
          event: "market_data_event_storage_failed",
          ...createIngestionFailureDiagnostic(error, {
            component: "postgres-write-transaction"
          })
        }));
      }
    }
  }

  function recordFailure(error, context) {
    const diagnosticError = error || new MarketDataIngestionError(
      "INGESTION_FAILURE_DETAILS_MISSING",
      `The ${context.stage} stage failed without an error object.`
    );
    logger.error(JSON.stringify({
      event: "market_data_ingestion_failure",
      ...context,
      ...createIngestionFailureDiagnostic(diagnosticError, {
        component: "market-data-ingestion"
      })
    }));
  }

  function logProgress(event, fields) {
    logger.info(JSON.stringify({ event, ...fields }));
  }

  function currentTimeMs() {
    const value = now();
    const timestamp = value instanceof Date ? value.getTime() : Number.NaN;
    if (!Number.isFinite(timestamp)) {
      throw new MarketDataIngestionError("INVALID_CLOCK", "The ingestion clock is invalid.");
    }
    return timestamp;
  }

  function currentTimestamp() {
    return new Date(currentTimeMs()).toISOString();
  }
}

export function parseTickerSnapshot(ticker, capturedAt) {
  if (!ticker || typeof ticker.market !== "string"
    || !MARKET_SYMBOL_PATTERN.test(ticker.market)) {
    return null;
  }
  const open = finiteNumber(ticker.open);
  const price = finiteNumber(ticker.last);
  const high = finiteNumber(ticker.high);
  const low = finiteNumber(ticker.low);
  const volume = finiteNumber(ticker.volume);
  const bid = optionalTickerNumber(ticker.bid);
  const ask = optionalTickerNumber(ticker.ask);
  if (open === null || open <= 0 || price === null || price <= 0
    || high === null || low === null || volume === null || volume < 0
    || low <= 0 || low > high || high < open || high < price || low > open || low > price) {
    return null;
  }
  if ((ticker.bid !== undefined && ticker.bid !== null && bid === null)
    || (ticker.ask !== undefined && ticker.ask !== null && ask === null)
    || (bid !== null && ask !== null && bid > ask)) {
    return null;
  }
  const dailyChange = (price - open) / open * 100;
  if (!Number.isFinite(dailyChange) || Math.abs(dailyChange) >= 1_000_000) {
    return null;
  }
  return Object.freeze({
    symbol: ticker.market,
    price,
    volume,
    daily_change: dailyChange,
    high_24h: high,
    low_24h: low,
    bid,
    ask,
    captured_at: capturedAt
  });
}

function createCandleGapRecords({
  symbol,
  interval,
  candles,
  baselineTimestamp,
  requestedStart,
  limit,
  nowMs,
  detectedAt,
  observedCondition,
  causeCode,
  responseComplete
}) {
  const intervalDuration = CANDLE_INTERVAL_MS[interval];
  const latestClosedTimestamp = Math.floor(nowMs / intervalDuration) * intervalDuration
    - intervalDuration;
  const records = [];
  const addRange = (startTimestamp, endTimestamp) => {
    if (startTimestamp >= endTimestamp) {
      return;
    }
    records.push({
      symbol,
      interval,
      gap_start_at: new Date(startTimestamp).toISOString(),
      gap_end_at: new Date(endTimestamp).toISOString(),
      observed_condition: observedCondition,
      cause_code: causeCode,
      detected_at: detectedAt,
      last_detected_at: detectedAt,
      retry_after_at: new Date(Date.parse(detectedAt) + 15 * 60_000).toISOString()
    });
  };

  if (candles.length === 0) {
    const firstExpected = baselineTimestamp === undefined
      ? Math.floor((latestClosedTimestamp - (limit - 1) * intervalDuration) / intervalDuration)
        * intervalDuration
      : baselineTimestamp + intervalDuration;
    addRange(firstExpected, latestClosedTimestamp + intervalDuration);
    return records;
  }

  let previousTimestamp = baselineTimestamp;
  if (previousTimestamp === undefined) {
    previousTimestamp = Date.parse(candles[0].timestamp);
    const expectedStart = requestedStart
      ?? latestClosedTimestamp - (limit - 1) * intervalDuration;
    if (previousTimestamp > expectedStart) {
      addRange(expectedStart, previousTimestamp);
    }
  }
  for (const candle of candles) {
    const timestamp = Date.parse(candle.timestamp);
    if (timestamp > previousTimestamp + intervalDuration) {
      addRange(
        previousTimestamp + intervalDuration,
        timestamp
      );
    }
    if (timestamp > previousTimestamp) {
      previousTimestamp = timestamp;
    }
  }
  if (responseComplete && previousTimestamp < latestClosedTimestamp) {
    addRange(
      previousTimestamp + intervalDuration,
      latestClosedTimestamp + intervalDuration
    );
  }
  return records;
}

function optionalTickerNumber(value) {
  if (value === undefined || value === null) {
    return null;
  }
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : null;
}

function validatePositionExitSymbols(symbols) {
  if (!Array.isArray(symbols)
    || symbols.length > MAX_POSITION_EXIT_MARKETS
    || symbols.some((symbol) => typeof symbol !== "string"
      || !/^[A-Z0-9]+-EUR$/.test(symbol))
    || new Set(symbols).size !== symbols.length) {
    throw new TypeError("Position-exit refresh requires at most thirty-two unique EUR market symbols.");
  }
}

export function parseCandleRows(rows, { symbol, interval, limit, nowMs }) {
  validateCandleRequest(symbol, interval, limit, nowMs);
  if (!Array.isArray(rows) || rows.length > limit) {
    throw new BitvavoProviderError(
      "INVALID_PROVIDER_RESPONSE",
      "Bitvavo returned an invalid candle list."
    );
  }

  const intervalDuration = CANDLE_INTERVAL_MS[interval];
  const candlesByTimestamp = new Map();
  for (const row of rows) {
    const values = Array.isArray(row) ? row : row && Array.isArray(row.value) ? row.value : null;
    if (!values || values.length < 6) {
      continue;
    }
    const timestamp = finiteNumber(values[0]);
    const open = finiteNumber(values[1]);
    const high = finiteNumber(values[2]);
    const low = finiteNumber(values[3]);
    const close = finiteNumber(values[4]);
    const volume = finiteNumber(values[5]);
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > nowMs + 1000
      || !isCandleTimestampAligned(timestamp, interval)
      || open === null || open <= 0 || high === null || low === null || close === null
      || volume === null || volume < 0
      || high < low || high < open || high < close || low > open || low > close) {
      continue;
    }
    if (!isCandleClosed(timestamp, interval, nowMs)) {
      continue;
    }

    const candle = Object.freeze({
      symbol,
      interval,
      open,
      high,
      low,
      close,
      volume,
      timestamp: new Date(timestamp).toISOString()
    });
    const previous = candlesByTimestamp.get(timestamp);
    if (previous && !sameCandle(previous, candle)) {
      throw new BitvavoProviderError(
        "INVALID_PROVIDER_RESPONSE",
        "Bitvavo returned conflicting rows for one candle timestamp."
      );
    }
    candlesByTimestamp.set(timestamp, candle);
  }
  return [...candlesByTimestamp.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, candle]) => candle);
}

function validateIntervals(intervals) {
  if (!Array.isArray(intervals)
    || intervals.some((interval) => !SUPPORTED_INGESTION_INTERVALS.includes(interval))
    || new Set(intervals).size !== intervals.length) {
    throw new TypeError("A unique list of supported intervals is required.");
  }
}

function validateCandleRequest(symbol, interval, limit, nowMs) {
  if (typeof symbol !== "string" || !MARKET_SYMBOL_PATTERN.test(symbol)
    || !SUPPORTED_INGESTION_INTERVALS.includes(interval)
    || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CANDLE_CATCH_UP_LIMIT
    || !Number.isFinite(nowMs)) {
    throw new TypeError("A valid bounded candle request is required.");
  }
}

function indexTickers(tickers) {
  const bySymbol = new Map();
  const duplicates = new Set();
  if (!Array.isArray(tickers) || tickers.length > 2000) {
    throw new BitvavoProviderError(
      "INVALID_PROVIDER_RESPONSE",
      "Bitvavo returned an invalid ticker list."
    );
  }
  for (const ticker of tickers) {
    if (!ticker || typeof ticker.market !== "string") {
      continue;
    }
    if (bySymbol.has(ticker.market)) {
      duplicates.add(ticker.market);
    }
    bySymbol.set(ticker.market, ticker);
  }
  return { bySymbol, duplicates };
}

function chunks(items, size) {
  const result = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function summarizeDurations(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const nearestRank = (percentile) => sorted.length
    ? sorted[Math.ceil(sorted.length * percentile) - 1]
    : null;
  return {
    p50: nearestRank(0.5),
    p95: nearestRank(0.95),
    max: sorted.length ? sorted[sorted.length - 1] : null
  };
}

function summarizeCandleStorageContext(candles, interval, batch, batchCount) {
  const symbols = [...new Set(candles.map(({ symbol }) => symbol))].sort();
  const timestamps = candles.map(({ timestamp }) => Date.parse(timestamp));
  return {
    interval,
    batch,
    batchCount,
    symbolCount: symbols.length,
    symbols,
    candleTimestampStart: new Date(Math.min(...timestamps)).toISOString(),
    candleTimestampEnd: new Date(Math.max(...timestamps)).toISOString()
  };
}

function summarizeCandleGapContext(gaps) {
  const starts = gaps.map(({ gap_start_at }) => Date.parse(gap_start_at));
  const ends = gaps.map(({ gap_end_at }) => Date.parse(gap_end_at));
  return {
    gapCount: gaps.length,
    gapTimestampStart: new Date(Math.min(...starts)).toISOString(),
    gapTimestampEnd: new Date(Math.max(...ends)).toISOString()
  };
}

function summarizeDatabaseTimings(timings) {
  return Object.fromEntries(Object.entries(timings).map(([operation, timing]) => [
    operation,
    {
      count: timing.count,
      queueWaitMs: Math.round(timing.queueWaitMs),
      operationMs: Math.round(timing.operationMs)
    }
  ]));
}

async function mapLimited(items, concurrency, operation) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) {
        return;
      }
      try {
        results[index] = await operation(items[index]);
      } catch (error) {
        results[index] = { status: "failed", errorCode: safeErrorCode(error), error };
      }
    }
  }));
  return results;
}

function scannerEvent(symbol, eventType, reason) {
  return { symbol, event_type: eventType, reason };
}

function databaseFailureReason(message, error, fallbackOperationName) {
  const diagnostic = createIngestionFailureDiagnostic(error, {
    component: "postgres-write-transaction"
  });
  const operationName = findDatabaseOperationName(error) || fallbackOperationName;
  return `${message} (${operationName}: ${diagnostic.code}).`;
}

function findDatabaseOperationName(error) {
  let current = error;
  const visited = new Set();
  while (current && !visited.has(current)) {
    visited.add(current);
    if (typeof current.operationName === "string"
      && /^[a-z][a-z0-9_]{0,63}$/.test(current.operationName)) {
      return current.operationName;
    }
    current = current.cause;
  }
  return null;
}

function skippedInterval(interval, marketCount, code) {
  return {
    interval,
    status: "skipped",
    batchCount: 0,
    attempted: 0,
    refreshed: 0,
    unchanged: 0,
    missing: 0,
    failed: 0,
    skipped: marketCount,
    candlesPersisted: 0,
    errorCode: code
  };
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function sameCandle(left, right) {
  return left.open === right.open && left.high === right.high && left.low === right.low
    && left.close === right.close && left.volume === right.volume;
}

function isFatalDatabaseError(error) {
  const diagnosticCode = createIngestionFailureDiagnostic(error, {
    component: "postgres-write-transaction"
  }).code;
  if (diagnosticCode === "POSTGRES_QUERY_TIMEOUT"
    || diagnosticCode === "POSTGRES_CONNECTION_TIMEOUT") {
    return true;
  }
  const code = error?.cause?.code || error?.code;
  return typeof code === "string"
    && (FATAL_DATABASE_CODES.has(code) || code.startsWith("08"));
}

function setDatabaseFailureCode(result, error) {
  result.failureCode ||= createIngestionFailureDiagnostic(error, {
    component: "postgres-write-transaction"
  }).code;
}

function safeErrorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code)
    ? error.code
    : "INGESTION_UNEXPECTED_ERROR";
}
