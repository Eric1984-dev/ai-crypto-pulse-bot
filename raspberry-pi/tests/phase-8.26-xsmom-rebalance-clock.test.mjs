import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { AiAnalysisRepository } from "../src/repositories/ai-analysis-repository.mjs";

const migrationUrl = new URL(
  "../migrations/phase-8.26-xsmom-rebalance-clock.sql",
  import.meta.url
);
const SYSTEM_USER_ID = "00000000-0000-4000-8000-000000000100";
const PORTFOLIO_ID = "00000000-0000-4000-8000-000000000200";
const XSMOM_VERSION = "3.1.1-xsmom-daily";

async function createDatabase({ includeHistoricalRebalance = true } = {}) {
  const database = new PGlite();
  await database.exec(`
    CREATE ROLE ai_runtime LOGIN;
    CREATE TABLE public."AI_Crypto_Bot_Portfolios" (
      id uuid PRIMARY KEY,
      user_id uuid NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Analysis_Runs" (
      analysis_run_id uuid PRIMARY KEY,
      started_at timestamptz NOT NULL,
      completed_at timestamptz,
      status text NOT NULL,
      strategy_hash text NOT NULL,
      analyzed_markets integer,
      decisions_generated integer,
      decisions_stored integer,
      strategy_versions jsonb NOT NULL,
      market_universe jsonb,
      failure_code text
    );
    CREATE TABLE public."AI_Crypto_Bot_AI_Decisions" (
      id uuid PRIMARY KEY,
      analysis_run_id uuid NOT NULL,
      strategy_version text NOT NULL,
      indicators jsonb NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Analysis_Run_Decisions" (
      analysis_run_id uuid NOT NULL,
      decision_id uuid NOT NULL,
      PRIMARY KEY (analysis_run_id, decision_id)
    );
    CREATE TABLE public."AI_Crypto_Bot_Positions" (
      id uuid PRIMARY KEY,
      portfolio_id uuid NOT NULL,
      symbol text,
      status text NOT NULL,
      strategy_version text,
      created_at timestamptz NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Trades" (
      id uuid PRIMARY KEY,
      portfolio_id uuid NOT NULL,
      side text NOT NULL,
      strategy_version text NOT NULL,
      created_at timestamptz NOT NULL
    );
  `);
  await database.query(
    "SELECT pg_catalog.set_config('cryptopulse.ai_database_user', $1, false)",
    ["ai_runtime"]
  );
  await database.query(
    'INSERT INTO public."AI_Crypto_Bot_Portfolios" (id, user_id) VALUES ($1, $2)',
    [PORTFOLIO_ID, SYSTEM_USER_ID]
  );
  if (includeHistoricalRebalance) {
    await insertRun(database, "00000000-0000-4000-8000-000000000301", {
      completedAt: "2026-03-19T09:00:00.000Z",
      analyzedMarkets: 2,
      rebalanceDue: true
    });
    await insertRun(database, "00000000-0000-4000-8000-000000000302", {
      completedAt: "2026-03-19T10:00:00.000Z",
      analyzedMarkets: 2,
      rebalanceDue: true
    });
    await insertRun(database, "00000000-0000-4000-8000-000000000303", {
      completedAt: "2026-03-19T11:00:00.000Z",
      analyzedMarkets: 2,
      rebalanceDue: false
    });
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, portfolio_id, side, strategy_version, created_at)
      VALUES ('00000000-0000-4000-8000-000000000390', $1, 'SELL', $2, '2026-03-19T12:00:00.000Z')
    `, [PORTFOLIO_ID, XSMOM_VERSION]);
  }
  const migration = await readFile(migrationUrl, "utf8");
  await database.exec(migration);
  return database;
}

async function insertRun(database, runId, { completedAt, analyzedMarkets, rebalanceDue }) {
  await database.query(`
    INSERT INTO public."AI_Crypto_Bot_Analysis_Runs"
      (analysis_run_id, started_at, completed_at, status, analyzed_markets,
       strategy_hash, strategy_versions)
    VALUES ($1, $2, $3, 'COMPLETED', $4, $5, $6::jsonb)
  `, [
    runId,
    "2026-03-19T08:59:00.000Z",
    completedAt,
    analyzedMarkets,
    "a".repeat(64),
    JSON.stringify([{ version: XSMOM_VERSION }])
  ]);
  for (let index = 0; index < analyzedMarkets; index += 1) {
    const decisionId = `00000000-0000-4000-8000-${String(
      Number(runId.slice(-12)) * 10 + index
    ).padStart(12, "0")}`;
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, analysis_run_id, strategy_version, indicators)
      VALUES ($1, $2, $3, $4::jsonb)
    `, [
      decisionId,
      runId,
      XSMOM_VERSION,
      JSON.stringify({ universeEligible: true, rebalanceDue })
    ]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions"
        (analysis_run_id, decision_id)
      VALUES ($1, $2)
    `, [runId, decisionId]);
  }
}

test("Phase 8.26 backfills only the newest complete rebalance evidence, never a SELL timestamp", async () => {
  const database = await createDatabase();
  try {
    const state = await database.query(`
      SELECT last_rebalance_at, last_analysis_run_id, strategy_version
      FROM public."AI_Crypto_Bot_Strategy_Rebalance_State"
      WHERE portfolio_id = $1 AND strategy_version = $2
    `, [PORTFOLIO_ID, XSMOM_VERSION]);
    assert.deepEqual(state.rows, [{
      last_rebalance_at: new Date("2026-03-19T10:00:00.000Z"),
      last_analysis_run_id: "00000000-0000-4000-8000-000000000302",
      strategy_version: XSMOM_VERSION
    }]);
  } finally {
    await database.close();
  }
});

test("Phase 8.26 leaves rebalance state empty without historical proof", async () => {
  const database = await createDatabase({ includeHistoricalRebalance: false });
  try {
    const state = await database.query(
      'SELECT last_rebalance_at FROM public."AI_Crypto_Bot_Strategy_Rebalance_State"'
    );
    assert.deepEqual(state.rows, []);
  } finally {
    await database.close();
  }
});

test("persistent XSMOM state is database-backed across repository restarts", async () => {
  const database = await createDatabase();
  try {
    const pool = {
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    };
    const firstRepository = new AiAnalysisRepository(pool, { logger: { error() {} } });
    const clockTimestamp = "2026-03-19T10:00:00.000Z";
    const contextBeforeRestart = await firstRepository.listPaperStrategyContext({
      xsmomRebalanceClockMode: "persistent"
    });
    const restartedRepository = new AiAnalysisRepository(pool, { logger: { error() {} } });
    const contextAfterRestart = await restartedRepository.listPaperStrategyContext({
      xsmomRebalanceClockMode: "persistent"
    });

    assert.equal(contextBeforeRestart.lastXsmomRebalanceAt.toISOString(), clockTimestamp);
    assert.equal(contextAfterRestart.lastXsmomRebalanceAt.toISOString(), clockTimestamp);
    assert.equal(contextAfterRestart.latestXsmomTradeAt, undefined);
  } finally {
    await database.close();
  }
});

test("completed XSMOM analysis persists the clock; incomplete runs and SELLs do not change it", async () => {
  const database = await createDatabase({ includeHistoricalRebalance: false });
  try {
    const pool = {
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    };
    const repository = new AiAnalysisRepository(pool, { logger: { error() {} } });
    const completeRunId = "00000000-0000-4000-8000-000000000401";
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Analysis_Runs"
        (analysis_run_id, started_at, status, strategy_hash, strategy_versions,
         analyzed_markets)
      VALUES ($1, '2026-03-20T11:00:00.000Z', 'RUNNING', $2, $3::jsonb, 1)
    `, [completeRunId, "a".repeat(64), JSON.stringify([{ version: XSMOM_VERSION }])]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, analysis_run_id, strategy_version, indicators)
      VALUES ('00000000-0000-4000-8000-000000000410', $1, $2, $3::jsonb)
    `, [completeRunId, XSMOM_VERSION, JSON.stringify({
      universeEligible: true,
      rebalanceDue: true
    })]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions"
        (analysis_run_id, decision_id)
      VALUES ($1, '00000000-0000-4000-8000-000000000410')
    `, [completeRunId]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, portfolio_id, side, strategy_version, created_at)
      VALUES ('00000000-0000-4000-8000-000000000411', $1, 'SELL', $2, '2026-03-20T12:30:00.000Z')
    `, [PORTFOLIO_ID, XSMOM_VERSION]);

    await repository.completeAnalysisRun({
      analysisRunId: completeRunId,
      completedAt: new Date("2026-03-20T12:00:00.000Z"),
      marketUniverse: ["BTC-EUR"],
      analyzedMarkets: 1,
      decisionsGenerated: 4,
      decisionsStored: 4,
      xsmomRebalance: {
        clockMode: "persistent",
        strategyVersion: XSMOM_VERSION,
        rebalanceDue: true,
        decisionCount: 1
      }
    });

    const afterRestart = await new AiAnalysisRepository(pool, {
      logger: { error() {} }
    }).listPaperStrategyContext({ xsmomRebalanceClockMode: "persistent" });
    assert.equal(afterRestart.lastXsmomRebalanceAt.toISOString(), "2026-03-20T12:00:00.000Z");
    assert.equal(afterRestart.latestXsmomTradeAt, undefined);

    const incompleteRunId = "00000000-0000-4000-8000-000000000402";
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Analysis_Runs"
        (analysis_run_id, started_at, status, strategy_hash, strategy_versions,
         analyzed_markets)
      VALUES ($1, '2026-03-20T12:01:00.000Z', 'RUNNING', $2, $3::jsonb, 2)
    `, [incompleteRunId, "a".repeat(64), JSON.stringify([{ version: XSMOM_VERSION }])]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, analysis_run_id, strategy_version, indicators)
      VALUES ('00000000-0000-4000-8000-000000000420', $1, $2, $3::jsonb)
    `, [incompleteRunId, XSMOM_VERSION, JSON.stringify({
      universeEligible: true,
      rebalanceDue: true
    })]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions"
        (analysis_run_id, decision_id)
      VALUES ($1, '00000000-0000-4000-8000-000000000420')
    `, [incompleteRunId]);
    await assert.rejects(repository.completeAnalysisRun({
      analysisRunId: incompleteRunId,
      completedAt: new Date("2026-03-20T12:02:00.000Z"),
      marketUniverse: ["BTC-EUR", "ETH-EUR"],
      analyzedMarkets: 2,
      decisionsGenerated: 8,
      decisionsStored: 8,
      xsmomRebalance: {
        clockMode: "persistent",
        strategyVersion: XSMOM_VERSION,
        rebalanceDue: true,
        decisionCount: 2
      }
    }), { code: "AI_ANALYSIS_REBALANCE_STATE_UPDATE_FAILED" });

    const unchanged = await database.query(`
      SELECT status FROM public."AI_Crypto_Bot_Analysis_Runs"
      WHERE analysis_run_id = $1
    `, [incompleteRunId]);
    const state = await database.query(
      'SELECT last_rebalance_at, last_analysis_run_id '
        + 'FROM public."AI_Crypto_Bot_Strategy_Rebalance_State"'
    );
    assert.equal(unchanged.rows[0].status, "RUNNING");
    assert.deepEqual(state.rows, [{
      last_rebalance_at: new Date("2026-03-20T12:00:00.000Z"),
      last_analysis_run_id: completeRunId
    }]);

    await repository.failAnalysisRun({
      analysisRunId: incompleteRunId,
      completedAt: new Date("2026-03-20T12:02:01.000Z"),
      failureCode: "AI_ANALYSIS_REBALANCE_STATE_UPDATE_FAILED"
    });
    const failed = await database.query(`
      SELECT status, failure_code FROM public."AI_Crypto_Bot_Analysis_Runs"
      WHERE analysis_run_id = $1
    `, [incompleteRunId]);
    assert.deepEqual(failed.rows[0], {
      status: "FAILED",
      failure_code: "AI_ANALYSIS_REBALANCE_STATE_UPDATE_FAILED"
    });
  } finally {
    await database.close();
  }
});

test("Phase 8.26 grants the AI role only required rebalance-state access", async () => {
  const database = await createDatabase();
  try {
    const privileges = await database.query(`
      SELECT
        pg_catalog.has_table_privilege(
          'ai_runtime',
          'public."AI_Crypto_Bot_Strategy_Rebalance_State"',
          'SELECT'
        ) AS can_select,
        pg_catalog.has_table_privilege(
          'ai_runtime',
          'public."AI_Crypto_Bot_Strategy_Rebalance_State"',
          'INSERT'
        ) AS can_insert,
        pg_catalog.has_table_privilege(
          'ai_runtime',
          'public."AI_Crypto_Bot_Strategy_Rebalance_State"',
          'UPDATE'
        ) AS can_update,
        pg_catalog.has_table_privilege(
          'ai_runtime',
          'public."AI_Crypto_Bot_Strategy_Rebalance_State"',
          'DELETE'
        ) AS can_delete
    `);
    assert.deepEqual(privileges.rows[0], {
      can_select: true,
      can_insert: true,
      can_update: true,
      can_delete: false
    });
  } finally {
    await database.close();
  }
});
