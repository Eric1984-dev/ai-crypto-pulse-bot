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
import {
  TradingModeError
} from "../services/trading-mode-service.mjs";
import {
  TradingModeValidationError,
  validateTradingModeRequest
} from "../services/trading-mode.mjs";
import { buildMarketScannerSummary } from "../../../lib/market-scanner.mjs";
import { createAnalyticsInsights } from "../services/analytics-insights.mjs";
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
  applyExecutionOutcomes,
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
  aiTraderSettings: "/api/v1/ai-trader-settings",
  tradingMode: "/api/v1/trading-mode",
  liveCredentials: "/api/v1/live-credentials",
  positionSell: "/api/v1/position-sell",
  tradeSize: "/api/v1/trade-size",
  emergency: "/api/v1/emergency"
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
  strategy: Object.freeze({ validate: (value) => ["all", "crash-rebound", "deep-dip", "trend-pullback", "squeeze-breakout", "ai-trader", "other"].includes(value) }),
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
    const querySchema = rawView === "trade-history"
      ? TRADE_HISTORY_QUERY_SCHEMA
        : rawView === "ai-history"
          ? AI_HISTORY_QUERY_SCHEMA
      : rawView === "benchmark"
        ? BENCHMARK_QUERY_SCHEMA
      : rawView === "analytics" || rawView === "recommendations" || rawView === "analytics-history"
        ? ANALYTICS_QUERY_SCHEMA
        : Object.freeze({});
    const query = validateQuery(context.request, querySchema);
    requireDashboardReadAccess(context);
    // In LIVE mode the lists that are not tied to a portfolio start at the moment of going live, so the live
    // view shows nothing from the paper period. Null in PAPER mode (everything is shown).
    let liveSince = null;
    try {
      liveSince = (await repositories.tradingMode?.liveSince?.()) ?? null;
    } catch {
      liveSince = null;
    }
    if (query.view === "trade-history") {
      const history = await readRepository(
        () => repositories.dashboard.getTradeHistory({
          page: query.page || 1,
          side: query.side || "all",
          period: query.period || "all",
          strategy: query.strategy || "all",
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
          pageSize: query.pageSize || 25,
          since: liveSince
        }),
        "AI_HISTORY_UNAVAILABLE",
        "AI decision history is temporarily unavailable."
      );
      sendJson(context, 200, { data: history });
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
          limit: 50,
          since: liveSince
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
        sendJson(context, 200, { data: analytics });
      } else {
        const priorRun = await readRepository(
          () => repositories.dashboard.getLatestAnalyticsRun({
            period: analytics.period,
            before: new Date(analytics.generatedAt),
            since: liveSince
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
        repositories.aiDecisions.listRecent({ limit: 5, since: liveSince }),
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

  // Trading mode (PAPER or LIVE). Reads need dashboard access. A change needs a signed-in operator
  // and a valid CSRF token, and LIVE additionally a typed confirmation phrase and acknowledgement.
  router.register("GET", DATA_PATHS.tradingMode, async (context) => {
    validateQuery(context.request);
    requireDashboardReadAccess(context);
    if (typeof repositories.tradingMode?.status !== "function") {
      sendJson(context, 200, { data: { tradingMode: null } });
      return;
    }
    try {
      sendJson(context, 200, { data: { tradingMode: await repositories.tradingMode.status() } });
    } catch (error) {
      logger?.error?.(JSON.stringify({
        event: "trading_mode_status_failed",
        requestId: context.requestId,
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      throw new ApiError(503, "TRADING_MODE_UNAVAILABLE", "The trading mode is temporarily unavailable.");
    }
  });

  router.register("PUT", DATA_PATHS.tradingMode, async (context) => {
    validateQuery(context.request);
    requireAuthenticated(context);
    if (!context.auth.principal.roles.some((role) => role === "admin" || role === "operator")) {
      throw new ApiError(403, "FORBIDDEN", "Access is not permitted.");
    }
    if (typeof repositories.tradingMode?.switchMode !== "function") {
      throw new ApiError(503, "TRADING_MODE_UNAVAILABLE", "Trading mode switching is not available.");
    }
    const body = await readSmallJsonBody(context.request);
    let change;
    try {
      change = validateTradingModeRequest(body, {
        maxCapitalEur: (await repositories.tradingMode.status()).limits.maxCapitalEur
      });
    } catch (error) {
      if (error instanceof TradingModeValidationError) {
        throw new ApiError(400, error.code, error.message);
      }
      throw error;
    }
    try {
      const tradingMode = await repositories.tradingMode.switchMode(
        change, String(context.auth.principal.subject).slice(0, 100));
      sendJson(context, 200, { data: { tradingMode } });
    } catch (error) {
      if (error instanceof TradingModeError) {
        throw new ApiError(error.httpStatus, error.code, error.message);
      }
      logger?.error?.(JSON.stringify({
        event: "trading_mode_switch_failed",
        requestId: context.requestId,
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      throw new ApiError(503, "TRADING_MODE_UNAVAILABLE",
        "The trading mode could not be changed. Has the Phase 8.35 migration been applied?");
    }
  });

  // Bitvavo keys and live limits, entered on the Settings page. One PUT route with an action so the
  // Vercel proxy needs a single allow-listed path. The secret is write-only: no response carries it.
  router.register("PUT", DATA_PATHS.liveCredentials, async (context) => {
    validateQuery(context.request);
    requireAuthenticated(context);
    if (!context.auth.principal.roles.some((role) => role === "admin" || role === "operator")) {
      throw new ApiError(403, "FORBIDDEN", "Access is not permitted.");
    }
    const service = repositories.tradingMode;
    if (typeof service?.saveCredentials !== "function") {
      throw new ApiError(503, "TRADING_MODE_UNAVAILABLE", "Bitvavo settings are not available.");
    }
    const body = await readSmallJsonBody(context.request);
    const action = body?.action;
    try {
      if (action === "save") {
        const { apiKey, apiSecret, operatorId, maxCapitalEur, maxOrderEur } = body;
        sendJson(context, 200, {
          data: { tradingMode: await service.saveCredentials({
            apiKey, apiSecret, operatorId, maxCapitalEur, maxOrderEur
          }) }
        });
      } else if (action === "clear") {
        sendJson(context, 200, { data: { tradingMode: await service.clearCredentials() } });
      } else if (action === "test") {
        sendJson(context, 200, { data: { test: await service.testConnection() } });
      } else {
        throw new ApiError(400, "INVALID_LIVE_SETTINGS_ACTION", "The action is not valid.");
      }
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      if (error instanceof TradingModeError) {
        throw new ApiError(error.httpStatus, error.code, error.message);
      }
      logger?.error?.(JSON.stringify({
        event: "live_credentials_request_failed",
        requestId: context.requestId,
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      throw new ApiError(503, "TRADING_MODE_UNAVAILABLE", "The Bitvavo settings request failed.");
    }
  });

  // "Sell now" for one open position of the active mode. action "preview" returns what the sale would
  // yield after costs (nothing happens); action "execute" sells at the current price. In live mode
  // this places a real market order on Bitvavo.
  router.register("PUT", DATA_PATHS.positionSell, async (context) => {
    validateQuery(context.request);
    requireAuthenticated(context);
    if (!context.auth.principal.roles.some((role) => role === "admin" || role === "operator")) {
      throw new ApiError(403, "FORBIDDEN", "Access is not permitted.");
    }
    if (typeof repositories.positions?.sell !== "function") {
      throw new ApiError(503, "POSITION_SELL_UNAVAILABLE", "Selling is not available.");
    }
    const body = await readSmallJsonBody(context.request);
    if (typeof body?.positionId !== "string" || !["preview", "execute"].includes(body?.action)) {
      throw new ApiError(400, "INVALID_POSITION_SELL_REQUEST", "The request is not valid.");
    }
    try {
      const result = body.action === "preview"
        ? await repositories.positions.previewSell(body.positionId)
        : await repositories.positions.sell(body.positionId);
      if (result.items.length === 0) {
        const reason = result.skipped?.[0]?.reason;
        throw new ApiError(409, "POSITION_NOT_SOLD", reason === "STALE_MARKET_DATA"
          ? "There is no fresh price for this market right now. Try again in a minute."
          : reason === "UNRESOLVED_LIVE_ORDERS"
            ? "A live order for this coin still has to be checked by hand."
            : "The position could not be sold. Nothing was changed.");
      }
      sendJson(context, 200, { data: { sale: result.items[0], executed: body.action === "execute" } });
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      if (error?.code === "RUN_IN_PROGRESS" || error?.code === "POSITION_NOT_OPEN"
        || error?.code === "POSITION_ID_INVALID" || error?.code === "LIVE_TRADING_UNAVAILABLE") {
        throw new ApiError(error.code === "POSITION_ID_INVALID" ? 400 : 409, error.code, error.message);
      }
      logger?.error?.(JSON.stringify({
        event: "position_sell_failed",
        requestId: context.requestId,
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      throw new ApiError(503, "POSITION_SELL_UNAVAILABLE", "The position could not be sold. Nothing was changed.");
    }
  });

  // Emergency control. One PUT route with an action: "stop" (no new positions in any strategy),
  // "resume" (back to NORMAL), "preview_sell_all" (what selling every open position of the active mode
  // would yield after fees and slippage; nothing happens) and "sell_all" (stop first, then sell them all;
  // LIVE needs the typed phrase because it places real market orders).
  router.register("PUT", DATA_PATHS.emergency, async (context) => {
    validateQuery(context.request);
    requireAuthenticated(context);
    if (!context.auth.principal.roles.some((role) => role === "admin" || role === "operator")) {
      throw new ApiError(403, "FORBIDDEN", "Access is not permitted.");
    }
    if (typeof repositories.emergency?.setState !== "function") {
      throw new ApiError(503, "EMERGENCY_UNAVAILABLE", "Emergency control is not available.");
    }
    const body = await readSmallJsonBody(context.request);
    const action = body?.action;
    if (!["stop", "resume", "preview_sell_all", "sell_all"].includes(action)) {
      throw new ApiError(400, "INVALID_EMERGENCY_REQUEST", "The request is not valid.");
    }
    const changedBy = String(context.auth.principal.subject).slice(0, 100);
    try {
      if (action === "stop" || action === "resume") {
        await repositories.emergency.setState(
          action === "stop" ? "EMERGENCY_STOP" : "NORMAL",
          action === "stop" ? "Stopped by the operator on the dashboard." : "Resumed by the operator on the dashboard.",
          changedBy);
        sendJson(context, 200, { data: { emergencyState: action === "stop" ? "EMERGENCY_STOP" : "NORMAL" } });
        return;
      }
      if (action === "preview_sell_all") {
        const result = await repositories.emergency.previewSellAll();
        sendJson(context, 200, { data: { mode: await repositories.emergency.mode(), executed: false, ...summarizeSellAll(result) } });
        return;
      }
      const mode = await repositories.emergency.mode();
      if (mode === "LIVE" && body.confirmation !== "SELL ALL") {
        throw new ApiError(400, "CONFIRMATION_REQUIRED", "Type SELL ALL to sell the live positions.");
      }
      await repositories.emergency.setState(
        "EMERGENCY_STOP", "Stopped by the operator: sell all open positions.", changedBy);
      const result = await repositories.emergency.sellAll();
      sendJson(context, 200, { data: { mode, executed: true, emergencyState: "EMERGENCY_STOP", ...summarizeSellAll(result) } });
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      if (error?.code === "RUN_IN_PROGRESS" || error?.code === "LIVE_TRADING_UNAVAILABLE") {
        throw new ApiError(409, error.code, error.message);
      }
      logger?.error?.(JSON.stringify({
        event: "emergency_action_failed",
        requestId: context.requestId,
        action,
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      throw new ApiError(503, "EMERGENCY_UNAVAILABLE", "The emergency action failed. Check the state on the dashboard.");
    }
  });

  // Euro size of one position, separate for paper and live.
  router.register("GET", DATA_PATHS.tradeSize, async (context) => {
    validateQuery(context.request);
    requireDashboardReadAccess(context);
    if (typeof repositories.tradeSize?.read !== "function") {
      throw new ApiError(503, "TRADE_SIZE_UNAVAILABLE", "The trade size is not available.");
    }
    sendJson(context, 200, { data: { tradeSize: await repositories.tradeSize.read() } });
  });

  router.register("PUT", DATA_PATHS.tradeSize, async (context) => {
    validateQuery(context.request);
    requireAuthenticated(context);
    if (!context.auth.principal.roles.some((role) => role === "admin" || role === "operator")) {
      throw new ApiError(403, "FORBIDDEN", "Access is not permitted.");
    }
    if (typeof repositories.tradeSize?.save !== "function") {
      throw new ApiError(503, "TRADE_SIZE_UNAVAILABLE", "The trade size is not available.");
    }
    const body = await readSmallJsonBody(context.request);
    try {
      const tradeSize = await repositories.tradeSize.save(
        body?.sizes, String(context.auth.principal.subject).slice(0, 100));
      sendJson(context, 200, { data: { tradeSize } });
    } catch (error) {
      if (error?.name === "TradeSizeError") {
        throw new ApiError(400, error.code, error.message);
      }
      logger?.error?.(JSON.stringify({
        event: "trade_size_write_failed",
        requestId: context.requestId,
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      throw new ApiError(503, "TRADE_SIZE_UNAVAILABLE", "The trade size could not be saved.");
    }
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
// What the sell-all popup shows: every position with its result after fee and slippage, and the total.
function summarizeSellAll(result) {
  const items = (result.items ?? []).map((item) => ({
    id: item.id, symbol: item.symbol, strategyVersion: item.strategyVersion ?? null,
    pnl: Number(item.pnl), fee: Number(item.fee), slippage: Number(item.slippage),
    netProceeds: Number(item.netProceeds)
  }));
  return {
    items,
    skipped: (result.skipped ?? []).map((item) => ({ symbol: item.symbol, reason: String(item.reason) })),
    totalPnl: items.reduce((sum, item) => sum + item.pnl, 0),
    totalFees: items.reduce((sum, item) => sum + item.fee + item.slippage, 0)
  };
}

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
    const watch = build(decisions, nowMs);
    if (watch.status !== "BUYING" || typeof aiDecisions.listLatestBuyOutcomes !== "function") {
      return watch;
    }
    // Informative only: if the executor outcomes cannot be read, the plain signal status stays.
    const outcomes = await aiDecisions.listLatestBuyOutcomes({
      strategyVersion,
      since: new Date(nowMs - 2 * STRATEGY_WATCH_MAX_AGE_MS)
    }).catch(() => null);
    return applyExecutionOutcomes(watch, outcomes);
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
