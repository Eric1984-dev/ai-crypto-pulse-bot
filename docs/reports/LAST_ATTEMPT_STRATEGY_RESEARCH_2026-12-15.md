# Research: last attempt at an extra strategy (2026-12-15)

## Question

The operator asked for one more open-minded search for a strategy that adds profit on most
days, next to Crash Rebound, Deep Dip and Trend Pullback. The search covered the
indicators traders often mention. A database migration was allowed if the strategy needed
one. The strategy had to run on the Raspberry Pi.

This report continues
[the daily fourth strategy research](DAILY_FOURTH_STRATEGY_RESEARCH_2026-12-14.md). That
report covers the oversold candidate, separate slots, maker orders, the listing effect, top
gainers, hourly pump signals and the position size change.

## Answer

None of the ideas qualified. No strategy was implemented, and no migration is needed.

One idea came close: a daily EMA 9/21 crossover as a fourth strategy with a single slot.
In the real engine it added +€104 in 2025 and +€215 in 2026, and most neighbouring settings
were positive too. It still fails the register's top-trade rule: its profit depends on its three best trades
a year. It also roughly doubles the portfolio's maximum drawdown, to 11–14%.

It also trades only about 1.5 times a month, so it would not make the bot active every day.

The pattern from the earlier rounds holds. After fees (0.25%) and slippage (0.10%) per
side, the edge in these markets is in large, rare moves. The active three strategies
already trade those moves. Frequent signals have no gross edge at all, or one smaller than
the 0.7% round-trip cost.

## Method

- Data: Bitvavo EUR markets, 15-minute candles. 2025 is 2024-12-20 to 2025-12-14 and
  2026 is 2025-12-14 to 2026-12-14. Minute data was fetched for 41 liquid markets for
  two six-month periods.
- Costs: 0.25% fee and 0.10% slippage per side, unless a row says otherwise.
- Qualification follows the [register](../STRATEGY_RESEARCH_REGISTER.md):
  - positive in both years;
  - holds in the real-engine replay;
  - neighbouring settings are also positive;
  - not dependent on the top trades.
- Real-engine replays use the current settings: 15% positions and a €1,500 shared entry
  budget. Baseline for the active three: 2025 +€446.37 and 2026 +€574.48.
- Fast-model results are standalone. They use €200 per trade and at most 9 open
  positions.

## Overview

| # | Idea | Trades | 2025 | 2026 | Verdict |
|---|---|---|---|---|---|
| 1 | Classic indicators on 1h / 4h bars (RSI, MACD, Bollinger, Stochastic, Supertrend, DMI, EMA) | 0.3–1.3 per day | mostly −€300 to −€850 | mostly −€300 to −€850 | Rejected: 0 settings positive in both years |
| 2 | Classic oscillators on 1d bars (RSI, MACD, Bollinger, Stochastic, Supertrend, DMI) | 0.04–0.13 per day | best −€6 | best +€6 | Rejected |
| 3 | Daily EMA cross, standalone (8/21, 9/21, 10/30, 12/26) | about 0.07 per day | best +€143 | best +€158 | Profit only from the top 3 trades |
| 4 | Daily EMA 9/21 as 4th strategy, 3 slots, real engine (portfolio Δ) | 40 per year | +€408 | −€14 | Rejected: takes slots from Trend Pullback |
| 5 | Daily EMA 9/21 as 4th strategy, 1 slot, real engine (portfolio Δ) | 17–19 per year | +€104 | +€215 | Closest candidate; fails the top-trade rule and doubles drawdown |
| 6 | Ranking model (ridge regression, train one year, test the other) | 1 per 4h | −1.16% per trade | −0.87% per trade | Rejected: negative out of sample |
| 7 | Daily reversal / momentum baskets | 1–3 per day | 0 of 96 positive in both years | 0 of 96 | Rejected: about −0.75% per trade |
| 8 | BTC/ETH 50/50 rebalancing (€600 sleeve) | a few per week | −€13 to −€56 | −€117 to −€159 | Rejected: follows the coin's price |
| 9 | 1-minute pump signals (41 markets, two half years) | 3–100 per month | 0 of 105 positive (net) | 0 of 105 | Rejected: edge before costs +0.1% to +0.27% |
| 10 | USDC/EUR triangle (9 coins, 60 days) | 2–26 per coin | — | −€2 to −€35 per coin | Rejected: every combination loses |
| 11 | LYNX / Interactive Brokers | — | — | — | Rejected: about €6 minimum fee per order |

## Classic indicators (indicator zoo)

There were 14 indicators. Each was tested as a long-only strategy on 1h, 4h and 1d bars
built from 15-minute candles. Hard stops were 5% or 10%, and exits were the opposite
signal or a time limit. The table shows, per indicator, the setting with the best worse
year and the range over all its settings. A MACD bug in the first run was fixed before
these numbers.

| Indicator | Settings | Positive both years | Best setting | 2025 | 2026 | Trades/day | Without top 3 trades (2025 / 2026) | Range over settings |
|---|---|---|---|---|---|---|---|---|
| RSI crosses up through 30 | 6 | 0 | 1d, stop 5% | −€155 | −€122 | 0.07 | −€223 / −€192 | −€851 … +€13 |
| RSI < 30 (buy oversold) | 6 | 0 | 1d, stop 10% | −€133 | −€227 | 0.06 | −€250 / −€298 | −€915 … −€133 |
| RSI > 70 (momentum) | 6 | 0 | 1d, stop 5% | −€77 | +€19 | 0.04 | −€156 / −€70 | −€1,235 … +€19 |
| RSI < 30 above EMA200 | 6 | 0 | 1d, stop 5% | €0 | −€11 | 0.00 | — | −€85 … +€52 |
| MACD bullish cross | 12 | 0 | 1d, stop 5% | −€6 | +€6 | 0.06 | −€139 / −€102 | −€1,973 … +€95 |
| MACD cross below zero | 12 | 0 | — | — | — | about 0 | — | −€1,512 … €0 |
| MACD cross above EMA200 | 12 | 0 | 1d, stop 5% | +€16 | −€40 | 0.06 | −€117 / −€99 | −€1,378 … +€73 |
| Bollinger lower-band bounce | 6 | 0 | 1d, stop 10% | −€96 | −€199 | 0.09 | −€174 / −€257 | −€1,722 … +€7 |
| Bollinger upper-band breakout | 6 | 0 | 1d, stop 5% | −€191 | −€84 | 0.09 | −€317 / −€243 | −€1,298 … −€15 |
| Stochastic cross below 20 | 6 | 0 | 1d, stop 5% | −€144 | −€34 | 0.13 | −€294 / −€239 | −€2,051 … +€53 |
| Supertrend flip up | 6 | 0 | 1d, stop 5% | −€22 | −€1 | 0.06 | −€196 / −€132 | −€1,088 … −€1 |
| DMI cross with ADX > 20 | 6 | 0 | 1d, stop 5% | −€131 | −€105 | 0.09 | −€283 / −€197 | −€1,674 … −€105 |
| EMA 50/200 golden cross | 6 | 1 | 1d, stop 10% | +€12 | +€37 | 0.01 | −€42 / −€41 | −€639 … +€234 |
| EMA 5/21 cross | 8 | 0 | 1d, stop 5% | −€48 | +€110 | 0.09 | −€260 / −€130 | −€157 … +€110 |
| EMA 8/21 cross | 8 | 6 | 1d, stop 5% | +€94 | +€113 | 0.08 | −€150 / −€88 | −€63 … +€130 |
| EMA 9/21 cross | 14 | 9 | 1d, stop 5% | +€143 | +€158 | 0.07 | −€101 / −€43 | −€1,742 … +€158 |
| EMA 10/30 cross | 8 | 6 | 1d, stop 3% | +€75 | +€116 | 0.06 | −€120 / −€68 | −€24 … +€120 |
| EMA 12/26 cross | 8 | 7 | 1d, stop 10% | +€52 | +€78 | 0.04 | −€164 / −€105 | −€3 … +€138 |

Findings:

- On 1h and 4h bars every indicator loses, typically €300 to €850 per year at 0.5 to 1.3
  trades per day. These are the signals that would give daily activity, and the costs
  eat them.
- Oscillators (RSI, Stochastic, Bollinger, MACD) have no edge on any timeframe.
- Only the daily EMA cross (fast 8–12, slow 21–30) is positive in both years, in a block of
  neighbouring settings. It trades about twice a month, not daily.
- Without its 3 best trades, every positive EMA setting is negative in both years. The
  profit comes from catching two or three big trends a year. That is the same kind of
  edge Trend Pullback already takes, and it fails the register's top-trade rule.

### Daily EMA cross in the real engine

The daily EMA cross was the only indicator result worth a full test. It was added as a
fourth strategy to a copy of the real engine and replayed together with the active three.

Rules:
- BUY: on the first cycle after a daily candle closes, when the fast EMA crosses above the
  slow EMA. The market also needs at least €200k of 24h turnover and a spread of at most
  0.25%.
- SELL: when the fast EMA closes below the slow EMA, after 20 days, or at the hard stop.
- Sizing follows the shared Risk Manager rules: 15% positions, a €1,500 budget, at most
  7 regular positions.

"Δ" is the change in total portfolio P&L against the baseline (+€446.37 / +€574.48).
"Without top 3" is the EMA strategy's own P&L without its three best trades.

| Variant | Slots | Δ 2025 | Δ 2026 | Max drawdown 2025 / 2026 | EMA trades per year | EMA own P&L (2025 / 2026) | Without top 3 (2025 / 2026) | Trend Pullback 2026 |
|---|---|---|---|---|---|---|---|---|
| Baseline (active three) | — | — | — | 6.4% / 9.0% | — | — | — | +€220 |
| 9/21, stop 5% | 3 | +€408 | −€14 | 14.0% / 14.8% | 40 / 39 | +€423 / +€329 | −€96 / −€92 | −€121 |
| 8/21, stop 5% | 3 | +€258 | +€88 | 14.9% / 15.3% | 44 / 43 | +€381 / +€382 | −€149 / −€113 | −€105 |
| 9/21, stop 8% | 3 | +€460 | −€550 | 17.1% / 16.2% | 34 / 25 | +€505 / −€51 | −€37 / −€303 | −€82 |
| 9/21, stop 5% | 2 | +€275 | +€126 | 14.6% / 12.3% | 32 / 29 | +€301 / +€294 | −€200 / −€110 | +€18 |
| 8/21, stop 5% | 2 | +€206 | −€43 | 14.9% / 14.5% | 35 / 35 | +€334 / +€154 | −€182 / −€297 | +€26 |
| **9/21, stop 5%** | **1** | **+€104** | **+€215** | 13.8% / 10.9% | 17 / 19 | +€208 / +€259 | −€164 / −€147 | +€138 |
| 8/21, stop 5% | 1 | +€112 | +€152 | 14.2% / 11.2% | 17 / 21 | +€176 / +€124 | −€158 / −€245 | +€213 |
| 9/21, stop 3% | 1 | −€13 | +€311 | 7.5% / 11.7% | 24 / 24 | +€49 / +€253 | −€213 / −€150 | +€234 |
| 9/21, stop 8% | 1 | +€285 | +€271 | 16.1% / 12.2% | 11 / 16 | +€398 / +€217 | +€3 / −€185 | +€232 |
| 10/30, stop 5% | 1 | +€38 | +€136 | 7.4% / 13.4% | 14 / 16 | +€18 / +€179 | −€185 / −€199 | +€142 |
| 12/26, stop 5% | 1 | +€26 | +€198 | 9.3% / 11.7% | 14 / 14 | +€61 / +€244 | −€183 / −€138 | +€137 |

Findings:

- With 2 or 3 slots, the EMA positions take slots and budget from Trend Pullback. In 2026,
  Trend Pullback falls from +€220 to between −€121 and +€26, and the portfolio gain mostly
  disappears.
- With 1 slot, 5 of the 6 neighbouring settings add profit in both years, by +€26 to
  +€311 a year. This is the first idea in all research rounds that survives the real-engine
  replay in both years with neighbours.
- It still falls short:
  - Top trades: without its three best trades, every setting is negative (−€138 to
    −€245 a year). The profit comes from 3 or 4 trends a year, such as FET, LINK and AVAX
    in 2025 and TAO and ETH in 2026, all exited by the 20-day time limit. About 12 other
    trades a year hit the stop for about −€17 each.
  - Drawdown: the portfolio's maximum drawdown rises from 6.4% / 9.0% to 11–16%, close to
    the 15% limit at which the Risk Manager blocks all new entries.
    The losses are realised, not open profit given back. In 2025 (9/21, 1 slot) the portfolio
    peaked at €2,950 and fell to €2,543 by 12 December, with only one EMA position open. In
    2026 it fell from €2,460 to €2,192 by 18 August. A string of EMA stops (about −€17 to
    −€20 each) coincided with losses in the other strategies.
  - Frequency: about 1.5 trades a month. It does not make the bot trade daily.
- It overlaps with Trend Pullback, which already buys dips inside strong trends.

Verdict: not implemented. The setting worth watching is 9/21 on 1d with a 5% stop and
1 slot. It is the first candidate that is not simply a loss, but it is a bet on catching a
few trends, and it doubles the drawdown.

## Other ideas tested in this round

### Ranking model (machine learning)

A ridge regression model ranked all liquid markets every 4 hours. It used 13 features:
returns over 1h to 30 days, distance to the 30-day high, hourly RSI, turnover against its
weekly average, BTC returns over 1 and 7 days, turnover and spread. Nine of them were also
added squared, so the model could see extreme states. It was trained on one year and tested on the other, in both directions. Holding
periods were 4h, 24h and 72h, and the model bought only the top-ranked market with a
predicted net return above a threshold (0%, 0.5% or 1%), or the top 3.

| Hold | Train 2025 → test 2026 | Train 2026 → test 2025 |
|---|---|---|
| 24h, top 1, predicted > 0.5% | −0.87% per trade | −1.16% per trade |

The 4h and 72h holds and the other thresholds were also negative out of sample. In sample
the model looked positive, which is the usual sign of fitting noise. Rejected.

### Daily cross-sectional reversal and momentum baskets

Each day the strategy bought the 1 or 3 biggest losers (reversal) or biggest gainers
(momentum) of the last 1, 3, 7 or 14 days and held them for 1, 3 or 7 days. Turnover floors
were €200k and €1M; only 6 to 13 coins pass €1M.

- 0 of 96 settings were positive in both years.
- The best setting lost about 0.75% per trade, which equals the costs: no gross edge.

Rejected.

### BTC/ETH rebalancing sleeve

A €600 sleeve was kept at 50% coin and 50% cash and rebalanced, checked hourly, when the weight drifted 2%, 5% or 10%.

| Sleeve | 2025 | 2026 |
|---|---|---|
| BTC-EUR (BTC −18% in 2025, −42.6% in 2026) | −€48 to −€56 | −€117 to −€135 |
| ETH-EUR | −€13 to −€25 | −€152 to −€159 |

The result follows the coin's own price; rebalancing does not add an edge. In falling years
it loses money that the active strategies avoid by staying in cash. Rejected.

### Minute-data pump signals

This test asks whether faster scans can catch a pump early. On 1-minute candles, a signal
fires when the price rises at least 2–5% in 5 minutes on 5–20× normal volume. Entry is 1,
2 or 5 minutes after the signal minute. Exits are take-profit/stop brackets and time
limits. The Pi scans every 15 minutes today; a 1-minute scan is technically possible.

Periods: P1 is 2025-06-14 to 2025-12-14 and P2 is 2026-06-14 to 2026-12-14. There are 41
markets: BTC and the 40 most liquid alts. Signals need at least €200k of 24h turnover.
There were 1,702 raw signals in P1 and 1,556 in P2. The test covers 5 signal types × 3
entry delays × 7 exits = 105 rules.

| Rule (examples) | Entry after | P1 net | P2 net | P1 without costs | P2 without costs |
|---|---|---|---|---|---|
| 5-min rise ≥ 2%, volume ≥ 5×, tp 5% / sl 3% / 120 min (n ≈ 600 per period) | 1 min | −0.41% | −0.46% | +0.27% | +0.22% |
| same | 5 min | −0.64% | −0.61% | +0.06% | +0.08% |
| 5-min rise ≥ 5%, volume ≥ 10×, tp 3% / sl 2% / 60 min (n 22 / 18) | 1 min | +0.31% | −1.12% | +0.88% | −0.54% |
| same, tp 20% / sl 8% / 24h | 1 min | −3.34% | +1.94% | −2.73% | +2.55% |

- After costs: 0 of 105 rules are positive in both periods.
- Without costs: 16 of 105 are, all small (+0.1% to +0.27% per trade). That is a third of
  the 0.7% round-trip cost.
- The strongest signals swap sign between the periods, and with about 20 trades per half
  year they are noise.
- The small edge that exists is gone after about 5 minutes. A faster scan would find the
  pumps, but buying them still loses money. Rejected.

### USDC triangle

Bitvavo lists some coins both in EUR and in USDC. If X-EUR and X-USDC × USDC-EUR drift
apart, a round trip of three trades should lock in the difference. The test used 1-minute
closes for 9 coins over 60 days (2026-10-15 to 2026-12-14).

Costs:
- the EUR leg pays 0.25%;
- the USDC legs pay 0.05% or 0.10%;
- half spreads are added on all three legs;
- a trade needs a gap at least 0.1% above those costs.

Execution is 1 or 5 minutes after the signal.

| Coin | Median gap | 99th percentile gap | Trades (0.05% fee, 1 min) | Mean per trade | Sum at €300 |
|---|---|---|---|---|---|
| BTC | 0.023% | 0.21% | 6 | −0.33% | −€6 |
| ETH | 0.030% | 0.26% | 17 | −0.43% | −€22 |
| SOL | 0.039% | 0.36% | 26 | −0.21% | −€16 |
| XRP | 0.038% | 0.37% | 25 | −0.47% | −€35 |
| PEPE | 0.108% | 0.76% | 15 | −0.13% | −€6 |
| DOGE, SUI, ADA, TIA | 0.05–0.13% | 0.5–2.3% | 2–9 | −0.28% to −0.82% | −€2 to −€10 |

All 36 combinations (9 coins × 2 fee levels × 2 delays) lose; 0–29% of trades win. The
large gaps are moments when the thin USDC book has not traded yet, so the gap has already
closed a minute later. This needs order-book speed in milliseconds, not a Pi bot polling
candles. Rejected.

### LYNX / Interactive Brokers

LYNX offers API access through the Interactive Brokers TWS API. Crypto orders there carry a
minimum fee of about €6 per order. On €200 to €300 positions that is 2–3% per side, far
above Bitvavo's 0.25%. Not useful for these strategies.

## Conclusions

- No extra strategy qualifies. The bot "sleeps" on most days because the only edge found
  in two years of data is in rare, large moves.
- Traders' indicators do not change that. On intraday bars they lose to costs. On daily
  bars, only the EMA cross makes money, and only through a few big trends.
- More scan speed does not help. A small edge exists in the first one or two minutes of a
  pump, but it is smaller than the costs.
- A migration or new infrastructure would not change any result, because no idea has a
  net edge to build on.

## Re-test only if

- The fee tier drops a lot (for example below 0.10% per side), and then only the
  minute-pump and daily-EMA rows.
- Another year of data shows a different market regime (for example a sideways or rising
  year). Re-run the indicator zoo and the daily EMA cross then.

## Research files

The scripts are kept in the session scratchpad and are not part of the repository. The
methods are described above so they can be rebuilt:

- Indicator zoo: 15-minute data aggregated to 1h, 4h and 1d bars, simulated with €200
  positions, 0.35% cost per side and a 24h cooldown after a loss.
- Real-engine replay: a copy of `raspberry-pi/src/services/paper-strategy-engine.mjs` with
  the candidate added as a fourth strategy, replayed cycle by cycle with the Risk Manager
  rules.
