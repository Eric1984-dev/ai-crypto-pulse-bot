# Analytics HTTP 503 Investigation

Date: 2026-12-04
Scope: one request-ID-correlated Analytics failure, read-only production schema
and query-plan inspection, and a local performance correction.

## Finding

The Analytics request failed inside the Pi API while reading its decision
summary. The user-provided Pi journal lines for request
`43363d33-9fed-4ea3-90ad-f7d699f53f5a` recorded `POSTGRES_READ_FAILED` and HTTP
503. A second Analytics request at 11:57:37 local time failed the same way.
The low-level journal event contained no PostgreSQL SQLSTATE or client error
code, so its exact exception message was not available.

The matching production query plan reproduced a strong cause: the existing
materialized-CTE implementation executed in **7,967 ms**, read 9,762 shared
blocks, and spilled temporary data (18,326 blocks read and 1,666 written).
The API request itself returned 503 after 7,356 ms. Runtime configuration
defines a 5,000 ms default PostgreSQL query timeout, although the Pi's
environment override was not independently inspected. These measurements make
the decision-summary query exceeding its client timeout the likely root cause.

The live database contained approximately 185,000 decision rows (96 MB heap,
218 MB total relation size). The required Analytics tables and columns were
present, so the evidence does not indicate a missing Phase 8 schema object.
`pg_stat_statements` was not installed, limiting retrospective per-query
timing evidence.

## Change

The decision summary now uses PostgreSQL `GROUPING SETS` to compute all
existing dimensions in one aggregation pass. On the same production dataset,
the new read-only query plan completed in **4,462 ms** and reported no
temporary-file I/O. It preserves the API's existing dimensions and labels.

That result is still close to the code's 5-second default. The additive
[Phase 8.22 migration](../../raspberry-pi/migrations/phase-8.22-analytics-decision-summary-index.sql)
therefore adds a covering index on `created_at` including the five columns
used by the summary. PostgreSQL 17.11 is installed on the inspected database.
The migration has been tested with PGlite, but has **not** been applied to the
Pi.

## Status and limits

- The Analytics code and Phase 8.22 migration are local changes only.
- No production write or schema migration was performed.
- No Pi runtime deployment or Vercel deployment was performed for this fix.
- The operator-reported earlier Pi Analytics reliability change is separate;
  it does not include this newly identified query optimization.
- The dashboard screenshot already displays filesystem usage as
  **10.3 GB used · 30.9 GB total**. The disk-size rendering itself is working
  in the supplied image.
- Once the migration and matching runtime code are operator-deployed, verify
  that Analytics returns HTTP 200 and compare its response time and request
  logs. Do not raise the global query timeout as a substitute for reducing
  this read's cost.

## Validation performed

- Read-only production schema inspection: all referenced Analytics tables and
  columns exist.
- Production query-plan comparison: old query 7,967 ms with temporary I/O;
  optimized query 4,462 ms without temporary I/O.
- Focused local repository tests: 16 passed.
- Phase 8.22 PGlite migration test: 1 passed.

## Follow-up: Current AI and Analytics timeouts

Date: 2026-12-06

A later read-only production check measured the current 30-day decision-summary
query at **56.7 seconds** across 422,289 decision rows. It used the covering
index-only scan, but still performed 113,619 heap fetches and read 13,453 shared
blocks. This directly exceeds the confirmed `PG_QUERY_TIMEOUT_MS=5000` and
explains the Analytics page failure. The earlier 4.462-second measurement was
from a smaller dataset and no longer represents current performance.

There are no stored rows in `AI_Crypto_Bot_Analytics_Runs`, so the API cannot
use an existing persisted analytics result as a fast fallback. `pg_stat_statements`
is unavailable, and the historical AI-analysis failure had no query label;
the exact AI read that timed out therefore remains unverified.

Additional read-only table statistics showed autovacuum enabled with no
table-specific `reloptions`, `autovacuum_count=0`, `last_autovacuum=NULL`, and
4,050 estimated dead tuples. Only 21,498 of 28,064 table pages were marked
all-visible (about 76.6%), which is consistent with the 113,619 heap fetches
and may contribute to the slow index-only scan. It does not prove that vacuum
alone will bring the query below five seconds. The 61,086 `n_tup_ins` value
cannot be interpreted as inserts since the last vacuum because the statistics
reset timestamp is null.

The read-only repository now logs a validated `operationName` and elapsed
`durationMs` for failures, without SQL text or parameter values. AI-analysis
reads and each Analytics source query have explicit operation names, so a
subsequent failure will identify the slow read. This instrumentation does not
reduce the 56.7-second Analytics query time. A one-time production
`VACUUM (ANALYZE)` was authorized but could not be executed through the
available read-only PostgreSQL integration; the operator then ran it manually.
A subsequent read-only check confirmed `last_vacuum` at 2026-12-06 07:39 UTC,
`last_analyze` at 07:39 UTC, and all-visible pages improved to 29,435 of 29,751
(98.9%). The estimated dead-tuple count remained 4,050. The Analytics endpoint
has not yet been revalidated after vacuum. No production write was performed
by this session, and no migration or runtime/Vercel deployment was performed.

Focused validation: 31 tests passed across the PostgreSQL read helper,
AI-analysis repository, and dashboard repository; `git diff --check` passed.

## Follow-up: AI daily-candle read timeout

Date: 2026-12-06

A later AI-analysis run failed at 2026-12-06 13:22 UTC. Its journal event
identified `ai_analysis_candles_1d_batch_4`, with `POSTGRES_QUERY_TIMEOUT` after
5,070 ms against the configured 5,000 ms client timeout. The preceding analysis
runs completed. This is a separate issue from the Analytics decision-summary
query: the failing read retrieves 1d candles for four markets.

The candle table had 564,566 estimated live rows and 33,166 estimated dead
tuples. Its composite `(symbol, interval, timestamp)` index exists. The table's
last `autoanalyze` completed about 11 seconds before the failed run. These facts
make transient database I/O or maintenance contention plausible, but they do
not prove why that execution took five seconds. The failure label only recorded
the batch size, not the batch ordinal, so the four symbols cannot be recovered
from this historical event.

The AI service now passes a zero-based batch ordinal into the candle-read
operation name (for example, `ai_analysis_candles_1d_batch_12_size_4`). This
does not log market symbols; the ordinal can be matched against the
`market_universe` saved with the failed analysis run. The focused AI-analysis
and repository tests passed: 17 passed; `git diff --check` passed. No
production write or deployment was performed for this follow-up.

## Follow-up: Candle-table autovacuum backlog

Date: 2026-12-06

A later read-only statistics snapshot showed 594,222 estimated live candle
rows and 59,751 estimated dead tuples in a 182 MB table. PostgreSQL autovacuum
was enabled globally, but the candle table had no custom settings and had
never recorded an autovacuum. With the observed global defaults, the regular
vacuum trigger was approximately 118,894 dead tuples, so the estimate had not
yet reached that trigger.

The local Phase 8.23 migration sets both regular and insert-triggered vacuum
thresholds to a 1,000-row base plus a 0.05 scale factor for this table only.
At the observed live-row estimate, the regular trigger is approximately
30,711 dead tuples, making the current estimate eligible on a subsequent
autovacuum worker check. This should prevent the backlog from growing as far
before PostgreSQL schedules maintenance and may improve visibility-map
coverage. It does not execute a vacuum when applied, guarantee immediate
cleanup, or prove that autovacuum lag caused the earlier intermittent
five-second AI read timeout.

The operator subsequently reported applying the migration. Shared Pi output
at approximately 2026-12-06 20:51 +01 showed all four configured options,
592,723 estimated live tuples, 8,818 estimated dead tuples,
`last_autovacuum=2026-12-06 20:47:24.609207+01`, and
`autovacuum_count=1`. This confirms the reported configuration and a recorded
autovacuum run, but does not prove that vacuum alone caused or will prevent
the intermittent timeout. The output was shared by the operator and was not
independently queried from this workspace. See the [Pi migration
runbook](../../raspberry-pi/docs/database-migrations-on-pi.md).

## Evidence to capture if an AI read times out again

The current Pi runtime logs `postgres_read_api_failed` with a safe
`operationName`, elapsed `durationMs`, and a classified failure code/category.
For candle reads, the operation name includes the interval and zero-based
batch number/size (for example, `ai_analysis_candles_1d_batch_4_size_4`). The
AI analysis service also persists failed runs, including their failure code
and market-universe order. This is sufficient to map the failed batch back to
its symbols without logging SQL, parameters, or every market symbol in the
journal.

If another timeout occurs, preserve the complete journal output around the
timestamp, including the `postgres_read_api_failed`,
`ai_analysis_command_failed`, and `runtime_cycle_failed` events. Record the
timestamp with timezone and the `operationName`, `durationMs`, `code`, and
`category` fields. Then inspect the newest failed run and use its
`market_universe` plus the batch number/size to identify the affected markets:

```sql
SELECT analysis_run_id, started_at, completed_at, failure_code, market_universe
FROM public."AI_Crypto_Bot_Analysis_Runs"
WHERE status = 'FAILED'
ORDER BY started_at DESC
LIMIT 5;
```

No additional runtime instrumentation is currently required for this
investigation. Adding an analysis-run ID to each failure log could make
correlation more direct, but the persisted failed-run record and timestamp
already provide a practical correlation path.
