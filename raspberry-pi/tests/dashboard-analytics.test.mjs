import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDashboardAnalytics,
  MIN_STRATEGY_VERSION_SAMPLE_SIZE
} from "../src/services/dashboard-analytics.mjs";

const now = new Date("2026-03-31T00:00:00.000Z");
const periodStart = new Date(now.getTime() - 30 * 86400000).toISOString();

function decision(id, confidence, action = "WAIT", strategyName = null, strategyVersion = null) {
  return {
    id,
    symbol: "BTC-EUR",
    decision: action,
    confidence,
    strategy_name: strategyName,
    strategy_version: strategyVersion,
    indicators: {
      timeframes: {
        "1h": {
          trend: { ema12: 102, ema26: 100 },
          rsi14: 61,
          macd: { line: 2, signal: 1.5, histogram: 0.5 }
        }
      }
    }
  };
}

function trade(
  id,
  side,
  decisionId,
  quantity,
  realizedPnl,
  createdAt,
  symbol = "BTC-EUR",
  positionId = null,
  strategyVersion = null
) {
  return {
    id,
    symbol,
    position_id: positionId,
    side,
    strategy_version: strategyVersion,
    ai_decision_id: decisionId,
    quantity,
    realized_pnl: realizedPnl,
    fees: 0.1,
    slippage: 0.05,
    created_at: createdAt
  };
}

test("analytics attributes outcomes to BUY and SELL decisions, not HOLD or WAIT", () => {
  const decisions = [
    decision("buy", 100, "BUY", "Momentum", "v1"),
    decision("sell-win", 90, "SELL", "Momentum", "v1"),
    decision("sell-loss", 80, "SELL", "Momentum", "v1"),
    decision("hold", 70, "HOLD"),
    decision("wait", 60, "WAIT")
  ];
  const trades = [
    trade("buy-trade", "BUY", "buy", 2, 0, "2026-03-05T00:00:00.000Z"),
    trade("sell-win-trade", "SELL", "sell-win", 1, 10, "2026-03-05T01:00:00.000Z"),
    trade("sell-loss-trade", "SELL", "sell-loss", 1, -5, "2026-03-05T02:00:00.000Z")
  ];
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: { starting_balance: 10000, portfolio_value: 10050 },
    positions: [{ status: "OPEN", symbol: "ETH-EUR", unrealized_pnl: 15 }],
    trades,
    decisions,
    snapshots: [
      { snapshot_order: "1", captured_at: "2026-02-28T00:00:00.000Z", portfolio_value: 1000 },
      { snapshot_order: "2", captured_at: "2026-03-01T00:00:00.000Z", portfolio_value: 900 },
      { snapshot_order: "3", captured_at: "2026-03-02T00:00:00.000Z", portfolio_value: 1100 },
      { snapshot_order: "4", captured_at: "2026-03-03T00:00:00.000Z", portfolio_value: 1050 }
    ]
  });

  assert.equal(analytics.calculationVersion, "phase-11.2");
  assert.equal(analytics.tradePerformance.closedTrades, 2);
  assert.equal(analytics.tradePerformance.sampleSize, 2);
  assert.equal(analytics.tradePerformance.winRate, 50);
  assert.equal(analytics.tradePerformance.averageWin, 10);
  assert.equal(analytics.tradePerformance.averageLoss, -5);
  assert.equal(analytics.tradePerformance.riskReward, 2);
  assert.equal(analytics.tradePerformance.expectancy, 2.5);
  assert.equal(analytics.tradePerformance.realizedPnl, 5);
  assert.equal(analytics.tradePerformance.unrealizedPnl, 15);
  assert.equal(analytics.tradePerformance.totalPnl, 50);
  assert.ok(Math.abs(analytics.tradePerformance.feesOnAllTrades - 0.3) < 1e-12);
  assert.ok(Math.abs(analytics.tradePerformance.slippageOnAllTrades - 0.15) < 1e-12);
  assert.equal(analytics.tradePerformance.netRealizedPnlIncludesFees, true);

  const outcomes = analytics.aiPerformance.actions;
  assert.equal(outcomes.BUY.scoredCount, 2);
  assert.equal(outcomes.BUY.netPnl, 5);
  assert.equal(outcomes.SELL.scoredCount, 2);
  assert.equal(outcomes.SELL.netPnl, 5);
  assert.equal(outcomes.HOLD.scoredCount, 0);
  assert.equal(outcomes.WAIT.scoredCount, 0);
  assert.equal(outcomes.HOLD.unscoredCount, 1);
  assert.equal(outcomes.WAIT.unscoredCount, 1);
  assert.equal(analytics.aiPerformance.confidenceBandsByAction.BUY[4].scoredCount, 2);
  assert.equal(analytics.aiPerformance.confidenceBandsByAction.SELL[4].scoredCount, 1);
  assert.equal(analytics.aiPerformance.confidenceBandsByAction.SELL[3].scoredCount, 1);
  assert.deepEqual(analytics.indicatorAssociations.find(({ indicator }) =>
    indicator === "rsi14"), {
    period: "30d",
    symbol: "BTC-EUR",
    strategyName: "Momentum",
    strategyVersion: "v1",
    timeframe: "1h",
    indicator: "rsi14",
    sampleSize: 2,
    winningTradeCount: 1,
    losingTradeCount: 1,
    breakevenTradeCount: 0,
    averageValueForWins: 61,
    averageValueForLosses: 61,
    averageValueForBreakeven: null,
    interpretation: "descriptive association; not evidence of causation"
  });

  test("automatic position exits count as trade outcomes, not unmatched AI decisions", () => {
    for (const executionReason of [
      "ATR_TRAILING_EXIT",
      "MAX_POSITION_LOSS_EXIT",
      "PARTIAL_PROFIT_TAKE",
      "MEANREV_STOP_LOSS_EXIT",
      "MEANREV_TRAILING_TP_EXIT"
    ]) {
      const analytics = buildDashboardAnalytics({
        period: "30d",
        now,
        portfolio: { starting_balance: 10000, portfolio_value: 10005 },
        positions: [],
        trades: [
          trade("buy-trade", "BUY", "buy", 1, 0, "2026-03-05T00:00:00.000Z"),
          {
            ...trade("exit-trade", "SELL", null, 1, 5, "2026-03-05T01:00:00.000Z"),
            execution_reason: executionReason
          }
        ],
        decisions: [decision("buy", 90, "BUY")],
        snapshots: []
      });

      assert.equal(analytics.tradePerformance.closedTrades, 1);
      assert.equal(analytics.tradePerformance.realizedPnl, 5);
      assert.equal(analytics.aiPerformance.unmatchedDecisionTrades, 0);
      assert.equal(analytics.aiPerformance.actions.BUY.scoredCount, 1);
      assert.equal(analytics.aiPerformance.actions.SELL.scoredCount, 0);
    }
  });
  assert.equal(analytics.portfolio.periodPnl, 50);
  assert.equal(analytics.portfolio.maxDrawdown, 10);
  assert.equal(analytics.portfolio.maxDrawdownStatus, "CALCULATED_WITH_PERIOD_BASELINE");
  assert.equal(analytics.strategyVersionPerformance.versions[0].comparisonEligible, false);
});

test("analytics pairs partial and final sells without a floating-point phantom BUY", () => {
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: null,
    positions: [{ status: "CLOSED", symbol: "ALGO-EUR", unrealized_pnl: 0 }],
    trades: [
      trade("algo-buy", "BUY", null, 2688.341112205161, 0,
        "2026-03-05T00:00:00.000Z", "ALGO-EUR",
        "74377646-ec70-4f29-9a94-25ac42b8feeb"),
      trade("algo-partial-sell", "SELL", null, 1344.170556102580, 1,
        "2026-03-05T01:00:00.000Z", "ALGO-EUR",
        "74377646-ec70-4f29-9a94-25ac42b8feeb"),
      trade("algo-final-sell", "SELL", null, 1344.170556102581, 17,
        "2026-03-05T02:00:00.000Z", "ALGO-EUR",
        "74377646-ec70-4f29-9a94-25ac42b8feeb")
    ],
    decisions: [],
    snapshots: []
  });

  assert.equal(analytics.tradePerformance.unpairedBuyTrades, 0);
  assert.equal(analytics.tradePerformance.unmatchedSellTrades, 0);
  assert.equal(analytics.tradePerformance.openTradesWithoutPosition, 0);
  assert.equal(analytics.tradePerformance.closedTrades, 1);
  assert.equal(analytics.tradePerformance.winningTrades, 1);
  assert.equal(analytics.tradePerformance.realizedPnl, 18);
  assert.equal(analytics.tradePerformance.bySymbol[0].closedTrades, 1);
  assert.equal(analytics.dataQuality.unpairedBuyTrades, 0);
  assert.equal(analytics.dataQuality.openTradesWithoutPosition, 0);
});

test("analytics preserves a real residual BUY quantity after SELL legs", () => {
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: null,
    positions: [{ status: "OPEN", symbol: "ALGO-EUR", unrealized_pnl: 0 }],
    trades: [
      trade("algo-buy", "BUY", null, 2688.341112205161, 0,
        "2026-03-05T00:00:00.000Z", "ALGO-EUR",
        "74377646-ec70-4f29-9a94-25ac42b8feeb"),
      trade("algo-partial-sell", "SELL", null, 2688.341112204161, 1,
        "2026-03-05T01:00:00.000Z", "ALGO-EUR",
        "74377646-ec70-4f29-9a94-25ac42b8feeb")
    ],
    decisions: [],
    snapshots: []
  });

  assert.equal(analytics.tradePerformance.unpairedBuyTrades, 1);
  assert.equal(analytics.tradePerformance.openTradesWithoutPosition, 0);
  assert.equal(analytics.dataQuality.unpairedBuyTrades, 1);
});

test("strategy-version outcomes use originating position attribution and count each closure once", () => {
  const positionId = "74377646-ec70-4f29-9a94-25ac42b8feeb";
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: null,
    positions: [{
      id: positionId,
      status: "CLOSED",
      symbol: "BTC-EUR",
      unrealized_pnl: 0,
      strategy_version: "3.2.0-inventory-scalper",
      entry_price: 100,
      target_price: 102,
      stop_price: 99,
      expiry_timestamp: "2026-03-05T00:30:00.000Z",
      target_net_profit_pct: 0.5
    }],
    trades: [
      trade("scalper-buy", "BUY", null, 2, 0,
        "2026-03-05T00:00:00.000Z", "BTC-EUR", positionId,
        "3.2.0-inventory-scalper"),
      trade("scalper-exit-1", "SELL", null, 1, 0.4,
        "2026-03-05T00:10:00.000Z", "BTC-EUR", positionId,
        "3.2.0-inventory-scalper"),
      trade("scalper-exit-2", "SELL", null, 1, 0.6,
        "2026-03-05T00:11:00.000Z", "BTC-EUR", positionId,
        "3.2.0-inventory-scalper")
    ],
    decisions: [],
    snapshots: []
  });

  const strategy = analytics.strategyVersionPerformance.versions.find(
    ({ strategyVersion }) => strategyVersion === "3.2.0-inventory-scalper"
  );
  assert.ok(strategy);
  assert.equal(strategy.tradeCount, 1);
  assert.equal(strategy.realizedPnl, 1);
  assert.equal(strategy.winRate, 100);
  assert.deepEqual(strategy.positionMetadata, [{
    positionId,
    status: "CLOSED",
    entryPrice: 100,
    targetPrice: 102,
    stopPrice: 99,
    expiryTimestamp: "2026-03-05T00:30:00.000Z",
    targetNetProfitPct: 0.5
  }]);
});

test("equal-timestamp snapshots use insertion sequence for equity and drawdown order", () => {
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: { starting_balance: 1000, portfolio_value: 800 },
    positions: [],
    trades: [],
    decisions: [],
    snapshots: [
      {
        snapshot_order: "2",
        captured_at: "2026-03-10T12:00:00.000Z",
        portfolio_value: 800
      },
      {
        snapshot_order: "1",
        captured_at: "2026-03-10T12:00:00.000Z",
        portfolio_value: 1000
      }
    ]
  });

  assert.deepEqual(analytics.portfolio.equityCurve.map(({ portfolioValue }) =>
    portfolioValue), [1000, 800]);
  assert.deepEqual(analytics.portfolio.drawdownHistory.map(({ drawdownPercent }) =>
    drawdownPercent), [0, 20]);
  assert.equal(analytics.portfolio.maxDrawdown, 20);
});

test("confidence bands include exact boundaries once and exclude values below 50", () => {
  const boundaries = [50, 59.99, 60, 69.99, 70, 79.99, 80, 89.99, 90, 100, 49.99, 100.01];
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: null,
    positions: [],
    trades: [],
    decisions: boundaries.map((confidence, index) =>
      decision(`decision-${index}`, confidence)),
    snapshots: []
  });

  assert.deepEqual(analytics.aiPerformance.confidenceBands.map(({ label, decisionCount }) =>
    [label, decisionCount]), [
    ["[50,60)", 2],
    ["[60,70)", 2],
    ["[70,80)", 2],
    ["[80,90)", 2],
    ["[90,100]", 2]
  ]);
  assert.equal(analytics.aiPerformance.below50Count, 1);
  assert.equal(analytics.aiPerformance.confidenceOutOfRangeCount, 1);
  assert.deepEqual(analytics.aiPerformance.confidenceBandsByAction.WAIT
    .map(({ decisionCount }) => decisionCount), [2, 2, 2, 2, 2]);
});

test("empty analytics returns null rates and only compares adequately sampled strategy versions", () => {
  const empty = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: null,
    positions: [],
    trades: [],
    decisions: [],
    snapshots: []
  });

  assert.equal(empty.tradePerformance.winRate, null);
  assert.equal(empty.tradePerformance.expectancy, null);
  assert.equal(empty.tradePerformance.riskReward, null);
  assert.equal(empty.portfolio.maxDrawdown, null);
  assert.deepEqual(empty.indicatorAssociations, []);

  const decisions = [];
  const trades = [];
  for (const [version, count] of [["v1", 5], ["v2", 4], ["v3", 5]]) {
    for (let index = 0; index < count; index += 1) {
      const id = `${version}-decision-${index}`;
      const tradeId = `${version}-trade-${index}`;
      decisions.push(decision(id, 80, "SELL", "Trend", version));
      trades.push(trade(
        tradeId,
        "SELL",
        id,
        1,
        index % 2 === 0 ? 2 : -1,
        new Date(Date.parse("2026-03-05T00:00:00.000Z") + index * 1000).toISOString()
      ));
    }
  }
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: null,
    positions: [],
    trades,
    decisions,
    snapshots: []
  });
  const versions = analytics.strategyVersionPerformance.versions;
  assert.equal(analytics.strategyVersionPerformance.minimumComparisonSampleSize,
    MIN_STRATEGY_VERSION_SAMPLE_SIZE);
  assert.equal(versions.find(({ strategyVersion }) => strategyVersion === "v2")
    .comparisonEligible, false);
  assert.equal(analytics.strategyVersionPerformance.comparisons.length, 1);
  assert.ok(analytics.strategyVersionPerformance.comparisons.every(({ left, right }) =>
    !left.endsWith("v2") && !right.endsWith("v2")));
});

test("a retired strategy version without trades or entries is not listed, active ones always are", () => {
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: null,
    positions: [],
    trades: [],
    decisions: [],
    decisionSummary: {
      actions: [],
      confidenceBuckets: [],
      confidenceBands: [],
      confidenceBandsByAction: [],
      strategies: [],
      strategyVersions: [
        { strategyName: "Trend Pullback", strategyVersion: "3.5.0-trend-pullback", decisionCount: 40, buyDecisionCount: 0 },
        { strategyName: "Trend Pullback", strategyVersion: "3.5.1-trend-pullback", decisionCount: 400, buyDecisionCount: 0 },
        { strategyName: "Unregistered", strategyVersion: "v9", decisionCount: 1, buyDecisionCount: 0 }
      ],
      bySymbol: []
    },
    strategyActivity: [],
    snapshots: []
  });
  const versions = analytics.strategyVersionPerformance.versions.map(({ strategyVersion }) => strategyVersion);
  assert.deepEqual(versions.sort(), ["3.5.1-trend-pullback", "v9"]);
  assert.deepEqual(
    analytics.strategyFunnel.map(({ strategyVersion }) => strategyVersion),
    ["3.5.1-trend-pullback", "v9"]
  );
});

test("strategy funnel combines versioned BUY signals with audit and position counts", () => {
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: null,
    positions: [],
    trades: [],
    decisions: [],
    decisionSummary: {
      actions: [],
      confidenceBuckets: [],
      confidenceBands: [],
      confidenceBandsByAction: [],
      strategies: [],
      strategyVersions: [
        { strategyName: "Trend", strategyVersion: "v2", decisionCount: 2, buyDecisionCount: 2 },
        { strategyName: "Trend", strategyVersion: "v1", decisionCount: 5, buyDecisionCount: 5 }
      ],
      bySymbol: []
    },
    strategyActivity: [{
      strategyVersion: "v1",
      buyAttempts: 4,
      executedEntries: 2,
      duplicateAttempts: 0,
      positionLimitBlocks: 1,
      marketOccupancyBlocks: 0,
      otherSkippedEntries: 1,
      openPositions: 2,
      closedPositions: 3
    }],
    snapshots: []
  });

  assert.deepEqual(analytics.strategyFunnel, [
    {
      strategyVersion: "v1",
      buyDecisions: 5,
      buyAttempts: 4,
      executedEntries: 2,
      duplicateAttempts: 0,
      positionLimitBlocks: 1,
      marketOccupancyBlocks: 0,
      otherSkippedEntries: 1,
      openPositions: 2,
      closedPositions: 3
    },
    {
      strategyVersion: "v2",
      buyDecisions: 2,
      buyAttempts: 0,
      executedEntries: 0,
      duplicateAttempts: 0,
      positionLimitBlocks: 0,
      marketOccupancyBlocks: 0,
      otherSkippedEntries: 0,
      openPositions: 0,
      closedPositions: 0
    }
  ]);
});
