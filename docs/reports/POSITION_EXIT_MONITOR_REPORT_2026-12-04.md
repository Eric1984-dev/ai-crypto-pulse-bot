# Open-position exit monitor and peak-exit review — 2026-12-04

## Executive conclusion

The full Pi runtime should stay on its existing five-minute cadence. A
one-minute monitor refreshes market data only for open paper positions and runs
the existing exit policy in an explicit exit-only mode. It does not scan the
156-market universe, load AI decisions, or open BUY positions. The operator
reports this runtime update deployed to the Pi; the active build and production
resource impact have not been independently verified.

Selling at the exact market peak is not solvable from candles or polling.
Future prices are unknowable at decision time, 1m OHLC does not reveal the
intrabar order of highs and lows, and gaps can omit the peak. The monitor can
reduce processing delay; it cannot guarantee a peak fill or eliminate
giveback.

## Evidence and scope

- The ACU review found a recorded modeled-net high near €1.06, against about
  €0.06 realized. Its 09:56 stop-trigger candle was processed at 10:03:28
  using a 10:00 snapshot. This supports investigating execution latency, not
  changing the XSMOM stop or profit-floor parameters from one trade.
- A read-only query of `AI_Crypto_Bot_Positions` during this investigation
  returned no open positions. Consequently, no current live-position monitor
  pass or Pi load measurement was possible.
- The implementation and tests were local during this investigation. This
  workspace performed no production database write, migration, service restart,
  or deployment; the operator subsequently reported deploying the Pi runtime
  update.

## Local implementation

1. The existing five-minute cycle remains unchanged and continues to own the
   156-market ingestion, AI analysis, and ordinary paper-trading work.
2. The same runtime scheduler now offers a one-minute position-exit check. It
   first reads only open symbols from the system paper portfolio. With no open
   positions it performs no provider calls.
3. For up to nine open positions, targeted ingestion requests a single-market
   ticker and only closed 1m candles. Candle checkpoints, validation, gap
   records, and observation-age logging reuse the existing ingestion path.
   The Bitvavo endpoint accepts `market=<symbol>` and documents weight 1 for a
   single-market request, versus 25 points for an all-market request:
   [Get ticker data 24h](https://docs.bitvavo.com/docs/rest-api/get-ticker-data-24-h/).
4. If any targeted current ticker is unavailable or invalid, that monitor pass
   is skipped. It does not let a delayed exit use a possibly stale snapshot.
   A partial candle refresh can proceed only when all current tickers were
   refreshed; the normal exit evaluator and gap rules remain authoritative.
5. The paper-trading service has an explicit `exitOnly` mode. It does not load
   AI decisions and cannot enter the BUY/SELL-decision loop, while automatic
   stop, trailing, and partial-profit exits continue to use existing
   transaction and idempotency controls.
6. Scheduler tasks do not overlap. An exit check is skipped while the full
   cycle is active. If an exit check is already running at a shared slot, the
   full cycle waits for it; missed slots are not replayed. Shutdown waits for
   either active task.
7. No database schema, API route, dependency, live-trading path, or strategy
   threshold was added or changed.

When all nine position slots are occupied, the monitor adds at most nine
targeted ticker requests and nine 1m candle requests per minute. This is
bounded by the existing nine-position limit, but actual Pi CPU headroom,
provider capacity, and monitor duration have not been measured. At the shared
five-minute slot the full cycle may start later by the duration of a monitor
pass.

## Exact-top selling: what is and is not possible

An exact top can only be identified after the price has stopped rising; at
that point it is hindsight. Polling more often or using websocket ticks can
improve observation latency, but still cannot know that a current high is the
final high. A trailing exit or profit floor can cap some giveback, but it can
also close a position before a later rise. A limit or stop order is likewise
not a guaranteed fill at the highest traded price, especially across a gap.

The new monitor leaves the existing strategy rules untouched. It narrows the
avoidable local delay while preserving the explicit limitations of the
paper-fill model. Further giveback rules should be evaluated with fee- and
slippage-aware replay and a larger forward-paper sample, not tuned to ACU
alone.

## Follow-up: checks deferred during full cycles

Operator-shared journal output on 2026-12-04 showed that the minute timer fired,
but several checks were skipped with `FULL_CYCLE_RUNNING`. That meant the
one-minute monitor was not guaranteed while the 156-market full cycle ran.

The local follow-up coalesces monitor slots that become due while a full cycle
is active and runs the exit-only check at safe boundaries after ingestion,
analysis, paper trading, and retention. It never overlaps the AI or paper
trading stages. Multiple due slots become one check rather than a burst of
catch-up work. If the cycle fails before reaching a safe boundary, the pending
check runs after the cycle releases the runtime. The monitoring response and
dashboard distinguish a deferred check from a completed one.

The follow-up is local and has not been deployed or verified on the Pi. No
positions were open in the reported log sample, so it does not demonstrate a
missed exit; it does demonstrate that the previous scheduler could skip due
checks during a long full cycle. The five-minute full-cycle cadence, exit rules,
database schema, and trading idempotency are unchanged.

Focused follow-up validation:

- `node --test raspberry-pi\tests\runtime-scheduler.test.mjs raspberry-pi\tests\runtime-cycle.test.mjs raspberry-pi\tests\runtime-bootstrap.test.mjs raspberry-pi\tests\operational-health.test.mjs raspberry-pi\tests\data-api.test.mjs tests\dashboard.test.js` — 79 passed, 0 failed.
- `git diff --check` — passed.

## Validation and rollout

Focused local tests cover the single-market Bitvavo request, targeted data
refresh and bounds, ticker-failure behavior, exit-only execution, scheduler
serialization, and runtime bootstrap integration:

- `node --test raspberry-pi\tests\bitvavo-public-client.test.mjs raspberry-pi\tests\market-data-ingestion.test.mjs raspberry-pi\tests\paper-trading-service.test.mjs raspberry-pi\tests\runtime-scheduler.test.mjs raspberry-pi\tests\runtime-bootstrap.test.mjs` — 98 passed, 0 failed.
- `git diff --check` — passed.

These are local checks only; they do not prove Pi performance. The operator
reports deployment, but the Pi's running build and live monitor behavior have
not been independently verified. Fingerprint the active build, review monitor
duration and candle-observation logs while positions are open, and verify that
failed current-ticker passes defer delayed exits. Continue the existing
five-minute full cycle; do not install another timer or invoke paper trading
manually alongside the runtime.
