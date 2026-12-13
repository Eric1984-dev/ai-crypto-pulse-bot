import { performance } from "node:perf_hooks";
import { withReadOnlyTransaction } from "../database/read-only-transaction.mjs";
import { createIngestionFailureDiagnostic } from "../services/ingestion-diagnostics.mjs";

const OPERATION_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

export class RepositoryUnavailableError extends Error {
  constructor(cause, operationName) {
    super("A PostgreSQL read operation failed.", { cause });
    this.name = "RepositoryUnavailableError";
    this.code = "POSTGRES_READ_FAILED";
    this.operationName = operationName;
  }
}

export class RepositoryDataError extends Error {
  constructor(reason) {
    super("PostgreSQL returned data that does not satisfy the API contract.");
    this.name = "RepositoryDataError";
    this.code = "INVALID_STORED_DATA";
    this.reason = reason;
  }
}

export async function queryReadOnly(
  pool,
  sql,
  values = [],
  { logger = console, operationName } = {}
) {
  if (operationName !== undefined
    && (typeof operationName !== "string" || !OPERATION_NAME_PATTERN.test(operationName))) {
    throw new TypeError("A safe PostgreSQL read operation name is required.");
  }
  const startedAt = performance.now();
  try {
    return await withReadOnlyTransaction(
      pool,
      (client) => client.query(sql, values),
      { logger }
    );
  } catch (error) {
    if (logger && typeof logger.error === "function") {
      logger.error(JSON.stringify({
        event: "postgres_read_api_failed",
        ...(operationName ? { operationName } : {}),
        durationMs: elapsedMs(startedAt),
        ...createIngestionFailureDiagnostic(error, { component: "postgres-read" })
      }));
    }
    throw new RepositoryUnavailableError(error, operationName);
  }
}

function elapsedMs(startedAt) {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

export function readPositiveLimit(value, max, fallback) {
  const limit = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > max) {
    throw new RangeError(`A limit between 1 and ${max} is required.`);
  }
  return limit;
}

export function readFiniteNumber(value, field) {
  if (value === null || value === undefined || value === "") {
    throw new RepositoryDataError(`invalid ${field}`);
  }
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) {
    throw new RepositoryDataError(`invalid ${field}`);
  }
  return number;
}

export function readTimestamp(value, field) {
  if (value === null || value === undefined || value === "") {
    throw new RepositoryDataError(`invalid ${field}`);
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new RepositoryDataError(`invalid ${field}`);
  }
  return date.toISOString();
}

export function safeErrorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code)
    ? error.code
    : "POSTGRES_QUERY_FAILED";
}
