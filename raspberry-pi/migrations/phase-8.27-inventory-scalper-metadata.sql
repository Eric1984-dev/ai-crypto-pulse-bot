BEGIN;

ALTER TABLE public."AI_Crypto_Bot_Positions"
  ADD COLUMN target_price numeric(28, 12),
  ADD COLUMN stop_price numeric(28, 12),
  ADD COLUMN expiry_timestamp timestamptz,
  ADD COLUMN target_net_profit_pct numeric(10, 6),
  ADD CONSTRAINT "AI_Crypto_Bot_Positions_inventory_scalper_metadata_valid"
    CHECK (
      (
        strategy_version = '3.2.0-inventory-scalper'
        AND target_price IS NOT NULL
        AND stop_price IS NOT NULL
        AND expiry_timestamp IS NOT NULL
        AND target_net_profit_pct IS NOT NULL
        AND target_price > entry_price
        AND stop_price > 0
        AND stop_price < entry_price
        AND expiry_timestamp > created_at
        AND target_net_profit_pct = 0.50
      )
      OR (
        strategy_version <> '3.2.0-inventory-scalper'
        AND target_price IS NULL
        AND stop_price IS NULL
        AND expiry_timestamp IS NULL
        AND target_net_profit_pct IS NULL
      )
    );

CREATE FUNCTION public."AI_Crypto_Bot_Protect_Inventory_Scalper_Metadata"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
  IF (
    OLD.strategy_version = '3.2.0-inventory-scalper'
    OR NEW.strategy_version = '3.2.0-inventory-scalper'
  ) AND (
      NEW.strategy_version IS DISTINCT FROM OLD.strategy_version
      OR NEW.entry_price IS DISTINCT FROM OLD.entry_price
      OR NEW.target_price IS DISTINCT FROM OLD.target_price
      OR NEW.stop_price IS DISTINCT FROM OLD.stop_price
      OR NEW.expiry_timestamp IS DISTINCT FROM OLD.expiry_timestamp
      OR NEW.target_net_profit_pct IS DISTINCT FROM OLD.target_net_profit_pct
  ) THEN
    RAISE EXCEPTION 'Inventory Scalper position metadata is immutable.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER "AI_Crypto_Bot_Positions_inventory_scalper_metadata_immutable"
  BEFORE UPDATE OF strategy_version, entry_price, target_price, stop_price,
    expiry_timestamp, target_net_profit_pct
  ON public."AI_Crypto_Bot_Positions"
  FOR EACH ROW
  EXECUTE FUNCTION public."AI_Crypto_Bot_Protect_Inventory_Scalper_Metadata"();

ALTER TABLE public."AI_Crypto_Bot_Paper_Execution_Audit"
  ADD COLUMN strategy_version text;

UPDATE public."AI_Crypto_Bot_Paper_Execution_Audit" AS audit
SET strategy_version = COALESCE(decision.strategy_version, 'legacy-unknown')
FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
WHERE decision.id = audit.decision_id;

UPDATE public."AI_Crypto_Bot_Paper_Execution_Audit"
SET strategy_version = 'legacy-unknown'
WHERE strategy_version IS NULL;

ALTER TABLE public."AI_Crypto_Bot_Paper_Execution_Audit"
  ALTER COLUMN strategy_version SET NOT NULL,
  ADD CONSTRAINT "AI_Crypto_Bot_Paper_Execution_Audit_strategy_version_valid"
    CHECK (
      pg_catalog.btrim(strategy_version) <> ''
      AND pg_catalog.length(strategy_version) <= 100
    ),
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
      'REGULAR_STRATEGY_POSITION_LIMIT',
      'REGULAR_STRATEGY_BUDGET_EXHAUSTED',
      'MEANREV_MARKET_FILTER',
      'MEANREV_BUDGET_EXHAUSTED',
      'COOLDOWN_ACTIVE',
      'DAILY_DRAWDOWN_LIMIT',
      'MAX_PORTFOLIO_DRAWDOWN',
      'INSUFFICIENT_FUNDS',
      'ZERO_POSITION_SIZE',
      'NO_OPEN_POSITION',
      'INVENTORY_SCALPER_POSITION_LIMIT',
      'INVENTORY_SCALPER_EXPOSURE_LIMIT',
      'INVENTORY_SCALPER_DAILY_ENTRY_LIMIT',
      'INVENTORY_SCALPER_STOP_DISTANCE_INVALID',
      'INVENTORY_SCALPER_RISK_BUDGET_EXHAUSTED'
    ));

ALTER TABLE public."AI_Crypto_Bot_Trades"
  DROP CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid",
  ADD CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid"
    CHECK (execution_reason IN (
      'AI_DECISION',
      'ATR_TRAILING_EXIT',
      'MAX_POSITION_LOSS_EXIT',
      'PARTIAL_PROFIT_TAKE',
      'MEANREV_STOP_LOSS_EXIT',
      'MEANREV_TRAILING_TP_EXIT',
      'INVENTORY_SCALPER_TARGET_EXIT',
      'INVENTORY_SCALPER_HARD_STOP_EXIT',
      'INVENTORY_SCALPER_TIME_STOP_EXIT',
      'INVENTORY_SCALPER_REGIME_EXIT'
    ));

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
         sales.closed_at,
         sales.net_pnl,
         (
           sales.gross_exit_value
           / NULLIF(buy.price * buy.quantity - buy.slippage, 0)
           - 1
         ) * 100 AS gross_return_pct,
         (
           buy.fees + buy.slippage + sales.exit_fees + sales.exit_slippage
         ) / NULLIF(buy.price * buy.quantity - buy.slippage, 0) * 100
           AS round_trip_cost_pct
  FROM public."AI_Crypto_Bot_Positions" AS position
  JOIN public."AI_Crypto_Bot_Trades" AS buy
    ON buy.position_id = position.id
   AND buy.side = 'BUY'
  JOIN LATERAL (
    SELECT MAX(sell.created_at) AS closed_at,
           SUM(sell.realized_pnl) AS net_pnl,
           SUM(sell.price * sell.quantity + sell.slippage) AS gross_exit_value,
           SUM(sell.fees) AS exit_fees,
           SUM(sell.slippage) AS exit_slippage
    FROM public."AI_Crypto_Bot_Trades" AS sell
    WHERE sell.position_id = position.id
      AND sell.side = 'SELL'
  ) AS sales
    ON sales.closed_at IS NOT NULL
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
    ('3.0.0-xsmom-slow'::text),
    ('3.1.0-ema-1h'::text),
    ('3.1.0-donchian-1h'::text),
    ('3.1.0-xsmom-daily'::text),
    ('3.1.1-xsmom-daily'::text),
    ('3.1.0-meanrev-15m'::text),
    ('3.2.0-inventory-scalper'::text)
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

COMMIT;
