import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const resetUrl = new URL("../sql/reset-system-paper-data.sql", import.meta.url);
const startUrl = new URL("../sql/start-system-paper-portfolio-2000.sql", import.meta.url);
const systemProfileId = "00000000-0000-4000-8000-000000000100";

function executableSql(url, { keepMarketData = "off" } = {}) {
  return readFileSync(fileURLToPath(url), "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("\\"))
    .join("\n")
    .replaceAll("'ai_crypto_bot_store'", "'postgres'")
    .replaceAll(":'keep_market_data'", `'${keepMarketData}'`);
}

const resetSql = executableSql(resetUrl);
const resetKeepingMarketDataSql = executableSql(resetUrl, { keepMarketData: "on" });
const startSql = executableSql(startUrl);

async function createDatabase({
  externalDecisionReference = false,
  historicalContext = false
} = {}) {
  const database = new PGlite();
  await database.exec(`
    CREATE TABLE public."AI_Crypto_Bot_Profiles" (
      id uuid PRIMARY KEY,
      email text
    );
    CREATE TABLE public."AI_Crypto_Bot_Portfolios" (
      id uuid PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES public."AI_Crypto_Bot_Profiles"(id),
      starting_balance numeric NOT NULL,
      available_balance numeric NOT NULL,
      portfolio_value numeric NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public."AI_Crypto_Bot_Watched_Markets" (
      symbol text PRIMARY KEY
    );
    CREATE TABLE public."AI_Crypto_Bot_AI_Decisions" (
      id uuid PRIMARY KEY,
      symbol text NOT NULL REFERENCES public."AI_Crypto_Bot_Watched_Markets"(symbol)
    );
    CREATE TABLE public."AI_Crypto_Bot_Positions" (
      id uuid PRIMARY KEY,
      portfolio_id uuid NOT NULL REFERENCES public."AI_Crypto_Bot_Portfolios"(id),
      symbol text NOT NULL REFERENCES public."AI_Crypto_Bot_Watched_Markets"(symbol)
    );
    CREATE TABLE public."AI_Crypto_Bot_Trades" (
      id uuid PRIMARY KEY,
      portfolio_id uuid NOT NULL REFERENCES public."AI_Crypto_Bot_Portfolios"(id),
      ai_decision_id uuid REFERENCES public."AI_Crypto_Bot_AI_Decisions"(id)
        ON DELETE RESTRICT
    );
    CREATE TABLE public."AI_Crypto_Bot_Paper_Execution_Audit" (
      id uuid PRIMARY KEY,
      portfolio_id uuid NOT NULL,
      trade_id uuid REFERENCES public."AI_Crypto_Bot_Trades"(id) ON DELETE RESTRICT
    );
    CREATE TABLE public."AI_Crypto_Bot_Portfolio_Snapshots" (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      portfolio_id uuid NOT NULL REFERENCES public."AI_Crypto_Bot_Portfolios"(id),
      portfolio_value numeric NOT NULL,
      available_balance numeric NOT NULL,
      open_positions integer NOT NULL,
      captured_at timestamptz NOT NULL DEFAULT now(),
      snapshot_order bigint GENERATED ALWAYS AS IDENTITY
    );
    CREATE TABLE public."AI_Crypto_Bot_Market_Data" (
      symbol text PRIMARY KEY REFERENCES public."AI_Crypto_Bot_Watched_Markets"(symbol)
    );
    CREATE TABLE public."AI_Crypto_Bot_Candles" (
      id uuid PRIMARY KEY,
      symbol text NOT NULL REFERENCES public."AI_Crypto_Bot_Watched_Markets"(symbol)
    );
    CREATE TABLE public."AI_Crypto_Bot_Strategies" (
      id uuid PRIMARY KEY,
      name text NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Strategy_Changes" (
      id uuid PRIMARY KEY,
      strategy_id uuid NOT NULL REFERENCES public."AI_Crypto_Bot_Strategies"(id)
    );
    CREATE TABLE public."AI_Crypto_Bot_Strategy_Performance" (
      id uuid PRIMARY KEY,
      strategy_id uuid NOT NULL REFERENCES public."AI_Crypto_Bot_Strategies"(id)
    );
    CREATE TABLE public."AI_Crypto_Bot_Backtests" (
      id uuid PRIMARY KEY,
      strategy_id uuid NOT NULL REFERENCES public."AI_Crypto_Bot_Strategies"(id)
    );
    CREATE TABLE public."AI_Crypto_Bot_Scanner_Events" (
      id uuid PRIMARY KEY,
      symbol text NOT NULL REFERENCES public."AI_Crypto_Bot_Watched_Markets"(symbol)
    );
    CREATE TABLE public."AI_Crypto_Bot_Status" (
      id uuid PRIMARY KEY,
      status text NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Emergency_State" (
      id uuid PRIMARY KEY,
      status text NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Shadow_Exit_Scenarios" (
      id uuid PRIMARY KEY,
      portfolio_id uuid NOT NULL REFERENCES public."AI_Crypto_Bot_Portfolios"(id)
    );
    CREATE TABLE public."AI_Crypto_Bot_Shadow_Exit_Events" (
      id uuid PRIMARY KEY,
      position_id uuid REFERENCES public."AI_Crypto_Bot_Positions"(id)
        ON DELETE CASCADE,
      scenario_id uuid REFERENCES public."AI_Crypto_Bot_Shadow_Exit_Scenarios"(id)
        ON DELETE CASCADE
    );
    CREATE TABLE public."AI_Crypto_Bot_Analytics_Runs" (
      id uuid PRIMARY KEY
    );
    INSERT INTO public."AI_Crypto_Bot_Profiles" (id, email)
    VALUES ('${systemProfileId}'::uuid, NULL), ('00000000-0000-4000-8000-000000000200', NULL);
    INSERT INTO public."AI_Crypto_Bot_Portfolios"
      (id, user_id, starting_balance, available_balance, portfolio_value)
    VALUES
      ('00000000-0000-4000-8000-000000000300', '${systemProfileId}'::uuid, 10000, 8500, 9000);
    INSERT INTO public."AI_Crypto_Bot_Watched_Markets" (symbol)
    VALUES ('BTC-EUR');
    INSERT INTO public."AI_Crypto_Bot_AI_Decisions" (id, symbol)
    VALUES ('00000000-0000-4000-8000-000000000500', 'BTC-EUR');
    INSERT INTO public."AI_Crypto_Bot_Positions" (id, portfolio_id, symbol)
    VALUES ('00000000-0000-4000-8000-000000000600',
            '00000000-0000-4000-8000-000000000300', 'BTC-EUR');
    INSERT INTO public."AI_Crypto_Bot_Trades" (id, portfolio_id, ai_decision_id)
    VALUES ('00000000-0000-4000-8000-000000000700',
            '00000000-0000-4000-8000-000000000300',
            '00000000-0000-4000-8000-000000000500');
    INSERT INTO public."AI_Crypto_Bot_Paper_Execution_Audit" (id, portfolio_id, trade_id)
    VALUES ('00000000-0000-4000-8000-000000001200',
            '00000000-0000-4000-8000-000000000300',
            '00000000-0000-4000-8000-000000000700');
    INSERT INTO public."AI_Crypto_Bot_Portfolio_Snapshots"
      (portfolio_id, portfolio_value, available_balance, open_positions)
    VALUES ('00000000-0000-4000-8000-000000000300', 9000, 8500, 1);
    INSERT INTO public."AI_Crypto_Bot_Shadow_Exit_Scenarios" (id, portfolio_id)
    VALUES ('00000000-0000-4000-8000-000000000800',
            '00000000-0000-4000-8000-000000000300');
    INSERT INTO public."AI_Crypto_Bot_Shadow_Exit_Events" (id, position_id, scenario_id)
    VALUES ('00000000-0000-4000-8000-000000000900',
            '00000000-0000-4000-8000-000000000600',
            '00000000-0000-4000-8000-000000000800');
    INSERT INTO public."AI_Crypto_Bot_Analytics_Runs" (id)
    VALUES ('00000000-0000-4000-8000-000000001000');
    INSERT INTO public."AI_Crypto_Bot_Market_Data" (symbol)
    VALUES ('BTC-EUR');
    INSERT INTO public."AI_Crypto_Bot_Candles" (id, symbol)
    VALUES ('00000000-0000-4000-8000-000000001300', 'BTC-EUR');
    INSERT INTO public."AI_Crypto_Bot_Strategies" (id, name)
    VALUES ('00000000-0000-4000-8000-000000001400', 'Momentum');
    INSERT INTO public."AI_Crypto_Bot_Strategy_Changes" (id, strategy_id)
    VALUES ('00000000-0000-4000-8000-000000001500',
            '00000000-0000-4000-8000-000000001400');
    INSERT INTO public."AI_Crypto_Bot_Strategy_Performance" (id, strategy_id)
    VALUES ('00000000-0000-4000-8000-000000001600',
            '00000000-0000-4000-8000-000000001400');
    INSERT INTO public."AI_Crypto_Bot_Backtests" (id, strategy_id)
    VALUES ('00000000-0000-4000-8000-000000001700',
            '00000000-0000-4000-8000-000000001400');
    INSERT INTO public."AI_Crypto_Bot_Scanner_Events" (id, symbol)
    VALUES ('00000000-0000-4000-8000-000000001800', 'BTC-EUR');
    INSERT INTO public."AI_Crypto_Bot_Status" (id, status)
    VALUES ('00000000-0000-4000-8000-000000001900', 'STOPPED');
    INSERT INTO public."AI_Crypto_Bot_Emergency_State" (id, status)
    VALUES ('00000000-0000-4000-8000-000000002000', 'EMERGENCY_STOP');
  `);
  if (historicalContext) {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Analysis_Runs" (
        analysis_run_id uuid PRIMARY KEY
      );
      ALTER TABLE public."AI_Crypto_Bot_AI_Decisions"
        ADD COLUMN analysis_run_id uuid
          REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id)
          ON DELETE RESTRICT;
      ALTER TABLE public."AI_Crypto_Bot_Paper_Execution_Audit"
        ADD COLUMN analysis_run_id uuid
          REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id)
          ON DELETE RESTRICT;
      CREATE TABLE public."AI_Crypto_Bot_Analysis_Run_Decisions" (
        analysis_run_id uuid NOT NULL
          REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id)
          ON DELETE RESTRICT,
        decision_id uuid NOT NULL
          REFERENCES public."AI_Crypto_Bot_AI_Decisions"(id) ON DELETE CASCADE
      );
      CREATE TABLE public."AI_Crypto_Bot_Candle_Gaps" (
        id uuid PRIMARY KEY,
        symbol text NOT NULL
          REFERENCES public."AI_Crypto_Bot_Watched_Markets"(symbol)
      );
      CREATE TABLE public."AI_Crypto_Bot_Paper_Exit_Evaluations" (
        id uuid PRIMARY KEY,
        analysis_run_id uuid NOT NULL
          REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id)
          ON DELETE RESTRICT,
        portfolio_id uuid NOT NULL
          REFERENCES public."AI_Crypto_Bot_Portfolios"(id),
        position_id uuid NOT NULL
          REFERENCES public."AI_Crypto_Bot_Positions"(id),
        trade_id uuid REFERENCES public."AI_Crypto_Bot_Trades"(id)
      );
      INSERT INTO public."AI_Crypto_Bot_Analysis_Runs" (analysis_run_id)
      VALUES ('00000000-0000-4000-8000-000000002100');
      UPDATE public."AI_Crypto_Bot_AI_Decisions"
      SET analysis_run_id = '00000000-0000-4000-8000-000000002100';
      UPDATE public."AI_Crypto_Bot_Paper_Execution_Audit"
      SET analysis_run_id = '00000000-0000-4000-8000-000000002100';
      INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions" (
        analysis_run_id, decision_id
      )
      VALUES (
        '00000000-0000-4000-8000-000000002100',
        '00000000-0000-4000-8000-000000000500'
      );
      INSERT INTO public."AI_Crypto_Bot_Candle_Gaps" (id, symbol)
      VALUES ('00000000-0000-4000-8000-000000002200', 'BTC-EUR');
      INSERT INTO public."AI_Crypto_Bot_Paper_Exit_Evaluations" (
        id, analysis_run_id, portfolio_id, position_id, trade_id
      )
      VALUES (
        '00000000-0000-4000-8000-000000002300',
        '00000000-0000-4000-8000-000000002100',
        '00000000-0000-4000-8000-000000000300',
        '00000000-0000-4000-8000-000000000600',
        '00000000-0000-4000-8000-000000000700'
      );
    `);
  }
  if (externalDecisionReference) {
    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_Portfolios"
        (id, user_id, starting_balance, available_balance, portfolio_value)
      VALUES (
        '00000000-0000-4000-8000-000000000400',
        '00000000-0000-4000-8000-000000000200',
        1000, 1000, 1000
      );
      INSERT INTO public."AI_Crypto_Bot_Trades" (id, portfolio_id, ai_decision_id)
      VALUES (
        '00000000-0000-4000-8000-000000001100',
        '00000000-0000-4000-8000-000000000400',
        '00000000-0000-4000-8000-000000000500'
      )
    `);
  }
  return database;
}

test("full data reset retains profiles, markets, strategy definitions, and safety state", async () => {
  const database = await createDatabase({ historicalContext: true });
  try {
    await database.exec(resetSql);
    await database.exec(startSql);

    const result = await database.query(`
      SELECT portfolio.starting_balance,
             portfolio.available_balance,
             portfolio.portfolio_value,
             snapshot.portfolio_value AS snapshot_value,
             snapshot.available_balance AS snapshot_balance,
             snapshot.open_positions
      FROM public."AI_Crypto_Bot_Portfolios" AS portfolio
      JOIN public."AI_Crypto_Bot_Portfolio_Snapshots" AS snapshot
        ON snapshot.portfolio_id = portfolio.id
      WHERE portfolio.user_id = $1::uuid
    `, [systemProfileId]);
    assert.deepEqual(result.rows, [{
      starting_balance: "2000",
      available_balance: "2000",
      portfolio_value: "2000",
      snapshot_value: "2000",
      snapshot_balance: "2000",
      open_positions: 0
    }]);

    const preserved = await database.query(`
      SELECT
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Watched_Markets") AS market_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Profiles") AS profile_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Portfolios"
         WHERE user_id = '00000000-0000-4000-8000-000000000200') AS other_portfolio_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Trades") AS trade_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Positions") AS position_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_AI_Decisions") AS decision_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Analytics_Runs") AS analytics_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Analysis_Runs") AS analysis_run_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Analysis_Run_Decisions") AS run_decision_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Candle_Gaps") AS candle_gap_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Paper_Exit_Evaluations") AS exit_evaluation_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Shadow_Exit_Events") AS shadow_event_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Shadow_Exit_Scenarios") AS shadow_scenario_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Paper_Execution_Audit") AS audit_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Market_Data") AS market_data_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Candles") AS candle_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Scanner_Events") AS scanner_event_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Strategy_Changes") AS strategy_change_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Strategy_Performance") AS strategy_performance_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Backtests") AS backtest_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Strategies") AS strategy_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Status"
         WHERE status = 'STOPPED') AS stopped_status_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Emergency_State"
         WHERE status = 'EMERGENCY_STOP') AS emergency_stop_count
    `);
    assert.deepEqual(preserved.rows, [{
      market_count: 1,
      profile_count: 2,
      other_portfolio_count: 0,
      trade_count: 0,
      position_count: 0,
      decision_count: 0,
      analytics_count: 0,
      analysis_run_count: 0,
      run_decision_count: 0,
      candle_gap_count: 0,
      exit_evaluation_count: 0,
      shadow_event_count: 0,
      shadow_scenario_count: 0,
      audit_count: 0,
      market_data_count: 0,
      candle_count: 0,
      scanner_event_count: 0,
      strategy_change_count: 0,
      strategy_performance_count: 0,
      backtest_count: 0,
      strategy_count: 1,
      stopped_status_count: 1,
      emergency_stop_count: 1
    }]);
  } finally {
    await database.close();
  }
});

test("legacy reset remains compatible when Phase 8.21 tables are not installed", async () => {
  const database = await createDatabase();
  try {
    await database.exec(resetSql);
    const result = await database.query(`
      SELECT count(*)::integer AS decision_count
      FROM public."AI_Crypto_Bot_AI_Decisions"
    `);
    assert.deepEqual(result.rows, [{ decision_count: 0 }]);
  } finally {
    await database.close();
  }
});

test("paper reset fails closed when another portfolio references an AI decision", async () => {
  const database = await createDatabase({ externalDecisionReference: true });
  try {
    await assert.rejects(database.exec(resetSql), /non-system portfolio/);
    await database.exec("ROLLBACK");
    const remaining = await database.query(`
      SELECT
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Trades") AS trade_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Positions") AS position_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Portfolio_Snapshots") AS snapshot_count
    `);
    assert.deepEqual(remaining.rows, [{
      trade_count: 2,
      position_count: 1,
      snapshot_count: 1
    }]);
  } finally {
    await database.close();
  }
});

test("paper reset can keep market data and candle history for a clean strategy restart", async () => {
  const database = await createDatabase({ historicalContext: true });
  try {
    await database.exec(resetKeepingMarketDataSql);
    const result = await database.query(`
      SELECT
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Trades") AS trade_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Positions") AS position_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_AI_Decisions") AS decision_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Analysis_Runs") AS analysis_run_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Market_Data") AS market_data_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Candles") AS candle_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Candle_Gaps") AS candle_gap_count,
        (SELECT portfolio_value::text FROM public."AI_Crypto_Bot_Portfolios"
         WHERE user_id = '00000000-0000-4000-8000-000000000100'::uuid) AS portfolio_value
    `);
    assert.deepEqual(result.rows, [{
      trade_count: 0,
      position_count: 0,
      decision_count: 0,
      analysis_run_count: 0,
      market_data_count: 1,
      candle_count: 1,
      candle_gap_count: 1,
      portfolio_value: "2000"
    }]);
  } finally {
    await database.close();
  }
});

test("paper reset clears the XSMOM rebalance clock and the decision hourly summary", async () => {
  const database = await createDatabase({ historicalContext: true });
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Strategy_Rebalance_State" (
        portfolio_id uuid NOT NULL,
        strategy_version text NOT NULL,
        last_analysis_run_id uuid
          REFERENCES public."AI_Crypto_Bot_Analysis_Runs"(analysis_run_id)
          ON DELETE RESTRICT
      );
      INSERT INTO public."AI_Crypto_Bot_Strategy_Rebalance_State"
        (portfolio_id, strategy_version, last_analysis_run_id)
      VALUES ('00000000-0000-4000-8000-000000000300', '3.1.1-xsmom-daily',
              '00000000-0000-4000-8000-000000002100');
      CREATE TABLE public."AI_Crypto_Bot_Decision_Summary_Hours" (
        hour timestamptz NOT NULL,
        decision_count integer NOT NULL
      );
      INSERT INTO public."AI_Crypto_Bot_Decision_Summary_Hours" (hour, decision_count)
      VALUES (now(), 12);
    `);
    await database.exec(resetKeepingMarketDataSql);
    const result = await database.query(`
      SELECT
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Strategy_Rebalance_State") AS rebalance_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Decision_Summary_Hours") AS summary_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_AI_Decisions") AS decision_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Analysis_Runs") AS run_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Candles") AS candle_count,
        (SELECT count(*)::integer
         FROM public."AI_Crypto_Bot_Portfolio_Snapshots") AS snapshot_count
    `);
    assert.deepEqual(result.rows, [{
      rebalance_count: 0,
      summary_count: 0,
      decision_count: 0,
      run_count: 0,
      candle_count: 1,
      snapshot_count: 1
    }]);
  } finally {
    await database.close();
  }
});

test("paper reset fails closed when an unknown table still references the decisions", async () => {
  const database = await createDatabase({ historicalContext: true });
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Unknown_Decision_Links" (
        decision_id uuid REFERENCES public."AI_Crypto_Bot_AI_Decisions"(id)
      );
      INSERT INTO public."AI_Crypto_Bot_Unknown_Decision_Links" (decision_id)
      VALUES ('00000000-0000-4000-8000-000000000500');
    `);
    await assert.rejects(database.exec(resetSql), /truncate a table referenced in a foreign key/i);
    await database.exec("ROLLBACK");
    const remaining = await database.query(`
      SELECT
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_AI_Decisions") AS decision_count,
        (SELECT count(*)::integer FROM public."AI_Crypto_Bot_Trades") AS trade_count,
        (SELECT portfolio_value::text FROM public."AI_Crypto_Bot_Portfolios"
         WHERE user_id = '00000000-0000-4000-8000-000000000100'::uuid) AS portfolio_value
    `);
    assert.deepEqual(remaining.rows, [{ decision_count: 1, trade_count: 1, portfolio_value: "9000" }]);
  } finally {
    await database.close();
  }
});
