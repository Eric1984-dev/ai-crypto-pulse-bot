BEGIN;

-- Operator switches per paper strategy. Append-only: the newest row per strategy_key is
-- the current setting, older rows are the history. A strategy without any row is enabled.
CREATE TABLE public."AI_Crypto_Bot_Strategy_Switches" (
  id bigint GENERATED ALWAYS AS IDENTITY,
  strategy_key text NOT NULL,
  enabled boolean NOT NULL,
  reason text,
  changed_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT "AI_Crypto_Bot_Strategy_Switches_pkey" PRIMARY KEY (id),
  CONSTRAINT "AI_Crypto_Bot_Strategy_Switches_key_valid"
    CHECK (strategy_key IN (
      'crash-rebound', 'deep-dip', 'trend-pullback', 'squeeze-breakout'
    )),
  CONSTRAINT "AI_Crypto_Bot_Strategy_Switches_reason_valid"
    CHECK (reason IS NULL OR pg_catalog.length(reason) <= 200),
  CONSTRAINT "AI_Crypto_Bot_Strategy_Switches_changed_by_valid"
    CHECK (pg_catalog.btrim(changed_by) <> '' AND pg_catalog.length(changed_by) <= 100)
);

CREATE INDEX "AI_Crypto_Bot_Strategy_Switches_key_created_idx"
  ON public."AI_Crypto_Bot_Strategy_Switches" (strategy_key, created_at DESC, id DESC);

-- The paper-trading audit may now record a skipped BUY of a disabled strategy.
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
      'STRATEGY_DISABLED'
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

  -- The paper role reads the switches for its entry check and writes them for the API.
  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT ON TABLE public."AI_Crypto_Bot_Strategy_Switches" TO %I',
    v_paper_role_name
  );
END;
$migration$;

COMMIT;
