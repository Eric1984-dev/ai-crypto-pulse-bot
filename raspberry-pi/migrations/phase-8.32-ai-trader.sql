BEGIN;

-- AI Trader (a language model proposing paper trades). One row per model call, and the
-- validated proposals (signals) that call produced. The deterministic engine turns unexpired
-- signals into decisions; the Risk Manager and paper executor stay the only path to a trade.
CREATE TABLE public."AI_Crypto_Bot_AI_Trader_Runs" (
  id bigint GENERATED ALWAYS AS IDENTITY,
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  status text NOT NULL,
  trigger text NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost_usd numeric(12, 6) NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  candidates integer NOT NULL DEFAULT 0,
  market_view text,
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_code text,
  next_review_minutes integer,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Runs_pkey" PRIMARY KEY (id),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Runs_status_valid"
    CHECK (status IN ('COMPLETED', 'FAILED')),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Runs_trigger_valid"
    CHECK (trigger IN ('FIRST', 'SCAN', 'REVIEW', 'VOLATILITY', 'MANUAL')),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Runs_values_valid"
    CHECK (input_tokens >= 0 AND output_tokens >= 0 AND cost_usd >= 0 AND latency_ms >= 0
      AND candidates >= 0 AND pg_catalog.jsonb_typeof(actions) = 'array'
      AND (market_view IS NULL OR pg_catalog.length(market_view) <= 400)
      AND (error_code IS NULL OR pg_catalog.length(error_code) <= 64)
      AND (next_review_minutes IS NULL OR next_review_minutes BETWEEN 15 AND 120))
);

CREATE INDEX "AI_Crypto_Bot_AI_Trader_Runs_started_idx"
  ON public."AI_Crypto_Bot_AI_Trader_Runs" (started_at DESC, id DESC);

CREATE TABLE public."AI_Crypto_Bot_AI_Trader_Signals" (
  id bigint GENERATED ALWAYS AS IDENTITY,
  run_id bigint NOT NULL,
  symbol text NOT NULL,
  kind text NOT NULL,
  reference_price numeric(30, 12),
  target_pct numeric(8, 3),
  stop_pct numeric(8, 3),
  max_hold_hours numeric(8, 2),
  confidence numeric(5, 2),
  thesis text,
  valid_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Signals_pkey" PRIMARY KEY (id),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Signals_run_fkey"
    FOREIGN KEY (run_id) REFERENCES public."AI_Crypto_Bot_AI_Trader_Runs" (id),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Signals_symbol_valid"
    CHECK (symbol ~ '^[A-Z0-9]+-EUR$'),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Signals_kind_valid"
    CHECK (kind IN ('ENTRY', 'ADJUST', 'EXIT')),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Signals_values_valid"
    CHECK ((reference_price IS NULL OR reference_price > 0)
      AND (target_pct IS NULL OR target_pct BETWEEN 2 AND 25)
      AND (stop_pct IS NULL OR stop_pct BETWEEN -10 AND 10)
      AND (max_hold_hours IS NULL OR max_hold_hours BETWEEN 4 AND 240)
      AND (confidence IS NULL OR confidence BETWEEN 0 AND 100)
      AND (thesis IS NULL OR pg_catalog.length(thesis) <= 400)),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Signals_entry_complete"
    CHECK (kind <> 'ENTRY' OR (reference_price IS NOT NULL AND target_pct IS NOT NULL
      AND stop_pct IS NOT NULL AND stop_pct >= 2 AND max_hold_hours IS NOT NULL
      AND confidence IS NOT NULL AND valid_until IS NOT NULL))
);

CREATE INDEX "AI_Crypto_Bot_AI_Trader_Signals_created_idx"
  ON public."AI_Crypto_Bot_AI_Trader_Signals" (created_at DESC, id DESC);
CREATE INDEX "AI_Crypto_Bot_AI_Trader_Signals_run_idx"
  ON public."AI_Crypto_Bot_AI_Trader_Signals" (run_id);

-- Limits the operator changes from the dashboard (append-only, newest row wins).
CREATE TABLE public."AI_Crypto_Bot_AI_Trader_Settings" (
  id bigint GENERATED ALWAYS AS IDENTITY,
  max_calls_per_day integer NOT NULL,
  scan_interval_minutes integer NOT NULL,
  review_interval_minutes integer NOT NULL,
  changed_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Settings_pkey" PRIMARY KEY (id),
  CONSTRAINT "AI_Crypto_Bot_AI_Trader_Settings_values_valid"
    CHECK (max_calls_per_day BETWEEN 1 AND 100
      AND scan_interval_minutes BETWEEN 15 AND 360
      AND review_interval_minutes BETWEEN 15 AND 240
      AND pg_catalog.btrim(changed_by) <> '' AND pg_catalog.length(changed_by) <= 100)
);

CREATE INDEX "AI_Crypto_Bot_AI_Trader_Settings_created_idx"
  ON public."AI_Crypto_Bot_AI_Trader_Settings" (created_at DESC, id DESC);

-- The strategy switch (Settings page) now also covers the AI Trader.
ALTER TABLE public."AI_Crypto_Bot_Strategy_Switches"
  DROP CONSTRAINT "AI_Crypto_Bot_Strategy_Switches_key_valid",
  ADD CONSTRAINT "AI_Crypto_Bot_Strategy_Switches_key_valid"
    CHECK (strategy_key IN (
      'crash-rebound', 'deep-dip', 'trend-pullback', 'squeeze-breakout', 'ai-trader'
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

  -- The runtime stores model calls and signals with the paper role and reads them back with it.
  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT ON TABLE public."AI_Crypto_Bot_AI_Trader_Runs" TO %I',
    v_paper_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT ON TABLE public."AI_Crypto_Bot_AI_Trader_Signals" TO %I',
    v_paper_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT ON TABLE public."AI_Crypto_Bot_AI_Trader_Settings" TO %I',
    v_paper_role_name
  );
END;
$migration$;

COMMIT;
