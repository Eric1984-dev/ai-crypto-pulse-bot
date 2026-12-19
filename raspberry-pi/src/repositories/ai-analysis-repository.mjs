import {
  AI_ANALYSIS_INTERVALS,
  AI_DECISION_INTERVAL,
  MAX_CANDLES_PER_INTERVAL
} from "../services/ai-engine.mjs";
import {
  ALL_PAPER_STRATEGIES,
  PAPER_STRATEGIES
} from "../services/paper-strategy-engine.mjs";
import { canonicalJson } from "../services/ai-decision-identity.mjs";
import { performance } from "node:perf_hooks";
import { withWriteTransaction } from "../database/write-transaction.mjs";
import { describeFailure } from "../services/failure-code.mjs";
import {
  queryReadOnly,
  readPositiveLimit,
  RepositoryDataError
} from "./postgres-read.mjs";

export const MAX_AI_ANALYSIS_MARKETS = 500;
export const MAX_AI_ANALYSIS_DECISIONS = MAX_AI_ANALYSIS_MARKETS * PAPER_STRATEGIES.length;
export const AI_DECISION_WRITE_BATCH_SIZE = 250;
export const AI_DECISION_WRITE_QUERY_TIMEOUT_MS = 15_000;

const SYMBOL_PATTERN = /^[A-Z0-9]+-EUR$/;
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const STRATEGY_HASH_PATTERN = /^[0-9a-f]{64}$/;
const DECISIONS = new Set(["BUY", "SELL", "HOLD", "WAIT"]);
const STRATEGY_VERSIONS = new Set(ALL_PAPER_STRATEGIES.map(({ version }) => version));
const SYSTEM_PROFILE_ID = "00000000-0000-4000-8000-000000000100";
const LIVE_PROFILE_ID = "00000000-0000-4000-8000-000000000101";

const MARKET_SNAPSHOTS_SQL = `
  SELECT market_data.symbol,
         market_data.price,
         market_data.volume,
         market_data.daily_change,
         market_data.high_24h,
         market_data.low_24h,
         market_data.bid,
         market_data.ask,
         market_data.captured_at
  FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market
  JOIN public."AI_Crypto_Bot_Market_Data" AS market_data
    ON market_data.symbol = watched_market.symbol
  WHERE watched_market.enabled IS TRUE
    AND watched_market.symbol = ANY($1::text[])
  ORDER BY watched_market.priority ASC, watched_market.symbol ASC
  LIMIT $2
`;

const LATEST_CANDLES_SQL = `
  SELECT candle.symbol,
         candle.interval,
         candle.open,
         candle.high,
         candle.low,
         candle.close,
         candle.volume,
         candle."timestamp" AS timestamp
  FROM unnest($1::text[]) AS requested(symbol)
  JOIN public."AI_Crypto_Bot_Watched_Markets" AS watched_market
    ON watched_market.symbol = requested.symbol
   AND watched_market.enabled IS TRUE
  CROSS JOIN LATERAL (
    SELECT stored_candle.symbol,
           stored_candle.interval,
           stored_candle.open,
           stored_candle.high,
           stored_candle.low,
           stored_candle.close,
           stored_candle.volume,
           stored_candle."timestamp"
    FROM public."AI_Crypto_Bot_Candles" AS stored_candle
    WHERE stored_candle.symbol = requested.symbol
      AND stored_candle.interval = $2
    ORDER BY stored_candle."timestamp" DESC
    LIMIT $3
  ) AS candle
  ORDER BY candle.symbol ASC, candle."timestamp" ASC
`;

const EXISTING_DECISIONS_SQL = `
  SELECT id, symbol, decision, confidence, indicators, reason,
         strategy_name, strategy_version, market_price, market_snapshot_at,
         market_bid, market_ask
  FROM public."AI_Crypto_Bot_AI_Decisions"
  WHERE id = ANY($1::uuid[])
`;

const PAPER_STRATEGY_POSITIONS_SQL = `
  SELECT portfolio.id AS portfolio_id,
         position.symbol,
         position.strategy_version,
         position.created_at,
         position.entry_price
  FROM public."AI_Crypto_Bot_Portfolios" AS portfolio
  LEFT JOIN public."AI_Crypto_Bot_Positions" AS position
    ON position.portfolio_id = portfolio.id
   AND position.status = 'OPEN'
  WHERE portfolio.user_id = $1::uuid
  ORDER BY portfolio.id ASC, position.created_at ASC, position.id ASC
  LIMIT 12
`;

export class AiAnalysisRepositoryError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = "AiAnalysisRepositoryError";
    this.code = code;
    this.component = "ai-analysis-repository";
  }
}

export class AiAnalysisRepository {
  // readTradingMode: () => "PAPER" | "LIVE". The strategies must see the open positions of the
  // portfolio that is actually trading, or they would re-enter markets already held live.
  constructor(pool, { logger = console, readTradingMode = async () => "PAPER" } = {}) {
    this.pool = pool;
    this.logger = logger;
    this.readTradingMode = readTradingMode;
  }

  async startAnalysisRun({
    analysisRunId,
    startedAt,
    strategyHash,
    strategyVersions
  }) {
    validateAnalysisRunStart({ analysisRunId, startedAt, strategyHash, strategyVersions });
    try {
      await withWriteTransaction(this.pool, async (client) => {
        await client.query(`
          INSERT INTO public."AI_Crypto_Bot_Analysis_Runs"
            (analysis_run_id, started_at, status, strategy_hash, strategy_versions)
          VALUES ($1::uuid, $2::timestamptz, 'RUNNING', $3::text, $4::jsonb)
        `, [
          analysisRunId,
          startedAt,
          strategyHash,
          JSON.stringify(strategyVersions)
        ]);
      }, { logger: this.logger });
    } catch (error) {
      throw new AiAnalysisRepositoryError(
        "AI_ANALYSIS_RUN_START_FAILED",
        "PostgreSQL could not create the AI analysis run record.",
        error
      );
    }
  }

  async completeAnalysisRun({
    analysisRunId,
    completedAt,
    marketUniverse,
    analyzedMarkets,
    decisionsGenerated,
    decisionsStored
  }) {
    validateAnalysisRunCompletion({
      analysisRunId,
      completedAt,
      marketUniverse,
      analyzedMarkets,
      decisionsGenerated,
      decisionsStored
    });
    try {
      await withWriteTransaction(this.pool, async (client) => {
        const result = await client.query(`
          UPDATE public."AI_Crypto_Bot_Analysis_Runs"
          SET status = 'COMPLETED',
              completed_at = $2::timestamptz,
              market_universe = $3::jsonb,
              analyzed_markets = $4::integer,
              decisions_generated = $5::integer,
              decisions_stored = $6::integer
          WHERE analysis_run_id = $1::uuid
            AND status = 'RUNNING'
          RETURNING analysis_run_id
        `, [
          analysisRunId,
          completedAt,
          JSON.stringify(marketUniverse),
          analyzedMarkets,
          decisionsGenerated,
          decisionsStored
        ]);
        if (result.rows.length !== 1) {
          throw new AiAnalysisRepositoryError(
            "AI_ANALYSIS_RUN_STATE_INVALID",
            "The AI analysis run could not transition from RUNNING to COMPLETED."
          );
        }
      }, { logger: this.logger });
    } catch (error) {
      if (error instanceof AiAnalysisRepositoryError) {
        throw error;
      }
      throw new AiAnalysisRepositoryError(
        "AI_ANALYSIS_RUN_COMPLETE_FAILED",
        "PostgreSQL could not complete the AI analysis run record.",
        error
      );
    }
  }

  async failAnalysisRun({ analysisRunId, completedAt, failureCode, marketUniverse = null }) {
    validateAnalysisRunFailure({ analysisRunId, completedAt, failureCode, marketUniverse });
    try {
      const result = await withWriteTransaction(this.pool, async (client) => client.query(`
        UPDATE public."AI_Crypto_Bot_Analysis_Runs"
        SET status = 'FAILED',
            completed_at = $2::timestamptz,
            market_universe = COALESCE($3::jsonb, market_universe),
            failure_code = $4::text
        WHERE analysis_run_id = $1::uuid
          AND status = 'RUNNING'
        RETURNING analysis_run_id
      `, [
        analysisRunId,
        completedAt,
        marketUniverse === null ? null : JSON.stringify(marketUniverse),
        failureCode
      ]), { logger: this.logger });
      if (result.rows.length !== 1) {
        throw new AiAnalysisRepositoryError(
          "AI_ANALYSIS_RUN_STATE_INVALID",
          "The AI analysis run could not transition from RUNNING to FAILED."
        );
      }
    } catch (error) {
      if (error instanceof AiAnalysisRepositoryError) {
        throw error;
      }
      throw new AiAnalysisRepositoryError(
        "AI_ANALYSIS_RUN_FAILURE_WRITE_FAILED",
        "PostgreSQL could not record the failed AI analysis run.",
        error
      );
    }
  }

  async listSnapshots(symbols) {
    validateSymbols(symbols);
    if (symbols.length === 0) {
      return [];
    }
    const result = await queryReadOnly(
      this.pool,
      MARKET_SNAPSHOTS_SQL,
      [symbols, MAX_AI_ANALYSIS_MARKETS],
      { logger: this.logger, operationName: "ai_analysis_market_snapshots" }
    );
    return result.rows;
  }

  async listPaperStrategyContext() {
    const portfolioResult = await queryReadOnly(
      this.pool,
      PAPER_STRATEGY_POSITIONS_SQL,
      [(await this.readTradingMode()) === "LIVE" ? LIVE_PROFILE_ID : SYSTEM_PROFILE_ID],
      { logger: this.logger, operationName: "ai_analysis_strategy_context" }
    );
    const portfolioIds = new Set(portfolioResult.rows.map(({ portfolio_id }) => portfolio_id));
    if (portfolioIds.size > 1) {
      throw new AiAnalysisRepositoryError(
        "AI_ANALYSIS_SYSTEM_PORTFOLIO_INVALID",
        "Paper strategy analysis requires exactly one system portfolio."
      );
    }
    const openPositions = portfolioResult.rows
      .filter(({ symbol }) => symbol !== null)
      .map(({ symbol, strategy_version, created_at, entry_price }) => {
        if (typeof symbol !== "string" || !SYMBOL_PATTERN.test(symbol)
          || !STRATEGY_VERSIONS.has(strategy_version)) {
          throw new AiAnalysisRepositoryError(
            "AI_ANALYSIS_STRATEGY_CONTEXT_INVALID",
            "The paper strategy context contains an unsupported open position."
          );
        }
        const openedAt = created_at instanceof Date ? created_at : new Date(created_at);
        const entryPrice = Number(entry_price);
        return Object.freeze({
          symbol,
          strategy_version,
          created_at: Number.isFinite(openedAt.getTime()) ? openedAt.toISOString() : null,
          entry_price: Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : null
        });
      });
    if (openPositions.length > 32) {
      throw new AiAnalysisRepositoryError(
        "AI_ANALYSIS_STRATEGY_CONTEXT_INVALID",
        "The paper strategy context exceeds the shared position limit."
      );
    }
    return Object.freeze({ openPositions: Object.freeze(openPositions) });
  }

  async listLatestCandles(
    symbols,
    interval,
    { limit = MAX_CANDLES_PER_INTERVAL, batchIndex } = {}
  ) {
    validateSymbols(symbols);
    if (!AI_ANALYSIS_INTERVALS.includes(interval)) {
      throw new TypeError("A supported AI analysis interval is required.");
    }
    if (batchIndex !== undefined && (!Number.isSafeInteger(batchIndex) || batchIndex < 0)) {
      throw new TypeError("A nonnegative AI candle batch index is required.");
    }
    const boundedLimit = readPositiveLimit(limit, MAX_CANDLES_PER_INTERVAL, MAX_CANDLES_PER_INTERVAL);
    if (symbols.length === 0) {
      return [];
    }
    const result = await queryReadOnly(
      this.pool,
      LATEST_CANDLES_SQL,
      [symbols, interval, boundedLimit],
      {
        logger: this.logger,
        operationName: `ai_analysis_candles_${interval}_batch_${
          batchIndex === undefined ? "unknown" : batchIndex
        }_size_${symbols.length}`
      }
    );
    return result.rows;
  }

  async insertDecisions(decisions, { analysisRunId } = {}) {
    validateDecisions(decisions);
    if (typeof analysisRunId !== "string" || !UUID_PATTERN.test(analysisRunId)) {
      throw new RepositoryDataError("invalid AI analysis run id");
    }
    if (decisions.length === 0) {
      return Object.freeze({ stored: 0, duplicates: 0 });
    }

    let writeStep = "start";
    let writeStepStartedAt = performance.now();
    let writeBatchOffset = 0;
    const beginStep = (step) => {
      writeStep = step;
      writeStepStartedAt = performance.now();
    };
    try {
      return await withWriteTransaction(this.pool, async (client) => {
        let stored = 0;
        let duplicates = 0;
        for (let offset = 0; offset < decisions.length; offset += AI_DECISION_WRITE_BATCH_SIZE) {
          const batch = decisions.slice(offset, offset + AI_DECISION_WRITE_BATCH_SIZE);
          writeBatchOffset = offset;
          beginStep("insert_decisions");
          const values = [];
          const placeholders = batch.map((decision, index) => {
            const firstParameter = index * 14;
            values.push(
              decision.id,
              decision.symbol,
              decision.decision,
              decision.confidence,
              JSON.stringify(decision.indicators),
              decision.reason,
              decision.strategy_name,
              decision.strategy_version,
              decision.timestamp,
              analysisRunId,
              decision.market_price,
              decision.market_snapshot_at,
              decision.market_bid,
              decision.market_ask
            );
            return `($${firstParameter + 1}, $${firstParameter + 2}, $${firstParameter + 3}, `
              + `$${firstParameter + 4}, $${firstParameter + 5}::jsonb, $${firstParameter + 6}, `
              + `$${firstParameter + 7}, $${firstParameter + 8}, $${firstParameter + 9}::timestamptz, `
              + `$${firstParameter + 10}::uuid, $${firstParameter + 11}::numeric, `
              + `$${firstParameter + 12}::timestamptz, $${firstParameter + 13}::numeric, `
              + `$${firstParameter + 14}::numeric)`;
          });
          const insertResult = await queryDecisionWrite(client, `
            INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
              (id, symbol, decision, confidence, indicators, reason,
               strategy_name, strategy_version, created_at, analysis_run_id,
               market_price, market_snapshot_at, market_bid, market_ask)
            VALUES ${placeholders.join(", ")}
            ON CONFLICT (id) DO NOTHING
            RETURNING id
          `, values);
          const insertedIds = new Set(insertResult.rows.map(({ id }) => id));
          stored += insertedIds.size;

          const duplicateDecisions = batch.filter(({ id }) => !insertedIds.has(id));
          if (duplicateDecisions.length) {
            beginStep("verify_duplicates");
            const existingResult = await queryDecisionWrite(
              client,
              EXISTING_DECISIONS_SQL,
              [duplicateDecisions.map(({ id }) => id)]
            );
            const existingById = new Map(existingResult.rows.map((row) => [row.id, row]));
            for (const decision of duplicateDecisions) {
              const existing = existingById.get(decision.id);
              if (!existing || !matchesPersistedDecision(existing, decision)) {
                throw new AiAnalysisRepositoryError(
                  "AI_DECISION_ID_COLLISION",
                  "An existing AI decision ID has a different or unverifiable payload."
                );
              }
              duplicates += 1;
            }
          }
          beginStep("link_decisions");
          const linkValues = [];
          const linkRows = batch.map((decision, index) => {
            const parameterOffset = index * 2;
            linkValues.push(analysisRunId, decision.id);
            return `($${parameterOffset + 1}::uuid, $${parameterOffset + 2}::uuid)`;
          });
          await queryDecisionWrite(client, `
            INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions"
              (analysis_run_id, decision_id)
            VALUES ${linkRows.join(", ")}
            ON CONFLICT (analysis_run_id, decision_id) DO NOTHING
          `, linkValues);
        }
        return Object.freeze({ stored, duplicates });
      }, {
        logger: this.logger,
        operationName: "ai_decision_batch"
      });
    } catch (error) {
      if (error instanceof AiAnalysisRepositoryError) {
        throw error;
      }
      this.logger?.error?.(JSON.stringify({
        event: "ai_decision_write_step_failed",
        component: "ai-analysis-repository",
        operationName: "ai_decision_batch",
        step: writeStep,
        batchOffset: writeBatchOffset,
        batchRows: Math.min(AI_DECISION_WRITE_BATCH_SIZE, decisions.length - writeBatchOffset),
        totalRows: decisions.length,
        stepDurationMs: Math.max(0, Math.round(performance.now() - writeStepStartedAt)),
        ...describeFailure(error)
      }));
      const failure = new AiAnalysisRepositoryError(
        "AI_DECISION_WRITE_FAILED",
        "PostgreSQL could not persist the AI decision batch.",
        error
      );
      failure.operationName = "ai_decision_batch";
      throw failure;
    }
  }
}

function queryDecisionWrite(client, text, values) {
  return client.query({
    text,
    values,
    query_timeout: Math.max(
      AI_DECISION_WRITE_QUERY_TIMEOUT_MS,
      client.connectionParameters?.query_timeout || 0
    )
  });
}

function validateAnalysisRunStart({ analysisRunId, startedAt, strategyHash, strategyVersions }) {
  if (typeof analysisRunId !== "string" || !UUID_PATTERN.test(analysisRunId)
    || !Number.isFinite(new Date(startedAt).getTime())
    || typeof strategyHash !== "string" || !STRATEGY_HASH_PATTERN.test(strategyHash)
    || !Array.isArray(strategyVersions) || strategyVersions.length === 0
    || strategyVersions.some(({ name, version }) =>
      typeof name !== "string" || name.trim() === ""
      || typeof version !== "string" || !STRATEGY_VERSIONS.has(version))) {
    throw new RepositoryDataError("invalid AI analysis run input");
  }
}

function validateAnalysisRunCompletion({
  analysisRunId,
  completedAt,
  marketUniverse,
  analyzedMarkets,
  decisionsGenerated,
  decisionsStored
}) {
  if (typeof analysisRunId !== "string" || !UUID_PATTERN.test(analysisRunId)
    || !Number.isFinite(new Date(completedAt).getTime())
    || !Array.isArray(marketUniverse)
    || marketUniverse.length > MAX_AI_ANALYSIS_MARKETS
    || marketUniverse.some((symbol) => typeof symbol !== "string" || !SYMBOL_PATTERN.test(symbol))
    || new Set(marketUniverse).size !== marketUniverse.length
    || !Number.isSafeInteger(analyzedMarkets) || analyzedMarkets !== marketUniverse.length
    || !Number.isSafeInteger(decisionsGenerated) || decisionsGenerated < 0
    || !Number.isSafeInteger(decisionsStored) || decisionsStored < 0
    || decisionsStored > decisionsGenerated) {
    throw new RepositoryDataError("invalid AI analysis run completion");
  }
}

function validateAnalysisRunFailure({ analysisRunId, completedAt, failureCode, marketUniverse }) {
  if (typeof analysisRunId !== "string" || !UUID_PATTERN.test(analysisRunId)
    || !Number.isFinite(new Date(completedAt).getTime())
    || typeof failureCode !== "string" || !/^[A-Z0-9_]{1,64}$/.test(failureCode)
    || (marketUniverse !== null && (!Array.isArray(marketUniverse)
      || marketUniverse.length > MAX_AI_ANALYSIS_MARKETS
      || marketUniverse.some((symbol) => typeof symbol !== "string" || !SYMBOL_PATTERN.test(symbol))
      || new Set(marketUniverse).size !== marketUniverse.length))) {
    throw new RepositoryDataError("invalid AI analysis run failure");
  }
}

function validateSymbols(symbols) {
  if (!Array.isArray(symbols) || symbols.length > MAX_AI_ANALYSIS_MARKETS
    || symbols.some((symbol) => typeof symbol !== "string" || !SYMBOL_PATTERN.test(symbol))
    || new Set(symbols).size !== symbols.length) {
    throw new TypeError("A bounded, unique EUR market list is required.");
  }
}

function validateDecisions(decisions) {
  if (!Array.isArray(decisions) || decisions.length > MAX_AI_ANALYSIS_DECISIONS) {
    throw new TypeError("A bounded AI decision batch is required.");
  }
  const ids = new Set();
  const strategyMarkets = new Set();
  for (const decision of decisions) {
    const timestamp = decision && new Date(decision.timestamp);
    const strategyMarket = decision && `${decision.strategy_version}:${decision.symbol}`;
    if (!decision || typeof decision.id !== "string"
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(decision.id)
      || ids.has(decision.id)
      || typeof decision.symbol !== "string" || !SYMBOL_PATTERN.test(decision.symbol)
      || strategyMarkets.has(strategyMarket)
      || !STRATEGY_VERSIONS.has(decision.strategy_version)
      || !AI_ANALYSIS_INTERVALS.includes(decision.interval)
      || decision.interval !== AI_DECISION_INTERVAL
      || !DECISIONS.has(decision.decision)
      || typeof decision.confidence !== "number" || !Number.isFinite(decision.confidence)
      || decision.confidence < 0 || decision.confidence > 100
      || !decision.indicators || typeof decision.indicators !== "object"
      || Array.isArray(decision.indicators)
      || decision.indicators.interval !== decision.interval
      || typeof decision.reason !== "string" || decision.reason.trim() === ""
      || typeof decision.strategy_name !== "string" || decision.strategy_name.trim() === ""
      || typeof decision.strategy_version !== "string" || decision.strategy_version.trim() === ""
      || !validOptionalPositiveNumber(decision.market_price)
      || !validOptionalTimestamp(decision.market_snapshot_at)
      || !validOptionalPositiveNumber(decision.market_bid)
      || !validOptionalPositiveNumber(decision.market_ask)
      || ((decision.market_price === null) !== (decision.market_snapshot_at === null))
      || (decision.market_bid !== null && decision.market_ask !== null
        && Number(decision.market_bid) > Number(decision.market_ask))
      || !Number.isFinite(timestamp.getTime())) {
      throw new RepositoryDataError("invalid AI decision input");
    }
    ids.add(decision.id);
    strategyMarkets.add(strategyMarket);
    canonicalJson(decision.indicators);
  }
}

function matchesPersistedDecision(row, decision) {
  return row.symbol === decision.symbol
    && row.decision === decision.decision
    && Number(row.confidence) === decision.confidence
    && canonicalJson(row.indicators) === canonicalJson(decision.indicators)
    && row.reason === decision.reason
    && row.strategy_name === decision.strategy_name
    && row.strategy_version === decision.strategy_version
    && sameNullableNumeric(row.market_price, decision.market_price)
    && sameNullableTimestamp(row.market_snapshot_at, decision.market_snapshot_at)
    && sameNullableNumeric(row.market_bid, decision.market_bid)
    && sameNullableNumeric(row.market_ask, decision.market_ask);
}

function validOptionalPositiveNumber(value) {
  return value === null || (Number.isFinite(Number(value)) && Number(value) > 0);
}

function validOptionalTimestamp(value) {
  return value === null || Number.isFinite(new Date(value).getTime());
}

function sameNullableNumeric(left, right) {
  return left === null && right === null
    || left !== null && right !== null && Number(left) === Number(right);
}

function sameNullableTimestamp(left, right) {
  return left === null && right === null
    || left !== null && right !== null
      && new Date(left).getTime() === new Date(right).getTime();
}
