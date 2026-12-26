# Scheduling and Runtime Ownership

## Current owner

The Raspberry Pi Node.js runtime is the sole owner of scheduled market ingestion, AI analysis, portfolio updates, paper trading, and strategy evaluation. A single internal scheduler coordinates the ordered cycle and prevents overlapping executions. `cryptopulse-runtime.service` starts the process at boot and restarts it after process failure; systemd does not run a separate timer.

The operator reports the runtime and scheduler are operational. This repository does not independently inspect the live Pi scheduler or any external scheduling provider.

The full runtime remains on its five-minute cadence. Each cycle includes market
ingestion, AI analysis, and paper trading; shortening it to one minute would run
all three stages about five times as often. Within a cycle, due candle ingestion
does not write market snapshots; after candle ingestion and any pending position
exit check, a snapshot-only refresh runs before AI analysis. AI analysis then
loads its candle inputs and refreshes the snapshots again immediately before
strategy evaluation. If this final refresh fails, analysis fails closed and
paper execution is skipped. Decisions on a snapshot older than 15 minutes are
recorded as `STALE_MARKET_DATA`; the stricter Mean Reversion (15 seconds) and
Inventory Scalper limits were removed with those strategies on 2026-12-14. The AI log records snapshot age (average, p95, maximum) and
stale-decision count; the cycle log records candle-ingestion and snapshot
refresh durations. This restores data eligibility, not profitability.

The scheduler requests 1m and 5m candles every five-minute cycle, 15m candles
at every UTC quarter-hour, 1h candles at the top of each hour, 4h candles every
four hours, and 1d candles at UTC midnight. Missed intervals are coalesced into
the next cycle rather than launching overlapping ingestion.

The historical 35-cycle timing sample showed a 299.2-second mean interval
(301.7-second median), while AI analysis averaged 13.8 seconds and started
113–183 seconds after the decision-market snapshot under the earlier ordering.
That snapshot-to-analysis delay is a proxy for upstream ingestion, not an
isolated ingestion-stage duration. A read-only Pi sample at 08:41 UTC on
2026-12-13 still found all 156 enabled markets stale on 1h, 4h, and 1d candles,
133/156 stale on 15m, and 90/156 stale on 1m; it also found 8 failed PostgreSQL
reads and 2 decision-write failures in the prior 24 hours. These results do not
verify that the local recovery changes are deployed. See the
[snapshot-order fix report](./reports/STALE_MARKET_DATA_SNAPSHOT_ORDER_FIX_2026-12-09.md)
and [candle recovery investigation](./reports/CANDLE_GAP_RETRY_AND_SCHEDULER_RECOVERY_2026-12-13.md).

The active strategies use closed 15m and 1h candles from this five-minute
ingestion cycle; Trend Pullback also reads the 1d trend. The 1m exit-only
monitor checks the per-strategy hard stops. The Inventory Scalper (5m candles)
and the daily XSMOM rebalance clock were removed on 2026-12-14; see the
[strategy research register](STRATEGY_RESEARCH_REGISTER.md).

The 156-market universe requires a separate 1m candle request per market. The
runtime keeps checkpoint reads and writes in batches of at most five markets,
and processes up to two batches concurrently (at most ten candle requests in
flight) to limit bursts into its serialized PostgreSQL write queue. Public Bitvavo requests are paced to at most 450 rate-limit points per
minute (180 until 2026-12-26; the pace, not Bitvavo, then decided how long a candle run took). Two guards
protect against Bitvavo's 15-minute IP block: below 300 remaining points (header
`bitvavo-ratelimit-remaining`) the client waits for the counter to reset, and after an HTTP 429 it sends nothing
for 15 minutes. All runtime stages share that state; single-market ticker and candlestick endpoints cost one point, while
the all-ticker request costs 25. Bitvavo documents a default unauthenticated
allowance of 1,000 points per minute. This leaves substantial headroom for
other requests sharing the Pi's public IP. It does not guarantee
that a full cycle will finish within five minutes: provider response time,
the serialized PostgreSQL operation queue, and market gaps still affect duration. The
runtime now logs each candle batch's duration and request-duration percentiles.
Request duration includes local rate-limit queueing and response parsing; compare
it with batch wall time to assess the remaining checkpoint/write work after
rollout.

Candle persistence, gap recording/retry/resolution, and their transaction
boundaries use a 15-second minimum client-side query timeout while preserving a
longer configured timeout. Repeated unchanged open-gap observations refresh
`last_detected_at` no more often than hourly to avoid rewriting the same ledger
rows every cycle. These safeguards do not increase the global database timeout
or guarantee that the hardware/storage path will complete within that bound.

The two-batch ceiling is active in Pi commit `897284c`; its effect on full-cycle
duration has not yet been measured. The query-timeout scope and gap-write
coalescing follow-up described above await operator rollout.

A one-minute full cycle would still raise the 1m candle-request rate from about
31 to 156 requests per minute, in addition to running analysis and paper
execution five times as often. In the sampled production snapshot, 91/156
latest 1m candles were already older than five minutes and 48/156 older than
ten minutes; 409 unresolved 1m gaps spanned 112 markets in the preceding 30
minutes. Sparse/omitted candles do not become available merely by polling
faster. Keep the full cycle at five minutes rather than risk overlapping work
or missed scheduler slots.

The runtime now emits one `market_candle_observation_summary` event per 1m
ingestion pass. Its `ageSinceCloseMs` percentiles measure local response
observation time minus the latest closed candle's close time; `oldestObserved`
includes up to five market samples and their observation timestamps. This is an
ingestion-lag proxy, not the exchange's first publication time. Exit evaluations
record the actual triggering 1m candle in `trigger_candle_at`; compare
`evaluated_at` with candle close time (candle start plus one minute) to measure
processing delay. Historical first-availability time cannot be recovered
because candle rows have no ingestion timestamp.

The runtime supports a dedicated one-minute open-position exit monitor. The
operator reports this update deployed on the Pi; the active runtime build and
post-rollout resource impact have not been independently verified. The full
runtime remains on its five-minute cadence.

At a monitor slot, the runtime reads only open system-portfolio symbols. With
no positions it makes no provider requests. For all open positions (safety ceiling 60) it
fetches a per-market current ticker and refreshes only closed 1m candles through
the existing checkpoint, validation, and gap-recording path. Bitvavo documents
the single-market 24-hour ticker request as rate-limit weight 1, compared with
25 points when requesting all tickers ([API documentation](https://docs.bitvavo.com/docs/rest-api/get-ticker-data-24-h/)).
The monitor then runs the existing paper exit policy in exit-only mode: it
does not load AI decisions or execute BUYs. If any current ticker is missing or
invalid, that monitor pass is skipped rather than allowing a delayed exit to
use a potentially stale snapshot.

The full cycle and monitor share the same scheduler and never perform paper
trading concurrently. If a one-minute monitor slot arrives during a full cycle,
the runtime records it as deferred and coalesces multiple due slots into one
pending check. It services that check at safe stage boundaries (since 2026-12-21 also between the waves of two candle batches inside the candle ingestion pass, so a stop or target no longer waits for the whole ingestion), after ingestion,
analysis, paper trading, and retention, while holding the runtime cycle open;
if a cycle fails before reaching a boundary, the pending check runs after that
cycle releases ownership. A cycle waits for any standalone monitor already in
progress. This avoids silently discarding every monitor slot during a long
cycle without replaying a burst of stale checks. The dashboard reports when a
check is waiting for the next safe point. The database paper-trading lock and
position-exit idempotency keys remain in force. When all nine position slots
are occupied, the monitor adds at most nine targeted ticker and nine 1m candle
requests for each due check; this is separate from the existing 156-market
ingestion load. No production capacity benchmark has been performed.

The operator-shared logs on 2026-12-04 showed repeated `FULL_CYCLE_RUNNING`
skips. The safe-boundary/coalescing behavior and its dashboard state are a local
follow-up; Pi deployment and post-deployment cadence have not been verified.
After deployment, the journal reports waiting checks as
`runtime_position_exit_check_deferred`; include `deferred` when filtering these
events alongside completed, skipped, and failed checks.

This reduces local polling and processing delay, but does not make an exact
peak sale possible. The monitor still depends on Bitvavo publication timing,
closed 1m candles, available current marks, and the paper fill model. Missing
candles, gaps, and price movement between checks can still cause giveback or a
gap-through fill. Exact-top execution would require future price knowledge;
tighter trailing or limit rules only trade earlier exits and missed upside
against smaller givebacks. No exit threshold or strategy parameters changed.
The ACU review's 09:56 stop-trigger candle was not processed until 10:03:28,
using a 10:00 snapshot. See the
[exit latency investigation](./reports/EXIT_LATENCY_INVESTIGATION_2026-12-04.md),
[ACU exit review](./reports/ACU_EXIT_PEAK_REVIEW_2026-12-04.md), and
[position-exit monitor report](./reports/POSITION_EXIT_MONITOR_REPORT_2026-12-04.md).

## Retired scheduler paths

Vercel Cron is not configured in `vercel.json`. The former Vercel functions for market refresh, candle refresh, AI analysis, and paper trading have been removed. The Pi runtime API does not expose those operations as scheduler endpoints.

Any previously configured third-party jobs cannot be verified or disabled from this repository. Confirm that no external provider still invokes the retired endpoints; stale jobs will receive `404` after deployment. Do not recreate them or schedule runtime operations through Vercel.

## Recovery and idempotency

The Pi runtime's scheduler, single-owner lock, cycle order, skipped-missed-cycle behavior, and failure recovery are described in the [runtime foundation](../raspberry-pi/docs/runtime-foundation.md) and [Phase 7.7 operational validation](../raspberry-pi/docs/phase-7.7-operational-validation.md). Do not run a second scheduler or manually invoke trading while the runtime owns execution.

On process startup, the scheduler queues every candle interval for its next
cycle. If a cycle misses UTC interval slots, those intervals are coalesced into
the next cycle rather than replaying every missed slot. Intervals with failed,
skipped, or unavailable ingestion results are queued for retry. This is a local
recovery change; its effect on the Pi has not yet been verified after rollout.
See the [candle-gap and scheduler recovery investigation](./reports/CANDLE_GAP_RETRY_AND_SCHEDULER_RECOVERY_2026-12-13.md).

## Optional archive copy

The separate archive CLI is manually invoked and is not scheduled. Its current use is not verified; it must not block or alter ingestion, AI, paper trading, or runtime monitoring. See the [archive reports](./reports/AI_DECISION_ARCHIVE_AGENT_INSTALLATION.md) for the retained copy-only utility.
