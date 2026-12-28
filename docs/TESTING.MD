# Testing

Choose the smallest existing test command that covers the code changed and its affected integration boundary. Do not run unrelated tests or full suites by default; broaden testing only for cross-cutting changes, evidence of wider regressions, or an explicit user request. Documentation-only changes need no tests unless a documentation check applies.

## Repository

The root project uses Node's built-in test runner and local PGlite for migration/schema checks. These tests do not connect to a production database.

```powershell
npm.cmd test
npm.cmd run build
```

`npm run build` generates the public runtime API configuration and validates project structure, the three active Vercel functions, protected-page routing, root environment variables, and checked-in SQL migration contracts.

## Raspberry Pi package

```powershell
npm.cmd test --prefix raspberry-pi
npm.cmd run validate --prefix raspberry-pi
```

The Pi tests cover the active API, authentication, PostgreSQL repositories, scheduler, market ingestion, AI engine, paper trading, monitoring, and runtime lifecycle. Tests use controlled local fixtures and do not claim that a live Pi/database was reached.

Focused candle-query regressions use isolated PGlite fixtures to verify latest-per-market ordering, interval and enabled-market filtering, result bounds, missing history, and checkpoint semantics:

```powershell
node --test raspberry-pi/tests/market-data-repository.test.mjs raspberry-pi/tests/market-ingestion-repository.test.mjs
```

Paper-trading hardening regressions can be run with:

```powershell
node --test raspberry-pi/tests/ai-analysis.test.mjs raspberry-pi/tests/market-data-ingestion.test.mjs raspberry-pi/tests/portfolio-snapshot-order.test.mjs raspberry-pi/tests/dashboard-analytics.test.mjs raspberry-pi/tests/dashboard-repository.test.mjs raspberry-pi/tests/paper-trading-service.test.mjs raspberry-pi/tests/paper-trading-repository.test.mjs
```

The snapshot-order migration test runs against local PGlite only. It does not apply the migration to the Raspberry Pi database.

Paper execution attribution regressions cover reason-coded directional outcomes, duplicate and repeated-cycle identity, executed-trade linkage, automatic-exit exclusion, the Phase 8.15/8.16 migration/schema/grant contract, paper-writer `ON CONFLICT` insertion, runtime preflight of conflict-key column grants, and paginated export as-of handling:

```powershell
node --test raspberry-pi/tests/paper-trading-service.test.mjs raspberry-pi/tests/paper-trading-repository.test.mjs raspberry-pi/tests/paper-trading-contract.test.mjs raspberry-pi/tests/dashboard-repository.test.mjs tests/exports-ui.test.js
```

The Phase 8.15/8.16 migration tests use local PGlite and do not apply migrations to the live Pi database.

Analytics and query-performance regressions cover the Phase 8.29 hourly
summary backfill and insert/update/delete maintenance, exact Analytics period
boundaries and counts, the Phase 8.30 covering candle index, and the dashboard
database contract:

```powershell
Set-Location raspberry-pi
node --test tests/dashboard-repository.test.mjs tests/analytics-decision-summary-hours.test.mjs tests/covering-candle-read-index.test.mjs tests/contract-validation.test.mjs
```

These are local PGlite tests only. They do not measure production query
latency, apply either migration to the Pi, or deploy the runtime.

Since the 2026-12-14 cleanup, the Inventory Scalper, Mean Reversion, partial
profit and ATR tests below were removed or rewritten together with that code;
the commands still run. The historical Inventory Scalper regression set covered deterministic/stale-data signal
handling, risk caps and stop-based sizing, persisted target/stop/expiry values,
dedicated full-position exits, Phase 8.27 schema constraints, originating
strategy attribution through Analytics/recommendations/UI, scheduler cadence,
and export versioning:

```powershell
node --test tests/recommendations.test.mjs tests/recommendations-ui.test.js tests/analytics-ui.test.js tests/trade-history.test.js tests/portfolio.test.js tests/dashboard.test.js tests/exports-ui.test.js
Set-Location raspberry-pi
node --test tests/paper-strategy-engine.test.mjs tests/runtime-scheduler.test.mjs tests/paper-trading-service.test.mjs tests/position-exit-policy.test.mjs tests/paper-trading-repository.test.mjs tests/dashboard-repository.test.mjs tests/dashboard-analytics.test.mjs tests/database-contracts.test.mjs
```

These are local tests and embedded PostgreSQL fixtures only. They do not apply
Phase 8.27 to the Pi, deploy the runtime/static dashboard, or activate the
paper pilot.

Position-exit regressions now cover the per-strategy hard stops of exit policy `POSITION_EXIT_POLICY_V4_0_0` (Crash Rebound 10%, Deep Dip 15%, Trend Pullback 6%, 5% fallback for other versions). Before 2026-12-14 they also covered 4h ATR ratchets, XSMOM's +0.5% activation and +0.25% modeled net-profit floor, and one-time half-position scale-out at +1.0% estimated net. They still cover stop precedence, delayed-trigger fills using a fresh mark only when the target still holds, deferral with a stale mark, persisted-stop behavior without ATR, idempotent trade attribution, multiple SELL legs, closed-position metric aggregation, and decision-analytics isolation:

```powershell
node --test raspberry-pi/tests/position-exit-policy.test.mjs raspberry-pi/tests/paper-trading-service.test.mjs raspberry-pi/tests/paper-trading-repository.test.mjs raspberry-pi/tests/dashboard-analytics.test.mjs raspberry-pi/tests/dashboard-repository.test.mjs raspberry-pi/tests/runtime-cycle.test.mjs raspberry-pi/tests/operational-health.test.mjs tests/trade-history.test.js
```

The Phase 8.14, 8.15, 8.16, and 8.19 migrations are exercised only inside isolated local PGlite fixtures; no test applies them to the live Pi database. Do not start the Pi runtime with this code until the operator has reviewed/applied the required migrations.

OneSignal push regressions cover public App ID injection, private server-key isolation, permission prompting from Settings, executed-trade targeting, automatic SELL alerts with rounded realized P&L and no visible execution price, post-commit delivery, backend `ERROR` alerts and episode deduplication, startup error notification, and provider-failure isolation:

```powershell
node --test tests/runtime-api-config-build.test.mjs tests/project-setup.test.js tests/settings-notifications.test.js raspberry-pi/tests/runtime-config.test.mjs raspberry-pi/tests/onesignal-trade-notifier.test.mjs raspberry-pi/tests/paper-trading-service.test.mjs raspberry-pi/tests/runtime-bootstrap.test.mjs
```

These tests mock the OneSignal SDK/API. They do not subscribe a real device or verify delivery through OneSignal.

The 2026-12-17 removal of the data exports deleted the export regression tests (full-history keyset pagination, analysis bundle sampling, CSV streaming, Exports page UI). Candle-ingestion tests separately verify the 150-candle first bootstrap and retained 500-candle catch-up bound.

The operator reset regression uses local PGlite fixtures to verify that paper execution audit rows are removed before referenced trades, candle/market and strategy history are cleared, the EUR 2,000 system balance and baseline snapshot are created, and profile, watched-market, strategy-definition, agent-status, and emergency-stop rows remain. It does not connect to a production database.

## Dashboard and authentication

```powershell
node --test tests/dashboard.test.js tests/trade-history.test.js tests/auth.test.js tests/runtime-api-proxy.test.mjs tests/admin.test.js
node --test raspberry-pi/tests/auth-routes.test.mjs raspberry-pi/tests/runtime-bootstrap.test.mjs
```

These checks cover dashboard rendering/polling, trade-history display and query construction, login/session behavior, protected pages, the same-origin proxy, and the absence of dashboard execution controls.

## Syntax and patch checks

From the repository root in PowerShell:

```powershell
Get-ChildItem -Recurse -File -Include *.js,*.mjs |
  Where-Object { $_.FullName -notmatch '\\node_modules\\|\\.git\\' } |
  ForEach-Object {
    node --check $_.FullName
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
git diff --check
```

Tests, builds, syntax checks, and `git diff --check` are local evidence only. They do not prove a Vercel deployment, live Pi connectivity, Cloudflare routing, authentication configuration, or production database state.

## Live trading preparation tests (2026-12-19)

`raspberry-pi/tests/live-trading.test.mjs` (23 tests: private client signing, mode validation and service, live executor, LIVE path of the paper trading service), `tests/trading-mode-ui.test.js` (7 tests), plus additions to `runtime-config`, `data-api`, `paper-trading-repository` (PGlite with the 8.35 SQL), `runtime-api-proxy`, `trade-history` and `analytics-ui` tests. The Pi suite passed 558/558. No real Bitvavo call, no real database migration and no browser check were executed.

### AI Trader additions (2026-12-19)

The AI Trader limits quoted in the Phase 8.32 paragraph above are older; the current limits are in [RISK_MANAGEMENT.md](RISK_MANAGEMENT.md) (capital model) and [AI_TRADER_FLOW.md](AI_TRADER_FLOW.md). New tests, run with `node --test tests/ai-trader.test.mjs tests/ai-trader-trail-shadow.test.mjs` in `raspberry-pi/` (54 tests, all passing on 2026-12-19; the push-gate tests are part of `ai-trader.test.mjs`): cooldown list in the brief and `MARKET_IN_COOLDOWN`, reward/risk tolerance 1.4, a failed cooldown read does not stop a review, the weak-market push gate (pause at the limit, 3-hour resume, unknown breadth, gate off, `PUSH` log item, the model still asked), and the shadow replay of a trailing stop after the target. Not covered: the new SQL in `AiTraderRepository.readCooldowns` and `report-ai-trader-trail-shadow.mjs` ran only as read-only queries against the live database, not as repository tests; the falling-market simulation (`research-engine/scripts/ai-trader-sim`) is research code without tests.

### Emergency control (2026-12-19)

`node --test tests/emergency.test.js tests/agent-brain.test.js tests/dashboard.test.js` (popup tone, stop action, banner) and in `raspberry-pi`: `node --test tests/data-api.test.mjs tests/paper-trading-repository.test.mjs` (route permissions, stop-then-sell order, live phrase; append-only state history with PGlite).

### AI capital share (2026-12-19)

In `raspberry-pi`: `node --test tests/ai-capital-share.test.mjs tests/paper-trading-service.test.mjs tests/ai-trader.test.mjs` (share per situation, 3-hour hold, euro room, Risk Manager refusal and fail-open without a share, status `capitalShare`).

AI Trader weak-market entry block (2026-12-21): `node --test tests/ai-trader.test.mjs` in `raspberry-pi/` (66 tests, all passing; the focused set of 199 tests listed below also passed) and `node --test tests/dashboard.test.js tests/agent-brain.test.js tests/plain-language-regime.test.js tests/settings-strategies.test.js tests/project-setup.test.js tests/settings-ai-trader.test.js` in the repository root (91 tests, all passing). New tests: the gate needs both signals, can wait for clear hours, resets on a new weak reading and blocks on unknown data or a missing 6 h reading; `marketBreadth` carries the 6 hour reading; a weak market blocks every BUY while the review still runs, logs a `BLOCK` item and stores the signals in `review_context`; a strong market still buys; 0 switches it off; an open position can still be exited; the environment settings and their bounds; the dashboard badge. The effect on closed trades was computed read-only from the live database (43 closed AI trades, hourly candles of the watched markets). Not run: the full repository suite and the behaviour on the Raspberry Pi.

Profit floor switched on (2026-12-26): in `raspberry-pi/` `node --test tests/trend-pullback-strategy.test.mjs tests/strategy-watch.test.mjs tests/ai-trader.test.mjs tests/paper-trading-service.test.mjs tests/observed-exit-report.test.mjs` (191 passed) and in the root `node --test tests/dashboard.test.js` (49 passed). The floor tests now run on the real engine with the +6% and +11% steps.

Profit protection and observation (2026-12-21): `node --test tests/trend-pullback-strategy.test.mjs tests/ai-trader.test.mjs tests/observed-exit-report.test.mjs tests/strategy-watch.test.mjs tests/paper-strategy-engine.test.mjs tests/position-exit-policy.test.mjs` in `raspberry-pi/` (all passing on 2026-12-21: 194 tests in `raspberry-pi/` including `ai-trader-trail-shadow` and `paper-trading-service`, and 91 tests in the repository root including `settings-ai-trader`) and `node --test tests/dashboard.test.js tests/agent-brain.test.js tests/plain-language-regime.test.js tests/settings-strategies.test.js tests/project-setup.test.js` in the repository root. New tests: the tiered trail (+6% and +10%), the profit floor at +3% and +5% on the live price, no floor on a stale quote or without a stored high-water mark, OBSERVE verdicts only for positions of other strategies and never as a signal, the brief section and prompt, a full review that stores OBSERVE and keeps it out of the activity list, the exit report maths and its read-only query. The report query was also run read-only against the live database (SELECT, adapted to the existing SHADOW items) to check column names. The replay (`research-engine/scripts/trend-pullback/replay-exits.mjs`) reproduced the old behaviour exactly (+€150 and +€240) with the new rules switched off. Not run: the full repository suite, and the report script itself against the live database (no OBSERVE rows exist before the deployment).

ADJUST audit fields (2026-12-20): `node --test tests/ai-trader.test.mjs` in `raspberry-pi/` (58 tests, all passing on 2026-12-20). The new test checks that a rejected and an accepted ADJUST store the proposed and the current target and stop, and that the executed signal is unchanged. Only this file was run; the other suites were not run for this logging-only change.

### Strategies page, emergency buttons, live view (2026-12-19)

`node --test tests/dashboard.test.js tests/project-setup.test.js tests/trading-mode-ui.test.js` (Strategies page and menu, only-fitting emergency buttons, global hidden rule) and in `raspberry-pi`: `node --test tests/data-api.test.mjs` (live cutoff passed to the unscoped lists).

### Exit checks between ingestion batch waves (2026-12-21)

`node --test tests/market-data-ingestion.test.mjs tests/runtime-cycle.test.mjs tests/runtime-scheduler.test.mjs` in `raspberry-pi/` (57 tests, all passing on 2026-12-21). New tests: the checkpoint runs before each wave of two candle batches (25 markets give 3 checkpoints) and never while a candle request is in flight; a failing checkpoint becomes a warning and ingestion completes; ingestion without a checkpoint is unchanged and a non-function checkpoint is rejected; the runtime cycle passes the pending exit check to candle ingestion. Not tested: behaviour on the real Pi under load (no benchmark was run).

### Market phase (2026-12-21)

`raspberry-pi/tests/ai-trader-market-phase.test.mjs` (phase parsing, freshness, history, which strategies are restricted), the market phase tests in `raspberry-pi/tests/ai-trader.test.mjs` (validation, storage, push off in LATE and RISK_OFF, stale phase ignored, status) and `raspberry-pi/tests/paper-trading-service.test.mjs` (RISK_OFF stops Trend Pullback and Squeeze Breakout, not Deep Dip; LATE, a stale or unknown phase and a failing source restrict nothing), plus `tests/dashboard.test.js` (card, header badge, push badge, buy-watch BLOCKED). Layout checked by screenshot at 1440, 820 and 390 px wide on a static copy of the card markup, not on the live dashboard.


### Trend Pullback phase pause at 70% (2026-12-29)

`raspberry-pi/tests/ai-trader-market-phase.test.mjs` (new test: 70% and above pauses, below does not, unknown keeps the pause, LATE pauses nothing, Squeeze Breakout unchanged, list of restricted strategies). Run with `ai-trader.test.mjs` and `paper-trading-service.test.mjs`: 175 passing; `tests/dashboard.test.js`: 49 passing. `tests/agent-brain.test.js`: 19 of 20; "animations are gated on running states" fails identically on the unchanged previous commit (not caused by this change). Not tested: the dashboard texts in a browser.

# SSD storage and database move (2026-12-25)

Automated: `raspberry-pi/tests/system-metrics.test.mjs` (6 tests, 2 new: the SSD is reported only when its path is a separate mount point, and an unmounted or missing SSD gives `null` instead of the SD card's numbers) and `tests/dashboard.test.js` (49 tests: SSD usage, sizes and meter). `raspberry-pi/tests/data-api.test.mjs` (27) and `tests/project-setup.test.js` (20) pass unchanged.

Manual, on the Pi (results in [OPERATIONS_LOG.md](OPERATIONS_LOG.md) and [POSTGRES_SSD_MIGRATION.md](POSTGRES_SSD_MIGRATION.md)): `pg_dump` backup and `pg_restore --list` check, `diff -r` of old and new data directory (identical), row counts of positions, trades and portfolios before and after (equal), 1.2 GB write and read stress test with `get_throttled` polling (`0x0`), SD card write load before and after (2.30 MB/s to 0.01 MB/s), SD and SSD speed comparison, and a reboot test (SSD mounted by itself, PostgreSQL started after the mount, runtime and first cycle clean, open position intact). Not covered: SSD SMART health (no `smartmontools`), a boot with the SSD unplugged, a power loss.


## Turn-risk measurement (2026-12-26)

`raspberry-pi`: `node --test` 638/638 passed (includes the rating, the market pulse and the `turn_warning` query). Root: `node --test` 860 of 862 ran tests passed; the two failures (Agent Brain animation CSS, iPad header media query) fail the same way without this change. `npm run build` passed.
