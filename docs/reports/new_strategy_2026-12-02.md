# V3 shared paper-strategy experiment

**Date:** 2026-12-02  
**Status:** Implemented and tested locally; not applied to the Pi.  
**Trading mode:** Paper only. `ENABLE_LIVE_TRADING=false`.

## Executive summary

The local Pi runtime now has three independently generated, version-labelled
signals that execute against the existing single system paper portfolio:

1. `3.0.0-ema-4h` — 4h EMA(12/26) cross-up with prior-20-bar volume
   confirmation and close above daily EMA50
   ([signal logic](../../raspberry-pi/src/services/paper-strategy-engine.mjs#L1)).
2. `3.0.0-donchian-regime` — 4h Donchian-55 breakout, gated by both BTC-EUR
   and ETH-EUR being above their daily EMA50
   ([signal logic](../../raspberry-pi/src/services/paper-strategy-engine.mjs#L183)).
3. `3.0.0-xsmom-slow` — positive 7d and 14d cross-sectional momentum, top-five
   entry, top-ten exit hysteresis, and at least three days between strategy
   trades
   ([signal logic](../../raspberry-pi/src/services/paper-strategy-engine.mjs#L301)).

This is a forward-paper experiment, **not an edge claim**. The earlier public
screen had no convincing out-of-sample candidate: EMA's nominal test result
was only three trades, and Donchian/cross-sectional momentum were negative.
No new backtest was run to choose or tune v3 parameters.

## What changed locally

- [paper-strategy-engine.mjs](../../raspberry-pi/src/services/paper-strategy-engine.mjs#L51)
  creates all three strategy decisions and filters stablecoin bases, markets
  with less than €100,000 median daily turnover over 20 days, stale or
  incomplete market data, and insufficient closed-candle history.
- [ai-analysis-service.mjs](../../raspberry-pi/src/services/ai-analysis-service.mjs#L27)
  reads enabled watched markets, snapshots, closed 4h/1d candles, and shared
  portfolio strategy context; it stores decisions with strategy name/version.
  A strategy-specific analysis error is logged and converted to WAIT decisions
  for that strategy rather than aborting the other strategy calculations.
- [paper-trading-service.mjs](../../raspberry-pi/src/services/paper-trading-service.mjs#L9)
  processes decisions EMA → Donchian → XSMOM, in the existing single system
  portfolio. Shared limits are nine open positions total, three per strategy,
  one open position per market, and a one-hour market cooldown. Confidence 70,
  V2.1 alignment, `LOW_DAILY_MOMENTUM`, and `LOW_VOLUME_SCORE` entry gates are
  not used. Position size remains capped at 10%; daily/portfolio drawdown
  brakes and emergency controls remain active.
- [position-exit-policy.mjs](../../raspberry-pi/src/services/position-exit-policy.mjs#L10)
  models a maximum 5% net-loss stop for all positions and a ratcheting
  2.5 × closed-4h-ATR stop for EMA and Donchian positions. Closed 1m candle
  lows are checked during the existing five-minute runtime cycle; a gap below
  the stop is simulated at candle open. This is not a continuous stop monitor
  or a guaranteed fill.
- [Phase 8.18 migration](../../raspberry-pi/migrations/phase-8.18-shared-portfolio-strategy-experiment.sql#L1)
  adds position/trade strategy attribution, exit cursors, uniqueness for one
  open position per market per portfolio, audit reason codes, and the
  `AI_Crypto_Bot_Strategy_Forward_Metrics` view.
- The view reports closed trades, trades/day, net P&L/expectancy, profit
  factor, win rate, average gross return and round-trip costs, plus total
  portfolio maximum drawdown. It exposes the three expected version labels
  even before any trades exist; an empty strategy row is not forward evidence.

One portfolio means shared cash, slots, and drawdown brakes. Per-strategy
attribution is consequently not fully independent. The view's portfolio
drawdown is portfolio-wide, not a strategy-specific counterfactual.

## Validation and observed results

Executed locally:

| Validation | Result |
|---|---|
| `npm.cmd test --prefix raspberry-pi` | 278 passed, 0 failed, 0 skipped |
| `node --test tests/database-migrations.test.js` | 27 passed, 0 failed, 2 skipped |

The two root skips are legacy V2 SQL-analysis parity tests; the active Pi
runtime now uses the v3 JavaScript multi-strategy path. The Phase 8.18 SQL
migration is exercised by local PGlite tests. These test results validate code
and migration behavior in the test environment only; they are not evidence of
production migration, runtime operation, or profitability.

Production status is unverified. Previous Pi database authentication failed
with SQLSTATE `28P01`, and SSH access was reported unavailable. No database
query, reset, migration, deployment, or live-cycle verification was performed.
The single production portfolio and its historical data are unchanged by this
local work.

| Strategy version | Forward trades/day | Net expectancy | PF | Portfolio max DD |
|---|---:|---:|---:|---:|
| `3.0.0-ema-4h` | Not measured | Not measured | Not measured | Not measured |
| `3.0.0-donchian-regime` | Not measured | Not measured | Not measured | Not measured |
| `3.0.0-xsmom-slow` | Not measured | Not measured | Not measured | Not measured |

These are deliberately reported as unavailable, not zero: no production
forward-paper cycles or closed trades were verified.

## Not validated

- Net profitability, frequency, profit factor, drawdown, or any of the
  predeclared acceptance criteria: no prospective paper trades have been
  observed.
- Actual spread, order-book depth, market impact, fill quality, and stop fills;
  0.25% fee and 0.10% slippage per side remain modeled assumptions.
- Survivorship bias and historical membership/liquidity of the Pi watched
  market universe.
- Pi data freshness, query plans, database grants, migration application,
  portfolio reset, systemd runtime behavior, or post-deployment decisions.
- Whether a five-minute cycle with 1m candle lows sufficiently limits losses
  during gaps or data outages.

The earlier public-data screen selected its basket using current turnover,
and therefore was not a point-in-time universe study. The short and
regime-dependent sample does not statistically establish an edge. A bearish
period spent in cash is valid behavior, not a strategy failure or runtime bug.

## Forward evaluation protocol

The existing decision in [DECISIONS.md](../DECISIONS.md) governs the first
formal evaluation: wait at least four weeks and require at least 30 closed
trades per strategy. If any strategy has fewer than 30 closed trades, report
**too little frequency**, not success or failure. A strategy passes only if
net expectancy is greater than zero and profit factor exceeds 1.2. The shared
portfolio must remain below 15% maximum drawdown. Failure calls for a new
hypothesis, not parameter tuning on the same observations. These thresholds
are prospective evaluation criteria, not claims that the test has passed.

After one to two weeks, inspect only operational integrity and interim
descriptives: all three decision labels are fresh, stale markets are excluded,
buy-block reasons are explainable, no market has two open positions, strategy
and trade labels agree, fee/slippage accounting is present, 1m exit-cursors
advance, and the single portfolio/cash balance remains shared. Do not promote
an interim P&L observation as an edge.

## Required Pi rollout boundary

Before any updated runtime starts, follow the operator-owned procedure in
[database-migrations-on-pi.md](../../raspberry-pi/docs/database-migrations-on-pi.md)
and [paper-trading-reset.md](../../raspberry-pi/docs/paper-trading-reset.md):
stop the service, create and verify a database backup, reset the existing
system portfolio to €2,000, apply the ordered migrations including Phase 8.18,
reload sufficient fresh market/candle data, verify the single portfolio and
metrics view, and confirm `ENABLE_LIVE_TRADING=false`. No production operation
was attempted because the Pi access path was unavailable.
