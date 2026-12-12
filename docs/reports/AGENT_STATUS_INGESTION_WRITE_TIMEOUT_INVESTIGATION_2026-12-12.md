# Agent Status Market-Ingestion Write-Timeout Investigation

**Review date:** 2026-12-12
**Mode:** Read-only Pi journal, runtime, and PostgreSQL inspection
**Scope:** Repeated Agent Status `ERROR` reports during the last hour

## Conclusion

Four runtime cycles failed in `market-ingestion` after five PostgreSQL write
operations exceeded an observed client-side timeout of about eight seconds.
The write transaction diagnostics show `poolAcquireMs=0`; this is not evidence
of a saturated connection pool. PostgreSQL reported `statement_timeout=0` at
the sampled time, so the recorded eight-second failures were not PostgreSQL
server-side statement-timeout errors.

The latest status sample had recovered to `ACTIVE`, with no stored error, and
the systemd service had not restarted. This is transient recovery, not proof
that the underlying issue is fixed. Available evidence does not identify one
definitive cause such as a lock, a particular SQL plan, or storage latency.

The Pi checkout was clean at commit `a7a2527c9049f0024242115ca08add0acc1f5402`,
matching the local `HEAD`. No production writes, configuration changes,
migrations, or deployments were performed.

## Observed failures

Times below are Pi local time (CET):

| Time | Operation | Phase | Duration | Additional evidence |
|---|---|---|---:|---|
| 23:05 | `record_candle_gaps` | commit | 8,017 ms | The only failure mapped to a market and interval: 15m, `ORCA-EUR`, candle-gap storage |
| 23:12 | `upsert_candles` | operation | 8,008 ms | No interval or batch was logged |
| 23:47 | `upsert_candles` | operation | 8,005 ms | No interval or batch was logged |
| 00:01 | `resolve_candle_gaps` | operation | 8,003 ms | The subsequent rollback attempt also timed out after 8,004 ms |
| 00:02 | `upsert_candles` | operation | 8,002 ms | The runtime cycle failed at 00:02:04 |

These are five timed-out transaction operations across four failed runtime
cycles; the rollback timeout is an additional cleanup failure, not a sixth
primary write operation. The journal classified them as
`POSTGRES_QUERY_TIMEOUT` / `database_query_timeout`.

The failures occur before AI analysis. At the 00:06 CET PostgreSQL sample,
there were zero failed analysis-run records and four completed runs in the
preceding hour. That table therefore does not account for these ingestion
failures.

## Recovery and operational impact

- At 00:06 CET, `AI_Crypto_Bot_Status` was `ACTIVE`, with a null error message
  and an update time of 00:05. The status transitions back after a later
  successful cycle; this does not remove the repeated ingestion failures.
- The runtime process was active and systemd reported `NRestarts=0`.
- Successful ingestion batches were still slow. One recent 1m batch took about
  44 seconds end-to-end and logged 18.1 seconds queued plus 22.7 seconds in
  database operations. These are batch-level aggregates, not evidence that
  one SQL statement ran for 22.7 seconds.
- The exit-only monitor continued to run independently during at least two
  failed full cycles. This is useful partial continuity, but it does not mean
  all market data or position-exit inputs were fresh.

## Database and code evidence

At the read-only PostgreSQL sample:

- `statement_timeout=0` and `lock_timeout=0`; observed timeouts were enforced
  client-side.
- Pool acquisition took 0 ms on the failed operations, which points away from
  pool wait as the immediate timeout phase.
- No lock waiters or I/O waiters were visible at the sample. This is only a
  later snapshot, not evidence about the exact failure instants; detailed
  activity for other roles was not available.
- `AI_Crypto_Bot_Candle_Gaps` had an estimated 275,891 live rows and 42,863
  dead tuples. Its update counter was about 73.4 million. These are table
  statistics, not last-hour counts; the statistics reset time was not
  established.
- Open gap counts were about 211,019 (1m), 49,979 (5m), 13,529 (15m), 1,225
  (1h), 29 (4h), and 2 (1d).

The deployed resolver already limits which gap rows it selects to ranges that
overlap the incoming candle batch. However, its missing-candle check still
generates timestamps across the selected gap's full range, not only the
overlap. A long historical gap that overlaps a new batch could therefore
remain expensive. This is a plausible contributor, not a demonstrated cause
of the 00:01 timeout. The `upsert_candles` and `resolve_candle_gaps` failure
logs do not include interval, batch, or symbol, so the exact workload cannot
be reconstructed from the journal.

The Pi sample also reported 60.1°C and `vcgencmd get_throttled=0x80008`.
Together with the write-heavy gap workload, this makes device or storage
pressure worth investigating. The sample does not prove that thermal or
storage conditions caused any particular SQL timeout.

## Local implementation follow-up (2026-12-12)

- Replaced the resolver's per-expected-candle `generate_series` and left join
  with an indexed timestamp-range count. It compares stored candle count to
  the expected number of timestamps in the half-open gap range. Gaps therefore
  remain unresolved if even one expected candle is missing, including one
  outside the latest incoming batch.
- Fatal grouped candle-write diagnostics now include interval, batch index and
  count, affected symbols, and candle timestamp bounds. Gap-storage failure
  diagnostics include the batch and gap timestamp bounds.
- After a recognized client-side query timeout, the transaction discards the
  timed-out client rather than queueing `ROLLBACK` behind a potentially active
  query. Other transaction failures still attempt rollback.
- Added regression assertions for the non-expanding SQL shape, preserved gap
  resolution semantics, and failure context. The focused test command
  `npm.cmd test -- raspberry-pi/tests/market-ingestion-repository.test.mjs raspberry-pi/tests/market-data-ingestion.test.mjs`
  passed **44/44**.

This is a local code change only. It has not been deployed to the Pi, and no
production recovery or latency improvement is claimed. The resolver change
targets the confirmed expensive query shape but cannot alone explain or
guarantee resolution of timeouts in gap recording or other PostgreSQL writes.
Do not raise the global timeout as a standalone fix. During a recurrence,
correlate the new bounded diagnostics with read-only PostgreSQL wait data and
Pi storage/thermal telemetry.

## Follow-up after Pi rollout (2026-12-12)

The operator-managed Pi was subsequently verified running commit
`cad7d15c080284200567ae9638809d36fad72333`; the runtime started at 00:18:54
CET. This confirms that the first local fix was deployed, but not that it
resolved the production issue.

The journal recorded two more client-side timeouts:

| Time (CET) | Operation | Batch context | Duration | Pool wait |
|---|---|---|---:|---:|
| 00:31:07 | `upsert_candles` | 1m, batch 10/32, five symbols | 8,003 ms | 0 ms |
| 00:39:03 | `resolve_candle_gaps` | 5m, batch 16/32, five symbols | 8,006 ms | 0 ms |

Both occurred during SQL execution, with PostgreSQL `statement_timeout=0` and
`lock_timeout=0`; the configured client-side timeout was the limit. The second
batch's candle bounds covered 2026-11-29 09:50 through 2026-12-11 23:30 UTC.
Across those five symbols and that interval, the resolver's broad per-symbol
min/max predicate selected 1,575 unresolved gap records. A read-only
comparison against stored 5m candles found only 14 of those records contained
any candle timestamp in the range (seven each for BILL-EUR and XDC-EUR; none
for BNT-EUR, LMWR-EUR, or MASK-EUR). This is an upper bound on the candidate
gaps touched by the exact incoming batch because that batch contains only a
subset of all stored candles in the range.

The repository previously reduced each symbol's incoming batch to one
minimum/maximum range. Sparse candle batches therefore caused the completeness
count to run for unrelated gaps between received candles. The local follow-up
now splits received candles into contiguous interval-aligned timestamp runs
and selects only gaps intersecting one of those runs. It retains the indexed
count over the full half-open gap range and resolves a gap only when every
expected candle is present. A PGlite regression proves a fully populated gap
between disjoint received runs is not needlessly rechecked. The focused
repository and ingestion tests pass **44/44**. This refinement has not been
deployed to the Pi.

The independent `upsert_candles` timeout remains. A Pi sample reported
60.1°C and `vcgencmd get_throttled=0x80008`, whose bit 3 indicates the
soft-temperature limit was active; a later sample at 60.1°C reported
`0x80000`, showing the current-limit bit clear but the historical-limit bit
still set. The root filesystem was 42% used, so capacity exhaustion was not
observed. The candle table occupied 319 MB total; its unique candle index was
74 MB and the Phase 8.30 covering index 91 MB. These observations strengthen
the case for thermal/storage pressure as a contributor but do not attribute
either individual timeout to a specific device wait. The official
[`vcgencmd get_throttled` bit definitions](https://github.com/raspberrypi/utils/blob/master/vcgencmd/vcgencmd.1)
identify bits 3 and 19 as current and historical soft-temperature limiting.

The status table later showed `ACTIVE` with no error, demonstrating recovery
between cycles only. No production writes, migrations, runtime configuration
changes, cooling changes, or deployments were performed from this workspace.
The local resolver refinement plus operator-managed hardware cooling/storage
remediation and several clean runtime cycles are still required before
classifying the issue as resolved.

## Follow-up after `d31b138` rollout (2026-12-12)

The Pi checkout and runtime were confirmed on `d31b138`. A read-only
PostgreSQL sample at 00:10 UTC showed `AI_Crypto_Bot_Status=ERROR` with
`Runtime position exit monitor failed.` The two open positions were
`LISTA-EUR` and `TRX-EUR`; their latest stored 1m candles were respectively
22:15 UTC and 00:07 UTC. They had 639 and 2,355 unresolved 1m gap records.
The earliest retryable gaps began at 09:22 UTC and 19:26 UTC on December 3,
so the exit-only refresh was retrying historical data instead of limiting
itself to current candles.

Replaying the repository's contiguous-range construction over stored candles
in the 500-minute retry windows produced 50 disjoint ranges for LISTA-EUR and
84 for TRX-EUR. Those ranges matched 42 and 43 distinct unresolved gaps,
respectively, producing 2,100 and 3,612 range/gap matches. The resolver used
`UPDATE ... FROM unnest(...)`; a long gap spanning multiple ranges could
therefore match repeatedly while the correlated full-gap candle count was
evaluated. This is the first production evidence explaining why narrowing
from broad min/max ranges alone did not stop the repeated resolver timeouts.

The local follow-up:

- Replaces the `UPDATE ... FROM` range join with an `EXISTS` semijoin, so each
  gap row is selected once while retaining the complete half-open gap count
  and resolution invariant.
- Skips historical gap-retry lookup and refetching during the one-minute
  position-exit refresh. That path still fetches from each market's latest
  stored checkpoint; full market ingestion retains historical gap retries.
- Adds regression coverage for deduplicating disjoint-range matches and for
  keeping historical retries out of the exit-only refresh.

The targeted repository and ingestion tests pass **45/45**. This change is
local only: no production writes, migrations, deployment, or runtime restart
were performed. At the sampled time production was still in `ERROR`; recovery
and reduced query latency must be verified after operator-managed rollout.

## Follow-up after `b09e13e` restart (2026-12-12)

The operator restarted the runtime at 01:16:34 CET. A read-only SSH check
confirmed the Pi checkout was on `b09e13e`. The journal showed
`resolve_candle_gaps` timing out at 8,004 ms and 8,001 ms during the
position-exit refresh at 01:17 and 01:18 CET. Pool acquisition was 0 ms; both
failures affected `LISTA-EUR` and `TRX-EUR` over a current-candle batch from
22:15 UTC through 00:16 UTC. The same resolver then timed out in a normal
five-market full-ingestion batch at 01:20 CET. The read-only status sample at
00:19 UTC was still `ERROR`.

The `b09e13e` exit-refresh change was active: its candle batch began at the
latest stored checkpoint, not the December 3 retry gap. Thus historical retries
were not the remaining timeout trigger. The production `EXPLAIN` of the
deployed resolver exposed the planner-order problem: PostgreSQL scanned the
1m gap index using only `interval='1m'`, and applied the correlated full-gap
`COUNT(*)` as a scan filter before the range semi-join. The plan estimated
1,061 rows for that scan and a cost of 1,863,436.78. Production table
statistics showed 276,992 estimated live gap rows, 44,736 dead rows, and a
last analyze on December 6. These are planner estimates and table statistics,
not measured execution time.

A read-only plan replay for the five-market failure batch showed that a
materialized candidate CTE alone could still choose a sequential scan,
estimated at 212,162 unresolved 1m gaps. Adding a direct filter for the
unique batch-symbol list changed that plan to use the existing
`AI_Crypto_Bot_Candle_Gaps_start_unique` index and moved the candle-count
subplan after candidate materialization; its estimated planner cost was
9,871.07. This is a plan-cost comparison, not a measured latency claim.

The new local follow-up materializes distinct candidate gaps, filters by the
batch's unique symbols, then performs the full completeness count and updates
only complete gaps. It adds no schema changes and retains the half-open,
all-candles-present rule. The targeted repository and ingestion tests pass
**45/45**. No production writes, migrations, deployment, or restart were
performed for this follow-up; the Pi remains on `b09e13e` and its recovery is
not yet verified.

## Follow-up after `b07b5a1` deployment and the 01:30 cycle failure

Read-only SSH verified the Pi checkout at `b07b5a1` and the runtime process
started at 01:24:50 CET. The preceding 01:24:09 `resolve_candle_gaps` timeout
was emitted by the old process before this start; it does not show that the
candidate-first resolver fix failed.

The new process then hit a different failure at 01:30:18 CET:

- `postgres_write_transaction_failed` identified `operationName=upsert_candles`,
  `phase=operation`, `phaseDurationMs=8005`, and `poolAcquireMs=0`.
- `market_data_ingestion_failure` identified 5m batch 14/32 and
  `AUDIO-EUR`, `FUN-EUR`, `JTO-EUR`, `PIXEL-EUR`, and `SXT-EUR`.
- The candle data covered 2026-11-27 through 2026-12-12. The failure code was
  `POSTGRES_QUERY_TIMEOUT`, not a PostgreSQL SQLSTATE or connection-acquire
  timeout.
- The runtime consequently failed the full `market-ingestion` stage at
  01:30:21 and wrote the generic Agent Status message. A read-only status check
  at 01:35 showed recovery to `ACTIVE`; the service had remained running.
  Later one-minute exit checks completed, but also reported gapped candles
  and a stale LISTA-EUR observation.

The failure path is now explicit: the node-postgres client query timer fires
while the bounded candle-upsert statement is running; ingestion classifies
`POSTGRES_QUERY_TIMEOUT` as fatal and returns `failed`; the runtime skips
analysis/trading for that cycle and marks Agent Status `ERROR`. The prior
runtime wrapper discarded the ingestion failure code, so status and push
notification said only `RUNTIME_CYCLE_FAILED`. The underlying failure is
therefore a client-side timeout during candle persistence, not the earlier
gap-resolver SQL.

The code/history review found two conditions that can combine to produce
intermittent failures:

- Bounded market batches were expanded to five concurrent batch waves, each
  with up to five provider workers. All PostgreSQL work then funnels through
  one serialized queue. In the failed 5m wave, `candle_upsert_batch` logged
  20,289 ms of queue wait and 10,683 ms of operation time; neighboring gap
  writes also accumulated substantial queue wait. This identifies application
  burst/backlog, not a specific PostgreSQL lock.
- At 01:36 CET, the Pi reported 60.1°C, `get_throttled=0x80008` (current and
  historical soft-temperature limit), and an ARM clock of 1.2 GHz against the
  configured 1.4 GHz maximum. At 01:31 the current-limit bit was clear
  (`0x80000`). This confirms intermittent thermal throttling on the Pi, a
  credible contributor to write-time variability, but the sample was not
  taken during the 01:30 query and cannot prove that it caused that timeout.

PostgreSQL reported `statement_timeout=0` and `lock_timeout=0`.
`log_min_duration_statement=-1` and `track_io_timing=off` mean server logs do
not identify the timed-out statement's wait cause. The post-failure
`pg_stat_activity` sample showed only the diagnostic reads, so it cannot
reconstruct a lock or I/O wait from 01:30. Table statistics did not show a
large candle-table dead-tuple backlog; no user triggers were present on the
candle table. The precise storage/lock cause at the timeout instant remains
unproven.

The local follow-up addresses the observed failure path without changing the
global PostgreSQL timeout:

- Give only bounded `upsert_candles` statements a 15-second minimum
  node-postgres query timeout, while preserving any longer configured timeout.
  Timed-out transactions still discard their client; they are not silently
  treated as successful or retried.
- Limit concurrent ingestion batch waves to two, reducing the maximum
  in-flight provider requests from 25 to 10 before writes enter the single
  serialized database queue.
- Carry the safe `POSTGRES_QUERY_TIMEOUT` code from ingestion into the runtime
  result, Agent Status message, and backend-error notification, while
  preserving fail-closed behavior (no analysis or paper execution after a
  failed full ingestion).

The focused repository, ingestion, and runtime-cycle suites pass **57/57**.
No production data/configuration was changed, and this follow-up has not been
deployed. The code changes can reduce timeout exposure and prevent the
diagnostic from being hidden, but a code deploy alone cannot remove the
confirmed Pi thermal-throttling condition. Verify cooling/airflow and require
multiple clean full cycles after rollout before declaring the incident
resolved.

## Follow-up after `897284c` rollout (2026-12-12)

At 11:53 CET, read-only SSH confirmed that `cryptopulse-runtime.service` was
active on commit `897284c`. The previous 15-second candle-upsert fix was
therefore deployed, but the Pi journal showed repeated `POSTGRES_QUERY_TIMEOUT`
failures at the still-effective eight-second client limit:

- `resolve_candle_gaps` failed during the SQL operation.
- `record_candle_gaps` failed during both SQL execution and transaction
  commit; one batch contained 398 gap records for `COTI-EUR`, another 294 for
  `GLMR-EUR`.
- `upsert_candles` failed during `COMMIT` after its data statement had been
  given the 15-second minimum.

This identifies a concrete omission in the previous fix: its per-query timeout
was applied only to the candle-upsert statement, not to the transaction's
`BEGIN`/`COMMIT` statements or the separate gap record, retry, and resolver
transactions. The `record_candle_gaps` failure also reached the runtime as the
generic `RUNTIME_CYCLE_FAILED`, because only the grouped candle-upsert path
copied the underlying safe error code.

The database snapshot had recovered to `ACTIVE` after the latest observed
failure; this is transient recovery, not proof of resolution. During the
preceding eight hours, the scanner-event table contained 73 generic
`CANDLE_DATA_STORAGE_ERROR` rows; over 24 hours it contained 346. These rows
do not include the interval or SQL operation, so the journal is required to
attribute the transaction failures. Five separate AI-analysis runs also
failed with `POSTGRES_READ_FAILED` during the same eight-hour window; they are
a distinct read path and are not treated as ingestion failures here.

The live gap ledger contains 291,415 unresolved rows: 222,788 for 1m, 52,717
for 5m, and 14,512 for 15m, with smaller counts for the other intervals.
289,933 unresolved rows have been observed repeatedly; 62,867 are older than
seven days and the maximum retry count is 196. PostgreSQL reports 77,988,888
gap-table updates, 34,873 estimated dead tuples, and a 123 MB total relation
size. The database statistics reset time is `NULL`, so the update counter is
cumulative over an unknown period and is not presented as an hourly rate.

The existing gap upsert refreshed `last_detected_at` on every conflict for an
unresolved gap, even if its range, condition, and known cause were unchanged.
That guarantees a heap update for repeated observations and adds write
amplification to the already large gap ledger. The local follow-up changes the
upsert to skip no-op conflicts, apply meaningful metadata changes immediately,
and refresh `last_detected_at` no more often than hourly. Retry scheduling and
the gap-completeness invariant are unchanged.

The local code follow-up also:

- Applies the existing 15-second minimum (without changing the global pool
  timeout or lowering a longer configured value) to candle upserts, gap
  recording/retry/resolution, and each transaction boundary, including
  `COMMIT`.
- Propagates safe database failure codes from all fatal ingestion writes and
  checkpoint paths, including gap recording, instead of hiding them behind
  `RUNTIME_CYCLE_FAILED`.
- Catches retry-marking failures and preserves fail-closed behavior so a
  failed database operation does not allow dependent candle writes to
  continue.

Focused repository, ingestion, and runtime-cycle tests pass **60/60**,
including regression checks for transaction-boundary timeouts, preservation
of longer configured timeouts, hourly gap-observation coalescing, and
failure-code propagation. No production rows, schema, settings, or hardware
were changed. The new follow-up is local and awaits operator rollout; require
multiple clean full cycles and review the current Pi thermal/storage state
before declaring the issue resolved.
