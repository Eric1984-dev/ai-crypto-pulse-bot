# Agent Error Visibility, Gap-Resolution Bound and XSMOM Clock Guard

**Date:** 2026-12-13
**Mode:** Read-only production database evidence; local code and test changes
**Scope:** XSMOM rebalance clock, `failure_code`, failure logging, `resolve_candle_gaps`

## Findings (read-only Pi evidence)

- The XSMOM persistent rebalance clock advanced on an analysis run where all 154
  eligible-universe decisions were `WAIT STALE_1H_CANDLES` (run `cdc0ef8f`,
  `last_rebalance_at` 2026-12-12 21:23 UTC). The last evaluated rebalance was
  2026-12-09 20:55 UTC (86 evaluated markets, 4 BUY).
- The 1h interval recorded no gap detections between roughly 08:10 UTC on 12-12
  and 01:09 UTC on 12-13 while 5m/15m ingestion continued. Gap-retry activity
  for cause-bearing gaps stopped after 08:30 UTC on 12-13, consistent with the
  Pi running a build containing `dc31de9`/`4f5a35d` (the Pi health report lists
  commit `2fb089b`, which contains both). This is behavioural evidence, not a
  build fingerprint.
- `resolve_candle_gaps` scanned 9,288 index entries for five 1m markets and
  discarded 9,276 (99.9%) because the index covers only
  `(symbol, interval, gap_start_at)`; warm-cache execution was 53 ms. The
  server-side cause of the production timeouts (CPU, storage, locks) is not
  established.

## Changes

1. **XSMOM clock guard.** The persistent rebalance clock advances only when at
   least one market was eligible (`eligibleMarketCount > 0`). The clock log
   now records `eligibleMarketCount`.
2. **Gap-resolution lower bound.** `resolveCandleGaps` additionally requires
   `gap_start_at >= min_timestamp - 500 x interval`, matching the existing
   retry horizon, so the existing index can range-scan recent gaps only.
3. **Composite `failure_code`.** Persisted analysis failures use
   `<OUTER>__<CAUSE>` (for example
   `POSTGRES_READ_FAILED__POSTGRES_QUERY_TIMEOUT`), always within
   `^[A-Z0-9_]{1,64}$`. No schema change.
4. **Failure logging.** New events `ai_analysis_run_failed` and
   `ai_decision_write_step_failed` (step, rows, timing); candle-gap
   record/resolve failures log operation, interval, size and duration.
   The snapshot-refresh failure now keeps the ingestion failure code.

## Compatibility check

The whole repository (excluding `node_modules` and `prompts/`) contains no
equality filter on the stored `failure_code`. In-memory `error.code` checks
(`analyze-ai.mjs`, `bootstrap.mjs`) are unchanged. Historical rows keep the old
values. Future filters should use `failure_code LIKE 'POSTGRES_READ_FAILED%'`.

## Validation

`node --test` on `failure-code`, `ai-analysis`, `ai-analysis-repository`,
`market-ingestion-repository`, `market-data-ingestion`, `runtime-cycle`,
`runtime-scheduler` and `runtime-bootstrap` tests: **120 passed, 0 failed**.
The full suite and dashboard tests were not run.

## Limits and risks

- Open gaps older than the 500-candle horizon are no longer resolved by this
  path (they cannot be retried either); cleanup would need a migration.
- The expected reduction in timeouts is an estimate, not measured on the Pi.
- The XSMOM window consumed on 2026-12-12 is not restored; resetting the
  `AI_Crypto_Bot_Strategy_Rebalance_State` row is an operator decision.
- No migration, index, deployment or production write was performed.
