import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("Phase 8.24 adds mean-reversion exit reasons without removing existing reasons", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Trades" (
        execution_reason text NOT NULL,
        CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid"
          CHECK (execution_reason IN (
            'AI_DECISION',
            'ATR_TRAILING_EXIT',
            'MAX_POSITION_LOSS_EXIT',
            'PARTIAL_PROFIT_TAKE'
          ))
      );
      INSERT INTO public."AI_Crypto_Bot_Trades" (execution_reason)
      VALUES ('AI_DECISION');
    `);
    const migration = await readFile(
      new URL("../migrations/phase-8.24-meanrev-exit-reasons.sql", import.meta.url),
      "utf8"
    );
    await database.exec(migration);
    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_Trades" (execution_reason)
      VALUES
        ('MEANREV_STOP_LOSS_EXIT'),
        ('MEANREV_TRAILING_TP_EXIT'),
        ('PARTIAL_PROFIT_TAKE');
    `);
    await assert.rejects(
      database.query(`
        INSERT INTO public."AI_Crypto_Bot_Trades" (execution_reason)
        VALUES ('UNRECOGNIZED_EXIT')
      `)
    );
    const result = await database.query(`
      SELECT execution_reason
      FROM public."AI_Crypto_Bot_Trades"
      ORDER BY execution_reason ASC
    `);
    assert.deepEqual(result.rows.map(({ execution_reason }) => execution_reason), [
      "AI_DECISION",
      "MEANREV_STOP_LOSS_EXIT",
      "MEANREV_TRAILING_TP_EXIT",
      "PARTIAL_PROFIT_TAKE"
    ]);
  } finally {
    await database.close();
  }
});
