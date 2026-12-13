import { randomUUID } from "node:crypto";
import {
  MAX_CANDLES_PER_INTERVAL,
  AI_DECISION_INTERVAL
} from "./ai-engine.mjs";
import {
  PAPER_STRATEGIES,
  ACTIVE_PAPER_STRATEGY_VERSIONS,
  analyzePaperStrategies,
  PAPER_STRATEGY_INTERVALS
} from "./paper-strategy-engine.mjs";
import { createDeterministicDecisionId } from "./ai-decision-identity.mjs";
import { createStrategyFingerprint } from "./strategy-fingerprint.mjs";
import {
  MAX_AI_ANALYSIS_MARKETS
} from "../repositories/ai-analysis-repository.mjs";
import { validateEnabledWatchedMarkets } from "./watched-markets.mjs";
import { composeFailureCode, describeFailure } from "./failure-code.mjs";

export const AI_MARKET_BATCH_SIZE = 4;

const SYMBOL_PATTERN = /^[A-Z0-9]+-EUR$/;

export class AIAnalysisServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AIAnalysisServiceError";
    this.code = code;
  }
}
export function createAiAnalysisService({
  watchedMarketsRepository,
  aiAnalysisRepository,
  refreshMarketSnapshots = null,
  xsmomRebalanceClockMode = "legacy",
  activeStrategyVersions = ACTIVE_PAPER_STRATEGY_VERSIONS,
  logger = console,
  now = () => new Date(),
  strategyFingerprint = createStrategyFingerprint
}) {
  if (!watchedMarketsRepository || typeof watchedMarketsRepository.listEnabled !== "function"
    || !aiAnalysisRepository || typeof aiAnalysisRepository.listSnapshots !== "function"
    || typeof aiAnalysisRepository.listLatestCandles !== "function"
    || typeof aiAnalysisRepository.listPaperStrategyContext !== "function"
    || typeof aiAnalysisRepository.insertDecisions !== "function"
    || typeof aiAnalysisRepository.startAnalysisRun !== "function"
    || typeof aiAnalysisRepository.completeAnalysisRun !== "function"
    || typeof aiAnalysisRepository.failAnalysisRun !== "function"
    || (refreshMarketSnapshots !== null && typeof refreshMarketSnapshots !== "function")
    || !["legacy", "persistent"].includes(xsmomRebalanceClockMode)
    || typeof now !== "function"
    || typeof strategyFingerprint !== "function") {
    throw new TypeError("Watched-market and AI-analysis repositories are required.");
  }

  return Object.freeze({
    async run() {
      const runStartedAt = readAnalysisTime(now());
      const analysisRunId = randomUUID();
      const strategyHash = await strategyFingerprint();
      if (typeof strategyHash !== "string" || !/^[0-9a-f]{64}$/.test(strategyHash)) {
        throw new AIAnalysisServiceError(
          "AI_STRATEGY_FINGERPRINT_INVALID",
          "The strategy source fingerprint is invalid."
        );
      }
      const strategyVersions = PAPER_STRATEGIES.map(({ name, version }) => ({ name, version }));
      await aiAnalysisRepository.startAnalysisRun({
        analysisRunId,
        startedAt: runStartedAt,
        strategyHash,
        strategyVersions
      });

      let marketUniverse = null;
      try {
        const marketRows = await watchedMarketsRepository.listEnabled();
        const markets = validateEnabledWatchedMarkets(marketRows);
        marketUniverse = markets.map(({ symbol }) => symbol);
        if (markets.length > MAX_AI_ANALYSIS_MARKETS) {
          throw new AIAnalysisServiceError(
            "AI_ANALYSIS_MARKET_LIMIT_EXCEEDED",
            "The enabled-market count exceeds the AI analysis capacity."
          );
        }

        const symbols = markets.map(({ symbol }) => symbol);
        if (symbols.some((symbol) => !SYMBOL_PATTERN.test(symbol))) {
          throw new AIAnalysisServiceError(
            "AI_ANALYSIS_MARKET_INVALID",
            "An enabled market symbol is not supported by the AI analysis repository."
          );
        }

        const strategyContext = await aiAnalysisRepository.listPaperStrategyContext({
          xsmomRebalanceClockMode
        });
        const candlesBySymbol = new Map(symbols.map((symbol) => [symbol, []]));

        for (let offset = 0; offset < markets.length; offset += AI_MARKET_BATCH_SIZE) {
          const marketBatch = markets.slice(offset, offset + AI_MARKET_BATCH_SIZE);
          const batchSymbols = marketBatch.map(({ symbol }) => symbol);
          const batchIndex = offset / AI_MARKET_BATCH_SIZE;

          for (const interval of PAPER_STRATEGY_INTERVALS) {
            const rows = await aiAnalysisRepository.listLatestCandles(batchSymbols, interval, {
              limit: MAX_CANDLES_PER_INTERVAL,
              batchIndex
            });
            appendCandleRows(candlesBySymbol, rows, batchSymbols, interval);
          }
        }

        if (refreshMarketSnapshots) {
          const refreshResult = await refreshMarketSnapshots();
          if (!["completed", "partial"].includes(refreshResult?.status)) {
            throw new AIAnalysisServiceError(
              "AI_ANALYSIS_SNAPSHOT_REFRESH_FAILED",
              "The market snapshots could not be refreshed before signal evaluation."
            );
          }
        }
        const snapshots = await aiAnalysisRepository.listSnapshots(symbols);
        const snapshotsBySymbol = indexSnapshots(snapshots, symbols);
        const analysisTime = readAnalysisTime(now());
        const snapshotAgeMs = summarizeSnapshotAge(snapshotsBySymbol, analysisTime);
        const strategyResult = analyzePaperStrategies({
          markets,
          candlesBySymbol,
          snapshotsBySymbol,
          openPositions: strategyContext.openPositions,
          latestXsmomTradeAt: strategyContext.latestXsmomTradeAt,
          lastXsmomRebalanceAt: strategyContext.lastXsmomRebalanceAt,
          xsmomRebalanceClockMode,
          activeStrategyVersions,
          now: analysisTime
        });
        for (const error of strategyResult.strategyErrors) {
          logger?.error?.(JSON.stringify({
            event: "ai_strategy_signal_failed",
            component: "ai-analysis-service",
            strategyVersion: error.strategyVersion,
            code: error.code
          }));
        }
        const decisions = strategyResult.decisions.map((signal) => {
          const snapshot = snapshotsBySymbol.get(signal.symbol) || null;
          const candles = candlesBySymbol.get(signal.symbol);
          const decision = {
            ...signal,
            interval: AI_DECISION_INTERVAL,
            timestamp: analysisTime.toISOString(),
            analysis_run_id: analysisRunId,
            market_price: snapshot ? Number(snapshot.price) : null,
            market_snapshot_at: snapshot?.captured_at ?? null,
            market_bid: optionalNumber(snapshot?.bid),
            market_ask: optionalNumber(snapshot?.ask),
            indicators: Object.freeze({
              ...signal.indicators,
              interval: AI_DECISION_INTERVAL
            })
          };
          decision.id = createDeterministicDecisionId({
            symbol: signal.symbol,
            strategy_name: signal.strategy_name,
            strategy_version: signal.strategy_version,
            decision: signal.decision,
            reason: signal.reason,
            indicators: decision.indicators,
            snapshot,
            candles
          });
          return decision;
        });

        const persistence = await aiAnalysisRepository.insertDecisions(decisions, {
          analysisRunId
        });
        if (!persistence || !Number.isSafeInteger(persistence.stored)
          || persistence.stored < 0 || !Number.isSafeInteger(persistence.duplicates)
          || persistence.duplicates < 0
          || persistence.stored + persistence.duplicates !== decisions.length) {
          throw new AIAnalysisServiceError(
            "AI_ANALYSIS_DECISION_SET_INCOMPLETE",
            "The complete AI decision set could not be verified after persistence."
          );
        }
        const xsmomDecisionCount = decisions.filter(
          ({ strategy_version }) => strategy_version === PAPER_STRATEGIES[2].version
        ).length;
        const xsmomStrategyFailed = strategyResult.strategyErrors.some(
          ({ strategyVersion }) => strategyVersion === PAPER_STRATEGIES[2].version
        );
        const xsmomRebalance = xsmomRebalanceClockMode === "persistent"
          && strategyResult.xsmomRebalanceDue
          && !xsmomStrategyFailed
          && markets.length > 0
          && xsmomDecisionCount === markets.length
          && strategyResult.eligibleMarketCount > 0
          ? Object.freeze({
            clockMode: "persistent",
            strategyVersion: PAPER_STRATEGIES[2].version,
            rebalanceDue: true,
            decisionCount: xsmomDecisionCount
          })
          : undefined;
        const lastClockTimestamp = xsmomRebalanceClockMode === "persistent"
          ? strategyContext.lastXsmomRebalanceAt
          : strategyContext.latestXsmomTradeAt;
        const lastClockTimestampMs = lastClockTimestamp === null
          || lastClockTimestamp === undefined
          ? null
          : new Date(lastClockTimestamp).getTime();
        logger?.info?.(JSON.stringify({
          event: "ai_xsmom_rebalance_clock",
          component: "ai-analysis-service",
          analysisRunId,
          mode: xsmomRebalanceClockMode,
          lastClockTimestamp: Number.isFinite(lastClockTimestampMs)
            ? new Date(lastClockTimestampMs).toISOString()
            : null,
          rebalanceDue: strategyResult.xsmomRebalanceDue,
          xsmomDecisionCount,
          completeDecisionSet: xsmomDecisionCount === markets.length,
          eligibleMarketCount: strategyResult.eligibleMarketCount,
          stateUpdateRequested: Boolean(xsmomRebalance)
        }));
        if (xsmomRebalanceClockMode === "persistent"
          && lastClockTimestampMs !== null && lastClockTimestampMs > analysisTime.getTime()) {
          logger?.warn?.(JSON.stringify({
            event: "ai_xsmom_rebalance_clock_future_timestamp",
            component: "ai-analysis-service",
            analysisRunId,
            strategyVersion: PAPER_STRATEGIES[2].version
          }));
        }
        const dataQuality = summarizeDataQuality(strategyResult);
        if (dataQuality.affectedMarkets.length) {
          logger?.warn?.(JSON.stringify({
            event: "ai_analysis_candle_data_quality",
            component: "ai-analysis-service",
            ...dataQuality
          }));
        }
        const staleMarketDataDecisions = strategyResult.decisions.filter(
          ({ decision, reason }) => decision === "WAIT"
            && typeof reason === "string"
            && (reason === "STALE_MARKET_DATA" || reason.startsWith("STALE_MARKET_DATA:"))
        ).length;
        const result = {
          status: "completed",
          analyzedMarkets: markets.length,
          decisionsGenerated: decisions.length,
          decisionsStored: persistence.stored,
          duplicateDecisions: persistence.duplicates,
          buyCount: decisions.filter(({ decision }) => decision === "BUY").length,
          sellCount: decisions.filter(({ decision }) => decision === "SELL").length,
          holdCount: decisions.filter(({ decision }) => decision === "HOLD").length,
          waitCount: decisions.filter(({ decision }) => decision === "WAIT").length,
          strategySignals: summarizeStrategySignals(decisions),
          staleMarkets: strategyResult.staleMarkets,
          snapshotAgeMs,
          staleMarketDataDecisions,
          excludedMarkets: strategyResult.excludedMarkets,
          xsmomRebalanceDue: strategyResult.xsmomRebalanceDue,
          dataQuality
        };
        logger?.info?.(JSON.stringify({
          event: "ai_market_snapshot_freshness",
          component: "ai-analysis-service",
          analysisRunId,
          evaluatedAt: analysisTime.toISOString(),
          snapshotCount: snapshotAgeMs.snapshotCount,
          snapshotAgeMs: {
            average: snapshotAgeMs.average,
            p95: snapshotAgeMs.p95,
            max: snapshotAgeMs.max
          },
          staleMarketDataDecisions
        }));
        await aiAnalysisRepository.completeAnalysisRun({
          analysisRunId,
          completedAt: readAnalysisTime(now()),
          marketUniverse,
          analyzedMarkets: markets.length,
          decisionsGenerated: decisions.length,
          decisionsStored: persistence.stored,
          ...(xsmomRebalance ? { xsmomRebalance } : {})
        });
        return Object.freeze({ ...result, analysisRunId, strategyHash });
      } catch (error) {
        const failureCode = safeAnalysisErrorCode(error);
        logger?.error?.(JSON.stringify({
          event: "ai_analysis_run_failed",
          component: "ai-analysis-service",
          analysisRunId,
          ...describeFailure(error),
          failureCode,
          durationMs: Math.max(0, readAnalysisTime(now()).getTime() - runStartedAt.getTime())
        }));
        try {
          await aiAnalysisRepository.failAnalysisRun({
            analysisRunId,
            completedAt: readAnalysisTime(now()),
            failureCode,
            marketUniverse
          });
        } catch (finalizationError) {
          const failure = new AIAnalysisServiceError(
            "AI_ANALYSIS_RUN_FINALIZATION_FAILED",
            "The AI analysis failed and its run status could not be finalized."
          );
          failure.cause = new AggregateError([error, finalizationError]);
          throw failure;
        }
        throw error;
      }
    }
  });
}

function summarizeSnapshotAge(snapshotsBySymbol, analysisTime) {
  const ages = [...snapshotsBySymbol.values()]
    .map(({ captured_at }) => analysisTime.getTime() - Date.parse(captured_at))
    .sort((left, right) => left - right);
  const nearestRank = (percentile) => ages.length
    ? ages[Math.ceil(ages.length * percentile) - 1]
    : null;
  return Object.freeze({
    snapshotCount: ages.length,
    average: ages.length
      ? Math.round(ages.reduce((sum, age) => sum + age, 0) / ages.length)
      : null,
    p95: nearestRank(0.95),
    max: ages.length ? ages.at(-1) : null
  });
}

function summarizeDataQuality(strategyResult) {
  const affectedMarkets = strategyResult.staleMarkets.map(({ symbol, reason }) => ({
    symbol,
    reason
  }));
  return Object.freeze({
    affectedMarketCount: affectedMarkets.length,
    marketsWithoutDirectionalData: affectedMarkets.length,
    affectedMarkets: Object.freeze(affectedMarkets)
  });
}

function summarizeStrategySignals(decisions) {
  const summary = new Map();
  for (const decision of decisions) {
    const counts = summary.get(decision.strategy_version) || {
      BUY: 0,
      SELL: 0,
      HOLD: 0,
      WAIT: 0
    };
    counts[decision.decision] += 1;
    summary.set(decision.strategy_version, counts);
  }
  return Object.freeze(Object.fromEntries(
    [...summary.entries()].map(([version, counts]) => [version, Object.freeze(counts)])
  ));
}

function optionalNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function safeAnalysisErrorCode(error) {
  return composeFailureCode(error, "AI_ANALYSIS_FAILED");
}

function readAnalysisTime(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new AIAnalysisServiceError(
      "AI_ANALYSIS_TIME_INVALID",
      "The AI analysis clock returned an invalid timestamp."
    );
  }
  return date;
}

function indexSnapshots(rows, symbols) {
  if (!Array.isArray(rows) || rows.length > symbols.length) {
    throw new AIAnalysisServiceError(
      "AI_ANALYSIS_SNAPSHOT_RESPONSE_INVALID",
      "The snapshot repository returned an invalid result set."
    );
  }
  const allowedSymbols = new Set(symbols);
  const indexed = new Map();
  for (const row of rows) {
    if (!row || !allowedSymbols.has(row.symbol) || indexed.has(row.symbol)) {
      throw new AIAnalysisServiceError(
        "AI_ANALYSIS_SNAPSHOT_RESPONSE_INVALID",
        "The snapshot repository returned an unknown or duplicate market."
      );
    }
    const price = Number(row.price);
    const bid = optionalNumber(row.bid);
    const ask = optionalNumber(row.ask);
    if (!Number.isFinite(price) || price <= 0
      || !Number.isFinite(new Date(row.captured_at).getTime())
      || (row.bid !== null && row.bid !== undefined
        && (!Number.isFinite(bid) || bid <= 0))
      || (row.ask !== null && row.ask !== undefined
        && (!Number.isFinite(ask) || ask <= 0))
      || (bid !== null && ask !== null && bid > ask)) {
      throw new AIAnalysisServiceError(
        "AI_ANALYSIS_SNAPSHOT_RESPONSE_INVALID",
        "The snapshot repository returned invalid market price or quote data."
      );
    }
    indexed.set(row.symbol, row);
  }
  return indexed;
}

function appendCandleRows(candlesBySymbol, rows, symbols, interval) {
  if (!Array.isArray(rows) || rows.length > symbols.length * MAX_CANDLES_PER_INTERVAL) {
    throw new AIAnalysisServiceError(
      "AI_ANALYSIS_CANDLE_RESPONSE_INVALID",
      "The candle repository returned an invalid or unbounded result set."
    );
  }
  const allowedSymbols = new Set(symbols);
  const counts = new Map(symbols.map((symbol) => [symbol, 0]));
  for (const row of rows) {
    if (!row || !allowedSymbols.has(row.symbol) || row.interval !== interval) {
      throw new AIAnalysisServiceError(
        "AI_ANALYSIS_CANDLE_RESPONSE_INVALID",
        "The candle repository returned an unknown market or interval."
      );
    }
    const count = counts.get(row.symbol) + 1;
    if (count > MAX_CANDLES_PER_INTERVAL) {
      throw new AIAnalysisServiceError(
        "AI_ANALYSIS_CANDLE_RESPONSE_INVALID",
        "The candle repository exceeded the per-market interval limit."
      );
    }
    counts.set(row.symbol, count);
    candlesBySymbol.get(row.symbol).push(row);
  }
}
