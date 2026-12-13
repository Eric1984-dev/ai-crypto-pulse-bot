# Strategy Gates and Plain-Language Dashboard

**Date:** 2026-12-13
**Mode:** Local code, test and documentation changes; read-only evidence from earlier analysis turns
**Scope:** Mean Reversion entries, XSMOM regime gate, per-market loss cooldown, dashboard summary and wording
**Status:** Not deployed. Pi runtime and Vercel dashboard rollouts are operator-managed and unverified.

## Purpose

Earlier read-only analysis of the paper results from 2026-12-02 to 2026-12-13
(45 SELL rows, 40 positions, net -130.51 EUR; gross wins +27.20, gross losses
-157.73) found that:

- Mean Reversion 15m lost money on every replayed subgroup (net -47.55 EUR,
  profit factor 0.24, 18 positions).
- XSMOM traded only while BTC and ETH were below their daily EMA50 and lost
  58.06 EUR net (16 SELL rows, 14 positions); Donchian already refuses to
  trade in that regime.
- Four re-entries within 24 hours after a losing exit all lost (-33.16 EUR).

The goal is to remove those three loss sources while keeping the remaining
strategies active, and to make the dashboard readable for a non-technical user.
Nothing here claims to make the bot profitable.

## Functional changes

1. **Mean Reversion 15m: no new entries.**
   `MEANREV_ENTRIES_ENABLED = false` in `paper-strategy-engine.mjs`. When the
   RSI, volume and reversal conditions would have produced a BUY, the engine
   returns HOLD with reason `MEANREV_ENTRIES_DISABLED` and the same indicators,
   so the strategy stays visible in the decision log. Positions it already
   holds keep `MEANREV_POSITION_HELD` and the unchanged stop-loss/trailing exits.
   `meanRevPortfolioReserve` is `0` (was 900), so the reserved budget is no
   longer subtracted from the other strategies' available balance.
2. **XSMOM regime gate.** The BTC/ETH daily-EMA50 calculation was extracted from
   `analyzeDonchianStrategy` into `assessBtcEthRegime` and is shared by Donchian
   and XSMOM. Donchian output is unchanged. XSMOM now returns HOLD
   `BTC_ETH_REGIME_OFF` (regime off) or `BTC_ETH_REGIME_DATA_UNAVAILABLE`
   (BTC or ETH missing or not eligible) instead of `XSMOM_TOP_5` BUY. The gate
   sits only on the entry branch (rank <= 5): the rebalance clock, held
   positions, `XSMOM_OUTSIDE_TOP_8` exits and the existing JSON of the
   `XSMOM_REBALANCE_NOT_DUE` decision are unchanged. The two regime reasons add
   the regime indicators to the decision.
3. **24-hour loss cooldown.** `lossCooldownMs = 24 h` in
   `PAPER_TRADING_RULES`. `listCooldowns` now also returns `lossExit`: the
   latest SELL with `realized_pnl < 0` per market (`COOLDOWN_SQL`, same table,
   no schema change). `getBuySkipReason` rejects a BUY with the existing
   `COOLDOWN_ACTIVE` inside that window. The in-memory map is also updated when a
   losing exit happens in the same cycle (automatic exits and AI SELL
   decisions). The ordinary 1-hour and 30-minute cooldowns are unchanged. A
   repository result without `lossExit` is treated as empty; a non-`Map` value
   fails closed with `PAPER_TRADING_COOLDOWN_DATA_INVALID`.

## Dashboard changes

- **At a glance** section (below the unchanged KPI block): is the bot trading
  and why not, market trend, active strategies, paused strategies, open
  positions, result today, result in the last 7 days, last trade, and last
  refused trade with its reason in plain English.
- **Inactive strategies hidden:** Mean Reversion moved out of "Current
  strategies" into a separate, collapsed "Switched-off strategies" panel. The
  active list no longer mentions it.
- **Plain language:** new `js/plain-language.js` maps reason, exit and
  execution-reason codes (for example `BTC_ETH_REGIME_OFF`,
  `MAX_POSITION_LOSS_EXIT`, `ATR_TRAILING_EXIT`, `COOLDOWN_ACTIVE`) and strategy
  versions to sentences. Recent trades show `Reason: ...` instead of the old
  technical "Exit Rule" lines. Unknown codes fall back to a generic sentence
  and never expose a raw code in the summary.
- **Modern theme (dashboard only):** new `css/dashboard-modern.css`, loaded after
  `styles.css` and scoped to `body.dashboard-modern`, so other pages and the
  existing CSS tests are untouched. It adds a glass-style card look, a 12-column
  desktop grid (KPIs beside "At a glance", Agent Status beside Portfolio
  history), a translucent header and a calmer activity strip. The Agent Brain
  artwork, markup and animations are unchanged; only its frame is restyled to
  blend into the card. Checked with headless Edge screenshots of a local preview
  page with sample data at 1440 px and 500 px width (not on live data, not in
  Safari or Firefox).
- **Required KPIs unchanged:** Portfolio Value, Total P&L, Daily P&L, Win Rate,
  Open Positions and Paper Trades remain visible; Available Balance and Tracked
  Markets remain in the collapsed detail section; no AI Decisions KPI.
- **Additive data-API fields** on the existing `GET /api/v1/dashboard-data`
  (no new route, so the Vercel function count is unchanged): `portfolio.weeklyPnl`,
  `latestRejectedTrade`, `tradingRegime`. The two optional reads are bounded
  `LIMIT 1` lookups on existing indexes and fail soft (`null` plus a
  `dashboard_optional_read_failed` log); the weekly value reuses the existing
  portfolio-metrics scan.
- **Language:** all new text is English. `UI_LANGUAGE_STANDARDIZATION_REPORT.md`
  standardized the UI on English, so the Dutch example sentences in the request
  were rendered as English equivalents (see Open points).

## Files changed

Runtime:
`raspberry-pi/src/services/paper-strategy-engine.mjs`,
`raspberry-pi/src/services/paper-trading-service.mjs`,
`raspberry-pi/src/repositories/paper-trading-repository.mjs`,
`raspberry-pi/src/repositories/dashboard-repository.mjs`.

Dashboard: `dashboard.html`, `js/dashboard.js`, `js/plain-language.js` (new),
`css/styles.css`, `css/dashboard-modern.css` (new).

Tests: `raspberry-pi/tests/paper-strategy-engine.test.mjs`,
`raspberry-pi/tests/paper-trading-service.test.mjs`,
`raspberry-pi/tests/paper-trading-repository.test.mjs`,
`raspberry-pi/tests/dashboard-repository.test.mjs`, `tests/dashboard.test.js`.

Documentation: `CHANGELOG.md`, `docs/CHANGELOG.md`, `docs/STRATEGY_CHANGELOG.md`,
`docs/OPERATIONS_LOG.md`, `docs/RISK_MANAGEMENT.md`, `docs/API.md`,
`docs/ARCHITECTURE.md`, `docs/KNOWN_ISSUES.md`, and this report. No migration,
`DATABASE.md` or environment change was needed.

## Test changes

- Engine: XSMOM BUY tests now include bullish BTC/ETH fixtures; the two Mean
  Reversion BUY assertions now expect HOLD `MEANREV_ENTRIES_DISABLED` with
  unchanged indicators. New tests cover XSMOM regime off (BTC and ETH
  separately), missing/stale BTC or ETH data, unchanged held-position exits, and
  Mean Reversion position management.
- Service: the three tests that exercised Mean Reversion BUY sizing against the
  900 EUR reserve were replaced by one test asserting
  `MEANREV_BUDGET_EXHAUSTED` with a zero reserve, and the "regular strategies
  leave 900 EUR untouched" test now expects the full 2,000 EUR balance. The
  Mean Reversion fee/cooldown/quote-budget mechanics are no longer reachable and
  therefore no longer tested at service level. New tests cover the loss
  cooldown at 23 h (blocked) and 25 h (released), missing `lossExit` data, and
  invalid `lossExit` data.
- Repository: the cooldown test now creates `side` and `realized_pnl` and
  asserts `lossExit` (loss vs. win vs. break-even vs. BUY rows).
  `dashboard-repository` has one new test for `weeklyPnl` (7-day window),
  `latestRejectedTrade` and `tradingRegime`.
- Dashboard: the strategy overview test now expects Mean Reversion only in the
  switched-off panel; exit-rule assertions use the plain `Reason:` text; new
  tests cover the glance values, stopped/emergency/unknown/empty states, unknown
  reason codes, and plain-language coverage of every execution and audit reason.

## Tests executed

`node --test` per file (project rule: smallest covering set):

| File | Result |
|---|---|
| `raspberry-pi/tests/paper-strategy-engine.test.mjs` | 21 passed, 0 failed |
| `raspberry-pi/tests/paper-trading-service.test.mjs` | 70 passed, 0 failed |
| `raspberry-pi/tests/paper-trading-repository.test.mjs` | 25 passed, 0 failed |
| `raspberry-pi/tests/dashboard-repository.test.mjs` | 21 passed, 0 failed |
| `raspberry-pi/tests/data-api.test.mjs` | 19 passed, **2 failed** |
| `tests/dashboard.test.js` | 33 passed, 0 failed |
| `tests/agent-brain.test.js` | 8 passed, 0 failed |
| `tests/project-setup.test.js` | 19 passed, 0 failed |

The request named the first three files. `dashboard-repository` and
`dashboard.test.js` were added because the dashboard payload and page changed
(AGENTS.md section 13); `data-api` because it serves that payload; `agent-brain`
and `project-setup` because they read `dashboard.html`.

The two `data-api` failures (`exportCounts.recommendations` expected 3, got 2;
Mean Reversion `entryMakerFeeRate` expected 0.0015, got 0.0025) fail
identically on an unmodified checkout of the previous commit `9ac274a`, which
was verified in a temporary worktree (since removed). They are unrelated to these
changes and were not fixed here.

Not run: the full suites, browser/visual checks of the new dashboard section
(no browser run was possible here, so layout and wording were verified only
through DOM-level tests and CSS review), any Pi or production check.

## Impact on trade frequency (from the earlier analysis, not a forecast)

Based on the 45 SELL rows from 2026-12-02 to 2026-12-13, all taken while BTC and
ETH were below their daily EMA50:

- Mean Reversion off: 18 SELL rows (40%) disappear; gross loss -62.80 and gross
  profit +15.24 disappear with them (56% of all gross profit).
- XSMOM regime gate: 16 SELL rows (36%, 14 positions) disappear (-61.32 / +3.25).
  Over a full regime cycle roughly half of XSMOM's entries remain (regime on for
  52 of 111 days observed); that share is an observation, not a prediction.
- Loss cooldown: 4 positions (10%, -33.16) disappear, but all four overlap the
  two changes above, so its incremental effect on that sample is about zero.
- Together only EMA 1h would have remained: 11 SELL rows (-76% of trades), gross
  loss -33.61, gross profit +8.71. While the regime stays off, expect roughly
  five EMA positions per week and no Donchian or XSMOM entries.

These changes reduce losses; they do not create profit and do not make the
roughly 10 EUR per week target reachable by themselves. No strategy has shown a
positive realized expectancy.

## Impact on strategy behavior

- Mean Reversion: manages existing positions only; makes no new entries.
- XSMOM: identical to before while BTC and ETH are both above their daily EMA50;
  HOLD otherwise (no forced exit of positions already held).
- Donchian, EMA, Inventory Scalper: logic unchanged. They are affected only by
  the new loss cooldown, which applies to every strategy and market.
- Stops, targets, exits, position sizing and the other risk rules are unchanged.
  The regular-strategy exposure cap of 1,100 EUR is unchanged, so the freed
  reserve does not let the other strategies invest more.

## Risks

- **Not deployed or verified on the Pi.** All results are local tests.
- **Stored Mean Reversion BUY decisions** created before the Pi runs this code
  can still be executed once within the decision-staleness window, because the
  executor has no separate disable check. A new audited reason code would need a
  migration, which the request excluded.
- **Cooldown scope:** any SELL leg with negative `realized_pnl` starts the
  24 hours, including the final leg of a position that was partly sold at a
  profit; evidence for the cooldown is thin (4 cases).
- **Dashboard strategy lists are static** in `js/plain-language.js` and can drift
  from `MEANREV_ENTRIES_ENABLED` if one is changed alone.
- **Weekly P&L** is realized profit from closed trades over a rolling 7 days; it
  excludes open positions and is not a calendar week.
- **Regime dependence:** XSMOM and Donchian stay idle while BTC or ETH is below
  its daily EMA50, as they have since mid-October.

## Rollback

- Mean Reversion: set `MEANREV_ENTRIES_ENABLED = true` and
  `meanRevPortfolioReserve` back to `900`, then restore the previous tests.
- XSMOM gate: remove the `assessBtcEthRegime` branch in the XSMOM entry path.
- Cooldown: set `lossCooldownMs` to `0` (the check then never blocks) or revert
  the `COOLDOWN_SQL`/service change; no data was written, so nothing needs undoing.
- Dashboard: revert `dashboard.html`, `js/dashboard.js`, `css/styles.css` and
  delete `js/plain-language.js`; the added API fields are ignored by older pages.
- Simplest: revert the commit that contains these changes. No migration was run.

## Open points

1. **Dutch vs. English:** the request's example texts were Dutch, but the UI is
   standardized on English. The wording lives in `js/plain-language.js` plus a
   few strings in `dashboard.html`; switching language is a text-only change if
   wanted.
2. **Strategy Changes table:** `AI_Crypto_Bot_Strategy_Changes` is not written
   by the runtime and production writes were not authorized, so the change is
   recorded in `docs/STRATEGY_CHANGELOG.md` and `docs/OPERATIONS_LOG.md` instead.
3. **Freed budget:** to let the other strategies use the former 900 EUR reserve,
   `regularPortfolioReserve` would have to change; that was outside the request.
4. **Pre-existing failing tests** in `data-api.test.mjs` (see above).
5. **Rollout:** Pi runtime first, then Vercel static files; neither was done.
   Check the next analysis runs for `MEANREV_ENTRIES_DISABLED`,
   `BTC_ETH_REGIME_OFF` on XSMOM decisions and `COOLDOWN_ACTIVE` audit rows.
