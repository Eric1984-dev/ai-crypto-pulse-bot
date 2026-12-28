# Known Issues

## Current post-migration verification boundaries

- **`strategies.html` and `live-guide.html` were only guarded in the browser (found and fixed 2026-12-20; both are now in `protectedPages` and the `vercel.json` route, so a request without a session is redirected to the login):** `auth.js` redirects on `data-auth-page="protected"`, but neither page is in the server-side `protectedPages` set in `api/protected-page.mjs` or in the `vercel.json` routes, so the static HTML is served without a session check (the pages hold no secrets; data calls still need the session). Earlier changelog text calling `strategies.html` a server-protected page is therefore not accurate. Fix needs a code change and was out of scope for the documentation task.

- **Retired strategy code removed (2026-12-14; committed and deployed since, the Pi runs the same commit as `main` as of 2026-12-20):**
  - Only Crash Rebound 1h, Deep Dip 15m and Trend Pullback 1h have analyzers. A position of any retired version gets no strategy decision and only the 5% fallback hard stop. The paper reset left no such positions open.
  - The database objects of the retired strategies stay in place: `AI_Crypto_Bot_Strategy_Rebalance_State`, the scalper columns on `AI_Crypto_Bot_Positions`, the retired exit reasons in the trade CHECK constraint, and the retired rows in `AI_Crypto_Bot_Strategy_Forward_Metrics`. Removing them needs an authorized migration.
  - The dashboard keeps its labels and descriptions for retired strategy names and reason codes, so historical trades and exports still read correctly. Some decision-description branches in `js/dashboard.js` are now unreachable for new data.
  - `XSMOM_REBALANCE_CLOCK_MODE` is ignored. It can be removed from the Pi `.env`.
  - `raspberry-pi/tests/data-api.test.mjs` still has one failure that is unrelated to this cleanup: `exportCounts.recommendations` expects 3 and gets 2.
  - The list of strategies that failed the criteria is in the [strategy research register](STRATEGY_RESEARCH_REGISTER.md).
- **Trend Pullback profit protection (2026-12-21, not deployed yet):**
  - Update 2026-12-21 (operator decision): the profit floor was switched off; only the tiered trail was active (replay +€343 against +€393 without protection).
  - Update 2026-12-26 (operator decision): the floor is on again with wider levels (+6% peak -> entry +0.7%, +11% -> entry +8%; replay +€357 against +€343, small and possibly chance). The €390 to €241 cost below belongs to the old close levels (+3% and +5%). A short dip under the floor sells a position that the hourly trail would have kept.
  - The tiered trail and the profit floor cost about 38% of the replayed profit (two years: +€390 to +€241) and leave the portfolio drawdown at about €100 per year. The cost is higher than the cheaper partial variants (trail only +€343); each step can be switched off with its `...FromGainPct` rule.
  - The profit floor is checked on every engine cycle (about 5 minutes) with the live bid, not every minute; a sudden fall between two cycles is sold at the price of the next cycle. The replay checks every 15 minutes, so the real effect may differ. The version stays `3.5.1-trend-pullback`, so trades before and after the change are separated by the deployment time in docs/OPERATIONS_LOG.md.
  - The Claude observation verdicts on other strategies (`OBSERVE`) start only after the deployment and only once per AI Trader review (scan interval 60 minutes without an AI position, review interval 45 minutes with one). No review runs while entries are blocked and no AI position is open.
- **Trend Pullback 1h (2026-12-14, `3.5.1` since the same day):**
  - It is a trend strategy: the median trade loses about €2, and the profit depends on a few large winners. Without its three best trades the last year was −€49. The last 30 days were −€27 (3 trades).
  - It trades about 1.2 times a week on average (two replayed years) and buys nothing while BTC is below its 144-hour average. `3.5.1` (8% rise, 5 positions) was chosen over `3.5.0` for activity at equal profit; the last 30 days of its replay were −€36. Loosening the RSI level or the trailing stop removes most of the profit.
  - It also trades smaller coins that the shared 20-day median turnover filter excludes. Its own gate is 24-hour turnover of at least €200k and a spread of at most 0.25%. The replay used spreads from one order book.
  - (Superseded 2026-12-19: the €1,500 budget and the 15% position size no longer apply; see the capital model in docs/RISK_MANAGEMENT.md.)
- **Deep Dip 15m (2026-12-15):**
  - It trades about 1 to 2 times a month, and the profit is concentrated in turbulent months. The evidence is two replayed years and 40 trades.
  - The spreads in the replay came from a single order book, and the live 0.25% spread gate can refuse entries that the replay accepted.
  - (Superseded 2026-12-19: no shared €1,500 budget any more; every strategy uses the capital model in docs/RISK_MANAGEMENT.md.)
  - Markets that are only watching (a drop of 12% or more) are the only quiet Deep Dip markets that record decisions. Other markets record none.
- **Crash Rebound (2026-12-14):**
  - The strategy is idle most of the time: about 1.5 crash episodes per year in five years of data, so weeks without trades are expected.
  - The sample is small (8 episodes; 5 of 8 profitable at basket size 5).
  - A 5% daily drawdown can block entries on the crash day itself.
  - Since the 2026-12-14 cleanup, retired strategies no longer evaluate positions they hold; such a position only has the 5% fallback hard stop.
  - Analytics load time on the Pi is I/O-bound (1.26M decision rows at the time of measurement). The clean reset and the smaller decision volume are expected to help, but this is not yet measured.

  See the [report](reports/CRASH_REBOUND_STRATEGY_RESEARCH_2026-12-14.md).
- **Grid/range strategy research (2026-12-13):** No tested range-rebound, pullback or multi-level grid configuration was profitable in both the train and test halves of about 240 days of public Bitvavo candles under the 0.7% paper round-trip cost; none was added to the engine. The window is a strong bear market and only about 11 days of 5m data exist in PostgreSQL. The dashboard route/regime/runtime-error fixes are local and not yet deployed. See `docs/reports/RANGE_STRATEGY_RESEARCH_AND_DASHBOARD_FIXES_2026-12-13.md`.
- **Strategy gates and plain-language dashboard (2026-12-13; local code, not deployed):** Mean Reversion entries are off, XSMOM follows the Donchian BTC/ETH regime, and a 24-hour per-market loss cooldown was added. Known limits: (1) the €1,500 regular-strategy exposure cap is unchanged, so the freed Mean Reversion reserve does not raise how much the other strategies may invest; (2) a Mean Reversion BUY decision stored before the Pi runs this code could still be executed once within the decision-staleness window, because the executor has no separate disable check (adding one would need a new audited reason code and a migration); (3) the dashboard's active/paused strategy lists are static text in `js/plain-language.js` and must be edited together with `MEANREV_ENTRIES_ENABLED`; (4) the dashboard texts are English to match the existing UI-language standard, not Dutch; (5) `tests/data-api.test.mjs` has two failures that do not involve these changes (`exportCounts.recommendations` expected 3, got 2; mean-reversion `entryMakerFeeRate` expected 0.0015, code reports 0.0025) and were not baselined against an unmodified checkout. See the [change report](reports/STRATEGY_GATES_AND_DASHBOARD_PLAIN_LANGUAGE_2026-12-13.md).
- **Follow-up verification and local load/error-visibility fixes (2026-12-13 15:44 CET):** The operator-managed Pi service remained active on the earlier verified process/revision. Since its 11:42:26 CET start, the journal contains 40 completed cycles and 5 failed cycles (3 snapshot refresh, 1 PostgreSQL read, 1 AI decision write). A fresh 36-hour read-only decision query returned 155,220 HOLD/WAIT decisions and zero BUY/SELL signals; top blocks include 26,402 scalper `SPREAD_TOO_WIDE`, 19,656 Mean Reversion `STALE_MARKET_DATA`, and 15,373 stale-1h decisions for each EMA/Donchian/XSMOM strategy. The trade ledger shows 0 BUY/3 SELL (+€8.09 realized) in 36 hours and 4 BUY/6 SELL (+€6.15 realized) in 48 hours. All 156 current snapshots were under 30 minutes old, but latest closed-candle coverage still had 112/156 stale 1m, 43/156 stale 5m, and 21/156 stale 15m candles; 1h had 1 stale and 4h/1d had none. Only 21/156 markets met the scalper's 0.05% spread limit; median spread was 0.1715%. The Pi sample was 58°C with only the historical throttle flag set (`0x80000`), not active soft-temperature throttling. Local code reduces snapshot writes from batches of 5 to 50 and AI-decision writes from 50 to 250, and adds sanitized in-memory `runtime.lastFailure` to monitoring/dashboard. Focused tests pass (81/81 Pi tests; 29/29 dashboard tests). These changes are not deployed; the database-side cause of past query timeouts remains unproven, and strategy/risk thresholds were not changed. See the [Pi runtime health-check report](reports/PI_RUNTIME_HEALTH_CHECK_2026-12-13.md).
- **Latest Pi runtime health check (2026-12-13 15:21 CET):** The Pi runs clean commit `2fb089b` and recovered to `ACTIVE`; the latest analysis stored 780 decisions for all 156 enabled markets. However, 9 of 63 analysis runs failed in the preceding six hours, including repeated PostgreSQL read/write/commit timeouts. The latest push was confirmed as `AI_DECISION_WRITE_FAILED` from `ai_decision_batch` (24.38s query timeout, 0ms pool wait), and the next cycle recovered. The Pi sample was 60.1°C with `get_throttled=0x80008`; 111/156 1m, 47/156 5m, and 21/156 15m candles were stale. There were 42,120 HOLD/WAIT decisions and no BUY/SELL signals in six hours; there were no open positions. `/api/v1/agent-status` exposes only transient current status, not the error message or incident history, so a later successful cycle leaves no dashboard history of the push. Root PostgreSQL wait cause and a missed dashboard poll during the error window remain unproven. See the [Pi runtime health-check report](reports/PI_RUNTIME_HEALTH_CHECK_2026-12-13.md).
- **Follow-up audit (2026-12-13):** A read-only sample found 64 generic `CANDLE_DATA_STORAGE_ERROR` events across 52 symbols, 8 `POSTGRES_READ_FAILED` runs, and 2 `AI_DECISION_WRITE_FAILED` runs in 24 hours. The supplied Pi journal identifies client-side timeouts in `resolve_candle_gaps` (15.0s), a 1d candle read (10.5s), an AI decision write (20.6s), and a candle-upsert `COMMIT` (15.0s); pool acquisition was 0–1ms. The 09:48 UTC PostgreSQL sample showed 79.7M candle-gap updates, 112.9M candle updates, and 544.5M tuples read through the gap-start index; five symbols had 6,766 unresolved 1m gaps overlapping the logged historical span. This supports high DB execution/commit latency under heavy candle/gap work, but does not prove whether disk/WAL, CPU, or locks caused each timeout; server statement/I/O timing and historical wait telemetry were unavailable. LISTA-EUR's EMA HOLD is `EMA_POSITION_HELD`; its trailing stop was below the mark and the position had already realized a 50% partial profit. Local scheduler and delayed-target fixes pass 135 focused tests but are not deployed. See the [post-deployment audit follow-up](reports/POST_DEPLOYMENT_TRADING_AUDIT_FOLLOWUP_2026-12-13.md).
- **Fresh timeout follow-up (2026-12-13):** A direct read-only PostgreSQL sample at 10:19 UTC found 48 generic candle-storage events in 24 hours (latest 10:08 UTC), 10 `POSTGRES_READ_FAILED` runs, and 3 `AI_DECISION_WRITE_FAILED` runs; status had recovered to `ACTIVE`. At 10:18 UTC, candle/gap statistics showed 54 and 28,958 estimated dead tuples respectively, with auto-analyze recorded that morning. Slow-statement logging remained disabled, `track_io_timing` was off, and `pg_stat_statements` was absent. The local code now includes a safe database operation and classified error code in candle-storage event reasons. Focused tests pass (54/54); this is diagnostic only and does not resolve or deploy the recurring database timeouts. Do not reset the candle database or raise timeouts without evidence. See the [post-deployment audit follow-up](reports/POST_DEPLOYMENT_TRADING_AUDIT_FOLLOWUP_2026-12-13.md).
- **Candle recovery, stale market data, and no BUYs (2026-12-13; local fixes pending Pi rollout):** The 08:41 UTC read-only production sample still showed retries on Dec 3 gaps despite current 1m checkpoints, which is inconsistent with the local 500-candle retry bound when a checkpoint is available; the database does not expose the active Pi commit, so rollout is not proven. Review also found the first local gap-cause fix could not clear a `NULL` cause within the hourly write-throttle window. That SQL condition is now corrected and regression-tested five minutes after the failure. A separate snapshot-age defect is fixed by refreshing quotes after candle inputs load and immediately before strategy evaluation; Mean Reversion's 15-second gate remains strict. Production still had 8 `POSTGRES_READ_FAILED` and 2 `AI_DECISION_WRITE_FAILED` analysis runs in 24 hours, while all 156 enabled markets had stale 1h/4h/1d candles and 133/156 had stale 15m candles. The last completed analysis run examined 780 decisions and produced no BUYs: EMA/Donchian/XSMOM were blocked by stale 1h data, Mean Reversion by stale market data, and XSMOM was not yet due for its daily rebalance. Latest DB failure codes do not identify the underlying operation/SQLSTATE; Pi journal evidence is still required. Focused tests pass (92/92); there has been no Pi deployment, production write, or full backtest. See the [recovery investigation](reports/CANDLE_GAP_RETRY_AND_SCHEDULER_RECOVERY_2026-12-13.md) and [snapshot-order follow-up](reports/STALE_MARKET_DATA_SNAPSHOT_ORDER_FIX_2026-12-09.md).
- **Recurring Agent Status `ERROR` during market ingestion (2026-12-12; local recovery pending rollout):** Pi commit `5582760` was active when the 12:29:32 CET failure occurred. The 1m `upsert_candles` operation exceeded its 15-second client timeout in market batch 30/32 after 1 ms pool acquisition; three API read-pool acquisitions also timed out, returning 503s for dashboard/monitoring requests. A 12:35 CET hardware sample showed 61.2°C and `vcgencmd get_throttled=0x80008` (soft-temperature limit active). Local code now retries a timed-out candle upsert once as two smaller idempotent writes and passes focused tests (61/61). This is not yet deployed. The exact server-side delay is unresolved: slow-statement logging is disabled, `track_io_timing` is off, and `pg_stat_statements` is absent. The thermal limit is a confirmed current hardware condition at the sample time, but is not time-correlated to the 12:29 failure; cooling, operator rollout, and clean-cycle verification remain required. See the [incident report](reports/AGENT_ERROR_CANDLE_UPSERT_TIMEOUT_RECOVERY_2026-12-12.md).
- **Resolved Inventory Scalper startup/auth incident (2026-12-10):** Phase 8.27 omitted SELECT on the new audit `strategy_version` column for the configured `PAPER_DATABASE_USER`, causing `PAPER_TRADING_CONTRACT_INVALID` and leaving no listener on port 3002. The operator applied Phase 8.28's column-only grant, then reported `runtime_started`, local auth endpoint `401`, and restored dashboard access. A OneSignal backend-error notification was emitted during startup recovery of the prior interrupted activity; it does not by itself indicate a current outage. Scalper execution and the static Vercel dashboard update remain unverified.
- **Inventory Scalper position-exit monitor failure (2026-12-10; local fix pending Pi rollout):** Pi journal output shows repeated `PAPER_TRADING_EXIT_CANDLES_INVALID` failures because the exit-candle repository returns 1h candles while the service grouping accepted only 1m and 4h. The one-hour group already exists and supports Inventory Scalper regime checks; the local service now accepts 1h and a focused regression test passes. A subsequent read-only status query confirmed persisted `ERROR` with `Runtime cycle failed during paper-trading.` after the latest analysis run completed, consistent with the paper service rejecting the same 1h candle data. The Pi service still needs this code update. The journal also recorded one separate `POSTGRES_QUERY_TIMEOUT` for `ai_analysis_candles_1d_batch_24_size_4`; its cause is not established, so no timeout was increased.
- The operator reports the Pi runtime, PostgreSQL, scheduler, AI, paper trading, dashboard, authentication, Cloudflare Tunnel, and custom domain are operational, including the Open Position AI Status update and Phase 8.19 exit rollout. A read-only production catalog check confirms the Phase 8.19 schema contract, but the runtime build has not been independently fingerprinted.
- The v3 strategies have no demonstrated edge. In the first cycle, XPL-EUR (rank 2) was skipped at `STRATEGY_POSITION_LIMIT` while lower-ranked ALGO-EUR (rank 4) executed because the then-deployed executor ordered same-priority BUYs alphabetically. The operator reports the rank-order correction deployed; its production allocation effect has not been independently measured. The first-cycle trades are paper data, not performance evidence.
- The operator reports v3.1 and Phase 8.20 are deployed/applied on the Pi, but the exact runtime build has not been independently fingerprinted. The shared metrics query showed zero closed positions for each v3.1 version at that check; this does not establish whether the strategies are generating/executing more entries than V2.1. The change targets the operator-reported low V2.1 activity, but trade-frequency and profitability remain unmeasured. Existing v3.0 positions are managed by automatic exits only and count against their v3.1 strategy-family caps.
- The 2.5 × closed 4h EMA/Donchian ATR trail, XSMOM's +0.5%-net activation/+0.25% minimum-profit floor/1.5 × 4h ATR trail, closed-1m-candle stop simulation, and modeled 5% per-position loss trigger are experimental paper settings, not guaranteed fills. The operator reports the updated exit runtime deployed; production has recorded an automatic XSMOM ATR exit, but the exact runtime build is not fingerprinted. The new implementation handles valid candles across gaps and avoids backdated fills; its delayed-trigger path has not yet been independently verified in production. Larger market gaps can still exceed modeled thresholds.
- The operator reports the one-time 50%-at-+1.0%-estimated-net partial exit and Phase 8.19 deployed. Read-only production catalog checks confirm the execution-reason constraint, one-BUY-per-position index, and multi-SELL metrics view, but no `PARTIAL_PROFIT_TAKE` row has yet been recorded. Its five-minute evaluation can miss intracycle price changes; modeled fees/slippage do not guarantee fills, and a gap can erase the target before execution. It remains an experiment, not evidence of improved profitability.
- The Phase 8.18 migration and €2,000 reset are operator-reported as complete; the pre-reset backup was verified. The initial 1d ingestion pass was partial (99/101 markets refreshed; IQ-EUR and IKA-EUR lacked data, and IKA-EUR returned HTTP 400). The operator subsequently disabled IQ-EUR, ADX-EUR, and IKA-EUR and added 58 EUR markets selected by a 20-day median-turnover screen; a database query returned 156 enabled markets and all three unavailable markets disabled. This removes those invalid symbols from the active watched universe, but post-change ingestion and sufficient history for the added markets remain unverified. The current live-trading flag and longer-term runtime behavior still need confirmation.
- The operator-shared database query confirmed `snapshot_order`, `high_water_price`, `trailing_stop_price`, and `execution_reason` columns before Phase 8.18 was applied. This confirms schema presence, not the complete migration ledger or runtime correctness. Existing equal-timestamp snapshot execution order cannot be reconstructed.
- The prior latest-decision query scanned and disk-sorted about 55,000 rows in 3.62 seconds against a 5-second client timeout. The local query is now version-aware and covered by focused tests, but its production plan and runtime impact have not been verified after the strategy change. Confirm the new migration and query plan during the operator-managed Pi rollout.
- The scanner's daily/hourly candle windows and ingestion checkpoints now have local bounded-index query implementations. Pre-rollout read-only plans showed materially fewer rows read, and PGlite regressions preserve result semantics; these changes have not been deployed to or revalidated on the Pi. See the [candle query optimization report](reports/CANDLE_QUERY_OPTIMIZATION_REPORT.md).
- Candle ingestion and AI analysis now define closed candles from aligned interval-start timestamps. Local regression coverage does not verify Bitvavo or the Pi's stored candle history in production.
- External scheduler-provider configuration and Vercel project settings were not inspected. The repository has no Vercel Cron configuration, and the Pi runtime is the documented scheduler owner.
- The optional archive-copy CLI still has a restricted Supabase source connection. It is not a trading/runtime dependency and was retained because its retirement was not confirmed.
- Historical sections below describe issues from the former Supabase/Vercel runtime and are not statements about the current Pi deployment.

## Live trading and 2026-12-19 changes

- **Live trading has never placed a real order.** It is tested with mocked Bitvavo responses only. Start small and watch the first hours (see the Live Guide page).
- **Adding money to a live portfolio needs a reset** (stop, close positions, deposit, "Start over with my current Bitvavo balance"). The reset button is only visible in live mode.
- **Live view cut-off:** after live, paper, live again the cut-off is the latest switch to live, so earlier live-period AI decisions and reviews are hidden (live trades and positions stay visible).
- **Emergency stop keeps exits running:** open positions still use their stop and exit rules while trading is stopped; use Sell all to close them.
- The AI capital share is not shown as a setting and cannot be changed on the dashboard; change the percentages in `raspberry-pi/src/services/ai-capital-share.mjs`.
- Restarting the runtime from this development machine needed `sudo` without a password, which was not always available; the operator restarts it when asked.

## Open Production Validation

- Phase 14 local Chromium checks cover all 12 pages at 320px, 768px, and 1280px and pass without horizontal overflow. Physical iPhone/Android/desktop rendering, Chrome/Edge/Safari coverage, Lighthouse, and hosted production smoke checks remain unverified.
- The hosted Supabase migration history, RLS/grants, and Realtime publication state have not been verified in this environment. The Phase 11 publication migration and live Realtime/reconnect smoke tests remain pending.
- Production authentication, dashboard, scanner, Bitvavo ingestion, AI analysis, paper-trading jobs, and Admin Actions have not been smoke-tested against a deployed Vercel/Supabase environment.
- The Analytics pagination fix treats HTTP `416` on `analytics.ai-decisions` as end-of-results and is covered by local regressions, including the production-reported `1000-1499` range. The production error is not verified as resolved until this change is deployed and Analytics plus Analytics Exports are smoke-tested; the original Supabase message/details remain unavailable.
- A prior Market Scanner HTTP 503 (`MARKET_DATA_UNAVAILABLE`) was associated with a failing database/PostgREST read, but its original query and production root cause remain unconfirmed. The later-range `416/PGRST103` pagination case has a targeted fix; production errors remain generic.
- Market snapshot, candle refresh, AI analysis, and paper-trading execution require configured external scheduler jobs. Production scheduler configuration and execution are unverified.
- Admin Actions require the server-side `ADMIN_USER_IDS` allowlist to be configured and verified.
- Phase 15 AI Recommendations have local automated coverage but have not been verified against hosted Supabase, deployed Vercel, or live Realtime. Recommendation History exports are recomputed from current stored Analytics data; prior generated recommendation snapshots are not retained.
- Database-mode AI analysis has produced PostgreSQL `57014` statement-timeout failures in the candle-read query. The observed PostgREST `authenticator` role has an 8-second `statement_timeout`; the candle lookup index exists, so the issue is not an absent index. The user reports executing the additive interval-batching migration script in production on 2026-11-09. Keep the fix under validation until a hosted analysis run succeeds; see the [timeout fix report](reports/AI_ANALYSIS_DATABASE_TIMEOUT_FIX_REPORT.md).

See [the Phase 12 system validation report](reports/PHASE_12_SYSTEM_VALIDATION_REPORT.md) for status classification, [the Analytics root-cause report](reports/ANALYTICS_ROOT_CAUSE_REPORT.md) for the latest evidence, and recommended follow-up.

## Scope Limitations

- Paper trading is the default and simulated only. Live trading is prepared (2026-12-19) but unverified; with `ENABLE_LIVE_TRADING=false` no exchange order or private Bitvavo API is used.
- Live trading preparation, not verified: any real Bitvavo call (keys, `amountQuote` and fee semantics, partial fills), and a browser/visual check of the banner and Settings card. See [the report](reports/LIVE_TRADING_PREPARATION_2026-12-19.md). Do a first session with the minimum capital.
- Strategy optimization, backtesting, and live trading are not implemented.
- Dashboard and Portfolio require valid Supabase configuration and applied migrations. Financial aggregates fail closed on invalid or inconsistent reads; Analytics specifically treats an AI-decision HTTP `416` as a terminal range and aggregates only the successful pages received before it.
- Realtime has polling fallback, but hosted publication delivery has not been verified.
- Chart.js uses a pinned CDN. The Agent Status circuit is native SVG/CSS and does not require WebGL; physical-device visual checks remain outstanding.
- Automated mobile/browser tests do not replace physical-device smoke testing.

## Investigation - Low Trade Conversion

Status:
Open Investigation

Date:
2026-11-02

Observation:

- 156 BUY decisions with confidence >= 70
- 1 executed BUY trade

Findings:

- 142 qualified BUY decisions originated from BEAM-EUR.
- One BEAM position remains open.
- Repeated BEAM BUY decisions are expected to be blocked by the one-position-per-symbol rule.
- WIN-EUR generated 14 qualified BUY decisions.
- WIN-EUR produced no trades.
- WIN-EUR had no open position, no cooldown, sufficient balance, and was enabled.

Current Assessment:

Multi-market trading is supported by the implementation.

The low number of executed trades appears lower than expected.

Unknown:

- Whether paper-trading execution occurred during the WIN-EUR decision windows.
- Whether decisions expired before execution.
- Whether a scheduler timing issue exists.
- Whether an unrecorded runtime gate prevented execution.

Future Investigation:

- Execution Audit Trail
- Scheduler validation
- Run history visibility
- Decision execution tracking

## Investigation - Intermittent AI Analysis Timeouts

Status:
Resolved - Monitoring

Date:
2026-11-02

Observation:

Production AI Analysis intermittently reported timeout failures.

Original Findings:

- Successful runs analyzed 102 markets.
- Six candle intervals were processed per market.
- Approximately 612 candle reads occurred per execution.
- Runtime frequently approached the Vercel execution limit.
- Multiple production timeout failures were observed.

Root Cause:

The primary runtime bottleneck was sequential candle retrieval across a large number of database batches.

Resolution:

AI Analysis runtime was optimized by replacing sequential candle retrieval batching with a bounded worker queue.

No changes were made to:

- Trading logic
- Risk management
- BUY logic
- SELL logic
- HOLD logic
- WAIT logic
- Confidence calculations
- Decision generation

Validation Results:

Production verification confirmed:

- Runtime reduced from approximately 26-28 seconds to approximately 11.5 seconds.
- 102/102 markets analyzed.
- 102/102 decisions stored.
- 612/612 candle reads completed successfully.
- 300,849 candle rows processed.
- 0 failed reads.
- 0 skipped markets.
- 0 omitted markets.
- Full six-interval analysis coverage preserved.

Current Assessment:

The optimization successfully reduced production runtime while preserving complete analysis coverage.

No loss of decisions, markets, candle data, or indicator calculations was observed.

Remaining Validation:

- Monitor production runtime for 24-48 hours.
- Confirm timeout failures no longer occur.
- Confirm runtime remains below 15 seconds under normal load.
- Confirm stability as market count grows.

Status:

Resolved and under post-deployment monitoring.

Additional Findings

Confidence Distribution:

BUY 65-70 : 625
BUY 70-75 : 156

Approximately 80% of BUY decisions currently fall below the Paper Trading entry threshold of 70.

This suggests the confidence threshold may be a significant contributor to low trade volume.

Further evaluation should be based on additional historical trade data before any threshold changes are considered.

## The weak-market entry block is a weak lever (2026-12-21)

The AI Trader's block on new positions in a weak market (docs/AI_TRADER_FLOW.md) rests on 43 closed AI trades over about 4.5 days. On those trades it blocks 8 buys worth EUR -2.4 (5 losers, 3 winners): about neutral: it stops four of the 2026-12-19 losers (EUR -17.4, bought into a 4 h breakdown after a 24 h rally) but also three winners of 2026-12-17/18 (EUR +18.9). A wait of 3 hours before opening again would have blocked 19 trades worth +EUR 25.9 and is therefore not used. Losses of 2026-12-19 06:00-10:00 (four trades, -EUR 14) happened with healthy 4 h breadth, so no market-state rule explains them. Re-test the rule on 80-100 trades (each review now stores `down4hPercent` and `median6hPercent` in `review_context`).

## ADJUST that lowers the target is rejected as a whole (2026-12-20)

`validateModelOutput` in `ai-trader-brief.mjs` rejects an ADJUST as `STOP_NOT_TIGHTER` when it contains a `stop_pct` that is not strictly tighter than the current stop, and the valid new target in the same item is lost with it. Evidence (read-only, 2026-12-20): BCH-EUR had 8 ADJUSTs rejected between 16:02 and 20:16 UTC while the model's analysis for each of those reviews said it was lowering the target (to 3%, then 2.5%) with the stop "staying above entry"; the stored target stayed at 4.0% (the one accepted ADJUST at 21:20 set it to 4.0% again). Before the 2026-12-20 prompt change the same code rejected 32 of 98 ADJUSTs. The stop protection itself works: the stop of BCH was raised to just above entry and then further. What is not working is the weak-market rule "you may lower the target when momentum fades". The proposed values were not stored, so the stop the model repeated is inferred from the code and the analysis texts, not proven; the audit fields added the same day (see [AI_TRADER_FLOW.md](AI_TRADER_FLOW.md)) make it provable from the next review on.

No behaviour change was made. Options for the operator: apply only the valid part of an ADJUST (target without stop), or tell the model to omit `stop_pct` when it does not raise the stop. Lowering targets was not supported in the 2026-12-20 pre-live review (14 trades in the rally: 42.6 against 52.6 points; +2.7 points in the weak period on too few trades), so this is a policy decision, not only a bug fix. Planned measurement on 2026-12-23.

## Database on a USB 2 SSD (2026-12-25)

PostgreSQL runs from an SSD on the Pi 3B+, which has USB 2 only (shared with the network chip): about 30 MB/s sequential, 2.9 ms per small synchronous write (SD card 10.8 ms). That is faster and writes nothing to the SD card any more (SD writes in a normal cycle fell from 2.3 MB/s to about 0.01 MB/s), but it is far below a normal SSD. A bus-powered SSD can cause under-voltage: `vcgencmd get_throttled` was `0x0` during load, a 1.2 GB write/read test and the reboot test; check it again after hardware changes. If the SSD is missing at boot, PostgreSQL does not start and the agent opens nothing (fail safe). One unexplained "USB disconnect" of the SSD 65 seconds after the boot of 2026-12-25 19:17 was seen once and not again. No SMART data (`smartmontools` is not installed). `sudo` on the Pi may ask for a password; ask the operator before restarts or deployments. See [POSTGRES_SSD_MIGRATION.md](POSTGRES_SSD_MIGRATION.md).

## First cycle after a runtime restart is slow (2026-12-20)

Since 2026-12-26 Bitvavo requests are paced at 450 per minute (was 180), so the durations in the next paragraph are from before that change; see docs/OPERATIONS_LOG.md. Heavy public API use from the same public IP address (for example a research download on the operator's PC) shares Bitvavo's 1,000 points per minute with the Pi.

The scheduler starts with all six candle intervals pending, so the first cycle after every start of `cryptopulse-runtime` refetches 1m, 5m, 15m, 1h, 4h and 1d for all markets: about 313-330 s instead of about 105 s (160 s on quarter-hours). The cycles in between are skipped, so exits can be decided later than usual. A restart during a running cycle waits 120 s, is then killed by systemd and the next start sends a RUNTIME_ACTIVITY_INTERRUPTED notification. Not a bug; restart only when needed and right after a completed cycle. When investigating slow cycles, late exits or backend errors, check `runtime_started` lines in the journal first. Possible later improvement (not planned): after a start, refresh only the intervals that are actually stale in the database.

## The market phase rule rests on a keyword back-test (2026-12-21)

The phase restriction was justified by classifying the market-view sentence of each past review with keywords and joining it to the executed trades (62 trades, one market turn, five days). The keyword list was chosen after reading the weekend, so the claimed +64 EUR is an upper bound and a different list would give a different figure. The real model may also label phases differently from the keywords. Plan: after about two weeks compare the trades per real `marketPhase`; if the restricted phases do not lose clearly more than the others, loosen the rule. The two-year replay of the real engine showed that fixed breadth filters on Trend Pullback cost 50 to 235 EUR (docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md); the phase rule relies on the model's judgement instead and cannot be replayed.

## Agent Brain animation test fails (noticed 2026-12-29)

`tests/agent-brain.test.js`, "animations are gated on running states and removed for reduced motion", fails on commit `79da6d6` (themes): an `animation` declaration is found where the test allows none. Display only; not investigated yet.
