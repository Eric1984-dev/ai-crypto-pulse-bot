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

**Storage (since 2026-12-25):** the PostgreSQL cluster `17/main` stores its data on an SSD (`/dev/sda1`, ext4, label `cryptopulse-ssd`, mounted at `/mnt/cryptopulse-ssd` through `/etc/fstab` with `nofail`); `data_directory` is `/mnt/cryptopulse-ssd/postgresql/17/main`. The unit `postgresql@17-main` has a drop-in with `RequiresMountsFor=/mnt/cryptopulse-ssd`, so the database never starts before the SSD is mounted; if the SSD is missing the database stays down and the agent fails safe (no new positions, AGENTS.md section 34). The SSD is attached over USB 2 (about 30 MB/s, 3.7 times faster than the SD card for small synchronous writes). The SD card keeps the operating system, the application code and the journal. Backups of the database are written to `/mnt/cryptopulse-ssd/backups`. Details: [POSTGRES_SSD_MIGRATION.md](POSTGRES_SSD_MIGRATION.md).

The former standalone archive server is retired and is no longer used. The dashboard monitoring card reads the Pi runtime's `/api/v1/monitoring` route.

The operator's live-state report is not an independent production check. See [deployment](./DEPLOYMENT.md), [API contracts](./API.md), the [Phase 9 authentication report](../raspberry-pi/docs/phase-9-dashboard-authentication.md), and the [Phase 10 cleanup report](./post-migration-cleanup-report.md).

### Paper strategies

Three code-defined strategies are active in
`raspberry-pi/src/services/paper-strategy-engine.mjs` (`PAPER_STRATEGIES`):

| Priority | Strategy | Version | Candles used |
|---|---|---|---|
| 5 | Crash Rebound 1h | `3.3.0-crash-rebound` | 1h (BTC-EUR and a fixed 12-coin basket) |
| 6 | Deep Dip 15m | `3.4.0-deep-dip` | 15m |
| 7 | Trend Pullback 1h | `3.5.1-trend-pullback` | 1h and 1d (plus BTC-EUR 1h for its regime) |

The engine reads 15m, 1h and 1d candles (`PAPER_STRATEGY_INTERVALS`) and fresh market
snapshots for every enabled market in `AI_Crypto_Bot_Watched_Markets`. Ingestion still
stores every supported interval (1m to 1d) for analysis, the exit monitor and research.
Rules, exits and evidence per strategy are in [RISK_MANAGEMENT.md](RISK_MANAGEMENT.md) and
the [Strategy Research Register](STRATEGY_RESEARCH_REGISTER.md).

All strategies share one portfolio, the capital model (whole starting capital usable, Trade size per position, realized profit locked, 60 open positions as safety ceiling; docs/RISK_MANAGEMENT.md), one position per market, and the global risk and emergency controls. Strategy
definitions are code-based, not loaded from `AI_Crypto_Bot_Strategies`. Positions and
portfolio state come from `AI_Crypto_Bot_Portfolios` and `AI_Crypto_Bot_Positions`;
trades and decisions keep their strategy version.

Retired versions (EMA, Donchian, XSMOM, Mean Reversion, Inventory Scalper,
`3.5.0-trend-pullback`) are listed in `LEGACY_PAPER_STRATEGIES` only, so stored history
still validates. They have no analyzer: a position of a retired version gets no strategy
decision and is only protected by the exit policy's 5% fallback hard stop. Their code was
removed on 2026-12-14; see the register for why each one was retired.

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

Automatic exits use only a per-strategy hard stop (10%, 15% or 6% of cost basis; 5% for any
other version). Closed 1m candle lows are evaluated during the existing five-minute cycle,
not continuously. A separate one-minute exit-only monitor also evaluates
positions; the scheduler defers and coalesces checks that overlap a full cycle.
The simulated stop is not a real exchange order or fill guarantee. The public-data strategy screen did not show a robust edge; v3 is a
prospectively evaluated paper experiment only. The verified trades establish
runtime execution, not profitability. See the
[implementation report](reports/new_strategy_2026-12-02.md).

### AI Trader (LLM) path

A component-level diagram with buy and sell rules: [AI_TRADER_FLOW.md](AI_TRADER_FLOW.md).

```
timer (60 s, own single-flight loop, never inside the 5-minute cycle)
  -> cadence check (switch, agent status, emergency state, daily call/token/cost caps)   [no model call when it says no]
  -> brief from stored market data (deterministic shortlist of about 20 markets + open AI positions)
  -> provider (Anthropic Messages API or `claude -p`) -> JSON
  -> validation against live prices and limits -> AI_Crypto_Bot_AI_Trader_Runs / _Signals
analysis cycle (5 min) -> engine strategy 4.0.0-ai-trader: unexpired ENTRY signal -> BUY, held position: target/stop/time/EXIT -> SELL
  -> AI decisions -> Risk Manager -> paper executor
```

The model only ever returns text that is parsed, bounded and checked; it has no database, exchange or shell access. Provider code lives in `src/services/ai-trader-providers.mjs`, the brief and validation in `ai-trader-brief.mjs`, cadence and orchestration in `ai-trader-service.mjs`, market reads in `src/repositories/ai-trader-repository.mjs` and storage through the paper repository. The platform stays fully functional without it (AGENTS.md section 44).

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
Freshness, confidence, position, cooldown, budget, balance, drawdown, and emergency checks
↓
Simulated BUY, strategy SELL, or automatic hard-stop SELL
↓
Position, trade, portfolio balance/value, and snapshot writes in one transaction

**Historical V2.1 baseline:** The AI engine's BUY label did not require daily/hourly EMA alignment; alignment affected its score and confidence. Opening a paper long position had a separate executor gate: the stored BUY needed explicit daily/hourly alignment, confidence >= 70, and freshness, position, cooldown, balance, drawdown, and emergency checks. V2.1.0 momentum and volume filters applied earlier during AI BUY selection. SELL remained available to close existing positions regardless of alignment or BUY filters. HOLD and WAIT did not trade. Its PAPER position policy used a modeled maximum net-loss trigger at 5% of the fee/slippage-inclusive entry cost basis and a +€3 net-floor ATR trail; this legacy policy was replaced by the active v3 exit policy below. The executor does not contact Bitvavo or any exchange and cannot place a real order.

Each V2.1 user profile without a portfolio was provisioned with a €10,000 simulated balance and an initial stored snapshot. Buy notional was capped at 10% of current portfolio value, with no more than nine open positions and a 15-minute per-market entry cooldown. New entries stopped at 5% daily drawdown or 15% peak drawdown; 20% peak drawdown appended `EMERGENCY_STOP` and set Agent Status to `STOPPED`. Fresh SELL decisions could close positions during a pause to reduce exposure.

## Active Position Exit Policy

The Raspberry Pi paper executor persists a high-water price, the hard-stop price and an exit
cursor per position (`POSITION_EXIT_POLICY_V4_0_0` in
`raspberry-pi/src/services/position-exit-policy.mjs`). The hard stop is the strategy's
maximum modeled net loss of the fee- and slippage-inclusive cost basis: Crash Rebound 10%,
Deep Dip 15%, Trend Pullback 6%, any other version 5%. Trailing stops, targets and time
stops are strategy SELL decisions on closed candles, not part of this policy. The runtime
checks valid closed 1m candles across missing-minute gaps. A trigger found more than one
cycle late uses a fresh mark; a stale mark defers it without advancing the cursor. The
ATR trailing stop, the XSMOM profit floor and the 50% partial profit take were removed with
the retired strategies on 2026-12-14. Checks are not continuous, and the full runtime cycle
remains five minutes.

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

The Agent Brain (`js/agent-brain.js`) is a self-contained vector "neural cortex" in one inline SVG, bounded by 90vh; it uses no image asset, canvas or WebGL. Its look (HUD style, since 2026-12-22) comes from `css/dashboard-hud.css` and the colour tables in `js/agent-brain.js`; fonts are self-hosted in `assets/fonts/`.

- **Core:** the Agent Status word and an Emergency State pill (NORMAL, PAUSED, EMERGENCY STOP).
- **Three strategy lobes** (Crash Rebound, Deep Dip, Trend Pullback): each arc shows the strategy's buy-watch progress (0 = far, 100 = buying now) with the same short status word as the buy watch. Dots under the value count that strategy's open positions. A lobe flares while it is buying and is dimmed while blocked.
- **Market ring:** one tick per tracked market. Open positions light up as nodes with their symbol and unrealized P&L, wired to the lobe of the strategy that opened them. Positions of retired versions show without a wire.
- **Circuit traces** run from the ring into the core; signals on them read as market data flowing into the agent.
- **Scan burst:** the status is ANALYZING for only about 5 to 10 seconds per five-minute cycle (most of the cycle is candle ingestion under ACTIVE), so the 15-second status poll usually misses it. Each new analysis therefore also plays a one-shot burst of about 9 seconds: two to four radar sweeps, a shockwave from the core, a flash running around the market ring, and "NEW SCAN" in the core. It is triggered when the dashboard data (refreshed every 30 seconds) carries a newer analysis time than the brain saw before (the newest `evaluatedAt` of the three buy watches) and that analysis is at most 3 minutes old. The first value after opening the page is only a baseline, so opening the dashboard never triggers it, and it never plays while STOPPED or UNKNOWN. The ring label shows the time of the latest scan.
- **Emergency State:** PAUSED draws a dashed amber ring around the core and stops the strategy pulses. EMERGENCY_STOP draws a red hazard octagon and sets every lobe to 0; existing positions stay visible.

Movement follows the stored Agent Status only, through CSS rules gated on `data-state`: moderate signal flow (ACTIVE); faster flow, a radar sweep and a quicker core (ANALYZING); a few slow signals and a breathing core (IDLE); red signals, cracks and a glitching core (ERROR). STOPPED and missing/invalid `UNKNOWN` status render no moving elements at all and are shown desaturated. `prefers-reduced-motion` removes all movement while keeping the picture and the accessible status label. The dashboard cannot activate or control the agent; it only visualizes stored state.

The dashboard builds the brain's live data from the same response it renders (`buildBrainTelemetry` in `js/dashboard.js`). The SVG is re-rendered only when the status or that data changes, so there is no animation-frame loop. The markup is cleared when the dashboard controller is disposed.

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

## Live execution path (prepared 2026-12-19)

The chain is unchanged (AI engine, Risk Manager, executor). In LIVE the executor in `paper-trading-service.mjs` asks `live-execution.mjs` (using `bitvavo-private-client.mjs`) to place a market order and books the real fill in the same quote shape, inside the same transaction and advisory lock. Orders are written to `AI_Crypto_Bot_Live_Orders` before they are sent. `trading-mode.mjs` / `trading-mode-service.mjs` own the mode, validation, funding and reset; dashboard, analytics and AI strategy context follow the active portfolio. The frontend reads `/api/v1/trading-mode` (`js/trading-mode.js`) and shows a banner, badge, frame and wording swaps. Everything stays on the Pi.

## Pages added 2026-12-19

- `strategies.html`: strategy overview and the per-strategy on/off switches (moved from the dashboard and Settings). Uses `GET/PUT /api/v1/strategy-switches`.

## Themes

The browser picks one of five themes (Settings, stored per device in `localStorage`). Indigo, the default, uses the original stylesheets. For the others `js/theme.js` points the stylesheet links at `css/themes/<theme>/` and recolours the colours that scripts draw (Agent Brain, charts). Profit and loss colours are the same in every theme. The files in `css/themes/` are generated: after any change in `css/`, run `node scripts/build-themes.js`.
