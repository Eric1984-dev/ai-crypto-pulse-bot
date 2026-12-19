# Changelog

All notable project changes should be documented here.

---

## [Unreleased]

- Live view starts clean: in LIVE mode the lists that are not tied to a portfolio start at the moment the operator went live, so nothing from the paper period shows: the AI decision list and history, the AI Trader reviews and activity panel, and the analytics history. Portfolio data (positions, trades, snapshots, analytics figures) was already separate per mode. In PAPER mode nothing is cut off. The footer shows a red REAL MONEY badge in live mode. New optional `since` filters in `AiDecisionsRepository.listRecent/listHistory`, `DashboardRepository.getAnalyticsRunHistory/getLatestAnalyticsRun` and the AI Trader status; no schema change.
- New Strategies page (menu item "Strategies"): the strategy overview moved there from the dashboard and the on/off switches moved there from Settings (one Switch on/off button per strategy). `strategies.html` is a protected page; no new API route.
- Buttons: a `hidden` button is now really hidden (a button style used to override it, so both the enable and disable push buttons and other paired buttons could show at once). Emergency control shows only the fitting buttons: while trading runs, "Stop all trading" and "Sell all"; while stopped, only "Resume trading" (in the banner at the top). "Sell all" is tinted like the Sell now buttons: green when the total result after exit costs is positive, red when negative.
- New Live Guide page (menu item "Live Guide", `live-guide.html`): plain step-by-step explanation with icons of how to go live, how to add money later (stop, close positions, deposit, reset, resume), what the reset does, how to take money out, the emergency buttons and how to go back to paper. Static page, no new API route.
- Emergency control: new `PUT /api/v1/emergency` on the Pi (operator + CSRF; forwarded by the existing dashboard proxy, no new Vercel function) with actions `stop` (EMERGENCY_STOP: no strategy opens a new position, paper or live), `resume`, `preview_sell_all` (every open position of the active mode with its result after fee and slippage; nothing happens) and `sell_all` (stops first, then sells everything; LIVE needs the typed phrase SELL ALL). Dashboard: buttons and a popup in the Emergency State panel (total in green or red), a red banner at the top while trading is stopped, and in the agent brain all strategy lobes show STOPPED or PAUSED. Candles and market data keep being collected; open positions keep their stop and exit rules unless sold. History in `AI_Crypto_Bot_Emergency_State` (no schema change; the paper writer already has INSERT). Also rewrote the outdated AI Trader paragraph in docs/RISK_MANAGEMENT.md.
- Capital share per market for the AI Trader (paper and live alike): the AI may hold at most 75% (strong market, under 40% of liquid markets down over 24 h), 65% (mixed) or 55% (weak, 55% or more down) of the starting capital, so the other four strategies keep room in their own kind of market (Crash Rebound and Deep Dip in weak markets, Trend Pullback in strong ones). The AI always keeps the largest share. The size per position still comes from Settings (Trade size), so the number of AI positions follows it (EUR 75: 10 / 8 / 7 positions of EUR 1,000). A change of market situation counts only after 3 hours; unknown breadth counts as mixed. Only new purchases are refused (reason `STRATEGY_POSITION_LIMIT`, no schema change); open positions are never sold because of it. The AI brief shows the remaining room as its budget, the MARKET badge hover text shows the share, and `aiTrader.capitalShare` in `GET /api/v1/dashboard-data` carries situation, share and room in euro. The percentages are fixed in code (`ai-capital-share.mjs`); no setting or `.env` line.

- Dashboard: two small badges at the top (under the Raspberry Pi bar) show the market situation (STRONG, MIXED or WEAK with the share of liquid markets down over 24 hours, as of the last AI review) and whether the AI Trader's experiment push is ACTIVE, PAUSED, GATE OFF or the AI is off. Hover text gives the reason. The Pi status (`aiTrader` in `GET /api/v1/dashboard-data`) carries a new read-only `pushGate` object (`enabled`, `paused`, `limit`, `downPercent`, `markets`, `situation`, `reason`, `evaluatedAt`; null until the first review after a restart). No schema change, no new route.

- AI Trader, weak-market gate for the experiment push (paper and live alike): while 55% or more of the liquid watched markets are down over 24 hours, the brief no longer carries the "experiment" clause that asks for the best moderate-conviction pick after three reviews without a buy. The model is still asked every review and may propose a buy by itself; the Risk Manager is unchanged. The push resumes only after the breadth has stayed below the limit for 3 hours; unknown breadth also pauses it. Each pause is logged as a `PUSH` item in the run ("Push paused: 62% of 130 liquid markets are down over 24h (limit 55%)"). Setting `AI_TRADER_PUSH_PAUSE_DOWN_PERCENT` (default 55, 0 = off, documented in `.env.example`). Evidence: on the live trades of 16-19 December the gate would have blocked 1 of 26 AI trades; in a replay with a no-skill stand-in it roughly halves the loss per week over falling and sideways weeks. No schema change.
- AI Trader: the brief now lists the markets that are in cooldown (any trade within the last hour, a losing sell within the last 24 hours) with the time left, and a proposal for such a market is rejected as `MARKET_IN_COOLDOWN` instead of dying at the Risk Manager. Before, 7 of 41 entry signals in three days were lost to a cooldown. New read-only query `AiTraderRepository.readCooldowns` (no schema change); a failed read never stops a review. The Risk Manager rules are unchanged.
- AI Trader: the validator accepts a reward/risk of 1.4 or better (the prompt still asks for 1.5). Before, proposals at about 1.47 were rejected (8 of 49 in three days). Target and stop ranges are unchanged.
- AI Trader shadow test (record and compare only, no trading): `npm run report:ai-trail` (read-only) lists every sale at the target and what a trailing stop after the target (3% below the highest price, never below 3% under the target, 24 h window) would have returned instead. The real exit rules are unchanged. Method and first numbers: `docs/reports/AI_TRADER_ANALYSIS_AND_FALLING_MARKET_TEST_2026-12-19.md`.
- Research: `research-engine/scripts/ai-trader-sim/sim.mjs` stress-tests the mechanics of the AI Trader (push, plan, size, slots, cooldowns, costs, daily 5% and portfolio 15% limits) in falling, sideways and rising weeks with a stand-in selector. Research only.

- Settings → Trade size: the euro size of one position (default EUR 150) is set separately for paper and live (`GET/PUT /api/v1/trade-size`, allow-listed in the Vercel proxy, file `~/.cryptopulse/trade-size.json`). In live it is also the largest single order, so the old "Largest single order" field and the "Largest live capital" cap were removed from the Bitvavo block: live trades with the Bitvavo EUR balance (or a smaller amount you type). A position smaller than a third of the trade size is not opened. The bot still decides by itself how many positions it opens, from the usable capital.
- Dashboard: the detailed P&L section shows Locked Profit (realized profit the bot never trades with) and Usable Capital.

- Capital model (paper and live): the per-strategy and overall position limits and the separate strategy budgets are gone. The bot may now use the whole starting capital of the active portfolio (paper EUR 2,000 today; live the amount taken over from Bitvavo), in positions of EUR 150 each (a position below EUR 50 is not opened), and decides only by usable capital. Realized profit is locked and never used: usable capital = starting capital minus what is invested, never more than the cash that exists (after losses the cash is the limit). Example: start 1500, profit 15 -> 1515 in cash, 1500 usable. The AI Trader uses the same usable capital instead of its own EUR 1,550 budget. Safety ceiling stays at 60 open positions. The default live order cap is now EUR 150 (an order cap saved earlier on the Settings page, 50, stays until you change it). The "Open positions per strategy" settings card, `/api/v1/strategy-limits` and its proxy entry were removed again.


- Live trading preparation (nothing activated, nothing committed or deployed): the app can now switch between PAPER and LIVE (real money on Bitvavo) from a card on the Settings page. PAPER stays the default; LIVE needs `ENABLE_LIVE_TRADING=true` plus Bitvavo keys in the Pi `.env`, the typed phrase `START LIVE TRADING` and a risk acknowledgement. Live has its own portfolio and profile, a Bitvavo balance take-over / reset, caps (`LIVE_MAX_CAPITAL_EUR` 250, `LIVE_MAX_ORDER_EUR` 50), an order log that blocks new buys while an order is unresolved, and a red banner, badge, frame and `LIVE ·` title on every page. Migration `raspberry-pi/migrations/phase-8.35-live-trading-preparation.sql` is written but NOT applied. New route `GET/PUT /api/v1/trading-mode` (also allow-listed in the Vercel proxy; no new function). See `docs/LIVE_TRADING_RUNBOOK.md` and `docs/reports/LIVE_TRADING_PREPARATION_2026-12-19.md`. `ETH-Grid-Bot/` is git-ignored.

- AI Trader usage and limits: a new dashboard panel shows requests and tokens today against their limits (with warning colours), cost, last/next request, a 7-day history and the model's latest market view. Settings → "AI Trader limits" changes the maximum requests per day and the scan/review intervals without touching the Pi (new `PUT /api/v1/ai-trader-settings`, stored append-only in `AI_Crypto_Bot_AI_Trader_Settings`, part of migration 8.32; the Vercel proxy forwards only this path and the strategy switch). The claude-cli provider now runs without tools/skills/MCP and its systemd unit may write the CLI's config folders.
- AI Trader (new, **off by default**): a language model (Anthropic API or the `claude` CLI on the Raspberry Pi) reads a compact market brief about hourly, proposes paper trades with their own target, stop and maximum holding time, reviews open AI positions and may tighten a stop, move a target or exit. Proposals are validated (known markets, bounds, reward/risk, confidence ≥ 70) and stored as signals; a deterministic engine strategy (`4.0.0-ai-trader`) turns unexpired signals into BUY/SELL decisions, so the Risk Manager and paper executor stay the only path to a trade (5% positions from a separate €400 budget, at most three, outside the shared €1,500 budget). It has its own Settings switch (off = no model calls, no tokens), daily call/token/cost caps, a lobe in the Agent Brain ("AI ACTIVE" / "THINKING" / "OFF" / INACTIVE) and a row plus details on the dashboard. **Needs migration** `raspberry-pi/migrations/phase-8.32-ai-trader.sql`; configuration via `AI_TRADER_*` and `ANTHROPIC_API_KEY` in the Pi `.env`. Report: docs/reports/AI_TRADER_2026-12-16.md.
- Settings: each strategy can be switched on or off (Settings → Strategies). A switched-off strategy is INACTIVE: it opens no new positions, the dashboard buy watch, strategy list and "Is the bot trading?" list mark it INACTIVE, and the Agent Brain greys its lobe out, crosses it out and stops its pulses. Positions it already holds stay open and are closed by its normal exits and stops.
  - Backend: `GET`/`PUT /api/v1/strategy-switches` (admin/operator session, CSRF), `strategySwitches` in the dashboard data, the analysis skips switched-off strategies and the Risk Manager refuses their BUYs (`STRATEGY_DISABLED`); unreadable switches fail safe (no new positions). The Vercel proxy forwards PUT for this path only, so there is no new function.
  - **Needs migration** `raspberry-pi/migrations/phase-8.31-strategy-switches.sql` (new append-only table, new audit reason, paper-role grants); see the Pi migration runbook. Without it every strategy stays enabled and a switch cannot be saved.
- Squeeze Breakout 1d (`3.6.0-squeeze-breakout`) is the fourth paper strategy. After 17 pattern families and a regime-gated candidate were tested and rejected, one idea survived: when Bitcoin trades in a tight 7-day range (at most 6%) and closes above its 5-day high, it buys the five most-traded coins in the first hour.
  - Small and separate: 6% positions, its own €650 reserve, five slots outside the regular seven, 6% hard stop, 10-day time stop. The global limit of nine open positions and the drawdown blocks still apply.
  - Replay with the real engine for all four strategies: €675 (2025, +€221 against €454 without it) and €486 (2026, +€57 against €429), positive in every neighbouring setting of the research harness. It fails the "not dependent on top trades" rule in 2026 (one breakout earned +€174), which is why it stays small. See `docs/reports/SQUEEZE_BREAKOUT_STRATEGY_RESEARCH_2026-12-16.md`.
  - Dashboard: buy-watch row and details, strategy list, a fourth Agent Brain lobe and plain-language texts. New API fields `squeezeBreakoutWatch` and `strategyAllocations.squeezeBreakout`. No migration. The Raspberry Pi needs a pull and a runtime restart.
- Research documented without code change: the 17 pattern families and the regime-gated "Relief-Rally Laggard" were rejected (`EXTRA_STRATEGY_PATTERN_RESEARCH_2026-12-16.md`, `REGIME_STRATEGY_RESEARCH_2026-12-16.md`).

- Risk Manager: positions are 15% of portfolio value (was 10%), and all strategies together may hold €1,500 of open entry value (was €1,100). The operator decided this on 2026-12-14.
  - In the real-engine replay the trades are the same (93 in 2025, 81 in 2026).
  - Profit rises from +€295.90 to +€446.37 (2025) and from +€424.13 to +€574.48 (2026).
  - The largest drawdown rises from 4.3% to 6.4% (2025) and from 6.3% to 9.0% (2026).
  - A 20% position size was rejected: only +€15 more in 2026, for a 10.9% drawdown.
  - The daily (5%) and portfolio (15%) drawdown stops are unchanged.
- Last research round for an extra strategy: none qualifies, so nothing is added and no migration is needed. It tested 14 classic indicators (RSI, MACD, Bollinger, Stochastic, Supertrend, DMI, EMA crosses) on 1h, 4h and 1d bars, a machine-learning ranking model, daily reversal and momentum baskets, BTC/ETH rebalancing, 1-minute pump signals and a USDC/EUR triangle. The closest candidate is a daily EMA 9/21 crossover with one slot. In the real-engine replay it added +€104 (2025) and +€215 (2026), but without its three best trades it loses, it raises the largest drawdown to 11–14%, and it trades about 1.5 times a month. See `docs/reports/LAST_ATTEMPT_STRATEGY_RESEARCH_2026-12-15.md`.
- Research for a fourth strategy that trades nearly every day found none that qualifies. It tested oversold rebounds, limit-order execution, lower costs, the listing effect, top gainers and early pump signals. See `docs/reports/DAILY_FOURTH_STRATEGY_RESEARCH_2026-12-14.md`.

- Agent Brain: while candles load, the rim label "LOADING CANDLES" is larger, in the status color with a glow and a slow pulse, on a wider arc. The strategy names in the brain use the same colors as their buy-watch descriptions (Crash Rebound orange, Deep Dip blue, Trend Pullback purple).
- Runtime: a delisted market no longer slows every cycle. Since 14:06 on 2026-12-14 Bitvavo answered HTTP 400 (errorCode 205, "market parameter is invalid") for HEI-EUR, MOVR-EUR and GLMR-EUR; each failure queued its interval for a retry, so every cycle ingested all six intervals (~320 s), overran the next slot and analysis ran only every 10 minutes. The Bitvavo client now maps errorCode 205 to `MARKET_NOT_FOUND`, the ingestion result counts these as `marketNotFound`, and the scheduler does not retry an interval whose only failures are such markets. The three markets are disabled in `AI_Crypto_Bot_Watched_Markets` (see OPERATIONS_LOG) and removed from `config/markets.js`. Mobile: the Agent Brain uses the full card width and fades only its outer rim.
- Dashboard: the Agent Brain is larger (up to 640 px; the status card now takes half the row next to the crash watch) and shows candle ingestion. Each runtime cycle first loads candles (status `ACTIVE`), then analyses (`ANALYZING`), then trades; on the hourly slot (1m, 5m, 15m and 1h candles) ingestion alone can take longer than five minutes, so the next analysis appears late and the following five-minute slot is skipped (the scheduler never runs cycles in parallel or catches up). While a cycle is running and its analysis has not landed yet, the ring now reads "LOADING CANDLES", the core says "CANDLES IN", and a loading wave runs around the market ticks. `GET /api/v1/agent-status` adds `cycleStartedAt` while a cycle runs. The market trend, the Trend Pullback hold note and its BLOCKED summary now show Bitcoin's price and its 6-day (144-hour) average; `tradingRegime` carries `btcClose` and `btcAverage`. No new route, no migration, no trading change.
- Dashboard: the Deep Dip and Trend Pullback details are complete. Each now has a checklist with ✓/✗/? per buy condition. For Deep Dip these are the 18% drop in 12 hours, no market-wide crash (how many coins are at −18% now, against the limit of 4), and a free slot (x of 4 positions). Trend Pullback gets the free-slot check (x of 5). Each also shows what "liquid" means (€200k turnover in 24 hours, spread at most 0.25%) and its exits (Deep Dip: +6% on a closed 15-minute candle, 48 hours, 15% hard stop; Trend Pullback: 4% trailing stop, 144 hours, 6% hard stop). The Deep Dip list no longer stays empty below 12%: it shows the deepest drop of a liquid coin with a note, and both lists say when there is nothing to show. The old Deep Dip text "at most four at a time" mixed up the position limit and the crash guard. `deepDipWatch` and `trendPullbackWatch` carry these rules, and `deepDipWatch.triggeredCount` comes from the engine's `simultaneousTriggers`. No new route, no migration, no trading change.
- Daytrade research: no short-horizon strategy qualifies, so nothing is added. Tested: hour and weekday seasonality, liquidity sweeps, VWAP stretch, up-day pullbacks, flush rebounds (600 settings) and Flash Dip (a liquid coin −12% in 6 hours, +3% target). Flash Dip lost in the 2025 real-engine replay in every variant (15m −€66.67, 1h −€43.72, with a BTC guard −€14.82 to −€57.05). The three active strategies made +€295.90 (2025) and +€424.13 (2026) in the same replay. See `docs/reports/DAYTRADE_STRATEGY_RESEARCH_2026-12-14.md`; the ideas are in `docs/STRATEGY_RESEARCH_REGISTER.md` and the scripts in `research-engine/scripts/daytrade/`. No runtime change.
- Agent Brain: a new analysis now plays a 9-second scan burst (radar sweeps, a shockwave from the core, a flash around the market ring, "NEW SCAN" in the core), and the ring shows the time of the latest scan. ANALYZING lasts only about 5 to 10 seconds per cycle, so the 15-second status poll usually missed it. The burst follows a real new analysis (the newest buy-watch `evaluatedAt`, at most 3 minutes old) seen while the page is open; opening the dashboard never triggers it, and STOPPED and UNKNOWN stay static.
- Agent Brain redesign: the PNG circuit board is replaced by a vector "neural cortex" that shows live data. The core shows the Agent Status and the Emergency State; three lobes show how close Crash Rebound, Deep Dip and Trend Pullback are to a buy (the buy-watch progress); the outer ring has a tick per tracked market, and open positions light up with symbol and P&L, wired to their strategy. PAUSED draws an amber ring, EMERGENCY_STOP a red hazard octagon. Movement is still driven only by the stored Agent Status (ANALYZING adds a radar sweep); STOPPED and UNKNOWN stay static, and reduced motion removes all movement. `assets/agent-circuit-board.png` is removed. No API or database change.
- Remove the code of the retired paper strategies. Only Crash Rebound 1h (`3.3.0-crash-rebound`), Deep Dip 15m (`3.4.0-deep-dip`) and Trend Pullback 1h (`3.5.1-trend-pullback`) remain.
  - Removed: the analyzers of EMA, Donchian, XSMOM, Mean Reversion and Inventory Scalper, the XSMOM rebalance clock, the Mean Reversion and scalper rules in the Risk Manager, partial profit taking, and the ATR, XSMOM, Mean Reversion and scalper exits. About 2,250 lines of runtime code, plus the matching tests.
  - Their version strings stay in `LEGACY_PAPER_STRATEGIES`, so stored decisions, positions and trades remain readable. A position of a retired version gets no strategy decision and only the 5% fallback hard stop.
  - The exit policy is now `POSITION_EXIT_POLICY_V4_0_0`: a hard stop per strategy only (Crash Rebound 10%, Deep Dip 15%, Trend Pullback 6%, else 5%). The result no longer has `atr`, `shouldTakePartialProfit` or `partialProfitTakePrice`.
  - The repository no longer has `insertPartialSell` or `listInventoryScalperDailyEntryCounts`, and `insertTrade` accepts only `AI_DECISION` and `MAX_POSITION_LOSS_EXIT`. The export manifest reports `strategyAllocations` as `regularStrategies`, `crashRebound`, `deepDip` and `trendPullback`; `meanReversion` is gone.
  - `XSMOM_REBALANCE_CLOCK_MODE` is ignored and removed from `.env.example`.
  - No migration. Tables, columns and constraints of the retired strategies stay; see `docs/DATABASE.md`. The dashboard keeps its labels for historical reason codes.
  - Checks: an engine replay before and after the cleanup gave byte-identical decisions (2,784 cycles, 31,054 decisions); 20,000 random exit cases gave 0 differences against the old policy; the Trend Pullback year replay is unchanged (63 trades, +€176.40). Backend suite 446/447; the one failure (`exportCounts.recommendations`) already failed before. See `docs/reports/RETIRED_STRATEGY_CODE_CLEANUP_2026-12-14.md`.
- Add `docs/STRATEGY_RESEARCH_REGISTER.md`: the qualification criteria, the active strategies, and every retired or rejected strategy idea with the numbers that ruled it out, so it is not researched again. `docs/RISK_MANAGEMENT.md`, `docs/ARCHITECTURE.md` and the other docs now describe the three active strategies.
- Trend Pullback `3.5.1-trend-pullback` replaces `3.5.0`: a coin needs a 7-day rise of at least 8% (was 10%) and up to 5 positions are allowed (was 4). Engine replay: 129 trades and +€310 over two years, against 96 trades and +€318. Strategies that buy because the market rises were researched and rejected; see `docs/reports/MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md`. The engine replay now uses the real €1,100 regular budget.
- Dashboard: "Market trend" reads the Bitcoin trend row Trend Pullback records every cycle (BTC-EUR against its 144-hour average). It showed "Not available yet" because it still read the old Donchian strategy, which no longer runs. "Is the bot trading?" now shows one bullet per strategy and says when Trend Pullback is on hold. The "Active strategy" row is removed, and the notes under the sections are indented so they stay inside the frame above.
- Dashboard: the Crash Rebound watch became a buy watch for all three active strategies. One row per strategy shows a bar (empty = far, full = buying now), a status (far, getting closer, close, blocked, buying) and one plain sentence, such as the deepest drop against Deep Dip's 18% or the best Trend Pullback candidate's RSI against 38. Details per strategy fold open. The Crash Rebound list is renamed "Shopping list if a crash and bounce happened now" with a note that nothing is bought yet.
  - To feed it, Deep Dip now also records its deepest liquid drop each cycle (`DEEP_DIP_NOT_CLOSE`) and Trend Pullback a BTC-EUR row with the Bitcoin trend and the number of rising coins. These rows are HOLDs and never trade.
  - `/api/v1/dashboard-data` returns `deepDipWatch` and `trendPullbackWatch` (new read `listRecentForStrategy`, no migration).
- Add the Trend Pullback 1h paper strategy (`3.5.0-trend-pullback`), active next to Crash Rebound and Deep Dip.
  - Entry: a coin at least 10% above its daily close of seven days ago, above its daily EMA20, with a falling hourly RSI14 of 38 or lower, while BTC-EUR is above its 144-hour average. At least €200k turnover in the previous 24 hours and a spread of at most 0.25%; this replaces the shared 20-day median turnover filter for this strategy.
  - Exits: a 4% trailing stop on hourly closes, a 144-hour time stop, or a 6% hard stop. At most 4 positions.
  - The paper trading service skips a Trend Pullback BUY once the next hourly candle has closed (`STALE_DECISION`).
  - Real-engine replay: 44 trades and +€136.10 in the last year (last 30 days −€27.04), 52 trades and +€182.18 in the year before. Most trades lose a little; the profit comes from a few large winners.
  - The dashboard lists three active strategies. No migration. See the [report](reports/TREND_PULLBACK_STRATEGY_RESEARCH_2026-12-14.md).
- Fix the paper reset script. It now empties the trade and decision tables with one `TRUNCATE` instead of row-by-row `DELETE`. With 1.26 million decisions on the Pi's SD card, the old version ran for many hours, and it would then have failed at the end on the XSMOM rebalance clock (`AI_Crypto_Bot_Strategy_Rebalance_State`), which still referenced an analysis run. The reset now also clears that clock and the derived decision hourly summary. Without `CASCADE`, an unknown referencing table makes it fail without changes. Two new reset tests.
- Add the Deep Dip 15m paper strategy (`3.4.0-deep-dip`), active next to Crash Rebound.
  - Entry: it buys a liquid coin whose 15-minute close is at least 18% below its close 12 hours earlier, with at least €200k turnover in the previous 24 hours and a live spread of at most 0.25%. The deepest drop is bought first.
  - It stands aside when more than four coins trigger together, because Crash Rebound handles market-wide crashes.
  - Exits: a 6% target on a closed 15-minute candle, a 48-hour time stop, or a 15% hard stop. At most 4 positions.
  - It records decisions only for held, watching (12%+ drop) or triggered markets, which keeps the decisions table small.
  - Real-engine replay: 13 trades and +€123.53 in the last year (last 30 days +€97.40); 27 trades and +€146.24 in the year before.
  - The dashboard lists both active strategies. No migration. See the [report](reports/DEEP_DIP_STRATEGY_RESEARCH_2026-12-15.md).
- Dashboard:
  - The portfolio chart now starts collapsed.
  - While the agent status is `ERROR`, a red banner at the top explains in plain language which step failed and why, plus the stored code. It disappears as soon as the status is `ACTIVE` or `ANALYZING`. It replaces the line that showed the last runtime error for 12 hours.
  - The Near Buy list is replaced by a Crash Rebound watch. It shows how far Bitcoin is below its 72-hour high, the crash level (−20%) and how far that still is, the bounce price once a crash is detected, and the five markets that would be bought right now.
  - Crash Rebound decisions now store the BTC close, 72-hour high, trigger price, bounce target and armed-until time; these are for display only.
  - `/api/v1/agent-status` and `dashboard-data` carry the sanitized error message.
  - No migration and no new route. The watch query uses the existing `AI_Crypto_Bot_AI_Decisions_strategy_latest_idx` (65 ms cold on the Pi).
- Add the Crash Rebound 1h paper strategy (`3.3.0-crash-rebound`). It buys the five strongest of 12 large coins after BTC falls at least 20% within 72 hours and closes green 3% above the low. Exits: 12% trailing stop, 72-hour time stop, or 10% hard stop. It is now the only active strategy: the other five keep their code but write no decisions, except to manage positions they still hold. The dashboard shows only Crash Rebound. The Analytics page moves to the dashboard theme with a cleaner layout, a 25-second timeout with one retry, a session cache, and lazy Chart.js loading. The paper reset script gains `keep_market_data=on`. Research: last 10 days +€74.48 (research engine) and +€66.69 (real engine replay); 5 years +€253.52 with profit factor 2.43. No migration. See the [report](reports/CRASH_REBOUND_STRATEGY_RESEARCH_2026-12-14.md).

- Switch off new Mean Reversion entries (reserve set to 0), gate XSMOM entries by the Donchian BTC/ETH daily-EMA50 regime, add a 24-hour per-market loss cooldown reusing `COOLDOWN_ACTIVE`, add a plain-language "At a glance" dashboard summary, move Mean Reversion to a switched-off strategies panel, and restyle the dashboard with a dashboard-only theme (`css/dashboard-modern.css`) that keeps the Agent Brain unchanged. Additive dashboard-data fields only; no migration or route. Local code and tests; Pi and Vercel rollout pending. See [the report](./reports/STRATEGY_GATES_AND_DASHBOARD_PLAIN_LANGUAGE_2026-12-13.md).
- Bound candle-gap retries to genuine failure causes and a 500-candle window from each market's latest checkpoint; clear stale causes after successful omission observations. Queue all candle intervals at scheduler startup and retry/coalesce intervals missed or failed during a cycle. Production evidence showed stale gap retries competing with current ingestion and missed high-timeframe slots; this does not account for all observed PostgreSQL failures. Focused repository, ingestion, scheduler, and runtime-cycle tests pass (73/73). No schema change; local code only, with Pi rollout and post-deployment verification pending. See [the investigation report](./reports/CANDLE_GAP_RETRY_AND_SCHEDULER_RECOVERY_2026-12-13.md).
- Follow up after commit `897284c` was confirmed active on the Pi: journal errors show the 8-second client timeout still applied to `record_candle_gaps`, `resolve_candle_gaps`, and `upsert_candles` transaction commits, because the earlier 15-second override covered only the upsert statement. Production has 291,415 unresolved gaps and 289,933 repeatedly observed; the lifetime update counter is 77,988,888 (statistics reset time unavailable). Apply the 15-second minimum to every candle-write statement and transaction boundary, suppress unchanged gap-ledger writes while refreshing `last_detected_at` at most hourly, and propagate fatal DB codes from every ingestion path. Focused repository/ingestion/runtime tests pass (60/60). The new follow-up is local and awaits operator rollout.
- Materialize and deduplicate range-matching candle gaps before running the full-gap completeness count, and explicitly filter candidates by unique batch symbols so PostgreSQL can use the existing `(symbol, interval, gap_start_at)` index. A read-only production `EXPLAIN` of deployed `b09e13e` showed the correlated count running before the range semi-join; a separate five-symbol plan replay without the direct symbol filter still estimated a scan of 212,162 unresolved 1m gaps. Focused repository/ingestion tests pass (45/45). The Pi was later verified running `b07b5a1`; a separate upsert timeout remains under the follow-up above.
- Prevent duplicate full-gap completeness checks when one unresolved gap intersects multiple disjoint candle ranges by using an `EXISTS` semijoin. Keep historical gap retries out of the one-minute exit refresh so it prioritizes current position candles. Read-only Pi evidence after `d31b138` showed repeated resolver timeouts, an `ERROR` status, and 639/2,355 unresolved 1m gaps for the two open positions; focused repository/ingestion tests passed (45/45). The follow-up was later deployed as `b09e13e`, but did not eliminate the timeouts; see the entry above for the planner-order root cause and next fix.
- Resolve candle gaps only when newly received contiguous candle ranges intersect them, then use an indexed count over the complete half-open gap range. This avoids rechecking unrelated historical gaps while preserving the all-candles-present rule. After the prior fix was deployed as `cad7d15`, read-only Pi evidence showed another 1m upsert timeout and a 5m gap-resolution timeout; a production-range comparison found 1,575 broad-range candidates but only 14 containing stored candles. Focused repository and ingestion tests pass (44/44). A sampled Pi soft-temperature limit is an additional hardware concern; this local refinement and hardware recovery remain unverified in production.
- Add an hourly incrementally maintained Analytics decision summary with exact first/last-hour raw reads, and use it for Analytics summaries and decision counts. Add the covering AI candle-read index in Phase 8.29/8.30. The operator reports deployment of runtime commit `a3272af` and both migrations on the Pi; read-only PostgreSQL validation confirms matching rollup/source counts, enabled triggers, the dashboard read grant, and the 88 MB index. Production performance impact remains unmeasured.
- Add the experimental paper-only `3.2.0-inventory-scalper` strategy with a deterministic 5m pullback/reclaim signal, 1h market/BTC regime filters, isolated position/exposure/daily-entry caps, immutable target/stop/expiry metadata, and a dedicated full-position exit branch. Attribute closed outcomes, recommendations, Analytics, UI details, execution audit, and JSONL export to the originating strategy version; bump the analysis-export manifest to v5. Operator-shared output confirms the Phase 8.28 grant, successful Pi runtime startup, local auth endpoint `401`, and restored dashboard access. Application-level scalper activity and the static dashboard rollout remain unverified. No live execution was introduced.
- Fix a position-exit monitor contract mismatch: the repository returns closed 1h candles for regime evaluation, but paper-trading candle grouping rejected that interval and repeatedly failed exit-only checks, persisting Agent Status `ERROR`. Accept and route 1h candles to the existing `oneHour` group. A focused regression test passes; Pi rollout is pending. A separate observed AI candle-read query timeout remains unaddressed; no global timeout was changed.

- Raise the default PostgreSQL client-side query timeout from 5 to 10 seconds after repeated operator-shared transaction timeouts, while preserving explicit `PG_QUERY_TIMEOUT_MS` overrides. This may allow transient stalls to complete but can extend ingestion cycles; it does not fix the underlying I/O latency. The operator subsequently reports setting the Pi's explicit `.env` override to 8,000 ms as a middle ground; effective runtime activation and post-change results are not yet verified.
- Skip PostgreSQL updates for candle upserts whose OHLCV values are unchanged, while still applying corrected provider values. Production logs show `upsert_candles` timing out during SQL execution after successful pool acquisition; repeated writes are a plausible contributor, not a confirmed sole cause. No migration or timeout change; Pi rollout and cadence recovery remain unverified.
- Group validated candle rows from each bounded five-market batch into one repository upsert, resolving existing gaps once per batch instead of once per market. Keep SQL writes chunked to 100 rows and fall back to isolated per-market writes after a non-fatal grouped-write error. Log per-batch database-queue wait and repository-operation timings so remaining latency can be attributed. This reduces repeated database work but does not prove a production performance improvement; Pi rollout and cycle duration remain unverified.
- Prevent full-cycle candle ingestion from serially waiting on every five-market batch: process up to five batches concurrently while retaining the five-market DB/query bound. Serialize all checkpoint/gap reads and writes through one worker-pool queue, pace public Bitvavo requests at 180 rate-limit points/minute, and log batch plus provider timings. No strategy, risk, cadence, schema, or profitability behavior changed; the corrective rollout and five-minute duration remain unverified.
- Show SELL push notifications as `SELL PROFIT`, `SELL LOSS`, or `SELL BREAK-EVEN` with the rounded realized euro P&L; keep execution price out of visible SELL text while retaining it in notification data. BUY notifications remain unchanged.
- Reject mean-reversion signals and paper BUYs when their market snapshot is older than one minute, preventing stale ticker prices from opening a position immediately before its tight stop is crossed.
- Add Phase 8.23 table-specific regular and insert-triggered autovacuum thresholds for the candle table, with a focused PGlite migration test and Pi apply/verification instructions. The operator reports the migration applied; shared output confirms its options and a subsequent recorded autovacuum run.
- Raise the per-query timeout for scheduled AI decision-batch writes to a bounded 15-second minimum, classify node-postgres query/pool timeouts that lack error codes, and include sanitized cause text for otherwise-unclassified PostgreSQL failures. The 2026-12-05 Pi evidence points to client-side query timeouts; post-rollout verification remains pending.
- Prune the unused Raspberry Pi health handler and retired Supabase project config, refresh stale phase/instruction text, and clarify focused test selection; retain Near Buy because the dashboard and Pi API still use it.
- Clarify the dashboard's v3.1 strategies, signal-versus-entry distinction, strategy-specific context, and candle-data exclusions; document the active data tables. No signal logic or risk controls changed.
- Add a per-strategy-version Analytics funnel for BUY decisions, audited execution attempts, executed entries, global/per-strategy position-limit and occupied-market blocks, other skips, duplicates, current open positions, and distinct closures in the selected period. Reuse existing APIs/tables; no migration or Vercel function added. Pi/dashboard rollout remains operator-managed.
- Preserve fractional asset quantities in the dashboard and trade history instead of rounding amounts of one unit or more to whole numbers.
- Replace v3.0 new-entry signals with versioned 1h EMA/Donchian strategies and daily 3d/7d XSMOM to pursue more paper-trade opportunities; preserve risk controls, add legacy-position family caps, and add Phase 8.20 metrics-view support. The operator reports the runtime and migration deployed/applied on the Pi. The shared metrics query showed no closed v3.1 positions at that check; no backtest, frequency result, or profitability claim is made.
- Add a one-time 50% paper scale-out at +1.0% estimated net profit to all three v3 strategies, preserve the existing exit policy for the remainder, and add Phase 8.19 support for multiple SELL legs while retaining one BUY per position. The operator reports the runtime and migration deployed; read-only production catalog checks confirm the Phase 8.19 constraint, indexes, and multi-SELL metrics view. No partial-profit event has been recorded yet. Keep the full runtime at five minutes; results remain experimental.
- Raise the XSMOM post-activation stop from modeled break-even to a minimum +0.25% net-profit floor after +0.5% activation. Evaluate valid 1m bars across missing-minute gaps; when a trigger is older than one runtime cycle, fill at the fresh current mark or defer without advancing the cursor if the mark is stale. Paper simulation only; a larger gap can still breach the floor.
- Replace the V2.1 paper signal engine with three versioned v3 experiments sharing one portfolio; add stablecoin/liquidity/freshness filtering, per-strategy caps, strategy-labelled metrics, 1m closed-candle stop checks, and 2.5× closed 4h ATR trails for EMA/Donchian. The operator reports the Phase 8.18 migration, €2,000 reset, code rollout, and subsequent rank-order correction. A read-only tunnel query confirms the first cycle executed three XSMOM buys and skipped a fourth at the strategy cap; it exposed the then-deployed alphabetical rather than rank-based slot allocation. A later read-only query recorded an automatic XSMOM `ATR_TRAILING_EXIT`, but the exact Pi build is not identified. No profitability conclusion is established.
- Clarify AI BUY generation versus the paper executor's separate timeframe-alignment gate, and record V2.0.0/V2.1.0 strategy-architecture findings and statistical limitations in the November 2026 analysis report. Documentation only; no runtime behavior changed.
- Add the paper-only Volume + Positive Momentum Entry Filter to AI BUY selection; require 1d momentum > 0 and the existing 1h volume confirmation >= 0.25, and retain failed candidate BUYs as HOLD decision records with filter reason codes. No confidence, executor, risk, exit, scheduler, or schema change.
- Add a dashboard Near Buy watchlist for qualified current BUY/near-threshold signals across enabled markets, excluding open positions; reuse the existing dashboard API and decision index without schema or Vercel-function changes.
- Add a Pi-specific migration runbook and separate guarded scripts for clearing selected paper history and initializing a €2,000 system portfolio.

### Historical initial paper position exit policy (superseded by v3)

- Add an initial stop targeting a 5% maximum modeled net loss per position, after modeled entry/exit fees and slippage
- Retain the 1.5 × closed 5-minute-ATR trailing exit with a fee/slippage-adjusted +€3 net floor
- Persist high-water and stop state and identify automatic SELLs without attributing them to AI decisions
- Stop automatic evaluation of the experimental shadow-exit grid during paper-trading cycles
- Require daily/hourly EMA alignment for BUY execution while keeping SELL exits available; show mixed trend context in open-position AI status
- Add the local, unapplied Phase 8.17 PostgreSQL migration proposal for new audit and exit reasons

### Persistent dashboard sessions

- Persist dashboard session token hashes outside the application checkout so Pi runtime restarts and deployments no longer force a new login
- Keep logout revocation, session expiry, credential-change invalidation, and restrictive file permissions
- Use systemd `StateDirectory` for the persistent `/var/lib/cryptopulse` session store without adding a database table or Vercel function

### Shadow-exit dashboard visibility

- Read bounded shadow-exit scenarios and recent events through the existing authenticated Raspberry Pi dashboard API
- Display canonical evaluator states (`TRIGGERED`, `TRACKING`, and data-quality status) correctly and show scenario event details
- Add a separate read-only PostgreSQL permission migration for the configured dashboard API role; shadow-read failures remain isolated from portfolio data
- Add a Pi-only evaluator installation migration for databases where the evaluator function is absent; the existing Phase 8.10 migration remains dashboard-read-only

### Raspberry Pi migration — Phase 10 post-migration cleanup

- Remove the nine obsolete Vercel Supabase/runtime API functions and keep only the three active authentication, protected-page, and Pi API bridge functions
- Reduce the dashboard-data function to an allowlisted Pi API proxy with no Supabase fallback
- Remove superseded root runtime services, routes, and tests while retaining the Pi runtime and its test coverage
- Remove unused root Supabase/scheduler/admin/archive-proxy environment variables
- Preserve SQL migration history, PGlite validation, and the optional Pi-side manual archive utility
- Reconcile active deployment, API, architecture, and scheduling documentation with the Pi-owned runtime

### Raspberry Pi migration — Phase 9

- Add a single-admin username/password login verified against a bcrypt hash configured only on the Raspberry Pi
- Protect dashboard HTML and Pi read routes with an opaque in-memory session and secure HttpOnly cookie
- Reuse existing Vercel functions for a same-origin login/session/data proxy without increasing the 12-function limit
- Add CSRF checks for login/logout, password hash generation with hidden terminal input, and authentication tests
- Record live Pi environment setup and production login validation as pending until the operator configures and verifies them

### Raspberry Pi migration — Phase 2

- Add an isolated `raspberry-pi/` Node.js runtime package with bounded PostgreSQL pooling, verified TLS defaults, and read-only transactions
- Fail startup closed unless the existing database identity/schema/function/grant contracts and enabled watched markets validate; never invoke database functions or modify market rows
- Add loopback-only liveness, readiness, and bounded diagnostics endpoints; no dashboard, scheduler, trading, authentication, or OIDC implementation
- Exclude the Pi runtime package from Vercel deployment inputs and document local setup and the live-connection acceptance blocker
- Add focused configuration, contract, market, transaction, runtime, and HTTP API tests
- Add a Pi-side Phase 2 deployment and validation guide with environment-variable ranges, checked PostgreSQL contracts, expected output, and acceptance criteria

### Raspberry Pi migration — Phase 1

- Document the current Vercel/Supabase runtime, remaining PostgREST and RPC dependencies, Auth/Realtime usage, scanner market source, and external scheduler endpoints
- Record the user-confirmed existing Pi PostgreSQL/schema/data state without reconnecting, reseeding, re-running schema, or copying data
- Add a migration architecture and dependency-ordered roadmap for moving the backend to the Pi while keeping Vercel frontend-only and paper trading safe

### Raspberry Pi migration — Phase 1.7

- Specify the single-owner Raspberry Pi runtime lifecycle, internal scheduler, ordered six-step execution cycle, 100-market batching, resource limits, failure recovery, logging, health, and acceptance gates
- Define AI decision idempotency through the existing decision primary key and retain existing paper-trade locking; no schema or function changes
- Clarify that external schedulers, Vercel execution ownership, separate systemd timers, data retention, and live trading are excluded from the target runtime

### Raspberry Pi migration — Phase 1.8

- Define the Pi API endpoint inventory and map current Vercel routes, Supabase Auth/Realtime, and scheduler endpoints to the static-dashboard/Pi-runtime target
- Specify provider-neutral OIDC sessions, existing-profile/admin authorization gates, same-site cookie/CORS/CSRF requirements, dashboard polling, error envelopes, health endpoints, and initial rate limits
- Preserve current dashboard response semantics while requiring operational reads/actions to go through the Pi API; no implementation, schema, runtime, or deployment changes

### AI Engine V2 replacement

- Replace the directional score with a 1d EMA-led formula, confirmed by 1h/1d EMA alignment and fresh 1h volume, with a small 1d RSI contribution
- Keep MACD and momentum out of directional-score/confidence calculations and persist them as diagnostics; the later 2026-11-19 BUY-entry experiment uses 1d momentum only as a post-score selection filter.
- Replace coverage/depth bonuses in the actionable V2 confidence formula with V2 trend, alignment, volume, and RSI terms while retaining the existing volatility penalty and bounded low-data fallback
- Require fresh valid 1h volume-ratio and 1d EMA/RSI inputs; preserve the existing signal, freshness, low-data, and paper-trading risk gates
- Add an append-only SQL migration to keep optional database analysis behavior aligned with JavaScript without adding tables, columns, API routes, or dependencies
- Mark new decisions as `Deterministic Technical Analysis V2` version `2.0.0` in the existing strategy snapshot fields

### Database AI analysis timeout fix

- Add an additive migration that aggregates the six bounded candle-interval reads in one ordered SQL statement per market
- Preserve the existing candle index, row limit, interval order, freshness checks, indicators, decisions, function privileges, and summary response
- Add local PGlite output-parity coverage across 102 enabled markets
- Record the user's execution of the interval-batching migration script on 2026-11-09; hosted post-migration analysis validation remains pending

### Manual AI decision archive POC

- Add a manually invoked Raspberry Pi pull CLI that copies only `AI_Crypto_Bot_AI_Decisions` into the existing archive database
- Allow source preflight to accept read-only `SELECT` on multiple prefixed application relations while rejecting non-prefixed relations, source writes, and ownership
- Validate archive decision primary/foreign-key structure through catalog columns, target relation identity, validation status, and delete action instead of formatted constraint text
- Record the user-confirmed application and verification of the Supabase decision-reader migration and login; keep the Pi-local writer separate
- Validate the one Supabase-managed `postgres` membership edge (grantor `supabase_admin`, ADMIN enabled, INHERIT and SET disabled) and reject every other decision-reader membership
- Document that the archive CLI does not inspect `pg_auth_members`; migration postflight and read-only operator validation check the managed edge
- Scope migration relation/column/sequence privilege checks to schemas where the reader has effective `USAGE`, while rejecting `USAGE` outside `public` without changing `PUBLIC` grants
- Record the accepted Supabase `PUBLIC` temporary-object and large-object capability residual for direct PostgreSQL login; do not revoke shared PUBLIC grants
- Require verified TLS, a separate restricted archive writer, exact schema/identity/RLS checks, and pre-existing watched-market anchors
- Add a Pi-local writer-role SQL proposal with fail-closed schema, ownership, membership, effective-privilege, and grant-option checks; it remains unapplied and creates a NOLOGIN role without credentials
- Scope Pi writer relation and sequence checks to schemas with effective `USAGE`; keep rejecting extra privileges in `public` and add inaccessible-schema regressions
- Compare Pi archive decision columns by ordinal position and null-safe field equality; add local executable schema-contract regressions after the provisioning preflight failure
- Validate the archive decision primary and foreign keys through PostgreSQL catalogs and resolved relation OIDs, avoiding schema-qualification assumptions in constraint-definition text
- Preserve original IDs, `numeric(5,2)` confidence, JSONB indicators, and UTC timestamps using explicit columns and bounded keyset batches
- Add ID-based idempotent upserts, per-batch read-back validation, an atomic identity-bound checkpoint, overlap-based reruns, and an exclusive process lock
- Never modify or delete Supabase rows; never delete archive rows; do not add a schedule, API route, or database object
- Add Pi installation and validation guides for the manual copy-only CLI
- Record the user's report that the first manual sync successfully copied data to PostgreSQL on the Pi; exact row counts were not provided or independently verified
- Clarify that `archive-server/` runs on the Pi and is not deployed as a Vercel project or serverless function
- Exclude `/archive-server/` from Vercel deployment inputs with the root `.vercelignore`, while retaining the source in Git for Pi installation and updates
- Keep project validation passing in Vercel builds by skipping checks for the intentionally excluded Pi-only archive directory; retain those checks for local builds
- Remove superseded watched-market reader V1 role and standalone RLS SQL drafts; retain V2, which is used by the archive market-seed utility

### Archive Server monitoring

- Add an authenticated Archive Server dashboard card for server, PostgreSQL, database, disk usage, and database size
- Reuse the existing dashboard-data function with a bounded server-side health request and independent five-minute visible-page polling
- Render unavailable or invalid upstream health as Offline without showing a dashboard data error or affecting trading
- Add an isolated Raspberry Pi health service with bearer-token access and verified PostgreSQL TLS
- Show the last health-check timestamp and keep all database credentials on the Pi
- Document the HTTPS tunnel, environment variables, and `GET /api/health` contract

### Database AI analysis timeout headroom

- Give the database-analysis RPC a dedicated 10-second request timeout; keep all other AI-engine Supabase requests at 8 seconds
- Add regression coverage to ensure only the database-analysis RPC receives the longer timeout

### Shadow exit RPC timeout diagnostics

- Increase the bounded shadow-evaluation request timeout from 750 ms to 2.5 seconds
- Distinguish request timeouts from other Supabase transport failures in internal logs while keeping shadow failures non-blocking for paper trading
- Ignore the workspace-specific `.vscode/mcp.json` configuration file in Git

### Database AI analysis failure diagnostics

- Fix database-mode RPC authentication to use the service-role Bearer token and add a header regression assertion
- Include the failed database-analysis RPC HTTP status and a strictly validated SQLSTATE/PostgREST code in internal error logs
- For SQLSTATE `42501`, classify the permission-object type and log a target only when it matches the project's fixed object allowlist
- Never log the RPC error body, provider message, or request credentials; keep JavaScript as the default and database-mode failure closed
- Add regression tests for safe recognized/unrecognized error codes and allowlisted/unknown permission targets

### Opt-in database-side AI analysis prototype

- Add a service-role-only, additive PostgreSQL AI analysis function using the existing watched markets, snapshots, candles, and decision table
- Preserve JavaScript as the default `AI_ANALYSIS_MODE`; database mode is explicit opt-in and fails closed without JavaScript fallback
- Keep analysis bounded to 150 candles per market and interval across all six intervals, and return only aggregate counts through PostgREST
- Add PGlite exact-payload parity, rounding, input-boundary, privilege, and query-plan tests; no production migration or deployment was performed
- Use `Prefer: return=minimal` for JavaScript AI-decision inserts while preserving status-update representation validation

### Supabase response-size diagnostics

- Add per-invocation Supabase response metrics to the existing AI analysis and scheduled candle-refresh completion logs
- Group by HTTP method and pathname; report exposed `Content-Length` bytes and separately labeled re-serialized JSON body-size estimates
- Emit the summary as top-level JSON text in Vercel logs so endpoint details are visible; preserve the structured metrics in the candle-refresh HTTP response
- Exclude Bitvavo requests, query strings, headers, credentials, and response contents; do not persist metrics to Supabase or add endpoints
- Document that these diagnostics compare endpoint payloads but are not exact billed wire-byte attribution and do not cover other functions or browser-direct traffic

### Shadow exit dashboard guide

- Add a visible dashboard legend explaining fixed take-profit, trailing-stop, tracking/triggered states, and modeled net P&L assumptions
- Collapse each position's shadow scenarios by default while keeping its market and position status visible
- Keep all shadow outcomes simulation-only and separate from actual positions, trades, and portfolio metrics

### Bounded AI candle reads

- Replace paginated 1,000-row PostgREST candle reads with a service-role-only RPC that returns at most 150 latest candles per enabled market and interval
- Add `AI_Crypto_Bot_Get_Latest_AI_Candles_Compact` with per-symbol arrays of all six original values, reducing its PostgREST result to at most four top-level rows per interval while retaining the legacy function for staged rollout
- Preserve the six interval semantics, market order, freshness checks, indicator inputs, decisions, and existing AI-analysis endpoint
- Enforce uppercase enabled EUR symbols in SQL, validate RPC bounds and grants, and request exact PostgREST counts so incomplete responses fail closed
- Compare every candle field against the former REST selection across two markets and all six intervals; no API route or table was added
- Require confirmation that the intended production project's `max_rows` is at least 4 for the compact RPC; retain 600 for legacy callers. No production setting was verified or changed and the compact-response migration was not applied
- Compare legacy REST and RPC request/row counts on deterministic fixtures without claiming deployed egress savings

### Prospective shadow exit scenarios

- Add persistent, versioned, simulation-only fixed take-profit and trailing-stop scenarios for open paper positions
- Evaluate only fresh observed market marks; initialize tracking prospectively and finalize comparisons when an actual SELL closes a position
- Persist compact scenario state and append-only meaningful events using two prefixed, RLS-protected tables and a service-role-only evaluator
- Display hypothetical outcomes separately from actual P&L through the existing authenticated dashboard-data route
- Keep the actual AI SELL path, paper-trading executor, risk checks, portfolio state, endpoints, scheduler, and live-trading configuration unchanged

### Dashboard summary list scrolling

- Show two complete items in Open Positions, Activity, and Position Monitoring, with an internal scrollbar for additional items
- Keep all items rendered and reachable within each panel; remove the scroll limit when the list returns to two items or fewer

### Dashboard risk controls placement

- Place Emergency State / Risk Control beside Open Position AI Status in the dashboard summary grid
- Keep the panels side by side on wider screens and stacked on narrow screens without changing emergency-state behavior

### Dashboard market list placement

- Remove the watched-market list from the Dashboard while retaining its Tracked Markets KPI
- Show the complete prioritized active-market list on Market Scanner through the existing `/api/market-summary` endpoint
- Add UI and response-validation regression coverage without adding an API function or database schema

### AI candle history cap

- Retain each market's latest 150 candles per interval while keeping PostgREST request pages at 1,000 rows
- Preserve latest-candle selection, freshness checks, indicator and confidence formulas, decision rules, and scheduler behavior
- Add regression coverage for grouped pagination, latest-row selection, per-market cap enforcement, and freshness preservation

### Dashboard P&L clarity

- Rename the unrealized P&L KPI to “Open Positions Gain/Loss” and clarify that it is an estimate on positions still held, not realized profit or loss from a completed sale
- Update the KPI information button's accessible label and regression coverage

### Candle refresh checkpoint lookup

- Replace the capped historical-row scan and per-symbol fallback reads with a read-only RPC that returns each requested symbol's latest candle timestamp
- Restrict RPC execution to `service_role` and use the existing `(symbol, interval, timestamp)` index without changing refresh, overlap, freshness, or bootstrap behavior
- Add migration, RPC permission/result, history-depth, failure, and provider-range regression coverage

### Scheduled candle bulk upserts

- Combine validated candle rows from successful markets into one merge-duplicates upsert per scheduled refresh invocation
- Retry a failed bulk write independently per market so one persistent write failure does not block other markets
- Preserve forming-candle updates, per-market outcomes, and successful-row metrics; report bulk and fallback POST attempts
- Add regression coverage for partial provider failures, invalid candles, idempotent retry, market-level fallback failures, and aggregate metrics

### Open Position AI Status

- Show concise decision-aware AI commentary and signed EUR P&L with percentage return on each open-position status card
- Hide raw confidence and Market Strength values from the Dashboard cards while retaining them in the existing data response
- Keep the existing dashboard-data route, AI Decisions KPI, Realtime, polling, AI calculations, and trading behavior unchanged
- Add responsive status-card styling and tests for decision commentary, Market Strength boundaries, and positive/negative P&L formatting

### Phase 07 candle freshness protection

- Enforce per-interval maximum age for the latest candle and exclude stale intervals from technical analysis
- Store `WAIT` with reason `STALE_CANDLE_DATA` when fewer than two sufficiently populated fresh intervals remain
- Preserve historical indicator lookback candles when an interval's latest candle is fresh; keep snapshot freshness independent

### AI candle query batching

- Batch up to four markets per candle-interval request and paginate PostgREST responses while preserving each market's latest 1,000 candles
- Log actual candle REST request/page counts separately from logical market/interval reads
- Keep analysis calculations, decisions, database schema, API routes, and scheduler cadence unchanged

### Market display refinements

- Use the shared blue accent for market symbols across Dashboard, Portfolio, Trade History, Market Scanner, and Analytics
- Highlight fee labels and amounts in Portfolio and Trade History with the existing yellow warning tone
- Show positive P&L in green and negative P&L in red in position and activity details
- Use neutral gray Dashboard chart legend icons while preserving dataset line colors
- Use neutral gray Dashboard KPI info icons while retaining a visible blue keyboard-focus indicator
- Color BUY actions green and SELL actions red across trade, scanner, and Analytics displays
- Add a small gap between the AI Brain and live backend status

### Synchronized data refresh

- Broadcast Realtime data invalidations across open tabs and align Dashboard, Portfolio, and Trade History fallback polling to shared 30-second boundaries
- Refresh Portfolio on market-price changes and retain a follow-up refresh when an update arrives during an active request; P&L calculations remain unchanged

### iPhone home-screen icon

- Changed the shared 180×180 app icon background from dark green to deep blue while preserving the existing Bitcoin-and-hands artwork

### Dashboard overview spacing and counts

- Reduced the gap between the header and Overview
- Moved dashboard list counts next to their titles and displayed them in parentheses

### Charcoal visual theme and P&L tones

- Restyled the page background in neutral charcoal, with dark slate cards and blue accents
- Highlighted positive and negative financial values in green and red without changing labels or trading behavior
- Added a green activity strip with full local bot-run, market-data, and paper-trade timestamps; Analytics and Market Scan remain on-demand because their run history is not persisted
- Added soft blue glow accents to cards, the app icon, export controls, and Agent Status chip
- Replaced the green circuit board with blue AI-brain artwork inspired by the supplied reference; aligned all 32 animated routes and 24 pulsing pads to its visible traces, with signal fades just inside the artwork edges
- Recolored ACTIVE/ANALYZING/IDLE signals blue while retaining red ERROR and gray STOPPED/UNKNOWN states

### Paper-mode header and navigation

- Replaced the Dashboard's full-width paper-trading notice with a compact yellow PAPER MODE badge beside the app icon
- Removed redundant PAPER ACTIVE banners and auth-footer notices across app pages; the shared header remains the visible mode indicator
- Pinned Dashboard to the top of each application menu, separated the remaining alphabetically sorted links with a divider, and kept account actions at the bottom
- Added blue hover glows to menu links, closed the menu on outside click, and stacked it above sticky Analytics table headers
- Collapsed Dashboard Portfolio, Activity, Market universe, and Agent log panels by default

### Exports date filters

- Added independent 30-, 90-, and 365-day date selectors to each Performance and Recommendation report
- Removed the shared Analytics export date selector; each report count and CSV download now follows its own range
- Grouped core data exports separately from Analytics and Recommendation reports, with Trade and Position exports adjacent

### Agent Brain glow tuning

- Added a subtle static green glow around the chip in every status, retaining a brighter overlay during `ANALYZING`
- Increased neuron blur and halo strength across normal, analyzing, and error states while preserving their existing status colors and reduced-motion behavior

### Trade History and Dashboard trade visibility

- Enriched open BUY executions with the latest available market snapshot, current unrealized EUR P&L, and return percentage; SELL executions now show derived entry price and realized return percentage
- Expanded Dashboard Recent Trades with entry/exit prices, position P&L, timestamps, and OPEN/CLOSED status while retaining concise quantity formatting
- Preserved micro-priced asset precision and refreshed Trade History on Market Data Realtime updates
- Kept execution records, paper-trading logic, database calculations, API routes, and Vercel Function count unchanged

### AI Analysis logging optimization

- Replaced start and per-market informational events with one completion summary per successful run, including market and decision counts, candle reads, failed reads, runtime, and stage timings
- Preserved error/failure logs and all AI analysis behavior, persisted decisions, and database writes
- Added regression coverage for one summary per completed run, zero-market runs, decision counts, and retained failure logging

### Paper Trading confidence-threshold experiment

- Lowered the server-side paper BUY-entry confidence gate from 70 to 67 through a forward migration; all other Risk Manager checks remain in force
- Added migration-backed integration coverage for rejecting confidence 66 and accepting confidence 67
- Left AI decision generation, confidence calculations, Analytics, SELL execution, and live-trading behavior unchanged
- Documented the experiment and its 25-/50-closed-trade review checkpoints; production migration and deployment remain unverified
- Historical SQL-executor experiment only; the current Pi paper executor uses the project minimum of 70.

### AI Analysis runtime optimization

- Replaced sequential groups of eight candle reads with a bounded 24-worker queue, reducing wait barriers without changing candle filters, limits, or ordering
- Added runtime and stage timing telemetry to AI Analysis completion and failure logs
- Preserved all AI calculations, confidence, decision rules, persisted outputs, and existing API/function count
- Production verification on 2026-11-02 confirmed the first observed optimized run completed in 11.484 seconds, analyzed 102 markets, stored 102 decisions, and loaded 300,849 candles across 612 reads. All 102 stored decisions retained all six candle intervals, with no omitted symbols; sustained runtime and timeout rates remain under observation.

### Agent Brain refinement

- Increased the status-driven green chip glow during `ANALYZING`
- Reduced the circuit visualization to a 440px maximum width on desktop while preserving its full-width mobile layout
- Expanded signal routing from 16 to 32 PCB traces; `ANALYZING` now uses all 32 routes
- Extended neurons along longer trace-following paths, slowed `ANALYZING` signals, and delayed their fade until near the route end
- Added synchronized endpoint and mid-trace node glows so circuit dots light up during `ANALYZING`
- Kept each neuron on its assigned trace through crossings using route-specific SVG luminance masks
- Kept the glow static and transition-free for users who prefer reduced motion

### Green Visual Theme

- Restored the original green application palette across page surfaces, chart accents, browser theme colors, and the shared Bitcoin-in-hands app icon
- Recolored only the circuit artwork and status-driven neuron effects; preserved the chip shape, traces, layout, movement, and responsive sizing
- Reduced the circuit image opacity and strengthened neuron cores and status-specific glow so moving signals remain visible over the board
- Kept the frame-free square artwork responsive to available mobile width, bounded by 90vh, with status-driven signals fading at route ends
- Preserved red error signaling, static `STOPPED`/`UNKNOWN` states, reduced-motion behavior, and all trading logic

### Phase 15 - AI Recommendations

- Added a protected advisory-only recommendations page covering AI performance, market selection, portfolio management, risk management, and strategy quality from existing Analytics outcomes
- Added 30-, 90-, and 365-day analysis ranges, sample-size confidence tiers, supporting metrics, period/generated timestamps, and explicit insufficient-data behavior
- Added automatic refresh on source-table Realtime events with a 30-second polling fallback; no trading or configuration changes are performed
- Added Recommendation and Recommendation History CSV exports through existing Analytics Exports and the authenticated dashboard-data function; history exports are recomputed and no generations are archived
- Added recommendations to protected navigation and route guards without adding a Vercel Function, database table, or migration
- Added recommendations generation, evidence thresholds, export, UI, authentication, Realtime, and large aggregated-input regression coverage
- Documented the Phase 15 scope and deferred Backtesting Engine to Phase 16; Phase 16 work has not started

### Validation

- Phase 15 AI Recommendations passed all 227 automated tests and static/database build validation; the Vercel API count remains at 12. Recommendation confidence now uses distinct closed-trade evidence rather than scored decision count. Hosted deployment and Realtime behavior remain unverified.
- Completed the Phase 12 system audit and generated `reports/PHASE_12_SYSTEM_VALIDATION_REPORT.md`; `npm.cmd test` passed 169 tests and `npm.cmd run build` passed static/database validation
- Recorded a 50% production-readiness score (WARNING), the six known production findings, and the hosted Supabase, Realtime, provider, and external-scheduler checks still outstanding; verified the API function count remains 12
- Corrected stale Dashboard/scanner documentation and Known Issues status to match current behavior and implementation
- Phase 14 final-polish audit passed 212 tests and static/database build validation. All 12 pages were checked in Chromium at 320px, 768px, and 1280px with no remaining horizontal overflow; Lighthouse, supported-browser, physical-device, and production checks remain open. The API remains at 12 functions.
- Analytics production-loading follow-up passed all 202 automated tests and static/database build validation; hosted Supabase/Vercel behavior remains unverified

### Fixed

- Replaced the anatomical Agent Brain with a detailed responsive SVG circuit board; moving signal density, color, and speed follow the live agent status, while reduced-motion users see a static board
- Brought the Agent Brain hemispheres closer while retaining the outer silhouette; increased `ANALYZING` highlights from 52 to 104 fluorescent-green neurons that travel neural connections with a brighter additive glow
- Tuned the status-specific `ANALYZING` effect to 80 moving green neurons with a smaller, softer glow; other Agent Status visuals remain unchanged
- Added a standalone web app manifest and linked it from every page; internal navigation remains same-window, while iOS browser chrome remains OS-controlled
- Parallelized and slightly thickened the Agent Brain's right-side circuit tracks, keeping them clear of the top frame without changing status logic
- Added more pronounced angled elbows and subtle outward fanning to the right-side Agent Brain circuit traces, matching the supplied reference while preserving lane separation and status behavior
- Matched the Agent Brain more closely to the reference with a narrower, brighter cortical outline and gyri, a cyan binary-glyph field, and a subtle hex-grid backdrop; reattached all left input waves and seven right-side traces to the contour, with stronger upward elbows and regression checks for contact, spacing, and top clearance
- Removed the fixed 320px minimum body width after the narrow-screen browser audit exposed horizontal overflow at 320px; all audited pages now fit the tested viewports
- Added accessible captions and explicit `scope="col"` semantics to all seven Analytics tables, with a regression test
- Collapsed dashboard metrics after Win Rate and Trade History search/filter controls by default; added a bounded scroll area with a sticky header to the trade table
- Reset internal navigation destinations to the top on mobile, while leaving browser back/forward restoration intact
- Analytics pagination now treats a subsequent `416/PGRST103` range as end-of-results across datasets, including portfolio snapshots, while preserving earlier pages and ignoring later prefetched ranges; first-page failures remain errors
- Phase 13 Analytics now defaults to a 30-day history window and supports 90- and 365-day ranges for historical trades, AI decisions, and snapshots; current positions and account totals remain current-state metrics
- Bounded Analytics reads with exact RLS-visible counts and up to four concurrent 500-row pages per source, avoiding full all-history decision scans and detecting truncated pages
- Added temporary Analytics/Analytics Export diagnostics that log the exact failing dataset, request query, response status, and Supabase error fields. Development responses include diagnostics; production responses remain generic.
- Analytics CSV reports use the selected period through the existing dashboard-data function, without adding an API function or database object

### Added

- Added a dark-green 180×180 Apple Touch Icon and the AI Crypto Bot brand mark across all pages; every brand link opens Dashboard.
- Phase 13 protected Analytics page with trade, AI-decision, strategy, symbol, portfolio-growth, equity-curve, and drawdown insights calculated from existing RLS-scoped tables
- Four Analytics CSV reports integrated into Exports and the existing authenticated dashboard-data function; paginated source reads, bounded portfolio series, regression coverage, and no new tables or Vercel Functions
- Protected Exports page for CSV downloads of trades, portfolio snapshots, AI decisions, and positions, with date filters, exact counts, and streamed 500-row pages using the existing authenticated dashboard-data function
- CSV export tests for all datasets, date filters, empty and large result sets, formula-safe content, API streaming, and UI loading/empty/error/download states; no new API function or schema migration
- Removed the dashboard Market Scanner preview and the “Database history” / “Supabase snapshots” labels; scanner rankings remain on the dedicated Scanner page
- Moved Admin Actions from the dashboard to a separate protected Admin page, reusing server-side allowlist authorization and the existing action API
- Phase 11 Supabase Realtime subscriptions for dashboard, portfolio, trade history, and scanner, with debounced refreshes through existing APIs, reconnect/offline handling, polling fallback, cleanup, and no new Vercel Functions
- Supabase Realtime publication migration and regression tests for table selection, event coalescing, reconnects, offline recovery, multiple tabs, visibility, and cleanup
- Shared `Europe/Brussels` timestamp formatting across dashboard, AI decision and agent logs, paper-trading and portfolio activity, scanner, and trade history; UTC storage and API values remain unchanged
- Accessible, keyboard-operable explanations for all 12 dashboard portfolio KPIs, with responsive popovers and outside-click dismissal
- Phase 10 trade history with authenticated server-side search, action/time filters, allowlisted sorting, stable 25-row pagination, and actual stored-trade statistics
- SECURITY INVOKER trade-history aggregate RPC, RLS/grant coverage, responsive history page, dashboard link, regression tests, and Phase 10 completion report
- Production-safe market-summary storage failure logs now include query, table, operation, page/range, HTTP status, Supabase code, and failure category without logging credentials, request data, or response bodies
- Temporary development-only market-summary read diagnostics identify the failed query and classify RLS/permission, schema, malformed-response, network, and database failures; production error responses remain generic
- Phase 09 market scanner rankings for gainers, losers, estimated quote volume, momentum, and recent stored AI opportunities across 24h, 7d, and 30d
- Scanner ranking and API pagination regression tests for empty and large datasets, plus responsive scanner UI using the existing market-summary endpoint
- Phase 09 completion report documenting ranking methodology, data sources, function-count verification, and limitations
- Server-authorized Admin Actions for on-demand AI analysis and paper trading, using a Supabase user-ID allowlist and preserving existing engine and risk checks
- Admin authorization and execution-state tests, a server-only `ADMIN_USER_IDS` environment setting, and the Admin Actions report
- Phase 08 transactional paper-trading engine using persisted AI decisions and stored market data only, with service-role-only database execution, unique decision-linked trade records, portfolio valuation, and scheduler metrics
- Per-profile €10,000 simulated starting portfolios, paper positions/trades/snapshots, 0.25% fees, 0.10% adverse slippage, and database-enforced position, confidence, cooldown, funds, drawdown, and emergency-stop rules
- Authenticated portfolio summary page and dashboard realized/unrealized P&L values sourced from bounded, RLS-protected database reads
- Phase 08 database migration, PGlite risk/execution regression tests, scheduler/API tests, portfolio UI tests, documentation, and completion report
- Phase 07 AI candle retrieval now queries each supported interval independently with a bounded per-interval limit, preventing PostgREST's global response cap from starving later intervals
- Phase 06 separate market-snapshot and candle-refresh jobs; authenticated candle batches process one interval and up to five markets with incremental reads, metrics, and existing-schema upserts
- Phase 06 incremental candle refresh using latest stored timestamps, due-interval scheduling, bounded range requests, batch latest-candle reads, and market/candle runtime metrics
- Phase 06 bounded scheduled candle refresh across all six supported intervals for enabled, Bitvavo-valid watched markets, with bounded concurrency, limit-aware cached upserts, provider/storage circuit breakers, explicit partial results, and regression coverage
- Phase 07 deterministic AI analysis service and scheduler-protected endpoint, using existing market/candle/decision/status tables only
- Confidence-scored BUY/SELL/HOLD/WAIT decisions, missing-data fallbacks, status transitions, and regression tests
- Phase 07 API, architecture, database, scheduling, testing, README, roadmap, and completion documentation
- Phase 06 deployment fix: allow external schedulers for market refresh on Vercel Hobby without a Vercel Cron declaration
- Phase 06 public Bitvavo market catalog, ticker, and candle service backed by existing market tables
- Authenticated market and market-summary APIs, non-destructive watched-market sync, scanner-event logging, and scheduled refresh endpoint
- Dashboard market-data count and watched-market price / 24-hour change details
- Bitvavo provider, database persistence, cache, failure-fallback, API, and dashboard regression tests
- Phase 06 Bitvavo market-data completion report
- Phase 04 authenticated read-only dashboard endpoint and database-backed summaries for agent status, emergency state, portfolio, positions, trades, watched markets, and AI decisions
- Responsive dashboard KPI cards, actual-snapshot Chart.js history, and safe empty/error states
- Dashboard API and rendering tests plus Phase 04 completion report
- Three.js Agent Brain visualization mapped to the live `AI_Crypto_Bot_Status.status` value
- Authenticated status polling endpoint with UNKNOWN fallback, hidden-tab pause, bounded rendering, and explicit GPU-resource disposal
- Agent Brain status-mapping, API, dashboard integration, fallback, rendering, and performance tests plus Phase 05 completion report
- Network-first Agent Brain silhouette with 720 nodes, up to 2160 dynamically pulsing links, flowing energy particles, and WebGL-context-aware fallback behavior
- Phase 05 brain improvement report and geometry, signal-flow, and fallback-recovery regression tests
- Final Phase 05 visual redesign report documenting the contour-led brain and browser validation
- Phase 03 Supabase migrations for all 16 prefixed application tables, relationships, indexes, Auth profile synchronization, RLS, duplicate-safe trade/strategy-change keys, and initial seeds
- Central default market list in `config/markets.js` with automated migration-seed parity validation
- PGlite database integration tests for migration execution, Auth profile provisioning, RLS ownership, role grants, seed idempotency, and constraints
- Phase 03 database completion report
- Phase 01 static project structure and six placeholder pages
- Shared responsive CSS and small browser navigation script
- Node.js built-in test setup and static project validation command
- Vercel static hosting configuration and Phase 01 completion report
- Supabase registration, login, logout, and password recovery flows
- Persistent client sessions and HttpOnly session cookie verification
- Server-protected page rewrites and authentication route tests
- Phase 02 completion report
- Initial project documentation
- AGENTS.md
- README.md
- ROADMAP.md
- Architecture documentation
- Database documentation
- API documentation
- Risk management documentation
- Deployment documentation
- Testing documentation

### Changed

- Move the Risk control / Emergency State panel to the bottom of the Dashboard, expand Agent Status and its brain canvas to full width, and add an automatically refreshed backend signal strip with status-driven animation
- Add visible neuron nodes and status-driven traveling cyan signals along the left and right brain traces; the 52 additional green neurons remain exclusive to `ANALYZING`
- Add a Trade Value breakdown to Trade History and Portfolio trade details: BUY invested amount, fees, and total cost; SELL gross proceeds, fees, net proceeds, and realized P&L
- Refine the Agent Brain toward the supplied visual reference with blue input waves, right-side circuit traces, and 52 green neuron highlights shown only during `ANALYZING`; status sourcing and agent logic remain unchanged
- Reuse stored execution price, quantity, fees, and realized P&L with shared EUR presentation formatters; no trading logic, database calculations, API endpoints, or Vercel Functions changed
- Standardize the trade status label to `Executed · Paper Trade` and use `Execution` terminology on Portfolio and Trade History
- Standardize all user-facing interface copy, accessibility labels, authentication feedback, loading and error states, and financial number formatting in English
- Keep the dashboard limited to portfolio and agent summaries; show watched-market symbols and priorities without scanner rankings, prices, or scanner-data requests
- Standardize protected and public navigation labels, paper-trading descriptions, and trade-execution terminology across all pages
- Convert all static dashboard interface copy to English
- Format EUR prices below €1 with up to five decimal places in position and trade views; prices from €1 use two decimals, while fees, P&L, and portfolio totals retain existing formatting
- Replace the history placeholder with an auto-refreshing, responsive paper-trade ledger; BUY rows show unrealized P&L as unavailable, while all-time statistics use stored SELL realized P&L
- Replace the scanner placeholder with timeframe-filtered rankings refreshed from stored market data; keep the existing `/api/market-summary` endpoint and Vercel function count unchanged
- Replace the fixed header navigation links with a keyboard-accessible dropdown menu across public and protected pages
- Refresh complete authenticated dashboard data every 30 seconds while visible and immediately when returning to the foreground; retain no-store requests and coalesce concurrent loads
- Increase Agent Brain active-neuron halo strength and extend the taller silhouette slightly downward
- Remove the visible dashboard title/subtitle and redundant Agent Status descriptions while retaining the paper-mode notice, accessible page heading, and status visualization
- Replace the diffuse node-cloud layout with a front-facing bilateral cortical contour, pronounced center fissure, curved gyri, branching neural paths, and radial neuron halos; both hemispheres share one status color
- Remove the external circuit traces from either side of the Agent Brain while keeping the neural contour and activity unchanged
- Remove every brain surface mesh, translucent shell, inner volume, and separate fissure line; define the bilateral silhouette solely with status-colored nodes, local connections, bright hotspots, and traveling energy particles
- Refine Agent Brain activity so 720 neurons pulse independently, up to 48 signals travel across the connected network, and inactive connections stay subtle until a signal passes
- Slightly increase both Agent Brain hemispheres' vertical proportions while keeping the lower edge anchored
- Increase the Agent Brain's vertical proportions by a further 10 percentage points (approximately 16% total) and preserve its lower-edge alignment
- Replace the single cloud-like Agent Brain surface and external aura with a recognizable bilateral brain silhouette, central fissure, restrained lower structures, internal status-colored network, and a subdued stage background
- Historical visual iteration: temporarily used a semi-solid brain volume and layered additive glow; superseded by the current shell-free, contour-led network

### Fixed

- Treat PostgREST `416/PGRST103` on a generated subsequent scanner page as an empty end-of-pagination page instead of failing the market summary
- Keep the Agent Brain fallback hidden whenever its renderer is available, clear stale failed initialization state, and retry after transient renderer failures
- Prevent anonymous auth pages from sending an empty session to `/api/auth-session` by unwrapping Supabase `getSession()` results and checking for an access token before cookie synchronization
- Bind logout controls during auth initialization on protected pages so logout signs out, clears the server cookie, and redirects to login
- Keep password-change fields hidden until a recovery session is detected; preserve the hidden state against auth-card form styling
- Always pass `/reset-password.html` as the password reset email redirect target

---

## Future Releases

Each completed phase should add:

### Added
### Changed
### Fixed
### Removed

- Remove dashboard Market Scanner data requests and market-data ranking details; the dedicated Scanner page remains the only location for all five scanner rankings

### Security
