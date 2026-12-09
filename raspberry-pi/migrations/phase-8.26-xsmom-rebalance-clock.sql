BEGIN;

CREATE TABLE public."AI_Crypto_Bot_Strategy_Rebalance_State" (
  portfolio_id uuid NOT NULL
    REFERENCES public."AI_Crypto_Bot_Portfolios"(id) ON DELETE RESTRICT,
  strategy_version text NOT NULL,
  last_rebalance_at timestamptz,
  last_analysis_run_id uuid
    REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id) ON DELETE RESTRICT,
  CONSTRAINT "AI_Crypto_Bot_Strategy_Rebalance_State_pkey"
    PRIMARY KEY (portfolio_id, strategy_version),
  CONSTRAINT "AI_Crypto_Bot_Strategy_Rebalance_State_version_valid"
    CHECK (strategy_version = '3.1.1-xsmom-daily'),
  CONSTRAINT "AI_Crypto_Bot_Strategy_Rebalance_State_timestamp_valid"
    CHECK (
      (last_rebalance_at IS NULL AND last_analysis_run_id IS NULL)
      OR (last_rebalance_at IS NOT NULL AND last_analysis_run_id IS NOT NULL)
    )
);

INSERT INTO public."AI_Crypto_Bot_Strategy_Rebalance_State"
  (portfolio_id, strategy_version, last_rebalance_at, last_analysis_run_id)
SELECT portfolio.id, '3.1.1-xsmom-daily', NULL, NULL
FROM public."AI_Crypto_Bot_Portfolios" AS portfolio
WHERE portfolio.user_id = '00000000-0000-4000-8000-000000000100'::uuid;

WITH complete_rebalances AS (
  SELECT portfolio.id AS portfolio_id,
         run.analysis_run_id,
         run.completed_at,
         ROW_NUMBER() OVER (
           PARTITION BY portfolio.id
           ORDER BY run.completed_at DESC, run.analysis_run_id DESC
         ) AS recency
  FROM public."AI_Crypto_Bot_Portfolios" AS portfolio
  JOIN public."AI_Crypto_Bot_Analysis_Runs" AS run
    ON run.status = 'COMPLETED'
   AND run.completed_at IS NOT NULL
   AND run.completed_at <= pg_catalog.clock_timestamp()
   AND run.analyzed_markets > 0
   AND run.strategy_versions @> '[{"version":"3.1.1-xsmom-daily"}]'::jsonb
  JOIN public."AI_Crypto_Bot_Analysis_Run_Decisions" AS run_decision
    ON run_decision.analysis_run_id = run.analysis_run_id
  JOIN public."AI_Crypto_Bot_AI_Decisions" AS decision
    ON decision.id = run_decision.decision_id
   AND decision.strategy_version = '3.1.1-xsmom-daily'
  WHERE portfolio.user_id = '00000000-0000-4000-8000-000000000100'::uuid
  GROUP BY portfolio.id, run.analysis_run_id, run.completed_at, run.analyzed_markets
  HAVING COUNT(decision.id) = run.analyzed_markets
     AND COUNT(decision.id) FILTER (
       WHERE decision.indicators ->> 'universeEligible' = 'true'
     ) > 0
     AND COUNT(decision.id) FILTER (
       WHERE decision.indicators ->> 'universeEligible' = 'true'
         AND decision.indicators ->> 'rebalanceDue' = 'true'
     ) = COUNT(decision.id) FILTER (
       WHERE decision.indicators ->> 'universeEligible' = 'true'
     )
)
INSERT INTO public."AI_Crypto_Bot_Strategy_Rebalance_State"
  (portfolio_id, strategy_version, last_rebalance_at, last_analysis_run_id)
SELECT portfolio_id, '3.1.1-xsmom-daily', completed_at, analysis_run_id
FROM complete_rebalances
WHERE recency = 1
ON CONFLICT (portfolio_id, strategy_version) DO UPDATE
SET last_rebalance_at = EXCLUDED.last_rebalance_at,
    last_analysis_run_id = EXCLUDED.last_analysis_run_id;

DO $migration$
DECLARE
  v_ai_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.ai_database_user', true), ''
  );
BEGIN
  IF v_ai_role_name IS NULL THEN
    RAISE EXCEPTION
      'Set cryptopulse.ai_database_user to the configured AI runtime role before applying this migration.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = v_ai_role_name
      AND rolcanlogin
      AND NOT rolsuper
      AND NOT rolcreatedb
      AND NOT rolcreaterole
      AND NOT rolbypassrls
  ) THEN
    RAISE EXCEPTION 'Configured AI runtime role "%" is missing or privileged.', v_ai_role_name;
  END IF;

  EXECUTE pg_catalog.format(
    'GRANT SELECT, INSERT, UPDATE ON TABLE public."AI_Crypto_Bot_Strategy_Rebalance_State" TO %I',
    v_ai_role_name
  );
END;
$migration$;

COMMIT;
