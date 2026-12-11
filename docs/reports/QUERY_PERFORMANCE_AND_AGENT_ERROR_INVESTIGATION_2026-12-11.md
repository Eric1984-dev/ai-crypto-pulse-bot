# Query Performance and Agent ERROR Investigation

**Review date:** 2026-12-11
**Mode:** Read-only production PostgreSQL inspection and query-plan sampling
**Scope:** Intermittent dashboard Agent Status `ERROR` and high-impact runtime queries

At the time of the initial diagnostic investigation, no production data,
schema, index, runtime configuration, or code was changed. The separately
documented Phase 8.29/8.30 rollout occurred afterward.

## Conclusion

The latest recorded AI-analysis failure was caused by a PostgreSQL client-side
timeout in the 15-minute candle read for a four-market batch. The query uses the
intended composite candle index and returns only the latest 150 rows per market;
it does not scan or sort the candle history. However, the same query shape and
same four symbols took **9.12 seconds** in a live cold-cache `EXPLAIN ANALYZE`,
then **12 milliseconds** on an immediate warm-cache repeat. The runtime journal
recorded the query at **8.244 seconds** with `POSTGRES_QUERY_TIMEOUT`.

This is strong evidence that the intermittent failure is cache-/I/O-sensitive,
not a missing index or an unbounded query. PostgreSQL I/O timing is disabled,
so the exact storage device or competing I/O source cannot be proven from the
available data. Each AI run also performs the candle reads serially in bounded
market batches, which increases total analysis time and exposure to a slow
cold read.

At the database snapshot, Agent Status was `ACTIVE` with no error message. The
failure is intermittent and recovered; it is not currently a persistent
`ERROR`.

## Failure correlation

The operator-provided Pi journal entry at 2026-12-11 12:00:43 local time says:

- Operation: `ai_analysis_candles_15m_batch_5_size_4`
- Duration: 8,244 ms
- Error: `POSTGRES_QUERY_TIMEOUT`
- Runtime stage: `ai-analysis`
- Runtime failure: `POSTGRES_READ_FAILED`

The matching failed analysis run is
`3ca57b87-e7cf-406d-99d6-b5e177473d9b`. Its stored market universe maps batch 5
(zero-based) to `STRK-EUR`, `LINK-EUR`, `GRT-EUR`, and `FIL-EUR`. The run row
stores only the generic `POSTGRES_READ_FAILED`; the Pi journal provides the
specific operation and timeout.

## Live query-plan check

The repository query shape was replayed read-only against those four markets
and the 15m interval, with the same 150-row per-market limit:

| Sample | Rows | Buffer activity | Execution |
|---|---:|---|---:|
| Cold-cache run | 600 | 188 shared hits, 70 shared reads | 9,115.9 ms |
| Immediate warm-cache repeat | 600 | 258 shared hits, 0 shared reads | 12.2 ms |

Both plans used a backward scan of
`AI_Crypto_Bot_Candles_symbol_interval_timestamp_key`, with one bounded
`LIMIT 150` lookup per symbol. The final sort was only over the 600 returned
rows and used in-memory quicksort. There was no sequential scan of the candle
table. A separate 1d four-market sample also used the same index and completed
in 36 ms.

The sharp cold-to-warm difference, together with the 70 buffer reads in the
slow sample, points to slow cold-page reads or cache churn. It does not by
itself distinguish Pi storage latency from other concurrent I/O. In this
snapshot the candle table had about 1.08 million estimated live rows, 201
estimated dead rows, and 13,671 of 13,672 pages marked all-visible; a recent
autovacuum had completed. Those observations do not support a large
candle-table dead-row backlog as the immediate explanation.

## Other query-performance evidence

- In the trailing seven-day analysis-run records, there were 16
  `POSTGRES_READ_FAILED` runs and 18 `AI_DECISION_WRITE_FAILED` runs. The latest
  read failure was the 15m candle timeout above; the latest write failure was
  on 2026-12-09. Run records do not retain SQL text or timing per statement.
- Completed AI analyses averaged 26.82 seconds; p95 was 53.79 seconds and the
  maximum was 88.34 seconds. The AI service reads four strategy intervals for
  156 enabled markets in batches of four, serially: up to 156 candle SELECT
  round trips per full analysis. This is a material source of end-to-end
  latency even when each statement is healthy.
- `pg_stat_statements` is not installed and `track_io_timing` is `off`, so the
  database cannot currently rank historical statements or attribute aggregate
  disk-read time to a particular query. The database-wide buffer hit ratio was
  99.11%, with 21.6 million block reads and 16.7 million buffer evictions in its
  cumulative counters. The statistics reset timestamp is unavailable; these
  totals are not a time-window rate and do not identify the source of reads.
- The database reported 1.69 GB of cumulative temporary-file writes. This
  cannot be attributed using the available statement statistics. A separate
  documented Analytics decision-summary investigation measured a 56.7-second
  30-day query on an earlier data snapshot; Analytics is a dashboard/API path,
  not the AI-analysis candle query, but it may add shared database I/O when
  requested.
- The paper execution audit has a 32 KB heap and 77 MB of indexes for 111
  current rows. This is a substantial index-size anomaly and deserves a
  separate maintenance review. It does not explain the identified AI candle
  SELECT failure, and no index was changed.
- A point-in-time activity snapshot showed no database deadlocks and no
  application connection-pool saturation. It cannot rule out past or
  transient I/O contention.

## Recommended next steps

1. Do not treat this as an absent-index or full-table-scan problem. The
   composite index is selected and the query is row-bounded.
2. Before changing the global query timeout, compare targeted mitigations for
   the 15m batch: smaller 15m batches versus an index-only/covering access
   path. Both have trade-offs—more round trips in the first case, and larger
   index/write costs in the second—and require measured validation.
3. If authorized by the database operator, enable statement and I/O timing
   telemetry so subsequent runtime errors can be tied to per-query latency and
   physical-read time. No extension or server setting was changed.
4. Review the audit-index size anomaly separately before any reindexing or
   cleanup; no production maintenance was performed.

## Verification boundaries

- The initial production investigation was read-only. The query-plan checks
  executed only the bounded SELECT for the failed batch.
- The operator supplied the journal excerpt; no SSH session was opened.
- At the time of that initial investigation no migration, index change,
  runtime deployment, or Vercel deployment had been performed.
- The measured query plan is a live sample, not a guarantee of cold-cache
  performance under every runtime load.

## Implementation and production rollout

The user authorized two targeted changes without changing strategy logic or
reducing source history or candle inputs:

- **Analytics decision rollup (Phase 8.29):** A new hourly summary table
  stores the existing Analytics dimensions. The migration backfills current
  decisions and maintains summary rows for insert, update, and delete
  statements. The Analytics grouped summary and its source decision count now
  use complete interior hours from this table and query the raw decision
  ledger only for the exact first/last-hour edges. Thus the original decision
  history, inclusive time-window semantics, confidence groups, invalid-data
  counts, and symbol/strategy labels remain intact. The dashboard database
  role receives read-only access to the summary.
- **AI candle covering index (Phase 8.30):** A new `(symbol, interval,
  timestamp DESC) INCLUDE (open, high, low, close, volume)` index targets the
  bounded AI candle reads. The query still returns the same 150 candles per
  symbol and interval; the indicator history and strategy results are not
  truncated. The larger index adds storage and write costs, and index-only
  reads depend on visibility-map state. This is a mitigation candidate, not
  proof that cold-page latency is eliminated.

The operator reports deploying runtime commit `a3272af` and applying both
migrations on the Raspberry Pi on 2026-12-11. A subsequent read-only
PostgreSQL check independently confirmed:

- `AI_Crypto_Bot_Decision_Summary_Hours` exists and has 222 hourly `total`
  rows whose counts sum to **1,021,158**, equal to the source decision count.
- The configured dashboard role `ai_crypto_bot_runtime_reader` has SELECT on
  the summary table.
- All three summary-maintenance triggers (insert, update, delete) are enabled.
- `AI_Crypto_Bot_Candles_strategy_read_idx` exists with the expected
  `(symbol, interval, timestamp DESC)` keys and OHLCV `INCLUDE` columns; its
  observed size is **88 MB**.

These read-only checks verify database objects, access, trigger state, and
backfill count consistency. They do not independently fingerprint the running
Pi runtime, establish that the service restarted successfully, or measure
query latency after rollout. No production query benchmark or post-rollout
frequency of Agent ERROR / Analytics 503 has been supplied, so neither issue
can yet be declared resolved. The new index adds disk use and candle-write
work; check current free disk and observe write throughput. No decision or
candle rows were modified by the verification query.

Focused local validation passed:

- `node --test tests/dashboard-repository.test.mjs tests/analytics-decision-summary-hours.test.mjs tests/covering-candle-read-index.test.mjs` — 22 tests passed.
- `node --test tests/contract-validation.test.mjs` — 13 tests passed.

These checks use PGlite and verify backfill, batched inserts, update/delete
maintenance, restricted-role inserts, exact partial-hour boundaries, existing
Analytics aggregation results, runtime contracts, and index definition. They
do not measure PostgreSQL production query speed. The 88 MB index size above
is a live catalog measurement, not evidence of a latency reduction.

The reported Analytics HTTP 503 reference
`ab38d9fe-4010-438a-beda-d548abba5421` was not present in the journal evidence
available for the earlier read-only inspection. Its exact request-to-query
failure correlation remains unverified; the optimization addresses the
previously measured decision-summary bottleneck but does not establish that it
caused that specific 503. The deployment is subsequent to the original
request; continue checking for a fresh Analytics failure and correlate its
reference with the Pi journal before attributing or ruling out a recurrence.

## Expected operational effects

- **Analytics:** Complete interior hours are answered from the compact rollup,
  instead of aggregating every decision in the selected window. The first and
  last partial hours are still read from the raw table, so results should
  remain exact. Expect less repeated decision-history work; the improvement
  depends on period boundaries, cache and concurrent database load.
- **AI candle reads:** The new covering index can satisfy the selected candle
  columns from index pages when PostgreSQL's visibility map permits it, which
  may reduce heap-page reads and help cold-cache batches. It does not eliminate
  physical-storage latency, and ordinary index scans may still visit the
  heap.
- **Trade behavior:** The query change preserves the full 150-candle history
  and does not change indicators, signals, risk checks, or paper-trading
  decisions. It should not itself cause a strategy or trade-frequency change.
- **Costs and limits:** The 88 MB candle index consumes storage and adds write
  amplification. The summary table and triggers add small work to each
  decision insert/update/delete. Monitor free disk, candle-write timings,
  Analytics latency, and `POSTGRES_QUERY_TIMEOUT`/`POSTGRES_READ_FAILED`
  events. Compare fresh samples against the pre-change baseline before
  quantifying success.

## Follow-up: 1m ingestion gap-checkpoint timeout

At approximately 21:00 CET on 2026-12-11, a read-only production check found
the agent back at `ACTIVE`, with the latest completed analysis finishing at
20:58 CET. This confirms recovery at that sample, not that the earlier
market-ingestion timeout cannot recur.

The reported 20:45 CET Agent ERROR was traced to the retryable candle-gap
checkpoint read for a five-market `1m` batch. An `EXPLAIN ANALYZE` against
that query shape found about 6,200 candidate rows and 2,204 heap blocks read
in the measured run; execution took 63 ms with those pages cached. A
result-equivalent lateral lookup was then measured against the same five
markets and interval: it returned the same five earliest retryable gaps in
1.6 ms and touched 47 shared buffers. It uses the existing unique
`(symbol, interval, gap_start_at)` index and stops at the first due unresolved
gap for each market, rather than aggregating every candidate gap.

Local runtime code now uses that bounded lookup. A focused PGlite regression
test checks that it returns only the earliest due unresolved gap per market,
while excluding future retries, resolved rows, and other intervals. No
production schema change or migration is needed. The operator must deploy the
runtime change before it affects the Pi. Validation:
`node --test raspberry-pi/tests/market-ingestion-repository.test.mjs` passed
all 15 tests.

The same live inspection found approximately 207,777 unresolved `1m` gap
rows, of which 206,827 were retryable at the time, and an estimated 32,710
dead tuples in the gap table. These values establish a large retry backlog
and ongoing table churn; they do not prove that either one caused the timeout.
The lateral query materially reduces heap access for the checkpoint lookup,
but it does not explain or fix the separate candle-upsert/transaction-commit
timeouts seen after the notification. Those write timeouts still need
time-correlated PostgreSQL/runtime measurements if they recur.

The change is therefore a measured reduction in one identified source of
ingestion read work, not evidence that all Agent ERROR causes are eliminated.
After operator-managed rollout, verify the runtime build and compare
`retryable_gap_checkpoint` timings, `market-ingestion` failures, and candle
write transaction phases in the Pi journal. Do not claim resolution based
only on the local test or this read-only query-plan sample.

## Follow-up: candle write timeouts and gap-resolution workload

Later Pi-journal samples on 2026-12-11 recorded an `upsert_candles` timeout at
21:11:54 and a `resolve_candle_gaps` timeout at 21:16:10. Both reached the
PostgreSQL operation phase and hit the configured 8-second client timeout;
pool acquisition was about 0–1 ms. The second failure identifies a separate
write-path hotspot from the earlier retry-checkpoint read.

Read-only production inspection found:

- **208,129 unresolved 1m gap rows** across 159 markets. Across all intervals,
  unresolved records represent about **17.1 million 1m**, **1.33 million 5m**,
  **85,948 15m**, **2,213 1h**, **332 4h**, and **118 1d** expected candle
  positions.
- For the five-market sample, the existing resolution query covered about
  **1.02 million expected candle positions** across its unresolved 1m gaps.
  Gap records have a median 1m span of 2 minutes, but the maximum span is
  almost 7.9 days.
- Comparing those five markets' **500 most recent stored 1m candles** as a
  representative batch range reduced overlapping candidates from 6,126 to
  1,169 gaps (about **81% fewer**); expected positions requiring the expensive
  completeness subquery fell from 1,016,801 to 82,618 (about **92% fewer**).
  This is a read-only range comparison, not a timed production benchmark.
- A read-only `EXPLAIN` of the resolver's equivalent SELECT showed a bitmap
  scan over the selected symbols' gap rows, followed by a `generate_series`
  and candle-index lookup subplan estimated at up to 1,000 timestamps per gap.
  The prior UPDATE checked every unresolved gap for each supplied symbol,
  regardless of whether the just-ingested candles overlapped that gap.

This directly explains why `resolve_candle_gaps` can time out: a routine
ingestion batch can repeatedly revisit large historical gap backlogs and
expand each candidate gap into expected candle timestamps. The separate
`upsert_candles` timeout is consistent with the observed overall write/I/O
pressure, but these samples do not prove that the gap resolver alone caused
that specific timeout.

The local resolver now collects each symbol's minimum/maximum timestamp from
the current ingestion batch and attempts resolution only for gap ranges that
overlap those timestamps. It retains the full existing `generate_series`
check for each overlapping gap, including the exclusive gap-end semantics.
No database schema or production data change is required. Separately, local
ingestion handling treats PostgreSQL query and connection timeouts as fatal
for the current batch, avoiding the previous per-market fallback writes after
a grouped timeout.

Supporting Pi measurements from the same investigation found the PostgreSQL
data on the SD-card device, about 80% device-active time during a short write
sample, temperatures around 60–61 °C, and `get_throttled=0x80008`. These
measurements support storage pressure and active thermal limiting as
contributing constraints; they do not attribute an individual SQL timeout to
a particular kernel or hardware wait.

Focused validation passed:

- `node --test raspberry-pi/tests/market-ingestion-repository.test.mjs raspberry-pi/tests/market-data-ingestion.test.mjs`
  — **43 tests passed**, including overlap-bounded gap resolution and no
  fallback writes after a PostgreSQL write timeout.

At the last read-only runtime fingerprint, the Pi was still on `e5bd77b`;
these follow-up changes are local and have not been deployed. Production
recovery and latency improvement therefore remain unverified. After an
operator-managed rollout, compare `resolve_candle_gaps` duration, timeout
events, grouped-write fallback events, and full-cycle completion. Continue to
treat the SD-card/thermal constraint as a remaining hardware-level risk.
