import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("Phase 8.30 adds a covering index for bounded candle history reads", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Candles" (
        symbol text NOT NULL,
        interval text NOT NULL,
        timestamp timestamptz NOT NULL,
        open numeric NOT NULL,
        high numeric NOT NULL,
        low numeric NOT NULL,
        close numeric NOT NULL,
        volume numeric NOT NULL,
        CONSTRAINT "AI_Crypto_Bot_Candles_symbol_interval_timestamp_key"
          UNIQUE (symbol, interval, timestamp)
      )
    `);
    const migration = await readFile(
      new URL("../migrations/phase-8.30-covering-candle-read-index.sql", import.meta.url),
      "utf8"
    );
    await database.exec(migration);

    const result = await database.query(`
      SELECT indexdef
      FROM pg_catalog.pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'AI_Crypto_Bot_Candles'
        AND indexname = 'AI_Crypto_Bot_Candles_strategy_read_idx'
    `);
    assert.equal(result.rows.length, 1);
    assert.match(result.rows[0].indexdef, /\(symbol, "interval", "timestamp" DESC\)/);
    assert.match(result.rows[0].indexdef, /INCLUDE \(open, high, low, close, volume\)/);
  } finally {
    await database.close();
  }
});
