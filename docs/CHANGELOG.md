# Changelog

All notable project changes should be documented here.

---

This is the single changelog of the project (merged on 2026-12-20 from the former root `CHANGELOG.md` and this file). Entries below `## [Unreleased]` are ordered newest first by the date their line was last committed; older sections follow after it.

## [Unreleased]

- Phase pause shown as PAUSED (2026-12-21, operator request). A strategy held back by the market phase (Trend Pullback and Squeeze Breakout in RISK-OFF) now shows the pill PAUSED (amber) in the buy-watch rows ("how close is each strategy to a buy") and on its Agent Brain lobe instead of BLOCKED; BLOCKED stays for real blocks (weak-market entry block, regime off). A paused lobe is dimmed and still, shows no buy closeness, and keeps counting the positions it holds. Front end only (`js/dashboard.js`, `js/agent-brain.js`). Tests: `tests/dashboard.test.js`, `tests/agent-brain.test.js`.
- Market phase in Dutch and a Begrippen page (2026-12-21, operator request). The AI keeps working in English and its English `market_view` is stored unchanged. The dashboard card builds a plain Dutch sentence itself from the phase and the market numbers stored in the review (24 h and 4 h breadth, 6 h median; read from `review_context.marketSituation`, no prompt or schema change), shows the English original as a tooltip, adds a Dutch explanation of OK, LATE and RISK-OFF, and the phase badge is smaller. New protected page `begrippen.html` (menu item Begrippen): technical terms in Dutch (market phase, RSI, EMA, MACD, breadth, drawdown, stop, strategies and more); the card links to `#risk-off`. The status field `marketPhase` now also carries `numbers` (a read-only SQL change; needs a pull and a runtime restart). No Vercel function added. Tests: `tests/dashboard.test.js`, `tests/project-setup.test.js`, `raspberry-pi/tests/ai-trader-market-phase.test.mjs`.
- Trade History strategy filter (2026-12-21, operator request). New select "Strategy" on `history.html` (all, AI Trader, Trend Pullback, Deep Dip, Crash Rebound, Squeeze Breakout, older strategies) and a `strategy` query parameter on `GET /api/v1/dashboard-data?view=trade-history`. It filters on the strategy that opened the position (version suffix, so it survives version bumps; `other` = every version that is none of the five current ones). The trade counts follow the filter; the all-time statistics at the top stay independent of filters, as before. Needs the Pi runtime from this commit (the page always sends the parameter). No migration. Tests: `tests/trade-history.test.js`, `raspberry-pi/tests/dashboard-repository.test.mjs` (real SQL on the in-memory database), `raspberry-pi/tests/data-api.test.mjs`.
- Market phase (2026-12-21, operator decision, always on in paper mode, no switch in `.env`; migration 8.39). Every AI Trader review now states `market_phase` (OK, LATE or RISK_OFF; prompt version `2026-12-21-phase`), stored in `review_context.marketPhase`. In LATE and RISK_OFF the AI Trader's experiment push is off (the model may still buy on its own strong reason); in RISK_OFF Trend Pullback and Squeeze Breakout open nothing (audit reason `MARKET_PHASE_RISK_OFF`, added by `phase-8.39-market-phase-audit-reason.sql`); Deep Dip and Crash Rebound are never restricted. An unknown, invalid or stale (older than 45 minutes) phase restricts nothing. The dashboard shows a market phase card (badge, the model's sentence, what each strategy may do, recent phase changes) and a header badge, the push badge says `PUSH OFF` (the hover text names the phase), the card sits below the Agent Status brain panel, and the Trend Pullback and Squeeze Breakout buy-watch rows show BLOCKED (the Agent Brain reads those pills). Code: `ai-trader-market-phase.mjs`, `ai-trader-service.mjs`, `ai-trader-brief.mjs`, `paper-trading-service.mjs`, `paper-trading-repository.mjs`, `js/dashboard.js`, `dashboard.html`, `css/styles.css`. Evidence and caveats: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md (retro back-test of the phase with keywords on the executed trades; in-sample, an upper bound; re-measure on real `marketPhase` values after about two weeks).
- Trend Pullback profit floor switched off (2026-12-21, operator decision, same working tree, not deployed). `floorBreakEvenFromGainPct` and `floorProfitFromGainPct` are 999 in `TREND_PULLBACK_RULES`; the code and its tests stay (the tests run a copy of the engine with the floor on), so it can be switched on again with 3 and 5. Reason: in the replay the floor cost about EUR 100 of profit over two years (tiers only +EUR 343 against +EUR 393 without protection, with the floor +EUR 241), and on the executed trades since 2026-12-14 it would have changed only the three LISTA trades (net about EUR -0.6 for tiers and floor together). The tiered trail stays. The dashboard text and the Strategies page show the floor only while it is on. The entries below that describe the floor as active are superseded by this one.
- AI Trader weak-market entry block (2026-12-21, code in git, not deployed: needs a pull and a restart on the Pi right after a completed cycle, no migration; evidence in docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md). While at least `AI_TRADER_WEAK_BLOCK_DOWN_PERCENT` (default 70) percent of the liquid watched markets are down over 4 hours AND the median 6-hour move is negative, the AI Trader opens no new position: the brief says entries are blocked, the validator rejects any BUY (`ENTRIES_NOT_ALLOWED`), the review still runs, and EXIT, ADJUST and the OBSERVE verdicts keep working. It opens again as soon as the market is no longer weak (`AI_TRADER_WEAK_BLOCK_RESUME_HOURS`, default 0; a wait of 3 hours was tested and would have cost about EUR 26 on the 43 closed AI trades). Unknown breadth blocks too (no market data, no new positions); 0 switches the block off. New module `ai-trader-weak-market-gate.mjs`, new feature `r6h` and `breadth.h6`, a `BLOCK` INFO item per blocked review, `weakBlock` in the AI Trader status and in the run's `review_context` (with the 4 h breadth and 6 h median of every review, so the rule can be re-tested on more trades), and a "BUYS BLOCKED" state on the dashboard push badge. On the 43 closed AI trades the block would have stopped 8 buys worth EUR -2.4 (5 losers, 3 winners): about neutral: it would have stopped four weekend losers (EUR -17.4) but also three earlier winners (EUR +18.9); it does not make the AI Trader profitable in a falling market. In a strong or mixed market nothing changes: the AI Trader and its experiment push work as before. Tests: `ai-trader` and `dashboard` (see docs/TESTING.MD).
- Profit protection and Claude watching the other strategies (2026-12-21, code in git, not deployed: needs a pull and a restart on the Pi right after a completed cycle, no migration; evidence in docs/reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md). (1) Trend Pullback: the 4% trailing stop on hourly closes tightens to 3% once the best close is +6% above the entry and to 2.5% from +10% (`tightTrail*`, `tighterTrail*` in `TREND_PULLBACK_RULES`). (2) Trend Pullback profit floor: a strategy SELL on the live bid and the stored `high_water_price`: after a +3% peak the position is sold at entry +0.7%, after +5% at entry +2% (reason `TREND_PULLBACK_PROFIT_FLOOR`, executed like any strategy SELL, so no new execution reason or migration; checked each engine cycle, about every 5 minutes, and not on a stale quote). The strategy version stays `3.5.1-trend-pullback`; each step is switched off by setting its `...FromGainPct` to 999. Replay of the real engine over two years: +€390 before, +€241 after (trail only +€343, floor only +€279), win rate 42/47% to 49/60%, maximum drawdown about €100 per year before and €91/€74 after: the rules protect profit but cost about 38% of the replayed profit and do not remove the portfolio drawdown. (3) The AI Trader's model call also judges the open positions of the other strategies (HOLD or EXIT, observation only): new action type `OBSERVE` in `AI_Crypto_Bot_AI_Trader_Runs.actions` (no migration), never a signal, kept out of the activity list; prompt version `2026-12-21-observe`; read-only report `npm run report:observed-exits`. Buy-watch text and the Strategies page show the new exits. Tests: `trend-pullback-strategy`, `ai-trader`, `observed-exit-report`, `strategy-watch` and `dashboard` (see docs/TESTING.MD).
- Open-position exit checks no longer wait for the whole candle ingestion (2026-12-21, code in git, not deployed: needs a pull and a restart on the Pi right after a completed cycle, no migration). The one-minute exit monitor was deferred while a full cycle ran and was served only after ingestion, which took 115 s on average in a plain slot (max 268 s), 166 s at :15/:30/:45 and 234 s at the full hour (max 299 s), so a stop or target could be checked 2 to 5 minutes late. `market-data-ingestion.mjs` `run({ onCheckpoint })` now calls the checkpoint before every wave of two candle batches; `runtime-cycle.mjs` passes `runPendingPositionExitCheck` as that checkpoint for the candle ingestion pass. The check runs between waves, never beside candle work, keeps the existing paper-trading lock and idempotency, and is a no-op when no monitor slot is waiting. A failing checkpoint is recorded as a warning and ingestion continues. Tests: 3 new in `market-data-ingestion.test.mjs`, 1 in `runtime-cycle.test.mjs`. Evidence and measurement: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md (C5).

- Buy-watch "BUYING" means a buy that can happen (2026-12-21, needs a pull and a runtime restart on the Pi for the backend part): Trend Pullback showed BUYING for hours while holding 9 positions because TAO-EUR (cooldown) and LINK-EUR (held by the AI Trader) kept a BUY signal every cycle that the executor skipped (`COOLDOWN_ACTIVE`, `MARKET_OCCUPIED_BY_OTHER_STRATEGY`); the watch only looked at the signal. Now `applyExecutionOutcomes` (`strategy-watch.mjs`) reads the executor's latest BUY outcome per market (`listLatestBuyOutcomes`, read-only, same audit columns the dashboard already reads) and, when every BUY candidate of the latest analysis was skipped, reports CLOSE with a new field `blockedBuys` (`symbol`, `reasonCode`) on `deepDipWatch`, `trendPullbackWatch` and `squeezeBreakoutWatch`; the buy-watch summary says "Buy signal but nothing bought: TAO-EUR (in cooldown), LINK-EUR (held by another strategy)". If the outcomes cannot be read the signal status stays. Trading behaviour is unchanged: the bot always skipped these safely. Agent brain: a lobe that holds positions now reads HOLDING under its number (unless it is really buying or the AI is thinking), so "9" and "BUYING" no longer contradict each other. The AI Trader's "n/10" stays: its 10-slot cap is still enforced in `ai-trader-service.mjs` (next to its capital share of 75/65/55%). Tests: `tests/strategy-watch.test.mjs`, `tests/data-api.test.mjs` (35/35), `tests/agent-brain.test.js`, `tests/dashboard.test.js` (65/65). No migration.

- Agent brain position counts after the capital model (2026-12-21): the lobes still used hardcoded slot counts (Deep Dip, Trend Pullback and Squeeze Breakout 8 each), so a strategy holding 9 positions read "8/8", and the count came from the 12 drawn nodes only. Now a strategy without a cap (Deep Dip, Trend Pullback, Squeeze Breakout) shows its real number of positions (counted before the node limit) and its ring shows its share of all open positions; only Crash Rebound (basket of 5) and the AI Trader (10 slots, still enforced in `ai-trader-service.mjs`) keep "n/N". The buy-watch step "A free ... slot: n of 8 positions in use" (shown as a failed check at 9 positions) is replaced by "Room to buy: no position limit for ... (n open); the usable capital decides." Display only: trading behaviour unchanged. Tests: `tests/agent-brain.test.js` and `tests/dashboard.test.js` (65/65 pass). New rule in AGENTS.md section 6: check the brain after every change to limits, capital or strategy rules. The unused `maxOpenPositions` fields of the buy-watch API are left as they are.

- Server-side protection for `strategies` and `live-guide` (2026-12-20): both pages are added to `protectedPages` in `api/protected-page.mjs` and to the protected-page route in `vercel.json`. Before, a live check without a session returned the HTML (200) for both, while `settings` redirected (302); the browser-side guard in `auth.js` was the only protection. New test in `tests/runtime-api-proxy.test.mjs` (9/9 pass). Vercel only; no change on the Pi.

- Documentation consolidation (2026-12-20, documentation only, no code change): the root `CHANGELOG.md` was merged into this file (the only changelog now); `docs/RISK_MANAGEMENT.md` was rewritten after checking it against the code (five strategies and hard stops, capital model, ceiling of 60, AI Trader exits, live limits); `AGENTS.md`, `README.md`, `ROADMAP.md`, `prompts/README.md` and `.github/copilot-instructions.md` now state that there is no development phase plan, that Claude Code is used since 2026-12-13 (Copilot before), and how the three phase numberings (build plan 01-21, Pi migration 1-10, migration counter 8.NN) differ; stale budget/position-limit statements in ARCHITECTURE, KNOWN_ISSUES and SCHEDULING were marked superseded; deployment of `84c05f2` added to the operations log.

- AI Trader ADJUST audit logging (no behaviour change, no schema change, not yet deployed to the Pi): every ADJUST item in a run's `actions` (accepted or rejected) now also stores `proposedTargetPct`, `proposedStopPct`, `currentTargetPct` and `currentStopPct` (percent from entry, stop positive = below entry). Why: since 2026-12-20 BCH-EUR had 8 ADJUSTs rejected as `STOP_NOT_TIGHTER` while the model's analysis said it was lowering the target; the proposed values were not stored, so the cause could not be proven. The validation rules are unchanged. Test: `tests/ai-trader.test.mjs` (58/58 passing).
- Phase 8.38 migration (`phase-8.38-ai-trader-review-context.sql`) and logging: each AI Trader run now stores `review_context` (jsonb, nullable): the prompt version (`2026-12-20-abcd`), the shortlist the model was shown (symbol, price, LATE flag, 1h/4h/24h/3d/7d returns, RSI, volume ratio, distance from the 7-day high, spread, turnover), the market situation (label, percent of liquid markets down), whether the push was wanted, paused or active, whether entries were allowed, free slots and the remaining budget. Why: to compare the model's picks with the other candidates of the same review (plan step 1 in docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md). About 4 KB per review; old runs stay NULL; building it never stops a review. No new grants (the paper role already has SELECT and INSERT on the runs table).
- Phase 8.37 migration (`phase-8.37-audit-dedupe-select.sql`, applied on the Pi 2026-12-20): `GRANT SELECT (outcome, reason_code)` on the execution audit to the paper writer role. With it, the one-row-per-decision dedupe is active again: a skip with the same portfolio, decision, outcome and reason is stored once; EXECUTED rows are always stored. No data change. The earlier version failed without the grant (42501).
- Agent brain: position nodes now sit 15 to 45 degrees from their strategy lobe (was 20 to 46), so the first two positions of a strategy hug its lobe and keep a clear gap to the next strategy.
- Live mode colours: the banner, badge, frame and footer pill use the softer red of the Raspberry Pi error bar instead of the bright red.
- Agent brain: position nodes sit closer to their own strategy (20 to 46 degrees from the lobe instead of 26 to 54, and nodes may use angles nearer the left/right edge), so a Trend Pullback position no longer ends up beside the AI Trader. The dotted wires from a position to its strategy glow more.
- Strategies page: the explanation of each of the five strategies is now in Dutch, in plain language, including how the AI Trader (Claude) works (what it receives, what it returns, what it may not do, the push and its pause in a weak market). The rest of the dashboard stays English.
- AI Trader (D, 2026-12-20): neutral wording. The AI prompt and the experiment-push text no longer mention paper trading, simulated money or real money, so the model reasons the same way in paper and live mode (push logic unchanged). An attempt to store a repeated skip only once in the execution audit was reverted the same day: the paper writer role only has column-level SELECT on the audit table, so the NOT EXISTS check failed with SQLSTATE 42501 and stopped one paper-trading cycle (15:06). Dedupe needs a GRANT SELECT (outcome, reason_code) migration first; see docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md.
- AI Trader (C, 2026-12-20): more facts per open position in the brief. Target and stop are now a distance from the entry price (with the stop_pct the model must beat: ADJUST only accepts a smaller number), plus the highest price since the entry (hourly candles, so approximate) and how far the price is below it, how the median liquid market moved since the entry and the difference with the position, and the model's own last two HOLD/EXIT verdicts with their age. The prompt explains the fields, asks the model to stay consistent with its earlier verdicts and to send the EXIT action when an earlier EXIT verdict has not improved. Why: the model has no memory, 5 of 8 stand-alone EXIT verdicts were reversed at the next review and 32 ADJUST proposals were rejected as STOP_NOT_TIGHTER. Display only: nothing here can sell or loosen a stop. A failing facts computation never stops a review. About +60 tokens per open position per review.
- AI Trader (B, 2026-12-20): regime-aware profit management in the prompt. The brief now states the market situation (STRONG, MIXED or WEAK, from the same 24 h breadth as the dashboard badge). The system prompt says: in STRONG or MIXED do not lower a target, protect a winner by raising the stop in steps (at least 2.5% under the current price); in WEAK protect profit earlier (stop just above entry once up 1.5%, target may be lowered); EXIT when the thesis is broken in any market; stop_pct is explained as a distance from entry with an example. Replaces the old line that invited the model to sell once the best part of the move was done. Prompt text only: stops can still only be tightened and no limit changed. Evidence: docs/reports/AI_TRADER_PRE_LIVE_REVIEW_2026-12-20.md (AI management 39.3 against 52.0 points for the original plan on 35 not-weak trades; lowering the target cost 10 points on 14 trades).
- AI Trader (A, 2026-12-20): every candidate line in the brief now carries `tag=LATE(24h +x%)` when the market already rose 4% or more in 24 hours and `tag=NOT_LATE` otherwise; the shortlist has a new bucket "not late and turning up" (24 h under 4%, 4 h positive, RSI under 60; at most 6, listed second so the length cap cannot cut it; the cap is now 26 markets); the push clause asks for the best candidate that is not LATE and for a reason when a LATE one is taken; the system prompt explains the tag. Information for the model only: no validator rule, no limit changed. Evidence and numbers: docs/reports/AI_TRADER_PRE_LIVE_REVIEW_2026-12-20.md (13 buys after a 4%+ rise: 3 wins, average -1.4%; replay of 1,881 same-plan simulations: late +1.15%, not late and rising +2.36%).
- Dashboard header: the MARKET and PUSH badges now sit in the top header next to the PAPER MODE badge, and the text "AI Crypto Bot" is removed from the dashboard header so everything fits on mobile. The AI usage panel no longer shows the latest market view and analysis text (still stored in the database).
- Dashboard: under Portfolio Value a small note reads "Started with €2,000.00 on 19 Dec 2026" (starting capital and start date of the active portfolio). In live mode it shows the Bitvavo balance taken over and the date of that take-over: funding the live portfolio now also resets its `created_at`. `dashboard-data` gains `portfolio.startedAt`. No schema change. The Pi must be updated and restarted for the date to appear.
- Dashboard: the Open Positions panel now sits directly under the AI Trader panel. The facts under each position (opened by, current signal, invested, entry, current price, P&L, opened, targets) are a bullet list. The "Sell now" button is a soft tinted pill with a dot and shows the result of selling now after the exit fee (0.25%) and slippage (0.10%): green when it is positive, red when negative. Display only.
- OneSignal: SELL notifications mark the result in colour. A profit reads "🟢 SELL 𝗣𝗥𝗢𝗙𝗜𝗧" and a loss "🔴 SELL 𝗟𝗢𝗦𝗦" (bold letters; push text cannot carry real colour), and Android also gets a green or red notification accent colour (`android_accent_color`). Break-even is unchanged.
- Settings: the Strategies card, the AI Trader limits card and the Bitvavo connection block start collapsed.
- AI Trader: it now reads and manages only the open positions of the active mode (paper or live portfolio); before, it read every open position.
- Live trading: the Bitvavo API key, secret and the two live limits are now entered on Settings → Trading mode → Bitvavo connection (write-only, saved to an owner-only file on the Pi; `PUT /api/v1/live-credentials` with actions save/test/clear, allow-listed in the Vercel proxy). Live no longer needs `ENABLE_LIVE_TRADING` or any .env edit (the flag is only an optional fallback). Migration 8.35 was applied on the Pi on 2026-12-19 and the paper role may update the live order log (database contract adjusted).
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
- Dashboard: the database size is shown again in the Raspberry Pi bar at the top ("Database: 2.3 GB"), under the boot and service start times. It uses the same `databaseSize` health value as the Infrastructure block. Display only.
- Dashboard: the Win Rate is rounded to one decimal (for example 57.1%). On mobile (under 768 px) the Paper Trades count is also shown as a card next to Realized P&L; on wider screens it stays in the collapsed detailed P&L section. Display only.
- AI Trader: the daily request limit that can be set in Settings now goes up to 200 (was 100). Migration `raspberry-pi/migrations/phase-8.34-ai-trader-call-limit.sql` replaces the CHECK constraint on `AI_Crypto_Bot_AI_Trader_Settings`; the API bound and the form follow. The operator set it to 150: one request costs about 16k tokens (mostly the CLI's fixed overhead), so 150 requests are about 2.4M tokens a day, which fits the Pi's `AI_TRADER_MAX_TOKENS_PER_DAY` of 3,000,000. The plan-usage guard (pause at 90%) is unchanged.
- Dashboard, AI Trader panel: "a profit is secured" is only said when the stop is above the purchase price plus the selling costs (a position's entry price already contains the entry fee, so that is entry / 0.9965025, about +0.35%). A stop between the purchase price and that point reads "only just above the purchase price, so after selling costs the result will be about zero"; below the purchase price it still says a loss is possible. Checked on the live positions: the entry price is the bought price plus the 0.25% entry fee. Display only.
- Dashboard, AI Trader panel: the position rows are written in plain sentences, one per line ("Current price … · bought at …", "Sells by itself if the price falls to … That is above the purchase price, so a profit is secured.", "Sells by itself at … (x% higher).", "Closes at the latest in … h."). The fold-out reads "What the AI thinks" and starts with the stance in words ("The AI would keep this position." / "…would sell… only its opinion" / "…is selling it") before the model's own reason. The market name is blue like in Recent Trades, also in "Current signals for open positions". Display only; the model's prompt and answer are unchanged.
- Dashboard, AI Trader panel: each position row now starts its facts line with the current price and the entry price ("Price €7.28 (entry €7.08) · Stop …"), so the stop, target and "above entry" can be read against the price. Display only.
- Dashboard, AI Trader panel: the EXIT badge no longer blurs two different things. A real EXIT proposal that the engine is executing now reads **SELLING** (red, first), while an EXIT verdict that is only a recorded opinion reads **AI WOULD SELL · NOT EXECUTED** (amber). Seen with PEPE on 2026-12-18: the 18:00 review gave both a real EXIT action and an EXIT verdict, and the engine sold at 18:05; at 14:33 the verdict alone had sold nothing. Display only, no trading logic changed, nothing to restart on the Pi.
- Dashboard, AI Trader panel: the position rows are more useful and more compact. Each row now shows the stop (with its distance below the price, and "above entry: profit locked" once it was raised), the target distance and the time left, next to the P&L with two decimals; the AI's note sits behind a fold-out that opens by itself on rows that need attention (EXIT call, stop within 1.5%, under two hours left), and those rows come first. The Pi status gains `positionPlans` (display only, rebuilt with the engine's own plan function; a failed read leaves it empty). No trading logic changed.
- Dashboard, AI Trader panel: every open AI position now has its own row with the AI's latest recorded verdict (HOLD or EXIT), its short reason, how long ago it was reviewed and the current P&L. Display only: the Pi status gains `positionVerdicts` (newest shadow verdict per position out of the last eight runs, read only); the verdicts still never become signals and do not touch the engine, the Risk Manager or the executor. The Pi must be updated and restarted for the rows to fill; until then they read NO REVIEW YET.
- Dashboard, AI Trader panel: removed the dollar cost everywhere (the "Cost today" tile, the cost in the 7-day list and in the AI buy-watch step). It was a list-price equivalent that is not charged on the plan, so it only distracted. The cost is still stored and still drives the optional daily cost limit; only the display is gone. Requests, tokens and plan usage remain.
- Shadow-exit note, clearer: the AI's percentage is the price move before fees while the actual P&L is after fees, so they looked comparable when they were not (an AI exit at -2.45% looked better than the actual -2.54% yet was €0.24 "worse"). The note now names both prices and labels the percentages "before fees" / "after fees", and the euro difference is the price difference times the quantity. When the real sale was the AI's own EXIT call (execution reason `AI_DECISION`, sold within 20 minutes of the signal) the note reads "AI's own exit: signalled <time> at <price>, sold N min later at <price>" and shows what the wait cost or gained. The delay is the engine's ~5-minute check interval: it executes an accepted EXIT signal on its next check.
- Migration `raspberry-pi/migrations/phase-8.33-ai-trader-shadow-read.sql`: `GRANT SELECT` on `AI_Crypto_Bot_AI_Trader_Runs` to `ai_crypto_bot_runtime_reader`. The shadow-mode trade queries read the run history, and without this grant the dashboard returned 503 (SQLSTATE 42501) right after the shadow-mode deploy. Applied on the Pi as the `postgres` owner on 2026-12-18 and verified (`has_table_privilege` true, `/api/v1/dashboard-data` back to 200). No schema change.
- AI Trader shadow mode: at every review the AI now also gives a HOLD or EXIT verdict for each open position (new `positions` array in its answer, with a short reason). The verdicts are **only recorded, never executed**: they are stored as `SHADOW` items in the existing `actions` jsonb of `AI_Crypto_Bot_AI_Trader_Runs` (symbol, verdict, price, P&L % versus entry), they never become signals, and real exits still come only from an EXIT action, the stop, the target or the time limit through the Risk Manager. The brief also gains a market-breadth line (share of liquid markets down over 4h and 24h, with the median), so the AI can judge a position against the market turn. `SHADOW` items are filtered out of the dashboard activity panel. No schema change and no migration. Trade history and Recent Trades items carry a new additive `shadow_exit` field (reviews, exit votes, last verdict, first EXIT time/price/P&L %), joined from the runs made while the position was open. The trade history shows it per trade, in both directions: "AI would have sold <time> at <P&L %> · actual <P&L %> · AI exit €x better/worse" (a loss the AI would have cut earlier, or a profit it would have taken smaller), "AI would have held" when it never said EXIT, and for open positions the current verdict. Purpose: after a week, judge from evidence whether an AI EXIT should ever be executed. Tests: `raspberry-pi/tests/ai-trader.test.mjs`, `raspberry-pi/tests/dashboard-repository.test.mjs`, `tests/trade-history.test.js`.
- Dashboard: Realized P&L moved out of the collapsed "Show detailed P&L" section into the top row, next to Open Positions Gain/Loss. With seven tiles the two-column grid no longer stretches Gain/Loss over the full row, so it is half width with Realized P&L beside it. The detail section keeps Available Balance, Paper Trades and Tracked Markets. Markup and tests only. `AGENTS.md` section 5 updated.
- Dashboard: the top row of the portfolio summary now ends with Open Positions Gain/Loss instead of Paper Trades; Paper Trades moved into the collapsed "Show detailed P&L" section, in the place Open Positions Gain/Loss had. Markup and tests only (the data attributes are unchanged, so the dashboard script is untouched). `AGENTS.md` section 5 was updated to match.
- Trade history and Recent Trades: AI Trader trades now show where the entry came from. A badge in the Strategy column of the history (and an `Origin:` line in the dashboard's Recent Trades) reads **Experiment pick** for a buy the AI made under the "buy something anyway" nudge (its thesis starts with `[experiment pick]`) and **AI choice** for any other AI Trader buy; a SELL carries the origin of the BUY that opened its position. Other strategies get no badge. The origin is the new additive field `entry_origin` (`AI_CHOICE`, `EXPERIMENT_PICK` or `null`) on the recent-trade and trade-history items, read with a join on the opening BUY's AI decision: no new route, table or migration. Entries and exits are unchanged. Verified against the live data: all 12 AI Trader entries so far are experiment picks. Tests: `raspberry-pi/tests/dashboard-repository.test.mjs` (origin on BUY and SELL) and `tests/trade-history.test.js` (badge).
- Phone: the line above the Agent Brain (for example "153 MARKETS · SCAN 23:21") was cut off at its top edge because the brain is drawn 12% larger on a phone; the drawing now sits 3.5% lower inside its frame so the line is fully visible (the empty margin at the bottom absorbs the shift). iPad: the header clock is larger (40 to 56 px).
- Agent Brain (CSS only): the text in the brain is brighter. My earlier visual refinement had made the caption in the core thinner and more transparent (62% opacity), and "CANDLES IN" used the blue status colour that also pulsed down to 35% opacity over the line work. The captions (AGENT, CANDLES IN, NEW SCAN), the ring label above the brain (for example LOADING CANDLES · SCAN 21:53) and the "4m ago" note are now near white with a dark outline that separates them from the lines behind them; CANDLES IN pulses only from 100% to 72%. The animation is still gated by the same data-state rules, so STOPPED and UNKNOWN stay static.
- Dashboard: removed the "At a glance" card completely: its markup, the script that filled it (`renderGlance` and its three helpers), its CSS and the tests that covered it. The data it summarised is still on the dashboard in the Agent Brain, the buy watch, the activity block and the lists. The API payload and `js/plain-language.js` are unchanged (the trading-status helpers there are now unused by the dashboard and are a later cleanup candidate).
- Agent Brain: the Trend Pullback and Squeeze Breakout lobes sit higher, level with the centre of the core (angles 162 to 177 and 18 to 3 degrees, about 70 px at the 1000-unit drawing size). This gives the AI Trader lobe at the bottom more room and evens out the spacing. Only the positions change; status handling and animation are untouched.
- Dashboard (CSS only): the expanded "Show detailed P&L" section (Available Balance, Realized P&L, Open Positions Gain/Loss, Tracked Markets) now matches the rest of the dashboard. The four figures are calm rows (label and info button left, value right) in the same soft surface as the other opened cards; before they were large tiles inside a tile, with their own shadow, and Tracked Markets sat alone on a third row because it lives in a separate list.
- Paper portfolio: the word SELL in the recent trades list is no longer always red. It is red only when the trade lost money; a profitable or break-even sale is green, like the P&L (the dashboard and the trade history already worked this way). New helper `setSellOutcomeTone` in `js/formatters.js`; `tests/portfolio.test.js` covers a win, a loss and a break-even sale.
- Trade history: removed the small "All Stored SELL Executions" line above the Trade Statistics heading (markup only; the statistics are unchanged).
- Dashboard (CSS only): running text uses one colour (#cdd6e6) a little whiter than the muted label grey, for the trade details, strategy descriptions, notes, empty states and AI usage hints; small labels keep the muted tone so the order label < text < value stays clear. Current signals for open positions are now plain rows on the card surface, like Recent Trades, instead of raised cards with their own background and border.
- Dashboard: the trade details and the open positions now show how much money was put into a position (units × entry price, for example €150.00), next to the entry price. Recent Trades shows `Invested: €…` for a buy and for a sell (the cost of the units sold); Open Positions shows `Invested €…` before the entry price. The amount is derived from data the API already returns (no new route, query or migration) and is the order value before fees, the same "Invested Amount" the history page uses. `tests/dashboard.test.js` covers the three places.
- Dashboard: the buy watch ("How close is each strategy to a buy?") now sits directly below the AI activity and usage card, ahead of Recent system activity and At a glance. Markup order only.
- Dashboard: the AI activity and usage card now sits directly below Infrastructure (both are system views), ahead of Recent system activity, At a glance and the buy watch. The keyboard focus ring on card headings is now a soft ring around the heading. Markup order and CSS only.
- Dashboard (CSS only): the five list cards (Current strategies, Open Positions, Recent Trades, Current signals for open positions, Emergency State) use the full width like every other card, so opening one no longer sits beside another. Usage and distance bars show an obviously empty track (lighter, with a hairline) and a fill with a brighter end, so it is clear where the value stops (the AI plan bar at 73% was hard to read). Card headings keep their status pill next to the chevron instead of in the middle, and hovering a heading brightens its title instead of painting a flat band. The Current strategies items use a full soft tinted border instead of a one-sided coloured bar on a rounded box.
- Dashboard: clearer grouping inside the opened cards, kept soft (CSS only). Every opened block is now one calm surface: the heading on top, a hairline under it, then the content. Infrastructure, Recent system activity and At a glance are one card each instead of a heading card with loose content below it, and the activity strip and glance list no longer sit in a card of their own. Tiles and rows (infrastructure tiles, AI usage tiles, the strategy detail rows) use a faint tint instead of an outlined box, and blocks inside a card have an even 14 px rhythm.
- Dashboard: everything is collapsed by default except Portfolio summary and the Agent Status card with the Agent Brain. Newly collapsible: Recent system activity (the activity strip), How close is each strategy to a buy?, AI activity and usage and Emergency State (the latter two keep their status pill in the header). Infrastructure, At a glance and Recent system activity got the same card-style header as the other panels. Markup and CSS only: every data attribute is unchanged, so the dashboard script is untouched. `tests/dashboard.test.js` was adjusted for the new elements.
- Dashboard: Infrastructure moved out of the Agent Status card into its own block below it, collapsed by default (same data attributes and script; markup and CSS only). The content is modernised: a facts row (device model, database size, last health check), service status tiles (server, PostgreSQL, database) and resource gauge tiles (disk with used/total, temperature, CPU, memory) with large figures and a slim bar that turns green, amber or red with the existing thresholds. On phones the services stay in one row and the gauges use two columns. The old `archive-health-panel` styles were removed. `tests/dashboard.test.js` now checks the block sits outside the Agent Status card, is collapsed, and has every metric exactly once.
- Agent Brain: every strategy ring now shows how many of its position slots are in use as soon as it holds a position (AI Trader 8 of 10 = 80% filled and the value reads 8/10; Deep Dip, Trend Pullback and Squeeze Breakout have 8 slots, Crash Rebound 5). Without open positions a ring keeps showing the buy closeness as a percentage; it used to do this only for the AI Trader, with a fixed 3 slots (so 3 or more positions filled the ring completely). Also a finer visual style for the brain (CSS only, `css/dashboard-modern.css`): hairline grid, rings and ticks, glassier lobes with a rim light, labels without the heavy dark outline, a layered core glow and a darker status pill. Structure, status gating and animation rules are unchanged: STOPPED and UNKNOWN stay static. `tests/agent-brain.test.js` covers the slot rings (19/19).
- Dashboard design polish (CSS only, `css/dashboard-modern.css`; no markup, data or script changes): on iPad and desktop Portfolio Value is a full-width headline tile with a somewhat larger figure, and the last summary tile spans the row so none is left alone; the tiles keep their compact height (a first version stretched them to the height of the Agent Status card and was far too large). The buy-watch rows and the AI usage tiles use a full tinted border (and a small coloured dot before the strategy name) instead of a coloured bar down one side. Smaller refinements: themed text selection, scrollbar and caret colours, balanced heading wrapping, and a hover state on collapsible panel headings (respecting reduced motion). Phones are unchanged.
- Test fix: `analytics and recommendations endpoints handle recommendation generator inputs` used one strategy version (`1.0`) for two different strategies, so the analysis grouped them together and produced two instead of three recommendations; the fixture now gives each strategy its own version, and the leftover `analysis-bundle` assertions now check that the removed export views return 400.
- Removed the data exports (the operator now reads PostgreSQL directly). Gone: the Exports page (`exports.html`, `js/exports.js`) and its links from Analytics and Recommendations; the runtime routes `view=export`, `export-count`, `analysis-bundle`, `analysis-export-manifest` and `analysis-export-page`; `lib/analytics-exports.mjs` and `lib/dashboard-exports.mjs`; the repository methods and SQL behind them (about 1,500 lines of `dashboard-repository.mjs`); the `exportCounts` field of `view=analytics`; the export styles; `exports` from the protected-page lists (`vercel.json`, `api/protected-page.mjs`, `js/auth-service.js`, `scripts/validate-project.js`). Kept: `analytics`, `analytics-history`, `recommendations` and `benchmark` views, trade history, all tables and migrations (no schema change), and the shadow-exit data in the dashboard payload (nothing reads it any more; a later cleanup candidate). A request for a removed view now returns 400. Vercel functions stay at 3 of 12.
- Analytics: retired strategy versions (such as `3.5.0-trend-pullback`, which ran one day in December without a trade) no longer appear in "Realized results by strategy" and the strategy funnel unless they have closed trades, entries or open positions. Active strategies are always listed, and the history of retired ones with trades is kept.
- AI Trader: a Bitcoin drop of 1.5% or more within the hour now also starts an extra review while AI positions are held, even when all ten slots are full (before, the extra review only ran when a slot was free). Same minimum of 20 minutes since the last request and the same daily call, token and cost limits; a Bitcoin rise still only triggers a review when there is room to buy. Nothing else in entries, exits or limits changed.
- Dashboard fix: "Current signals for open positions" now shows the latest signal of the strategy that opened the position. It used to show the newest decision of any strategy for that market, so an AI Trader position (e.g. LTC-EUR) could appear with a Crash Rebound HOLD whenever both wrote a decision in the same cycle. Another strategy's signal is only a fallback when the opening strategy has none.
- Analytics: weekly benchmark comparison (`view=benchmark`, new section on the Analytics page, `js/benchmark.js`). For each rolling 7-day window it compares the portfolio with an equal-weight basket of the watched markets, BTC-EUR, and the basket scaled by how invested the portfolio was, and reports alpha in percentage points with a verdict. Read-only, computed on demand, no new table, no new Vercel function. Purpose: tell skill from market direction before trusting paper results.
- Dashboard login: sessions no longer expire a fixed eight hours after sign-in. They now slide: every authenticated request renews a 7-day idle window (`API_SESSION_TTL_MS`, default 604800000), up to an absolute cap of 30 days (`API_SESSION_ABSOLUTE_TTL_MS`, default 2592000000); the cookie lives as long as the cap. Each device still has its own session, so each device signs in once and then stays signed in while used. Logout, a changed dashboard password and the session capacity behave as before. Deployment note: a Raspberry Pi `.env` that still sets `API_SESSION_TTL_MS=28800000` overrides the new default and must be changed (or the line removed), then the runtime restarted.
- Paper-trading limits raised so the number of positions does not block quality trades (paper trading, faster learning): regular strategies 7 → 14 positions with a €2,000 shared entry budget (was €1,500); Deep Dip 4 → 8, Trend Pullback 5 → 8, Squeeze Breakout 5 → 8 (budget €1,000, was €650); portfolio-wide maximum 19 → 32 (14 + 8 + 10 AI); the exit monitor and analysis context accept up to 32 positions. Unchanged: entry and exit rules, Crash Rebound's basket of 5 (it is a ranking rule), the 15% single-position cap, cooldowns, the daily 5% / portfolio 15% / emergency 20% drawdown limits. Available cash is shared, so the budgets are ceilings, not guarantees.
- AI Trader: up to ten open positions (was five) from an own budget of €1,550 (was €800), positions still about €150 (7.5%). To keep the other strategies' room the portfolio-wide maximum is raised from 9 to 19 (9 + 10); the position-exit monitor and the analysis context accept up to 19 positions as well. The drawdown limits, cooldowns, per-market rule and the 15% single-position cap are unchanged. Note: ten AI positions can hold about €1,500 of a roughly €2,000 portfolio, and all strategies share the same cash, so a full AI book leaves little cash for the others.
- Dashboard (768 px and wider): the buy watch ("How close is each strategy to a buy?") and "At a glance" now use the full width; the strategy rows flow into columns (3 on desktop, 2 on iPad) instead of one stack. This replaces the side-by-side pairing of those two from the previous entry.
- Dashboard layout from 768 px (iPad and desktop): the Agent Status card with the Agent Brain sits beside Portfolio summary (5 of 12 columns for the summary, 7 for the brain); "At a glance" and the buy watch are paired the same way below the activity strip. Phones stay one column. Between 768 and 1039 px the brain text is enlarged like on a phone.
- Dashboard: the Agent Status card with the Agent Brain now sits directly under the key figures, above the activity strip; "At a glance" moved to below it.
- AI Trader sizing: positions are about €150 (7.5% of the portfolio, still below the 15% maximum) instead of €100, at most five at a time instead of three, from an €800 own budget (was €400; now `AI_TRADER_RULES.reserveEur`). Entry and exit rules are unchanged.
- AI Trader decision records: BUY confidence is now the model's own confidence, floored at 70 (the Risk Manager minimum, so the gate behaves as before; the raw value stays in `indicators.modelConfidence`) instead of a constant 100. A model EXIT carries the model's confidence; rule-based exits stay 100. The reason text now says why: plan rank, target, stop, maximum hold, price versus analysed price, spread and the AI thesis for a buy; bid, target or stop and hours held for an exit. The leading code (`AI_TRADER_TRIGGERED` ...) is unchanged.
- Documentation: `docs/AI_TRADER_FLOW.md` shows which component (Bitvavo, PostgreSQL, Claude CLI, validator, engine, Risk Manager, executor, OneSignal) does what in the AI Trader buy and sell path, and the difference between AI signals and engine decisions.
- Agent Brain on phones: drawn 12% larger (was 7%); positions avoid angles closer than about 26 degrees to due left/right so their labels stay inside, and the ring caption sits a little lower. Desktop is unchanged.
- Agent Brain, positions: a position now sits on the market ring beside the lobe of the strategy that opened it (at least 26 degrees off, never straight up or due left/right, always 18 degrees from another node), joined to it by a straight, glowing dotted line in the strategy's colour that stops just short of the lobe. The node at the end of the line fades softly in and out the whole time while the agent is running (ACTIVE, ANALYZING, IDLE, ERROR; static otherwise). The meandering wires were dropped. The brain is back to its former desktop size (640 px, 6 of 12 columns) and drawn 7% larger on phones; the ring caption moved down a little so nothing is cropped.
- Agent Brain: the dotted position wires glow in their strategy colour (brighter, slightly thicker), and the brain is larger again: up to 1000 px wide, with the wider status card from 1180 px.
- Agent Brain: the interval suffixes (1h, 15m, 1d) are removed from the four strategy names; the AI lobe keeps "LLM".
- Agent Brain larger again: up to 920 px wide, and on screens of 1280 px and more the status card spans 8 of 12 columns (the buy-watch card 4).
- Agent Brain: bigger on desktop (the stage is up to 760 px wide and the status card spans 7 of 12 columns) and readable on phones (the SVG text is enlarged below 560 px). The AI lobe's review age is now the short "16m ago" above the "AI", where it no longer runs into the value or the ring. Position wires meander instead of hugging the outside: they curve through the gaps between the lobes but stay clear of every lobe (a test samples the curves).
- AI Trader cadence fix: the interval set in Settings is now the maximum time between requests. Before, the model's own `next_review_minutes` (15–120, up to 180 accepted) replaced it, so the AI kept asking hourly although 45 minutes was set. The model can still ask to look sooner (never below 15 minutes). The dashboard's "Next request" estimate follows the same rule and uses the review interval while an AI position is open; skip reasons are shown in plain words ("at least 15 min between requests" instead of "too soon").
- Agent Brain layout reverted to a circle: the market ring and the five lobes are circular again, and the two hemispheres sit large in the middle (left in the status colour, right in its tint), over the core, with the glow and the horizontal market label kept.
- Agent Brain shape (2) (superseded by the circular layout above): the outline is an oval that is wider than tall and narrows at the back, with a small notch at the front and the back of the fissure; the market ticks now sit outside the edge instead of crossing it.
- Agent Brain shape: the outline is now drawn as two symmetrical, oval hemispheres seen from above (Bézier outline, rippled edge, fissure with shallow notches); the market ticks, open positions and signal routes follow that edge, and the strategy lobes sit inside the hemispheres.
- Agent Brain: the market label ("48 MARKETS · SCAN", "LOADING CANDLES") is now horizontal above the brain; the hemispheres are narrower and oval with a denser web of folds, and the lobes moved slightly inwards to fit.
- Agent Brain redesign: the cortex is drawn as a brain seen from above, two glowing hemispheres (dashboard blue and cyan; amber with red on ERROR; grey when STOPPED or UNKNOWN) with folds, a bright fissure and a folded rim along which the market ticks and open positions sit. The strategy lobes, core, signals and all status-gated motion are unchanged and drawn on top.
- AI Trader push notification: a OneSignal push (once per window and reset period) when the Claude plan's 5-hour or 7-day window reaches `AI_TRADER_PLAN_NOTIFY_PERCENT` (default 75, 0 = off). Trades of the AI Trader already notify through the existing trade notifier.
- AI Trader subscription usage: the `claude-cli` provider now reads the CLI's `stream-json` output, which includes the real usage of the Claude plan's 5-hour and 7-day windows. The dashboard AI panel shows both as meters with their reset time, and the AI stops asking while either window is at least `AI_TRADER_PLAN_STOP_PERCENT` (default 90) used (`PLAN_LIMIT_NEAR`). The figure covers all use of the plan, also chat and Claude Code, is held in memory (blank after a restart until the next request) and is not available for the API provider.
- AI Trader watchlist: each model call may name up to three markets it follows with a "waiting for" note and a closeness (0–95%). They are stored in the run's existing `actions` JSON (type `WATCH`, no migration) and the AI row on the dashboard shows the closest one as its progress bar, like the other strategies.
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
- Last research round for an extra strategy: none qualifies, so nothing is added and no migration is needed. It tested 14 classic indicators (RSI, MACD, Bollinger, Stochastic, Supertrend, DMI, EMA crosses) on 1h, 4h and 1d bars, a machine-learning ranking model, daily reversal and momentum baskets, BTC/ETH rebalancing, 1-minute pump signals and a USDC/EUR triangle. The closest candidate is a daily EMA 9/21 crossover with one slot. In the real-engine replay it added +€104 (2025) and +€215 (2026), but without its three best trades it loses, it raises the largest drawdown to 11–14%, and it trades about 1.5 times a month. See `docs/reports/LAST_ATTEMPT_STRATEGY_RESEARCH_2026-12-15.md`.
- Risk Manager: positions are 15% of portfolio value (was 10%), and all strategies together may hold €1,500 of open entry value (was €1,100). The operator decided this on 2026-12-14.
  - In the real-engine replay the trades are the same (93 in 2025, 81 in 2026).
  - Profit rises from +€295.90 to +€446.37 (2025) and from +€424.13 to +€574.48 (2026).
  - The largest drawdown rises from 4.3% to 6.4% (2025) and from 6.3% to 9.0% (2026).
  - A 20% position size was rejected: only +€15 more in 2026, for a 10.9% drawdown.
  - The daily (5%) and portfolio (15%) drawdown stops are unchanged.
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
- Dashboard: pass `tradingRegime` and `latestRejectedTrade` through `GET /api/v1/dashboard-data` (the route dropped them, so Market trend always showed "Not available yet"), remove the paused-strategies row and the Mean Reversion panel, and hide the last runtime error after 12 hours. A grid/range strategy was researched but not added because no configuration was profitable out of sample; see `docs/reports/RANGE_STRATEGY_RESEARCH_AND_DASHBOARD_FIXES_2026-12-13.md`.
- Guard the persistent XSMOM rebalance clock so it advances only when at least one market was evaluated (it had advanced on an all-stale run), bound `resolve_candle_gaps` to the 500-candle retry horizon so the existing index can range-scan, persist composite `failure_code` values (`<OUTER>__<CAUSE>`, same text column and format), and log operation, cause and timing for AI read/write and candle-gap failures. No schema, index, migration, strategy or risk change. Focused Pi tests pass (120/120); Pi rollout and production effect are unverified. See the [report](reports/AGENT_ERROR_VISIBILITY_AND_GAP_RESOLUTION_BOUND_2026-12-13.md).
- Bound candle-gap retries to recent history from each market's latest checkpoint, clear successful `NULL` causes even inside the hourly write-throttle window, and refresh AI market snapshots after candle inputs load immediately before strategy evaluation. Focused Pi runtime regressions pass (92/92). A read-only Pi query still shows old-gap retries, stale 1h/4h/1d data, and 8 PostgreSQL-read plus 2 decision-write failures in the preceding 24 hours; local changes are not deployed and production errors are not yet resolved.
- Switch off new Mean Reversion entries (reserve set to 0), gate XSMOM entries by the Donchian BTC/ETH daily-EMA50 regime, add a 24-hour per-market loss cooldown reusing `COOLDOWN_ACTIVE`, add a plain-language "At a glance" dashboard summary, move Mean Reversion to a switched-off strategies panel, and restyle the dashboard with a dashboard-only theme (`css/dashboard-modern.css`) that keeps the Agent Brain unchanged. Additive dashboard-data fields only; no migration or route. Local code and tests; Pi and Vercel rollout pending. See [the report](./reports/STRATEGY_GATES_AND_DASHBOARD_PLAIN_LANGUAGE_2026-12-13.md).
- Bound candle-gap retries to genuine failure causes and a 500-candle window from each market's latest checkpoint; clear stale causes after successful omission observations. Queue all candle intervals at scheduler startup and retry/coalesce intervals missed or failed during a cycle. Production evidence showed stale gap retries competing with current ingestion and missed high-timeframe slots; this does not account for all observed PostgreSQL failures. Focused repository, ingestion, scheduler, and runtime-cycle tests pass (73/73). No schema change; local code only, with Pi rollout and post-deployment verification pending. See [the investigation report](./reports/CANDLE_GAP_RETRY_AND_SCHEDULER_RECOVERY_2026-12-13.md).
- Recover a timed-out candle upsert by splitting the failed idempotent batch once into two smaller writes; propagate any retry failure. Production evidence on 2026-12-12 shows a 1m upsert exceeded the 15-second client timeout and the Pi was under an active soft-temperature limit at a later sample. Focused repository/ingestion/runtime tests pass (61/61); Pi rollout and hardware cooling remain pending, and the precise server-side wait is unconfirmed.
- Follow up after commit `897284c` was confirmed active on the Pi: journal errors show the 8-second client timeout still applied to `record_candle_gaps`, `resolve_candle_gaps`, and `upsert_candles` transaction commits, because the earlier 15-second override covered only the upsert statement. Production has 291,415 unresolved gaps and 289,933 repeatedly observed; the lifetime update counter is 77,988,888 (statistics reset time unavailable). Apply the 15-second minimum to every candle-write statement and transaction boundary, suppress unchanged gap-ledger writes while refreshing `last_detected_at` at most hourly, and propagate fatal DB codes from every ingestion path. Focused repository/ingestion/runtime tests pass (60/60). The new follow-up is local and awaits operator rollout.
- Materialize and deduplicate range-matching candle gaps before running the full-gap completeness count, and explicitly filter candidates by unique batch symbols so PostgreSQL can use the existing `(symbol, interval, gap_start_at)` index. A read-only production `EXPLAIN` of deployed `b09e13e` showed the correlated count running before the range semi-join; a separate five-symbol plan replay without the direct symbol filter still estimated a scan of 212,162 unresolved 1m gaps. Focused repository/ingestion tests pass (45/45). The Pi was later verified running `b07b5a1`; a separate upsert timeout remains under the follow-up above.
- Prevent duplicate full-gap completeness checks when one unresolved gap intersects multiple disjoint candle ranges by using an `EXISTS` semijoin. Keep historical gap retries out of the one-minute exit refresh so it prioritizes current position candles. Read-only Pi evidence after `d31b138` showed repeated resolver timeouts, an `ERROR` status, and 639/2,355 unresolved 1m gaps for the two open positions; focused repository/ingestion tests passed (45/45). The follow-up was later deployed as `b09e13e`, but did not eliminate the timeouts; see the entry above for the planner-order root cause and next fix.
- Resolve candle gaps only when newly received contiguous candle ranges intersect them, then use an indexed count over the complete half-open gap range. This avoids rechecking unrelated historical gaps while preserving the all-candles-present rule. After the prior fix was deployed as `cad7d15`, read-only Pi evidence showed another 1m upsert timeout and a 5m gap-resolution timeout; a production-range comparison found 1,575 broad-range candidates but only 14 containing stored candles. Focused repository and ingestion tests pass (44/44). A sampled Pi soft-temperature limit is an additional hardware concern; this local refinement and hardware recovery remain unverified in production.
- Enforce the project minimum paper BUY confidence of 70 in the Pi Risk Manager; reject missing, invalid, out-of-range, and below-floor values with the existing `LOW_CONFIDENCE` audit reason. SELL exits are unchanged. Existing v3 BUY decisions still use confidence 100, so this policy gate does not rank signal quality.
- Add an hourly incrementally maintained Analytics decision summary with exact first/last-hour raw reads, and use it for Analytics summaries and decision counts. Add the covering AI candle-read index in Phase 8.29/8.30. The operator reports deployment of runtime commit `a3272af` and both migrations on the Pi; read-only PostgreSQL validation confirms matching rollup/source counts, enabled triggers, the dashboard read grant, and the 88 MB index. Production performance impact remains unmeasured.
- Add the experimental paper-only `3.2.0-inventory-scalper` strategy with a deterministic 5m pullback/reclaim signal, 1h market/BTC regime filters, isolated position/exposure/daily-entry caps, immutable target/stop/expiry metadata, and a dedicated full-position exit branch. Attribute closed outcomes, recommendations, Analytics, UI details, execution audit, and JSONL export to the originating strategy version; bump the analysis-export manifest to v5. Operator-shared output confirms the Phase 8.28 grant, successful Pi runtime startup, local auth endpoint `401`, and restored dashboard access. Application-level scalper activity and the static dashboard rollout remain unverified. No live execution was introduced.
- Fix a position-exit monitor contract mismatch: the repository returns closed 1h candles for regime evaluation, but paper-trading candle grouping rejected that interval and repeatedly failed exit-only checks, persisting Agent Status `ERROR`. Accept and route 1h candles to the existing `oneHour` group. A focused regression test passes; Pi rollout is pending. A separate observed AI candle-read query timeout remains unaddressed; no global timeout was changed.
- Raise the default PostgreSQL client-side query timeout from 5 to 10 seconds after repeated operator-shared transaction timeouts, while preserving explicit `PG_QUERY_TIMEOUT_MS` overrides. This may allow transient stalls to complete but can extend ingestion cycles; it does not fix the underlying I/O latency. The operator subsequently reports setting the Pi's explicit `.env` override to 8,000 ms as a middle ground; effective runtime activation and post-change results are not yet verified.
- Group validated candle rows from each bounded five-market batch into one repository upsert, resolving existing gaps once per batch instead of once per market. Keep SQL writes chunked to 100 rows and fall back to isolated per-market writes after a non-fatal grouped-write error. Log per-batch database-queue wait and repository-operation timings so remaining latency can be attributed. This reduces repeated database work but does not prove a production performance improvement; Pi rollout and cycle duration remain unverified.
- Prevent full-cycle candle ingestion from serially waiting on every five-market batch: process up to five batches concurrently while retaining the five-market DB/query bound. Serialize all checkpoint/gap reads and writes through one worker-pool queue, pace public Bitvavo requests at 180 rate-limit points/minute, and log batch plus provider timings. No strategy, risk, cadence, schema, or profitability behavior changed; the corrective rollout and five-minute duration remain unverified.
- Skip PostgreSQL updates for candle upserts whose OHLCV values are unchanged, while still applying corrected provider values. Production logs show `upsert_candles` timing out during SQL execution after successful pool acquisition; repeated writes are a plausible contributor, not a confirmed sole cause. No migration or timeout change; Pi rollout and cadence recovery remain unverified.
- Show SELL push notifications as `SELL PROFIT`, `SELL LOSS`, or `SELL BREAK-EVEN` with the rounded realized euro P&L; keep execution price out of visible SELL text while retaining it in notification data. BUY notifications remain unchanged.
- Reject mean-reversion signals and paper BUYs when their market snapshot is older than one minute, preventing stale ticker prices from opening a position immediately before its tight stop is crossed.
- Add Phase 8.23 table-specific regular and insert-triggered autovacuum thresholds for the candle table, with a focused PGlite migration test and Pi apply/verification instructions. The operator reports the migration applied; shared output confirms its options and a subsequent recorded autovacuum run.
- Align the v3.1 XSMOM exit reason and dashboard wording with the implemented top-eight hold range; clarify the 24-hour rebalance interval and synchronize active paper-exit documentation. No strategy thresholds, exit parameters, database state, or deployment settings changed.
- Serialize market-ingestion database writes through the existing single-connection worker pool while retaining up to four concurrent provider requests, preventing concurrent per-market writes from timing out while acquiring a pool client. Label AI decision-batch write diagnostics for faster production fault isolation.
- Add the initial PAPER-only position-exit policy with a fee/slippage-adjusted +€3 net floor ratcheted by 1.5 × fresh closed 5-minute ATR; this initial policy is superseded by the current v3 exits documented in [RISK_MANAGEMENT.md](RISK_MANAGEMENT.md).
- Raise the per-query timeout for scheduled AI decision-batch writes to a bounded 15-second minimum, classify node-postgres query/pool timeouts that lack error codes, and include sanitized cause text for otherwise-unclassified PostgreSQL failures. The 2026-12-05 Pi evidence points to client-side query timeouts; post-rollout verification remains pending.
- Defer and coalesce one-minute position-exit checks that become due during the full runtime cycle, then run them at safe boundaries between stages without concurrent paper trading. Expose deferred status and scheduled time in monitoring/dashboard; Pi rollout remains operator-managed.
- Remove the capped AI Decisions KPI and move Available Balance into the initially collapsed detailed P&L section; API decision data remains unchanged.
- Distinguish logical paper trade counts from execution-row counts on Dashboard, Portfolio, and Trade History. Group SELL outcomes by `position_id` for trade counts and win/loss statistics, while retaining every execution row in history and using row counts for pagination. Pi API and static dashboard rollouts remain pending.
- Fix Analytics pairing for fractional asset quantities by ignoring floating-point rounding residue, and count all SELL legs for one `position_id` as a single trade outcome while preserving ledger-level realized P&L and fees. Increment the calculation version to `phase-11.2`; the operator reports the Pi rollout deployed on 2026-12-04, but post-rollout behavior has not been independently verified. See the [fix report](reports/ANALYTICS_SPLIT_SELL_FIX_2026-12-04.md).
- Add safe timing and phase diagnostics for failed PostgreSQL write transactions, including pool acquisition and repository operation labels. Logs reuse whitelisted error classification and omit SQL text, bound values, and raw error messages; no timeout, query, schema, or trading behavior changes. Pi rollout remains operator-managed; see the [write failure investigation](reports/POSTGRES_WRITE_FAILURE_DIAGNOSTICS_2026-12-04.md).
- Show actual AI-analysis and paper-trading completion times instead of presenting the five-minute scheduled slot as a completion time; explicitly mark fallback scheduled times. Count all paper-trade execution rows in the KPI, keep the recent-list count separate, and place Tracked Markets inside the initially collapsed P&L details.
- Trace the Analytics HTTP 503 to an expensive decision-summary query: its read-only live plan took 7.97 seconds and spilled temporary data. Replace repeated materialized-CTE scans with one `GROUPING SETS` pass and add an operator-applied Phase 8.22 covering-index migration. Local tests pass; Pi migration and runtime rollout remain pending. See the [investigation report](reports/ANALYTICS_503_INVESTIGATION_2026-12-04.md).
- Keep Analytics page loading independent from the unused recommendation-history export count, retry one HTTP 429 according to `Retry-After`, and show the HTTP status/request reference on load failures. The operator reports the Pi API change deployed; the browser-side update remains a separate Vercel rollout.
- Give each v3.1 paper strategy a distinct color, use smaller explanatory text, and describe its signal rules in plain language. No trading behavior changed; the dashboard change is Vercel-served.
- Show the Raspberry Pi filesystem's used and total capacity in decimal GB in the collapsed dashboard Infrastructure panel, while retaining the existing disk-usage percentage and monitoring endpoint. The operator reports the Pi-side metrics change deployed; the dashboard rollout is separate.
- Show the latest one-minute open-position exit check in the dashboard activity strip using plain-language results; expose only a bounded in-memory summary through the existing monitoring route. Keep the nine required dashboard metrics visible, move optional P&L details behind an expander, clarify the latest AI signal label, and remove Exports from primary navigation without deleting its protected page or API. The Pi monitoring response is operator-reported deployed; dashboard rollout remains separate.
- Add a separate one-minute, exit-only monitor for up to nine open positions using targeted Bitvavo tickers and closed 1m candles. Serialize it with the five-minute cycle, require valid current marks, and keep strategy thresholds and database schema unchanged. The operator reports the Pi runtime update deployed; the active build and resource impact have not been independently verified.
- Record the actual 1m candle that triggers an automatic stop and log low-volume candle-close-to-ingestion-observation timing summaries. Keep the full runtime at five minutes based on production cadence, ingestion-lag, and gap evidence. The operator reports these Pi runtime changes deployed; no migration was needed.
- Add a per-strategy-version Analytics signal-to-trade funnel using existing decision, execution-audit, position, and trade data, distinguishing position caps from occupied-market blocks; no new API route or migration. The operator reports the Pi API update deployed; the browser page remains a separate Vercel rollout.
- Clarify Open Position AI Status with the latest strategy/version, strategy-specific context and rationale, and explicit distinction between missing Market Strength and unavailable market data. The operator reports the dashboard update deployed; latest market signal is not necessarily the position-entry signal and paper execution remains risk-checked.
- Prune the unused Raspberry Pi health handler and retired Supabase project config, refresh stale phase/instruction text, and clarify focused test selection; retain Near Buy because the dashboard and Pi API still use it.
- Clarify the dashboard's v3.1 strategies, signal-versus-entry distinction, strategy-specific context, and candle-data exclusions; document the active data tables. No signal logic or risk controls changed.
- Add a per-strategy-version Analytics funnel for BUY decisions, audited execution attempts, executed entries, global/per-strategy position-limit and occupied-market blocks, other skips, duplicates, current open positions, and distinct closures in the selected period. Reuse existing APIs/tables; no migration or Vercel function added. Pi/dashboard rollout remains operator-managed.
- Preserve fractional asset quantities in the dashboard and trade history instead of rounding amounts of one unit or more to whole numbers.
- Replace v3.0 new-entry signals with versioned 1h EMA/Donchian strategies and daily 3d/7d XSMOM to pursue more paper-trade opportunities; preserve risk controls, add legacy-position family caps, and add Phase 8.20 metrics-view support. The operator reports the runtime and migration deployed/applied on the Pi. The shared metrics query showed no closed v3.1 positions at that check; no backtest, frequency result, or profitability claim is made.
- Add a one-time 50% paper scale-out at +1.0% estimated net profit to all three v3 strategies, preserve the existing exit policy for the remainder, and add Phase 8.19 support for multiple SELL legs while retaining one BUY per position. The operator reports the runtime and migration deployed; read-only production catalog checks confirm the Phase 8.19 constraint, indexes, and multi-SELL metrics view. No partial-profit event has been recorded yet. Keep the full runtime at five minutes; results remain experimental.
- Raise the XSMOM post-activation stop from modeled break-even to a minimum +0.25% net-profit floor after +0.5% activation. Evaluate valid 1m bars across missing-minute gaps; when a trigger is older than one runtime cycle, fill at the fresh current mark or defer without advancing the cursor if the mark is stale. Paper simulation only; a larger gap can still breach the floor.
- Replace the V2.1 paper signal engine with three versioned v3 experiments sharing one portfolio; add stablecoin/liquidity/freshness filtering, per-strategy caps, strategy-labelled metrics, 1m closed-candle stop checks, and 2.5× closed 4h ATR trails for EMA/Donchian. The operator reports the Phase 8.18 migration, €2,000 reset, code rollout, and subsequent rank-order correction. A read-only tunnel query confirms the first cycle executed three XSMOM buys and skipped a fourth at the strategy cap; it exposed the then-deployed alphabetical rather than rank-based slot allocation. A later read-only query recorded an automatic XSMOM `ATR_TRAILING_EXIT`, but the exact Pi build is not identified. No profitability conclusion is established.
- Clarify that timeframe alignment affects AI BUY scoring/confidence but is enforced separately by the paper executor; document V2.0.0/V2.1.0 EMA dominance, confidence semantics, observed regime, and evidence limitations in `docs/reports/STRATEGY_ARCHITECTURE_FINDINGS_2026-11.md`.
- Clarify AI BUY generation versus the paper executor's separate timeframe-alignment gate, and record V2.0.0/V2.1.0 strategy-architecture findings and statistical limitations in the November 2026 analysis report. Documentation only; no runtime behavior changed.
- Add the paper-only Volume + Positive Momentum Entry Filter to AI BUY selection; require 1d momentum > 0 and the existing 1h volume confirmation >= 0.25, and retain failed candidate BUYs as HOLD decision records with filter reason codes. No confidence, executor, risk, exit, scheduler, or schema change.
- Add a dashboard Near Buy watchlist for qualified current BUY/near-threshold signals across enabled markets, excluding open positions; reuse the existing dashboard API and decision index without schema or Vercel-function changes.
- Remove the Agent Brain's added rectangular chip frame in every status and brighten only the clipped brain artwork during `ANALYZING`.
- Fetch the latest AI decision for each enabled watched market through a bounded lateral lookup and the existing composite index, avoiding full-history scans and sort spills in the paper-trading cycle; no migration is required.
- Bound scanner daily/hourly candle reads to the latest 35/12 candles per enabled market and replace ingestion checkpoint aggregation with one latest-candle lookup per requested market; reuse the existing composite candle index with no schema migration.
- Show the Raspberry Pi runtime service's last start time beneath the host boot time in the dashboard health bar, using the existing monitoring endpoint.
- Apply a 20-point timeframe-misalignment penalty to AI Market Strength and confidence, and cap the average ATR volatility penalty at five points for paper-trading analysis; preserve all executor thresholds and risk controls.
- Send a best-effort OneSignal alert when persisted backend status enters `ERROR`, deduplicated until recovery and including safe stage/code details.
- Persist per-evaluation, reason-coded outcomes for directional paper BUY/SELL decisions atomically with trade execution; add a paginated paper-execution-audit source to the existing full-history JSONL export without adding a Vercel function.
- Bound new-market candle bootstrap to 150 candles per market/interval while preserving the 500-candle catch-up request cap; repair export keyset cursors to preserve PostgreSQL microseconds, verify full-source counts, and limit default candle windows to trades and linked AI decisions (format v4).
- Show the Raspberry Pi host's last boot time at the far right of the dashboard health summary.
- Expand the guarded Raspberry Pi paper reset to clear market data, candles, paper execution audit, analytics, scanner events, and strategy history in one transaction; preserve profiles, watched markets, strategy definitions, agent status, and emergency state, and initialize the system portfolio at €2,000.
- Add Phase 8.16 column-scoped SELECT grants for audit idempotency keys and fail paper-runtime preflight when any required conflict-key privilege is missing.
- Add OneSignal Web Push subscription controls to Settings and send best-effort alerts after committed paper BUY/SELL trades without adding a Vercel function or database migration.
- Show Infrastructure as an expandable strip matching the live backend signal instead of a nested dashboard card.
- Add a Raspberry Pi health summary with a colored status indicator at the top of the dashboard using the existing monitoring route.
- Replace the vague dashboard Bot Run timestamp with AI-analysis and paper-trading stage statuses and cycle times; remove on-demand Analytics and Market scan placeholders.
- Remove the inactive Shadow Exit monitoring panel and its dashboard rendering; historical shadow records remain available to full-history exports.
- Show the Raspberry Pi model as the first infrastructure metric on the dashboard and Exports page using the existing monitoring route.
- Document a repeatable, operator-run procedure for applying PostgreSQL migrations on the Raspberry Pi.
- Make dashboard data, agent status, and monitoring reads wait for `Retry-After` and retry once on rate limiting.
- Show dashboard Pi services as Unknown, rather than Offline, when a monitoring request fails and preserve the last successful metrics.
- Color dashboard temperature, CPU, and memory meters to match the Exports status thresholds.
- Show Raspberry Pi temperature, CPU, and memory on both the dashboard and Exports page using the existing authenticated monitoring endpoint.
- Add a complete, sequential JSONL history export for AI analysis with bounded Pi API pages, per-source file splitting, and cancellation status; remove overlapping CSV export cards while retaining API compatibility.
- Fix complete-history exports rejecting valid candle-window pages that do not contain the ordinary `items` field.
- Highlight the active historical export source and show progress feedback on the export button.
- Name analysis export folders `cryptopulse-analysis-ddMMyyyyHHmmss`.
- Deduplicate exported candle rows while preserving anchor-to-window links in JSONL.
- Exclude in-progress or misaligned candle intervals from ingestion and AI indicators, with explicit stale/missing/incomplete data-quality reporting and regressions around UTC daily candle closure.
- Order equal-timestamp portfolio snapshots with an insertion sequence in analytics and exports. The additive Pi migration is a proposal only and has not been applied.
- Clarify that the current Pi paper BUY confidence gate remains 70; the historical SQL executor's 67 experiment is not the active Pi setting.
- Add the local Phase 8.14 position-exit schema migration proposal; no migration, database reset, deployment, or live verification was performed.
- Add a Pi-specific migration runbook and separate guarded scripts for clearing selected paper history and initializing a €2,000 system portfolio.
- Fix Raspberry Pi shadow-exit evaluations being skipped because the evaluator shared the scheduler's PostgreSQL advisory-lock key; existing installations must apply Phase 8.12.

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
