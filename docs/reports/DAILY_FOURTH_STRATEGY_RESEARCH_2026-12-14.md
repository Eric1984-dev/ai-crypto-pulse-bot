# Research: a fourth strategy with near-daily trades (2026-12-14)

## Question

Is there one additional paper strategy that trades nearly every day and adds about €1 per
day, next to Crash Rebound, Deep Dip and Trend Pullback?

## Answer

No candidate qualified, so no strategy was added. Instead, positions grew from 10% to 15% and the shared entry budget from €1,100 to €1,500. The trades stay the same; profit and drawdown grow by about 1.5× in the replay (see Position size and budget).

## Method

- **Data:** Bitvavo 15m candles for the currently listed markets in two separate years.
  - 2025: 2024-12-20 → 2025-12-14.
  - 2026: 2025-12-14 → 2026-12-14.
- **Spreads:** taken from an order-book snapshot.
- **Costs:** 0.25% fee + 0.10% slippage per side, as the project rules require.
- **Stage 1, fast portfolio model.** Each family was screened in a 15m portfolio model:
  - decisions at the close, fills at the next open;
  - hard stops inside the bar;
  - a 24-hour cooldown after a loss.
- **Stage 2, state miner.** It measured the net 24-hour and 72-hour forward return of 15
  binned market states, singly and in pairs.
- **Stage 3, real-engine replay.** The best candidate was patched into a copy of
  `paper-strategy-engine.mjs` and replayed with all active strategies and the Risk
  Manager limits (`research-engine/scripts/daytrade/replay.mjs`).
  - The replay universe was widened to coins down ≥6% in 24 hours.

## Baseline (active three strategies, real-engine replay)

| Year | Trades | Net | PF | Max DD |
|---|---|---|---|---|
| 2025 | 93 | +€295.90 | 1.70 | 4.3% |
| 2026 | 81 | +€424.13 | 2.58 | 6.3% |

That is €0.81 and €1.16 per day.

## Families screened in the fast model

"Both +" counts the settings that were positive in both years.

| Family | Both + | Verdict |
|---|---|---|
| Lead-lag (BTC up, alts lagging) | 1 / 192 | rejected |
| Idiosyncratic underperformance vs BTC | 0 / 216 | rejected |
| Daily drop in large coins | 2 / 144 | rejected, neighbours negative |
| Streak of red hourly closes | 4 / 144 | rejected, too few trades |
| Big flash candle | 0 / 324 | rejected |
| Momentum with time exits (30-day leaders) | 0 / 17 | rejected, about −€550 per year |
| Daily RSI2 < 5 above the 50-day SMA | 15 / 48 | robust but €0.05–0.20/day at 0.03–0.05 trades/day |
| Oversold rebound (24 h ≤ −x%, hourly RSI < 25, time exit) | 93 / 216 at x ≥ 10 | see below |

Oversold rebound results:

- **Cliff at x ≤ 8–9%:** negative in both years.
- **Idiosyncratic oversold** (coin down but BTC flat): negative.
- **Oversold during a market flush** (BTC 24 h ≤ −3%): 8 of 8 positive per group in the
  fast model, 0.1–0.3 trades/day.

## Real-engine replay of the oversold candidate

Version `3.6.0` was used as a placeholder.

**Rules of variant A:**

- 1h candles, coin down ≥10% in 24 hours.
- Hourly RSI14 < 25.
- BTC down ≥3% in 24 hours.
- 24-hour turnover ≥ €5M, spread ≤ 0.25%.
- No target, 72-hour time stop, 15% hard stop, at most 3 open.

| Variant | 2025 portfolio | Δ vs baseline | 2026 portfolio | Δ vs baseline |
|---|---|---|---|---|
| A | +€479.52 | +€183.62 | +€377.97 | −€46.16 |
| A2: BTC ≥5% | +€415.31 | +€119.41 | +€251.83 | −€172.30 |
| A3: at most 2 open | +€348.73 | +€52.83 | +€409.58 | −€14.55 |
| A4: 48-hour time stop | +€103.28 | −€192.62 | +€367.01 | −€57.12 |
| B: no BTC filter, €1M | +€238.98 | −€56.92 | +€193.34 | −€230.79 |
| C: x12, +8% target, 25% stop, 48 h | +€225.87 | −€70.03 | +€422.94 | −€1.19 |

**Why it fails in the portfolio:**

- It fires on the same crash moments as Deep Dip and Crash Rebound and takes their slots
  and budget:
  - Deep Dip fell from +€151 to +€74–95 in 2025.
  - Crash Rebound fell from +€105 to +€47–70 in 2026.
- Max drawdown rose from 4–6% to 8–14%.
- No variant improved both years, and the neighbours are unstable.

### Same portfolio, separate pool for the new strategy

Setup:

- The new strategy got its own slots and budget inside the same €2,000 portfolio.
- The active three kept 7 slots and €1,100.
- At most 9 positions in total, with the shared daily drawdown stop and cooldowns.

| Variant | 2025 Δ | 2026 Δ | Max DD 2025 |
|---|---|---|---|
| A, 2 slots / €400 | +€33.32 | −€18.48 | 10.7% |
| A, 3 slots / €600 | +€158.42 | +€6.43 | 9.2% |
| 48-hour time stop, 2 slots / €400 | −€226.98 | −€18.51 | 13.9% |
| C, 2 slots / €400 | −€35.34 | +€11.30 | 9.1% |

Deep Dip still lost trades (2025: 27 → 17–20). Both strategies want the same coin at the
same time; the oversold signal comes first, and the shared drawdown stop then blocks more
entries.

- Only one variant was positive in both years, by +€6 in 2026.
- Its neighbours were negative.
- It traded about 0.1–0.15 times a day.

It does not qualify.

## Limit-order (maker) execution

Bitvavo's base tier charges 0.15% maker and 0.25% taker on EUR markets, and 0.05% on
USDC markets (bitvavo.com/en/fees, checked 2026-12-14). The question was whether limit
orders make the active strategies better, or make frequent signals viable.

### Execution model

- **Buy limit:** half the spread below the last 15m close. It fills only when a later bar
  trades at least 0.05% through the limit.
  - Fill at the limit, 0.15% fee, no slippage.
  - If it does not fill in the window, it is cancelled. The next cycle may place it again.
  - The stop is checked on the fill bar.
- **Strategy SELL:** a limit half the spread above the close. If it does not fill in the
  window, it becomes a market order.
- **Hard stops:** always market orders.
- **Optimism:** the fill check also counts the first 5 minutes of the bar, before the order
  existed. The model therefore favours limit orders slightly.

### Active three strategies, real-engine replay

| Execution | 2025 | 2026 | Buy fills |
|---|---|---|---|
| Market orders (baseline, reproduced exactly) | +€295.90 | +€424.13 | 100% |
| Limit buy, market sell, 15 min | +€189.65 | +€317.65 | 70–78% |
| Limit buy and sell, 15 min | +€187.84 | +€220.96 | 68–79% |
| Limit buy and sell, 1 hour | +€172.00 | +€230.36 | 84–88% |
| Market buy, limit sell, 15 min | +€281.88 | +€270.10 | 100% |
| Limit buy with market fallback, limit sell | +€257.18 | +€241.10 | 70–83% |
| Limit at the last close (no offset), 15 min | +€224.16 | +€251.96 | 73–88% |

All six limit-order variants are worse in both years, by −€14 to −€124 in 2025 and −€107
to −€203 in 2026.

- **Buy side (adverse selection):** an unfilled buy is the trade that bounced at once,
  which is often the best one.
- **Sell side:** Trend Pullback's exits happen in falling markets. A sell limit above the
  price then does not fill, and the market fallback is worse. Trend Pullback fell from
  +€180.71 to +€21.95–43.97 in 2026.

### Frequent signals at lower costs (fast model)

Average over the grid, per year:

| Family | Limit orders, 0.15% | USDC cost, 0.05% + 0.05% | Zero cost |
|---|---|---|---|
| Resting bid below the price (about 1/day) | −€467 / −€383 | n/a | −€237 / −€215 (maker, 0% fee) |
| Oversold 4–8% | −€355 / −€119 | −€212 / −€8 | −€105 / +€69 |
| Red-hour streak | −€411 / −€373 | −€225 / −€220 | −€75 / −€93 |
| Momentum | −€476 / −€572 | −€281 / −€420 | −€171 / −€308 |
| Residual vs BTC | −€632 / −€264 | −€375 / −€122 | −€235 / +€1 |

Frequent signals have no gross edge. Even at zero cost they average around zero or below,
so a cheaper fee tier or the USDC markets cannot make them profitable.

### Verdict

Keep market-order execution and the current paper cost rule (0.25% fee + 0.10% slippage
per side). Limit orders lower the result of the active strategies, and they do not create
a viable frequent strategy.

## Other routes considered

- **Non-EUR markets.** Bitvavo lists 11 USDC markets, all for coins that already have an
  EUR market. Triangular arbitrage (EUR → USDC → coin → EUR) costs three taker legs, about
  1% in paper costs, against price gaps far smaller than that. A 5-minute cycle cannot
  catch them either.
- **A larger universe.** 104 EUR markets turn over ≥ €100k a day. Most of the 35 not yet
  tracked are new listings, which the engine excludes for their first 50 days.

## Listing effect

**Data.**

- The first daily candle of every EUR market came from the Bitvavo API, which returns
  1,440 days at most. That gives 307 real listings between 2023-01 and 2026-12.
- Hourly candles cover each listing's first 60 days, and 5-minute candles its first 48 hours.

**How new listings move.** Median price relative to the close of the first hour:

| After | 1 day | 3 days | 1 week | 30 days | ~58 days |
|---|---|---|---|---|---|
| Median | −1.3% | −4.0% | −8.5% | −17.2% | −25.2% |

The drift is the same in 2023, 2024, 2025 and 2026.

**Ways to buy, after 0.7% cost.** None works.

- **Fixed entry and exit times.** Buy 1 hour to 7 days after the listing and sell 1 to 30
  days later: the mean is −1.8% to −8.6%.
- **Buying the fall from the high.** Buy after a 30–60% fall from the post-listing high:
  −5.5% to +1.1%, with a negative median and a 32–45% win rate.
- **Buying 5–10 minutes after the open.** The mean looks large (+26% after one hour), but
  it comes from bad prints, such as HFT-EUR at €0.38 → €25 and CSPR-EUR at €0.033 → €0.24.
  Trimmed of the 5% extremes on each side, it is −1.5% to +0.8%. The median is negative,
  with a 37–42% win rate.

Listings that were later delisted are missing from the data, so the true drift is
probably more negative.

**Real-engine replay of a longer exclusion of new listings.**

- The exclusion used real listing dates.
- 70 days changes nothing.
- 90 days: 2026 +€428.71 against +€424.13.
- 120 and 180 days: 2026 +€419.79.
- 2025 is the same in all cases.

Only DOS-EUR was affected, because the watched universe holds few young coins. Not
adopted.

## Top gainers and early pump signals

**After a 24-hour gain.** Buying a liquid coin (≥ €1M turnover a day) at the next 15m open
after the gain, both years:

| 24-hour gain | Median after 24 h | Win rate |
|---|---|---|
| 10–20% | −1.3% to −2.6% | 36–40% |
| 20–30% | −4.0% to −6.7% | 30–34% |
| 30–50% | −9.8% to −11.7% | 22–23% |
| 50% or more | −15% to −20% | 13–28% |

**Early signals with target and stop exits.** Tested signals:

- an hourly rise of ≥ 2%, 4% or 8%;
- hourly volume ≥ 3× or 10× the weekly average;
- a breakout above the 7-day high;
- a quiet or an already-rising prior 24 hours.

Exits went from +3%/−3% to +20%/−10%.

Only one cell was positive in both years: breakout with volume ≥ 3×, +10% target, 5% stop.
It made +0.07% and +0.20% per trade, which is zero in practice. Other cells flip sign
between years. After such a signal only 10–20% of coins reach +10% within 24 hours.

A test with 1-minute candles (entry 1–2 minutes after the start) is reported separately.

## Position size and budget (real-engine replay, active three strategies)

| Size, budget | 2025 | 2026 | Max DD 2025 / 2026 | Trades |
|---|---|---|---|---|
| 10%, €1,100 (old) | +€295.90 | +€424.13 | 4.3% / 6.3% | 93 / 81 |
| 10%, €1,500 | +€293.80 | +€477.91 | 4.3% / 6.3% | 93 / 83 |
| 15%, €1,100 | +€370.25 | +€432.32 | 6.1% / 8.3% | 88 / 76 |
| **15%, €1,500 (adopted)** | **+€446.37** | **+€574.48** | **6.4% / 9.0%** | 93 / 81 |
| 20%, €1,500 | +€545.75 | +€589.64 | 7.6% / 10.9% | 88 / 76 |

- **Adopted: 15% with €1,500.** It takes the same trades as before, and profit and
  drawdown both scale by about 1.5×.
- **15% with €1,100:** the budget blocks entries (120 in 2026).
- **20%:** the €1,500 budget blocks Trend Pullback, and in 2026 it adds only €15 over 15%
  for a 10.9% drawdown.

The operator adopted 15% and €1,500 on 2026-12-14.

## Conclusions

- At 0.7% round-trip cost, frequent signals lose money. Every family that trades daily
  was negative in at least one year.
- The positive edges all sit in the same rare extreme states (crashes, deep dips, dips in a
  strong trend). The three active strategies already harvest them. A fourth strategy on
  the same states does not add trades on other days; it competes for the same moments.
- The active three already average about €1 per day over the two years, with roughly two
  trades per week.
- Survivorship bias: the data holds only markets that are still listed, so dip-buying
  results are biased upward. That makes a rejection more certain, not less.

## Re-test only if

- a new market regime (for example a long sideways or bull period) enters the data.

Lower costs, maker fills and a separate slot pool were tested and do not change the
verdict.

## Follow-up

The last research round (indicators, ranking model, minute data, USDC triangle) is in
[last attempt research](LAST_ATTEMPT_STRATEGY_RESEARCH_2026-12-15.md).
