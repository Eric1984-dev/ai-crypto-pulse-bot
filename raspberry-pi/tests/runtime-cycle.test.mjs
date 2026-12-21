import assert from "node:assert/strict";
import test from "node:test";
import { createRuntimeCycle } from "../src/services/runtime-cycle.mjs";
import {
  createDataRetentionService,
  DATA_RETENTION_POLICIES
} from "../src/services/data-retention-service.mjs";

const ANALYSIS_RUN_ID = "00000000-0000-4000-8000-000000000001";

function makeCycle(overrides = {}) {
  const calls = [];
  const paperRunIds = [];
  const statusUpdates = [];
  let snapshotRefreshCount = 0;
  const cycle = createRuntimeCycle({
    ingestMarketData: async ({ includeSnapshots }) => {
      if (includeSnapshots === false) {
        calls.push("ingestion");
      } else {
        snapshotRefreshCount += 1;
        calls.push(snapshotRefreshCount === 1
          ? "snapshot-refresh"
          : "execution-snapshot-refresh");
      }
      return { status: "partial", durationMs: 1 };
    },
    analyzeMarkets: async ({ refreshMarketSnapshots }) => {
      await refreshMarketSnapshots();
      calls.push("analysis");
      return { status: "completed", analysisRunId: ANALYSIS_RUN_ID };
    },
    runPaperTrading: async ({ analysisRunId }) => {
      calls.push("paper");
      paperRunIds.push(analysisRunId);
      return { status: "COMPLETED" };
    },
    updateAgentStatus: async (status) => statusUpdates.push(status),
    retentionService: { plan: () => ({ deletionEnabled: false }) },
    now: () => new Date("2026-01-01T12:00:00.000Z"),
    logger: { info() {}, error() {} },
    ...overrides
  });
  return { cycle, calls, paperRunIds, statusUpdates };
}

test("runtime cycle allows per-market partial ingestion and preserves stage order", async () => {
  const stageClock = [
    "2026-01-01T12:03:30.000Z",
    "2026-01-01T12:03:44.000Z",
    "2026-01-01T12:03:45.000Z",
    "2026-01-01T12:03:48.000Z"
  ];
  const { cycle, calls, paperRunIds, statusUpdates } = makeCycle({
    now: () => new Date(stageClock.shift())
  });

  const result = await cycle.run({
    slot: new Date("2026-01-01T12:00:00.000Z"),
    intervals: ["1m", "1h"]
  });

  assert.equal(result.status, "COMPLETED");
  assert.deepEqual(result.stages, {
    ingestion: "partial",
    aiAnalysis: "completed",
    paperTrading: "COMPLETED",
    positionExits: "COMPLETED"
  });
  assert.deepEqual(result.stageTimes, {
    aiAnalysis: {
      startedAt: "2026-01-01T12:03:30.000Z",
      completedAt: "2026-01-01T12:03:44.000Z"
    },
    paperTrading: {
      startedAt: "2026-01-01T12:03:45.000Z",
      completedAt: "2026-01-01T12:03:48.000Z"
    }
  });
  assert.deepEqual(calls, [
    "ingestion",
    "snapshot-refresh",
    "analysis",
    "execution-snapshot-refresh",
    "paper"
  ]);
  assert.deepEqual(paperRunIds, [ANALYSIS_RUN_ID]);
  assert.deepEqual(statusUpdates.map(({ status }) => status), [
    "ACTIVE",
    "ANALYZING",
    "ACTIVE",
    "ACTIVE"
  ]);
});

test("runtime refreshes snapshots after analysis inputs and before signal evaluation", async () => {
  const calls = [];
  const logs = [];
  let refreshedAt = null;
  let executionRefreshAt = null;
  let snapshotAgeAtAnalysisMs = null;
  const analysisTime = new Date("2026-01-01T12:03:31.000Z");
  const cycle = createRuntimeCycle({
    ingestMarketData: async ({ intervals, includeSnapshots }) => {
      if (includeSnapshots === false) {
        calls.push("candle-ingestion");
        assert.deepEqual(intervals, ["1m", "15m"]);
        return { status: "completed", durationMs: 180_000 };
      }
      calls.push(refreshedAt === null
        ? "snapshot-refresh"
        : "execution-snapshot-refresh");
      assert.deepEqual(intervals, []);
      if (refreshedAt === null) {
        refreshedAt = new Date("2026-01-01T12:03:30.000Z");
      } else {
        executionRefreshAt = new Date("2026-01-01T12:03:45.000Z");
      }
      return { status: "completed", durationMs: 100 };
    },
    analyzeMarkets: async ({ refreshMarketSnapshots }) => {
      calls.push("analysis-inputs-loaded");
      await refreshMarketSnapshots();
      calls.push("analysis");
      if (refreshedAt) {
        snapshotAgeAtAnalysisMs = analysisTime.getTime() - refreshedAt.getTime();
      }
      return {
        status: "completed",
        analysisRunId: ANALYSIS_RUN_ID,
        staleMarketDataDecisions: 1
      };
    },
    runPaperTrading: async () => {
      calls.push("paper");
      assert.ok(executionRefreshAt);
      return { status: "COMPLETED" };
    },
    updateAgentStatus: async () => {},
    retentionService: { plan: () => ({ deletionEnabled: false }) },
    now: () => analysisTime,
    logger: {
      info(message) {
        logs.push(JSON.parse(message));
      },
      error() {}
    }
  });

  const result = await cycle.run({
    slot: new Date("2026-01-01T12:00:00.000Z"),
    intervals: ["1m", "15m"]
  });

  assert.equal(result.status, "COMPLETED");
  assert.deepEqual(calls, [
    "candle-ingestion",
    "analysis-inputs-loaded",
    "snapshot-refresh",
    "analysis",
    "execution-snapshot-refresh",
    "paper"
  ]);
  assert.ok(snapshotAgeAtAnalysisMs >= 0 && snapshotAgeAtAnalysisMs < 60_000);
  assert.deepEqual(logs.find(({ event }) => event === "runtime_cycle_completed"), {
    event: "runtime_cycle_completed",
    cycleAt: "2026-01-01T12:00:00.000Z",
    ingestionStatus: "completed",
    candleIngestionDurationMs: 180_000,
    snapshotRefreshStatus: "completed",
    snapshotRefreshDurationMs: 100,
    executionSnapshotRefreshStatus: "completed",
    executionSnapshotRefreshDurationMs: 100,
    analysisStatus: "completed",
    staleMarketDataDecisions: 1,
    tradingStatus: "COMPLETED",
    positionExitStatus: "COMPLETED",
    retentionDeletionEnabled: false
  });
});

test("runtime skips analysis when the final snapshot refresh fails", async () => {
  const { cycle, calls, statusUpdates } = makeCycle({
    ingestMarketData: async ({ includeSnapshots }) => {
      calls.push(includeSnapshots === false ? "ingestion" : "snapshot-refresh");
      return {
        status: includeSnapshots === false ? "completed" : "failed",
        durationMs: 1
      };
    },
    analyzeMarkets: async ({ refreshMarketSnapshots }) => {
      await refreshMarketSnapshots();
      calls.push("analysis");
      return { status: "completed", analysisRunId: ANALYSIS_RUN_ID };
    }
  });

  const result = await cycle.run({
    slot: new Date("2026-01-01T12:00:00.000Z"),
    intervals: ["1m"]
  });

  assert.equal(result.status, "FAILED");
  assert.equal(result.stage, "market-snapshot-refresh");
  assert.deepEqual(calls, ["ingestion", "snapshot-refresh"]);
  assert.equal(statusUpdates.at(-1).status, "ERROR");
});

test("final snapshot refresh failure preserves the ingestion failure code in agent status", async () => {
  const { cycle, statusUpdates } = makeCycle({
    ingestMarketData: async ({ includeSnapshots }) => includeSnapshots === false
      ? { status: "completed", durationMs: 1 }
      : { status: "failed", failureCode: "POSTGRES_QUERY_TIMEOUT", durationMs: 1 },
    analyzeMarkets: async ({ refreshMarketSnapshots }) => {
      await refreshMarketSnapshots();
      return { status: "completed", analysisRunId: ANALYSIS_RUN_ID };
    }
  });

  const result = await cycle.run({
    slot: new Date("2026-01-01T12:00:00.000Z"),
    intervals: ["1m"]
  });

  assert.equal(result.status, "FAILED");
  assert.equal(result.stage, "market-snapshot-refresh");
  assert.equal(result.code, "POSTGRES_QUERY_TIMEOUT");
  assert.match(statusUpdates.at(-1).errorMessage, /POSTGRES_QUERY_TIMEOUT/);
});

test("runtime skips paper trading when its final execution quote refresh fails", async () => {
  let snapshotRefreshCount = 0;
  const { cycle, calls, statusUpdates } = makeCycle({
    ingestMarketData: async ({ includeSnapshots }) => {
      if (includeSnapshots === false) {
        calls.push("ingestion");
        return { status: "completed" };
      }
      snapshotRefreshCount += 1;
      calls.push(snapshotRefreshCount === 1
        ? "snapshot-refresh"
        : "execution-snapshot-refresh");
      return { status: snapshotRefreshCount === 1 ? "completed" : "failed" };
    }
  });

  const result = await cycle.run({
    slot: new Date("2026-01-01T12:00:00.000Z"),
    intervals: ["1m"]
  });

  assert.equal(result.status, "FAILED");
  assert.equal(result.stage, "paper-trading-snapshot-refresh");
  assert.deepEqual(calls, [
    "ingestion",
    "snapshot-refresh",
    "analysis",
    "execution-snapshot-refresh"
  ]);
  assert.equal(statusUpdates.at(-1).status, "ERROR");
});

test("runtime cycle services deferred exit checks at serialized stage boundaries", async () => {
  const { cycle, calls, statusUpdates } = makeCycle();

  await cycle.run({
    slot: new Date("2026-01-01T12:00:00.000Z"),
    runPendingPositionExitCheck: async () => {
      calls.push("exit-check");
    }
  });

  assert.deepEqual(calls, [
    "ingestion",
    "exit-check",
    "snapshot-refresh",
    "analysis",
    "exit-check",
    "execution-snapshot-refresh",
    "paper",
    "exit-check",
    "exit-check"
  ]);
  assert.deepEqual(statusUpdates.map(({ status }) => status), [
    "ACTIVE",
    "ANALYZING",
    "ACTIVE",
    "ACTIVE"
  ]);
});

test("runtime cycle hands the pending exit check to candle ingestion as its checkpoint", async () => {
  const calls = [];
  const checkpointReceived = [];
  const { cycle } = makeCycle({
    ingestMarketData: async ({ includeSnapshots, onCheckpoint }) => {
      if (includeSnapshots === false) {
        checkpointReceived.push(typeof onCheckpoint);
        calls.push("ingestion-start");
        await onCheckpoint();
        calls.push("ingestion-end");
      }
      return { status: "completed", durationMs: 1 };
    }
  });

  await cycle.run({
    slot: new Date("2026-01-01T12:00:00.000Z"),
    runPendingPositionExitCheck: async () => {
      calls.push("exit-check");
    }
  });

  assert.deepEqual(checkpointReceived, ["function"]);
  assert.deepEqual(calls.slice(0, 4), [
    "ingestion-start",
    "exit-check",
    "ingestion-end",
    "exit-check"
  ]);
});

test("position exits complete within the paper-trading stage", async () => {
  const { cycle } = makeCycle({
    runPaperTrading: async () => ({
      status: "COMPLETED",
      automaticExits: 1
    })
  });

  const result = await cycle.run({ slot: new Date("2026-01-01T12:00:00.000Z") });

  assert.equal(result.status, "COMPLETED");
  assert.equal(result.stages.positionExits, "COMPLETED");
});

test("critical ingestion failures mark ERROR and skip downstream stages", async () => {
  const logs = [];
  const { cycle, calls, statusUpdates } = makeCycle({
    ingestMarketData: async () => {
      calls.push("ingestion");
      return { status: "failed", failureCode: "POSTGRES_QUERY_TIMEOUT" };
    },
    logger: {
      info() {},
      error(message) {
        logs.push(JSON.parse(message));
      }
    }
  });

  const result = await cycle.run({ slot: new Date("2026-01-01T12:00:00.000Z") });

  assert.equal(result.status, "FAILED");
  assert.equal(result.stage, "market-ingestion");
  assert.equal(result.code, "POSTGRES_QUERY_TIMEOUT");
  assert.deepEqual(calls, ["ingestion"]);
  assert.equal(statusUpdates.at(-1).status, "ERROR");
  assert.equal(
    statusUpdates.at(-1).errorMessage,
    "Runtime cycle failed during market-ingestion (POSTGRES_QUERY_TIMEOUT)."
  );
  assert.equal(logs.find(({ event }) => event === "runtime_cycle_failed").code,
    "POSTGRES_QUERY_TIMEOUT");
});

test("backend error push is deduplicated until a cycle succeeds", async () => {
  const notifications = [];
  const failures = [];
  let shouldFail = true;
  const { cycle } = makeCycle({
    ingestMarketData: async () => shouldFail
      ? { status: "failed" }
      : { status: "completed" },
    notifyBackendError: async (incident) => notifications.push(incident)
  });
  const slot = new Date("2026-01-01T12:00:00.000Z");

  failures.push(await cycle.run({ slot }));
  failures.push(await cycle.run({ slot }));
  assert.deepEqual(failures.map(({ status }) => status), ["FAILED", "FAILED"]);
  assert.equal(notifications.length, 1);
  assert.deepEqual(notifications[0], {
    stage: "market-ingestion",
    code: "RUNTIME_CYCLE_FAILED",
    occurredAt: "2026-01-01T12:00:00.000Z"
  });

  shouldFail = false;
  assert.equal((await cycle.run({ slot })).status, "COMPLETED");
  shouldFail = true;
  assert.equal((await cycle.run({ slot })).status, "FAILED");
  assert.equal(notifications.length, 2);
});

test("backend error notification failure does not alter a failed cycle result", async () => {
  const logs = [];
  const { cycle } = makeCycle({
    ingestMarketData: async () => ({ status: "failed" }),
    notifyBackendError: async () => {
      throw Object.assign(new Error("provider unavailable"), {
        code: "ONESIGNAL_REQUEST_FAILED"
      });
    },
    logger: {
      info() {},
      error: (message) => logs.push(JSON.parse(message))
    }
  });

  const result = await cycle.run({
    slot: new Date("2026-01-01T12:00:00.000Z")
  });

  assert.equal(result.status, "FAILED");
  assert.equal(logs.find(({ event }) =>
    event === "runtime_error_notification_failed").code, "ONESIGNAL_REQUEST_FAILED");
});

test("lost runtime ownership stops downstream work without writing status", async () => {
  let ownershipChecks = 0;
  const { cycle, calls, statusUpdates } = makeCycle({
    assertOwnership: async () => {
      ownershipChecks += 1;
      if (ownershipChecks === 3) {
        throw Object.assign(new Error("lock connection lost"), {
          code: "RUNTIME_OWNERSHIP_LOCK_LOST"
        });
      }
    }
  });

  await assert.rejects(cycle.run({
    slot: new Date("2026-01-01T12:00:00.000Z")
  }), { code: "RUNTIME_OWNERSHIP_LOCK_LOST" });
  assert.deepEqual(calls, ["ingestion"]);
  assert.deepEqual(statusUpdates.map(({ status }) => status), ["ACTIVE"]);
});

test("retention planner describes exact cutoffs but never deletes data", () => {
  const retention = createDataRetentionService({
    now: () => new Date("2026-01-01T00:00:00.000Z")
  });
  const plan = retention.plan();

  assert.equal(plan.deletionEnabled, false);
  assert.equal(plan.deletedRows, 0);
  assert.equal(plan.policies.length, 12);
  assert.equal(plan.policies.find(({ interval }) => interval === "1m").cutoffAt,
    "2025-12-02T00:00:00.000Z");
  assert.equal(plan.policies.find(({ interval }) => interval === "5m").cutoffAt,
    "2025-10-03T00:00:00.000Z");
  assert.equal(plan.policies.find(({ interval }) => interval === "4h").cutoffAt, null);
  assert.equal(DATA_RETENTION_POLICIES.find(({ table }) =>
    table === "AI_Crypto_Bot_AI_Decisions").days, 180);
  assert.equal(DATA_RETENTION_POLICIES.find(({ table }) =>
    table === "AI_Crypto_Bot_Analysis_Runs").days, null);
  assert.equal(DATA_RETENTION_POLICIES.find(({ table }) =>
    table === "AI_Crypto_Bot_Candle_Gaps").days, null);
  assert.equal(DATA_RETENTION_POLICIES.find(({ table }) =>
    table === "AI_Crypto_Bot_Paper_Execution_Audit").days, null);
});
