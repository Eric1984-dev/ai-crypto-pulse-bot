# CryptoPulse AI Agent

Version: 1.0

This file is the primary source of truth for the entire project.

All development must follow the rules defined in this document.

---

# 1 Project Vision

CryptoPulse AI Agent is a crypto analysis and trading platform.

The platform evolves through stages.

Stage 1:

Paper Trading Platform

Stage 2:

Backtesting Platform

Stage 3:

Strategy Optimization Platform

Stage 4:

Live Trading Platform

The system must be built from day one with future live-trading support in mind.

However:

The current project starts in Paper Trading mode.

---

# 2 Current Trading Mode

Default:

PAPER ACTIVE

All positions, balances, profits and losses are simulated.

No real money may be used during Paper Trading phases.

---

# 3 Future Live Trading Support

Live Trading is a planned future capability.

The architecture must support future Live Trading.

However:

Live Trading may only be activated when:

- Live Trading phases have been completed
- Risk controls are implemented
- User explicitly enables:

ENABLE_LIVE_TRADING=true

Until then:

ENABLE_LIVE_TRADING=false

must remain the default.

Update (operator decision 2026-12-19): the "Live Trading phases" above no longer exist as phases (section 16). Live trading is prepared in code and its activation conditions are in the operator decision at the end of this file and in docs/LIVE_TRADING_RUNBOOK.md.

---

# 4 Technology Constraints

Frontend:

- HTML
- CSS
- JavaScript

Backend:

- Raspberry Pi Node.js runtime and PostgreSQL
- Vercel static hosting and limited authentication/data bridge
- Cloudflare Tunnel

Supabase is no longer the production backend. The Supabase/Vercel database implementation is retained as historical project material.

Libraries:

- Chart.js
- Native SVG and CSS for status visualization

Avoid unnecessary dependencies.

---

# 5 Dashboard Requirements

Always display:

Portfolio Value

Total P&L

Daily P&L

Win Rate

Open Positions

Open Positions Gain/Loss

Realized P&L

Available Balance, Paper Trades and the Tracked Markets count must appear inside the initially collapsed detailed P&L section.

Do not display an AI Decisions KPI on the dashboard.

---

# 6 Agent Status Visualization

The dashboard must contain a detailed circuit-board visualization.

The visualization must reflect live agent activity and remain status-driven.

Supported states:

ACTIVE

ANALYZING

IDLE

STOPPED

ERROR

Status must be obtained from:

AI_Crypto_Bot_Status

The visualization may not animate solely because the dashboard is open. STOPPED and UNKNOWN must remain static.

Brain impact check (operator decision 2026-12-21): the brain shows position counts, slot usage and strategy state. After every change to position limits, the capital model, strategy rules or slot counts (for example the changes of 2026-12-19: no per-strategy limits, EUR 150 per position, ceiling of 60), check whether the brain (`js/agent-brain.js`, `tests/agent-brain.test.js`) and the buy-watch texts in `js/dashboard.js` still show the truth, and fix them in the same change. Example of the miss: after 2026-12-19 a lobe still read "8/8" for a strategy that held 9 positions, because the brain kept hardcoded slot counts.
---

# 7 Market Coverage

Markets must be managed centrally.

config/markets.js contains the default market list.

AI_Crypto_Bot_Watched_Markets is the runtime source of truth.

All scanning, analysis and trading decisions must use:

AI_Crypto_Bot_Watched_Markets

as the active market universe.

---

# 8 AI Engine Principles

The AI engine may recommend:

BUY

SELL

HOLD

WAIT

The AI engine may generate autonomous paper trading decisions.

Execution must occur through:

AI Engine
↓
Risk Manager
↓
Paper Trading Engine

The AI engine may not bypass the Risk Manager.


---

# 9 Risk Management

Every trade decision must pass through:

Risk Manager

before execution.

Standard rules:

Capital model (current, operator decision 2026-12-19, see the note at the end of this file and docs/RISK_MANAGEMENT.md): the whole starting capital is usable, the position size is the operator's Trade size setting (EUR 150 when decided), realized profit is locked and never reused, and 60 open positions is the safety ceiling. The AI Trader may hold at most 75% / 65% / 55% of the starting capital in a strong / mixed / weak market (`ai-capital-share.mjs`).

History, superseded by the capital model: maximum position size 10%, raised to 15% on 2026-12-14 together with a €1,500 shared entry budget (docs/reports/DAILY_FOURTH_STRATEGY_RESEARCH_2026-12-14.md); maximum open positions 9, raised to 32 (14 regular + 8 Squeeze Breakout + 10 AI Trader) on 2026-12-17.

Minimum Confidence:
70

Cooldown:
60 minutes after any trade in a market, and 24 hours after a losing SELL in that market (Crash Rebound is exempt from the loss cooldown); see docs/RISK_MANAGEMENT.md

Paper Fee:
0.25%

Paper Slippage:
0.10%

Daily Drawdown Limit:
5%

Maximum Portfolio Drawdown:
15%

Emergency Stop Loss:
20%

---

# 10 Data Validation

Validate:

- API responses
- AI responses
- Database inputs
- User inputs

Reject invalid data.

Fail safely.

---

# 11 Security

Never:

- hardcode credentials
- expose secrets
- store secrets in repository
- print secrets to logs

Always use:

.env

and

.env.example

---

# 12 Database Rules

Use migrations.

Do not silently modify schema.

All database changes:

- migration
- documentation update
- verification

required.

---

# 13 Testing Requirements

Testing is mandatory.

After a code change, run only the smallest existing test set that directly covers the changed behavior and any affected integration boundary. Do not run unrelated tests or full repository/package suites by default; broaden testing only when the change is cross-cutting, focused tests expose wider risk, or the user explicitly requests it. Documentation-only changes do not require tests unless a documentation validator covers them.

Required when applicable:

- Unit Tests
- Integration Tests
- Build Tests
- API Tests
- Security Tests
- Regression Tests

Never invent results.

Never report unexecuted tests as passed.

Coverage targets must not be invented.

If coverage tooling is configured:

- report actual coverage
- report untested areas
- report blocked tests

Do not claim coverage targets were met unless measured.

---

# 14 Documentation Requirements

Documentation must stay synchronized with implementation.

Store generated reports in `docs/reports/`, including future phase, validation, fix, audit, and enhancement reports. Do not create report files in the repository root; update links when reports move.

Update when applicable (README.md and ROADMAP.md are in the repository root; every other file is in `docs/`; there is one changelog, `docs/CHANGELOG.md`):

README.md

ROADMAP.md

docs/CHANGELOG.md

docs/DATABASE.md

docs/API.md

docs/DEPLOYMENT.md

docs/TESTING.MD

docs/RISK_MANAGEMENT.md

docs/ARCHITECTURE.md

docs/KNOWN_ISSUES.md

docs/OPERATIONS_LOG.md

---

# 15 Development Workflow

Since 2026-12-13 the project is developed by the operator together with Claude (Claude Code). Before that date it was developed with GitHub Copilot, which is why older documents, prompts and file names mention Copilot.

There is no development phase plan (see section 16). The bot is up to date and is improved step by step at the operator's request.

For every change:

Step 1

Understand requirements

Step 2

Plan implementation

Step 3

Implement

Step 4

Test

Step 5

Fix issues

Step 6

Review

Step 7

Document

Step 8

Report

---

# 16 Phase Governance

Operator decision (2026-12-20): there are no development phases on the planning. The numbered phases in this repository are history, not a work queue. Work only on what the operator asks for.

Three different "phase" numberings exist; do not mix them up:

1. **Build-plan phases 01-21** (ROADMAP.md, `prompts/`, section 18): the original development plan written in the Copilot era (from 2026-10-31). Phases 01-15 were built (a few acceptance checkboxes in ROADMAP.md stayed unchecked; some of them belonged to the former Supabase backend). Phases 16-18 were never started as phases. Phases 19-21 (live trading) were overtaken by the operator decision of 2026-12-19 (live trading is prepared in code, see the end of this file).
2. **Raspberry Pi migration phases 1-10** (`docs/migration/`, `docs/post-migration-cleanup-report.md`, `docs/PHASE_09_PRODUCTION_DIAGNOSIS.md`): moving the backend from Supabase/Vercel to the Raspberry Pi. Finished.
3. **"Phase 8.NN"** (file names `raspberry-pi/migrations/phase-8.NN-*.sql`, CHANGELOG, OPERATIONS_LOG): the running number of database migrations. It is a migration counter, not a development phase. The next migration continues the sequence (the latest is 8.38).

Features that are prepared but not authorised (live trading activation) may not be activated prematurely.

---

# 17 Deployment

Hosting:

Vercel

Database:

Existing PostgreSQL database on the Raspberry Pi

Environment configuration must be documented.

Never claim deployment success unless verified.

The Raspberry Pi runtime and database are reached through the operator-managed Cloudflare/SSH access path; do not assume production connectivity.

---

# 18 Roadmap Status

The original build plan (history, see section 16) and what became of it on 2026-12-20:

- Phase 15, AI Recommendations (advisory only): built (`recommendations.html`, `lib/recommendations.mjs`).
- Phase 16, Backtesting Engine / Strategy Simulation: not built as a feature. Strategy research is done with replays of the real engine in `research-engine/` (results in `docs/reports/` and `docs/STRATEGY_RESEARCH_REGISTER.md`).
- Phase 17, Strategy Optimization, and Phase 18, Autonomous Agent Enhancement: not built as phases. The AI Trader (a language model that proposes trades) and the Strategies page cover part of this ground.
- Phases 19-21, Live Trading Preparation, Infrastructure and Activation: replaced by the operator decision of 2026-12-19 (end of this file): live trading is prepared in code and stays inactive until the operator activates it.

`ENABLE_LIVE_TRADING=true` may only be used according to that decision and docs/LIVE_TRADING_RUNBOOK.md.

---

# 19 Definition Of Done

A change is complete only when:

- functionality implemented
- tests executed
- tests passed
- documentation updated
- review completed
- acceptance criteria met

If not:

the change is not complete.

---

# 20 Final Rule

When in doubt:

choose the safest option

and document the decision.

# 21 Autonomous Agent Behaviour

CryptoPulse is intended to operate as an autonomous agent.

The purpose of the platform is not merely to provide indicators.

The agent is expected to autonomously manage a simulated portfolio.

The agent may:

- Scan configured markets
- Analyze price movements
- Compare opportunities
- Generate BUY decisions
- Generate SELL decisions
- Generate HOLD decisions
- Generate WAIT decisions
- Open paper positions
- Close paper positions
- Scan configured markets
- Analyze price movements
- Compare opportunities
- Evaluate performance

without requiring approval for individual paper trades.

All actions must be logged.

# 22 Strategy Management

The platform must support multiple strategies.

Examples:

- Momentum
- Trend Following
- Breakout
- Mean Reversion

Strategies must be:

- versioned
- testable
- measurable
- comparable

Strategies must expose:

- win rate
- profit factor
- average profit
- average loss
- total trades

Strategies in the runtime on 2026-12-20: Crash Rebound (1h), Deep Dip (15m), Trend Pullback (1h), Squeeze Breakout and the AI Trader (`4.0.0-ai-trader`). Their versions and history are in docs/STRATEGY_CHANGELOG.md and docs/STRATEGY_RESEARCH_REGISTER.md. The examples above are categories, not the active list.

# 23 Self Optimization

The platform must support optimization.

The agent may:

- compare strategy performance
- compare indicator combinations
- compare confidence thresholds
- compare market universes

The agent may recommend and apply strategy improvements during paper trading.

All changes must:

- be logged
- be reversible
- be traceable

# 24 Backtesting

Future phases must support backtesting.

Backtesting results must be separated from paper trading results.

All backtests must account for:

- fees
- slippage
- spread

The platform must avoid:

- lookahead bias
- data leakage

Backtests must be reproducible.

# 25 Market Scanner

The Market Scanner continuously evaluates:

- Top Gainers
- Top Losers
- Volume Spikes
- Momentum
- AI Signals

The scanner must operate across all configured markets.

The scanner must support mobile and desktop.

# 26 Market Universe

Markets must be managed centrally.

config/markets.js contains the default market list used during initial setup and database seeding.

After initialization:

AI_Crypto_Bot_Watched_Markets

becomes the runtime source of truth.

All of the following components must use:

AI_Crypto_Bot_Watched_Markets

- Market Scanner
- AI Engine
- Paper Trading Engine
- Dashboard Metrics
- Strategy Evaluation
- Backtesting

Markets may be:

- enabled
- disabled
- prioritized

without code modifications.

Changes to active markets must be stored in:

AI_Crypto_Bot_Watched_Markets.

# 27 Strategy Database

The platform should support:

AI_Crypto_Bot_Strategies

AI_Crypto_Bot_Strategy_Changes

AI_Crypto_Bot_Backtests

AI_Crypto_Bot_Strategy_Performance

Every strategy modification should be historically traceable.

# 28 Agent Learning Rules

The agent may optimize:

- confidence levels
- ranking models
- indicator weights
- market priorities

The agent may not:

- change deployment settings
- disable security controls
- activate live trading
- modify environment variables

All optimization actions must be logged.

# 29 Extended Dashboard Requirements

In addition to core metrics:

Display:

- Agent Status
- Active Strategy
- Strategy Version
- Strategy Score
- Tracked Markets
- Daily Performance
- Weekly Performance
- Monthly Performance
- Agent Optimizations
- Backtests
- Portfolio Snapshots
- Market Scanner Events

# 30 Logging Rules

Log:

- AI decisions
- Paper trades
- Portfolio updates
- Strategy changes
- Login events
- Errors
- Market data failures

Logs must never expose secrets.

# 31 Live Trading Preparation

The platform is expected to eventually support live trading.

Current phases remain paper trading.

The architecture must be designed so that future live trading can be added without major rewrites.

# 32 Live Trading Restrictions

Live trading may only be activated when:

- dedicated live trading phases completed
- validation completed
- risk controls completed
- audits completed

and:

ENABLE_LIVE_TRADING=true

Until then:

ENABLE_LIVE_TRADING=false

Update (operator decision 2026-12-19, see the note at the end of this file): live trading is now prepared in code and the activation steps are in docs/LIVE_TRADING_RUNBOOK.md. The default stays `ENABLE_LIVE_TRADING=false`, and the agent itself may never activate it (section 28).

# 33 Agent Performance Tracking

Track:

- win rate
- profit factor
- net performance
- drawdown
- strategy score
- average trade duration

Performance history must be retained.

# 34 Failure Handling

The agent must fail safely.

If:

- market data unavailable
- invalid AI response
- configuration invalid
- database unavailable

then:

- no new positions opened
- error logged
- status updated

The system should recover automatically when possible.

If duplicate execution is detected:

- prevent duplicate paper trades
- prevent duplicate strategy changes
- prevent duplicate optimization events

Scheduled jobs must be idempotent.

# 35 Long-Term Goal

CryptoPulse should evolve into a fully autonomous trading platform.

Capabilities:

- market scanning
- strategy evaluation
- strategy optimization
- backtesting
- paper trading
- future live trading

while maintaining transparency, reproducibility and risk controls.

# 36 Market Data Requirements

The platform must collect and maintain historical market data.

Supported intervals:

- 1m
- 5m
- 15m
- 1h
- 4h
- 1d

For each candle store:

- Open
- High
- Low
- Close
- Volume

Historical data must be available for:

- AI analysis
- Backtesting
- Strategy optimization

The Market Scanner and AI Engine must use the same source data.

# 37 AI Decision Tracking

Every AI decision must be recorded.

Store:

- market
- timestamp
- indicators
- decision
- confidence
- strategy
- reason

This history must remain available for future analysis.

The platform must be able to compare:

- decision quality
- decision accuracy
- strategy performance

# 38 Portfolio Requirements

The platform must maintain a virtual portfolio.

Track:

- Available Balance
- Portfolio Value
- Open Positions
- Closed Positions
- Total PnL
- Daily PnL
- Fees
- Drawdown

All calculations must remain reproducible.

Portfolio history must be retained.

# 39 Strategy Ranking

Strategies must be ranked.

Metrics:

- Win Rate
- Net Profit
- Profit Factor
- Drawdown
- Risk Adjusted Return

The ranking system must be transparent.

The platform must display:

- Active Strategy
- Best Performing Strategy
- Historical Performance

# 40 Emergency Controls

The platform must support:

- Global Trading Pause
- Emergency Stop
- Disable Strategy
- Disable Market

During Emergency Stop:

- No new positions may be opened
- Existing positions remain visible

The Agent Brain must indicate emergency state.

Emergency State Values:

NORMAL
PAUSED
EMERGENCY_STOP

The Agent Brain should visually reflect the current emergency state.

Emergency State is independent from Agent Status.

Agent Status values:

ACTIVE
ANALYZING
IDLE
STOPPED
ERROR

Emergency State values:

NORMAL
PAUSED
EMERGENCY_STOP

# 41 Multi Exchange Support

The architecture should support future exchanges.

Examples:

- Bitvavo
- Kraken
- Coinbase
- Bybit
- Binance

Exchange-specific logic must remain isolated.

The AI Engine should not depend directly on a specific exchange.

# 42 Database Naming Convention

CryptoPulse will be deployed into an existing database.

To avoid naming conflicts with existing tables,
all project tables must use a mandatory prefix.

Required prefix:

AI_Crypto_Bot_

Examples:

AI_Crypto_Bot_Profiles

AI_Crypto_Bot_Portfolios

AI_Crypto_Bot_Positions

AI_Crypto_Bot_Trades

AI_Crypto_Bot_AI_Decisions

AI_Crypto_Bot_Status

AI_Crypto_Bot_Strategies

AI_Crypto_Bot_Backtests

AI_Crypto_Bot_Candles

AI_Crypto_Bot_Watched_Markets

The prefix is mandatory.

No project table may be created without this prefix.

All migrations, views, functions, indexes and policies should follow the same naming convention when practical.

# 43 Scheduling Requirements

The platform relies on scheduled execution.

Required job categories:

- Market Scanning
- AI Analysis
- Portfolio Updates
- Strategy Evaluation
- Strategy Optimization

Scheduled jobs must:

- be idempotent
- be retry safe
- prevent duplicate executions
- prevent duplicate trades

The scheduling system must support:

- Vercel Cron Jobs
- Scheduled Functions

Current owner (2026-12-20): the Raspberry Pi Node.js runtime (`cryptopulse-runtime`) is the sole owner of scheduled ingestion, analysis, paper trading and strategy evaluation; the AI Trader has its own timer in the same runtime. Vercel Cron is not used for these jobs. After a restart the first cycle is slow (about 5.5 minutes); restart only right after a completed cycle (docs/KNOWN_ISSUES.md).

Scheduling frequency is documented in:

docs/SCHEDULING.md

# 44 AI Approach

Phase 07 implements a deterministic trading engine.

Indicators:

- RSI
- EMA
- MACD
- Momentum
- Volume

No external AI provider is required.

The platform must function without:

- OpenAI
- Azure OpenAI
- Claude
- Gemini

Future phases may introduce external AI providers.

Current phases must remain functional without external AI services.

Update (2026-12-20): the AI Trader (`4.0.0-ai-trader`, docs/AI_TRADER_FLOW.md) calls Claude through the Claude CLI on its own timer. It is an optional layer: the rule-based strategy engine runs without any model call, and a model error, timeout or invalid answer must only mean that the AI Trader opens nothing new (section 34). The model can only propose BUY, EXIT and ADJUST; a strict validator and then the Risk Manager decide, and the engine enforces target, stop and time limit on the live price. The model may never change risk limits, settings or live trading.

## Development Environment

The current production database is PostgreSQL on the Raspberry Pi. Supabase is no longer used by the active runtime. Since 2026-12-25 the PostgreSQL data directory is on an SSD mounted at `/mnt/cryptopulse-ssd` (not on the SD card); see docs/POSTGRES_SSD_MIGRATION.md. Do not delete the old data directory `/var/lib/postgresql/17/main.sd-old-2026-12-25` on the SD card without the operator's approval.

The assistant (Claude Code; GitHub Copilot until 2026-12-13) may:

- Inspect PostgreSQL tables
- Inspect PostgreSQL schema
- Run read-only validation queries
- Verify migrations
- Verify production data
- Compare implementation with live database state

The operator can provide local database access by opening this SSH tunnel:

```bash
ssh -N -L 5433:localhost:5432 eric@192.168.0.50
```

While the tunnel is open, connect to `localhost:5433` using the existing configured PostgreSQL client and credentials. The user manages the tunnel; do not start, stop, or leave it running on the user's behalf. If the database is unreachable, ask whether the tunnel is open before assuming a database or migration problem. Use read-only queries by default; production writes and migrations require explicit user authorization and the documented migration procedure.

Standing exception (operator decision, 2026-12-18): a small read-only privilege migration (a single `GRANT SELECT` on an existing `AI_Crypto_Bot_*` table or view to an existing project role, no schema or data change) may be applied on the Raspberry Pi without asking first, provided it is written as a migration file in `raspberry-pi/migrations/`, documented in docs/CHANGELOG.md and docs/DATABASE.md, verified afterwards, and reported to the operator. Every other production write or migration still needs explicit authorization.

When diagnosing database-related issues:

- Prefer live Raspberry Pi PostgreSQL verification over assumptions when the operator-managed tunnel is open.
- Verify production schema before assuming migration problems.
- Verify table contents before assuming missing data.
- Use the configured PostgreSQL integration and existing project configuration; never ask for credentials to be hardcoded or print them to logs.

Important:

Never request private keys to be hardcoded in source code.
Use existing project environment variables and configured development integrations.

## Analysis Questions: Read The Recent Documents First

Operator decision (2026-12-20). Before answering any question about analysis, performance, trades, strategies, the AI Trader, candle ingestion, runtime health or "why did X happen", read the most recent project documents first, then query the live database:

- the newest files in `docs/reports/` (sort by modification time and read at least the last three to five that touch the topic);
- the entries from the last several days in `docs/OPERATIONS_LOG.md` (restarts, migrations, deployments, incidents), `docs/KNOWN_ISSUES.md`, `docs/DECISIONS.md` and the newest entries of `docs/CHANGELOG.md`;
- `git log` for the last days, to see which prompt, rule or code version was live when a trade or decision happened.

Why: the strategy rules, prompt versions, capital model and runtime behaviour change often (several times a day in December 2026), earlier analyses already rejected ideas that would otherwise be proposed again, and a restart or deployment can explain odd data. Compare data before and after a change using the exact deployment time from these documents, and say how many trades or reviews each side contains. State which documents were used. Never present an old report's numbers as current without re-checking them against the database when the tunnel is open.

## CryptoPulse Operational Context

Production Platform:

- Vercel Hobby
- Raspberry Pi runtime and PostgreSQL
- Cloudflare Tunnel
- Bitvavo Public API

Constraints:

- Maximum 12 Vercel Functions
- Reuse existing endpoints whenever possible
- Prefer existing infrastructure over new services

Current Mode:

PAPER ACTIVE

Development Access:

- PostgreSQL diagnostics are available through `localhost:5433` only while the operator has opened the SSH tunnel documented above.
- Use read-only queries by default; do not initiate the tunnel or perform production writes without authorization.

# Recommendation Architecture

AI Recommendations are generated on demand.

Recommendations are derived from:

- Analytics
- AI Decisions
- Trades
- Positions
- Portfolio History

Recommendations are not persisted by default.

Recommendation exports must be generated from current source data.

Do not introduce recommendation-history tables unless a future phase explicitly requires auditability.

# Deployment Constraints

Current Hosting:

- Vercel Hobby

Maximum:

- 12 Serverless Functions

Requirements:

- Reuse existing endpoints whenever possible.
- Prefer shared modules and existing APIs.
- Do not create additional API routes unless absolutely necessary.
- Any new API route must be justified before implementation.

Function count must remain within platform limits.

Operator decision (2026-12-19): live trading is prepared in code (Settings switch, live portfolio, Bitvavo client). It remains inactive until the operator applies migration 8.35, sets `ENABLE_LIVE_TRADING=true` and the Bitvavo keys on the Pi, and confirms with the typed phrase in the dashboard. The default stays `ENABLE_LIVE_TRADING=false`. See docs/LIVE_TRADING_RUNBOOK.md.

Operator decision (2026-12-19, capital model): the maximum position size (15%) and maximum open positions (32, with the per-strategy slots) in section 9 are replaced by: whole starting capital usable, EUR 150 per position, realized profit locked (never used), 60 open positions as safety ceiling. See docs/RISK_MANAGEMENT.md.
