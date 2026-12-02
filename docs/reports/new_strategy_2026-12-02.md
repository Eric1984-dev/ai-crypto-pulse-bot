# V3 shared paper-strategy experiment

**Date:** 2026-12-02  
**Initial status when written:** Implemented and tested locally; Pi rollout had not yet been performed. See the operator-reported rollout update at the end of this report.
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

## Operator-reported rollout update — 2026-12-02

The production-status statements above describe the point when this report was
initially written and are superseded by this update. The user-shared terminal
output reports that:

- The pre-reset PostgreSQL backup was validated with `pg_restore --list`.
- The guarded paper reset committed, restoring the single system portfolio to
  €2,000. It deleted 39 trades, 20 positions, 499,970 AI decisions,
  1,096,003 candles, 5,036 snapshots, and 280,888 execution-audit rows, among
  other listed history.
- Phase 8.18 completed with `COMMIT`; the operator reports the v3 code was
  pulled to the Pi and the systemd runtime was started.
- The 1d ingestion pass was partial: 99/101 markets were refreshed and 14,685
  candles persisted. IQ-EUR and IKA-EUR lacked market data; IKA-EUR returned
  Bitvavo HTTP 400.
- A one-shot analysis passed its database preflight and stored 303 decisions:
  four BUY signals, all XSMOM, and none from EMA or Donchian.

The four BUY signals are decisions, not executed trades. The shared output
does not yet show a completed runtime cycle after the reported service start,
any executed v3 trade, or the current production value of
`ENABLE_LIVE_TRADING=false`. The operator did not share a `npm run validate`
result here. No performance, profitability, or phase-completion claim follows
from this initial rollout evidence.

## First v3 execution verified through the tunnel — 2026-12-02 15:38 CET

The earlier status above preceded the first completed scheduled cycle. A
read-only connection using `CRYPTOPULSE_PG_URL` was confirmed to target
`127.0.0.1:5433/ai_crypto_bot_store`; the database session reported role
`copilot_ro` and `transaction_read_only = on`. The server-side PostgreSQL
endpoint was loopback port 5432, consistent with the SSH tunnel. No DBeaver or
local database connection was used for these queries.

### Execution evidence

At 15:31:04 CET, one analysis run produced four XSMOM `BUY` decisions. At
15:31:12 CET, three were recorded as `AI_DECISION` BUY trades. For every
executed trade, the trade and linked AI decision both carry
`3.0.0-xsmom-slow`, and the paper-execution audit records
`EXECUTED / TRADE_EXECUTED`:

| Market | XSMOM rank | 7d return | 14d return | Result |
|---|---:|---:|---:|---|
| BILL-EUR | 1 | +12.0126% | +6.1396% | Executed |
| BCH-EUR | 3 | +8.5077% | +1.3950% | Executed |
| ALGO-EUR | 4 | +2.5894% | +1.2323% | Executed |
| XPL-EUR | 2 | +8.3087% | +3.0978% | Skipped: `STRATEGY_POSITION_LIMIT` |

All four signals were eligible XSMOM top-five decisions with positive 7d and
14d returns and `rebalanceDue = true`. The three executed positions were still
open at the verification query. At that moment the shared portfolio showed
€1,398.71 available balance, €1,999.57 portfolio value, and approximately
−€0.43 combined unrealized P&L. This is a brief mark-to-market observation,
not a performance result.

### Interpretation and code-level finding

The count of three executions is expected under the configured maximum of
three open positions per strategy. The *selection* of those three is not
consistent with taking the strongest ranked signals: the rank-2 XPL-EUR
candidate was skipped while rank-4 ALGO-EUR was executed. The repository's
latest-decision query orders same-strategy BUY decisions by symbol
alphabetically (`LATEST_DECISIONS_SQL` in
[`paper-trading-repository.mjs`](../../raspberry-pi/src/repositories/paper-trading-repository.mjs)),
and the executor then enforces the three-position cap in
[`paper-trading-service.mjs`](../../raspberry-pi/src/services/paper-trading-service.mjs).
Thus the first three eligible symbols alphabetically filled the slots; momentum
rank was not used to break the tie. The local query now orders XSMOM BUYs by
ascending `indicators.rank` before the executor applies the cap, with symbol as
the tie-breaker. A focused PGlite regression passes. This local correction has
not been deployed to or verified on the Pi, so it does not alter the production
first-cycle evidence above. No production database or runtime change was made.

### Reproducible read-only audit query

```sql
WITH latest_trade_run AS (
  SELECT evaluation_run_id
  FROM public."AI_Crypto_Bot_Paper_Execution_Audit"
  WHERE trade_id IS NOT NULL
  ORDER BY evaluated_at DESC, decision_id DESC
  LIMIT 1
)
SELECT audit.symbol,
       decision.strategy_version,
       decision.decision,
       decision.reason,
       decision.indicators->>'rank' AS xsmom_rank,
       decision.indicators->>'return7dPct' AS return_7d_pct,
       decision.indicators->>'return14dPct' AS return_14d_pct,
       audit.outcome,
       audit.reason_code,
       audit.trade_id
FROM public."AI_Crypto_Bot_Paper_Execution_Audit" AS audit
JOIN latest_trade_run AS run USING (evaluation_run_id)
JOIN public."AI_Crypto_Bot_AI_Decisions" AS decision
  ON decision.id = audit.decision_id
WHERE audit.action = 'BUY'
ORDER BY decision.strategy_version, audit.symbol;
```

The query returned the four rows above: three `EXECUTED / TRADE_EXECUTED`
rows and one `SKIPPED / STRATEGY_POSITION_LIMIT` row. No profitability or
live-trading conclusion follows; the current value of
`ENABLE_LIVE_TRADING=false` was not checked in this query.

## Local XSMOM profit-protection follow-up — 2026-12-02 16:04 CET

A later read-only query through the configured PostgreSQL connection reported
database `ai_crypto_bot_store`, role `copilot_ro`, and
`transaction_read_only = on`. The latest stored market marks were captured at
16:00 CET. All three original XSMOM positions remained open; their latest
strategy decisions were HOLD with `rebalanceDue = false` and ranks 4 (ALGO),
3 (BCH), and 1 (BILL).

The database's stored mark-to-entry P&L summed to approximately +€2.97 before
future exit costs. Applying the configured simulated sell slippage and fee to
those marks produced estimated net P&L of about +€0.86 if all were sold at
those marks: approximately +€0.04 ALGO, −€0.19 BCH, and +€1.01 BILL. These
are mark-based estimates, not executable quotes. Each stored XSMOM stop still
targeted approximately a €10 modeled net loss (5% of its roughly €200 entry
cost); none had a profit-locking stop.

The local paper exit policy now activates XSMOM profit protection after
estimated net profit reaches 0.5% of entry cost, moves the stop to net
break-even, and then ratchets it with the high-water price at 1.5 × closed 4h
ATR. It applies to already-open XSMOM positions using their persisted
high-water/stop state. The policy tests pass locally. No production database
write, Pi deployment, or runtime verification was performed. The rule is a
paper experiment, not evidence that the bot will achieve frequent or
profitable exits.
