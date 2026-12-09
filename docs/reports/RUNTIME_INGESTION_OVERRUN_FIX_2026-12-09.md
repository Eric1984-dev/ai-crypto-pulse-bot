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

## Follow-up evidence: AI candle-read timeout

At 23:20:32 CET, the Pi journal reported `POSTGRES_QUERY_TIMEOUT` for `ai_analysis_candles_15m_batch_35_size_4` after 6,244 ms. The SQL uses the existing `(symbol, interval, timestamp)` candle index. A later warm-cache `EXPLAIN ANALYZE` for the same four-symbol batch completed in 19.373 ms with no disk reads; that proves the query can be fast, not that it was fast during the incident.

The next recorded analysis began at 23:27:43 and completed at 23:28:18.593: 156 markets and all 624 decisions were stored in 35.6 seconds. At 23:33:52, the runtime status was `ACTIVE` with `is_analyzing=false`, and there was no newer analysis run than that completed run. `ACTIVE` is expected during the initial market-ingestion stage; the cycle sets `ANALYZING` only after that stage and the pending exit check. The status snapshot alone does not establish a failure or a stuck query.

The live database reported PostgreSQL 17.11, 895,668 estimated live candle rows, 6,996 dead rows, and a recent candle-table autovacuum. This does not support a large current dead-tuple backlog as the explanation. The `copilot_ro` role has no `pg_read_all_stats`, so it cannot inspect other users' active wait states. `track_io_timing` is also off, preventing PostgreSQL from reporting measured I/O duration.

The operator later captured two PostgreSQL-superuser snapshots during the 23:36:34–23:37:17 analysis run. At 23:36:48, the candle `SELECT` was active with `IO / DataFileRead`; its slightly negative elapsed value is a snapshot-timing artifact because `now()` was evaluated just before the query's `query_start`. At 23:37:09, an `INSERT` into `AI_Crypto_Bot_AI_Decisions` was also active with `IO / DataFileRead` and had been running for about 0.91 seconds. The run then completed in 42.4 seconds, storing all 624 decisions for 156 markets.

These observations directly confirm PostgreSQL data-file read waits during both candle retrieval and decision persistence. Together with timeouts on candle upsert and decision writes, the evidence points to intermittent PostgreSQL storage-read latency/backpressure rather than a single defective candle query, missing index, lock wait, or connection-pool acquisition. The exact device-level cause and whether the same wait caused the earlier 23:20 timeout remain unproven; the warm-cache plan and the later successful run do not establish that the incident is resolved.

The no-op candle-upsert correction is in commit `4a9d60c` and reduces avoidable write work. Its Pi rollout has not been independently confirmed, so production cannot yet be said to include that mitigation. No timeout increase, production write, migration, or deployment was performed during this follow-up.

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
4. `RATE_LIMITED`/provider failure events and the write-timeout diagnostics. If batch wall time remains high while provider latency is low, investigate PostgreSQL checkpoint/write timing; if provider latency is high, retain the rate cap and investigate exchange/network latency. At the time of this recommendation there was not yet evidence to raise the timeout; later operator-shared 5-second write timeouts led to the temporary local 10-second fallback documented below. Never relax data freshness.

The no-op update correction has not been rolled out to the Pi. Production behavior after that change, Pi CPU/network/storage headroom, the exact PostgreSQL query-delay cause, and a sustained five-minute cycle are **not verified**.

## Follow-up: decision history and index review

A read-only production review found that the AI-decision history currently spans only December 2–9, despite the retention planner's 180-day policy. Retention deletion is disabled, and no existing rows qualify for deletion under that policy; deleting history now would therefore provide no material space reduction.

The regular AI analysis does not use older decisions as model input: it reads the candle/snapshot/strategy context and only checks decision rows by the deterministic IDs generated for the current batch. However, the 30/90/365-day Analytics views, paginated decision history and exports, analysis-run decision links, and trade foreign keys depend on stored history. The trade FK uses `ON DELETE RESTRICT`, while run links cascade on decision deletion. Removing older rows would change historical reporting and could be blocked for trade-linked decisions; no decision rows were deleted.

The decision table's index statistics show substantial use of the strategy-latest index (102 MB, 464,889 scans), `(symbol, created_at DESC, id DESC)` (76 MB, 80,061 scans), primary key (34 MB, 985,750 scans), and analytics-summary index (84 MB, 27 scans reading 3.74 million index tuples). The older `(symbol, created_at DESC)` index is 30 MB and reports zero scans, while the newer composite index is used by current latest-decision queries and includes the older index's ordering keys. Its buffer counters are nonzero, however, and the statistics interval was not established; that is insufficient evidence to drop it without further validation. No index migration was prepared or applied.

This review did not identify a safe decision-history deletion that would reduce current I/O without degrading historical features. Removing the apparently redundant index is only a small candidate optimization, not a remedy for intermittent `DataFileRead`; the planned move from microSD to USB SSD remains the strongest storage-level mitigation. Neither the device-level cause nor prevention of future I/O timeouts has been verified.

### Operator-shared snapshot during the 23:50 run

The operator reports that two more runs occurred. At 23:50:42, the activity snapshot showed only the diagnostic `psql` query active. At 23:50:58, a separate snapshot caught `ai_crypto_bot_ai_writer` inserting rows into `AI_Crypto_Bot_Analysis_Run_Decisions`, with `IO / DataFileRead` and 56.434 ms total query elapsed at capture.

This is another example of a data-file read wait during analysis persistence, on a different table from the earlier AI-decision insert. It is not evidence of a slow statement: 56.434 ms is total query age at the instant sampled, not measured I/O duration. With `track_io_timing` off, the actual read wait duration is unavailable; the read could also have been served by the operating-system cache. The first snapshot 16 seconds earlier found no runtime query, illustrating that point-in-time activity samples can miss short operations. This strengthens the evidence that `DataFileRead` occurs intermittently across analysis reads/writes, but does not establish a physical-device fault or explain the earlier multi-second timeouts.

### Operator-shared verification: persistent clock and later cycles

At 23:58 CET, the operator reported `XSMOM_REBALANCE_CLOCK_MODE=persistent` and one state row for `3.1.1-xsmom-daily`: `last_rebalance_at=2026-12-09 21:56:05.351+01`, linked to run `5699aba0-764c-41e1-8133-edd5bda01609`. Four later clock events (23:28, 23:37, 23:43, 23:51) all reported `mode=persistent`, `rebalanceDue=false`, `xsmomDecisionCount=156`, `completeDecisionSet=true`, and `stateUpdateRequested=false`, retaining the same timestamp. This is consistent with the 24-hour clock behavior; it does not by itself validate the linked source run's complete/due decision counts, which should be checked with the Phase 8.26 runbook query.

The same operator-shared journal sample shows that successful analysis/trading stages do not mean ingestion was fully successful. The 22:25Z and 22:30Z cycles completed ingestion; the 22:40Z and 22:45Z cycles completed with `ingestionStatus=partial`. Three `upsert_candles` transactions timed out during `commit` after approximately 5 seconds, each with `poolAcquireMs=0`, affecting 1m/MAGIC-EUR, 1m/GRAM-EUR, and 5m/DRV-EUR. Thus persistent XSMOM clock behavior is operating as configured in these non-due runs, while intermittent candle-write/commit timeouts remain unresolved. The output is operator-provided and does not establish the exact storage or commit-delay cause.

### Follow-up: verification query and runtime error around 00:00 CET

The operator reported that the suggested read-only validation JOIN returned no visible result and that Agent Status then showed `ERROR`. The subsequent journal excerpt records a PostgreSQL write timeout at 00:00:05 (`phase=commit`, 5,005 ms, `poolAcquireMs=68`), followed by `runtime_cycle_failed` at 00:00:08 during `market-ingestion`. At 00:00:23, `record_candle_gaps` also timed out during `operation` after 5,003 ms with `poolAcquireMs=0`; 1m ingestion for PROM-EUR failed and the position-exit check reported partial/gapped candle data. A further commit timeout at 00:01:05 was followed by an unhandled position-exit-monitor failure.

The JOIN is a SELECT and cannot directly set agent status, but it reads linked decision rows and could add I/O while the runtime is busy. Its timing overlaps the failure, so an indirect contribution is plausible but not proven. The recurring commit/operation timeouts already present in prior samples and the later 00:01 failure show that this was not conclusively caused by the JOIN. Do not repeat this production JOIN during runtime; the XSMOM clock is already supported by the persistent-mode events and unchanged state row. Use the local systemd journal for further diagnosis rather than another live database read.

### Temporary timeout tolerance (2026-12-10)

After repeated operator-shared 5-second write-transaction timeouts, the default `PG_QUERY_TIMEOUT_MS` was raised locally to 10,000 ms as the previously discussed fallback. Explicit environment overrides remain authoritative. This gives a slow transaction more time to complete but can lengthen ingestion cycles and does not resolve the underlying I/O/commit delay. No Pi `.env` or running service was changed; production effect requires the operator-managed Pi configuration to use `PG_QUERY_TIMEOUT_MS=10000` and a runtime restart. Post-rollout recovery is unverified.

The operator subsequently reported that the Pi `.env` value was changed from `PG_QUERY_TIMEOUT_MS=5000` to `PG_QUERY_TIMEOUT_MS=8000` as a middle ground. The active process must be restarted to read the new value; restart and effective runtime configuration are not yet confirmed. After the next run, the operator plans to check:

```bash
sudo journalctl -u cryptopulse-runtime.service --since "10 minutes ago" --no-pager \
  | grep -E 'runtime_cycle_(completed|failed)|postgres_(read_api_failed|write_transaction_failed)|market_data_ingestion_failure|ai_xsmom_rebalance_clock'
```

Treat `runtime_cycle_completed` with `ingestionStatus=completed` as a clean ingestion cycle; `partial`, a cycle failure, or a new query-timeout event means the issue remains. A single clean run is not sustained verification.

### Grouped candle writes and database timing (2026-12-10)

The operator-shared successful cycles reported candle-ingestion durations of 181,396 ms for the 1m-only slot and 287,648 ms for a 1m+5m slot. Earlier samples included 322,153 ms for another 1m+5m slot and 383,257 ms for a 1m+5m+15m slot. These sparse samples show that multi-minute ingestion predates this change and varies with due intervals; they do not prove a specific SQL statement is responsible.

The ingestion service previously persisted each market's candle response separately. `upsertCandles` also resolved existing gap rows after each market response. The service now combines successful candle rows within its existing five-market batch, executes the bounded 100-row upsert chunks, and resolves gaps once for that batch. If a grouped write fails with a non-fatal error, it retries each market separately to retain market-level fault isolation. Checkpoint reads, provider fetches, interval order, and request limits are unchanged.

`market_candle_batch_completed` now includes `databaseTimings` per operation: operation count, time waiting in the ingestion database queue, and repository-operation duration. These measurements separate queue wait from repository work, but repository duration is not SQL-only timing; provider request duration also includes local rate-limit wait and response parsing. Use the batch events to identify whether remaining time is dominated by provider pacing, queueing, or repository operations before considering query/index changes.

Focused validation: `node --test raspberry-pi\\tests\\market-data-ingestion.test.mjs raspberry-pi\\tests\\market-ingestion-repository.test.mjs` — **40 passed, 0 failed**. The regressions verify one grouped write per bounded market batch, one gap-resolution operation for that batch, safe per-market fallback, and unchanged serialization/bounds.

No production database query, schema migration, Pi write, service restart, or deployment was performed. The exact Pi build and post-rollout ingestion duration remain unverified; this optimization is not claimed to eliminate intermittent PostgreSQL I/O latency or restore a sustained five-minute cycle.
