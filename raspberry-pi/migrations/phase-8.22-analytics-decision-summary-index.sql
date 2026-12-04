BEGIN;

CREATE INDEX "AI_Crypto_Bot_AI_Decisions_analytics_summary_idx"
  ON public."AI_Crypto_Bot_AI_Decisions" (created_at DESC)
  INCLUDE (symbol, decision, confidence, strategy_name, strategy_version);

COMMIT;
