# Trend Pullback 1h Strategy Research (2026-12-14)

Status: paper trading, version `3.5.0-trend-pullback`, active next to Crash Rebound
(`3.3.0-crash-rebound`) and Deep Dip (`3.4.0-deep-dip`). No database migration.

## Goal

Crash Rebound and Deep Dip wait for crashes, so the bot trades only a few times a month.
The operator asked for a third, momentum-style strategy that trades more often, earns
small profits, and is profitable in a replay of the last year and the year before.

## Data and costs

- Bitvavo public 15-minute candles for the watched EUR markets: 2025-11 to 2026-12-14
  ("2026", 154 markets) and 2024-11-15 to 2025-12-20 ("2025", 154 markets). 1-hour and
  daily candles are aggregated from them, as the exchange does.
- Costs as in paper trading: 0.25% fee and 0.10% slippage on each side (about 0.7% per
  round trip). Signals use closed candles only; entries fill at the next price.
- Final check: a replay of the real engine code (`analyzePaperStrategies`) with the
  Risk Manager limits (10% notional, €1,100 shared budget, 1-hour and 24-hour loss
  cooldowns, 4 positions) and live spreads taken from one Bitvavo order book.

## What did not work

| Idea | Result |
|---|---|
| Breakout above the 24–168-hour high with a volume spike (216 variants: trailing, target and EMA exits, with and without a BTC filter) | Profit factor 0.8–1.1; no variant profitable in both years |
| Pullback without a market filter | 1 of 432 variants profitable in both years |
| Pullback with RSI up to 40–42 | Mostly negative: a shallow dip is no edge after 0.7% costs. RSI 38 was mixed in the research model but profitable in both years of the real-engine replay (see below). |

Short-term momentum on its own loses after costs. It only pays when the whole market
cooperates and the coin has a real dip.

## The strategy

Buy a short dip in a coin that is already rising strongly, but only while Bitcoin is in
an uptrend.

- **Momentum:** the latest hourly close is at least 10% above the daily close seven
  closed days back.
- **Trend:** the latest hourly close is above the EMA20 of the closed daily closes.
- **Pullback:** the hourly Wilder RSI14 is 38 or lower and falling.
- **Regime:** BTC-EUR's latest hourly close is above its 144-hour simple average.
- **Liquidity:** at least €200,000 turnover in the previous 24 hourly candles and a live
  spread of at most 0.25%. The shared 20-day median daily turnover filter is replaced by
  this gate (see below).
- **Ranking:** the strongest seven-day riser first; at most 4 positions.
- **Exits:** a 4% trailing stop on closed hourly closes, starting at the entry price; a
  144-hour time stop; a 6% hard stop in the exit policy (1-minute candles).

All inputs fit in the 150 candles per interval that the engine loads. The first research
version used a 1-hour EMA200 and a 168-hour return, which the engine cannot compute; the
replacements above (daily EMA20, daily close seven days back, BTC 144-hour average) were
tested before the engine was changed.

### Why the turnover filter is replaced

The first real-engine replay missed the largest winners (HBAR, GLMR, OGN, LISTA, NOM,
SUPER). All of them were excluded with `LOW_DAILY_TURNOVER`: smaller coins whose 20-day
median turnover is below €100,000 until they wake up. Momentum pays most in exactly those
coins. Trend Pullback therefore uses its own 24-hour turnover and spread gate. Stablecoins,
new listings (fewer than 50 daily candles) and stale or invalid data stay excluded.

## Research model (simplified simulation)

€200 per trade, at most 4 positions, with the first research parameters (rise 11%, RSI 36);
the final values were chosen later in the real-engine replay.

| Window | Trades | Net | Profit factor | Win rate | Max drawdown |
|---|---|---|---|---|---|
| 2026 (2025-12-14 → 2026-12-14) | 41 | +€178.89 | 2.23 | 49% | €53 |
| Last 30 days | 5 | +€6.55 | 1.25 | 40% | €21 |
| 2025 (2024-12-20 → 2025-12-14) | 59 | +€153.25 | 1.63 | 42% | €87 |

The average winner was about +8% and the average loser about −3.5%, with holds of about
30 hours. Every one of the 36 exit combinations around the chosen point (RSI 34–38 ×
trailing stop 3–6%, and hard stop 4–10% × maximum hold 48–192 hours) was profitable in both
years.

## Real-engine replay

The replay runs the real engine (see Reproduce). Two fixes came out of it:

- My first replay script did not debit cash on a buy, which inflated position sizes and
  hid winners behind the budget limit. Fixed before any result below.
- The turnover filter change described above.

### Robustness (one rule changed at a time, from rise 11% / RSI 36 / trail 4%)

| Variant | 2026 trades | 2026 net | 2025 trades | 2025 net |
|---|---|---|---|---|
| Base (rise 11, RSI 36) | 28 | +€23.71 | 30 | +€70.52 |
| RSI 34 | 24 | +€16.28 | 20 | +€50.98 |
| RSI 38 | 40 | +€58.53 | 48 | +€193.60 |
| Rise 9% | 34 | +€101.04 | 38 | +€65.86 |
| Rise 13% | 25 | +€41.28 | 25 | +€68.49 |
| Rise 15% | 25 | +€41.28 | 21 | +€8.22 |
| Trailing stop 3% | 37 | +€16.35 | 31 | −€15.69 |
| Trailing stop 5% | 27 | +€22.68 | 30 | +€39.79 |
| Trailing stop 6% | 26 | −€11.85 | 30 | −€0.05 |
| Hard stop 8% | 28 | +€23.57 | 30 | +€66.07 |
| Hard stop 10% | 28 | +€23.57 | 30 | +€71.56 |
| BTC 72-hour average | 26 | +€9.08 | 19 | +€46.47 |
| BTC 120-hour average | 27 | +€21.00 | 27 | +€20.71 |
| Daily EMA10 | 26 | +€45.70 | 35 | +€54.78 |
| Daily EMA30 | 28 | +€23.71 | 30 | +€42.51 |
| Maximum hold 72 hours | 29 | +€23.33 | 30 | +€12.40 |
| Spread up to 0.40% | 31 | +€45.36 | 30 | +€70.52 |

14 of 16 variants are profitable in both years. The trailing stop is the sensitive rule:
3% and 6% fail, 4% and 5% work.

### Combinations of RSI and rise (trailing stop 4%)

| RSI ≤ | Rise ≥ | 2026 trades | 2026 net | 2025 trades | 2025 net |
|---|---|---|---|---|---|
| 36 | 10% | 30 | +€83.70 | 34 | +€64.05 |
| 37 | 10% | 40 | +€99.27 | 42 | +€15.87 |
| **38** | **10%** | **44** | **+€136.10** | **52** | **+€182.18** |
| 38 | 8% | 57 | +€109.66 | 60 | +€101.92 |
| 38 | 9% | 50 | +€126.22 | 57 | +€123.86 |
| 38 | 12% | 37 | +€64.05 | 45 | +€185.75 |
| 40 | 10% | 67 | +€76.02 | 78 | +€81.27 |
| 38 (trail 5%) | 10% | 41 | +€27.00 | 49 | +€85.89 |

All eight are profitable in both years. RSI 38 with a 10% rise sits in the middle of this
plateau and is the chosen setting.

### Final setting (rise 10%, RSI 38, trailing stop 4%)

| Window | Trades | Net | Profit factor | Win rate | Max drawdown | Average hold |
|---|---|---|---|---|---|---|
| 2026 (2025-12-14 → 2026-12-14) | 44 | +€136.10 | 1.83 | 43% | 4.2% | 42 h |
| Last 30 days | 3 | −€27.04 | — | — | — | — |
| 2025 (2024-12-20 → 2025-12-14) | 52 | +€182.18 | 1.86 | 40% | 4.3% | 36 h |

- Exits in 2026: 37 trailing stops (+€192), 2 time stops (+€8), 5 hard stops (−€64).
- Average winner €15.76, average loser −€6.53 (2026); €18.72 and −€6.80 (2025).
- Months in 2026: Jan +2, Mar −1, Apr −2, May −27, Jun −3, Jul −21, Aug +32, Sep +225,
  Oct −42, Nov −27.
- Months in 2025: Jan −57, Mar −19, Apr +44, May +41, Jun +4, Jul +145, Aug +44, Sep +15,
  Oct −11, Nov −23.
- The median trade loses about €1.50–€2. Without its three best trades, 2026 is −€49.22
  and 2025 is +€39.52.

## Risks and limits

- This is not a "small win every day" strategy. It trades about once a week, loses a little
  on most trades, and earns from the coins that keep running. The last 30 days were
  slightly negative (3 trades, −€27.04).

- Most of the profit comes from a few large winners in rising months (for example HBAR
  +32% in September 2026). Many months are slightly negative. This is a trend strategy:
  it loses small amounts often and wins large amounts rarely.
- The strategy buys nothing while BTC is below its 144-hour average, so bear phases are
  quiet by design.
- Spreads came from one order book. A coin with a wide spread today may have had a narrow
  one in the past, and the reverse.
- The trailing stop is checked on hourly closes. A fast drop inside an hour is only caught
  by the 6% hard stop.
- The three active strategies share the €1,100 regular budget, so at most about four
  positions are open at once in total.

## Reproduce

```bash
DATA_DIR=<folder with MARKET_15m.json files> BOOK=<_book.json> \
  FROM=2025-12-14T00:00:00Z TO=2026-12-14T00:00:00Z \
  node research-engine/scripts/trend-pullback/replay.mjs
```

`RULES='{"maxRsi":38}'` replays a copy of the engine with other rules. Data can be fetched
with `research-engine/scripts/deep-dip/fetch-data.mjs`.
