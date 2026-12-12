import { performance } from "node:perf_hooks";
import { createIngestionFailureDiagnostic } from "../services/ingestion-diagnostics.mjs";

const OPERATION_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

export async function withWriteTransaction(pool, operation, {
  logger = console,
  operationName = "unspecified",
  queryTimeoutMillis = null
} = {}) {
  if (!pool || typeof pool.connect !== "function" || typeof operation !== "function") {
    throw new TypeError("A PostgreSQL pool and write operation are required.");
  }
  if (typeof operationName !== "string" || !OPERATION_NAME_PATTERN.test(operationName)) {
    throw new TypeError("A safe PostgreSQL write operation name is required.");
  }
  if (queryTimeoutMillis !== null
    && (!Number.isSafeInteger(queryTimeoutMillis) || queryTimeoutMillis < 1)) {
    throw new TypeError("A positive PostgreSQL query timeout is required.");
  }

  const transactionStartedAt = performance.now();
  let phase = "pool_acquire";
  let phaseStartedAt = transactionStartedAt;
  let poolAcquireMs;
  let client;
  try {
    client = await pool.connect();
    poolAcquireMs = elapsedMs(phaseStartedAt);
  } catch (error) {
    const failedPoolAcquireMs = elapsedMs(phaseStartedAt);
    logTransactionFailure(logger, error, {
      operationName,
      phase,
      phaseDurationMs: failedPoolAcquireMs,
      transactionElapsedMs: elapsedMs(transactionStartedAt),
      poolAcquireMs: failedPoolAcquireMs
    });
    throw error;
  }

  let began = false;
  let releaseError;
  phase = "begin";
  phaseStartedAt = performance.now();
  try {
    await queryWithMinimumTimeout(
      client,
      "BEGIN READ WRITE",
      undefined,
      queryTimeoutMillis
    );
    began = true;
    phase = "operation";
    phaseStartedAt = performance.now();
    const result = await operation(client);
    phase = "commit";
    phaseStartedAt = performance.now();
    await queryWithMinimumTimeout(client, "COMMIT", undefined, queryTimeoutMillis);
    began = false;
    return result;
  } catch (error) {
    logTransactionFailure(logger, error, {
      operationName,
      phase,
      phaseDurationMs: elapsedMs(phaseStartedAt),
      transactionElapsedMs: elapsedMs(transactionStartedAt),
      poolAcquireMs
    });
    if (began && isClientQueryTimeout(error)) {
      // Discard the client instead of queueing rollback behind a timed-out query.
      releaseError = error;
    } else if (began) {
      phase = "rollback";
      phaseStartedAt = performance.now();
      try {
        await queryWithMinimumTimeout(client, "ROLLBACK", undefined, queryTimeoutMillis);
      } catch (rollbackError) {
        releaseError = rollbackError;
        logger.error(JSON.stringify({
          event: "postgres_write_rollback_failed",
          operationName,
          phase,
          phaseDurationMs: elapsedMs(phaseStartedAt),
          transactionElapsedMs: elapsedMs(transactionStartedAt),
          ...createIngestionFailureDiagnostic(rollbackError, {
            component: "postgres-write-transaction"
          })
        }));
      }
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

export function queryWithMinimumTimeout(client, text, values, minimumTimeoutMillis) {
  if (minimumTimeoutMillis === null || minimumTimeoutMillis === undefined
    || !client.connectionParameters) {
    return values === undefined
      ? client.query(text)
      : client.query(text, values);
  }

  const configuredTimeoutMillis = Number(client.connectionParameters.query_timeout) || 0;
  return client.query({
    text,
    ...(values === undefined ? {} : { values }),
    query_timeout: Math.max(minimumTimeoutMillis, configuredTimeoutMillis)
  });
}

function logTransactionFailure(logger, error, {
  operationName,
  phase,
  phaseDurationMs,
  transactionElapsedMs,
  poolAcquireMs
}) {
  logger.error(JSON.stringify({
    event: "postgres_write_transaction_failed",
    operationName,
    phase,
    phaseDurationMs,
    transactionElapsedMs,
    ...(Number.isInteger(poolAcquireMs) ? { poolAcquireMs } : {}),
    ...createIngestionFailureDiagnostic(error, {
      component: "postgres-write-transaction"
    })
  }));
}

function elapsedMs(startedAt) {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

function isClientQueryTimeout(error) {
  return createIngestionFailureDiagnostic(error, {
    component: "postgres-write-transaction"
  }).code === "POSTGRES_QUERY_TIMEOUT";
}
