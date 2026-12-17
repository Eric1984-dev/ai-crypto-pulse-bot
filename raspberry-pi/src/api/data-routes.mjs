import { ApiError } from "./api-error.mjs";
import {
  requireAuthenticated,
  requireDashboardReadAccess
} from "../auth/authentication-middleware.mjs";
import {
  AiTraderSettingsValidationError,
  validateAiTraderSettingsRequest
} from "../services/ai-trader-settings.mjs";
import {
  buildStrategySwitchView,
  StrategySwitchValidationError,
  validateStrategySwitchRequest
} from "../services/strategy-switches.mjs";
import { buildMarketScannerSummary } from "../../../lib/market-scanner.mjs";
import { createAnalyticsInsights } from "../services/analytics-insights.mjs";
import { PAPER_TRADING_RULES } from "../services/paper-trading-service.mjs";
import {
  getAnalyticsExportCounts,
  getAnalyticsExportRows,
  isAnalyticsExportType
} from "../../../lib/analytics-exports.mjs";
import {
  ANALYSIS_EXPORT_SOURCE_TYPES
} from "../repositories/dashboard-repository.mjs";
import {
  EXPORT_DEFINITIONS,
  streamCsvRows
} from "../../../lib/dashboard-exports.mjs";
import {
  MAX_CANDLE_ROWS,
  SUPPORTED_CANDLE_INTERVALS
} from "../repositories/market-data-repository.mjs";
import {
  RepositoryDataError,
  RepositoryUnavailableError
} from "../repositories/postgres-read.mjs";
import { MAX_ENABLED_MARKETS } from "../repositories/watched-markets-repository.mjs";
import { validateEnabledWatchedMarkets } from "../services/watched-markets.mjs";
import { validateQuery } from "./request-validation.mjs";
import { SUPPORTED_DASHBOARD_ANALYTICS_PERIODS } from "../services/dashboard-analytics.mjs";
import { collectSystemMetrics } from "../monitoring/system-metrics.mjs";
import {
  buildCrashReboundWatch,
  CRASH_REBOUND_WATCH_MAX_AGE_MS
} from "../services/crash-rebound-watch.mjs";
import {
  CRASH_REBOUND_RULES,
  CRASH_REBOUND_STRATEGY_VERSION,
  DEEP_DIP_STRATEGY_VERSION,
  SQUEEZE_BREAKOUT_STRATEGY_VERSION,
  TREND_PULLBACK_STRATEGY_VERSION
} from "../services/paper-strategy-engine.mjs";
import {
  buildDeepDipWatch,
  buildSqueezeBreakoutWatch,
  buildTrendPullbackWatch,
  STRATEGY_WATCH_MAX_AGE_MS
} from "../services/strategy-watch.mjs";

export const DATA_PATHS = Object.freeze({
  markets: "/api/v1/markets",
  market: "/api/v1/market",
  dashboard: "/api/v1/dashboard-data",
  agentStatus: "/api/v1/agent-status",
  marketSummary: "/api/v1/market-summary",
  monitoring: "/api/v1/monitoring",
  strategySwitches: "/api/v1/strategy-switches",
  aiTraderSettings: "/api/v1/ai-trader-settings"
});
const MAX_STRATEGY_SWITCH_BODY_BYTES = 1024;

const STATUS_VALUES = new Set(["ACTIVE", "ANALYZING", "IDLE", "STOPPED", "ERROR"]);
const NEAR_BUY_DECISION_MAX_AGE_MS = 10 * 60 * 1000;
const MARKET_SYMBOL_PATTERN = /^[A-Z0-9]+-EUR$/;
const MARKET_QUERY_SCHEMA = Object.freeze({
  symbol: Object.freeze({}),
  interval: Object.freeze({}),
  limit: Object.freeze({})
});
const TRADE_HISTORY_QUERY_SCHEMA = Object.freeze({
  view: Object.freeze({ validate: (value) => value === "trade-history" }),
  page: Object.freeze({
    validate: (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 1000000,
    parse: Number }),
  side: Object.freeze({
    validate: (value) => ["all", "buy", "sell"].includes(value.toLowerCase()),
    parse: (value) => value.toLowerCase() === "all" ? "all" : value.toUpperCase()
  }),
  period: Object.freeze({ validate: (value) => ["all", "24h", "7d", "30d"].includes(value) }),
  search: Object.freeze({ validate: (value) => value.length <= 80 }),
  sort: Object.freeze({
    validate: (value) => [
      "newest", "oldest", "market", "action", "price-high", "price-low",
      "quantity-high", "quantity-low", "fees-high", "fees-low", "pnl-high", "pnl-low"
    ].includes(value)
  })
});
const AI_HISTORY_QUERY_SCHEMA = Object.freeze({
  view: Object.freeze({ validate: (value) => value === "ai-history" }),
  page: Object.freeze({
    validate: (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 1000000,
    parse: Number }),
  pageSize: Object.freeze({
    validate: (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 100,
    parse: Number })
});
const ANALYTICS_QUERY_SCHEMA = Object.freeze({
  view: Object.freeze({
    validate: (value) =>
      ["analytics", "recommendations", "analytics-history"].includes(value)
  }),
  period: Object.freeze({
    validate: (value) => SUPPORTED_DASHBOARD_ANALYTICS_PERIODS.includes(value)
  })
});
const BENCHMARK_QUERY_SCHEMA = Object.freeze({
  view: Object.freeze({ validate: (value) => value === "benchmark" }),
  weeks: Object.freeze({
    validate: (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 12,
    parse: Number
  })
});
const ANALYSIS_BUNDLE_QUERY_SCHEMA = Object.freeze({
  view: Object.freeze({ validate: (value) => value === "analysis-bundle" }),
  period: Object.freeze({
    validate: (value) => SUPPORTED_DASHBOARD_ANALYTICS_PERIODS.includes(value)
  }),
  limit: Object.freeze({
    validate: (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 1000,
    parse: Number
  })
});
const ANALYSIS_EXPORT_MANIFEST_QUERY_SCHEMA = Object.freeze({
  view: Object.freeze({ validate: (value) => value === "analysis-export-manifest" })
});
const ANALYSIS_EXPORT_PAGE_QUERY_SCHEMA = Object.freeze({
  view: Object.freeze({ validate: (value) => value === "analysis-export-page" }),
  source: Object.freeze({ required: true, validate: (value) => ANALYSIS_EXPORT_SOURCE_TYPES.includes(value) }),
  asOf: Object.freeze({
    required: true,
    validate: (value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
      && Number.isFinite(Date.parse(value))
  }),
  cursor: Object.freeze({ validate: (value) => /^[A-Za-z0-9_-]{1,512}$/.test(value) })
});
const EXPORT_TYPES = Object.freeze([
  ...Object.keys(EXPORT_DEFINITIONS),
  "analytics-summary",
  "trade-analytics",
  "portfolio-analytics",
  "ai-analytics",
  "recommendations",
  "recommendation-history"
]);
const EXPORT_QUERY_SCHEMA = Object.freeze({
  view: Object.freeze({ validate: (value) => ["export", "export-count"].includes(value) }),
  type: Object.freeze({ required: true, validate: (value) => EXPORT_TYPES.includes(value) }),
  period: Object.freeze({
    validate: (value) => [
      "24h", "7d", "30d", "all", "90d", "365d"
    ].includes(value)
  })
});

export function registerDataRoutes(router, repositories, {
  now = () => new Date(),
  getOperationalHealth = () => null,
  getSystemMetrics = collectSystemMetrics,
  logger = console
} = {}) {
  validateRepositories(repositories);

  router.register("GET", DATA_PATHS.markets, async (context) => {
    validateQuery(context.request);
    requireDashboardReadAccess(context);
    const markets = await readRepository(
      () => repositories.watchedMarkets.listEnabled(),
      "MARKETS_UNAVAILABLE",
      "Watched markets are temporarily unavailable."
    );
    validateMarketRows(markets);
    sendJson(context, 200, {
      data: {
        count: markets.length,
        items: markets.map(({ id, symbol, enabled, priority }) => ({
          id,
          symbol,
          enabled,
          priority
        }))
      }
    });
  });

  router.register("GET", DATA_PATHS.market, async (context) => {
    const { symbol, interval, limit } = parseMarketQuery(context.request);
    requireDashboardReadAccess(context);
    const market = await readRepository(
      () => repositories.watchedMarkets.findEnabledBySymbol(symbol),
      "MARKET_DATA_UNAVAILABLE",
      "Stored market data is temporarily unavailable."
    );
    if (!market || market.enabled !== true) {
      throw new ApiError(404, "MARKET_NOT_TRACKED", "The requested market is not enabled.");
    }

    const [marketData, candles] = await readRepository(
      () => Promise.all([
        repositories.marketData.findForEnabledSymbol(symbol),
        repositories.marketData.listCandles(symbol, interval, { limit })
      ]),
      "MARKET_DATA_UNAVAILABLE",
      "Stored market data is temporarily unavailable."
    );
    sendJson(context, 200, {
      data: {
        symbol,
        interval,
        marketData,
        candles,
        refreshStatus: "read-only"
      }
    });
  });

  router.register("GET", DATA_PATHS.dashboard, async (context) => {
    const rawView = new URL(context.request.url || "/", "http://localhost")
      .searchParams.get("view");
    const querySchema = rawView === "export" || rawView === "export-count"
      ? EXPORT_QUERY_SCHEMA
      : rawView === "trade-history"
        ? TRADE_HISTORY_QUERY_SCHEMA
        : rawView === "ai-history"
          ? AI_HISTORY_QUERY_SCHEMA
      : rawView === "benchmark"
        ? BENCHMARK_QUERY_SCHEMA
      : rawView === "analysis-bundle"
        ? ANALYSIS_BUNDLE_QUERY_SCHEMA
      : rawView === "analysis-export-manifest"
        ? ANALYSIS_EXPORT_MANIFEST_QUERY_SCHEMA
      : rawView === "analysis-export-page"
        ? ANALYSIS_EXPORT_PAGE_QUERY_SCHEMA
      : rawView === "analytics" || rawView === "recommendations" || rawView === "analytics-history"
        ? ANALYTICS_QUERY_SCHEMA
        : Object.freeze({});
    const query = validateQuery(context.request, querySchema);
    requireDashboardReadAccess(context);
    if (query.view === "export-count" || query.view === "export") {
      const exportType = query.type;
      const period = query.period || (
        isAnalyticsExportType(exportType) ? "30d" : "all"
      );
      if (exportType === "recommendation-history") {
        if (!SUPPORTED_DASHBOARD_ANALYTICS_PERIODS.includes(period)) {
          throw new ApiError(
            400,
            "INVALID_EXPORT_PERIOD",
            "Recommendation history exports require a 30d, 90d, or 365d history window."
          );
        }
        const history = await readRepository(
          () => repositories.dashboard.getAnalyticsRunHistory({
            period,
            now: new Date(readClock(now)),
            limit: 100
          }),
          "ANALYTICS_HISTORY_UNAVAILABLE",
          "Analytics history is temporarily unavailable.",
          { logger, requestId: context.requestId, view: query.view }
        );
        const rows = mapRecommendationHistory(history.items, history.truncated);
        const headers = [
          "Run ID", "Calculation Version", "Period", "Period Start", "Period End",
          "Generated At", "Category", "Title", "Confidence Level", "Sample Size",
          "Trend Direction", "Supporting Metrics", "Limitations", "History Truncated"
        ];
        if (query.view === "export-count") {
          sendJson(context, 200, {
            data: { exportType, period, recordCount: rows.length, truncated: history.truncated }
          });
        } else {
          await streamCsvRows(context.response, exportType, period, headers, rows);
        }
        return;
      }
      if (isAnalyticsExportType(exportType)) {
        if (!SUPPORTED_DASHBOARD_ANALYTICS_PERIODS.includes(period)) {
          throw new ApiError(400, "INVALID_EXPORT_PERIOD", "The export period is invalid.");
        }
        const analytics = await readRepository(
          () => repositories.dashboard.getAnalytics({
            period,
            now: new Date(readClock(now))
          }),
          "ANALYTICS_UNAVAILABLE",
          "Analytics data is temporarily unavailable.",
          { logger, requestId: context.requestId, view: query.view }
        );
        const exportData = getAnalyticsExportRows(exportType, analytics);
        if (query.view === "export-count") {
          sendJson(context, 200, {
            data: { exportType, period, recordCount: exportData.rows.length }
          });
        } else {
          await streamCsvRows(context.response, exportType, period, exportData.headers, exportData.rows);
        }
        return;
      }

      if (!["24h", "7d", "30d", "all"].includes(period)) {
        throw new ApiError(400, "INVALID_EXPORT_PERIOD", "The export period is invalid.");
      }
      if (query.view === "export-count") {
        const recordCount = await readRepository(
          () => repositories.dashboard.getExportRecordCount({
            exportType,
            period,
            now: new Date(readClock(now))
          }),
          "EXPORT_UNAVAILABLE",
          "Export data is temporarily unavailable."
        );
        sendJson(context, 200, { data: { exportType, period, recordCount } });
        return;
      }
      const records = await readRepository(
        () => repositories.dashboard.getExportRecords({
          exportType,
          period,
          now: new Date(readClock(now))
        }),
        "EXPORT_UNAVAILABLE",
        "Export data is temporarily unavailable."
      );
      const accountData = exportType === "portfolio"
        ? await repositories.dashboard.getSystemDashboardData()
        : null;
      await streamCsvRows(
        context.response,
        exportType,
        period,
        EXPORT_DEFINITIONS[exportType].headers,
        records.map((row) => mapExportRow(exportType, row, accountData))
      );
      return;
    }
    if (query.view === "trade-history") {
      const history = await readRepository(
        () => repositories.dashboard.getTradeHistory({
          page: query.page || 1,
          side: query.side || "all",
          period: query.period || "all",
          search: query.search || "",
          sort: query.sort || "newest",
          now: new Date(readClock(now))
        }),
        "TRADE_HISTORY_UNAVAILABLE",
        "Trade history is temporarily unavailable."
      );
      sendJson(context, 200, { data: history });
      return;
    }
    if (query.view === "ai-history") {
      const history = await readRepository(
        () => repositories.aiDecisions.listHistory({
          page: query.page || 1,
          pageSize: query.pageSize || 25
        }),
        "AI_HISTORY_UNAVAILABLE",
        "AI decision history is temporarily unavailable."
      );
      sendJson(context, 200, { data: history });
      return;
    }
    if (query.view === "analysis-bundle") {
      const generatedAt = new Date(readClock(now));
      const [bundle, markets] = await readRepository(
        () => Promise.all([
          repositories.dashboard.getAnalysisBundle({
            period: query.period || "30d",
            now: generatedAt,
            limit: query.limit || 500
          }),
          repositories.watchedMarkets.listEnabled()
        ]),
        "ANALYSIS_BUNDLE_UNAVAILABLE",
        "The historical analysis bundle is temporarily unavailable.",
        { logger, requestId: context.requestId, view: query.view }
      );
      validateMarketRows(markets);
      const priorRun = bundle.analyticsHistory.find((run) =>
        run.period === bundle.manifest.requestedRange.period
        && Date.parse(run.periodEnd) < generatedAt.getTime());
      const insights = createAnalyticsInsights(bundle.analytics, priorRun);
      sendJson(context, 200, {
        data: {
          ...bundle,
          insights,
          manifest: {
            ...bundle.manifest,
            activeMarkets: markets.map(({ symbol }) => symbol),
            strategyVersions: bundle.analytics.strategyVersionPerformance.versions.map(
              ({ strategyName, strategyVersion }) => ({ strategyName, strategyVersion })
            ),
            tradingMode: "PAPER",
            liveTradingEnabled: false,
            riskSettings: getPaperTradingRiskSettings()
          }
        }
      });
      return;
    }
    if (query.view === "analysis-export-manifest") {
      const generatedAt = new Date(readClock(now));
      const [manifest, markets] = await readRepository(
        () => Promise.all([
          repositories.dashboard.getAnalysisExportManifest({ now: generatedAt }),
          repositories.watchedMarkets.listEnabled()
        ]),
        "ANALYSIS_EXPORT_UNAVAILABLE",
        "The historical analysis export is temporarily unavailable.",
        { logger, requestId: context.requestId, view: query.view }
      );
      validateMarketRows(markets);
      sendJson(context, 200, {
        data: {
          ...manifest,
          activeMarkets: markets.map(({ symbol }) => symbol),
          tradingMode: "PAPER",
          liveTradingEnabled: false,
          riskSettings: getPaperTradingRiskSettings()
        }
      });
      return;
    }
    if (query.view === "analysis-export-page") {
      const page = await readRepository(
        () => repositories.dashboard.getAnalysisExportPage({
          source: query.source,
          asOf: new Date(query.asOf),
          cursor: query.cursor || null
        }),
        "ANALYSIS_EXPORT_UNAVAILABLE",
        "A historical analysis export page is temporarily unavailable.",
        { logger, requestId: context.requestId, view: query.view }
      );
      sendJson(context, 200, { data: page });
      return;
    }
    if (query.view === "benchmark") {
      const benchmark = await readRepository(
        () => repositories.dashboard.getWeeklyBenchmark({
          weeks: query.weeks || 4,
          now: new Date(readClock(now))
        }),
        "BENCHMARK_UNAVAILABLE",
        "Benchmark data is temporarily unavailable.",
        { logger, requestId: context.requestId, view: query.view }
      );
      sendJson(context, 200, { data: benchmark });
      return;
    }
    if (query.view === "analytics-history") {
      const history = await readRepository(
        () => repositories.dashboard.getAnalyticsRunHistory({
          period: query.period || "30d",
          now: new Date(readClock(now)),
          limit: 50
        }),
        "ANALYTICS_HISTORY_UNAVAILABLE",
        "Analytics history is temporarily unavailable.",
        { logger, requestId: context.requestId, view: query.view }
      );
      sendJson(context, 200, { data: history });
      return;
    }
    if (query.view === "analytics" || query.view === "recommendations") {
      const analytics = await readRepository(
        () => repositories.dashboard.getAnalytics({
          period: query.period || "30d",
          now: new Date(readClock(now))
        }),
        "ANALYTICS_UNAVAILABLE",
        "Analytics data is temporarily unavailable.",
        { logger, requestId: context.requestId, view: query.view }
      );
      if (query.view === "analytics") {
        analytics.exportCounts = getAnalyticsExportCounts(analytics);
        delete analytics.exportCounts["recommendation-history"];
        sendJson(context, 200, { data: analytics });
      } else {
        const priorRun = await readRepository(
          () => repositories.dashboard.getLatestAnalyticsRun({
            period: analytics.period,
            before: new Date(analytics.generatedAt)
          }),
          "ANALYTICS_HISTORY_UNAVAILABLE",
          "Analytics recommendation history is temporarily unavailable.",
          { logger, requestId: context.requestId, view: query.view }
        );
        sendJson(context, 200, {
          data: createAnalyticsInsights(analytics, priorRun)
        });
      }
      return;
    }
    const generatedAt = readClock(now);
    const [markets, status, recentDecisions, latestMarketDecisions] = await readRepository(
      () => Promise.all([
        repositories.watchedMarkets.listEnabled(),
        repositories.runtimeStatus.getStatus(),
        repositories.aiDecisions.listRecent({ limit: 5 }),
        repositories.aiDecisions.listLatestForEnabledMarkets({ limit: 500 })
      ]),
      "DASHBOARD_DATA_UNAVAILABLE",
      "Dashboard data is temporarily unavailable."
    );
    validateMarketRows(markets);
    const marketData = await readRepository(
      () => repositories.marketData.listForEnabledMarkets(markets),
      "DASHBOARD_DATA_UNAVAILABLE",
      "Dashboard data is temporarily unavailable."
    );
    const accountData = await readRepository(
      () => repositories.dashboard.getSystemDashboardData(),
      "DASHBOARD_DATA_UNAVAILABLE",
      "Dashboard data is temporarily unavailable."
    );
    const openPositionSymbols = new Set(accountData.openPositions.items.map(({ symbol }) => symbol));
    const nearBuyMarkets = latestMarketDecisions
      .filter((decision) => isNearBuyDecision(decision, Date.parse(generatedAt))
        && !openPositionSymbols.has(decision.symbol))
      .map(({ symbol }) => ({ symbol }));
    const crashReboundWatch = await readCrashReboundWatch(
      repositories.aiDecisions,
      Date.parse(generatedAt),
      logger,
      context.requestId
    );
    const [deepDipWatch, trendPullbackWatch, squeezeBreakoutWatch] = await Promise.all([
      readStrategyWatch(repositories.aiDecisions, DEEP_DIP_STRATEGY_VERSION,
        buildDeepDipWatch, Date.parse(generatedAt), logger, context.requestId),
      readStrategyWatch(repositories.aiDecisions, TREND_PULLBACK_STRATEGY_VERSION,
        buildTrendPullbackWatch, Date.parse(generatedAt), logger, context.requestId),
      readStrategyWatch(repositories.aiDecisions, SQUEEZE_BREAKOUT_STRATEGY_VERSION,
        buildSqueezeBreakoutWatch, Date.parse(generatedAt), logger, context.requestId)
    ]);
    let shadowExitScenarios = { status: "UNAVAILABLE", positions: [] };
    try {
      shadowExitScenarios = await readRepository(
        () => repositories.dashboard.getShadowExitScenarios(),
        "SHADOW_EXIT_DATA_UNAVAILABLE",
        "Shadow exit scenario data is temporarily unavailable.",
        { logger, requestId: context.requestId, view: "shadow-exits" }
      );
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "SHADOW_EXIT_DATA_UNAVAILABLE") {
        throw error;
      }
    }

    sendJson(context, 200, {
      data: {
        generatedAt,
        agentStatus: status,
        emergencyState: accountData.emergencyState,
        portfolio: accountData.portfolio,
        openPositions: accountData.openPositions,
        shadowExitScenarios,
        openPositionAiStatus: accountData.openPositionAiStatus,
        nearBuyMarkets: { count: nearBuyMarkets.length, items: nearBuyMarkets },
        crashReboundWatch,
        deepDipWatch,
        trendPullbackWatch,
        squeezeBreakoutWatch,
        strategySwitches: await readStrategySwitchView(repositories, logger, context.requestId),
        aiTrader: await readAiTraderStatus(repositories, logger, context.requestId),
        recentTrades: accountData.recentTrades,
        latestRejectedTrade: accountData.latestRejectedTrade ?? null,
        tradingRegime: accountData.tradingRegime ?? null,
        portfolioSnapshots: accountData.portfolioSnapshots,
        lastMarketDataAt: accountData.lastMarketDataAt || latestTimestamp(marketData),
        watchedMarkets: {
          count: markets.length,
          items: markets.map(({ id, symbol, enabled, priority }) => ({
            id,
            symbol,
            enabled,
            priority
          }))
        },
        marketData: {
          count: marketData.length,
          items: marketData
        },
        aiDecisions: {
          count: recentDecisions.length,
          items: recentDecisions
        }
      }
    });
  });

  router.register("GET", DATA_PATHS.monitoring, async (context) => {
    validateQuery(context.request);
    requireDashboardReadAccess(context);
    const generatedAt = readClock(now);
    const [operational, database, system, agentStatus] = await Promise.all([
      getOperationalHealth(),
      readRepository(
        () => repositories.dashboard.getMonitoringMetrics(),
        "MONITORING_UNAVAILABLE",
        "Runtime monitoring data is temporarily unavailable."
      ),
      getSystemMetrics(),
      readRepository(
        () => repositories.runtimeStatus.getStatus(),
        "MONITORING_UNAVAILABLE",
        "Runtime monitoring data is temporarily unavailable."
      )
    ]);
    if (!operational || typeof operational !== "object") {
      throw new ApiError(
        503,
        "MONITORING_UNAVAILABLE",
        "Runtime monitoring data is temporarily unavailable."
      );
    }
    sendJson(context, 200, {
      data: {
        server: "online",
        postgresql: "online",
        database: "online",
        diskUsage: system.disk.usedPercent,
        databaseSize: formatBytes(database.databaseSizeBytes),
        lastHealthCheck: generatedAt,
        runtime: operational,
        system,
        databaseSizeBytes: database.databaseSizeBytes,
        tableRowsAreEstimated: true,
        tableCounts: database.estimatedRows,
        stages: operational.lastCycle?.stages || null,
        agentStatus: agentStatus?.status || null
      }
    });
  });

  // Strategy on/off switches (Settings page). Reads need dashboard access; changes need a
  // signed-in operator and a valid CSRF token (checked by the CSRF middleware).
  router.register("GET", DATA_PATHS.strategySwitches, async (context) => {
    validateQuery(context.request);
    requireDashboardReadAccess(context);
    sendJson(context, 200, {
      data: { strategies: await readStrategySwitchView(repositories, logger, context.requestId) }
    });
  });

  router.register("GET", DATA_PATHS.aiTraderSettings, async (context) => {
    validateQuery(context.request);
    requireDashboardReadAccess(context);
    sendJson(context, 200, { data: { aiTrader: await readAiTraderStatus(repositories, logger, context.requestId) } });
  });

  router.register("PUT", DATA_PATHS.aiTraderSettings, async (context) => {
    validateQuery(context.request);
    requireAuthenticated(context);
    if (!context.auth.principal.roles.some((role) => role === "admin" || role === "operator")) {
      throw new ApiError(403, "FORBIDDEN", "Access is not permitted.");
    }
    if (typeof repositories.aiTrader?.saveSettings !== "function") {
      throw new ApiError(503, "AI_TRADER_UNAVAILABLE", "The AI Trader settings are not available.");
    }
    const body = await readSmallJsonBody(context.request);
    let change;
    try {
      change = validateAiTraderSettingsRequest(body);
    } catch (error) {
      if (error instanceof AiTraderSettingsValidationError) {
        throw new ApiError(400, error.code, error.message);
      }
      throw error;
    }
    try {
      const aiTrader = await repositories.aiTrader.saveSettings(
        change, String(context.auth.principal.subject).slice(0, 100));
      sendJson(context, 200, { data: { aiTrader } });
    } catch (error) {
      logger?.error?.(JSON.stringify({
        event: "ai_trader_settings_write_failed",
        requestId: context.requestId,
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      throw new ApiError(503, "AI_TRADER_UNAVAILABLE",
        "The AI Trader settings could not be saved. Has the Phase 8.32 migration been applied?");
    }
  });

  router.register("PUT", DATA_PATHS.strategySwitches, async (context) => {
    validateQuery(context.request);
    requireAuthenticated(context);
    if (!context.auth.principal.roles.some((role) => role === "admin" || role === "operator")) {
      throw new ApiError(403, "FORBIDDEN", "Access is not permitted.");
    }
    if (typeof repositories.strategySwitches?.set !== "function") {
      throw new ApiError(503, "STRATEGY_SWITCHES_UNAVAILABLE", "Strategy switches are not available.");
    }
    const body = await readSmallJsonBody(context.request);
    let change;
    try {
      change = validateStrategySwitchRequest(body);
    } catch (error) {
      if (error instanceof StrategySwitchValidationError) {
        throw new ApiError(400, error.code, error.message);
      }
      throw error;
    }
    try {
      await repositories.strategySwitches.set({
        ...change,
        changedBy: String(context.auth.principal.subject).slice(0, 100)
      });
    } catch (error) {
      logger?.error?.(JSON.stringify({
        event: "strategy_switch_write_failed",
        requestId: context.requestId,
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      throw new ApiError(
        503,
        "STRATEGY_SWITCHES_UNAVAILABLE",
        "The strategy switch could not be saved. Has the Phase 8.31 migration been applied?"
      );
    }
    sendJson(context, 200, {
      data: { strategies: await readStrategySwitchView(repositories, logger, context.requestId) }
    });
  });

  router.register("GET", DATA_PATHS.agentStatus, async (context) => {
    validateQuery(context.request);
    requireDashboardReadAccess(context);
    const status = await readRepository(
      () => repositories.runtimeStatus.getStatus(),
      "AGENT_STATUS_UNAVAILABLE",
      "Agent status is temporarily unavailable."
    );
    const value = typeof status?.status === "string" ? status.status.toUpperCase() : null;
    const data = { status: STATUS_VALUES.has(value) ? value : null };
    if (data.status === "ERROR" && typeof status?.errorMessage === "string") {
      data.errorMessage = status.errorMessage;
      data.updatedAt = status.updated_at ?? null;
    }
    const cycleStartedAt = readRunningCycleStart(data.status, status);
    if (cycleStartedAt) {
      data.cycleStartedAt = cycleStartedAt;
    }
    sendJson(context, 200, { data });
  });

  router.register("GET", DATA_PATHS.marketSummary, async (context) => {
    validateQuery(context.request);
    requireDashboardReadAccess(context);
    const markets = await readRepository(
      () => repositories.watchedMarkets.listEnabled(),
      "MARKET_DATA_UNAVAILABLE",
      "Stored market data is temporarily unavailable."
    );
    validateMarketRows(markets);
    const [marketData, dailyCandles, hourlyCandles, decisions] = await readRepository(
      () => Promise.all([
        repositories.marketData.listForEnabledMarkets(markets),
        repositories.marketData.listRecentCandlesForEnabledMarkets(markets, "1d", { perMarket: 35 }),
        repositories.marketData.listRecentCandlesForEnabledMarkets(markets, "1h", { perMarket: 12 }),
        repositories.aiDecisions.listRecent({ limit: 100 })
      ]),
      "MARKET_DATA_UNAVAILABLE",
      "Stored market data is temporarily unavailable."
    );
    const generatedAt = readClock(now);
    const scanner = buildMarketScannerSummary({
      activeMarkets: markets,
      marketData,
      dailyCandles,
      hourlyCandles,
      decisions,
      now: new Date(generatedAt)
    });
    sendJson(context, 200, {
      data: {
        scanner
      }
    });
  });

  return router;
}

// The runtime stamps updated_at with the cycle slot while a cycle runs and sets last_run
// to that slot only when the cycle completes. A running cycle therefore shows as an
// ACTIVE/ANALYZING row whose updated_at is newer than last_run.
function readRunningCycleStart(statusValue, row) {
  if (!["ACTIVE", "ANALYZING"].includes(statusValue) || typeof row?.updated_at !== "string") {
    return null;
  }
  const updatedMs = Date.parse(row.updated_at);
  const lastRunMs = typeof row.last_run === "string" ? Date.parse(row.last_run) : null;
  if (!Number.isFinite(updatedMs) || (lastRunMs !== null && !(updatedMs > lastRunMs))) {
    return null;
  }
  return new Date(updatedMs).toISOString();
}

function parseMarketQuery(request) {
  const query = validateQuery(request, MARKET_QUERY_SCHEMA);
  if (!query.symbol || !MARKET_SYMBOL_PATTERN.test(query.symbol)) {
    throw new ApiError(400, "INVALID_MARKET", "A valid EUR market symbol is required.");
  }
  const interval = query.interval || "1m";
  if (!SUPPORTED_CANDLE_INTERVALS.includes(interval)) {
    throw new ApiError(400, "INVALID_INTERVAL", "The requested candle interval is not supported.");
  }
  const rawLimit = query.limit === undefined ? "200" : query.limit;
  if (!/^\d+$/.test(rawLimit)) {
    throw invalidLimit();
  }
  const limit = Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CANDLE_ROWS) {
    throw invalidLimit();
  }
  return Object.freeze({ symbol: query.symbol, interval, limit });
}

function invalidLimit() {
  return new ApiError(400, "INVALID_LIMIT", `Candle limit must be between 1 and ${MAX_CANDLE_ROWS}.`);
}

function validateMarketRows(markets) {
  if (!Array.isArray(markets) || markets.length > MAX_ENABLED_MARKETS) {
    throw new ApiError(503, "MARKETS_UNAVAILABLE", "Watched markets are temporarily unavailable.");
  }
  if (markets.length > 0) {
    try {
      validateEnabledWatchedMarkets(markets);
    } catch (error) {
      if (error?.code === "WATCHED_MARKETS_INVALID") {
        throw new ApiError(503, "MARKETS_UNAVAILABLE", "Watched markets are temporarily unavailable.");
      }
      throw error;
    }
  }
}

async function readRepository(operation, errorCode, message, {
  logger = console,
  requestId = null,
  view = null
} = {}) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof RepositoryUnavailableError || error instanceof RepositoryDataError) {
      if (requestId !== null || view !== null) {
        logger.error(JSON.stringify({
          event: "dashboard_repository_failed",
          requestId,
          view,
          code: error.code,
          ...(error instanceof RepositoryDataError
            ? { reason: error.reason }
            : { databaseCode: safeDatabaseErrorCode(error.cause?.code) })
        }));
      }
      throw new ApiError(503, errorCode, message);
    }
    throw error;
  }
}

function safeDatabaseErrorCode(value) {
  return typeof value === "string" && /^[A-Z0-9]{5}$/.test(value)
    ? value
    : "POSTGRES_QUERY_FAILED";
}

function getPaperTradingRiskSettings() {
  return {
    maxPositionSizeFraction: PAPER_TRADING_RULES.maxPositionSizeFraction,
    maxOpenPositions: PAPER_TRADING_RULES.maxOpenPositions,
    minimumConfidence: PAPER_TRADING_RULES.minimumConfidence,
    cooldownMs: PAPER_TRADING_RULES.cooldownMs,
    feeRate: PAPER_TRADING_RULES.feeRate,
    slippageRate: PAPER_TRADING_RULES.slippageRate,
    strategyAllocations: {
      regularStrategies: {
        portfolioReserveEuro: PAPER_TRADING_RULES.regularPortfolioReserve,
        maxOpenPositions: PAPER_TRADING_RULES.regularMaxOpenPositions
      },
      crashRebound: { maxOpenPositions: PAPER_TRADING_RULES.crashReboundMaxOpenPositions },
      deepDip: { maxOpenPositions: PAPER_TRADING_RULES.deepDipMaxOpenPositions },
      trendPullback: { maxOpenPositions: PAPER_TRADING_RULES.trendPullbackMaxOpenPositions },
      squeezeBreakout: {
        maxOpenPositions: PAPER_TRADING_RULES.squeezeBreakoutMaxOpenPositions,
        portfolioReserveEuro: PAPER_TRADING_RULES.squeezeBreakoutReserve,
        positionSizeFraction: PAPER_TRADING_RULES.squeezeBreakoutPositionFraction
      },
      aiTrader: {
        maxOpenPositions: PAPER_TRADING_RULES.aiTraderMaxOpenPositions,
        portfolioReserveEuro: PAPER_TRADING_RULES.aiTraderReserve,
        positionSizeFraction: PAPER_TRADING_RULES.aiTraderPositionFraction
      }
    },
    dailyDrawdownFraction: PAPER_TRADING_RULES.dailyDrawdownFraction,
    maxPortfolioDrawdownFraction: PAPER_TRADING_RULES.maxPortfolioDrawdownFraction,
    emergencyDrawdownFraction: PAPER_TRADING_RULES.emergencyDrawdownFraction
  };
}

function validateRepositories(repositories) {
  const requiredMethods = {
    watchedMarkets: ["listEnabled", "findEnabledBySymbol"],
    marketData: [
      "findForEnabledSymbol",
      "listCandles",
      "listForEnabledMarkets",
      "listRecentCandlesForEnabledMarkets"
    ],
    aiDecisions: ["listRecent", "listLatestForEnabledMarkets", "listHistory"],
    dashboard: [
      "getSystemDashboardData",
      "getShadowExitScenarios",
      "getTradeHistory",
      "getAnalytics",
      "getExportRecordCount",
      "getExportRecords",
      "getAnalysisExportManifest",
      "getAnalysisExportPage",
      "getMonitoringMetrics"
    ],
    runtimeStatus: ["getStatus"]
  };
  if (!repositories || Object.entries(requiredMethods).some(([name, methods]) =>
    !repositories[name] || methods.some((method) => typeof repositories[name][method] !== "function"))) {
    throw new TypeError("All read-only data repositories are required.");
  }
}

// Always answers: when the switches cannot be read the dashboard shows every strategy as enabled
// and the backend (which fails safe on its own) remains the authority.
async function readStrategySwitchView(repositories, logger, requestId) {
  try {
    if (typeof repositories.strategySwitches?.read === "function") {
      return await repositories.strategySwitches.read();
    }
  } catch (error) {
    logger?.warn?.(JSON.stringify({
      event: "strategy_switches_unavailable",
      requestId,
      code: typeof error?.code === "string" ? error.code : "UNKNOWN"
    }));
  }
  return buildStrategySwitchView([]);
}

// Always answers. An unreadable status is reported as UNAVAILABLE instead of failing the dashboard.
async function readAiTraderStatus(repositories, logger, requestId) {
  try {
    if (typeof repositories.aiTrader?.status === "function") {
      return await repositories.aiTrader.status();
    }
  } catch (error) {
    logger?.warn?.(JSON.stringify({
      event: "ai_trader_status_unavailable",
      requestId,
      code: typeof error?.code === "string" ? error.code : "UNKNOWN"
    }));
    return { enabled: false, reason: "STATUS_UNAVAILABLE", unavailable: true };
  }
  return { enabled: false, reason: "NOT_CONFIGURED" };
}

async function readSmallJsonBody(request) {
  const contentLength = Number(request.headers["content-length"]);
  if (Number.isFinite(contentLength) && contentLength > MAX_STRATEGY_SWITCH_BODY_BYTES) {
    throw new ApiError(413, "REQUEST_TOO_LARGE", "The request is too large.");
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "A JSON body is required.");
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_STRATEGY_SWITCH_BODY_BYTES) {
      throw new ApiError(413, "REQUEST_TOO_LARGE", "The request is too large.");
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "INVALID_JSON", "The request body is not valid JSON.");
  }
}

// The watch panel is informative: a failure here must never take the dashboard down.
async function readCrashReboundWatch(aiDecisions, nowMs, logger, requestId) {
  if (typeof aiDecisions?.listLatestForStrategy !== "function") {
    return buildCrashReboundWatch([], nowMs);
  }
  try {
    const decisions = await aiDecisions.listLatestForStrategy({
      strategyVersion: CRASH_REBOUND_STRATEGY_VERSION,
      symbols: [...CRASH_REBOUND_RULES.markets],
      since: new Date(nowMs - 3 * CRASH_REBOUND_WATCH_MAX_AGE_MS)
    });
    return buildCrashReboundWatch(decisions, nowMs);
  } catch (error) {
    logger?.warn?.(JSON.stringify({
      event: "crash_rebound_watch_unavailable",
      requestId,
      code: typeof error?.code === "string" ? error.code : "UNKNOWN"
    }));
    return buildCrashReboundWatch([], nowMs);
  }
}

// Like the Crash Rebound watch: informative only, so a failure never takes the dashboard down.
async function readStrategyWatch(aiDecisions, strategyVersion, build, nowMs, logger, requestId) {
  if (typeof aiDecisions?.listRecentForStrategy !== "function") {
    return build([], nowMs);
  }
  try {
    const decisions = await aiDecisions.listRecentForStrategy({
      strategyVersion,
      since: new Date(nowMs - 2 * STRATEGY_WATCH_MAX_AGE_MS)
    });
    return build(decisions, nowMs);
  } catch (error) {
    logger?.warn?.(JSON.stringify({
      event: "strategy_watch_unavailable",
      requestId,
      strategyVersion,
      code: typeof error?.code === "string" ? error.code : "UNKNOWN"
    }));
    return build([], nowMs);
  }
}

function isNearBuyDecision(decision, nowMs) {
  const indicators = decision && decision.indicators;
  const marketStrength = indicators && indicators.marketStrength;
  const decisionTime = Date.parse(decision && decision.created_at);
  if (!indicators
    || indicators.directionalAlignment !== true
    || indicators.dataQuality?.sufficientForDirectionalSignal !== true
    || !Number.isFinite(marketStrength)
    || decision.confidence < 65
    || !Number.isFinite(decisionTime)
    || decisionTime > nowMs
    || nowMs - decisionTime > NEAR_BUY_DECISION_MAX_AGE_MS) {
    return false;
  }
  return decision.decision === "BUY"
    || (decision.decision === "HOLD" && marketStrength >= 15 && marketStrength < 20);
}

function latestTimestamp(rows) {
  let latest = null;
  let latestTime = -Infinity;
  for (const row of rows) {
    const timestamp = row.captured_at;
    const parsed = timestamp instanceof Date ? timestamp.getTime() : Date.parse(timestamp);
    if (!Number.isFinite(parsed)) {
      throw new ApiError(503, "DATA_UNAVAILABLE", "Stored data is temporarily unavailable.");
    }
    if (parsed > latestTime) {
      latest = timestamp instanceof Date ? timestamp.toISOString() : new Date(parsed).toISOString();
      latestTime = parsed;
    }
  }
  return latest;
}

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function mapExportRow(exportType, row, accountData) {
  if (exportType === "trades") {
    const gross = multiplyDecimal(row.price, row.quantity);
    const fee = String(row.fees);
    const isBuy = row.side === "BUY";
    return [
      row.created_at,
      row.symbol,
      row.side,
      String(row.price),
      String(row.quantity),
      isBuy ? gross : "",
      fee,
      gross,
      isBuy ? addDecimal(gross, fee) : subtractDecimal(gross, fee),
      row.side === "SELL" ? String(row.realized_pnl) : "",
      "Executed · Paper Trade"
    ];
  }
  if (exportType === "portfolio") {
    const startingBalance = accountData?.portfolio?.startingBalance;
    if (startingBalance === null || startingBalance === undefined) {
      throw new ApiError(503, "EXPORT_UNAVAILABLE", "Portfolio export data is unavailable.");
    }
    return [
      row.captured_at,
      String(row.portfolio_value),
      String(row.available_balance),
      row.open_positions,
      subtractDecimal(row.portfolio_value, startingBalance),
      ""
    ];
  }
  if (exportType === "decisions") {
    return [
      row.created_at,
      row.symbol,
      row.decision,
      String(row.confidence),
      row.indicators?.marketStrength === null || row.indicators?.marketStrength === undefined
        ? ""
        : String(row.indicators.marketStrength),
      row.reason
    ];
  }
  if (exportType === "positions") {
    return [
      row.created_at,
      row.symbol,
      String(row.entry_price),
      String(row.current_price),
      multiplyDecimal(row.current_price, row.amount),
      String(row.unrealized_pnl),
      row.status
    ];
  }
  throw new ApiError(400, "INVALID_EXPORT_TYPE", "The export type is invalid.");
}

const DECIMAL_SCALE = 10n ** 12n;

function mapRecommendationHistory(runs, truncated) {
  const rows = [];
  for (const run of runs) {
    const recommendations = run.insights?.recommendations;
    if (!Array.isArray(recommendations)) {
      throw new ApiError(
        503,
        "ANALYTICS_HISTORY_UNAVAILABLE",
        "Stored analytics recommendations do not match the supported history format."
      );
    }
    for (const recommendation of recommendations) {
      if (!recommendation || typeof recommendation !== "object"
        || typeof recommendation.title !== "string"
        || !Array.isArray(recommendation.metrics)
        || !Array.isArray(recommendation.limitations)) {
        throw new ApiError(
          503,
          "ANALYTICS_HISTORY_UNAVAILABLE",
          "Stored analytics recommendations do not match the supported history format."
        );
      }
      rows.push([
        run.id,
        run.calculationVersion,
        run.period,
        run.periodStart,
        run.periodEnd,
        run.generatedAt,
        recommendation.category,
        recommendation.title,
        recommendation.confidenceLevel,
        recommendation.supportingSampleSize,
        recommendation.historicalTrend?.direction,
        JSON.stringify(recommendation.metrics),
        JSON.stringify(recommendation.limitations),
        truncated ? "true" : "false"
      ]);
    }
  }
  return rows;
}

function decimalToScaled(value) {
  const text = String(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match || (match[3]?.length || 0) > 12) {
    throw new ApiError(503, "EXPORT_DATA_INVALID", "Stored export values are invalid.");
  }
  const fraction = (match[3] || "").padEnd(12, "0");
  const scaled = BigInt(match[2]) * DECIMAL_SCALE + BigInt(fraction || "0");
  return match[1] ? -scaled : scaled;
}

function scaledToDecimal(value) {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  const whole = absolute / DECIMAL_SCALE;
  const fraction = String(absolute % DECIMAL_SCALE).padStart(12, "0").replace(/0+$/, "");
  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

function addDecimal(left, right) {
  return scaledToDecimal(decimalToScaled(left) + decimalToScaled(right));
}

function subtractDecimal(left, right) {
  return scaledToDecimal(decimalToScaled(left) - decimalToScaled(right));
}

function multiplyDecimal(left, right) {
  const product = decimalToScaled(left) * decimalToScaled(right);
  const quotient = product / DECIMAL_SCALE;
  const remainder = product % DECIMAL_SCALE;
  const rounded = (remainder < 0n ? -remainder : remainder) * 2n >= DECIMAL_SCALE
    ? quotient + (product < 0n ? -1n : 1n)
    : quotient;
  return scaledToDecimal(rounded);
}

function readClock(now) {
  const value = now();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error("The runtime clock returned an invalid timestamp.");
  }
  return value.toISOString();
}

function sendJson(context, statusCode, payload) {
  context.response.statusCode = statusCode;
  context.response.setHeader("Content-Type", "application/json; charset=utf-8");
  context.response.end(JSON.stringify(payload));
}
