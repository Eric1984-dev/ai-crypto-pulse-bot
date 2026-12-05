# AI Decision-Write Timeout Investigation — 2026-12-05

## Summary

The recurring brain `ERROR` is caused by failed AI decision persistence, not by an overlapping open-position check. The deployed Pi journal identifies the failing operation as `ai_decision_batch`; pool acquisition succeeded immediately, and the operation itself failed. The specific underlying exception was hidden by the old diagnostics.

The strongest supported cause is the Node PostgreSQL client's 5-second query timeout being exceeded during an AI decision-batch statement. The observed transaction-operation durations were 5.689 and 7.172 seconds, while the configured default `PG_QUERY_TIMEOUT_MS` is 5,000 ms. Node PostgreSQL raises `Error("Query read timeout")` without an error code for that timeout, matching the generic `causeName:"Error"` in the logs. Because the old logger discarded the error message and the effective production environment override was not independently inspected, this diagnosis is high-confidence, not a confirmed statement-level trace.

## Evidence

### Pi journal

The operator-shared journal contains:

| Local time (UTC+01) | Operation | Phase | Pool acquire | Operation duration | Runtime result |
|---|---|---|---:|---:|---|
| 2026-12-05 22:22:16 | `ai_decision_batch` | `operation` | 1 ms | 7,172 ms | `AI_DECISION_WRITE_FAILED` |
| 2026-12-05 22:48:00 | `ai_decision_batch` | `operation` | 0 ms | 5,689 ms | `AI_DECISION_WRITE_FAILED` |

Both transaction events had `code:"INGESTION_UNEXPECTED_ERROR"`, `causeName:"Error"`, and the generic message `Unexpected error in postgres-write-transaction.` No SQLSTATE, cause code, or underlying message was recorded.

Earlier candle writes from the prior process failed during `pool_acquire` at approximately 3,000 ms. Those entries predate the process that logs the `ai_decision_batch` operation label. The later AI errors acquire their client immediately, so the remaining AI failures are not the same pool-acquisition failure addressed by serializing ingestion writes.

### Production database

Read-only queries through the open database tunnel found:

- The two corresponding analysis runs ended `FAILED` with `AI_DECISION_WRITE_FAILED`; each has zero linked decisions, consistent with the decision transaction rolling back atomically.
- Adjacent successful runs persisted and linked 468 decisions across 156 markets.
- At the sampled database time, the agent status was `ACTIVE`; the current analysis run was in progress.
- `statement_timeout` and `lock_timeout` were `0`, `max_connections` was `100`, and the sampled database had four backends and zero recorded deadlocks. These snapshots do not rule out a transient query timeout or resource stall at the earlier failure times.

### Code path

- The scheduler defers position-exit checks while a full cycle is active. The cycle awaits any pending position check before beginning AI analysis. The exit check and AI analysis therefore do not run concurrently in this scheduled path.
- AI decision persistence inserts 468 decisions in batches of 50 and links each batch to the analysis run in one transaction.
- `PG_QUERY_TIMEOUT_MS` defaults to 5,000 ms. `pg` raises a plain `Error("Query read timeout")` without a PostgreSQL error code; `pg-pool` similarly raises an uncoded `Error("timeout exceeded when trying to connect")`.
- The prior diagnostic formatter retained only the error name and replaced unknown causes with a generic message, preventing the journal from distinguishing a query timeout from another uncoded client error.

## Change

- Give the AI decision insert, duplicate-verification, and run-link statements a 15-second minimum client-side query timeout. If the PostgreSQL query timeout is configured higher, the higher value is retained. Other runtime queries and the server-side `statement_timeout` are unchanged.
- Classify the Node PostgreSQL client's uncoded query and pool timeouts explicitly.
- Include a bounded, credential-redacted cause message in logs for otherwise-unclassified PostgreSQL errors.
- Add focused regression tests for the per-query timeout and both uncoded timeout diagnostics.

No schema, migration, portfolio, trading, risk-control, or production setting was changed. No Pi deployment was performed.

## Validation and rollout

Focused validation:

```text
node --test raspberry-pi\tests\ai-analysis-repository.test.mjs raspberry-pi\tests\ingestion-diagnostics.test.mjs
```

- Result: 18 passed, 0 failed.
- `git diff --check` — passed.

Post-rollout verification remains necessary. Confirm that `AI_DECISION_WRITE_FAILED` no longer recurs and that subsequent analysis runs link all generated decisions. If another failure occurs, the new journal event should identify a client timeout or include a sanitized cause message; use that evidence before considering any further timeout or database changes.
