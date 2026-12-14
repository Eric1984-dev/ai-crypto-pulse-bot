# Daytrade Strategy Research

Date: 2026-12-14. Mode: paper trading. Verdict: **no daytrade strategy qualifies. Nothing
was implemented.**

## Question

Is there a short-horizon strategy, with trades lasting hours instead of days, that adds
trades to the bot and is profitable after costs? The goal is a portfolio that grows
gradually.

## Method

- Data: public Bitvavo 15-minute candles for 154 EUR markets, in two separate years.
  "2025" runs from 2024-12-20 to 2025-12-14 and "2026" from 2025-12-14 to 2026-12-14.
  Spreads come from the live order book.
- Costs: 0.25% fee and 0.10% slippage per side, about 0.7% per round trip.
- Step 1 is a screen with the hourly research model from `market-uptrend` (fills at the
  next hourly open, the shared €1,100 budget, 7 positions and cooldowns).
- Step 2 is a replay of the real engine (`analyzePaperStrategies`) with all active
  strategies together. It runs a cycle 5 minutes after every 15-minute close, fills at
  the next 15-minute open, checks hard stops on 15-minute lows, and follows the Risk
  Manager order (occupied, 9 open, strategy cap, 7 regular, budget, cooldowns,
  drawdown).
- Qualification follows the
  [research register](../STRATEGY_RESEARCH_REGISTER.md#how-a-strategy-qualifies):
  positive in both years, holds in the real-engine replay, positive neighbouring
  settings, and not dependent on a few trades.
- Scripts: `research-engine/scripts/daytrade/`.

## Baseline: the three active strategies

Real-engine replay, €2,000 paper portfolio:

| Year | Trades | Result | PF | Max drawdown | Crash Rebound | Deep Dip | Trend Pullback |
|---|---|---|---|---|---|---|---|
| 2025 | 93 | +€295.90 | 1.70 | 4.3% | 0 trades | 27, +€151.11 | 66, +€144.79 |
| 2026 | 81 | +€424.13 | 2.58 | 6.3% | 5, +€105.00 | 13, +€138.42 | 63, +€180.71 |

A new strategy is only useful if it raises this total in both years.

## Seasonality

| Test | Result |
|---|---|
| Hour of the day (UTC), one-hour hold | At most ±0.1% per hour, and the sign differs between the years. Noise, far below the 0.7% cost |
| Weekday, daily return | Only Thursday is negative in both years (2025 −1.03%, 2026 −0.82%). No weekday is positive in both. Long-only it gives nothing |

## Intraday entry patterns (hourly model)

| Idea | Rule | Result |
|---|---|---|
| Liquidity sweep (`SWP`) | A dip below the previous day's low that closes back above it | Negative in both years, PF 0.16–0.68 (for example 2025 −€311, 2026 −€119) |
| VWAP stretch (`VWS`) | Close far below the day's or the 24-hour VWAP, exit at the VWAP | Negative, PF 0.25–0.75 |
| Up-day pullback (`UDP`) | On a coin up for the day, buy a dip toward the day's open | Negative, PF 0.15–0.97 |

## Market-state mining

Net forward returns per market state. Only one state was positive in both years: a coin
down at least 10% in 24 hours (or 6% in 4 hours) while BTC is down at least 5% in
24 hours. Its forward return over 12–24 hours is about +1–2% net. The hourly
observations overlap heavily, so this is fewer independent events than it seems.

Two families were built on it:

| Family | Settings tested | Positive 2025 | Positive 2026 | Positive in both |
|---|---|---|---|---|
| Flush rebound (`FLR`) | 216 | 202 | 0 | 0 |
| Flush rebound after a BTC turn (`FLT`) | 384 | 292 | 3 | 3, at most +€30 in 2026, with negative neighbours |

Both are rejected.

## Flash Dip (large-cap dip, `LCD`)

Rule: a coin with at least €5M turnover in 24 hours closes at least 12% below its close
6 hours earlier, while at most three coins trigger at once. Exits are a +3% target, a
36-hour time stop and a 12% hard stop.

In the hourly model, all 36 settings in the region (drop 12–14%, lookback 5–6 hours,
turnover ≥€5M) were positive in both years. Lookbacks of 4 and 8 hours mostly failed
(2 of 60 and 8 of 60), which was already a sign of fragility.

| Year (hourly model) | Trades | Result | Without the top 3 | Max drawdown |
|---|---|---|---|---|
| 2025 | 34 | +€115.7 | +€46.7 | 3.2% |
| 2026 | 21 | +€100.1 | +€53.6 | 1.9% |

That made it the only candidate worth a real-engine replay. It was built into a copy of
the engine as `3.6.0-flash-dip` (priority 8, at most 3 positions) and replayed with the
three active strategies.

| Variant | Year | Flash Dip | Portfolio total | Change against baseline |
|---|---|---|---|---|
| 15m candles | 2025 | 24 trades, **−€66.67**, PF 0.61, win 67% | €230.49, max DD 7.0% | −€65.41 |
| 15m candles | 2026 | 14 trades, +€58.16, PF 3.26 | €465.92, max DD 5.7% | +€41.79 |
| 1h candles, hourly buys | 2025 | 16 trades, **−€43.72**, PF 0.64, win 69% | €319.76 | +€23.86 (only because Deep Dip got other trades) |
| 1h candles, hourly buys | 2026 | 12 trades, +€42.70, PF 2.68 | €450.78 | +€26.65 |

The losses come from crash days. On 2025-02-03, 2025-03-03, 2025-10-10 and 2025-11-21,
coins that had fallen 12% kept falling to the 12% hard stop. Each stop costs about €23–27,
and each target win brings about €5. The guard on three coins at once does not help,
because a crash starts with one to three coins.

A final fix: no Flash Dip buy while BTC-EUR itself has fallen X% or more over the same
6 hours (15m variant).

| BTC guard | 2025 Flash Dip | 2026 Flash Dip | 2025 total | 2026 total |
|---|---|---|---|---|
| ≥2% | 11 trades, −€57.05 | 5 trades, +€3.41 | €240.28 | €441.30 |
| ≥3% | 14 trades, −€44.88 | 9 trades, +€26.26 | €236.42 | €448.18 |
| ≥4% | 18 trades, −€14.82 | 9 trades, +€26.26 | €271.79 | €448.18 |
| ≥5% | 21 trades, −€27.31 | 9 trades, +€26.26 | €304.20 | €448.18 |

No setting is positive in 2025. Flash Dip fails criterion 2, the real-engine replay, in
every variant.

## Why the hourly model was too optimistic

The model buys at the hourly close. The real engine buys at the first 15-minute close
that reaches the threshold, in the middle of the fall, and checks the hard stop on
15-minute lows. This is the same gap as with the lower Deep Dip thresholds.

## Conclusion

- No daytrade strategy is positive after costs in both years in the real engine.
- Short holds rarely move enough to pay the 0.7% round trip. The ones that do are crash
  rebounds, and those carry a large loss on the days a crash continues.
- The bot already trades and is profitable: about 1.5 to 2 trades a week, +€296 (2025)
  and +€424 (2026) in the replay. A fourth strategy made the total worse in 2025.

Re-test only if: per-side costs fall clearly below 0.25% + 0.10% (for example maker
fills), or the paper engine gets a protection against continuing crashes that is shown
to work in a real-engine replay of both years.

## Changes

- No change to the runtime, the database or the dashboard. No new strategy version is
  active; `3.6.0-flash-dip` exists only in a research copy of the engine.
- Added: this report, `research-engine/scripts/daytrade/`, and the rejected ideas in
  `docs/STRATEGY_RESEARCH_REGISTER.md`.
- Tests: none run. No runtime code changed. The repository copy of `mkengine.cjs`
  produces an engine identical to the one used for the replays, and `season.mjs` runs
  from the repository.
