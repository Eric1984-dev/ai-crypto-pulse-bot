BEGIN;

-- A position closed by the operator ("Sell now" button, or the automatic closing of paper
-- positions when switching to live trading). Same shape as the other exits: a SELL without a
-- decision, which the existing source constraint already allows.
ALTER TABLE public."AI_Crypto_Bot_Trades"
  DROP CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid",
  ADD CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid"
    CHECK (execution_reason IN (
      'AI_DECISION',
      'ATR_TRAILING_EXIT',
      'MAX_POSITION_LOSS_EXIT',
      'PARTIAL_PROFIT_TAKE',
      'MEANREV_STOP_LOSS_EXIT',
      'MEANREV_TRAILING_TP_EXIT',
      'INVENTORY_SCALPER_TARGET_EXIT',
      'INVENTORY_SCALPER_HARD_STOP_EXIT',
      'INVENTORY_SCALPER_TIME_STOP_EXIT',
      'INVENTORY_SCALPER_REGIME_EXIT',
      'MANUAL_SELL'
    ));

COMMIT;
