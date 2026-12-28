import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  PaperTradingRepository,
  PAPER_TRADING_RUN_LOCK_ID,
  SYSTEM_PROFILE_ID
} from "../src/repositories/paper-trading-repository.mjs";

test("paper repository only reads the explicitly provisioned system portfolio", async () => {
  const statements = [];
  const repository = new PaperTradingRepository({
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release() {}
    })
  });
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.includes("AI_Crypto_Bot_Profiles")) {
        return { rows: [{ id: SYSTEM_PROFILE_ID }] };
      }
      return {
        rows: [{
          id: "00000000-0000-4000-8000-000000000001",
          user_id: SYSTEM_PROFILE_ID,
          starting_balance: "10000",
          available_balance: "9900",
          portfolio_value: "10000"
        }]
      };
    }
  };

  const account = await repository.getSystemPortfolio(client);

  assert.equal(account.status, "READY");
  assert.equal(account.portfolio.available_balance, "9900");
  assert.equal(statements.length, 2);
  assert.deepEqual(statements.map(({ values }) => values), [
    [SYSTEM_PROFILE_ID],
    [SYSTEM_PROFILE_ID]
  ]);
  assert.ok(statements.every(({ sql }) => /^\s*SELECT/i.test(sql)));
  assert.ok(statements[1].sql.includes("FOR UPDATE"));
});

test("paper repository reports missing profile and portfolio without writes", async () => {
  const repository = new PaperTradingRepository({
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release() {}
    })
  });
  let queryCount = 0;
  const missingProfile = await repository.getSystemPortfolio({
    async query() {
      queryCount += 1;
      return { rows: [] };
    }
  });
  assert.deepEqual(missingProfile, { status: "PROFILE_MISSING" });
  assert.equal(queryCount, 1);

  const missingPortfolio = await repository.getSystemPortfolio({
    async query(sql) {
      queryCount += 1;
      return sql.includes("AI_Crypto_Bot_Profiles")
        ? { rows: [{ id: SYSTEM_PROFILE_ID }] }
        : { rows: [] };
    }
  });
  assert.deepEqual(missingPortfolio, { status: "PORTFOLIO_MISSING" });
  assert.equal(queryCount, 3);
});

test("paper repository resolves idempotency keys to their existing trade IDs", async () => {
  const key = "00000000-0000-4000-8000-000000000101";
  const tradeId = "00000000-0000-4000-8000-000000000102";
  let captured;
  const repository = new PaperTradingRepository({
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release() {}
    })
  });

  const existing = await repository.listExistingTradeKeys({
    async query(sql, values) {
      captured = { sql, values };
      return { rows: [{ id: tradeId, idempotency_key: key }] };
    }
  }, [key]);

  assert.deepEqual(existing, new Map([[key, tradeId]]));
  assert.match(captured.sql, /SELECT trade\.id, trade\.idempotency_key/i);
  assert.deepEqual(captured.values, [[key]]);
});

test("paper repository quotes bounded buys with strategy-specific fees and slippage", async () => {
  const database = new PGlite();
  try {
    const repository = new PaperTradingRepository({
      connect: async () => ({
        query: database.query.bind(database),
        release() {}
      })
    });
    const quote = await repository.quoteBuy(
      { query: database.query.bind(database) },
      {
        marketPrice: "100",
        availableBalance: "2000",
        maxNotional: "450",
        feeRate: "0.0015",
        slippageRate: "0.001"
      }
    );

    assert.equal(quote.execution_price, "100.100000000000");
    assert.equal(quote.notional, "449.999999999950");
    assert.equal(quote.fee, "0.675000000000");
    assert.equal(quote.cash_required, "450.674999999950");
    assert.equal(quote.affordable, true);
  } finally {
    await database.close();
  }
});

test("paper repository returns independent global and loss-exit cooldowns", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Trades" (
        portfolio_id uuid NOT NULL,
        symbol text NOT NULL,
        strategy_version text NOT NULL,
        side text NOT NULL,
        realized_pnl numeric,
        created_at timestamptz NOT NULL
      );
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (portfolio_id, symbol, strategy_version, side, realized_pnl, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000000001', 'BTC-EUR', '3.1.0-ema-1h',
          'BUY', NULL, '2026-01-01T10:00:00Z'),
        ('00000000-0000-4000-8000-000000000001', 'BTC-EUR', '3.1.0-meanrev-15m',
          'SELL', 1.5, '2026-01-01T10:30:00Z'),
        ('00000000-0000-4000-8000-000000000001', 'ETH-EUR', '3.1.0-xsmom-daily',
          'SELL', -2.5, '2026-01-01T09:00:00Z'),
        ('00000000-0000-4000-8000-000000000001', 'ETH-EUR', '3.1.0-xsmom-daily',
          'BUY', NULL, '2026-01-01T10:15:00Z'),
        ('00000000-0000-4000-8000-000000000001', 'SOL-EUR', '3.1.0-ema-1h',
          'SELL', 0, '2026-01-01T08:00:00Z');
    `);
    const repository = new PaperTradingRepository({
      connect: async () => ({
        query: database.query.bind(database),
        release() {}
      })
    });
    const cooldowns = await repository.listCooldowns(
      { query: database.query.bind(database) },
      "00000000-0000-4000-8000-000000000001",
      ["BTC-EUR", "ETH-EUR", "SOL-EUR"]
    );

    assert.deepEqual(cooldowns.all, new Map([
      ["BTC-EUR", new Date("2026-01-01T10:30:00.000Z")],
      ["ETH-EUR", new Date("2026-01-01T10:15:00.000Z")],
      ["SOL-EUR", new Date("2026-01-01T08:00:00.000Z")]
    ]));
    assert.deepEqual(cooldowns.lossExit, new Map([
      ["ETH-EUR", new Date("2026-01-01T09:00:00.000Z")]
    ]));
  } finally {
    await database.close();
  }
});

test("paper repository loads 24-hour volume with each fresh market snapshot", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Market_Data" (
        symbol text PRIMARY KEY,
        price numeric NOT NULL,
        volume numeric NOT NULL,
        bid numeric,
        ask numeric,
        captured_at timestamptz NOT NULL
      );
      INSERT INTO public."AI_Crypto_Bot_Market_Data"
        (symbol, price, volume, bid, ask, captured_at)
      VALUES ('BTC-EUR', 100, 6000, 99.95, 100.05, '2026-01-01T12:00:00Z');
    `);
    const repository = new PaperTradingRepository({
      connect: async () => ({
        query: database.query.bind(database),
        release() {}
      })
    });
    const markets = await repository.listMarketData(
      { query: database.query.bind(database) },
      ["BTC-EUR"]
    );

    assert.equal(markets.length, 1);
    assert.equal(markets[0].volume, "6000");
    assert.equal(markets[0].bid, "99.95");
    assert.equal(markets[0].ask, "100.05");
  } finally {
    await database.close();
  }
});

test("paper repository reads latest active-strategy decisions and orders BUYs by rank", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Watched_Markets" (
        symbol text PRIMARY KEY,
        enabled boolean NOT NULL
      );
      CREATE TABLE public."AI_Crypto_Bot_AI_Decisions" (
        id uuid PRIMARY KEY,
        symbol text NOT NULL,
        decision text NOT NULL,
        confidence numeric NOT NULL,
        indicators jsonb NOT NULL,
        strategy_name text NOT NULL,
        strategy_version text NOT NULL,
        analysis_run_id uuid,
        market_price numeric,
        market_snapshot_at timestamptz,
        market_bid numeric,
        market_ask numeric,
        created_at timestamptz NOT NULL
      );
      CREATE INDEX "AI_Crypto_Bot_AI_Decisions_symbol_created_id_idx"
        ON public."AI_Crypto_Bot_AI_Decisions" (symbol, created_at DESC, id DESC);
      INSERT INTO public."AI_Crypto_Bot_Watched_Markets" (symbol, enabled)
      VALUES
        ('BTC-EUR', TRUE),
        ('ETH-EUR', TRUE),
        ('DOGE-EUR', FALSE),
        ('XRP-EUR', TRUE),
        ('ALGO-EUR', TRUE),
        ('BCH-EUR', TRUE);
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions"
        (id, symbol, decision, confidence, indicators, strategy_name, strategy_version, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000000001', 'BTC-EUR', 'BUY', 80, '{}', 'Crash Rebound',
          '3.3.0-crash-rebound', '2026-11-16T12:00:00Z'),
        ('00000000-0000-4000-8000-000000000002', 'BTC-EUR', 'SELL', 85, '{}', 'Crash Rebound',
          '3.3.0-crash-rebound', '2026-11-16T12:05:00Z'),
        ('00000000-0000-4000-8000-000000000003', 'ETH-EUR', 'WAIT', 0, '{}', 'Crash Rebound',
          '3.3.0-crash-rebound', '2026-11-16T12:04:00Z'),
        ('00000000-0000-4000-8000-000000000004', 'DOGE-EUR', 'BUY', 90, '{}', 'Crash Rebound',
          '3.3.0-crash-rebound', '2026-11-16T12:06:00Z'),
        ('00000000-0000-4000-8000-000000000005', 'ETH-EUR', 'BUY', 90, '{"rank": 1}', 'Deep Dip',
          '3.4.0-deep-dip', '2026-11-16T12:06:00Z'),
        ('00000000-0000-4000-8000-000000000006', 'BTC-EUR', 'BUY', 91, '{}', 'EMA',
          '3.1.0-ema-1h', '2026-11-16T12:07:00Z'),
        ('00000000-0000-4000-8000-000000000007', 'XRP-EUR', 'WAIT', 0, '{}', 'Trend Pullback',
          '3.5.1-trend-pullback', '2026-11-16T12:08:00Z'),
        ('00000000-0000-4000-8000-000000000008', 'ALGO-EUR', 'BUY', 100, '{"rank": 2}',
          'Trend Pullback', '3.5.1-trend-pullback', '2026-11-16T12:09:00Z'),
        ('00000000-0000-4000-8000-000000000009', 'BCH-EUR', 'BUY', 100, '{"rank": 1}',
          'Trend Pullback', '3.5.1-trend-pullback', '2026-11-16T12:09:00Z');
    `);
    const repository = new PaperTradingRepository({
      connect: async () => ({
        query: database.query.bind(database),
        release() {}
      })
    });

    const decisions = await repository.listLatestDecisions(database);

    // The retired EMA decision and the disabled DOGE-EUR market are ignored.
    assert.deepEqual(decisions.map(({ id, symbol, decision, strategy_version }) =>
      [id.slice(-2), symbol, decision, strategy_version]), [
      ["02", "BTC-EUR", "SELL", "3.3.0-crash-rebound"],
      ["03", "ETH-EUR", "WAIT", "3.3.0-crash-rebound"],
      ["05", "ETH-EUR", "BUY", "3.4.0-deep-dip"],
      ["09", "BCH-EUR", "BUY", "3.5.1-trend-pullback"],
      ["08", "ALGO-EUR", "BUY", "3.5.1-trend-pullback"],
      ["07", "XRP-EUR", "WAIT", "3.5.1-trend-pullback"]
    ]);
  } finally {
    await database.close();
  }
});

test("paper repository uses snapshot sequence for same-time daily baselines", async () => {
  const database = new PGlite();
  try {
    const portfolioId = "00000000-0000-4000-8000-000000000101";
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Portfolios" (
        id uuid PRIMARY KEY,
        starting_balance numeric NOT NULL,
        available_balance numeric NOT NULL,
        portfolio_value numeric NOT NULL,
        created_at timestamptz NOT NULL DEFAULT '2026-03-01T00:00:00Z',
        peak_reset_at timestamptz
      );
      CREATE TABLE public."AI_Crypto_Bot_Trades" (
        portfolio_id uuid NOT NULL,
        realized_pnl numeric,
        created_at timestamptz NOT NULL
      );
      CREATE TABLE public."AI_Crypto_Bot_Positions" (
        id uuid PRIMARY KEY,
        portfolio_id uuid NOT NULL,
        amount numeric NOT NULL,
        current_price numeric NOT NULL,
        status text NOT NULL
      );
      CREATE TABLE public."AI_Crypto_Bot_Portfolio_Snapshots" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        portfolio_id uuid NOT NULL,
        portfolio_value numeric NOT NULL,
        available_balance numeric NOT NULL,
        open_positions integer NOT NULL,
        captured_at timestamptz NOT NULL DEFAULT now(),
        snapshot_order bigint GENERATED ALWAYS AS IDENTITY
      );
      INSERT INTO public."AI_Crypto_Bot_Portfolios"
        (id, starting_balance, available_balance, portfolio_value)
      VALUES ('${portfolioId}', 1000, 900, 900);
      INSERT INTO public."AI_Crypto_Bot_Portfolio_Snapshots"
        (portfolio_id, portfolio_value, available_balance, open_positions, captured_at)
      VALUES
        ('${portfolioId}', 1000, 1000, 0, '2026-03-19T23:59:59.000Z'),
        ('${portfolioId}', 900, 900, 0, '2026-03-19T23:59:59.000Z');
    `);

    const repository = new PaperTradingRepository({
      connect: async () => ({
        query: database.query.bind(database),
        release() {}
      })
    });
    const state = await repository.refreshPortfolioState(
      database,
      portfolioId,
      new Date("2026-03-20T00:00:00.000Z")
    );

    assert.equal(state.dailyStartValue, "900");
    // Snapshot values never raise the peak; without trades it is the starting capital.
    assert.equal(Number(state.peakValue), 1000);

    const peak = async () => Number((await repository.refreshPortfolioState(
      database, portfolioId, new Date("2026-03-20T00:00:00.000Z")
    )).peakValue);
    const trade = (result, at) => database.exec(
      `INSERT INTO public."AI_Crypto_Bot_Trades" (portfolio_id, realized_pnl, created_at)
       VALUES ('${portfolioId}', ${result}, '${at}')`);
    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_Portfolio_Snapshots"
        (portfolio_id, portfolio_value, available_balance, open_positions)
      VALUES ('${portfolioId}', 1500, 900, 1)`);
    await trade(120, "2026-03-10T00:00:00Z");
    await trade(-70, "2026-03-11T00:00:00Z");
    assert.equal(await peak(), 1120);

    // A reset starts again at the realized value of that moment, and rises with later profit.
    await database.exec(`UPDATE public."AI_Crypto_Bot_Portfolios" SET peak_reset_at = '2026-03-12T00:00:00Z'`);
    assert.equal(await peak(), 1050);
    await trade(-20, "2026-03-13T00:00:00Z");
    assert.equal(await peak(), 1050);
    await trade(45, "2026-03-14T00:00:00Z");
    assert.equal(await peak(), 1075);
  } finally {
    await database.close();
  }
});

test("open positions are read with their cost basis and exit state", async () => {
  const database = new PGlite();
  try {
    const portfolioId = "00000000-0000-4000-8000-000000000101";
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Positions" (
        id uuid PRIMARY KEY,
        portfolio_id uuid NOT NULL,
        symbol text NOT NULL,
        amount numeric NOT NULL,
        entry_price numeric NOT NULL,
        current_price numeric NOT NULL,
        unrealized_pnl numeric NOT NULL,
        high_water_price numeric NOT NULL,
        trailing_stop_price numeric,
        strategy_version text NOT NULL,
        last_exit_checked_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL,
        status text NOT NULL
      );
      INSERT INTO public."AI_Crypto_Bot_Positions"
        (id, portfolio_id, symbol, amount, entry_price, current_price,
         unrealized_pnl, high_water_price, strategy_version,
         last_exit_checked_at, created_at, status)
      VALUES
        ('00000000-0000-4000-8000-000000000201', '${portfolioId}', 'BTC-EUR',
         2, 100.25, 100, 0, 100, '3.4.0-deep-dip',
         '2026-01-01T12:00:00Z', '2026-01-01T11:00:00Z', 'OPEN'),
        ('00000000-0000-4000-8000-000000000202', '${portfolioId}', 'ETH-EUR',
         1, 100, 100, 0, 100, '3.5.1-trend-pullback',
         '2026-01-01T12:00:00Z', '2026-01-01T11:00:00Z', 'CLOSED');
    `);

    const repository = new PaperTradingRepository({
      connect: async () => ({
        query: database.query.bind(database),
        release() {}
      })
    });
    const positions = await repository.listOpenPositions(database, portfolioId);

    assert.deepEqual(
      positions.map(({ symbol, strategy_version, entry_cost_basis }) =>
        [symbol, strategy_version, entry_cost_basis]),
      [["BTC-EUR", "3.4.0-deep-dip", "200.500000000000"]]
    );
    assert.equal("entry_fee_basis_points" in positions[0], false);
    assert.equal("profit_partial_taken" in positions[0], false);
  } finally {
    await database.close();
  }
});

test("paper repository rejects multiple system portfolios", async () => {
  const repository = new PaperTradingRepository({
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release() {}
    })
  });

  await assert.rejects(repository.getSystemPortfolio({
    async query(sql) {
      return sql.includes("AI_Crypto_Bot_Profiles")
        ? { rows: [{ id: SYSTEM_PROFILE_ID }] }
        : {
          rows: [
            {
              id: "00000000-0000-4000-8000-000000000001",
              user_id: SYSTEM_PROFILE_ID,
              starting_balance: "10000",
              available_balance: "10000",
              portfolio_value: "10000"
            },
            {
              id: "00000000-0000-4000-8000-000000000002",
              user_id: SYSTEM_PROFILE_ID,
              starting_balance: "10000",
              available_balance: "10000",
              portfolio_value: "10000"
            }
          ]
        };
    }
  }), { code: "PAPER_TRADING_SYSTEM_PORTFOLIO_INVALID" });
});

test("paper repository uses direct parameterized SQL for position aggregation", async () => {
  let captured;
  const repository = new PaperTradingRepository({
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release() {}
    })
  });
  const client = {
    async query(sql, values) {
      captured = { sql, values };
      return { rows: [{ amount: "2.000000000000", entry_cost_basis: "200.000000000000" }] };
    }
  };

  const totals = await repository.getOpenPositionTotals(
    client,
    "00000000-0000-4000-8000-000000000001",
    "BTC-EUR"
  );

  assert.equal(totals.amount, "2.000000000000");
  assert.equal(totals.entryCostBasis, "200.000000000000");
  assert.match(captured.sql, /SUM\(position\.entry_price \* position\.amount\)/i);
  assert.deepEqual(captured.values, [
    "00000000-0000-4000-8000-000000000001",
    "BTC-EUR"
  ]);
});

test("paper repository ratchets exit state without lowering the stop", async () => {
  const database = new PGlite();
  try {
    const positionId = "00000000-0000-4000-8000-000000000101";
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Positions" (
        id uuid PRIMARY KEY,
        high_water_price numeric NOT NULL,
        trailing_stop_price numeric,
        last_exit_checked_at timestamptz NOT NULL,
        status text NOT NULL
      );
      INSERT INTO public."AI_Crypto_Bot_Positions"
        (id, high_water_price, trailing_stop_price, last_exit_checked_at, status)
      VALUES ('${positionId}', 110, 107, '2026-11-16T12:00:00Z', 'OPEN');
    `);
    const repository = new PaperTradingRepository({
      connect: async () => ({
        query: database.query.bind(database),
        release() {}
      })
    });

    const updated = await repository.updatePositionExitState(database, {
      positionId,
      highWaterPrice: "120",
      trailingStopPrice: "103",
      lastExitCheckedAt: new Date("2026-11-16T12:05:00Z")
    });
    const unchangedStop = await repository.updatePositionExitState(database, {
      positionId,
      highWaterPrice: "119",
      trailingStopPrice: null,
      lastExitCheckedAt: new Date("2026-11-16T12:10:00Z")
    });

    assert.deepEqual(updated, {
      highWaterPrice: "120",
      trailingStopPrice: "107",
      lastExitCheckedAt: new Date("2026-11-16T12:05:00Z")
    });
    assert.deepEqual(unchangedStop, {
      highWaterPrice: "120",
      trailingStopPrice: "107",
      lastExitCheckedAt: new Date("2026-11-16T12:10:00Z")
    });
  } finally {
    await database.close();
  }
});

test("Phase 8.14 migration backfills exit state and constrains automatic SELL attribution", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Positions" (
        id uuid PRIMARY KEY,
        entry_price numeric(28, 12) NOT NULL,
        current_price numeric(28, 12) NOT NULL
      );
      CREATE TABLE public."AI_Crypto_Bot_Trades" (
        id uuid PRIMARY KEY,
        ai_decision_id uuid,
        side text NOT NULL
      );
      CREATE TABLE public."AI_Crypto_Bot_Candles" (
        symbol text NOT NULL
      );
      CREATE ROLE paper_writer LOGIN;
      INSERT INTO public."AI_Crypto_Bot_Positions" (id, entry_price, current_price)
      VALUES ('00000000-0000-4000-8000-000000000106', 100, 105);
      INSERT INTO public."AI_Crypto_Bot_Trades" (id, ai_decision_id, side)
      VALUES ('00000000-0000-4000-8000-000000000107', NULL, 'SELL');
    `);
    await database.query(`
      SELECT pg_catalog.set_config(
        'cryptopulse.paper_database_user',
        'paper_writer',
        false
      )
    `);
    const migration = await readFile(
      new URL("../migrations/phase-8.14-position-aware-trailing-exits.sql", import.meta.url),
      "utf8"
    );

    await database.exec(migration);

    const position = await database.query(`
      SELECT high_water_price, trailing_stop_price
      FROM public."AI_Crypto_Bot_Positions"
      WHERE id = '00000000-0000-4000-8000-000000000106'
    `);
    const trade = await database.query(`
      SELECT execution_reason
      FROM public."AI_Crypto_Bot_Trades"
      WHERE id = '00000000-0000-4000-8000-000000000107'
    `);
    assert.equal(position.rows[0].high_water_price, "105.000000000000");
    assert.equal(position.rows[0].trailing_stop_price, null);
    assert.equal(trade.rows[0].execution_reason, "AI_DECISION");
    const candlePrivileges = await database.query(`
      SELECT pg_catalog.has_table_privilege(
        'paper_writer',
        'public."AI_Crypto_Bot_Candles"',
        'SELECT'
      ) AS can_select,
      pg_catalog.has_table_privilege(
        'paper_writer',
        'public."AI_Crypto_Bot_Candles"',
        'UPDATE'
      ) AS can_update
    `);
    assert.equal(candlePrivileges.rows[0].can_select, true);
    assert.equal(candlePrivileges.rows[0].can_update, false);

    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, ai_decision_id, side, execution_reason)
      VALUES ('00000000-0000-4000-8000-000000000108', NULL, 'SELL', 'ATR_TRAILING_EXIT')
    `);
    await assert.rejects(database.query(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, ai_decision_id, side, execution_reason)
      VALUES ('00000000-0000-4000-8000-000000000109', NULL, 'BUY', 'ATR_TRAILING_EXIT')
    `));
  } finally {
    await database.close();
  }
});

test("Phase 8.19, 8.25, 8.27, and 8.28 preserve exits and register Inventory Scalper", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE ROLE paper_writer LOGIN;
      CREATE ROLE ai_reader LOGIN;
      CREATE ROLE dashboard_reader LOGIN;
      CREATE TABLE public."AI_Crypto_Bot_Positions" (
        id uuid PRIMARY KEY,
        portfolio_id uuid NOT NULL,
        symbol text NOT NULL,
        amount numeric NOT NULL,
        entry_price numeric NOT NULL,
        status text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        closed_at timestamptz
      );
      CREATE TABLE public."AI_Crypto_Bot_Trades" (
        id uuid PRIMARY KEY,
        portfolio_id uuid NOT NULL,
        ai_decision_id uuid,
        side text NOT NULL,
        price numeric NOT NULL DEFAULT 0,
        quantity numeric NOT NULL DEFAULT 0,
        fees numeric NOT NULL DEFAULT 0,
        slippage numeric NOT NULL DEFAULT 0,
        realized_pnl numeric NOT NULL DEFAULT 0,
        execution_reason text NOT NULL DEFAULT 'AI_DECISION',
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid"
          CHECK (execution_reason IN (
            'AI_DECISION', 'ATR_TRAILING_EXIT', 'MAX_POSITION_LOSS_EXIT'
          )),
        CONSTRAINT "AI_Crypto_Bot_Trades_automatic_exit_source_valid"
          CHECK (
            execution_reason = 'AI_DECISION'
            OR (side = 'SELL' AND ai_decision_id IS NULL)
          )
      );
      CREATE TABLE public."AI_Crypto_Bot_AI_Decisions" (
        id uuid PRIMARY KEY,
        symbol text NOT NULL,
        strategy_version text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public."AI_Crypto_Bot_Portfolios" (
        id uuid PRIMARY KEY,
        user_id uuid NOT NULL,
        starting_balance numeric NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public."AI_Crypto_Bot_Portfolio_Snapshots" (
        portfolio_id uuid NOT NULL,
        captured_at timestamptz NOT NULL,
        snapshot_order bigint NOT NULL,
        portfolio_value numeric NOT NULL
      );
      CREATE TABLE public."AI_Crypto_Bot_Paper_Execution_Audit" (
        evaluation_run_id uuid,
        portfolio_id uuid,
        decision_id uuid,
        symbol text,
        action text,
        decision_at timestamptz,
        evaluated_at timestamptz,
        outcome text,
        reason_code text NOT NULL,
        CONSTRAINT "AI_Crypto_Bot_Paper_Execution_Audit_reason_valid"
          CHECK (reason_code IN ('LOW_CONFIDENCE'))
      );
    `);
    await database.query(
      "SELECT pg_catalog.set_config('cryptopulse.paper_database_user', $1, false)",
      ["paper_writer"]
    );
    await database.query(
      "SELECT pg_catalog.set_config('cryptopulse.ai_database_user', $1, false)",
      ["ai_reader"]
    );
    await database.query(
      "SELECT pg_catalog.set_config('cryptopulse.dashboard_database_user', $1, false)",
      ["dashboard_reader"]
    );
    const migration = await readFile(
      new URL("../migrations/phase-8.18-shared-portfolio-strategy-experiment.sql", import.meta.url),
      "utf8"
    );
    await database.exec(migration);
    const partialProfitMigration = await readFile(
      new URL("../migrations/phase-8.19-partial-profit-taking.sql", import.meta.url),
      "utf8"
    );
    await database.exec(partialProfitMigration);
    const fasterStrategyMetricsMigration = await readFile(
      new URL("../migrations/phase-8.20-faster-paper-strategy-metrics.sql", import.meta.url),
      "utf8"
    );
    await database.exec(fasterStrategyMetricsMigration);
    const xsmomMetricsMigration = await readFile(
      new URL("../migrations/phase-8.25-xsmom-overextension-metrics.sql", import.meta.url),
      "utf8"
    );
    await database.exec(xsmomMetricsMigration);
    const inventoryScalperMigration = await readFile(
      new URL("../migrations/phase-8.27-inventory-scalper-metadata.sql", import.meta.url),
      "utf8"
    );
    await database.exec(inventoryScalperMigration);
    await database.query(
      "SELECT pg_catalog.set_config('cryptopulse.paper_database_user', $1, false)",
      ["paper_writer"]
    );
    const inventoryScalperAuditGrantMigration = await readFile(
      new URL("../migrations/phase-8.28-inventory-scalper-audit-select.sql", import.meta.url),
      "utf8"
    );
    await database.exec(inventoryScalperAuditGrantMigration);
    const strategyVersionPrivilege = await database.query(`
      SELECT pg_catalog.has_column_privilege(
        'paper_writer',
        'public."AI_Crypto_Bot_Paper_Execution_Audit"',
        'strategy_version',
        'SELECT'
      ) AS can_select,
      pg_catalog.has_table_privilege(
        'paper_writer',
        'public."AI_Crypto_Bot_Paper_Execution_Audit"',
        'SELECT'
      ) AS can_select_table
    `);
    assert.equal(strategyVersionPrivilege.rows[0].can_select, true);
    assert.equal(strategyVersionPrivilege.rows[0].can_select_table, false);

    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Paper_Execution_Audit"
        (reason_code, strategy_version)
      VALUES
        ('MARKET_OCCUPIED_BY_OTHER_STRATEGY', 'legacy-unknown'),
        ('STRATEGY_POSITION_LIMIT', 'legacy-unknown'),
        ('INVENTORY_SCALPER_POSITION_LIMIT', '3.2.0-inventory-scalper')
    `);
    const metrics = await database.query(`
      SELECT strategy_version, closed_trades, max_portfolio_drawdown_pct
      FROM public."AI_Crypto_Bot_Strategy_Forward_Metrics"
      ORDER BY strategy_version
    `);
    assert.deepEqual(metrics.rows, [
      {
        strategy_version: "3.0.0-donchian-regime",
        closed_trades: 0,
        max_portfolio_drawdown_pct: "0"
      },
      {
        strategy_version: "3.0.0-ema-4h",
        closed_trades: 0,
        max_portfolio_drawdown_pct: "0"
      },
      {
        strategy_version: "3.0.0-xsmom-slow",
        closed_trades: 0,
        max_portfolio_drawdown_pct: "0"
      },
      {
        strategy_version: "3.1.0-donchian-1h",
        closed_trades: 0,
        max_portfolio_drawdown_pct: "0"
      },
      {
        strategy_version: "3.1.0-ema-1h",
        closed_trades: 0,
        max_portfolio_drawdown_pct: "0"
      },
      {
        strategy_version: "3.1.0-meanrev-15m",
        closed_trades: 0,
        max_portfolio_drawdown_pct: "0"
      },
      {
        strategy_version: "3.1.0-xsmom-daily",
        closed_trades: 0,
        max_portfolio_drawdown_pct: "0"
      },
      {
        strategy_version: "3.1.1-xsmom-daily",
        closed_trades: 0,
        max_portfolio_drawdown_pct: "0"
      },
      {
        strategy_version: "3.2.0-inventory-scalper",
        closed_trades: 0,
        max_portfolio_drawdown_pct: "0"
      }
    ]);

    const portfolioId = "00000000-0000-4000-8000-000000000101";
    const positionId = "00000000-0000-4000-8000-000000000102";
    const scalperPositionId = "00000000-0000-4000-8000-000000000110";
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Portfolios"
        (id, user_id, starting_balance)
      VALUES ($1, '00000000-0000-4000-8000-000000000100', 10000)
    `, [portfolioId]);
    await assert.rejects(database.query(`
      INSERT INTO public."AI_Crypto_Bot_Positions"
        (id, portfolio_id, symbol, amount, entry_price, strategy_version, status)
      VALUES ($1, $2, 'BTC-EUR', 1, 100, '3.2.0-inventory-scalper', 'OPEN')
    `, [scalperPositionId, portfolioId]));
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Positions"
        (id, portfolio_id, symbol, amount, entry_price, strategy_version, status,
         target_price, stop_price, expiry_timestamp, target_net_profit_pct)
      VALUES ($1, $2, 'BTC-EUR', 1, 100, '3.2.0-inventory-scalper', 'OPEN',
        101, 99, now() + INTERVAL '30 minutes', 0.5)
    `, [scalperPositionId, portfolioId]);
    await assert.rejects(database.query(`
      UPDATE public."AI_Crypto_Bot_Positions"
      SET target_price = 102
      WHERE id = $1
    `, [scalperPositionId]));
    const legacyPositionId = "00000000-0000-4000-8000-000000000111";
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Positions"
        (id, portfolio_id, symbol, amount, entry_price, status, strategy_version)
      VALUES ($1, $2, 'ETH-EUR', 1, 100, 'OPEN', '3.0.0-ema-4h')
    `, [legacyPositionId, portfolioId]);
    await assert.rejects(database.query(`
      UPDATE public."AI_Crypto_Bot_Positions"
      SET strategy_version = '3.2.0-inventory-scalper',
          target_price = 101,
          stop_price = 99,
          expiry_timestamp = now() + INTERVAL '30 minutes',
          target_net_profit_pct = 0.5
      WHERE id = $1
    `, [legacyPositionId]));
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Positions"
        (id, portfolio_id, symbol, amount, entry_price, status, strategy_version,
         created_at, closed_at)
      VALUES ($1, $2, 'BTC-EUR', 0.5, 100.35025, 'CLOSED', '3.0.0-ema-4h',
              '2026-01-01T00:00:00Z', '2026-01-01T00:02:00Z')
    `, [positionId, portfolioId]);
    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, portfolio_id, side, price, quantity, fees, slippage, realized_pnl,
         execution_reason, position_id, strategy_version, created_at)
      VALUES
        ('00000000-0000-4000-8000-000000000103', $1, 'BUY', 100.1, 1, 0.25025,
         0.1, 0, 'AI_DECISION', $2, '3.0.0-ema-4h', '2026-01-01T00:00:00Z'),
        ('00000000-0000-4000-8000-000000000104', $1, 'SELL', 101.9, 0.5, 0.127375,
         0.05, 0.5, 'PARTIAL_PROFIT_TAKE', $2, '3.0.0-ema-4h', '2026-01-01T00:01:00Z'),
        ('00000000-0000-4000-8000-000000000105', $1, 'SELL', 101.9, 0.5, 0.127375,
         0.05, 1.25, 'ATR_TRAILING_EXIT', $2, '3.0.0-ema-4h', '2026-01-01T00:02:00Z')
    `, [portfolioId, positionId]);
    const closedPositionMetrics = await database.query(`
      SELECT closed_trades, net_pnl
      FROM public."AI_Crypto_Bot_Strategy_Forward_Metrics"
      WHERE strategy_version = '3.0.0-ema-4h'
    `);
    const sellIndex = await database.query(`
      SELECT index_row.indisunique
      FROM pg_catalog.pg_index AS index_row
      JOIN pg_catalog.pg_class AS index_class
        ON index_class.oid = index_row.indexrelid
      WHERE index_class.relname = 'AI_Crypto_Bot_Trades_position_side_key'
    `);
    const buyIndex = await database.query(`
      SELECT index_row.indisunique
      FROM pg_catalog.pg_index AS index_row
      JOIN pg_catalog.pg_class AS index_class
        ON index_class.oid = index_row.indexrelid
      WHERE index_class.relname = 'AI_Crypto_Bot_Trades_one_buy_per_position_key'
    `);
    assert.deepEqual(closedPositionMetrics.rows, [{
      closed_trades: 1,
      net_pnl: "1.75"
    }]);
    assert.equal(sellIndex.rows[0].indisunique, false);
    assert.equal(buyIndex.rows[0].indisunique, true);
  } finally {
    await database.close();
  }
});

test("automatic position exits create auditable SELL trades without AI-decision attribution", async () => {
  const statements = [];
  const repository = new PaperTradingRepository({
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release() {}
    })
  });
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.includes('UPDATE public."AI_Crypto_Bot_Positions"')) {
        return { rowCount: 1, rows: [{ id: values[1] }] };
      }
      if (sql.includes('INSERT INTO public."AI_Crypto_Bot_Trades"')) {
        return { rowCount: 1, rows: [{ id: "00000000-0000-4000-8000-000000000104" }] };
      }
      if (sql.includes('UPDATE public."AI_Crypto_Bot_Portfolios"')) {
        return {
          rows: [{
            available_balance: "1000",
            portfolio_value: "1000",
            open_positions: 0
          }]
        };
      }
      return { rowCount: 1, rows: [] };
    }
  };
  const portfolioId = "00000000-0000-4000-8000-000000000102";
  const positionId = "00000000-0000-4000-8000-000000000103";

  await repository.insertSell(client, {
    portfolioId,
    decisionId: null,
    idempotencyKey: "00000000-0000-4000-8000-000000000105",
    symbol: "BTC-EUR",
    marketPrice: "110",
    positionId,
    executionReason: "MAX_POSITION_LOSS_EXIT",
    strategyVersion: "3.4.0-deep-dip",
    quote: {
      execution_price: "109.89",
      amount: "1",
      fee: "0.274725",
      slippage: "0.11",
      realized_pnl: "9",
      net_proceeds: "109.615275"
    }
  });

  const closeStatement = statements.find(({ sql }) =>
    sql.includes('UPDATE public."AI_Crypto_Bot_Positions"'));
  const insertStatement = statements.find(({ sql }) =>
    sql.includes('INSERT INTO public."AI_Crypto_Bot_Trades"'));
  assert.deepEqual(closeStatement.values, [portfolioId, positionId, "110"]);
  assert.equal(insertStatement.values[1], null);
  assert.equal(insertStatement.values[10], "MAX_POSITION_LOSS_EXIT");
});

test("retired exit reasons are no longer accepted for new trades", async () => {
  const repository = new PaperTradingRepository({
    connect: async () => ({ query: async () => ({ rows: [] }), release() {} })
  });
  const client = { query: async () => ({ rowCount: 1, rows: [] }) };
  for (const executionReason of [
    "ATR_TRAILING_EXIT",
    "PARTIAL_PROFIT_TAKE",
    "MEANREV_STOP_LOSS_EXIT",
    "MEANREV_TRAILING_TP_EXIT"
  ]) {
    await assert.rejects(repository.insertTrade(client, {
      portfolioId: "00000000-0000-4000-8000-000000000102",
      decisionId: null,
      idempotencyKey: "00000000-0000-4000-8000-000000000107",
      symbol: "BTC-EUR",
      side: "SELL",
      price: "100",
      quantity: "1",
      fees: "0.25",
      slippage: "0.1",
      realizedPnl: "-1",
      positionId: "00000000-0000-4000-8000-000000000103",
      strategyVersion: "3.4.0-deep-dip",
      executionReason
    }), TypeError, executionReason);
  }
  assert.equal(typeof repository.insertPartialSell, "undefined");
});

test("paper repository acquires its transaction lock and status updates use distinct helpers", async () => {
  const statements = [];
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.includes("pg_try_advisory_xact_lock")) {
        return { rows: [{ locked: true }] };
      }
      if (sql.includes("AI_Crypto_Bot_Status") && sql.trimStart().startsWith("SELECT")) {
        return {
          rows: [{
            status: "ACTIVE",
            is_active: true,
            is_analyzing: false,
            last_run: null
          }]
        };
      }
      if (sql.includes("UPDATE public.\"AI_Crypto_Bot_Status\"")) {
        return { rows: [{ status: values[0] }] };
      }
      return { rows: [] };
    },
    release() {}
  };
  const repository = new PaperTradingRepository({
    connect: async () => client
  });

  assert.equal(await repository.withTransaction(async (transaction) => {
    assert.equal(await repository.tryAcquireRunLock(transaction), true);
    return repository.updateStatusInTransaction(transaction, {
      status: "IDLE",
      updatedAt: new Date("2026-01-01T00:00:00.000Z")
    });
  }), "IDLE");

  assert.equal(statements[1].values[0], PAPER_TRADING_RUN_LOCK_ID);
  assert.ok(statements.some(({ sql }) => sql.includes("UPDATE public.\"AI_Crypto_Bot_Status\"")));
  assert.equal(statements.at(-1).sql, "COMMIT");
});

test("paper repository evaluates shadow exits in a separate transaction", async () => {
  const statements = [];
  const evaluation = {
    status: "COMPLETED",
    positionsEvaluated: 2,
    scenariosCreated: 1,
    scenariosUpdated: 1,
    scenariosTriggered: 0,
    positionsFinalized: 0,
    waitingForFreshData: 0
  };
  const repository = new PaperTradingRepository({
    async connect() {
      return {
        async query(sql) {
          statements.push(sql);
          return sql.includes("AI_Crypto_Bot_Evaluate_Shadow_Exit_Scenarios")
            ? { rows: [{ evaluation }] }
            : { rows: [] };
        },
        release() {}
      };
    }
  });

  assert.deepEqual(await repository.evaluateShadowExitScenarios(), evaluation);
  assert.equal(statements[0], "BEGIN READ WRITE");
  assert.match(statements[1], /SELECT public\."AI_Crypto_Bot_Evaluate_Shadow_Exit_Scenarios"\(\)/);
  assert.equal(statements[2], "COMMIT");
});

test("paper repository rejects malformed shadow-exit evaluator results", async () => {
  const repository = new PaperTradingRepository({
    async connect() {
      return {
        async query(sql) {
          return sql.includes("AI_Crypto_Bot_Evaluate_Shadow_Exit_Scenarios")
            ? { rows: [{ evaluation: { status: "COMPLETED", scenariosCreated: -1 } }] }
            : { rows: [] };
        },
        release() {}
      };
    }
  });

  await assert.rejects(
    repository.evaluateShadowExitScenarios(),
    { code: "SHADOW_EXIT_RESULT_INVALID" }
  );
});

test("paper repository attaches emergency-state SELECT context to SQLSTATE errors", async () => {
  const denied = Object.assign(
    new Error('permission denied for table "AI_Crypto_Bot_Emergency_State"'),
    { code: "42501" }
  );
  const client = {
    async query(sql) {
      if (sql.includes("AI_Crypto_Bot_Emergency_State")) {
        throw denied;
      }
      return { rows: [] };
    },
    release() {}
  };
  const repository = new PaperTradingRepository({
    connect: async () => client
  });

  await assert.rejects(
    repository.withTransaction((transaction) =>
      repository.getLatestEmergencyStatus(transaction)),
    (error) => {
      assert.equal(error.code, "42501");
      assert.deepEqual(error.paperTradingContext, {
        table: "AI_Crypto_Bot_Emergency_State",
        operation: "SELECT",
        requiredPrivilege: "SELECT",
        repositoryOperation: "getLatestEmergencyStatus"
      });
      return true;
    }
  );
});

test("paper repository reads emergency state without an UPDATE-dependent row lock", async () => {
  let capturedSql;
  const repository = new PaperTradingRepository({
    async connect() {
      return { async query() { return { rows: [] }; }, release() {} };
    }
  });

  assert.equal(await repository.getLatestEmergencyStatus({
    async query(sql) {
      capturedSql = sql;
      return { rows: [] };
    }
  }), "NORMAL");
  assert.match(capturedSql, /FROM public\."AI_Crypto_Bot_Emergency_State"/);
  assert.doesNotMatch(capturedSql, /FOR\s+UPDATE/i);
});

test("paper repository fails closed on malformed agent status", async () => {
  const repository = new PaperTradingRepository({
    async query() {
      return { rows: [{ status: "UNKNOWN", is_active: false, is_analyzing: false }] };
    },
    async connect() {
      return {
        async query() {
          return { rows: [{ status: "UNKNOWN", is_active: false, is_analyzing: false }] };
        },
        release() {}
      };
    }
  });

  await assert.rejects(repository.getAgentStatus({
    query: async () => ({
      rows: [{ status: "UNKNOWN", is_active: false, is_analyzing: false }]
    })
  }), { code: "PAPER_TRADING_STATUS_INVALID" });
});

test("Phase 8.15-8.17 migrations install audit grants and support alignment/loss reasons", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE ROLE ai_crypto_bot_runtime_reader;
      CREATE ROLE paper_writer;
      CREATE TABLE public."AI_Crypto_Bot_Trades" (
        id uuid PRIMARY KEY,
        ai_decision_id uuid,
        side text,
        execution_reason text NOT NULL DEFAULT 'AI_DECISION',
        CONSTRAINT "AI_Crypto_Bot_Trades_execution_reason_valid"
          CHECK (execution_reason IN ('AI_DECISION', 'ATR_TRAILING_EXIT')),
        CONSTRAINT "AI_Crypto_Bot_Trades_trailing_exit_source_valid"
          CHECK (
            execution_reason <> 'ATR_TRAILING_EXIT'
            OR (side = 'SELL' AND ai_decision_id IS NULL)
          )
      );
    `);
    await database.query(
      "SELECT pg_catalog.set_config('cryptopulse.paper_database_user', $1, false)",
      ["paper_writer"]
    );
    const migration = await readFile(
      new URL("../migrations/phase-8.15-paper-execution-audit.sql", import.meta.url),
      "utf8"
    );
    await database.exec(migration);
    await database.query(
      "SELECT pg_catalog.set_config('cryptopulse.paper_database_user', $1, false)",
      ["paper_writer"]
    );
    const conflictKeyMigration = await readFile(
      new URL(
        "../migrations/phase-8.16-paper-execution-audit-conflict-key-select.sql",
        import.meta.url
      ),
      "utf8"
    );
    await database.exec(conflictKeyMigration);
    const entryAlignmentMigration = await readFile(
      new URL(
        "../migrations/phase-8.17-paper-entry-alignment-and-loss-stop.sql",
        import.meta.url
      ),
      "utf8"
    );
    await database.exec(entryAlignmentMigration);
    await database.exec(`
      ALTER TABLE public."AI_Crypto_Bot_Paper_Execution_Audit"
        ADD COLUMN analysis_run_id uuid,
        ADD COLUMN market_price numeric,
        ADD COLUMN market_snapshot_at timestamptz,
        ADD COLUMN market_bid numeric,
        ADD COLUMN market_ask numeric,
        ADD COLUMN strategy_version text NOT NULL DEFAULT '3.1.0-ema-1h';
    `);

    const grants = await database.query(`
      SELECT
        pg_catalog.has_table_privilege(
          'ai_crypto_bot_runtime_reader',
          'public."AI_Crypto_Bot_Paper_Execution_Audit"',
          'SELECT'
        ) AS reader_can_select,
        pg_catalog.has_table_privilege(
          'paper_writer',
          'public."AI_Crypto_Bot_Paper_Execution_Audit"',
          'INSERT'
        ) AS writer_can_insert,
        pg_catalog.has_table_privilege(
          'paper_writer',
          'public."AI_Crypto_Bot_Paper_Execution_Audit"',
          'SELECT'
        ) AS writer_can_select,
        pg_catalog.has_column_privilege(
          'paper_writer',
          'public."AI_Crypto_Bot_Paper_Execution_Audit"',
          'evaluation_run_id',
          'SELECT'
        ) AS writer_can_select_run_id,
        pg_catalog.has_column_privilege(
          'paper_writer',
          'public."AI_Crypto_Bot_Paper_Execution_Audit"',
          'portfolio_id',
          'SELECT'
        ) AS writer_can_select_portfolio_id,
        pg_catalog.has_column_privilege(
          'paper_writer',
          'public."AI_Crypto_Bot_Paper_Execution_Audit"',
          'decision_id',
          'SELECT'
        ) AS writer_can_select_decision_id,
        pg_catalog.has_table_privilege(
          'paper_writer',
          'public."AI_Crypto_Bot_Paper_Execution_Audit"',
          'DELETE'
        ) AS writer_can_delete
    `);
    assert.deepEqual(grants.rows[0], {
      reader_can_select: true,
      writer_can_insert: true,
      writer_can_select: false,
      writer_can_select_run_id: true,
      writer_can_select_portfolio_id: true,
      writer_can_select_decision_id: true,
      writer_can_delete: false
    });

    await database.query(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, ai_decision_id, side, execution_reason)
      VALUES (
        '00000000-0000-4000-8000-000000000110',
        NULL,
        'SELL',
        'MAX_POSITION_LOSS_EXIT'
      )
    `);
    await assert.rejects(database.query(`
      INSERT INTO public."AI_Crypto_Bot_Trades"
        (id, ai_decision_id, side, execution_reason)
      VALUES (
        '00000000-0000-4000-8000-000000000111',
        '00000000-0000-4000-8000-000000000112',
        'BUY',
        'MAX_POSITION_LOSS_EXIT'
      )
    `));
    for (const [runId, reasonCode] of [
      ["00000000-0000-4000-8000-000000000113", "TIMEFRAME_MISALIGNMENT"],
      ["00000000-0000-4000-8000-000000000116", "TIMEFRAME_ALIGNMENT_UNAVAILABLE"]
    ]) {
      await database.query(`
        INSERT INTO public."AI_Crypto_Bot_Paper_Execution_Audit" (
          evaluation_run_id, portfolio_id, decision_id, symbol, action,
          decision_at, evaluated_at, outcome, reason_code
        )
        VALUES ($1, '00000000-0000-4000-8000-000000000114',
          '00000000-0000-4000-8000-000000000115',
          'BTC-EUR', 'BUY', now(), now(), 'SKIPPED', $2)
      `, [runId, reasonCode]);
    }

    await database.exec(`
      SET ROLE paper_writer;
      BEGIN;
      INSERT INTO public."AI_Crypto_Bot_Paper_Execution_Audit"
        (evaluation_run_id, portfolio_id, decision_id, symbol, action, confidence,
         decision_at, evaluated_at, outcome, reason_code, trade_id)
      VALUES
        ('00000000-0000-4000-8000-000000000101',
         '00000000-0000-4000-8000-000000000102',
         '00000000-0000-4000-8000-000000000103',
         'BTC-EUR', 'BUY', 70, now(), now(), 'SKIPPED', 'LOW_CONFIDENCE', NULL)
      ON CONFLICT (evaluation_run_id, portfolio_id, decision_id) DO NOTHING;
      ROLLBACK;
      RESET ROLE;
    `);

    const repository = new PaperTradingRepository({
      connect: async () => ({
        query: database.query.bind(database),
        release() {}
      })
    });
    const attempt = {
      evaluationRunId: "00000000-0000-4000-8000-000000000101",
      portfolioId: "00000000-0000-4000-8000-000000000102",
      decisionId: "00000000-0000-4000-8000-000000000103",
      symbol: "BTC-EUR",
      action: "BUY",
      confidence: "90",
      decisionAt: new Date("2026-01-01T11:00:00.000Z"),
      evaluatedAt: new Date("2026-01-01T12:00:00.000Z"),
      outcome: "SKIPPED",
      reasonCode: "LOW_CONFIDENCE",
      strategyVersion: "3.4.0-deep-dip",
      tradeId: null
    };
    assert.equal(await repository.recordPaperExecutionAttempt(database, attempt), true);
    assert.equal(await repository.recordPaperExecutionAttempt(database, attempt), false);
    // A later evaluation run repeating the same skip for the same decision adds no new row.
    assert.equal(await repository.recordPaperExecutionAttempt(database, {
      ...attempt,
      evaluationRunId: "00000000-0000-4000-8000-000000000199",
      evaluatedAt: new Date("2026-01-01T12:15:00.000Z")
    }), false);
    // A different reason for the same decision is new information and is stored.
    assert.equal(await repository.recordPaperExecutionAttempt(database, {
      ...attempt,
      evaluationRunId: "00000000-0000-4000-8000-000000000198",
      reasonCode: "COOLDOWN_ACTIVE"
    }), true);
    const duplicateTradeId = "00000000-0000-4000-8000-000000000104";
    await database.query(
      'INSERT INTO public."AI_Crypto_Bot_Trades" (id) VALUES ($1::uuid)',
      [duplicateTradeId]
    );
    assert.equal(await repository.recordPaperExecutionAttempt(database, {
      ...attempt,
      evaluationRunId: "00000000-0000-4000-8000-000000000105",
      outcome: "DUPLICATE",
      reasonCode: "DUPLICATE_TRADE",
      tradeId: duplicateTradeId
    }), true);
    const rows = await database.query(`
      SELECT evaluation_run_id, decision_id, action, outcome, reason_code, trade_id
      FROM public."AI_Crypto_Bot_Paper_Execution_Audit"
      ORDER BY evaluation_run_id
    `);
    assert.deepEqual(rows.rows, [
      {
        evaluation_run_id: attempt.evaluationRunId,
        decision_id: attempt.decisionId,
        action: "BUY",
        outcome: "SKIPPED",
        reason_code: "LOW_CONFIDENCE",
        trade_id: null
      },
      {
        evaluation_run_id: "00000000-0000-4000-8000-000000000105",
        decision_id: attempt.decisionId,
        action: "BUY",
        outcome: "DUPLICATE",
        reason_code: "DUPLICATE_TRADE",
        trade_id: duplicateTradeId
      },
      {
        evaluation_run_id: "00000000-0000-4000-8000-000000000113",
        decision_id: "00000000-0000-4000-8000-000000000115",
        action: "BUY",
        outcome: "SKIPPED",
        reason_code: "TIMEFRAME_MISALIGNMENT",
        trade_id: null
      },
      {
        evaluation_run_id: "00000000-0000-4000-8000-000000000116",
        decision_id: "00000000-0000-4000-8000-000000000115",
        action: "BUY",
        outcome: "SKIPPED",
        reason_code: "TIMEFRAME_ALIGNMENT_UNAVAILABLE",
        trade_id: null
      },
      {
        evaluation_run_id: "00000000-0000-4000-8000-000000000198",
        decision_id: attempt.decisionId,
        action: "BUY",
        outcome: "SKIPPED",
        reason_code: "COOLDOWN_ACTIVE",
        trade_id: null
      },

    ]);
  } finally {
    await database.close();
  }
});

test("Phase 8.21 migration installs historical context tables, constraints, and scoped grants", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE ROLE dashboard_reader LOGIN;
      CREATE ROLE ingestion_writer LOGIN;
      CREATE ROLE ai_writer LOGIN;
      CREATE ROLE paper_writer LOGIN;
      CREATE TABLE public."AI_Crypto_Bot_Watched_Markets" (
        symbol text PRIMARY KEY
      );
      CREATE TABLE public."AI_Crypto_Bot_Market_Data" (
        symbol text PRIMARY KEY
      );
      CREATE TABLE public."AI_Crypto_Bot_AI_Decisions" (
        id uuid PRIMARY KEY
      );
      CREATE TABLE public."AI_Crypto_Bot_Paper_Execution_Audit" (
        id uuid PRIMARY KEY
      );
      CREATE TABLE public."AI_Crypto_Bot_Portfolios" (
        id uuid PRIMARY KEY
      );
      CREATE TABLE public."AI_Crypto_Bot_Positions" (
        id uuid PRIMARY KEY
      );
      CREATE TABLE public."AI_Crypto_Bot_Trades" (
        id uuid PRIMARY KEY
      );
    `);
    await database.query(`
      SELECT
        pg_catalog.set_config('cryptopulse.dashboard_database_user', $1, false),
        pg_catalog.set_config('cryptopulse.ingestion_database_user', $2, false),
        pg_catalog.set_config('cryptopulse.ai_database_user', $3, false),
        pg_catalog.set_config('cryptopulse.paper_database_user', $4, false)
    `, ["dashboard_reader", "ingestion_writer", "ai_writer", "paper_writer"]);
    const migration = await readFile(
      new URL("../migrations/phase-8.21-historical-analysis-context.sql", import.meta.url),
      "utf8"
    );
    await database.exec(migration);

    await database.exec(`
      INSERT INTO public."AI_Crypto_Bot_Watched_Markets" (symbol)
      VALUES ('BTC-EUR');
      INSERT INTO public."AI_Crypto_Bot_Portfolios" (id)
      VALUES ('00000000-0000-4000-8000-000000000001');
      INSERT INTO public."AI_Crypto_Bot_Positions" (id)
      VALUES ('00000000-0000-4000-8000-000000000002');
      INSERT INTO public."AI_Crypto_Bot_AI_Decisions" (id)
      VALUES ('00000000-0000-4000-8000-000000000003');
      INSERT INTO public."AI_Crypto_Bot_Analysis_Runs" (
        analysis_run_id, started_at, completed_at, status, strategy_hash,
        strategy_versions, market_universe, analyzed_markets,
        decisions_generated, decisions_stored
      )
      VALUES (
        '00000000-0000-4000-8000-000000000004',
        '2026-12-03T12:00:00Z', '2026-12-03T12:01:00Z', 'COMPLETED',
        repeat('a', 64), '[]'::jsonb, '["BTC-EUR"]'::jsonb, 1, 0, 0
      );
      INSERT INTO public."AI_Crypto_Bot_Analysis_Run_Decisions" (
        analysis_run_id, decision_id
      )
      VALUES (
        '00000000-0000-4000-8000-000000000004',
        '00000000-0000-4000-8000-000000000003'
      );
      INSERT INTO public."AI_Crypto_Bot_Candle_Gaps" (
        symbol, interval, gap_start_at, gap_end_at, observed_condition,
        detected_at, last_detected_at, retry_after_at
      )
      VALUES (
        'BTC-EUR', '1m', '2026-12-03T12:00:00Z', '2026-12-03T12:02:00Z',
        'CANDLE_OMITTED', '2026-12-03T12:03:00Z',
        '2026-12-03T12:03:00Z', '2026-12-03T12:18:00Z'
      );
      INSERT INTO public."AI_Crypto_Bot_Paper_Exit_Evaluations" (
        evaluation_run_id, analysis_run_id, portfolio_id, position_id, symbol,
        strategy_version, evaluated_at, outcome, reason_code, exit_assessment
      )
      VALUES (
        '00000000-0000-4000-8000-000000000005',
        '00000000-0000-4000-8000-000000000004',
        '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000002',
        'BTC-EUR', '3.1.0-ema-1h', '2026-12-03T12:01:00Z',
        'NO_ACTION', 'NO_EXIT_TRIGGER', '{}'::jsonb
      );
    `);

    const grants = await database.query(`
      SELECT
        pg_catalog.has_table_privilege(
          'dashboard_reader',
          'public."AI_Crypto_Bot_Analysis_Runs"',
          'SELECT'
        ) AS dashboard_can_read_runs,
        pg_catalog.has_table_privilege(
          'ingestion_writer',
          'public."AI_Crypto_Bot_Candle_Gaps"',
          'INSERT, UPDATE'
        ) AS ingestion_can_write_gaps,
        pg_catalog.has_table_privilege(
          'ai_writer',
          'public."AI_Crypto_Bot_Analysis_Runs"',
          'INSERT, UPDATE'
        ) AS ai_can_manage_runs,
        pg_catalog.has_table_privilege(
          'paper_writer',
          'public."AI_Crypto_Bot_Paper_Exit_Evaluations"',
          'INSERT'
        ) AS paper_can_insert_evaluations,
        pg_catalog.has_table_privilege(
          'paper_writer',
          'public."AI_Crypto_Bot_Paper_Exit_Evaluations"',
          'SELECT'
        ) AS paper_can_read_evaluations
    `);
    assert.deepEqual(grants.rows[0], {
      dashboard_can_read_runs: true,
      ingestion_can_write_gaps: true,
      ai_can_manage_runs: true,
      paper_can_insert_evaluations: true,
      paper_can_read_evaluations: false
    });

    await assert.rejects(database.query(`
      INSERT INTO public."AI_Crypto_Bot_Candle_Gaps" (
        symbol, interval, gap_start_at, gap_end_at, observed_condition,
        detected_at, last_detected_at, retry_after_at
      )
      VALUES (
        'BTC-EUR', '1m', '2026-12-03T12:00:00Z', '2026-12-03T12:00:00Z',
        'CANDLE_OMITTED', '2026-12-03T12:03:00Z',
        '2026-12-03T12:03:00Z', '2026-12-03T12:18:00Z'
      )
    `));
  } finally {
    await database.close();
  }
});

test("strategy switches: append-only rows, newest per strategy wins, no-op changes are not stored", async () => {
  const database = new PGlite();
  try {
    const migration = await readFile(
      new URL("../migrations/phase-8.31-strategy-switches.sql", import.meta.url),
      "utf8"
    );
    // Only the table and its index; the audit constraint and role grants need the full schema.
    await database.exec(migration.slice(
      migration.indexOf("CREATE TABLE"),
      migration.indexOf("-- The paper-trading audit")
    ));
    const pool = {
      connect: async () => ({ query: database.query.bind(database), release() {} })
    };
    const repository = new PaperTradingRepository(pool, { logger: { error() {}, warn() {}, info() {} } });

    assert.deepEqual([...await repository.readStrategySwitches()], []);
    assert.equal(await repository.setStrategySwitch({
      strategyKey: "deep-dip", enabled: true, reason: null, changedBy: "tester"
    }), false, "already enabled by default");
    assert.equal(await repository.setStrategySwitch({
      strategyKey: "deep-dip", enabled: false, reason: "loses money", changedBy: "tester"
    }), true);
    assert.equal(await repository.setStrategySwitch({
      strategyKey: "deep-dip", enabled: false, reason: null, changedBy: "tester"
    }), false, "already disabled");
    let rows = await repository.readStrategySwitches();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].strategy_key, "deep-dip");
    assert.equal(rows[0].enabled, false);
    assert.equal(rows[0].reason, "loses money");

    assert.equal(await repository.setStrategySwitch({
      strategyKey: "deep-dip", enabled: true, reason: null, changedBy: "tester"
    }), true);
    rows = await repository.readStrategySwitches();
    assert.equal(rows[0].enabled, true);
    const history = await database.query('SELECT count(*)::int AS n FROM public."AI_Crypto_Bot_Strategy_Switches"');
    assert.equal(history.rows[0].n, 2, "history is retained");
    await assert.rejects(database.query(
      `INSERT INTO public."AI_Crypto_Bot_Strategy_Switches" (strategy_key, enabled, changed_by) VALUES ('nope', true, 'x')`
    ));
  } finally {
    await database.close();
  }
});

test("strategy switches read as empty while the migration is not applied", async () => {
  const database = new PGlite();
  try {
    const repository = new PaperTradingRepository({
      connect: async () => ({ query: database.query.bind(database), release() {} })
    }, { logger: { error() {}, warn() {}, info() {} } });
    assert.deepEqual([...await repository.readStrategySwitches()], []);
  } finally {
    await database.close();
  }
});

test("AI Trader tables: runs and signals are stored together and read back; missing tables read as empty", async () => {
  const database = new PGlite();
  try {
    const migration = await readFile(new URL("../migrations/phase-8.32-ai-trader.sql", import.meta.url), "utf8");
    // The tables, indexes and checks only; the switch constraint and role grants need the full schema.
    await database.exec(migration.slice(migration.indexOf("CREATE TABLE"),
      migration.indexOf("-- The strategy switch (Settings page)")));
    await database.exec(await readFile(new URL("../migrations/phase-8.38-ai-trader-review-context.sql", import.meta.url), "utf8"));
    const pool = { connect: async () => ({ query: database.query.bind(database), release() {} }),
      query: database.query.bind(database) };
    const repository = new PaperTradingRepository(pool, { logger: { error() {}, warn() {}, info() {} } });
    const startedAt = new Date("2026-12-16T12:00:00Z");
    const runId = await repository.recordAiTraderRun({
      startedAt, finishedAt: new Date("2026-12-16T12:00:09Z"), provider: "anthropic", model: "m",
      status: "COMPLETED", trigger: "SCAN", inputTokens: 2000, outputTokens: 400, costUsd: 0.012,
      latencyMs: 9000, candidates: 20, marketView: "calm", actions: [{ type: "BUY", status: "ACCEPTED" }],
      errorCode: null, nextReviewMinutes: 60,
      reviewContext: { promptVersion: "test", shortlist: [{ symbol: "AAA-EUR", late: false }], push: { wanted: true, paused: false, active: true } }
    }, [
      { symbol: "AAA-EUR", kind: "ENTRY", referencePrice: 100, targetPct: 8, stopPct: 4, maxHoldHours: 48,
        confidence: 80, thesis: "t", validUntil: new Date("2026-12-16T12:45:00Z") },
      { symbol: "AAA-EUR", kind: "ADJUST", referencePrice: 101, targetPct: null, stopPct: -2, maxHoldHours: null,
        confidence: null, thesis: null, validUntil: null }
    ]);
    assert.ok(runId);
    const signals = await repository.readAiTraderSignals({ since: new Date("2026-12-01T00:00:00Z") });
    assert.deepEqual(signals.map(({ kind }) => kind), ["ENTRY", "ADJUST"]);
    const runs = await repository.readAiTraderRuns({ limit: 5 });
    assert.equal(runs[0].market_view, "calm");
    assert.equal(runs[0].next_review_minutes, 60);
    const stored = await database.query('SELECT review_context FROM public."AI_Crypto_Bot_AI_Trader_Runs"');
    assert.equal(stored.rows[0].review_context.shortlist[0].symbol, "AAA-EUR");
    assert.equal(stored.rows[0].review_context.push.active, true);
    await assert.rejects(database.query(`UPDATE public."AI_Crypto_Bot_AI_Trader_Runs" SET review_context = '[1]'::jsonb`));
    const usage = await repository.readAiTraderUsage({ since: new Date("2026-12-16T00:00:00Z") });
    assert.deepEqual([usage.calls, usage.inputTokens, usage.outputTokens], [1, 2000, 400]);
    assert.equal(await repository.readAiTraderSettings(), null);
    await repository.setAiTraderSettings({ maxCallsPerDay: 12, scanIntervalMinutes: 90, reviewIntervalMinutes: 60, changedBy: "tester" });
    await repository.setAiTraderSettings({ maxCallsPerDay: 8, scanIntervalMinutes: 90, reviewIntervalMinutes: 60, changedBy: "tester" });
    assert.equal((await repository.readAiTraderSettings()).max_calls_per_day, 8, "newest row wins");
    await assert.rejects(repository.setAiTraderSettings({ maxCallsPerDay: 500, scanIntervalMinutes: 90, reviewIntervalMinutes: 60, changedBy: "tester" }));
    const daily = await repository.readAiTraderDailyUsage({ since: new Date("2026-12-10T00:00:00Z") });
    assert.deepEqual(daily, [{ day: "2026-12-16", calls: 1, tokens: 2400, costUsd: 0.012 }]);
    // An entry must be complete, and a stop above the allowed range is refused.
    await assert.rejects(database.query(
      `INSERT INTO public."AI_Crypto_Bot_AI_Trader_Signals" (run_id, symbol, kind) VALUES (${runId}, 'AAA-EUR', 'ENTRY')`));
    await assert.rejects(database.query(
      `INSERT INTO public."AI_Crypto_Bot_AI_Trader_Signals" (run_id, symbol, kind, stop_pct) VALUES (${runId}, 'AAA-EUR', 'ADJUST', 50)`));
  } finally {
    await database.close();
  }
  const empty = new PGlite();
  try {
    const repository = new PaperTradingRepository({
      connect: async () => ({ query: empty.query.bind(empty), release() {} }),
      query: empty.query.bind(empty)
    }, { logger: { error() {}, warn() {}, info() {} } });
    assert.deepEqual([...await repository.readAiTraderSignals({ since: new Date() })], []);
    assert.equal((await repository.readAiTraderUsage({ since: new Date() })).calls, 0);
  } finally {
    await empty.close();
  }
});

test("live trading preparation: mode switch, funding, order log and open-position guards (Phase 8.35 SQL)", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TABLE public."AI_Crypto_Bot_Profiles" (id uuid PRIMARY KEY, email text);
      CREATE TABLE public."AI_Crypto_Bot_Portfolios" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
        starting_balance numeric NOT NULL, available_balance numeric NOT NULL DEFAULT 0,
        portfolio_value numeric NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
      CREATE TABLE public."AI_Crypto_Bot_Positions" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), portfolio_id uuid NOT NULL, status text NOT NULL DEFAULT 'OPEN');
      CREATE TABLE public."AI_Crypto_Bot_Trades" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), portfolio_id uuid NOT NULL);
      CREATE TABLE public."AI_Crypto_Bot_Portfolio_Snapshots" (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), portfolio_id uuid NOT NULL, portfolio_value numeric,
        available_balance numeric, open_positions integer, captured_at timestamptz DEFAULT now());
    `);
    const migration = await readFile(
      new URL("../migrations/phase-8.35-live-trading-preparation.sql", import.meta.url), "utf8");
    await database.exec(migration.slice(
      migration.indexOf('CREATE TABLE public."AI_Crypto_Bot_Trading_Mode"'),
      migration.indexOf("-- The audit may now record")
    ));
    const pool = {
      connect: async () => ({ query: database.query.bind(database), release() {} }),
      query: database.query.bind(database)
    };
    const repository = new PaperTradingRepository(pool, { logger: { error() {}, warn() {}, info() {} } });
    const orderId = "11111111-1111-4111-8111-111111111111";

    assert.equal(await repository.readTradingMode(), null, "no row means PAPER");
    const empty = await repository.readLiveSummary();
    assert.equal(empty.startingBalance, 0);
    assert.equal(empty.openPositions, 0);

    // Unfunded live portfolio needs a capital amount.
    await assert.rejects(repository.switchTradingMode({ mode: "LIVE", capitalEur: null, changedBy: "t" }),
      { code: "LIVE_CAPITAL_REQUIRED" });
    const started = await repository.switchTradingMode({ mode: "LIVE", capitalEur: 120.5, changedBy: "tester" });
    assert.deepEqual({ ...started }, { mode: "LIVE", funded: true });
    assert.equal((await repository.readTradingMode()).mode, "LIVE");
    const funded = await repository.readLiveSummary();
    assert.equal(funded.startingBalance, 120.5);
    assert.equal(funded.availableBalance, 120.5);
    const snapshots = await database.query('SELECT portfolio_value::float AS v FROM public."AI_Crypto_Bot_Portfolio_Snapshots"');
    assert.equal(snapshots.rows[0].v, 120.5);

    // Resuming a funded portfolio does not touch the balance.
    await repository.switchTradingMode({ mode: "PAPER", changedBy: "tester" });
    assert.equal((await repository.readTradingMode()).mode, "PAPER");
    assert.equal((await repository.switchTradingMode({ mode: "LIVE", capitalEur: 999, changedBy: "t" })).funded, false);
    assert.equal((await repository.readLiveSummary()).startingBalance, 120.5);

    // An order that is not reconciled blocks starting and is listed per symbol.
    await repository.beginLiveOrder({
      portfolioId: funded.portfolioId, clientOrderId: orderId, symbol: "BTC-EUR", side: "BUY",
      requestedQuoteEur: 25, requestedAmount: null });
    assert.equal(await repository.countUnresolvedLiveOrders(), 1, "SUBMITTING counts as unresolved");
    await assert.rejects(repository.switchTradingMode({ mode: "LIVE", capitalEur: 50, changedBy: "t" }),
      { code: "UNRESOLVED_LIVE_ORDERS" });
    await repository.updateLiveOrder(orderId, {
      status: "FILLED_UNBOOKED", exchangeOrderId: "22222222-2222-4222-8222-222222222222",
      filledAmount: 0.001, filledQuote: 24.9, feeEur: 0.06, resolved: false });
    assert.equal(await repository.countUnresolvedLiveOrders(), 1);
    await database.query('BEGIN');
    assert.deepEqual(await repository.listUnresolvedLiveOrderSymbols({ query: database.query.bind(database) }), ["BTC-EUR"]);
    // Booking inside the trade transaction resolves it.
    await repository.markLiveOrderBooked({ query: database.query.bind(database) },
      orderId, "33333333-3333-4333-8333-333333333333");
    await database.query('COMMIT');
    assert.equal(await repository.countUnresolvedLiveOrders(), 0);

    // Open live positions: switching to paper needs an explicit acknowledgement; a reset is refused.
    await database.query(`INSERT INTO public."AI_Crypto_Bot_Positions" (portfolio_id) VALUES ($1)`, [funded.portfolioId]);
    await assert.rejects(repository.switchTradingMode({ mode: "PAPER", changedBy: "t" }), { code: "LIVE_POSITIONS_OPEN" });
    await assert.rejects(repository.switchTradingMode({ mode: "LIVE", capitalEur: 80, resetLivePortfolio: true, changedBy: "t" }),
      { code: "LIVE_POSITIONS_OPEN" });
    await repository.switchTradingMode({ mode: "PAPER", acknowledgeOpenPositions: true, changedBy: "t" });
    assert.equal((await repository.readTradingMode()).mode, "PAPER");

    // Reset takes the new amount once no position is open.
    await database.query(`UPDATE public."AI_Crypto_Bot_Positions" SET status = 'CLOSED'`);
    await repository.switchTradingMode({ mode: "LIVE", capitalEur: 80, resetLivePortfolio: true, changedBy: "t" });
    assert.equal((await repository.readLiveSummary()).startingBalance, 80);

    // The live profile cannot get a second portfolio, and the mode row is validated.
    await assert.rejects(database.query(
      `INSERT INTO public."AI_Crypto_Bot_Portfolios" (user_id, starting_balance) VALUES ('00000000-0000-4000-8000-000000000101', 1)`));
    await assert.rejects(database.query(
      `INSERT INTO public."AI_Crypto_Bot_Trading_Mode" (mode, changed_by) VALUES ('BOTH', 'x')`));
  } finally {
    await database.close();
  }
});

test("the trading mode reads as PAPER while the Phase 8.35 migration is not applied", async () => {
  const database = new PGlite();
  try {
    const repository = new PaperTradingRepository({
      connect: async () => ({ query: database.query.bind(database), release() {} }),
      query: database.query.bind(database)
    }, { logger: { error() {}, warn() {}, info() {} } });
    assert.equal(await repository.readTradingMode(), null);
    assert.equal(await repository.countUnresolvedLiveOrders(), 0);
    assert.equal(await repository.readLiveSummary(), null);
  } finally {
    await database.close();
  }
});

test("emergency state: operator stop and resume are appended, the latest wins, repeats are not stored", async () => {
  const database = new PGlite();
  try {
    await database.exec(`CREATE TABLE public."AI_Crypto_Bot_Emergency_State" (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      status text NOT NULL CHECK (status IN ('NORMAL', 'PAUSED', 'EMERGENCY_STOP')),
      reason text,
      created_at timestamptz NOT NULL DEFAULT pg_catalog.now())`);
    const pool = {
      connect: async () => ({ query: database.query.bind(database), release() {} }),
      query: database.query.bind(database)
    };
    const repository = new PaperTradingRepository(pool, { logger: { error() {}, warn() {}, info() {} } });
    assert.equal(await repository.setEmergencyState({ status: "NORMAL", reason: null }), false, "NORMAL already");
    assert.equal(await repository.setEmergencyState({ status: "EMERGENCY_STOP", reason: "operator" }), true);
    assert.equal(await repository.setEmergencyState({ status: "EMERGENCY_STOP", reason: "operator" }), false);
    assert.equal(await repository.readEmergencyStatus(), "EMERGENCY_STOP");
    assert.equal(await repository.setEmergencyState({ status: "NORMAL", reason: "resume" }), true);
    assert.equal(await repository.readEmergencyStatus(), "NORMAL");
    await assert.rejects(repository.setEmergencyState({ status: "OFF", reason: null }));
    const history = await database.query('SELECT count(*)::int AS n FROM public."AI_Crypto_Bot_Emergency_State"');
    assert.equal(history.rows[0].n, 2);
  } finally {
    await database.close();
  }
});
