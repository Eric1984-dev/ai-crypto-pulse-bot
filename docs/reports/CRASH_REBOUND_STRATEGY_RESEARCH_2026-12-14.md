# Crash Rebound 1h strategy: research, implementation, and switch to single-strategy mode (2026-12-14)

Paper trading only. `ENABLE_LIVE_TRADING=false` is unchanged. No migration and no schema change.

## Goal

The goal was to find a strategy that is profitable on the most recent 10 days of Bitvavo data (target: at least +€10 on a portfolio of about €2,000), and that is not a lucky fit to those 10 days.

## Data

- **Live portfolio context:** the PostgreSQL candles on the Pi (read-only), used for the 1m verification and the live portfolio state.
- **Public Bitvavo candles:**
  - 154 EUR markets at 15m (120 days) and 1h (240 days);
  - 12 large markets at 1h from November 2021 (44,640 bars per market).
- **Consistency check:** Bitvavo data matches the Pi database exactly on sampled closes (BTC and SOL, 15m).
- **"Last 10 days" window:** starts at 2026-12-03T23:00Z. In this window BTC fell from €54.3k to €37.8k (−30%) between December 3 and 5, rebounded to €46.9k on December 9, and then moved sideways.

## Families tested

All tests used 0.25% fee and 0.10% slippage per side, a 10% position size, and closed-candle signals only.

| Family | Result |
|---|---|
| Capitulation bounce, volume breakout, RS pullback, market flush, RSI(2), laggard reversion | Negative over history, or positive in the last 10 days by chance only (0–2 configurations positive in both periods) |
| Cross-sectional momentum rotation (2,560 configurations) | Best last-10-day configuration +€115.52, but it loses on average historically (−€8.4 per 10 days, −€291 without its top 3 trades). The BTC-filtered variant is historically positive but made 0 trades in the last 10 days. Rejected. |
| **Crash Rebound** (2,592 configurations, 5 years) | A robust region exists at a 20% BTC drawdown trigger; chosen (see below) |

## Crash Rebound rules (`3.3.0-crash-rebound`)

1. **Trigger:** BTC-EUR closes at least 20% below its 72-hour high. The strategy is then armed for 72 hours.
2. **Bounce confirmation:** the first green hourly BTC close at least 3% above the episode low opens the entry window. That window is 1 hour.
3. **Basket selection:** from 12 large, liquid coins (BTC, ETH, SOL, XRP, ADA, LINK, DOGE, LTC, AVAX, DOT, BCH, XLM), buy the 5 with the strongest rebound from their 73-hour low.
4. **Exits:**
   - 12% trailing stop from the high-water mark, checked on hourly closes;
   - 72-hour time stop;
   - 10% hard stop on cost basis, checked on 1m candles.
5. **Re-entry:** no new episode starts while any Crash Rebound position is open, and there is a 72-hour cooldown after an episode.

## Results

| Test | Result |
|---|---|
| Last 10 days, research engine (basket 5) | **+€74.48** (5 of 5 trades positive: XLM +34.38, XRP +15.55, DOT +10.09, SOL +8.93, LTC +5.52) |
| Last 10 days, **real bot engine** replayed hour by hour (`parity.mjs`) | **+€66.69**; triggered 2026-12-05 03:00 UTC at BTC −27.2%; all five positions exited on the 72-hour time stop |
| 5 years, basket 5 | +€253.52, 35 trades, profit factor 2.43, max drawdown 7.2% |
| 5 years, basket 9 | +€611, max drawdown 12.5% |
| Robustness | With a 12% trailing stop and a 10% hard stop, all 144 neighbouring variants were positive over history. 85% of them made at least €10 in the last 10 days. |
| 1m check, December episode | No stop was hit. The worst intratrade loss was DOGE −8.45% against the 10% hard stop. The largest pullback from a peak was 11.41% against the 12% trailing stop. |

These are the 5-year episodes (basket 5):

| Episode | BTC drawdown | Net |
|---|---|---|
| 2022-01-22 | −18.4% | −€16.56 |
| 2022-05-12 (LUNA) | −17.3% | +€67.36 |
| 2022-06-13 | −18.8% | −€44.94 |
| 2022-06-18 | −19.7% | +€142.41 |
| 2022-11-10 (FTX) | −23.4% | −€2.08 |
| 2024-08-05 | −19.7% | +€18.84 |
| 2026-02-06 | −19.7% | +€88.49 |
| 2026-12-05 | −27.2% | +€74.48 |

Note: the episode table lists the drawdown at the moment of entry, after the bounce. That figure can be smaller than the 20% trigger.

## Limitations, stated honestly

- **The strategy is idle most of the time.** It found about 1.5 episodes per year, and the bot makes no trades between crashes. This is the expected behaviour, not a fault.
- **Small sample:** only 8 episodes in 5 years, and the result per episode varies widely.
- **Deviations from the standard paper rules, for this strategy only:**
  - 10% hard stop (standard is 5%);
  - 5 positions (standard per-strategy limit is 3);
  - exempt from the 24-hour loss cooldown.

  The global limits still apply: 9 positions, 10% position size, daily and portfolio drawdown limits, emergency stop, and the 60-minute cooldown.
- **The daily drawdown limit of 5% can block entries on a crash day** if the portfolio is already down that day.
- Exits are evaluated on hourly closes, so the time-stop moment can differ slightly from the research.
- The basket is a fixed list, intersected with the watched markets.

## Single-strategy mode

At the operator's request, Crash Rebound is now the only active strategy.

- Each strategy has an `active` flag. `ACTIVE_PAPER_STRATEGY_VERSIONS` is `["3.3.0-crash-rebound"]`.
- Inactive strategies (EMA 1h, Donchian 1h, XSMOM daily, Mean Reversion 15m, Inventory Scalper 5m) no longer write decisions. They only keep evaluating a position they still hold, so its exits keep working until it is closed. Their code and tests remain, so they can be compared or re-enabled later.
- The dashboard shows only Crash Rebound.
- Decision volume drops from about 157 markets × 6 strategies per run to the 12 basket markets.

## Analytics page

- The page now uses the dashboard theme and a cleaner layout: four key figures, collapsible details, charts, strategy results and markets.
- **Why it sometimes failed to load:**
  - The Pi reads up to 1.26 million AI decision rows (1.2 GB) on a slow disk. With a cold cache, a single read-only query took 0.7–1.3 s plus up to 1.4 s of planning time, and there are seven of them in sequence.
  - The Chart.js CDN script blocked `analytics.js`.
- **Fixes:**
  - a 25-second request timeout, with one automatic retry on timeout, network error and 502/503/504;
  - a 15-minute session cache, so the last data is shown immediately;
  - Chart.js is loaded only when there is a chart to draw.

  The clean database reset and the much smaller decision volume should remove most of the server-side delay. This is not yet measured.

## Clean restart

`raspberry-pi/sql/reset-system-paper-data.sql` gains the option `--set=keep_market_data=on`. With it, the reset clears all trading history and keeps market snapshots, candles and candle gaps, so Crash Rebound has its 72-hour history immediately. See `raspberry-pi/docs/paper-trading-reset.md`.

## Reproducing the research

See `research-engine/scripts/crash-rebound/README.md`.

## Tests

Focused tests pass:

| Area | Tests |
|---|---|
| Pi engine, analysis and Crash Rebound | 39/39 |
| Adjacent Pi backend (service, repositories, exit policy, runtime cycle, reset) | 181/181 |
| Reset SQL | 4/4 |
| Frontend | 104 passed, 0 failed |

`scripts/validate-project.js` passed. Full suites were not run.
