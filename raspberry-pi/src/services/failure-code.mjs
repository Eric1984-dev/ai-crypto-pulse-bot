import { createIngestionFailureDiagnostic } from "./ingestion-diagnostics.mjs";

const SAFE_CODE_PATTERN = /^[A-Z0-9_]{1,64}$/;
const OPERATION_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const CAUSE_SEPARATOR = "__";
const MAX_CODE_LENGTH = 64;

/**
 * Builds a persisted failure code of the form `<OUTER>__<CAUSE>`, for example
 * `POSTGRES_READ_FAILED__POSTGRES_QUERY_TIMEOUT`. The result always satisfies
 * the existing `^[A-Z0-9_]{1,64}$` contract, so no schema change is needed.
 * When no distinct PostgreSQL cause is known, the outer code is returned.
 */
export function composeFailureCode(error, fallbackCode = "AI_ANALYSIS_FAILED") {
  const outer = readSafeCode(error?.code) || fallbackCode;
  const cause = readCauseCode(error);
  if (!cause || cause === outer || outer.includes(CAUSE_SEPARATOR)) {
    return outer;
  }
  const composed = `${outer}${CAUSE_SEPARATOR}${cause}`;
  return composed.length <= MAX_CODE_LENGTH ? composed : outer;
}

/** Returns the first safe lower-case operation name found in the cause chain. */
export function findFailureOperationName(error) {
  const visited = new Set();
  let current = error;
  while (current && !visited.has(current)) {
    visited.add(current);
    if (typeof current.operationName === "string"
      && OPERATION_NAME_PATTERN.test(current.operationName)) {
      return current.operationName;
    }
    current = current.cause;
  }
  return null;
}

/** Structured, secret-free fields for journal events about a failed operation. */
export function describeFailure(error, { component = "postgres-write-transaction" } = {}) {
  const diagnostic = createIngestionFailureDiagnostic(error, { component });
  const operationName = findFailureOperationName(error);
  return {
    failureCode: composeFailureCode(error, diagnostic.code),
    ...(operationName ? { operationName } : {}),
    diagnosticCode: diagnostic.code,
    ...(diagnostic.causeCode ? { causeCode: diagnostic.causeCode } : {})
  };
}

const WRAPPER_CODES = new Set(["POSTGRES_READ_FAILED", "POSTGRES_WRITE_FAILED"]);

function readCauseCode(error) {
  const visited = new Set();
  const outer = readSafeCode(error?.code);
  let current = error?.cause;
  while (current && !visited.has(current)) {
    visited.add(current);
    const code = readSafeCode(current.code);
    if (code && code !== outer && code.startsWith("POSTGRES_") && !WRAPPER_CODES.has(code)) {
      return code;
    }
    current = current.cause;
  }
  const diagnostic = createIngestionFailureDiagnostic(error, {
    component: "postgres-write-transaction"
  });
  return typeof diagnostic.code === "string"
    && diagnostic.code.startsWith("POSTGRES_")
    && !WRAPPER_CODES.has(diagnostic.code)
    && SAFE_CODE_PATTERN.test(diagnostic.code)
    ? diagnostic.code
    : null;
}

function readSafeCode(value) {
  return typeof value === "string" && SAFE_CODE_PATTERN.test(value) ? value : null;
}
