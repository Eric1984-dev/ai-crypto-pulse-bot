# Changelog

## Unreleased

- Prune the unused Raspberry Pi health handler and retired Supabase project config, refresh stale phase/instruction text, and clarify focused test selection; retain Near Buy because the dashboard and Pi API still use it.
- Clarify the dashboard's v3.1 strategy set, signal-versus-execution distinction, version-specific position context, and stale/ineligible candle reasons; document its database inputs. No strategy behavior or risk limits changed.
- Add a per-strategy-version Analytics signal-to-trade funnel using existing decision, execution-audit, position, and trade data, distinguishing position caps from occupied-market blocks; no new API route or migration. Deployment remains operator-managed.
- Preserve fractional asset quantities in the dashboard and trade history instead of rounding amounts of one unit or more to whole numbers.
- Replace the local v3.0 new-entry signals with versioned 1h EMA/Donchian strategies and daily 3d/7d XSMOM to pursue higher paper-trade frequency. Keep existing risk controls and legacy-position family caps; add Phase 8.20 for v3.0/v3.1 forward metrics. No backtest or production rollout is claimed.
- Clarify Open Position AI Status with the latest strategy/version, strategy-specific context and rationale, and explicit distinction between missing Market Strength and unavailable market data. The operator reports the dashboard update deployed; latest market signal is not necessarily the position-entry signal and paper execution remains risk-checked.
- Add a one-time 50% paper scale-out at +1.0% estimated net profit to all three v3 strategies, preserve the existing exit policy for the remainder, and add Phase 8.19 support for multiple SELL legs while retaining one BUY per position. The operator reports the runtime and migration deployed; read-only production catalog checks confirm the Phase 8.19 constraint, indexes, and multi-SELL metrics view. No partial-profit event has been recorded yet. Keep the full runtime at five minutes; results remain experimental.
- Raise the XSMOM post-activation stop from modeled break-even to a minimum +0.25% net-profit floor after +0.5% activation. Process all valid 1m candles across missing bars; for a trigger detected more than one runtime cycle late, use a fresh current mark rather than backdating the fill, and retain the exit cursor when market data is stale. Paper-only; gaps can still breach the floor.
- Replace the Pi paper signal engine with three versioned v3 experiments sharing one portfolio; add turnover/staleness filters, strategy attribution, per-strategy slot limits, 1m-candle stop checks, 2.5× 4h ATR trails, and the Phase 8.18 metrics/schema migration. A read-only tunnel query confirms the first cycle executed three XSMOM buys and skipped a fourth at the strategy cap. It also exposed alphabetical rather than rank-based allocation; the operator reports the subsequent rank-order correction deployed, but its production effect has not been independently measured. A later read-only query recorded an automatic XSMOM `ATR_TRAILING_EXIT`, although the exact Pi build is not identified. No profitability conclusion is established.
- Clarify that timeframe alignment affects AI BUY scoring/confidence but is enforced separately by the paper executor; document V2.0.0/V2.1.0 EMA dominance, confidence semantics, observed regime, and evidence limitations in `docs/reports/STRATEGY_ARCHITECTURE_FINDINGS_2026-11.md`.
- Add the paper-only Volume + Positive Momentum Entry Filter: existing BUY conditions remain, plus positive 1d momentum and 1h volume confirmation >= 0.25; persist filtered signal codes in the AI decision reason without changing the executor or database schema.
- Remove the Agent Brain's added rectangular chip frame in every status and brighten only the clipped brain artwork during `ANALYZING`.
- Fetch the latest AI decision for each enabled watched market through a bounded lateral lookup and the existing composite index, avoiding full-history scans and sort spills in the paper-trading cycle; no migration is required.
- Bound scanner daily/hourly candle reads to the latest 35/12 candles per enabled market and replace ingestion checkpoint aggregation with one latest-candle lookup per requested market; reuse the existing composite candle index with no schema migration.
- Show the Raspberry Pi runtime service's last start time beneath the host boot time in the dashboard health bar, using the existing monitoring endpoint.
- Apply a 20-point timeframe-misalignment penalty to AI Market Strength and confidence, and cap the average ATR volatility penalty at five points for paper-trading analysis; preserve all executor thresholds and risk controls.
- Persist per-evaluation, reason-coded outcomes for directional paper BUY/SELL decisions atomically with trade execution; add a paginated paper-execution-audit source to the existing full-history JSONL export without adding a Vercel function.
- Bound new-market candle bootstrap to 150 candles per market/interval while preserving the 500-candle catch-up request cap; repair export keyset cursors to preserve PostgreSQL microseconds, verify full-source counts, and limit default candle windows to trades and linked AI decisions (format v4).
- Add Phase 8.16 column-scoped SELECT grants for audit idempotency keys and fail paper-runtime preflight when any required conflict-key privilege is missing.
- Add OneSignal Web Push subscription controls to Settings and send best-effort alerts after committed paper BUY/SELL trades without adding a Vercel function or database migration.
- Send a best-effort OneSignal alert when persisted backend status enters `ERROR`, deduplicated until recovery and including safe stage/code details.
- Show Infrastructure as an expandable strip matching the live backend signal instead of a nested dashboard card.
- Add a Raspberry Pi health summary with a colored status indicator at the top of the dashboard using the existing monitoring route.
- Show the Raspberry Pi host's last boot time at the far right of the dashboard health summary.
- Replace the vague dashboard Bot Run timestamp with AI-analysis and paper-trading stage statuses and cycle times; remove on-demand Analytics and Market scan placeholders.
- Remove the inactive Shadow Exit monitoring panel and its dashboard rendering; historical shadow records remain available to full-history exports.
- Show the Raspberry Pi model as the first infrastructure metric on the dashboard and Exports page using the existing monitoring route.
- Expand the guarded Raspberry Pi paper reset to clear market data, candles, paper execution audit, analytics, scanner events, and strategy history in one transaction; preserve profiles, watched markets, strategy definitions, agent status, and emergency state, and initialize the system portfolio at €2,000.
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
- Fix Raspberry Pi shadow-exit evaluations being skipped because the evaluator shared the scheduler's PostgreSQL advisory-lock key; existing installations must apply Phase 8.12.
# Unreleased

- Exclude in-progress or misaligned candle intervals from ingestion and AI indicators, with explicit stale/missing/incomplete data-quality reporting and regressions around UTC daily candle closure.
- Order equal-timestamp portfolio snapshots with an insertion sequence in analytics and exports. The additive Pi migration is a proposal only and has not been applied.
- Clarify that the current Pi paper BUY confidence gate remains 70; the historical SQL executor's 67 experiment is not the active Pi setting.
- Add one active PAPER-only position exit: a fee/slippage-adjusted +€3 net floor ratcheted by 1.5 × fresh closed 5-minute ATR, with persisted high-water/stop state and auditable automatic SELLs. The shadow candidate grid is no longer evaluated during paper-trading cycles.
- Add the local Phase 8.14 position-exit schema migration proposal; no migration, database reset, deployment, or live verification was performed.
