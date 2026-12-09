BEGIN;

ALTER TABLE public."AI_Crypto_Bot_Trades"
  DROP CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid",
  ADD CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid"
    CHECK (execution_reason IN (
      'AI_DECISION',
      'ATR_TRAILING_EXIT',
      'MAX_POSITION_LOSS_EXIT',
      'PARTIAL_PROFIT_TAKE',
      'MEANREV_STOP_LOSS_EXIT',
      'MEANREV_TRAILING_TP_EXIT'
    ));

COMMIT;
