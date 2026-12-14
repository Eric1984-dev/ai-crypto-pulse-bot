import {
  queryReadOnly,
  RepositoryDataError,
  readTimestamp
} from "./postgres-read.mjs";

const STATUS_VALUES = new Set(["ACTIVE", "ANALYZING", "IDLE", "STOPPED", "ERROR"]);
const RUNTIME_STATUS_SQL = `
  SELECT status, is_active, is_analyzing, last_run, updated_at, error_message
  FROM public."AI_Crypto_Bot_Status"
  WHERE singleton IS TRUE
  LIMIT $1
`;

export class RuntimeStatusRepository {
  constructor(pool, { logger = console } = {}) {
    this.pool = pool;
    this.logger = logger;
  }

  async getStatus() {
    const result = await queryReadOnly(
      this.pool,
      RUNTIME_STATUS_SQL,
      [1],
      { logger: this.logger }
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    if (typeof row.is_active !== "boolean" || typeof row.is_analyzing !== "boolean") {
      throw new RepositoryDataError("invalid runtime status flags");
    }
    const { error_message: rawErrorMessage, ...publicRow } = row;
    const status = typeof row.status === "string" && STATUS_VALUES.has(row.status.toUpperCase())
      ? row.status.toUpperCase()
      : null;
    const errorMessage = status === "ERROR" ? readSafeAgentErrorMessage(rawErrorMessage) : null;
    return {
      ...publicRow,
      status,
      last_run: row.last_run === null ? null : readTimestamp(row.last_run, "runtime last-run timestamp"),
      updated_at: readTimestamp(row.updated_at, "runtime update timestamp"),
      ...(errorMessage ? { errorMessage } : {})
    };
  }
}

// The runtime writes fixed sentences with sanitized codes; anything else is withheld
// so that a future writer can never leak a raw error to the dashboard.
const SAFE_AGENT_ERROR_MESSAGE = /^[A-Za-z0-9 .,:;()_\-]{1,200}$/;

export function readSafeAgentErrorMessage(value) {
  return typeof value === "string" && SAFE_AGENT_ERROR_MESSAGE.test(value.trim())
    ? value.trim()
    : null;
}
