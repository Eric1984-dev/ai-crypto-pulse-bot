BEGIN;

ALTER TABLE public."AI_Crypto_Bot_Positions"
  ADD COLUMN strategy_version text NOT NULL DEFAULT 'legacy-unknown',
  ADD COLUMN last_exit_checked_at timestamptz;

UPDATE public."AI_Crypto_Bot_Positions"
SET last_exit_checked_at = created_at;

ALTER TABLE public."AI_Crypto_Bot_Positions"
  ALTER COLUMN last_exit_checked_at SET DEFAULT pg_catalog.now(),
  ALTER COLUMN last_exit_checked_at SET NOT NULL,
  ADD CONSTRAINT "AI_Crypto_Bot_Positions_strategy_version_valid"
    CHECK (pg_catalog.btrim(strategy_version) <> '' AND pg_catalog.length(strategy_version) <= 100);

ALTER TABLE public."AI_Crypto_Bot_Trades"
  ADD COLUMN position_id uuid
    REFERENCES public."AI_Crypto_Bot_Positions"(id) ON DELETE SET NULL,
  ADD COLUMN strategy_version text NOT NULL DEFAULT 'legacy-unknown',
  ADD CONSTRAINT "AI_Crypto_Bot_Trades_strategy_version_valid"
    CHECK (pg_catalog.btrim(strategy_version) <> '' AND pg_catalog.length(strategy_version) <= 100);

UPDATE public."AI_Crypto_Bot_Trades" AS trade
SET strategy_version = decision.strategy_version
FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
WHERE trade.ai_decision_id = decision.id;

ALTER TABLE public."AI_Crypto_Bot_Paper_Execution_Audit"
  DROP CONSTRAINT "AI_Crypto_Bot_Paper_Execution_Audit_reason_valid",
  ADD CONSTRAINT "AI_Crypto_Bot_Paper_Execution_Audit_reason_valid"
    CHECK (reason_code IN (
      'TRADE_EXECUTED',
      'DUPLICATE_TRADE',
      'STALE_DECISION',
      'MISSING_MARKET_DATA',
      'STALE_MARKET_DATA',
      'LOW_CONFIDENCE',
      'TRADING_PAUSED',
      'EMERGENCY_STOP_ACTIVE',
      'EMERGENCY_DRAWDOWN_STOP',
      'AGENT_STOPPED',
      'STALE_OPEN_POSITION_DATA',
      'POSITION_ALREADY_OPEN',
      'TIMEFRAME_MISALIGNMENT',
      'TIMEFRAME_ALIGNMENT_UNAVAILABLE',
      'MARKET_OCCUPIED_BY_OTHER_STRATEGY',
      'STRATEGY_POSITION_LIMIT',
      'MAX_OPEN_POSITIONS',
      'COOLDOWN_ACTIVE',
      'DAILY_DRAWDOWN_LIMIT',
      'MAX_PORTFOLIO_DRAWDOWN',
      'INSUFFICIENT_FUNDS',
      'ZERO_POSITION_SIZE',
      'NO_OPEN_POSITION'
    ));

CREATE UNIQUE INDEX "AI_Crypto_Bot_Positions_one_open_market_per_portfolio_key"
  ON public."AI_Crypto_Bot_Positions" (portfolio_id, symbol)
  WHERE status = 'OPEN';

CREATE UNIQUE INDEX "AI_Crypto_Bot_Trades_position_side_key"
  ON public."AI_Crypto_Bot_Trades" (position_id, side)
  WHERE position_id IS NOT NULL;

CREATE INDEX "AI_Crypto_Bot_AI_Decisions_strategy_latest_idx"
  ON public."AI_Crypto_Bot_AI_Decisions"
    (symbol, strategy_version, created_at DESC, id DESC);

CREATE INDEX "AI_Crypto_Bot_Trades_strategy_history_idx"
  ON public."AI_Crypto_Bot_Trades"
    (portfolio_id, strategy_version, created_at DESC);

CREATE OR REPLACE VIEW public."AI_Crypto_Bot_Strategy_Forward_Metrics" AS
WITH system_portfolios AS (
  SELECT portfolio.id,
         portfolio.created_at,
         portfolio.starting_balance
  FROM public."AI_Crypto_Bot_Portfolios" AS portfolio
  WHERE portfolio.user_id = '00000000-0000-4000-8000-000000000100'::uuid
),
closed_positions AS (
  SELECT position.id,
         position.strategy_version,
         sell.created_at AS closed_at,
         sell.realized_pnl AS net_pnl,
         (
           (sell.price + sell.slippage / NULLIF(sell.quantity, 0))
           / NULLIF(buy.price - buy.slippage / NULLIF(buy.quantity, 0), 0)
           - 1
         ) * 100 AS gross_return_pct,
         (
           buy.fees + sell.fees + buy.slippage + sell.slippage
         ) / NULLIF(
           (buy.price - buy.slippage / NULLIF(buy.quantity, 0)) * position.amount,
           0
         ) * 100 AS round_trip_cost_pct
  FROM public."AI_Crypto_Bot_Positions" AS position
  JOIN public."AI_Crypto_Bot_Trades" AS buy
    ON buy.position_id = position.id
   AND buy.side = 'BUY'
  JOIN public."AI_Crypto_Bot_Trades" AS sell
    ON sell.position_id = position.id
   AND sell.side = 'SELL'
  WHERE position.status = 'CLOSED'
),
portfolio_series AS (
  SELECT portfolio.id AS portfolio_id,
         portfolio.created_at AS captured_at,
         0::bigint AS snapshot_order,
         portfolio.starting_balance AS portfolio_value
  FROM system_portfolios AS portfolio
  UNION ALL
  SELECT snapshot.portfolio_id,
         snapshot.captured_at,
         snapshot.snapshot_order,
         snapshot.portfolio_value
  FROM public."AI_Crypto_Bot_Portfolio_Snapshots" AS snapshot
  JOIN system_portfolios AS portfolio
    ON portfolio.id = snapshot.portfolio_id
),
portfolio_peaks AS (
  SELECT portfolio_id,
         portfolio_value,
         MAX(portfolio_value) OVER (
           PARTITION BY portfolio_id
           ORDER BY captured_at, snapshot_order
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS peak_value
  FROM portfolio_series
),
portfolio_drawdown AS (
  SELECT COALESCE(MAX(
    GREATEST((peak_value - portfolio_value) / NULLIF(peak_value, 0) * 100, 0)
  ), 0) AS max_portfolio_drawdown_pct
  FROM portfolio_peaks
),
strategy_versions AS (
  SELECT *
  FROM (VALUES
    ('3.0.0-ema-4h'::text),
    ('3.0.0-donchian-regime'::text),
    ('3.0.0-xsmom-slow'::text)
  ) AS versions(strategy_version)
),
strategy_stats AS (
  SELECT position.strategy_version,
         COUNT(*)::integer AS closed_trades,
         MIN(position.closed_at) AS first_closed_at,
         MAX(position.closed_at) AS last_closed_at,
         SUM(position.net_pnl) AS net_pnl,
         AVG(position.net_pnl) AS net_expectancy,
         SUM(CASE WHEN position.net_pnl > 0 THEN position.net_pnl ELSE 0 END)
           / NULLIF(ABS(SUM(CASE WHEN position.net_pnl < 0 THEN position.net_pnl ELSE 0 END)), 0)
           AS profit_factor,
         100.0 * COUNT(*) FILTER (WHERE position.net_pnl > 0)
           / NULLIF(COUNT(*), 0) AS win_rate_pct,
         AVG(position.gross_return_pct) AS avg_gross_return_pct,
         AVG(position.round_trip_cost_pct) AS avg_round_trip_cost_pct
  FROM closed_positions AS position
  GROUP BY position.strategy_version
)
SELECT versions.strategy_version,
       COALESCE(stats.closed_trades, 0) AS closed_trades,
       CASE
         WHEN stats.first_closed_at IS NULL
           OR stats.last_closed_at <= stats.first_closed_at THEN NULL
         ELSE stats.closed_trades::numeric
           / NULLIF(EXTRACT(EPOCH FROM (stats.last_closed_at - stats.first_closed_at)) / 86400, 0)
       END AS trades_per_day,
       COALESCE(stats.net_pnl, 0) AS net_pnl,
       stats.net_expectancy,
       stats.profit_factor,
       stats.win_rate_pct,
       stats.avg_gross_return_pct,
       stats.avg_round_trip_cost_pct,
       drawdown.max_portfolio_drawdown_pct
FROM strategy_versions AS versions
LEFT JOIN strategy_stats AS stats
  ON stats.strategy_version = versions.strategy_version
CROSS JOIN portfolio_drawdown AS drawdown;

DO $migration$
DECLARE
  v_paper_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.paper_database_user', true),
    ''
  );
  v_ai_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.ai_database_user', true),
    ''
  );
  v_dashboard_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.dashboard_database_user', true),
    ''
  );
  v_ai_role_oid oid;
BEGIN
  IF v_paper_role_name IS NULL
    OR v_ai_role_name IS NULL
    OR v_dashboard_role_name IS NULL THEN
    RAISE EXCEPTION
      'Set cryptopulse.paper_database_user, cryptopulse.ai_database_user, and cryptopulse.dashboard_database_user to the configured runtime roles before applying this migration.';
  END IF;
  IF v_paper_role_name = v_ai_role_name THEN
    RAISE EXCEPTION 'PAPER_DATABASE_USER and AI_DATABASE_USER must be distinct.';
  END IF;
  SELECT oid INTO v_ai_role_oid
  FROM pg_catalog.pg_roles
  WHERE rolname = v_ai_role_name
    AND rolcanlogin
    AND NOT rolsuper
    AND NOT rolcreatedb
    AND NOT rolcreaterole
    AND NOT rolbypassrls;
  IF v_ai_role_oid IS NULL THEN
    RAISE EXCEPTION 'Configured AI_DATABASE_USER role "%" is missing or privileged.',
      v_ai_role_name;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_paper_role_name
  ) THEN
    RAISE EXCEPTION 'Configured PAPER_DATABASE_USER role "%" does not exist.',
      v_paper_role_name;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_dashboard_role_name
  ) THEN
    RAISE EXCEPTION 'Configured DATABASE_USER role "%" does not exist.',
      v_dashboard_role_name;
  END IF;
  IF pg_catalog.has_table_privilege(
    v_ai_role_oid,
    'public."AI_Crypto_Bot_Positions"',
    'INSERT'
  )
    OR pg_catalog.has_table_privilege(
      v_ai_role_oid,
      'public."AI_Crypto_Bot_Positions"',
      'UPDATE'
    )
    OR pg_catalog.has_table_privilege(
      v_ai_role_oid,
      'public."AI_Crypto_Bot_Positions"',
      'DELETE'
    )
    OR pg_catalog.has_table_privilege(
      v_ai_role_oid,
      'public."AI_Crypto_Bot_Trades"',
      'INSERT'
    )
    OR pg_catalog.has_table_privilege(
      v_ai_role_oid,
      'public."AI_Crypto_Bot_Trades"',
      'UPDATE'
    )
    OR pg_catalog.has_table_privilege(
      v_ai_role_oid,
      'public."AI_Crypto_Bot_Trades"',
      'DELETE'
    ) THEN
    RAISE EXCEPTION
      'AI_DATABASE_USER must be read-only on positions and trades before applying this migration.';
  END IF;

  EXECUTE pg_catalog.format(
    'GRANT SELECT ON TABLE public."AI_Crypto_Bot_Portfolios", public."AI_Crypto_Bot_Positions", public."AI_Crypto_Bot_Trades" TO %I',
    v_ai_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT ON TABLE public."AI_Crypto_Bot_Strategy_Forward_Metrics" TO %I',
    v_dashboard_role_name
  );
END;
$migration$;

COMMIT;
