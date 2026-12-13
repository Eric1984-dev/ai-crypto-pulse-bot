import os from "node:os";

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function safeBytes(value) {
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

export function createOperationalHealthSnapshot({
  pool,
  requestMetrics,
  runtimeStatus = null,
  processRef = process,
  osRef = os
}) {
  const memory = processRef.memoryUsage();
  return Object.freeze({
    status: runtimeStatus ? "running" : "foundation_only",
    runtime: Object.freeze({
      api: "running",
      scheduler: runtimeStatus?.scheduler || "not_implemented"
    }),
    lastCycle: safeCycle(runtimeStatus?.lastCycle),
    currentStage: runtimeStatus?.currentStage || null,
    lastFailure: safeRuntimeFailure(runtimeStatus?.lastFailure),
    positionExitMonitor: safePositionExitMonitor(runtimeStatus?.positionExitMonitor),
    resources: Object.freeze({
      uptimeSeconds: safeBytes(processRef.uptime()),
      residentBytes: safeBytes(memory.rss),
      heapUsedBytes: safeBytes(memory.heapUsed),
      systemAvailableBytes: safeBytes(osRef.freemem()),
      systemTotalBytes: safeBytes(osRef.totalmem()),
      databasePool: Object.freeze({
        total: safeCount(pool.totalCount),
        idle: safeCount(pool.idleCount),
        waiting: safeCount(pool.waitingCount)
      })
    }),
    failureCounts: requestMetrics.getSnapshot()
  });
}

function safeCycle(cycle) {
  if (!cycle || typeof cycle !== "object") {
    return null;
  }
  const stageTimes = safeStageTimes(cycle.stageTimes);
  const stages = cycle.stages && typeof cycle.stages === "object"
    ? Object.freeze({
      ingestion: safeStatus(cycle.stages.ingestion, ["completed", "partial", "FAILED"]),
      aiAnalysis: safeStatus(cycle.stages.aiAnalysis, ["completed", "FAILED"]),
      paperTrading: safeStatus(cycle.stages.paperTrading, ["COMPLETED", "SKIPPED", "FAILED"]),
      positionExits: safeStatus(
        cycle.stages.positionExits,
        ["COMPLETED", "SKIPPED", "FAILED"]
      )
    })
    : undefined;
  return Object.freeze({
    status: typeof cycle.status === "string" ? cycle.status : null,
    ...(typeof cycle.cycleAt === "string" ? { cycleAt: cycle.cycleAt } : {}),
    ...(typeof cycle.stage === "string" ? { stage: cycle.stage } : {}),
    ...(typeof cycle.code === "string" ? { code: cycle.code } : {}),
    ...(stages ? { stages } : {}),
    ...(stageTimes ? { stageTimes } : {})
  });
}

function safeStageTimes(stageTimes) {
  if (!stageTimes || typeof stageTimes !== "object") {
    return null;
  }
  const safeStageTime = (value) => value && typeof value === "object"
    ? Object.freeze({
      startedAt: safeTimestamp(value.startedAt),
      completedAt: safeTimestamp(value.completedAt)
    })
    : null;
  return Object.freeze({
    aiAnalysis: safeStageTime(stageTimes.aiAnalysis),
    paperTrading: safeStageTime(stageTimes.paperTrading)
  });
}

function safeStatus(value, allowed) {
  return typeof value === "string" && allowed.includes(value) ? value : null;
}

function safePositionExitMonitor(monitor) {
  if (!monitor || typeof monitor !== "object") {
    return null;
  }
  return Object.freeze({
    status: safeStatus(monitor.status, ["COMPLETED", "SKIPPED", "FAILED", "DEFERRED"]),
    checkedAt: safeTimestamp(monitor.checkedAt),
    deferredAt: safeTimestamp(monitor.deferredAt),
    scheduledAt: safeTimestamp(monitor.scheduledAt),
    positionsChecked: safeCount(monitor.positionsChecked),
    automaticExits: safeCount(monitor.automaticExits),
    reason: safeStatus(monitor.reason, [
      "NO_OPEN_POSITIONS",
      "SYSTEM_PORTFOLIO_NOT_PROVISIONED",
      "CURRENT_MARK_UNAVAILABLE",
      "MONITOR_FAILED",
      "FULL_CYCLE_RUNNING"
    ])
  });
}

function safeRuntimeFailure(failure) {
  if (!failure || typeof failure !== "object"
    || typeof failure.stage !== "string"
    || !/^[a-z][a-z0-9-]{0,47}$/.test(failure.stage)
    || typeof failure.code !== "string"
    || !/^[A-Z0-9_]{1,48}$/.test(failure.code)) {
    return null;
  }
  const occurredAt = safeTimestamp(failure.occurredAt);
  return occurredAt
    ? Object.freeze({ stage: failure.stage, code: failure.code, occurredAt })
    : null;
}

function safeTimestamp(value) {
  return typeof value === "string"
    && value.length <= 40
    && Number.isFinite(Date.parse(value))
    ? value
    : null;
}
