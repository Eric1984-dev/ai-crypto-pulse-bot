# Architecture

## Current production architecture

The operator reports the following production flow is operational:

```text
Browser
  -> Vercel static dashboard and same-origin auth/data bridge
  -> configured HTTPS API hostname
  -> Cloudflare Tunnel
  -> Raspberry Pi runtime
  -> existing PostgreSQL database
```

Supabase is no longer used by this project. The complete backend runs on the Raspberry Pi: API, PostgreSQL access, ingestion, AI, paper trading, scheduling, and monitoring. Vercel hosts the static dashboard and retains only three functions: auth/session proxy, protected-page delivery, and allowlisted Pi API proxy. The Pi API remains loopback-bound behind Cloudflare Tunnel; the dashboard is read-only.

The former standalone archive server is retired and is no longer used. The dashboard monitoring card reads the Pi runtime's `/api/v1/monitoring` route.

The operator's live-state report is not an independent production check. See [deployment](./DEPLOYMENT.md), [API contracts](./API.md), the [Phase 9 authentication report](../raspberry-pi/docs/phase-9-dashboard-authentication.md), and the [Phase 10 cleanup report](./post-migration-cleanup-report.md).

### V3.1 shared-portfolio paper strategies

The code-defined v3.1 streams are `3.1.0-ema-1h` (1h EMA(12/26), volume, and
daily EMA50), `3.1.0-donchian-1h` (1h Donchian-55 with BTC/ETH daily EMA50),
`3.1.1-xsmom-daily` (positive 3d/7d momentum, top-five entries, top-eight
holds, and a 40% maximum 3-day return for new entries), and the
`3.1.0-meanrev-15m` extension (Wilder RSI(14) below 30
and 15m volume above its previous 20-candle average). The first three retain
their shared stablecoin, median-20-day-turnover, and fresh 1h/1d-history
filters. Mean reversion instead uses every enabled watched market that has
fresh 24h turnover above €500,000, a midpoint-relative bid/ask spread below
0.15%, and sufficient fresh contiguous 15m candles; it has no stablecoin or
50-day trend filter.

The prior `3.1.0-xsmom-daily` version remains recognized for existing
positions. The operator reports the `3.1.1` entry-filter code is on the Pi;
shared PostgreSQL output verified the Phase 8.24 exit-reason constraint and
Phase 8.25 metrics row. The service's active state and forward results have
not been independently verified. Its small retrospective sample is described
in the [loss-review report](reports/STRATEGY_LOSS_REVIEW_2026-12-09.md).

The local executor priority is mean reversion, EMA, Donchian, then XSMOM. All
strategies share one portfolio and the existing global risk/emergency controls.
Since 2026-12-13 mean reversion makes no new entries and its reserve is `0`; the following describes the retired design. Mean reversion has two reserved slots and a €900 notional allocation, capped at
€450 per position; the other strategies together have seven slots and €1,100
of notional headroom. There are still at most nine positions and one open
position per market. Mean-reversion entries use their own 30-minute
per-market cooldown; the other strategies retain their existing one-hour
cooldown. A regular-strategy position already open in a market still prevents
a mean-reversion entry.

The operator reports the mean-reversion code is also present on the Pi.
Mean-reversion positions use the existing 1m exit monitor with a 0.6% hard
price stop and a trailing stop that arms at +0.7% from the simulated entry fill
and ratchets 0.25% below the high-water price. They do not use the generic
50% partial take-profit or 4h ATR exit. The entry fee assumption is 0.15%
maker; automatic exits retain the existing 0.25% taker fee and 0.10% adverse
slippage per side. Paper fills are immediate simulations, not resting limit
orders. The operator-shared Phase 8.24 verification output contains both new
exit reasons. The one-time historical signal/exit screen was negative and is
explicitly not a robust backtest; see the
[mean-reversion report](reports/REPORT_3.1.0_MEANREV.md). The runtime's active
state and prospective results remain unverified.

Strategy definitions are code-based, not loaded from
`AI_Crypto_Bot_Strategies`. All strategies use
`AI_Crypto_Bot_Watched_Markets` as their market universe. EMA/Donchian/XSMOM
read fresh snapshots and 1h/1d candles, while mean reversion reads 15m candles
plus the snapshot's volume/bid/ask. Positions and portfolio state come from
`AI_Crypto_Bot_Portfolios` and `AI_Crypto_Bot_Positions`; trades and decisions
retain their strategy version. The 1m monitor reads shared stored candles;
only EMA/Donchian/XSMOM use 4h ATR exit data.

The local Phase 8.21 implementation captures a unique `analysis_run_id`, the
enabled-market universe, strategy versions, and a SHA-256 fingerprint of the
strategy/execution source set for every completed or failed analysis run.
Decision rows retain their decision-time market price, snapshot timestamp, and
bid/ask when available; the separate run-to-decision table preserves repeated
run links without changing deterministic decision IDs. The paper executor
records the market snapshot with each evaluated BUY/SELL attempt, including
skips, and stores each automatic exit evaluation with its assessment and
outcome. Candle ingestion persists explicit missing ranges and retries them;
unknown causes remain null, and no synthetic candles are created. These
records improve retrospective attribution but do not recover exchange ticks
or the intra-candle order of price movements. The additive migration and
runtime are not yet reported as applied/deployed on the Pi.

The existing Analytics API/page now combines versioned BUY decisions,
reason-coded execution attempts, executed entries, current open positions, and
distinct positions closed in the selected period into a strategy funnel. It
distinguishes global/per-strategy position caps from one-position-per-market
blocks.
uses the existing decision, audit, position, and trade tables; no endpoint or
migration is added. Decision, audit, and close counts use their respective
event timestamps, while open positions are a current snapshot. Global skips
before per-decision evaluation remain outside the audit data. The local update
has not yet been rolled out.

EMA and Donchian exits use a 2.5 × closed 4h ATR trail; all positions retain a
modeled 5% net-loss stop. XSMOM adds a +0.25% minimum modeled net-profit
floor/1.5 × 4h ATR trail after estimated net profit reaches 0.5% of entry cost.
Persisted high-water and stop
values allow existing XSMOM positions to use the rule after runtime rollout.
Closed 1m candle lows are evaluated during the existing five-minute cycle,
not continuously. A separate one-minute exit-only monitor also evaluates
positions; the scheduler defers and coalesces checks that overlap a full cycle.
The simulated stop is not a real exchange order or fill guarantee. The public-data strategy screen did not show a robust edge; v3 is a
prospectively evaluated paper experiment only. The verified trades establish
runtime execution, not profitability. See the
[implementation report](reports/new_strategy_2026-12-02.md).

> **Historical material:** Sections below retain the pre-migration Supabase/Vercel design and phase history. Supabase is not part of the current project. These sections are not current deployment instructions or descriptions of the active runtime.

## Historical Supabase/Vercel implementation: Phase 11 (superseded)

The project is a static HTML/CSS/JavaScript application hosted on Vercel. Phase 02 implements Supabase Authentication with server-side Vercel functions for configuration, session-cookie validation, and protected page delivery. Phase 03 adds the Supabase PostgreSQL schema, migrations, seed data, and RLS policies. Phase 07 adds a server-side deterministic analysis engine using the existing Phase 06 market data.

Implemented components:

- Static pages
- Shared stylesheets
- Shared JavaScript
- Project validation tooling
- Environment template
- Supabase Registration, Login, Logout, and password recovery
- Persistent Supabase client sessions
- HttpOnly session cookie for Vercel protected-page rewrites
- Authentication tests
- Timestamped Supabase migrations for all 16 prefixed application tables
- Foreign keys, validation constraints, and query indexes
- Auth profile provisioning and email synchronization
- RLS policies and role grants for user-owned, global, and server-managed data
- Central default market configuration and initial database seeds
- Embedded PostgreSQL migration and RLS integration tests
- Authenticated read-only dashboard API that forwards the caller's JWT to Supabase so RLS remains authoritative
- Database-backed dashboard summaries, recent activity, and snapshot chart with safe empty/error states
- Visibility-aware dashboard polling every 30 seconds, with a foreground refresh and duplicate-load protection
- Responsive SVG Agent Status circuit visualization driven by the live database status, with reduced-motion support and no WebGL dependency
- Authenticated public-market API using Bitvavo's market catalog, 24-hour tickers, and supported OHLCV candles
- Read-only Market Scanner rankings for active watched markets, using fresh snapshots, stored daily/hourly candles, and latest stored AI decisions
- 24h/7d/30d gainers, losers, estimated EUR volume, momentum, and AI opportunities; bounded ranking results and range-paginated PostgREST reads
- Responsive dedicated scanner page using the existing authenticated `/api/market-summary` endpoint; the dashboard keeps tracked-market details without duplicating scanner rankings
- Non-destructive watched-market validation/synchronization and 60-second in-memory provider caching
- Server-side ticker/candle persistence and scanner-event error logging using the existing RLS-protected tables
- Separate scheduler-protected market-snapshot and bounded candle-refresh endpoints, plus AI analysis; candle work handles one interval and at most five markets per invocation, with external schedulers supported without a Vercel Cron route
- Deterministic EMA, RSI, MACD, momentum, volume, and volatility analysis with confidence-scored decisions persisted to existing decision history
- Bounded AI candle RPC reads batch up to four enabled markets per interval and return at most 150 latest rows per market, avoiding REST overfetch
- Safe WAIT/HOLD outcomes for missing, stale, partial, or invalid analysis data; no writes to portfolio, position, or trade tables
- Scheduler-protected Phase 08 paper-trading endpoint backed by service-role-only PostgreSQL functions
- Stored-decision trade audit links, deterministic idempotency, transaction/advisory locks, and real portfolio snapshots
- €10,000 simulated portfolio provisioning for existing/new profiles without existing portfolios
- Database-enforced position sizing, confidence, cooldown, funds, drawdown, and emergency-stop controls
- Dashboard realized/unrealized P&L summaries and an authenticated portfolio view sourced from persisted rows
- Shared Supabase Realtime manager using the existing authenticated anon-key client, with one deduplicated channel per page surface and only that surface's required tables
- Debounced Realtime events trigger the existing authenticated dashboard, portfolio, scanner, and trade-history APIs; event payloads are ignored
- Supabase reconnect status, browser online/offline and visibility handling, user-visible connection state, and subscription/timer/listener cleanup; existing polling remains the recovery fallback
- Versioned publication migration and automated coverage for change bursts, reconnects, offline recovery, multiple tabs, hidden pages, and cleanup

The presentation layer never receives a service-role key. The public anon key and URL are read from server environment variables and provided to the browser for Supabase Auth. Protected HTML is returned only after the Vercel function validates the session with Supabase Auth.

The following capabilities are not implemented:

- Backtesting
- Strategy Optimization
- Live Trading

Current platform status:

PAPER ACTIVE

Phases 01–10 are complete. Phase 11 implementation and local validation are complete; production migration and live Realtime smoke validation remain pending. Phase 12 has not started. The scanner only ranks stored data; it neither generates AI decisions nor executes trades. The AI Engine remains analysis-only; the separate paper executor applies the Risk Manager to stored decisions.

## Realtime Update Flow

After Auth initializes, the page shares the existing Supabase JS client with the Realtime manager. Dashboard, portfolio, history, and scanner surfaces each subscribe only to their data dependencies; portfolio and history refresh on market-price changes, and scanner candle events are filtered to `1h` and `1d`. The manager ignores row payloads and debounces event bursts for 250 ms before refreshing through the existing authenticated APIs. Data invalidations are also broadcast to other open tabs, and Dashboard, Portfolio, and Trade History align their 30-second fallback polling to the same wall-clock boundaries. Realtime errors and offline periods do not disable visible-tab polling. The client library reconnects the channel; the browser's online and visibility events trigger a catch-up refresh. Each tab owns an independent client/channel, and page disposal removes listeners, pending timers, and the channel. The refresh changes only when existing data is fetched; P&L calculations and API/database structure are unchanged.

---

# Design Principles

CryptoPulse follows:

- Modular Architecture
- Separation of Concerns
- Security First
- Paper Trading First
- Future Live Trading Support
- Test Driven Validation
- Reproducible Calculations
- Database Migration Discipline

---

# System Overview

CryptoPulse is designed as an autonomous multi-layer trading platform.

Primary flow:

Market Data
↓
Market Scanner
↓
AI Engine
↓
Risk Manager
↓
Paper Trading Engine
↓
Portfolio Update
↓
Performance Analysis
↓
Strategy Evaluation

---

# System Layers

## Presentation Layer

Pages:

- index.html
- dashboard.html
- portfolio.html
- scanner.html
- history.html
- settings.html

Responsibilities:

- User Interface
- Visualizations
- Agent Status circuit visualization
- Portfolio Display
- Market Display
- User Settings
- Authentication Interface

The Presentation Layer may never directly access the database.

All data access must occur through approved application services and APIs.

---

## Agent Layer

Responsibilities:

- Market Analysis
- Signal Generation
- Strategy Evaluation
- Strategy Comparison
- Strategy Optimization
- AI Decision Tracking

Modules:

- AI Engine
- Market Scanner
- Strategy Manager
- Performance Analyzer

Outputs:

- BUY
- SELL
- HOLD
- WAIT

The Agent Layer may not bypass the Risk Layer.

---

## Risk Layer

Responsibilities:

- Position Limits
- Portfolio Limits
- Drawdown Controls
- Cooldown Controls
- Confidence Validation
- Emergency Controls

Modules:

- Risk Manager

Risk Manager is the final authority before trade execution.

The AI Engine may never bypass this layer.

---

## Execution Layer

Responsibilities:

- Paper Buy
- Paper Sell
- Position Management
- Portfolio Updates
- Trade Logging

Modules:

- Paper Trading Engine

Current project stage:

PAPER ACTIVE

Future live trading support must remain disabled.

---

## Data Layer

Database:

Supabase PostgreSQL

Responsibilities:

- Authentication Storage
- User Profile Storage
- Portfolio Storage
- Trade Storage
- Strategy Storage
- Market Data Storage
- Historical Data Storage
- Logging

Key Tables:

- AI_Crypto_Bot_Profiles
- AI_Crypto_Bot_Portfolios
- AI_Crypto_Bot_Positions
- AI_Crypto_Bot_Trades
- AI_Crypto_Bot_AI_Decisions
- AI_Crypto_Bot_Status
- AI_Crypto_Bot_Watched_Markets
- AI_Crypto_Bot_Market_Data
- AI_Crypto_Bot_Candles
- AI_Crypto_Bot_Strategies
- AI_Crypto_Bot_Strategy_Changes
- AI_Crypto_Bot_Strategy_Performance
- AI_Crypto_Bot_Backtests
- AI_Crypto_Bot_Portfolio_Snapshots
- AI_Crypto_Bot_Scanner_Events
- AI_Crypto_Bot_Emergency_State

All tables must use the:

AI_Crypto_Bot_

prefix.

The historical schema is represented by timestamped files in `PostgreSQL/migrations/`. All application tables enable RLS. Authenticated users have read-only access filtered by ownership where applicable; server-side services perform writes. Supabase `service_role` credentials must remain server-only.

---

# Market Universe Management

Default Market Source:

config/markets.js

Purpose:

- Initial deployment
- Initial seeding
- Fallback defaults

Runtime Source Of Truth:

AI_Crypto_Bot_Watched_Markets

The following components must use:

AI_Crypto_Bot_Watched_Markets

- Market Scanner
- AI Engine
- Paper Trading Engine
- Dashboard Metrics
- Strategy Evaluation
- Backtesting

Markets may be:

- Enabled
- Disabled
- Prioritized

without modifying application code.

---

# Phase 06 Market Data Flow

Scheduled candle work batch-reads latest timestamps for each supported interval, skips pairs without a completed new candle, then fetches only the range from the latest stored candle. One overlapping candle is upserted to finalize mutable values; a pair with no history receives a bounded 500-candle bootstrap. Refresh-duration and records-processed metrics are returned by the endpoint and written to function logs.

External scheduler / Vercel Cron where available / authenticated market request
↓
Market Data Service
↓
Public Bitvavo markets, tickers, or candles
↓
Validation and 60-second cache
↓
Existing watched-market, market-data, candle, and scanner-event tables
↓
Authenticated dashboard summary / market response

The service validates markets before adding missing watched-market rows and never overwrites existing user-configured enabled/priority values. Caller JWTs are used for authenticated reads; scheduled refresh and persistence use the server-only Supabase service role. Bitvavo access is public only. Signal generation, scanner decisions, AI, and trading are not part of this phase.

Historical market data is shared across:

- AI Analysis
- Backtesting
- Strategy Evaluation
- Portfolio Valuation

---

# Phase 07 AI Decision Flow

An additive database-side analysis path is also available on the same `/api/ai-analysis` route. `AI_ANALYSIS_MODE` defaults to `javascript`; only the explicit value `database` calls `AI_Crypto_Bot_Run_Database_AI_Analysis`. The database function reads the same watched-market source, snapshots, and bounded histories, stores decisions in the existing table, and returns counts rather than candle/indicator payloads. The user reported applying the initial migration, enabling database mode, and executing `20261109120000_ai_analysis_interval_batching.sql` in production. The batching migration is covered by PGlite decision-parity and 102-market tests; a successful hosted analysis run after applying it remains unverified. See the [timeout fix report](./reports/AI_ANALYSIS_DATABASE_TIMEOUT_FIX_REPORT.md).

Watched Markets
↓
Stored Market Snapshots and Candles
↓
V2 Indicators, Daily-EMA-Led Market Strength, and Confidence Model
↓
AI_Crypto_Bot_AI_Decisions
↓
Existing Dashboard Open Position AI Status

The scheduler-protected engine's compact implementation calls the additive service-role-only `AI_Crypto_Bot_Get_Latest_AI_Candles_Compact` RPC for up to four enabled markets in each of the six supported intervals. SQL validates uppercase EUR symbols against enabled watched-market rows and applies an independent 150-row limit using the existing `(symbol, interval, timestamp)` index. It returns one row per requested symbol, with compact `[timestamp, open, high, low, close, volume]` arrays ordered newest first; empty histories remain explicit empty groups. The caller checks exact `Content-Range`, group order, symbols, and tuple shapes, failing closed on incomplete or malformed data. V2 Market Strength combines 75% of the normalized 1d EMA score with 10% direction-aware 1h/1d EMA alignment, 10% direction-aware 1h volume confirmation, and 5% 1d RSI. Alignment is a scoring input, not a hard condition for generating an AI BUY: mismatched or sideways trends set alignment to zero and incur a 20-point deduction to Market Strength and confidence. The AI decision gate requires valid directional inputs, absolute Market Strength >= 20, and confidence >= 65; the score sign selects BUY versus SELL. Confidence is a model-strength measure, not a direction label or calibrated probability, so high-confidence SELL decisions are possible. The AI confidence formula uses absolute daily trend strength, alignment, volume and RSI confirmations, plus the capped average volatility penalty; coverage and depth bonuses are removed for actionable inputs, while the bounded low-data fallback retains them. MACD and momentum do not affect Market Strength or confidence; 24-hour market context is not scored. V2.1.0 applies the paper-only BUY filters after scoring: 1d momentum > 0 and hourly volume score `clamp(hourlyVolumeRatio - 0.5, 0, 1)` >= 0.25. Failed candidate BUYs become HOLD and retain `LOW_DAILY_MOMENTUM` and/or `LOW_VOLUME_SCORE` in the persisted reason. A fresh, valid 1h volume ratio and 1d EMA/RSI are required for an actionable score. The existing two-interval analysis minimum, four-fresh-interval directional gate, 65 AI confidence floor, and interval-specific freshness checks remain. The original flat-row RPC remains available for compatibility; keep `max_rows >= 600` until no legacy caller uses it. The compact RPC needs `max_rows >= 4`. The intended hosted project identity and setting remain unverified.

Every AI decision must be recorded in:

AI_Crypto_Bot_AI_Decisions

Stored data:

- Market
- Timestamp
- Indicators
- Confidence
- Strategy
- Reason
- Decision

The Dashboard shows the latest stored market decision for each open position, its strategy name/version, strategy-specific context and rationale, current unrealized EUR P&L with percentage return, and the decision timestamp. It distinguishes missing aggregate Market Strength from unavailable market data. The displayed signal is the latest for that market, not necessarily the signal that opened the position. Paper BUY/SELL execution remains a separate risk-checked process; HOLD and WAIT do not trade. Raw confidence and Market Strength are not shown in these cards, and the global AI Decisions KPI remains separate. The AI Engine never writes portfolio, position, or trade records; the paper executor consumes stored decisions separately.

---

# Phase 08 Paper Trading Flow

Stored AI Decisions + Stored Market Snapshots
↓
Scheduler-authenticated `/api/paper-trading`
↓
Database advisory lock and per-portfolio row lock
↓
Freshness, timeframe alignment, confidence, position, cooldown, balance, drawdown, and emergency checks
↓
Simulated BUY, AI SELL, 5% net-loss-stop SELL, or position-aware ATR-trailing SELL
↓
Position, trade, portfolio balance/value, and snapshot writes in one transaction

**Historical V2.1 baseline:** The AI engine's BUY label did not require daily/hourly EMA alignment; alignment affected its score and confidence. Opening a paper long position had a separate executor gate: the stored BUY needed explicit daily/hourly alignment, confidence >= 70, and freshness, position, cooldown, balance, drawdown, and emergency checks. V2.1.0 momentum and volume filters applied earlier during AI BUY selection. SELL remained available to close existing positions regardless of alignment or BUY filters. HOLD and WAIT did not trade. Its PAPER position policy used a modeled maximum net-loss trigger at 5% of the fee/slippage-inclusive entry cost basis and a +€3 net-floor ATR trail; this legacy policy was replaced by the active v3 exit policy below. The executor does not contact Bitvavo or any exchange and cannot place a real order.

Each V2.1 user profile without a portfolio was provisioned with a €10,000 simulated balance and an initial stored snapshot. Buy notional was capped at 10% of current portfolio value, with no more than nine open positions and a 15-minute per-market entry cooldown. New entries stopped at 5% daily drawdown or 15% peak drawdown; 20% peak drawdown appended `EMERGENCY_STOP` and set Agent Status to `STOPPED`. Fresh SELL decisions could close positions during a pause to reduce exposure.

## Active Position Exit Policy

The Raspberry Pi paper executor persists a high-water price and a monotonic stop price per position. Every position retains a 5% modeled net-loss threshold. EMA and Donchian trails use 2.5 × ATR from 15 consecutive, closed 4h candles. XSMOM arms after estimated net profit reaches 0.5% of entry cost, raises its stop to lock at least 0.25% modeled net profit, and then trails the high-water price by 1.5 × closed 4h ATR. In addition, each v3 position sells 50% once when estimated net profit reaches 1.0%; its remainder keeps the existing strategy exits and stops. Fees and slippage are included in the modeled target, but a gap can still cause lower proceeds. The operator reports the Phase 8.19 runtime and migration deployed; a read-only production catalog check confirms its execution-reason constraint, indexes, and closed-position metric aggregation. No partial-profit event has yet been observed in production. The runtime checks valid closed 1m candles across missing-minute gaps; a delayed partial-profit trigger uses a fresh mark only if it remains above the target, otherwise it advances the checked candle cursor and waits for a new trigger. A stale mark defers an old trigger without advancing the cursor. The separate one-minute exit-only monitor also evaluates open positions; the scheduler defers and coalesces checks that overlap a full runtime cycle. Checks are not continuous, and the full runtime cycle remains five minutes.

The local `3.2.0-inventory-scalper` paper pilot uses the existing watched-market
universe, stored snapshots, 5m/1h candles, risk manager, executor, and 1m
exit-only monitor. It is long-only and opens one fixed-size position per
signal. Its dedicated exit branch uses the persisted net-target, hard-stop,
30-minute expiry, and 1h regime invalidation metadata; it bypasses generic
partial-profit, EMA/Donchian ATR-trailing, and XSMOM exit inheritance. The
originating strategy version remains on the position, each trade, execution
audit, Analytics outcome, recommendation evidence, and export. These are local
changes pending the operator-managed Phase 8.27 migration and runtime/static
deployment; no production activation is claimed.

## Shadow Exit Scenarios

Historical shadow scenarios remain readable in the dashboard, but the normal paper-trading cycle no longer evaluates the experimental rule grid alongside the active exit policy. These records are simulation-only and do not write decisions, trades, positions, portfolio values, balances, or snapshots.

The existing authenticated `/api/dashboard-data` route reads and serializes the scenarios for the dashboard. Actual P&L and portfolio metrics remain sourced from actual trades, positions, and snapshots; hypothetical outcomes are displayed in a distinct simulation-only section.

---

# Trading Flow

Market Data
↓
AI Engine
↓
Risk Manager
↓
Paper Trading Engine
↓
Portfolio Update
↓
Performance Tracking

The following costs must be included:

- Fees
- Slippage

Results must remain reproducible.

---

# Portfolio Management

Portfolio calculations must track:

- Available Balance
- Portfolio Value
- Open Positions
- Closed Positions
- Total PnL
- Daily PnL
- Fees
- Drawdown

Portfolio history must be retained.

Snapshots stored in:

AI_Crypto_Bot_Portfolio_Snapshots

---

# Strategy Architecture

Supported Strategy Types:

- Momentum
- Trend Following
- Breakout
- Mean Reversion

All strategies must be:

- Versioned
- Testable
- Comparable
- Auditable

Strategy Storage:

- AI_Crypto_Bot_Strategies
- AI_Crypto_Bot_Strategy_Changes
- AI_Crypto_Bot_Strategy_Performance
- AI_Crypto_Bot_Backtests

---

# Backtesting Architecture

Backtesting is introduced in future phases.

Requirements:

- Historical replay
- Strategy comparison
- Reproducible results
- Fee simulation
- Slippage simulation

Backtesting results must remain separate from paper trading results.

The platform must prevent:

- Lookahead Bias
- Data Leakage

---

# Agent Status Visualization

Data Source:

AI_Crypto_Bot_Status

Supported States:

- ACTIVE
- ANALYZING
- IDLE
- STOPPED
- ERROR

The circuit visualization must reflect actual backend state.

Opening a dashboard page must never activate circuit signals independently of the stored status.

The blue circuit-board artwork is rendered as a static image inside an inline SVG, bounded by 90vh. No added rectangular chip frame is drawn in any status. During `ANALYZING`, a clipped duplicate of the central brain-shaped artwork is brightened and saturated, aligned to the visual center of the brain; the surrounding board does not receive this highlight. Status-driven signals start at chip pins, move along trace-aligned routes in four directions, and fade near their route ends. Neuron halos are strongest during `ANALYZING` and use a separate red glow for `ERROR`. A luminance mask derived from the artwork keeps signals visible only on circuit traces. Activity is mapped from database status: moderate blue flow (ACTIVE), brighter, faster, and denser blue flow (ANALYZING), a few dim blue signals (IDLE), red warning signals (ERROR), and a static board for STOPPED or missing/invalid `UNKNOWN` status. `prefers-reduced-motion` also hides moving signals while preserving the static board and accessible status label. The dashboard cannot activate or control the agent; it only visualizes the current status.

The SVG is rendered once and switches activity groups when the existing 15-second status polling or realtime refresh updates its state. This avoids an animation-frame loop, GPU resource allocation, and WebGL or device-pixel-ratio requirements. The markup is cleared when the dashboard controller is disposed.

---

# Emergency State Model

Emergency state is separate from Agent Status.

Emergency State Storage:

AI_Crypto_Bot_Emergency_State

Supported Values:

- NORMAL
- PAUSED
- EMERGENCY_STOP

The circuit visualization must visually indicate emergency conditions.

Emergency controls may:

- Pause Trading
- Disable Strategies
- Disable Markets
- Trigger Emergency Stop

---

# Scheduling Architecture

Scheduled Jobs:

- Market Scanning
- AI Analysis
- Portfolio Updates
- Strategy Evaluation
- Strategy Optimization

Execution Platform:

- External scheduler such as cron-job.org
- Vercel Cron where the deployment plan supports the required schedule
- Scheduled Functions

Requirements:

- Idempotent
- Retry Safe
- Duplicate Safe

Duplicate executions may never create:

- Duplicate Trades
- Duplicate Strategy Changes
- Duplicate Optimizations

See:

docs/SCHEDULING.md

---

# Authentication Architecture

Phase 02 uses Supabase Authentication for registration, password login, logout, recovery email, and password updates. The Supabase JS client persists and refreshes the browser session. An authenticated access token is verified by `/api/auth-session` and stored only in a short-lived HttpOnly cookie for protected-page requests.

Protected Vercel rewrites validate that cookie with Supabase Auth before returning page HTML; invalid or missing sessions are redirected to login. The anon key is public by design. Phase 04's `/api/dashboard-data` endpoint reads the cookie, validates its access token with Supabase Auth, then makes read-only PostgREST requests using the anon key and the same user JWT. Supabase RLS remains authoritative for user-owned rows. The HttpOnly cookie itself is not a database authorization token.

Admin Actions live on a separate protected `admin.html` page. The existing `/api/admin-actions` endpoint verifies the authenticated user against the server-only `ADMIN_USER_IDS` allowlist; the Admin navigation link and page actions remain hidden until that authorization succeeds. The existing endpoint and server-side authorization are reused.

Phase 05's `/api/agent-status` endpoint independently verifies the same cookie and reads only `AI_Crypto_Bot_Status.status` with the user's JWT. The dashboard polls this endpoint every 15 seconds while visible; it pauses polling when hidden and renders no frontend-selected status. Missing or invalid status becomes `UNKNOWN`.

Database data access controls include:

- Row Level Security
- Per-table read policies and ownership checks
- Server-only writes for balances, trades, positions, agent state, and market data
- Explicit ownership validation in future privileged server APIs

The service-role key bypasses RLS and must never be exposed to the presentation layer. Dashboard data is fetched from the API only; browser code must not access Supabase tables directly.

---

# API Architecture

Application API endpoints are implemented through:

Vercel Functions

Examples:

- /api/dashboard-data
- /api/status
- /api/market
- /api/portfolio
- /api/trades
- /api/scan
- /api/analyze
- /api/paper-trading

`GET /api/dashboard-data` is an authenticated, read-only endpoint for the dashboard and portfolio view. It returns current agent and emergency states, RLS-filtered portfolio summaries and counts, recent records, up to 100 real portfolio snapshots, and separate shadow-exit scenario summaries. The portfolio chart renders only persisted snapshots; no synthetic history is generated. Portfolio totals are sums across the authenticated user's visible portfolios. Daily P&L is realized SELL P&L since 00:00 UTC; realized/unrealized totals are `null` when their bounded source queries are incomplete. Win rate is the share of profitable SELL trades across visible trade history. Shadow outcomes are not included in these actual metrics.

The Raspberry Pi `GET /api/v1/dashboard-data` response also includes `nearBuyMarkets`: the latest decision for each enabled watched market is fetched through a bounded lateral lookup using the existing `(symbol, created_at DESC, id DESC)` decision index. The signal filter includes decisions no more than 10 minutes old, aligned and data-quality-qualified BUY decisions, and aligned HOLD decisions with Market Strength from 15 up to (but not including) the AI BUY boundary of 20 and confidence of at least 65. Markets with an open system portfolio position are excluded. This list describes signal proximity only; it does not evaluate execution-time confidence (70), cooldown, position capacity, drawdown, or emergency gates and cannot promise a paper BUY.

The dashboard's Archive Server card requests `GET /api/dashboard-data?view=archive-health`. The existing authenticated Vercel function makes a bounded HTTPS request to the Pi-side health service through the configured tunnel and supplies a server-only bearer token. The Pi service binds to loopback by default, performs a PostgreSQL TCP probe and a verified-TLS query of the configured archive database, and returns disk usage, database size, and the health-check timestamp. PostgreSQL credentials remain on the Pi. This view is read-only and isolated from dashboard portfolio loading and all trading/AI paths; upstream failure is rendered as Offline. The card refreshes independently every five minutes while visible. Connectivity is not considered deployed until the HTTPS tunnel, token, and a valid PostgreSQL TLS certificate are configured and verified.

### Manual AI decision archive pull

Historical and removed: the former `archive-server/src/archive-ai-decisions.mjs` CLI was a Pi-initiated, copy-only proof of concept for `AI_Crypto_Bot_AI_Decisions`. It read through a direct Supabase PostgreSQL connection and wrote to the separate `ai_crypto_bot_archive` database. The archive utility is no longer in the repository or current architecture; Supabase is not used by this project.

The source transaction is read-only: the agent does not insert, update, delete, or call RPCs in Supabase. It never deletes archive rows and does not create schema objects. Source and archive identities, grants, source RLS policy, schema, target triggers, and market anchors are validated before copying. Each archive batch is committed and read back before its checkpoint advances. Failure stops with a safe code; the application, dashboard, Vercel functions, health endpoint, scheduler, and paper-trading paths do not depend on archive availability. The user reports that the first manual sync completed successfully and copied data to PostgreSQL on the Pi; exact counts were not provided or independently verified. The CLI runs on the Pi, not on Vercel. Backup/restore and full copy metrics remain separate operational checks. See the [installation guide](./reports/AI_DECISION_ARCHIVE_AGENT_INSTALLATION.md) and [validation guide](./reports/AI_DECISION_ARCHIVE_AGENT_VALIDATION.md).

Database timestamp instants and API values remain UTC. Browser views use the shared `formatTimestamp` utility to display timestamps in `Europe/Brussels`; the IANA timezone rules apply daylight-saving changes automatically. Formatting is presentation-only and does not alter requests, database values, or UTC-based calculations.

`GET /api/agent-status` is an authenticated read-only endpoint for the Agent Status visualization. It reads a single status row and returns a supported status or `null` when no valid row exists. It uses the public anon key plus the verified user's JWT and never writes to the database.

The dashboard API uses only the Supabase anon key and the request user's verified access token. It never uses the service-role key and cannot write to the database. User-visible empty values are represented as `null` or empty collections; read failures return explicit errors rather than mock values.

Future API contracts must document:

- Authentication Rules
- Validation Rules
- Error Responses
- Rate Limiting

must be documented before production use.

---

# Multi Exchange Support

Current Market Provider:

Bitvavo

Future Providers:

- Kraken
- Coinbase
- Binance
- Bybit

Exchange-specific logic must remain isolated.

The AI Engine must operate independently from any single exchange implementation.

---

# Live Trading Architecture

Current Status:

Disabled

Default Configuration:

ENABLE_LIVE_TRADING=false

Future live trading may only become available after:

- Live Trading Preparation
- Live Trading Infrastructure
- Live Trading Validation
- Live Trading Activation

phases have been completed.

Future live trading must reuse existing:

- Risk Manager
- Portfolio Management
- Logging
- Strategy Evaluation

without major architectural rewrites.
