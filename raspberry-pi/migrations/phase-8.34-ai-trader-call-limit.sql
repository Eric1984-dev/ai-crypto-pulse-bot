-- AI Trader: raise the upper bound of the daily request limit that the operator can set from
-- the Settings page, from 100 to 200 (the operator asked for 150). Only the CHECK constraint
-- changes; no data is touched and the other bounds stay as they were in phase 8.32.
-- Run as the schema owner. Rollback: restore the 8.32 constraint (BETWEEN 1 AND 100) after
-- making sure no stored row has max_calls_per_day above 100.
BEGIN;

ALTER TABLE public."AI_Crypto_Bot_AI_Trader_Settings"
  DROP CONSTRAINT "AI_Crypto_Bot_AI_Trader_Settings_values_valid",
  ADD CONSTRAINT "AI_Crypto_Bot_AI_Trader_Settings_values_valid"
    CHECK (max_calls_per_day BETWEEN 1 AND 200
      AND scan_interval_minutes BETWEEN 15 AND 360
      AND review_interval_minutes BETWEEN 15 AND 240
      AND pg_catalog.btrim(changed_by) <> '' AND pg_catalog.length(changed_by) <= 100);

COMMIT;
