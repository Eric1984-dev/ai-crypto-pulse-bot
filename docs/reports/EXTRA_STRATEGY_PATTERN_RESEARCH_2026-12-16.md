# Research: patterns for an extra strategy in the current market (2026-12-16)

## Question

The three active strategies (Crash Rebound, Deep Dip, Trend Pullback) have run since
2026-12-14 without a trade. The operator asked whether the stored data shows patterns for
an extra strategy that would give good trades in the current market. No production code was
changed.

This report continues [the last attempt](LAST_ATTEMPT_STRATEGY_RESEARCH_2026-12-15.md).
It tests ideas that are not in the [register](../STRATEGY_RESEARCH_REGISTER.md).

## Answer

- **No idea qualifies yet.** One lead is worth a follow-up: a **BTC compression breakout**.
  It is not armed today.
- **The three strategies are not broken.** The crash of 3–5 December (BTC €54.9k → €39.9k)
  happened before they went live on 14 December. A replay of the real engine over that window
  gives trades and profit (below). Since 14 December the market has been in a post-crash
  range, where none of the three rules should fire.
- The database holds too little history for strategy research: 1d candles since 2026-07,
  15m/1h since 2026-11-24, 1m/5m since 2026-11-25. Decisions are all `HOLD`/`WAIT` since
  2026-12-14; scanner events are only provider errors; positions and trades are empty. The
  research therefore used public Bitvavo candles (two years, 15m, all EUR markets).

## Why no trades yet

| Check | Result |
|---|---|
| BTC close 2026-12-14 | €42,550. Down 22% from €54.9k on 1 Dec; low €39.9k on 5 Dec. |
| Crash Rebound | Needs BTC ≥20% below its 72-hour high. It is about 6% below the 72-hour high now. Decisions: 5,124 × `NO_TRIGGER`. |
| Trend Pullback | Needs BTC above its 144-hour average. Decisions: 413 × `REGIME_OFF`, 393 × `NO_SIGNAL`. |
| Deep Dip | Needs a coin −18% in 12 hours. 395 × `NOT_CLOSE`, 10 × `WATCHING`, 2 × `WIDE_SPREAD`. |

Real-engine replays over the crash (data to 2026-12-14, current rules, 15m / 1h candles):

| Strategy | Window | Trades | Result |
|---|---|---|---|
| Crash Rebound | episode of 2026-12-03 | 5 positions, 5–8 Dec | +€74.48 |
| Deep Dip | 2026-11-01 → 12-14 | 6 trades, 5 targets hit | +€55.74, PF 23.0 |
| Trend Pullback | 2026-11-01 → 12-14 | 6 trades | −€5.69, PF 0.84 |

So the strategies would have traded in that crash. They are built for rare large moves; a
quiet market after the move gives no signal.

## Method

- Data: Bitvavo public 15m candles for all EUR markets, 2024-09 → 2026-12-15, plus the
  5-year 1h series of 12 large coins (2021-11 → 2026-12). Archived in
  `D:\GIT\Bots\_research-data\bitvavo-candles` (outside the repository).
- Costs: 0.25% fee and 0.10% slippage per side. Entry at the next 15m open after the
  signal bar. Stops, targets and trailing stops are checked on 15m highs and lows; a stop
  has priority within a bar.
- Universe: 30-day median daily turnover ≥ €300k, at least 50 days of history. Stablecoins
  excluded.
- Portfolio: €200 per trade, at most 5 open positions.
- Year 1: 2024-12-20 → 2025-12-14. Year 2: 2025-12-14 → 2026-12-15.
- Qualification follows the register: positive in both years, real-engine replay,
  positive neighbours, not dependent on a few trades.
- Multiple testing: about 480 configurations were run. A few positive results are
  expected by chance, so only broad support across neighbours counts.

## Overview of the families tested

"Positive both" = configurations (family × exit rule) positive in both years with at least
8 trades each year. "Mean net" = average net return per trade over all signals, averaged
over configurations (the null row shows the drift of simply buying).

| # | Pattern | Configs | Positive both | Mean net 2025 / 2026 | Verdict |
|---|---|---|---|---|---|
| F1 | Capitulation hammer (new 20/55-day low, long lower wick, volume spike) | 72 | 0 | −3.8% (both years) | Rejected |
| F2 | Failed breakdown (reclaim of a 20/55-day low) | 36 | 0 | −2.8% | Rejected |
| F3 | Narrow-range day, breakout above EMA20 | 36 | 2 | −0.7% | 15 + 32 trades; without top 3: negative |
| F4 | 3–5 red daily candles, then buy | 81 | 6 | −0.8% | Positive ones lose without top 3 in 2026 |
| F5 | Breadth washout (share of coins below EMA20), buy majors | 36 | 0 | −0.9% | Rejected |
| F5b | Breadth washout (share with RSI<30), buy lowest RSI | 36 | 0 | −3.1% | 5 years: +€155…+€130 in 2022–25, −€370 in 2026 |
| F6 | Breadth thrust (below 15% → above 50%) | 27 | 0 | too few trades | Rejected |
| F7 | Coin/BTC ratio z-score ≤ −2…−3, green day | 54 | 0 | −1.0% | Rejected |
| F8 | Retrace after a parabolic move (+50/100% in 21d, −20/30% from peak) | 36 | 0 | −4.2% | Rejected |
| F9 | BTC −4/−6/−8% day, buy majors | 54 | 0 | −4.0% | Rejected |
| F10 | Post-crash base: BTC breaks the 3-day high after a ≥15/20% fall | 18 | 0 | −3.1% | Rejected |
| F11 | Daily RSI<25/30/35 on a green day while BTC RSI ≥40 | 27 | 5 | −0.4% | 10–17 trades a year; negative without top 3 |
| F12 | Relative-strength leaders while BTC is below its 50-day average | 36 | 0 | 0.0% / −4.5% | Rejected |
| F13 | **BTC 7-day squeeze breakout, buy majors** | 36 | **28** | **+1.6% / +0.6%** | **Lead, see below** |
| F14 | Lowest-volatility coins above SMA50, weekly | 18 | 0 | 0.0% / −8.4% | Rejected |
| F15 | Big green day (+8/12%, close in top 25%, volume ≥2–4×) continuation | 36 | 3 | −1.0% / 0.0% | Tiny and negative without top 3 |
| F16 | Weekly close above the prior-week high | 9 | 1 | −1.4% / +0.9% | Rejected |
| F17 | Null: buy the 40 most liquid coins every Sunday | 9 | 0 | −1.8% / −0.9% | The drift to beat |

The same families on 5 years of 1h data for 12 large coins (annual P&L by calendar year)
showed no family that is positive in every year. The closest, F5b, lost €370 in 2026 after
four positive years. That agrees with the earlier finding that "market flush" ideas fail in
the current year.

## The one lead: BTC compression breakout (F13)

**Signal (daily bars, UTC).** BTC's high-to-low range over the previous 7 days is at most
6% (a quiet market), and BTC then closes above its previous 5-day high. Buy the 5 most
liquid coins at the next open. At most one signal per 7 days.

**Why it is plausible.** After a quiet period, a breakout often starts a larger move. It does
not need a fall, so it covers the situation that the three active strategies miss.

**Evidence (event level, every event is one basket of 5 coins, after costs).**

| Data | Events | Mean | Wins | Mean without best event | Mean without best 3 |
|---|---|---|---|---|---|
| 2 years, all markets, 5 days, stop 6% | 19 | +1.75% | 58% | +0.28% | −0.81% |
| 5 years, 12 majors, 5 days, stop 6% | 40 | +2.16% | 55% | +1.49% | +0.71% |
| 5 years, 12 majors, 10 days, stop 6% | 40 | +3.67% | 57% | +3.08% | +1.86% |
| 5 years, 0.20% slippage per side, 5 days | 40 | +1.96% | 53% | +1.29% | +0.52% |

- By year (5 years, 12 majors, 5 days, stop 6%, €200 per trade): 2022 −€147, 2023 +€415,
  2024 +€264, 2025 +€169, 2026 +€197; total +€897 on 190 trades. The bear year 2022 is the only
  negative one.
- Neighbours: a range limit of 5–6% works best; at 7–8% the edge falls to +0.4–0.9% per
  event and is gone without the best trades. The breakout lookback of 3, 5 or 10 days
  changes little. Longer holds (10 days) are better than 2 days.
- Basket size matters: BTC alone is weaker (+0.7% in 5 days, 5 years); 5 coins are better
  than 1 or 2.
- In the 2-year all-market set, one event decides the result: 2026-08-18, +28%.
  Without it the mean falls to +0.3%. In 2025 and 2026 combined, 7 of 19 events lost 1–7%.

**Why it does not qualify yet.**

1. No real-engine replay: it was not added as a fourth strategy to a copy of
   `analyzePaperStrategies`. Slot and budget competition with Trend Pullback is untested
   (the earlier EMA test lost most of its gain to that).
2. On the two-year data it fails the top-trade rule (mean without the best 3 events is −0.8%).
   It passes on five years, but that data has only 12 coins.
3. About 8 events a year. It would not make the bot active every day.
4. About 480 configurations were tried; the signal's threshold structure (tighter is better)
   is the main protection against a lucky fit.

**State today.** BTC's 7-day range is about 12–18%, not ≤6%. The signal is not armed. It needs
about 7 quiet days first, so it cannot fire before around 2026-12-22.

## What the data does not support

- Reversal after small dips, candles patterns (hammer, failed breakdown), RSI or ratio
  extremes: negative or too rare, and negative without the top trades.
- Buying relative strength or low volatility in a market below its 50-day average: negative.
- Breadth washouts: worked in 2022–2025, lost heavily in 2026.
- Costs decide: the null (buy any liquid coin) loses 0.9–1.8% per trade.

## Recommendation

1. Do not add a strategy now. No candidate meets the register's rules.
2. If the operator wants one more attempt, build **F13 as a fourth strategy in a copy of the
   real engine** and replay both years with the shared €1,500 budget. Accept it only if
   the portfolio gain is positive in both years, the drawdown stays near the baseline, and
   Trend Pullback does not lose its slots.
3. Let the live strategies run. A trade is expected when BTC falls ≥20% again, a coin drops
   18% in 12 hours, or BTC rises back above its 144-hour average.

## Files

Candle archive: `D:\GIT\Bots\_research-data\bitvavo-candles` (see its README). Scripts:
`D:\GIT\Bots\_research-data\scripts-2026-12-16`. Neither is part of the repository.
