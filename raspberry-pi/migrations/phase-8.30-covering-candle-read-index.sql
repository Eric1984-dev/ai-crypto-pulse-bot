BEGIN;

CREATE INDEX "AI_Crypto_Bot_Candles_strategy_read_idx"
  ON public."AI_Crypto_Bot_Candles" (symbol, interval, "timestamp" DESC)
  INCLUDE (open, high, low, close, volume);

COMMIT;
