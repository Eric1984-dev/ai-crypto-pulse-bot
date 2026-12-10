# `3.2.0-inventory-scalper` paper-strategy implementation report

**Date:** 2026-12-10

**Status:** Implemented and focused-tested locally; Phase 8.27 schema checks passed on the Pi, but runtime startup is blocked by a missing paper-role SELECT grant on the new audit column. Phase 8.28 is the corrective migration; runtime and dashboard access remain unavailable until it is applied and verified.

**Trading mode:** Paper only. No live execution was introduced.

## Executive summary

`3.2.0-inventory-scalper` is now implemented as a deterministic, long-only
paper strategy using the existing watched-market universe, stored market
snapshots, completed 5m/1h candles, shared Risk Manager and paper executor,
and existing 1m exit monitor.

The strategy seeks a confirmed 5m pullback/reclaim only when both the market
and BTC-EUR have fresh, non-falling 1h EMA50 regimes. It allows one fixed-size
position per market and one full exit. The pilot has separate limits of five
concurrent positions, 30% combined portfolio exposure, and six executed
entries per market per UTC day. Each position stores immutable entry/target/
stop/expiry metadata. The strategy version is retained from decision and
execution through Analytics, recommendations, UI, and JSONL export.

This report documents an implementation, **not an activated strategy or
profitability result**. Shared output confirms the Pi checkout at `149b8bb`
and successful Phase 8.27 schema checks. Runtime startup then failed its
database contract because the configured `PAPER_DATABASE_USER` lacks `SELECT`
on `AI_Crypto_Bot_Paper_Execution_Audit.strategy_version`. The operator stopped
the systemd restart loop; without the runtime API listening, Vercel cannot
verify the dashboard session. Phase 8.28 grants only this column to the
configured paper role. No prospective scalper trades or closed-position
results have been verified.

## Implemented strategy rules

| Area | Implemented behavior |
|---|---|
| Version and universe | `3.2.0-inventory-scalper`; evaluates only enabled `AI_Crypto_Bot_Watched_Markets`. |
| Snapshot eligibility | Requires a market snapshot no older than 60 seconds, valid bid/ask data, a midpoint-relative spread no greater than 0.05%, and snapshot turnover of at least €1,000,000. Missing or invalid quote data fails closed. |
| Market regime | Requires at least 50 contiguous closed 1h candles; the latest close must be above EMA50 and EMA50 must not be falling. |
| BTC regime | BTC-EUR must have fresh, valid closed 1h candles and pass the same EMA50 checks. Missing or stale BTC data blocks the entry. |
| 5m setup | Requires a fresh contiguous 5m candle tail. The previous 12 completed reference candles form a volume-weighted typical-price anchor and weighted standard-deviation lower band. The next candle must trade below that band; the latest completed candle must reclaim above it and close above the prior close. Wilder RSI(14) must be rising. |
| Stop feasibility | The stop is placed below the setup swing low by 0.1 × 5m ATR. The entry is rejected unless stop distance is positive and no greater than both 1 × ATR and 0.75% of entry price. |
| Cost feasibility | The expected move to the anchor must support at least +0.50% estimated net return after modeled entry/exit fee and slippage assumptions. A non-economic target does not produce a BUY. |
| Decision | Eligible setups emit an ordinary versioned BUY. Data and regime exclusions emit WAIT; an unconfirmed setup emits HOLD with a reason. The strategy does not write positions or trades directly. |
| Entry and size | The existing executor supplies the simulated fill. Size is limited by the 10% global per-position notional maximum, available balance, a 0.25%-of-portfolio stop-risk budget, remaining scalper exposure capacity, and existing portfolio/emergency/drawdown controls. Size is fixed after opening. |

The entry-cost filter and persisted target use the configured paper model,
not observed exchange fills. Entry/exit fees are modeled at 0.25% per side,
slippage at 0.10% per side, and the entry snapshot's observed spread is used
when calculating the per-position target. A target represents the modeled
net-profit threshold, not a guaranteed return.

## Risk and exit behavior

The scalper-specific execution gates enforce:

- At most five open Inventory Scalper positions.
- At most 30% of portfolio value in combined scalper exposure.
- At most six executed entries for a market during a UTC day.
- At most one open position per market across the shared portfolio.
- No scale-ins, averaging down, martingale sizing, or partial exits.

Global balance, portfolio-size, market-occupancy, cooldown, position-lock,
drawdown, and emergency controls remain authoritative. The pilot limits do
not raise any global protection.

Each opened position persists:

- entry price;
- target price computed for +0.50% modeled net profit;
- hard stop price;
- expiry timestamp 30 minutes after opening;
- target net-profit percentage.

Phase 8.27 requires valid scalper metadata and prevents changing the strategy
version, entry price, target, stop, expiry, or target percentage after
creation. The migration trigger also rejects changing an existing non-scalper
position into an Inventory Scalper position.

The dedicated full-position exit branch evaluates valid closed 1m candles
and fresh marks for:

1. Hard stop.
2. Net target.
3. 30-minute time stop.
4. Market 1h regime invalidation.

If one 1m candle touches both stop and target, the stop is checked first.
Gaps, stale marks, missing 1m candles, or invalid 1h regime data can delay an
exit; the monitor does not claim a guaranteed fill. The branch does not
inherit the generic partial-profit system, EMA/Donchian ATR trail, or XSMOM
exit policy. Exits remain full-position only.

## Architecture, attribution, and schema

The strategy uses existing runtime components. 5m candle ingestion is
scheduled through the existing runtime cycle; the existing exit-only monitor
checks open positions. No service, scheduler, market-data provider, exchange,
API route, or external AI provider was added.

Strategy attribution is retained on decisions, positions, trades, and
execution-audit rows. Position-level realized outcomes are grouped by their
originating version and count each closed position once, including automatic
exits and positions with multiple SELL ledger rows. The current market signal
is displayed separately from the strategy that opened the position.

The local dashboard and data changes expose attribution and scalper exit
metadata in:

- Dashboard open positions and recent trades.
- Portfolio positions and recent trades.
- Trade History open and closed trade details.
- Analytics strategy breakdown and strategy-performance views.
- Recommendation evidence and its exports.
- Execution-audit JSONL export.

The additive Phase 8.27 migration adds four position metadata columns,
validation and immutability protections, audit strategy-version backfill and
validation, execution/exit reason extensions, and the existing forward-metrics
view registration. It creates no tables and does not reset paper history.
See the [migration](../../raspberry-pi/migrations/phase-8.27-inventory-scalper-metadata.sql)
and [database documentation](../DATABASE.md#phase-827-inventory-scalper-metadata-and-attribution).

## Validation and observed results

Focused local validation completed:

| Check | Result |
|---|---:|
| Root dashboard, portfolio, history, Analytics, exports, and recommendations tests | 64 passed, 0 failed |
| Raspberry Pi strategy, scheduler, paper trading, exits, repository, and Analytics tests | 152 passed, 0 failed |
| `node --check` on the changed JavaScript/ES modules and related test files | Passed |
| `git diff --check` | Passed; Git printed line-ending conversion warnings for existing working-copy files |

Commands used:

```powershell
node --test tests\dashboard.test.js tests\portfolio.test.js tests\trade-history.test.js tests\analytics-ui.test.js tests\exports-ui.test.js tests\recommendations-ui.test.js tests\recommendations.test.mjs
```

```powershell
Set-Location raspberry-pi
node --test tests\paper-strategy-engine.test.mjs tests\runtime-scheduler.test.mjs tests\paper-trading-service.test.mjs tests\position-exit-policy.test.mjs tests\paper-trading-repository.test.mjs tests\dashboard-repository.test.mjs tests\dashboard-analytics.test.mjs
```

The focused tests include deterministic/stale-data signal cases, risk caps,
target and stop metadata, full-position exit reasons, strategy attribution
through Analytics/history/export, and Phase 8.27 migration behavior in local
PGlite fixtures. These tests do not connect to or modify the production
database.

## Not validated

- Independent production verification; the reported migration results and active service state were operator-shared.
- Pi runtime startup and application-level scalper activity, including decisions, executions, open/closed positions, and strategy attribution.
- Successful dashboard authentication after runtime recovery.
- Vercel/static-dashboard deployment.
- The effective production value of `ENABLE_LIVE_TRADING`.
- Graceful runtime shutdown; the deployment stop exceeded systemd's stop timeout and the process was force-killed.
- Runtime decision frequency, executed entries, closed positions, net expectancy,
  win rate, profit factor, drawdown, or any profitability claim.
- Actual order-book depth, market impact, fill quality, and spread/slippage
  behavior relative to the simulated model.
- Whether the one-minute monitor and stored candle availability are sufficient
  during gaps, latency, or rapid volatility.
- Phase 16.1 historical replay; it is not available and no historical
  backtest was run for this report.

## Rollout boundary and forward evaluation

Operator-shared output dated 2026-12-10 confirms the Pi checkout at `149b8bb`
and successful Phase 8.27 schema checks. Runtime startup failed because
`PAPER_DATABASE_USER` lacks the `SELECT` column privilege on
`AI_Crypto_Bot_Paper_Execution_Audit.strategy_version`; systemd repeatedly
restarted the failing process until the operator stopped the service. The
dashboard authentication error is a consequence of the API not listening.
Apply and verify the corrective
[Phase 8.28 migration](../../raspberry-pi/docs/database-migrations-on-pi.md#phase-828-inventory-scalper-audit-select-grant)
before restarting the runtime. The static dashboard deployment is separate
and remains unconfirmed.

After recovery, confirm PAPER mode and `ENABLE_LIVE_TRADING=false`, then verify
fresh/stale BTC and candle behavior, entry caps, audit/trade/position version
agreement, persisted exit metadata, automatic exit reasons, Analytics
attribution, recommendation evidence, and dashboard/JSONL display.

Use the existing project evaluation rule: review after at least four weeks
and 30 distinct closed positions for this strategy. Fewer than 30 means **too
little frequency**, not success or failure. Report net expectancy after all
modeled costs, profit factor, win rate, drawdown, executed entries, skips by
reason, holding time, and exit reason. Require net expectancy above zero and
profit factor above 1.2 while the shared portfolio remains below 15% maximum
drawdown. These are prospective criteria, not results. Do not tune against
the same observations or infer an edge from signal volume.

## Relevant local files

- Strategy and execution: [paper-strategy-engine.mjs](../../raspberry-pi/src/services/paper-strategy-engine.mjs), [paper-trading-service.mjs](../../raspberry-pi/src/services/paper-trading-service.mjs), [position-exit-policy.mjs](../../raspberry-pi/src/services/position-exit-policy.mjs), [runtime-scheduler.mjs](../../raspberry-pi/src/services/runtime-scheduler.mjs).
- Persistence and metrics: [paper-trading-repository.mjs](../../raspberry-pi/src/repositories/paper-trading-repository.mjs), [dashboard-repository.mjs](../../raspberry-pi/src/repositories/dashboard-repository.mjs), [dashboard-analytics.mjs](../../raspberry-pi/src/services/dashboard-analytics.mjs), [Phase 8.27 migration](../../raspberry-pi/migrations/phase-8.27-inventory-scalper-metadata.sql).
- Attribution surfaces: [dashboard.js](../../js/dashboard.js), [portfolio.js](../../js/portfolio.js), [history.js](../../js/history.js), [analytics.js](../../js/analytics.js), [recommendations.js](../../js/recommendations.js), [analytics-exports.mjs](../../lib/analytics-exports.mjs).
- Operational guidance: [RISK_MANAGEMENT.md](../RISK_MANAGEMENT.md), [API.md](../API.md), [DATABASE.md](../DATABASE.md), [database-migrations-on-pi.md](../../raspberry-pi/docs/database-migrations-on-pi.md).
