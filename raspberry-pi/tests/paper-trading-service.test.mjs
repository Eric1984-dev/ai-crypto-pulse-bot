import assert from "node:assert/strict";
import test from "node:test";
import {
  createPaperTradingDatabaseConfig,
  createPaperTradingService,
  PAPER_TRADING_RULES,
  createTradeIdempotencyKey,
  createPositionExitIdempotencyKey,
  createPositionPartialProfitIdempotencyKey
} from "../src/services/paper-trading-service.mjs";
import { PAPER_STRATEGIES } from "../src/services/paper-strategy-engine.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";

const NOW = new Date("2026-01-01T12:00:00.000Z");
const PORTFOLIO_ID = "00000000-0000-4000-8000-000000000001";
const DECISION_ID = "00000000-0000-4000-8000-000000000002";
const SYMBOL = "BTC-EUR";
const EMA_VERSION = PAPER_STRATEGIES[0].version;

function makeDecision(overrides = {}) {
  return {
    id: DECISION_ID,
    symbol: SYMBOL,
    decision: "BUY",
    confidence: "90",
    indicators: {},
    created_at: NOW,
    strategy_name: PAPER_STRATEGIES[0].name,
    strategy_version: EMA_VERSION,
    ...overrides
  };
}

function makeInventoryScalperDecision(overrides = {}) {
  return makeDecision({
    strategy_name: "CryptoPulse Inventory Scalper 5m",
    strategy_version: "3.2.0-inventory-scalper",
    indicators: { stopPrice: 99.8 },
    ...overrides
  });
}

function makeInventoryScalperPosition(symbol, index, overrides = {}) {
  return {
    id: `00000000-0000-4000-8000-${String(index + 300).padStart(12, "0")}`,
    symbol,
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    current_price: "100",
    unrealized_pnl: "0",
    high_water_price: "100",
    trailing_stop_price: null,
    target_price: "101.2",
    stop_price: "99.5",
    expiry_timestamp: new Date(NOW.getTime() + 30 * 60 * 1000),
    target_net_profit_pct: "0.5",
    strategy_version: "3.2.0-inventory-scalper",
    profit_partial_taken: false,
    created_at: NOW,
    last_exit_checked_at: NOW,
    ...overrides
  };
}

function makeRepository(overrides = {}) {
  const calls = [];
  const buyInputs = [];
  const auditAttempts = [];
  const exitEvaluations = [];
  let state = {
    startingBalance: "10000",
    availableBalance: "10000",
    portfolioValue: "10000",
    peakValue: "10000",
    dailyStartValue: "10000",
    openPositions: 0
  };
  let positions = [];
  const repository = {
    calls,
    buyInputs,
    auditAttempts,
    exitEvaluations,
    withTransaction: (operation) => operation({}),
    tryAcquireRunLock: async () => true,
    getAgentStatus: async () => ({ status: "ACTIVE" }),
    getSystemPortfolio: async () => ({
      status: "READY",
      portfolio: {
        id: PORTFOLIO_ID,
        starting_balance: "10000",
        available_balance: state.availableBalance,
        portfolio_value: state.portfolioValue
      }
    }),
    listLatestDecisions: async () => [{
      id: DECISION_ID,
      symbol: SYMBOL,
      decision: "BUY",
      confidence: "90",
      indicators: {},
      created_at: NOW,
      strategy_name: PAPER_STRATEGIES[0].name,
      strategy_version: EMA_VERSION
    }],
    recordPaperExecutionAttempt: async (_client, attempt) => {
      auditAttempts.push(attempt);
      return true;
    },
    recordPaperExitEvaluation: async (_client, evaluation) => {
      exitEvaluations.push(evaluation);
      return true;
    },
    listOpenPositions: async () => positions.map((position) => ({ ...position })),
    listPositionExitCandles: async () => [],
    updatePositionExitState: async (_client, exitState) => ({
      highWaterPrice: exitState.highWaterPrice,
      trailingStopPrice: exitState.trailingStopPrice,
      lastExitCheckedAt: exitState.lastExitCheckedAt
    }),
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "100",
      bid: "99.9",
      ask: "100.1",
      captured_at: NOW
    }],
    getLatestEmergencyStatus: async () => "NORMAL",
    refreshOpenPositionPrices: async () => {},
    refreshPortfolioState: async () => Object.freeze({ ...state }),
    listExistingTradeKeys: async () => new Map(),
    listCooldowns: async () => new Map(),
    listInventoryScalperDailyEntryCounts: async () => new Map(),
    quoteBuy: async () => ({
      amount: "1",
      execution_price: "100.1",
      entry_price: "100.35025",
      cash_required: "100.35025",
      affordable: true
    }),
    insertBuy: async (_client, buyInput) => {
      calls.push("buy");
      buyInputs.push(buyInput);
      const positionId = `00000000-0000-4000-8000-${String(20 + positions.length).padStart(12, "0")}`;
      const tradeState = {
        availableBalance: "9899.64975",
        portfolioValue: "9999.64975",
        openPositions: positions.length + 1
      };
      state = { ...state, ...tradeState };
      positions.push({
        id: positionId,
        symbol: buyInput.symbol,
        amount: buyInput.quote.amount,
        entry_price: buyInput.quote.execution_price,
        entry_cost_basis: buyInput.quote.cash_required,
        current_price: buyInput.marketPrice,
        unrealized_pnl: "0",
        high_water_price: buyInput.marketPrice,
        trailing_stop_price: null,
        strategy_version: buyInput.strategyVersion,
        target_price: buyInput.positionMetadata?.targetPrice ?? null,
        stop_price: buyInput.positionMetadata?.stopPrice ?? null,
        expiry_timestamp: buyInput.positionMetadata?.expiryTimestamp ?? null,
        target_net_profit_pct: buyInput.positionMetadata?.targetNetProfitPct ?? null,
        profit_partial_taken: false,
        created_at: NOW,
        last_exit_checked_at: NOW
      });
      return Object.freeze({
        ...tradeState,
        tradeId: "00000000-0000-4000-8000-000000000010",
        positionId
      });
    },
    getOpenPositionTotals: async () => ({
      amount: "2",
      entryCostBasis: "200"
    }),
    quoteSell: async () => ({
      amount: "2",
      execution_price: "99.9",
      net_proceeds: "199.5",
      realized_pnl: "-0.5"
    }),
    insertSell: async () => {
      calls.push("sell");
      const tradeState = {
        availableBalance: "10199.5",
        portfolioValue: "10199.5",
        openPositions: 0
      };
      state = { ...state, ...tradeState };
      return Object.freeze({
        ...tradeState,
        tradeId: "00000000-0000-4000-8000-000000000011"
      });
    },
    insertPartialSell: async (_client, partialInput) => {
      calls.push("partial-sell");
      return Object.freeze({
        availableBalance: "10050",
        portfolioValue: "10100",
        openPositions: positions.length,
        tradeId: "00000000-0000-4000-8000-000000000013",
        partialInput
      });
    },
    setEmergencyStop: async () => calls.push("emergency-stop"),
    updateStatusInTransaction: async (_client, { status }) => {
      calls.push(`status:${status}`);
      return status;
    },
    readAgentStatus: async () => ({ status: "IDLE" }),
    updateAgentStatus: async ({ status }) => status
  };
  Object.assign(repository, overrides);
  if (overrides.listLatestDecisions) {
    const listLatestDecisions = repository.listLatestDecisions;
    repository.listLatestDecisions = async (...args) => (await listLatestDecisions(...args))
      .map((decision) => ({
        strategy_name: PAPER_STRATEGIES[0].name,
        strategy_version: EMA_VERSION,
        indicators: {},
        ...decision
      }));
  }
  if (overrides.listOpenPositions) {
    const listOpenPositions = repository.listOpenPositions;
    repository.listOpenPositions = async (...args) => (await listOpenPositions(...args))
      .map((position) => ({
        strategy_version: EMA_VERSION,
        profit_partial_taken: false,
        last_exit_checked_at: new Date(NOW.getTime() - 5 * 60 * 1000),
        created_at: new Date(NOW.getTime() - 60 * 60 * 1000),
        ...position
      }));
  }
  return repository;
}

function makeService(repository, logs = [], tradeNotifier = null) {
  return createPaperTradingService({
    repository,
    tradeNotifier,
    now: () => NOW,
    logger: {
      error: (message) => logs.push(JSON.parse(message)),
      warn: (message) => logs.push(JSON.parse(message)),
      info: (message) => logs.push(JSON.parse(message))
    }
  });
}

test("mean-reversion BUY decisions are rejected because its portfolio reserve is zero", async () => {
  assert.equal(PAPER_TRADING_RULES.meanRevPortfolioReserve, 0);
  const portfolioState = {
    startingBalance: "2000",
    availableBalance: "2000",
    portfolioValue: "2000",
    peakValue: "2000",
    dailyStartValue: "2000",
    openPositions: 0
  };
  const repository = makeRepository({
    listLatestDecisions: async () => [makeDecision({
      strategy_name: PAPER_STRATEGIES[3].name,
      strategy_version: PAPER_STRATEGIES[3].version
    })],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "100",
      volume: "6000",
      bid: "99.95",
      ask: "100.05",
      captured_at: new Date(NOW.getTime() - 5 * 1000)
    }],
    refreshPortfolioState: async () => portfolioState
  });

  const result = await makeService(repository).run();

  assert.equal(result.tradesExecuted, 0);
  assert.equal(repository.auditAttempts[0].outcome, "SKIPPED");
  assert.equal(repository.auditAttempts[0].reasonCode, "MEANREV_BUDGET_EXHAUSTED");
  assert.deepEqual(repository.calls, []);
});

test("mean-reversion skips execution when its market quote is older than fifteen seconds", async () => {
  const repository = makeRepository({
    listLatestDecisions: async () => [makeDecision({
      strategy_name: PAPER_STRATEGIES[3].name,
      strategy_version: PAPER_STRATEGIES[3].version
    })],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "100",
      volume: "6000",
      bid: "99.95",
      ask: "100.05",
      captured_at: new Date(NOW.getTime() - 15_001)
    }]
  });

  const result = await makeService(repository).run();

  assert.equal(result.tradesExecuted, 0);
  assert.equal(repository.auditAttempts[0].outcome, "SKIPPED");
  assert.equal(repository.auditAttempts[0].reasonCode, "STALE_MARKET_DATA");
  assert.deepEqual(repository.calls, []);
});

test("regular strategies can use the full balance now that the mean-reversion reserve is zero", async () => {
  let quoteInput;
  const portfolioState = {
    startingBalance: "2000",
    availableBalance: "2000",
    portfolioValue: "2000",
    peakValue: "2000",
    dailyStartValue: "2000",
    openPositions: 0
  };
  const repository = makeRepository({
    refreshPortfolioState: async () => portfolioState,
    quoteBuy: async (_client, input) => {
      quoteInput = input;
      return {
        amount: "1",
        execution_price: "100.1",
        entry_price: "100.35025",
        cash_required: "100.35025",
        affordable: true
      };
    }
  });

  const result = await makeService(repository).run();

  assert.equal(result.tradesExecuted, 1);
  assert.equal(quoteInput.availableBalance, "2000.000000000000");
  assert.equal(quoteInput.maxNotional, "200.000000000000");
  assert.equal(quoteInput.feeRate, 0.0025);
});

test("mean-reversion rechecks live turnover and spread before paper execution", async () => {
  const portfolioState = {
    startingBalance: "2000",
    availableBalance: "2000",
    portfolioValue: "2000",
    peakValue: "2000",
    dailyStartValue: "2000",
    openPositions: 0
  };
  const repository = makeRepository({
    listLatestDecisions: async () => [makeDecision({
      strategy_name: PAPER_STRATEGIES[3].name,
      strategy_version: PAPER_STRATEGIES[3].version
    })],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "100",
      volume: "5000",
      bid: "99.95",
      ask: "100.05",
      captured_at: NOW
    }],
    refreshPortfolioState: async () => portfolioState
  });

  const result = await makeService(repository).run();

  assert.equal(result.tradesExecuted, 0);
  assert.equal(repository.auditAttempts[0].reasonCode, "MEANREV_MARKET_FILTER");
});

test("mean-reversion cannot open a third position", async () => {
  const portfolioState = {
    startingBalance: "2000",
    availableBalance: "1100",
    portfolioValue: "2000",
    peakValue: "2000",
    dailyStartValue: "2000",
    openPositions: 2
  };
  const openPositions = ["ETH-EUR", "XRP-EUR"].map((symbol, index) => ({
    id: `00000000-0000-4000-8000-00000000000${index + 3}`,
    symbol,
    amount: "4.48",
    entry_price: "100.25",
    current_price: "100",
    unrealized_pnl: "-1",
    high_water_price: "100",
    trailing_stop_price: null,
    strategy_version: PAPER_STRATEGIES[3].version,
    profit_partial_taken: false,
    last_exit_checked_at: new Date(NOW.getTime() - 5 * 60 * 1000),
    created_at: new Date(NOW.getTime() - 60 * 60 * 1000)
  }));
  const repository = makeRepository({
    listLatestDecisions: async () => [makeDecision({
      strategy_name: PAPER_STRATEGIES[3].name,
      strategy_version: PAPER_STRATEGIES[3].version
    })],
    listOpenPositions: async () => openPositions,
    listMarketData: async () => ["BTC-EUR", "ETH-EUR", "XRP-EUR"].map((symbol) => ({
      symbol,
      price: "100",
      volume: "6000",
      bid: "99.95",
      ask: "100.05",
      captured_at: NOW
    })),
    refreshPortfolioState: async () => portfolioState
  });

  const result = await makeService(repository).run();

  assert.equal(result.tradesExecuted, 0);
  assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_POSITION_LIMIT");
});

test("exit-only paper pass evaluates open positions without loading decisions or opening positions", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "2",
    entry_price: "100",
    entry_cost_basis: "200",
    current_price: "100",
    unrealized_pnl: "0",
    high_water_price: "100",
    trailing_stop_price: null,
    strategy_version: EMA_VERSION,
    profit_partial_taken: false,
    last_exit_checked_at: new Date(NOW.getTime() - 60_000),
    created_at: new Date(NOW.getTime() - 60 * 60 * 1000)
  };
  const repository = makeRepository({
    listLatestDecisions: async () => {
      throw new Error("exit-only pass must not load AI decisions");
    },
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "100",
      captured_at: NOW
    }],
    quoteBuy: async () => {
      throw new Error("exit-only pass must never quote a buy");
    }
  });

  const result = await makeService(repository).run({ exitOnly: true });

  assert.equal(result.status, "COMPLETED");
  assert.equal(result.decisionsProcessed, 0);
  assert.equal(result.tradesExecuted, 0);
  assert.deepEqual(result.openPositions.map(({ symbol }) => symbol), [SYMBOL]);
  assert.equal(repository.exitEvaluations.length, 1);
  assert.deepEqual(repository.calls, []);
});

test("exit-only paper pass accepts 1h candles for Inventory Scalper regime checks", async () => {
  const position = makeInventoryScalperPosition(SYMBOL, 0);
  const repository = makeRepository({
    listLatestDecisions: async () => {
      throw new Error("exit-only pass must not load AI decisions");
    },
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "100",
      captured_at: NOW
    }],
    listPositionExitCandles: async () => [{
      symbol: SYMBOL,
      interval: "1h",
      open: "100",
      high: "101",
      low: "99",
      close: "100",
      timestamp: new Date(NOW.getTime() - 60 * 60 * 1000)
    }]
  });

  const result = await makeService(repository).run({ exitOnly: true });

  assert.equal(result.status, "COMPLETED");
  assert.equal(result.automaticExits, 0);
  assert.deepEqual(result.openPositions.map(({ symbol }) => symbol), [SYMBOL]);
});

test("position-symbol lookup reports only open system-portfolio markets", async () => {
  const repository = makeRepository({
    listOpenPositions: async () => [
      { symbol: "ETH-EUR" },
      { symbol: "BTC-EUR" },
      { symbol: "ETH-EUR" }
    ]
  });

  assert.deepEqual(await makeService(repository).listOpenPositionSymbols(), {
    status: "READY",
    symbols: ["BTC-EUR", "ETH-EUR"]
  });
});

function makeExitCandles() {
  const intervalMs = CANDLE_INTERVAL_MS["4h"];
  const latestStart = Math.floor(NOW.getTime() / intervalMs) * intervalMs - intervalMs;
  return Array.from({ length: 15 }, (_, index) => ({
    symbol: SYMBOL,
    interval: "4h",
    open: "100",
    high: "101",
    low: "99",
    close: "100",
    timestamp: new Date(latestStart - (14 - index) * intervalMs)
  }));
}

test("paper trading config requires a distinct writer identity", () => {
  const config = {
    database: { user: "api_reader", password: "api-password" },
    aiAnalysis: { databaseUser: "ai_writer" },
    paperTrading: {
      databaseUser: "paper_writer",
      databasePassword: "paper-password"
    }
  };
  assert.equal(
    createPaperTradingDatabaseConfig(config, {
      INGESTION_DATABASE_USER: "ingestion_writer"
    }).database.user,
    "paper_writer"
  );
  assert.throws(() => createPaperTradingDatabaseConfig({
    ...config,
    paperTrading: { ...config.paperTrading, databaseUser: "ai_writer" }
  }), { code: "PAPER_TRADING_CONFIGURATION_INVALID" });
});

test("BUY decisions at confidence 70 execute without a timeframe-alignment gate", async () => {
  const analysisRunId = "00000000-0000-4000-8000-000000000099";
  const repository = makeRepository();
  repository.listLatestDecisions = async () => [{
    id: DECISION_ID,
    symbol: SYMBOL,
    decision: "BUY",
    confidence: "70",
    indicators: { directionalAlignment: false },
    created_at: NOW,
    strategy_name: PAPER_STRATEGIES[0].name,
    strategy_version: EMA_VERSION,
    analysis_run_id: analysisRunId,
    market_price: "100",
    market_snapshot_at: NOW,
    market_bid: "99.9",
    market_ask: "100.1"
  }];
  const service = makeService(repository);

  const result = await service.run({ analysisRunId });

  assert.equal(result.status, "COMPLETED");
  assert.equal(result.tradesExecuted, 1);
  assert.equal(repository.auditAttempts.length, 1);
  assert.equal(repository.auditAttempts[0].outcome, "EXECUTED");
  assert.equal(repository.auditAttempts[0].reasonCode, "TRADE_EXECUTED");
  assert.equal(repository.auditAttempts[0].tradeId, "00000000-0000-4000-8000-000000000010");
  assert.equal(repository.auditAttempts[0].analysisRunId, analysisRunId);
  assert.equal(repository.auditAttempts[0].marketPrice, "100");
  assert.equal(repository.auditAttempts[0].marketSnapshotAt, NOW);
  assert.equal(repository.auditAttempts[0].marketBid, "99.9");
  assert.equal(repository.auditAttempts[0].marketAsk, "100.1");
  assert.match(repository.auditAttempts[0].evaluationRunId, /^[0-9a-f-]{36}$/i);
  assert.deepEqual(repository.calls, ["buy"]);
});

test("executed BUY notifications are sent after the paper-trading transaction commits", async () => {
  const events = [];
  const repository = makeRepository({
    withTransaction: async (operation) => {
      const result = await operation({});
      events.push("committed");
      return result;
    }
  });
  const service = makeService(repository, [], async (trade) => {
    events.push({ type: "notification", trade });
  });

  const result = await service.run();

  assert.equal(result.tradesExecuted, 1);
  assert.deepEqual(events, [
    "committed",
    {
      type: "notification",
      trade: {
        tradeId: "00000000-0000-4000-8000-000000000010",
        side: "BUY",
        symbol: SYMBOL,
        strategyVersion: EMA_VERSION,
        executionPrice: "100.1",
        quantity: "1",
        executionReason: "AI_DECISION"
      }
    }
  ]);
});

test("notification delivery failure does not roll back or fail an executed paper trade", async () => {
  const logs = [];
  let committed = false;
  const repository = makeRepository({
    withTransaction: async (operation) => {
      const result = await operation({});
      committed = true;
      return result;
    }
  });
  const service = makeService(repository, logs, async () => {
    assert.equal(committed, true);
    throw Object.assign(new Error("provider unavailable"), {
      code: "ONESIGNAL_REQUEST_FAILED"
    });
  });

  const result = await service.run();

  assert.equal(result.status, "COMPLETED");
  assert.equal(result.tradesExecuted, 1);
  assert.ok(logs.some((entry) =>
    entry.event === "paper_trade_notification_failed"
      && entry.code === "ONESIGNAL_REQUEST_FAILED"));
});

test("skipped BUY decisions do not send trade notifications", async () => {
  const repository = makeRepository({
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "100",
      captured_at: new Date(NOW.getTime() - 60 * 60 * 1000)
    }]
  });
  let notifications = 0;
  const service = makeService(repository, [], async () => {
    notifications += 1;
  });

  const result = await service.run();

  assert.equal(result.tradesExecuted, 0);
  assert.equal(notifications, 0);
});

test("non-directional decisions do not create execution-audit records", async () => {
  for (const decision of ["HOLD", "WAIT"]) {
    const repository = makeRepository({
      listLatestDecisions: async () => [{
        id: DECISION_ID,
        symbol: SYMBOL,
        decision,
        confidence: "90",
        created_at: NOW
      }]
    });

    await makeService(repository).run();

    assert.equal(repository.auditAttempts.length, 0, decision);
  }
});

test("paper trading enforces the confidence floor and rejects invalid confidence", async (t) => {
  for (const confidence of ["0", "69.99"]) {
    await t.test(`confidence ${confidence} is below the floor`, async () => {
      const repository = makeRepository({
        listLatestDecisions: async () => [makeDecision({ confidence })]
      });

      const result = await makeService(repository).run();

      assert.equal(result.tradesExecuted, 0);
      assert.equal(result.skipped, 1);
      assert.equal(repository.auditAttempts[0]?.outcome, "SKIPPED");
      assert.equal(repository.auditAttempts[0]?.reasonCode, "LOW_CONFIDENCE");
      assert.deepEqual(repository.calls, []);
    });
  }

  for (const confidence of ["not-a-number", "100.01", "-0.01", null]) {
    await t.test(`confidence ${confidence} is invalid`, async () => {
      const repository = makeRepository({
        listLatestDecisions: async () => [makeDecision({ confidence })]
      });

      const result = await makeService(repository).run();

      assert.equal(result.tradesExecuted, 0);
      assert.equal(result.skipped, 1);
      assert.equal(repository.auditAttempts[0]?.outcome, "SKIPPED");
      assert.equal(repository.auditAttempts[0]?.reasonCode, "LOW_CONFIDENCE");
      assert.deepEqual(repository.calls, []);
    });
  }

  for (const confidence of ["70", "100"]) {
    const repository = makeRepository({
      listLatestDecisions: async () => [makeDecision({ confidence })]
    });

    const result = await makeService(repository).run();

    assert.equal(result.tradesExecuted, 1, `confidence ${confidence}`);
    assert.equal(
      repository.auditAttempts[0]?.reasonCode,
      "TRADE_EXECUTED",
      `confidence ${confidence} is attributed`
    );
  }
});

test("paper trading does not evaluate shadow-exit variants alongside its active policy", async () => {
  const repository = makeRepository();
  let shadowEvaluations = 0;
  repository.evaluateShadowExitScenarios = async () => {
    shadowEvaluations += 1;
    return {
      status: "COMPLETED",
      positionsEvaluated: 0,
      scenariosCreated: 0,
      scenariosUpdated: 0,
      scenariosTriggered: 0,
      positionsFinalized: 0,
      waitingForFreshData: 0
    };
  };

  const result = await makeService(repository).run();

  assert.equal(result.tradesExecuted, 1);
  assert.equal(shadowEvaluations, 0);
});

test("ATR ratchet closes one position after a pullback and records an automatic SELL", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "1",
    entry_price: "100.35025",
    entry_cost_basis: "100.35025",
    current_price: "110",
    unrealized_pnl: "9.64975",
    high_water_price: "110",
    trailing_stop_price: null
  };
  let sellInput;
  const repository = makeRepository({
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "104",
      captured_at: NOW
    }],
    listPositionExitCandles: async () => makeExitCandles(),
    insertSell: async (_client, input) => {
      sellInput = input;
      repository.calls.push("sell");
      return {
        availableBalance: "10100",
        portfolioValue: "10100",
        openPositions: 0,
        tradeId: "00000000-0000-4000-8000-000000000012"
      };
    }
  });
  const notifications = [];

  const result = await makeService(repository, [], async (trade) => {
    notifications.push(trade);
  }).run();

  assert.equal(result.automaticExits, 1);
  assert.equal(result.tradesExecuted, 1);
  assert.equal(sellInput.decisionId, null);
  assert.equal(sellInput.executionReason, "ATR_TRAILING_EXIT");
  assert.equal(repository.auditAttempts[0].action, "BUY");
  assert.equal(repository.auditAttempts[0].outcome, "SKIPPED");
  assert.equal(repository.auditAttempts[0].reasonCode, "COOLDOWN_ACTIVE");
  assert.equal(repository.auditAttempts[0].tradeId, null);
  assert.equal(sellInput.positionId, position.id);
  assert.equal(
    sellInput.idempotencyKey,
    createPositionExitIdempotencyKey(PORTFOLIO_ID, position.id)
  );
  assert.deepEqual(repository.calls, ["sell"]);
  assert.deepEqual(notifications, [{
    tradeId: "00000000-0000-4000-8000-000000000012",
    side: "SELL",
    symbol: SYMBOL,
    strategyVersion: EMA_VERSION,
    executionPrice: "99.9",
    quantity: "2",
    realizedPnl: "-0.5",
    executionReason: "ATR_TRAILING_EXIT"
  }]);
});

test("a one-time 50% partial profit take closes half and records an automatic SELL", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "1",
    entry_price: "100.35025",
    entry_cost_basis: "100.35025",
    current_price: "100.35025",
    unrealized_pnl: "0",
    high_water_price: "100.35025",
    trailing_stop_price: null,
    strategy_version: EMA_VERSION,
    profit_partial_taken: false
  };
  let sellInput;
  let quoteInput;
  const notifications = [];
  const repository = makeRepository({
    listLatestDecisions: async () => [],
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "102",
      captured_at: NOW
    }],
    quoteSell: async (_client, input) => {
      quoteInput = input;
      return {
        amount: input.amount,
        execution_price: "101.898",
        fee: "0.1273725",
        slippage: "0.051",
        net_proceeds: "50.82",
        realized_pnl: "0.644875"
      };
    },
    insertPartialSell: async (_client, input) => {
      sellInput = input;
      return {
        availableBalance: "10050",
        portfolioValue: "10100",
        openPositions: 1,
        tradeId: "00000000-0000-4000-8000-000000000014"
      };
    }
  });

  const result = await makeService(repository, [], async (trade) => {
    notifications.push(trade);
  }).run();

  assert.equal(result.partialProfitTakes, 1);
  assert.equal(result.automaticExits, 0);
  assert.equal(result.tradesExecuted, 1);
  assert.equal(quoteInput.amount, "0.500000000000");
  assert.equal(quoteInput.entryCostBasis, "50.175125000000");
  assert.equal(sellInput.remainingAmount, "0.500000000000");
  assert.equal(sellInput.idempotencyKey,
    createPositionPartialProfitIdempotencyKey(PORTFOLIO_ID, position.id));
  assert.deepEqual(result.openPositions, [{
    id: position.id,
    symbol: SYMBOL,
    strategyVersion: EMA_VERSION
  }]);
  assert.equal(notifications[0].executionReason, "PARTIAL_PROFIT_TAKE");
  assert.equal(notifications[0].quantity, "0.500000000000");
  assert.equal(notifications[0].realizedPnl, "0.644875");
});

test("a delayed partial-profit candle waits for fresh market data without advancing its cursor", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "1",
    entry_price: "100.35025",
    entry_cost_basis: "100.35025",
    current_price: "100.35025",
    unrealized_pnl: "0",
    high_water_price: "100.35025",
    trailing_stop_price: null,
    strategy_version: EMA_VERSION,
    profit_partial_taken: false,
    last_exit_checked_at: new Date(NOW.getTime() - 22 * 60 * 1000)
  };
  let exitStateUpdates = 0;
  let partialSells = 0;
  const repository = makeRepository({
    listLatestDecisions: async () => [],
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "102",
      captured_at: new Date(NOW.getTime() - 20 * 60 * 1000)
    }],
    listPositionExitCandles: async () => [{
      symbol: SYMBOL,
      interval: "1m",
      open: "100",
      high: "102",
      low: "99",
      close: "100",
      timestamp: new Date(NOW.getTime() - 21 * 60 * 1000)
    }],
    updatePositionExitState: async () => {
      exitStateUpdates += 1;
    },
    insertPartialSell: async () => {
      partialSells += 1;
    }
  });

  const result = await makeService(repository).run();

  assert.equal(result.partialProfitTakes, 0);
  assert.equal(exitStateUpdates, 0);
  assert.equal(partialSells, 0);
});

test("a delayed partial-profit trigger is not filled below its target", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "1",
    entry_price: "100.35025",
    entry_cost_basis: "100.35025",
    current_price: "100.35025",
    unrealized_pnl: "0",
    high_water_price: "100.35025",
    trailing_stop_price: null,
    strategy_version: EMA_VERSION,
    profit_partial_taken: false,
    last_exit_checked_at: new Date(NOW.getTime() - 22 * 60 * 1000)
  };
  let sellInput;
  let savedExitState;
  const repository = makeRepository({
    listLatestDecisions: async () => [],
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "101",
      captured_at: NOW
    }],
    listPositionExitCandles: async () => [{
      symbol: SYMBOL,
      interval: "1m",
      open: "100",
      high: "102",
      low: "99",
      close: "100",
      timestamp: new Date(NOW.getTime() - 21 * 60 * 1000)
    }],
    updatePositionExitState: async (_client, exitState) => {
      savedExitState = exitState;
      return exitState;
    },
    insertPartialSell: async (_client, input) => {
      sellInput = input;
      return {};
    }
  });

  const result = await makeService(repository).run();

  assert.equal(result.partialProfitTakes, 0);
  assert.equal(sellInput, undefined);
  assert.equal(savedExitState.lastExitCheckedAt,
    new Date(NOW.getTime() - 21 * 60 * 1000).toISOString());
});

test("a delayed Inventory Scalper target waits when the fresh mark is below target", async () => {
  const position = makeInventoryScalperPosition(SYMBOL, 0, {
    last_exit_checked_at: new Date(NOW.getTime() - 22 * 60 * 1000)
  });
  let sellInput;
  const logs = [];
  const repository = makeRepository({
    listLatestDecisions: async () => [],
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "101",
      captured_at: NOW
    }],
    listPositionExitCandles: async () => [{
      symbol: SYMBOL,
      interval: "1m",
      open: "100.9",
      high: "101.3",
      low: "100.8",
      close: "101.1",
      timestamp: new Date(NOW.getTime() - 21 * 60 * 1000)
    }],
    insertSell: async (_client, input) => {
      sellInput = input;
      return {};
    }
  });

  const result = await makeService(repository, logs).run();

  assert.equal(result.automaticExits, 0);
  assert.equal(sellInput, undefined);
  assert.equal(repository.exitEvaluations[0].outcome, "SKIPPED");
  assert.equal(repository.exitEvaluations[0].reasonCode, "FRESH_MARK_BELOW_TARGET");
  assert.equal(repository.exitEvaluations[0].exitPrice, "101");
  assert.equal(logs.some((entry) => entry.event === "paper_position_exit_skipped"
    && entry.reason === "FRESH_MARK_BELOW_TARGET"), true);
});

test("a delayed Inventory Scalper stop still exits at the fresh mark", async () => {
  const position = makeInventoryScalperPosition(SYMBOL, 0, {
    last_exit_checked_at: new Date(NOW.getTime() - 22 * 60 * 1000)
  });
  let sellInput;
  const repository = makeRepository({
    listLatestDecisions: async () => [],
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "99.3",
      captured_at: NOW
    }],
    listPositionExitCandles: async () => [{
      symbol: SYMBOL,
      interval: "1m",
      open: "99.8",
      high: "100.2",
      low: "99.4",
      close: "99.6",
      timestamp: new Date(NOW.getTime() - 21 * 60 * 1000)
    }],
    insertSell: async (_client, input) => {
      sellInput = input;
      return {
        availableBalance: "10000",
        portfolioValue: "10000",
        openPositions: 0,
        tradeId: "00000000-0000-4000-8000-000000000015"
      };
    }
  });

  const result = await makeService(repository).run();

  assert.equal(result.automaticExits, 1);
  assert.equal(sellInput.executionReason, "INVENTORY_SCALPER_HARD_STOP_EXIT");
  assert.equal(sellInput.marketPrice, "99.3");
});

test("a delayed one-minute stop uses the current fresh mark instead of its historical candle open", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "2",
    entry_price: "100.35025",
    entry_cost_basis: "200.7005",
    current_price: "110",
    unrealized_pnl: "19.2995",
    high_water_price: "110",
    trailing_stop_price: "105",
    strategy_version: EMA_VERSION,
    last_exit_checked_at: new Date(NOW.getTime() - 22 * 60 * 1000),
    created_at: new Date(NOW.getTime() - 60 * 60 * 1000)
  };
  const staleTriggerCandle = {
    symbol: SYMBOL,
    interval: "1m",
    open: "104",
    high: "104",
    low: "104",
    close: "104",
    timestamp: new Date(NOW.getTime() - 21 * 60 * 1000)
  };
  let sellInput;
  let quotedMarketPrice;
  const repository = makeRepository({
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "104.8",
      captured_at: NOW
    }],
    listPositionExitCandles: async () => [
      staleTriggerCandle,
      ...makeExitCandles()
    ],
    quoteSell: async (_client, input) => {
      quotedMarketPrice = input.marketPrice;
      return {
        amount: input.amount,
        execution_price: input.marketPrice,
        realized_pnl: "0"
      };
    },
    insertSell: async (_client, input) => {
      sellInput = input;
      return {
        availableBalance: "10100",
        portfolioValue: "10100",
        openPositions: 0,
        tradeId: "00000000-0000-4000-8000-000000000012"
      };
    }
  });

  const result = await makeService(repository).run();

  assert.equal(result.automaticExits, 1);
  assert.equal(quotedMarketPrice, "104.8");
  assert.equal(sellInput.marketPrice, "104.8");
  assert.equal(
    new Date(repository.exitEvaluations[0].triggerCandleAt).toISOString(),
    staleTriggerCandle.timestamp.toISOString()
  );
});

test("a delayed one-minute stop waits without advancing its cursor when market data is stale", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "2",
    entry_price: "100.35025",
    entry_cost_basis: "200.7005",
    current_price: "110",
    unrealized_pnl: "19.2995",
    high_water_price: "110",
    trailing_stop_price: "105",
    strategy_version: EMA_VERSION,
    last_exit_checked_at: new Date(NOW.getTime() - 22 * 60 * 1000),
    created_at: new Date(NOW.getTime() - 60 * 60 * 1000)
  };
  const staleTriggerCandle = {
    symbol: SYMBOL,
    interval: "1m",
    open: "104",
    high: "104",
    low: "104",
    close: "104",
    timestamp: new Date(NOW.getTime() - 21 * 60 * 1000)
  };
  let exitStateUpdates = 0;
  const repository = makeRepository({
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "104.8",
      captured_at: new Date(NOW.getTime() - 20 * 60 * 1000)
    }],
    listPositionExitCandles: async () => [
      staleTriggerCandle,
      ...makeExitCandles()
    ],
    updatePositionExitState: async () => {
      exitStateUpdates += 1;
    }
  });

  const result = await makeService(repository).run();

  assert.equal(result.automaticExits, 0);
  assert.equal(exitStateUpdates, 0);
  assert.equal(repository.calls.includes("sell"), false);
});

test("the five-percent net-loss stop closes a position without valid ATR candles", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "1",
    entry_price: "100.35025",
    entry_cost_basis: "100.35025",
    current_price: "100.35025",
    unrealized_pnl: "0",
    high_water_price: "100.35025",
    trailing_stop_price: null
  };
  let sellInput;
  const repository = makeRepository({
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "90",
      captured_at: NOW
    }],
    insertSell: async (_client, input) => {
      sellInput = input;
      return {
        availableBalance: "10090",
        portfolioValue: "10090",
        openPositions: 0,
        tradeId: "00000000-0000-4000-8000-000000000012"
      };
    }
  });

  const result = await makeService(repository).run();

  assert.equal(result.automaticExits, 1);
  assert.equal(sellInput.executionReason, "MAX_POSITION_LOSS_EXIT");
  assert.equal(sellInput.decisionId, null);
});

test("missing ATR history does not create a new exit, but an existing stop remains active", async (t) => {
  const basePosition = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    current_price: "110",
    unrealized_pnl: "10",
    high_water_price: "110",
    trailing_stop_price: null
  };

  await t.test("missing candles preserve the open position", async () => {
    const logs = [];
    const repository = makeRepository({
      listOpenPositions: async () => [basePosition],
      listMarketData: async () => [{
        symbol: SYMBOL,
        price: "106",
        captured_at: NOW
      }]
    });

    const result = await makeService(repository, logs).run();

    assert.equal(result.automaticExits, 0);
    assert.equal(repository.calls.includes("sell"), false);
    assert.ok(logs.some(({ event, reason }) =>
      event === "paper_position_exit_atr_data_quality"
        && reason === "INSUFFICIENT_4H_CANDLES"));
  });

  await t.test("a previously persisted stop triggers without fresh ATR", async () => {
    const repository = makeRepository({
      listOpenPositions: async () => [{
        ...basePosition,
        trailing_stop_price: "107"
      }],
      listMarketData: async () => [{
        symbol: SYMBOL,
        price: "106",
        captured_at: NOW
      }]
    });

    const result = await makeService(repository).run();

    assert.equal(result.automaticExits, 1);
    assert.deepEqual(repository.calls, ["sell"]);
  });
});

test("multiple decisions retain drawdown baselines after partial trade-state updates", async () => {
  const secondDecisionId = "00000000-0000-4000-8000-000000000004";
  const repository = makeRepository({
    listLatestDecisions: async () => [
      {
        id: DECISION_ID,
        symbol: "BTC-EUR",
        decision: "BUY",
        confidence: "90",
        indicators: { directionalAlignment: true },
        created_at: NOW
      },
      {
        id: secondDecisionId,
        symbol: "ETH-EUR",
        decision: "BUY",
        confidence: "90",
        indicators: { directionalAlignment: true },
        created_at: NOW
      }
    ],
    listMarketData: async () => [
      { symbol: "BTC-EUR", price: "100", captured_at: NOW },
      { symbol: "ETH-EUR", price: "100", captured_at: NOW }
    ]
  });

  const result = await makeService(repository).run();

  assert.equal(result.tradesExecuted, 2);
  assert.deepEqual(repository.calls, ["buy", "buy"]);
});

test("paper trading skips safely when the system profile has not been provisioned", async () => {
  const logs = [];
  const repository = makeRepository({
    getSystemPortfolio: async () => ({ status: "PROFILE_MISSING" }),
    listLatestDecisions: async () => {
      throw new Error("Unprovisioned paper trading must not process decisions.");
    }
  });

  const result = await makeService(repository, logs).run();

  assert.deepEqual(result, {
    status: "SKIPPED",
    reason: "SYSTEM_PROFILE_NOT_PROVISIONED"
  });
  assert.deepEqual(logs, [{
    event: "paper_trading_not_provisioned",
    code: "SYSTEM_PROFILE_NOT_PROVISIONED",
    component: "paper-trading-service"
  }]);
  assert.deepEqual(repository.calls, []);
  assert.equal(repository.auditAttempts.length, 0);
});

test("paper trading skips safely when the system portfolio is missing", async () => {
  const logs = [];
  const repository = makeRepository({
    getSystemPortfolio: async () => ({ status: "PORTFOLIO_MISSING" }),
    listLatestDecisions: async () => {
      throw new Error("A missing paper portfolio must not process decisions.");
    }
  });

  const result = await makeService(repository, logs).run();

  assert.deepEqual(result, {
    status: "SKIPPED",
    reason: "SYSTEM_PORTFOLIO_NOT_PROVISIONED"
  });
  assert.equal(logs[0].code, "SYSTEM_PORTFOLIO_NOT_PROVISIONED");
  assert.deepEqual(repository.calls, []);
});

test("SELL decisions close an existing virtual position without opening a short", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "2",
    entry_price: "100",
    entry_cost_basis: "200",
    current_price: "100",
    unrealized_pnl: "0",
    high_water_price: "100",
    trailing_stop_price: null
  };
  const repository = makeRepository({
    listLatestDecisions: async () => [{
      id: DECISION_ID,
      symbol: SYMBOL,
      decision: "SELL",
      confidence: "80",
      indicators: { directionalAlignment: false },
      created_at: NOW
    }],
    listOpenPositions: async () => [position]
  });
  const notifications = [];

  const result = await makeService(repository, [], async (trade) => {
    notifications.push(trade);
  }).run();

  assert.equal(result.tradesExecuted, 1);
  assert.deepEqual(repository.calls, ["sell"]);
  assert.equal(repository.auditAttempts[0].action, "SELL");
  assert.equal(repository.auditAttempts[0].tradeId, "00000000-0000-4000-8000-000000000011");
  assert.equal(notifications[0].realizedPnl, "-0.5");
});

test("SELL without an open position and BUY without funds retain directional outcomes", async (t) => {
  await t.test("SELL has no matching position", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [{
        id: DECISION_ID,
        symbol: SYMBOL,
        decision: "SELL",
        confidence: "80",
        created_at: NOW
      }]
    });

    await makeService(repository).run();

    assert.equal(repository.auditAttempts[0].outcome, "SKIPPED");
    assert.equal(repository.auditAttempts[0].reasonCode, "NO_OPEN_POSITION");
  });

  await t.test("BUY is not affordable", async () => {
    const repository = makeRepository({
      quoteBuy: async () => ({
        amount: "0",
        execution_price: "100.1",
        cash_required: "0",
        affordable: false
      })
    });

    await makeService(repository).run();

    assert.equal(repository.auditAttempts[0].outcome, "SKIPPED");
    assert.equal(repository.auditAttempts[0].reasonCode, "INSUFFICIENT_FUNDS");
  });
});

test("repeated decision evaluations retain separate run identities at the confidence floor", async () => {
  const repository = makeRepository({
    listLatestDecisions: async () => [{
      id: DECISION_ID,
      symbol: SYMBOL,
      decision: "BUY",
      confidence: "70",
      created_at: NOW
    }]
  });
  const service = makeService(repository);

  await service.run();
  await service.run();

  assert.equal(repository.auditAttempts.length, 2);
  assert.notEqual(
    repository.auditAttempts[0].evaluationRunId,
    repository.auditAttempts[1].evaluationRunId
  );
  assert.deepEqual(repository.auditAttempts.map(({ reasonCode }) => reasonCode), [
    "TRADE_EXECUTED",
    "POSITION_ALREADY_OPEN"
  ]);
});

test("stale and duplicate decisions are skipped without writing trades", async () => {
  const idempotencyKey = createTradeIdempotencyKey(PORTFOLIO_ID, DECISION_ID);
  const repository = makeRepository({
    listExistingTradeKeys: async () => new Map([[
      idempotencyKey,
      "00000000-0000-4000-8000-000000000012"
    ]])
  });

  const result = await makeService(repository).run();

  assert.equal(result.duplicates, 1);
  assert.equal(result.tradesExecuted, 0);
  assert.equal(repository.auditAttempts[0].outcome, "DUPLICATE");
  assert.equal(repository.auditAttempts[0].reasonCode, "DUPLICATE_TRADE");
  assert.equal(repository.auditAttempts[0].tradeId, "00000000-0000-4000-8000-000000000012");
  assert.deepEqual(repository.calls, []);
});

test("risk and freshness gates reject ineligible BUY decisions", async (t) => {
  const cases = [
    ["stale decision", "STALE_DECISION", {
      listLatestDecisions: async () => [{
        id: DECISION_ID,
        symbol: SYMBOL,
        decision: "BUY",
        confidence: "90",
        created_at: new Date(NOW.getTime() - 16 * 60 * 1000)
      }]
    }],
    ["stale market data", "STALE_MARKET_DATA", {
      listMarketData: async () => [{
        symbol: SYMBOL,
        price: "100",
        captured_at: new Date(NOW.getTime() - 16 * 60 * 1000)
      }]
    }],
    ["missing market data", "MISSING_MARKET_DATA", {
      listMarketData: async () => []
    }],
    ["cooldown", "COOLDOWN_ACTIVE", {
      listCooldowns: async () => new Map([
        [SYMBOL, new Date(NOW.getTime() - 60 * 1000)]
      ])
    }],
    ["loss cooldown within 24 hours", "COOLDOWN_ACTIVE", {
      listCooldowns: async () => ({
        all: new Map(),
        meanRev: new Map(),
        lossExit: new Map([[SYMBOL, new Date(NOW.getTime() - 23 * 60 * 60 * 1000)]])
      })
    }],
    ["emergency pause", "TRADING_PAUSED", {
      getLatestEmergencyStatus: async () => "PAUSED"
    }],
    ["agent stopped", "AGENT_STOPPED", {
      getAgentStatus: async () => ({ status: "STOPPED" })
    }],
    ["already open", "POSITION_ALREADY_OPEN", {
      listOpenPositions: async () => [{
        id: "00000000-0000-4000-8000-000000000003",
        symbol: SYMBOL,
        amount: "1",
        entry_price: "100",
        entry_cost_basis: "100",
        current_price: "100",
        unrealized_pnl: "0",
        high_water_price: "100",
        trailing_stop_price: null
      }]
    }],
    ["market held by another strategy", "MARKET_OCCUPIED_BY_OTHER_STRATEGY", {
      listOpenPositions: async () => [{
        id: "00000000-0000-4000-8000-000000000003",
        symbol: SYMBOL,
        amount: "1",
        entry_price: "100",
        entry_cost_basis: "100",
        current_price: "100",
        unrealized_pnl: "0",
        high_water_price: "100",
        trailing_stop_price: null,
        strategy_version: PAPER_STRATEGIES[1].version
      }]
    }],
    ["three-position strategy cap", "STRATEGY_POSITION_LIMIT", {
      listLatestDecisions: async () => [makeDecision({
        symbol: "ZZZ-EUR"
      })],
      listOpenPositions: async () => ["AAA-EUR", "BBB-EUR", "CCC-EUR"].map((symbol, index) => ({
        id: `00000000-0000-4000-8000-${String(index + 30).padStart(12, "0")}`,
        symbol,
        amount: "1",
        entry_price: "10",
        entry_cost_basis: "10",
        current_price: "10",
        unrealized_pnl: "0",
        high_water_price: "10",
        trailing_stop_price: null,
        strategy_version: "3.0.0-ema-4h"
      })),
      listMarketData: async (_client, symbols) =>
        symbols.map((symbol) => ({ symbol, price: "10", captured_at: NOW }))
    }],
    ["daily drawdown", "DAILY_DRAWDOWN_LIMIT", {
      refreshPortfolioState: async () => ({
        startingBalance: "10000",
        availableBalance: "9400",
        portfolioValue: "9400",
        peakValue: "10000",
        dailyStartValue: "10000",
        openPositions: 0
      })
    }],
    ["portfolio drawdown", "MAX_PORTFOLIO_DRAWDOWN", {
      refreshPortfolioState: async () => ({
        startingBalance: "10000",
        availableBalance: "8400",
        portfolioValue: "8400",
        peakValue: "10000",
        dailyStartValue: "8400",
        openPositions: 0
      })
    }]
  ];

  for (const [name, expectedReason, overrides] of cases) {
    await t.test(name, async () => {
      const repository = makeRepository(overrides);
      const result = await makeService(repository).run();
      assert.equal(result.tradesExecuted, 0);
      assert.deepEqual(repository.calls, []);
      assert.equal(repository.auditAttempts.length, 1);
      assert.equal(repository.auditAttempts[0].outcome, "SKIPPED");
      assert.equal(repository.auditAttempts[0].reasonCode, expectedReason);
    });
  }
});

test("Inventory Scalper enforces its position, exposure, and UTC-day entry caps", async (t) => {
  const cases = [
    ["five concurrent positions", "INVENTORY_SCALPER_POSITION_LIMIT", {
      listOpenPositions: async () => ["AAA-EUR", "BBB-EUR", "CCC-EUR", "DDD-EUR", "EEE-EUR"]
        .map((symbol, index) => makeInventoryScalperPosition(symbol, index)),
      listMarketData: async (_client, symbols) => symbols.map((symbol) => ({
        symbol,
        price: "100",
        bid: "99.99",
        ask: "100.01",
        captured_at: NOW
      }))
    }],
    ["portfolio exposure at thirty percent", "INVENTORY_SCALPER_EXPOSURE_LIMIT", {
      listOpenPositions: async () => [makeInventoryScalperPosition("ETH-EUR", 0, {
        amount: "30"
      })],
      listMarketData: async (_client, symbols) => symbols.map((symbol) => ({
        symbol,
        price: "100",
        bid: "99.99",
        ask: "100.01",
        captured_at: NOW
      }))
    }],
    ["six executed entries for the UTC day", "INVENTORY_SCALPER_DAILY_ENTRY_LIMIT", {
      listInventoryScalperDailyEntryCounts: async () => new Map([[SYMBOL, 6]]),
      listMarketData: async () => [{
        symbol: SYMBOL,
        price: "100",
        bid: "99.99",
        ask: "100.01",
        captured_at: NOW
      }]
    }]
  ];

  for (const [name, reasonCode, overrides] of cases) {
    await t.test(name, async () => {
      const repository = makeRepository({
        ...overrides,
        listLatestDecisions: async () => [makeInventoryScalperDecision()]
      });
      const result = await makeService(repository).run();
      assert.equal(result.tradesExecuted, 0);
      assert.deepEqual(repository.calls, []);
      assert.equal(repository.auditAttempts[0].reasonCode, reasonCode);
      assert.equal(repository.auditAttempts[0].strategyVersion, "3.2.0-inventory-scalper");
    });
  }
});

test("Inventory Scalper stores a full-cost net target, hard stop, and 30-minute expiry", async () => {
  let quoteInput;
  const repository = makeRepository({
    listLatestDecisions: async () => [makeInventoryScalperDecision()],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "100",
      bid: "99.99",
      ask: "100.01",
      captured_at: NOW
    }],
    quoteBuy: async (_client, input) => {
      quoteInput = input;
      return {
        amount: "1",
        execution_price: "100.1",
        entry_price: "100.35025",
        cash_required: "100.35025",
        affordable: true
      };
    }
  });

  const result = await makeService(repository).run();
  const position = result.openPositions[0];
  const metadata = repository.buyInputs[0].positionMetadata;
  assert.equal(result.tradesExecuted, 1);
  assert.equal(position.strategyVersion, "3.2.0-inventory-scalper");
  assert.ok(Number(quoteInput.maxNotional) <= 1000);
  assert.ok(Number(metadata.targetPrice) > 100.35025);
  assert.equal(metadata.stopPrice, "99.800000000000");
  assert.equal(metadata.targetNetProfitPct, "0.500000");
  assert.equal(
    new Date(metadata.expiryTimestamp).getTime() - NOW.getTime(),
    30 * 60 * 1000
  );
});

test("maximum open positions prevents a tenth virtual position across all strategies", async () => {
  const symbols = [
    "AAA-EUR", "BBB-EUR", "CCC-EUR", "DDD-EUR", "EEE-EUR",
    "FFF-EUR", "GGG-EUR", "HHH-EUR", "III-EUR"
  ];
  const repository = makeRepository({
    listLatestDecisions: async () => [{
      id: DECISION_ID,
      symbol: "ZZZ-EUR",
      decision: "BUY",
      confidence: "90",
      indicators: { directionalAlignment: true },
      created_at: NOW
    }],
    listOpenPositions: async () => symbols.map((symbol, index) => ({
      id: "00000000-0000-4000-8000-000000000003",
      symbol,
      amount: "1",
      entry_price: "10",
      entry_cost_basis: "10",
      current_price: "10",
      unrealized_pnl: "0",
      high_water_price: "10",
      trailing_stop_price: null,
      strategy_version: PAPER_STRATEGIES[Math.floor(index / 3)].version
    })),
    listMarketData: async (_client, marketSymbols) =>
      marketSymbols.map((symbol) => ({ symbol, price: "10", captured_at: NOW }))
  });

  const result = await makeService(repository).run();

  assert.equal(result.tradesExecuted, 0);
  assert.deepEqual(repository.calls, []);
  assert.equal(repository.auditAttempts[0].reasonCode, "MAX_OPEN_POSITIONS");
});

test("emergency drawdown persists the stop and prevents new BUY decisions", async () => {
  const repository = makeRepository({
    refreshPortfolioState: async () => ({
      startingBalance: "10000",
      availableBalance: "7900",
      portfolioValue: "7900",
      peakValue: "10000",
      dailyStartValue: "10000",
      openPositions: 0
    })
  });

  const result = await makeService(repository).run();

  assert.equal(result.tradesExecuted, 0);
  assert.ok(repository.calls.includes("emergency-stop"));
  assert.ok(repository.calls.includes("status:STOPPED"));
  assert.equal(repository.auditAttempts[0].reasonCode, "EMERGENCY_DRAWDOWN_STOP");
});

test("paper trading fails closed and reports a safe error when storage fails", async () => {
  const logs = [];
  const denied = Object.assign(new Error("private database detail"), {
    code: "42501",
    paperTradingContext: {
      table: "AI_Crypto_Bot_Trades",
      operation: "INSERT",
      requiredPrivilege: "INSERT"
    }
  });
  const repository = makeRepository({
    insertBuy: async () => {
      throw denied;
    }
  });
  const service = makeService(repository, logs);

  await assert.rejects(service.run(), {
    code: "42501",
    component: "paper-trading-service"
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].code, "42501");
  assert.equal(logs[0].table, "AI_Crypto_Bot_Trades");
  assert.equal(logs[0].operation, "INSERT");
  assert.equal(logs[0].sqlState, "42501");
  assert.equal(logs[0].requiredPrivilege, "INSERT");
  assert.equal("message" in logs[0], false);
});

test("paper trading surfaces audit-write failures instead of losing attribution", async () => {
  const denied = Object.assign(new Error("audit table is not writable"), {
    code: "42501",
    paperTradingContext: {
      table: "AI_Crypto_Bot_Paper_Execution_Audit",
      operation: "INSERT",
      requiredPrivilege: "INSERT"
    }
  });
  const repository = makeRepository({
    recordPaperExecutionAttempt: async () => {
      throw denied;
    }
  });

  await assert.rejects(makeService(repository).run(), {
    code: "42501",
    component: "paper-trading-service"
  });
});

test("a losing exit blocks a new BUY for 24 hours and then releases the market", async (t) => {
  const lossExitAgo = (hours) => async () => ({
    all: new Map([[SYMBOL, new Date(NOW.getTime() - 2 * 60 * 60 * 1000)]]),
    meanRev: new Map(),
    lossExit: new Map([[SYMBOL, new Date(NOW.getTime() - hours * 60 * 60 * 1000)]])
  });

  await t.test("23 hours after the loss", async () => {
    const repository = makeRepository({ listCooldowns: lossExitAgo(23) });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "COOLDOWN_ACTIVE");
  });

  await t.test("25 hours after the loss", async () => {
    const repository = makeRepository({ listCooldowns: lossExitAgo(25) });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("a repository without loss-exit data keeps the ordinary cooldown only", async () => {
    const repository = makeRepository({
      listCooldowns: async () => ({
        all: new Map([[SYMBOL, new Date(NOW.getTime() - 2 * 60 * 60 * 1000)]]),
        meanRev: new Map()
      })
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("invalid loss-exit state fails closed", async () => {
    const repository = makeRepository({
      listCooldowns: async () => ({ all: new Map(), meanRev: new Map(), lossExit: {} })
    });
    await assert.rejects(
      () => makeService(repository).run(),
      { code: "PAPER_TRADING_COOLDOWN_DATA_INVALID" }
    );
  });
});

test("Crash Rebound may hold five positions and skips only the 24-hour loss cooldown", async (t) => {
  const crashDecision = (symbol) => makeDecision({
    symbol,
    strategy_name: "CryptoPulse Crash Rebound 1h",
    strategy_version: "3.3.0-crash-rebound",
    indicators: { rank: 1 }
  });
  const crashPositions = (count) => ["AAA-EUR", "BBB-EUR", "CCC-EUR", "DDD-EUR", "EEE-EUR"]
    .slice(0, count)
    .map((symbol, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 60).padStart(12, "0")}`,
      symbol,
      amount: "1",
      entry_price: "10",
      entry_cost_basis: "10",
      current_price: "10",
      unrealized_pnl: "0",
      high_water_price: "10",
      trailing_stop_price: null,
      strategy_version: "3.3.0-crash-rebound"
    }));
  const allMarkets = async (_client, symbols) =>
    symbols.map((symbol) => ({ symbol, price: "10", captured_at: NOW }));

  await t.test("a fourth basket position is allowed", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [crashDecision("ZZZ-EUR")],
      listOpenPositions: async () => crashPositions(3),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("a sixth basket position is refused", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [crashDecision("ZZZ-EUR")],
      listOpenPositions: async () => crashPositions(5),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_POSITION_LIMIT");
  });

  await t.test("a recent losing exit does not block the rebound entry", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [crashDecision(SYMBOL)],
      listCooldowns: async () => ({
        all: new Map([[SYMBOL, new Date(NOW.getTime() - 2 * 60 * 60 * 1000)]]),
        meanRev: new Map(),
        lossExit: new Map([[SYMBOL, new Date(NOW.getTime() - 3 * 60 * 60 * 1000)]])
      })
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("the ordinary 60-minute cooldown still applies", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [crashDecision(SYMBOL)],
      listCooldowns: async () => ({
        all: new Map([[SYMBOL, new Date(NOW.getTime() - 10 * 60 * 1000)]]),
        meanRev: new Map(),
        lossExit: new Map()
      })
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "COOLDOWN_ACTIVE");
  });
});

test("Deep Dip may hold four positions and keeps the 24-hour loss cooldown", async (t) => {
  const dipDecision = (symbol) => makeDecision({
    symbol,
    strategy_name: "CryptoPulse Deep Dip 15m",
    strategy_version: "3.4.0-deep-dip",
    indicators: { rank: 1 }
  });
  const dipPositions = (count) => ["AAA-EUR", "BBB-EUR", "CCC-EUR", "DDD-EUR"]
    .slice(0, count)
    .map((symbol, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 80).padStart(12, "0")}`,
      symbol,
      amount: "1",
      entry_price: "10",
      entry_cost_basis: "10",
      current_price: "10",
      unrealized_pnl: "0",
      high_water_price: "10",
      trailing_stop_price: null,
      strategy_version: "3.4.0-deep-dip"
    }));
  const allMarkets = async (_client, symbols) =>
    symbols.map((symbol) => ({ symbol, price: "10", captured_at: NOW }));

  await t.test("a fourth Deep Dip position is allowed", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [dipDecision("ZZZ-EUR")],
      listOpenPositions: async () => dipPositions(3),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("a fifth Deep Dip position is refused", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [dipDecision("ZZZ-EUR")],
      listOpenPositions: async () => dipPositions(4),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_POSITION_LIMIT");
  });

  await t.test("a recent losing exit in the same market blocks a new entry for 24 hours", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [dipDecision(SYMBOL)],
      listCooldowns: async () => ({
        all: new Map([[SYMBOL, new Date(NOW.getTime() - 2 * 60 * 60 * 1000)]]),
        meanRev: new Map(),
        lossExit: new Map([[SYMBOL, new Date(NOW.getTime() - 3 * 60 * 60 * 1000)]])
      })
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "COOLDOWN_ACTIVE");
  });
});

test("Trend Pullback may hold five positions next to other strategies", async (t) => {
  // The signal candle is the hourly candle that closed at NOW (11:00-12:00 UTC).
  const pullbackDecision = (symbol, candleAt = "2026-01-01T11:00:00.000Z") => makeDecision({
    symbol,
    strategy_name: "CryptoPulse Trend Pullback 1h",
    strategy_version: "3.5.1-trend-pullback",
    indicators: { rank: 1, candleAt }
  });
  const pullbackPositions = (count) => ["AAA-EUR", "BBB-EUR", "CCC-EUR", "DDD-EUR", "EEE-EUR"]
    .slice(0, count)
    .map((symbol, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 90).padStart(12, "0")}`,
      symbol,
      amount: "1",
      entry_price: "10",
      entry_cost_basis: "10",
      current_price: "10",
      unrealized_pnl: "0",
      high_water_price: "10",
      trailing_stop_price: null,
      strategy_version: "3.5.1-trend-pullback"
    }));
  const allMarkets = async (_client, symbols) =>
    symbols.map((symbol) => ({ symbol, price: "10", captured_at: NOW }));

  await t.test("a fifth Trend Pullback position is allowed", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [pullbackDecision("ZZZ-EUR")],
      listOpenPositions: async () => pullbackPositions(4),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("a sixth Trend Pullback position is refused", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [pullbackDecision("ZZZ-EUR")],
      listOpenPositions: async () => pullbackPositions(5),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_POSITION_LIMIT");
  });

  await t.test("a BUY from an hourly candle that a newer candle superseded is stale", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [pullbackDecision("ZZZ-EUR", "2026-01-01T10:00:00.000Z")],
      listOpenPositions: async () => pullbackPositions(0),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STALE_DECISION");
  });

  await t.test("a BUY without its signal candle time is stale", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [pullbackDecision("ZZZ-EUR", null)],
      listOpenPositions: async () => pullbackPositions(0),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STALE_DECISION");
  });
});
