# Market uptrend strategy research and Trend Pullback 3.5.1

Date: 2026-12-14. Paper trading only; `ENABLE_LIVE_TRADING=false` is unchanged.

## Question

The operator asked two things:

1. Is there a strategy that buys when the market trends up, and that is profitable after costs?
2. Can the bot trade more often than about once a week without giving up profit?

## Method

**Data.** Two years of Bitvavo 15-minute candles:

- 2025: 2024-12-20 to 2025-12-14, 79 markets;
- 2026: 2025-12-14 to 2026-12-14, 109 markets.

Stablecoins and markets without a usable order book are excluded.

**Screen.** A fast research model (`research-engine/scripts/market-uptrend/`) tested many ideas. It uses the same costs and limits as production:

- 0.25% fee and 0.10% slippage on both sides;
- 10% per position;
- €1,100 shared regular budget, at most 7 positions;
- 1-hour cooldown and 24-hour loss cooldown.

**Verdict.** Only ideas that survived the screen were replayed with the real engine (`research-engine/scripts/trend-pullback/replay.mjs`).

**Calibration.** For the current Trend Pullback rules, the model gives:

| Source | 2025 | 2026 |
|---|---|---|
| Research model | +€161 | +€50 |
| Engine replay | +€182 | +€136 |

The model is therefore stricter than the engine.

**Replay correction.** The engine replay used to cap regular investment at €900 (2,000 − 1,100). In the service, `regularPortfolioReserve` (€1,100) is the most that regular strategies may invest together. The replay now uses €1,100. For Trend Pullback 3.5.0 this changes nothing, because the budget was never the binding limit.

## 1. Buying because the market trends up

Each idea was gated by the BTC-EUR 144-hour average. Some also used market breadth: the share of liquid coins above their daily EMA20.

| Idea | 2025 | 2026 |
|---|---|---|
| Relative-strength leaders (3-day return ≥5%, breadth ≥50%, 5% trail) | 285 trades, −€447, PF 0.66 | 319 trades, −€462, PF 0.67 |
| Same, breadth ≥60% | −€322, PF 0.73 | −€257, PF 0.79 |
| Majors trend ride (1h EMA20/50 cross, turnover ≥€2M) | −€356, PF 0.62 | −€237, PF 0.65 |
| Bitcoin regime flip, buy the strongest coins | −€827, PF 0.46 | −€637, PF 0.56 |
| 48-hour high on 2× volume | −€233, PF 0.78 | −€380, PF 0.65 |
| Same, 3× volume, 5% trail | −€49, PF 0.95 | −€448, PF 0.54 |
| Daily trend following (20-day high, BTC above 50-day average, 12% trail) | −€490, PF 0.41 | +€165, PF 1.18 |
| Daily trend following, best of 7 variants in 2026 (10-day high) | −€453, PF 0.53 | +€296, PF 1.28 |

**Conclusion.**

- Buying strength loses in both years on hourly bars. Win rates are only 16–35%, and the 0.7% round-trip cost eats the small average move.
- Daily trend following made money in 2026 but lost €363–€713 in every 2025 variant. It is not robust and was not added.

This matches the earlier research findings: breakouts lose, and momentum works only as a dip bought inside a rising market.

## 2. Buying dips while the market trends up

| Idea | 2025 | 2026 |
|---|---|---|
| Any coin above its daily EMA20, RSI ≤35, breadth ≥50% | −€181, PF 0.54 | −€37, PF 0.87 |
| Deep oversold (RSI ≤25), quick exit when RSI recovers | −€16 | +€14 (12 trades) |
| Trend Pullback without the Bitcoin filter | −€212, PF 0.71 | −€52, PF 0.91 |
| Trend Pullback with an RSI-recovery exit instead of the trail | +€149 | −€43 |

**Conclusion.**

- The edge exists only with all three Trend Pullback parts together:
  - the coin rose strongly this week;
  - Bitcoin trends up;
  - a trailing stop lets the winners run.
- Removing any one of them turns the result negative in at least one year.

## 3. More activity from Trend Pullback (real engine)

| Variant | 2025 | 2026 | Total |
|---|---|---|---|
| 3.5.0: 10% rise, 4 positions | 52 trades, +€182, PF 1.86 | 44 trades, +€136, PF 1.83 | 96, +€318 |
| 10% rise, 5 positions | 56, +€165 | 49, +€206 | 105, +€371 |
| 10% rise, 6 positions | 59, +€176 | 52, +€131 | 111, +€307 |
| **3.5.1: 8% rise, 5 positions** | **66, +€133, PF 1.48** | **63, +€176, PF 1.73** | **129, +€310** |
| 8% rise, 6 positions | 71, +€148, PF 1.52 | 67, +€135, PF 1.55 | 138, +€282 |
| 9% rise, 5 positions | 62, +€116, PF 1.44 | 55, +€195, PF 1.91 | 117, +€311 |
| 9% rise, 6 positions | 65, +€135 | 58, +€118 | 123, +€253 |
| 7% rise, 5 positions | 70, +€100, PF 1.32 | 68, +€148, PF 1.58 | 138, +€248 |
| 8% rise, 5 positions, RSI ≤40 | 94, −€18, PF 0.96 | 86, +€29, PF 1.08 | 180, +€11 |
| 8% rise, 5 positions, 5% trail | 62, +€22, PF 1.07 | 55, +€42, PF 1.16 | 117, +€63 |

**Choice:** 8% rise and 5 positions (`3.5.1-trend-pullback`).

- It gives about a third more trades (129 against 96 over two years) for the same total profit.
- Neighbouring settings (7%, 9%, 6 positions) are also positive in both years, so the choice does not depend on one lucky setting.
- Maximum drawdown in the replay is 5.3%.

**Not changed:** the RSI level of 38 and the 4% trailing stop. Loosening either one removes most of the profit.

## What this means for activity

- Trend Pullback trades only while Bitcoin trades above its 144-hour average. In the replay that gives about 1.2 trades a week on average. In falling markets there are none: on 2026-12-14 Bitcoin was below its average, so it did not buy.
- Deep Dip and Crash Rebound buy only after sharp drops.
- This research found no profitable way to trade every day: with about 0.7% costs per round trip, frequent small trades lose money.

## Risks

- The median Trend Pullback trade loses about €1.5–2. The profit comes from a few coins that keep rising.
- The last 30 days of the replay were negative (−€36 for 3.5.1).
- The order-book spread filter uses a current snapshot, not historical spreads.

## Change

`3.5.1-trend-pullback` replaces `3.5.0-trend-pullback`:

- `minRisePct` goes from 10 to 8;
- `maxOpenPositions` goes from 4 to 5.

`3.5.0` ran for about two hours on 2026-12-14 without opening a position. It stays registered as a legacy version, so its decisions remain readable.

To roll back, set the two rules and the version back.
