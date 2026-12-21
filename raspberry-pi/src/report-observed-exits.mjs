import { pathToFileURL } from "node:url";
import { readRuntimeConfig } from "./config/runtime-config.mjs";
import { createPostgresPool } from "./database/pool.mjs";
import { queryReadOnly } from "./repositories/postgres-read.mjs";
import { OBSERVED_VERDICTS_SQL, summarizeObservedExits } from "./services/observed-exit-report.mjs";

// Read-only report: the model's observation verdicts on the other strategies' positions against what the
// strategies did. Nothing is written and no setting is changed. Run: npm run report:observed-exits
// Optional first argument: ISO start time (default: 14 days ago).
export async function buildObservedExitReport(pool, { since, logger = console } = {}) {
  const from = since ?? new Date(Date.now() - 14 * 86_400_000);
  const rows = (await queryReadOnly(pool, OBSERVED_VERDICTS_SQL, [from], { logger, operationName: "observed_exit_verdicts" })).rows;
  return { since: from.toISOString(), verdictRows: rows.length, ...summarizeObservedExits(rows) };
}

async function main() {
  const pool = createPostgresPool(readRuntimeConfig());
  try {
    const since = process.argv[2] ? new Date(process.argv[2]) : undefined;
    if (since && Number.isNaN(since.getTime())) {
      throw Object.assign(new Error("invalid start time"), { code: "INVALID_START_TIME" });
    }
    console.info(JSON.stringify(await buildObservedExitReport(pool, { since }), null, 2));
  } finally {
    await pool.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(JSON.stringify({ event: "observed_exit_report_failed", code: error?.code ?? "REPORT_FAILED" }));
    process.exitCode = 1;
  });
}
