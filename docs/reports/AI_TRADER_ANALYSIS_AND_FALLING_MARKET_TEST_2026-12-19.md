# AI Trader: analysis, small fixes and a falling-market test (2026-12-19)

Paper trading only. Read-only analysis of the Raspberry Pi database plus replays on the candle archive.

## Findings (measured)

- 25 closed AI Trader trades: +EUR 85.88, 17 wins. All 41 entry signals were experiment picks (confidence 60-62).
- Against the equal-weight average of the watched markets over the same windows the picks beat the market by 0.92 points per trade (24 trades, standard deviation 3.8): not statistically significant. The Dec 16-19 market rose 1-2.8% per 12 hours.
- The EUR 27.71 trade was LISTA-EUR (Trend Pullback), about EUR 313 (old 15% size), peak +18% intrabar, closed +9.4% by the 4% trailing stop on hourly closes.
- Stop and profit rules: break-even, trailing and partial sales on the 25 AI trades all lost EUR 13-47 against the actual result; 17 variants on Trend Pullback (2 years, 139 entries) did not beat the 4% trail.
- 7 of 41 signals were lost to cooldowns; 8 BUYs were rejected at reward/risk of about 1.47.

## Changes made (paper trading, small)

1. Cooldown list in the brief and `MARKET_IN_COOLDOWN` in the validator.
2. Reward/risk tolerance 1.4.
3. Read-only shadow report for a trailing stop after the target (`npm run report:ai-trail`).

Tests: `raspberry-pi/tests/ai-trader.test.mjs` and `ai-trader-trail-shadow.test.mjs` (54 tests, all pass, including the push gate). The cooldown SQL was run read-only against the live database and returned the expected rows; the new report SQL was checked the same way. Not deployed.

## Falling-market stress test (`research-engine/scripts/ai-trader-sim/sim.mjs`)

What it is: the language model cannot be replayed, so entries come from a stand-in selector without skill (random, or "active volume, not extended"). It measures what the rules around a pick do: one entry per hour while a slot is free, target 6%, stop 3.5%, 36 hours, EUR 150, 10 slots, cooldowns, costs 0.35% per side, and the Risk Manager's daily 5% and portfolio 15% limits. Data: the two year sets of the watched markets (62 and 91 markets with enough history), 57 weekly windows each; the 10 weakest, 2 middle and 6 strongest Bitcoin weeks per set and selector.

Result per week, both sets and both selectors (stand-in selector without skill, EUR 2,000 portfolio):

| Kind of week | Push + plan | + trail after target | + weakness gate | gate + trail |
|---|---|---|---|---|
| Falling (Bitcoin 7 days at its weakest) | -175 to -200 | -172 to -190 | -96 to -112 | -97 to -112 |
| Sideways | -115 to -127 | -101 to -108 | -89 to -104 | -94 |
| Rising | +58 to +64 | +84 to +87 | +34 to +40 | +52 |

The gate pauses new pushed entries while Bitcoin is down 3% or more over 24 hours or 65% or more of the markets are down over 24 hours. Worst weekly drawdown in the falling weeks was 17% of the portfolio without the gate and 9-10% with it.

Reading: about 80 trades a week at 0.7% round trip cost is about EUR 75 a week of drag; without skill the plan loses in every non-rising week. The real AI had a 68% win rate in a rising market against 50% for the stand-in, so the AI's judgement may do better than the stand-in, but the measured edge is not significant. The simulation says nothing about how the AI itself behaves in a falling market.

## Not decided

- A weakness gate on the push (hypothesis from the stand-in simulation, not built).
- Turning the trailing stop after the target on for real (wait for the shadow report).

## Weak-market gate (built 2026-12-19)

Chosen: pause the push at 55% of liquid markets down over 24 hours, resume after 3 hours below. Rejected: gates on Bitcoin versus its 6-day average (would have blocked 21 of the 26 AI trades, +EUR 94, because the December rally was led by altcoins while Bitcoin stayed below its average) and on 4-hour breadth (flips too fast, 59-82% down on the profitable day). Thresholds from 45% to 60% perform alike within noise (loss per week about halved in falling and sideways weeks, no-skill stand-in); a half-size/4-slot soft zone added nothing material. This week was exceptional: the equal-weight watched market rose 11.5% from 16 to 19 December, above every comparable 3.5-day window in the archive (best 9.4%, 44 windows), so the simulated +EUR 36 per rising week is not comparable with the live result.
