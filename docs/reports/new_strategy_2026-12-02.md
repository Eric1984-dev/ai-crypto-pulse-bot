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
the tie-breaker. A focused PGlite regression passes. At the time of this
first-cycle review, the correction had not yet been deployed; the later
operator-reported rollout update at the end of this report supersedes that
deployment status. It does not alter the production first-cycle evidence above.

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

## BILL-EUR automatic exit audit — 2026-12-02 16:35 CET

A read-only query through the Pi PostgreSQL tunnel confirmed the session was
connected to `ai_crypto_bot_store` with `transaction_read_only = on`. The
`BILL-EUR` SELL at 16:31:05 CET was recorded as `ATR_TRAILING_EXIT`, with a
NULL `ai_decision_id` and strategy version `3.0.0-xsmom-slow`; it was an
automatic position exit, not an XSMOM rank-based AI SELL.

The position's high-water mark was €0.004183. Its estimated net high-water
return was +0.7231%, above the +0.5% activation. The persisted stop
(€0.004152969322) matched the fee/slippage-adjusted net break-even price
(€0.004152969320) to rounding. The 1m trigger candle at 16:08 CET opened and
traded at €0.004144, below that stop. The gap-aware simulator therefore used
the candle open, then modeled 0.1% sell slippage, producing an execution price
of €0.004139856. The trigger candle timestamp preceded the SELL record by 23
minutes; the database alone does not establish why detection/processing was
that late.

The raw market move from the €0.004124 buy mark to the €0.004144 trigger open
was about +€0.9683 on the position. Recorded round-trip fees were €1.000720
and slippage €0.400289, resulting in the recorded net P&L of -€0.432724.
Dashboard prices round both entry and exit to €0.00414, obscuring the small
price difference. The database held 27 BILL-EUR one-minute candles in the
roughly one-hour entry-to-exit window, with missing minute timestamps.

This confirms the automatic exit path ran for an XSMOM position, but does not
identify the exact Pi runtime build. It also demonstrates that a modeled
break-even stop cannot guarantee a positive realized result through a gap.
The local follow-up raises the post-activation floor to +0.25% estimated net,
checks valid candles across missing-minute gaps, and avoids backdated fills:
triggers more than one five-minute cycle old use a fresh current market mark;
if that mark is stale, the exit is deferred and the exit cursor is retained.
These changes require operator-managed code rollout; no production writes,
migration, or deployment were performed.

Reproducible read-only checks:

```sql
SELECT side, created_at, price, quantity, fees, slippage, realized_pnl,
       execution_reason, strategy_version, ai_decision_id
FROM public."AI_Crypto_Bot_Trades"
WHERE position_id = '5bbac5b9-e044-488f-9dc7-09030884ec71'
ORDER BY created_at;

SELECT timestamp, open, low, close
FROM public."AI_Crypto_Bot_Candles"
WHERE symbol = 'BILL-EUR'
  AND interval = '1m'
  AND timestamp >= TIMESTAMPTZ '2026-12-02 15:06:00+00'
  AND timestamp <= TIMESTAMPTZ '2026-12-02 15:10:00+00'
ORDER BY timestamp;
```

## Local partial-profit scale-out follow-up — 2026-12-02

The approved local paper-exit change adds a one-time sale of 50% of the
remaining position when the modeled net return, after the configured 0.25% fee
and 0.10% slippage per side, reaches +1.0%. It applies to EMA, Donchian, and
XSMOM; it does not depend on BTC/ETH regime filters. The remaining half stays
open under the original strategy exits and stops. A stop trigger takes priority
over a partial-profit trigger within the same checked candle. If processing is
delayed, a fresh market mark must still meet the target; otherwise the old
trigger is not filled below target.

The implementation adds `PARTIAL_PROFIT_TAKE` SELL attribution and reduces the
existing open position rather than creating a second position. Phase 8.19
replaces the unique `(position_id, side)` index with a non-unique lookup index,
retains a filtered unique BUY-per-position index, and updates the strategy
forward-metrics view to combine all SELL legs into one completed-position
result. It does not require clearing existing paper history. The full runtime
remains at five minutes because each cycle bundles ingestion, AI analysis, and
paper trading; no Pi headroom measurement or separate lightweight exit
scheduler justified a faster cadence.

Focused local regression tests passed: 102 tests across exit policy,
paper-trading service/repository, analytics, notifications, dashboard
repository, and trade-history UI. `git diff --check` passed. These checks use
local fixtures and do not establish production behavior. The newly added
dashboard partial-sale rendering assertion also passed in isolation. An
additional broad dashboard/portfolio/history run had one unrelated existing
failure: the refresh test expects `Offline` after a monitoring request fails,
while the current dashboard behavior is `Unknown` (the behavior expected by
other tests and documented as intentional). That stale assertion was not
changed as part of this trading task. The code and Phase 8.19 migration remain
uncommitted and unapplied; no production database write, Pi deployment, or
runtime restart was performed. The target is an experimental paper rule, not
evidence of improved profitability or a guaranteed realized profit.

## Subsequent rollout update — 2026-12-02

The operator later confirmed that the v3 exit follow-ups, Phase 8.19 runtime
and migration, rank-order correction, and dashboard status refinement were
rolled out. Read-only production catalog checks confirmed that the trade
execution-reason constraint includes `PARTIAL_PROFIT_TAKE`, the indexes permit
multiple SELL legs while preserving one BUY per position, and the forward
metrics view aggregates all SELL legs for a closed position. No
`PARTIAL_PROFIT_TAKE` trade had been recorded at the check time; therefore,
the new trigger had not yet been exercised in a production trade. The runtime
build was not independently fingerprinted.

The initial forward-paper window recorded three XSMOM BUYs and one
`ATR_TRAILING_EXIT` SELL for BILL-EUR with -€0.43 realized net P&L; ALGO-EUR and
BCH-EUR remained open. This is an early operational sample, not a daily-rate
estimate or evidence of strategy profitability.

## Local faster-strategy revision v3.1 — 2026-12-02

The user noted that four weeks with fewer than 30 closed positions per
strategy would not provide enough evidence. The deployed v3.0 XSMOM rebalance
interval is three days, and all three entry streams use 4h or daily signals.
This local revision replaces new v3.0 entries with:

- `3.1.0-ema-1h`: EMA(12/26) cross on closed 1h candles, with prior-20-hour
  volume confirmation and the daily EMA50 trend filter.
- `3.1.0-donchian-1h`: 1h Donchian-55 breakout with the existing BTC/ETH
  daily-EMA50 regime requirement.
- `3.1.0-xsmom-daily`: cross-sectional momentum over positive 3d and 7d
  returns, top-five entries, exits below rank eight, and a one-day rebalance
  interval.

The nine-position portfolio maximum, three-position-per-family cap (including
any remaining v3.0 position), one-position-per-market rule, one-hour
market cooldown, liquidity/data filters, 10% notional limit, fees/slippage,
drawdown controls, emergency stop, 4h-ATR exit policy, 1m stop checks, and
five-minute runtime cycle are unchanged. Existing v3.0 positions remain
recognized and automatically risk-managed, but no new v3.0 AI decisions,
including their old signal-driven exits, are produced.

Phase 8.20 updates only `AI_Crypto_Bot_Strategy_Forward_Metrics` to expose
historical v3.0 and v3.1 results while retaining Phase 8.19's aggregation of
multiple SELL legs into one closed-position outcome. At the time this
implementation section was written, the migration had not yet been applied to
production; the operator manages runtime deployment, and this workspace did
not deploy or write to production. The later operator-reported rollout status
is recorded below. No historical backtest was run, so the frequency change is
a paper hypothesis, not a claim that the strategies will meet the 30-close
target or be profitable.

Executed local validation:

| Validation | Result |
|---|---|
| `npm.cmd test --prefix raspberry-pi` | 292 passed, 0 failed, 0 skipped |
| `node --test tests/database-migrations.test.js` | 27 passed, 0 failed, 2 skipped |
| `git diff --check` | Passed |

These checks do not verify Pi deployment, apply Phase 8.20, or establish
production trade frequency or strategy performance.

## Latest operator-reported v3.1 rollout update — 2026-12-02 21:08 CET

The operator reports that the v3.1 runtime is now deployed on the Pi and
Phase 8.20 is applied. The operator-shared migration output showed `CREATE
VIEW` and `COMMIT`; the subsequent metrics query returned all six v3.0/v3.1
strategy versions. At that query, the three v3.1 versions each had zero
closed positions, while `3.0.0-xsmom-slow` had two. Its displayed 11.79
trades/day is based on only two closures and a very short observation window,
so it must not be treated as a stable trade-frequency estimate.

The operator reports that V2.1 generated almost no trades in the preceding
week and hopes v3.1 will improve activity. The faster 1h signals and daily
XSMOM rebalance were designed to create more opportunities, but signal
frequency is not the same as executed entries or closed positions. Shared
cash, position-family caps, one-position-per-market, cooldowns, data/liquidity
filters, and risk controls can still limit executions. No comparable v3.1
frequency result or profitability conclusion is available yet. The runtime
build and ongoing behavior have not been independently verified by this
workspace.
