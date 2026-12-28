# Does the AI market phase turn too late? (2026-12-29, operator question)

Read-only research. The proposal below was approved by the operator and built on 2026-12-29 (deployment time: docs/OPERATIONS_LOG.md).

Question: the phase has been RISK_OFF for a long time while markets are climbing out of the dip. Does the switch come too late, so that part of the rise is missed? The operator later added: Trend Pullback lost a lot of money in a similar market before; prove any change first.

Documents used: AI_TRADER_NEXT_STEPS_2026-12-20.md, `git log` to 2026-12-28, `ai-trader-market-phase.mjs`, `ai-trader-brief.mjs`, `ai-trader-service.mjs`, the Pi database through the tunnel (AI runs, candles, trades, execution audit), and the candle archive. All times UTC.

## Situation at 2026-12-28 23:45

- Phase RISK_OFF since 2026-12-27 21:00. No open positions.
- 46 liquid watched markets: 9% down over 4 h (median +1.4%), 65% down over 24 h (median -1.1%); median +2.8% above the low of the last 20 h. BTC +2.8% above that low and just above its 144 h average again (the Trend Pullback regime).
- Three brakes use the 24 h picture: the AI phase (in practice), the AI push pause (24 h breadth >= 55%, back after 3 h below), and through the phase Trend Pullback and Squeeze Breakout. Deep Dip and Crash Rebound are not restricted.

## The phase follows the 24 h breadth

All completed reviews with a phase since 2026-12-21 21:39:

| 24 h breadth down | Reviews | RISK_OFF |
|---|---|---|
| >= 70% | 165 | 164 (including 17 of 17 with a recovering 4 h picture) |
| 55-69% | 28 | 26 |
| < 55% | 257 | 18 (mostly while the 4 h picture was falling) |

So "the AI turns late" is correct in the sense that it does not leave RISK_OFF while most markets are still below their level of 24 h ago.

## Does that lateness miss a rise? Two years of history

Script `research-engine/scripts/market-phase/recovery-study.mjs`. Weak episode: from 24 h breadth >= 70% down until below 55%. Early signal: first hour with at most 30% down over 4 h and a positive 6 h median. Late signal: the end of the episode.

| | 2024-12 to 2025-12 | 2025-12 to 2026-12 |
|---|---|---|
| Weak episodes (with an early signal) | 120 (72) | 125 (74) |
| Late signal comes this much later (median) | 11 h | 12 h |
| Market move in between, mean / median | +0.61% / +0.58% | +0.14% / +0.28% |
| Move in between above +3% | 8 of 72 | 3 of 74 |
| Move in between below -1% | 10 of 72 | 13 of 74 |
| Fell 2% or more below the early price first | 20 of 72 | 23 of 74 |
| Market 24 h after the early / late signal | -0.60% / -0.41% | -0.07% / -0.37% |
| Simulated AI-like entry (+5% / -3% / 36 h, 0.7% costs), early / late / any hour | -1.00 / -0.91 / -0.76% | -0.92 / -0.82 / -0.89% |

Sharper signals (at most 10% down over 4 h with +1.5% in 4 h; early signal with BTC above its 144 h average) did not do better. Conclusion: buying at the first visible recovery earned nothing on average; most of the in-between move is smaller than the 0.7% costs. The large rebound exists but is the exception.

## Trend Pullback: which condition should pause entries?

Script `tp-gates.mjs`: the real engine, two years, EUR 150 per position (live is EUR 100), 60 positions, fee and slippage included. "Live buys" applies the same condition to the 17 live Trend Pullback buys; "weekend" is the 14 buys of 2026-12-20 13:00 to 12-21 08:00 (together -51 EUR).

| Entries paused when | Trades | Year 1 | Year 2 | Total | Without best 3 | Weekend buys kept (EUR) |
|---|---|---|---|---|---|---|
| never | 157 | +148 | +209 | +357 | +222 | 14 (-51) |
| 24 h >= 55% down (the AI today) | 81 | +185 | -67 | +118 | +17 | 1 (-5) |
| 24 h >= 70% down | 102 | +180 | +140 | +321 | +192 | 3 (-10) |
| 24 h >= 80% down | 125 | +219 | +139 | +358 | +229 | 7 (-21) |
| 4 h >= 70% down and falling | 107 | +151 | +102 | +254 | +117 | 7 (-21) |
| 24 h >= 55% down unless 4 h recovering | 84 | +185 | -66 | +119 | +18 | 1 (-5) |
| 24 h >= 70% down or 4 h falling | 75 | +167 | -47 | +120 | +19 | 3 (-10) |

"Unless the 4 h picture recovers" adds nothing; the level of the 24 h threshold is what matters.

How strong is this?

- The difference between 55% and 70% is 17 extra trades (14 winners, +207 EUR), **all in September 2026 and mainly on two days (the 20th and 23rd)**. In the other seven quarters the two conditions are practically equal. The evidence that 70% is not worse is reasonable; the evidence that it earns more rests on one episode.
- The 55% behaviour has no support either: it was never chosen as a number, it follows from how the model reads the market, and a breadth filter on Trend Pullback was already rejected on 2026-12-21.
- The weekend is one in-sample event. The proxy "24 h threshold" is not the model itself.
- On 2026-12-27/28 a 70% condition would additionally have allowed one blocked signal, STRK on 12-27 21:03, a loser (-11% at the low, hard stop at -6%). VVV (+15% high) would still have been blocked.

## Proposal (approved and built 2026-12-29)

Trend Pullback: pause only when the phase is RISK_OFF **and** at least 70% of the liquid markets are down over 24 h. Squeeze Breakout unchanged (not tested). AI Trader unchanged (early recovery entries lose in the simulation). Deep Dip and Crash Rebound unchanged.

Without a change, the blocked signals are already in `AI_Crypto_Bot_Paper_Execution_Audit` and the 24 h breadth in the AI runs, so the 55-70% band can be measured live.

Possible display-only addition: show the 4 h breadth next to the AI phase, so an early recovery is visible.

## Limits

The watched list is a survivor set. The model cannot be replayed, so the AI part uses breadth proxies. The AI-like entry is a mechanical stand-in, not Claude's selection.
