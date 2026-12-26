import {
  queryReadOnly,
  readFiniteNumber,
  RepositoryDataError,
  readTimestamp
} from "./postgres-read.mjs";
import { SYSTEM_PROFILE_ID } from "./paper-trading-repository.mjs";
import { LIVE_PROFILE_ID } from "../services/trading-mode.mjs";
import { computeCapital } from "../services/capital.mjs";
import { benchmarkWindows, buildWeeklyBenchmark } from "../services/benchmark-comparison.mjs";
import {
  buildDashboardAnalytics,
  SUPPORTED_DASHBOARD_ANALYTICS_PERIODS
} from "../services/dashboard-analytics.mjs";

const MAX_ANALYTICS_ROWS = 10000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONFIDENCE_BAND_LABELS = Object.freeze([
  "[50,60)", "[60,70)", "[70,80)", "[80,90)", "[90,100]"
]);

const PORTFOLIO_SQL = `
  SELECT portfolio.id,
         portfolio.starting_balance,
         portfolio.available_balance,
         portfolio.portfolio_value,
         portfolio.created_at
  FROM public."AI_Crypto_Bot_Profiles" AS profile
  JOIN public."AI_Crypto_Bot_Portfolios" AS portfolio
    ON portfolio.user_id = profile.id
  WHERE profile.id = $1::uuid
  ORDER BY portfolio.created_at ASC, portfolio.id ASC
  LIMIT 2
`;

const OPEN_POSITIONS_SQL = `
  SELECT position.id,
         position.symbol,
         position.amount,
         position.entry_price,
         position.current_price,
         position.unrealized_pnl,
         COALESCE(position.strategy_version, 'legacy-unknown') AS opened_by_strategy_version,
         position.target_price,
         position.stop_price,
         position.expiry_timestamp,
         position.target_net_profit_pct,
         position.status,
         position.created_at,
         market_data.price AS current_market_price,
         market_data.captured_at AS current_market_captured_at,
         latest_decision.decision AS latest_ai_decision,
         latest_decision.confidence AS latest_ai_confidence,
         latest_decision.reason AS latest_ai_reason,
         latest_decision.indicators AS latest_ai_indicators,
         latest_decision.strategy_name AS latest_ai_strategy_name,
         latest_decision.strategy_version AS latest_ai_strategy_version,
         latest_decision.created_at AS latest_ai_created_at
  FROM public."AI_Crypto_Bot_Positions" AS position
  LEFT JOIN public."AI_Crypto_Bot_Market_Data" AS market_data
    ON market_data.symbol = position.symbol
  LEFT JOIN LATERAL (
    SELECT decision.decision, decision.confidence, decision.reason,
           decision.indicators, decision.strategy_name, decision.strategy_version,
           decision.created_at
    FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
    WHERE decision.symbol = position.symbol
    -- The strategy that opened the position comes first; another strategy's newer
    -- signal for the same market is only a fallback (e.g. a retired strategy).
    ORDER BY (decision.strategy_version = position.strategy_version) DESC,
             decision.created_at DESC, decision.id DESC
    LIMIT 1
  ) AS latest_decision ON TRUE
  WHERE position.portfolio_id = $1::uuid
    AND position.status = 'OPEN'
  ORDER BY position.created_at DESC, position.id DESC
  LIMIT 50
`;

// Where an AI Trader position came from: a "[experiment pick]" thesis marks a buy the AI made
// under the "buy something anyway" nudge; any other AI Trader buy is the AI's own choice.
// Other strategies get NULL. The origin of the opening BUY also labels the matching SELL.
const ENTRY_ORIGIN_SELECT = `
         CASE WHEN COALESCE(position.strategy_version, trade.strategy_version) LIKE '%-ai-trader'
           THEN CASE WHEN entry_decision.thesis LIKE '[experiment pick]%'
             THEN 'EXPERIMENT_PICK' ELSE 'AI_CHOICE' END
         END AS entry_origin`;
const ENTRY_ORIGIN_JOIN = `
  LEFT JOIN LATERAL (
    SELECT decision.indicators ->> 'thesis' AS thesis
    FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
    WHERE decision.id = (
      SELECT opening.ai_decision_id
      FROM public."AI_Crypto_Bot_Trades" AS opening
      WHERE opening.position_id = trade.position_id AND opening.side = 'BUY'
      ORDER BY opening.created_at ASC
      LIMIT 1
    )
  ) AS entry_decision ON TRUE`;

// Shadow exit (AI Trader only): what the model said about this position at each review while it was
// open. The verdicts are recorded as SHADOW actions of AI_Crypto_Bot_AI_Trader_Runs; they never sell.
// exit_* is the FIRST review that said EXIT, with the price and P&L the model saw at that moment.
const SHADOW_SELECT = `,
         CASE WHEN shadow.reviews > 0 THEN json_build_object(
           'reviews', shadow.reviews, 'exitVotes', shadow.exit_votes, 'lastVerdict', shadow.last_status,
           'exitAt', shadow.exit_at, 'exitPrice', shadow.exit_price, 'exitPnlPct', shadow.exit_pnl_pct,
           'exitReason', shadow.exit_reason) END AS shadow_exit`;
const SHADOW_JOIN = `
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::integer AS reviews,
           COUNT(*) FILTER (WHERE verdict.item ->> 'status' = 'EXIT')::integer AS exit_votes,
           MIN(run.started_at) FILTER (WHERE verdict.item ->> 'status' = 'EXIT') AS exit_at,
           (ARRAY_AGG(CASE WHEN jsonb_typeof(verdict.item -> 'price') = 'number'
                           THEN (verdict.item ->> 'price')::numeric END ORDER BY run.started_at)
             FILTER (WHERE verdict.item ->> 'status' = 'EXIT'))[1] AS exit_price,
           (ARRAY_AGG(CASE WHEN jsonb_typeof(verdict.item -> 'pnlPct') = 'number'
                           THEN (verdict.item ->> 'pnlPct')::numeric END ORDER BY run.started_at)
             FILTER (WHERE verdict.item ->> 'status' = 'EXIT'))[1] AS exit_pnl_pct,
           (ARRAY_AGG(left(verdict.item ->> 'detail', 160) ORDER BY run.started_at)
             FILTER (WHERE verdict.item ->> 'status' = 'EXIT'))[1] AS exit_reason,
           (ARRAY_AGG(verdict.item ->> 'status' ORDER BY run.started_at DESC))[1] AS last_status
    FROM public."AI_Crypto_Bot_AI_Trader_Runs" AS run
    CROSS JOIN LATERAL jsonb_array_elements(run.actions) AS verdict(item)
    WHERE COALESCE(position.strategy_version, trade.strategy_version) LIKE '%-ai-trader'
      AND trade.position_id IS NOT NULL
      AND run.status = 'COMPLETED'
      AND verdict.item ->> 'type' = 'SHADOW'
      AND verdict.item ->> 'symbol' = trade.symbol
      AND run.started_at >= position.created_at
      AND run.started_at <= COALESCE((
        SELECT MIN(closing.created_at)
        FROM public."AI_Crypto_Bot_Trades" AS closing
        WHERE closing.position_id = trade.position_id AND closing.side = 'SELL'
      ), NOW())
  ) AS shadow ON TRUE`;

// Turn-risk measurement (all strategies, since 2026-12-26): the reviews made while the position was open carry the
// model's rating of a sharp market fall. warn* is the FIRST review rating it 60 or higher, with the price the model
// saw for this market. Recorded only; nothing sells on it.
const TURN_SELECT = `,
         CASE WHEN turn.reviews > 0 THEN json_build_object(
           'reviews', turn.reviews, 'maxRisk', turn.max_risk, 'warnAt', turn.warn_at, 'warnPrice', turn.warn_price,
           'warnRisk', turn.warn_risk, 'warnNote', turn.warn_note) END AS turn_warning`;
const TURN_JOIN = `
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::integer AS reviews,
           MAX((verdict.item ->> 'turnRisk')::numeric) AS max_risk,
           MIN(run.started_at) FILTER (WHERE (verdict.item ->> 'turnRisk')::numeric >= 60) AS warn_at,
           (ARRAY_AGG((verdict.item ->> 'price')::numeric ORDER BY run.started_at)
             FILTER (WHERE (verdict.item ->> 'turnRisk')::numeric >= 60))[1] AS warn_price,
           (ARRAY_AGG((verdict.item ->> 'turnRisk')::numeric ORDER BY run.started_at)
             FILTER (WHERE (verdict.item ->> 'turnRisk')::numeric >= 60))[1] AS warn_risk,
           (ARRAY_AGG(left(verdict.item ->> 'turnNote', 160) ORDER BY run.started_at)
             FILTER (WHERE (verdict.item ->> 'turnRisk')::numeric >= 60))[1] AS warn_note
    FROM public."AI_Crypto_Bot_AI_Trader_Runs" AS run
    CROSS JOIN LATERAL jsonb_array_elements(run.actions) AS verdict(item)
    WHERE trade.position_id IS NOT NULL
      AND run.status = 'COMPLETED'
      AND verdict.item ->> 'type' IN ('SHADOW', 'OBSERVE')
      AND verdict.item ->> 'symbol' = trade.symbol
      -- Nothing was rated before the measurement started, so older reviews are never read.
      AND run.started_at >= TIMESTAMPTZ '2026-12-25 00:00:00+00'
      AND jsonb_typeof(verdict.item -> 'turnRisk') = 'number'
      AND jsonb_typeof(verdict.item -> 'price') = 'number'
      AND run.started_at >= position.created_at
      AND run.started_at <= COALESCE((
        SELECT MIN(closing.created_at)
        FROM public."AI_Crypto_Bot_Trades" AS closing
        WHERE closing.position_id = trade.position_id AND closing.side = 'SELL'
      ), NOW())
  ) AS turn ON TRUE`;

const RECENT_TRADES_SQL = `
  SELECT trade.id, trade.position_id,
         COALESCE(position.strategy_version, trade.strategy_version) AS strategy_version,
         trade.symbol,
         trade.side, trade.price, trade.quantity, trade.fees, trade.realized_pnl,
         trade.execution_reason, trade.created_at, position.entry_price,
         position.target_price, position.stop_price, position.expiry_timestamp,
         position.target_net_profit_pct,${ENTRY_ORIGIN_SELECT}${SHADOW_SELECT}${TURN_SELECT}
  FROM public."AI_Crypto_Bot_Trades" AS trade
  LEFT JOIN public."AI_Crypto_Bot_Positions" AS position
    ON position.id = trade.position_id
   AND position.portfolio_id = trade.portfolio_id${ENTRY_ORIGIN_JOIN}${SHADOW_JOIN}${TURN_JOIN}
  WHERE trade.portfolio_id = $1::uuid
  ORDER BY trade.created_at DESC, trade.id DESC
  LIMIT $2
`;

const PORTFOLIO_SNAPSHOTS_SQL = `
  SELECT id, portfolio_id, portfolio_value, available_balance,
         open_positions, captured_at, snapshot_order
  FROM public."AI_Crypto_Bot_Portfolio_Snapshots"
  WHERE portfolio_id = $1::uuid
  ORDER BY captured_at DESC, snapshot_order DESC
  LIMIT $2
`;

const PORTFOLIO_METRICS_SQL = `
  WITH sell_outcomes AS (
    SELECT
      COALESCE(trade.position_id::text, 'trade:' || trade.id::text) AS outcome_key,
      SUM(trade.realized_pnl) AS realized_pnl,
      SUM(trade.realized_pnl) FILTER (
        WHERE trade.created_at >=
          date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
      ) AS daily_realized_pnl,
      BOOL_OR(trade.created_at >=
        date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
      ) AS has_daily_sell,
      SUM(trade.realized_pnl) FILTER (
        WHERE trade.created_at >= NOW() - INTERVAL '7 days'
      ) AS weekly_realized_pnl
    FROM public."AI_Crypto_Bot_Trades" AS trade
    WHERE trade.portfolio_id = $1::uuid AND trade.side = 'SELL'
    GROUP BY 1
  )
  SELECT
    COALESCE(SUM(outcome.realized_pnl), 0) AS realized_pnl,
    COUNT(*) FILTER (WHERE outcome.realized_pnl > 0)::integer AS wins,
    COUNT(*)::integer AS closed_trades,
    (
      SELECT COUNT(*)::integer
      FROM public."AI_Crypto_Bot_Trades"
      WHERE portfolio_id = $1::uuid
    ) AS execution_count,
    (
      (SELECT COUNT(*) FROM public."AI_Crypto_Bot_Trades"
       WHERE portfolio_id = $1::uuid AND side = 'BUY')
      + COUNT(*)
    )::integer AS trade_count,
    COALESCE(SUM(outcome.daily_realized_pnl), 0) AS daily_pnl,
    COUNT(*) FILTER (WHERE outcome.has_daily_sell)::integer AS daily_pnl_trade_count,
    COALESCE(SUM(outcome.weekly_realized_pnl), 0) AS weekly_pnl
  FROM sell_outcomes AS outcome
`;

const LATEST_REJECTED_TRADE_SQL = `
  SELECT audit.symbol, audit.action, audit.reason_code, audit.strategy_version,
         audit.evaluated_at
  FROM public."AI_Crypto_Bot_Paper_Execution_Audit" AS audit
  WHERE audit.portfolio_id = $1::uuid
    AND audit.outcome = 'SKIPPED'
  ORDER BY audit.evaluated_at DESC, audit.id DESC
  LIMIT 1
`;

// Market trend: the Bitcoin regime row Trend Pullback records every cycle
// (BTC-EUR 1h close against its 144-hour average).
const TRADING_REGIME_SQL = `
  SELECT decision.indicators, decision.created_at
  FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
  WHERE decision.symbol = 'BTC-EUR'
    AND decision.strategy_version IN ('3.5.1-trend-pullback', '3.5.0-trend-pullback')
  ORDER BY decision.created_at DESC, decision.id DESC
  LIMIT 1
`;

const LATEST_EMERGENCY_SQL = `
  SELECT status, reason, created_at
  FROM public."AI_Crypto_Bot_Emergency_State"
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`;
const SHADOW_EXIT_SCENARIOS_SQL = `
  SELECT position.id AS position_id,
         position.symbol,
         position.status AS position_status,
         position.created_at AS position_opened_at,
         scenario.id AS scenario_id,
         scenario.rule_id,
         scenario.rule_version,
         scenario.parameters,
         scenario.status AS scenario_status,
         scenario.data_quality_status,
         scenario.tracking_started_at,
         scenario.last_evaluated_at,
         scenario.last_mark,
         scenario.last_mark_captured_at,
         scenario.high_water_mark,
         scenario.trailing_armed,
         scenario.activated_at,
         scenario.triggered_at,
         scenario.trigger_mark,
         scenario.modeled_exit_price,
         scenario.modeled_net_pnl,
         scenario.actual_closed_at,
         scenario.actual_close_price,
         scenario.actual_net_pnl,
         COALESCE(recent_events.events, '[]'::jsonb) AS events
  FROM public."AI_Crypto_Bot_Positions" AS position
  LEFT JOIN public."AI_Crypto_Bot_Shadow_Exit_Scenarios" AS scenario
    ON scenario.position_id = position.id
  LEFT JOIN LATERAL (
    SELECT pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'event_type', event.event_type,
               'event_at', event.event_at,
               'observed_mark', event.observed_mark,
               'data_quality_status', event.data_quality_status,
               'error_code', event.error_code
             )
             ORDER BY event.event_at ASC, event.id ASC
           ) AS events
    FROM (
      SELECT id, event_type, event_at, observed_mark, data_quality_status, error_code
      FROM public."AI_Crypto_Bot_Shadow_Exit_Events"
      WHERE scenario_id = scenario.id
      ORDER BY event_at DESC, id DESC
      LIMIT 10
    ) AS event
  ) AS recent_events ON TRUE
  WHERE position.portfolio_id = $1::uuid
    AND (
      position.status = 'OPEN'
      OR scenario.actual_closed_at >= pg_catalog.now() - INTERVAL '30 days'
    )
  ORDER BY position.created_at DESC, scenario.rule_id ASC NULLS LAST
  LIMIT $2
`;
const ANALYTICS_POSITIONS_SQL = `
  SELECT id, symbol, status, unrealized_pnl, strategy_version,
         entry_price, target_price, stop_price, expiry_timestamp,
         target_net_profit_pct
  FROM public."AI_Crypto_Bot_Positions"
  WHERE portfolio_id = $1::uuid
  ORDER BY created_at ASC, id ASC
  LIMIT $2
`;
const ANALYTICS_TRADES_SQL = `
  SELECT trade.id, trade.ai_decision_id, trade.position_id, trade.symbol,
         trade.side, trade.price, trade.quantity, trade.fees, trade.slippage,
         trade.realized_pnl, trade.execution_reason,
         COALESCE(position.strategy_version, trade.strategy_version) AS strategy_version,
         trade.created_at, position.entry_price, position.target_price,
         position.stop_price, position.expiry_timestamp,
         position.target_net_profit_pct
  FROM public."AI_Crypto_Bot_Trades" AS trade
  LEFT JOIN public."AI_Crypto_Bot_Positions" AS position
    ON position.id = trade.position_id
   AND position.portfolio_id = trade.portfolio_id
  WHERE trade.portfolio_id = $1::uuid
    AND trade.created_at >= $2::timestamptz
    AND trade.created_at <= $3::timestamptz
  ORDER BY trade.symbol ASC, trade.created_at ASC, trade.id ASC
  LIMIT $4
`;
const ANALYTICS_DECISION_SUMMARY_SQL = `
  WITH hour_bounds AS (
    SELECT date_trunc('hour', $1::timestamptz, 'UTC') AS first_hour,
           date_trunc('hour', $2::timestamptz, 'UTC') AS last_hour
  ),
  decisions AS (
    SELECT symbol, decision, confidence, strategy_name, strategy_version,
           CASE
             WHEN confidence >= 50 AND confidence <= 100 THEN CASE
               WHEN confidence < 60 THEN '[50,60)'
               WHEN confidence < 70 THEN '[60,70)'
               WHEN confidence < 80 THEN '[70,80)'
               WHEN confidence < 90 THEN '[80,90)'
               ELSE '[90,100]'
             END
           END AS confidence_band,
           CASE
             WHEN confidence >= 70 AND confidence <= 100 THEN CASE
               WHEN confidence < 75 THEN '70–75'
               WHEN confidence < 80 THEN '75–80'
               WHEN confidence < 85 THEN '80–85'
               ELSE '85+'
             END
           END AS legacy_band,
           (
             decision IS NULL
             OR decision NOT IN ('BUY', 'SELL', 'HOLD', 'WAIT')
             OR confidence IS NULL
             OR confidence < 0
             OR confidence > 100
             OR symbol IS NULL
             OR symbol = ''
             OR ((strategy_name IS NULL) <> (strategy_version IS NULL))
             OR strategy_name = ''
             OR strategy_version = ''
           ) AS is_invalid
    FROM public."AI_Crypto_Bot_AI_Decisions"
    CROSS JOIN hour_bounds
    WHERE created_at >= $1::timestamptz
      AND created_at <= $2::timestamptz
      AND (
        created_at < hour_bounds.first_hour + interval '1 hour'
        OR created_at >= hour_bounds.last_hour
      )
  ),
  grouped AS (
    SELECT GROUPING(decision) AS group_decision,
           GROUPING(confidence_band) AS group_confidence,
           GROUPING(legacy_band) AS group_legacy,
           GROUPING(strategy_name) AS group_strategy,
           GROUPING(strategy_version) AS group_version,
           GROUPING(symbol) AS group_symbol,
           decision,
           confidence_band,
           legacy_band,
           strategy_name,
           strategy_version,
           symbol,
           COUNT(*) AS decision_count,
           COUNT(*) FILTER (WHERE confidence < 50) AS below50_count,
           COUNT(*) FILTER (WHERE confidence < 70) AS below70_count,
           COUNT(*) FILTER (WHERE is_invalid) AS invalid_count
    FROM decisions
    GROUP BY GROUPING SETS (
      (),
      (decision),
      (confidence_band),
      (decision, confidence_band),
      (legacy_band),
      (strategy_name, strategy_version),
      (strategy_name, strategy_version, decision),
      (symbol)
    )
  ),
  edge_summary AS (
  SELECT 'total'::text AS dimension, NULL::text AS label, decision_count::text AS decision_count
  FROM grouped
  WHERE group_decision = 1 AND group_confidence = 1 AND group_legacy = 1
    AND group_strategy = 1 AND group_version = 1 AND group_symbol = 1
  UNION ALL
  SELECT 'below50', NULL::text, below50_count::text
  FROM grouped
  WHERE group_decision = 1 AND group_confidence = 1 AND group_legacy = 1
    AND group_strategy = 1 AND group_version = 1 AND group_symbol = 1
  UNION ALL
  SELECT 'below70', NULL::text, below70_count::text
  FROM grouped
  WHERE group_decision = 1 AND group_confidence = 1 AND group_legacy = 1
    AND group_strategy = 1 AND group_version = 1 AND group_symbol = 1
  UNION ALL
  SELECT 'invalid', NULL::text, invalid_count::text
  FROM grouped
  WHERE group_decision = 1 AND group_confidence = 1 AND group_legacy = 1
    AND group_strategy = 1 AND group_version = 1 AND group_symbol = 1
  UNION ALL
  SELECT 'action', decision, decision_count::text
  FROM grouped
  WHERE group_decision = 0 AND group_confidence = 1 AND group_legacy = 1
    AND group_strategy = 1 AND group_version = 1 AND group_symbol = 1
  UNION ALL
  SELECT 'confidence', confidence_band, decision_count::text
  FROM grouped
  WHERE group_decision = 1 AND group_confidence = 0 AND group_legacy = 1
    AND group_strategy = 1 AND group_version = 1 AND group_symbol = 1
    AND confidence_band IS NOT NULL
  UNION ALL
  SELECT 'confidence-action', decision || '|' || confidence_band, decision_count::text
  FROM grouped
  WHERE group_decision = 0 AND group_confidence = 0 AND group_legacy = 1
    AND group_strategy = 1 AND group_version = 1 AND group_symbol = 1
    AND confidence_band IS NOT NULL
  UNION ALL
  SELECT 'legacy-confidence', legacy_band, decision_count::text
  FROM grouped
  WHERE group_decision = 1 AND group_confidence = 1 AND group_legacy = 0
    AND group_strategy = 1 AND group_version = 1 AND group_symbol = 1
    AND legacy_band IS NOT NULL
  UNION ALL
  SELECT 'strategy', strategy_name || ' · ' || strategy_version, decision_count::text
  FROM grouped
  WHERE group_decision = 1 AND group_confidence = 1 AND group_legacy = 1
    AND group_strategy = 0 AND group_version = 0 AND group_symbol = 1
    AND strategy_name IS NOT NULL AND strategy_version IS NOT NULL
  UNION ALL
  SELECT 'strategy-version', strategy_name || ' · ' || strategy_version,
         decision_count::text
  FROM grouped
  WHERE group_decision = 1 AND group_confidence = 1 AND group_legacy = 1
    AND group_strategy = 0 AND group_version = 0 AND group_symbol = 1
    AND strategy_name IS NOT NULL AND strategy_version IS NOT NULL
  UNION ALL
  SELECT 'strategy-version-buy', strategy_name || ' · ' || strategy_version,
         decision_count::text
  FROM grouped
  WHERE group_decision = 0 AND group_confidence = 1 AND group_legacy = 1
    AND group_strategy = 0 AND group_version = 0 AND group_symbol = 1
    AND strategy_name IS NOT NULL AND strategy_version IS NOT NULL
    AND decision = 'BUY'
  UNION ALL
  SELECT 'symbol', symbol, decision_count::text
  FROM grouped
  WHERE group_decision = 1 AND group_confidence = 1 AND group_legacy = 1
    AND group_strategy = 1 AND group_version = 1 AND group_symbol = 0
  ),
  summary_rows AS (
    SELECT dimension, label, decision_count::bigint AS decision_count
    FROM edge_summary
    UNION ALL
    SELECT summary.dimension,
           NULLIF(summary.label, ''),
           summary.decision_count
    FROM public."AI_Crypto_Bot_Decision_Summary_Hours" AS summary
    CROSS JOIN hour_bounds
    WHERE summary.hour_start >= hour_bounds.first_hour + interval '1 hour'
      AND summary.hour_start < hour_bounds.last_hour
  )
  SELECT dimension,
         label,
         pg_catalog.sum(decision_count)::text AS decision_count
  FROM summary_rows
  GROUP BY dimension, label
`;
const ANALYTICS_STRATEGY_ACTIVITY_SQL = `
  WITH evaluated_buys AS (
    SELECT audit.strategy_version,
           COUNT(*)::text AS buy_attempts,
           COUNT(*) FILTER (WHERE audit.outcome = 'EXECUTED')::text AS executed_entries,
           COUNT(*) FILTER (WHERE audit.outcome = 'DUPLICATE')::text AS duplicate_attempts,
           COUNT(*) FILTER (
             WHERE audit.outcome = 'SKIPPED'
               AND audit.reason_code IN ('STRATEGY_POSITION_LIMIT', 'MAX_OPEN_POSITIONS')
           )::text AS position_limit_blocks,
           COUNT(*) FILTER (
             WHERE audit.outcome = 'SKIPPED'
               AND audit.reason_code IN ('POSITION_ALREADY_OPEN', 'MARKET_OCCUPIED_BY_OTHER_STRATEGY')
           )::text AS market_occupancy_blocks,
           COUNT(*) FILTER (
             WHERE audit.outcome = 'SKIPPED'
               AND audit.reason_code NOT IN (
                 'STRATEGY_POSITION_LIMIT', 'MAX_OPEN_POSITIONS',
                 'POSITION_ALREADY_OPEN', 'MARKET_OCCUPIED_BY_OTHER_STRATEGY'
               )
           )::text AS other_skipped_entries
    FROM public."AI_Crypto_Bot_Paper_Execution_Audit" AS audit
    JOIN public."AI_Crypto_Bot_AI_Decisions" AS decision
      ON decision.id = audit.decision_id
    WHERE audit.portfolio_id = $1::uuid
      AND audit.action = 'BUY'
      AND audit.evaluated_at >= $2::timestamptz
      AND audit.evaluated_at <= $3::timestamptz
      AND audit.strategy_version IS NOT NULL
    GROUP BY audit.strategy_version
  ),
  open_positions AS (
    SELECT strategy_version,
           COUNT(*)::text AS open_positions
    FROM public."AI_Crypto_Bot_Positions"
    WHERE portfolio_id = $1::uuid
      AND status = 'OPEN'
      AND strategy_version IS NOT NULL
    GROUP BY strategy_version
  ),
  closed_positions AS (
    SELECT position.strategy_version,
           COUNT(DISTINCT position.id)::text AS closed_positions
    FROM public."AI_Crypto_Bot_Positions" AS position
    JOIN public."AI_Crypto_Bot_Trades" AS sell
      ON sell.position_id = position.id
     AND sell.side = 'SELL'
     AND sell.created_at >= $2::timestamptz
     AND sell.created_at <= $3::timestamptz
    WHERE position.portfolio_id = $1::uuid
      AND position.status = 'CLOSED'
      AND position.strategy_version IS NOT NULL
    GROUP BY position.strategy_version
  ),
  strategy_versions AS (
    SELECT strategy_version FROM evaluated_buys
    UNION
    SELECT strategy_version FROM open_positions
    UNION
    SELECT strategy_version FROM closed_positions
  )
  SELECT version.strategy_version,
         COALESCE(attempts.buy_attempts, '0') AS buy_attempts,
         COALESCE(attempts.executed_entries, '0') AS executed_entries,
         COALESCE(attempts.duplicate_attempts, '0') AS duplicate_attempts,
         COALESCE(attempts.position_limit_blocks, '0') AS position_limit_blocks,
         COALESCE(attempts.market_occupancy_blocks, '0') AS market_occupancy_blocks,
         COALESCE(attempts.other_skipped_entries, '0') AS other_skipped_entries,
         COALESCE(open_positions.open_positions, '0') AS open_positions,
         COALESCE(closed_positions.closed_positions, '0') AS closed_positions
  FROM strategy_versions AS version
  LEFT JOIN evaluated_buys AS attempts
    ON attempts.strategy_version = version.strategy_version
  LEFT JOIN open_positions
    ON open_positions.strategy_version = version.strategy_version
  LEFT JOIN closed_positions
    ON closed_positions.strategy_version = version.strategy_version
  ORDER BY version.strategy_version
`;
const ANALYTICS_LINKED_DECISIONS_SQL = `
  SELECT id, symbol, decision, confidence, indicators,
         strategy_name, strategy_version, created_at
  FROM public."AI_Crypto_Bot_AI_Decisions"
  WHERE id = ANY($1::uuid[])
    AND created_at >= $2::timestamptz
    AND created_at <= $3::timestamptz
  ORDER BY symbol ASC, created_at ASC, id ASC
  LIMIT $4
`;
const ANALYTICS_SNAPSHOTS_SQL = `
  WITH period_snapshots AS (
    SELECT id, portfolio_id, portfolio_value, available_balance, open_positions,
           captured_at, snapshot_order
    FROM public."AI_Crypto_Bot_Portfolio_Snapshots"
    WHERE portfolio_id = $1::uuid
      AND captured_at >= $2::timestamptz
      AND captured_at <= $3::timestamptz
    ORDER BY captured_at ASC, snapshot_order ASC
    LIMIT $4
  ),
  baseline_snapshot AS (
    SELECT id, portfolio_id, portfolio_value, available_balance, open_positions,
           captured_at, snapshot_order
    FROM public."AI_Crypto_Bot_Portfolio_Snapshots"
    WHERE portfolio_id = $1::uuid
      AND captured_at < $2::timestamptz
    ORDER BY captured_at DESC, snapshot_order DESC
    LIMIT 1
  )
  SELECT * FROM baseline_snapshot
  UNION ALL
  SELECT * FROM period_snapshots
  ORDER BY captured_at ASC, snapshot_order ASC
  LIMIT $5
`;
const ANALYTICS_SOURCE_COUNTS_SQL = `
  WITH hour_bounds AS (
    SELECT date_trunc('hour', $2::timestamptz, 'UTC') AS first_hour,
           date_trunc('hour', $3::timestamptz, 'UTC') AS last_hour
  )
  SELECT
    (SELECT COUNT(*) FROM public."AI_Crypto_Bot_Positions"
     WHERE portfolio_id = $1::uuid)::text AS positions,
    (SELECT COUNT(*) FROM public."AI_Crypto_Bot_Trades"
     WHERE portfolio_id = $1::uuid
       AND created_at >= $2::timestamptz AND created_at <= $3::timestamptz)::text
      AS trades,
    ((
      SELECT COALESCE(SUM(summary.decision_count), 0)
      FROM public."AI_Crypto_Bot_Decision_Summary_Hours" AS summary
      CROSS JOIN hour_bounds
      WHERE summary.dimension = 'total'
        AND summary.hour_start >= hour_bounds.first_hour + interval '1 hour'
        AND summary.hour_start < hour_bounds.last_hour
    ) + (
      SELECT COUNT(*)
      FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
      CROSS JOIN hour_bounds
      WHERE decision.created_at >= $2::timestamptz
        AND decision.created_at <= $3::timestamptz
        AND (
          decision.created_at < hour_bounds.first_hour + interval '1 hour'
          OR decision.created_at >= hour_bounds.last_hour
        )
    ))::text
      AS decisions,
    (SELECT COUNT(*) FROM public."AI_Crypto_Bot_Portfolio_Snapshots"
     WHERE portfolio_id = $1::uuid
       AND captured_at >= $2::timestamptz AND captured_at <= $3::timestamptz)::text
      AS snapshots,
    (SELECT COUNT(*) FROM public."AI_Crypto_Bot_Shadow_Exit_Scenarios" AS scenario
     WHERE scenario.portfolio_id = $1::uuid
       AND (
         scenario.position_opened_at BETWEEN $2::timestamptz AND $3::timestamptz
         OR scenario.actual_closed_at BETWEEN $2::timestamptz AND $3::timestamptz
         OR scenario.last_evaluated_at BETWEEN $2::timestamptz AND $3::timestamptz
       ))::text AS shadow_exit_scenarios,
    (SELECT COUNT(*) FROM public."AI_Crypto_Bot_Shadow_Exit_Events" AS event
     JOIN public."AI_Crypto_Bot_Shadow_Exit_Scenarios" AS scenario
       ON scenario.id = event.scenario_id
     WHERE scenario.portfolio_id = $1::uuid
       AND event.event_at >= $2::timestamptz AND event.event_at <= $3::timestamptz)::text
      AS shadow_exit_events
`;
const ANALYTICS_SHADOW_EXIT_SQL = `
  SELECT scenario.symbol,
         scenario.rule_id,
         scenario.rule_version,
         scenario.status,
         scenario.data_quality_status,
         scenario.modeled_net_pnl,
         scenario.actual_net_pnl,
         scenario.actual_closed_at,
         scenario.position_opened_at
  FROM public."AI_Crypto_Bot_Shadow_Exit_Scenarios" AS scenario
  WHERE scenario.portfolio_id = $1::uuid
    AND (
      scenario.position_opened_at BETWEEN $2::timestamptz AND $3::timestamptz
      OR scenario.actual_closed_at BETWEEN $2::timestamptz AND $3::timestamptz
      OR scenario.last_evaluated_at BETWEEN $2::timestamptz AND $3::timestamptz
    )
  ORDER BY scenario.symbol ASC, scenario.rule_id ASC, scenario.position_opened_at ASC
  LIMIT $4
`;
const ANALYTICS_RUN_HISTORY_SQL = `
  SELECT id, calculation_version, period, period_start, period_end, generated_at,
         source_counts, analytics_summary, insights
  FROM public."AI_Crypto_Bot_Analytics_Runs"
  WHERE generated_at >= $1::timestamptz
    AND generated_at <= $2::timestamptz
    AND ($4::timestamptz IS NULL OR generated_at >= $4::timestamptz)
  ORDER BY generated_at DESC, id DESC
  LIMIT $3
`;
const LATEST_ANALYTICS_RUN_SQL = `
  SELECT id, calculation_version, period, period_start, period_end, generated_at,
         source_counts, analytics_summary, insights
  FROM public."AI_Crypto_Bot_Analytics_Runs"
  WHERE period = $1::text
    AND period_end < $2::timestamptz
    AND ($3::timestamptz IS NULL OR generated_at >= $3::timestamptz)
  ORDER BY period_end DESC, generated_at DESC, id DESC
  LIMIT 1
`;
const MONITORING_SQL = `
  SELECT
    pg_database_size(current_database())::text AS database_size_bytes,
    COALESCE((
      SELECT n_live_tup
      FROM pg_stat_user_tables
      WHERE schemaname = 'public' AND relname = 'AI_Crypto_Bot_Candles'
    ), 0)::text AS candle_count_estimate,
    COALESCE((
      SELECT n_live_tup
      FROM pg_stat_user_tables
      WHERE schemaname = 'public' AND relname = 'AI_Crypto_Bot_AI_Decisions'
    ), 0)::text AS decision_count_estimate,
    COALESCE((
      SELECT n_live_tup
      FROM pg_stat_user_tables
      WHERE schemaname = 'public' AND relname = 'AI_Crypto_Bot_Trades'
    ), 0)::text AS trade_count_estimate,
    COALESCE((
      SELECT n_live_tup
      FROM pg_stat_user_tables
      WHERE schemaname = 'public' AND relname = 'AI_Crypto_Bot_Positions'
    ), 0)::text AS position_count_estimate
`;
// Trade history strategy filter: the version suffix is stable across version bumps. null = no filter.
const HISTORY_STRATEGY_PATTERNS = Object.freeze({
  all: null,
  "crash-rebound": Object.freeze(["%-crash-rebound"]),
  "deep-dip": Object.freeze(["%-deep-dip"]),
  "trend-pullback": Object.freeze(["%-trend-pullback"]),
  "squeeze-breakout": Object.freeze(["%-squeeze-breakout"]),
  "ai-trader": Object.freeze(["%-ai-trader"]),
  other: Object.freeze(["%-crash-rebound", "%-deep-dip", "%-trend-pullback", "%-squeeze-breakout", "%-ai-trader"])
});
const HISTORY_SORTS = Object.freeze({
  newest: "trade.created_at DESC, trade.id DESC",
  oldest: "trade.created_at ASC, trade.id ASC",
  market: "trade.symbol ASC, trade.created_at DESC, trade.id DESC",
  action: "trade.side ASC, trade.created_at DESC, trade.id DESC",
  "price-high": "trade.price DESC, trade.created_at DESC, trade.id DESC",
  "price-low": "trade.price ASC, trade.created_at DESC, trade.id DESC",
  "quantity-high": "trade.quantity DESC, trade.created_at DESC, trade.id DESC",
  "quantity-low": "trade.quantity ASC, trade.created_at DESC, trade.id DESC",
  "fees-high": "trade.fees DESC, trade.created_at DESC, trade.id DESC",
  "fees-low": "trade.fees ASC, trade.created_at DESC, trade.id DESC",
  "pnl-high": "trade.realized_pnl DESC, trade.created_at DESC, trade.id DESC",
  "pnl-low": "trade.realized_pnl ASC, trade.created_at DESC, trade.id DESC"
});
const BENCHMARK_SNAPSHOTS_SQL = `
  SELECT captured_at, portfolio_value, available_balance
  FROM (
    SELECT DISTINCT ON (date_trunc('hour', captured_at))
           captured_at, portfolio_value, available_balance
    FROM public."AI_Crypto_Bot_Portfolio_Snapshots"
    WHERE portfolio_id = $1::uuid AND captured_at >= $2::timestamptz AND captured_at <= $3::timestamptz
    ORDER BY date_trunc('hour', captured_at), captured_at DESC, snapshot_order DESC
  ) AS hourly
  UNION ALL
  SELECT edge.captured_at, edge.portfolio_value, edge.available_balance
  FROM unnest($4::timestamptz[]) AS boundary(moment)
  CROSS JOIN LATERAL (
    SELECT captured_at, portfolio_value, available_balance
    FROM public."AI_Crypto_Bot_Portfolio_Snapshots"
    WHERE portfolio_id = $1::uuid AND captured_at <= boundary.moment
    ORDER BY captured_at DESC, snapshot_order DESC
    LIMIT 1
  ) AS edge
  ORDER BY captured_at ASC
`;

const BENCHMARK_SELLS_SQL = `
  SELECT created_at, realized_pnl
  FROM public."AI_Crypto_Bot_Trades"
  WHERE portfolio_id = $1::uuid AND side = 'SELL' AND created_at >= $2::timestamptz
  ORDER BY created_at ASC
`;

const BENCHMARK_PRICES_SQL = `
  SELECT boundary.moment AS boundary, candle.symbol, candle.close
  FROM unnest($1::timestamptz[]) AS boundary(moment)
  CROSS JOIN LATERAL (
    SELECT DISTINCT ON (candles.symbol) candles.symbol, candles.close
    FROM public."AI_Crypto_Bot_Candles" AS candles
    JOIN public."AI_Crypto_Bot_Watched_Markets" AS market
      ON market.symbol = candles.symbol AND market.enabled IS TRUE
    WHERE candles."interval" = '1h'
      AND candles."timestamp" <= boundary.moment - interval '1 hour'
      AND candles."timestamp" > boundary.moment - interval '4 hours'
    ORDER BY candles.symbol, candles."timestamp" DESC
  ) AS candle
`;

export class DashboardRepository {
  // readTradingMode: () => "PAPER" | "LIVE". Every dashboard read follows the active trading mode,
  // so live mode never shows paper data and the other way round. A read failure propagates.
  constructor(pool, { logger = console, readTradingMode = async () => "PAPER" } = {}) {
    if (!pool || typeof pool.connect !== "function") {
      throw new TypeError("A PostgreSQL pool is required.");
    }
    this.pool = pool;
    this.logger = logger;
    this.readTradingMode = readTradingMode;
  }

  async #profileId() {
    return (await this.readTradingMode()) === "LIVE" ? LIVE_PROFILE_ID : SYSTEM_PROFILE_ID;
  }

  async getSystemDashboardData({ recentTradeLimit = 10, snapshotLimit = 100 } = {}) {
    const portfolioResult = await queryReadOnly(
      this.pool,
      PORTFOLIO_SQL,
      [await this.#profileId()],
      { logger: this.logger, operationName: "analytics_portfolio" }
    );
    if (portfolioResult.rows.length > 1) {
      throw new RepositoryDataError("multiple system portfolios");
    }

    const portfolioRow = portfolioResult.rows[0];
    if (!portfolioRow) {
      return {
        portfolio: emptyPortfolio(),
        openPositions: { count: 0, items: [] },
        openPositionAiStatus: { count: 0, items: [] },
        recentTrades: { count: 0, items: [] },
        portfolioSnapshots: [],
        emergencyState: { status: "NORMAL" },
        lastMarketDataAt: null
      };
    }

    const portfolioId = portfolioRow.id;
    const optionalRead = (sql, params, operationName) => queryReadOnly(
      this.pool,
      sql,
      params,
      { logger: this.logger, operationName }
    ).catch((error) => {
      this.logger?.warn?.(JSON.stringify({
        event: "dashboard_optional_read_failed",
        component: "dashboard-repository",
        operationName,
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      return null;
    });
    const [
      positionsResult,
      tradesResult,
      snapshotsResult,
      metricsResult,
      emergencyResult,
      marketResult,
      rejectedResult,
      regimeResult
    ] =
      await Promise.all([
        queryReadOnly(this.pool, OPEN_POSITIONS_SQL, [portfolioId], { logger: this.logger }),
        queryReadOnly(
          this.pool,
          RECENT_TRADES_SQL,
          [portfolioId, recentTradeLimit],
          { logger: this.logger }
        ),
        queryReadOnly(
          this.pool,
          PORTFOLIO_SNAPSHOTS_SQL,
          [portfolioId, snapshotLimit],
          { logger: this.logger }
        ),
        queryReadOnly(this.pool, PORTFOLIO_METRICS_SQL, [portfolioId], { logger: this.logger }),
        queryReadOnly(this.pool, LATEST_EMERGENCY_SQL, [], { logger: this.logger }),
        queryReadOnly(
          this.pool,
          `SELECT MAX(captured_at) AS captured_at
           FROM public."AI_Crypto_Bot_Market_Data"`,
          [],
          { logger: this.logger }
        ),
        optionalRead(LATEST_REJECTED_TRADE_SQL, [portfolioId], "dashboard_latest_rejected_trade"),
        optionalRead(TRADING_REGIME_SQL, [], "dashboard_trading_regime")
      ]);

    const positions = positionsResult.rows.map(normalizePosition);
    const trades = tradesResult.rows.map(normalizeTrade);
    const snapshots = snapshotsResult.rows.map(normalizeSnapshot).reverse();
    const metrics = metricsResult.rows[0] || {};
    const startingBalance = readFiniteNumber(portfolioRow.starting_balance, "starting balance");
    const portfolioValue = readFiniteNumber(portfolioRow.portfolio_value, "portfolio value");
    const availableBalance = readFiniteNumber(
      portfolioRow.available_balance,
      "available balance"
    );
    const realizedPnl = readFiniteNumber(metrics.realized_pnl ?? 0, "realized P&L");
    const wins = readCount(metrics.wins, "winning trade count");
    const closedTrades = readCount(metrics.closed_trades, "closed trade count");
    const executionCount = readCount(metrics.execution_count, "trade execution count");
    const tradeCount = readCount(metrics.trade_count, "trade count");
    const latestEmergency = emergencyResult.rows[0];
    const currentMarketAt = marketResult.rows[0]?.captured_at;

    return {
      portfolio: {
        count: 1,
        startingBalance,
        startedAt: portfolioRow.created_at ? new Date(portfolioRow.created_at).toISOString() : null,
        portfolioValue,
        totalPnl: portfolioValue - startingBalance,
        realizedPnl,
        unrealizedPnl: positions.reduce((sum, item) => sum + item.unrealized_pnl, 0),
        dailyPnl: readFiniteNumber(metrics.daily_pnl ?? 0, "daily P&L"),
        dailyPnlTradeCount: readCount(metrics.daily_pnl_trade_count, "daily trade count"),
        weeklyPnl: readFiniteNumber(metrics.weekly_pnl ?? 0, "weekly P&L"),
        availableBalance,
        // Realized profit is locked: the bot only ever invests the starting capital (capital.mjs).
        lockedProfit: lockedProfitOf(startingBalance, availableBalance, positions),
        usableCapital: usableCapitalOf(startingBalance, availableBalance, positions),
        winRate: closedTrades ? (wins / closedTrades) * 100 : null,
        winRateTradeCount: closedTrades
      },
      openPositions: { count: positions.length, items: positions },
      openPositionAiStatus: {
        count: positions.length,
        items: positions.map((position) => ({
          symbol: position.symbol,
          amount: position.amount,
          entry_price: position.entry_price,
          current_price: position.current_price,
          unrealized_pnl: position.unrealized_pnl,
          current_market_price: position.current_market_price,
          current_market_captured_at: position.current_market_captured_at ?? null,
          latestAiDecision: position.latest_ai_decision
            ? {
              decision: position.latest_ai_decision,
              confidence: position.latest_ai_confidence,
              marketStrength: position.latest_ai_indicators?.marketStrength ?? null,
              directionalAlignment: readDirectionalAlignment(position.latest_ai_indicators),
              strategyIndicators: position.latest_ai_indicators,
              strategyName: position.latest_ai_strategy_name,
              strategyVersion: position.latest_ai_strategy_version,
              reason: position.latest_ai_reason,
              created_at: position.latest_ai_created_at
            }
            : null
        }))
      },
      recentTrades: { count: executionCount, tradeCount, items: trades },
      portfolioSnapshots: snapshots,
      latestRejectedTrade: normalizeLatestRejectedTrade(rejectedResult?.rows?.[0]),
      tradingRegime: normalizeTradingRegime(regimeResult?.rows?.[0]),
      emergencyState: latestEmergency
        ? {
          status: latestEmergency.status,
          reason: latestEmergency.reason,
          created_at: readTimestamp(latestEmergency.created_at, "emergency-state timestamp")
        }
        : { status: "NORMAL" },
      lastMarketDataAt: currentMarketAt
        ? readTimestamp(currentMarketAt, "latest market-data timestamp")
        : null
    };
  }

  async getShadowExitScenarios({ limit = 350 } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 350) {
      throw new TypeError("The shadow-exit row limit must be between 1 and 350.");
    }

    const portfolioId = await this.#systemPortfolioId();
    if (!portfolioId) {
      return Object.freeze({ status: "AVAILABLE", positions: Object.freeze([]) });
    }
    const result = await queryReadOnly(
      this.pool,
      SHADOW_EXIT_SCENARIOS_SQL,
      [portfolioId, limit],
      { logger: this.logger }
    );
    return normalizeShadowExitScenarios(result.rows);
  }

  async getTradeHistory({
    page = 1,
    side = "all",
    period = "all",
    strategy = "all",
    search = "",
    sort = "newest",
    now = new Date(),
    pageSize = 25
  } = {}) {
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize)
      || pageSize < 1 || pageSize > 100 || !Object.hasOwn(HISTORY_SORTS, sort)
      || !["all", "BUY", "SELL"].includes(side)
      || !["all", "24h", "7d", "30d"].includes(period)
      || !Object.hasOwn(HISTORY_STRATEGY_PATTERNS, strategy)
      || typeof search !== "string" || search.length > 80
      || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TypeError("Trade history filters are invalid.");
    }

    const portfolioResult = await queryReadOnly(
      this.pool,
      PORTFOLIO_SQL,
      [await this.#profileId()],
      { logger: this.logger }
    );
    if (portfolioResult.rows.length > 1) {
      throw new RepositoryDataError("multiple system portfolios");
    }
    const portfolioId = portfolioResult.rows[0]?.id;
    if (!portfolioId) {
      return emptyTradeHistory(page, pageSize);
    }

    const periodMs = period === "all" ? null : {
      "24h": 24 * 60 * 60 * 1000,
      "7d": 7 * 24 * 60 * 60 * 1000,
      "30d": 30 * 24 * 60 * 60 * 1000
    }[period];
    const cutoff = periodMs === null ? null : new Date(now.getTime() - periodMs).toISOString();
    const sideFilter = side === "all" ? null : side;
    const searchFilter = search.trim() ? `%${escapeLike(search.trim())}%` : null;
    // The strategy that opened the position (the closing trade carries the same owner); "other" = every older strategy.
    const strategyPatterns = HISTORY_STRATEGY_PATTERNS[strategy];
    const filters = [portfolioId, sideFilter, cutoff, searchFilter, strategyPatterns, strategy === "other"];
    const where = `trade.portfolio_id = $1::uuid
      AND ($2::text IS NULL OR trade.side = $2::text)
      AND ($3::timestamptz IS NULL OR trade.created_at >= $3::timestamptz)
      AND ($4::text IS NULL OR trade.symbol ILIKE $4::text ESCAPE '\\')
      AND ($5::text[] IS NULL OR (COALESCE(position.strategy_version, trade.strategy_version, '') LIKE ANY($5::text[])) <> $6::boolean)`;

    const [countResult, statsResult] = await Promise.all([
      queryReadOnly(
        this.pool,
        `WITH filtered_trades AS (
           SELECT trade.id, trade.position_id, trade.side
           FROM public."AI_Crypto_Bot_Trades" AS trade
           LEFT JOIN public."AI_Crypto_Bot_Positions" AS position
             ON position.id = trade.position_id
            AND position.portfolio_id = trade.portfolio_id
           WHERE ${where}
         ),
         sell_outcomes AS (
           SELECT COALESCE(position_id::text, 'trade:' || id::text) AS outcome_key
           FROM filtered_trades
           WHERE side = 'SELL'
           GROUP BY 1
         )
         SELECT
           (SELECT COUNT(*)::integer FROM filtered_trades) AS total_count,
           (
             (SELECT COUNT(*) FROM filtered_trades WHERE side = 'BUY')
             + (SELECT COUNT(*) FROM sell_outcomes)
           )::integer AS trade_count`,
        filters,
        { logger: this.logger }
      ),
      queryReadOnly(
        this.pool,
        `WITH sell_outcomes AS (
           SELECT COALESCE(position_id::text, 'trade:' || id::text) AS outcome_key,
                  SUM(realized_pnl) AS realized_pnl
           FROM public."AI_Crypto_Bot_Trades"
           WHERE portfolio_id = $1::uuid AND side = 'SELL'
           GROUP BY 1
         )
         SELECT COUNT(*)::integer AS closed_trades,
                COUNT(*) FILTER (WHERE realized_pnl > 0)::integer AS winning_trades,
                COUNT(*) FILTER (WHERE realized_pnl < 0)::integer AS losing_trades,
                AVG(realized_pnl) FILTER (WHERE realized_pnl > 0) AS average_profit,
                AVG(realized_pnl) FILTER (WHERE realized_pnl < 0) AS average_loss,
                MAX(realized_pnl) AS best_trade,
                MIN(realized_pnl) AS worst_trade
         FROM sell_outcomes`,
        [portfolioId],
        { logger: this.logger }
      )
    ]);
    const totalCount = readCount(countResult.rows[0]?.total_count ?? 0, "trade history count");
    const tradeCount = readCount(countResult.rows[0]?.trade_count ?? 0, "trade history trade count");
    const offset = (page - 1) * pageSize;
    const itemsResult = await queryReadOnly(
      this.pool,
      `SELECT trade.id, trade.position_id,
              COALESCE(position.strategy_version, trade.strategy_version) AS strategy_version,
              trade.symbol, trade.side, trade.price, trade.quantity, trade.fees,
              trade.realized_pnl, trade.execution_reason, trade.created_at,
              position.entry_price, position.target_price, position.stop_price,
              position.expiry_timestamp, position.target_net_profit_pct,${ENTRY_ORIGIN_SELECT}${SHADOW_SELECT}${TURN_SELECT}
       FROM public."AI_Crypto_Bot_Trades" AS trade
       LEFT JOIN public."AI_Crypto_Bot_Positions" AS position
         ON position.id = trade.position_id
        AND position.portfolio_id = trade.portfolio_id${ENTRY_ORIGIN_JOIN}${SHADOW_JOIN}${TURN_JOIN}
       WHERE ${where}
       ORDER BY ${HISTORY_SORTS[sort]}
       LIMIT $7 OFFSET $8`,
      [...filters, pageSize, offset],
      { logger: this.logger }
    );
    const statsRow = statsResult.rows[0] || {};
    return {
      page,
      pageSize,
      totalCount,
      tradeCount,
      totalPages: totalCount === 0 ? 0 : Math.ceil(totalCount / pageSize),
      items: itemsResult.rows.map(normalizeTrade),
      stats: {
        closedTrades: readCount(statsRow.closed_trades ?? 0, "closed trade count"),
        winningTrades: readCount(statsRow.winning_trades ?? 0, "winning trade count"),
        losingTrades: readCount(statsRow.losing_trades ?? 0, "losing trade count"),
        averageProfit: readNullableNumber(statsRow.average_profit, "average profit"),
        averageLoss: readNullableNumber(statsRow.average_loss, "average loss"),
        bestTrade: readNullableNumber(statsRow.best_trade, "best trade"),
        worstTrade: readNullableNumber(statsRow.worst_trade, "worst trade")
      }
    };
  }

  async getWeeklyBenchmark({ weeks = 4, now = new Date() } = {}) {
    const windows = benchmarkWindows(now, weeks);
    const boundaries = [windows[0].start, ...windows.map(({ end }) => end)];
    const boundaryIso = boundaries.map((moment) => moment.toISOString());

    const portfolioResult = await queryReadOnly(
      this.pool,
      PORTFOLIO_SQL,
      [await this.#profileId()],
      { logger: this.logger, operationName: "benchmark_portfolio" }
    );
    if (portfolioResult.rows.length !== 1) {
      throw new RepositoryDataError("benchmark requires exactly one system portfolio");
    }
    const portfolioId = portfolioResult.rows[0].id;
    const [snapshotResult, tradeResult, priceResult] = await Promise.all([
      queryReadOnly(this.pool, BENCHMARK_SNAPSHOTS_SQL,
        [portfolioId, boundaryIso[0], boundaryIso[boundaryIso.length - 1], boundaryIso],
        { logger: this.logger, operationName: "benchmark_snapshots" }),
      queryReadOnly(this.pool, BENCHMARK_SELLS_SQL, [portfolioId, boundaryIso[0]],
        { logger: this.logger, operationName: "benchmark_trades" }),
      queryReadOnly(this.pool, BENCHMARK_PRICES_SQL, [boundaryIso],
        { logger: this.logger, operationName: "benchmark_prices" })
    ]);

    const seen = new Set();
    const snapshots = [];
    for (const row of snapshotResult.rows) {
      const capturedAt = new Date(row.captured_at);
      const key = capturedAt.toISOString();
      const portfolioValue = Number(row.portfolio_value);
      const availableBalance = Number(row.available_balance);
      if (seen.has(key)) {
        continue;
      }
      if (!Number.isFinite(capturedAt.getTime()) || !Number.isFinite(portfolioValue)
        || !Number.isFinite(availableBalance)) {
        throw new RepositoryDataError("benchmark snapshot is invalid");
      }
      seen.add(key);
      snapshots.push({ capturedAt, portfolioValue, availableBalance });
    }
    snapshots.sort((left, right) => left.capturedAt - right.capturedAt);

    const prices = {};
    for (const iso of boundaryIso) {
      prices[iso] = new Map();
    }
    for (const row of priceResult.rows) {
      const price = Number(row.close);
      const key = new Date(row.boundary).toISOString();
      if (prices[key] && Number.isFinite(price) && price > 0) {
        prices[key].set(row.symbol, price);
      }
    }
    const closedTrades = tradeResult.rows.map((row) => ({
      createdAt: new Date(row.created_at),
      realizedPnl: Number(row.realized_pnl)
    }));
    return buildWeeklyBenchmark({ now, weeks, snapshots, closedTrades, prices });
  }

  async getAnalytics({ period = "30d", now = new Date() } = {}) {
    if (!SUPPORTED_DASHBOARD_ANALYTICS_PERIODS.includes(period)
      || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TypeError("Analytics filters are invalid.");
    }
    const portfolioResult = await queryReadOnly(
      this.pool,
      PORTFOLIO_SQL,
      [await this.#profileId()],
      { logger: this.logger }
    );
    if (portfolioResult.rows.length > 1) {
      throw new RepositoryDataError("multiple system portfolios");
    }
    const portfolioRow = portfolioResult.rows[0];
    const periodStart = new Date(
      now.getTime() - (period === "30d" ? 30 : period === "90d" ? 90 : 365) * 86400000
    ).toISOString();
    if (!portfolioRow) {
      return buildDashboardAnalytics({
        period,
        now,
        portfolio: null,
        positions: [],
        trades: [],
        decisions: [],
        snapshots: [],
        sourceCounts: null
      });
    }

    const periodEnd = now.toISOString();
    // Keep this endpoint within the small PostgreSQL pool. Running seven reads in
    // parallel queues two behind the default four connections and can exceed
    // PG_CONNECTION_TIMEOUT_MS before those queries begin.
    const analyticsQueries = [
      ["analytics_positions", ANALYTICS_POSITIONS_SQL,
        [portfolioRow.id, MAX_ANALYTICS_ROWS + 1]],
      ["analytics_trades", ANALYTICS_TRADES_SQL,
        [portfolioRow.id, periodStart, periodEnd, MAX_ANALYTICS_ROWS + 1]],
      ["analytics_decision_summary", ANALYTICS_DECISION_SUMMARY_SQL, [periodStart, periodEnd]],
      ["analytics_strategy_activity", ANALYTICS_STRATEGY_ACTIVITY_SQL,
        [portfolioRow.id, periodStart, periodEnd]],
      ["analytics_snapshots", ANALYTICS_SNAPSHOTS_SQL, [portfolioRow.id, periodStart, periodEnd,
        MAX_ANALYTICS_ROWS + 1, MAX_ANALYTICS_ROWS + 1]],
      ["analytics_source_counts", ANALYTICS_SOURCE_COUNTS_SQL,
        [portfolioRow.id, periodStart, periodEnd]],
      ["analytics_shadow_exits", ANALYTICS_SHADOW_EXIT_SQL, [portfolioRow.id, periodStart, periodEnd,
        MAX_ANALYTICS_ROWS + 1]]
    ];
    const analyticsResults = [];
    for (const [operationName, sql, values] of analyticsQueries) {
      analyticsResults.push(await queryReadOnly(
        this.pool,
        sql,
        values,
        { logger: this.logger, operationName }
      ));
    }
    const [positionsResult, tradesResult, decisionSummaryResult, strategyActivityResult,
      snapshotsResult, sourceCountsResult, shadowExitResult] = analyticsResults;
    for (const [name, result] of [
      ["positions", positionsResult],
      ["trades", tradesResult],
      ["snapshots", snapshotsResult],
      ["shadow exits", shadowExitResult]
    ]) {
      if (result.rows.length > MAX_ANALYTICS_ROWS + 1) {
        throw new RepositoryDataError(`analytics ${name} exceeded the query guard`);
      }
    }
    if (decisionSummaryResult.rows.length > MAX_ANALYTICS_ROWS) {
      throw new RepositoryDataError("analytics decision groups exceed the bounded query limit");
    }
    const portfolio = {
      starting_balance: readFiniteNumber(portfolioRow.starting_balance, "starting balance"),
      portfolio_value: readFiniteNumber(portfolioRow.portfolio_value, "portfolio value")
    };
    const positions = positionsResult.rows.slice(0, MAX_ANALYTICS_ROWS).map((row) => {
      if (!["OPEN", "CLOSED"].includes(row.status) || typeof row.symbol !== "string") {
        throw new RepositoryDataError("invalid analytics position");
      }
      const position = {
        id: row.id,
        symbol: row.symbol,
        status: row.status,
        unrealized_pnl: readFiniteNumber(row.unrealized_pnl, "position unrealized P&L"),
        strategy_version: row.strategy_version || "legacy-unknown"
      };
      if (position.strategy_version === "3.2.0-inventory-scalper") {
        position.entry_price = readFiniteNumber(row.entry_price, "scalper entry price");
        position.target_price = readFiniteNumber(row.target_price, "scalper target price");
        position.stop_price = readFiniteNumber(row.stop_price, "scalper stop price");
        position.expiry_timestamp = readTimestamp(row.expiry_timestamp, "scalper expiry");
        position.target_net_profit_pct = readFiniteNumber(
          row.target_net_profit_pct,
          "scalper target net profit"
        );
      }
      return position;
    });
    const trades = tradesResult.rows.slice(0, MAX_ANALYTICS_ROWS).map(normalizeTrade);
    const decisionSummary = normalizeAnalyticsDecisionSummary(decisionSummaryResult.rows);
    if (decisionSummary.invalidCount !== 0) {
      throw new RepositoryDataError("analytics decision summary contains invalid source rows");
    }
    const strategyActivity = normalizeAnalyticsStrategyActivity(strategyActivityResult.rows);
    const decisionIds = [...new Set(trades
      .map(({ ai_decision_id }) => ai_decision_id)
      .filter((id) => typeof id === "string" && UUID_PATTERN.test(id)))];
    const decisionsResult = decisionIds.length === 0
      ? { rows: [] }
      : await queryReadOnly(
        this.pool,
        ANALYTICS_LINKED_DECISIONS_SQL,
        [decisionIds, periodStart, periodEnd, MAX_ANALYTICS_ROWS + 1],
        { logger: this.logger, operationName: "analytics_linked_decisions" }
      );
    const decisions = decisionsResult.rows.slice(0, MAX_ANALYTICS_ROWS)
      .map(normalizeAnalyticsDecision);
    const snapshots = snapshotsResult.rows.slice(0, MAX_ANALYTICS_ROWS).map(normalizeSnapshot);
    const sourceRow = sourceCountsResult.rows[0];
    if (!sourceRow) {
      throw new RepositoryDataError("analytics source counts are unavailable");
    }
    return buildDashboardAnalytics({
      period,
      now,
      portfolio,
      positions,
      trades,
      decisions,
      decisionSummary,
      strategyActivity,
      snapshots,
      sourceCounts: Object.freeze({
        positions: readCount(sourceRow.positions, "analytics position source count"),
        trades: readCount(sourceRow.trades, "analytics trade source count"),
        decisions: readCount(sourceRow.decisions, "analytics decision source count"),
        snapshots: readCount(sourceRow.snapshots, "analytics snapshot source count"),
        shadowExitScenarios: readCount(
          sourceRow.shadow_exit_scenarios,
          "analytics shadow scenario source count"
        ),
        shadowExitEvents: readCount(
          sourceRow.shadow_exit_events,
          "analytics shadow event source count"
        )
      }),
      shadowExitAnalytics: normalizeAnalyticsShadowRows(
        shadowExitResult.rows.slice(0, MAX_ANALYTICS_ROWS)
      ),
      truncatedSources: Object.freeze({
        positions: positionsResult.rows.length > MAX_ANALYTICS_ROWS,
        trades: tradesResult.rows.length > MAX_ANALYTICS_ROWS,
        linkedDecisions: decisionsResult.rows.length > MAX_ANALYTICS_ROWS,
        snapshots: snapshotsResult.rows.length > MAX_ANALYTICS_ROWS,
        shadowExitScenarios: shadowExitResult.rows.length > MAX_ANALYTICS_ROWS
      })
    });
  }

  async getAnalyticsRunHistory({ period = "30d", now = new Date(), limit = 50, since = null } = {}) {
    if (!SUPPORTED_DASHBOARD_ANALYTICS_PERIODS.includes(period)
      || !(now instanceof Date) || !Number.isFinite(now.getTime())
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new TypeError("Analytics history filters are invalid.");
    }
    const cutoff = new Date(now.getTime() - (period === "30d" ? 30 : period === "90d" ? 90 : 365)
      * 86400000).toISOString();
    const result = await queryReadOnly(
      this.pool,
      ANALYTICS_RUN_HISTORY_SQL,
      [cutoff, now.toISOString(), limit + 1, since instanceof Date ? since.toISOString() : null],
      { logger: this.logger, operationName: "analytics_run_history" }
    );
    if (result.rows.length > limit) {
      return Object.freeze({
        items: Object.freeze(result.rows.slice(0, limit).map(normalizeAnalyticsRun)),
        limit,
        truncated: true
      });
    }
    return Object.freeze({
      items: Object.freeze(result.rows.map(normalizeAnalyticsRun)),
      limit,
      truncated: false
    });
  }

  async getLatestAnalyticsRun({ period = "30d", before = new Date(), since = null } = {}) {
    if (!SUPPORTED_DASHBOARD_ANALYTICS_PERIODS.includes(period)
      || !(before instanceof Date) || !Number.isFinite(before.getTime())) {
      throw new TypeError("The analytics history lookup is invalid.");
    }
    const result = await queryReadOnly(
      this.pool,
      LATEST_ANALYTICS_RUN_SQL,
      [period, before.toISOString(), since instanceof Date ? since.toISOString() : null],
      { logger: this.logger, operationName: "analytics_latest_run" }
    );
    return result.rows[0] ? normalizeAnalyticsRun(result.rows[0]) : null;
  }

  async getMonitoringMetrics() {
    const result = await queryReadOnly(this.pool, MONITORING_SQL, [], { logger: this.logger });
    const row = result.rows[0];
    if (!row) {
      throw new RepositoryDataError("database monitoring metrics are unavailable");
    }
    return Object.freeze({
      databaseSizeBytes: readCount(row.database_size_bytes, "database size"),
      estimatedRows: Object.freeze({
        candles: readCount(row.candle_count_estimate, "candle row estimate"),
        decisions: readCount(row.decision_count_estimate, "decision row estimate"),
        trades: readCount(row.trade_count_estimate, "trade row estimate"),
        positions: readCount(row.position_count_estimate, "position row estimate")
      })
    });
  }

  async #systemPortfolioId() {
    const result = await queryReadOnly(
      this.pool,
      PORTFOLIO_SQL,
      [await this.#profileId()],
      { logger: this.logger }
    );
    if (result.rows.length > 1) {
      throw new RepositoryDataError("multiple system portfolios");
    }
    return result.rows[0]?.id || null;
  }
}

function emptyPortfolio() {
  return {
    count: 0,
    startingBalance: null,
    portfolioValue: null,
    totalPnl: null,
    realizedPnl: null,
    unrealizedPnl: null,
    dailyPnl: 0,
    dailyPnlTradeCount: 0,
    availableBalance: null,
    winRate: null,
    winRateTradeCount: 0
  };
}

function readCount(value, field) {
  const count = readFiniteNumber(value ?? 0, field);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new RepositoryDataError(`invalid ${field}`);
  }
  return count;
}

function readNullableNumber(value, field) {
  return value === null || value === undefined
    ? null
    : readFiniteNumber(value, field);
}

function emptyTradeHistory(page, pageSize) {
  return {
    page,
    pageSize,
    totalCount: 0,
    tradeCount: 0,
    totalPages: 0,
    items: [],
    stats: {
      closedTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      averageProfit: null,
      averageLoss: null,
      bestTrade: null,
      worstTrade: null
    }
  };
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function readDirectionalAlignment(indicators) {
  if (typeof indicators?.directionalAlignment === "boolean") {
    return indicators.directionalAlignment;
  }
  const hourlyDirection = indicators?.timeframes?.["1h"]?.trend?.direction;
  const dailyDirection = indicators?.timeframes?.["1d"]?.trend?.direction;
  const validDirections = ["bullish", "bearish", "sideways"];
  if (!validDirections.includes(hourlyDirection)
    || !validDirections.includes(dailyDirection)) {
    return null;
  }
  return hourlyDirection === dailyDirection && dailyDirection !== "sideways";
}

function usableCapitalOf(startingBalance, availableBalance, positions) {
  return computeCapital({ startingBalance, availableBalance, openPositions: positions }).usable;
}

function lockedProfitOf(startingBalance, availableBalance, positions) {
  return computeCapital({ startingBalance, availableBalance, openPositions: positions }).lockedProfit;
}

function normalizePosition(row) {
  for (const [field, value] of Object.entries({
    amount: row.amount,
    entry_price: row.entry_price,
    current_price: row.current_price,
    unrealized_pnl: row.unrealized_pnl
  })) {
    row[field] = readFiniteNumber(value, `position ${field}`);
  }
  if (typeof row.symbol !== "string" || row.status !== "OPEN") {
    throw new RepositoryDataError("invalid open position");
  }
  if (typeof row.opened_by_strategy_version !== "string"
    || row.opened_by_strategy_version.trim() === "") {
    throw new RepositoryDataError("open position strategy attribution is missing");
  }
  if (row.opened_by_strategy_version === "3.2.0-inventory-scalper") {
    for (const [field, value] of Object.entries({
      target_price: row.target_price,
      stop_price: row.stop_price,
      target_net_profit_pct: row.target_net_profit_pct
    })) {
      row[field] = readFiniteNumber(value, `Inventory Scalper position ${field}`);
    }
    row.expiry_timestamp = readTimestamp(
      row.expiry_timestamp,
      "Inventory Scalper position expiry"
    );
  }
  if (row.latest_ai_confidence !== null && row.latest_ai_confidence !== undefined) {
    row.latest_ai_confidence = readFiniteNumber(
      row.latest_ai_confidence,
      "AI decision confidence"
    );
    if (row.latest_ai_confidence < 0 || row.latest_ai_confidence > 100) {
      throw new RepositoryDataError("invalid AI decision confidence");
    }
  }
  if (row.current_market_price !== null) {
    row.current_market_price = readFiniteNumber(row.current_market_price, "market price");
    row.current_market_captured_at = readTimestamp(
      row.current_market_captured_at,
      "market snapshot timestamp"
    );
  }
  row.created_at = readTimestamp(row.created_at, "position timestamp");
  return row;
}

function normalizeShadowExitScenarios(rows) {
  const positions = new Map();
  for (const row of rows) {
    if (typeof row.position_id !== "string" || !UUID_PATTERN.test(row.position_id)
      || typeof row.symbol !== "string" || !["OPEN", "CLOSED"].includes(row.position_status)) {
      throw new RepositoryDataError("invalid shadow-exit position");
    }
    let position = positions.get(row.position_id);
    if (!position) {
      position = {
        id: row.position_id,
        symbol: row.symbol,
        isOpen: row.position_status === "OPEN",
        positionOpenedAt: readTimestamp(row.position_opened_at, "shadow position timestamp"),
        actualClosedAt: null,
        actualClosePrice: null,
        actualNetPnl: null,
        scenarios: []
      };
      positions.set(row.position_id, position);
    }

    if (row.actual_closed_at !== null && row.actual_closed_at !== undefined) {
      position.actualClosedAt = readTimestamp(row.actual_closed_at, "shadow actual-close timestamp");
      position.actualClosePrice = readNullableNumber(
        row.actual_close_price,
        "shadow actual-close price"
      );
      position.actualNetPnl = readNullableNumber(row.actual_net_pnl, "shadow actual net P&L");
    }
    if (row.scenario_id === null || row.scenario_id === undefined) {
      continue;
    }
    if (typeof row.scenario_id !== "string" || !UUID_PATTERN.test(row.scenario_id)
      || typeof row.rule_id !== "string" || typeof row.rule_version !== "string"
      || !["TRACKING", "TRIGGERED", "CLOSED_WITHOUT_TRIGGER"].includes(row.scenario_status)
      || !["AWAITING_FIRST_FRESH_MARK", "FRESH", "STALE", "INVALID", "UNAVAILABLE"]
        .includes(row.data_quality_status)
      || typeof row.trailing_armed !== "boolean") {
      throw new RepositoryDataError("invalid shadow-exit scenario");
    }
    const scenario = {
      id: row.scenario_id,
      rule_id: row.rule_id,
      rule_version: row.rule_version,
      parameters: normalizeJsonObject(row.parameters, "shadow scenario parameters"),
      status: row.scenario_status,
      data_quality_status: row.data_quality_status,
      tracking_started_at: readNullableTimestamp(
        row.tracking_started_at,
        "shadow tracking timestamp"
      ),
      last_evaluated_at: readTimestamp(row.last_evaluated_at, "shadow evaluation timestamp"),
      last_mark: readNullableNumber(row.last_mark, "shadow last mark"),
      last_mark_captured_at: readNullableTimestamp(
        row.last_mark_captured_at,
        "shadow last-mark timestamp"
      ),
      high_water_mark: readNullableNumber(row.high_water_mark, "shadow high-water mark"),
      trailing_armed: row.trailing_armed,
      activated_at: readNullableTimestamp(row.activated_at, "shadow activation timestamp"),
      triggered_at: readNullableTimestamp(row.triggered_at, "shadow trigger timestamp"),
      trigger_mark: readNullableNumber(row.trigger_mark, "shadow trigger mark"),
      modeled_exit_price: readNullableNumber(row.modeled_exit_price, "shadow exit price"),
      modeled_net_pnl: readNullableNumber(row.modeled_net_pnl, "shadow net P&L"),
      events: normalizeShadowExitEvents(row.events)
    };
    position.scenarios.push(Object.freeze(scenario));
  }

  return Object.freeze({
    status: "AVAILABLE",
    positions: Object.freeze([...positions.values()].map((position) =>
      Object.freeze({
        ...position,
        scenarios: Object.freeze(position.scenarios)
      })))
  });
}

function normalizeShadowExitEvents(value) {
  const events = typeof value === "string" ? parseJson(value, "shadow scenario events") : value;
  if (!Array.isArray(events) || events.length > 10) {
    throw new RepositoryDataError("invalid shadow scenario events");
  }
  return Object.freeze(events.map((event) => {
    if (!event || typeof event !== "object" || Array.isArray(event)
      || typeof event.event_type !== "string"
      || !["TRACKING_STARTED", "TRAILING_STOP_ARMED", "HYPOTHETICAL_TRIGGERED",
        "ACTUAL_POSITION_CLOSED", "DATA_QUALITY_CHANGED", "EVALUATION_FAILED"]
        .includes(event.event_type)
      || event.data_quality_status !== null
        && !["AWAITING_FIRST_FRESH_MARK", "FRESH", "STALE", "INVALID", "UNAVAILABLE"]
          .includes(event.data_quality_status)
      || event.error_code !== null
        && (typeof event.error_code !== "string" || !/^[0-9A-Z]{5,32}$/.test(event.error_code))) {
      throw new RepositoryDataError("invalid shadow-exit event");
    }
    return Object.freeze({
      event_type: event.event_type,
      event_at: readTimestamp(event.event_at, "shadow event timestamp"),
      observed_mark: readNullableNumber(event.observed_mark, "shadow event mark"),
      data_quality_status: event.data_quality_status,
      error_code: event.error_code
    });
  }));
}

function normalizeJsonObject(value, field) {
  const parsed = typeof value === "string" ? parseJson(value, field) : value;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new RepositoryDataError(`invalid ${field}`);
  }
  return Object.freeze({ ...parsed });
}

function parseJson(value, field) {
  try {
    return JSON.parse(value);
  } catch {
    throw new RepositoryDataError(`invalid ${field}`);
  }
}

function readNullableTimestamp(value, field) {
  return value === null || value === undefined ? null : readTimestamp(value, field);
}

function readExportTimestamp(value, field) {
  if (typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value)
    && Number.isFinite(Date.parse(value))) {
    return value;
  }
  return readTimestamp(value, field);
}

function normalizeLatestRejectedTrade(row) {
  if (!row || typeof row.symbol !== "string" || typeof row.reason_code !== "string"
    || !/^[A-Z0-9_]{1,64}$/.test(row.reason_code)
    || !["BUY", "SELL"].includes(row.action)) {
    return null;
  }
  return {
    symbol: row.symbol,
    action: row.action,
    reason_code: row.reason_code,
    strategy_version: typeof row.strategy_version === "string" ? row.strategy_version : null,
    evaluated_at: readExportTimestamp(row.evaluated_at, "rejected trade timestamp")
  };
}

function positiveOrNull(value) {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number > 0 ? number : null;
}

function normalizeTradingRegime(row) {
  const indicators = row?.indicators;
  if (!indicators || typeof indicators !== "object"
    || typeof indicators.regimeAvailable !== "boolean"
    || typeof indicators.regimeOn !== "boolean") {
    return null;
  }
  return {
    regimeAvailable: indicators.regimeAvailable,
    regimeBullish: indicators.regimeOn,
    btcClose: positiveOrNull(indicators.btcClose),
    btcAverage: positiveOrNull(indicators.btcSma144h),
    evaluatedAt: readExportTimestamp(row.created_at, "trading regime timestamp")
  };
}

function normalizeShadowExit(value) {
  if (!value || typeof value !== "object" || !Number.isInteger(value.reviews) || value.reviews < 1) {
    return null;
  }
  const number = (input) => (input === null || input === undefined || !Number.isFinite(Number(input)) ? null : Number(input));
  const exitAt = value.exitAt ? new Date(value.exitAt) : null;
  return {
    reviews: value.reviews,
    exitVotes: Number.isInteger(value.exitVotes) ? value.exitVotes : 0,
    lastVerdict: value.lastVerdict === "EXIT" ? "EXIT" : "HOLD",
    exitAt: exitAt && Number.isFinite(exitAt.getTime()) ? exitAt.toISOString() : null,
    exitPrice: number(value.exitPrice),
    exitPnlPct: number(value.exitPnlPct),
    exitReason: typeof value.exitReason === "string" ? value.exitReason.slice(0, 160) : null
  };
}

function normalizeTurnWarning(value) {
  if (!value || typeof value !== "object" || !Number.isInteger(value.reviews) || value.reviews < 1) {
    return null;
  }
  const number = (input) => (input === null || input === undefined || !Number.isFinite(Number(input)) ? null : Number(input));
  const warnAt = value.warnAt ? new Date(value.warnAt) : null;
  return {
    reviews: value.reviews,
    maxRisk: number(value.maxRisk),
    warnAt: warnAt && Number.isFinite(warnAt.getTime()) ? warnAt.toISOString() : null,
    warnPrice: number(value.warnPrice),
    warnRisk: number(value.warnRisk),
    warnNote: typeof value.warnNote === "string" ? value.warnNote.slice(0, 160) : null
  };
}

function normalizeTrade(row) {
  for (const field of ["price", "quantity", "fees", "realized_pnl"]) {
    row[field] = readFiniteNumber(row[field], `trade ${field}`);
  }
  if (row.position_id !== undefined && row.position_id !== null
    && (typeof row.position_id !== "string" || !UUID_PATTERN.test(row.position_id))) {
    throw new RepositoryDataError("invalid trade position identifier");
  }
  if (row.slippage !== undefined) {
    row.slippage = readFiniteNumber(row.slippage, "trade slippage");
  }
  if (typeof row.symbol !== "string" || !["BUY", "SELL"].includes(row.side)
    || typeof row.strategy_version !== "string" || row.strategy_version.trim() === "") {
    throw new RepositoryDataError("invalid trade row");
  }
  if (row.strategy_version === "3.2.0-inventory-scalper") {
    for (const field of [
      "entry_price",
      "target_price",
      "stop_price",
      "target_net_profit_pct"
    ]) {
      row[field] = readFiniteNumber(row[field], `Inventory Scalper trade ${field}`);
    }
    row.expiry_timestamp = readTimestamp(
      row.expiry_timestamp,
      "Inventory Scalper trade expiry"
    );
  }
  row.entry_origin = ["AI_CHOICE", "EXPERIMENT_PICK"].includes(row.entry_origin)
    ? row.entry_origin : null;
  row.shadow_exit = normalizeShadowExit(row.shadow_exit);
  row.turn_warning = normalizeTurnWarning(row.turn_warning);
  row.created_at = readExportTimestamp(row.created_at, "trade timestamp");
  return row;
}

function normalizeAnalyticsDecision(row) {
  const confidence = readFiniteNumber(row.confidence, "decision confidence");
  if (typeof row.symbol !== "string" || !row.symbol
    || !["BUY", "SELL", "HOLD", "WAIT"].includes(row.decision)
    || confidence < 0 || confidence > 100
    || ((row.strategy_name === null) !== (row.strategy_version === null))) {
    throw new RepositoryDataError("invalid analytics decision");
  }
  return {
    ...row,
    confidence,
    indicators: normalizeJsonObject(row.indicators, "analytics decision indicators"),
    created_at: readExportTimestamp(row.created_at, "decision timestamp")
  };
}

function normalizeAnalyticsDecisionSummary(rows) {
  const summary = {
    decisionCount: null,
    below50Count: null,
    below70Count: null,
    actions: [],
    confidenceBuckets: [],
    confidenceBands: [],
    confidenceBandsByAction: [],
    strategies: [],
    strategyVersions: [],
    strategyVersionBuyCounts: [],
    bySymbol: []
  };
  const allowedActions = new Set(["BUY", "SELL", "HOLD", "WAIT"]);
  const allowedBuckets = new Set(["70–75", "75–80", "80–85", "85+"]);
  const allowedBands = new Set(["[50,60)", "[60,70)", "[70,80)", "[80,90)", "[90,100]"]);
  const seen = new Set();
  let invalidCount = null;
  for (const row of rows) {
    const dimension = row.dimension;
    const label = row.label;
    const count = readCount(row.decision_count, "analytics decision count");
    const key = `${dimension}:${label ?? ""}`;
    if (seen.has(key)) {
      throw new RepositoryDataError("duplicate analytics decision summary group");
    }
    seen.add(key);
    if (dimension === "total" && label === null && summary.decisionCount === null) {
      summary.decisionCount = count;
    } else if (dimension === "below50" && label === null && summary.below50Count === null) {
      summary.below50Count = count;
    } else if (dimension === "below70" && label === null && summary.below70Count === null) {
      summary.below70Count = count;
    } else if (dimension === "invalid" && label === null && invalidCount === null) {
      invalidCount = count;
    } else if (dimension === "action"
      && typeof label === "string" && allowedActions.has(label)) {
      summary.actions.push({ label, decisionCount: count });
    } else if (dimension === "confidence"
      && typeof label === "string" && allowedBuckets.has(label)) {
      summary.confidenceBuckets.push({ label, decisionCount: count });
    } else if (dimension === "legacy-confidence"
      && typeof label === "string" && allowedBuckets.has(label)) {
      summary.confidenceBuckets.push({ label, decisionCount: count });
    } else if (dimension === "confidence"
      && typeof label === "string" && allowedBands.has(label)) {
      summary.confidenceBands.push({ label, decisionCount: count });
    } else if (dimension === "confidence-action" && typeof label === "string") {
      const separatorIndex = label.indexOf("|");
      const action = label.slice(0, separatorIndex);
      const bandLabel = label.slice(separatorIndex + 1);
      if (separatorIndex < 1 || !allowedActions.has(action) || !allowedBands.has(bandLabel)) {
        throw new RepositoryDataError("invalid action confidence-band summary group");
      }
      summary.confidenceBandsByAction.push({
        action,
        label: bandLabel,
        decisionCount: count
      });
    } else if (dimension === "strategy" && typeof label === "string" && label.length > 0) {
      summary.strategies.push({ label, decisionCount: count });
    } else if (dimension === "strategy-version"
      && typeof label === "string" && label.length > 0) {
      const separatorIndex = label.lastIndexOf(" · ");
      if (separatorIndex < 1 || separatorIndex + 3 >= label.length) {
        throw new RepositoryDataError("invalid strategy-version summary group");
      }
      summary.strategyVersions.push({
        label,
        strategyName: label.slice(0, separatorIndex),
        strategyVersion: label.slice(separatorIndex + 3),
        decisionCount: count,
        buyDecisionCount: 0
      });
    } else if (dimension === "strategy-version-buy"
      && typeof label === "string" && label.length > 0) {
      summary.strategyVersionBuyCounts.push({ label, decisionCount: count });
    } else if (dimension === "symbol" && typeof label === "string" && label.length > 0) {
      summary.bySymbol.push({ label, decisionCount: count });
    } else {
      throw new RepositoryDataError("invalid analytics decision summary");
    }
  }
  const buyDecisionCounts = new Map(summary.strategyVersionBuyCounts.map((row) =>
    [row.label, row.decisionCount]));
  summary.strategyVersions = summary.strategyVersions.map((row) => ({
    ...row,
    buyDecisionCount: buyDecisionCounts.get(row.label) ?? 0
  }));
  if (summary.decisionCount === null || summary.below50Count === null
    || summary.below70Count === null || invalidCount === null
    || summary.actions.reduce((total, row) => total + row.decisionCount, 0)
      !== summary.decisionCount
    || summary.confidenceBuckets.reduce((total, row) => total + row.decisionCount, 0)
      + summary.below70Count !== summary.decisionCount
    || summary.confidenceBands.reduce((total, row) => total + row.decisionCount, 0)
      + summary.below50Count !== summary.decisionCount
    || CONFIDENCE_BAND_LABELS.some((label) => {
      const overall = summary.confidenceBands.find((row) => row.label === label)?.decisionCount ?? 0;
      const byAction = summary.confidenceBandsByAction
        .filter((row) => row.label === label)
        .reduce((total, row) => total + row.decisionCount, 0);
      return overall !== byAction;
    })
    || summary.bySymbol.reduce((total, row) => total + row.decisionCount, 0)
      !== summary.decisionCount
    || summary.strategyVersions.reduce((total, row) => total + row.buyDecisionCount, 0)
      > (summary.actions.find((row) => row.label === "BUY")?.decisionCount ?? 0)
    || invalidCount !== 0) {
    throw new RepositoryDataError("inconsistent analytics decision summary");
  }
  return Object.freeze({
    ...summary,
    invalidCount,
    actions: Object.freeze(summary.actions.map(Object.freeze)),
    confidenceBuckets: Object.freeze(summary.confidenceBuckets.map(Object.freeze)),
    confidenceBands: Object.freeze(summary.confidenceBands.map(Object.freeze)),
    confidenceBandsByAction: Object.freeze(
      summary.confidenceBandsByAction.map(Object.freeze)
    ),
    strategies: Object.freeze(summary.strategies.map(Object.freeze)),
    strategyVersions: Object.freeze(summary.strategyVersions.map(Object.freeze)),
    strategyVersionBuyCounts: Object.freeze(
      summary.strategyVersionBuyCounts.map(Object.freeze)
    ),
    bySymbol: Object.freeze(summary.bySymbol.map(Object.freeze))
  });
}

function normalizeAnalyticsStrategyActivity(rows) {
  const seenVersions = new Set();
  return Object.freeze(rows.map((row) => {
    if (typeof row.strategy_version !== "string" || row.strategy_version.length === 0
      || seenVersions.has(row.strategy_version)) {
      throw new RepositoryDataError("invalid analytics strategy activity version");
    }
    seenVersions.add(row.strategy_version);
    return Object.freeze({
      strategyVersion: row.strategy_version,
      buyAttempts: readCount(row.buy_attempts, "strategy BUY attempts"),
      executedEntries: readCount(row.executed_entries, "strategy executed entries"),
      duplicateAttempts: readCount(row.duplicate_attempts, "strategy duplicate attempts"),
      positionLimitBlocks: readCount(row.position_limit_blocks, "strategy position-limit blocks"),
      marketOccupancyBlocks: readCount(
        row.market_occupancy_blocks,
        "strategy market-occupancy blocks"
      ),
      otherSkippedEntries: readCount(row.other_skipped_entries, "other skipped strategy entries"),
      openPositions: readCount(row.open_positions, "strategy open positions"),
      closedPositions: readCount(row.closed_positions, "strategy closed positions")
    });
  }));
}

function normalizeAnalyticsShadowRows(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (typeof row.symbol !== "string" || typeof row.rule_id !== "string"
      || typeof row.rule_version !== "string"
      || !["TRACKING", "TRIGGERED", "CLOSED_WITHOUT_TRIGGER"].includes(row.status)
      || !["AWAITING_FIRST_FRESH_MARK", "FRESH", "STALE", "INVALID", "UNAVAILABLE"]
        .includes(row.data_quality_status)) {
      throw new RepositoryDataError("invalid shadow analytics row");
    }
    const modeledPnl = readNullableNumber(row.modeled_net_pnl, "shadow modeled P&L");
    const actualPnl = readNullableNumber(row.actual_net_pnl, "shadow actual P&L");
    const key = `${row.rule_id}\u0000${row.rule_version}\u0000${row.symbol}`;
    if (!groups.has(key)) {
      groups.set(key, {
        ruleId: row.rule_id,
        ruleVersion: row.rule_version,
        symbol: row.symbol,
        scenarios: [],
        comparisons: []
      });
    }
    const group = groups.get(key);
    if (modeledPnl !== null) {
      group.scenarios.push(modeledPnl);
    }
    if (modeledPnl !== null && actualPnl !== null) {
      group.comparisons.push({ modeledPnl, actualPnl });
    }
  }

  const groupsByRule = new Map();
  const markets = [];
  for (const group of groups.values()) {
    const scenarioCount = group.scenarios.length;
    const comparisons = group.comparisons;
    const improvementDeltas = comparisons.map(({ modeledPnl, actualPnl }) => modeledPnl - actualPnl);
    const result = {
      ruleId: group.ruleId,
      ruleVersion: group.ruleVersion,
      symbol: group.symbol,
      scenarioSampleSize: scenarioCount,
      scenarioWinRate: scenarioCount
        ? group.scenarios.filter((pnl) => pnl > 0).length / scenarioCount * 100
        : null,
      averageScenarioOutcome: scenarioCount
        ? group.scenarios.reduce((total, pnl) => total + pnl, 0) / scenarioCount
        : null,
      actualComparisonSampleSize: comparisons.length,
      averageActualOutcome: comparisons.length
        ? comparisons.reduce((total, row) => total + row.actualPnl, 0) / comparisons.length
        : null,
      averageImprovementOverActual: improvementDeltas.length
        ? improvementDeltas.reduce((total, delta) => total + delta, 0) / improvementDeltas.length
        : null,
      improvementCount: improvementDeltas.filter((delta) => delta > 0).length,
      deteriorationCount: improvementDeltas.filter((delta) => delta < 0).length,
      confidenceIndicator: comparisons.length >= 10 ? "MODERATE_SAMPLE"
        : comparisons.length >= 5 ? "LIMITED_SAMPLE"
          : comparisons.length > 0 ? "LOW_SAMPLE" : "NO_ACTUAL_COMPARISONS"
    };
    markets.push(result);
    const ruleKey = `${group.ruleId}\u0000${group.ruleVersion}`;
    if (!groupsByRule.has(ruleKey)) {
      groupsByRule.set(ruleKey, {
        ruleId: group.ruleId,
        ruleVersion: group.ruleVersion,
        scenarios: [],
        comparisons: []
      });
    }
    groupsByRule.get(ruleKey).scenarios.push(...group.scenarios);
    groupsByRule.get(ruleKey).comparisons.push(...group.comparisons);
  }

  const summarize = (group) => {
    const comparisonCount = group.comparisons.length;
    const differences = group.comparisons.map((item) => item.modeledPnl - item.actualPnl);
    return {
      ruleId: group.ruleId,
      ruleVersion: group.ruleVersion,
      scenarioSampleSize: group.scenarios.length,
      scenarioWinRate: group.scenarios.length
        ? group.scenarios.filter((pnl) => pnl > 0).length / group.scenarios.length * 100
        : null,
      averageScenarioOutcome: group.scenarios.length
        ? group.scenarios.reduce((total, pnl) => total + pnl, 0) / group.scenarios.length
        : null,
      actualComparisonSampleSize: comparisonCount,
      averageImprovementOverActual: comparisonCount
        ? differences.reduce((total, value) => total + value, 0) / comparisonCount
        : null,
      improvementCount: differences.filter((value) => value > 0).length,
      deteriorationCount: differences.filter((value) => value < 0).length,
      confidenceIndicator: comparisonCount >= 10 ? "MODERATE_SAMPLE"
        : comparisonCount >= 5 ? "LIMITED_SAMPLE"
          : comparisonCount > 0 ? "LOW_SAMPLE" : "NO_ACTUAL_COMPARISONS"
    };
  };
  return Object.freeze({
    status: "AVAILABLE",
    strategyVersionAttribution: Object.freeze({
      status: "UNAVAILABLE",
      reason: "Shadow scenarios do not persist a validated link to a strategy version."
    }),
    byRuleVersion: Object.freeze([...groupsByRule.values()].map(summarize)),
    byMarket: Object.freeze(markets),
    sampleSizeAware: true,
    comparisonDefinition: "modeled net P&L minus actual net P&L for the same scenario after an actual closure"
  });
}

function normalizeSnapshot(row) {
  for (const field of ["portfolio_value", "available_balance"]) {
    row[field] = readFiniteNumber(row[field], `snapshot ${field}`);
  }
  if (!Number.isSafeInteger(row.open_positions) || row.open_positions < 0) {
    throw new RepositoryDataError("invalid snapshot open-position count");
  }
  if (typeof row.snapshot_order !== "string" && typeof row.snapshot_order !== "bigint"
    && !(typeof row.snapshot_order === "number" && Number.isSafeInteger(row.snapshot_order))) {
    throw new RepositoryDataError("invalid snapshot order");
  }
  row.snapshot_order = String(row.snapshot_order);
  if (!/^[1-9]\d*$/.test(row.snapshot_order)) {
    throw new RepositoryDataError("invalid snapshot order");
  }
  row.captured_at = readTimestamp(row.captured_at, "snapshot timestamp");
  return row;
}

function normalizeAnalyticsRun(row) {
  if (typeof row.id !== "string" || !UUID_PATTERN.test(row.id)
    || typeof row.calculation_version !== "string"
    || !SUPPORTED_DASHBOARD_ANALYTICS_PERIODS.includes(row.period)) {
    throw new RepositoryDataError("invalid analytics run");
  }
  return Object.freeze({
    id: row.id,
    calculationVersion: row.calculation_version,
    period: row.period,
    periodStart: readTimestamp(row.period_start, "analytics run period start"),
    periodEnd: readTimestamp(row.period_end, "analytics run period end"),
    generatedAt: readTimestamp(row.generated_at, "analytics run generation time"),
    sourceCounts: normalizeJsonObject(row.source_counts, "analytics run source counts"),
    analyticsSummary: normalizeJsonObject(row.analytics_summary, "analytics run summary"),
    insights: normalizeJsonValue(row.insights, "analytics run insights")
  });
}

function normalizeJsonValue(value, field) {
  if (typeof value !== "string") {
    if (value === null || typeof value !== "object") {
      throw new RepositoryDataError(`invalid ${field}`);
    }
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    throw new RepositoryDataError(`invalid ${field}`);
  }
}

