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

## Second look: the LATE phase of the night of 2026-12-28/29 (operator question)

Data to 2026-12-29 07:45 UTC (export with the bot's read role), 26 moments replayed against the model (claude-sonnet-5-5) on the Pi.

**Missed buys: none.** No strategy made a BUY decision overnight. The AI push was paused by the 24 h gate until 04:39 whatever the phase said. From every review since 00:01 the not-late shortlist was lower at 07:45 (-0.03% to -1.6% on average). The rise ran from about 22:00 to 04:00; the profitable window was the weak bottom (28th 18:00-23:00), which the weak-market brakes block by design. At 08:16 94% of markets were down over 4 h.

**Why LATE and not OK.** The same stored data gave: without the "your previous market_phase was X: the experiment push is off" sentence, OK 9 of 9; with the sentence naming the true previous phase (LATE), LATE 8 of 8 in two runs (the first, after RISK_OFF, gave OK). The sentence the brief adds after LATE makes the next answer LATE again.

**More information for the model** (26 moments: 17 of this night, 5 of the failed bounce of the 28th, 4 of the recovery of the 27th):

| Variant | First non-RISK_OFF this night | OK moments, average simulated trade on the shortlist |
|---|---|---|
| A: brief as is (reconstructed) | 01:33 OK | -2.34% (13) |
| B: plus breadth trend, same-hour volume, distance from the 24 h low, new highs | 01:33 OK | -2.27% (12) |
| C: B plus clearer OK/LATE definitions | 21:28 OK | -1.24% (24) |

No variant proposed a BUY of its own. A more eager OK did not earn anything in these moments.

**Since 2026-12-21** (every review, not-late shortlist, AI-like trade +5% / -3% / 36 h, 0.7% costs): OK -0.49% (91 reviews), LATE -0.81% (164), RISK_OFF +0.14% (213). The phase has not predicted the following hours.

**Volume figure is distorted.** `volumeRatio` compares the last 6 h with the 24 h before them: the median is 0.59 at 06:00 UTC and 1.06 at 18:00, and the reviews write "low/thin volume" 79% against 26%. In the replay a corrected BTC figure did not change the phase.

**Two years** (`extra-info-study.mjs`, every second hour, mechanical entry): of the extra facts only market turnover against the same hours of the previous 7 days helped in both years (recovering and >2x: -0.38% / -0.17% against -0.87% / -0.85% for all hours; better in 86% / 89% of day resamples). Still below zero after costs, and per coin it does not pick better entries. New 24 h highs, distance from the low, BTC momentum, breadth thrust and washouts: no consistent gain.

Proposals (no code changed): (1) drop the previous phase from the push-off sentence; (2) compare volume with the same hours; both after the 2026-12-30 measurement, so its sample is not mixed. Profit effect unproven; this night an earlier OK would have added losing push buys after 04:39.

Limits: one night and one episode; reconstructed briefs lack a few fields; model answers vary; most simulated trades were still open.

## Third part: can the bottom be traded profitably? (2026-12-29, operator request)

Question: during a broad weak market (70% / 85%+ of liquid watched coins down over 24 h), can coins be picked, with clear target and stop, so that buying pays? Costs 0.7% per round trip. Scripts: `research-engine/scripts/market-phase/bottom-study.mjs` and `bottom-ideas.mjs`; two years of 15m data, plus the last two weeks.

- **Every coin, 10 exits (targets +1.5% to +8%, trails, market and -2% limit entry):** negative in both years. Small targets win often (up to 72% with +1.5/-6) but the losses are larger than the wins.
- **Picking coins (18 features, single and paired, 28,620 rule/exit combinations):** 511 profitable on year 1, 53 of them also on year 2; 324 on year 2, 39 also on year 1. The 50 best of one year averaged -0.34% / -0.12% per day on the other. The rules that were positive in both years were found afterwards and mostly lost in the last two weeks.
- **Coins that bounce:** not stable (12-13 coins with enough cases; the best ten of year 1 did no better than the rest in year 2).
- **Own ideas:** retest of the low -0.70% to -1.15% per trade; breakout after the washout -0.64% to -1.09%; two-step buying -0.56% to -1.13% (loses less, partly because often only half is invested).
- **12 large coins, 2021-11 to 2026-12:** buying after a median 24 h fall of 4% or 7%: -0.39% to -0.60%; after 10% or more: -0.51% to +0.01% over 48 days in five years, swinging from about -3% to +1.5% by year.

**Conclusion:** no rule found that can be trusted to add profit; the weak-market brakes stay. Nothing changed in the bot.

## Fourth part: can Claude's own choice of coins be used? (2026-12-29, operator request)

Trigger: the operator asked Claude for three theoretical buys on 2026-12-29 00:28 CET. ALGO and UNI rose, MON did not; 24 of 28 liquid coins rose that night (average +1.23% to 08:28). Stated criteria: stronger than the market over 24 h and 7 days, above the 1h EMA50 and 1d EMA20, RSI not stretched, liquid, volume as confirmation. Costs 0.7% per round trip.

**The criteria as fixed rules** (`pillar-rules-study.mjs`, two years, watched markets): every variant lost money in both years, in broad weak hours (70%+ down over 24 h) and over all hours. In weak hours, per trade, 8 h +3/-2.5 (year 1 / year 2): all coins -0.81% / -0.79%, stronger than the market -0.83% / -0.75%, plus trend and RSI 50-65 -0.83% / -0.75%, plus volume 2x -0.87% / -0.71%. The narrow RSI 57-60 variant was 0.2-0.5 points above the average coin of the same hour in both years on the target exits, inside the noise and far below the costs.

**Claude's judgement itself** (`blind-picks-build.mjs`, `-run.mjs`, `-eval.mjs`; claude-sonnet-5-6): 100 historical moments (50 per year; broad weak market that is recovering over 4 h), coins anonymised, no dates, figures only, average 15 coins. Three picks each with own target and stop. Bar set before the run: net above zero and above the average coin in both years.

| Exit | Net per trade (y1 / y2) | All coins (y1 / y2) | Difference, both years (2 standard errors) |
|---|---|---|---|
| Own target/stop, 8 h (primary) | -0.67% / -0.82% | -0.56% / -0.94% | 0.00% (±0.19) |
| Hold 8 h | -0.12% / -0.80% | -0.50% / -1.04% | +0.31% (±0.20) |
| +5% / -3%, 36 h | -0.96% / -0.50% | -0.81% / -0.78% | +0.07% (±0.27) |

35% of the primary trades won; 2 or 3 of the 3 picks won in 35 of 100 moments. **Bar not met; rejected.** The 8 h hold difference is a secondary measure and still below zero after costs. Limits: figures only, one model, 100 moments, so a small edge cannot be excluded. Nothing changed in the bot; the calls ran on the Pi through the Claude CLI (100 of 100 answered, 5-hour plan usage 36% to 40%), temp directory removed.
