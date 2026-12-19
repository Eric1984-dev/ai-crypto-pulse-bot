BEGIN;

-- Phase 8.35: live-trading preparation. Nothing here starts live trading: the mode stays PAPER
-- until the operator switches it on the Settings page AND ENABLE_LIVE_TRADING=true is set on the Pi.

-- Operator trading-mode switch. Append-only: the newest row is the current mode; no row = PAPER.
CREATE TABLE public."AI_Crypto_Bot_Trading_Mode" (
  id bigint GENERATED ALWAYS AS IDENTITY,
  mode text NOT NULL,
  capital_eur numeric(18, 2),
  reason text,
  changed_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT "AI_Crypto_Bot_Trading_Mode_pkey" PRIMARY KEY (id),
  CONSTRAINT "AI_Crypto_Bot_Trading_Mode_mode_valid" CHECK (mode IN ('PAPER', 'LIVE')),
  CONSTRAINT "AI_Crypto_Bot_Trading_Mode_capital_valid"
    CHECK (capital_eur IS NULL OR capital_eur >= 0),
  CONSTRAINT "AI_Crypto_Bot_Trading_Mode_reason_valid"
    CHECK (reason IS NULL OR pg_catalog.length(reason) <= 200),
  CONSTRAINT "AI_Crypto_Bot_Trading_Mode_changed_by_valid"
    CHECK (pg_catalog.btrim(changed_by) <> '' AND pg_catalog.length(changed_by) <= 100)
);

CREATE INDEX "AI_Crypto_Bot_Trading_Mode_created_idx"
  ON public."AI_Crypto_Bot_Trading_Mode" (created_at DESC, id DESC);

-- Log of every real exchange order: written BEFORE the order is sent and updated after, so an
-- order whose outcome is unknown can never disappear. A row that is not resolved blocks new live
-- BUYs until the operator has reconciled it (see docs/LIVE_TRADING_RUNBOOK.md).
CREATE TABLE public."AI_Crypto_Bot_Live_Orders" (
  id bigint GENERATED ALWAYS AS IDENTITY,
  client_order_id uuid NOT NULL,
  portfolio_id uuid NOT NULL,
  symbol text NOT NULL,
  side text NOT NULL,
  status text NOT NULL,
  requested_quote_eur numeric(18, 2),
  requested_amount numeric(28, 12),
  exchange_order_id uuid,
  filled_amount numeric(28, 12),
  filled_quote_eur numeric(28, 12),
  fee_eur numeric(28, 12),
  error_code text,
  trade_id uuid,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT "AI_Crypto_Bot_Live_Orders_pkey" PRIMARY KEY (id),
  CONSTRAINT "AI_Crypto_Bot_Live_Orders_client_order_id_key" UNIQUE (client_order_id),
  CONSTRAINT "AI_Crypto_Bot_Live_Orders_portfolio_fkey"
    FOREIGN KEY (portfolio_id) REFERENCES public."AI_Crypto_Bot_Portfolios" (id),
  CONSTRAINT "AI_Crypto_Bot_Live_Orders_symbol_valid" CHECK (symbol ~ '^[A-Z0-9]+-EUR$'),
  CONSTRAINT "AI_Crypto_Bot_Live_Orders_side_valid" CHECK (side IN ('BUY', 'SELL')),
  CONSTRAINT "AI_Crypto_Bot_Live_Orders_status_valid"
    CHECK (status IN ('SUBMITTING', 'FILLED_UNBOOKED', 'BOOKED', 'REJECTED', 'NOT_PLACED',
                      'UNKNOWN', 'PARTIAL')),
  CONSTRAINT "AI_Crypto_Bot_Live_Orders_error_valid"
    CHECK (error_code IS NULL OR pg_catalog.length(error_code) <= 64)
);

CREATE INDEX "AI_Crypto_Bot_Live_Orders_open_idx"
  ON public."AI_Crypto_Bot_Live_Orders" (created_at DESC)
  WHERE resolved_at IS NULL AND status NOT IN ('BOOKED', 'REJECTED', 'NOT_PLACED');

-- Reserved LIVE profile with its own, initially empty (0) portfolio. Paper and live therefore never
-- share a portfolio, position, trade or snapshot. The balance is set when live trading is started.
INSERT INTO public."AI_Crypto_Bot_Profiles" (id, email)
VALUES ('00000000-0000-4000-8000-000000000101'::uuid, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public."AI_Crypto_Bot_Portfolios"
  (user_id, starting_balance, available_balance, portfolio_value)
SELECT '00000000-0000-4000-8000-000000000101'::uuid, 0, 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM public."AI_Crypto_Bot_Portfolios"
  WHERE user_id = '00000000-0000-4000-8000-000000000101'::uuid
);

CREATE UNIQUE INDEX "AI_Crypto_Bot_Live_Profile_One_Portfolio"
  ON public."AI_Crypto_Bot_Portfolios" (user_id)
  WHERE user_id = '00000000-0000-4000-8000-000000000101'::uuid;

-- The audit may now record skipped live orders.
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
      'INVENTORY_SCALPER_RISK_BUDGET_EXHAUSTED',
      'STRATEGY_DISABLED',
      'LIVE_ORDER_FAILED',
      'LIVE_ORDER_TOO_SMALL',
      'LIVE_MARKET_NOT_TRADABLE',
      'UNRESOLVED_LIVE_ORDERS'
    ));

DO $migration$
DECLARE
  v_paper_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.paper_database_user', true), ''
  );
BEGIN
  IF v_paper_role_name IS NULL THEN
    RAISE EXCEPTION
      'Set cryptopulse.paper_database_user to the configured PAPER_DATABASE_USER before applying this migration.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = v_paper_role_name
      AND rolcanlogin
      AND NOT rolsuper
      AND NOT rolcreatedb
      AND NOT rolcreaterole
      AND NOT rolbypassrls
  ) THEN
    RAISE EXCEPTION 'Configured paper role "%" is missing or privileged.', v_paper_role_name;
  END IF;

  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT ON TABLE public."AI_Crypto_Bot_Trading_Mode" TO %I', v_paper_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT, UPDATE ON TABLE public."AI_Crypto_Bot_Live_Orders" TO %I', v_paper_role_name
  );
END;
$migration$;

-- The dashboard reader shows the mode and the unreconciled-order count.
GRANT SELECT ON TABLE public."AI_Crypto_Bot_Trading_Mode" TO ai_crypto_bot_runtime_reader;
GRANT SELECT ON TABLE public."AI_Crypto_Bot_Live_Orders" TO ai_crypto_bot_runtime_reader;

COMMIT;
