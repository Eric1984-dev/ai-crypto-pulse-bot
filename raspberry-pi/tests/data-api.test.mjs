import test from "node:test";
import assert from "node:assert/strict";
import { createApiServer } from "../src/api/server.mjs";
import { buildDashboardAnalytics } from "../src/services/dashboard-analytics.mjs";
import { AiDecisionsRepository } from "../src/repositories/ai-decisions-repository.mjs";
import { MarketDataRepository } from "../src/repositories/market-data-repository.mjs";
import { RuntimeStatusRepository } from "../src/repositories/runtime-status-repository.mjs";
import {
  RepositoryDataError,
  RepositoryUnavailableError
} from "../src/repositories/postgres-read.mjs";
import {
  MAX_ENABLED_MARKETS,
  WatchedMarketsRepository
} from "../src/repositories/watched-markets-repository.mjs";

const markets = [
  { id: "00000000-0000-0000-0000-000000000001", symbol: "BTC-EUR", enabled: true, priority: 1 },
  { id: "00000000-0000-0000-0000-000000000002", symbol: "ETH-EUR", enabled: true, priority: 2 }
];
const capturedAt = "2026-11-10T18:00:00.000Z";
const marketDataRows = [
  {
    symbol: "BTC-EUR",
    price: "90000.25",
    volume: "10.5",
    daily_change: "2.25",
    high_24h: "92000",
    low_24h: "88000",
    captured_at: capturedAt
  }
];
const candleRows = [
  {
    symbol: "BTC-EUR",
    interval: "1m",
    open: "89900",
    high: "90100",
    low: "89800",
    close: "90000",
    volume: "0.5",
    timestamp: capturedAt
  }
];
const decisionRows = [
  {
    id: "00000000-0000-0000-0000-000000000010",
    symbol: "BTC-EUR",
    decision: "HOLD",
    confidence: "72.5",
    reason: "Trend is consolidating.",
    indicators: {
      marketStrength: 18,
      directionalAlignment: true,
      dataQuality: { sufficientForDirectionalSignal: true }
    },
    strategy_name: null,
    strategy_version: null,
    created_at: "2026-11-10T18:59:00.000Z"
  }
];
const statusRow = {
  status: "ANALYZING",
  is_active: true,
  is_analyzing: true,
  last_run: capturedAt,
  updated_at: capturedAt
};
const trustedAuthenticationProvider = {
  async authenticate() {
    return { principal: { subject: "read-only-test-user", roles: ["reader"] } };
  }
};

function createPool({
  marketRows = markets,
  snapshots = marketDataRows,
  candles = candleRows,
  decisions = decisionRows,
  status = statusRow,
  failOn
} = {}) {
  const queries = [];
  const pool = {
    queries,
    async connect() {
      return {
        async query(sql, values = []) {
          queries.push({ sql, values });
          if (sql === "BEGIN READ ONLY" || sql === "COMMIT" || sql === "ROLLBACK") {
            return { rows: [] };
          }
          if (failOn && sql.includes(failOn)) {
            const error = new Error("database credentials and query text must not escape");
            error.code = "ECONNREFUSED";
            throw error;
          }
          if (sql.includes('FROM public."AI_Crypto_Bot_AI_Decisions"')) {
            if (sql.includes("CROSS JOIN LATERAL")) {
              return {
                rows: marketRows.filter(({ enabled }) => enabled)
                  .map(({ symbol }) => decisions
                    .filter((decision) => decision.symbol === symbol)
                    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))[0])
                  .filter(Boolean)
              };
            }
            if (sql.includes("COUNT(*)")) {
              return { rows: [{ total_count: decisions.length }] };
            }
            if (sql.includes("OFFSET $2")) {
              return {
                rows: decisions.slice(values[1], values[1] + values[0])
              };
            }
            return { rows: decisions.slice(0, values[0]) };
          }
          if (sql.includes('FROM public."AI_Crypto_Bot_Status"')) {
            return { rows: status ? [status] : [] };
          }
          if (sql.includes('FROM public."AI_Crypto_Bot_Candles"')) {
            return {
              rows: candles.filter((row) => row.symbol === values[0] && row.interval === values[1])
                .slice(0, values[2])
            };
          }
          if (sql.includes('FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market')
            && sql.includes("ANY($1::text[])")) {
            return {
              rows: snapshots.filter((snapshot) =>
                marketRows.some((market) =>
                  market.enabled === true
                  && market.symbol === snapshot.symbol
                  && values[0].includes(snapshot.symbol)))
                .slice(0, values[1])
            };
          }
          if (sql.includes('FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market')
            && sql.includes("AND watched_market.symbol = $1")) {
            const enabled = marketRows.some((market) =>
              market.enabled === true && market.symbol === values[0]);
            return {
              rows: enabled
                ? snapshots.filter((row) => row.symbol === values[0]).slice(0, values[1])
                : []
            };
          }
          if (sql.includes('FROM public."AI_Crypto_Bot_Market_Data"')) {
            const symbol = values[0];
            const enabled = marketRows.some((market) =>
              market.enabled === true && market.symbol === symbol);
            return { rows: enabled ? snapshots.filter((row) => row.symbol === symbol).slice(0, 1) : [] };
          }
          if (sql.includes('FROM public."AI_Crypto_Bot_Watched_Markets"')) {
            if (sql.includes("AND symbol = $1")) {
              const found = marketRows.find((market) =>
                market.symbol === values[0] && market.enabled === true);
              return { rows: found ? [found] : [] };
            }
            return { rows: marketRows.filter(({ enabled }) => enabled === true).slice(0, values[0]) };
          }
          throw new Error(`Unexpected SQL in read-only API test: ${sql}`);
        },
        release() {}
      };
    }
  };
  return pool;
}

function createRepositories(pool, logger = { error() {} }, dashboardOverrides = {}) {
  return {
    watchedMarkets: new WatchedMarketsRepository(pool, { logger }),
    marketData: new MarketDataRepository(pool, { logger }),
    aiDecisions: new AiDecisionsRepository(pool, { logger }),
    dashboard: {
      async getSystemDashboardData() {
        return {
          portfolio: {
            count: 0,
            portfolioValue: null,
            totalPnl: null,
            realizedPnl: null,
            unrealizedPnl: null,
            dailyPnl: 0,
            dailyPnlTradeCount: 0,
            availableBalance: null,
            winRate: null,
            winRateTradeCount: 0
          },
          openPositions: { count: 0, items: [] },
          openPositionAiStatus: { count: 0, items: [] },
          recentTrades: { count: 0, items: [] },
          latestRejectedTrade: { symbol: "BTC-EUR", reason: "COOLDOWN_ACTIVE" },
          tradingRegime: { regimeAvailable: true, regimeBullish: false },
          portfolioSnapshots: [],
          emergencyState: { status: "NORMAL" },
          lastMarketDataAt: null
        };
      },
      async getShadowExitScenarios() {
        return { status: "AVAILABLE", positions: [] };
      },
      async getTradeHistory({ page, pageSize }) {
        return {
          page,
          pageSize: pageSize || 25,
          totalCount: 0,
          totalPages: 0,
          items: [],
          stats: {
            closedTrades: 0,
            winningTrades: 0,
            losingTrades: 0,
            averageProfit: null,
            averageLoss: null,
            bestTrade: null,
            worstTrade: null
          }
        };
      },
      async getAnalytics() {
        return {
          generatedAt: capturedAt,
          period: "30d",
          periodStart: capturedAt,
          tradePerformance: { closedTrades: 0 },
          aiPerformance: { decisionCount: 0, confidenceBuckets: [] },
          portfolio: { equityCurve: [] },
          dataQuality: {}
        };
      },
      async getWeeklyBenchmark({ weeks }) {
        return { calculationVersion: "benchmark-1.0", weeks, windows: [], summary: {}, notes: [] };
      },
      async getAnalyticsRunHistory() {
        return { items: [], limit: 50, truncated: false };
      },
      async getLatestAnalyticsRun() {
        return null;
      },
      async getRecommendationHistoryExportCount() {
        return { recordCount: 0, truncated: false };
      },
      async getAnalysisBundle({ period, now, limit }) {
        const bundleAnalytics = buildDashboardAnalytics({
          period,
          now,
          portfolio: null,
          positions: [],
          trades: [],
          decisions: [],
          snapshots: []
        });
        return {
          manifest: {
            requestedRange: {
              period,
              from: bundleAnalytics.periodStart,
              to: bundleAnalytics.generatedAt,
              timezone: "UTC"
            },
            sourceCounts: {},
            includedCounts: {},
            truncation: {},
            limits: { rowsPerSource: limit }
          },
          analytics: bundleAnalytics,
          analyticsHistory: [],
          trades: [],
          decisions: [],
          portfolioSnapshots: [],
          candleWindows: [],
          shadowExitScenarios: [],
          shadowExitEvents: []
        };
      },
      getAnalysisExportManifest({ now }) {
        return {
          formatVersion: "cryptopulse-analysis-export-v4",
          generatedAt: now.toISOString(),
          asOf: now.toISOString(),
          candleSelectionMode: "trades-and-linked-decisions",
          expectedSourceCounts: {
            trades: 0,
            positions: 0,
            decisions: 0,
            paperExecutionAttempts: 0,
            portfolioSnapshots: 0,
            shadowExitScenarios: 0,
            shadowExitEvents: 0,
            analyticsRuns: 0
          },
          expectedCandleAnchorCounts: {
            tradeAnchors: 0,
            decisionAnchors: 0,
            uniqueAnchors: 0
          },
          sources: [
            "trades", "positions", "decisions", "paperExecutionAttempts",
            "portfolioSnapshots", "shadowExitScenarios", "shadowExitEvents",
            "analyticsRuns", "candleWindows"
          ]
        };
      },
      async getAnalysisExportPage({ source, asOf, cursor }) {
        return {
          source,
          asOf: asOf.toISOString(),
          items: [],
          hasMore: false,
          nextCursor: cursor
        };
      },
      async getExportRecordCount() {
        return 1;
      },
      async getExportRecords() {
        return [{
          created_at: capturedAt,
          symbol: "BTC-EUR",
          side: "BUY",
          price: "90000.25",
          quantity: "0.5",
          fees: "10.00",
          realized_pnl: "0"
        }];
      },
      async getMonitoringMetrics() {
        return {
          databaseSizeBytes: 1024,
          estimatedRows: {
            candles: 200000,
            decisions: 5000,
            trades: 12,
            positions: 3
          }
        };
      },
      ...dashboardOverrides
    },
    runtimeStatus: new RuntimeStatusRepository(pool, { logger })
  };
}

async function withServer(options, run) {
  const server = createApiServer({
    readiness: { async check() { return true; } },
    getOperationalHealth: () => ({}),
    authenticationProvider: trustedAuthenticationProvider,
    logger: { info() {}, error() {} },
    ...options
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) =>
      error ? reject(error) : resolve()));
  }
}

test("repositories select explicit columns with bounded parameterized queries", async () => {
  const pool = createPool();
  const repositories = createRepositories(pool);

  assert.deepEqual(await repositories.watchedMarkets.listEnabled(), markets);
  assert.equal((await repositories.watchedMarkets.findEnabledBySymbol("BTC-EUR")).symbol, "BTC-EUR");
  assert.equal((await repositories.marketData.findForEnabledSymbol("BTC-EUR")).price, 90000.25);
  assert.equal((await repositories.marketData.listForEnabledMarkets(markets))[0].volume, 10.5);
  assert.equal((await repositories.marketData.listCandles("BTC-EUR", "1m"))[0].close, 90000);
  assert.equal((await repositories.aiDecisions.listRecent())[0].confidence, 72.5);
  assert.equal((await repositories.aiDecisions.listLatestForEnabledMarkets())[0].symbol, "BTC-EUR");
  assert.equal((await repositories.runtimeStatus.getStatus()).status, "ANALYZING");

  const statements = pool.queries
    .map(({ sql }) => sql.trim())
    .filter((sql) => sql !== "BEGIN READ ONLY" && sql !== "COMMIT");
  assert.ok(statements.every((sql) => /^\s*SELECT\b/i.test(sql)));
  assert.ok(statements.every((sql) => !/\bSELECT\s+\*/i.test(sql)));
  assert.ok(statements.every((sql) => /\bLIMIT\s+\$\d+/i.test(sql)));
  assert.ok(pool.queries.some(({ values }) => values.includes("BTC-EUR")));
  assert.ok(pool.queries.every(({ sql }) =>
    sql === "BEGIN READ ONLY" || sql === "COMMIT" || /^\s*SELECT\b/i.test(sql)));
});

test("watched market repository caps its enabled-market query", async () => {
  const pool = createPool();
  await new WatchedMarketsRepository(pool).listEnabled();
  const query = pool.queries.find(({ sql }) =>
    sql.includes('FROM public."AI_Crypto_Bot_Watched_Markets"'));
  assert.equal(query.values[0], MAX_ENABLED_MARKETS + 1);
});

test("GET /api/v1/markets returns only existing enabled watched markets", async () => {
  const pool = createPool({
    marketRows: [markets[0], { ...markets[1], enabled: false }]
  });
  await withServer({ dataRepositories: createRepositories(pool) }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/markets`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      data: { count: 1, items: [markets[0]] }
    });
    assert.equal(pool.queries.some(({ sql }) => /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER)\b/i.test(sql)), false);
  });
});

test("GET /api/v1/market validates symbol, interval, limit, and tracked state", async () => {
  const pool = createPool();
  await withServer({ dataRepositories: createRepositories(pool) }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/market?symbol=BTC-EUR`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      data: {
        symbol: "BTC-EUR",
        interval: "1m",
        marketData: {
          ...marketDataRows[0],
          price: 90000.25,
          volume: 10.5,
          daily_change: 2.25,
          high_24h: 92000,
          low_24h: 88000
        },
        candles: [{
          ...candleRows[0],
          open: 89900,
          high: 90100,
          low: 89800,
          close: 90000,
          volume: 0.5
        }],
        refreshStatus: "read-only"
      }
    });
    const candleQuery = pool.queries.find(({ sql }) =>
      sql.includes('FROM public."AI_Crypto_Bot_Candles"'));
    assert.deepEqual(candleQuery.values, ["BTC-EUR", "1m", 200]);
  });

  await withServer({
    dataRepositories: createRepositories(createPool({
      marketRows: [markets[0], { ...markets[1], enabled: false }]
    }))
  }, async (baseUrl) => {
    const cases = [
      ["/api/v1/market", 400, "INVALID_MARKET"],
      ["/api/v1/market?symbol=btc-eur", 400, "INVALID_MARKET"],
      ["/api/v1/market?symbol=BTC-EUR&interval=2m", 400, "INVALID_INTERVAL"],
      ["/api/v1/market?symbol=BTC-EUR&limit=501", 400, "INVALID_LIMIT"],
      ["/api/v1/market?symbol=BTC-EUR&limit=1&limit=2", 400, "INVALID_QUERY"],
      ["/api/v1/market?symbol=ETH-EUR", 404, "MARKET_NOT_TRACKED"],
      ["/api/v1/market?symbol=NOPE-EUR", 404, "MARKET_NOT_TRACKED"]
    ];
    for (const [path, status, code] of cases) {
      const response = await fetch(`${baseUrl}${path}`);
      assert.equal(response.status, status, path);
      assert.equal((await response.json()).error.code, code);
    }
  });
});

test("data endpoints fail closed when no authentication provider is configured", async () => {
  const pool = createPool();
  await withServer({
    dataRepositories: createRepositories(pool),
    authenticationProvider: { async authenticate() { return null; } }
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/markets`);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error.code, "UNAUTHENTICATED");
    assert.equal(pool.queries.length, 0);
  });
});

test("dashboard data routes allow anonymous read-only access when Access is disabled", async () => {
  const pool = createPool();
  await withServer({
    dataRepositories: createRepositories(pool),
    authenticationProvider: undefined,
    cloudflareAccess: { enabled: false },
    allowedOrigins: ["https://dashboard.example.com"]
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/markets`, {
      headers: { Origin: "https://dashboard.example.com" }
    });
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get("access-control-allow-origin"),
      "https://dashboard.example.com"
    );
    assert.deepEqual(await response.json(), {
      data: { count: markets.length, items: markets }
    });
    assert.ok(pool.queries.every(({ sql }) => sql !== "BEGIN READ WRITE"));
    const write = await fetch(`${baseUrl}/api/v1/markets`, { method: "POST" });
    assert.equal(write.status, 405);
  });
});

test("market endpoint accepts empty snapshot/candle sets for an enabled market", async () => {
  const pool = createPool({ snapshots: [], candles: [] });
  await withServer({ dataRepositories: createRepositories(pool) }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/market?symbol=BTC-EUR&interval=1d&limit=10`);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, {
      symbol: "BTC-EUR",
      interval: "1d",
      marketData: null,
      candles: [],
      refreshStatus: "read-only"
    });
  });
});

test("agent status preserves its existing status envelope and returns null for missing or unknown status", async () => {
  for (const [statusRowValue, expected] of [
    [statusRow, "ANALYZING"],
    [{ ...statusRow, status: "UNKNOWN" }, null],
    [null, null]
  ]) {
    const pool = createPool({ status: statusRowValue });
    await withServer({ dataRepositories: createRepositories(pool) }, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/v1/agent-status`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { data: { status: expected } });
    });
  }
});

test("AI decision history is paginated and includes reasoning and indicators", async () => {
  const history = [
    { ...decisionRows[0], reason: "Recent decision", indicators: { rsi: 54 } },
    {
      ...decisionRows[0],
      id: "00000000-0000-0000-0000-000000000011",
      symbol: "ETH-EUR",
      reason: "Earlier decision",
      indicators: { rsi: 48 }
    }
  ];
  const pool = createPool({ decisions: history });
  await withServer({ dataRepositories: createRepositories(pool) }, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=ai-history&page=2&pageSize=1`
    );
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, {
      page: 2,
      pageSize: 1,
      totalCount: 2,
      totalPages: 2,
      items: [{
        ...history[1],
        confidence: 72.5
      }]
    });
    const select = pool.queries.find(({ sql }) =>
      sql.includes('FROM public."AI_Crypto_Bot_AI_Decisions"')
      && sql.includes("OFFSET $2"));
    assert.deepEqual(select.values, [1, 1]);
  });

  await withServer({ dataRepositories: createRepositories(createPool()) }, async (baseUrl) => {
    for (const query of ["page=0", "pageSize=0", "pageSize=101"]) {
      const response = await fetch(
        `${baseUrl}/api/v1/dashboard-data?view=ai-history&${query}`
      );
      assert.equal(response.status, 400, query);
      assert.equal((await response.json()).error.code, "INVALID_QUERY", query);
    }
  });
});

test("market summary and dashboard expose bounded stored data without synthesizing absent dashboard metrics", async () => {
  const pool = createPool();
  await withServer({
    dataRepositories: createRepositories(pool),
    now: () => new Date("2026-11-10T19:00:00.000Z")
  }, async (baseUrl) => {
    const summary = await fetch(`${baseUrl}/api/v1/market-summary`);
    assert.equal(summary.status, 200);
    const scanner = (await summary.json()).data.scanner;
    assert.equal(scanner.activeMarkets, 2);
    assert.equal(scanner.generatedAt, "2026-11-10T19:00:00.000Z");
    assert.equal(scanner.marketsWithFreshData, 0);
    assert.equal(scanner.marketsWithDecisions, 1);
    assert.equal(scanner.timeframes["24h"].aiOpportunities[0].symbol, "BTC-EUR");

    const dashboard = await fetch(`${baseUrl}/api/v1/dashboard-data`);
    assert.equal(dashboard.status, 200);
    const body = await dashboard.json();
    assert.equal(body.data.generatedAt, "2026-11-10T19:00:00.000Z");
    assert.deepEqual(body.data.agentStatus, statusRow);
    assert.equal(body.data.watchedMarkets.count, 2);
    assert.equal(body.data.aiDecisions.count, 1);
    assert.deepEqual(body.data.nearBuyMarkets, {
      count: 1,
      items: [{ symbol: "BTC-EUR" }]
    });
    assert.equal(body.data.marketData.count, 1);
    assert.equal(body.data.portfolio.count, 0);
    assert.equal(body.data.openPositions.count, 0);
    assert.deepEqual(body.data.shadowExitScenarios, {
      status: "AVAILABLE",
      positions: []
    });
    assert.equal(body.data.recentTrades.count, 0);
    assert.equal(body.data.emergencyState.status, "NORMAL");
    assert.deepEqual(body.data.tradingRegime, { regimeAvailable: true, regimeBullish: false });
    assert.equal(body.data.latestRejectedTrade.reason, "COOLDOWN_ACTIVE");
  });
});

test("dashboard hides Near Buy candidates when their latest signal is weak or stale", async () => {
  const weakDecision = {
    ...decisionRows[0],
    indicators: {
      marketStrength: 14,
      directionalAlignment: true,
      dataQuality: { sufficientForDirectionalSignal: true }
    }
  };
  await withServer({
    dataRepositories: createRepositories(createPool({ decisions: [weakDecision] })),
    now: () => new Date("2026-11-10T19:00:00.000Z")
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/dashboard-data`);
    const body = await response.json();
    assert.deepEqual(body.data.nearBuyMarkets, { count: 0, items: [] });
  });

  await withServer({
    dataRepositories: createRepositories(createPool()),
    now: () => new Date("2026-11-10T19:10:01.000Z")
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/dashboard-data`);
    const body = await response.json();
    assert.deepEqual(body.data.nearBuyMarkets, { count: 0, items: [] });
  });
});

test("shadow-exit dashboard read failures are explicit without failing dashboard data", async () => {
  const pool = createPool();
  await withServer({
    dataRepositories: createRepositories(pool, { error() {} }, {
      async getShadowExitScenarios() {
        throw new RepositoryUnavailableError(new Error("permission denied"));
      }
    })
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/dashboard-data`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.data.shadowExitScenarios, {
      status: "UNAVAILABLE",
      positions: []
    });
    assert.equal(body.data.portfolio.count, 0);
  });
});

test("analytics endpoint returns the page's chart and metric contract", async () => {
  const now = new Date("2026-11-10T19:00:00.000Z");
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: { starting_balance: 10000, portfolio_value: 10100 },
    positions: [{ symbol: "BTC-EUR", status: "OPEN", unrealized_pnl: 10 }],
    trades: [{
      id: "trade-1",
      ai_decision_id: "decision-1",
      symbol: "BTC-EUR",
      side: "SELL",
      price: 51000,
      quantity: 0.01,
      fees: 0.25,
      realized_pnl: 5,
      created_at: "2026-11-10T18:30:00.000Z"
    }],
    decisions: [{
      id: "decision-1",
      symbol: "BTC-EUR",
      decision: "SELL",
      confidence: 82,
      strategy_name: null,
      strategy_version: null,
      created_at: "2026-11-10T18:00:00.000Z"
    }],
    snapshots: [{
      id: "snapshot-1",
      portfolio_id: "portfolio-1",
      snapshot_order: "1",
      portfolio_value: 10100,
      available_balance: 8000,
      open_positions: 1,
      captured_at: "2026-11-10T18:00:00.000Z"
    }]
  });
  let requestedPeriod;
  let recommendationHistoryCountRequests = 0;
  const repositories = createRepositories(createPool(), undefined, {
    async getAnalytics(options) {
      requestedPeriod = options.period;
      return analytics;
    },
    async getRecommendationHistoryExportCount() {
      recommendationHistoryCountRequests += 1;
      throw new Error("Recommendation-history export counts must not block Analytics.");
    }
  });

  await withServer({ dataRepositories: repositories }, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=analytics&period=30d`
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(requestedPeriod, "30d");
    assert.equal(body.data.period, "30d");
    assert.ok(body.data.tradePerformance);
    assert.ok(body.data.aiPerformance);
    assert.ok(Array.isArray(body.data.aiPerformance.confidenceBuckets));
    assert.ok(body.data.aiPerformance.actions.BUY);
    assert.equal(body.data.aiPerformance.bySymbol[0].label, "BTC-EUR");
    assert.equal(body.data.aiPerformance.bySymbol[0].netPnl, 5);
    assert.ok(Array.isArray(body.data.portfolio.equityCurve));
    assert.ok(Array.isArray(body.data.portfolio.drawdownHistory));
    assert.ok(Array.isArray(body.data.portfolio.dailyPerformance));
    assert.ok(body.data.exportCounts);
    assert.equal(recommendationHistoryCountRequests, 0);
    assert.equal(Object.hasOwn(body.data.exportCounts, "recommendation-history"), false);
  });
});

test("analytics and recommendations endpoints handle recommendation generator inputs", async () => {
  const now = new Date("2026-11-10T19:00:00.000Z");
  const decisions = Array.from({ length: 12 }, (_, index) => ({
    id: `decision-${index}`,
    symbol: "BTC-EUR",
    decision: "SELL",
    confidence: index < 10 ? 72 : 82,
    strategy_name: index < 10 ? "Weak" : "Better",
    strategy_version: "1.0",
    created_at: new Date(now.getTime() - (12 - index) * 60000).toISOString()
  }));
  const trades = decisions.map((decision, index) => ({
    id: `trade-${index}`,
    ai_decision_id: decision.id,
    symbol: decision.symbol,
    side: "SELL",
    price: 100,
    quantity: 1,
    fees: 0,
    realized_pnl: index < 10 ? -10 : 10,
    created_at: decision.created_at
  }));
  const snapshots = Array.from({ length: 10 }, (_, index) => ({
    id: `snapshot-${index}`,
    portfolio_id: "portfolio-1",
    snapshot_order: String(index + 1),
    portfolio_value: index < 9 ? 1000 : 900,
    available_balance: index < 9 ? 1000 : 900,
    open_positions: 0,
    captured_at: new Date(now.getTime() - (10 - index) * 86400000).toISOString()
  }));
  const analytics = buildDashboardAnalytics({
    period: "30d",
    now,
    portfolio: { starting_balance: 1000, portfolio_value: 900 },
    positions: [],
    trades,
    decisions,
    snapshots
  });
  const repositories = createRepositories(createPool(), undefined, {
    async getAnalytics() {
      return analytics;
    }
  });

  await withServer({ dataRepositories: repositories }, async (baseUrl) => {
    const analyticsResponse = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=analytics&period=30d`
    );
    assert.equal(analyticsResponse.status, 200);
    const analyticsBody = await analyticsResponse.json();
    assert.equal(analyticsBody.data.exportCounts.recommendations, 3);
    assert.equal(analytics.aiPerformance.confidenceBuckets[0].tradeCount, 10);
    assert.equal(
      analytics.aiPerformance.strategies.find(({ label }) => label.startsWith("Weak")).tradeCount,
      10
    );
    assert.equal(analytics.portfolio.snapshotCount, 10);
    assert.equal(analytics.portfolio.maxDrawdown, 10);

    const recommendationsResponse = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=recommendations&period=30d`
    );
    assert.equal(recommendationsResponse.status, 200);
    const recommendationsBody = await recommendationsResponse.json();
    assert.equal(recommendationsBody.data.analysisPeriod, "30d");
    assert.equal(recommendationsBody.data.insufficientData, false);
    assert.equal(recommendationsBody.data.recommendations.length, 3);
    assert.equal(recommendationsBody.data.categories.length, 5);
    assert.ok(recommendationsBody.data.recommendations.every((item) =>
      item.confidenceLevel && item.supportingSampleSize !== undefined
      && item.lastGenerationTimestamp && item.historicalTrend && item.limitations.length));

    const historyResponse = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=analytics-history&period=30d`
    );
    assert.equal(historyResponse.status, 200);
    assert.deepEqual((await historyResponse.json()).data.items, []);

    const bundleResponse = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=analysis-bundle&period=30d&limit=50`
    );
    assert.equal(bundleResponse.status, 200);
    const bundleBody = await bundleResponse.json();
    assert.equal(bundleBody.data.manifest.requestedRange.timezone, "UTC");
    assert.deepEqual(bundleBody.data.manifest.activeMarkets, ["BTC-EUR", "ETH-EUR"]);
    assert.equal(bundleBody.data.manifest.tradingMode, "PAPER");
    assert.equal(bundleBody.data.manifest.liveTradingEnabled, false);
    assert.equal(bundleBody.data.manifest.riskSettings.feeRate, 0.0025);
    assert.equal(
      bundleBody.data.manifest.riskSettings.strategyAllocations.regularStrategies.portfolioReserveEuro,
      1500
    );
    assert.equal(bundleBody.data.manifest.riskSettings.strategyAllocations.meanRev, undefined);
  });
});

test("full-history export routes return a fixed manifest and bounded source pages", async () => {
  const asOf = "2026-11-12T20:00:00.000Z";
  const repositories = createRepositories(createPool());
  await withServer({ dataRepositories: repositories, now: () => new Date(asOf) }, async (baseUrl) => {
    const manifestResponse = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=analysis-export-manifest`
    );
    assert.equal(manifestResponse.status, 200);
    const manifest = (await manifestResponse.json()).data;
    assert.equal(manifest.formatVersion, "cryptopulse-analysis-export-v4");
    assert.equal(manifest.candleSelectionMode, "trades-and-linked-decisions");
    assert.equal(manifest.asOf, asOf);
    assert.deepEqual(manifest.activeMarkets, ["BTC-EUR", "ETH-EUR"]);
    assert.equal(manifest.tradingMode, "PAPER");
    assert.equal(manifest.liveTradingEnabled, false);
    assert.equal(manifest.riskSettings.feeRate, 0.0025);
    assert.deepEqual(manifest.riskSettings.strategyAllocations.trendPullback, { maxOpenPositions: 8 });

    const params = new URLSearchParams({
      view: "analysis-export-page",
      source: "trades",
      asOf
    });
    const pageResponse = await fetch(`${baseUrl}/api/v1/dashboard-data?${params}`);
    assert.equal(pageResponse.status, 200);
    const page = (await pageResponse.json()).data;
    assert.equal(page.source, "trades");
    assert.equal(page.asOf, asOf);
    assert.deepEqual(page.items, []);
    assert.equal(page.hasMore, false);

    for (const invalidQuery of [
      "view=analysis-export-page&source=unknown&asOf=2026-11-12T20%3A00%3A00.000Z",
      "view=analysis-export-page&source=trades&asOf=invalid",
      "view=analysis-export-page&source=trades&asOf=2026-11-12T20%3A00%3A00.000Z&cursor=!"
    ]) {
      const response = await fetch(`${baseUrl}/api/v1/dashboard-data?${invalidQuery}`);
      assert.equal(response.status, 400);
    }
  });
});

test("analytics failures retain a safe diagnostic linked to the response request ID", async () => {
  const logs = [];
  const repositories = createRepositories(createPool(), undefined, {
    async getAnalytics() {
      throw new RepositoryDataError("analytics decisions exceed the bounded query limit");
    }
  });
  await withServer({
    dataRepositories: repositories,
    logger: {
      info() {},
      error(message) { logs.push(JSON.parse(message)); }
    }
  }, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=analytics&period=30d`
    );
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error.code, "ANALYTICS_UNAVAILABLE");
    const diagnostic = logs.find(({ event }) => event === "dashboard_repository_failed");
    assert.equal(diagnostic.requestId, body.error.requestId);
    assert.equal(diagnostic.view, "analytics");
    assert.equal(diagnostic.reason, "analytics decisions exceed the bounded query limit");
  });
});

test("the benchmark view validates weeks and returns the repository result", async () => {
  const repositories = createRepositories(createPool(), undefined, {
    async getWeeklyBenchmark({ weeks }) {
      return { calculationVersion: "benchmark-1.0", weeks, windows: [], summary: {}, notes: [] };
    }
  });
  await withServer({ dataRepositories: repositories }, async (baseUrl) => {
    const ok = await fetch(`${baseUrl}/api/v1/dashboard-data?view=benchmark&weeks=8`);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).data.weeks, 8);
    const tooMany = await fetch(`${baseUrl}/api/v1/dashboard-data?view=benchmark&weeks=99`);
    assert.equal(tooMany.status, 400);
  });
});

test("recommendation-history CSV exports stored generated insights rather than recomputing them", async () => {
  const repositories = createRepositories(createPool(), undefined, {
    async getAnalyticsRunHistory() {
      return {
        items: [{
          id: "run-1",
          calculationVersion: "phase-11.1",
          period: "30d",
          periodStart: "2026-10-01T00:00:00.000Z",
          periodEnd: "2026-10-31T00:00:00.000Z",
          generatedAt: "2026-10-31T00:00:00.000Z",
          insights: {
            recommendations: [{
              category: "Market Selection",
              title: "Review BTC-EUR",
              confidenceLevel: "Preliminary",
              supportingSampleSize: 10,
              historicalTrend: { direction: "INCREASING" },
              metrics: [{ label: "Realized P&L", value: -1, format: "currency" }],
              limitations: ["Advisory only."]
            }]
          }
        }],
        limit: 100,
        truncated: false
      };
    }
  });
  await withServer({ dataRepositories: repositories }, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=export&type=recommendation-history&period=30d`
    );
    assert.equal(response.status, 200);
    const csv = await response.text();
    assert.match(csv, /run-1/);
    assert.match(csv, /Review BTC-EUR/);
    assert.match(csv, /INCREASING/);
    assert.match(csv, /Advisory only/);
  });
});

test("trade history endpoint normalizes browser side filters and returns pagination data", async () => {
  let requested;
  const history = {
    page: 2,
    pageSize: 25,
    totalCount: 26,
    totalPages: 2,
    items: [{
      id: "trade-1",
      symbol: "BTC-EUR",
      side: "SELL",
      price: 51000,
      quantity: 0.01,
      fees: 0.25,
      realized_pnl: 9,
      created_at: "2026-11-10T18:00:00.000Z"
    }],
    stats: {
      closedTrades: 1,
      winningTrades: 1,
      losingTrades: 0,
      averageProfit: 9,
      averageLoss: null,
      bestTrade: 9,
      worstTrade: 9
    }
  };
  const repositories = createRepositories(createPool(), undefined, {
    async getTradeHistory(options) {
      requested = options;
      return history;
    }
  });

  await withServer({ dataRepositories: repositories }, async (baseUrl) => {
    const response = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=trade-history&page=2&side=sell&period=7d&search=BTC&sort=pnl-low`
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual({
      page: body.data.page,
      pageSize: body.data.pageSize,
      totalCount: body.data.totalCount,
      totalPages: body.data.totalPages,
      itemCount: body.data.items.length
    }, {
      page: 2,
      pageSize: 25,
      totalCount: 26,
      totalPages: 2,
      itemCount: 1
    });
    assert.equal(requested.page, 2);
    assert.equal(requested.side, "SELL");
    assert.equal(requested.period, "7d");
    assert.equal(requested.search, "BTC");
    assert.equal(requested.sort, "pnl-low");
    assert.ok(requested.now instanceof Date);
  });
});

test("export routes provide bounded counts and read-only CSV output", async () => {
  const pool = createPool();
  await withServer({
    dataRepositories: createRepositories(pool),
    now: () => new Date("2026-11-10T19:00:00.000Z")
  }, async (baseUrl) => {
    const countResponse = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=export-count&type=trades&period=7d`
    );
    assert.equal(countResponse.status, 200);
    assert.deepEqual(await countResponse.json(), {
      data: { exportType: "trades", period: "7d", recordCount: 1 }
    });

    const csvResponse = await fetch(
      `${baseUrl}/api/v1/dashboard-data?view=export&type=trades&period=7d`
    );
    assert.equal(csvResponse.status, 200);
    assert.match(csvResponse.headers.get("content-type"), /text\/csv/);
    assert.equal(csvResponse.headers.get("x-export-record-count"), "1");
    const csv = await csvResponse.text();
    assert.match(csv, /Date,Symbol,Action,Entry Price/);
    assert.match(csv, /BTC-EUR,BUY,90000\.25,0\.5/);
    assert.equal(pool.queries.some(({ sql }) => /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(sql)), false);
  });
});

test("monitoring route returns runtime, system, and estimated database metrics", async () => {
  const pool = createPool();
  await withServer({
    dataRepositories: createRepositories(pool),
    getOperationalHealth: () => ({
      status: "healthy",
      positionExitMonitor: {
        status: "COMPLETED",
        checkedAt: "2026-11-10T18:59:00.000Z",
        positionsChecked: 2,
        automaticExits: 1,
        reason: null
      }
    }),
    getSystemMetrics: async () => ({
      model: "Raspberry Pi 5 Model B Rev 1.0",
      cpuUsagePercent: 12.5,
      loadAverage: [0.1, 0.2, 0.3],
      memory: { totalBytes: 1000, availableBytes: 400, usedPercent: 60 },
      temperatureC: 42.5,
      disk: { totalBytes: 2000, usedBytes: 1000, availableBytes: 500, usedPercent: 75 }
    }),
    now: () => new Date("2026-11-10T19:00:00.000Z")
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/v1/monitoring`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.data, {
      server: "online",
      postgresql: "online",
      database: "online",
      diskUsage: 75,
      databaseSize: "1.0 KB",
      lastHealthCheck: "2026-11-10T19:00:00.000Z",
      runtime: {
        status: "healthy",
        positionExitMonitor: {
          status: "COMPLETED",
          checkedAt: "2026-11-10T18:59:00.000Z",
          positionsChecked: 2,
          automaticExits: 1,
          reason: null
        }
      },
      system: {
        model: "Raspberry Pi 5 Model B Rev 1.0",
        cpuUsagePercent: 12.5,
        loadAverage: [0.1, 0.2, 0.3],
        memory: { totalBytes: 1000, availableBytes: 400, usedPercent: 60 },
        temperatureC: 42.5,
        disk: { totalBytes: 2000, usedBytes: 1000, availableBytes: 500, usedPercent: 75 }
      },
      databaseSizeBytes: 1024,
      tableRowsAreEstimated: true,
      tableCounts: { candles: 200000, decisions: 5000, trades: 12, positions: 3 },
      stages: null,
      agentStatus: "ANALYZING"
    });
    assert.equal(pool.queries.some(({ sql }) => /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(sql)), false);
  });
});

test("data endpoints reject unknown query parameters and map database failures to safe 503s", async () => {
  const pool = createPool({ failOn: "AI_Crypto_Bot_Watched_Markets" });
  await withServer({ dataRepositories: createRepositories(pool) }, async (baseUrl) => {
    const invalid = await fetch(`${baseUrl}/api/v1/markets?enabled=false`);
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error.code, "INVALID_QUERY");

    const unavailable = await fetch(`${baseUrl}/api/v1/markets`);
    const body = await unavailable.json();
    assert.equal(unavailable.status, 503);
    assert.equal(body.error.code, "MARKETS_UNAVAILABLE");
    assert.equal(JSON.stringify(body).includes("credentials"), false);
    assert.equal(JSON.stringify(body).includes("SELECT"), false);
  });
});

test("agent status reports the start of a running cycle only while one is in progress", async () => {
  const slot = "2026-12-14T15:00:00.000Z";
  for (const [statusRowValue, expected] of [
    [{ ...statusRow, status: "ACTIVE", is_analyzing: false, last_run: "2026-12-14T14:55:00.000Z", updated_at: slot },
      { status: "ACTIVE", cycleStartedAt: slot }],
    [{ ...statusRow, status: "ANALYZING", last_run: null, updated_at: slot },
      { status: "ANALYZING", cycleStartedAt: slot }],
    [{ ...statusRow, status: "ACTIVE", last_run: slot, updated_at: slot }, { status: "ACTIVE" }],
    [{ ...statusRow, status: "STOPPED", last_run: "2026-12-14T14:55:00.000Z", updated_at: slot }, { status: "STOPPED" }]
  ]) {
    const pool = createPool({ status: statusRowValue });
    await withServer({ dataRepositories: createRepositories(pool) }, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/v1/agent-status`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { data: expected });
    });
  }
});

test("agent status adds the sanitized error message only while the status is ERROR", async () => {
  for (const [statusRowValue, expected] of [
    [
      { ...statusRow, status: "ERROR", error_message: "Runtime cycle failed during ai-analysis (POSTGRES_READ_FAILED)." },
      {
        status: "ERROR",
        errorMessage: "Runtime cycle failed during ai-analysis (POSTGRES_READ_FAILED).",
        updatedAt: new Date(capturedAt).toISOString()
      }
    ],
    [{ ...statusRow, status: "ERROR", error_message: "token=abc@secret" }, { status: "ERROR" }],
    [{ ...statusRow, status: "ACTIVE", error_message: "Runtime cycle failed during ai-analysis (X)." }, { status: "ACTIVE" }]
  ]) {
    const pool = createPool({ status: statusRowValue });
    await withServer({ dataRepositories: createRepositories(pool) }, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/v1/agent-status`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { data: expected });
    });
  }
});

test("strategy switches: readers see them, only a signed-in operator with a CSRF token can change them", async () => {
  const saved = [];
  let view = [
    { key: "deep-dip", name: "Deep Dip", interval: "15m", version: "3.4.0-deep-dip", enabled: true, changedAt: null, reason: null }
  ];
  const strategySwitches = {
    async read() { return view; },
    async set(change) {
      saved.push(change);
      view = view.map((item) => item.key === change.strategyKey ? { ...item, enabled: change.enabled } : item);
      return true;
    }
  };
  const operatorProvider = {
    async authenticate(request) {
      if (request.headers.cookie === "reader") {
        return { principal: { subject: "reader-user", roles: ["reader"] }, session: { csrfToken: "csrf-token-value" } };
      }
      return { principal: { subject: "dashboard-admin", roles: ["admin"] }, session: { csrfToken: "csrf-token-value" } };
    }
  };
  const origin = "https://dashboard.example";
  await withServer({
    dataRepositories: { ...createRepositories(createPool()), strategySwitches },
    authenticationProvider: operatorProvider,
    allowedOrigins: [origin]
  }, async (baseUrl) => {
    const url = `${baseUrl}/api/v1/strategy-switches`;
    const put = (headers, body) => fetch(url, {
      method: "PUT",
      headers: { "content-type": "application/json", origin, ...headers },
      body: JSON.stringify(body)
    });

    const read = await fetch(url);
    assert.equal(read.status, 200);
    assert.equal((await read.json()).data.strategies[0].enabled, true);

    assert.equal((await put({}, { strategy: "deep-dip", enabled: false })).status, 403, "CSRF token required");
    assert.equal((await put({ cookie: "reader", "x-csrf-token": "csrf-token-value" },
      { strategy: "deep-dip", enabled: false })).status, 403, "readers cannot write");
    assert.equal((await put({ "x-csrf-token": "csrf-token-value" },
      { strategy: "not-a-strategy", enabled: false })).status, 400);
    assert.equal(saved.length, 0);

    const response = await put({ "x-csrf-token": "csrf-token-value" }, { strategy: "deep-dip", enabled: false });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.strategies[0].enabled, false);
    assert.deepEqual(saved, [{
      strategyKey: "deep-dip", enabled: false, reason: null, changedBy: "dashboard-admin"
    }]);
  });
});

test("AI Trader limits: readers see them, only a signed-in operator with a CSRF token can change them", async () => {
  const saved = [];
  const aiTrader = {
    async status() { return { enabled: true, maxCallsPerDay: 30 }; },
    async saveSettings(change, changedBy) { saved.push({ change, changedBy }); return { enabled: true, maxCallsPerDay: change.maxCallsPerDay }; }
  };
  const provider = {
    async authenticate(request) {
      return { principal: { subject: request.headers.cookie === "reader" ? "r" : "dashboard-admin",
        roles: [request.headers.cookie === "reader" ? "reader" : "admin"] }, session: { csrfToken: "csrf-token-value" } };
    }
  };
  const origin = "https://dashboard.example";
  await withServer({
    dataRepositories: { ...createRepositories(createPool()), aiTrader },
    authenticationProvider: provider, allowedOrigins: [origin]
  }, async (baseUrl) => {
    const url = `${baseUrl}/api/v1/ai-trader-settings`;
    const put = (headers, body) => fetch(url, { method: "PUT",
      headers: { "content-type": "application/json", origin, ...headers }, body: JSON.stringify(body) });
    assert.equal((await (await fetch(url)).json()).data.aiTrader.maxCallsPerDay, 30);
    assert.equal((await put({}, { maxCallsPerDay: 10 })).status, 403, "CSRF token required");
    assert.equal((await put({ cookie: "reader", "x-csrf-token": "csrf-token-value" }, { maxCallsPerDay: 10 })).status, 403);
    assert.equal((await put({ "x-csrf-token": "csrf-token-value" }, { maxCallsPerDay: 1000 })).status, 400);
    assert.equal((await put({ "x-csrf-token": "csrf-token-value" }, { enabled: true })).status, 400);
    assert.equal(saved.length, 0);
    const ok = await put({ "x-csrf-token": "csrf-token-value" }, { maxCallsPerDay: 10 });
    assert.equal(ok.status, 200);
    assert.deepEqual(saved, [{ change: { maxCallsPerDay: 10 }, changedBy: "dashboard-admin" }]);
  });
});

test("the dashboard reports the AI Trader status, and survives an unreadable one", async () => {
  const status = { enabled: true, provider: "anthropic", model: "claude-sonnet-5-5", thinking: false,
    today: { calls: 2, inputTokens: 5000, outputTokens: 900, costUsd: 0.02 }, lastRun: null, recentRuns: [] };
  for (const [aiTrader, expected] of [
    [{ async status() { return status; } }, status],
    [{ async status() { throw Object.assign(new Error("db down"), { code: "ECONNREFUSED" }); } },
      { enabled: false, reason: "STATUS_UNAVAILABLE", unavailable: true }],
    [undefined, { enabled: false, reason: "NOT_CONFIGURED" }]
  ]) {
    await withServer({
      dataRepositories: { ...createRepositories(createPool()), ...(aiTrader ? { aiTrader } : {}) }
    }, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/v1/dashboard-data`);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.deepEqual(body.data.aiTrader, expected);
      assert.deepEqual(body.data.strategySwitches.map(({ key }) => key).includes("ai-trader"), true);
    });
  }
});
