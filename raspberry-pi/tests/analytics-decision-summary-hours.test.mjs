import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("Phase 8.29 backfills hourly decision groups and maintains inserts once per batch", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE ROLE dashboard_reader LOGIN;
      CREATE ROLE analysis_writer LOGIN;
      CREATE TABLE public."AI_Crypto_Bot_AI_Decisions" (
        id uuid PRIMARY KEY,
        symbol text,
        decision text,
        confidence numeric,
        strategy_name text,
        strategy_version text,
        created_at timestamptz NOT NULL
      );
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, symbol, decision, confidence, strategy_name, strategy_version, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000000001', 'BTC-EUR', 'BUY', 82,
         'Trend', 'v1', '2026-03-20T10:15:00Z'),
        ('00000000-0000-4000-8000-000000000002', 'ETH-EUR', 'WAIT', 65,
         'Trend', 'v1', '2026-03-20T10:45:00Z'),
        ('00000000-0000-4000-8000-000000000003', 'SOL-EUR', 'SELL', 49,
         'MeanRev', 'v2', '2026-03-20T11:10:00Z')
    `);
    await database.query(
      "SELECT pg_catalog.set_config('cryptopulse.dashboard_database_user', $1, false)",
      ["dashboard_reader"]
    );
    const migration = await readFile(
      new URL("../migrations/phase-8.29-hourly-decision-summary.sql", import.meta.url),
      "utf8"
    );
    await database.exec(migration);
    await database.exec(`
      GRANT INSERT ON public."AI_Crypto_Bot_AI_Decisions" TO analysis_writer;
      SET ROLE analysis_writer;
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, symbol, decision, confidence, strategy_name, strategy_version, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000000006', 'DOGE-EUR', 'HOLD', 72,
         'Trend', 'v1', '2026-03-20T12:15:00Z');
      RESET ROLE;
    `);

    const backfilled = await database.query(`
      SELECT hour_start, dimension, label, decision_count
      FROM public."AI_Crypto_Bot_Decision_Summary_Hours"
      WHERE hour_start IN ('2026-03-20T10:00:00Z', '2026-03-20T12:00:00Z')
        AND dimension IN ('total', 'below70', 'action', 'confidence-action', 'symbol')
      ORDER BY hour_start, dimension, label
    `);
    assert.deepEqual(backfilled.rows.map((row) =>
      [row.hour_start.toISOString(), row.dimension, row.label, row.decision_count]), [
      ["2026-03-20T10:00:00.000Z", "action", "BUY", 1],
      ["2026-03-20T10:00:00.000Z", "action", "WAIT", 1],
      ["2026-03-20T10:00:00.000Z", "below70", "", 1],
      ["2026-03-20T10:00:00.000Z", "confidence-action", "BUY|[80,90)", 1],
      ["2026-03-20T10:00:00.000Z", "confidence-action", "WAIT|[60,70)", 1],
      ["2026-03-20T10:00:00.000Z", "symbol", "BTC-EUR", 1],
      ["2026-03-20T10:00:00.000Z", "symbol", "ETH-EUR", 1],
      ["2026-03-20T10:00:00.000Z", "total", "", 2],
      ["2026-03-20T12:00:00.000Z", "action", "HOLD", 1],
      ["2026-03-20T12:00:00.000Z", "below70", "", 0],
      ["2026-03-20T12:00:00.000Z", "confidence-action", "HOLD|[70,80)", 1],
      ["2026-03-20T12:00:00.000Z", "symbol", "DOGE-EUR", 1],
      ["2026-03-20T12:00:00.000Z", "total", "", 1]
    ]);

    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, symbol, decision, confidence, strategy_name, strategy_version, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000000004', 'ADA-EUR', 'BUY', 90,
         'Trend', 'v1', '2026-03-20T10:30:00Z'),
        ('00000000-0000-4000-8000-000000000005', 'ADA-EUR', 'BUY', 90,
         'Trend', 'v1', '2026-03-20T10:31:00Z')
    `);

    const maintained = await database.query(`
      SELECT dimension, label, decision_count
      FROM public."AI_Crypto_Bot_Decision_Summary_Hours"
      WHERE hour_start = '2026-03-20T10:00:00Z'
        AND dimension IN ('total', 'action', 'symbol')
      ORDER BY dimension, label
    `);
    assert.deepEqual(maintained.rows.map((row) =>
      [row.dimension, row.label, row.decision_count]), [
      ["action", "BUY", 3],
      ["action", "WAIT", 1],
      ["symbol", "ADA-EUR", 2],
      ["symbol", "BTC-EUR", 1],
      ["symbol", "ETH-EUR", 1],
      ["total", "", 4]
    ]);

    await database.query(`
      UPDATE public."AI_Crypto_Bot_AI_Decisions"
      SET symbol = 'SOL-EUR', decision = 'SELL'
      WHERE id = '00000000-0000-4000-8000-000000000004'
    `);
    await database.query(`
      DELETE FROM public."AI_Crypto_Bot_AI_Decisions"
      WHERE id = '00000000-0000-4000-8000-000000000005'
    `);
    const afterChanges = await database.query(`
      SELECT dimension, label, decision_count
      FROM public."AI_Crypto_Bot_Decision_Summary_Hours"
      WHERE hour_start = '2026-03-20T10:00:00Z'
        AND dimension IN ('total', 'action', 'symbol')
      ORDER BY dimension, label
    `);
    assert.deepEqual(afterChanges.rows.map((row) =>
      [row.dimension, row.label, row.decision_count]), [
      ["action", "BUY", 1],
      ["action", "SELL", 1],
      ["action", "WAIT", 1],
      ["symbol", "BTC-EUR", 1],
      ["symbol", "ETH-EUR", 1],
      ["symbol", "SOL-EUR", 1],
      ["total", "", 3]
    ]);

    const privilege = await database.query(`
      SELECT pg_catalog.has_table_privilege(
        'dashboard_reader',
        'public."AI_Crypto_Bot_Decision_Summary_Hours"',
        'SELECT'
      ) AS can_read,
      (
        pg_catalog.has_table_privilege(
          'dashboard_reader',
          'public."AI_Crypto_Bot_Decision_Summary_Hours"',
          'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'dashboard_reader',
          'public."AI_Crypto_Bot_Decision_Summary_Hours"',
          'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'dashboard_reader',
          'public."AI_Crypto_Bot_Decision_Summary_Hours"',
          'DELETE'
        )
      ) AS can_write
    `);
    assert.equal(privilege.rows[0].can_read, true);
    assert.equal(privilege.rows[0].can_write, false);
  } finally {
    await database.close();
  }
});
