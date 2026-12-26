import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { DashboardRepository } from "../src/repositories/dashboard-repository.mjs";
import { SYSTEM_PROFILE_ID } from "../src/repositories/paper-trading-repository.mjs";

async function createDatabase() {
  const database = new PGlite();
  await database.exec(`
    CREATE TABLE public."AI_Crypto_Bot_Profiles" (
      id uuid PRIMARY KEY,
      email text
    );
    CREATE TABLE public."AI_Crypto_Bot_Portfolios" (
      id uuid PRIMARY KEY,
      user_id uuid NOT NULL,
      starting_balance numeric NOT NULL,
      available_balance numeric NOT NULL,
      portfolio_value numeric NOT NULL,
      created_at timestamptz NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Positions" (
      id uuid PRIMARY KEY,
      portfolio_id uuid NOT NULL,
      symbol text NOT NULL,
      amount numeric NOT NULL,
      entry_price numeric NOT NULL,
      current_price numeric NOT NULL,
      unrealized_pnl numeric NOT NULL,
      status text NOT NULL,
      strategy_version text NOT NULL DEFAULT 'legacy-unknown',
      target_price numeric,
      stop_price numeric,
      expiry_timestamp timestamptz,
      target_net_profit_pct numeric,
      created_at timestamptz NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Trades" (
      id uuid PRIMARY KEY,
      portfolio_id uuid NOT NULL,
      position_id uuid,
      ai_decision_id uuid,
      symbol text NOT NULL,
      side text NOT NULL,
      price numeric NOT NULL,
      quantity numeric NOT NULL,
      fees numeric NOT NULL,
      slippage numeric NOT NULL DEFAULT 0,
      realized_pnl numeric NOT NULL,
      execution_reason text NOT NULL DEFAULT 'AI_DECISION',
      strategy_version text NOT NULL DEFAULT 'legacy-unknown',
      created_at timestamptz NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Portfolio_Snapshots" (
      id uuid PRIMARY KEY,
      portfolio_id uuid NOT NULL,
      portfolio_value numeric NOT NULL,
      available_balance numeric NOT NULL,
      open_positions integer NOT NULL,
      captured_at timestamptz NOT NULL,
      snapshot_order bigint GENERATED ALWAYS AS IDENTITY
    );
    CREATE TABLE public."AI_Crypto_Bot_Emergency_State" (
      id uuid PRIMARY KEY,
      status text NOT NULL,
      reason text,
      created_at timestamptz NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Shadow_Exit_Scenarios" (
      id uuid PRIMARY KEY,
      position_id uuid NOT NULL,
      portfolio_id uuid NOT NULL,
      symbol text NOT NULL,
      position_opened_at timestamptz NOT NULL,
      rule_id text NOT NULL,
      rule_version text NOT NULL,
      parameters jsonb NOT NULL,
      status text NOT NULL,
      data_quality_status text NOT NULL,
      tracking_started_at timestamptz,
      last_evaluated_at timestamptz NOT NULL,
      last_mark numeric,
      last_mark_captured_at timestamptz,
      high_water_mark numeric,
      trailing_armed boolean NOT NULL,
      activated_at timestamptz,
      triggered_at timestamptz,
      trigger_mark numeric,
      modeled_exit_price numeric,
      modeled_net_pnl numeric,
      actual_closed_at timestamptz,
      actual_close_price numeric,
      actual_net_pnl numeric
    );
    CREATE TABLE public."AI_Crypto_Bot_Shadow_Exit_Events" (
      id uuid PRIMARY KEY,
      scenario_id uuid NOT NULL,
      event_type text NOT NULL,
      event_at timestamptz NOT NULL,
      observed_mark numeric,
      data_quality_status text,
      error_code text
    );
    CREATE TABLE public."AI_Crypto_Bot_Market_Data" (
      symbol text PRIMARY KEY,
      price numeric NOT NULL,
      captured_at timestamptz NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_AI_Decisions" (
      id uuid PRIMARY KEY,
      symbol text NOT NULL,
      decision text NOT NULL,
      confidence numeric NOT NULL,
      reason text NOT NULL,
      indicators jsonb NOT NULL,
      strategy_name text,
      strategy_version text,
      created_at timestamptz NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_AI_Trader_Runs" (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      started_at timestamptz NOT NULL,
      status text NOT NULL,
      actions jsonb NOT NULL DEFAULT '[]'::jsonb
    );
    CREATE TABLE public."AI_Crypto_Bot_Paper_Execution_Audit" (
      id uuid PRIMARY KEY,
      evaluation_run_id uuid NOT NULL,
      portfolio_id uuid NOT NULL,
      decision_id uuid NOT NULL,
      symbol text NOT NULL,
      action text NOT NULL,
      confidence numeric,
      decision_at timestamptz NOT NULL,
      evaluated_at timestamptz NOT NULL,
      outcome text NOT NULL,
      reason_code text NOT NULL,
      trade_id uuid,
      strategy_version text NOT NULL DEFAULT 'legacy-unknown'
    );
    CREATE TABLE public."AI_Crypto_Bot_Analytics_Runs" (
      id uuid PRIMARY KEY,
      calculation_version text NOT NULL,
      period text NOT NULL,
      period_start timestamptz NOT NULL,
      period_end timestamptz NOT NULL,
      generated_at timestamptz NOT NULL,
      source_counts jsonb NOT NULL,
      analytics_summary jsonb NOT NULL,
      insights jsonb NOT NULL
    );
    CREATE TABLE public."AI_Crypto_Bot_Candles" (
      symbol text NOT NULL,
      interval text NOT NULL,
      open numeric NOT NULL,
      high numeric NOT NULL,
      low numeric NOT NULL,
      close numeric NOT NULL,
      volume numeric NOT NULL,
      timestamp timestamptz NOT NULL
    );
    INSERT INTO public."AI_Crypto_Bot_Profiles" (id, email)
    VALUES ('${SYSTEM_PROFILE_ID}', NULL);
    INSERT INTO public."AI_Crypto_Bot_Portfolios"
      (id, user_id, starting_balance, available_balance, portfolio_value, created_at)
    VALUES ('00000000-0000-4000-8000-000000000200', '${SYSTEM_PROFILE_ID}', 10000, 8000, 10100, NOW());
    INSERT INTO public."AI_Crypto_Bot_Positions"
      (id, portfolio_id, symbol, amount, entry_price, current_price, unrealized_pnl,
       status, strategy_version, created_at)
    VALUES ('00000000-0000-4000-8000-000000000300',
      '00000000-0000-4000-8000-000000000200', 'BTC-EUR', 0.02, 50000, 50500, 10,
      'OPEN', 'test-1', NOW());
    INSERT INTO public."AI_Crypto_Bot_Trades"
      (id, portfolio_id, ai_decision_id, symbol, side, price, quantity, fees, realized_pnl, created_at)
    VALUES ('00000000-0000-4000-8000-000000000400',
      '00000000-0000-4000-8000-000000000200',
      '00000000-0000-4000-8000-000000000700', 'BTC-EUR', 'SELL', 51000, 0.01, 1, 9, NOW());
    INSERT INTO public."AI_Crypto_Bot_Portfolio_Snapshots"
      (id, portfolio_id, portfolio_value, available_balance, open_positions, captured_at)
    VALUES ('00000000-0000-4000-8000-000000000500',
      '00000000-0000-4000-8000-000000000200', 10100, 8000, 1, NOW());
    INSERT INTO public."AI_Crypto_Bot_Emergency_State" (id, status, reason, created_at)
    VALUES ('00000000-0000-4000-8000-000000000600', 'NORMAL', NULL, NOW());
    INSERT INTO public."AI_Crypto_Bot_Market_Data" (symbol, price, captured_at)
    VALUES ('BTC-EUR', 50600, NOW());
    INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
      (id, symbol, decision, confidence, reason, indicators, strategy_name, strategy_version, created_at)
    VALUES ('00000000-0000-4000-8000-000000000700',
      'BTC-EUR', 'HOLD', 82, 'Consolidating.',
      '{"marketStrength": 12.5, "timeframes": {
        "1h": {"trend": {"direction": "bearish"}},
        "1d": {"trend": {"direction": "bullish"}}
      }}', 'CryptoPulse Test Strategy', 'test-1', NOW());
    INSERT INTO public."AI_Crypto_Bot_Paper_Execution_Audit" (
      id, evaluation_run_id, portfolio_id, decision_id, symbol, action,
      confidence, decision_at, evaluated_at, outcome, reason_code, trade_id
    )
    VALUES (
      '00000000-0000-4000-8000-000000000900',
      '00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000000200',
      '00000000-0000-4000-8000-000000000700',
      'BTC-EUR', 'SELL', 82, NOW(), NOW(), 'EXECUTED', 'TRADE_EXECUTED',
      '00000000-0000-4000-8000-000000000400'
    );
  `);
  await database.exec("CREATE ROLE dashboard_reader LOGIN");
  await database.query(
    "SELECT pg_catalog.set_config('cryptopulse.dashboard_database_user', $1, false)",
    ["dashboard_reader"]
  );
  const decisionSummaryMigration = await readFile(
    new URL("../migrations/phase-8.29-hourly-decision-summary.sql", import.meta.url),
    "utf8"
  );
  await database.exec(decisionSummaryMigration);
  return database;
}

test("dashboard repository reads only the standalone system portfolio and bounded history", async () => {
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
    const repository = new DashboardRepository(pool, { logger: { error() {} } });
    const result = await repository.getSystemDashboardData();
    const history = await repository.getTradeHistory({
      page: 1,
      side: "SELL",
      period: "all",
      search: "BTC",
      sort: "newest",
      now: new Date()
    });
    const analytics = await repository.getAnalytics({ period: "30d", now: new Date() });

    assert.equal(result.portfolio.count, 1);
    assert.equal(result.portfolio.portfolioValue, 10100);
    assert.equal(result.portfolio.totalPnl, 100);
    assert.equal(result.portfolio.realizedPnl, 9);
    assert.equal(result.portfolio.unrealizedPnl, 10);
    assert.equal(result.portfolio.winRate, 100);
    assert.equal(result.portfolio.weeklyPnl, 9);
    assert.equal(result.latestRejectedTrade, null);
    assert.equal(result.tradingRegime, null);
    assert.equal(result.openPositions.items[0].current_market_price, 50600);
    assert.equal(result.openPositionAiStatus.items[0].amount, 0.02);
    assert.equal(result.openPositionAiStatus.items[0].entry_price, 50000);
    assert.equal(result.openPositionAiStatus.items[0].current_market_price, 50600);
    assert.equal(result.openPositionAiStatus.items[0].unrealized_pnl, 10);
    assert.ok(result.openPositionAiStatus.items[0].current_market_captured_at);
    assert.equal(result.openPositionAiStatus.items[0].latestAiDecision.decision, "HOLD");
    assert.equal(
      result.openPositionAiStatus.items[0].latestAiDecision.strategyName,
      "CryptoPulse Test Strategy"
    );
    assert.equal(
      result.openPositionAiStatus.items[0].latestAiDecision.strategyVersion,
      "test-1"
    );
    assert.equal(
      result.openPositionAiStatus.items[0].latestAiDecision.strategyIndicators.marketStrength,
      12.5
    );
    assert.equal(
      result.openPositionAiStatus.items[0].latestAiDecision.directionalAlignment,
      false
    );
    assert.equal(result.recentTrades.items[0].side, "SELL");
    assert.equal(result.portfolioSnapshots.length, 1);
    assert.equal(result.portfolioSnapshots[0].snapshot_order, "1");
    assert.equal(result.emergencyState.status, "NORMAL");
    assert.equal(history.totalCount, 1);
    assert.equal(history.stats.winningTrades, 1);
    assert.equal(history.items[0].symbol, "BTC-EUR");
    assert.equal(analytics.tradePerformance.closedTrades, 1);
    assert.ok(Array.isArray(analytics.tradePerformance.bestSymbols));
    assert.equal(analytics.aiPerformance.decisionCount, 1);
    assert.ok(["BUY", "SELL", "HOLD", "WAIT"].every((action) =>
      analytics.aiPerformance.actions[action]));
    assert.equal(analytics.aiPerformance.actions.HOLD.scoredCount, 0);
    assert.equal(
      analytics.aiPerformance.confidenceBands.reduce((count, band) =>
        count + band.tradeCount, 0),
      0
    );
    assert.equal(analytics.portfolio.maxDrawdown, null);
    assert.equal(analytics.portfolio.snapshotCount, 1);
    assert.equal(analytics.portfolio.equityCurve.length, 1);
    assert.ok(Array.isArray(analytics.portfolio.drawdownHistory));
  } finally {
    await database.close();
  }
});

test("analytics counts split SELL rows as one position-level trade", async () => {
  const database = await createDatabase();
  try {
    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_Positions"
        (id, portfolio_id, symbol, amount, entry_price, current_price,
         unrealized_pnl, status, strategy_version, created_at)
      VALUES ('00000000-0000-4000-8000-000000001101',
        '00000000-0000-4000-8000-000000000200', 'ALGO-EUR', 0, 100, 100,
        0, 'CLOSED', 'test-1', NOW());
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, portfolio_id, position_id, symbol, side, price, quantity,
         fees, realized_pnl, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000001102',
         '00000000-0000-4000-8000-000000000200',
         '00000000-0000-4000-8000-000000001101',
         'ALGO-EUR', 'BUY', 100, 2, 0, 0, NOW()),
        ('00000000-0000-4000-8000-000000001103',
         '00000000-0000-4000-8000-000000000200',
         '00000000-0000-4000-8000-000000001101',
         'ALGO-EUR', 'SELL', 101, 1, 0, 1, NOW()),
        ('00000000-0000-4000-8000-000000001104',
         '00000000-0000-4000-8000-000000000200',
         '00000000-0000-4000-8000-000000001101',
         'ALGO-EUR', 'SELL', 117, 1, 0, 17, NOW());
    `);
    const repository = new DashboardRepository({
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    }, { logger: { error() {} } });

    const analytics = await repository.getAnalytics({ period: "30d", now: new Date() });
    const dashboard = await repository.getSystemDashboardData();
    const history = await repository.getTradeHistory({ period: "all", now: new Date() });

    assert.equal(analytics.tradePerformance.closedTrades, 2);
    assert.equal(analytics.tradePerformance.winningTrades, 2);
    assert.equal(analytics.tradePerformance.realizedPnl, 27);
    assert.equal(
      analytics.tradePerformance.bySymbol.find(({ symbol }) => symbol === "ALGO-EUR")
        .closedTrades,
      1
    );
    assert.equal(dashboard.recentTrades.count, 4);
    assert.equal(dashboard.recentTrades.tradeCount, 3);
    assert.equal(dashboard.portfolio.winRateTradeCount, 2);
    assert.equal(history.totalCount, 4);
    assert.equal(history.tradeCount, 3);
    assert.equal(history.stats.closedTrades, 2);
  } finally {
    await database.close();
  }
});

test("dashboard repository returns tracked positions, scenario states, and recent events", async () => {
  const database = await createDatabase();
  try {
    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_Shadow_Exit_Scenarios" (
        id, position_id, portfolio_id, symbol, position_opened_at, rule_id,
        rule_version, parameters, status, data_quality_status, tracking_started_at,
        last_evaluated_at, last_mark, last_mark_captured_at, high_water_mark,
        trailing_armed, trigger_mark, modeled_exit_price, modeled_net_pnl
      )
      VALUES (
        '00000000-0000-4000-8000-000000000800',
        '00000000-0000-4000-8000-000000000300',
        '00000000-0000-4000-8000-000000000200',
        'BTC-EUR', NOW(), 'fixed_tp_5', '1.0.0', '{"targetGainPct":5}',
        'TRIGGERED', 'FRESH', NOW(), NOW(), 53000, NOW(), 53000,
        false, 53000, 52947, 40
      );
      INSERT INTO public."AI_Crypto_Bot_Shadow_Exit_Events" (
        id, scenario_id, event_type, event_at, observed_mark, data_quality_status
      )
      VALUES (
        '00000000-0000-4000-8000-000000000801',
        '00000000-0000-4000-8000-000000000800',
        'HYPOTHETICAL_TRIGGERED', NOW(), 53000, 'FRESH'
      );
    `);
    const pool = {
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    };
    const repository = new DashboardRepository(pool, { logger: { error() {} } });

    const result = await repository.getShadowExitScenarios();

    assert.equal(result.status, "AVAILABLE");
    assert.equal(result.positions.length, 1);
    assert.equal(result.positions[0].isOpen, true);
    assert.equal(result.positions[0].symbol, "BTC-EUR");
    assert.equal(result.positions[0].scenarios[0].status, "TRIGGERED");
    assert.equal(result.positions[0].scenarios[0].modeled_net_pnl, 40);
    assert.equal(result.positions[0].scenarios[0].events[0].event_type, "HYPOTHETICAL_TRIGGERED");
    assert.equal(result.positions[0].scenarios[0].events[0].observed_mark, 53000);
  } finally {
    await database.close();
  }
});

test("analytics aggregates large decision histories without loading every decision row", async () => {
  const database = await createDatabase();
  try {
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, symbol, decision, confidence, reason, indicators,
         strategy_name, strategy_version, created_at)
      SELECT
        ('00000000-0000-4000-8001-' || pg_catalog.lpad(sample.id::text, 12, '0'))::uuid,
        CASE WHEN sample.id % 3 = 0 THEN 'ETH-EUR' ELSE 'BTC-EUR' END,
        CASE WHEN sample.id % 2 = 0 THEN 'BUY' ELSE 'WAIT' END,
        CASE WHEN sample.id % 2 = 0 THEN 82 ELSE 65 END,
        'sample decision',
        '{}'::jsonb,
        'Trend',
        'v1',
        pg_catalog.now()
      FROM pg_catalog.generate_series(1, 10001) AS sample(id)
    `);
    const repository = new DashboardRepository({
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    }, { logger: { error() {} } });

    const analytics = await repository.getAnalytics({ period: "30d", now: new Date() });

    assert.equal(analytics.aiPerformance.decisionCount, 10002);
    assert.equal(analytics.aiPerformance.actions.BUY.decisionCount, 5000);
    assert.equal(analytics.aiPerformance.actions.WAIT.decisionCount, 5001);
    assert.equal(analytics.aiPerformance.actions.HOLD.decisionCount, 1);
    assert.equal(
      analytics.aiPerformance.confidenceBuckets.find(({ label }) => label === "80–85")
        .decisionCount,
      5001
    );
    assert.equal(
      analytics.aiPerformance.bySymbol.find(({ label }) => label === "BTC-EUR")
        .decisionCount,
      6669
    );
  } finally {
    await database.close();
  }
});

test("analytics combines full hourly summaries with exact partial-hour boundaries", async () => {
  const database = await createDatabase();
  try {
    const now = new Date();
    const periodStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const records = [
      ["00000000-0000-4000-8000-000000007001", "EDGE-START-EUR",
        new Date(periodStart.getTime() + 10 * 60 * 1000)],
      ["00000000-0000-4000-8000-000000007002", "INTERIOR-EUR",
        new Date(now.getTime() - 2 * 60 * 60 * 1000)],
      ["00000000-0000-4000-8000-000000007003", "EDGE-END-EUR",
        new Date(now.getTime() - 10 * 60 * 1000)],
      ["00000000-0000-4000-8000-000000007004", "OUTSIDE-START-EUR",
        new Date(periodStart.getTime() - 1)],
      ["00000000-0000-4000-8000-000000007005", "OUTSIDE-END-EUR",
        new Date(now.getTime() + 1)]
    ];
    for (const [id, symbol, createdAt] of records) {
      await database.query(`
        INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
          (id, symbol, decision, confidence, reason, indicators,
           strategy_name, strategy_version, created_at)
        VALUES ($1::uuid, $2, 'BUY', 82, 'Boundary check.', '{}', 'Trend', 'v1', $3)
      `, [id, symbol, createdAt.toISOString()]);
    }

    const repository = new DashboardRepository({
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    }, { logger: { error() {} } });
    const analytics = await repository.getAnalytics({ period: "30d", now });

    assert.equal(analytics.aiPerformance.decisionCount, 4);
    assert.equal(analytics.sourceCounts.decisions, 4);
    assert.deepEqual(
      analytics.aiPerformance.bySymbol.map(({ label }) => label).sort(),
      ["BTC-EUR", "EDGE-END-EUR", "EDGE-START-EUR", "INTERIOR-EUR"]
    );
  } finally {
    await database.close();
  }
});

test("analytics decision-summary failures are identified in safe PostgreSQL logs", async () => {
  const logs = [];
  const pool = {
    async connect() {
      return {
        async query(sql) {
          if (sql === "BEGIN READ ONLY" || sql === "COMMIT" || sql === "ROLLBACK") {
            return { rows: [] };
          }
          if (sql.includes('public."AI_Crypto_Bot_Portfolios"')) {
            return { rows: [{ id: "00000000-0000-4000-8000-000000000001" }] };
          }
          if (sql.includes('FROM public."AI_Crypto_Bot_Decision_Summary_Hours"')) {
            throw Object.assign(new Error("private query details"), {
              code: "POSTGRES_QUERY_TIMEOUT"
            });
          }
          return { rows: [] };
        },
        release() {}
      };
    }
  };
  const repository = new DashboardRepository(pool, {
    logger: { error: (message) => logs.push(JSON.parse(message)) }
  });

  await assert.rejects(repository.getAnalytics({
    period: "30d",
    now: new Date("2026-12-06T03:00:00.000Z")
  }));

  assert.equal(logs.length, 1);
  assert.equal(logs[0].operationName, "analytics_decision_summary");
  assert.ok(Number.isInteger(logs[0].durationMs));
  assert.doesNotMatch(JSON.stringify(logs[0]), /private query details/);
});

test("analytics repository performs source reads sequentially to fit the bounded pool", async () => {
  const database = await createDatabase();
  let activeConnections = 0;
  let maximumActiveConnections = 0;
  try {
    const pool = {
      async connect() {
        activeConnections += 1;
        maximumActiveConnections = Math.max(maximumActiveConnections, activeConnections);
        return {
          async query(...args) {
            return database.query(...args);
          },
          release() {
            activeConnections -= 1;
          }
        };
      }
    };
    const repository = new DashboardRepository(pool, { logger: { error() {} } });

    await repository.getAnalytics({ period: "30d", now: new Date() });

    assert.equal(maximumActiveConnections, 1);
    assert.equal(activeConnections, 0);
  } finally {
    await database.close();
  }
});

test("analytics SQL assigns confidence boundary values to non-overlapping bands", async () => {
  const database = await createDatabase();
  try {
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, symbol, decision, confidence, reason, indicators, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000000701', 'BTC-EUR', 'WAIT', 50, 'boundary', '{}', NOW()),
        ('00000000-0000-4000-8000-000000000702', 'BTC-EUR', 'WAIT', 60, 'boundary', '{}', NOW()),
        ('00000000-0000-4000-8000-000000000703', 'BTC-EUR', 'WAIT', 70, 'boundary', '{}', NOW()),
        ('00000000-0000-4000-8000-000000000704', 'BTC-EUR', 'WAIT', 80, 'boundary', '{}', NOW()),
        ('00000000-0000-4000-8000-000000000705', 'BTC-EUR', 'WAIT', 90, 'boundary', '{}', NOW()),
        ('00000000-0000-4000-8000-000000000706', 'BTC-EUR', 'WAIT', 100, 'boundary', '{}', NOW())
    `);
    const repository = new DashboardRepository({
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    }, { logger: { error() {} } });

    const analytics = await repository.getAnalytics({ period: "30d", now: new Date() });

    assert.deepEqual(analytics.aiPerformance.confidenceBands.map(({ label, decisionCount }) =>
      [label, decisionCount]), [
      ["[50,60)", 1],
      ["[60,70)", 1],
      ["[70,80)", 1],
      ["[80,90)", 2],
      ["[90,100]", 2]
    ]);
  } finally {
    await database.close();
  }
});

test("shadow-exit analytics compares only matched actual closures and exposes attribution limits", async () => {
  const database = await createDatabase();
  try {
    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_Shadow_Exit_Scenarios" (
        id, position_id, portfolio_id, symbol, position_opened_at, rule_id,
        rule_version, parameters, status, data_quality_status, last_evaluated_at,
        trailing_armed, modeled_net_pnl, actual_closed_at, actual_net_pnl
      )
      VALUES (
        '00000000-0000-4000-8000-000000000810',
        '00000000-0000-4000-8000-000000000300',
        '00000000-0000-4000-8000-000000000200',
        'BTC-EUR', NOW(), 'fixed_tp_5', '1.0.0', '{}',
        'TRIGGERED', 'FRESH', NOW(), false, 15, NOW(), 10
      );
    `);
    const repository = new DashboardRepository({
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    }, { logger: { error() {} } });

    const analytics = await repository.getAnalytics({ period: "30d", now: new Date() });

    assert.equal(analytics.shadowExitAnalytics.status, "AVAILABLE");
    assert.equal(analytics.shadowExitAnalytics.byRuleVersion[0].actualComparisonSampleSize, 1);
    assert.equal(analytics.shadowExitAnalytics.byRuleVersion[0].averageImprovementOverActual, 5);
    assert.equal(analytics.shadowExitAnalytics.byRuleVersion[0].confidenceIndicator, "LOW_SAMPLE");
    assert.equal(analytics.shadowExitAnalytics.strategyVersionAttribution.status, "UNAVAILABLE");
  } finally {
    await database.close();
  }
});

test("trade history filtering and pagination preserve all-time sell statistics", async () => {
  const database = await createDatabase();
  try {
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, portfolio_id, symbol, side, price, quantity, fees, realized_pnl, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000000401',
         '00000000-0000-4000-8000-000000000200', 'ETH-EUR', 'BUY', 200, 1, 0.5, 0,
         '2026-03-20T10:00:00.000Z'),
        ('00000000-0000-4000-8000-000000000402',
         '00000000-0000-4000-8000-000000000200', 'SOL-EUR', 'BUY', 300, 1, 0.5, 0,
         '2026-03-20T11:00:00.000Z')
    `);
    const pool = {
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    };
    const repository = new DashboardRepository(pool, { logger: { error() {} } });
    const firstPage = await repository.getTradeHistory({
      page: 1,
      pageSize: 1,
      side: "BUY",
      sort: "price-high",
      now: new Date("2026-03-21T00:00:00.000Z")
    });
    const secondPage = await repository.getTradeHistory({
      page: 2,
      pageSize: 1,
      side: "BUY",
      sort: "price-high",
      now: new Date("2026-03-21T00:00:00.000Z")
    });
    const searched = await repository.getTradeHistory({
      page: 1,
      side: "BUY",
      search: "ETH",
      sort: "oldest",
      now: new Date("2026-03-21T00:00:00.000Z")
    });

    assert.equal(firstPage.totalCount, 2);
    assert.equal(firstPage.totalPages, 2);
    assert.equal(firstPage.items[0].symbol, "SOL-EUR");
    assert.equal(secondPage.items[0].symbol, "ETH-EUR");
    assert.equal(searched.totalCount, 1);
    assert.equal(searched.items[0].symbol, "ETH-EUR");
    for (const result of [firstPage, secondPage, searched]) {
      assert.equal(result.stats.closedTrades, 1);
      assert.equal(result.stats.winningTrades, 1);
      assert.equal(result.stats.averageProfit, 9);
    }
  } finally {
    await database.close();
  }
});

test("analytics strategy funnel attributes BUY audits and deduplicates closed positions", async () => {
  const database = await createDatabase();
  try {
    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, symbol, decision, confidence, reason, indicators,
         strategy_name, strategy_version, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000001000', 'BTC-EUR', 'BUY', 80, 'signal', '{}', 'Trend', 'funnel-v1', NOW()),
        ('00000000-0000-4000-8000-000000001001', 'ETH-EUR', 'BUY', 80, 'signal', '{}', 'Trend', 'funnel-v1', NOW()),
        ('00000000-0000-4000-8000-000000001002', 'SOL-EUR', 'BUY', 80, 'signal', '{}', 'Trend', 'funnel-v1', NOW()),
        ('00000000-0000-4000-8000-000000001003', 'ADA-EUR', 'BUY', 80, 'signal', '{}', 'Trend', 'funnel-v1', NOW()),
        ('00000000-0000-4000-8000-000000001004', 'XRP-EUR', 'BUY', 80, 'signal', '{}', 'Trend', 'funnel-v1', NOW()),
        ('00000000-0000-4000-8000-000000001006', 'LTC-EUR', 'BUY', 80, 'signal', '{}', 'Trend', 'funnel-v1', NOW()),
        ('00000000-0000-4000-8000-000000001005', 'DOT-EUR', 'BUY', 80, 'signal', '{}', 'Trend', 'funnel-v2', NOW());
      INSERT INTO public."AI_Crypto_Bot_Paper_Execution_Audit" (
        id, evaluation_run_id, portfolio_id, decision_id, symbol, action,
        confidence, decision_at, evaluated_at, outcome, reason_code, trade_id,
        strategy_version
      )
      VALUES
        ('00000000-0000-4000-8000-000000001100', '00000000-0000-4000-8000-000000001200', '00000000-0000-4000-8000-000000000200', '00000000-0000-4000-8000-000000001000', 'BTC-EUR', 'BUY', 80, NOW(), NOW(), 'EXECUTED', 'TRADE_EXECUTED', NULL, 'funnel-v1'),
        ('00000000-0000-4000-8000-000000001101', '00000000-0000-4000-8000-000000001201', '00000000-0000-4000-8000-000000000200', '00000000-0000-4000-8000-000000001001', 'ETH-EUR', 'BUY', 80, NOW(), NOW(), 'SKIPPED', 'STRATEGY_POSITION_LIMIT', NULL, 'funnel-v1'),
        ('00000000-0000-4000-8000-000000001102', '00000000-0000-4000-8000-000000001202', '00000000-0000-4000-8000-000000000200', '00000000-0000-4000-8000-000000001002', 'SOL-EUR', 'BUY', 80, NOW(), NOW(), 'SKIPPED', 'COOLDOWN_ACTIVE', NULL, 'funnel-v1'),
        ('00000000-0000-4000-8000-000000001103', '00000000-0000-4000-8000-000000001203', '00000000-0000-4000-8000-000000000200', '00000000-0000-4000-8000-000000001003', 'ADA-EUR', 'BUY', 80, NOW(), NOW(), 'DUPLICATE', 'DUPLICATE_TRADE', NULL, 'funnel-v1'),
        ('00000000-0000-4000-8000-000000001104', '00000000-0000-4000-8000-000000001204', '00000000-0000-4000-8000-000000000200', '00000000-0000-4000-8000-000000001004', 'XRP-EUR', 'BUY', 80, NOW(), NOW(), 'SKIPPED', 'MARKET_OCCUPIED_BY_OTHER_STRATEGY', NULL, 'funnel-v1');
      INSERT INTO public."AI_Crypto_Bot_Positions"
        (id, portfolio_id, symbol, amount, entry_price, current_price,
         unrealized_pnl, status, strategy_version, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000001300', '00000000-0000-4000-8000-000000000200',
         'ETH-EUR', 1, 100, 105, 5, 'OPEN', 'funnel-v1', NOW()),
        ('00000000-0000-4000-8000-000000001301', '00000000-0000-4000-8000-000000000200',
         'SOL-EUR', 1, 100, 105, 5, 'CLOSED', 'funnel-v1', NOW());
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, portfolio_id, position_id, ai_decision_id, symbol, side, price,
         quantity, fees, slippage, realized_pnl, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000001400', '00000000-0000-4000-8000-000000000200',
         '00000000-0000-4000-8000-000000001301', NULL, 'SOL-EUR', 'SELL', 105, 0.5, 0.1, 0, 2, NOW()),
        ('00000000-0000-4000-8000-000000001401', '00000000-0000-4000-8000-000000000200',
         '00000000-0000-4000-8000-000000001301', NULL, 'SOL-EUR', 'SELL', 105, 0.5, 0.1, 0, 2, NOW());
    `);
    const repository = new DashboardRepository({
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    }, { logger: { error() {} } });

    const analytics = await repository.getAnalytics({ period: "30d", now: new Date() });
    const v1 = analytics.strategyFunnel.find(({ strategyVersion }) =>
      strategyVersion === "funnel-v1");
    const v2 = analytics.strategyFunnel.find(({ strategyVersion }) =>
      strategyVersion === "funnel-v2");

    assert.deepEqual(v1, {
      strategyVersion: "funnel-v1",
      buyDecisions: 6,
      buyAttempts: 5,
      executedEntries: 1,
      duplicateAttempts: 1,
      positionLimitBlocks: 1,
      marketOccupancyBlocks: 1,
      otherSkippedEntries: 1,
      openPositions: 1,
      closedPositions: 1
    });
    assert.deepEqual(v2, {
      strategyVersion: "funnel-v2",
      buyDecisions: 1,
      buyAttempts: 0,
      executedEntries: 0,
      duplicateAttempts: 0,
      positionLimitBlocks: 0,
      marketOccupancyBlocks: 0,
      otherSkippedEntries: 0,
      openPositions: 0,
      closedPositions: 0
    });
  } finally {
    await database.close();
  }
});

test("Inventory Scalper metadata follows position attribution through analytics and history", async () => {
  const database = await createDatabase();
  const positionId = "00000000-0000-4000-8000-000000001500";
  const buyTradeId = "00000000-0000-4000-8000-000000001501";
  try {
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, symbol, decision, confidence, reason, indicators,
         strategy_name, strategy_version, created_at)
      VALUES ($1, 'BTC-EUR', 'BUY', 80, 'scalper entry', '{}',
        'Inventory Scalper', '3.2.0-inventory-scalper', NOW())
    `, ["00000000-0000-4000-8000-000000001502"]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Positions"
        (id, portfolio_id, symbol, amount, entry_price, current_price,
         unrealized_pnl, status, strategy_version, target_price, stop_price,
         expiry_timestamp, target_net_profit_pct, created_at)
      VALUES ($1, '00000000-0000-4000-8000-000000000200', 'BTC-EUR', 1,
        100, 101, 0, 'CLOSED', '3.2.0-inventory-scalper', 102, 99,
        NOW() + INTERVAL '30 minutes', 0.5, NOW())
    `, [positionId]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, portfolio_id, position_id, ai_decision_id, symbol, side, price,
         quantity, fees, slippage, realized_pnl, execution_reason,
         strategy_version, created_at)
      VALUES
        ($1, '00000000-0000-4000-8000-000000000200', $2, '00000000-0000-4000-8000-000000001502',
         'BTC-EUR', 'BUY', 100, 1, 0.25, 0.1, 0, 'AI_DECISION',
         '3.2.0-inventory-scalper', NOW() - INTERVAL '1 minute'),
        ('00000000-0000-4000-8000-000000001503', '00000000-0000-4000-8000-000000000200',
         $2, NULL, 'BTC-EUR', 'SELL', 102, 1, 0.25, 0.1, 1,
         'INVENTORY_SCALPER_TARGET_EXIT', '3.2.0-inventory-scalper', NOW())
    `, [buyTradeId, positionId]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Paper_Execution_Audit"
        (id, evaluation_run_id, portfolio_id, decision_id, symbol, action,
         confidence, decision_at, evaluated_at, outcome, reason_code, trade_id,
         strategy_version)
      VALUES ('00000000-0000-4000-8000-000000001504',
        '00000000-0000-4000-8000-000000001505',
        '00000000-0000-4000-8000-000000000200',
        '00000000-0000-4000-8000-000000001502', 'BTC-EUR', 'BUY', 80,
        NOW(), NOW(), 'EXECUTED', 'TRADE_EXECUTED', $1,
        '3.2.0-inventory-scalper')
    `, [buyTradeId]);

    const repository = new DashboardRepository({
      async connect() {
        return {
          query: database.query.bind(database),
          release() {}
        };
      }
    }, { logger: { error() {} } });
    const now = new Date(Date.now() + 1000);
    const analytics = await repository.getAnalytics({ period: "30d", now });
    const strategy = analytics.strategyVersionPerformance.versions.find(
      ({ strategyVersion }) => strategyVersion === "3.2.0-inventory-scalper"
    );
    assert.equal(strategy.tradeCount, 1);
    assert.equal(strategy.positionMetadata[0].targetNetProfitPct, 0.5);
    assert.equal(strategy.positionMetadata[0].targetPrice, 102);

    const history = await repository.getTradeHistory({
      side: "SELL",
      period: "all",
      now
    });
    assert.equal(history.items[0].strategy_version, "3.2.0-inventory-scalper");
    assert.equal(history.items[0].stop_price, 99);

  } finally {
    await database.close();
  }
});

test("dashboard repository adds weekly P&L, the latest rejected trade, and the BTC/ETH regime", async () => {
  const database = await createDatabase();
  try {
    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, portfolio_id, ai_decision_id, symbol, side, price, quantity, fees, realized_pnl, created_at)
      VALUES ('00000000-0000-4000-8000-000000000401',
        '00000000-0000-4000-8000-000000000200',
        '00000000-0000-4000-8000-000000000700', 'ETH-EUR', 'SELL', 100, 1, 1, -4,
        NOW() - INTERVAL '6 days'),
        ('00000000-0000-4000-8000-000000000402',
        '00000000-0000-4000-8000-000000000200',
        '00000000-0000-4000-8000-000000000700', 'ADA-EUR', 'SELL', 100, 1, 1, -100,
        NOW() - INTERVAL '8 days');
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, symbol, decision, confidence, reason, indicators, strategy_name, strategy_version, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000000710', 'BTC-EUR', 'HOLD', 0,
         'TREND_PULLBACK_NO_SIGNAL: Trend Pullback.',
         '{"regimeAvailable": true, "regimeOn": false, "btcClose": 80000, "btcSma144h": 82000.5}',
         'CryptoPulse Trend Pullback 1h', '3.5.1-trend-pullback', NOW() - INTERVAL '2 minutes'),
        ('00000000-0000-4000-8000-000000000711', 'BTC-EUR', 'HOLD', 0,
         'TREND_PULLBACK_NO_SIGNAL: Trend Pullback.',
         '{"regimeAvailable": true, "regimeOn": true}',
         'CryptoPulse Trend Pullback 1h', '3.5.1-trend-pullback', NOW() - INTERVAL '30 minutes'),
        ('00000000-0000-4000-8000-000000000712', 'BTC-EUR', 'HOLD', 0,
         'BTC_ETH_REGIME_OFF: Donchian.',
         '{"regimeAvailable": true, "regimeBullish": true}',
         'CryptoPulse Donchian 1h Regime', '3.1.0-donchian-1h', NOW() - INTERVAL '1 minute');
      INSERT INTO public."AI_Crypto_Bot_Paper_Execution_Audit" (
        id, evaluation_run_id, portfolio_id, decision_id, symbol, action,
        confidence, decision_at, evaluated_at, outcome, reason_code, trade_id,
        strategy_version
      )
      VALUES
        ('00000000-0000-4000-8000-000000000910', '00000000-0000-4000-8000-000000000911',
         '00000000-0000-4000-8000-000000000200', '00000000-0000-4000-8000-000000000700',
         'ALGO-EUR', 'BUY', 80, NOW(), NOW() - INTERVAL '10 minutes', 'SKIPPED',
         'MAX_OPEN_POSITIONS', NULL, '3.1.1-xsmom-daily'),
        ('00000000-0000-4000-8000-000000000912', '00000000-0000-4000-8000-000000000913',
         '00000000-0000-4000-8000-000000000200', '00000000-0000-4000-8000-000000000700',
         'PEPE-EUR', 'BUY', 80, NOW(), NOW() - INTERVAL '1 minute', 'SKIPPED',
         'COOLDOWN_ACTIVE', NULL, '3.1.0-ema-1h');
    `);
    const repository = new DashboardRepository({
      async connect() {
        return { query: database.query.bind(database), release() {} };
      }
    }, { logger: { error() {} } });

    const result = await repository.getSystemDashboardData();

    assert.equal(result.portfolio.weeklyPnl, 5);
    assert.equal(result.latestRejectedTrade.symbol, "PEPE-EUR");
    assert.equal(result.latestRejectedTrade.reason_code, "COOLDOWN_ACTIVE");
    assert.equal(result.latestRejectedTrade.strategy_version, "3.1.0-ema-1h");
    assert.deepEqual(
      { ...result.tradingRegime, evaluatedAt: undefined },
      {
        regimeAvailable: true,
        regimeBullish: false,
        btcClose: 80000,
        btcAverage: 82000.5,
        evaluatedAt: undefined
      }
    );
  } finally {
    await database.close();
  }
});

test("AI Trader trades carry the origin of the opening buy: experiment pick or AI choice", async () => {
  const database = await createDatabase();
  const portfolio = "00000000-0000-4000-8000-000000000200";
  const origins = [
    { n: 1, thesis: "[experiment pick] Moderate-conviction pick.", expected: "EXPERIMENT_PICK" },
    { n: 2, thesis: "Clean breakout with volume.", expected: "AI_CHOICE" }
  ];
  try {
    for (const { n, thesis } of origins) {
      const decisionId = `00000000-0000-4000-8000-00000000160${n}`;
      const positionId = `00000000-0000-4000-8000-00000000161${n}`;
      await database.query(`
        INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
          (id, symbol, decision, confidence, reason, indicators, strategy_name, strategy_version, created_at)
        VALUES ($1, 'ETH-EUR', 'BUY', 70, 'ai entry', $2::jsonb, 'CryptoPulse AI Trader',
          '4.0.0-ai-trader', NOW())
      `, [decisionId, JSON.stringify({ thesis })]);
      await database.query(`
        INSERT INTO public."AI_Crypto_Bot_Positions"
          (id, portfolio_id, symbol, amount, entry_price, current_price, unrealized_pnl,
           status, strategy_version, created_at)
        VALUES ($1, $2, 'ETH-EUR', 1, 100, 101, 0, 'CLOSED', '4.0.0-ai-trader', NOW())
      `, [positionId, portfolio]);
      await database.query(`
        INSERT INTO public."AI_Crypto_Bot_Trades"
          (id, portfolio_id, position_id, ai_decision_id, symbol, side, price, quantity, fees,
           slippage, realized_pnl, execution_reason, strategy_version, created_at)
        VALUES
          ($3, $2, $1, $4, 'ETH-EUR', 'BUY', 100, 1, 0.25, 0.1, 0, 'AI_DECISION',
           '4.0.0-ai-trader', NOW() - INTERVAL '1 minute'),
          ($5, $2, $1, NULL, 'ETH-EUR', 'SELL', 102, 1, 0.25, 0.1, 1, 'AI_DECISION',
           '4.0.0-ai-trader', NOW())
      `, [positionId, portfolio, `00000000-0000-4000-8000-00000000162${n}`, decisionId,
        `00000000-0000-4000-8000-00000000163${n}`]);
    }
    const repository = new DashboardRepository({
      async connect() {
        return { query: database.query.bind(database), release() {} };
      }
    }, { logger: { error() {} } });
    const history = await repository.getTradeHistory({ side: "all", period: "all", now: new Date(Date.now() + 1000) });
    const aiTrades = history.items.filter(({ strategy_version: v }) => v === "4.0.0-ai-trader");
    assert.equal(aiTrades.length, 4);
    for (const { n, expected } of origins) {
      const forPosition = aiTrades.filter(({ position_id: id }) => id.endsWith(`161${n}`));
      assert.equal(forPosition.length, 2);
      // the SELL carries the origin of the opening BUY, and so does the BUY itself
      assert.deepEqual(forPosition.map((trade) => trade.entry_origin), [expected, expected]);
    }
    // other strategies are not labelled
    const other = history.items.find(({ strategy_version: v }) => v !== "4.0.0-ai-trader");
    assert.ok(!other || other.entry_origin === null);
  } finally {
    await database.close();
  }
});

test("AI Trader trades carry the shadow verdicts of the reviews made while the position was open", async () => {
  const database = await createDatabase();
  const portfolio = "00000000-0000-4000-8000-000000000200";
  const ID = (n) => `00000000-0000-4000-8000-0000000017${String(n).padStart(2, "0")}`;
  try {
    // Position 1: sold at a loss; the model said EXIT at 11:00 (-1.4%), the stop sold later at -3.2%.
    // Position 2: sold at a profit; the model wanted out early at +1.0%.
    // Position 3: still open; the model only ever said HOLD.
    const positions = [
      { n: 1, symbol: "ETH-EUR", opened: "-10 hours", sold: "-3 hours", sellPrice: 96.8, status: "CLOSED" },
      { n: 2, symbol: "SOL-EUR", opened: "-10 hours", sold: "-2 hours", sellPrice: 108, status: "CLOSED" },
      { n: 3, symbol: "ADA-EUR", opened: "-10 hours", sold: null, sellPrice: null, status: "OPEN" }
    ];
    for (const p of positions) {
      await database.query(`
        INSERT INTO public."AI_Crypto_Bot_Positions"
          (id, portfolio_id, symbol, amount, entry_price, current_price, unrealized_pnl, status, strategy_version, created_at)
        VALUES ($1, $2, $3, 1, 100, 100, 0, $4, '4.0.0-ai-trader', NOW() + $5::interval)`,
      [ID(p.n), portfolio, p.symbol, p.status, p.opened]);
      await database.query(`
        INSERT INTO public."AI_Crypto_Bot_Trades"
          (id, portfolio_id, position_id, symbol, side, price, quantity, fees, slippage, realized_pnl,
           execution_reason, strategy_version, created_at)
        VALUES ($1, $2, $3, $4, 'BUY', 100, 1, 0.25, 0.1, 0, 'AI_DECISION', '4.0.0-ai-trader', NOW() + $5::interval)`,
      [ID(p.n + 10), portfolio, ID(p.n), p.symbol, p.opened]);
      if (p.sold) {
        await database.query(`
          INSERT INTO public."AI_Crypto_Bot_Trades"
            (id, portfolio_id, position_id, symbol, side, price, quantity, fees, slippage, realized_pnl,
             execution_reason, strategy_version, created_at)
          VALUES ($1, $2, $3, $4, 'SELL', $6, 1, 0.25, 0.1, $6::numeric - 100, 'AI_DECISION', '4.0.0-ai-trader', NOW() + $5::interval)`,
        [ID(p.n + 20), portfolio, ID(p.n), p.symbol, p.sold, p.sellPrice]);
      }
    }
    const run = (when, status, actions) => database.query(
      `INSERT INTO public."AI_Crypto_Bot_AI_Trader_Runs" (started_at, status, actions) VALUES (NOW() + $1::interval, $2, $3::jsonb)`,
      [when, status, JSON.stringify(actions)]);
    const shadow = (symbol, verdict, price, pnlPct, detail = null) => ({ type: "SHADOW", symbol, status: verdict, price, pnlPct, detail });
    await run("-11 hours", "COMPLETED", [shadow("ETH-EUR", "EXIT", 90, -10, "before the position existed")]);
    await run("-9 hours", "COMPLETED", [shadow("ETH-EUR", "HOLD", 100, 0), shadow("SOL-EUR", "HOLD", 100, 0), shadow("ADA-EUR", "HOLD", 100, 0)]);
    await run("-8 hours", "FAILED", [shadow("ETH-EUR", "EXIT", 50, -50, "failed run is ignored")]);
    await run("-7 hours", "COMPLETED", [shadow("ETH-EUR", "EXIT", 98.6, -1.4, "market turning down"),
      shadow("SOL-EUR", "EXIT", 101, 1, "take the small gain"), shadow("ADA-EUR", "HOLD", 101, 1)]);
    await run("-6 hours", "COMPLETED", [shadow("ETH-EUR", "EXIT", 97.5, -2.5, "second exit vote"), shadow("SOL-EUR", "HOLD", 104, 4)]);
    await run("-1 hours", "COMPLETED", [shadow("ETH-EUR", "EXIT", 80, -20, "after the sale is ignored"), shadow("ADA-EUR", "HOLD", 100, 0)]);

    const repository = new DashboardRepository({
      async connect() { return { query: database.query.bind(database), release() {} }; }
    }, { logger: { error() {} } });
    const history = await repository.getTradeHistory({ side: "all", period: "all", now: new Date(Date.now() + 1000) });
    const bySymbolSide = (symbol, side) => history.items.find((t) => t.symbol === symbol && t.side === side);

    for (const side of ["BUY", "SELL"]) {
      const eth = bySymbolSide("ETH-EUR", side).shadow_exit;
      assert.equal(eth.reviews, 3, "only completed reviews between opening and the sale count");
      assert.equal(eth.exitVotes, 2);
      assert.equal(eth.lastVerdict, "EXIT");
      assert.equal(eth.exitPrice, 98.6);
      assert.equal(eth.exitPnlPct, -1.4);
      assert.equal(eth.exitReason, "market turning down");
      assert.ok(typeof eth.exitAt === "string" && eth.exitAt.endsWith("Z"));
    }
    // the reverse case: the model wanted out early, the trade ended in a bigger profit
    const sol = bySymbolSide("SOL-EUR", "SELL").shadow_exit;
    assert.equal(sol.exitPnlPct, 1);
    assert.equal(sol.lastVerdict, "HOLD");
    assert.equal(bySymbolSide("SOL-EUR", "SELL").price, 108);
    // an open position that only got HOLD verdicts
    const ada = bySymbolSide("ADA-EUR", "BUY").shadow_exit;
    assert.deepEqual([ada.reviews, ada.exitVotes, ada.exitAt, ada.exitPrice, ada.lastVerdict], [3, 0, null, null, "HOLD"]);
    // Turn-risk measurement: the first rating of 60+ made while the position was open, with that review's price.
    assert.equal(bySymbolSide("ETH-EUR", "SELL").turn_warning, null);
    await run("-5 hours", "COMPLETED", [{ ...shadow("ETH-EUR", "HOLD", 99, -1), turnRisk: 30 }]);
    await run("-4 hours", "COMPLETED", [{ type: "OBSERVE", symbol: "ETH-EUR", status: "EXIT", price: 98, pnlPct: -2, turnRisk: 75, turnNote: "BTC slipping" }]);
    await run("-210 minutes", "COMPLETED", [{ ...shadow("ETH-EUR", "EXIT", 97, -3), turnRisk: 90 }]);
    const rated = await repository.getTradeHistory({ side: "all", period: "all", now: new Date(Date.now() + 1000) });
    const warning = rated.items.find((t) => t.symbol === "ETH-EUR" && t.side === "SELL").turn_warning;
    assert.deepEqual([warning.reviews, warning.maxRisk, warning.warnPrice, warning.warnRisk, warning.warnNote], [3, 90, 98, 75, "BTC slipping"]);
    // no verdicts, no field
    const other = history.items.find((t) => t.strategy_version !== "4.0.0-ai-trader");
    assert.ok(!other || other.shadow_exit === null);
  } finally {
    await database.close();
  }
});

test("trade history can be filtered by the strategy that opened the position", async () => {
  const database = await createDatabase();
  try {
    const portfolio = "00000000-0000-4000-8000-000000000200";
    const strategies = [
      ["00000000-0000-4000-8000-000000000a01", "4.0.0-ai-trader", "AI1-EUR"],
      ["00000000-0000-4000-8000-000000000a02", "3.5.1-trend-pullback", "TP1-EUR"],
      ["00000000-0000-4000-8000-000000000a03", "3.4.0-deep-dip", "DD1-EUR"],
      ["00000000-0000-4000-8000-000000000a04", "3.0.0-donchian-regime", "OLD-EUR"]
    ];
    for (const [id, version, symbol] of strategies) {
      await database.exec(`
        INSERT INTO public."AI_Crypto_Bot_Positions"
          (id, portfolio_id, symbol, amount, entry_price, current_price, unrealized_pnl, status, strategy_version, created_at)
        VALUES ('${id}', '${portfolio}', '${symbol}', 1, 100, 101, 0, 'CLOSED', '${version}', '2026-03-20T09:00:00.000Z');
        INSERT INTO public."AI_Crypto_Bot_Trades"
          (id, portfolio_id, position_id, symbol, side, price, quantity, fees, realized_pnl, created_at)
        VALUES (gen_random_uuid(), '${portfolio}', '${id}', '${symbol}', 'BUY', 100, 1, 0.5, 0, '2026-03-20T09:00:00.000Z'),
               (gen_random_uuid(), '${portfolio}', '${id}', '${symbol}', 'SELL', 101, 1, 0.5, 1, '2026-03-20T10:00:00.000Z');
      `);
    }
    const repository = new DashboardRepository({
      async connect() { return { query: database.query.bind(database), release() {} }; }
    }, { logger: { error() {} } });
    const now = new Date("2026-03-21T00:00:00.000Z");
    const symbolsFor = async (strategy, extra = {}) => (await repository.getTradeHistory({ strategy, now, sort: "market", ...extra }))
      .items.map((item) => item.symbol);
    const all = await repository.getTradeHistory({ now, sort: "market" });
    assert.equal(all.items.filter((item) => item.symbol !== "BTC-EUR").length, 8, "all strategies: every trade of the four positions");
    assert.deepEqual([...new Set(await symbolsFor("ai-trader"))], ["AI1-EUR"]);
    assert.deepEqual([...new Set(await symbolsFor("trend-pullback"))], ["TP1-EUR"]);
    assert.deepEqual([...new Set(await symbolsFor("deep-dip"))], ["DD1-EUR"]);
    assert.deepEqual(await symbolsFor("crash-rebound"), [], "a strategy without trades gives an empty list");
    assert.deepEqual([...new Set(await symbolsFor("other"))].sort(), ["BTC-EUR", "OLD-EUR"],
      "older strategies: every version that is none of the five current ones (and a trade without a known position)");
    const trend = await repository.getTradeHistory({ strategy: "trend-pullback", now });
    assert.deepEqual([trend.totalCount, trend.tradeCount, trend.totalPages], [2, 2, 1], "counts follow the strategy filter");
    const sells = await repository.getTradeHistory({ strategy: "ai-trader", side: "SELL", now });
    assert.deepEqual([sells.totalCount, sells.items[0].side], [1, "SELL"], "combines with the action filter");
    assert.equal(trend.stats.closedTrades, all.stats.closedTrades, "the all-time statistics ignore filters");
    await assert.rejects(() => repository.getTradeHistory({ strategy: "grid-bot", now }), /invalid/);
  } finally {
    await database.close();
  }
});
