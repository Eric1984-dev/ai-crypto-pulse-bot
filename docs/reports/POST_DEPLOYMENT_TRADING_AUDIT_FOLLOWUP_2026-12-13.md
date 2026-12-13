# Post-Deployment Trading Audit Follow-up

**Review date:** 2026-12-13  
**Production sample:** 09:04–09:09 UTC, read-only PostgreSQL  
**Scope:** Ingestion freshness, analysis decisions, LISTA-EUR position exits, and local regressions

## Summary

The latest production analysis completed successfully, but the available
evidence does not support declaring the ingestion and trading path error-free.
The database still recorded generic candle-storage errors and analysis
database failures in the preceding 24 hours. Candle freshness was incomplete.
The database does not retain the operation or SQLSTATE for the candle-storage
events, so their underlying PostgreSQL cause cannot be established from these
rows alone.

The LISTA-EUR HOLD is consistent with the active EMA position: the latest
decision was `EMA_POSITION_HELD`, and the recorded market mark remained above
the persisted trailing stop. Half of the original position had already been
sold for a realized paper profit. A delayed Inventory Scalper target-exit
execution flaw was fixed locally and covered by regression tests; this change
has not been deployed.

## Production evidence

### Ingestion and runtime health

At 09:04 UTC, a read-only freshness check across 156 enabled markets found:

- 156/156 1m series older than the five-minute freshness limit.
- 56/156 5m series older than the 15-minute limit.
- 28/156 15m series older than the 45-minute limit.
- 6/156 1h series older than the three-hour limit.
- No stale 4h or daily series under the respective 12-hour and 36-hour checks.

A subsequent sample at 09:05 UTC found only 33 fresh 1m markets and 86 fresh
5m markets, showing partial recovery rather than continuous freshness.

In the preceding 24 hours, `AI_Crypto_Bot_Scanner_Events` contained 64
`CANDLE_DATA_STORAGE_ERROR` events across 52 symbols; the latest was at
08:37:14 UTC. Its stored reason is generic (“validated candle data could not
be stored”) and has no SQLSTATE, interval, batch, or database operation.
Analysis runs also recorded 8 `POSTGRES_READ_FAILED` failures (latest
08:02 UTC) and 2 `AI_DECISION_WRITE_FAILED` failures (latest 03:14 UTC).

The latest run, started at 09:03:44 and completed at 09:04:28 UTC, analyzed
156 markets and stored 780 decisions. This confirms one successful analysis
run, not sustained recovery. At 09:04 UTC the status row still reported
`ANALYZING` with `last_run=08:50` and `updated_at=09:00`; the 09:03:44 run was
still `RUNNING` at that sample, so this status was consistent with active
analysis. A separate run from Dec 12 at 14:52 UTC remained `RUNNING`; the
provided journal excerpts do not explain that stale historical row.

### Correlated Raspberry Pi journal and PostgreSQL evidence

The operator subsequently provided three journal excerpts. They establish the
specific timed-out client operations, but not the PostgreSQL-side wait cause:

- At 09:37:04 CET, a `5m` `upsert_candles` transaction timed out in `COMMIT`
  after 15,006 ms; pool acquisition took 1 ms. The batch timings show another
  serialized candle write waited 18,323 ms before a 9,821 ms database
  operation, and its sibling upsert took 19,989 ms.
- At 09:06:03 CET, `resolve_candle_gaps` timed out during the query operation
  after 15,008 ms with 0 ms pool acquisition, for a 1m batch of five symbols
  spanning candle timestamps Dec 6–13. Other 1m operations in that wave
  recorded up to 27,779 ms in the serialized database queue and multiple
  multi-second upserts/gap writes.
- At 09:02:55 CET, `ai_analysis_candles_1d_batch_35_size_4` timed out after
  10,527 ms. Its plan uses the existing `(symbol, interval, timestamp DESC)`
  candle index and is estimated at 600 rows for four symbols; that plan alone
  does not explain the historical timeout.
- At 04:14:46 CET, `ai_decision_batch` timed out during a write operation after
  20,622 ms with 0 ms pool acquisition. That transaction writes decisions in
  50-row batches and links them to the analysis run.

The PostgreSQL sample at 09:48 UTC had `statement_timeout=0`,
`lock_timeout=0`, `log_min_duration_statement=-1`, and `track_io_timing=off`.
Thus these were client-side timeouts and the server retained no statement
timing or I/O timing evidence for the historical moments. Current
`pg_stat_activity` showed no other active production queries, but a later
snapshot cannot reconstruct earlier waits.

The same PostgreSQL sample showed 319,575 estimated live candle-gap rows,
28,943 estimated dead rows, and 79.7 million updates; candle rows showed 1.22
million estimated live rows, 47 estimated dead rows, and 112.9 million
updates. The gap start index had 88.7 million scans and 544.5 million tuples
read. These are accumulated counters, not per-incident measurements, but
support substantial sustained work on the candle ledger. For the five symbols
named in the 1m resolution failure, a later read-only range count found 6,766
unresolved 1m gaps overlapping the reported Dec 6–13 span, representing
478,219 expected candle-minutes in aggregate; the longest individual gap was
about 8.8 days. The local resolver performs full-range completeness counts
for candidate gaps, making this a credible contributor to ingestion latency.
It does not by itself prove why the separate candle COMMIT, AI candle read, or
decision write timed out.

**Root-cause conclusion:** The direct cause of the reported errors is proven:
individual PostgreSQL queries/COMMITs exceeded their client-side timeouts,
while connection acquisition remained immediate. The best-supported common
factor is high PostgreSQL execution/commit latency under the candle/gap
workload, with serialized write-queue backlogs and historical gap resolution
as concrete contributors. Whether the underlying server wait was disk/WAL
flush, CPU pressure, or lock contention is not proven by these excerpts.
Current PostgreSQL settings disable the server telemetry needed to
distinguish them; do not raise client timeouts as a substitute for that
evidence.

Across 120 completed analysis runs in the sampled 24 hours, the linked
decisions were 91,908 `WAIT` and 1,692 `HOLD`, with no `BUY` or `SELL`
decisions. The largest repeated WAIT categories were stale 1h candles
(44,646 decisions), stale market data (16,536), and Inventory Scalper spread
too wide (15,891). These are repeated per-run observations, not unique
markets. No BUY trade in this window therefore does not indicate that a
stored BUY signal was rejected by the executor.

### LISTA-EUR

For the completed 09:03 UTC analysis, LISTA-EUR had a fresh market snapshot
at 0.076059 EUR. Its decisions were:

- EMA 1h: `HOLD / EMA_POSITION_HELD`.
- Donchian: `HOLD / BTC_ETH_REGIME_OFF`.
- XSMOM: `HOLD / XSMOM_REBALANCE_NOT_DUE`.
- Mean Reversion: `WAIT / MEANREV_LOW_24H_TURNOVER`.
- Inventory Scalper: `WAIT / INVENTORY_SCALPER_SPREAD_TOO_WIDE`.

The open EMA position's persisted high-water mark was 0.077986 EUR and its
trailing stop was 0.074846892858 EUR. A 09:03:44 UTC exit evaluation was
`NO_ACTION`; its market mark was above the stop. The position is managed by a
trailing exit, not a fixed “sell at the top” target. The 1m exit-candle stream
was gapped/stale during some recent checks, but the mark-based trailing stop
remained active. A later 09:09:02 UTC evaluation also recorded `NO_ACTION` at
0.075645 EUR, still above the same 0.0748469 EUR stop.

The position's history already contains a 50% `PARTIAL_PROFIT_TAKE` on
Dec 12 at 0.072556077782 EUR, with 0.942356436481 EUR realized paper P&L.
The remaining half is still open; a local high alone is not an exit condition.

## Fresh PostgreSQL sample and diagnostic follow-up

A direct read-only sample at 10:18:42 UTC found runtime status `ACTIVE`,
`last_run=10:10 UTC`, and `updated_at=10:15 UTC`. The follow-up query at
10:19:01 UTC counted 127 completed analysis runs, 10 `POSTGRES_READ_FAILED`
runs, 3 `AI_DECISION_WRITE_FAILED` runs, and one still-running analysis run
over the preceding 24 hours. It also found 48 `CANDLE_DATA_STORAGE_ERROR`
events, the latest at 10:08:22 UTC. The stored event reasons remain generic,
so those rows cannot identify their database operation.

The same PostgreSQL sample reported 54 estimated dead candle rows and 28,958
estimated dead gap rows; auto-analyze had run for both tables that morning.
`statement_timeout=0`, `lock_timeout=0`, `log_min_duration_statement=-1`, and
`track_io_timing=off`. Both `pg_stat_statements` catalog views were absent.
Thus, this confirms recurring latency symptoms across independent read/write
paths, but cannot distinguish disk/WAL pressure, CPU/thermal throttling, or
lock waits. A previous 61.2°C soft-temperature-throttling observation remains
a plausible contributor, not a contemporaneous cause for this sample.

The local follow-up now carries a validated operation name through market-data
write/read error wrappers and includes that name plus the classified failure
code in persisted candle-storage event reasons. Raw PostgreSQL messages,
parameters, and credentials are not included. No timeout, trading behavior,
database schema, or candle-resolution semantics changed. A targeted
read-only range check on the five most recently erroring symbols found 13–92
unresolved 1m gaps overlapping the last eight hours, none longer than 500
candles; this does not prove which gaps were candidates in the failed
transactions, so no speculative resolver cutoff was applied.

Targeted validation:

```text
npm.cmd test -- tests/market-data-ingestion.test.mjs tests/market-ingestion-repository.test.mjs tests/postgres-read.test.mjs
```

Result: **54 passed, 0 failed**. This verifies safe operation/code persistence
and error propagation locally; it does not demonstrate lower production
latency or fewer errors.

## Local changes and tests

- The runtime scheduler's 15m ingestion cadence is every UTC quarter-hour
  (`:00`, `:15`, `:30`, `:45`), rather than only `:00` and `:30`.
- A delayed Inventory Scalper candle target now uses a fresh market mark only
  when it still meets the persisted target. Otherwise it records
  `FRESH_MARK_BELOW_TARGET` and skips the fill. Delayed hard-stop execution is
  unchanged.
- The risk-management documentation now describes this delayed-target rule.

Focused validation command:

```text
npm.cmd test -- tests/paper-trading-service.test.mjs tests/position-exit-policy.test.mjs tests/runtime-scheduler.test.mjs tests/market-data-ingestion.test.mjs tests/ai-analysis.test.mjs
```

Result: **135 passed, 0 failed**. This does not certify the full repository or
production runtime.

## Rollout and unresolved evidence

No production writes, migrations, settings changes, commit, push, or deployment
were performed. The latest
production analysis hash was `3e04b894...`; the local strategy-source
fingerprint was `80cae03a...` before this follow-up and is now
`00641e50...`. These are source fingerprints, not Git commit IDs. Their
mismatch means this sample does not prove that the local tree and the active
Pi source files are identical; it also cannot identify the active Git commit.

The local delayed-exit fix and scheduler correction are therefore not claimed
as active in production. The supplied journal identifies the operation,
stage, timeout duration, and pool-acquisition time for the sampled errors. It
does not provide SQLSTATE, PostgreSQL wait-event history, statement timing, or
historical storage/thermal measurements; those remain necessary to identify
the precise server-side bottleneck. The new event reason becomes available
only after operator-managed runtime rollout and a later successful event
write. Physical cooling/storage checks and several consecutive clean runtime
cycles remain necessary before classifying the incident as resolved.

No absolute guarantee that the system contains no bugs is possible from a
finite test run and sampled production data. Continue production monitoring
after operator-managed rollout and verify multiple complete cycles, fresh
candle coverage, exit outcomes, and the correlated journal errors.
