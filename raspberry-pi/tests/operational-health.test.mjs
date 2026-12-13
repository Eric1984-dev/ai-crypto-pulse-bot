import test from "node:test";
import assert from "node:assert/strict";
import { createOperationalHealthSnapshot } from "../src/monitoring/operational-health.mjs";

test("operational health exposes bounded outcomes for each completed runtime stage", () => {
  const health = createOperationalHealthSnapshot({
    pool: { totalCount: 1, idleCount: 1, waitingCount: 0 },
    requestMetrics: { getSnapshot: () => ({ totalRequests: 0 }) },
    runtimeStatus: {
      scheduler: "running",
      lastCycle: {
        status: "COMPLETED",
        cycleAt: "2026-11-11T09:00:00.000Z",
        stages: {
          ingestion: "partial",
          aiAnalysis: "completed",
          paperTrading: "SKIPPED",
          positionExits: "COMPLETED"
        },
        stageTimes: {
          aiAnalysis: {
            startedAt: "2026-11-11T09:00:20.000Z",
            completedAt: "2026-11-11T09:00:34.000Z"
          },
          paperTrading: {
            startedAt: "2026-11-11T09:00:34.000Z",
            completedAt: "2026-11-11T09:00:39.000Z"
          }
        }
      },
      positionExitMonitor: {
        status: "COMPLETED",
        checkedAt: "2026-11-11T09:01:00.000Z",
        positionsChecked: 2,
        automaticExits: 1,
        reason: null
      },
      lastFailure: {
        stage: "ai-analysis",
        code: "AI_DECISION_WRITE_FAILED",
        occurredAt: "2026-11-11T08:55:00.000Z"
      }
    },
    processRef: {
      memoryUsage: () => ({ rss: 1, heapUsed: 1 }),
      uptime: () => 1
    },
    osRef: { freemem: () => 1, totalmem: () => 1 }
  });

  assert.equal(health.runtime.scheduler, "running");
  assert.deepEqual(health.lastCycle.stages, {
    ingestion: "partial",
    aiAnalysis: "completed",
    paperTrading: "SKIPPED",
    positionExits: "COMPLETED"
  });
  assert.deepEqual(health.lastCycle.stageTimes, {
    aiAnalysis: {
      startedAt: "2026-11-11T09:00:20.000Z",
      completedAt: "2026-11-11T09:00:34.000Z"
    },
    paperTrading: {
      startedAt: "2026-11-11T09:00:34.000Z",
      completedAt: "2026-11-11T09:00:39.000Z"
    }
  });
  assert.deepEqual(health.positionExitMonitor, {
    status: "COMPLETED",
    checkedAt: "2026-11-11T09:01:00.000Z",
    deferredAt: null,
    scheduledAt: null,
    positionsChecked: 2,
    automaticExits: 1,
    reason: null
  });
  assert.deepEqual(health.lastFailure, {
    stage: "ai-analysis",
    code: "AI_DECISION_WRITE_FAILED",
    occurredAt: "2026-11-11T08:55:00.000Z"
  });
});

test("operational health omits malformed runtime failure details", () => {
  const health = createOperationalHealthSnapshot({
    pool: { totalCount: 0, idleCount: 0, waitingCount: 0 },
    requestMetrics: { getSnapshot: () => ({}) },
    runtimeStatus: {
      lastFailure: {
        stage: "ai-analysis",
        code: "bad\nsecret",
        occurredAt: "not-a-time"
      }
    },
    processRef: {
      memoryUsage: () => ({ rss: 1, heapUsed: 1 }),
      uptime: () => 1
    },
    osRef: { freemem: () => 1, totalmem: () => 1 }
  });

  assert.equal(health.lastFailure, null);
});

test("operational health exposes a bounded deferred position-exit check", () => {
  const health = createOperationalHealthSnapshot({
    pool: { totalCount: 0, idleCount: 0, waitingCount: 0 },
    requestMetrics: { getSnapshot: () => ({}) },
    runtimeStatus: {
      positionExitMonitor: {
        status: "DEFERRED",
        checkedAt: "2026-11-11T09:00:00.000Z",
        deferredAt: "2026-11-11T09:01:05.000Z",
        scheduledAt: "2026-11-11T09:01:00.000Z",
        positionsChecked: 2,
        automaticExits: 0,
        reason: "FULL_CYCLE_RUNNING"
      }
    },
    processRef: {
      memoryUsage: () => ({ rss: 1, heapUsed: 1 }),
      uptime: () => 1
    },
    osRef: { freemem: () => 1, totalmem: () => 1 }
  });

  assert.deepEqual(health.positionExitMonitor, {
    status: "DEFERRED",
    checkedAt: "2026-11-11T09:00:00.000Z",
    deferredAt: "2026-11-11T09:01:05.000Z",
    scheduledAt: "2026-11-11T09:01:00.000Z",
    positionsChecked: 2,
    automaticExits: 0,
    reason: "FULL_CYCLE_RUNNING"
  });
});

test("operational health drops unrecognized stage status values", () => {
  const health = createOperationalHealthSnapshot({
    pool: { totalCount: 0, idleCount: 0, waitingCount: 0 },
    requestMetrics: { getSnapshot: () => ({}) },
    runtimeStatus: {
      scheduler: "running",
      lastCycle: {
        status: "FAILED",
        stages: {
          ingestion: "unexpected",
          aiAnalysis: "completed",
          paperTrading: "SKIPPED",
          positionExits: "unexpected"
        },
        stageTimes: {
          aiAnalysis: {
            startedAt: "not-a-time",
            completedAt: "2026-11-11T09:00:34.000Z"
          },
          paperTrading: "raw-error-detail"
        }
      },
      positionExitMonitor: {
        status: "unexpected",
        checkedAt: "not-a-time",
        positionsChecked: -1,
        automaticExits: "1",
        reason: "raw-error-detail"
      }
    },
    processRef: {
      memoryUsage: () => ({ rss: 1, heapUsed: 1 }),
      uptime: () => 1
    },
    osRef: { freemem: () => 1, totalmem: () => 1 }
  });

  assert.equal(health.lastCycle.stages.ingestion, null);
  assert.equal(health.lastCycle.stages.positionExits, null);
  assert.deepEqual(health.lastCycle.stageTimes, {
    aiAnalysis: {
      startedAt: null,
      completedAt: "2026-11-11T09:00:34.000Z"
    },
    paperTrading: null
  });
  assert.deepEqual(health.positionExitMonitor, {
    status: null,
    checkedAt: null,
    deferredAt: null,
    scheduledAt: null,
    positionsChecked: null,
    automaticExits: null,
    reason: null
  });
});
