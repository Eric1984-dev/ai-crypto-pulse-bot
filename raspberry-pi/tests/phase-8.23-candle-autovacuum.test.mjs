import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("Phase 8.23 configures lower autovacuum thresholds only for the candle table", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Candles" (id bigint PRIMARY KEY);
      CREATE TABLE public."AI_Crypto_Bot_AI_Decisions" (id bigint PRIMARY KEY);
    `);
    const migration = await readFile(
      new URL("../migrations/phase-8.23-candle-autovacuum-tuning.sql", import.meta.url),
      "utf8"
    );
    await database.exec(migration);

    const candleOptions = await database.query(`
      SELECT reloptions
      FROM pg_catalog.pg_class
      WHERE oid = 'public."AI_Crypto_Bot_Candles"'::regclass
    `);
    const decisionOptions = await database.query(`
      SELECT reloptions
      FROM pg_catalog.pg_class
      WHERE oid = 'public."AI_Crypto_Bot_AI_Decisions"'::regclass
    `);

    assert.deepEqual(candleOptions.rows[0].reloptions.sort(), [
      "autovacuum_vacuum_insert_scale_factor=0.05",
      "autovacuum_vacuum_insert_threshold=1000",
      "autovacuum_vacuum_scale_factor=0.05",
      "autovacuum_vacuum_threshold=1000"
    ]);
    assert.equal(decisionOptions.rows[0].reloptions, null);
  } finally {
    await database.close();
  }
});
