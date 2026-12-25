import test from "node:test";
import assert from "node:assert/strict";
import { collectSystemMetrics } from "../src/monitoring/system-metrics.mjs";

function createSystemMetricsOptions({
  model = "Raspberry Pi 5 Model B Rev 1.0\0",
  uptimeSeconds = 3600,
  processUptimeSeconds = 120,
  now = Date.now
} = {}) {
  return {
    cwd: "/app",
    processRef: { uptime: () => processUptimeSeconds },
    osRef: {
      cpus: () => [{ times: { user: 10, idle: 90 } }],
      loadavg: () => [0.1, 0.2, 0.3],
      uptime: () => uptimeSeconds,
      totalmem: () => 1000,
      freemem: () => 400
    },
    now,
    fsRef: {
      async statfs() {
        return { blocks: 10, bsize: 100, bfree: 5, bavail: 4 };
      },
      async readFile(path) {
        if (path === "/proc/device-tree/model") {
          if (model === null) {
            const error = new Error("File not found.");
            error.code = "ENOENT";
            throw error;
          }
          return model;
        }
        if (path === "/sys/class/thermal/thermal_zone0/temp") {
          return "42000";
        }
        throw new Error(`Unexpected file: ${path}`);
      }
    }
  };
}

test("system metrics read and normalize the Raspberry Pi model", async () => {
  const metrics = await collectSystemMetrics(createSystemMetricsOptions());

  assert.equal(metrics.model, "Raspberry Pi 5 Model B Rev 1.0");
  assert.equal(metrics.temperatureC, 42);
  assert.deepEqual(metrics.disk, {
    totalBytes: 1000,
    usedBytes: 500,
    availableBytes: 400,
    usedPercent: 60
  });
});

test("system metrics leave used disk space unavailable when free blocks are missing", async () => {
  const options = createSystemMetricsOptions();
  options.fsRef.statfs = async () => ({ blocks: 10, bsize: 100, bavail: 4 });

  const metrics = await collectSystemMetrics(options);

  assert.equal(metrics.disk.totalBytes, 1000);
  assert.equal(metrics.disk.usedBytes, null);
});

test("system metrics report the SSD only when its path is a separate mount point", async () => {
  const options = createSystemMetricsOptions();
  options.dataDiskPath = "/mnt/ssd";
  options.fsRef.stat = async (target) => ({ dev: target === "/mnt/ssd" ? 2 : 1 });
  options.fsRef.statfs = async (target) => target === "/mnt/ssd"
    ? { blocks: 1000, bsize: 100, bfree: 900, bavail: 850 }
    : { blocks: 10, bsize: 100, bfree: 5, bavail: 4 };

  const metrics = await collectSystemMetrics(options);

  assert.deepEqual(metrics.dataDisk, {
    totalBytes: 100000,
    usedBytes: 10000,
    availableBytes: 85000,
    usedPercent: 15
  });
  assert.equal(metrics.disk.totalBytes, 1000);
});

test("system metrics do not show the SD card as SSD when the SSD is not mounted", async () => {
  const unmounted = createSystemMetricsOptions();
  unmounted.dataDiskPath = "/mnt/ssd";
  unmounted.fsRef.stat = async () => ({ dev: 1 });
  assert.equal((await collectSystemMetrics(unmounted)).dataDisk, null);

  const missing = createSystemMetricsOptions();
  missing.dataDiskPath = "/mnt/ssd";
  missing.fsRef.stat = async () => {
    const error = new Error("missing");
    error.code = "ENOENT";
    throw error;
  };
  assert.equal((await collectSystemMetrics(missing)).dataDisk, null);

  assert.equal((await collectSystemMetrics(createSystemMetricsOptions())).dataDisk, null);
});

test("system metrics report a missing device model as unavailable", async () => {
  const metrics = await collectSystemMetrics(createSystemMetricsOptions({ model: null }));

  assert.equal(metrics.model, null);
});

test("system metrics derive host boot time from operating-system uptime", async () => {
  const now = Date.parse("2026-11-14T20:00:00.000Z");
  const metrics = await collectSystemMetrics(createSystemMetricsOptions({
    uptimeSeconds: 3600,
    now: () => now
  }));

  assert.equal(metrics.bootTime, "2026-11-14T19:00:00.000Z");
  assert.equal(metrics.serviceStartTime, "2026-11-14T19:58:00.000Z");
});
