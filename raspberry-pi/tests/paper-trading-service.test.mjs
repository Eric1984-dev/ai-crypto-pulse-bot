import { DEFAULT_STRATEGY_LIMITS } from "../src/services/strategy-limits.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  createPaperTradingDatabaseConfig,
  createPaperTradingService,
  PAPER_TRADING_RULES,
  createTradeIdempotencyKey,
  createPositionExitIdempotencyKey
} from "../src/services/paper-trading-service.mjs";
import { PAPER_STRATEGIES } from "../src/services/paper-strategy-engine.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";

const NOW = new Date("2026-01-01T12:00:00.000Z");
const PORTFOLIO_ID = "00000000-0000-4000-8000-000000000001";
const DECISION_ID = "00000000-0000-4000-8000-000000000002";
const SYMBOL = "BTC-EUR";
// Deep Dip is the default test strategy: no extra entry rules and the regular cooldowns.
const DEFAULT_VERSION = "3.4.0-deep-dip";
const DEFAULT_STRATEGY = PAPER_STRATEGIES.find(({ version }) => version === DEFAULT_VERSION);

function makeDecision(overrides = {}) {
  return {
    id: DECISION_ID,
    symbol: SYMBOL,
    decision: "BUY",
    confidence: "90",
    indicators: {},
    created_at: NOW,
    strategy_name: DEFAULT_STRATEGY.name,
    strategy_version: DEFAULT_VERSION,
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
      strategy_name: DEFAULT_STRATEGY.name,
      strategy_version: DEFAULT_VERSION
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
        strategy_name: DEFAULT_STRATEGY.name,
        strategy_version: DEFAULT_VERSION,
        indicators: {},
        ...decision
      }));
  }
  if (overrides.listOpenPositions) {
    const listOpenPositions = repository.listOpenPositions;
    repository.listOpenPositions = async (...args) => (await listOpenPositions(...args))
      .map((position) => ({
        strategy_version: DEFAULT_VERSION,
        last_exit_checked_at: new Date(NOW.getTime() - 5 * 60 * 1000),
        created_at: new Date(NOW.getTime() - 60 * 60 * 1000),
        ...position
      }));
  }
  return repository;
}

// The slot limits are unlimited in production now (the usable capital is the only limit); these tests
// keep exercising the limit mechanism with the old counts.
const LEGACY_LIMITS = {
  limits: () => ({
    "crash-rebound": 5, "deep-dip": 8, "trend-pullback": 8, "squeeze-breakout": 8, "ai-trader": 10,
    "regular-total": 14, "portfolio-total": 32
  })
};

function makeService(repository, logs = [], tradeNotifier = null, strategyLimits = LEGACY_LIMITS, marketPhase = null) {
  return createPaperTradingService({
    marketPhase,
    repository,
    tradeNotifier,
    strategyLimits,
    now: () => NOW,
    logger: {
      error: (message) => logs.push(JSON.parse(message)),
      warn: (message) => logs.push(JSON.parse(message)),
      info: (message) => logs.push(JSON.parse(message))
    }
  });
}



test("a position is 150 euro and comes from the usable capital", async () => {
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
  assert.equal(quoteInput.maxNotional, "150.000000000000");
  assert.equal(quoteInput.feeRate, 0.0025);
});

test("realized profit is locked: only the starting capital is ever usable", async () => {
  let quoteInput;
  // Started with 1500, made 15: 1515 in cash, but only 1500 may be used.
  const repository = makeRepository({
    refreshPortfolioState: async () => ({
      startingBalance: "1500", availableBalance: "1515", portfolioValue: "1515",
      peakValue: "1515", dailyStartValue: "1500", openPositions: 0
    }),
    quoteBuy: async (_client, input) => {
      quoteInput = input;
      return { amount: "1", execution_price: "100", entry_price: "100", cash_required: "100", affordable: true };
    }
  });
  await makeService(repository).run();
  assert.equal(quoteInput.availableBalance, "1500.000000000000");
  // With 1440 invested only 60 of the capital is left, even though 75 euro of cash exists.
  const nearlyFull = makeRepository({
    refreshPortfolioState: async () => ({
      startingBalance: "1500", availableBalance: "75", portfolioValue: "1515",
      peakValue: "1515", dailyStartValue: "1500", openPositions: 1
    }),
    listOpenPositions: async () => [{
      id: "00000000-0000-4000-8000-0000000000c1", symbol: "HELD-EUR", amount: "144", entry_price: "10",
      entry_cost_basis: "1440", current_price: "10", unrealized_pnl: "0", high_water_price: "10",
      trailing_stop_price: null, strategy_version: "3.4.0-deep-dip"
    }],
    listMarketData: async (_client, symbols) => symbols.map((symbol) => ({ symbol, price: "10", captured_at: NOW })),
    quoteBuy: async (_client, input) => {
      quoteInput = input;
      return { amount: "1", execution_price: "10", entry_price: "10", cash_required: "10", affordable: true };
    }
  });
  await makeService(nearlyFull).run();
  assert.equal(quoteInput.availableBalance, "60.000000000000");
  // After losses the cash is the limit: 1400 cash, nothing invested -> 1400 usable.
  const afterLoss = makeRepository({
    refreshPortfolioState: async () => ({
      startingBalance: "1500", availableBalance: "20", portfolioValue: "1400",
      peakValue: "1500", dailyStartValue: "1500", openPositions: 0
    })
  });
  const result = await makeService(afterLoss).run();
  assert.equal(result.tradesExecuted, 0, "20 euro of capital is below the minimum position");
  assert.equal(afterLoss.auditAttempts[0].reasonCode, "REGULAR_STRATEGY_BUDGET_EXHAUSTED");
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
    strategy_version: DEFAULT_VERSION,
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
    strategy_name: DEFAULT_STRATEGY.name,
    strategy_version: DEFAULT_VERSION,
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
        mode: "PAPER",
        side: "BUY",
        symbol: SYMBOL,
        strategyVersion: DEFAULT_VERSION,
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

test("the hard stop closes one position and records an automatic SELL", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000003",
    symbol: SYMBOL,
    amount: "1",
    entry_price: "100.35025",
    entry_cost_basis: "100.35025",
    current_price: "100",
    unrealized_pnl: "-0.35025",
    high_water_price: "100",
    trailing_stop_price: null
  };
  let sellInput;
  const repository = makeRepository({
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "84",
      captured_at: NOW
    }],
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
  assert.equal(sellInput.executionReason, "MAX_POSITION_LOSS_EXIT");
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
    mode: "PAPER",
    side: "SELL",
    symbol: SYMBOL,
    strategyVersion: DEFAULT_VERSION,
    executionPrice: "99.9",
    quantity: "2",
    realizedPnl: "-0.5",
    executionReason: "MAX_POSITION_LOSS_EXIT"
  }]);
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
    trailing_stop_price: null,
    strategy_version: DEFAULT_VERSION,
    last_exit_checked_at: new Date(NOW.getTime() - 22 * 60 * 1000),
    created_at: new Date(NOW.getTime() - 60 * 60 * 1000)
  };
  const staleTriggerCandle = {
    symbol: SYMBOL,
    interval: "1m",
    open: "84",
    high: "84",
    low: "84",
    close: "84",
    timestamp: new Date(NOW.getTime() - 21 * 60 * 1000)
  };
  let sellInput;
  let quotedMarketPrice;
  const repository = makeRepository({
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "84.8",
      captured_at: NOW
    }],
    listPositionExitCandles: async () => [staleTriggerCandle],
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
  assert.equal(quotedMarketPrice, "84.8");
  assert.equal(sellInput.marketPrice, "84.8");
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
    trailing_stop_price: null,
    strategy_version: DEFAULT_VERSION,
    last_exit_checked_at: new Date(NOW.getTime() - 22 * 60 * 1000),
    created_at: new Date(NOW.getTime() - 60 * 60 * 1000)
  };
  const staleTriggerCandle = {
    symbol: SYMBOL,
    interval: "1m",
    open: "84",
    high: "84",
    low: "84",
    close: "84",
    timestamp: new Date(NOW.getTime() - 21 * 60 * 1000)
  };
  let exitStateUpdates = 0;
  const repository = makeRepository({
    listOpenPositions: async () => [position],
    listMarketData: async () => [{
      symbol: SYMBOL,
      price: "84.8",
      captured_at: new Date(NOW.getTime() - 20 * 60 * 1000)
    }],
    listPositionExitCandles: async () => [staleTriggerCandle],
    updatePositionExitState: async () => {
      exitStateUpdates += 1;
    }
  });

  const result = await makeService(repository).run();

  assert.equal(result.automaticExits, 0);
  assert.equal(exitStateUpdates, 0);
  assert.equal(repository.calls.includes("sell"), false);
});

test("a retired-version position falls back to the five-percent net-loss stop", async () => {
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
    strategy_version: "3.1.0-ema-1h"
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
        strategy_version: "3.5.1-trend-pullback"
      }]
    }],
    ["strategy position cap", "STRATEGY_POSITION_LIMIT", {
      listLatestDecisions: async () => [makeDecision({
        symbol: "ZZZ-EUR"
      })],
      listOpenPositions: async () => Array.from({ length: 8 }, (_, i) => `D${i}-EUR`).map((symbol, index) => ({
        id: `00000000-0000-4000-8000-${String(index + 30).padStart(12, "0")}`,
        symbol,
        amount: "1",
        entry_price: "10",
        entry_cost_basis: "10",
        current_price: "10",
        unrealized_pnl: "0",
        high_water_price: "10",
        trailing_stop_price: null,
        strategy_version: DEFAULT_VERSION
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



test("maximum open positions prevents a thirty-third virtual position across all strategies", async () => {
  const symbols = Array.from({ length: 32 }, (_, index) => `M${index}X-EUR`);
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
      strategy_version: PAPER_STRATEGIES[index % PAPER_STRATEGIES.length].version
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
        all: new Map([[SYMBOL, new Date(NOW.getTime() - 2 * 60 * 60 * 1000)]])
      })
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("invalid loss-exit state fails closed", async () => {
    const repository = makeRepository({
      listCooldowns: async () => ({ all: new Map(), lossExit: {} })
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
        lossExit: new Map()
      })
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "COOLDOWN_ACTIVE");
  });
});

test("Deep Dip may hold eight positions and keeps the 24-hour loss cooldown", async (t) => {
  const dipDecision = (symbol) => makeDecision({
    symbol,
    strategy_name: "CryptoPulse Deep Dip 15m",
    strategy_version: "3.4.0-deep-dip",
    indicators: { rank: 1 }
  });
  const dipPositions = (count) => Array.from({ length: 8 }, (_, i) => `D${i}-EUR`)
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

  await t.test("an eighth Deep Dip position is allowed", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [dipDecision("ZZZ-EUR")],
      listOpenPositions: async () => dipPositions(7),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("a ninth Deep Dip position is refused", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [dipDecision("ZZZ-EUR")],
      listOpenPositions: async () => dipPositions(8),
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
        lossExit: new Map([[SYMBOL, new Date(NOW.getTime() - 3 * 60 * 60 * 1000)]])
      })
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "COOLDOWN_ACTIVE");
  });
});

test("Trend Pullback may hold eight positions next to other strategies", async (t) => {
  // The signal candle is the hourly candle that closed at NOW (11:00-12:00 UTC).
  const pullbackDecision = (symbol, candleAt = "2026-01-01T11:00:00.000Z") => makeDecision({
    symbol,
    strategy_name: "CryptoPulse Trend Pullback 1h",
    strategy_version: "3.5.1-trend-pullback",
    indicators: { rank: 1, candleAt }
  });
  const pullbackPositions = (count) => Array.from({ length: 8 }, (_, i) => `P${i}-EUR`)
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

  await t.test("an eighth Trend Pullback position is allowed", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [pullbackDecision("ZZZ-EUR")],
      listOpenPositions: async () => pullbackPositions(7),
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("a ninth Trend Pullback position is refused", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [pullbackDecision("ZZZ-EUR")],
      listOpenPositions: async () => pullbackPositions(8),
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

test("Squeeze Breakout trades small positions from its own budget and slots", async (t) => {
  const SQ = "3.6.0-squeeze-breakout";
  const squeezeDecision = (symbol) => makeDecision({
    symbol,
    strategy_name: "CryptoPulse Squeeze Breakout 1d",
    strategy_version: SQ,
    indicators: { rank: 1 }
  });
  const position = (symbol, index, version, amount = "1", entry = "10") => ({
    id: `00000000-0000-4000-8000-${String(index + 120).padStart(12, "0")}`,
    symbol,
    amount,
    entry_price: entry,
    entry_cost_basis: String(Number(amount) * Number(entry)),
    current_price: entry,
    unrealized_pnl: "0",
    high_water_price: entry,
    trailing_stop_price: null,
    strategy_version: version
  });
  // Fourteen regular positions: the regular slot limit is reached.
  const regular = ["A1", "A2", "A3", "A4", "A5", "A6"].map((s, i) => position(`${s}-EUR`, i, "3.4.0-deep-dip"))
    .concat(["B1", "B2", "B3", "B4", "B5", "B6"].map((s, i) => position(`${s}-EUR`, i + 10, "3.5.1-trend-pullback")))
    .concat(["C1", "C2"].map((s, i) => position(`${s}-EUR`, i + 20, "3.3.0-crash-rebound")));
  const allMarkets = async (_client, symbols) =>
    symbols.map((symbol) => ({ symbol, price: "10", captured_at: NOW }));

  await t.test("the regular strategies stop at fourteen open positions", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [makeDecision({
        symbol: "ZZZ-EUR",
        strategy_name: "CryptoPulse Crash Rebound 1h",
        strategy_version: "3.3.0-crash-rebound",
        indicators: { rank: 1 }
      })],
      listOpenPositions: async () => regular,
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "REGULAR_STRATEGY_POSITION_LIMIT");
  });

  await t.test("a Squeeze Breakout buy still goes through, at 150 euro", async () => {
    let quoteInput = null;
    const repository = makeRepository({
      listLatestDecisions: async () => [squeezeDecision("ZZZ-EUR")],
      listOpenPositions: async () => regular,
      listMarketData: allMarkets,
      quoteBuy: async (_client, input) => {
        quoteInput = input;
        return { amount: "1", execution_price: "10", entry_price: "10", cash_required: "10", affordable: true };
      }
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
    assert.equal(quoteInput.maxNotional, "150.000000000000");
  });

  await t.test("all strategies draw on the same capital", async () => {
    // 2 x 300 invested by Squeeze Breakout; the shared 2000 budget is still untouched.
    const squeezeHeld = [position("S1-EUR", 20, SQ, "30", "10"), position("S2-EUR", 21, SQ, "30", "10")];
    let quoteInput = null;
    const repository = makeRepository({
      listLatestDecisions: async () => [makeDecision({ symbol: "ZZZ-EUR", indicators: { rank: 1 } })],
      listOpenPositions: async () => squeezeHeld,
      listMarketData: allMarkets,
      quoteBuy: async (_client, input) => {
        quoteInput = input;
        return { amount: "1", execution_price: "10", entry_price: "10", cash_required: "10", affordable: true };
      }
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
    assert.equal(quoteInput.maxNotional, "150.000000000000");
  });

  await t.test("it stops when the whole starting capital is invested", async () => {
    const squeezeHeld = [position("S1-EUR", 30, SQ, "1000", "10")];
    const repository = makeRepository({
      listLatestDecisions: async () => [squeezeDecision("ZZZ-EUR")],
      listOpenPositions: async () => squeezeHeld,
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "REGULAR_STRATEGY_BUDGET_EXHAUSTED");
  });

  await t.test("an operator limit of two positions blocks a third", async () => {
    const two = [position("S1-EUR", 40, SQ, "1", "10"), position("S2-EUR", 41, SQ, "1", "10")];
    const repository = makeRepository({
      listLatestDecisions: async () => [squeezeDecision("ZZZ-EUR")],
      listOpenPositions: async () => two,
      listMarketData: allMarkets
    });
    const limits = { limits: () => ({ ...DEFAULT_STRATEGY_LIMITS, "squeeze-breakout": 2 }) };
    const result = await makeService(repository, [], null, limits).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_POSITION_LIMIT");
  });

  await t.test("it holds at most eight positions", async () => {
    const five = Array.from({ length: 8 }, (_, i) => `S${i}`).map((s, i) => position(`${s}-EUR`, i + 40, SQ, "1", "10"));
    const repository = makeRepository({
      listLatestDecisions: async () => [squeezeDecision("ZZZ-EUR")],
      listOpenPositions: async () => five,
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_POSITION_LIMIT");
  });

  await t.test("the portfolio-wide maximum of thirty-two open positions still applies", async () => {
    const aiHeld = Array.from({ length: 10 }, (_, i) => position(`A${i}-EUR`, i + 70, "4.0.0-ai-trader", "1", "10"));
    const nine = regular.concat(Array.from({ length: 8 }, (_, i) => `S${i}`).map((s, i) => position(`${s}-EUR`, i + 50, SQ, "1", "10")), aiHeld);
    assert.equal(nine.length, 32);
    const repository = makeRepository({
      listLatestDecisions: async () => [squeezeDecision("ZZZ-EUR")],
      listOpenPositions: async () => nine,
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "MAX_OPEN_POSITIONS");
  });
});

test("the AI Trader trades small positions from its own budget and slots", async (t) => {
  const AIV = "4.0.0-ai-trader";
  const aiDecision = (symbol) => makeDecision({
    symbol, strategy_name: "CryptoPulse AI Trader", strategy_version: AIV, indicators: { rank: 1 }
  });
  const position = (symbol, index, version, amount = "1", entry = "10") => ({
    id: `00000000-0000-4000-8000-${String(index + 300).padStart(12, "0")}`,
    symbol, amount, entry_price: entry, entry_cost_basis: String(Number(amount) * Number(entry)),
    current_price: entry, unrealized_pnl: "0", high_water_price: entry, trailing_stop_price: null,
    strategy_version: version
  });
  const allMarkets = async (_client, symbols) =>
    symbols.map((symbol) => ({ symbol, price: "10", captured_at: NOW }));
  const quoteOk = { amount: "1", execution_price: "10", entry_price: "10", cash_required: "10", affordable: true };

  await t.test("a buy is 150 euro", async () => {
    let quoteInput = null;
    const repository = makeRepository({
      listLatestDecisions: async () => [aiDecision("ZZZ-EUR")], listMarketData: allMarkets,
      quoteBuy: async (_client, input) => { quoteInput = input; return quoteOk; }
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
    assert.equal(quoteInput.maxNotional, "150.000000000000");
  });

  await t.test("it stops when the whole starting capital is invested", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [aiDecision("ZZZ-EUR")],
      listOpenPositions: async () => [position("S1-EUR", 1, AIV, "1000", "10")],
      listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "REGULAR_STRATEGY_BUDGET_EXHAUSTED");
  });

  await t.test("it holds at most ten positions, and they do not use the shared budget", async () => {
    const three = Array.from({ length: 10 }, (_, i) => `S${i}`).map((s, i) => position(`${s}-EUR`, i + 10, AIV, "1", "10"));
    const repository = makeRepository({
      listLatestDecisions: async () => [aiDecision("ZZZ-EUR")],
      listOpenPositions: async () => three, listMarketData: allMarkets
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_POSITION_LIMIT");
    const shared = makeRepository({
      listLatestDecisions: async () => [makeDecision({ symbol: "ZZZ-EUR", indicators: { rank: 1 } })],
      listOpenPositions: async () => [position("S1-EUR", 20, AIV, "30", "10")],
      listMarketData: allMarkets, quoteBuy: async () => quoteOk
    });
    assert.equal((await makeService(shared).run()).tradesExecuted, 1);
  });

  await t.test("a switched-off AI Trader is refused like any switched-off strategy", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [aiDecision("ZZZ-EUR")], listMarketData: allMarkets,
      readStrategySwitches: async () => [{ strategy_key: "ai-trader", enabled: false, created_at: NOW }]
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_DISABLED");
  });
});

test("a switched-off strategy opens nothing, the others keep trading, and exits are unaffected", async (t) => {
  const DISABLED_ROW = {
    strategy_key: "deep-dip",
    enabled: false,
    reason: null,
    changed_by: "test",
    created_at: new Date("2026-12-16T10:00:00Z")
  };

  await t.test("a BUY of a switched-off strategy is skipped as STRATEGY_DISABLED", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [makeDecision({
        strategy_name: "CryptoPulse Deep Dip 15m",
        strategy_version: "3.4.0-deep-dip"
      })],
      readStrategySwitches: async () => [DISABLED_ROW]
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_DISABLED");
    assert.equal(result.blockedOrdersByReason.STRATEGY_DISABLED, 1);
  });

  await t.test("a BUY of another strategy still executes", async () => {
    const repository = makeRepository({
      listLatestDecisions: async () => [makeDecision({
        strategy_name: "CryptoPulse Trend Pullback 1h",
        strategy_version: "3.5.1-trend-pullback",
        indicators: { candleAt: NOW.toISOString() }
      })],
      readStrategySwitches: async () => [DISABLED_ROW]
    });
    const result = await makeService(repository).run();
    assert.equal(result.tradesExecuted, 1);
  });

  await t.test("unreadable switches stop every new position (fail safe)", async () => {
    const logs = [];
    const repository = makeRepository({
      listLatestDecisions: async () => [makeDecision({
        strategy_name: "CryptoPulse Trend Pullback 1h",
        strategy_version: "3.5.1-trend-pullback",
        indicators: { candleAt: NOW.toISOString() }
      })],
      readStrategySwitches: async () => {
        throw Object.assign(new Error("down"), { code: "ECONNRESET" });
      }
    });
    const result = await makeService(repository, logs).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_DISABLED");
    assert.ok(logs.some(({ event }) => event === "paper_strategy_switches_unavailable"));
  });

  await t.test("the exit-only pass does not read the switches", async () => {
    let reads = 0;
    const repository = makeRepository({
      readStrategySwitches: async () => { reads += 1; return []; }
    });
    await makeService(repository).run({ exitOnly: true });
    assert.equal(reads, 0);
  });

  await t.test("the service exposes the switch view and writes changes", async () => {
    const written = [];
    const repository = makeRepository({
      readStrategySwitches: async () => [DISABLED_ROW],
      setStrategySwitch: async (change) => { written.push(change); return true; }
    });
    const service = makeService(repository);
    const view = await service.readStrategySwitches();
    assert.equal(view.length, 5);
    assert.equal(view.find(({ key }) => key === "deep-dip").enabled, false);
    assert.equal(view.find(({ key }) => key === "crash-rebound").enabled, true);
    assert.equal(await service.setStrategySwitch({
      strategyKey: "deep-dip", enabled: true, reason: null, changedBy: "tester"
    }), true);
    assert.equal(written[0].strategyKey, "deep-dip");
  });
});

test("Sell now: the preview changes nothing, the sale books a MANUAL_SELL, costs included", async () => {
  const position = {
    id: "00000000-0000-4000-8000-0000000000a1",
    symbol: "ABC-EUR",
    amount: "2",
    entry_price: "100",
    entry_cost_basis: "200",
    strategy_version: "3.4.0-deep-dip"
  };
  let sellInput = null;
  const repository = makeRepository({
    listOpenPositions: async () => [position],
    listMarketData: async () => [{ symbol: "ABC-EUR", price: "99", captured_at: NOW }],
    quoteSell: async () => ({
      amount: "2", execution_price: "98.9", fee: "0.49", slippage: "0.2", net_proceeds: "197.3",
      realized_pnl: "-2.7"
    }),
    insertSell: async (_client, input) => {
      sellInput = input;
      return { availableBalance: "10197", portfolioValue: "10197", openPositions: 0, tradeId: "00000000-0000-4000-8000-0000000000b1" };
    }
  });
  const service = makeService(repository);
  const preview = await service.sellPositionsNow({ mode: "PAPER", positionId: position.id, dryRun: true });
  assert.equal(sellInput, null, "a preview never sells");
  assert.equal(preview.items[0].pnl, -2.7);
  assert.equal(preview.items[0].fee, 0.49);
  const sold = await service.sellPositionsNow({ mode: "PAPER", positionId: position.id, dryRun: false });
  assert.equal(sold.items.length, 1);
  assert.equal(sellInput.executionReason, "MANUAL_SELL");
  assert.equal(sellInput.decisionId, null);
  await assert.rejects(
    service.sellPositionsNow({ mode: "PAPER", positionId: "00000000-0000-4000-8000-0000000000ff", dryRun: true }),
    { code: "POSITION_NOT_OPEN" });
});

test("Sell now skips a position without a fresh price", async () => {
  const repository = makeRepository({
    listOpenPositions: async () => [{ id: "00000000-0000-4000-8000-0000000000a2", symbol: "ABC-EUR", amount: "1", entry_price: "10", entry_cost_basis: "10", strategy_version: "3.4.0-deep-dip" }],
    listMarketData: async () => [{ symbol: "ABC-EUR", price: "9", captured_at: new Date(NOW.getTime() - 3_600_000) }]
  });
  const result = await makeService(repository).sellPositionsNow({ mode: "PAPER", dryRun: false });
  assert.equal(result.items.length, 0);
  assert.equal(result.skipped[0].reason, "STALE_MARKET_DATA");
});

test("the AI Trader may hold only its market-dependent share of the starting capital", async (t) => {
  const AIV = "4.0.0-ai-trader";
  const aiDecision = (symbol) => makeDecision({
    symbol, strategy_name: "CryptoPulse AI Trader", strategy_version: AIV, indicators: { rank: 1 }
  });
  const held = (amount) => [{
    id: "00000000-0000-4000-8000-000000000401", symbol: "S1-EUR", amount, entry_price: "10",
    entry_cost_basis: String(Number(amount) * 10), current_price: "10", unrealized_pnl: "0",
    high_water_price: "10", trailing_stop_price: null, strategy_version: AIV
  }];
  const allMarkets = async (_client, symbols) => symbols.map((symbol) => ({ symbol, price: "10", captured_at: NOW }));
  const quoteOk = { amount: "1", execution_price: "10", entry_price: "10", cash_required: "10", affordable: true };
  const run = (amount, share) => {
    const repository = makeRepository({
      listLatestDecisions: async () => [aiDecision("ZZZ-EUR")],
      listOpenPositions: async () => held(amount), listMarketData: allMarkets, quoteBuy: async () => quoteOk
    });
    const service = createPaperTradingService({
      repository, strategyLimits: LEGACY_LIMITS, aiCapitalShare: () => share, now: () => NOW,
      logger: { error() {}, warn() {}, info() {} }
    });
    return service.run().then((result) => ({ result, repository }));
  };

  await t.test("at the share limit a new AI position is refused", async () => {
    const { result, repository } = await run("546", 0.55); // 5460 of 10000 held, limit 5500, minimum position 50
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "STRATEGY_POSITION_LIMIT");
  });
  await t.test("below the share limit it still buys", async () => {
    assert.equal((await run("100", 0.55)).result.tradesExecuted, 1);
  });
  await t.test("a larger share (strong market) allows what a smaller one refused", async () => {
    assert.equal((await run("546", 0.75)).result.tradesExecuted, 1);
  });
  await t.test("an unreadable or missing share adds no limit", async () => {
    assert.equal((await run("546", null)).result.tradesExecuted, 1);
  });
});

test("the market phase RISK_OFF stops Trend Pullback and Squeeze Breakout but nothing else", async (t) => {
  const riskOff = async () => ({ phase: "RISK_OFF", fresh: true });
  const trend = () => makeDecision({ strategy_name: "CryptoPulse Trend Pullback 1h", strategy_version: "3.5.1-trend-pullback", indicators: { candleAt: NOW.toISOString() } });
  const squeeze = () => makeDecision({ strategy_name: "CryptoPulse Squeeze Breakout", strategy_version: "3.6.0-squeeze-breakout", indicators: { candleAt: NOW.toISOString() } });
  const deepDip = () => makeDecision({ strategy_name: "CryptoPulse Deep Dip 15m", strategy_version: "3.4.0-deep-dip" });

  await t.test("Trend Pullback and Squeeze Breakout are skipped as MARKET_PHASE_RISK_OFF in the audit", async () => {
    for (const decision of [trend, squeeze]) {
      const repository = makeRepository({ listLatestDecisions: async () => [decision()] });
      const result = await makeService(repository, [], null, LEGACY_LIMITS, riskOff).run();
      assert.equal(result.tradesExecuted, 0);
      assert.equal(repository.auditAttempts[0].reasonCode, "MARKET_PHASE_RISK_OFF");
    }
  });

  await t.test("a signal that a loss cooldown refuses anyway is logged as COOLDOWN_ACTIVE, not as the phase", async () => {
    const lossExit = async () => ({
      all: new Map([[SYMBOL, new Date(NOW.getTime() - 2 * 60 * 60 * 1000)]]),
      lossExit: new Map([[SYMBOL, new Date(NOW.getTime() - 14 * 60 * 60 * 1000)]])
    });
    const repository = makeRepository({ listLatestDecisions: async () => [trend()], listCooldowns: lossExit });
    const result = await makeService(repository, [], null, LEGACY_LIMITS, riskOff).run();
    assert.equal(result.tradesExecuted, 0);
    assert.equal(repository.auditAttempts[0].reasonCode, "COOLDOWN_ACTIVE");
  });

  await t.test("Deep Dip still buys in RISK_OFF", async () => {
    const repository = makeRepository({ listLatestDecisions: async () => [deepDip()] });
    assert.equal((await makeService(repository, [], null, LEGACY_LIMITS, riskOff).run()).tradesExecuted, 1);
  });

  await t.test("LATE, a stale phase, an unknown phase and a failing phase source restrict nothing", async () => {
    const sources = [
      async () => ({ phase: "LATE", fresh: true }),
      async () => ({ phase: "RISK_OFF", fresh: false }),
      async () => null,
      async () => { throw new Error("down"); },
      null
    ];
    for (const source of sources) {
      const repository = makeRepository({ listLatestDecisions: async () => [trend()] });
      assert.equal((await makeService(repository, [], null, LEGACY_LIMITS, source).run()).tradesExecuted, 1);
    }
  });
});

test("an AI Trader push buy uses the push size, other AI buys and other strategies the normal size", async () => {
  const AI_VERSION = "4.0.0-ai-trader";
  async function notionalFor({ thesis, sizes, strategyVersion = AI_VERSION }) {
    let quoteInput;
    const repository = makeRepository({
      listLatestDecisions: async () => [makeDecision({
        strategy_name: "AI Trader", strategy_version: strategyVersion, indicators: { thesis }
      })],
      quoteBuy: async (_client, input) => {
        quoteInput = input;
        return { amount: "1", execution_price: "100.1", entry_price: "100.35025", cash_required: "100.35025", affordable: true };
      }
    });
    const service = createPaperTradingService({
      repository, strategyLimits: LEGACY_LIMITS, now: () => NOW,
      tradeSize: { get: (mode) => sizes[mode] }
    });
    await service.run();
    return quoteInput?.maxNotional;
  }
  const sizes = { PAPER: 150, LIVE: 150, PUSH: 50 };
  assert.equal(await notionalFor({ thesis: "[experiment pick] moderate pick", sizes }), "50.000000000000");
  assert.equal(await notionalFor({ thesis: "[experiment pick] moderate pick", sizes: { ...sizes, PUSH: 400 } }), "400.000000000000");
  assert.equal(await notionalFor({ thesis: "own conviction", sizes }), "150.000000000000");
  assert.equal(await notionalFor({ thesis: "[experiment pick] x", sizes, strategyVersion: DEFAULT_VERSION }), "150.000000000000",
    "only the AI Trader has a push size");
});
