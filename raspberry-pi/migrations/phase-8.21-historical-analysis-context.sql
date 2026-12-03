BEGIN;

CREATE TABLE public."AI_Crypto_Bot_Analysis_Runs" (
  analysis_run_id uuid PRIMARY KEY,
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  status text NOT NULL,
  strategy_hash text NOT NULL,
  strategy_versions jsonb NOT NULL,
  market_universe jsonb,
  analyzed_markets integer,
  decisions_generated integer,
  decisions_stored integer,
  failure_code text,
  CONSTRAINT "AI_Crypto_Bot_Analysis_Runs_status_valid"
    CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
  CONSTRAINT "AI_Crypto_Bot_Analysis_Runs_hash_valid"
    CHECK (strategy_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "AI_Crypto_Bot_Analysis_Runs_versions_valid"
    CHECK (jsonb_typeof(strategy_versions) = 'array'),
  CONSTRAINT "AI_Crypto_Bot_Analysis_Runs_universe_valid"
    CHECK (market_universe IS NULL OR jsonb_typeof(market_universe) = 'array'),
  CONSTRAINT "AI_Crypto_Bot_Analysis_Runs_counts_valid"
    CHECK (
      (analyzed_markets IS NULL OR analyzed_markets >= 0)
      AND (decisions_generated IS NULL OR decisions_generated >= 0)
      AND (decisions_stored IS NULL OR decisions_stored >= 0)
    ),
  CONSTRAINT "AI_Crypto_Bot_Analysis_Runs_completion_valid"
    CHECK (
      (status = 'RUNNING' AND completed_at IS NULL AND failure_code IS NULL)
      OR (status = 'COMPLETED' AND completed_at IS NOT NULL AND failure_code IS NULL)
      OR (status = 'FAILED' AND completed_at IS NOT NULL AND failure_code IS NOT NULL)
    )
);

CREATE TABLE public."AI_Crypto_Bot_Analysis_Run_Decisions" (
  analysis_run_id uuid NOT NULL
    REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id) ON DELETE RESTRICT,
  decision_id uuid NOT NULL
    REFERENCES public."AI_Crypto_Bot_AI_Decisions"(id) ON DELETE CASCADE,
  linked_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "AI_Crypto_Bot_Analysis_Run_Decisions_pkey"
    PRIMARY KEY (analysis_run_id, decision_id)
);

ALTER TABLE public."AI_Crypto_Bot_Market_Data"
  ADD COLUMN bid numeric,
  ADD COLUMN ask numeric,
  ADD CONSTRAINT "AI_Crypto_Bot_Market_Data_bid_valid"
    CHECK (bid IS NULL OR bid > 0),
  ADD CONSTRAINT "AI_Crypto_Bot_Market_Data_ask_valid"
    CHECK (ask IS NULL OR ask > 0),
  ADD CONSTRAINT "AI_Crypto_Bot_Market_Data_spread_valid"
    CHECK (bid IS NULL OR ask IS NULL OR bid <= ask);

ALTER TABLE public."AI_Crypto_Bot_AI_Decisions"
  ADD COLUMN analysis_run_id uuid
    REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id) ON DELETE RESTRICT,
  ADD COLUMN market_price numeric,
  ADD COLUMN market_snapshot_at timestamptz,
  ADD COLUMN market_bid numeric,
  ADD COLUMN market_ask numeric,
  ADD CONSTRAINT "AI_Crypto_Bot_AI_Decisions_market_price_valid"
    CHECK (market_price IS NULL OR market_price > 0),
  ADD CONSTRAINT "AI_Crypto_Bot_AI_Decisions_market_bid_valid"
    CHECK (market_bid IS NULL OR market_bid > 0),
  ADD CONSTRAINT "AI_Crypto_Bot_AI_Decisions_market_ask_valid"
    CHECK (market_ask IS NULL OR market_ask > 0),
  ADD CONSTRAINT "AI_Crypto_Bot_AI_Decisions_market_snapshot_valid"
    CHECK (
      (market_price IS NULL AND market_snapshot_at IS NULL)
      OR (market_price IS NOT NULL AND market_snapshot_at IS NOT NULL)
    ),
  ADD CONSTRAINT "AI_Crypto_Bot_AI_Decisions_market_spread_valid"
    CHECK (market_bid IS NULL OR market_ask IS NULL OR market_bid <= market_ask);

ALTER TABLE public."AI_Crypto_Bot_Paper_Execution_Audit"
  ADD COLUMN analysis_run_id uuid
    REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id) ON DELETE RESTRICT,
  ADD COLUMN market_price numeric,
  ADD COLUMN market_snapshot_at timestamptz,
  ADD COLUMN market_bid numeric,
  ADD COLUMN market_ask numeric,
  ADD CONSTRAINT "AI_Crypto_Bot_Paper_Execution_Audit_market_price_valid"
    CHECK (market_price IS NULL OR market_price > 0),
  ADD CONSTRAINT "AI_Crypto_Bot_Paper_Execution_Audit_market_bid_valid"
    CHECK (market_bid IS NULL OR market_bid > 0),
  ADD CONSTRAINT "AI_Crypto_Bot_Paper_Execution_Audit_market_ask_valid"
    CHECK (market_ask IS NULL OR market_ask > 0),
  ADD CONSTRAINT "AI_Crypto_Bot_Paper_Execution_Audit_market_snapshot_valid"
    CHECK (
      (market_price IS NULL AND market_snapshot_at IS NULL)
      OR (market_price IS NOT NULL AND market_snapshot_at IS NOT NULL)
    ),
  ADD CONSTRAINT "AI_Crypto_Bot_Paper_Execution_Audit_market_spread_valid"
    CHECK (market_bid IS NULL OR market_ask IS NULL OR market_bid <= market_ask);

CREATE TABLE public."AI_Crypto_Bot_Candle_Gaps" (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  symbol text NOT NULL
    REFERENCES public."AI_Crypto_Bot_Watched_Markets"(symbol) ON DELETE RESTRICT,
  interval text NOT NULL,
  gap_start_at timestamptz NOT NULL,
  gap_end_at timestamptz NOT NULL,
  observed_condition text NOT NULL,
  cause_code text,
  detected_at timestamptz NOT NULL,
  last_detected_at timestamptz NOT NULL,
  retry_after_at timestamptz NOT NULL,
  last_retry_at timestamptz,
  retry_count integer NOT NULL DEFAULT 0,
  resolved_at timestamptz,
  CONSTRAINT "AI_Crypto_Bot_Candle_Gaps_interval_valid"
    CHECK (interval IN ('1m', '5m', '15m', '1h', '4h', '1d')),
  CONSTRAINT "AI_Crypto_Bot_Candle_Gaps_range_valid"
    CHECK (gap_start_at < gap_end_at),
  CONSTRAINT "AI_Crypto_Bot_Candle_Gaps_condition_valid"
    CHECK (observed_condition IN (
      'CANDLE_OMITTED',
      'PROVIDER_REQUEST_FAILED',
      'PROVIDER_RETURNED_NO_CLOSED_CANDLES'
    )),
  CONSTRAINT "AI_Crypto_Bot_Candle_Gaps_cause_valid"
    CHECK (cause_code IS NULL OR cause_code ~ '^[A-Z0-9_]{1,64}$'),
  CONSTRAINT "AI_Crypto_Bot_Candle_Gaps_retry_valid"
    CHECK (retry_count >= 0),
  CONSTRAINT "AI_Crypto_Bot_Candle_Gaps_resolution_valid"
    CHECK (
      (resolved_at IS NULL)
      OR (resolved_at >= detected_at)
    ),
  CONSTRAINT "AI_Crypto_Bot_Candle_Gaps_start_unique"
    UNIQUE (symbol, interval, gap_start_at)
);

CREATE INDEX "AI_Crypto_Bot_Candle_Gaps_retry_idx"
  ON public."AI_Crypto_Bot_Candle_Gaps"
    (interval, retry_after_at, symbol, gap_start_at)
  WHERE resolved_at IS NULL;

CREATE TABLE public."AI_Crypto_Bot_Paper_Exit_Evaluations" (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  evaluation_run_id uuid NOT NULL,
  analysis_run_id uuid
    REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id) ON DELETE RESTRICT,
  portfolio_id uuid NOT NULL
    REFERENCES public."AI_Crypto_Bot_Portfolios"(id) ON DELETE RESTRICT,
  position_id uuid NOT NULL
    REFERENCES public."AI_Crypto_Bot_Positions"(id) ON DELETE RESTRICT,
  symbol text NOT NULL,
  strategy_version text NOT NULL,
  evaluated_at timestamptz NOT NULL,
  outcome text NOT NULL,
  reason_code text NOT NULL,
  trigger_source text,
  trigger_candle_at timestamptz,
  market_price numeric,
  market_snapshot_at timestamptz,
  market_bid numeric,
  market_ask numeric,
  exit_price numeric,
  exit_assessment jsonb NOT NULL,
  trade_id uuid
    REFERENCES public."AI_Crypto_Bot_Trades"(id) ON DELETE RESTRICT,
  CONSTRAINT "AI_Crypto_Bot_Paper_Exit_Evaluations_symbol_valid"
    CHECK (symbol ~ '^[A-Z0-9]+-EUR$'),
  CONSTRAINT "AI_Crypto_Bot_Paper_Exit_Evaluations_outcome_valid"
    CHECK (outcome IN ('NO_ACTION', 'EXECUTED', 'SKIPPED')),
  CONSTRAINT "AI_Crypto_Bot_Paper_Exit_Evaluations_reason_valid"
    CHECK (reason_code ~ '^[A-Z0-9_]{1,64}$'),
  CONSTRAINT "AI_Crypto_Bot_Paper_Exit_Evaluations_price_valid"
    CHECK (
      (market_price IS NULL OR market_price > 0)
      AND (market_bid IS NULL OR market_bid > 0)
      AND (market_ask IS NULL OR market_ask > 0)
      AND (exit_price IS NULL OR exit_price > 0)
      AND (market_bid IS NULL OR market_ask IS NULL OR market_bid <= market_ask)
    ),
  CONSTRAINT "AI_Crypto_Bot_Paper_Exit_Evaluations_snapshot_valid"
    CHECK (
      (market_price IS NULL AND market_snapshot_at IS NULL)
      OR (market_price IS NOT NULL AND market_snapshot_at IS NOT NULL)
    ),
  CONSTRAINT "AI_Crypto_Bot_Paper_Exit_Evaluations_payload_valid"
    CHECK (jsonb_typeof(exit_assessment) = 'object'),
  CONSTRAINT "AI_Crypto_Bot_Paper_Exit_Evaluations_trade_link_valid"
    CHECK (
      (outcome = 'EXECUTED' AND trade_id IS NOT NULL)
      OR (outcome IN ('NO_ACTION', 'SKIPPED') AND trade_id IS NULL)
    ),
  CONSTRAINT "AI_Crypto_Bot_Paper_Exit_Evaluations_run_position_unique"
    UNIQUE (evaluation_run_id, position_id)
);

CREATE INDEX "AI_Crypto_Bot_Paper_Exit_Evaluations_history_idx"
  ON public."AI_Crypto_Bot_Paper_Exit_Evaluations"
    (portfolio_id, evaluated_at, id);

CREATE INDEX "AI_Crypto_Bot_Analysis_Run_Decisions_decision_idx"
  ON public."AI_Crypto_Bot_Analysis_Run_Decisions"
    (decision_id, linked_at, analysis_run_id);

DO $migration$
DECLARE
  v_dashboard_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.dashboard_database_user', true), ''
  );
  v_ingestion_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.ingestion_database_user', true), ''
  );
  v_ai_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.ai_database_user', true), ''
  );
  v_paper_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.paper_database_user', true), ''
  );
  v_role_name text;
BEGIN
  IF v_dashboard_role_name IS NULL
    OR v_ingestion_role_name IS NULL
    OR v_ai_role_name IS NULL
    OR v_paper_role_name IS NULL THEN
    RAISE EXCEPTION
      'Set cryptopulse.dashboard_database_user, cryptopulse.ingestion_database_user, cryptopulse.ai_database_user, and cryptopulse.paper_database_user before applying this migration.';
  END IF;
  IF (SELECT count(DISTINCT role_name)
      FROM unnest(ARRAY[
        v_dashboard_role_name,
        v_ingestion_role_name,
        v_ai_role_name,
        v_paper_role_name
      ]) AS role_name) <> 4 THEN
    RAISE EXCEPTION 'Dashboard, ingestion, AI, and paper database roles must be distinct.';
  END IF;
  FOREACH v_role_name IN ARRAY ARRAY[
    v_dashboard_role_name,
    v_ingestion_role_name,
    v_ai_role_name,
    v_paper_role_name
  ] LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_roles
      WHERE rolname = v_role_name
        AND rolcanlogin
        AND NOT rolsuper
        AND NOT rolcreatedb
        AND NOT rolcreaterole
        AND NOT rolbypassrls
    ) THEN
      RAISE EXCEPTION 'Configured runtime role "%" is missing or privileged.', v_role_name;
    END IF;
  END LOOP;

  EXECUTE pg_catalog.format(
    'GRANT SELECT ON TABLE public."AI_Crypto_Bot_Analysis_Runs", public."AI_Crypto_Bot_Analysis_Run_Decisions", public."AI_Crypto_Bot_Candle_Gaps", public."AI_Crypto_Bot_Paper_Exit_Evaluations" TO %I',
    v_dashboard_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT, UPDATE ON TABLE public."AI_Crypto_Bot_Candle_Gaps" TO %I',
    v_ingestion_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT, UPDATE ON TABLE public."AI_Crypto_Bot_Analysis_Runs" TO %I',
    v_ai_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT ON TABLE public."AI_Crypto_Bot_Analysis_Run_Decisions" TO %I',
    v_ai_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT ON TABLE public."AI_Crypto_Bot_Paper_Exit_Evaluations" TO %I',
    v_paper_role_name
  );
END;
$migration$;

COMMIT;
