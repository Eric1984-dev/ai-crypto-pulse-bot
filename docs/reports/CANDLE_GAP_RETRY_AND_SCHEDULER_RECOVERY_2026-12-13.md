# Candle Gap Retry and Scheduler Recovery Investigation

**Review date:** 2026-12-13  
**Mode:** Read-only production database investigation; local code and test changes  
**Scope:** Repeated ingestion/analysis errors and no BUY trades in the sampled 24-hour window

## Finding

The strongest actionable cause found was a candle-recovery feedback loop, with
a separate scheduler catch-up defect contributing to stale higher-timeframe
data:

- In the read-only sample around 08:15 UTC, 497 unresolved 1m gaps were marked
  `CANDLE_OMITTED` but still carried `PROVIDER_TIMEOUT`; their aggregate retry
  count was 98,987.
- A successful omission observation could leave the prior provider failure
  cause on the gap row. The retry selection accepted gaps with that stale cause
  and could return an old gap before the latest stored candle checkpoint. The
  ingestion path then started its retry fetch from that historical gap rather
  than prioritizing the current checkpoint, spending work on repeated old
  ranges while current data aged.
- The scheduler did not initialize a catch-up set for all candle intervals.
  When a five-minute cycle crossed a higher-timeframe UTC slot, that interval
  could wait until its next due slot; failed or unavailable intervals also
  needed explicit retry queuing.

The sample also contained independent database errors: across 120 completed
analysis runs, 8 had `POSTGRES_READ_FAILED` and 2 had
`AI_DECISION_WRITE_FAILED`; 64 candle-storage errors were recorded. The gap
retry loop is not sufficient evidence to attribute every database error to one
cause. The detailed SQL or Pi journal diagnostics needed to identify each
failure were not available from the database sample.

## Why BUYs were absent

The sampled 24-hour period contained no BUY decisions. Latest stored 1h data
was only current through 05:00 UTC on 2026-12-13 and daily data through
2026-12-09 00:00 UTC, so the strategy did not have consistently current
higher-timeframe inputs.

A limited screen of 18,876 stored Mean Reversion evaluations found 261 with
RSI below 30, 1,425 with volume above average, and 1,426 with reversal
confirmation. None met all three conditions together, even when snapshot
freshness was disregarded. This supports that the recorded setups did not
qualify, but it does not prove what the strategy would have decided with fresh
candles.

No full backtest was run. Phase 16's historical replay engine is not available,
the sampled higher-timeframe history was stale/incomplete, and the screen did
not replay entry timing, exits, fees, slippage, or spreads. Reporting a
hypothetical BUY count or profit result from that screen would be misleading.

## Local correction

- Retry lookup now accepts actual provider failures or unresolved gaps that
  still have a failure cause, and bounds each market's eligible history to 500
  interval candles from its latest stored checkpoint.
- A successful gap observation writes its current cause, including `NULL`,
  clearing a stale failure cause and preventing a successful omission from
  being treated as an active provider failure.
- The scheduler queues all candle intervals for the next cycle after startup,
  coalesces missed UTC interval slots, and queues intervals again after failed,
  skipped, or unavailable ingestion results.

The changes do not modify trading thresholds, risk controls, the database
schema, or live-trading behavior. They add no API route or scheduler process.

## Validation

Command:

```text
npm.cmd test --prefix raspberry-pi -- tests/market-ingestion-repository.test.mjs tests/market-data-ingestion.test.mjs tests/runtime-scheduler.test.mjs tests/runtime-cycle.test.mjs
```

Result: **73 passed, 0 failed**. Regressions cover stale-cause clearing,
checkpoint-bounded retry selection, passing latest checkpoints into ingestion,
startup/missed-slot catch-up, and retry after failed cycles.

## Rollout and limits

No production database writes, migrations, runtime restart, or deployment were
performed. The correction is local and the Pi's post-rollout behavior is
unverified. Production database errors beyond the stale-gap retry behavior
remain under investigation; a clean local test run cannot establish that no
new production errors will occur.

After operator-managed rollout, verify journal events and database freshness
for several complete cycles, especially the latest 1m/1h/daily candle
checkpoints, ingestion error counts, and analysis outcomes. Preserve the
operator-managed deployment process and do not claim the issue is resolved in
production until those checks pass.
