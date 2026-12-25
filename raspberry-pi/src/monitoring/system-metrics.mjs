import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";

const DEFAULT_DATA_DISK_PATH = "/mnt/cryptopulse-ssd";

let previousCpuSample = null;

export async function collectSystemMetrics({
  osRef = os,
  processRef = process,
  fsRef = fs,
  cwd = process.cwd(),
  dataDiskPath = DEFAULT_DATA_DISK_PATH,
  temperaturePath = "/sys/class/thermal/thermal_zone0/temp",
  modelPath = "/proc/device-tree/model",
  now = Date.now
} = {}) {
  const [disk, dataDisk, temperatureC, model] = await Promise.all([
    readDiskMetrics(fsRef, cwd),
    readDataDiskMetrics(fsRef, dataDiskPath),
    readTemperature(fsRef, temperaturePath),
    readHardwareModel(fsRef, modelPath)
  ]);
  const memoryTotalBytes = finiteNonNegative(osRef.totalmem());
  const memoryAvailableBytes = finiteNonNegative(osRef.freemem());
  const timestampNow = now();
  const bootTime = timestampFromUptime(osRef.uptime(), timestampNow);
  const serviceStartTime = processRef && typeof processRef.uptime === "function"
    ? timestampFromUptime(processRef.uptime(), timestampNow)
    : null;

  return Object.freeze({
    model,
    bootTime,
    serviceStartTime,
    cpuUsagePercent: readCpuUsage(osRef.cpus()),
    loadAverage: Object.freeze(osRef.loadavg().map((value) => finiteNonNegative(value))),
    memory: Object.freeze({
      totalBytes: memoryTotalBytes,
      availableBytes: memoryAvailableBytes,
      usedPercent: percentage(memoryTotalBytes, memoryAvailableBytes)
    }),
    temperatureC,
    disk,
    dataDisk
  });
}

// The SSD that holds the PostgreSQL data directory (docs/POSTGRES_SSD_MIGRATION.md). It is only
// reported when the path is a real mount point of its own; otherwise a missing SSD would silently
// show the numbers of the SD card. Returns null when the SSD is not mounted or cannot be read.
async function readDataDiskMetrics(fsRef, dataDiskPath) {
  if (typeof fsRef.stat !== "function" || typeof fsRef.statfs !== "function") {
    return null;
  }
  try {
    const [mountStat, parentStat] = await Promise.all([
      fsRef.stat(dataDiskPath),
      fsRef.stat(path.posix.dirname(dataDiskPath))
    ]);
    if (mountStat.dev === parentStat.dev) {
      return null;
    }
    return await readDiskMetrics(fsRef, dataDiskPath);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return null;
    }
    throw error;
  }
}

function timestampFromUptime(uptimeSeconds, nowMilliseconds) {
  const uptime = finiteNonNegative(uptimeSeconds);
  if (uptime === null || !Number.isFinite(nowMilliseconds)) {
    return null;
  }
  const timestamp = new Date(nowMilliseconds - uptime * 1000);
  return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null;
}

async function readHardwareModel(fsRef, modelPath) {
  try {
    const raw = await fsRef.readFile(modelPath, "utf8");
    const model = raw.replace(/\0/g, "").trim();
    if (!model || model.length > 128 || /[\u0000-\u001f\u007f]/.test(model)) {
      throw new Error("System model reading is invalid.");
    }
    return model;
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return null;
    }
    throw error;
  }
}

async function readDiskMetrics(fsRef, cwd) {
  if (typeof fsRef.statfs !== "function") {
    return Object.freeze({
      totalBytes: null,
      usedBytes: null,
      availableBytes: null,
      usedPercent: null
    });
  }
  const stats = await fsRef.statfs(cwd);
  const totalBytes = finiteNonNegative(stats.blocks * stats.bsize);
  const freeBytes = finiteNonNegative(stats.bfree * stats.bsize);
  const availableBytes = finiteNonNegative(stats.bavail * stats.bsize);
  const usedBytes = totalBytes !== null && freeBytes !== null && freeBytes <= totalBytes
    ? totalBytes - freeBytes
    : null;
  return Object.freeze({
    totalBytes,
    usedBytes,
    availableBytes,
    usedPercent: percentage(totalBytes, availableBytes)
  });
}

async function readTemperature(fsRef, temperaturePath) {
  try {
    const raw = await fsRef.readFile(temperaturePath, "utf8");
    const milliCelsius = Number(raw.trim());
    if (!Number.isFinite(milliCelsius) || milliCelsius < 0 || milliCelsius > 200000) {
      throw new Error("System temperature reading is invalid.");
    }
    return milliCelsius / 1000;
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return null;
    }
    throw error;
  }
}

function readCpuUsage(cpus) {
  const sample = cpus.reduce((result, cpu) => {
    for (const [mode, milliseconds] of Object.entries(cpu.times)) {
      result.total += milliseconds;
      if (mode === "idle") {
        result.idle += milliseconds;
      }
    }
    return result;
  }, { idle: 0, total: 0 });
  const previous = previousCpuSample;
  previousCpuSample = sample;
  if (!previous || sample.total <= previous.total) {
    return null;
  }
  const totalDelta = sample.total - previous.total;
  const idleDelta = sample.idle - previous.idle;
  return Math.round((1 - idleDelta / totalDelta) * 10000) / 100;
}

function percentage(total, available) {
  if (total === null || available === null || total === 0 || available > total) {
    return null;
  }
  return Math.round(((total - available) / total) * 10000) / 100;
}

function finiteNonNegative(value) {
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}
