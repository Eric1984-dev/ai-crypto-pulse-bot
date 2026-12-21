const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export class RuntimeCycleError extends Error {
  constructor(stage, cause) {
    super(`The runtime cycle failed during ${stage}.`, { cause });
    this.name = "RuntimeCycleError";
    this.code = cause?.code === "RUNTIME_OWNERSHIP_LOCK_LOST"
      ? cause.code
      : "RUNTIME_CYCLE_FAILED";
    this.component = "runtime-cycle";
    this.stage = stage;
  }
}

export function createRuntimeCycle({
  ingestMarketData,
  analyzeMarkets,
  runPaperTrading,
  updateAgentStatus,
  notifyBackendError = null,
  initialErrorNotificationSent = false,
  retentionService,
  assertOwnership = async () => {},
  now = () => new Date(),
  logger = console
} = {}) {
  if (typeof ingestMarketData !== "function"
    || typeof analyzeMarkets !== "function"
    || typeof runPaperTrading !== "function"
    || typeof updateAgentStatus !== "function"
    || (notifyBackendError !== null && typeof notifyBackendError !== "function")
    || typeof initialErrorNotificationSent !== "boolean"
    || typeof assertOwnership !== "function"
    || !retentionService
    || typeof retentionService.plan !== "function"
    || typeof now !== "function") {
    throw new TypeError("All runtime cycle stages and status persistence are required.");
  }

  let errorNotificationActive = initialErrorNotificationSent;

  return Object.freeze({
    async run({ slot, intervals, runPendingPositionExitCheck = async () => {} }) {
      if (typeof runPendingPositionExitCheck !== "function") {
        throw new TypeError("The pending position-exit check must be callable.");
      }
      const cycleTime = readTime(slot ?? now());
      let stage = "market-ingestion";
      const stages = {
        ingestion: null,
        aiAnalysis: null,
        paperTrading: null,
        positionExits: null
      };
      const stageTimes = {
        aiAnalysis: { startedAt: null, completedAt: null },
        paperTrading: { startedAt: null, completedAt: null }
      };
      let snapshotRefresh = null;
      try {
        await assertOwnership();
        await updateAgentStatus({
          status: "ACTIVE",
          lastRunAt: null,
          errorMessage: null,
          updatedAt: cycleTime
        });
        await assertOwnership();
        // A due open-position exit check is served between ingestion batch waves, so a stop or
        // target no longer waits for the whole candle ingestion (2 to 5 minutes).
        const ingestion = await ingestMarketData({
          intervals,
          includeSnapshots: false,
          onCheckpoint: runPendingPositionExitCheck
        });
        if (!["completed", "partial"].includes(ingestion?.status)) {
          const cause = typeof ingestion?.failureCode === "string"
            ? Object.assign(new Error("Market-data ingestion failed."), {
              code: ingestion.failureCode
            })
            : undefined;
          throw new RuntimeCycleError(stage, cause);
        }
        stages.ingestion = ingestion.status;
        await runPendingPositionExitCheck();

        stage = "ai-analysis";
        await assertOwnership();
        await updateAgentStatus({
          status: "ANALYZING",
          lastRunAt: null,
          errorMessage: null,
          updatedAt: cycleTime
        });
        await assertOwnership();

        stage = "ai-analysis";
        const refreshMarketSnapshots = async () => {
          if (snapshotRefresh !== null) {
            throw new RuntimeCycleError("market-snapshot-refresh");
          }
          stage = "market-snapshot-refresh";
          try {
            await assertOwnership();
            snapshotRefresh = await ingestMarketData({
              intervals: [],
              includeSnapshots: true
            });
            if (!["completed", "partial"].includes(snapshotRefresh?.status)) {
              throw new RuntimeCycleError(stage, typeof snapshotRefresh?.failureCode === "string"
                ? Object.assign(new Error("Market snapshot refresh failed."), {
                  code: snapshotRefresh.failureCode
                })
                : undefined);
            }
            return snapshotRefresh;
          } catch (error) {
            if (error instanceof RuntimeCycleError) {
              throw error;
            }
            throw new RuntimeCycleError(stage, error);
          } finally {
            stage = "ai-analysis";
          }
        };
        stageTimes.aiAnalysis.startedAt = readTime(now()).toISOString();
        const analysis = await analyzeMarkets({ refreshMarketSnapshots });
        if (snapshotRefresh === null) {
          throw new RuntimeCycleError("market-snapshot-refresh");
        }
        stageTimes.aiAnalysis.completedAt = readTime(now()).toISOString();
        if (analysis?.status !== "completed"
          || typeof analysis.analysisRunId !== "string"
          || !UUID_PATTERN.test(analysis.analysisRunId)) {
          throw new RuntimeCycleError(stage);
        }
        stages.aiAnalysis = analysis.status;

        await assertOwnership();
        await updateAgentStatus({
          status: "ACTIVE",
          lastRunAt: null,
          errorMessage: null,
          updatedAt: cycleTime
        });
        await runPendingPositionExitCheck();
        stage = "paper-trading-snapshot-refresh";
        await assertOwnership();
        const executionSnapshotRefresh = await ingestMarketData({
          intervals: [],
          includeSnapshots: true
        });
        if (!["completed", "partial"].includes(executionSnapshotRefresh?.status)) {
          throw new RuntimeCycleError(stage);
        }

        stage = "paper-trading";
        await assertOwnership();
        stageTimes.paperTrading.startedAt = readTime(now()).toISOString();
        const trading = await runPaperTrading({
          analysisRunId: analysis.analysisRunId
        });
        stageTimes.paperTrading.completedAt = readTime(now()).toISOString();
        if (!["COMPLETED", "SKIPPED"].includes(trading?.status)) {
          throw new RuntimeCycleError(stage);
        }
        stages.paperTrading = trading.status;
        stages.positionExits = trading.status === "COMPLETED" ? "COMPLETED" : null;
        await runPendingPositionExitCheck();

        stage = "data-retention";
        const retention = retentionService.plan();
        await assertOwnership();
        await updateAgentStatus({
          status: "ACTIVE",
          lastRunAt: cycleTime,
          errorMessage: null,
          updatedAt: cycleTime
        });
        await runPendingPositionExitCheck();
        errorNotificationActive = false;
        const result = Object.freeze({
          status: "COMPLETED",
          cycleAt: cycleTime.toISOString(),
          stages: Object.freeze({ ...stages }),
          stageTimes: freezeStageTimes(stageTimes),
          ingestion,
          snapshotRefresh,
          executionSnapshotRefresh,
          analysis,
          trading,
          retention
        });
        logger.info(JSON.stringify({
          event: "runtime_cycle_completed",
          cycleAt: result.cycleAt,
          ingestionStatus: ingestion.status,
          candleIngestionDurationMs: ingestion.durationMs ?? null,
          snapshotRefreshStatus: snapshotRefresh.status,
          snapshotRefreshDurationMs: snapshotRefresh.durationMs ?? null,
          executionSnapshotRefreshStatus: executionSnapshotRefresh.status,
          executionSnapshotRefreshDurationMs: executionSnapshotRefresh.durationMs ?? null,
          analysisStatus: analysis.status,
          staleMarketDataDecisions: analysis.staleMarketDataDecisions ?? 0,
          tradingStatus: trading.status,
          positionExitStatus: stages.positionExits,
          retentionDeletionEnabled: retention.deletionEnabled
        }));
        return result;
      } catch (error) {
        const failure = error instanceof RuntimeCycleError
          ? error
          : new RuntimeCycleError(stage, error);
        const failedStageTiming = failure.stage === "ai-analysis"
          ? stageTimes.aiAnalysis
          : failure.stage === "paper-trading"
            ? stageTimes.paperTrading
            : null;
        if (failedStageTiming?.startedAt && !failedStageTiming.completedAt) {
          failedStageTiming.completedAt = readTime(now()).toISOString();
        }
        const code = safeCode(failure.cause?.code || failure.code);
        let errorStatusPersisted = false;
        let errorOccurredAt;
        if (failure.code !== "RUNTIME_OWNERSHIP_LOCK_LOST") {
          try {
            errorOccurredAt = readTime(now());
            await updateAgentStatus({
              status: "ERROR",
              lastRunAt: null,
              errorMessage: `Runtime cycle failed during ${failure.stage} (${code}).`,
              updatedAt: errorOccurredAt
            });
            errorStatusPersisted = true;
          } catch (statusError) {
            logger.error(JSON.stringify({
              event: "runtime_cycle_status_update_failed",
              code: safeCode(statusError?.code)
            }));
          }
        }
        if (errorStatusPersisted && notifyBackendError && !errorNotificationActive) {
          errorNotificationActive = true;
          try {
            await notifyBackendError({
              stage: failure.stage,
              code,
              occurredAt: errorOccurredAt.toISOString()
            });
          } catch (notificationError) {
            logger.error(JSON.stringify({
              event: "runtime_error_notification_failed",
              stage: failure.stage,
              code: safeCode(notificationError?.code)
            }));
          }
        }
        logger.error(JSON.stringify({
          event: "runtime_cycle_failed",
          stage: failure.stage,
          code
        }));
        if (failure.code === "RUNTIME_OWNERSHIP_LOCK_LOST") {
          throw failure;
        }
        return Object.freeze({
          status: "FAILED",
          stage: failure.stage,
          code,
          stages: Object.freeze({
            ...stages,
            ...(failure.stage === "market-ingestion" ? { ingestion: "FAILED" } : {}),
            ...(failure.stage === "ai-analysis" ? { aiAnalysis: "FAILED" } : {}),
            ...(failure.stage === "paper-trading" ? { paperTrading: "FAILED" } : {})
          }),
          cycleAt: cycleTime.toISOString(),
          stageTimes: freezeStageTimes(stageTimes)
        });
      }
    }
  });
}

function freezeStageTimes(stageTimes) {
  return Object.freeze({
    aiAnalysis: Object.freeze({ ...stageTimes.aiAnalysis }),
    paperTrading: Object.freeze({ ...stageTimes.paperTrading })
  });
}

function readTime(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError("The runtime cycle clock returned an invalid timestamp.");
  }
  return date;
}

function safeCode(value) {
  return typeof value === "string" && /^[A-Z0-9_]{1,64}$/.test(value)
    ? value
    : "RUNTIME_CYCLE_FAILED";
}
