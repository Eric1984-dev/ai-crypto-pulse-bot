
> Status 2026-12-20: superseded by the operator decision of 2026-12-19; live trading is prepared in code, inactive (history).

> Status 2026-12-20: superseded by the operator decision of 2026-12-19; live trading is prepared in code, inactive (history).

> Status 2026-12-20: superseded by the operator decision of 2026-12-19; live trading is prepared in code, inactive (history).

> Status 2026-12-20: not built as a phase and not scheduled (history).

> Status 2026-12-20: not built as a phase and not scheduled (history).

> Status 2026-12-20: not built as a phase and not scheduled (history).

> Status 2026-12-20: not built as a phase and not scheduled (history).
# CryptoPulse AI Agent Roadmap

## Current migration status

- **Active strategies and retired-code cleanup (2026-12-14; local, not committed or deployed):** Three paper strategies are active: Crash Rebound 1h (`3.3.0-crash-rebound`), Deep Dip 15m (`3.4.0-deep-dip`) and Trend Pullback 1h (`3.5.1-trend-pullback`). The analyzer and exit code of every retired strategy (EMA, Donchian, XSMOM, Mean Reversion, Inventory Scalper, `3.5.0-trend-pullback`) was removed; the exit policy is now `POSITION_EXIT_POLICY_V4_0_0` with per-strategy hard stops only. A replay of the engine before and after the cleanup gave byte-identical decisions. Retired strategies and rejected ideas are listed in the [strategy research register](docs/STRATEGY_RESEARCH_REGISTER.md); the entries below that describe EMA, Donchian, XSMOM, Mean Reversion or Inventory Scalper are history. See the [cleanup report](docs/reports/RETIRED_STRATEGY_CODE_CLEANUP_2026-12-14.md).
- **No-entry and PostgreSQL follow-up (2026-12-13):** A rolling 36-hour read-only query found 155,220 HOLD/WAIT AI decisions and no BUY/SELL signals; spread, turnover, strategy regime, and intermittently stale candles are the observed gates, not executor rejections. The Pi completed 40 cycles and failed 5 since its current process start; a 58°C sample had no active throttle. Local snapshot/AI write batching and post-recovery dashboard error retention pass focused tests but have not been deployed. PostgreSQL server-side timeout attribution remains unproven; strategy and risk thresholds are unchanged. See the [runtime report](docs/reports/PI_RUNTIME_HEALTH_CHECK_2026-12-13.md).
- **Recurring PostgreSQL latency follow-up (2026-12-13):** A fresh read-only sample found 48 candle-storage errors, 10 PostgreSQL read failures, and 3 AI-decision write failures in 24 hours despite transient `ACTIVE` status. Local code now persists a safe database operation and classified error code in candle-storage event reasons; focused tests pass (54/54). This is diagnostic only. The server-side wait cause remains unproven because slow-statement logging, I/O timing, and `pg_stat_statements` are unavailable; no database reset, migration, production setting, or deployment was performed. See the [audit follow-up](docs/reports/POST_DEPLOYMENT_TRADING_AUDIT_FOLLOWUP_2026-12-13.md).
- **1m candle UPSERT timeout follow-up (2026-12-12):** Pi commit `5582760` was active at the 12:29 CET recurrence. A 1m `upsert_candles` operation timed out after 15 seconds in market batch 30/32 with 1 ms pool acquisition; concurrent API reads also timed out acquiring their separate pool. A 12:35 CET hardware sample showed the soft-temperature limit active at 61.2°C. Local code now retries a timed-out upsert once as two smaller idempotent writes; focused tests pass (61/61). Exact PostgreSQL execution delay is not attributed because statement logging is off, `track_io_timing` is off, and `pg_stat_statements` is absent. Pi rollout, hardware cooling, and clean-cycle verification remain pending. See the [incident report](docs/reports/AGENT_ERROR_CANDLE_UPSERT_TIMEOUT_RECOVERY_2026-12-12.md).
- **Analytics and candle-query optimization (2026-12-11):** The operator reports deploying runtime commit `a3272af` and applying Phases 8.29/8.30 on the Pi. A read-only PostgreSQL check confirms the rollup totals match the 1,021,158 source decisions, the dashboard read grant and all three enabled triggers are present, and the candle covering index exists (88 MB). The changes should reduce repeated Analytics decision-history work and may reduce heap I/O on AI candle reads; production latency impact and recurrence of Agent ERROR/Analytics 503 remain to be measured. No strategy input was reduced. See the [query performance report](docs/reports/QUERY_PERFORMANCE_AND_AGENT_ERROR_INVESTIGATION_2026-12-11.md) and [Pi migration runbook](raspberry-pi/docs/database-migrations-on-pi.md).
- **Agent ERROR query investigation (2026-12-11):** Pi logs and a read-only query-plan replay identify a timed-out 15m candle batch as the latest recorded AI-analysis failure. The query uses the existing index and is fast warm, but exceeded the client timeout on cold pages. Database currently reports `ACTIVE`; statement attribution and physical I/O timing remain limited because `pg_stat_statements` is absent and `track_io_timing` is disabled. No production config/schema changes were made. See the [query performance investigation](docs/reports/QUERY_PERFORMANCE_AND_AGENT_ERROR_INVESTIGATION_2026-12-11.md).
- **Candle-ingestion timeout follow-up (2026-12-11):** The deployed resolver limits gap selection to market ranges overlapping each ingestion batch and the runtime avoids retrying failed timeout writes. The additional local full-range scan optimization and enriched diagnostics are tracked in the 2026-12-12 [fix report](docs/reports/AGENT_STATUS_INGESTION_WRITE_TIMEOUT_INVESTIGATION_2026-12-12.md); Pi rollout and performance impact remain unverified.
- **Mean Reversion paper-entry safeguard and replay (2026-12-11; replay 2026-12-13):** The existing `3.1.0-meanrev-15m` requires a confirmed 15m reversal and market snapshots no older than 15 seconds. A read-only replay of 39 pre-hardening BUY decisions matched reconstructed RSI to the stored value for only 20, so its counterfactual is inconclusive; one repeated post-hardening BTC setup later recovered, but this was only a gross price-excursion screen, not a simulated trade. Keep thresholds unchanged pending validated chronological evidence. The 0.25% taker fee and original entry-fee retention remain as implemented; Pi rollout and post-rollout verification are operator-managed. See the [runtime report](docs/reports/PI_RUNTIME_HEALTH_CHECK_2026-12-13.md) and [root-cause review](docs/reports/STRATEGY_LOSS_ROOT_CAUSE_2026-12-11.md).
- **Live trading preparation (2026-12-19, implemented, not activated):** Settings switch, live portfolio, Bitvavo client, order log and LIVE indicators are in the code; migration 8.35 is unapplied and real-exchange behaviour is unverified. See `docs/LIVE_TRADING_RUNBOOK.md`.
- **Inventory Scalper forward pilot (runtime/auth recovered; strategy verification pending):** Operator-shared output confirms the Phase 8.28 paper-role column grant was applied, the Pi runtime started and bound its API on `127.0.0.1:3002`, the unauthenticated session check returned `401`, and the dashboard opens. The OneSignal backend-error notification corresponds to startup recovery after the preceding forced shutdown. Application-level scalper decisions/executions and the static Vercel dashboard update remain unverified. The effective production value of `ENABLE_LIVE_TRADING` remains unverified. No Phase 16.1 replay or profitability result is claimed. See the [implementation report](docs/reports/STRATEGY_IMPLEMENTATION_3.2.0_INVENTORY_SCALPER_2026-12-10.md).
- **Paper-trading and open-position-check failure (2026-12-10):** The Pi rejected valid 1h exit/regime candles, causing both stages to fail and Agent Status to enter `ERROR`. The local fix routes 1h candles into the existing group and has a passing focused regression test. It is not yet on the Pi; operator pull/restart and post-update verification are pending. A separate AI 1d-candle query timeout is unresolved. See the [fix report](docs/reports/AGENT_STATUS_EXIT_MONITOR_FIX_2026-12-10.md).
- **Candle autovacuum backlog (2026-12-06):** The operator reports applying Phase 8.23. Shared Pi output confirms the four table-specific options and one recorded autovacuum at 20:47:24 +01; estimated dead tuples were 8,818 at 20:51, down from the earlier estimate of 59,751. This is encouraging maintenance evidence, not proof that autovacuum alone caused or prevents the intermittent query timeout. See the [database investigation](docs/reports/ANALYTICS_503_INVESTIGATION_2026-12-04.md).
- **Analytics split-SELL correction (2026-12-04):** The operator reports the `phase-11.2` Pi runtime update deployed. It ignores floating-point quantity residue when pairing BUY/SELL legs and counts SELL legs sharing a `position_id` as one trade outcome. The deployed build and post-rollout production behavior have not been independently verified. See the [fix report](docs/reports/ANALYTICS_SPLIT_SELL_FIX_2026-12-04.md).
- **Dashboard and Trade History count follow-up (2026-12-04):** Local code now counts one SELL outcome per position while preserving the underlying execution rows and pagination. The Pi API and static dashboard follow-up are not yet reported deployed; see the [fix report](docs/reports/ANALYTICS_SPLIT_SELL_FIX_2026-12-04.md).
- **Deployment update (2026-12-04):** The operator reports that the Pi-side runtime/API changes in this update—exit-only monitoring, candle-trigger and ingestion-observation logging, infrastructure metrics, and Analytics API reliability—are deployed. The active Pi build and post-rollout behavior have not been independently verified. Static dashboard files are served by Vercel; their deployment is separate and was not performed here.
- **Analytics 503 follow-up (2026-12-04):** A request-ID-correlated failure and read-only production query plan identify the decision-summary query as exceeding the runtime's 5-second default query timeout (7.97-second direct execution; the production override was not inspected). The one-pass `GROUPING SETS` query measured 4.46 seconds. The operator applied Phase 8.22; a read-only production query verified the expected covering index. The exact deployed runtime commit and timeout override remain unverified. See the [investigation report](docs/reports/ANALYTICS_503_INVESTIGATION_2026-12-04.md).
- **PostgreSQL write diagnostics (2026-12-04):** Operator-shared runtime logs show recurring partial 1m candle ingestion after the restart. Read-only production checks found no matching PostgreSQL server error logs or evidence of connection saturation at the sampled times; the exact transient client-side cause is not confirmed. Local code now logs bounded operation labels, failure phase, and pool/phase timings with safe error classification; it changes no timeout or trading behavior and awaits operator-managed Pi rollout. See the [write failure report](docs/reports/POSTGRES_WRITE_FAILURE_DIAGNOSTICS_2026-12-04.md).
- **AI decision-write timeout follow-up (2026-12-05):** After the operator-reported rollout, two failed analysis runs were verified in production and Pi journal entries identify `ai_decision_batch`, successful pool acquisition, and 5.7–7.2 second transaction-operation failures. The timing and Node PostgreSQL client's uncoded `Query read timeout` error strongly indicate the 5-second client query timeout; the prior logs hid the cause message, so this remains a high-confidence diagnosis rather than a confirmed SQL statement. Local code now gives decision-batch statements a 15-second minimum timeout and classifies PostgreSQL client timeouts; production rollout and recovery verification remain pending. See the [investigation report](docs/reports/AI_DECISION_WRITE_TIMEOUT_INVESTIGATION_2026-12-05.md).
- The Open Position AI Status cards now show the latest strategy/version, explain strategy-specific context and rationale, and distinguish missing aggregate Market Strength from missing market data. The operator reports the dashboard update deployed. The displayed signal is market-level, not necessarily the position-entry signal; paper execution remains separately risk-checked.
- The v3 shared-portfolio signal experiment (`3.0.0-ema-4h`, `3.0.0-donchian-regime`, `3.0.0-xsmom-slow`) has been rolled out to the Pi according to the operator; a read-only query through the tunnel confirmed the first completed cycle. Four XSMOM BUY decisions yielded three executions and one `STRATEGY_POSITION_LIMIT` skip. The first cycle used alphabetical order rather than momentum rank, skipping rank-2 XPL-EUR while opening rank-4 ALGO-EUR. The operator reports the subsequent rank-order correction deployed; the first-cycle allocation issue remains historical and is not evidence of profitability. See the [strategy report](docs/reports/new_strategy_2026-12-02.md) and [runbook](raspberry-pi/docs/database-migrations-on-pi.md).
- The v3.1 paper revision replaces new entries with faster 1h EMA/Donchian signals and daily 3d/7d XSMOM, while retaining the existing nine-position, per-family, sizing, drawdown, and emergency controls. The operator reports that the runtime and additive Phase 8.20 metrics-view migration are deployed/applied on the Pi; the exact runtime build has not been independently fingerprinted. A later read-only query found 21 closed positions since the v3 reset: six EMA, eleven `3.1.0` XSMOM, one Mean Reversion, and three legacy `3.0.0` XSMOM; there are no closed Donchian positions. Seven regular-strategy near-€10 outcomes used the configured hard stop, while one separate Mean Reversion near-€10 outcome followed a stale-snapshot entry. No current strategy has demonstrated a dependable edge. See the [trade-quality analysis](docs/reports/TRADE_QUALITY_OPTIMIZATION_ANALYSIS_2026-12-09.md).
- **Mean reversion and XSMOM overextension trial (2026-12-09):** The operator confirms the local strategy code is on the Pi and Phases 8.24/8.25 are applied. Shared PostgreSQL output verified both mean-reversion exit reasons and the `3.1.1-xsmom-daily` metrics row. Production runs include `3.1.1`, but no BUY position has been recorded: the latest XSMOM trade was a SELL at 00:52:56 UTC, and the implemented 24-hour clock uses the latest trade of either side, so the latest sampled run remained `XSMOM_REBALANCE_NOT_DUE`. The differing production/local fingerprints do not contradict deployment, but do not prove byte-for-byte build identity. Mean Reversion uses 15m RSI/volume plus >€500,000 turnover and <0.15% spread, a reserved €900/two-position budget, and the existing 1m monitor (-0.6% stop; +0.7% activation/0.25% trail). XSMOM blocks new top-five entries only when positive 3-day return is strictly above 40%; neither change has demonstrated profitability. See the [mean-reversion report](docs/reports/REPORT_3.1.0_MEANREV.md), [loss review](docs/reports/STRATEGY_LOSS_REVIEW_2026-12-09.md), and [trade-quality analysis](docs/reports/TRADE_QUALITY_OPTIMIZATION_ANALYSIS_2026-12-09.md).
- **STRK-EUR stale-entry incident (2026-12-09):** Read-only production records show a mean-reversion BUY using a market snapshot almost nine minutes old, followed by a stop exit 20 seconds later. The operator confirms the local safeguard code is on the Pi; subsequent data shows 6,795 `WAIT / STALE_MARKET_DATA` Mean Reversion decisions across 44 analysis runs, with snapshots several minutes older than the 60-second guard. Runtime ingestion captures snapshots before candle loading, so the priority is to refresh the snapshot after ingestion and before analysis—not relax freshness. The production/local fingerprint comparison does not establish exact byte identity; execution-time freshness remains unverified. See the [incident report](docs/reports/STRK_EUR_STALE_ENTRY_INVESTIGATION_2026-12-09.md) and [trade-quality analysis](docs/reports/TRADE_QUALITY_OPTIMIZATION_ANALYSIS_2026-12-09.md).
- The local dashboard strategy overview now lists all four paper strategies, including `3.1.0-meanrev-15m` with its 15m RSI/volume entry, liquidity filters, separate budget, and exit rules; the XSMOM description reflects the 40% entry cap. Color-coded explanations and version-aware open-position details include candle-age and eligibility reasons. These static dashboard changes require operator-managed Vercel rollout. EMA, Donchian, and XSMOM use their existing candle intervals; mean reversion uses fresh market snapshots and closed 15m candles. The exit monitor uses 1m candles for all strategies and 4h ATR for the original three. See the [strategy data sources](docs/STRATEGY_CHANGELOG.md#runtime-data-sources).
- The Analytics page and existing Pi analytics response provide a per-version BUY-to-execution funnel from decisions, execution-audit rows, positions, and SELL trades. It separates global/per-strategy position caps from one-position-per-market blocks and discloses each counter's time scope; global skips before per-decision evaluation remain uncounted. The operator reports the Pi API changes deployed; the static Analytics page rollout remains separate and unverified. No new endpoint or migration was added.
- Phase 8.21 adds analysis-run IDs and strategy-source fingerprints, per-run decision links, decision/execution market snapshots, retryable candle-gap records, and historical paper-exit evaluations without changing trading rules. Operator-shared output from 2026-12-03 reports the additive migration applied, its four new tables and role grants verified, and the runtime started with valid database contracts. A read-only operator query confirmed one completed run over 101 markets, three strategy versions, and 303 decision links; 297 decisions were inserted and six verified existing decisions were linked. The first cycle completed analysis and paper evaluation but reported partial ingestion for IQ-EUR, ADX-EUR, and IKA-EUR due to Bitvavo missing/invalid market data; no trades executed. This evidence is operator-provided, not independently queried from the workspace. See the [implementation report](docs/reports/PHASE_8_21_HISTORICAL_ANALYSIS_CONTEXT_REPORT.md).
- Subsequent operator-shared verification on 2026-12-03 confirms the stale watched-market entries IQ-EUR, ADX-EUR, and IKA-EUR were disabled, and 58 EUR markets passing the stated 20-day median-turnover screen (at least €100,000) were added. The database query returned 156 enabled markets, zero of the three invalid entries enabled, and all three disabled. This is a liquidity-based universe expansion only; ingestion and strategy eligibility for the new markets remain to be verified. The screen does not establish token quality or profitability.
- The operator reports the XSMOM exit follow-up deployed: after +0.5% estimated net profit, the stop protects at least +0.25% net and ratchets at 1.5 × closed 4h ATR. It checks valid 1m candles across missing-minute gaps and uses a fresh current mark for delayed triggers. A read-only Pi query recorded an automatic XSMOM `ATR_TRAILING_EXIT`; the exact deployed runtime build is not independently fingerprinted. The parameters are experimental and do not guarantee profit through a gap.
- Exit-latency review of 35 production cycles found a 299.2-second mean interval, 113–183 seconds from market snapshot to analysis start, and widespread stale/gapped 1m candles. Keep the full five-minute cycle; do not assume faster polling can create omitted candles. The operator reports the Pi now captures candle-trigger timestamps and structured 1m candle observation-age summaries; the active build and post-rollout logs have not been independently verified. See the [exit latency investigation](docs/reports/EXIT_LATENCY_INVESTIGATION_2026-12-04.md).
- The subsequent ACU sell review found a recorded modeled-net high near €1.06 and €0.06 realized after the 09:56 stop candle was processed at 10:03 from a 10:00 snapshot. This strengthens the case for evaluating an isolated open-position exit monitor; the XSMOM threshold/trailing rules remain unchanged pending broader evidence. See the [ACU exit review](docs/reports/ACU_EXIT_PEAK_REVIEW_2026-12-04.md).
- A one-minute exit-only monitor refreshes only current tickers and closed 1m candles for up to nine open positions, then evaluates existing exit rules without reading AI decisions or opening BUYs. Operator-shared logs showed due checks being skipped during long full cycles. Local follow-up code coalesces due checks and runs them at safe boundaries between stages; the dashboard identifies deferred checks. Pi rollout and post-rollout behavior remain unverified. Missing current tickers still defer exit evaluation; exact-top selling remains impossible. No strategy thresholds changed. See the [position-exit monitor report](docs/reports/POSITION_EXIT_MONITOR_REPORT_2026-12-04.md).
- The dashboard shows the latest exit-check result and time, keeps core portfolio metrics visible, places Available Balance and Tracked Markets in the initially collapsed detailed P&L section, and omits the capped AI Decisions KPI. It also clarifies that open-position AI cards show current market signals rather than entry signals. Exports is removed from the main menu only; the protected page and existing API remain. Pi monitoring changes are operator-reported deployed; the static dashboard rollout remains unverified. Local focused tests pass; no browser/device matrix or production verification is claimed. See the [dashboard UX review](docs/reports/DASHBOARD_UX_REVIEW_2026-12-04.md).
- The operator reports the Phase 8.19 partial-exit runtime and migration deployed. It sells 50% of a v3 position once estimated net profit reaches +1.0%, then leaves the remainder under its existing stop/trailing/strategy exits. The production database's reason constraint, indexes, and aggregate metrics view match Phase 8.19; no `PARTIAL_PROFIT_TAKE` trade was present at the latest read-only check, so the trigger has not yet been observed in a production trade. The full runtime remains on its five-minute cycle; thresholds are experimental and do not guarantee profit through a gap.
- No candidate has a proven edge. First paper evaluation is predefined as four weeks and at least 30 closed positions per strategy; below 30 is insufficient frequency. The v3.1 cadence is intended to address frequency, but is not yet measured and the thresholds are not backtest-optimized. The shared portfolio makes attribution imperfect.
- Phases 1–9: the operator reports the Raspberry Pi runtime, database, scheduler, trading services, dashboard, single-admin authentication, and tunnel operational. See the [Phase 7.7 validation](raspberry-pi/docs/phase-7.7-operational-validation.md), [Phase 8 cutover](raspberry-pi/docs/phase-8-dashboard-cutover.md), and [Phase 9 authentication](raspberry-pi/docs/phase-9-dashboard-authentication.md).
- Phase 10: the post-migration cleanup was documented and its validation evidence is preserved in the [cleanup report](docs/post-migration-cleanup-report.md). The report's Supabase-era details are historical; use the current migration status above for present operations.
- Local paper-trading hardening now excludes incomplete candles, reports stale/missing candle intervals, and uses an explicit snapshot sequence for equal timestamps. The snapshot migration remains unapplied and no live Pi validation or deployment is claimed.
- Historical V2.1 paper-trading changes added daily/hourly EMA alignment and a modeled 5% per-position net-loss stop. V3 removes the V2.1 alignment/confidence entry gates but retains its risk controls. The operator-shared schema output contains the relevant exit/reason columns and constraints; see the v3 rollout status above.
- Historical V2.1 AI scoring applied a 20-point Market Strength/confidence penalty for daily/hourly misalignment and capped the average ATR volatility penalty at five points. These are not v3 entry gates; v3 uses its separately versioned signal rules.
- The local paper-trading repository now retrieves one latest decision per enabled market with a lateral lookup using the existing composite index. The previous production query scanned and disk-sorted about 55,000 decisions in 3.62 seconds against a 5-second query timeout; this optimization has focused local coverage but is not yet deployed to the Pi.
- Local candle-query optimization replaces scanner history ranking and ingestion checkpoint aggregation with bounded per-market lateral index lookups. The existing candle index and API/result bounds are preserved; PGlite regressions pass, no migration is needed, and Pi rollout remains pending. See the [candle query optimization report](docs/reports/CANDLE_QUERY_OPTIMIZATION_REPORT.md).
- The Exports page now offers a complete, paginated JSONL history export for AI analysis using the existing Pi data route; local implementation and production verification are tracked in the [full-history export report](raspberry-pi/docs/reports/full-history-analysis-export.md).
- 2026-12-17: the Exports page and all data-export routes were removed again (the operator reads PostgreSQL directly); the items above describe the history of that feature.
- Paper-trading execution attributes each evaluated directional BUY/SELL decision to an executed, duplicate, or reason-coded skipped outcome. Phase 8.15 creates the audit table; additive Phase 8.16 grants only SELECT on its three `ON CONFLICT` key columns and runtime preflight validates those column grants. The operator reports Phase 8.15 and the equivalent manual grant applied to the Pi, with a successful paper-trading cycle; full-history export format v4 includes a paginated paper-execution-attempts JSONL source and validates complete source counts.
- New-market candle bootstrap is capped at 150 candles per market/interval, while existing-market catch-up retains a 500-candle request cap. Export pagination preserves PostgreSQL microseconds; candle windows default to executed-trade and linked-decision anchors while the decision history itself remains complete. Local validation and limitations are tracked in the [full-history export report](raspberry-pi/docs/reports/full-history-analysis-export.md); no deployment or production data change was performed for this update.
- The operator reset now clears paper and market-data history, including candles and execution-audit rows, in one guarded transaction while preserving profiles, watched markets, strategy definitions, agent status, and emergency state; the system paper portfolio is reinitialized at €2,000. It is manual-only and rejects unexpected additional portfolios.
- OneSignal Web Push is locally implemented for the installed dashboard: Settings manages browser opt-in, and the Pi sends best-effort notifications after committed paper BUY/SELL trades, including automatic position exits, and when persisted agent status enters `ERROR`. Vercel/Pi OneSignal credentials and a production deployment are operator-managed; see [setup instructions](docs/ONESIGNAL.md).
- Raspberry Pi infrastructure metrics include the device model and disk usage percentage, plus used and total filesystem capacity in decimal GB through the existing monitoring route. The operator reports the Pi-side metrics update deployed; dashboard presentation rollout is separate and unverified. No new endpoint or database change is needed.
- The dashboard shows the Raspberry Pi system-health summary at the top, with a green indicator when healthy and red for unhealthy or unavailable status, plus the host's last boot time aligned to the far right using the existing monitoring route.
- The dashboard activity strip shows actual AI-analysis and paper-trading stage completion times when available, clearly marking a scheduled-slot fallback for older runtime data; the position-check time remains its recorded result time. Paper Trades counts all BUY/SELL execution rows, while Recent Trades counts only the rows shown (five by default). Tracked Markets is inside the initially collapsed P&L details.
- The dashboard's Near Buy watchlist shows markets with a valid aligned BUY signal or a positive HOLD signal within five Market Strength points of the BUY boundary, only when the latest decision is at most 10 minutes old and the system portfolio has no open position for that market. It uses the existing dashboard API and decision index; no schema migration or new Vercel function is needed. This remains a local change pending operator-managed Pi rollout. See the [Near Buy report](docs/reports/NEAR_BUY_DASHBOARD_REPORT.md).
- Infrastructure status and Raspberry Pi resource metrics are grouped in a collapsed strip beneath the live backend signal, without an extra nested card.
- Shadow-exit scenario records remain available for historical export, but the paper-trading cycle does not evaluate the experimental rule grid and the dashboard no longer displays its monitoring panel. Earlier Phase 8 migration notes describe a separate experimental activation and should not be read as current runtime behavior.
- Dashboard sessions are persisted in the Pi systemd state directory; rollout of the updated unit is required to preserve logins across runtime restarts.

Production status is operator-reported unless a specific live check is recorded. Do not infer deployment, database, or runtime verification from local tests.

> **Historical project record:** Phase checklists below describe earlier feature development, much of which ran on the retired Supabase/Vercel backend. Their dates, pending items, and phase statuses are point-in-time records, not the current runtime or deployment state. Use the migration status at the top of this file and the current operational docs instead.

## Phase 01 - Project Setup

- [x] Project structuur en vereiste pagina's
- [x] Vercel configuratie voor statische pagina's
- [x] .env.example met veilige live-trading standaard
- [x] Node.js testing setup en projectvalidatie
- [x] Basisdocumentatie en completion report

Status: Completed (2026-10-31)

---

## Phase 02 - Authentication

- [x] Registratie met Supabase Authentication
- [x] Login en sessiebeheer
- [x] Logout
- [x] Wachtwoord resetten en bijwerken
- [x] Beveiligde pagina's en redirect voor niet-ingelogde bezoekers
- [x] Tests en documentatie

Status: Completed (2026-10-31)

---

## Phase 03 - Database

- [x] Timestamped Supabase migrations for all 16 prefixed Agent tables
- [x] Foreign keys, validation constraints, indexes, duplicate-safe trade/change keys, and Auth profile synchronization
- [x] Row Level Security policies and server-only write grants
- [x] Initial market, agent-status, and emergency-state seed data
- [x] Embedded PostgreSQL migration, RLS, ownership, seed, and constraint tests
- [x] Database, architecture, testing, README, and changelog documentation

Status: Completed (2026-10-31)

Runtime database APIs, market-data ingestion, and trading behavior remain out of scope.

---

## Phase 04 - Dashboard

- [x] Database-backed dashboard summaries for agent status, emergency state, portfolio, positions, trades, watched markets, and open-position AI status, with a global AI-decisions KPI
- [x] KPI cards with accessible explanations and portfolio history chart from actual database snapshots
- [x] Mobile-first responsive layout and empty/error states
- [x] Refresh complete dashboard data every 30 seconds and immediately on return to the foreground
- [x] Use a full-width Agent Status panel with an enlarged brain visualization and place Emergency State / Risk Control beside Open Position AI Status
- [x] Authenticated read-only API, tests, and documentation

Status: Completed

Phase 04 does not implement market scanning, AI execution, or trading. The Agent Status visualization is delivered in Phase 05 and refined in Phase 14.

---

## Phase 05 - Agent Brain

- [x] Reference-inspired, front-facing bilateral brain silhouette with an explicit center fissure, organic cortical contour, curved neural pathways, bright hotspots, and traveling energy particles in the existing Agent Status panel
- [x] Live status refresh from `AI_Crypto_Bot_Status` through an authenticated read-only API
- [x] ACTIVE, ANALYZING, IDLE, STOPPED, ERROR, and neutral UNKNOWN visualization states
- [x] 720 independently pulsing neural nodes, 2160 subtly rendered connections, and up to 48 status-driven signals that travel neuron-to-neuron and brighten only the pathways they traverse
- [x] Stable brain silhouette with animated neural activity and no continuous whole-brain rotation
- [x] Accessible fallback for visualization initialization failures; the original renderer was replaced by the native SVG circuit in Phase 14
- [x] Responsive rendering, visibility pause, disposal, and performance safeguards
- [x] Tests and documentation
- [x] Shell-free contour with same-color hemispheres, radial neuron glow, reference-inspired blue input waves and right-side circuit traces, and 80 moving green neurons during ANALYZING; status and agent logic unchanged
- [x] Slightly stronger active-neuron glow and a taller silhouette with the lower contour extended downward

Status: Completed (2026-10-31)

---

## Phase 06 - Bitvavo Integration

- [x] Expand and validate the centralized EUR market universe against Bitvavo's public market catalog
- [x] Non-destructively synchronize valid missing markets into `AI_Crypto_Bot_Watched_Markets`
- [x] Cache public Bitvavo market/ticker/candle responses for 60 seconds and preserve stored-data fallbacks
- [x] Persist validated 24-hour market snapshots and OHLCV candles in existing tables
- [x] Refresh ticker snapshots separately from candle ingestion
- [x] Incrementally refresh all six OHLCV intervals through bounded, five-market candle batches using the service-role-only latest-candle checkpoint RPC; bootstrap only missing histories and expose runtime metrics
- [x] Log invalid markets, missing data, provider failures, and refresh failures in `AI_Crypto_Bot_Scanner_Events`
- [x] Add authenticated market and market-summary APIs with dashboard integration
- [x] Expose separately authenticated market-snapshot and bounded candle-refresh endpoints for external schedulers
- [x] Add market-data, endpoint, caching, failure-mode, and dashboard integration tests
- [x] Update Phase 06 documentation and completion report

Status: Completed

---

## Phase 07 - AI Engine

- [x] Deterministic EMA, RSI, MACD, momentum, volume, and volatility analysis across supported candle intervals
- [x] Replace directional scoring with the daily-EMA-led V2 formula; retain MACD and momentum as diagnostics and remove market context from directional scoring
- [x] Require fresh 1h volume ratio and 1d EMA/RSI inputs; retain the existing four-interval directional-signal gate, confidence floor, and freshness limits
- [x] Read the latest 150 candles per market and interval through a bounded service-role RPC, grouped into at most four PostgREST rows per interval
- [x] Enforce enabled EUR-market membership in SQL and reject incomplete exact-count PostgREST responses
- [ ] Confirm the intended production project's identity; retain `max_rows >= 600` for the legacy caller until the compact caller is deployed (`max_rows >= 4` is sufficient for the new RPC)
- [x] Exclude intervals whose latest candle exceeds its freshness limit; return `WAIT` with `STALE_CANDLE_DATA` when fewer than two sufficiently populated fresh intervals remain
- [x] Confidence-weighted BUY, SELL, HOLD, and WAIT decisions from real watched-market snapshots and candles
- [x] Persist decisions and status transitions through existing `AI_Crypto_Bot_*` tables only
- [x] Graceful handling for missing, stale, partial, and invalid market data
- [x] Scheduler-authenticated analysis API, dashboard visibility, tests, documentation, and completion report

Status: Completed

An additive PostgreSQL analysis path is available behind `AI_ANALYSIS_MODE=database`; the default remains the JavaScript engine. The user reported applying the initial migration, enabling database mode, and executing `20261109120000_ai_analysis_interval_batching.sql` in production. The batching migration reduces the six interval queries per market to one ordered SQL statement and passes local PGlite parity and 102-market tests. The active engine now uses the V2 daily-EMA-led score and confidence model; MACD and momentum remain diagnostics, while market context no longer contributes to directional scoring. Fresh 1h volume ratio and 1d EMA/RSI are required, with existing freshness, data-quality, confidence, and risk controls preserved. The additive `20261110120000_ai_engine_v2_replacement.sql` migration brings the optional database path into parity; production application and hosted validation of this migration remain pending. A successful hosted analysis run after the previous batching migration also has not yet been confirmed. See the [prototype report](docs/reports/AI_ANALYSIS_DATABASE_MODE_PROTOTYPE_REPORT.md) and [timeout fix report](docs/reports/AI_ANALYSIS_DATABASE_TIMEOUT_FIX_REPORT.md).

The AI Engine is analysis-only. It does not create trades or mutate portfolios; Phase 08 consumes its stored decisions through a separate risk-managed executor.

---

## Phase 08 - Paper Trading

- [x] Gesimuleerd startportfolio van €10.000 per profiel en portfolio-snapshots
- [x] Paper Buy en Paper Sell op basis van opgeslagen AI-beslissingen en verse marktdata
- [x] Transactionele risk manager met positie-, confidence-, cooldown- en drawdownlimieten
- [x] Fee-, slippage-, P&L-, waarderings- en win-rateberekeningen
- [x] Idempotente scheduler-API en auditlink tussen trade en AI-beslissing
- [x] Dashboard- en portfoliopagina gekoppeld aan echte RLS-afgeschermde gegevens
- [x] Afzonderlijke beschermde Admin-pagina voor Admin-only AI-analyse en paper-tradinguitvoering met behoud van bestaande veiligheidscontroles
- [x] Database-, API-, UI-, risicoregressietests en documentatie

Status: Completed

Phase 08 gebruikt uitsluitend paper trading; Phase 09 is niet gestart. De code gebruikt geen private exchange-endpoints, exchange-accounts of echte orders.

---

## Phase 09 - Market Scanner

- [x] Top Gainers and Top Losers over 24h, 7d, and 30d
- [x] Highest Volume and Strongest Momentum rankings
- [x] AI Opportunities from the latest stored decisions, including symbol, confidence, decision, and reason
- [x] Rank enabled watched markets using stored snapshots and OHLCV candles
- [x] Reuse `/api/market-summary` for scanner rankings and the full prioritized watched-market list; keep the Dashboard Tracked Markets KPI without duplicating the list
- [x] Dedicated responsive scanner page, refresh behavior, tests, documentation, and completion report
- [x] Production-safe market-summary storage failure logs identify query, table, operation, page/range, HTTP status, Supabase code, and failure category without changing the public response
- [x] Treat PostgREST `416/PGRST103` on a subsequent generated scanner page as end-of-pagination while preserving fetched rows

Status: Completed

Ranking is read-only and uses stored market data and AI decisions. It does not generate decisions or execute trades.

---

## Phase 10 - Trade History

- [x] Paginated paper-trade history sourced from stored `AI_Crypto_Bot_Trades`
- [x] Server-side market search, action and time filters, allowlisted sorting, and exact counts
- [x] Winning/losing counts, average profit/loss, and best/worst realized SELL P&L from an RLS-scoped database aggregate
- [x] Responsive trade table, empty/error states, and dashboard link to complete history
- [x] Search, filtering, sorting, pagination, empty/large dataset, rendering, aggregate, and RLS regression tests
- [x] API, database, README, changelog, roadmap, and completion-report documentation

Status: Completed

---

## Phase 11 - Realtime

- [x] Reuse the authenticated Supabase client for dashboard, portfolio, trade-history, and scanner subscriptions
- [x] Refresh through existing authenticated APIs; retain polling fallback and add no Vercel Functions
- [x] Configure only required tables in the Supabase Realtime publication
- [x] Handle reconnects, offline/online transitions, tab visibility, multiple tabs, and subscription cleanup
- [x] Add regression tests and update API, database, architecture, testing, README, changelog, and completion-report documentation
- [ ] Apply and verify the publication migration in the production Supabase project; smoke-test reconnect and offline recovery

Status: Implementation complete; production validation pending.

---

## Phase 12 - Platform Testing

- [x] Run full automated tests and static/database build validation
- [x] Review implementation and local runtime/test evidence for all nine system components
- [x] Classify known production findings, risks, limitations, and unresolved checks
- [x] Generate the Phase 12 system validation report and update testing/changelog documentation

Status: Validation audit complete; production readiness WARNING (50%). Hosted production checks remain open. Phase 13 Analytics followed this audit; Phase 14 has not started.

---

## Phase 13 - Analytics & Strategy Insights

- [x] Add a protected Analytics page, separate from Dashboard, Scanner, Portfolio, and Trade History
- [x] Calculate trade win/loss rates, averages, profit factor, realized/unrealized/total P&L, drawdown, best/worst trades, hold time, and open/closed positions from existing tables
- [x] Attribute stored AI decision outcomes by confidence range, action, strategy, and symbol, with unscored decisions identified
- [x] Display portfolio growth, equity curve, daily/weekly/monthly performance, and drawdown history
- [x] Add Analytics Summary, Trade Analytics, Portfolio Analytics, and AI Analytics CSV exports to the existing Exports page and authenticated dashboard-data function
- [x] Paginate existing data reads, bound rendered time series, and test empty and large datasets
- [x] Bound historical Analytics to selectable rolling 30-, 90-, and 365-day ranges (default 30 days), while retaining current position and account metrics
- [x] Prefetch no more than four 500-row pages per source, validate exact RLS-visible counts, and log exact dataset/query/status/Supabase error diagnostics on failures; include diagnostics in development responses only
- [x] Treat HTTP 416/PGRST103 on a subsequent Analytics source page as end-of-results, preserve earlier pages, and ignore later prefetched ranges; keep first-page and other errors fail-closed
- [x] Add pagination regressions for 0, 1, 723, 999, 1000, 1001, and 19,380 AI decisions
- [x] Add a portfolio-snapshot regression for a later-range 416 and verify a first-page 416 still fails
- [x] Validate 100,001 AI decisions, 100,001 snapshots, and 10,001 trades without loading full source histories into browser memory
- [x] Add analytics calculations, API, UI, export, performance, testing, and function-count documentation

Status: A subsequent `416/PGRST103` range now terminates pagination for every Analytics source, including portfolio snapshots; earlier pages are retained and later prefetched pages are ignored. First-page errors and other failure codes still fail closed. AI-decision boundary and snapshot regressions cover the behavior. The four Analytics CSV reports each have an independent date range. Full test/build and function-count results are recorded in [the pagination fix report](docs/reports/ANALYTICS_PAGINATION_FIX_REPORT.md). Production resolution remains pending deployment and smoke testing. No new database objects or Vercel Functions were added; Phase 14 UI polish is in progress.

---

## Phase 14 - Final Polish

- [x] Use the frame-free green circuit-board artwork as the compact Agent Status visual and overlay status-driven glowing neuron signals along its routes
- [x] Map signal density, color, and speed to live agent status; keep STOPPED/UNKNOWN static and respect reduced-motion preferences
- [x] Collapse dashboard summary metrics after Win Rate by default
- [x] Collapse Dashboard Portfolio, Activity, and Agent log panels by default; show the full watched-market list on Market Scanner
- [x] Show two complete items in Open Positions, Activity, and Position Monitoring, with scrolling for additional items
- [x] Reduce whitespace above the Dashboard Overview and show list counts inline with their panel titles
- [x] Collapse Trade History search and filters by default; add a bounded, sticky-header scrolling table
- [x] Reset internal navigation destinations to the top on mobile without changing browser back/forward scroll restoration
- [x] Add standalone home-screen app metadata; document that Safari/in-app browser chrome is controlled by iOS
- [x] Replace the C brand mark with the Bitcoin-in-hands app icon on a dark blue background and make the AI Crypto Bot brand link to Dashboard on every page
- [x] Restore the original green theme across page surfaces, chart accents, browser chrome, and status-driven circuit colors while preserving the existing layout
- [x] Use a neutral charcoal page background with dark slate surfaces and blue accents; color positive/negative financial values without changing labels or trading behavior
- [x] Add subtle blue glow to panels, app icon, and Agent Status chip; surface only persisted run timestamps and identify on-demand views accurately
- [x] Show persisted run times in a green dashboard activity strip, keep Analytics/Market Scan on-demand, and use a yellow PAPER MODE badge
- [x] Remove redundant PAPER ACTIVE banners and footer notices from app pages
- [x] Add blue menu-item hover glow, close navigation on outside click, and keep it above sticky Analytics table headings
- [x] Recolor the Agent Status circuit and active signals blue while retaining red error and static gray stopped/unknown states
- [x] Use blue AI-brain artwork inspired by the supplied reference beneath the route-masked moving neuron signals
- [x] Keep the circuit artwork frame-free; fill the available mobile width, cap desktop width at 440px, and preserve fading neuron motion along visible traces
- [x] Strengthen the chip-edge glow during ANALYZING
- [x] Align all 32 distinct neuron routes and 24 pulsing pads to visible artwork traces; fade signal paths just inside the artwork edges
- [x] Keep each neuron masked to its assigned trace segment so it cannot jump to a neighboring lane at crossings
- [x] Extend neuron paths to trace endpoints, delay fading until near arrival, and illuminate terminal pads in sync
- [x] Pulse intermediate circular pads during ANALYZING
- [x] Subdue the static circuit glow and strengthen neuron halos so status activity remains easy to distinguish
- [x] Add a subtle always-on chip glow and substantially stronger neuron halos while preserving status colors and reduced-motion behavior
- [x] Show current market prices and unrealized returns for open trades; show entry/exit prices and realized return percentages for closed trades
- [x] Improve Dashboard Recent Trades with position status and EUR P&L details; compact large quantities and preserve precision for micro-priced assets
- [x] Refine Open Position AI Status with decision-aware commentary, signed EUR/percentage P&L, and hidden raw confidence/strength values
- [x] Audit all 12 pages at 320px, 768px, and 1280px in Chromium; remove the global minimum width that caused horizontal overflow at 320px
- [x] Add accessible captions and explicit column-header scopes to all Analytics tables
- [x] Separate core data exports from Analytics and Recommendation reports; group Trade and Position exports together
- [x] Synchronize Dashboard, Portfolio, and Trade History refreshes across tabs and polling intervals without changing P&L calculations
- [x] Use the shared blue accent for market symbols across Dashboard, Portfolio, Trade History, Market Scanner, and Analytics
- [x] Use gray legend swatches in the Dashboard portfolio chart without changing dataset line colors
- [x] Use neutral gray Dashboard KPI info icons while retaining a visible blue keyboard-focus indicator
- [x] Color BUY actions green and SELL actions red across trade, scanner, and Analytics displays
- [x] Highlight fee labels and amounts with the existing yellow warning tone across trade views
- [x] Show positive P&L in green and negative P&L in red across position and trade summaries
- [x] Display authenticated archive-server health through the existing dashboard API, with an independent five-minute poll and offline-safe behavior
- [x] Add an authenticated Pi-side PostgreSQL/database health service that requires verified TLS and supports an HTTPS tunnel, with a last-check timestamp
- [x] Add a small visual gap between the AI Brain and live backend status
- [ ] Complete the full Lighthouse and production release checklist
- [ ] Verify on physical iPhone, Android, and desktop devices and validate Chrome, Edge, and Safari

Status: Historical pre-migration checkpoint. The remaining checklist includes old hosted-delivery and device-verification items; it does not describe the current Pi runtime's release status. See [the final release report](docs/reports/FINAL_RELEASE_REPORT.md) as historical evidence.

---

# Future Phases

## Phase 15 - AI Recommendations

- [x] Generate advisory-only recommendations from existing Analytics outcomes
- [x] Support 30-, 90-, and 365-day ranges with evidence-based confidence levels
- [x] Add a protected recommendations page with automatic Realtime and polling refresh
- [x] Reuse the authenticated dashboard-data and Analytics CSV export infrastructure
- [x] Keep recommendation history ephemeral; history CSVs recompute from existing data
- [x] Add recommendation, export, UI, authentication, and Realtime regression tests
- [x] Update project instructions and documentation; verify the existing 12-function limit
- [ ] Complete hosted production smoke testing

Status: Historical pre-migration checkpoint. The implementation remains part of the project, but the pending hosted Supabase/Realtime checks belonged to the former backend and do not describe current Pi production validation. See [the Phase 15 AI Recommendations report](docs/reports/PHASE_15_AI_RECOMMENDATIONS_REPORT.md) as historical evidence.

---

## Phase 16 - Strategy Simulation

Status:
Planned

Goal:

Simulate and compare strategy changes using historical paper-trading and Analytics data.

The simulator evaluates hypothetical changes without modifying the active strategy.

Features:

- Historical Simulation
- Strategy Evaluation
- Parameter Comparison
- Confidence Threshold Simulation
- Symbol Selection Simulation
- Portfolio Allocation Simulation
- Risk Profile Comparison

Rules:

- Simulation only
- No strategy changes
- No portfolio changes
- No automatic optimization
- No trade execution

Reuse:

- Analytics
- AI Recommendations
- Existing Portfolio Data
- Existing Trade History

The simulator must support:

- 30-day analysis
- 90-day analysis
- 365-day analysis

Output:

- Current Strategy Performance
- Simulated Strategy Performance
- Estimated Improvement
- Estimated Risk

Constraints:

- No unnecessary API endpoints
- No additional Vercel Functions
- Must remain within the 12-function Hobby limit

---

## Phase 16.1 - Historical Candle Backtesting

Status:
Planned; separate from Phase 16 Strategy Simulation.

Implementation plan:
[Phase 16.1 Backtesting Implementation Plan](prompts/16.1_BACKTESTING_IMPLEMENTATION_PLAN.md)

Goal:

Replay the existing deterministic strategy against historical candles using a separate simulated broker and isolated backtest results.

Initial operating approach:

- Retain Phase 16 as the lightweight simulator based on existing AI decisions, paper trades, and Analytics data.
- Start Phase 16.1 with a bounded single-market CLI/pilot; benchmark before expanding to selected markets.
- Use a separate low-priority worker and backtest data/results. Do not write to paper or live AI-decision tables.
- Treat six months across all enabled markets and six intervals as a capacity target only; measure Pi resources and database growth before enabling that scope.
- Keep the PostgreSQL database below the 10 GB hard limit; pause imports before that limit and preserve space for runtime operations.
- Do not add a Vercel Serverless Function or run backtests inside the live runtime cycle.

No Phase 16.1 implementation or production rollout has started.

---

## Phase 17 - Strategy Optimization

- Strategy Ranking
- Strategy Comparison

---

## Phase 18 - Autonomous Agent Enhancement

- Self Optimization
- Autonomous Learning

---

## Paper Position Exit Policy

The current repository's v3 paper executor honors fresh AI SELL decisions and
also applies these simulated, versioned position exits:

- Every v3 position has a hard stop targeting a 5% modeled net loss after
  entry and exit fees and slippage.
- EMA and Donchian positions use a 2.5 × ATR trail based on 15 consecutive,
  closed 4h candles.
- XSMOM protection arms after estimated net profit reaches 0.5% of entry
  cost, then protects at least 0.25% modeled net profit and trails by 1.5 ×
  closed 4h ATR.
- Every v3 position can take one 50% partial exit at a 1.0% estimated net
  profit; the remainder retains its stop and strategy exits.
- Closed 1m candles drive stop and partial-exit triggers. A separate
  one-minute exit-only monitor evaluates open positions; the scheduler
  defers/coalesces checks that overlap a full runtime cycle.

These are paper-only modeled outcomes, not exchange orders or guaranteed fills.
Gaps, stale data, and execution delay can exceed modeled thresholds. The
settings remain experimental and do not establish profitability. See
[`docs/RISK_MANAGEMENT.md`](docs/RISK_MANAGEMENT.md) for the full safeguards
and limitations. The operator reports the v3 runtime and relevant migrations
deployed; the active Pi build has not been independently fingerprinted.

Important:

Do not implement based on assumptions.

Use actual Analytics and Recommendation evidence before introducing new exit mechanisms.

Any future position-management system must:

- Respect existing risk controls
- Preserve Paper Trading safety
- Remain configurable
- Be validated through Analytics before deployment

## Future Enhancement - Low Price Asset Indicator Precision

Evaluate indicator precision for very low-priced assets.

Potential issue:

MACD histogram values may be rounded away for assets trading at very small prices.

Examples:

- BEAM-EUR
- SHIB-like assets
- Other micro-priced assets

Review:

- MACD precision
- Indicator normalization
- Decision quality impact

Use Analytics and AI Recommendations before implementing changes.

## Future Enhancement - Paper Trading Execution Audit

Status:
Backlog

Priority:
Medium

Rationale:

The current Paper Trading Engine records executed trades but does not preserve detailed execution outcomes for decisions that were evaluated but not executed.

As a result, it is difficult to determine why eligible BUY or SELL decisions did not result in trades.

Examples:

- POSITION_ALREADY_OPEN
- COOLDOWN
- INSUFFICIENT_FUNDS
- STALE_DECISION
- STALE_MARKET_DATA
- MAX_OPEN_POSITIONS
- MARKET_DISABLED
- EMERGENCY_STOP
- DRAWDOWN_PROTECTION

Future analytics, recommendations, simulations, and optimization phases would benefit from visibility into these outcomes.

---



Goals

Provide visibility into:

- Executed Decisions
- Rejected Decisions
- Skipped Decisions
- Duplicate Decisions

Track:

- Decision Timestamp
- Symbol
- Decision
- Confidence
- Execution Result
- Rejection Reason
- Evaluation Timestamp

---

Potential Uses

- Analytics
- AI Recommendations
- Strategy Simulation
- Strategy Optimization
- Production Diagnostics

---

Important

Execution auditing must not change trading behavior.

Its purpose is observability only.

Implement only when operational insight becomes more valuable than the additional storage and complexity.

## Future Enhancement - Data Retention & Archiving

Status:
Backlog

Priority:
Low

The manual, copy-only Raspberry Pi AI-decision archive CLI and its installation/validation guides are prepared as a proof-of-concept deliverable. Source preflight permits read-only `SELECT` on multiple `public.AI_Crypto_Bot_*` relations while rejecting source writes and non-prefixed relations; the current sync still copies only AI decisions. The user reports that reader/writer readiness checks passed and that the first manual sync successfully copied data from Supabase to PostgreSQL on the Pi; exact row counts were not provided or independently verified. The CLI remains a manually invoked Pi-side tool, not a Vercel deployment. This does not implement a retention policy, scheduled synchronization, archive-aware application reads, or source deletion.

Rationale:

Historical data is growing continuously.

Current storage is primarily consumed by:

- AI_Crypto_Bot_Candles
- AI_Crypto_Bot_AI_Decisions

As market coverage and history increase, storage requirements will continue to grow.

Future phases should introduce evidence-based retention and archiving policies without impacting Analytics, Recommendations, Strategy Simulation, or Backtesting.

Goals:

- Preserve required analytical history
- Reduce unnecessary long-term storage growth
- Maintain reproducible simulations
- Maintain historical performance analysis

Areas for evaluation:

### AI Decisions

Review retention periods:

- 30 days
- 90 days
- 365 days
- Archive beyond retention period

### Candle Data

Review retention by interval:

- 1m candles
- 5m candles
- 15m candles
- 1h candles
- 4h candles
- 1d candles

Potential future policy:

- Retain recent lower-timeframe data
- Retain longer-term higher-timeframe data
- Archive historical raw candle data

Requirements:

- No data deletion without documented retention policy
- Must not break Analytics
- Must not break Recommendations
- Must not break Strategy Simulation
- Must not break Backtesting

Important:

No retention, scheduled synchronization, or deletion implementation is currently planned. The decision-copy CLI is a manual proof of concept only; keep all Supabase source rows unchanged.

Re-evaluate when database size exceeds 75% of allocated capacity.
or

AI_Crypto_Bot_AI_Decisions exceeds 1 million rows.

## Confidence Threshold - current Pi policy

The paper executor enforces the project minimum confidence of 70. The
historical 70-to-67 experiment belongs to the legacy SQL executor and is not
active in the Raspberry Pi runtime. Current v3 strategy signals still carry
confidence 100 as a rule-match value, so the gate does not rank or filter
current strategy signals. Do not lower the threshold or invent a new score
without cost-aware, chronological validation and an untouched holdout. Existing
filter and exit evidence is summarized in
`docs/reports/CONFIDENCE_FILTER_EXIT_EVIDENCE_REVIEW_2026-12-11.md`.

## Phase 19 - Live Trading Preparation

- Additional Risk Controls
- Audit Logging
- Kill Switch

---

## Phase 20 - Live Trading Infrastructure

- Order Layer
- Exchange Validation

---

## Phase 21 - Live Trading Activation

- Controlled Rollout
- Production Validation
