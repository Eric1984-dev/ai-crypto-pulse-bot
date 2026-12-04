# Exit latency investigation — 2026-12-04

## Conclusion

Keep the full Raspberry Pi runtime at its existing five-minute cadence. The
recent exit demonstrates a real late-processing cost, but production data does
not show that changing the entire runtime to one minute is safe or sufficient.
The 156-market ingestion workload, stale/omitted 1m candles, and lack of
verified Pi/provider headroom make a full-cycle increase in frequency premature.

The local changes are limited to:

- recording the exact 1m candle timestamp that crossed an automatic stop in
  `trigger_candle_at`;
- logging one structured 1m candle-observation summary per ingestion pass,
  including candle-close-to-local-observation ages and up to five oldest
  samples.

The operator subsequently reported that these Pi runtime changes were deployed
on 2026-12-04. The active build and post-rollout logs have not been independently
verified. No migration, production database write, or scheduler-cadence change
was performed by this workspace.

## Production evidence

Read-only PostgreSQL observations and repository code showed:

- Across 35 recent analysis cycles, the mean interval was 299.2 seconds, median
  301.7 seconds, minimum 237.8 seconds, and maximum 365.4 seconds.
- Analysis averaged 13.8 seconds (p95 15.1 seconds; maximum 19.7 seconds) for
  156 markets and 468 decisions. Analysis began 113–183 seconds after the
  decision-market snapshot. This is an upstream-latency proxy; full stage
  timings are not persisted, so it is not an isolated ingestion duration.
- In the queried market-data snapshot, 91/156 latest 1m candles were older
  than five minutes and 48/156 older than ten minutes. Median candle age was
  298.5 seconds, p95 3,973.5 seconds, and maximum 7,798.5 seconds.
- The preceding 30 minutes contained 409 unresolved 1m gaps across 112
  markets and 55 unresolved 5m gaps across 55 markets. A gap does not prove a
  provider outage; sparse trading or omitted candles may also explain it.
- The latest XSMOM sell was triggered by a 09:06 UTC 1m candle whose low crossed
  the 3.070219525299 stop. The 09:07 evaluation had processed only through
  09:04 and reported `GAPPED_1M_CANDLES`; the 09:12 evaluation processed the
  trigger and used the fresh 09:10 market mark of 3.0564. Its modeled exit was
  3.0533436, producing -€0.4050 (-0.2012%). An exit at the policy stop would
  have modeled about +€0.5031, a difference of roughly €0.908.
- The previous ALGO automatic exit modeled +€0.5033 (+0.25%). Neither sell was
  a 5% hard-stop exit; both were XSMOM `ATR_TRAILING_EXIT`s. The delayed-mark
  behavior explains how the NEAR exit could realize below its profit-protection
  stop.

The exit-evaluation table stored `evaluated_at` and the candle time inside
`exit_assessment.lastExitCheckedAt`, but `trigger_candle_at` was null for both
sells. The historical candle rows have no ingestion/first-observed timestamp,
so the exact time each candle first became available cannot be reconstructed.
The PostgreSQL clock also differed slightly from the operator's workstation
time; sub-minute comparisons should be treated cautiously.

## Is a one-minute full runtime advisable?

No, not with the current cycle design. The ingestion service makes a separate
1m candle request for each enabled market, currently up to four requests at a
time. At 156 markets, the one-minute full cycle would increase this workload
from about 31 to 156 1m candle requests per minute and would also run AI analysis
and paper execution five times as often. The observed 113–183 second
snapshot-to-analysis delay suggests the full cycle is not completing within a
one-minute budget. The scheduler avoids overlap and skips missed slots, so a
configured one-minute cadence would not guarantee one completed cycle per
minute.

Faster polling also cannot manufacture a candle where Bitvavo has not returned
one. A lightweight exit-only cadence could be evaluated later, but it would
need to refresh data only for open-position markets, preserve single-owner and
idempotent execution, and be validated against Pi resource usage and provider
limits.

## Measurement added

The new `market_candle_observation_summary` journal event reports 1m candle age
at local response observation time, as p50/p95/maximum and up to five oldest
market samples. `ageSinceCloseMs` is:

```text
local response observation time - (candle start timestamp + 1 minute)
```

It measures when this runtime observed a returned closed candle, not when the
exchange first published it. For a stop-triggered exit, processing delay can be
measured from the evaluation record as:

```text
evaluated_at - (trigger_candle_at + 1 minute)
```

These two timestamps will let future operators separate stale candle
observation from delayed exit evaluation without adding a database migration.
Historical first-availability timing remains unknown.

## Validation and rollout

Focused tests cover the stop-trigger timestamp persisted to an exit evaluation
and the 1m ingestion observation summary. The configured targeted test command
passed all 73 tests; `git diff --check` passed and the editor problem check found
no errors in the changed code. The full runtime remains unchanged. Since the
operator reports deployment, the next validation is to fingerprint the running
build and inspect structured journal events and exit-evaluation records for
several days before reconsidering cadence.
