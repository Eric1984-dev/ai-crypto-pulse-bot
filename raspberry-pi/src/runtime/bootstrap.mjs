import { createApiServer } from "../api/server.mjs";
import { homedir } from "node:os";
import { computeCapital } from "../services/capital.mjs";
import { createTradeSizeStore } from "../services/trade-size-store.mjs";
import { join } from "node:path";
import { createLiveExecutor } from "../services/live-execution.mjs";
import { createLiveCredentialsStore, createManagedExchange } from "../services/live-credentials-store.mjs";
import { createTradingModeService } from "../services/trading-mode-service.mjs";
import { createPersistentSessionStore } from "../auth/persistent-session-store.mjs";
import { createPostgresPool } from "../database/pool.mjs";
import { createOperationalHealthSnapshot } from "../monitoring/operational-health.mjs";
import { createRequestMetrics } from "../monitoring/request-metrics.mjs";
import { AiTraderRepository } from "../repositories/ai-trader-repository.mjs";
import { createAiTraderService, readAiTraderConfig } from "../services/ai-trader-service.mjs";
import { createNewsCollector } from "../services/ai-trader-news.mjs";
import { AiDecisionsRepository } from "../repositories/ai-decisions-repository.mjs";
import { DashboardRepository } from "../repositories/dashboard-repository.mjs";
import { MarketDataRepository } from "../repositories/market-data-repository.mjs";
import { PaperTradingRepository } from "../repositories/paper-trading-repository.mjs";
import {
  createOneSignalBackendErrorNotifier,
  createOneSignalPlanUsageNotifier,
  createOneSignalTradeNotifier
} from "../services/onesignal-trade-notifier.mjs";
import { RuntimeStatusRepository } from "../repositories/runtime-status-repository.mjs";
import { WatchedMarketsRepository } from "../repositories/watched-markets-repository.mjs";
import { createAiAnalysisDatabaseConfig } from "../analyze-ai.mjs";
import { createIngestionDatabaseConfig } from "../ingest-market-data.mjs";
import { createDataRetentionService } from "../services/data-retention-service.mjs";
import {
  createPaperTradingDatabaseConfig,
  createPaperTradingService
} from "../services/paper-trading-service.mjs";
import { createRuntimeCycle } from "../services/runtime-cycle.mjs";
import {
  acquireRuntimeOwnershipLock,
  createRuntimeScheduler
} from "../services/runtime-scheduler.mjs";
import { validateAIAnalysisRuntimeContracts } from "../services/ai-analysis-contract-validation.mjs";
import { validateIngestionRuntimeContracts } from "../services/contract-validation.mjs";
import { validatePaperTradingRuntimeContracts } from "../services/paper-trading-contract-validation.mjs";
import { createReadinessService } from "../services/readiness-service.mjs";
import { validateRuntimeContracts } from "../services/contract-validation.mjs";
import {
  runAiAnalysisStage,
  runMarketIngestionStage,
  runPositionExitIngestionStage
} from "./worker-stages.mjs";

const RUNTIME_FAILURE_CODE_PATTERN = /^[A-Z0-9_]{1,48}$/;
const RUNTIME_FAILURE_STAGE_PATTERN = /^[a-z][a-z0-9-]{0,47}$/;

export function createRuntimeFailureRecord(error, {
  stage = error?.stage,
  occurredAt = new Date()
} = {}) {
  if (!(occurredAt instanceof Date) || !Number.isFinite(occurredAt.getTime())) {
    throw new TypeError("A valid runtime failure timestamp is required.");
  }
  const safeStage = typeof stage === "string" && RUNTIME_FAILURE_STAGE_PATTERN.test(stage)
    ? stage
    : "runtime-cycle";
  const seen = new Set();
  let current = error;
  let code = null;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if (typeof current.code === "string"
      && RUNTIME_FAILURE_CODE_PATTERN.test(current.code)
      && current.code !== "RUNTIME_CYCLE_FAILED") {
      code = current.code;
      break;
    }
    current = current.cause;
  }
  return Object.freeze({
    stage: safeStage,
    code: code || "RUNTIME_CYCLE_FAILED",
    occurredAt: occurredAt.toISOString()
  });
}

function waitForListening(server, host, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

export async function startRuntime(config, {
  Pool,
  logger = console,
  createServerImpl,
  validateContracts = validateRuntimeContracts,
  validateIngestionContracts = validateIngestionRuntimeContracts,
  validateAIContracts = validateAIAnalysisRuntimeContracts,
  validatePaperContracts = validatePaperTradingRuntimeContracts,
  authenticationProvider,
  createSessionStoreImpl = createPersistentSessionStore,
  env = process.env,
  fetchImpl = globalThis.fetch,
  onFatal
} = {}) {
  if (onFatal !== undefined && typeof onFatal !== "function") {
    throw new TypeError("The runtime fatal-failure handler must be a function.");
  }
  const apiConfig = withPoolMax(config, 2);
  const pool = createPostgresPool(apiConfig, { Pool, logger });
  let server;
  let paperPool;
  let ownershipLock;
  let scheduler;
  try {
    ownershipLock = await acquireRuntimeOwnershipLock(pool);
    const validation = await validateContracts(pool, config, { logger });
    const ingestionConfig = createIngestionDatabaseConfig(config, env);
    await validateWorkerConfig(
      ingestionConfig,
      Pool,
      logger,
      (workerPool, workerConfig) =>
        validateIngestionContracts(workerPool, workerConfig, { logger })
    );
    const aiConfig = createAiAnalysisDatabaseConfig(config, env);
    await validateWorkerConfig(
      aiConfig,
      Pool,
      logger,
      (workerPool, workerConfig) =>
        validateAIContracts(workerPool, workerConfig, { logger })
    );
    const paperConfig = createPaperTradingDatabaseConfig(config, env);
    // Live trading logs each real order in its own short transaction while the trade transaction is
    // open, so the paper pool needs a second connection then.
    paperPool = createPostgresPool(
      withPoolMax(paperConfig, 2), { Pool, logger }
    );
    const paperValidation = await validatePaperContracts(paperPool, paperConfig, { logger });
    const paperRepository = new PaperTradingRepository(paperPool, { logger });
    const tradeNotifier = createOneSignalTradeNotifier({
      enabled: config.pushNotifications.enabled,
      appId: config.pushNotifications.oneSignalAppId,
      restApiKey: config.pushNotifications.oneSignalRestApiKey
    }, { fetchImpl, logger });
    const backendErrorNotifier = createOneSignalBackendErrorNotifier({
      enabled: config.pushNotifications.enabled,
      appId: config.pushNotifications.oneSignalAppId,
      restApiKey: config.pushNotifications.oneSignalRestApiKey
    }, { fetchImpl, logger });
    // The signed exchange client exists only with ENABLE_LIVE_TRADING=true and valid credentials
    // (the config refuses to start otherwise). Without it, a LIVE mode row can never place an order.
    // Credentials and limits are entered on the Settings page and kept in an owner-only file on the
    // Pi (LIVE_CREDENTIALS_FILE); BITVAVO_* in the .env still works as a fallback. Without keys the
    // exchange client throws, a LIVE row cannot trade, and the mode can only be PAPER.
    const credentialsStore = createLiveCredentialsStore({
      filePath: env.LIVE_CREDENTIALS_FILE?.trim()
        || join(homedir(), ".cryptopulse", "live-credentials.json"),
      fallback: config.liveTradingEnabled ? config.liveTrading : null,
      defaults: config.liveTrading
    });
    const exchange = createManagedExchange({ store: credentialsStore, fetchImpl });
    // Euro size of one position, separate for paper and live (Settings page).
    const tradeSize = createTradeSizeStore({
      filePath: env.TRADE_SIZE_FILE?.trim() || join(homedir(), ".cryptopulse", "trade-size.json")
    });
    const live = exchange
      ? {
        executor: createLiveExecutor({
          exchange,
          maxOrderEur: () => tradeSize.get("LIVE"),
          logger,
          orderLog: {
            begin: (order) => paperRepository.beginLiveOrder(order),
            update: (clientOrderId, fields) => paperRepository.updateLiveOrder(clientOrderId, fields)
          }
        })
      }
      : null;
    const paperTrading = createPaperTradingService({
      // The AI Trader service is created below; it is only called while a cycle runs.
      aiCapitalShare: () => aiTrader.capitalShare(),
      marketPhase: () => aiTrader.marketPhase(),
      repository: paperRepository,
      tradeNotifier,
      logger,
      live,
      tradeSize
    });
    const tradingModeService = createTradingModeService({
      repository: paperRepository,
      exchange,
      store: credentialsStore,
      tradeSize,
      paperPositions: {
        sellAll: () => paperTrading.sellPositionsNow({ mode: "PAPER", dryRun: false })
      },
      config: config.liveTrading,
      logger
    });
    const readTradingMode = () => paperTrading.readTradingMode();
    const existingStatus = await paperTrading.readAgentStatus();
    if (!existingStatus) {
      const error = new Error("The existing singleton runtime status row is missing.");
      error.code = "PAPER_TRADING_STATUS_ROW_MISSING";
      throw error;
    }
    let startupError = existingStatus.status === "ERROR"
      ? { stage: "runtime-startup", code: "RUNTIME_STATUS_ERROR_ON_STARTUP" }
      : null;
    if (existingStatus.status !== "STOPPED"
      && (existingStatus.status === "ACTIVE"
        || existingStatus.status === "ANALYZING"
        || existingStatus.is_analyzing)) {
      await paperTrading.updateAgentStatus({
        status: "ERROR",
        errorMessage: "Interrupted runtime activity was detected during startup.",
        updatedAt: new Date()
      });
      startupError = {
        stage: "runtime-startup",
        code: "RUNTIME_ACTIVITY_INTERRUPTED"
      };
      logger.warn(JSON.stringify({
        event: "runtime_interrupted_activity_recovered",
        code: "RUNTIME_ACTIVITY_INTERRUPTED"
      }));
    }
    const initialErrorNotificationSent = Boolean(startupError && backendErrorNotifier);
    if (startupError && backendErrorNotifier) {
      try {
        await backendErrorNotifier({
          ...startupError,
          occurredAt: new Date().toISOString()
        });
      } catch (error) {
        logger.error(JSON.stringify({
          event: "runtime_error_notification_failed",
          stage: startupError.stage,
          code: safeErrorCode(error)
        }));
      }
    }

    const retentionService = createDataRetentionService();
    const runtimeCycle = createRuntimeCycle({
      ingestMarketData: ({ intervals, includeSnapshots, onCheckpoint }) => runMarketIngestionStage({
        config,
        env,
        Pool,
        fetchImpl,
        logger,
        intervals,
        includeSnapshots,
        onCheckpoint
      }),
      analyzeMarkets: ({ refreshMarketSnapshots }) => runAiAnalysisStage({
        config,
        env,
        Pool,
        logger,
        refreshMarketSnapshots,
        readTradingMode,
        readStrategySwitches: () => paperRepository.readStrategySwitches(),
        readAiTraderSignals: (since) => paperRepository.readAiTraderSignals({
          since: new Date(since.getTime() - 21 * 24 * 60 * 60 * 1000)
        })
      }),
      runPaperTrading: ({ analysisRunId }) => paperTrading.run({ analysisRunId }),
      updateAgentStatus: (status) => paperTrading.updateAgentStatus(status),
      notifyBackendError: backendErrorNotifier,
      initialErrorNotificationSent,
      assertOwnership: () => ownershipLock.assertHeld(),
      retentionService,
      logger
    });
    // The AI Trader (a language model proposing paper trades) runs on its own timer, never inside
    // the analysis cycle. Without AI_TRADER_ENABLED=true it makes no call and uses no tokens.
    const aiTraderConfig = readAiTraderConfig(env);
    const aiTrader = createAiTraderService({
      config: aiTraderConfig,
      newsCollector: aiTraderConfig.enabled && aiTraderConfig.newsLog ? createNewsCollector() : null,
      market: new AiTraderRepository(pool, { logger, readTradingMode }),
      paper: paperRepository,
      // Usable capital of the active portfolio (starting capital minus invested, never the profit).
      readUsableCapital: async () => {
        const mode = await readTradingMode();
        return paperRepository.withTransaction(async (client) => {
          const account = await paperRepository.getSystemPortfolio(client, mode);
          if (!account || account.status !== "READY") {
            return 0;
          }
          return computeCapital({
            startingBalance: account.portfolio.starting_balance,
            availableBalance: account.portfolio.available_balance,
            openPositions: await paperRepository.listOpenPositions(client, account.portfolio.id)
          }).usable;
        });
      },
      readLiveSince: () => paperTrading.readLiveSince(),
      readStartingCapital: async () => {
        const mode = await readTradingMode();
        return paperRepository.withTransaction(async (client) => {
          const account = await paperRepository.getSystemPortfolio(client, mode);
          return account?.status === "READY" ? Number(account.portfolio.starting_balance) : null;
        });
      },
      notifyPlanUsage: createOneSignalPlanUsageNotifier({
        enabled: config.pushNotifications.enabled,
        appId: config.pushNotifications.oneSignalAppId,
        restApiKey: config.pushNotifications.oneSignalRestApiKey
      }, { fetchImpl, logger }),
      logger
    });
    const runtimeHealth = {
      scheduler: "starting",
      lastCycle: null,
      currentStage: null,
      lastFailure: startupError
        ? createRuntimeFailureRecord(startupError)
        : null,
      positionExitMonitor: null
    };
    const recordPositionExitMonitor = (result) => {
      runtimeHealth.positionExitMonitor = {
        checkedAt: new Date().toISOString(),
        deferredAt: null,
        scheduledAt: null,
        ...result
      };
    };
    const recordDeferredPositionExitCheck = ({ scheduledAt, deferredAt, reason }) => {
      const previous = runtimeHealth.positionExitMonitor;
      runtimeHealth.positionExitMonitor = {
        status: "DEFERRED",
        checkedAt: previous?.checkedAt || null,
        positionsChecked: previous?.positionsChecked ?? null,
        automaticExits: previous?.automaticExits ?? null,
        reason,
        deferredAt,
        scheduledAt
      };
    };
    let positionExitErrorNotificationActive = false;
    const runPositionExitCheck = async ({ slot }) => {
      await ownershipLock.assertHeld();
      const previousStage = runtimeHealth.currentStage;
      runtimeHealth.currentStage = "position-exit-monitor";
      let positionsChecked = 0;
      try {
        const openPositions = await paperTrading.listOpenPositionSymbols();
        if (openPositions.status !== "READY" || openPositions.symbols.length === 0) {
          const reason = openPositions.status === "READY"
            ? "NO_OPEN_POSITIONS"
            : "SYSTEM_PORTFOLIO_NOT_PROVISIONED";
          recordPositionExitMonitor({
            status: "SKIPPED",
            positionsChecked: 0,
            automaticExits: 0,
            reason
          });
          logger.info(JSON.stringify({
            event: "runtime_position_exit_check_skipped",
            reason,
            scheduledAt: slot.toISOString()
          }));
          positionExitErrorNotificationActive = false;
          return Object.freeze({
            status: "SKIPPED",
            reason
          });
        }
        positionsChecked = openPositions.symbols.length;

        const ingestion = await runPositionExitIngestionStage({
          config,
          env,
          Pool,
          fetchImpl,
          logger,
          symbols: openPositions.symbols
        });
        if (ingestion.status === "failed") {
          const error = new Error("Targeted market data for open positions could not be refreshed.");
          error.code = "POSITION_EXIT_DATA_REFRESH_FAILED";
          error.component = "runtime-position-exit-monitor";
          throw error;
        }
        if (ingestion.snapshots.status !== "completed") {
          recordPositionExitMonitor({
            status: "SKIPPED",
            positionsChecked,
            automaticExits: 0,
            reason: "CURRENT_MARK_UNAVAILABLE"
          });
          logger.warn(JSON.stringify({
            event: "runtime_position_exit_check_skipped",
            reason: "CURRENT_MARK_UNAVAILABLE",
            symbols: openPositions.symbols,
            snapshotStatus: ingestion.snapshots.status
          }));
          return Object.freeze({
            status: "SKIPPED",
            reason: "CURRENT_MARK_UNAVAILABLE",
            ingestionStatus: ingestion.status
          });
        }

        await ownershipLock.assertHeld();
        const trading = await paperTrading.run({ exitOnly: true });
        if (!["COMPLETED", "SKIPPED"].includes(trading.status)) {
          const error = new Error("The exit-only paper trading pass returned an invalid status.");
          error.code = "POSITION_EXIT_EXECUTION_FAILED";
          error.component = "runtime-position-exit-monitor";
          throw error;
        }
        positionExitErrorNotificationActive = false;
        logger.info(JSON.stringify({
          event: "runtime_position_exit_check_completed",
          scheduledAt: slot.toISOString(),
          symbols: openPositions.symbols,
          ingestionStatus: ingestion.status,
          tradingStatus: trading.status,
          tradesExecuted: trading.tradesExecuted,
          automaticExits: trading.automaticExits
        }));
        recordPositionExitMonitor({
          status: "COMPLETED",
          positionsChecked,
          automaticExits: trading.automaticExits,
          reason: null
        });
        return Object.freeze({
          status: trading.status,
          ingestionStatus: ingestion.status,
          symbols: openPositions.symbols,
          tradesExecuted: trading.tradesExecuted,
          automaticExits: trading.automaticExits
        });
      } catch (error) {
        runtimeHealth.lastFailure = createRuntimeFailureRecord(error, {
          stage: "position-exit-monitor",
          occurredAt: new Date()
        });
        recordPositionExitMonitor({
          status: "FAILED",
          positionsChecked,
          automaticExits: 0,
          reason: "MONITOR_FAILED"
        });
        if (error?.code !== "RUNTIME_OWNERSHIP_LOCK_LOST") {
          const occurredAt = new Date();
          let errorStatusPersisted = false;
          try {
            await paperTrading.updateAgentStatus({
              status: "ERROR",
              lastRunAt: null,
              errorMessage: "Runtime position exit monitor failed.",
              updatedAt: occurredAt
            });
            errorStatusPersisted = true;
          } catch (statusError) {
            logger.error(JSON.stringify({
              event: "runtime_position_exit_status_update_failed",
              code: safeErrorCode(statusError)
            }));
          }
          if (errorStatusPersisted && backendErrorNotifier
            && !positionExitErrorNotificationActive) {
            positionExitErrorNotificationActive = true;
            try {
              await backendErrorNotifier({
                stage: "position-exit-monitor",
                code: safeErrorCode(error),
                occurredAt: occurredAt.toISOString()
              });
            } catch (notificationError) {
              logger.error(JSON.stringify({
                event: "runtime_error_notification_failed",
                stage: "position-exit-monitor",
                code: safeErrorCode(notificationError)
              }));
            }
          }
        }
        throw error;
      } finally {
        runtimeHealth.currentStage = previousStage;
      }
    };
    scheduler = createRuntimeScheduler({
      runCycle: async (cycle) => {
        await ownershipLock.assertHeld();
        runtimeHealth.currentStage = "pipeline";
        try {
          const result = await runtimeCycle.run(cycle);
          runtimeHealth.lastCycle = result;
          return result;
        } catch (error) {
          runtimeHealth.lastFailure = createRuntimeFailureRecord(error);
          throw error;
        } finally {
          runtimeHealth.currentStage = null;
        }
      },
      runPositionExitCheck,
      onPositionExitCheckDeferred: recordDeferredPositionExitCheck,
      onFatal: (error) => {
        runtimeHealth.scheduler = "error";
        runtimeHealth.currentStage = null;
        runtimeHealth.lastFailure = createRuntimeFailureRecord(error, {
          stage: "scheduler",
          occurredAt: new Date()
        });
        onFatal?.(error);
      },
      logger
    });
    const readiness = createReadinessService({
      pool,
      databaseName: config.database.name,
      startupValidation: validation,
      logger
    });
    const requestMetrics = createRequestMetrics();
    const sessionStore = await createSessionStoreImpl({
      filePath: config.api.sessionStorePath,
      ttlMs: config.api.sessionTtlMs,
      absoluteTtlMs: Math.max(config.api.sessionAbsoluteTtlMs, config.api.sessionTtlMs),
      maxSessions: config.api.sessionMax,
      dashboardAuth: config.api.dashboardAuth
    });
    const getOperationalHealth = () => createOperationalHealthSnapshot({
      pool,
      requestMetrics,
      runtimeStatus: runtimeHealth
    });
    const dataRepositories = Object.freeze({
      watchedMarkets: new WatchedMarketsRepository(pool, { logger }),
      marketData: new MarketDataRepository(pool, { logger }),
      aiDecisions: new AiDecisionsRepository(pool, { logger }),
      dashboard: new DashboardRepository(pool, { logger, readTradingMode }),
      tradingMode: Object.freeze({
        liveSince: () => paperTrading.readLiveSince(),
        status: () => tradingModeService.status(),
        switchMode: (change, changedBy) => tradingModeService.switchMode(change, changedBy),
        saveCredentials: (input) => tradingModeService.saveCredentials(input),
        clearCredentials: () => tradingModeService.clearCredentials(),
        testConnection: () => tradingModeService.testConnection()
      }),
      runtimeStatus: new RuntimeStatusRepository(pool, { logger }),
      aiTrader: Object.freeze({
        status: () => aiTrader.readStatus(),
        saveSettings: (change, changedBy) => aiTrader.saveSettings(change, changedBy)
      }),
      positions: Object.freeze({
        // "Sell now" for one open position of the ACTIVE mode: preview first, then execute.
        previewSell: async (positionId) => paperTrading.sellPositionsNow({
          mode: await readTradingMode(), positionId, dryRun: true }),
        sell: async (positionId) => paperTrading.sellPositionsNow({
          mode: await readTradingMode(), positionId, dryRun: false })
      }),
      emergency: Object.freeze({
        setState: (status, reason, changedBy) => paperTrading.setEmergencyState({ status, reason, changedBy }),
        // Every open position of the ACTIVE mode: preview first (nothing happens), then execute.
        previewSellAll: async () => paperTrading.sellPositionsNow({
          mode: await readTradingMode(), positionId: null, dryRun: true }),
        sellAll: async () => paperTrading.sellPositionsNow({
          mode: await readTradingMode(), positionId: null, dryRun: false }),
        mode: () => readTradingMode()
      }),
      tradeSize: Object.freeze({
        read: () => tradeSize.view(),
        save: (sizes, changedBy) => {
          tradeSize.save(sizes, changedBy);
          logger.warn?.(JSON.stringify({ event: "trade_size_changed", component: "trade-size", changedBy }));
          return tradeSize.view();
        }
      }),
      strategySwitches: Object.freeze({
        read: () => paperTrading.readStrategySwitches(),
        set: (change) => paperTrading.setStrategySwitch(change)
      })
    });
    server = createApiServer({
      readiness,
      getOperationalHealth,
      dataRepositories,
      sessionStore,
      dashboardAuth: config.api.dashboardAuth,
      authenticationProvider,
      cloudflareAccess: config.api.cloudflareAccess,
      allowedOrigins: config.api.corsOrigins,
      rateLimitMaxRequests: config.api.rateLimitMaxRequests,
      rateLimitWindowMs: config.api.rateLimitWindowMs,
      logger,
      metrics: requestMetrics,
      ...(createServerImpl ? { createServerImpl } : {})
    });
    await waitForListening(server, config.api.host, config.api.port);
    scheduler.start();
    runtimeHealth.scheduler = "running";
    const aiTraderTimer = setInterval(() => { void aiTrader.tick(); }, 60_000);
    aiTraderTimer.unref?.();
    if (existingStatus.status === "IDLE") {
      await paperTrading.updateAgentStatus({
        status: "ACTIVE",
        errorMessage: null,
        updatedAt: new Date()
      });
    }
    logger.info(JSON.stringify({
      event: "runtime_started",
      host: config.api.host,
      port: config.api.port,
      validation,
      paperTrading: paperValidation
    }));

    let closed = false;
    return Object.freeze({
      server,
      pool,
      validation,
      sessionStore,
      requestMetrics,
      async close() {
        if (closed) {
          return;
        }
        closed = true;
        clearInterval(aiTraderTimer);
        runtimeHealth.scheduler = "stopping";
        let closeError;
        let cycleStopped = false;
        try {
          cycleStopped = await scheduler.stop();
        } catch (error) {
          closeError = error;
          logger.error(JSON.stringify({
            event: "runtime_scheduler_shutdown_failed",
            code: safeErrorCode(error)
          }));
        }
        if (!cycleStopped) {
          ownershipLock.abandon();
        }
        if (cycleStopped) {
          try {
            const status = await paperTrading.readAgentStatus();
            if (status && status.status !== "STOPPED") {
              await paperTrading.updateAgentStatus({
                status: "IDLE",
                errorMessage: null,
                updatedAt: new Date()
              });
            }
          } catch (error) {
            logger.error(JSON.stringify({
              event: "runtime_shutdown_status_update_failed",
              code: safeErrorCode(error)
            }));
          }
        }
        try {
          await closeServer(server);
        } catch (error) {
          closeError ||= error;
        }
        await closePool(paperPool, logger, "paper-trading");
        try {
          if (cycleStopped) {
            await ownershipLock.release();
          }
        } catch (error) {
          closeError ||= error;
          logger.error(JSON.stringify({
            event: "runtime_lock_release_failed",
            code: safeErrorCode(error)
          }));
        }
        try {
          await pool.end();
        } catch (error) {
          closeError ||= error;
          logger.error(JSON.stringify({
            event: "runtime_api_pool_close_failed",
            code: safeErrorCode(error)
          }));
        }
        if (closeError) {
          throw closeError;
        }
      }
    });
  } catch (error) {
    if (scheduler) {
      await scheduler.stop().catch((stopError) => {
        logger.error(JSON.stringify({
          event: "runtime_scheduler_close_failed",
          code: safeErrorCode(stopError)
        }));
      });
    }
    if (server) {
      await closeServer(server).catch((closeError) => {
        logger.error(JSON.stringify({
          event: "runtime_server_close_failed",
          code: safeErrorCode(closeError)
        }));
      });
    }
    await closePool(paperPool, logger, "paper-trading");
    if (ownershipLock) {
      await ownershipLock.release().catch((lockError) => {
        logger.error(JSON.stringify({
          event: "runtime_lock_release_failed",
          code: safeErrorCode(lockError)
        }));
      });
    }
    try {
      await pool.end();
    } catch (poolError) {
      logger.error(JSON.stringify({
        event: "runtime_api_pool_close_failed",
        code: safeErrorCode(poolError)
      }));
    }
    throw error;
  }
}

export async function validateRuntime(config, {
  Pool,
  logger = console,
  validateContracts = validateRuntimeContracts
} = {}) {
  const pool = createPostgresPool(config, { Pool, logger });
  try {
    return await validateContracts(pool, config, { logger });
  } finally {
    await pool.end();
  }
}

function safeErrorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code)
    ? error.code
    : "UNKNOWN";
}

async function validateWorkerConfig(config, Pool, logger, validate) {
  const workerPool = createPostgresPool(withPoolMax(config, 1), { Pool, logger });
  let validationError;
  try {
    await validate(workerPool, config);
  } catch (error) {
    validationError = error;
    throw error;
  } finally {
    try {
      await workerPool.end();
    } catch (error) {
      if (validationError) {
        logger.error(JSON.stringify({
          event: "runtime_preflight_pool_close_failed",
          code: safeErrorCode(error)
        }));
      } else {
        throw error;
      }
    }
  }
}

function withPoolMax(config, poolMax) {
  return Object.freeze({
    ...config,
    database: Object.freeze({
      ...config.database,
      poolMax
    })
  });
}

async function closePool(pool, logger, component) {
  if (!pool) {
    return;
  }
  try {
    await pool.end();
  } catch (error) {
    logger.error(JSON.stringify({
      event: "runtime_pool_close_failed",
      component,
      code: safeErrorCode(error)
    }));
  }
}
