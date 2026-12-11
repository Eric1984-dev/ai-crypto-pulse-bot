BEGIN;

DO $migration$
DECLARE
  v_dashboard_role_name text := nullif(
    pg_catalog.current_setting('cryptopulse.dashboard_database_user', true),
    ''
  );
  v_dashboard_role_ok boolean;
BEGIN
  IF v_dashboard_role_name IS NULL THEN
    RAISE EXCEPTION
      'Set cryptopulse.dashboard_database_user to the configured DATABASE_USER before applying this migration.';
  END IF;
  IF current_user = v_dashboard_role_name THEN
    RAISE EXCEPTION 'Apply this migration as a schema owner, not the dashboard role.';
  END IF;

  SELECT role_row.rolcanlogin AND NOT role_row.rolsuper
           AND NOT role_row.rolcreatedb AND NOT role_row.rolcreaterole
           AND NOT role_row.rolbypassrls
  INTO v_dashboard_role_ok
  FROM pg_catalog.pg_roles AS role_row
  WHERE role_row.rolname = v_dashboard_role_name;

  IF NOT FOUND OR NOT v_dashboard_role_ok THEN
    RAISE EXCEPTION
      'Configured DATABASE_USER role "%" must exist as a restricted login role.',
      v_dashboard_role_name;
  END IF;
  IF pg_catalog.has_schema_privilege(v_dashboard_role_name, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'DATABASE_USER must not create objects in the public schema.';
  END IF;
END;
$migration$;

LOCK TABLE public."AI_Crypto_Bot_AI_Decisions" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public."AI_Crypto_Bot_Decision_Summary_Hours" (
  hour_start timestamp with time zone NOT NULL,
  dimension text NOT NULL,
  label text NOT NULL,
  decision_count bigint NOT NULL CHECK (decision_count >= 0),
  CONSTRAINT "AI_Crypto_Bot_Decision_Summary_Hours_pkey"
    PRIMARY KEY (hour_start, dimension, label),
  CONSTRAINT "AI_Crypto_Bot_Decision_Summary_Hours_dimension_check"
    CHECK (dimension IN (
      'total',
      'below50',
      'below70',
      'invalid',
      'action',
      'confidence',
      'confidence-action',
      'legacy-confidence',
      'strategy',
      'strategy-version',
      'strategy-version-buy',
      'symbol'
    ))
);

CREATE FUNCTION public."AI_Crypto_Bot_Decision_Summary_Contributions"(
  p_decision text,
  p_confidence numeric,
  p_symbol text,
  p_strategy_name text,
  p_strategy_version text
)
RETURNS TABLE (dimension text, label text, decision_count bigint)
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $function$
  SELECT contribution.dimension,
         contribution.label,
         contribution.decision_count
  FROM (VALUES
    ('total'::text, ''::text, 1::bigint),
    ('below50'::text, ''::text,
      CASE WHEN p_confidence < 50 THEN 1::bigint ELSE 0::bigint END),
    ('below70'::text, ''::text,
      CASE WHEN p_confidence < 70 THEN 1::bigint ELSE 0::bigint END),
    ('invalid'::text, ''::text,
      CASE WHEN p_decision IS NULL
          OR p_decision NOT IN ('BUY', 'SELL', 'HOLD', 'WAIT')
          OR p_confidence IS NULL OR p_confidence < 0 OR p_confidence > 100
          OR p_symbol IS NULL OR p_symbol = ''
          OR ((p_strategy_name IS NULL) <> (p_strategy_version IS NULL))
          OR p_strategy_name = '' OR p_strategy_version = ''
        THEN 1::bigint ELSE 0::bigint END),
    ('action'::text, p_decision, 1::bigint),
    (
      CASE WHEN p_confidence >= 50 AND p_confidence <= 100
        THEN 'confidence'::text END,
      CASE
        WHEN p_confidence >= 50 AND p_confidence < 60 THEN '[50,60)'
        WHEN p_confidence >= 60 AND p_confidence < 70 THEN '[60,70)'
        WHEN p_confidence >= 70 AND p_confidence < 80 THEN '[70,80)'
        WHEN p_confidence >= 80 AND p_confidence < 90 THEN '[80,90)'
        WHEN p_confidence >= 90 AND p_confidence <= 100 THEN '[90,100]'
      END,
      CASE WHEN p_confidence >= 50 AND p_confidence <= 100
        THEN 1::bigint END
    ),
    (
      CASE WHEN p_confidence >= 50 AND p_confidence <= 100
        THEN 'confidence-action'::text END,
      p_decision || '|' || CASE
        WHEN p_confidence >= 50 AND p_confidence < 60 THEN '[50,60)'
        WHEN p_confidence >= 60 AND p_confidence < 70 THEN '[60,70)'
        WHEN p_confidence >= 70 AND p_confidence < 80 THEN '[70,80)'
        WHEN p_confidence >= 80 AND p_confidence < 90 THEN '[80,90)'
        WHEN p_confidence >= 90 AND p_confidence <= 100 THEN '[90,100]'
      END,
      CASE WHEN p_confidence >= 50 AND p_confidence <= 100
        THEN 1::bigint END
    ),
    (
      CASE WHEN p_confidence >= 70 AND p_confidence <= 100
        THEN 'legacy-confidence'::text END,
      CASE
        WHEN p_confidence >= 70 AND p_confidence < 75 THEN '70–75'
        WHEN p_confidence >= 75 AND p_confidence < 80 THEN '75–80'
        WHEN p_confidence >= 80 AND p_confidence < 85 THEN '80–85'
        WHEN p_confidence >= 85 AND p_confidence <= 100 THEN '85+'
      END,
      CASE WHEN p_confidence >= 70 AND p_confidence <= 100
        THEN 1::bigint END
    ),
    (
      CASE WHEN p_strategy_name IS NOT NULL AND p_strategy_version IS NOT NULL
        THEN 'strategy'::text END,
      p_strategy_name || ' · ' || p_strategy_version,
      CASE WHEN p_strategy_name IS NOT NULL AND p_strategy_version IS NOT NULL
        THEN 1::bigint END
    ),
    (
      CASE WHEN p_strategy_name IS NOT NULL AND p_strategy_version IS NOT NULL
        THEN 'strategy-version'::text END,
      p_strategy_name || ' · ' || p_strategy_version,
      CASE WHEN p_strategy_name IS NOT NULL AND p_strategy_version IS NOT NULL
        THEN 1::bigint END
    ),
    (
      CASE WHEN p_strategy_name IS NOT NULL AND p_strategy_version IS NOT NULL
          AND p_decision = 'BUY'
        THEN 'strategy-version-buy'::text END,
      p_strategy_name || ' · ' || p_strategy_version,
      CASE WHEN p_strategy_name IS NOT NULL AND p_strategy_version IS NOT NULL
          AND p_decision = 'BUY'
        THEN 1::bigint END
    ),
    ('symbol'::text, p_symbol, 1::bigint)
  ) AS contribution(dimension, label, decision_count)
  WHERE contribution.dimension IS NOT NULL
$function$;

CREATE FUNCTION public."AI_Crypto_Bot_Maintain_Decision_Summary_Hours"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  INSERT INTO public."AI_Crypto_Bot_Decision_Summary_Hours"
    (hour_start, dimension, label, decision_count)
  SELECT pg_catalog.date_trunc('hour', inserted.created_at, 'UTC'),
         contribution.dimension,
         COALESCE(contribution.label, ''),
         pg_catalog.sum(contribution.decision_count)::bigint
  FROM inserted_rows AS inserted
  CROSS JOIN LATERAL public."AI_Crypto_Bot_Decision_Summary_Contributions"(
    inserted.decision,
    inserted.confidence,
    inserted.symbol,
    inserted.strategy_name,
    inserted.strategy_version
  ) AS contribution
  GROUP BY 1, 2, 3
  ON CONFLICT (hour_start, dimension, label)
  DO UPDATE SET decision_count =
    public."AI_Crypto_Bot_Decision_Summary_Hours".decision_count
      + EXCLUDED.decision_count;
  RETURN NULL;
END;
$function$;

CREATE FUNCTION public."AI_Crypto_Bot_Remove_Decision_Summary_Hours"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  WITH removed AS (
    SELECT pg_catalog.date_trunc('hour', deleted.created_at, 'UTC') AS hour_start,
           contribution.dimension,
           COALESCE(contribution.label, '') AS label,
           pg_catalog.sum(contribution.decision_count)::bigint AS decision_count
    FROM deleted_rows AS deleted
    CROSS JOIN LATERAL public."AI_Crypto_Bot_Decision_Summary_Contributions"(
      deleted.decision,
      deleted.confidence,
      deleted.symbol,
      deleted.strategy_name,
      deleted.strategy_version
    ) AS contribution
    GROUP BY 1, 2, 3
  )
  UPDATE public."AI_Crypto_Bot_Decision_Summary_Hours" AS summary
  SET decision_count = summary.decision_count - removed.decision_count
  FROM removed
  WHERE summary.hour_start = removed.hour_start
    AND summary.dimension = removed.dimension
    AND summary.label = removed.label;

  DELETE FROM public."AI_Crypto_Bot_Decision_Summary_Hours"
  WHERE decision_count = 0;
  RETURN NULL;
END;
$function$;

CREATE FUNCTION public."AI_Crypto_Bot_Refresh_Decision_Summary_Hours"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  WITH removed AS (
    SELECT pg_catalog.date_trunc('hour', deleted.created_at, 'UTC') AS hour_start,
           contribution.dimension,
           COALESCE(contribution.label, '') AS label,
           pg_catalog.sum(contribution.decision_count)::bigint AS decision_count
    FROM deleted_rows AS deleted
    CROSS JOIN LATERAL public."AI_Crypto_Bot_Decision_Summary_Contributions"(
      deleted.decision,
      deleted.confidence,
      deleted.symbol,
      deleted.strategy_name,
      deleted.strategy_version
    ) AS contribution
    GROUP BY 1, 2, 3
  )
  UPDATE public."AI_Crypto_Bot_Decision_Summary_Hours" AS summary
  SET decision_count = summary.decision_count - removed.decision_count
  FROM removed
  WHERE summary.hour_start = removed.hour_start
    AND summary.dimension = removed.dimension
    AND summary.label = removed.label;

  DELETE FROM public."AI_Crypto_Bot_Decision_Summary_Hours"
  WHERE decision_count = 0;

  INSERT INTO public."AI_Crypto_Bot_Decision_Summary_Hours"
    (hour_start, dimension, label, decision_count)
  SELECT pg_catalog.date_trunc('hour', inserted.created_at, 'UTC'),
         contribution.dimension,
         COALESCE(contribution.label, ''),
         pg_catalog.sum(contribution.decision_count)::bigint
  FROM inserted_rows AS inserted
  CROSS JOIN LATERAL public."AI_Crypto_Bot_Decision_Summary_Contributions"(
    inserted.decision,
    inserted.confidence,
    inserted.symbol,
    inserted.strategy_name,
    inserted.strategy_version
  ) AS contribution
  GROUP BY 1, 2, 3
  ON CONFLICT (hour_start, dimension, label)
  DO UPDATE SET decision_count =
    public."AI_Crypto_Bot_Decision_Summary_Hours".decision_count
      + EXCLUDED.decision_count;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public."AI_Crypto_Bot_Decision_Summary_Contributions"(
  text, numeric, text, text, text
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public."AI_Crypto_Bot_Maintain_Decision_Summary_Hours"()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public."AI_Crypto_Bot_Remove_Decision_Summary_Hours"()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public."AI_Crypto_Bot_Refresh_Decision_Summary_Hours"()
  FROM PUBLIC;
REVOKE ALL ON TABLE public."AI_Crypto_Bot_Decision_Summary_Hours" FROM PUBLIC;

INSERT INTO public."AI_Crypto_Bot_Decision_Summary_Hours"
  (hour_start, dimension, label, decision_count)
SELECT pg_catalog.date_trunc('hour', decision.created_at, 'UTC'),
       contribution.dimension,
       COALESCE(contribution.label, ''),
       pg_catalog.sum(contribution.decision_count)::bigint
FROM public."AI_Crypto_Bot_AI_Decisions" AS decision
CROSS JOIN LATERAL public."AI_Crypto_Bot_Decision_Summary_Contributions"(
  decision.decision,
  decision.confidence,
  decision.symbol,
  decision.strategy_name,
  decision.strategy_version
) AS contribution
GROUP BY 1, 2, 3;

CREATE TRIGGER "AI_Crypto_Bot_AI_Decisions_hourly_summary_insert"
AFTER INSERT ON public."AI_Crypto_Bot_AI_Decisions"
REFERENCING NEW TABLE AS inserted_rows
FOR EACH STATEMENT
EXECUTE FUNCTION public."AI_Crypto_Bot_Maintain_Decision_Summary_Hours"();

CREATE TRIGGER "AI_Crypto_Bot_AI_Decisions_hourly_summary_delete"
AFTER DELETE ON public."AI_Crypto_Bot_AI_Decisions"
REFERENCING OLD TABLE AS deleted_rows
FOR EACH STATEMENT
EXECUTE FUNCTION public."AI_Crypto_Bot_Remove_Decision_Summary_Hours"();

CREATE TRIGGER "AI_Crypto_Bot_AI_Decisions_hourly_summary_update"
AFTER UPDATE ON public."AI_Crypto_Bot_AI_Decisions"
REFERENCING OLD TABLE AS deleted_rows NEW TABLE AS inserted_rows
FOR EACH STATEMENT
EXECUTE FUNCTION public."AI_Crypto_Bot_Refresh_Decision_Summary_Hours"();

DO $migration$
DECLARE
  v_dashboard_role_name text := pg_catalog.current_setting(
    'cryptopulse.dashboard_database_user'
  );
BEGIN
  EXECUTE pg_catalog.format(
    'GRANT SELECT ON TABLE public."AI_Crypto_Bot_Decision_Summary_Hours" TO %I',
    v_dashboard_role_name
  );
END;
$migration$;

COMMIT;
