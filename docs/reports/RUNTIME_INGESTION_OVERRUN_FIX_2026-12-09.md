# Runtime Candle-Ingestion Overrun Investigation

**Date:** 2026-12-09  
**Scope:** Diagnose delayed AI/paper cycles from the operator-shared Pi journal and read-only PostgreSQL checks; add bounded ingestion throughput and diagnostic logging. No production deployment or database write was performed.

## Finding

The cycle order explains why AI analysis and the position-exit monitor were delayed:

1. [`dueCandleIntervals`](../../raspberry-pi/src/services/runtime-scheduler.mjs) selects the intervals due for a five-minute slot. At the reported 22:00 slot, `1m`, `5m`, `15m`, and `1h` were due.
2. [`createRuntimeCycle.run`](../../raspberry-pi/src/services/runtime-cycle.mjs) marks the runtime `ACTIVE` and awaits the complete candle-ingestion pass before it runs a pending exit check.
3. Only after ingestion and the pending exit check does the cycle set `ANALYZING`, refresh snapshots, and call AI analysis. Paper trading follows analysis.
4. [`ingestInterval`](../../raspberry-pi/src/services/market-data-ingestion.mjs) processed each interval sequentially and also waited for each five-market batch before starting the next one. Its provider worker limit was four. PostgreSQL writes were already serialized through a single queue.

The supplied journal spans over ten minutes from the 22:00 cycle start without showing cycle completion: `1m` ingestion reached its summary at 22:04:54; `5m` finished around 22:07:47; `15m` around 22:09:49; and `1h` was still completing batch 25 of 32 at 22:10:37. The repeated `runtime_position_exit_check_deferred` events are consistent with that cycle holding the scheduler; they do not mean AI analysis itself was running.

The read-only database check at 22:15 CET showed `ACTIVE`, `is_analyzing=false`, `last_run=22:00`, and `updated_at=22:15`. The newest analysis had completed at 22:12:13 CET for 156 markets and 624 decisions. This confirms analysis eventually completed and that the runtime was in a non-analysis stage at the later check; the available rows do not link that run to an individual scheduler slot.

## Other suspected causes

- The candle table was 211 MB total (96 MB heap, 115 MB indexes), with approximately 891,274 live and 33,903 dead tuples. Autovacuum had run at 20:26 UTC. These observations do not support the table's overall size as the primary cause.
- Two operator-shared write diagnostics timed out during `COMMIT` after about five seconds (`mark_candle_gap_retried` and `upsert_candles`), with `poolAcquireMs=0`. They establish that individual writes can exceed the client timeout, but do not identify a lock, WAL/fsync delay, or other root cause. The database-level `statement_timeout` was `0`; the application has a separate node-postgres query timeout. Historical lock state cannot be reconstructed, and `pg_stat_statements` was not installed.
- Candle-age percentiles describe age of the latest traded/closed candle, not fetch duration. They can reflect sparse trading or gaps and are not evidence of slow PostgreSQL.
- Provider latency versus checkpoint/write time was not available in the shared logs, so neither the provider nor a database lock is claimed as the sole cause.

## Post-rollout failure and correction

The operator then restarted the service. The journal showed the previous process (PID 31649) already had `upsert_candles` query timeouts before that restart, so PostgreSQL write latency predated the concurrency change. The new process (PID 32024) subsequently failed at 22:37:03 during `market-ingestion`, before AI analysis. Its logs contain repeated `POSTGRES_QUERY_TIMEOUT` errors in `upsert_candles` and `record_candle_gaps`, plus `POSTGRES_CONNECTION_TIMEOUT` while acquiring a connection for candle-gap checkpoint/retry work.

The new batch timing fields distinguish request time from batch wall time: for example, 5m batches 25–27 took about 57–59 seconds while their reported provider-request p95 values were about 1.4–4.0 seconds. This points to time spent outside the provider call, but does not by itself identify a specific slow SQL statement or lock.

Code inspection found that parallel batch workers shared the write queue but issued checkpoint and retryable-gap read transactions outside it. Each batch therefore could queue more read transactions against the runtime's one-connection worker pool while writes were being scheduled. A new fail-first regression test observed up to five concurrent repository operations before the correction. The ingestion service now serializes **all** repository reads and writes through the same queue; bounded provider requests remain concurrent. This removes internal ingestion pool-acquisition contention, but cannot resolve an independently slow PostgreSQL statement or external lock.

At 22:40 CET, a read-only status check showed the runtime had entered a later cycle (`ACTIVE`, not analyzing); no blocking PID was returned by `pg_blocking_pids` at that instant. The database role could not inspect other sessions' query state, so this does not explain the earlier timeouts. The log evidence and database checks do not establish why PostgreSQL operations exceeded five seconds.

## Follow-up evidence: candle upsert timeout

The operator later confirmed the Pi checkout was on `cf78d8b` and shared another journal sample. A `postgres_write_transaction_failed` event for `upsert_candles` reported `phase=operation`, `phaseDurationMs=5002`, `transactionElapsedMs=5004`, and `poolAcquireMs=0`. This is a query-operation timeout after successfully acquiring a connection, distinct from the earlier pool-acquisition timeouts. The contemporaneous `market_data_ingestion_failure` identifies the affected interval/symbol, but not a specific lock or storage cause.

A read-only database sample around 22:59 CET showed no visible lock waiters at that later instant, `statement_timeout=0`, `lock_timeout=0`, and no installed `pg_stat_statements`. Candle-table statistics showed about 893,877 live rows, 20,547 dead rows, and 112,803,199 cumulative updates (112,300,811 HOT updates); `stats_reset` was unavailable, so these counters cannot be converted into a rate or tied to the timeout interval. They are evidence of substantial cumulative update activity, not proof of the specific timeout cause.

Code inspection found that `CANDLE_UPSERT_SQL` unconditionally updated all five OHLCV columns whenever the unique candle key conflicted, even when the stored values were identical. The upsert now performs that update only when the stored and incoming OHLCV tuples are `IS DISTINCT FROM` one another. Identical candles still resolve as successful no-op conflicts, while provider corrections continue to update the stored values. This removes avoidable row versions and WAL for unchanged candles; it may reduce write pressure but is not claimed to eliminate the query timeout or restore the five-minute cadence.

## Change

- Keep the market/query batch size at five and the interval order unchanged.
- Run up to five of those batches concurrently, with at most five provider workers per batch. This caps provider concurrency at 25 without widening checkpoint or scanner-event query batches.
- Keep all candle-ingestion repository operations serialized through the shared queue; no schema, migration, timeout, retry, strategy, risk, paper-trade, or scheduler-cadence changes.
- Skip no-op candle conflict updates while preserving changes to corrected OHLCV values; this changes neither schema nor candle identity.
- Pace all public Bitvavo requests to at most 180 weight points per minute. Bitvavo documents a default unauthenticated allowance of 1,000 points/minute; single-market ticker and candlestick requests cost one point, while the all-ticker request costs 25 ([rate limits](https://docs.bitvavo.com/docs/rate-limits/), [candlestick endpoint](https://docs.bitvavo.com/docs/rest-api/get-candlestick-data/)). The cap reserves most of that default budget for other public requests sharing the Pi's IP. The exchange may still impose a different limit for the actual IP/account.
- Add `durationMs`, provider request count, and p50/p95/max provider request duration to `market_candle_batch_completed`. Request duration includes local rate-limit queueing and response parsing; compare it with batch wall time and `runtime_cycle_completed.candleIngestionDurationMs` to assess remaining DB/checkpoint work after rollout.

This improves bounded parallelism; it is not proof that every full hourly cycle will finish within five minutes. It makes no profitability or trade-quality claim.

## Validation and operator follow-up

The fail-first tests confirmed the old implementation stayed at four concurrent provider requests and did not pace simultaneous public requests. After the change:

- The 102-market ingestion regression exercised all six intervals and observed exactly 25 maximum concurrent fake provider requests.
- The single-batch regression observed five concurrent requests while verifying database writes remained serialized.
- A new concurrent-batch regression failed first with five overlapping repository operations, then passed after all reads and writes were placed on the shared queue.
- A new PGlite regression failed first because an identical candle conflict reported one updated row; after the fix it verifies that unchanged values produce no update and corrected values are persisted.
- The Bitvavo client test verified concurrent public calls are spaced to the configured rate budget.
- Targeted command: `node --test raspberry-pi\tests\market-data-ingestion.test.mjs raspberry-pi\tests\bitvavo-public-client.test.mjs` — **41 passed, 0 failed** after the correction.
- Candle repository command: `node --test raspberry-pi\tests\market-ingestion-repository.test.mjs` — **12 passed, 0 failed** after the no-op update fix.
- No migration is required.

After the operator deploys the pushed code, check:

1. `market_candle_batch_completed` for each interval's `durationMs`, `providerRequests`, and `providerRequestDurationMs`.
2. `runtime_cycle_completed.candleIngestionDurationMs`, and the timestamps of successive AI runs and full cycles. Confirm the full cycle resumes its five-minute cadence rather than repeatedly skipping slots.
3. `runtime_position_exit_check_deferred` and completion events; occasional deferral during a genuine full cycle is expected, repeated minute-after-minute deferral is not.
4. `RATE_LIMITED`/provider failure events and the write-timeout diagnostics. If batch wall time remains high while provider latency is low, investigate PostgreSQL checkpoint/write timing; if provider latency is high, retain the rate cap and investigate exchange/network latency. Do not raise the 5-second database timeout or relax data freshness based on this report.

The no-op update correction has not been rolled out to the Pi. Production behavior after that change, Pi CPU/network/storage headroom, the exact PostgreSQL query-delay cause, and a sustained five-minute cycle are **not verified**.
