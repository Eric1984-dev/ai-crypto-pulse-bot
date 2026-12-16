# Research: a strategy for the regime of the last 30 days (2026-12-16)

## Question

Can a strategy be fitted to the last 30 days on the watched markets, and be used only while
that market regime is recognised? No production code was changed. Continues
[the pattern research of the same day](EXTRA_STRATEGY_PATTERN_RESEARCH_2026-12-16.md).

## Answer

There is a **regime-gated candidate: "Relief-Rally Laggard"**. It is not ready to implement.
It wins in the last 30 days, in older periods with the same regime and in 2022, and it
loses money outside the regime in all 36 neighbouring settings. But the edge is small, and the
last 30 days are its weakest test (second half of the window: −€16).

## 1. The regime

Fingerprint of BTC on daily closes (known at the previous day's close):

- 30-day return ≤ −12%;
- close ≥ 20% below the 60-day high;
- close below the 50-day average;
- 14-day volatility of daily returns ≥ 2%.

On 2026-12-13: 30-day return −28.5%, 41% below the 60-day high, below SMA50, volatility 5.8%.
The flag has been on every day from 2026-12-03 to 2026-12-14.

This regime is not rare: 222 of 1,805 days in five years (12%), in 17 episodes: Jan–Feb 2022,
May–Jul 2022, Nov 2022, Jul 2024, Feb–Mar 2025, Nov–Dec 2025, Feb 2026, Jun 2026 and
Nov–Dec 2026. That gives older periods to test on.

## 2. Method

- Fit window W: 2026-11-15 → 2026-12-15, the 96 watched markets with 15m history and
  at least €200k 24-hour turnover.
- Validation V: every other day of the same regime from 2024-09 to 2026-11-14, same markets.
- Extra test: 2022 (regime days) on the 12 large coins, 1h bars. Not used to choose anything.
- Cost model: 0.25% fee and 0.10% slippage per side. €300 per trade, at most 5 positions,
  one per coin, 12-hour cooldown per coin. In a cluster of signals, the coin with the
  deepest 24-hour fall is bought first.
- Search: 720 configurations (dip, RSI, range low, pop, laggard, relative-strength
  and flush rules × 14 exits), then 243 neighbours of the best family. Many configurations
  were tried, so only the neighbour hit rates and the outside-regime test count as evidence.

## 3. What the search found

Of 720 configurations, 78 are profitable in W, 84 in V and 21 in both. The families that survive
are all "buy a big loser during a bounce": RSI(1h) ≤ 25, a 24-hour fall ≥ 12% with a green hour, and the
laggard rule below. In the regime they gain; outside it, they lose
(RSI ≤ 25: −1.0% per trade over 1,173 trades).

## 4. The candidate: Relief-Rally Laggard

**Entry** (only while the regime flag is on), checked every hour:

- BTC rose ≥ 2% in the last 6 hours (a relief rally);
- the coin fell ≥ 6% in the last 24 hours and rose less than BTC in the last 6 hours;
- 24-hour turnover ≥ €200k.

**Exit:** target +10%, hard stop −10%, time stop 48 hours.

| Test | Trades | Result (€300, 5 slots) | Avg per trade | Win rate | Note |
|---|---|---|---|---|---|
| W, last 30 days | 45 on 16 days | +€141 | +1.05% | 56% | without top 3: +€57 |
| W first half (15 Nov – 3 Dec) | 23 | +€126 | +1.82% | 57% | |
| W second half (4–15 Dec) | 23 | −€16 | −0.24% | 52% | after the crash |
| V, older regime days 2024-09 → 2026-11 | 53 on 20 days | +€140 | +0.88% | 57% | without top 3: +€54 |
| 2022, 12 large coins (not used to choose) | 24 | +€362 | | | positive in Jan, May, Jun, Nov |
| Outside the regime (older) | 76 on 43 days | −€140 | −0.62% | 49% | The gate is needed |

Neighbour check (36 settings: BTC rise 1.5/2/3%, fall 6/8%, window 4/6/12 hours, target 10/15%, stop 10%):
- V positive: 31 of 36; W positive: 17 of 36; both: 15 of 36;
- outside the regime: negative in 36 of 36;
- 2022, five neighbouring settings: all positive (+€157 to +€362).

By month in V, the result swings: Feb 2025 +9%, Dec 2025 +5%, Feb 2026 +4%, Mar 2025 and Nov 2025 about +1%, Jun 2026 −7% per trade.

## 5. Why this is not ready

1. W is the weakest test: only 17 of 36 neighbours are positive, and the second half of W
   (after the crash low) lost €16. The edge is a relief-rally effect that fades in a quiet range.
2. Signals cluster (16 signal days in 30). The per-signal averages are high, but a portfolio
   with five slots earns about a third of that, and the result depends on which coin is bought first.
3. Only about 5 independent regime episodes since 2024-09, plus 4 in 2022 on large coins.
4. Not replayed in the real engine: no Risk Manager, shared €1,500 budget, or slot competition with
   Crash Rebound and Deep Dip, which fire in the same moments (crash bounces).
5. 720 + 243 configurations were tried. Expect a smaller edge live.

Money at stake: about €140 per 30 days in the regime on €1,500 invested, in about 12% of days.
That is at most €50–100 per year on average.

## 6. Recommendation

- Do not add it as a live strategy yet.
- If wanted, the next step is a real-engine replay: add the rule as a fourth strategy to a copy of
  `analyzePaperStrategies`, gate it with the regime flag (BTC daily candles are already stored), and replay 2025 and 2026 plus
  2022 on majors. Accept only when the portfolio delta is positive and Crash Rebound and Deep Dip keep their slots.
- Other regime-conditional ideas lose: RSI ≤ 25 buys, 24-hour flush buys and range-low buys
  are positive in the regime only in per-signal averages and negative in the portfolio simulation.

## Files

Scripts: `D:\GIT\Bots\_research-data\scripts-2026-12-16` (`regime.mjs`, `mine.mjs`, `val*.mjs`).
Candles: `D:\GIT\Bots\_research-data\bitvavo-candles`.
