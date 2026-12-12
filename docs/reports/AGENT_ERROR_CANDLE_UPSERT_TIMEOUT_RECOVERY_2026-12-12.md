# Agent Error: Candle UPSERT Timeout Recovery

**Review date:** 2026-12-12
**Mode:** Read-only Pi/PostgreSQL investigation; local code and test changes only
**Scope:** The `market-ingestion` failure observed at 12:29 CET

## Finding

The reported Agent error was a client-side timeout while writing 1m candles,
not an AI-analysis failure. The Pi journal records:

- Runtime commit `5582760`, process PID `54170`.
- At 12:29:32 CET, `upsert_candles` timed out during the SQL operation after
  15,003 ms; pool acquisition took 1 ms.
- The affected operation belonged to 1m market batch 30/32 and contained five
  symbols: `BLUR-EUR`, `KMNO-EUR`, `RARE-EUR`, `SUPER-EUR`, and `WIF-EUR`.
  The fetched candle timestamps spanned 2026-12-05 through 2026-12-12.
- The runtime logged `runtime_cycle_failed` for `market-ingestion` at
  12:29:38 CET.
- At 12:29:35 CET, dashboard/monitoring reads separately failed to acquire a
  connection from the API pool within 3 seconds, producing 503 responses.

The ingestion worker and API use separate PostgreSQL pools. Therefore the
API acquisition failures are a concurrent availability symptom, not the
reason the ingestion worker's UPSERT timed out. The timed-out worker query
had already acquired its connection in 1 ms.

Adjacent batches confirm intermittent database-operation latency: candle
upsert operations for batches 26–29 took 4.318, 6.022, 4.683, and 5.052
seconds. Batch 31 waited 14.750 seconds in the application's serialized
database-operation queue, then completed its upsert in 4.745 seconds. The
current code writes candle rows in chunks of 100; the failing diagnostic
does not identify the inner chunk index.

## Resource evidence and limits

At 12:35 CET, six minutes after the failure, the Pi reported a temperature of
61.2°C and `vcgencmd get_throttled=0x80008`. Raspberry Pi documents bit 3 as
the active soft-temperature limit and bit 19 as a historical occurrence.
This confirms thermal limiting at the sample time and makes it a plausible
contributor to the slow database operation, but does not prove that the limit
was active at the exact failure time.

The candle table had no user-defined triggers, occupied 334 MB including
indexes, and showed about 2,176 estimated dead tuples at the later sample.
`pg_stat_activity` showed no lock waiters at 11:35 UTC; this later snapshot
cannot rule out a lock or I/O wait at 11:29 UTC. PostgreSQL has
`log_min_duration_statement=-1`, `track_io_timing=off`, and no
`pg_stat_statements` extension, so the exact server-side reason for the
15-second UPSERT duration cannot be recovered from the available evidence.

## Local recovery

`MarketIngestionRepository.upsertCandles` now handles only a recognized
PostgreSQL client query timeout by retrying that failed candle batch once as
two half-size writes. Candle upserts are idempotent on
`(symbol, interval, timestamp)` and update stored values only when OHLCV
differs, so a timeout with an ambiguous commit can be safely retried. Other
errors are propagated unchanged, and a timeout in either smaller retry still
fails ingestion rather than being hidden. A bounded
`market_candle_upsert_timeout_split` warning records the recovery attempt.

The regression test simulates a timeout on a 100-row write and verifies the
two 50-row retries complete without losing rows. The focused command
`npm.cmd test -- raspberry-pi/tests/market-ingestion-repository.test.mjs raspberry-pi/tests/market-data-ingestion.test.mjs raspberry-pi/tests/runtime-cycle.test.mjs`
passed **61/61**.

## Rollout and remaining verification

The local recovery has not been committed or deployed. At the time of the
read-only check, the Pi was running `5582760`; no production writes,
migrations, configuration changes, hardware changes, or restart were
performed. Operator-managed rollout and subsequent clean runtime cycles are
required to verify that the timeout no longer becomes an Agent error.

The Pi was at its soft-temperature limit in the 12:35 sample. Physical
cooling/airflow should be corrected and the temperature/throttle state
verified clear. Even after rollout and cooling, the exact 12:29 database
wait cause remains unproven without server-side statement/wait diagnostics;
no claim of 100% production resolution is made.
