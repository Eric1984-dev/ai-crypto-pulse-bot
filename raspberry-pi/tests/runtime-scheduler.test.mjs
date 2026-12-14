import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  acquireRuntimeOwnershipLock,
  createRuntimeScheduler,
  dueCandleIntervals,
  RUNTIME_CYCLE_INTERVAL_MS,
  RUNTIME_OWNERSHIP_LOCK_ID
} from "../src/services/runtime-scheduler.mjs";

test("candle cadence follows the fixed five-minute UTC cycle", () => {
  assert.deepEqual(
    dueCandleIntervals(new Date("2026-01-01T12:05:00.000Z")),
    ["1m", "5m"]
  );
  assert.deepEqual(
    dueCandleIntervals(new Date("2026-01-01T12:15:00.000Z")),
    ["1m", "5m", "15m"]
  );
  assert.deepEqual(
    dueCandleIntervals(new Date("2026-01-01T12:30:00.000Z")),
    ["1m", "5m", "15m"]
  );
  assert.deepEqual(
    dueCandleIntervals(new Date("2026-01-01T12:45:00.000Z")),
    ["1m", "5m", "15m"]
  );
  assert.deepEqual(
    dueCandleIntervals(new Date("2026-01-01T00:00:00.000Z")),
    ["1m", "5m", "15m", "1h", "4h", "1d"]
  );
});

test("scheduler aligns to UTC slots and does not overlap cycles", async () => {
  let currentTime = Date.parse("2026-01-01T12:01:00.000Z");
  const timers = new Map();
  let nextTimerId = 0;
  const calls = [];
  let finishCycle;
  const scheduler = createRuntimeScheduler({
    now: () => currentTime,
    setTimer(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, dueAt: currentTime + delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    runCycle: (cycle) => {
      calls.push(cycle);
      return new Promise((resolve) => {
        finishCycle = resolve;
      });
    }
  });

  scheduler.start();
  assert.equal(scheduler.nextCycleAt.toISOString(), "2026-01-01T12:05:00.000Z");
  const [firstId, firstTimer] = [...timers.entries()][0];
  timers.delete(firstId);
  currentTime = firstTimer.dueAt;
  firstTimer.callback();
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].intervals, ["1m", "5m", "15m", "1h", "4h", "1d"]);
  assert.equal(scheduler.running, true);

  currentTime = Date.parse("2026-01-01T12:07:00.000Z");
  finishCycle();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(scheduler.nextCycleAt.toISOString(), "2026-01-01T12:10:00.000Z");
  assert.equal(timers.size, 1);
  assert.equal(await scheduler.stop(), true);
  assert.equal(timers.size, 0);
  assert.equal(RUNTIME_CYCLE_INTERVAL_MS, 300000);
});

test("scheduler coalesces missed daily intervals into the next cycle", async () => {
  let currentTime = Date.parse("2026-12-12T23:51:00.000Z");
  const timers = new Map();
  let nextTimerId = 0;
  const calls = [];
  let finishCycle;
  const scheduler = createRuntimeScheduler({
    now: () => currentTime,
    setTimer(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, dueAt: currentTime + delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    runCycle: (cycle) => {
      calls.push(cycle);
      return new Promise((resolve) => {
        finishCycle = resolve;
      });
    }
  });
  const fireAt = (timestamp) => {
    const entry = [...timers.entries()].find(([, timer]) => timer.dueAt === timestamp);
    assert.ok(entry, `expected a timer at ${new Date(timestamp).toISOString()}`);
    timers.delete(entry[0]);
    currentTime = timestamp;
    entry[1].callback();
  };

  scheduler.start();
  fireAt(Date.parse("2026-12-12T23:55:00.000Z"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);

  currentTime = Date.parse("2026-12-13T00:02:00.000Z");
  finishCycle();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(scheduler.nextCycleAt.toISOString(), "2026-12-13T00:05:00.000Z");

  fireAt(Date.parse("2026-12-13T00:05:00.000Z"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].intervals, ["1m", "5m", "15m", "1h", "4h", "1d"]);

  finishCycle();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await scheduler.stop(), true);
});

test("scheduler retries candle intervals after a failed cycle", async () => {
  let currentTime = Date.parse("2026-01-01T12:01:00.000Z");
  const timers = new Map();
  let nextTimerId = 0;
  const calls = [];
  const scheduler = createRuntimeScheduler({
    now: () => currentTime,
    setTimer(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, dueAt: currentTime + delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    runCycle: async (cycle) => {
      calls.push(cycle);
      return calls.length === 1 ? { status: "FAILED" } : { status: "COMPLETED" };
    },
    logger: { error() {} }
  });
  const fireAt = (timestamp) => {
    const entry = [...timers.entries()].find(([, timer]) => timer.dueAt === timestamp);
    assert.ok(entry, `expected a timer at ${new Date(timestamp).toISOString()}`);
    timers.delete(entry[0]);
    currentTime = timestamp;
    entry[1].callback();
  };

  scheduler.start();
  fireAt(Date.parse("2026-01-01T12:05:00.000Z"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(scheduler.nextCycleAt.toISOString(), "2026-01-01T12:10:00.000Z");

  fireAt(Date.parse("2026-01-01T12:10:00.000Z"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].intervals, ["1m", "5m", "15m", "1h", "4h", "1d"]);
  assert.equal(await scheduler.stop(), true);
});

test("scheduler does not retry an interval whose only failures are markets Bitvavo no longer lists", async () => {
  let currentTime = Date.parse("2026-01-01T12:01:00.000Z");
  const timers = new Map();
  let nextTimerId = 0;
  const calls = [];
  const scheduler = createRuntimeScheduler({
    now: () => currentTime,
    setTimer(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, dueAt: currentTime + delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    runCycle: async (cycle) => {
      calls.push(cycle);
      return {
        status: "COMPLETED",
        ingestion: {
          candles: [
            { interval: "1m", failed: 3, marketNotFound: 3, skipped: 0 },
            { interval: "1h", failed: 2, marketNotFound: 2, skipped: 0 },
            { interval: "4h", failed: 3, marketNotFound: 2, skipped: 0 },
            { interval: "1d", failed: 0, skipped: 0 }
          ]
        }
      };
    },
    logger: { error() {} }
  });
  const fireAt = (timestamp) => {
    const entry = [...timers.entries()].find(([, timer]) => timer.dueAt === timestamp);
    assert.ok(entry, `expected a timer at ${new Date(timestamp).toISOString()}`);
    timers.delete(entry[0]);
    currentTime = timestamp;
    entry[1].callback();
  };

  scheduler.start();
  fireAt(Date.parse("2026-01-01T12:05:00.000Z"));
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  fireAt(Date.parse("2026-01-01T12:10:00.000Z"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  // 1h failed only on unlisted markets and is not retried; 4h had one other failure.
  assert.deepEqual(calls[1].intervals, ["1m", "5m", "4h"]);
  assert.equal(await scheduler.stop(), true);
});

test("minute position-exit checks are serialized with the full five-minute cycle", async () => {
  let currentTime = Date.parse("2026-01-01T12:01:00.000Z");
  const timers = new Map();
  const logs = [];
  let nextTimerId = 0;
  const finishExitChecks = [];
  const exitSlots = [];
  let finishCycle;
  let exitChecks = 0;
  let cycles = 0;
  let cycleContext;
  const deferredChecks = [];
  const scheduler = createRuntimeScheduler({
    now: () => currentTime,
    setTimer(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, dueAt: currentTime + delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    runCycle: (cycle) => {
      cycles += 1;
      cycleContext = cycle;
      return new Promise((resolve) => {
        finishCycle = resolve;
      });
    },
    runPositionExitCheck: ({ slot }) => {
      exitChecks += 1;
      exitSlots.push(slot);
      return new Promise((resolve) => {
        finishExitChecks.push(resolve);
      });
    },
    onPositionExitCheckDeferred: (check) => deferredChecks.push(check),
    logger: {
      info: (message) => logs.push(JSON.parse(message)),
      error() {}
    }
  });
  const fireAt = (timestamp) => {
    const entry = [...timers.entries()].find(([, timer]) => timer.dueAt === timestamp);
    assert.ok(entry, `expected a timer at ${new Date(timestamp).toISOString()}`);
    timers.delete(entry[0]);
    currentTime = timestamp;
    entry[1].callback();
  };

  scheduler.start();
  assert.equal(scheduler.nextCycleAt.toISOString(), "2026-01-01T12:05:00.000Z");
  assert.equal(
    scheduler.nextPositionExitCheckAt.toISOString(),
    "2026-01-01T12:02:00.000Z"
  );
  fireAt(Date.parse("2026-01-01T12:02:00.000Z"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(exitChecks, 1);
  assert.equal(scheduler.running, true);

  fireAt(Date.parse("2026-01-01T12:05:00.000Z"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cycles, 0);

  finishExitChecks[0]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cycles, 1);
  fireAt(Date.parse("2026-01-01T12:06:00.000Z"));
  assert.equal(exitChecks, 1);
  assert.equal(logs.at(-1).event, "runtime_position_exit_check_deferred");
  assert.equal(logs.at(-1).reason, "FULL_CYCLE_RUNNING");
  assert.deepEqual(deferredChecks, [{
    scheduledAt: "2026-01-01T12:06:00.000Z",
    deferredAt: "2026-01-01T12:06:00.000Z",
    reason: "FULL_CYCLE_RUNNING"
  }]);

  fireAt(Date.parse("2026-01-01T12:07:00.000Z"));
  assert.equal(deferredChecks.length, 2);
  assert.equal(deferredChecks.at(-1).scheduledAt, "2026-01-01T12:07:00.000Z");
  const firstDeferredCheck = cycleContext.runPendingPositionExitCheck();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(exitChecks, 2);
  assert.equal(exitSlots[1].toISOString(), "2026-01-01T12:07:00.000Z");
  finishExitChecks[1]();
  await firstDeferredCheck;

  fireAt(Date.parse("2026-01-01T12:08:00.000Z"));
  const secondDeferredCheck = cycleContext.runPendingPositionExitCheck();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(exitChecks, 3);
  assert.equal(exitSlots[2].toISOString(), "2026-01-01T12:08:00.000Z");
  finishExitChecks[2]();
  await secondDeferredCheck;

  finishCycle();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await scheduler.stop(), true);
  assert.equal(timers.size, 0);
});

test("scheduler runs a deferred exit check after a cycle ends without a safe checkpoint", async () => {
  let currentTime = Date.parse("2026-01-01T12:04:30.000Z");
  const timers = new Map();
  const exitSlots = [];
  let nextTimerId = 0;
  let finishCycle;
  const scheduler = createRuntimeScheduler({
    now: () => currentTime,
    setTimer(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, dueAt: currentTime + delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    runCycle: () => new Promise((resolve) => {
      finishCycle = resolve;
    }),
    runPositionExitCheck: async ({ slot }) => {
      exitSlots.push(slot);
    },
    logger: { info() {}, error() {} }
  });
  const fireAt = (timestamp) => {
    const entry = [...timers.entries()].find(([, timer]) => timer.dueAt === timestamp);
    assert.ok(entry, `expected a timer at ${new Date(timestamp).toISOString()}`);
    timers.delete(entry[0]);
    currentTime = timestamp;
    entry[1].callback();
  };

  scheduler.start();
  fireAt(Date.parse("2026-01-01T12:05:00.000Z"));
  await new Promise((resolve) => setImmediate(resolve));
  fireAt(Date.parse("2026-01-01T12:05:00.000Z"));
  finishCycle();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    exitSlots.map((slot) => slot.toISOString()),
    ["2026-01-01T12:05:00.000Z"]
  );
  assert.equal(await scheduler.stop(), true);
});

test("runtime owner lock is held for the client session and released explicitly", async () => {
  const queries = [];
  let released = false;
  const lock = await acquireRuntimeOwnershipLock({
    async connect() {
      return {
        async query(sql, values) {
          queries.push({ sql, values });
          return {
            rows: [sql.includes("pg_try_advisory_lock")
              ? { locked: true }
              : { unlocked: true }]
          };
        },
        release() {
          released = true;
        }
      };
    }
  });
  assert.equal(queries[0].values[0], RUNTIME_OWNERSHIP_LOCK_ID);
  await lock.assertHeld();
  await lock.release();
  assert.equal(queries[2].values[0], RUNTIME_OWNERSHIP_LOCK_ID);
  assert.equal(released, true);
});

test("runtime owner lock rejects a second process and releases its connection", async () => {
  let released = false;
  await assert.rejects(acquireRuntimeOwnershipLock({
    async connect() {
      return {
        async query() {
          return { rows: [{ locked: false }] };
        },
        release() {
          released = true;
        }
      };
    }
  }), { code: "RUNTIME_ALREADY_RUNNING" });
  assert.equal(released, true);
});

test("scheduler stops after runtime ownership is lost", async () => {
  let currentTime = Date.parse("2026-01-01T12:01:00.000Z");
  let timer;
  let fatal = false;
  const scheduler = createRuntimeScheduler({
    now: () => currentTime,
    setTimer(callback, delay) {
      timer = { callback, dueAt: currentTime + delay };
      return timer;
    },
    clearTimer() {
      timer = null;
    },
    runCycle: async () => {
      throw Object.assign(new Error("lock lost"), {
        code: "RUNTIME_OWNERSHIP_LOCK_LOST"
      });
    },
    onFatal: () => {
      fatal = true;
    },
    logger: { error() {} }
  });
  scheduler.start();
  currentTime = timer.dueAt;
  const scheduled = timer;
  timer = null;
  scheduled.callback();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(fatal, true);
  assert.equal(timer, null);
  assert.equal(await scheduler.stop(), true);
});
test("lost runtime lock connection prevents further cycles", async () => {
  const client = new EventEmitter();
  client.query = async (sql) => ({
    rows: [sql.includes("pg_try_advisory_lock")
      ? { locked: true }
      : { unlocked: true }]
  });
  client.release = () => {};
  const lock = await acquireRuntimeOwnershipLock({
    async connect() {
      return client;
    }
  });
  client.emit("error", new Error("database connection lost"));
  await assert.rejects(lock.assertHeld(), { code: "RUNTIME_OWNERSHIP_LOCK_LOST" });
  await lock.release();
});

test("shutdown timeout discards the lock session instead of returning it to the pool", async () => {
  let releaseError;
  const lock = await acquireRuntimeOwnershipLock({
    async connect() {
      return {
        async query(sql) {
          return {
            rows: [sql.includes("pg_try_advisory_lock")
              ? { locked: true }
              : { unlocked: true }]
          };
        },
        release(error) {
          releaseError = error;
        }
      };
    }
  });

  lock.abandon();

  assert.equal(releaseError.code, "RUNTIME_OWNERSHIP_LOCK_FAILED");
  await assert.rejects(lock.assertHeld(), { code: "RUNTIME_OWNERSHIP_LOCK_LOST" });
});
