BEGIN;

ALTER TABLE public."AI_Crypto_Bot_Trades"
  DROP CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid",
  ADD CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid"
    CHECK (execution_reason IN (
      'AI_DECISION',
      'ATR_TRAILING_EXIT',
      'MAX_POSITION_LOSS_EXIT',
      'PARTIAL_PROFIT_TAKE'
    ));

DROP INDEX public."AI_Crypto_Bot_Trades_position_side_key";

CREATE INDEX "AI_Crypto_Bot_Trades_position_side_key"
  ON public."AI_Crypto_Bot_Trades" (position_id, side)
  WHERE position_id IS NOT NULL;

CREATE UNIQUE INDEX "AI_Crypto_Bot_Trades_one_buy_per_position_key"
  ON public."AI_Crypto_Bot_Trades" (position_id)
  WHERE position_id IS NOT NULL
    AND side = 'BUY';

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

COMMIT;
