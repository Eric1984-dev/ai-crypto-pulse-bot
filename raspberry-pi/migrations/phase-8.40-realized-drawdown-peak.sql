BEGIN;

-- Phase 8.40: the drawdown peak follows realized profit only (operator decision 2026-12-28).
-- peak_reset_at marks a manual peak reset: the peak then starts again at the realized value of that
-- moment. NULL means no reset. No data is changed here.
ALTER TABLE public."AI_Crypto_Bot_Portfolios"
  ADD COLUMN peak_reset_at timestamptz;

COMMIT;
