# `3.1.0-meanrev-15m` implementation and one-time analysis

## Status

The operator reports that the strategy code is on the Pi and Phase 8.24 was
applied. Shared `psql` output confirms the trade constraint contains both
mean-reversion exit reasons. The runtime's active state and post-update
behavior have not been independently verified. The production database was
queried read-only for the historical analysis below; that analysis made no
database changes.

The new trade reasons are enabled by the operator-managed
[Phase 8.24 migration](../../raspberry-pi/migrations/phase-8.24-meanrev-exit-reasons.sql),
which only extends the existing `AI_Crypto_Bot_Trades_execution_reason_valid`
constraint.

## Strategy parameters

| Area | Rule |
|---|---|
| Universe | Every enabled symbol in `AI_Crypto_Bot_Watched_Markets`; no stablecoin or 50-day trend filter. |
| Liquidity | Latest stored 24-hour turnover (`price × volume`) must be strictly above €500,000. |
| Spread | Current stored bid/ask spread divided by midpoint must be strictly below 0.15%. Missing/invalid quotes fail closed. |
| Signal data | At least 21 consecutive, closed 15m candles. Wilder RSI(14) is computed over the available contiguous history; the latest RSI must be below 30. |
| Volume confirmation | Latest candle volume must be strictly greater than the mean volume of the preceding 20 candles. |
| Entry | Immediate simulated paper fill. Entry fee is 0.15% maker assumption; existing adverse slippage remains 0.10%. No persistent limit order or queue/fill-probability simulation. |
| Exit | Existing 1m exit-monitor path; hard price stop 0.6% below simulated fill. Arm the trail at +0.7% from fill and ratchet 0.25% under the high-water price. |
| Exit costs | Existing 0.25% taker-fee and 0.10% adverse slippage assumptions. Trigger percentages are price returns before fees; net returns are lower. |
| Allocation | €900 dedicated budget, at most two concurrent positions, at most €450 gross entry notional per position. |
| Other strategies | At most €1,100 and seven combined positions for EMA, Donchian, and XSMOM. The system-wide maximum remains nine, with one open position per market. |
| Cooldown and priority | Mean reversion has a separate 30-minute per-market cooldown based on its own trades. Execution priority is mean reversion, EMA, Donchian, XSMOM. An existing position in the same market still blocks entry. |
| Unchanged controls | Existing drawdown, emergency-stop, stale-data, idempotency, and database transaction checks remain active. EMA, Donchian, and XSMOM rules were not changed. Mean-reversion positions do not use 4h ATR exits or the generic 50% partial-profit exit. |

The entry budget is tracked against open entry cost basis, including entry fee.
Remaining regular-strategy cash is reduced by the uncommitted mean-reversion
reserve. Simulated entry fees are charged in addition to capped gross entry
notional.

## One-time historical signal/exit screen

This was a read-only screening analysis, not a backtest module or a reliable
forecast. A historical screen over the available 15m/1m candles (signal
observations from Dec 2–9, 2026) reported 472 raw RSI/volume signal
occurrences. Under the €450 entry cap, two mean-reversion slots, and 30-minute
per-coin cooldown, 118 entries had a modeled exit within the replay's 36-hour
observation window. Entries without an exit in that window were excluded, so
118 is neither a complete trade count nor an expected future frequency.

| Exit scenario | Modeled outcomes | Win rate | Net result | Net per modeled trade |
|---|---:|---:|---:|---:|
| Fixed +0.7% TP, -0.6% stop | 118 | 39.8% (47/118) | -€340.40 | -€2.88 |
| +0.7% activation, 0.25% trailing stop, -0.6% hard stop | 118 | 20.3% (24/118 net-positive) | -€364.30 | -€3.09 |

The replay assumed 0.15% maker fee at entry, 0.15% maker fee for a hypothetical
fixed take-profit, 0.25% taker fee for stop/trailing exits, and 0.10% adverse
slippage per side. In the trailing scenario, 46 exits were classified as
trailing exits and 72 as hard-stop exits; an activated trailing exit was not
necessarily net-profitable after fees and slippage.

**Important limitations:** the historical screen used the then-current
eligible-market set (26 markets) over earlier candles, which introduces
survivorship/lookahead selection. Historical bid/ask spreads were unavailable,
so the spread gate could not be verified at each historical entry. The current
read-only snapshot now has 27 of 156 enabled markets meeting the fresh
turnover/spread filters; the replay was not rerun for the additional market.
The available candle history is short, 1m data contains gaps, and OHLC candles
cannot establish the exact order of intraminute highs/lows or guarantee fills.
The 36-hour exit cutoff also censors open outcomes. Do not annualize these
numbers or interpret them as statistically reliable expected returns.

At the read-only snapshot, the database contained 96,585 15m candles across
157 symbols (Nov 26–Dec 9) and 445,027 1m candles across 157 symbols (Nov
25–Dec 9). These are database row counts, not counts of complete, gap-free
histories.

## Existing v3.1 trade review

The live `AI_Crypto_Bot_Strategy_Forward_Metrics` view and position/trade rows
were read without writes:

| Strategy | Closed positions | Wins | Win rate | Net P&L | Net expectancy |
|---|---:|---:|---:|---:|---:|
| `3.1.0-ema-1h` | 4 | 0 | 0.0% | -€31.9442 | -€7.9861 |
| `3.1.0-xsmom-daily` | 11 | 4 | 36.4% | -€38.8000 | -€3.5273 |
| `3.1.0-donchian-1h` | 0 | 0 | n/a | €0.0000 | n/a |
| **Combined** | **15** | **4** | **26.7%** | **-€70.7443** | **-€4.7163** |

Across the 17 SELL ledger rows for those 15 closed positions, seven hard-stop
rows contributed -€69.8933 (average -€9.9848), eight ATR-trailing rows netted
-€2.8496, and two partial-profit rows added €1.9986. Partial SELL ledger rows
are not separate closed-position observations.

The clearest repeated-symbol cluster was ALGO-EUR: four of the seven hard-stop
exits, totaling -€39.9357 (three XSMOM exits totaling -€29.8690 and one EMA
exit of -€10.0667). This is a useful monitoring flag, not proof that the
symbol or either strategy is the cause. The other three hard stops were on
ACU-EUR, ICNT-EUR, and PROM-EUR. The loss sizes are consistent with the
existing approximately €200 position sizing and modeled 5% net-loss stop;
they do not show that the stop control was bypassed.

The system portfolio snapshot was €1,940.4627 against a €2,000 starting
balance, with €1,555.6553 available and two open positions. Neither open
position was a mean-reversion position. With only 15 closed positions and
shared capital, these observations do not support changing EMA, Donchian, or
XSMOM parameters. Their rules remain unchanged as requested.

## Files changed

**Runtime and migration**

- `raspberry-pi/src/services/paper-strategy-engine.mjs`
- `raspberry-pi/src/services/paper-trading-service.mjs`
- `raspberry-pi/src/services/dashboard-analytics.mjs`
- `raspberry-pi/src/services/onesignal-trade-notifier.mjs`
- `raspberry-pi/src/repositories/paper-trading-repository.mjs`
- `raspberry-pi/src/services/position-exit-policy.mjs`
- `raspberry-pi/src/api/data-routes.mjs`
- `js/history.js`
- `js/dashboard.js`
- `js/portfolio.js`
- `raspberry-pi/migrations/phase-8.24-meanrev-exit-reasons.sql`

**Focused tests**

- `raspberry-pi/tests/paper-strategy-engine.test.mjs`
- `raspberry-pi/tests/paper-trading-service.test.mjs`
- `raspberry-pi/tests/paper-trading-repository.test.mjs`
- `raspberry-pi/tests/dashboard-analytics.test.mjs`
- `raspberry-pi/tests/onesignal-trade-notifier.test.mjs`
- `raspberry-pi/tests/position-exit-policy.test.mjs`
- `raspberry-pi/tests/data-api.test.mjs`
- `raspberry-pi/tests/phase-8.24-meanrev-exit-reasons.test.mjs`
- `tests/trade-history.test.js`
- `tests/dashboard.test.js`

**Documentation**

- `README.md`
- `ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/API.md`
- `docs/DATABASE.md`
- `docs/DECISIONS.md`
- `docs/RISK_MANAGEMENT.md`
- `docs/STRATEGY_CHANGELOG.md`
- `docs/DATABASE.md`
- `raspberry-pi/README.md`
- `raspberry-pi/docs/database-migrations-on-pi.md`
- `raspberry-pi/docs/reports/full-history-analysis-export.md`
- `docs/reports/REPORT_3.1.0_MEANREV.md`

## Checks run

From the repository root, the focused command
`Set-Location .\raspberry-pi; node --test .\tests\paper-strategy-engine.test.mjs .\tests\position-exit-policy.test.mjs .\tests\paper-trading-service.test.mjs .\tests\paper-trading-repository.test.mjs .\tests\dashboard-analytics.test.mjs .\tests\onesignal-trade-notifier.test.mjs .\tests\ai-analysis-service.test.mjs .\tests\ai-analysis-repository.test.mjs .\tests\phase-8.24-meanrev-exit-reasons.test.mjs .\tests\data-api.test.mjs ..\tests\trade-history.test.js ..\tests\dashboard.test.js ..\tests\portfolio.test.js`
completed with **181 tests passed, 0 failed**.

No full repository test suite, deployment, production migration, or live
runtime validation was performed.
