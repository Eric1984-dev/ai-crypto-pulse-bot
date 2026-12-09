# Strategy Loss Review and XSMOM Paper Trial

## Status

This review uses a read-only PostgreSQL trade query performed on 2026-12-09.
No database rows or schema objects were changed. The `3.1.1-xsmom-daily`
change and Phase 8.25 migration are local only; neither production migration
nor runtime/dashboard deployment was performed. The existing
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
| 3-day return >30% | 4 | 1 | 25.0% | 2 | -€18.8411 |
| 3-day return <=30% | 7 | 3 | 42.9% | 2 | -€19.9589 |
| **Total** | **11** | **4** | **36.4%** | **4** | **-€38.8000** |

Both groups lost money. The small, outcome-informed split is not an
out-of-sample comparison and does not show that removing the >30% cohort
improves expectancy. It motivates only a cautious prospective experiment.

## Reversible paper-trial candidate

The local candidate advances new XSMOM decisions to
`3.1.1-xsmom-daily`. It retains the existing positive 3d/7d ranking and top
five entry selection, but turns a new top-five BUY into HOLD with reason
`XSMOM_3D_RETURN_OVEREXTENDED` when the positive 3-day return is strictly
above 30%.

The cap is applied after ranking: it does not promote rank six into the
vacated slot. It does not change held-position decisions, exits, fees,
sizing, cooldowns, portfolio limits, or EMA/Donchian rules. Existing
`3.1.0-xsmom-daily` positions remain recognized for the shared rebalance
clock and existing exit policy. This is an entry-only paper hypothesis, not a
validated fix.

The [Phase 8.25 migration](../../raspberry-pi/migrations/phase-8.25-xsmom-overextension-metrics.sql)
registers the new version in the existing forward-metrics view. The operator
runbook documents applying Phase 8.25 after Phase 8.24 and verifying the
metrics row; both migrations remain unapplied here.

## Prospective evaluation

Do not judge the filter from the retrospective split. After operator-managed
rollout, evaluate `3.1.1-xsmom-daily` separately over the existing four-week
and 30-closed-position review window. Track entry blocks, executed entries,
closed-position net expectancy, win rate, profit factor, and drawdown. Fewer
than 30 closures is insufficient evidence, not success. Preserve exit support
for any open `3.1.1` positions if reverting new-entry behavior.

## Relevant local files

- Runtime and compatibility: [paper-strategy-engine.mjs](../../raspberry-pi/src/services/paper-strategy-engine.mjs), [paper-trading-repository.mjs](../../raspberry-pi/src/repositories/paper-trading-repository.mjs), [ai-analysis-repository.mjs](../../raspberry-pi/src/repositories/ai-analysis-repository.mjs), [position-exit-policy.mjs](../../raspberry-pi/src/services/position-exit-policy.mjs).
- Dashboard display: [dashboard.js](../../js/dashboard.js).
- Metrics migration and operator procedure: [phase-8.25-xsmom-overextension-metrics.sql](../../raspberry-pi/migrations/phase-8.25-xsmom-overextension-metrics.sql), [database-migrations-on-pi.md](../../raspberry-pi/docs/database-migrations-on-pi.md).
- Focused coverage: [paper-strategy-engine.test.mjs](../../raspberry-pi/tests/paper-strategy-engine.test.mjs), [paper-trading-repository.test.mjs](../../raspberry-pi/tests/paper-trading-repository.test.mjs), [ai-analysis-repository.test.mjs](../../raspberry-pi/tests/ai-analysis-repository.test.mjs), [position-exit-policy.test.mjs](../../raspberry-pi/tests/position-exit-policy.test.mjs), [paper-trading-service.test.mjs](../../raspberry-pi/tests/paper-trading-service.test.mjs), [dashboard.test.js](../../tests/dashboard.test.js).
- Decision and operating context: [DECISIONS.md](../DECISIONS.md), [RISK_MANAGEMENT.md](../RISK_MANAGEMENT.md), [STRATEGY_CHANGELOG.md](../STRATEGY_CHANGELOG.md), [DATABASE.md](../DATABASE.md), [README.md](../../README.md), [ROADMAP.md](../../ROADMAP.md).

## Checks and boundaries

The focused command below completed with **139 tests passed, 0 failed**:

```powershell
node --test .\raspberry-pi\tests\paper-strategy-engine.test.mjs .\raspberry-pi\tests\paper-trading-service.test.mjs .\raspberry-pi\tests\paper-trading-repository.test.mjs .\raspberry-pi\tests\ai-analysis-repository.test.mjs .\raspberry-pi\tests\position-exit-policy.test.mjs .\tests\dashboard.test.js
```

The first run exposed an invalid-OHLC fixture in the new overextension test;
the fixture was corrected and the focused command rerun successfully. The
repository-wide suite, production migration, deployment, and post-deployment
paper results were not checked.
