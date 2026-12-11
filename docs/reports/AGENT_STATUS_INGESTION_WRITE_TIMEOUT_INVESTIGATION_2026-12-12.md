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
