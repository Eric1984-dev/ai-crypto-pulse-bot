# STALE_MARKET_DATA Snapshot Order Fix

Date: 2026-12-09

## Summary

The scheduled runtime previously saved market snapshots before fetching due
candles. The later analysis therefore evaluated snapshots that had aged during
candle ingestion and the intervening runtime work. The original snapshot-only
freshness guard was correct; the later Mean Reversion strategy tightened its
limit to 15 seconds without changing that guard's fail-closed behavior.

The scheduled cycle ingests due candles without snapshot writes, services any
pending position-exit check, and refreshes snapshots before AI analysis. A
2026-12-13 production sample then showed that loading candle inputs could itself
age those snapshots beyond Mean Reversion's 15-second limit. The current local
follow-up refreshes snapshots again after candle inputs load and immediately
before signal evaluation. This restores data eligibility only; it is not
evidence or a claim of profitability.

## 2026-12-13 follow-up

The latest completed sampled analysis run (08:18 UTC) stored 780 decisions
across 156 markets and no BUYs. The production sample showed Mean Reversion
snapshots at 19 seconds old, beyond the 15-second limit, and 133/156 markets
with stale 15m candles. All 156 markets also had stale 1h/4h/1d candles;
these candle freshness failures remain independent blockers even after the
snapshot timing fix. The local change leaves every freshness threshold intact.

The AI service now loads its strategy candle inputs first, invokes the
snapshot-refresh callback, validates that the refresh succeeded, and only then
evaluates strategies. A refresh failure fails analysis closed, so paper
execution cannot proceed with stale quotes. Focused tests for the AI service,
runtime ordering, bootstrap wiring, ingestion repository/service, and scheduler
pass **92/92**. The production database did not expose a running commit
fingerprint; rollout and post-rollout behavior remain unverified.

## Execution order

### Previous order

1. `startRuntime` in
   [`runtime/bootstrap.mjs`](../../raspberry-pi/src/runtime/bootstrap.mjs)
   wired the scheduler's ingestion callback to
   `runMarketIngestionStage` in
   [`worker-stages.mjs`](../../raspberry-pi/src/runtime/worker-stages.mjs).
2. `createRuntimeCycle().run()` in
   [`runtime-cycle.mjs`](../../raspberry-pi/src/services/runtime-cycle.mjs)
   called market ingestion before analysis.
3. `createMarketDataIngestionService().run()` in
   [`market-data-ingestion.mjs`](../../raspberry-pi/src/services/market-data-ingestion.mjs)
   first called `ingestSnapshots()`, then iterated through each requested candle
   interval.
4. After ingestion, the runtime serviced a pending position-exit check, marked
   the agent `ANALYZING`, and called AI analysis.
5. `createAiAnalysisService().run()` in
   [`ai-analysis-service.mjs`](../../raspberry-pi/src/services/ai-analysis-service.mjs)
   read those snapshots and passed them to `analyzePaperStrategies()`. The
   Mean Reversion freshness check in
   [`paper-strategy-engine.mjs`](../../raspberry-pi/src/services/paper-strategy-engine.mjs)
   rejects snapshots older than its configured freshness limit (15 seconds in
   the current strategy configuration).

### Current scheduled order

1. `createRuntimeCycle().run()` asks the ingestion service to process due
   candles with `includeSnapshots: false`.
2. It services any pending position-exit check and updates status to
   `ANALYZING`.
3. It runs `market-data-ingestion.run({ intervals: [], includeSnapshots: true })`
   to fetch and persist fresh snapshots only.
4. It calls AI analysis. The AI service loads candle inputs, then refreshes
   snapshots immediately before signal evaluation and logs average, p95, and
   maximum snapshot age together with the count of `STALE_MARKET_DATA`
   decisions.
5. The cycle summary logs candle-ingestion duration, final snapshot-refresh
   duration, and stale-decision count.

The one-shot ingestion CLI retains its default behavior of storing snapshots
and requested candles in the same run.

## Root cause and remaining timing question

The root cause is the old ordering: snapshot capture preceded candle ingestion.
The prior production observation of 113–183 seconds from snapshot capture to
analysis was a combined delay, not an isolated candle-ingestion measurement.
It is therefore not possible to attribute all of that duration specifically
to candle ingestion.

The runtime-cycle log separates candle-ingestion duration from snapshot-refresh
duration. The AI freshness log reports the snapshot ages actually used for
signal evaluation. These values show whether refresh work or the provider call
consumes the 15-second freshness budget. No post-rollout values are available
for this local follow-up.

`captured_at` is assigned locally after the provider ticker response; the
provider does not supply a source timestamp through this ingestion path. The
new age metrics therefore measure local capture-to-analysis age, not the
exchange's underlying quote age.

## Validation

- Before implementation, the new runtime-order regression failed: the runtime
  did not request a snapshot-only refresh between candle ingestion and
  analysis.
- `node --test tests/runtime-cycle.test.mjs tests/market-data-ingestion.test.mjs tests/ai-analysis.test.mjs tests/paper-strategy-engine.test.mjs tests/runtime-bootstrap.test.mjs`
  — passed, 57 tests.
- The AI-analysis regression verifies a normal 30-second snapshot remains below
  the 60-second limit and that a snapshot aging to 61 seconds during input
  loading still yields `STALE_MARKET_DATA`.

No strategy parameters or freshness limits changed. No production database
write, deployment, or profitability claim was made. Pi runtime behavior and
post-deployment ingestion/snapshot timings remain unverified.
