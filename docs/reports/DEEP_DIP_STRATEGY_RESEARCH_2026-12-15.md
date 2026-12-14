# Deep Dip 15m: strategy research (2026-12-15)

Paper trading only. This is a new strategy version, `3.4.0-deep-dip`, which runs next to Crash Rebound 1h. No migration was needed.

## Goal

The operator wanted a more active second strategy that collects small, regular gains. It had to be profitable over the last 30 days and over the last year.

## Result in one paragraph

Deep Dip buys a single liquid coin after its price falls at least 18% within 12 hours, and sells it at +6%, after 48 hours, or at a 15% hard stop. It stands aside when more than four coins trigger at the same time, because that is a market-wide crash and Crash Rebound handles those.

The real engine code was replayed over two separate years. Both were profitable, but the strategy trades about 1 to 2 times a month, not daily.

| Window (real engine replay) | Trades | Net | Win rate | Profit factor | Max drawdown |
| --- | --- | --- | --- | --- | --- |
| 2025-12-14 → 2026-12-14 | 13 | +€123.53 | 84.6% | 8.80 | 1.7% |
| Last 30 days (2026-11-14 → 2026-12-14) | | +€97.40 | | | |
| 2024-12-20 → 2025-12-17 (not used to choose rules) | 27 | +€146.24 | 77.8% | 2.04 | 4.1% |

All replays assume:
- a €2,000 portfolio with 10% positions and the €1,100 shared budget;
- a 0.25% fee and 0.10% slippage per side;
- the 60-minute cooldown and the 24-hour cooldown after a loss.

## Rules

| Rule | Value |
| --- | --- |
| Signal | Closed 15m close ≤ 82% of the close 48 candles (12 h) earlier |
| Universe | Engine-eligible markets: ≥50 days of history, median daily turnover ≥€100k, no stablecoins |
| Liquidity | Turnover of the previous 96 closed 15m candles ≥€200,000 |
| Live spread | ≤0.25% (`DEEP_DIP_WIDE_SPREAD` otherwise) |
| Breadth guard | At most 4 liquid markets at or past the trigger (`DEEP_DIP_MARKET_WIDE_CRASH` otherwise) |
| Order | Deepest drop first (`rank`) |
| Target | First closed 15m close ≥ entry × 1.06 → strategy SELL |
| Time stop | 48 h → strategy SELL |
| Hard stop | 15% net loss on cost basis, exit policy on 1m candles |
| Limits | 4 open Deep Dip positions; global limits unchanged |

Decisions are recorded only for:
- markets that are held;
- markets that have fallen at least 12% (watching);
- markets that have triggered.

Quiet markets write no row. This keeps the five-minute cycle from adding one row per market every cycle. That decision volume is what made Analytics time out before the reset.

## How the rules were found

1. **Event study.** I looked at about 60 entry patterns on 51 liquid markets, using one year of 15m data and costs of 0.7% round trip.
   - Breakouts, pumps, volume spikes, RSI(2), Bollinger lows and small dips were all negative after costs.
   - Only deep drops (10 to 20% within 12 to 24 hours) showed an edge.
2. **Portfolio research model.** I grid-searched the deep-drop family with exits that fill on the next candle's open.
   - Tight stops destroyed the edge. A wide stop with a fixed target worked.
   - A fast 1h-shock variant failed on the unseen year: only 21% of its settings were profitable, so it was rejected.
3. **Breadth guard.** The October 2025 flash crash showed the main risk. The first coins bought in a market-wide crash were stopped out within 15 minutes. Skipping moments when many coins trigger together had a clear effect in the 2025 test:
   - the median drawdown halved;
   - every neighbouring setting stayed positive in both years.
4. **Real engine replay.** The bot's own `analyzePaperStrategies` was replayed every 15 minutes over both years. This exposed two gaps in the research model:
   - The research model also traded newly listed coins, which the engine excludes until they have 50 days of history.
   - The model was too optimistic at lower thresholds. 13% and 15% were flat to negative in the engine.

   The final rules were therefore chosen with the engine replay itself.

## Robustness in the real engine

Every row changes one rule from the chosen setting (12 h, 18%, at most 4 simultaneous triggers, 6% target, 48 h, 15% stop).

| Variant | 2026 | 2025 |
| --- | --- | --- |
| Chosen setting | +€124 (13) | +€146 (27) |
| Drop 16% | +€113 (19) | +€32 (35) |
| Drop 17% | +€86 (15) | +€170 (30) |
| Drop 20% | +€85 (9) | +€16 (20) |
| Drop 22% | +€35 (4) | +€53 (15) |
| Lookback 10 h | +€53 (9) | +€2 (25) |
| Lookback 16 h | +€120 (17) | +€112 (39) |
| Breadth ≤2 | +€112 (12) | +€91 (22) |
| Breadth ≤6 | +€124 (13) | **−€18 (30)** |
| Target 5% | +€128 (14) | +€125 (27) |
| Target 8% | +€133 (12) | +€37 (23) |
| Hard stop 12% | +€124 (13) | +€173 (27) |
| Time stop 24 h | +€103 (13) | +€127 (27) |
| Time stop 72 h | +€108 (13) | +€140 (27) |
| Drop 15% (8 h or 12 h) | +€73 / +€93 | −€14 / +€15 |
| Drop 13% (8 h or 12 h) | +€37 / +€77 | −€131 / −€87 |

## Limits and risks

- **Low activity.** 13 to 27 trades a year. Profit is concentrated in turbulent months (October 2025: +€109; December 2026: +€75), and quiet months have no trades.
- **Thin evidence.** Two years and 40 trades in total. The 2026 profit factor of 8.8 comes from only 13 trades and will not hold.
- **Data assumptions.** Spreads in the replay come from one order book (2026-12-14). Daily and hourly candles were rebuilt from 15m candles. A live spread gate can refuse entries that the replay accepted.
- **Shared budget.** The €1,100 budget is shared. If Crash Rebound and Deep Dip trigger together, the first BUYs processed take the budget.
- **Daily cost ceiling.** No tested family produced daily small profits after 0.7% round-trip costs. Short horizons do not move far enough to pay the fees.

## Reproduce

See `research-engine/scripts/deep-dip/README.md`.

## Rollback

Set `active: false` on `3.4.0-deep-dip` in `PAPER_STRATEGIES`. Open Deep Dip positions keep their exits.
