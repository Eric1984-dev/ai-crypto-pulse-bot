import { withWriteTransaction } from "../database/write-transaction.mjs";
import { queryReadOnly } from "./postgres-read.mjs";
import {
  LIVE_PROFILE_ID,
  profileIdForMode
} from "../services/trading-mode.mjs";
import {
  ALL_PAPER_STRATEGIES,
  PAPER_STRATEGIES
} from "../services/paper-strategy-engine.mjs";

export const MAX_PAPER_TRADING_MARKETS = 500;
export const MAX_PAPER_STRATEGY_DECISIONS = MAX_PAPER_TRADING_MARKETS * PAPER_STRATEGIES.length;
export const MAX_PAPER_TRADING_POSITIONS = 500;
export const PAPER_TRADING_RUN_LOCK_ID = 882018081;
export const SYSTEM_PROFILE_ID = "00000000-0000-4000-8000-000000000100";

const SYMBOL_PATTERN = /^[A-Z0-9]+-EUR$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECISION_STRATEGY_VERSIONS = new Set(PAPER_STRATEGIES.map(({ version }) => version));
const POSITION_STRATEGY_VERSIONS = new Set(ALL_PAPER_STRATEGIES.map(({ version }) => version));
const TRADE_STRATEGY_VERSIONS = POSITION_STRATEGY_VERSIONS;
const STATUS_VALUES = new Set(["ACTIVE", "ANALYZING", "IDLE", "STOPPED", "ERROR"]);
const EMERGENCY_VALUES = new Set(["NORMAL", "PAUSED", "EMERGENCY_STOP"]);
const PAPER_EXECUTION_OUTCOMES = new Set(["EXECUTED", "SKIPPED", "DUPLICATE"]);
const PAPER_EXECUTION_REASONS = new Set([
  "TRADE_EXECUTED",
  "DUPLICATE_TRADE",
  "STALE_DECISION",
  "MISSING_MARKET_DATA",
  "STALE_MARKET_DATA",
  "LOW_CONFIDENCE",
  "TRADING_PAUSED",
  "EMERGENCY_STOP_ACTIVE",
  "EMERGENCY_DRAWDOWN_STOP",
  "AGENT_STOPPED",
  "STALE_OPEN_POSITION_DATA",
  "POSITION_ALREADY_OPEN",
  "MARKET_OCCUPIED_BY_OTHER_STRATEGY",
  "STRATEGY_POSITION_LIMIT",
  "MAX_OPEN_POSITIONS",
  "REGULAR_STRATEGY_POSITION_LIMIT",
  "REGULAR_STRATEGY_BUDGET_EXHAUSTED",
  "COOLDOWN_ACTIVE",
  "DAILY_DRAWDOWN_LIMIT",
  "MAX_PORTFOLIO_DRAWDOWN",
  "INSUFFICIENT_FUNDS",
  "ZERO_POSITION_SIZE",
  "NO_OPEN_POSITION",
  "STRATEGY_DISABLED",
  "LIVE_ORDER_FAILED",
  "LIVE_ORDER_TOO_SMALL",
  "LIVE_MARKET_NOT_TRADABLE",
  "UNRESOLVED_LIVE_ORDERS",
  "MARKET_PHASE_RISK_OFF"
]);
const LATEST_STRATEGY_SWITCHES_SQL = `
  SELECT DISTINCT ON (strategy_key)
         strategy_key, enabled, reason, changed_by, created_at
  FROM public."AI_Crypto_Bot_Strategy_Switches"
  ORDER BY strategy_key, created_at DESC, id DESC
`;
const INSERT_STRATEGY_SWITCH_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Strategy_Switches"
    (strategy_key, enabled, reason, changed_by)
  VALUES ($1, $2, $3, $4)
  RETURNING strategy_key, enabled, reason, changed_by, created_at
`;
const AI_TRADER_SIGNALS_SQL = `
  SELECT id, run_id, symbol, kind, reference_price, target_pct, stop_pct, max_hold_hours,
         confidence, thesis, valid_until, created_at
  FROM public."AI_Crypto_Bot_AI_Trader_Signals"
  WHERE created_at >= $1::timestamptz
  ORDER BY created_at ASC, id ASC
  LIMIT 500
`;
// Every AI Trader buy with its entry signal (the newest ENTRY signal for the coin in the three hours before the buy), the
// review arm of that signal (news shown to the model or not) and the realized result. Read only.
const AI_TRADER_NEWS_OUTCOMES_SQL = `
  WITH buys AS (
    SELECT position_id, symbol, created_at AS bought_at, price * quantity AS eur
    FROM public."AI_Crypto_Bot_Trades"
    WHERE side = 'BUY' AND strategy_version = '4.0.0-ai-trader' AND created_at >= $1::timestamptz
  ), sells AS (
    SELECT position_id, pg_catalog.sum(realized_pnl) AS pnl, pg_catalog.max(created_at) AS closed_at
    FROM public."AI_Crypto_Bot_Trades"
    WHERE side = 'SELL' AND strategy_version = '4.0.0-ai-trader' AND created_at >= $1::timestamptz
    GROUP BY position_id
  )
  SELECT b.symbol, b.bought_at, b.eur::float8 AS eur, s.pnl::float8 AS pnl, s.closed_at,
         sig.thesis, run.review_context #>> '{news,arm}' AS arm,
         (run.review_context #>> '{news,shown}')::int AS shown
  FROM buys AS b
  LEFT JOIN sells AS s ON s.position_id = b.position_id
  LEFT JOIN LATERAL (
    SELECT g.thesis, g.run_id
    FROM public."AI_Crypto_Bot_AI_Trader_Signals" AS g
    WHERE g.kind = 'ENTRY' AND g.symbol = b.symbol
      AND g.created_at <= b.bought_at AND g.created_at > b.bought_at - interval '3 hours'
    ORDER BY g.created_at DESC, g.id DESC
    LIMIT 1
  ) AS sig ON true
  LEFT JOIN public."AI_Crypto_Bot_AI_Trader_Runs" AS run ON run.id = sig.run_id
  ORDER BY b.bought_at DESC
  LIMIT 400
`;
// The news block of the newest review that has one, so the dashboard still shows it after a runtime restart.
const AI_TRADER_LATEST_NEWS_SQL = `
  SELECT started_at, review_context -> 'news' AS news
  FROM public."AI_Crypto_Bot_AI_Trader_Runs"
  WHERE review_context -> 'news' IS NOT NULL AND pg_catalog.jsonb_typeof(review_context -> 'news') = 'object'
  ORDER BY started_at DESC, id DESC
  LIMIT 1
`;
const AI_TRADER_RUNS_SQL = `
  SELECT id, started_at, finished_at, provider, model, status, trigger, input_tokens,
         output_tokens, cost_usd, latency_ms, candidates, market_view, actions, error_code,
         next_review_minutes
  FROM public."AI_Crypto_Bot_AI_Trader_Runs"
  ORDER BY started_at DESC, id DESC
  LIMIT $1
`;
// Light query for the market phase (no actions column): the newest completed reviews with their phase.
const AI_TRADER_PHASES_SQL = `
  SELECT started_at, market_view, review_context ->> 'marketPhase' AS market_phase,
         review_context #>> '{marketSituation,downPercent}' AS down24,
         review_context #>> '{marketSituation,down4hPercent}' AS down4h,
         review_context #>> '{marketSituation,median6hPercent}' AS median6h,
         review_context #>> '{push,paused}' AS push_paused
  FROM public."AI_Crypto_Bot_AI_Trader_Runs"
  WHERE status = 'COMPLETED'
  ORDER BY started_at DESC, id DESC
  LIMIT $1
`;
const AI_TRADER_USAGE_SQL = `
  SELECT pg_catalog.count(*)::integer AS calls,
         COALESCE(pg_catalog.sum(input_tokens), 0)::bigint AS input_tokens,
         COALESCE(pg_catalog.sum(output_tokens), 0)::bigint AS output_tokens,
         COALESCE(pg_catalog.sum(cost_usd), 0)::numeric AS cost_usd
  FROM public."AI_Crypto_Bot_AI_Trader_Runs"
  WHERE started_at >= $1::timestamptz
    AND status IN ('COMPLETED', 'FAILED')
`;
const AI_TRADER_SETTINGS_SQL = `
  SELECT max_calls_per_day, scan_interval_minutes, review_interval_minutes, changed_by, created_at
  FROM public."AI_Crypto_Bot_AI_Trader_Settings"
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`;
const INSERT_AI_TRADER_SETTINGS_SQL = `
  INSERT INTO public."AI_Crypto_Bot_AI_Trader_Settings"
    (max_calls_per_day, scan_interval_minutes, review_interval_minutes, changed_by)
  VALUES ($1, $2, $3, $4)
`;
const AI_TRADER_DAILY_USAGE_SQL = `
  SELECT (started_at AT TIME ZONE 'UTC')::date::text AS day,
         pg_catalog.count(*)::integer AS calls,
         COALESCE(pg_catalog.sum(input_tokens + output_tokens), 0)::bigint AS tokens,
         COALESCE(pg_catalog.sum(cost_usd), 0)::numeric AS cost_usd
  FROM public."AI_Crypto_Bot_AI_Trader_Runs"
  WHERE started_at >= $1::timestamptz
    AND status IN ('COMPLETED', 'FAILED')
  GROUP BY 1
  ORDER BY 1 DESC
`;
const INSERT_AI_TRADER_RUN_SQL = `
  INSERT INTO public."AI_Crypto_Bot_AI_Trader_Runs"
    (started_at, finished_at, provider, model, status, trigger, input_tokens, output_tokens,
     cost_usd, latency_ms, candidates, market_view, actions, error_code, next_review_minutes,
     review_context)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16::jsonb)
  RETURNING id
`;
const INSERT_AI_TRADER_SIGNAL_SQL = `
  INSERT INTO public."AI_Crypto_Bot_AI_Trader_Signals"
    (run_id, symbol, kind, reference_price, target_pct, stop_pct, max_hold_hours, confidence,
     thesis, valid_until)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
`;
const SHADOW_EXIT_EVALUATION_SQL = `
  SELECT public."AI_Crypto_Bot_Evaluate_Shadow_Exit_Scenarios"() AS evaluation
`;

const LATEST_TRADING_MODE_SQL = `
  SELECT mode, capital_eur, reason, changed_by, created_at
  FROM public."AI_Crypto_Bot_Trading_Mode"
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`;
const INSERT_TRADING_MODE_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Trading_Mode" (mode, capital_eur, reason, changed_by)
  VALUES ($1, $2::numeric, $3, $4)
`;
const UNRESOLVED_LIVE_ORDERS_SQL = `
  SELECT pg_catalog.count(*)::integer AS unresolved
  FROM public."AI_Crypto_Bot_Live_Orders"
  WHERE resolved_at IS NULL
    AND status NOT IN ('BOOKED', 'REJECTED', 'NOT_PLACED')
`;
const LIVE_SUMMARY_SQL = `
  SELECT portfolio.id,
         portfolio.starting_balance,
         portfolio.available_balance,
         portfolio.portfolio_value,
         (SELECT pg_catalog.count(*)::integer FROM public."AI_Crypto_Bot_Positions" AS position
           WHERE position.portfolio_id = portfolio.id AND position.status = 'OPEN') AS open_positions,
         (SELECT pg_catalog.count(*)::integer FROM public."AI_Crypto_Bot_Trades" AS trade
           WHERE trade.portfolio_id = portfolio.id) AS trades
  FROM public."AI_Crypto_Bot_Portfolios" AS portfolio
  WHERE portfolio.user_id = $1::uuid
  LIMIT 1
`;
const FUND_LIVE_PORTFOLIO_SQL = `
  UPDATE public."AI_Crypto_Bot_Portfolios"
  SET starting_balance = $2::numeric,
      available_balance = $2::numeric,
      portfolio_value = $2::numeric,
      created_at = pg_catalog.now()
  WHERE id = $1::uuid
  RETURNING id
`;
const INSERT_LIVE_ORDER_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Live_Orders"
    (client_order_id, portfolio_id, symbol, side, status, requested_quote_eur, requested_amount)
  VALUES ($1::uuid, $2::uuid, $3, $4, 'SUBMITTING', $5::numeric, $6::numeric)
  ON CONFLICT (client_order_id) DO NOTHING
`;
const UPDATE_LIVE_ORDER_SQL = `
  UPDATE public."AI_Crypto_Bot_Live_Orders"
  SET status = $2,
      exchange_order_id = COALESCE($3::uuid, exchange_order_id),
      filled_amount = COALESCE($4::numeric, filled_amount),
      filled_quote_eur = COALESCE($5::numeric, filled_quote_eur),
      fee_eur = COALESCE($6::numeric, fee_eur),
      error_code = COALESCE($7, error_code),
      resolved_at = CASE WHEN $8::boolean THEN pg_catalog.now() ELSE NULL END,
      updated_at = pg_catalog.now()
  WHERE client_order_id = $1::uuid
`;
const BOOK_LIVE_ORDER_SQL = `
  UPDATE public."AI_Crypto_Bot_Live_Orders"
  SET status = 'BOOKED', trade_id = $2::uuid, resolved_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  WHERE client_order_id = $1::uuid
`;

const SYSTEM_PROFILE_SQL = `
  SELECT id
  FROM public."AI_Crypto_Bot_Profiles"
  WHERE id = $1::uuid
  LIMIT 1
`;

const SYSTEM_PORTFOLIO_SQL = `
  SELECT portfolio.id,
         portfolio.user_id,
         portfolio.starting_balance,
         portfolio.available_balance,
         portfolio.portfolio_value,
         portfolio.created_at
  FROM public."AI_Crypto_Bot_Portfolios" AS portfolio
  WHERE portfolio.user_id = $1::uuid
  ORDER BY portfolio.created_at ASC, portfolio.id ASC
  LIMIT 2
  FOR UPDATE
`;

const STATUS_SQL = `
  SELECT status_row.status,
         status_row.is_active,
         status_row.is_analyzing,
         status_row.last_run
  FROM public."AI_Crypto_Bot_Status" AS status_row
  WHERE status_row.singleton IS TRUE
  LIMIT 1
`;

const STATUS_FOR_UPDATE_SQL = `${STATUS_SQL.trimEnd()} FOR UPDATE`;

const UPDATE_STATUS_SQL = `
  UPDATE public."AI_Crypto_Bot_Status"
  SET status = $1,
      is_active = $2,
      is_analyzing = $3,
      last_run = CASE WHEN $4::boolean THEN $5::timestamptz ELSE last_run END,
      error_message = $6,
      updated_at = $5::timestamptz
  WHERE singleton IS TRUE
    AND ($1 = 'STOPPED' OR status <> 'STOPPED')
  RETURNING status
`;

const LATEST_DECISIONS_SQL = `
  SELECT latest_decision.id,
         latest_decision.symbol,
         latest_decision.decision,
         latest_decision.confidence,
         latest_decision.indicators,
         latest_decision.created_at,
         latest_decision.strategy_name,
         latest_decision.strategy_version,
         latest_decision.analysis_run_id,
         latest_decision.market_price,
         latest_decision.market_snapshot_at,
         latest_decision.market_bid,
         latest_decision.market_ask
  FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market
  CROSS JOIN (
    VALUES
      ('3.3.0-crash-rebound'::text, 0),
      ('3.4.0-deep-dip'::text, 1),
      ('3.5.1-trend-pullback'::text, 2),
      ('3.6.0-squeeze-breakout'::text, 3),
      ('4.0.0-ai-trader'::text, 4)
  ) AS strategy(strategy_version, priority)
  CROSS JOIN LATERAL (
    SELECT decision.id,
           decision.symbol,
           decision.decision,
           decision.confidence,
           decision.indicators,
           decision.created_at,
           decision.strategy_name,
           decision.strategy_version,
           decision.analysis_run_id,
           decision.market_price,
           decision.market_snapshot_at,
           decision.market_bid,
           decision.market_ask
    FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
    WHERE decision.symbol = watched_market.symbol
      AND decision.strategy_version = strategy.strategy_version
    ORDER BY decision.created_at DESC, decision.id DESC
    LIMIT 1
  ) AS latest_decision
  WHERE watched_market.enabled IS TRUE
  ORDER BY strategy.priority ASC,
           CASE latest_decision.decision WHEN 'SELL' THEN 0 WHEN 'BUY' THEN 1 ELSE 2 END,
           CASE
             WHEN latest_decision.strategy_version IN ('3.3.0-crash-rebound', '3.4.0-deep-dip',
                                                  '3.5.1-trend-pullback',
                                                  '3.6.0-squeeze-breakout',
                                                  '4.0.0-ai-trader')
               AND latest_decision.decision = 'BUY'
             THEN (latest_decision.indicators->>'rank')::integer
           END ASC NULLS LAST,
           watched_market.symbol ASC
  LIMIT $1
`;

const OPEN_POSITIONS_SQL = `
  SELECT position.id,
         position.symbol,
         position.amount,
         position.entry_price,
         pg_catalog.round(position.entry_price * position.amount, 12) AS entry_cost_basis,
         position.current_price,
         position.unrealized_pnl,
         position.high_water_price,
         position.trailing_stop_price,
         position.strategy_version,
         position.last_exit_checked_at,
         position.created_at
  FROM public."AI_Crypto_Bot_Positions" AS position
  WHERE position.portfolio_id = $1
    AND position.status = 'OPEN'
  ORDER BY position.created_at ASC, position.id ASC
  LIMIT $2
  FOR UPDATE
`;

const POSITION_EXIT_CANDLES_SQL = `
  WITH requested AS (
    SELECT entry.symbol,
           entry.last_exit_checked_at
    FROM pg_catalog.jsonb_to_recordset($1::jsonb) AS entry(
      symbol text,
      last_exit_checked_at timestamptz
    )
  ),
  minute_candles AS (
    SELECT candle.symbol,
           candle.interval,
           candle.open,
           candle.high,
           candle.low,
           candle.close,
           candle."timestamp"
    FROM requested
    CROSS JOIN LATERAL (
      SELECT stored.symbol,
             stored.interval,
             stored.open,
             stored.high,
             stored.low,
             stored.close,
             stored."timestamp"
      FROM public."AI_Crypto_Bot_Candles" AS stored
      WHERE stored.symbol = requested.symbol
        AND stored.interval = '1m'
        AND stored."timestamp" > requested.last_exit_checked_at
        AND stored."timestamp" <= $2::timestamptz - INTERVAL '1 minute'
      ORDER BY stored."timestamp" ASC
      LIMIT 1500
    ) AS candle
  )
  SELECT * FROM minute_candles
  ORDER BY symbol ASC, interval ASC, "timestamp" ASC
`;

const UPDATE_POSITION_EXIT_STATE_SQL = `
  UPDATE public."AI_Crypto_Bot_Positions"
  SET high_water_price = GREATEST(high_water_price, $2::numeric),
      trailing_stop_price = CASE
        WHEN $3::numeric IS NULL THEN trailing_stop_price
        WHEN trailing_stop_price IS NULL THEN $3::numeric
        ELSE GREATEST(trailing_stop_price, $3::numeric)
      END,
      last_exit_checked_at = GREATEST(last_exit_checked_at, $4::timestamptz)
  WHERE id = $1::uuid
    AND status = 'OPEN'
  RETURNING high_water_price, trailing_stop_price, last_exit_checked_at
`;

const OPEN_POSITION_TOTALS_SQL = `
  SELECT COALESCE(pg_catalog.sum(position.amount), 0)::numeric(28, 12) AS amount,
         COALESCE(
           pg_catalog.sum(position.entry_price * position.amount),
           0
         )::numeric(28, 12) AS entry_cost_basis
  FROM public."AI_Crypto_Bot_Positions" AS position
  WHERE position.portfolio_id = $1
    AND position.symbol = $2
    AND position.status = 'OPEN'
`;

const MARKET_DATA_SQL = `
  SELECT market_data.symbol,
         market_data.price,
         market_data.volume,
         market_data.bid,
         market_data.ask,
         market_data.captured_at
  FROM public."AI_Crypto_Bot_Market_Data" AS market_data
  WHERE market_data.symbol = ANY($1::text[])
  ORDER BY market_data.symbol ASC
  LIMIT $2
`;

const REFRESH_POSITION_PRICES_SQL = `
  UPDATE public."AI_Crypto_Bot_Positions" AS position
  SET current_price = market_data.price,
      unrealized_pnl = pg_catalog.round(
        (market_data.price - position.entry_price) * position.amount,
        12
      )
  FROM public."AI_Crypto_Bot_Market_Data" AS market_data
  WHERE position.portfolio_id = $1
    AND position.status = 'OPEN'
    AND market_data.symbol = position.symbol
    AND market_data.captured_at >= $2::timestamptz - INTERVAL '15 minutes'
    AND market_data.captured_at <= $2::timestamptz + INTERVAL '1 minute'
`;

const PORTFOLIO_VALUE_SQL = `
  SELECT portfolio.starting_balance,
         portfolio.available_balance,
         pg_catalog.round(
           portfolio.available_balance
             + COALESCE(pg_catalog.sum(position.amount * position.current_price), 0),
           12
         ) AS portfolio_value,
         pg_catalog.count(position.id)::integer AS open_positions
  FROM public."AI_Crypto_Bot_Portfolios" AS portfolio
  LEFT JOIN public."AI_Crypto_Bot_Positions" AS position
    ON position.portfolio_id = portfolio.id
   AND position.status = 'OPEN'
  WHERE portfolio.id = $1
  GROUP BY portfolio.id
`;

const UPDATE_PORTFOLIO_VALUE_SQL = `
  UPDATE public."AI_Crypto_Bot_Portfolios" AS portfolio
  SET portfolio_value = $2::numeric
  WHERE portfolio.id = $1
  RETURNING portfolio.available_balance, portfolio.portfolio_value
`;

const INSERT_SNAPSHOT_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Portfolio_Snapshots"
    (portfolio_id, portfolio_value, available_balance, open_positions)
  VALUES ($1, $2::numeric, $3::numeric, $4::integer)
`;

// The peak follows realized profit only (operator decision 2026-12-28): starting capital plus the
// highest cumulative realized result of the trades. A gain that exists only in open positions never
// raises it; the portfolio value compared with it does include open positions. After a manual reset
// (peak_reset_at) the peak starts again at the realized value of that moment.
const DRAWDOWN_SNAPSHOT_SQL = `
  WITH portfolio AS (
    SELECT created_at, peak_reset_at
    FROM public."AI_Crypto_Bot_Portfolios"
    WHERE id = $1
  ),
  realized AS (
    SELECT trade.created_at,
           pg_catalog.sum(COALESCE(trade.realized_pnl, 0)) OVER (ORDER BY trade.created_at)
             AS cumulative
    FROM public."AI_Crypto_Bot_Trades" AS trade
    CROSS JOIN portfolio
    WHERE trade.portfolio_id = $1
      AND trade.created_at >= portfolio.created_at
  ),
  baseline AS (
    SELECT portfolio.peak_reset_at,
           CASE WHEN portfolio.peak_reset_at IS NULL THEN 0
                ELSE COALESCE((
                  SELECT realized.cumulative FROM realized
                  WHERE realized.created_at <= portfolio.peak_reset_at
                  ORDER BY realized.created_at DESC
                  LIMIT 1
                ), 0)
           END AS result
    FROM portfolio
  )
  SELECT $2::numeric + GREATEST(baseline.result, COALESCE((
           SELECT MAX(realized.cumulative) FROM realized
           WHERE baseline.peak_reset_at IS NULL OR realized.created_at > baseline.peak_reset_at
         ), baseline.result)) AS peak_value,
         COALESCE((
           SELECT previous.portfolio_value
           FROM public."AI_Crypto_Bot_Portfolio_Snapshots" AS previous
           WHERE previous.portfolio_id = $1
             AND previous.captured_at < $3::timestamptz
           ORDER BY previous.captured_at DESC, previous.snapshot_order DESC
           LIMIT 1
         ), $2::numeric) AS daily_start_value
  FROM baseline
`;

const LATEST_EMERGENCY_SQL = `
  SELECT emergency.status
  FROM public."AI_Crypto_Bot_Emergency_State" AS emergency
  ORDER BY emergency.created_at DESC, emergency.id DESC
  LIMIT 1
`;

const INSERT_EMERGENCY_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Emergency_State" (status, reason)
  VALUES ('EMERGENCY_STOP', $1)
  RETURNING id
`;

const INSERT_EMERGENCY_STATE_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Emergency_State" (status, reason)
  VALUES ($1, $2)
  RETURNING id
`;

const EXISTING_TRADE_KEYS_SQL = `
  SELECT trade.id, trade.idempotency_key
  FROM public."AI_Crypto_Bot_Trades" AS trade
  WHERE trade.idempotency_key = ANY($1::uuid[])
`;

const COOLDOWN_SQL = `
  SELECT trade.symbol,
         MAX(trade.created_at) AS latest_trade_at,
         MAX(trade.created_at) FILTER (
           WHERE trade.side = 'SELL'
             AND trade.realized_pnl < 0
         ) AS latest_loss_exit_at
  FROM public."AI_Crypto_Bot_Trades" AS trade
  WHERE trade.portfolio_id = $1
    AND trade.symbol = ANY($2::text[])
  GROUP BY trade.symbol
  ORDER BY trade.symbol ASC
`;

const BUY_QUOTE_SQL = `
  WITH inputs AS (
    SELECT $1::numeric AS market_price,
           $2::numeric AS available_balance,
           $3::numeric AS max_notional_limit,
           $4::numeric AS fee_rate,
           $5::numeric AS slippage_rate
  ),
  sizing AS (
    SELECT inputs.market_price,
           inputs.available_balance,
           inputs.fee_rate,
           pg_catalog.round(
             inputs.market_price * (1 + inputs.slippage_rate),
             12
           ) AS execution_price,
           LEAST(
             inputs.max_notional_limit,
             inputs.available_balance / (1 + inputs.fee_rate)
           ) AS max_notional
    FROM inputs
  ),
  quantity AS (
    SELECT sizing.*,
           pg_catalog.trunc(sizing.max_notional / sizing.execution_price, 12) AS amount
    FROM sizing
  ),
  costs AS (
    SELECT quantity.*,
           pg_catalog.round(quantity.amount * quantity.execution_price, 12) AS notional
    FROM quantity
  ),
  fees AS (
    SELECT costs.*,
           pg_catalog.round(costs.notional * costs.fee_rate, 12) AS fee
    FROM costs
  )
  SELECT execution_price,
         amount,
         notional,
         fee,
         pg_catalog.round((execution_price - market_price) * amount, 12) AS slippage,
         notional + fee AS cash_required,
         CASE WHEN amount > 0
           THEN pg_catalog.round((notional + fee) / amount, 12)
           ELSE 0
         END AS entry_price,
         pg_catalog.round(
           (market_price * amount) - (notional + fee),
           12
         ) AS unrealized_pnl,
         (notional + fee) <= available_balance AS affordable
  FROM fees
`;

const INSERT_TRADE_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Trades"
    (portfolio_id, ai_decision_id, idempotency_key, symbol, side, price,
     quantity, fees, slippage, realized_pnl, execution_reason, position_id,
     strategy_version)
  VALUES ($1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::numeric,
          $7::numeric, $8::numeric, $9::numeric, $10::numeric, $11::text,
          $12::uuid, $13::text)
  RETURNING id
`;

const INSERT_PAPER_EXECUTION_AUDIT_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Paper_Execution_Audit"
    (evaluation_run_id, portfolio_id, decision_id, symbol, action, confidence,
     decision_at, evaluated_at, outcome, reason_code, trade_id, analysis_run_id,
     market_price, market_snapshot_at, market_bid, market_ask, strategy_version)
  SELECT $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::numeric,
         $7::timestamptz, $8::timestamptz, $9::text, $10::text, $11::uuid,
         $12::uuid, $13::numeric, $14::timestamptz, $15::numeric, $16::numeric,
         $17::text
  WHERE $9::text = 'EXECUTED'
     OR NOT EXISTS (
       SELECT 1 FROM public."AI_Crypto_Bot_Paper_Execution_Audit" existing
        WHERE existing.portfolio_id = $2::uuid
          AND existing.decision_id = $3::uuid
          AND existing.outcome = $9::text
          AND existing.reason_code = $10::text)
  ON CONFLICT (evaluation_run_id, portfolio_id, decision_id) DO NOTHING
`;

const INSERT_PAPER_EXIT_EVALUATION_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Paper_Exit_Evaluations"
    (evaluation_run_id, analysis_run_id, portfolio_id, position_id, symbol,
     strategy_version, evaluated_at, outcome, reason_code, trigger_source,
     trigger_candle_at, market_price, market_snapshot_at, market_bid, market_ask,
     exit_price, exit_assessment, trade_id)
  VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::text,
          $7::timestamptz, $8::text, $9::text, $10::text, $11::timestamptz,
          $12::numeric, $13::timestamptz, $14::numeric, $15::numeric,
          $16::numeric, $17::jsonb, $18::uuid)
`;

const INSERT_POSITION_SQL = `
  INSERT INTO public."AI_Crypto_Bot_Positions"
    (portfolio_id, symbol, amount, entry_price, current_price, unrealized_pnl,
     high_water_price, strategy_version)
  VALUES ($1::uuid, $2::text, $3::numeric, $4::numeric, $5::numeric, $6::numeric,
          $5::numeric, $7::text)
  RETURNING id
`;

const UPDATE_PORTFOLIO_AFTER_TRADE_SQL = `
  WITH open_position_value AS (
    SELECT pg_catalog.round(
             COALESCE(pg_catalog.sum(position.amount * position.current_price), 0),
             12
           ) AS market_value,
           pg_catalog.count(*)::integer AS open_positions
    FROM public."AI_Crypto_Bot_Positions" AS position
    WHERE position.portfolio_id = $1
      AND position.status = 'OPEN'
  )
  UPDATE public."AI_Crypto_Bot_Portfolios" AS portfolio
  SET available_balance = portfolio.available_balance + $2::numeric,
      portfolio_value = pg_catalog.round(
        portfolio.available_balance + $2::numeric + open_position_value.market_value,
        12
      )
  FROM open_position_value
  WHERE portfolio.id = $1
  RETURNING portfolio.available_balance,
            portfolio.portfolio_value,
            open_position_value.open_positions
`;

const SELL_QUOTE_SQL = `
  WITH inputs AS (
    SELECT $1::numeric AS market_price,
           $2::numeric AS amount,
           $3::numeric AS entry_cost_basis
  ),
  execution AS (
    SELECT inputs.*,
           pg_catalog.round(inputs.market_price * 0.999, 12) AS execution_price
    FROM inputs
  ),
  proceeds AS (
    SELECT execution.*,
           pg_catalog.round(execution.execution_price * execution.amount, 12)
             AS gross_proceeds
    FROM execution
  ),
  fees AS (
    SELECT proceeds.*,
           pg_catalog.round(proceeds.gross_proceeds * 0.0025, 12) AS fee
    FROM proceeds
  )
  SELECT execution_price,
         amount,
         fee,
         pg_catalog.round((market_price - execution_price) * amount, 12) AS slippage,
         gross_proceeds - fee AS net_proceeds,
         pg_catalog.round(gross_proceeds - fee - entry_cost_basis, 12) AS realized_pnl
  FROM fees
`;

const CLOSE_POSITION_BY_ID_SQL = `
  UPDATE public."AI_Crypto_Bot_Positions"
  SET status = 'CLOSED',
      current_price = $3::numeric,
      unrealized_pnl = 0
  WHERE portfolio_id = $1::uuid
    AND id = $2::uuid
    AND status = 'OPEN'
  RETURNING id
`;

export class PaperTradingRepositoryError extends Error {
  constructor(message, code = "PAPER_TRADING_DATABASE_FAILED", cause) {
    super(message, { cause });
    this.name = "PaperTradingRepositoryError";
    this.code = code;
    this.component = "paper-trading-repository";
  }
}

export class PaperTradingRepositoryQueryError extends Error {
  constructor(cause, context) {
    super("A paper-trading database statement failed.", { cause });
    this.name = "PaperTradingRepositoryQueryError";
    this.code = typeof cause?.code === "string"
      ? cause.code
      : "PAPER_TRADING_DATABASE_FAILED";
    this.component = "paper-trading-repository";
    this.paperTradingContext = Object.freeze(context);
  }
}

export class PaperTradingRepository {
  constructor(pool, { logger = console } = {}) {
    if (!pool || typeof pool.connect !== "function") {
      throw new TypeError("A PostgreSQL pool is required.");
    }
    this.pool = pool;
    this.logger = logger;
  }

  withTransaction(operation) {
    return withWriteTransaction(
      this.pool,
      (client) => operation(createPaperTradingQueryClient(client)),
      { logger: this.logger }
    );
  }

  evaluateShadowExitScenarios() {
    return this.withTransaction(async (client) => {
      const result = await client.query(SHADOW_EXIT_EVALUATION_SQL);
      if (result.rows.length !== 1) {
        throw new PaperTradingRepositoryError(
          "The shadow-exit evaluator returned an invalid result.",
          "SHADOW_EXIT_RESULT_INVALID"
        );
      }
      return validateShadowExitEvaluation(result.rows[0].evaluation);
    });
  }

  async tryAcquireRunLock(client) {
    const result = await client.query(
      "SELECT pg_catalog.pg_try_advisory_xact_lock($1::bigint) AS locked",
      [PAPER_TRADING_RUN_LOCK_ID]
    );
    return result.rows[0]?.locked === true;
  }

  async getAgentStatus(client, { forUpdate = false } = {}) {
    const result = await client.query(forUpdate ? STATUS_FOR_UPDATE_SQL : STATUS_SQL);
    return result.rows[0] ? validateStatusRow(result.rows[0]) : null;
  }

  // The portfolio of the active trading mode: the paper system profile, or the separate live profile.
  async getSystemPortfolio(client, mode = "PAPER") {
    const profileId = profileIdForMode(mode);
    const profileResult = await client.query(SYSTEM_PROFILE_SQL, [profileId]);
    if (profileResult.rows.length === 0) {
      return Object.freeze({ status: "PROFILE_MISSING" });
    }

    const portfolioResult = await client.query(SYSTEM_PORTFOLIO_SQL, [profileId]);
    if (portfolioResult.rows.length === 0) {
      return Object.freeze({ status: "PORTFOLIO_MISSING" });
    }
    if (portfolioResult.rows.length !== 1) {
      throw new PaperTradingRepositoryError(
        "The system profile must have exactly one paper portfolio.",
        "PAPER_TRADING_SYSTEM_PORTFOLIO_INVALID"
      );
    }

    const portfolio = portfolioResult.rows[0];
    if (portfolio.user_id !== profileId) {
      throw new PaperTradingRepositoryError(
        "The paper portfolio does not belong to the system profile.",
        "PAPER_TRADING_SYSTEM_PORTFOLIO_INVALID"
      );
    }
    requireUuid(portfolio.id, "portfolio id");
    requireNumeric(portfolio.starting_balance, "starting balance");
    requireNumeric(portfolio.available_balance, "available balance");
    requireNumeric(portfolio.portfolio_value, "portfolio value");
    return Object.freeze({
      status: "READY",
      portfolio: Object.freeze(portfolio)
    });
  }

  async writeAgentStatus(client, {
    status,
    isActive,
    isAnalyzing,
    lastRunAt,
    errorMessage = null,
    updatedAt
  }) {
    if (!STATUS_VALUES.has(status)
      || typeof isActive !== "boolean"
      || typeof isAnalyzing !== "boolean"
      || typeof errorMessage !== "string" && errorMessage !== null) {
      throw new TypeError("A valid runtime status update is required.");
    }
    if (lastRunAt !== null) {
      requireTimestamp(lastRunAt, "runtime last-run timestamp");
    }
    requireTimestamp(updatedAt, "runtime update timestamp");
    const result = await client.query(UPDATE_STATUS_SQL, [
      status,
      isActive,
      isAnalyzing,
      lastRunAt !== null,
      updatedAt,
      errorMessage
    ]);
    return result.rows[0]?.status || null;
  }

  async listLatestDecisions(client) {
    const result = await client.query(LATEST_DECISIONS_SQL, [
      MAX_PAPER_STRATEGY_DECISIONS + 1
    ]);
    if (result.rows.length > MAX_PAPER_STRATEGY_DECISIONS) {
      throw new PaperTradingRepositoryError(
        "The enabled strategy-decision count exceeds the bounded paper trading limit.",
        "PAPER_TRADING_MARKET_LIMIT_EXCEEDED"
      );
    }
    for (const decision of result.rows) {
      requireUuid(decision.id, "decision id");
      requireSymbol(decision.symbol);
      if (!["BUY", "SELL", "HOLD", "WAIT"].includes(decision.decision)) {
        throw new PaperTradingRepositoryError(
          "An AI decision has an unsupported value.",
          "PAPER_TRADING_DECISION_INVALID"
        );
      }
      requireNumeric(decision.confidence, "decision confidence");
      if (Number(decision.confidence) < 0 || Number(decision.confidence) > 100) {
        throw new PaperTradingRepositoryError(
          "An AI decision has an unsupported confidence value.",
          "PAPER_TRADING_DECISION_INVALID"
        );
      }
      if (!DECISION_STRATEGY_VERSIONS.has(decision.strategy_version)
        || typeof decision.strategy_name !== "string" || decision.strategy_name.trim() === "") {
        throw new PaperTradingRepositoryError(
          "An AI decision has an unsupported paper strategy version.",
          "PAPER_TRADING_DECISION_INVALID"
        );
      }
      requireTimestamp(decision.created_at, "decision timestamp");
      if (decision.analysis_run_id !== null && decision.analysis_run_id !== undefined) {
        requireUuid(decision.analysis_run_id, "analysis run id");
      }
      validateOptionalMarketContext(decision, "decision market");
    }
    return result.rows;
  }

  async recordPaperExecutionAttempt(client, {
    evaluationRunId,
    portfolioId,
    decisionId,
    symbol,
    action,
    confidence,
    decisionAt,
    evaluatedAt,
    outcome,
    reasonCode,
    strategyVersion,
    tradeId = null,
    analysisRunId = null,
    marketPrice = null,
    marketSnapshotAt = null,
    marketBid = null,
    marketAsk = null
  }) {
    if (!PAPER_EXECUTION_OUTCOMES.has(outcome)
      || !PAPER_EXECUTION_REASONS.has(reasonCode)
      || !["BUY", "SELL"].includes(action)
      || typeof strategyVersion !== "string"
      || !DECISION_STRATEGY_VERSIONS.has(strategyVersion)
      || (outcome === "EXECUTED" && tradeId === null)
      || (outcome === "SKIPPED" && tradeId !== null)) {
      throw new TypeError("The paper execution audit record is invalid.");
    }
    validateOptionalMarketContext({
      market_price: marketPrice,
      market_snapshot_at: marketSnapshotAt,
      market_bid: marketBid,
      market_ask: marketAsk
    }, "execution market");
    const result = await client.query(INSERT_PAPER_EXECUTION_AUDIT_SQL, [
      requireUuid(evaluationRunId, "evaluation run id"),
      requireUuid(portfolioId, "portfolio id"),
      requireUuid(decisionId, "decision id"),
      requireSymbol(symbol),
      action,
      confidence === null ? null : requireNumeric(confidence, "decision confidence"),
      requireTimestamp(decisionAt, "decision timestamp"),
      requireTimestamp(evaluatedAt, "evaluation timestamp"),
      outcome,
      reasonCode,
      tradeId === null ? null : requireUuid(tradeId, "paper trade id"),
      analysisRunId === null ? null : requireUuid(analysisRunId, "analysis run id"),
      optionalNumeric(marketPrice, "execution market price"),
      optionalTimestamp(marketSnapshotAt, "execution market snapshot timestamp"),
      optionalNumeric(marketBid, "execution market bid"),
      optionalNumeric(marketAsk, "execution market ask"),
      strategyVersion
    ]);
    return result.rowCount === 1;
  }

  async recordPaperExitEvaluation(client, {
    evaluationRunId,
    analysisRunId = null,
    portfolioId,
    positionId,
    symbol,
    strategyVersion,
    evaluatedAt,
    outcome,
    reasonCode,
    triggerSource = null,
    triggerCandleAt = null,
    marketPrice = null,
    marketSnapshotAt = null,
    marketBid = null,
    marketAsk = null,
    exitPrice = null,
    assessment,
    tradeId = null
  }) {
    if (!["NO_ACTION", "EXECUTED", "SKIPPED"].includes(outcome)
      || typeof reasonCode !== "string" || !/^[A-Z0-9_]{1,64}$/.test(reasonCode)
      || typeof strategyVersion !== "string" || strategyVersion.trim() === ""
      || (triggerSource !== null
        && (typeof triggerSource !== "string" || !/^[A-Z0-9_]{1,64}$/.test(triggerSource)))
      || !assessment || typeof assessment !== "object" || Array.isArray(assessment)
      || (outcome === "EXECUTED" && tradeId === null)
      || (outcome !== "EXECUTED" && tradeId !== null)) {
      throw new TypeError("The paper position-exit evaluation record is invalid.");
    }
    validateOptionalMarketContext({
      market_price: marketPrice,
      market_snapshot_at: marketSnapshotAt,
      market_bid: marketBid,
      market_ask: marketAsk
    }, "exit evaluation market");
    const result = await client.query(INSERT_PAPER_EXIT_EVALUATION_SQL, [
      requireUuid(evaluationRunId, "evaluation run id"),
      analysisRunId === null ? null : requireUuid(analysisRunId, "analysis run id"),
      requireUuid(portfolioId, "portfolio id"),
      requireUuid(positionId, "position id"),
      requireSymbol(symbol),
      strategyVersion,
      requireTimestamp(evaluatedAt, "exit evaluation timestamp"),
      outcome,
      reasonCode,
      triggerSource,
      triggerCandleAt === null
        ? null
        : requireTimestamp(triggerCandleAt, "exit trigger candle timestamp"),
      optionalNumeric(marketPrice, "exit evaluation market price"),
      optionalTimestamp(marketSnapshotAt, "exit evaluation snapshot timestamp"),
      optionalNumeric(marketBid, "exit evaluation market bid"),
      optionalNumeric(marketAsk, "exit evaluation market ask"),
      exitPrice === null ? null : requireNumeric(exitPrice, "exit evaluation price"),
      JSON.stringify(assessment),
      tradeId === null ? null : requireUuid(tradeId, "paper trade id")
    ]);
    return result.rowCount === 1;
  }

  async listOpenPositions(client, portfolioId) {
    requireUuid(portfolioId, "portfolio id");
    const result = await client.query(OPEN_POSITIONS_SQL, [
      portfolioId,
      MAX_PAPER_TRADING_POSITIONS + 1
    ]);
    if (result.rows.length > MAX_PAPER_TRADING_POSITIONS) {
      throw new PaperTradingRepositoryError(
        "The open-position count exceeds the bounded paper trading limit.",
        "PAPER_TRADING_POSITION_LIMIT_EXCEEDED"
      );
    }
    for (const position of result.rows) {
      requireUuid(position.id, "position id");
      requireSymbol(position.symbol);
      requireNumeric(position.amount, "position amount");
      requireNumeric(position.entry_price, "position entry price");
      requireNumeric(position.entry_cost_basis, "position cost basis");
      requireNumeric(position.current_price, "position current price");
      requireNumeric(position.unrealized_pnl, "position unrealized P&L");
      requireNumeric(position.high_water_price, "position high-water price");
      if (!POSITION_STRATEGY_VERSIONS.has(position.strategy_version)) {
        throw new PaperTradingRepositoryError(
          "An open paper position has an unsupported strategy version.",
          "PAPER_TRADING_POSITION_INVALID"
        );
      }
      requireTimestamp(position.last_exit_checked_at, "position exit-check timestamp");
      if (position.trailing_stop_price !== null) {
        requireNumeric(position.trailing_stop_price, "position trailing stop price");
      }
    }
    return result.rows;
  }

  async listPositionExitCandles(client, positions, now) {
    if (!Array.isArray(positions) || positions.length > MAX_PAPER_TRADING_POSITIONS
      || positions.some((position) => !position || !SYMBOL_PATTERN.test(position.symbol))) {
      throw new TypeError("A bounded open-position set is required for exit-candle reads.");
    }
    requireTimestamp(now, "position-exit evaluation timestamp");
    if (positions.length === 0) {
      return [];
    }
    const requested = positions.map((position) => ({
      symbol: requireSymbol(position.symbol),
      last_exit_checked_at: requireTimestamp(
        position.last_exit_checked_at,
        "position exit-check timestamp"
      )
    }));
    const result = await client.query(POSITION_EXIT_CANDLES_SQL, [
      JSON.stringify(requested),
      now
    ]);
    if (result.rows.length > positions.length * 1500) {
      throw new PaperTradingRepositoryError(
        "The position-exit candle query exceeded its bounded result.",
        "PAPER_TRADING_EXIT_CANDLES_INVALID"
      );
    }
    for (const candle of result.rows) {
      requireSymbol(candle.symbol);
      if (candle.interval !== "1m") {
        throw new PaperTradingRepositoryError(
          "The position-exit candle query returned an unsupported interval.",
          "PAPER_TRADING_EXIT_CANDLES_INVALID"
        );
      }
      requireNumeric(candle.open, "exit candle open");
      requireNumeric(candle.high, "exit candle high");
      requireNumeric(candle.low, "exit candle low");
      requireNumeric(candle.close, "exit candle close");
      requireTimestamp(candle.timestamp, "exit candle timestamp");
      if (Number(candle.low) <= 0 || Number(candle.open) <= 0
        || Number(candle.high) < Math.max(Number(candle.open), Number(candle.close), Number(candle.low))
        || Number(candle.close) < Number(candle.low)
        || Number(candle.close) > Number(candle.high)) {
        throw new PaperTradingRepositoryError(
          "The trailing-exit candle query returned invalid OHLC values.",
          "PAPER_TRADING_EXIT_CANDLES_INVALID"
        );
      }
    }
    return result.rows;
  }

  async updatePositionExitState(client, {
    positionId,
    highWaterPrice,
    trailingStopPrice,
    lastExitCheckedAt
  }) {
    const result = await client.query(UPDATE_POSITION_EXIT_STATE_SQL, [
      requireUuid(positionId, "position id"),
      requirePositiveNumeric(highWaterPrice, "position high-water price"),
      trailingStopPrice === null
        ? null
        : requirePositiveNumeric(trailingStopPrice, "position trailing stop price"),
      requireTimestamp(lastExitCheckedAt, "position exit-check timestamp")
    ]);
    const row = result.rows[0];
    if (!row) {
      throw new PaperTradingRepositoryError(
        "The open paper position changed before its exit state could be updated.",
        "PAPER_TRADING_POSITION_CHANGED"
      );
    }
    return Object.freeze({
      highWaterPrice: requireNumeric(row.high_water_price, "position high-water price"),
      trailingStopPrice: row.trailing_stop_price === null
        ? null
        : requireNumeric(row.trailing_stop_price, "position trailing stop price"),
      lastExitCheckedAt: requireTimestamp(
        row.last_exit_checked_at,
        "position exit-check timestamp"
      )
    });
  }

  async getOpenPositionTotals(client, portfolioId, symbol) {
    requireUuid(portfolioId, "portfolio id");
    requireSymbol(symbol);
    const result = await client.query(OPEN_POSITION_TOTALS_SQL, [
      portfolioId,
      symbol
    ]);
    const row = result.rows[0];
    if (!row) {
      throw new PaperTradingRepositoryError(
        "The open paper positions could not be totaled.",
        "PAPER_TRADING_POSITION_READ_FAILED"
      );
    }
    return Object.freeze({
      amount: requireNumeric(row.amount, "position amount"),
      entryCostBasis: requireNumeric(row.entry_cost_basis, "position cost basis")
    });
  }

  async listMarketData(client, symbols) {
    validateSymbols(symbols);
    if (symbols.length === 0) {
      return [];
    }
    const result = await client.query(MARKET_DATA_SQL, [
      symbols,
      Math.min(MAX_PAPER_TRADING_MARKETS + 1, symbols.length + 1)
    ]);
    if (result.rows.length > symbols.length) {
      throw new PaperTradingRepositoryError(
        "The market-data query returned an unbounded or duplicate result.",
        "PAPER_TRADING_MARKET_DATA_INVALID"
      );
    }
    for (const market of result.rows) {
      requireSymbol(market.symbol);
      requireNumeric(market.price, "market price");
      requireTimestamp(market.captured_at, "market-data timestamp");
    }
    return result.rows;
  }

  async refreshOpenPositionPrices(client, portfolioId, now) {
    requireUuid(portfolioId, "portfolio id");
    await client.query(REFRESH_POSITION_PRICES_SQL, [portfolioId, now]);
  }

  async refreshPortfolioState(client, portfolioId, now) {
    const values = await client.query(PORTFOLIO_VALUE_SQL, [portfolioId]);
    const row = values.rows[0];
    if (!row) {
      throw new PaperTradingRepositoryError(
        "A portfolio disappeared while it was being refreshed.",
        "PAPER_TRADING_PORTFOLIO_NOT_FOUND"
      );
    }
    const portfolioValue = requireNumeric(row.portfolio_value, "portfolio value");
    const startingBalance = requireNumeric(row.starting_balance, "starting balance");
    const availableBalance = requireNumeric(row.available_balance, "available balance");
    const openPositions = requireCount(row.open_positions, "open position count");
    await client.query(UPDATE_PORTFOLIO_VALUE_SQL, [portfolioId, portfolioValue]);
    await client.query(INSERT_SNAPSHOT_SQL, [
      portfolioId,
      portfolioValue,
      availableBalance,
      openPositions
    ]);

    const dayStart = utcDayStart(now);
    const drawdown = await client.query(DRAWDOWN_SNAPSHOT_SQL, [
      portfolioId,
      startingBalance,
      dayStart
    ]);
    const peakValue = requireNumeric(drawdown.rows[0]?.peak_value, "peak portfolio value");
    const dailyStartValue = requireNumeric(
      drawdown.rows[0]?.daily_start_value,
      "daily starting portfolio value"
    );
    return Object.freeze({
      startingBalance,
      availableBalance,
      portfolioValue,
      openPositions,
      peakValue,
      dailyStartValue
    });
  }

  async getLatestEmergencyStatus(client) {
    const result = await client.query(LATEST_EMERGENCY_SQL);
    const status = result.rows[0]?.status || "NORMAL";
    if (!EMERGENCY_VALUES.has(status)) {
      throw new PaperTradingRepositoryError(
        "The emergency state contains an unsupported value.",
        "PAPER_TRADING_EMERGENCY_STATE_INVALID"
      );
    }
    return status;
  }

  async setEmergencyStop(client, reason) {
    const result = await client.query(INSERT_EMERGENCY_SQL, [reason]);
    if (result.rowCount !== 1) {
      throw new PaperTradingRepositoryError(
        "The emergency stop state could not be persisted.",
        "PAPER_TRADING_EMERGENCY_STATE_WRITE_FAILED"
      );
    }
  }

  async listExistingTradeKeys(client, keys) {
    validateUuidList(keys);
    if (keys.length === 0) {
      return new Map();
    }
    const result = await client.query(EXISTING_TRADE_KEYS_SQL, [keys]);
    return new Map(result.rows.map(({ id, idempotency_key }) => [
      requireUuid(idempotency_key, "trade idempotency key"),
      requireUuid(id, "paper trade id")
    ]));
  }

  async listCooldowns(client, portfolioId, symbols) {
    requireUuid(portfolioId, "portfolio id");
    validateSymbols(symbols);
    if (symbols.length === 0) {
      return { all: new Map(), lossExit: new Map() };
    }
    const result = await client.query(COOLDOWN_SQL, [portfolioId, symbols]);
    const all = new Map();
    const lossExit = new Map();
    for (const row of result.rows) {
      const symbol = requireSymbol(row.symbol);
      all.set(symbol, requireTimestamp(row.latest_trade_at, "trade timestamp"));
      if (row.latest_loss_exit_at !== null && row.latest_loss_exit_at !== undefined) {
        lossExit.set(
          symbol,
          requireTimestamp(row.latest_loss_exit_at, "loss exit timestamp")
        );
      }
    }
    return { all, lossExit };
  }

  async quoteBuy(client, {
    marketPrice,
    availableBalance,
    maxNotional,
    feeRate = 0.0025,
    slippageRate = 0.001
  }) {
    const result = await client.query(BUY_QUOTE_SQL, [
      requireNumeric(marketPrice, "market price"),
      requireNumeric(availableBalance, "available balance"),
      requireNumeric(maxNotional, "maximum position notional"),
      requireNumeric(feeRate, "paper trading fee rate"),
      requireNumeric(slippageRate, "paper trading slippage rate")
    ]);
    return validateQuote(result.rows[0], [
      "execution_price",
      "amount",
      "notional",
      "fee",
      "slippage",
      "cash_required",
      "entry_price",
      "unrealized_pnl"
    ]);
  }

  async quoteSell(client, { marketPrice, amount, entryCostBasis }) {
    const result = await client.query(SELL_QUOTE_SQL, [
      requireNumeric(marketPrice, "market price"),
      requireNumeric(amount, "position amount"),
      requireNumeric(entryCostBasis, "position cost basis")
    ]);
    return validateQuote(result.rows[0], [
      "execution_price",
      "amount",
      "fee",
      "slippage",
      "net_proceeds",
      "realized_pnl"
    ]);
  }

  async insertBuy(client, {
    portfolioId,
    decisionId,
    idempotencyKey,
    symbol,
    strategyVersion,
    quote,
    marketPrice
  }) {
    const position = await client.query(INSERT_POSITION_SQL, [
      portfolioId,
      symbol,
      quote.amount,
      quote.entry_price,
      marketPrice,
      quote.unrealized_pnl,
      strategyVersion
    ]);
    if (position.rowCount !== 1) {
      throw new PaperTradingRepositoryError(
        "The paper position could not be persisted.",
        "PAPER_TRADING_POSITION_WRITE_FAILED"
      );
    }
    const positionId = requireUuid(position.rows[0]?.id, "paper position id");
    const tradeId = await this.insertTrade(client, {
      portfolioId,
      decisionId,
      idempotencyKey,
      symbol,
      side: "BUY",
      price: quote.execution_price,
      quantity: quote.amount,
      fees: quote.fee,
      slippage: quote.slippage,
      realizedPnl: "0",
      positionId,
      strategyVersion
    });
    const state = await this.updatePortfolioAfterTrade(
      client,
      portfolioId,
      `-${quote.cash_required}`
    );
    await this.insertSnapshot(client, portfolioId, state);
    return Object.freeze({ ...state, tradeId, positionId });
  }

  async insertSell(client, {
    portfolioId,
    decisionId,
    idempotencyKey,
    symbol,
    marketPrice,
    quote,
    positionId,
    strategyVersion,
    executionReason = "AI_DECISION"
  }) {
    const closed = await client.query(CLOSE_POSITION_BY_ID_SQL, [
      portfolioId,
      requireUuid(positionId, "position id"),
      marketPrice
    ]);
    if (closed.rowCount === 0) {
      throw new PaperTradingRepositoryError(
        "The open paper position changed before its exit could be recorded.",
        "PAPER_TRADING_POSITION_CHANGED"
      );
    }
    const tradeId = await this.insertTrade(client, {
      portfolioId,
      decisionId,
      idempotencyKey,
      symbol,
      side: "SELL",
      price: quote.execution_price,
      quantity: quote.amount,
      fees: quote.fee,
      slippage: quote.slippage,
      realizedPnl: quote.realized_pnl,
      positionId,
      strategyVersion,
      executionReason
    });
    const state = await this.updatePortfolioAfterTrade(
      client,
      portfolioId,
      quote.net_proceeds
    );
    await this.insertSnapshot(client, portfolioId, state);
    return Object.freeze({ ...state, tradeId });
  }

  async insertTrade(client, {
    portfolioId,
    decisionId,
    idempotencyKey,
    symbol,
    side,
    price,
    quantity,
    fees,
    slippage,
    realizedPnl,
    positionId,
    strategyVersion,
    executionReason = "AI_DECISION"
  }) {
    if (!["AI_DECISION", "MAX_POSITION_LOSS_EXIT", "MANUAL_SELL"].includes(executionReason)
      || (["MAX_POSITION_LOSS_EXIT", "MANUAL_SELL"].includes(executionReason)
        && (side !== "SELL" || decisionId !== null))
      || (executionReason === "AI_DECISION" && decisionId === null)
      || !TRADE_STRATEGY_VERSIONS.has(strategyVersion)) {
      throw new TypeError("The paper trade source and decision reference are inconsistent.");
    }
    const result = await client.query(INSERT_TRADE_SQL, [
      requireUuid(portfolioId, "portfolio id"),
      decisionId === null ? null : requireUuid(decisionId, "decision id"),
      requireUuid(idempotencyKey, "trade idempotency key"),
      requireSymbol(symbol),
      side,
      price,
      quantity,
      fees,
      slippage,
      realizedPnl,
      executionReason,
      requireUuid(positionId, "paper position id"),
      strategyVersion
    ]);
    if (result.rowCount !== 1) {
      throw new PaperTradingRepositoryError(
        "The paper trade could not be persisted.",
        "PAPER_TRADING_TRADE_WRITE_FAILED"
      );
    }
    return requireUuid(result.rows[0]?.id, "paper trade id");
  }

  async updatePortfolioAfterTrade(client, portfolioId, cashDelta) {
    const result = await client.query(UPDATE_PORTFOLIO_AFTER_TRADE_SQL, [
      portfolioId,
      cashDelta
    ]);
    const row = result.rows[0];
    if (!row) {
      throw new PaperTradingRepositoryError(
        "The paper portfolio could not be updated after a trade.",
        "PAPER_TRADING_PORTFOLIO_WRITE_FAILED"
      );
    }
    return Object.freeze({
      availableBalance: requireNumeric(row.available_balance, "available balance"),
      portfolioValue: requireNumeric(row.portfolio_value, "portfolio value"),
      openPositions: requireCount(row.open_positions, "open position count")
    });
  }

  async insertSnapshot(client, portfolioId, state) {
    await client.query(INSERT_SNAPSHOT_SQL, [
      portfolioId,
      state.portfolioValue,
      state.availableBalance,
      state.openPositions
    ]);
  }

  // The newest trading-mode row. A database without the table (migration not applied) behaves as
  // PAPER: live trading can only ever start from an explicit row. Other errors propagate so the
  // caller fails closed.
  async readTradingMode() {
    try {
      const result = await queryReadOnly(this.pool, LATEST_TRADING_MODE_SQL, [], {
        logger: this.logger,
        operationName: "paper_trading_mode"
      });
      return result.rows[0] ?? null;
    } catch (error) {
      if (error?.code === "42P01" || error?.cause?.code === "42P01") {
        return null;
      }
      throw error;
    }
  }

  async countUnresolvedLiveOrders(client = null) {
    try {
      const result = client
        ? await client.query(UNRESOLVED_LIVE_ORDERS_SQL)
        : await queryReadOnly(this.pool, UNRESOLVED_LIVE_ORDERS_SQL, [], {
          logger: this.logger,
          operationName: "paper_unresolved_live_orders"
        });
      return Number(result.rows[0]?.unresolved) || 0;
    } catch (error) {
      if (!client && (error?.code === "42P01" || error?.cause?.code === "42P01")) {
        return 0;
      }
      throw error;
    }
  }

  // Symbols with a real order that is not reconciled with the database.
  async listUnresolvedLiveOrderSymbols(client) {
    const result = await client.query(`
      SELECT DISTINCT symbol
      FROM public."AI_Crypto_Bot_Live_Orders"
      WHERE resolved_at IS NULL
        AND status NOT IN ('BOOKED', 'REJECTED', 'NOT_PLACED')
      LIMIT 100
    `);
    return result.rows.map(({ symbol }) => symbol);
  }

  async readLiveSummary() {
    try {
      const result = await queryReadOnly(this.pool, LIVE_SUMMARY_SQL, [LIVE_PROFILE_ID], {
        logger: this.logger,
        operationName: "paper_live_summary"
      });
      const row = result.rows[0];
      if (!row) {
        return null;
      }
      return Object.freeze({
        portfolioId: row.id,
        startingBalance: Number(row.starting_balance),
        availableBalance: Number(row.available_balance),
        portfolioValue: Number(row.portfolio_value),
        openPositions: Number(row.open_positions) || 0,
        trades: Number(row.trades) || 0
      });
    } catch (error) {
      if (error?.code === "42P01" || error?.cause?.code === "42P01") {
        return null;
      }
      throw error;
    }
  }

  // Switches the trading mode in one transaction under the paper-trading run lock, so no cycle can
  // trade while the portfolio is funded or the mode changes. capitalEur is the starting capital for
  // LIVE, already verified by the service against the exchange.
  async switchTradingMode({
    mode, capitalEur = null, resetLivePortfolio = false, acknowledgeOpenPositions = false,
    reason = null, changedBy
  }) {
    return this.withTransaction(async (client) => {
      if (!await this.tryAcquireRunLock(client)) {
        throw new PaperTradingRepositoryError(
          "A trading cycle is running. Try again in a moment.",
          "TRADING_MODE_BUSY"
        );
      }
      const summaryResult = await client.query(
        `${LIVE_SUMMARY_SQL.trimEnd()} FOR UPDATE OF portfolio`,
        [LIVE_PROFILE_ID]
      );
      const live = summaryResult.rows[0];
      if (!live) {
        throw new PaperTradingRepositoryError(
          "The live portfolio is not provisioned. Apply the Phase 8.35 migration.",
          "LIVE_PORTFOLIO_NOT_PROVISIONED"
        );
      }
      const openLive = Number(live.open_positions) || 0;
      if (mode === "PAPER") {
        if (openLive > 0 && !acknowledgeOpenPositions) {
          throw new PaperTradingRepositoryError("Live positions are still open.", "LIVE_POSITIONS_OPEN");
        }
        await client.query(INSERT_TRADING_MODE_SQL, ["PAPER", null, reason, changedBy]);
        return Object.freeze({ mode: "PAPER", funded: false });
      }
      if (await this.countUnresolvedLiveOrders(client) > 0) {
        throw new PaperTradingRepositoryError("Unreconciled live orders exist.", "UNRESOLVED_LIVE_ORDERS");
      }
      const unfunded = Number(live.starting_balance) === 0;
      let funded = false;
      if (unfunded || resetLivePortfolio) {
        if (openLive > 0) {
          throw new PaperTradingRepositoryError(
            "Close the open live positions before resetting the live portfolio.",
            "LIVE_POSITIONS_OPEN"
          );
        }
        if (!Number.isFinite(capitalEur) || capitalEur <= 0) {
          throw new PaperTradingRepositoryError("A live capital amount is required.", "LIVE_CAPITAL_REQUIRED");
        }
        const updated = await client.query(FUND_LIVE_PORTFOLIO_SQL, [live.id, capitalEur.toFixed(2)]);
        if (updated.rowCount !== 1) {
          throw new PaperTradingRepositoryError("The live portfolio could not be funded.", "LIVE_FUNDING_FAILED");
        }
        await client.query(INSERT_SNAPSHOT_SQL, [live.id, capitalEur.toFixed(2), capitalEur.toFixed(2), 0]);
        funded = true;
      }
      await client.query(INSERT_TRADING_MODE_SQL, [
        "LIVE", funded ? capitalEur.toFixed(2) : null, reason, changedBy
      ]);
      return Object.freeze({ mode: "LIVE", funded });
    });
  }

  // Order log. begin/update run in their own short transactions (outside the trade transaction) so
  // the record of a real order survives a rollback of the booking.
  async beginLiveOrder({ portfolioId, clientOrderId, symbol, side, requestedQuoteEur, requestedAmount }) {
    await this.withTransaction((client) => client.query(INSERT_LIVE_ORDER_SQL, [
      clientOrderId, portfolioId, symbol, side,
      requestedQuoteEur === null ? null : Number(requestedQuoteEur).toFixed(2),
      requestedAmount === null ? null : Number(requestedAmount).toFixed(12)
    ]));
  }

  async updateLiveOrder(clientOrderId, {
    status, exchangeOrderId = null, filledAmount = null, filledQuote = null, feeEur = null,
    errorCode = null, resolved = false
  }) {
    await this.withTransaction((client) => client.query(UPDATE_LIVE_ORDER_SQL, [
      clientOrderId, status, exchangeOrderId,
      filledAmount === null ? null : Number(filledAmount).toFixed(12),
      filledQuote === null ? null : Number(filledQuote).toFixed(12),
      feeEur === null ? null : Number(feeEur).toFixed(12),
      errorCode, resolved === true
    ]));
  }

  // Inside the trade transaction: commits together with the trade, or not at all.
  async markLiveOrderBooked(client, clientOrderId, tradeId) {
    await client.query(BOOK_LIVE_ORDER_SQL, [clientOrderId, tradeId]);
  }

  // The newest switch row per strategy. A database without the switch table (migration
  // not applied yet) behaves as "every strategy enabled".
  async readStrategySwitches() {
    try {
      const result = await queryReadOnly(
        this.pool,
        LATEST_STRATEGY_SWITCHES_SQL,
        [],
        { logger: this.logger, operationName: "paper_strategy_switches" }
      );
      return Object.freeze(result.rows);
    } catch (error) {
      if (error?.code === "42P01" || error?.cause?.code === "42P01") {
        return Object.freeze([]);
      }
      throw error;
    }
  }

  // Operator emergency control: appends the new emergency state (NORMAL, PAUSED or EMERGENCY_STOP)
  // unless it already is the latest one. History is kept; the latest row wins. Returns true when changed.
  async setEmergencyState({ status, reason }) {
    if (!EMERGENCY_VALUES.has(status)) {
      throw new PaperTradingRepositoryError(
        "The emergency state is not supported.", "PAPER_TRADING_EMERGENCY_STATE_INVALID");
    }
    return this.withTransaction(async (client) => {
      if (await this.getLatestEmergencyStatus(client) === status) {
        return false;
      }
      const result = await client.query(INSERT_EMERGENCY_STATE_SQL,
        [status, typeof reason === "string" ? reason.slice(0, 300) : null]);
      if (result.rowCount !== 1) {
        throw new PaperTradingRepositoryError(
          "The emergency state could not be persisted.", "PAPER_TRADING_EMERGENCY_STATE_WRITE_FAILED");
      }
      return true;
    });
  }

  // Appends a switch row unless the strategy already has that state. Returns true when changed.
  async setStrategySwitch({ strategyKey, enabled, reason, changedBy }) {
    return this.withTransaction(async (client) => {
      const current = await client.query(LATEST_STRATEGY_SWITCHES_SQL);
      const latest = current.rows.find((row) => row.strategy_key === strategyKey);
      if ((latest ? latest.enabled : true) === enabled) {
        return false;
      }
      const result = await client.query(
        INSERT_STRATEGY_SWITCH_SQL,
        [strategyKey, enabled, reason, changedBy]
      );
      if (result.rowCount !== 1) {
        throw new PaperTradingRepositoryError(
          "The strategy switch could not be persisted.",
          "PAPER_TRADING_STRATEGY_SWITCH_WRITE_FAILED"
        );
      }
      return true;
    });
  }

  // AI Trader storage. A database without these tables (migration not applied) behaves as
  // "no signals, no runs".
  async readAiTraderSignals({ since }) {
    return this.#readAiTraderTable(AI_TRADER_SIGNALS_SQL, [since], "paper_ai_trader_signals");
  }

  async readAiTraderLatestNews() {
    const rows = await this.#readAiTraderTable(AI_TRADER_LATEST_NEWS_SQL, [], "paper_ai_trader_latest_news");
    return rows[0] ?? null;
  }

  async readAiTraderNewsOutcomes({ since }) {
    return this.#readAiTraderTable(AI_TRADER_NEWS_OUTCOMES_SQL, [since], "paper_ai_trader_news_outcomes");
  }

  async readAiTraderSettings() {
    const rows = await this.#readAiTraderTable(AI_TRADER_SETTINGS_SQL, [], "paper_ai_trader_settings");
    return rows[0] ?? null;
  }

  async readAiTraderDailyUsage({ since }) {
    const rows = await this.#readAiTraderTable(AI_TRADER_DAILY_USAGE_SQL, [since], "paper_ai_trader_daily");
    return rows.map((row) => ({
      day: row.day, calls: Number(row.calls) || 0, tokens: Number(row.tokens) || 0,
      costUsd: Number(row.cost_usd) || 0
    }));
  }

  async setAiTraderSettings({ maxCallsPerDay, scanIntervalMinutes, reviewIntervalMinutes, changedBy }) {
    await this.withTransaction(async (client) => {
      await client.query(INSERT_AI_TRADER_SETTINGS_SQL,
        [maxCallsPerDay, scanIntervalMinutes, reviewIntervalMinutes, changedBy]);
    });
  }

  async readEmergencyStatus() {
    const result = await queryReadOnly(this.pool, LATEST_EMERGENCY_SQL, [], {
      logger: this.logger,
      operationName: "paper_emergency_status"
    });
    const status = result.rows[0]?.status || "NORMAL";
    return EMERGENCY_VALUES.has(status) ? status : "EMERGENCY_STOP";
  }

  async readAiTraderRuns({ limit = 20 } = {}) {
    return this.#readAiTraderTable(AI_TRADER_RUNS_SQL, [limit], "paper_ai_trader_runs");
  }

  async readAiTraderPhases({ limit = 60 } = {}) {
    return this.#readAiTraderTable(AI_TRADER_PHASES_SQL, [limit], "paper_ai_trader_phases");
  }

  async readAiTraderUsage({ since }) {
    const rows = await this.#readAiTraderTable(AI_TRADER_USAGE_SQL, [since], "paper_ai_trader_usage");
    const row = rows[0] || {};
    return Object.freeze({
      calls: Number(row.calls) || 0,
      inputTokens: Number(row.input_tokens) || 0,
      outputTokens: Number(row.output_tokens) || 0,
      costUsd: Number(row.cost_usd) || 0
    });
  }

  async #readAiTraderTable(sql, params, operationName) {
    try {
      const result = await queryReadOnly(this.pool, sql, params, {
        logger: this.logger,
        operationName
      });
      return Object.freeze(result.rows);
    } catch (error) {
      if (error?.code === "42P01" || error?.cause?.code === "42P01") {
        return Object.freeze([]);
      }
      throw error;
    }
  }

  // One model call: the run row and the signals it produced are stored together.
  async recordAiTraderRun(run, signals = []) {
    return this.withTransaction(async (client) => {
      const inserted = await client.query(INSERT_AI_TRADER_RUN_SQL, [
        run.startedAt, run.finishedAt, run.provider, run.model, run.status, run.trigger,
        run.inputTokens, run.outputTokens, run.costUsd, run.latencyMs, run.candidates,
        run.marketView, JSON.stringify(run.actions ?? []), run.errorCode,
        run.nextReviewMinutes ?? null,
        run.reviewContext ? JSON.stringify(run.reviewContext) : null
      ]);
      const runId = inserted.rows[0]?.id;
      if (runId === undefined) {
        throw new PaperTradingRepositoryError(
          "The AI Trader run could not be persisted.",
          "PAPER_TRADING_AI_TRADER_WRITE_FAILED"
        );
      }
      for (const signal of signals) {
        await client.query(INSERT_AI_TRADER_SIGNAL_SQL, [
          runId, signal.symbol, signal.kind, signal.referencePrice, signal.targetPct,
          signal.stopPct, signal.maxHoldHours, signal.confidence, signal.thesis,
          signal.validUntil
        ]);
      }
      return runId;
    });
  }

  async readAgentStatus() {
    const result = await queryReadOnly(
      this.pool,
      STATUS_SQL,
      [],
      { logger: this.logger }
    );
    return result.rows[0] ? validateStatusRow(result.rows[0]) : null;
  }

  async updateAgentStatus({
    status,
    lastRunAt = null,
    errorMessage = null,
    updatedAt = new Date()
  }) {
    return this.withTransaction(async (client) => {
      const currentStatus = await this.getAgentStatus(client, { forUpdate: true });
      if (!currentStatus) {
        throw new PaperTradingRepositoryError(
          "The existing singleton runtime status row is missing.",
          "PAPER_TRADING_STATUS_ROW_MISSING"
        );
      }
      const savedStatus = await this.updateStatusInTransaction(client, {
        status,
        lastRunAt,
        errorMessage,
        updatedAt
      });
      return savedStatus || currentStatus.status;
    });
  }

  async updateStatusInTransaction(client, {
    status,
    lastRunAt = null,
    errorMessage = null,
    updatedAt
  }) {
    if (!STATUS_VALUES.has(status)) {
      throw new TypeError("A supported agent status is required.");
    }
    return this.writeAgentStatus(client, {
      status,
      isActive: status === "ACTIVE" || status === "ANALYZING",
      isAnalyzing: status === "ANALYZING",
      lastRunAt,
      errorMessage,
      updatedAt
    });
  }
}

function createPaperTradingQueryClient(client) {
  return new Proxy(client, {
    get(target, property) {
      if (property === "query") {
        return async (sql, values) => {
          try {
            return await target.query(sql, values);
          } catch (cause) {
            throw new PaperTradingRepositoryQueryError(
              cause,
              describePaperTradingQuery(sql)
            );
          }
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

function describePaperTradingQuery(sql) {
  const query = typeof sql === "string" ? sql : sql?.text || "";
  const isSelectForUpdate = /\bFOR\s+UPDATE\b/i.test(query);
  const insertTargets = [...query.matchAll(
    /\bINSERT\s+INTO\s+public\."([^"]+)"/gi
  )].map((match) => match[1]);
  const updateTarget = query.match(/\bUPDATE\s+public\."([^"]+)"/i)?.[1];
  const selectTarget = query.match(/\bFROM\s+public\."([^"]+)"/i)?.[1];
  const operation = isSelectForUpdate
    ? "SELECT FOR UPDATE"
    : insertTargets.length > 0
      ? "INSERT"
      : updateTarget
        ? "UPDATE"
        : selectTarget
          ? "SELECT"
          : "QUERY";
  const table = isSelectForUpdate
    ? selectTarget
    : insertTargets[0] || updateTarget || selectTarget;
  const requiredPrivilege = isSelectForUpdate || updateTarget
    ? "UPDATE"
    : insertTargets.length > 0
      ? "INSERT"
      : selectTarget
        ? "SELECT"
        : null;

  return {
    ...(table ? { table } : {}),
    operation,
    ...(requiredPrivilege ? { requiredPrivilege } : {}),
    ...(insertTargets.length > 1 ? { tables: insertTargets } : {}),
    ...(query === LATEST_EMERGENCY_SQL
      ? { repositoryOperation: "getLatestEmergencyStatus" }
      : {})
  };
}

function validateSymbols(symbols) {
  if (!Array.isArray(symbols)
    || symbols.length > MAX_PAPER_TRADING_MARKETS
    || symbols.some((symbol) => typeof symbol !== "string" || !SYMBOL_PATTERN.test(symbol))
    || new Set(symbols).size !== symbols.length) {
    throw new TypeError("A bounded, unique EUR market list is required.");
  }
}

function validateStatusRow(row) {
  if (!STATUS_VALUES.has(row.status)
    || typeof row.is_active !== "boolean"
    || typeof row.is_analyzing !== "boolean") {
    throw new PaperTradingRepositoryError(
      "The runtime status row contains invalid values.",
      "PAPER_TRADING_STATUS_INVALID"
    );
  }
  return Object.freeze({
    ...row,
    last_run: row.last_run === null
      ? null
      : requireTimestamp(row.last_run, "runtime last-run timestamp")
  });
}

function validateShadowExitEvaluation(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new PaperTradingRepositoryError(
      "The shadow-exit evaluator returned an invalid result.",
      "SHADOW_EXIT_RESULT_INVALID"
    );
  }
  if (value.status === "SKIPPED" && value.reason === "RUN_IN_PROGRESS") {
    return Object.freeze({ status: value.status, reason: value.reason });
  }
  if (value.status === "FAILED"
    && typeof value.errorCode === "string"
    && /^[0-9A-Z]{5}$/.test(value.errorCode)) {
    return Object.freeze({ status: value.status, errorCode: value.errorCode });
  }
  const counters = [
    "positionsEvaluated",
    "scenariosCreated",
    "scenariosUpdated",
    "scenariosTriggered",
    "positionsFinalized",
    "waitingForFreshData"
  ];
  if (value.status === "COMPLETED"
    && counters.every((key) => Number.isSafeInteger(value[key]) && value[key] >= 0)) {
    return Object.freeze({
      status: value.status,
      ...Object.fromEntries(counters.map((key) => [key, value[key]]))
    });
  }
  throw new PaperTradingRepositoryError(
    "The shadow-exit evaluator returned an invalid result.",
    "SHADOW_EXIT_RESULT_INVALID"
  );
}

function validateUuidList(values) {
  if (!Array.isArray(values)
    || values.length > MAX_PAPER_STRATEGY_DECISIONS
    || values.some((value) => typeof value !== "string" || !UUID_PATTERN.test(value))
    || new Set(values).size !== values.length) {
    throw new TypeError("A bounded, unique UUID list is required.");
  }
}

function requireUuid(value, label) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new PaperTradingRepositoryError(
      `The ${label} is invalid.`,
      "PAPER_TRADING_DATABASE_DATA_INVALID"
    );
  }
  return value;
}

function requireSymbol(value) {
  if (typeof value !== "string" || !SYMBOL_PATTERN.test(value)) {
    throw new PaperTradingRepositoryError(
      "A stored paper-trading symbol is invalid.",
      "PAPER_TRADING_DATABASE_DATA_INVALID"
    );
  }
  return value;
}

function validateOptionalMarketContext(context, label) {
  const price = context.market_price ?? null;
  const snapshotAt = context.market_snapshot_at ?? null;
  const bid = context.market_bid ?? null;
  const ask = context.market_ask ?? null;
  if ((price === null) !== (snapshotAt === null)
    || price !== null && Number(requireNumeric(price, `${label} price`)) <= 0
    || bid !== null && Number(requireNumeric(bid, `${label} bid`)) <= 0
    || ask !== null && Number(requireNumeric(ask, `${label} ask`)) <= 0
    || bid !== null && ask !== null && Number(bid) > Number(ask)) {
    throw new PaperTradingRepositoryError(
      `The ${label} price or quote context is invalid.`,
      "PAPER_TRADING_MARKET_DATA_INVALID"
    );
  }
  if (snapshotAt !== null) {
    requireTimestamp(snapshotAt, `${label} snapshot timestamp`);
  }
}

function optionalNumeric(value, label) {
  return value === null || value === undefined ? null : requireNumeric(value, label);
}

function optionalTimestamp(value, label) {
  return value === null || value === undefined ? null : requireTimestamp(value, label);
}

function requireNumeric(value, label) {
  const numeric = typeof value === "number" ? String(value) : value;
  if (typeof numeric !== "string"
    || !/^-?\d+(?:\.\d{1,12})?$/.test(numeric)
    || !Number.isFinite(Number(numeric))) {
    throw new PaperTradingRepositoryError(
      `The ${label} is invalid.`,
      "PAPER_TRADING_DATABASE_DATA_INVALID"
    );
  }
  return numeric;
}

function requirePositiveNumeric(value, label) {
  const numeric = requireNumeric(value, label);
  if (Number(numeric) <= 0) {
    throw new PaperTradingRepositoryError(
      `The ${label} must be positive.`,
      "PAPER_TRADING_DATABASE_DATA_INVALID"
    );
  }
  return numeric;
}

function requireCount(value, label) {
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new PaperTradingRepositoryError(
      `The ${label} is invalid.`,
      "PAPER_TRADING_DATABASE_DATA_INVALID"
    );
  }
  return count;
}

function requireTimestamp(value, label) {
  const timestamp = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(timestamp.getTime())) {
    throw new PaperTradingRepositoryError(
      `The ${label} is invalid.`,
      "PAPER_TRADING_DATABASE_DATA_INVALID"
    );
  }
  return timestamp;
}

function validateQuote(row, fields) {
  if (!row) {
    throw new PaperTradingRepositoryError(
      "The database returned no paper-trade quote.",
      "PAPER_TRADING_QUOTE_INVALID"
    );
  }
  const quote = {};
  for (const field of fields) {
    quote[field] = requireNumeric(row[field], `paper-trade quote ${field}`);
  }
  quote.affordable = row.affordable === true;
  return Object.freeze(quote);
}

function utcDayStart(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError("A valid runtime timestamp is required.");
  }
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
