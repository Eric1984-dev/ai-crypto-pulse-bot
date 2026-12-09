# Strategy Loss Review and XSMOM Paper Trial

## Status

This review uses a read-only PostgreSQL trade query performed on 2026-12-09;
that analysis changed no database rows or schema objects. The operator now
reports the strategy code is on the Pi and Phases 8.24/8.25 were applied.
Shared `psql` output confirms both mean-reversion exit reasons in the trade
constraint and exactly one `3.1.1-xsmom-daily` row in the forward-metrics
view. A subsequent read-only check found zero `3.1.1-xsmom-daily` decisions;
the latest saved analysis run still listed `3.1.0-xsmom-daily`. Runtime
activation, dashboard deployment, and post-update strategy outcomes have not
been independently verified. The existing
[mean-reversion report](./REPORT_3.1.0_MEANREV.md) contains the separate
one-time candle screen and its limitations.

## Closed-position results

| Strategy version | Closed positions | Wins | Win rate | Net P&L |
|---|---:|---:|---:|---:|
| `3.1.0-ema-1h` | 4 | 0 | 0.0% | -€31.9442 |
| `3.1.0-xsmom-daily` | 11 | 4 | 36.4% | -€38.8000 |
| `3.1.0-donchian-1h` | 0 | 0 | n/a | €0.0000 |
| **Combined** | **15** | **4** | **26.7%** | **-€70.7443** |

Across the 17 SELL ledger rows belonging to the 15 closed positions, seven
hard-stop rows contributed -€69.8933, eight ATR-trailing rows -€2.8496, and
two partial-profit rows +€1.9986. Partial SELL rows are not independent
closed-position observations. Four hard-stop rows were for ALGO-EUR and
totaled -€39.9357: three XSMOM exits (-€29.8690) and one EMA exit
(-€10.0667). The observed losses align with the configured approximately
€200 entries and modeled 5% net-loss stop; the records do not indicate that
the stop was bypassed.

The sample points to hard stops as the main realized-loss contributor, but it
does not establish whether the entry signals, market regime, or ordinary
price movement caused those stops. Donchian has no closed-position sample.
Changing shared exit rules from these 15 outcomes would therefore be
unsupported.

## XSMOM entry-cohort screen

The 11 closed XSMOM positions were split by their recorded positive 3-day
return at entry:

| Entry cohort | Closed positions | Profitable positions | Win rate | Hard-stop exits | Net P&L |
|---|---:|---:|---:|---:|---:|
| 3-day return >40% | 1 | 0 | 0.0% | 1 | -€10.0225 |
| 3-day return <=40% | 10 | 4 | 40.0% | 3 | -€28.7775 |
| **Total** | **11** | **4** | **36.4%** | **4** | **-€38.8000** |

The original >30% cap would have blocked four historical entries, including
the profitable ALGO-EUR entry with a 32.2762% 3-day return and +€1.2520 net
P&L. Raising the cap preserves that observed winner; the >40% cohort removes
only one historical hard-stop loss. The remaining ten trades are still
negative, and the threshold was chosen after observing outcomes. This
outcome-informed split is not an out-of-sample comparison and does not
establish improved expectancy or future winner preservation.

## Reversible paper-trial candidate

The trial advances new XSMOM decisions to
`3.1.1-xsmom-daily`. It retains the existing positive 3d/7d ranking and top
five entry selection, but turns a new top-five BUY into HOLD with reason
`XSMOM_3D_RETURN_OVEREXTENDED` when the positive 3-day return is strictly
above 40%. The cap was corrected before the database recorded any
`3.1.1-xsmom-daily` decisions.

The cap is applied after ranking: it does not promote rank six into the
vacated slot. It does not change held-position decisions, exits, fees,
sizing, cooldowns, portfolio limits, or EMA/Donchian rules. Existing
`3.1.0-xsmom-daily` positions remain recognized for the shared rebalance
clock and existing exit policy. This is an entry-only paper hypothesis, not a
validated fix.

## Expected effect

Expect fewer XSMOM BUY attempts when a top-five market has already risen more
than 40% over three days. This retains the known historical winner at 32.28%,
but can still skip future winners above 40%; it does not promote rank six,
close or alter existing positions, change any exit, or prevent losses on
entries that pass the filter. EMA and Donchian behavior is unchanged. The
remaining historical positions still netted -€28.7775, so no improvement in
win rate, P&L, or drawdown can be promised.

The [Phase 8.25 migration](../../raspberry-pi/migrations/phase-8.25-xsmom-overextension-metrics.sql)
registers the new version in the existing forward-metrics view. The operator
runbook documents applying Phase 8.25 after Phase 8.24. Both verification
queries have been shared by the operator and returned the expected results.

## Prospective evaluation

Do not judge the filter from the retrospective split. Once the operator
confirms the Pi runtime is active, evaluate `3.1.1-xsmom-daily` separately
over the existing four-week and 30-closed-position review window. Track entry
blocks, executed entries, closed-position net expectancy, win rate, profit
factor, and drawdown. Fewer than 30 closures is insufficient evidence, not
success. Preserve exit support for any open `3.1.1` positions if reverting
new-entry behavior.

## Relevant local files

- Runtime and compatibility: [paper-strategy-engine.mjs](../../raspberry-pi/src/services/paper-strategy-engine.mjs), [paper-trading-repository.mjs](../../raspberry-pi/src/repositories/paper-trading-repository.mjs), [ai-analysis-repository.mjs](../../raspberry-pi/src/repositories/ai-analysis-repository.mjs), [position-exit-policy.mjs](../../raspberry-pi/src/services/position-exit-policy.mjs).
- Dashboard display: [dashboard.js](../../js/dashboard.js).
- Metrics migration and operator procedure: [phase-8.25-xsmom-overextension-metrics.sql](../../raspberry-pi/migrations/phase-8.25-xsmom-overextension-metrics.sql), [database-migrations-on-pi.md](../../raspberry-pi/docs/database-migrations-on-pi.md).
- Focused coverage: [paper-strategy-engine.test.mjs](../../raspberry-pi/tests/paper-strategy-engine.test.mjs), [paper-trading-repository.test.mjs](../../raspberry-pi/tests/paper-trading-repository.test.mjs), [ai-analysis-repository.test.mjs](../../raspberry-pi/tests/ai-analysis-repository.test.mjs), [position-exit-policy.test.mjs](../../raspberry-pi/tests/position-exit-policy.test.mjs), [paper-trading-service.test.mjs](../../raspberry-pi/tests/paper-trading-service.test.mjs), [dashboard.test.js](../../tests/dashboard.test.js).
- Decision and operating context: [DECISIONS.md](../DECISIONS.md), [RISK_MANAGEMENT.md](../RISK_MANAGEMENT.md), [STRATEGY_CHANGELOG.md](../STRATEGY_CHANGELOG.md), [DATABASE.md](../DATABASE.md), [README.md](../../README.md), [ROADMAP.md](../../ROADMAP.md).

## Checks and boundaries

For the threshold correction, the focused strategy-engine test command
completed with **9 tests passed, 0 failed**:

```powershell
node --test .\tests\paper-strategy-engine.test.mjs
```

`git diff --check` also passed. The earlier 139-test result below records
validation of the original implementation, before changing the cap from 30%
to 40%; it is not the test result for this correction.

The focused command below completed with **139 tests passed, 0 failed**:

```powershell
node --test .\raspberry-pi\tests\paper-strategy-engine.test.mjs .\raspberry-pi\tests\paper-trading-service.test.mjs .\raspberry-pi\tests\paper-trading-repository.test.mjs .\raspberry-pi\tests\ai-analysis-repository.test.mjs .\raspberry-pi\tests\position-exit-policy.test.mjs .\tests\dashboard.test.js
```

The first run exposed an invalid-OHLC fixture in the new overextension test;
the fixture was corrected and the focused command rerun successfully. The
repository-wide suite was not run. The operator applied Phases 8.24/8.25 and
shared the expected verification output, but this workspace did not run those
production migrations or independently verify runtime state, dashboard
deployment, or post-update paper results.
