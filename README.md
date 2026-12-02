# CryptoPulse AI Agent

CryptoPulse is a paper-trading platform whose autonomous backend runs on a Raspberry Pi. The dashboard remains a static HTML/CSS/JavaScript site hosted by Vercel.

## Current architecture

```text
Browser
  -> Vercel static dashboard and same-origin auth/data bridge
  -> configured HTTPS API hostname
  -> Cloudflare Tunnel
  -> Raspberry Pi runtime
  -> existing PostgreSQL database
```

The bridge preserves the single-admin session cookie and forwards only allowlisted `/api/v1/` requests. Three Vercel functions remain active: login/session proxy, protected-page delivery, and Pi API proxy. No market ingestion, AI, trading, or scheduling runs on Vercel.

Supabase is no longer used by this project. The complete backend—including the API, database access, ingestion, AI, paper trading, scheduling, and monitoring—runs on the Raspberry Pi. Vercel serves the static dashboard and its small authentication/data bridge only.

The operator reports that the Pi runtime, PostgreSQL, ingestion, AI analysis, scheduler, paper trading, Cloudflare Tunnel, dashboard, and authentication are operational. A read-only query through the operator's `CRYPTOPULSE_PG_URL` tunnel confirmed the first v3 runtime cycle: three XSMOM buys executed and a fourth XSMOM buy was blocked at the three-position strategy cap. The executor chose alphabetically before momentum rank, so the rank-2 XPL-EUR signal was skipped while rank-4 ALGO-EUR was opened; the operator reports the subsequent rank-order correction deployed, but its production effect has not been independently measured. Paper trading is simulated only; `ENABLE_LIVE_TRADING=false` is mandatory, but its current production value has not been confirmed.

### V2.1 and v3 in plain language

V2.1 was essentially one daily-EMA strategy: it looked for a broad upward trend, then also required positive daily momentum, hourly-volume confirmation, confidence of at least 70, and timeframe alignment before the paper executor could open a position. Those extra gates often kept signals from becoming trades.

The v3.1 paper experiment uses three faster signal streams: a 1-hour EMA(12/26) cross with volume and daily-trend confirmation, a 1-hour Donchian-55 breakout gated by BTC/ETH daily regimes, and daily cross-sectional momentum over 3 and 7 days, rebalanced daily. They still share the same simulated cash and position limits. The operator reports that v3.1 is now deployed on the Pi and Phase 8.20 has been applied. The change is intended to increase opportunities after the operator-reported low V2.1 trade activity, not guarantee a trade count or profitability.

## Runtime and dashboard

- The [Raspberry Pi package](raspberry-pi/) owns the API, PostgreSQL repositories, market ingestion, deterministic AI, risk-managed paper trading, scheduler, and operational monitoring.
- The dashboard lists the three v3.1 paper strategies and their signal intervals, distinguishes BUY signals from executed entries, and links to the per-version Analytics funnel. Open-position cards explain v3.1 strategy rules and candle-data exclusions while retaining legacy v3.0 explanations for older positions. The existing display is still the latest signal for the market, not necessarily the position-entry signal. These clarity updates are local and await operator-managed rollout.
- Paper trading fetches the latest stored AI decision per enabled watched market through the existing `(symbol, created_at DESC, id DESC)` index rather than scanning and sorting the full decision history. This local query optimization requires no migration; Pi rollout is operator-managed.
- Market Scanner reads only the latest 35 daily and 12 hourly candles per enabled market, and ingestion checkpoints use one latest-row lookup per market. Both use the existing `(symbol, interval, timestamp)` candle index; focused local regressions and measured pre-rollout query comparisons are documented in the [candle query optimization report](docs/reports/CANDLE_QUERY_OPTIMIZATION_REPORT.md). No schema migration is required; Pi rollout remains operator-managed.
- The [Pi reset procedure](raspberry-pi/docs/paper-trading-reset.md) can clear paper, market-data, candle, scanner, analytics, and strategy-history data while preserving profiles, watched markets, strategy definitions, agent status, and emergency state; it resets the single system portfolio to €2,000 and is never run automatically. The procedure requires the documented stop/backup/migration/validation sequence.
- Candle ingestion stores aligned, closed intervals only. The v3.1 signal engine uses fresh 1h/1d candles; exit monitoring separately reads 1m/4h candles. The operator reports applying the additive [Phase 8.18 migration](raspberry-pi/migrations/phase-8.18-shared-portfolio-strategy-experiment.sql), resetting the system portfolio to €2,000, pulling the v3 code, and starting the runtime. The pre-reset backup was verified. The reset deleted prior trade/decision/candle history, so v3 forward-paper results start from this new baseline.
- The v3.1 engine emits three versioned signal streams into one shared paper portfolio: 1h EMA(12/26), 1h Donchian-55 with BTC/ETH daily-EMA regime, and daily 3d/7d cross-sectional momentum with a one-day rebalance interval. It filters stablecoins, stale/missing history, and markets whose median 20-day daily turnover is below €100,000. Shared execution is ordered EMA → Donchian → XSMOM, with nine positions total, three per strategy family (including any still-open v3.0 positions), one position per market, and a one-hour cooldown. V2.1 confidence/alignment entry gates are removed; sizing, drawdown and emergency controls remain. The operator reports the v3.1 runtime and Phase 8.20 migration deployed on the Pi; the exact running build has not been independently fingerprinted. In the operator-shared metrics query, all three v3.1 versions still had zero closed positions, so no v3.1 trade-frequency or performance conclusion is available.
- v3.1 strategy inputs are the enabled `AI_Crypto_Bot_Watched_Markets`, fresh `AI_Crypto_Bot_Market_Data` snapshots, and closed 1h/1d `AI_Crypto_Bot_Candles`. Decisions are stored in `AI_Crypto_Bot_AI_Decisions`; paper execution uses the shared `AI_Crypto_Bot_Portfolios` and `AI_Crypto_Bot_Positions`, stores trades in `AI_Crypto_Bot_Trades`, and records evaluated outcomes in `AI_Crypto_Bot_Paper_Execution_Audit`. Exit monitoring separately reads 1m and 4h candles. The active strategy definitions are in code, not loaded from `AI_Crypto_Bot_Strategies`; details are in the [strategy changelog](docs/STRATEGY_CHANGELOG.md).
- Initial operator-shared output: the 1d ingestion pass was partial (99/101 markets refreshed, 14,685 candles persisted; IQ-EUR and IKA-EUR lacked market data, with an HTTP 400 reported for IKA-EUR). The first cycle generated four XSMOM BUY decisions, of which three executed and one was skipped by the strategy-position cap. Database-linked audit rows and trade strategy labels agree. This confirms execution, not profitability; see the [first-cycle report](docs/reports/new_strategy_2026-12-02.md).
- Each new AI decision, position, and trade carries its strategy version. All positions retain a 5% modeled net-loss stop; EMA/Donchian and XSMOM exit trails continue to use closed 4h ATR, with XSMOM profit protection after +0.5% estimated net. The operator reports the Phase 8.19 runtime and migration deployed; a read-only production schema check confirms the partial-SELL reason constraint, BUY-per-position index, and multi-SELL metrics view. No `PARTIAL_PROFIT_TAKE` trade had yet been recorded at that check. All three strategies sell half once estimated net profit reaches 1.0%; the remainder keeps its stop/trail. Legacy v3.0 positions remain under automatic stop/trail/partial exits, but their old strategy-signal exits are not generated after v3.1 replaces their decision streams. Exit checks use valid stored 1m candles in the existing five-minute runtime cycle; gaps can still breach modeled targets.
- The [strategy search report](docs/reports/strategy_search_2026-12-02.md) found no candidate with convincing out-of-sample evidence; these v3 signals are explicitly forward-paper experiments, not a profitability claim. The first review is after four weeks and at least 30 closed positions per strategy. Below 30 means “too little frequency”; it is not success or failure. The v3.1 changes have not yet demonstrated that they meet this target. See the [new strategy implementation report](docs/reports/new_strategy_2026-12-02.md).
- Existing shadow-exit records remain available for historical export, but the paper-trading cycle does not evaluate the experimental rule grid and the dashboard no longer shows its monitoring panel.
- The dashboard uses a single administrator account configured on the Pi. Passwords are checked against a bcrypt hash, and the browser receives only the secure session cookie.
- The dashboard activity strip shows the latest runtime-cycle status and scheduled cycle time for AI analysis and paper trading, alongside market-data and actual paper-trade timestamps. Individual stage start/end times are not recorded; on-demand analytics and market scans are not presented as scheduled activity.
- Dashboard **Near Buy** lists enabled markets whose latest decision (at most 10 minutes old) is BUY or a directionally aligned HOLD with Market Strength from 15 to below the BUY signal threshold of 20. Markets with an existing open position are omitted. It is a signal watchlist, not a promise that paper-trade execution will pass confidence, cooldown, portfolio, or emergency risk controls. See the [Near Buy report](docs/reports/NEAR_BUY_DASHBOARD_REPORT.md).
- Analytics now includes a per-strategy-version signal-to-trade funnel: recorded BUY decisions, audited attempts, executed entries, global/per-strategy position-limit and occupied-market blocks, other skips, duplicates, current open positions, and distinct positions closed in the selected period. These counters use their documented event timestamps; global skips before per-decision evaluation are not captured. The change reuses the existing Pi analytics route and database tables, with no new Vercel function or migration; the local update has not yet been rolled out.
- The dashboard's expandable Infrastructure strip sits below the live backend signal, matching its styling without adding another nested card, and shows the device model, service/database status, and host resource metrics.
- A compact Raspberry Pi health indicator appears at the top of the dashboard and uses the existing monitoring read to show green only when services and available host metrics are healthy; the host boot time is aligned at the far right.
- The Settings page can subscribe the installed dashboard to OneSignal Web Push. The Pi sends best-effort alerts after committed paper BUY/SELL trades, including automatic ATR exits, and when persisted agent status enters `ERROR`; no new Vercel function or database migration is added. See [OneSignal setup](docs/ONESIGNAL.md).
- Dashboard sessions persist in the Pi's systemd-managed state directory, so runtime restarts and Vercel-only deployments do not require a new login before the session expires.
- The Exports page provides complete historical AI-analysis export through bounded Pi API pages into split JSONL files and an as-of manifest, without uploading data to an AI service. Format v4 includes per-evaluation directional paper-execution outcomes (BUY/SELL), with trade IDs where available, and keeps all AI decisions in the decisions JSONL. To reduce export size, candle windows are selected around trades and their linked AI decisions, not every non-executed decision; source counts and anchor/candle/link invariants are checked before the manifest can report completion. The export uses full-precision keyset cursors to avoid skipping rows at PostgreSQL microsecond timestamp boundaries. Phase 8.15 creates the audit table; Phase 8.16 grants the paper writer SELECT only on the idempotency-key columns required by `ON CONFLICT`. The operator reports applying Phase 8.15 and the missing column grant to the Pi, followed by a successful paper-trading cycle. Apply Phase 8.16 on the Pi before deploying code that validates this grant.
- Monitoring reads the Pi runtime API, including the Raspberry Pi model, scheduler, process, host, and database metrics. The dashboard and Exports page show the Pi model first in their infrastructure metrics. The former archive server is retired and is no longer used.
- `PostgreSQL/migrations/` and `config/markets.js` remain as historical schema/seed provenance and inputs to local PGlite validation. They do not configure a live Supabase runtime.

See [deployment](docs/DEPLOYMENT.md), [database access and design](docs/DATABASE.md), [API contracts](docs/API.md), [architecture](docs/ARCHITECTURE.md), [scheduling](docs/SCHEDULING.md), and the [Phase 10 cleanup report](docs/post-migration-cleanup-report.md).

## Local validation

```powershell
npm.cmd test
npm.cmd run build
npm.cmd test --prefix raspberry-pi
```

The tests are local checks only. They do not constitute a Pi deployment, production database validation, or Vercel deployment.

## Historical phase documentation

Earlier platform-phase descriptions and reports preserve the pre-migration Supabase/Vercel implementation history. They are not instructions for the current production runtime. The current migration state and retained historical materials are summarized in the [roadmap](ROADMAP.md) and [cleanup report](docs/post-migration-cleanup-report.md).

Historical reports remain as point-in-time evidence. Their references to retired source files are descriptive history, not current implementation links; use the current code and operational documentation for present behavior.
