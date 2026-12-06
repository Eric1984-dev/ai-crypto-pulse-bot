BEGIN;

ALTER TABLE public."AI_Crypto_Bot_Candles" SET (
  autovacuum_vacuum_threshold = 1000,
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_vacuum_insert_threshold = 1000,
  autovacuum_vacuum_insert_scale_factor = 0.05
);

COMMIT;
