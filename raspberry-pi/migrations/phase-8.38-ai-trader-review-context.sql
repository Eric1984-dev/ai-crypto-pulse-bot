-- Phase 8.38: what the AI Trader saw at each review, stored with the run.
-- review_context holds the shortlist shown to the model (symbol, price, returns, RSI, LATE tag), the market
-- situation, whether the push was wanted/paused/active and a prompt version, so that the model's choices
-- can later be compared with the other candidates of the same review. Additive and nullable: older runs stay NULL.
-- The paper role already has table-level SELECT and INSERT on the runs table (Phase 8.32), so no grant is needed.
BEGIN;

ALTER TABLE public."AI_Crypto_Bot_AI_Trader_Runs"
  ADD COLUMN IF NOT EXISTS review_context jsonb;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public."AI_Crypto_Bot_AI_Trader_Runs"'::regclass
      AND conname = 'AI_Crypto_Bot_AI_Trader_Runs_review_context_valid'
  ) THEN
    ALTER TABLE public."AI_Crypto_Bot_AI_Trader_Runs"
      ADD CONSTRAINT "AI_Crypto_Bot_AI_Trader_Runs_review_context_valid"
      CHECK (review_context IS NULL OR pg_catalog.jsonb_typeof(review_context) = 'object');
  END IF;
END;
$migration$;

COMMIT;
