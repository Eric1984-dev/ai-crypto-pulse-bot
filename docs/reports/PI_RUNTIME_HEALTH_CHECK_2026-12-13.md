# Raspberry Pi Runtime Health Check — 2026-12-13

## Executive summary

The new runtime is running, but the system is not yet healthy enough to call
the rollout stable. The Pi service is active on commit `2fb089b`, and the
latest sampled analysis completed. However, the preceding six hours contained
nine failed analysis runs, the Pi is currently reporting a soft-temperature
throttle flag, and recent candle coverage is stale for many enabled markets.

The push notification received most recently is explained: the
`ai_decision_batch` PostgreSQL write exceeded its client-side query timeout.
The next runtime cycle recovered. The absence of a new BUY trade is not an
executor rejection: all 42,120 decisions in the six-hour sample were HOLD or
WAIT, with no BUY or SELL signal.

All production checks were read-only. No schema, data, runtime configuration,
or deployment was changed.

## Runtime and analysis

At approximately 15:21 CET:

- `cryptopulse-runtime.service` was `active/running`, with `NRestarts=0`.
- The service started at 11:42:26 CET. Its working directory is
  `/home/eric/ai-crypto-pulse-bot/raspberry-pi`.
- The Pi checkout was clean at commit `2fb089b`, matching the local checkout.
- Database status was `ACTIVE`, with the last successful cycle recorded at
  15:15 CET.
- The latest analysis completed at 15:19:01 CET: 156/156 markets analyzed and
  780/780 decisions stored across the five active strategy versions, including
  `3.2.0-inventory-scalper`.
- In the preceding six hours, 54 analysis runs completed and 9 failed:
  4 `POSTGRES_READ_FAILED`, 2 `AI_DECISION_WRITE_FAILED`, and 3
  `RUNTIME_CYCLE_FAILED`.

The runtime is recovering after failures, but these counts and the journal
below show recurring rather than isolated transient errors.

## Push notification and root-cause evidence

The latest matching notification was sent at 14:52:57 CET. The journal
identifies:

- Stage: `ai-analysis`
- Failure code: `AI_DECISION_WRITE_FAILED`
- Operation: `ai_decision_batch`
- PostgreSQL client query duration: 24,380 ms
- Pool acquisition: 0 ms
- Classification: `POSTGRES_QUERY_TIMEOUT`

The next scheduled cycle completed successfully at 14:55 CET. This explains
why a later status read showed `ACTIVE` and no error message.

The six-hour journal also contains timeouts in candle upserts, gap resolution,
snapshot upserts, and AI candle reads. These occurred during SQL execution or
transaction commit while pool acquisition was 0–1 ms. The evidence therefore
points to slow database operations rather than connection-pool acquisition,
but does not prove whether the underlying server delay is CPU, storage/WAL,
or lock contention.

At the live database sample, `statement_timeout=0`, `lock_timeout=0`,
`log_min_duration_statement=-1`, and `track_io_timing=off`; the
`pg_stat_statements` extension is absent. The server does not currently retain
the telemetry needed to attribute historical waits more precisely.

At the Pi sample, temperature was 60.1°C and `vcgencmd get_throttled` returned
`0x80008`, indicating the soft-temperature throttle flag was active. Root
filesystem usage was 43% (16 GB available), and available memory was about
405 MiB with 186 MiB swap in use. Thermal throttling is directly observed and
is a plausible contributor to the latency, not proof of its cause.

## Ingestion and data freshness

The latest completed ingestion cycle reported completion. Recent
`market_candle_observation_summary` events reported all 156 markets requested,
with no request-level missing or failed markets. Nevertheless, the latest
stored closed-candle coverage sample was:

| Interval | Fresh | Stale | Enabled markets |
|---|---:|---:|---:|
| 1m | 45 | 111 | 156 |
| 5m | 109 | 47 | 156 |
| 15m | 135 | 21 | 156 |
| 1h | 155 | 1 | 156 |
| 4h | 156 | 0 | 156 |
| 1d | 156 | 0 | 156 |

Freshness thresholds are 5m, 15m, 45m, 3h, 12h, and 36h respectively, measured
from candle close (stored timestamps identify candle starts). Thus, a cycle
can report successful API ingestion while a material subset of short-interval
series remains too old for strategy eligibility.

All 156 enabled market snapshots were within the 15-second freshness limit
immediately after the 15:18 analysis refresh. This is a point-in-time
observation, not a guarantee of freshness between cycles.

## AI decisions and paper trades

For the six hours ending around 15:21 CET, the database contains 42,120
decisions:

- BUY: 0
- SELL: 0
- HOLD: 14,750
- WAIT: 27,370

The most frequent recorded reasons include Inventory Scalper
`INVENTORY_SCALPER_SPREAD_TOO_WIDE` (7,216), Mean Reversion
`MEANREV_LOW_24H_TURNOVER` (6,985), XSMOM `XSMOM_REBALANCE_NOT_DUE` (4,386),
Donchian `BTC_ETH_REGIME_OFF` (4,386), and EMA `EMA_ENTRY_NOT_CONFIRMED`
(4,360). Stale 1h candles also blocked 389 decisions per each of EMA,
Donchian, and XSMOM in the sample.

Since the service process started at 11:42 CET, version
`3.2.0-inventory-scalper` produced 5,616 decisions: 5,535 WAIT and 81 HOLD,
with no BUY or SELL. The paper-trading stage completed on successful cycles,
but there was no directional signal to pass to the trade executor. The
execution audit has no rows since 11 December, consistent with the absence of
recent BUY/SELL decisions; this sample does not indicate that a trade was
rejected by the executor.

The last BUY trade was on 11 December at 19:11 CET. The most recent trade was
a SELL of LISTA-EUR on 13 December at 12:29 CET, realizing €3.71. There are
currently no open positions. The emergency-state table has no override row;
the repository defaults that state to `NORMAL`.

No trade should be forced by weakening strategy or risk controls merely to
produce activity. The current absence of entries follows from the persisted
signals and filters; the stale short-interval coverage and repeated database
errors still need attention.

## Why the dashboard did not retain the error

The `/api/v1/agent-status` endpoint returns only the current status value.
Its repository query does not select `error_message`, and the dashboard polls
this value every 15 seconds without loading runtime incident history. A
successful cycle clears the error status and message. The latest failure was
therefore visible only during the short interval before recovery; after the
14:55 CET cycle, the dashboard had no persisted error detail to display.

This explains why the error was absent after recovery. The available evidence
cannot establish whether the dashboard polled successfully during the brief
ERROR window, so it cannot explain a missed display during that exact window.

## Conclusion and follow-up

The runtime is active and the latest analysis succeeded, but recurring
PostgreSQL timeouts, current thermal throttling, and stale 1m/5m/15m coverage
mean the system should be classified as **recovering, not healthy/stable**.
There have been no new BUY signals since the deployed process started, so
there is no evidence of an executor-side trade rejection.

Recommended operator follow-up:

1. Check and remediate Pi cooling; repeat the read-only temperature and
   throttling sample after remediation.
2. Continue observing several cycles for PostgreSQL timeouts and candle
   freshness, especially 1m/5m/15m. Do not reset candle history or raise query
   timeouts without further evidence.
3. Keep paper trading and the existing risk gates unchanged while collecting
   strategy evidence. Do not treat a target trade count as a reason to force
   entries.
4. Consider a separate dashboard improvement that preserves and surfaces
   recent runtime incidents after status recovers. No schema or API change was
   made as part of this health check.

## Verification boundaries

The PostgreSQL checks used the operator-opened tunnel and read-only queries.
Pi journal, service state, checkout revision, and hardware metrics were read
without changing the service. No tests were run because this was a
documentation/operations investigation and no code changed. These samples do
not prove long-term recovery, profitability, or the precise PostgreSQL-side
wait cause.

## Follow-up verification — 2026-12-13 15:44 CET

All follow-up PostgreSQL queries were read-only. The Pi service remained
`active`. Since its 11:42:26 CET process start, the journal contained 40
completed runtime cycles and 5 failed cycles: 3 during `market-snapshot-refresh`,
1 during `ai-analysis` with `POSTGRES_READ_FAILED`, and 1 during `ai-analysis`
with `AI_DECISION_WRITE_FAILED`. Later cycles recovered, but database failures
have not been eliminated.

### Current trade and decision evidence

In the rolling 36-hour window, persisted AI decisions totaled 155,220:

| Decision | Count |
|---|---:|
| BUY | 0 |
| SELL | 0 |
| HOLD | 22,803 |
| WAIT | 132,417 |

The most frequent recorded reasons were Inventory Scalper
`INVENTORY_SCALPER_SPREAD_TOO_WIDE` (26,402), Mean Reversion
`STALE_MARKET_DATA` (19,656), stale 1h candles for each of EMA, Donchian, and
XSMOM (15,373 each), Mean Reversion `MEANREV_LOW_24H_TURNOVER` (9,556),
XSMOM `XSMOM_REBALANCE_NOT_DUE` (7,010), and Donchian `BTC_ETH_REGIME_OFF`
(7,010). These rows show why the executor had no BUY signal to execute; they
do not show rejected buys.

The paper trade ledger has 0 BUY and 3 SELL trades in the rolling 36-hour
window, with +€8.09 summed realized P&L on SELL rows. In 48 hours it has 4 BUY
and 6 SELL trades, with +€6.15 summed realized P&L on SELL rows. These are
ledger totals, not a forward-performance or strategy-edge conclusion.

At the same sample, all 156 enabled markets had snapshots captured within 30
minutes. The current bid/ask spread distribution had a 0.1715% median; 21
markets were at or below the Inventory Scalper's 0.05% spread limit, 43 at or
below 0.10%, and 92 at or below 0.20%. The strategy threshold was not changed.
Latest closed-candle ages, evaluated using the documented freshness bounds,
were stale for 112/156 1m, 43/156 5m, 21/156 15m, and 1/156 1h markets; 4h
and 1d data were fresh for all 156 enabled markets. Candle timestamps and
snapshot freshness are distinct: a current ticker does not repair a missing
or old candle series.

### Pi load and local code changes

At 15:43:56 CET, the Pi reported 58.0°C, `get_throttled=0x80000`, and 43% root
filesystem use (16 GB available). This value represents a historical throttle
flag only; it does not show active soft-temperature throttling at this sample.
The PostgreSQL data directory is on `/dev/mmcblk0p2`, but available telemetry
cannot attribute prior query-timeout execution delay to storage/WAL rather
than CPU or locks.

The local, un-deployed changes reduce snapshot database insert batches from 5
to 50 rows (156 markets require 4 writes rather than 32 per full refresh) and
AI-decision writes from 50 to 250 rows (780 decisions require 4 decision
inserts and 4 run-link inserts rather than 16 of each). These are load
reductions, not proof that they eliminate PostgreSQL timeouts.

The local runtime now retains a bounded, sanitized `runtime.lastFailure`
(stage, code, timestamp) in memory after a successful recovery; the existing
monitoring response and dashboard display it. This addresses the lost
post-recovery error visibility without a schema migration, but the history is
lost when the runtime process restarts. Both Pi and static-dashboard changes
are local only and require operator-managed Pi/Vercel rollout.

Focused validation after correcting test fixtures:

- Pi ingestion, repository, AI-write batching, runtime, and operational-health
  tests: 81 passed, 0 failed.
- Dashboard tests: 29 passed, 0 failed.
- `git diff --check`: passed.

The strategy and risk thresholds remain unchanged. No production rows, schema,
runtime configuration, or deployment were changed. The evidence explains the
current no-entry interval as zero directional AI decisions caused by strategy
filters and data eligibility, but it does not establish a single
PostgreSQL-side cause for every earlier timeout or guarantee future recovery.

## Confidence threshold and signal-drop analysis — 2026-12-13 15:50 CET

The production decision history in the rolling seven-day window contains 88
BUY decisions. Every one has confidence 100; there are zero BUY decisions in
the 67-69 band. The current v3 decision engine assigns confidence 100 to every
directional BUY/SELL as a rule-match value. The 70 confidence gate is applied
later by the paper executor, not by signal generation.

Git history establishes two distinct changes on 11 December:

- `a3272af` at 20:06 CET tightened Mean Reversion: the market snapshot
  freshness limit changed from 60 to 15 seconds, and a BUY additionally
  required rising RSI and a completed 15m close above the previous candle's
  high. The previous rule required RSI below 30 and above-average volume.
- `a7a2527` at 22:34 CET added the paper executor's 70 confidence gate. The
  parent JavaScript implementation had no such gate; 67 was a separate,
  historical SQL/Supabase experiment.

All 40 BUY decisions on 11 December were recorded before 20:06 CET;
the last was at 18:21 CET. There were zero BUY decisions on 12 and 13
December. Therefore, the 70 gate was introduced after signal generation had
already stopped, and the 40 preceding BUY decisions all had confidence 100.
This rules out 67-to-70 as the cause of the observed no-signal period.

The Mean Reversion hardening is a plausible contributor to the later drop,
but not a proven sole cause: the DB rows do not record the exact runtime
revision that generated each decision, and market/data conditions also
changed. On 11 December, the leading blocks were stale 1h candles (12,143
decisions each for EMA, Donchian, and XSMOM), Mean Reversion low turnover
(13,710), and Inventory Scalper spread (17,067). On 12 December, the leading
blocks were stale 1h candles (11,574 each for EMA, Donchian, and XSMOM),
Mean Reversion stale snapshots (13,884), and Inventory Scalper spread
(13,797). On 13 December, stale 1h candles and low turnover remained common,
Mean Reversion had 8,040 low-turnover and 6,864 stale-snapshot decisions, and
the scalper had 14,056 spread blocks. The production database contains five
decision versions, including Inventory Scalper, rather than only four.

The earlier higher-frequency paper period was not uniformly higher quality:
the 11 December ledger had 9 BUY trades and 7 SELL rows totaling -€18.45,
and 10 December had 9 BUY trades and 12 SELL rows totaling -€43.10. These are
daily aggregate realized ledger values, not proof about future performance;
they do show why restoring the old entry behavior solely to create activity
would be unsafe. Current 48-hour P&L can differ as the rolling window moves.

No confidence or strategy threshold was changed in this follow-up. A valid
frequency experiment should isolate one rule and be evaluated on chronological
paper data with costs and an untouched period, rather than equating a higher
trade count with better trades.

## Paper-only Mean Reversion replay — 2026-12-13

This follow-up used read-only production decisions, trades, and candle rows.
It did not change trading rules, production data, schema, runtime
configuration, or deployment.

### Replay method and limits

The sample contains 39 `3.1.0-meanrev-15m` BUY decisions recorded before the
20:06 CET Mean Reversion hardening on 11 December. For each decision, the
replay selected up to 150 closed 15m candles, retained only the latest
contiguous segment, and reconstructed Wilder RSI(14) with the seed and
smoothing used by `paper-strategy-engine.mjs`. It tested candle-close cutoffs
at both the saved market-snapshot time and decision persistence time; the
reported aggregate classifications were unchanged.

The exact strategy-evaluation timestamp is not stored on each decision, so
these recorded timestamps are proxies, not a byte-for-byte reconstruction of
the runtime inputs. More importantly, reconstructed RSI matched the stored
`rsi14` within 0.05 points for only 20 of the 39 decisions. The other 19
cannot support a reliable counterfactual classification; later candle
correction or unavailable timing detail may explain the mismatch.

### Findings

- The replay found 3/39 rows satisfying the reconstructed rising-RSI and
  close-above-previous-high checks; 2/39 also retained reconstructed RSI below
  30. Restricting to the 20 RSI-aligned rows, only 2 passed both the old
  oversold condition and the new reversal confirmation.
- Eight of the 39 signals correspond to actual BUY entries. Seven were
  classified as failing the reconstructed reversal checks and one as passing.
  Their linked SELL-ledger `realized_pnl` sums to -€15.02; the seven classified
  as blocked sum to -€17.28 and the one classified as passing sums to +€2.26.
  These subgroup comparisons are provisional because of the RSI mismatch.
  Across the eight BUY rows, recorded entry fees total €5.39 and slippage
  totals €3.59.
- Within the 20 RSI-aligned rows, three correspond to executed entries: one
  passes and two fail the reconstructed reversal checks. Their linked SELL
  `realized_pnl` sums are +€2.26 and -€10.40 respectively. This is a very
  small, selected sample, not evidence that the rule improves performance.
- The 39 pre-hardening snapshots were reported as 0–15 seconds old at analysis
  run start. That does not establish their exact age at strategy evaluation,
  so the stricter 15-second gate cannot be identified as the cause of those
  historical signals being absent later.
- Two post-hardening `MEANREV_ENTRY_NOT_CONFIRMED` rows on 13 December are
  repeats of one BTC-EUR 15m setup, not two independent opportunities. Both
  snapshots were fresh at decision persistence (0.302s and 0.529s old);
  recorded RSI fell from 32.2574 to 28.8028 and the close did not reclaim the
  previous high of €44,611. Over the subsequent 1m-candle windows, gross
  price excursions were -0.337%/+0.888% and -0.319%/+0.907%, with the
  four-hour closes +0.468% and +0.579% from the recorded decision prices.
  These are market-price excursions only: no hypothetical fills, fees,
  slippage, or strategy exits were simulated. They show that a filtered
  setup later recovered, not that it would have produced a profitable trade.

### Conclusion

The 70 confidence gate remains ruled out as the cause of the signal drop: it
applies after signal generation, and the historical BUY decisions had
confidence 100. The reversal confirmation did block at least one distinct
recent BTC-EUR setup that subsequently recovered, while the executed
pre-hardening sample was loss-making in its SELL ledger. Because 19/39
historical RSI reconstructions do not align and the post-hardening price
sample is only one repeated setup, the replay cannot establish whether the
hardening improved or reduced risk-adjusted performance. Do not loosen the
rule based on trade-count pressure or this limited replay; collect more
forward-paper observations or perform a validated chronological replay first.

No tests were run for this documentation-only follow-up. No strategy or risk
threshold was changed, and no deployment was performed.
