import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("Phase 8.22 adds the covering index required by Analytics decision summaries", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_AI_Decisions" (
        id uuid PRIMARY KEY,
        symbol text NOT NULL,
        decision text NOT NULL,
        confidence numeric NOT NULL,
        strategy_name text,
        strategy_version text,
        created_at timestamptz NOT NULL
      )
    `);
    const migration = await readFile(
      new URL("../migrations/phase-8.22-analytics-decision-summary-index.sql", import.meta.url),
      "utf8"
    );
    await database.exec(migration);

    const result = await database.query(`
      SELECT indexdef
      FROM pg_catalog.pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'AI_Crypto_Bot_AI_Decisions'
        AND indexname = 'AI_Crypto_Bot_AI_Decisions_analytics_summary_idx'
    `);

    assert.equal(result.rows.length, 1);
    assert.match(
      result.rows[0].indexdef,
      /ON public\."AI_Crypto_Bot_AI_Decisions" USING btree \(created_at DESC\) INCLUDE \(symbol, decision, confidence, strategy_name, strategy_version\)/
    );
  } finally {
    await database.close();
  }
});
