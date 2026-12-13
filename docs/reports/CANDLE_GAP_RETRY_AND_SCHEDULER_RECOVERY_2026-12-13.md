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

## Follow-up production sample and regression correction

A second read-only sample at 08:41 UTC found 119 completed analysis runs in the
preceding 24 hours, with 8 `POSTGRES_READ_FAILED` runs and 2
`AI_DECISION_WRITE_FAILED` runs. The latest failed analysis run was at 08:02
UTC. The tables expose generic failure codes, not the exact repository
operation or SQLSTATE, so they cannot establish the cause of each read/write
failure. The runtime status was not sufficient to establish that no failures
had occurred.

The same sample showed that TAIKO-EUR had a 1m checkpoint through 08:39 UTC
while a Dec 3 `PROVIDER_TIMEOUT` gap had last been retried at 08:29 UTC. IRYS-EUR
and LIGHTER-EUR showed the same old-gap/current-checkpoint pattern. This is
inconsistent with the local 500-candle retry bound when a current checkpoint
is available, but the database does not expose the Pi's running commit; this is
strong evidence that the local retry change is not active, not a direct build
fingerprint.

Reviewing the SQL predicate exposed a second bug in the local fix: the
hourly-write throttle could still prevent a successful observation with a
`NULL` cause from clearing the prior failure within one hour. The predicate
now permits any actual cause change (including to `NULL`) while retaining the
hourly throttle for unchanged causes. The regression test reproduces recovery
five minutes after the failure.

## Why BUYs were absent

The latest completed sampled analysis run (08:18 UTC) stored 780 decisions
across 156 markets and produced no BUY. At 08:41 UTC all 156 enabled markets
had stale 1h, 4h, and 1d candles; 133/156 had stale 15m candles, 90/156 stale
1m candles, and 57/156 stale 5m candles. The newest daily candle was from
Dec 9, while the newest 1h candle was from 05:00 UTC. EMA, Donchian, and XSMOM
were blocked on stale 1h candles in that run; Mean Reversion decisions were
blocked by stale market data. The Mean Reversion snapshots were 19 seconds old
against the unchanged 15-second gate. XSMOM's persistent daily rebalance was
not yet due after its prior rebalance at 21:23 UTC.

The local snapshot follow-up moves the final snapshot refresh until after
candle inputs are loaded and immediately before signal evaluation. It does not
relax freshness or strategy gates; the stale candle data remains an independent
blocker. Inventory Scalper also had spread, turnover, and BTC-regime filters
block its markets. Removing documented strategy gates would not repair missing
or stale source data.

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
  being treated as an active provider failure. A follow-up correction ensures
  this change is not blocked by the hourly throttle.
- The scheduler queues all candle intervals for the next cycle after startup,
  coalesces missed UTC interval slots, and queues intervals again after failed,
  skipped, or unavailable ingestion results.
- AI analysis refreshes market snapshots after loading its candle inputs and
  immediately before strategy evaluation. A failed final refresh prevents
  analysis and downstream paper execution; the Mean Reversion 15-second
  freshness threshold is unchanged.

The changes do not modify trading thresholds, risk controls, the database
schema, or live-trading behavior. They add no API route or scheduler process.

## Validation

Command:

```text
npm.cmd test --prefix raspberry-pi -- tests/market-ingestion-repository.test.mjs tests/market-data-ingestion.test.mjs tests/runtime-scheduler.test.mjs tests/runtime-cycle.test.mjs
```

Result for the original retry/scheduler test set: **73 passed, 0 failed**.
The follow-up targeted test run:

```text
npm.cmd test --prefix raspberry-pi -- tests/ai-analysis.test.mjs tests/runtime-cycle.test.mjs tests/runtime-bootstrap.test.mjs tests/market-ingestion-repository.test.mjs tests/market-data-ingestion.test.mjs tests/runtime-scheduler.test.mjs
```

Result: **92 passed, 0 failed**. Regressions cover snapshot refresh order and
failure behavior, within-hour stale-cause clearing,
checkpoint-bounded retry selection, passing latest checkpoints into ingestion,
startup/missed-slot catch-up, and retry after failed cycles.

## Rollout and limits

No production database writes, migrations, runtime restart, or deployment were
performed. The correction is local and the Pi's post-rollout behavior is
unverified; the 08:41 sample still shows recurring generic read/write failure
codes and stale higher-timeframe inputs. Exact historical operation/SQLSTATE
attribution requires the Pi journal for the corresponding times. No full
backtest was run: the required fresh inputs and historical replay are
unavailable, and a stored-decision screen cannot establish counterfactual
BUYs, execution, or profitability.

After operator-managed rollout, verify journal events and database freshness
for several complete cycles, especially the latest 1m/1h/daily candle
checkpoints, ingestion error counts, and analysis outcomes. Preserve the
operator-managed deployment process and do not claim the issue is resolved in
production until those checks pass.
