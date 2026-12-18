-- AI Trader shadow mode: the dashboard reads the recorded HOLD/EXIT verdicts from the run history.
-- Read-only grant for the dashboard reader role; no schema change.
BEGIN;

GRANT SELECT ON TABLE public."AI_Crypto_Bot_AI_Trader_Runs" TO ai_crypto_bot_runtime_reader;

COMMIT;
