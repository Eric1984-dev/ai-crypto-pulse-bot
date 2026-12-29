# Strategy Research Register

Last updated: 2026-12-16.

This register lists every paper strategy that is active and every strategy idea that
was tested and rejected. Check it before starting new strategy research. Do not re-test
a rejected idea unless something listed under "Re-test only if" has changed.

All results are paper simulations with the project cost model: 0.25% fee and 0.10%
slippage per side, about 0.7% per round trip. Amounts are in euros, on a €2,000 paper
portfolio with 10% positions, unless a row says otherwise. "PF" means profit factor.

## How a strategy qualifies

A candidate is only implemented when it meets all of these criteria:

1. It is positive after costs in **two separate years**: the year that was used to choose
   the rules, and a year that was not.
2. The result holds in a **replay of the real engine**, not only in a simplified research
   model. The replay calls `analyzePaperStrategies` from
   `raspberry-pi/src/services/paper-strategy-engine.mjs` with the real Risk Manager limits.
   Simplified models were too optimistic more than once.
3. **Neighbouring settings** are also positive, so the result is not one lucky parameter.
4. It does not depend on a handful of trades. The report must state the result without the
   best trades.

## Active strategies

All four run in paper mode on the Raspberry Pi through the Risk Manager. The first three share the
€1,500 entry budget (`PAPER_TRADING_RULES.regularPortfolioReserve`); Squeeze Breakout has its own
€650 reserve, 6% positions and five slots. All follow the global limits
in [RISK_MANAGEMENT.md](RISK_MANAGEMENT.md).

| Strategy | Version | Idea | Exits | Evidence (real-engine replay) | Report |
|---|---|---|---|---|---|
| Crash Rebound 1h | `3.3.0-crash-rebound` | BTC at least 20% below its 72-hour high, then a green hourly close at least 3% above the crash low; buys the five strongest rebounders among 12 large coins | 12% trailing stop on hourly closes, 72-hour time stop, 10% hard stop | 5 years: 35 trades, +€253.52, PF 2.43; 144 neighbouring variants all positive. Last 10 days: +€66.69 | [Crash Rebound](reports/CRASH_REBOUND_STRATEGY_RESEARCH_2026-12-14.md) |
| Deep Dip 15m | `3.4.0-deep-dip` | A liquid coin closes at least 18% below its price of 12 hours earlier; stands aside when more than four coins trigger at once | 6% target on a closed 15m candle, 48-hour time stop, 15% hard stop | 2026: 13 trades, +€123.53. 2025 (not used to choose rules): 27 trades, +€146.24 | [Deep Dip](reports/DEEP_DIP_STRATEGY_RESEARCH_2026-12-15.md) |
| Trend Pullback 1h | `3.5.1-trend-pullback` | A coin that rose at least 8% in 7 days and trades above its daily EMA20 dips to hourly RSI ≤38; only while BTC is above its 144-hour average | 4% trailing stop on hourly closes (3% after +6%, 2.5% after +10%), profit floor (entry +0.7% after +6%, +8% after +11%; on since 2026-12-26), 144-hour time stop, 6% hard stop | 2026: 63 trades, +€176, PF 1.73. 2025: 66 trades, +€133, PF 1.48 | [Trend Pullback](reports/TREND_PULLBACK_STRATEGY_RESEARCH_2026-12-14.md), [3.5.1](reports/MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md) |
| Squeeze Breakout 1d | `3.6.0-squeeze-breakout` | BTC's last 7 daily candles within 6% and a daily close above the 5-day high; in the first hour it buys the 5 most-traded coins | 6% hard stop, 240-hour time stop | Added 2026-12-16 on a small, separate budget. Real-engine replay of all four: Y1 €675 (+€221 vs the three alone), Y2 €486 (+€57); research harness neighbours all positive both years. **Fails the top-trade rule in 2026** (without the best event −€62), so it stays small. | [Squeeze Breakout](reports/SQUEEZE_BREAKOUT_STRATEGY_RESEARCH_2026-12-16.md) |

The Deep Dip report file name carries the date 2026-12-15, but the strategy was added on
2026-12-14.

## Retired strategies

These versions ran in paper mode and were switched off. Their analyzer and exit code was
removed on 2026-12-14. The version strings stay known to the engine
(`LEGACY_PAPER_STRATEGIES`) so stored history still validates. A position of a retired
version would only be protected by the 5% fallback hard stop; none was open at removal.

| Version | Idea | Why it was retired | Evidence |
|---|---|---|---|
| `3.0.0-ema-4h`, `3.1.0-ema-1h` | EMA(12/26) cross with volume and a daily EMA50 trend filter | No edge after costs. Public-data screen: negative in training and validation; a positive test segment of three trades is not evidence. Open positions turned small gains into losses before an exit fired | [Strategy search](reports/strategy_search_2026-12-02.md), [profit giveback](reports/EMA_DONCHIAN_PROFIT_GIVEBACK_REVIEW_2026-12-09.md) |
| `3.0.0-donchian-regime`, `3.1.0-donchian-1h` | Donchian-55 breakout while BTC and ETH are above their daily EMA50 | Negative in every segment of the screen and too few trades. Breakouts in general lose after costs (see below) | [Strategy search](reports/strategy_search_2026-12-02.md) |
| `3.0.0-xsmom-slow`, `3.1.0-xsmom-daily`, `3.1.1-xsmom-daily` | Cross-sectional momentum: buy the top five by 3-day and 7-day return, rebalance daily | Screen: 1.61 trades a day but −€162.96, PF 0.33. Live paper 2026-12-02 → 12-13: −€58.06 on 14 positions. A later 2,560-configuration search lost on average over history | [Strategy search](reports/strategy_search_2026-12-02.md), [gates](reports/STRATEGY_GATES_AND_DASHBOARD_PLAIN_LANGUAGE_2026-12-13.md), [Crash Rebound](reports/CRASH_REBOUND_STRATEGY_RESEARCH_2026-12-14.md) |
| `3.1.0-meanrev-15m` | Buy a 15m RSI(14) below 30 with above-average volume; tight 0.6% stop and trailing take-profit | Live paper: −€47.55 on 18 positions, PF 0.24; it bought into continuing sell pressure | [Mean Reversion](reports/REPORT_3.1.0_MEANREV.md), [loss root cause](reports/STRATEGY_LOSS_ROOT_CAUSE_2026-12-11.md), [gates](reports/STRATEGY_GATES_AND_DASHBOARD_PLAIN_LANGUAGE_2026-12-13.md) |
| `3.2.0-inventory-scalper` | 5m pullback-and-reclaim scalp with a +0.5% net target and a 30-minute time stop | Never opened a position: its spread and BTC 1h regime rules blocked every entry. A +0.5% target cannot pay a 0.7% round trip reliably | [Concept](reports/STRATEGY_CONCEPT_3.2.0_INVENTORY_SCALPER.md), [loss root cause](reports/STRATEGY_LOSS_ROOT_CAUSE_2026-12-11.md) |
| `3.5.0-trend-pullback` | Trend Pullback with a 10% rise rule and 4 positions | Replaced by `3.5.1` for more trades with similar profit; ran about two hours and never opened a position | [Market uptrend](reports/MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md) |

Removed exit rules, for the same reasons: the 2.5 × 4h ATR trailing stop, the XSMOM net-profit
floor, the one-time 50% partial profit take at +1% (`PARTIAL_PROFIT_TAKE`) and the XSMOM
daily rebalance clock (`XSMOM_REBALANCE_CLOCK_MODE`, table
`AI_Crypto_Bot_Strategy_Rebalance_State`, which stays in the database but is no longer used).

## Rejected ideas (never implemented)

### Buying because the market or a coin is rising

Every variant lost in at least one of the two years. Source:
[market uptrend report](reports/MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md), unless noted.

| Idea | 2025 | 2026 |
|---|---|---|
| Relative-strength leaders (3-day return ≥5%, breadth ≥50%, 5% trail) | −€447, PF 0.66 | −€462, PF 0.67 |
| Same, breadth ≥60% | −€322, PF 0.73 | −€257, PF 0.79 |
| Majors trend ride (1h EMA20/50 cross, turnover ≥€2M) | −€356, PF 0.62 | −€237, PF 0.65 |
| Bitcoin regime flip, buy the strongest coins | −€827, PF 0.46 | −€637, PF 0.56 |
| 48-hour high on 2× volume | −€233, PF 0.78 | −€380, PF 0.65 |
| Same, 3× volume, 5% trail | −€49, PF 0.95 | −€448, PF 0.54 |
| Daily trend following (20-day high, BTC above 50-day average, 12% trail) | −€490, PF 0.41 | +€165, PF 1.18 |
| Daily trend following, best of 7 variants (10-day high) | −€453, PF 0.53 | +€296, PF 1.28 |
| Breakout above the 24–168-hour high with a volume spike, 216 variants ([Trend Pullback](reports/TREND_PULLBACK_STRATEGY_RESEARCH_2026-12-14.md)) | PF 0.8–1.1 | none positive in both years |
| Cross-sectional momentum rotation, 2,560 configurations ([Crash Rebound](reports/CRASH_REBOUND_STRATEGY_RESEARCH_2026-12-14.md)) | −€8.4 per 10 days on average | the BTC-filtered variant traded too rarely |

Re-test only if: a different data source shows trend persistence after costs, or costs drop
well below 0.7% per round trip.

### Buying a dip without all of Trend Pullback's parts

| Idea | Result | Source |
|---|---|---|
| Any coin above its daily EMA20 with RSI ≤35, breadth ≥50% | 2025 −€181 (PF 0.54), 2026 −€37 (PF 0.87) | Market uptrend |
| Deep oversold (RSI ≤25), exit when RSI recovers | 2025 −€16, 2026 +€14 on 12 trades | Market uptrend |
| Trend Pullback without the Bitcoin filter | 2025 −€212 (PF 0.71), 2026 −€52 (PF 0.91) | Market uptrend |
| Trend Pullback with an RSI-recovery exit instead of the trail | 2025 +€149, 2026 −€43 | Market uptrend |
| Pullback without a market filter | 1 of 432 variants positive in both years | Trend Pullback |
| Pullback with RSI up to 40–42 | mostly negative; RSI ≤40 on 3.5.1: +€11 over two years, PF 0.96–1.08 | Trend Pullback, Market uptrend |
| Trend Pullback with a 3% or 6% trailing stop | 3%: 2025 −€15.69; 6%: 2026 −€11.85 | Trend Pullback |
| Trend Pullback with a 5% trailing stop on 3.5.1 | +€63 over two years (3.5.1: +€310) | Market uptrend |
| Trend Pullback with 6 positions, or a 7% rise rule | lower total than 3.5.1 (+€282, +€248) | Market uptrend |
| 1h pullback in an uptrend (EMA50 > EMA200, 2–5% target) | test PF 1.03, flat | [Range research](reports/RANGE_STRATEGY_RESEARCH_AND_DASHBOARD_FIXES_2026-12-13.md) |
| Trend Pullback with a 4% or 3% hard stop (now 6%) | two-year total +€195 and +€114 (6%: +€390) | [profit protection](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md) |
| Trend Pullback: close everything when the market median falls (6 h −2%, 12 h −3%, 24 h −4%) | −€82, +€34, −€112 (only losers: +€8, +€151, +€46) | [profit protection](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md) |
| Trend Pullback: no new buys while the market falls (6 h −2%, 12 h −2%, 24 h −3%) | +€263, +€150, +€236 (basis +€390) | [profit protection](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md) |
| Trend Pullback: exit when BTC drops below its average (positions under entry, or under +1%) | +€390, +€324 | [profit protection](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md) |
| Trend Pullback: exit after 12 h or 24 h without +1% | +€204, +€388 (neutral) | [profit protection](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md) |
| Trend Pullback: sell half at +4% or +6% | +€255, +€267 | [profit protection](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md) |
| Trend Pullback: pause buying when the portfolio is €40–120 below its peak | invalid test (the pause never ended), not usable | [profit protection](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md) |

Re-test only if: a new filter is added that is not just another RSI, trail or rise threshold.

### Short-horizon patterns

| Idea | Result | Source |
|---|---|---|
| Breakouts, pumps, volume spikes, RSI(2), Bollinger lows, small dips (about 60 entry patterns, 51 markets, one year of 15m data) | all negative after costs | [Deep Dip](reports/DEEP_DIP_STRATEGY_RESEARCH_2026-12-15.md) |
| Capitulation bounce, volume breakout, RS pullback, market flush, laggard reversion | negative over history, or positive in the last 10 days only by chance | [Crash Rebound](reports/CRASH_REBOUND_STRATEGY_RESEARCH_2026-12-14.md) |
| Fast 1h-shock version of Deep Dip | only 21% of settings profitable on the unseen year | Deep Dip |
| Deep Dip at a 13% or 15% drop | flat to negative in the real engine (13% over 12 h: 2025 −€87) | Deep Dip |
| Deep Dip without the breadth guard (≤6 coins at once) | 2025 −€18 on 30 trades | Deep Dip |
| Mean reversion at RSI <30 on 15m | live loss, see `3.1.0-meanrev-15m` above | Mean Reversion |
| Volume + positive momentum BUY filter (V2 `2.1.0`) | in-sample only: 6 of 14 trades kept; no out-of-sample evidence; V2 is retired | [Filter experiment](reports/VOLUME_POSITIVE_MOMENTUM_ENTRY_FILTER_EXPERIMENT.md) |

Re-test only if: per-side costs fall clearly below 0.25% + 0.10%. Patterns that hold
positions for minutes or a few hours rarely move enough to pay a 0.7% round trip.

### Daytrading (holds of hours)

Researched 2026-12-14 to add active, profitable daytrades. None qualified. Source:
[daytrade research](reports/DAYTRADE_STRATEGY_RESEARCH_2026-12-14.md).

| Idea | Result |
|---|---|
| Hour-of-day seasonality | at most ±0.1% per hour, sign differs between years |
| Weekday seasonality | only Thursday negative in both years; no weekday positive in both |
| Liquidity sweep (reclaim of the previous day's low) | negative in both years, PF 0.16–0.68 |
| VWAP stretch (buy far below the VWAP, exit at it) | negative, PF 0.25–0.75 |
| Pullback on an up-day toward the day's open | negative, PF 0.15–0.97 |
| Flush rebound (coin −10% in 24 h while BTC −5%), 216 settings | 202 positive in 2025, 0 in 2026 |
| Flush rebound after a BTC turn, 384 settings | 3 positive in both, at most +€30 in 2026, neighbours negative |
| Flash Dip 15m (liquid coin −12% in 6 h, +3% target, 12% hard stop), real engine | 2025 −€66.67 (PF 0.61), 2026 +€58.16; portfolio 2025 −€65 against baseline |
| Flash Dip on 1h candles, real engine | 2025 −€43.72 (PF 0.64), 2026 +€42.70 |
| Flash Dip with a BTC guard (no buy when BTC fell 2–5% in 6 h), real engine | 2025 −€14.82 to −€57.05 at every guard level |

Flash Dip looked robust in the hourly model (36 of 36 settings positive in both years)
but loses in the real engine: it buys inside the fall, and on crash days the 12% stops
(about −€25 each) wipe out many +3% wins (about +€5 each).

Re-test only if: per-side costs fall clearly below 0.25% + 0.10%, or a protection against
continuing crashes holds in a real-engine replay of both years.

### Range and grid trading

No configuration was positive out of sample: 1,296 range-rebound combinations with 0
positive in both halves (also at 0.15% per side), and a long-only multi-level grid lost
1.2–1.4% of grid capital per 14 days. Source:
[range research](reports/RANGE_STRATEGY_RESEARCH_AND_DASHBOARD_FIXES_2026-12-13.md).

Re-test only if: the history contains a long sideways period, and the paper engine can
model limit-order (maker) fills.

### Near-daily fourth strategy (2026-12-14)

The goal was one extra strategy that trades nearly every day for about €1 per day. None
qualified. Source:
[daily fourth strategy research](reports/DAILY_FOURTH_STRATEGY_RESEARCH_2026-12-14.md).

| Idea | Result |
|---|---|
| Lead-lag, idiosyncratic underperformance, red-hour streaks, big flash candles | 0–4 settings positive in both years |
| Momentum with time exits | 0 of 17 positive, about −€550 per year |
| Daily RSI2 < 5 above the 50-day SMA | robust, but only €0.05–0.20 per day |
| Oversold rebound during a market flush, real engine | best variant +€184 in 2025 but −€46 in 2026 against baseline; it crowds out Deep Dip and Crash Rebound |

| Separate slots and budget for the oversold candidate (same portfolio) | best +€158 / +€6 against baseline; neighbours negative |
| Limit-order (maker) execution for the active three | worse in both years in all 6 variants (−€14 to −€203) |
| Frequent families at USDC costs or zero cost | still about zero or negative; no gross edge |

Re-test only if new data (another market regime) changes the picture. Lower costs alone
do not help.

### Last attempt: indicators and other ideas (2026-12-15)

The operator asked for one last open-minded search, including the indicators traders use.
Nothing qualified. Source:
[last attempt research](reports/LAST_ATTEMPT_STRATEGY_RESEARCH_2026-12-15.md).

| Idea | Result |
|---|---|
| RSI, MACD, Bollinger, Stochastic, Supertrend, DMI, EMA crosses on 1h and 4h bars | 0 settings positive in both years; typically −€300 to −€850 a year |
| The same oscillators on 1d bars | 0 settings positive in both years |
| EMA 50/200 golden cross, 1d | 1 of 6 positive in both years, about 3 trades a year |
| Daily EMA cross (8/21, 9/21, 10/30, 12/26), standalone | positive in both years in a block of settings, but negative without the top 3 trades |
| Daily EMA 9/21 as a fourth strategy, real engine, 2–3 slots | takes slots from Trend Pullback; 2026 delta −€550 to +€126 |
| Daily EMA 9/21 as a fourth strategy, real engine, 1 slot | +€104 / +€215, neighbours mostly positive; fails the top-trade rule, drawdown 11–14%, about 1.5 trades a month |
| Ridge-regression ranking model, trained on one year, tested on the other | −0.87% and −1.16% per trade out of sample |
| Daily reversal / momentum baskets | 0 of 96 positive in both years |
| BTC or ETH 50/50 rebalancing | follows the coin; −€13 to −€159 a year |
| 1-minute pump signals, entry 1–5 minutes later | 0 of 105 positive after costs; +0.1% to +0.27% before costs |
| USDC/EUR triangle on 9 coins | all 36 combinations lose |
| LYNX / Interactive Brokers | about €6 minimum fee per order |

Re-test the daily EMA 9/21 one-slot variant only with a new year of data, and only if the
top-trade rule is still met there. Do not re-test the other rows unless fees fall below
about 0.10% per side.

### Extra strategy round (2026-12-16)

Reports: [pattern families](reports/EXTRA_STRATEGY_PATTERN_RESEARCH_2026-12-16.md),
[regime strategy](reports/REGIME_STRATEGY_RESEARCH_2026-12-16.md),
[Squeeze Breakout](reports/SQUEEZE_BREAKOUT_STRATEGY_RESEARCH_2026-12-16.md).

| Idea | Result | Report |
|---|---|---|
| 17 pattern families F1–F17 (480+ configurations, costs included) | all rejected except F13 (BTC squeeze breakout, now active) | Pattern families |
| Regime-gated Relief-Rally Laggard (BTC 6h ≥ +2%, coin 24h ≤ −6%, only in a crash regime like the last 30 days) | alone +€141 / +€140 in regime days, −€140 outside; real-engine portfolio: Y1 +€88, Y2 −€81, drawdown 14.6% | Regime strategy |
| Squeeze Breakout sharing the €1,500 budget (3 or 5 slots) | crowds out Trend Pullback (€238 → €92 in Y1) | Squeeze Breakout |

## Lessons for the next research round

- Research only on the **watched markets** (`AI_Crypto_Bot_Watched_Markets`, 144 with data).
  Using all 388 EUR markets gave a wrong baseline (Y1 +€270 / Y2 −€121 against +€446 / +€574).
- Judge a candidate by the portfolio delta of a combined real-engine replay, not by its own
  per-signal mean: the laggard looked good alone and lost in the portfolio.

- Validate with a replay of the real engine. The simplified model was too optimistic at
  lower Deep Dip thresholds and differed on Trend Pullback.
- Test two separate years. A strategy that only works in the year its rules came from is
  usually a fit to noise.
- The edge in this market lies in large, rare moves: crashes, deep dips, and dips inside a
  strong trend. Frequent small trades lose to costs.
- A strategy that wins often but small (+3% target against a 12% stop) needs a very
  high win rate; one crash day decides the year. Check the size of the losses, not only
  the win rate.
- More activity is not more profit. Raising Trend Pullback's trade count through RSI ≤40
  turned +€310 into +€11.
- A new strategy on the same crash moments as Deep Dip and Crash Rebound adds no
  trading days; it competes with them for slots and budget. Measure the portfolio delta,
  not the strategy's own P&L.
- Market phase timing (2026-12-29): buying at the first 4 h recovery after a weak episode earned nothing on average over two years; Trend Pullback pause from 70% down over 24 h instead of about 55% (built). See reports/MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md.
- Bottom trading in a broad weak market (2026-12-29): no coin selection, exit or entry style held up on the other year; rejected. Same report, third part.
- Claude's own coin criteria and blind Claude picks in a recovering weak market (2026-12-29): no better than the average coin, negative after costs; rejected. Same report, fourth part.
- Classic indicators lose on intraday bars. On daily bars only trend-following (EMA cross)
  makes money, and that money comes from a few big trends a year. Check the top-trade rule
  before anything else.
- Research scripts that reproduce the active strategies live in `research-engine/scripts/`
  (`crash-rebound/`, `deep-dip/`, `trend-pullback/`, `market-uptrend/`, `daytrade/`).
