import {
  queryReadOnly,
  readFiniteNumber,
  readPositiveLimit,
  RepositoryDataError,
  readTimestamp
} from "./postgres-read.mjs";

export const MAX_AI_DECISION_ROWS = 100;
const DECISIONS = new Set(["BUY", "SELL", "HOLD", "WAIT"]);

const RECENT_AI_DECISIONS_SQL = `
  SELECT id, symbol, decision, confidence, reason,
         indicators, strategy_name, strategy_version, created_at
  FROM public."AI_Crypto_Bot_AI_Decisions"
  WHERE ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
  ORDER BY created_at DESC, id DESC
  LIMIT $1
`;
const LATEST_ENABLED_MARKET_DECISIONS_SQL = `
  SELECT latest_decision.id, latest_decision.symbol, latest_decision.decision,
         latest_decision.confidence, latest_decision.reason,
         latest_decision.indicators, latest_decision.strategy_name,
         latest_decision.strategy_version, latest_decision.created_at
  FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market
  CROSS JOIN LATERAL (
    SELECT decision.id, decision.symbol, decision.decision, decision.confidence,
           decision.reason, decision.indicators, decision.strategy_name,
           decision.strategy_version, decision.created_at
    FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
    WHERE decision.symbol = watched_market.symbol
    ORDER BY decision.created_at DESC, decision.id DESC
    LIMIT 1
  ) AS latest_decision
  WHERE watched_market.enabled IS TRUE
  ORDER BY watched_market.priority ASC, watched_market.symbol ASC
  LIMIT $1
`;
const LATEST_STRATEGY_DECISIONS_SQL = `
  SELECT latest_decision.id, latest_decision.symbol, latest_decision.decision,
         latest_decision.confidence, latest_decision.reason,
         latest_decision.indicators, latest_decision.strategy_name,
         latest_decision.strategy_version, latest_decision.created_at
  FROM pg_catalog.unnest($2::text[]) AS market(symbol)
  CROSS JOIN LATERAL (
    SELECT decision.id, decision.symbol, decision.decision, decision.confidence,
           decision.reason, decision.indicators, decision.strategy_name,
           decision.strategy_version, decision.created_at
    FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
    WHERE decision.symbol = market.symbol
      AND decision.strategy_version = $1
      AND decision.created_at >= $3::timestamptz
    ORDER BY decision.created_at DESC, decision.id DESC
    LIMIT 1
  ) AS latest_decision
  ORDER BY latest_decision.symbol ASC
`;
// Latest decision per market of one strategy within a recent window, for strategies that
// record only some markets (Deep Dip, Trend Pullback). Uses the created_at index.
const RECENT_STRATEGY_DECISIONS_SQL = `
  SELECT DISTINCT ON (decision.symbol)
         decision.id, decision.symbol, decision.decision, decision.confidence,
         decision.reason, decision.indicators, decision.strategy_name,
         decision.strategy_version, decision.created_at
  FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
  WHERE decision.created_at >= $2::timestamptz
    AND decision.strategy_version = $1
  ORDER BY decision.symbol ASC, decision.created_at DESC, decision.id DESC
  LIMIT $3
`;
// What the paper executor did with the BUY decisions of one strategy since a time (latest per market).
const LATEST_BUY_OUTCOMES_SQL = `
  SELECT DISTINCT ON (audit.symbol)
         audit.symbol, audit.outcome, audit.reason_code, audit.evaluated_at
  FROM public."AI_Crypto_Bot_Paper_Execution_Audit" AS audit
  WHERE audit.strategy_version = $1
    AND audit.action = 'BUY'
    AND audit.evaluated_at >= $2::timestamptz
  ORDER BY audit.symbol ASC, audit.evaluated_at DESC, audit.id DESC
  LIMIT 200
`;
const AI_DECISION_COUNT_SQL = `
  SELECT COUNT(*)::integer AS total_count
  FROM public."AI_Crypto_Bot_AI_Decisions"
  WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
`;
const AI_DECISION_HISTORY_SQL = `
  SELECT id, symbol, decision, confidence, reason,
         indicators, strategy_name, strategy_version, created_at
  FROM public."AI_Crypto_Bot_AI_Decisions"
  WHERE ($3::timestamptz IS NULL OR created_at >= $3::timestamptz)
  ORDER BY created_at DESC, id DESC
  LIMIT $1 OFFSET $2
`;

export class AiDecisionsRepository {
  constructor(pool, { logger = console } = {}) {
    this.pool = pool;
    this.logger = logger;
  }

  // `since` (a Date, optional): only decisions from that moment on. Used by the live view so it starts empty.
  async listRecent({ limit = 5, since = null } = {}) {
    const boundedLimit = readPositiveLimit(limit, MAX_AI_DECISION_ROWS, 5);
    const result = await queryReadOnly(
      this.pool,
      RECENT_AI_DECISIONS_SQL,
      [boundedLimit, since instanceof Date ? since.toISOString() : null],
      { logger: this.logger }
    );
    return result.rows.map(normalizeDecision);
  }

  async listLatestForEnabledMarkets({ limit = 500 } = {}) {
    const boundedLimit = readPositiveLimit(limit, 500, 500);
    const result = await queryReadOnly(
      this.pool,
      LATEST_ENABLED_MARKET_DECISIONS_SQL,
      [boundedLimit],
      { logger: this.logger }
    );
    return result.rows.map(normalizeDecision);
  }

  // Latest decision of one strategy per given market, within a recent window.
  async listLatestForStrategy({ strategyVersion, symbols, since }) {
    if (typeof strategyVersion !== "string" || !strategyVersion
      || !Array.isArray(symbols) || symbols.length === 0 || symbols.length > 50
      || symbols.some((symbol) => typeof symbol !== "string" || !/^[A-Z0-9]{1,20}-EUR$/.test(symbol))
      || !(since instanceof Date) || !Number.isFinite(since.getTime())) {
      throw new TypeError("Latest strategy decision filters are invalid.");
    }
    const result = await queryReadOnly(
      this.pool,
      LATEST_STRATEGY_DECISIONS_SQL,
      [strategyVersion, symbols, since.toISOString()],
      { logger: this.logger, operationName: "latest_strategy_decisions" }
    );
    return result.rows.map(normalizeDecision);
  }

  // Latest decision per market of one strategy since a time, across all markets.
  async listRecentForStrategy({ strategyVersion, since, limit = 200 }) {
    if (typeof strategyVersion !== "string" || !/^[0-9a-z.-]{1,64}$/.test(strategyVersion)
      || !(since instanceof Date) || !Number.isFinite(since.getTime())) {
      throw new TypeError("Recent strategy decision filters are invalid.");
    }
    const result = await queryReadOnly(
      this.pool,
      RECENT_STRATEGY_DECISIONS_SQL,
      [strategyVersion, since.toISOString(), readPositiveLimit(limit, 500, 200)],
      { logger: this.logger, operationName: "recent_strategy_decisions" }
    );
    return result.rows.map(normalizeDecision);
  }

  // Execution outcome (EXECUTED or SKIPPED with a reason) of the latest BUY per market of a strategy.
  async listLatestBuyOutcomes({ strategyVersion, since }) {
    if (typeof strategyVersion !== "string" || !/^[0-9a-z.-]{1,64}$/.test(strategyVersion)
      || !(since instanceof Date) || !Number.isFinite(since.getTime())) {
      throw new TypeError("Buy outcome filters are invalid.");
    }
    const result = await queryReadOnly(
      this.pool,
      LATEST_BUY_OUTCOMES_SQL,
      [strategyVersion, since.toISOString()],
      { logger: this.logger, operationName: "latest_buy_outcomes" }
    );
    return result.rows.map((row) => ({
      symbol: String(row.symbol),
      outcome: String(row.outcome),
      reasonCode: row.reason_code === null ? null : String(row.reason_code),
      evaluatedAt: new Date(row.evaluated_at).toISOString()
    }));
  }

  async listHistory({ page = 1, pageSize = 25, since = null } = {}) {
    if (!Number.isSafeInteger(page) || page < 1
      || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_AI_DECISION_ROWS) {
      throw new TypeError("AI decision history pagination is invalid.");
    }
    const sinceValue = since instanceof Date ? since.toISOString() : null;
    const [countResult, historyResult] = await Promise.all([
      queryReadOnly(this.pool, AI_DECISION_COUNT_SQL, [sinceValue], { logger: this.logger }),
      queryReadOnly(
        this.pool,
        AI_DECISION_HISTORY_SQL,
        [pageSize, (page - 1) * pageSize, sinceValue],
        { logger: this.logger }
      )
    ]);
    const totalCount = Number(countResult.rows[0]?.total_count);
    if (!Number.isSafeInteger(totalCount) || totalCount < 0) {
      throw new RepositoryDataError("invalid AI decision history count");
    }
    return {
      page,
      pageSize,
      totalCount,
      totalPages: totalCount === 0 ? 0 : Math.ceil(totalCount / pageSize),
      items: historyResult.rows.map(normalizeDecision)
    };
  }
}

function normalizeDecision(row) {
  const confidence = readFiniteNumber(row.confidence, "decision confidence");
  if (!DECISIONS.has(row.decision) || confidence < 0 || confidence > 100
    || typeof row.reason !== "string" || row.reason.trim() === ""
    || !row.indicators || typeof row.indicators !== "object" || Array.isArray(row.indicators)
    || ((row.strategy_name === null) !== (row.strategy_version === null))) {
    throw new RepositoryDataError("invalid AI decision row");
  }
  return {
    ...row,
    confidence,
    created_at: readTimestamp(row.created_at, "AI decision timestamp")
  };
}
