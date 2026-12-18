# AI Trader: should losing positions be sold earlier? (review 2026-12-18)

Status: **no change made. Re-check after a few days of shadow data.**
Scope: strategy `4.0.0-ai-trader`, paper trading, read-only analysis of the Raspberry Pi database.

## Question

Open AI trades were in the red an hour earlier. Should the AI give a sell signal sooner, for example
"at -2% and a weak market the EXIT question goes explicitly into the brief"?

## What the AI does today

- Every ~15 minutes a review runs. Per open position the model returns a HOLD or EXIT verdict (shadow mode:
  recorded as `SHADOW` items in `AI_Crypto_Bot_AI_Trader_Runs.actions`, never executed).
- A real sell only comes from: an EXIT signal at a review, the holding time, the target, the stop (3-3.5%), or the hard stop.
- The AI does sell losers itself: XRP (-2.1%, "sell before the stop"), LTC, TAO, XLM, HYPE all closed via `AI_DECISION`.

## Test 1: forced sale at -2% with weak market (BTC 24h <= -1%)

Method: 15m candles from `AI_Crypto_Bot_Candles`, 21 AI trades (12 closed, 9 open), exit at the first 15m close at
-2% or lower, 0.1% slippage. This is a mechanical proxy, not what the AI would have answered.

| Trade | Actual | With rule | Difference |
| --- | --- | --- | --- |
| ICNT | +11.4% | -2.1% | -13.5 points |
| ALGO (open) | +0.1% | -2.5% | -2.6 |
| ONDO (open) | 0.0% | -2.1% | -2.1 |
| LTC | -2.25% | -2.1% | +0.1 |
| TAO | -3.8% | -3.7% | +0.1 |

Net about -18 points (roughly -27 EUR). 3 of the 5 triggers recovered. Without the market filter the net stays about -15 points.
A tighter threshold (-1.5%) would also have sold PEPE, which later recovered. Conclusion: a hard -2% exit is too early.

## Test 2: what the AI answered at those moments

At every moment the rule would have fired (ONDO 11:22-14:49, ALGO 14:49-15:37, local time) the AI saw the weak market
("weak breadth", "in a weak market") and gave HOLD. So the "EXIT question" is already asked each review.
In hindsight HOLD was right so far (ALGO about break-even, ONDO -0.3%).

Only EXIT verdict so far: PEPE at 14:33 (-1.55%, stale thesis, 26 of 36 hours). One hour later it said HOLD again,
and PEPE recovered to -0.65%.

## Decision

Leave everything as is. Do not add a hard -2% exit. Do not change the brief.

## Caveats

- Small sample: 21 trades, 5 triggers, about 2 days, one weak market.
- Shadow verdicts only exist since 2026-12-18 11:22 (157 verdicts, 3 EXIT, 154 HOLD).
- Positions are about 150 EUR each; euro figures are rough.

## Check again after a few days

1. On falling days: did the AI keep saying HOLD until the stop hit, when an earlier EXIT would have been better?
2. Were the shadow EXIT verdicts right afterwards (price at the verdict versus later)? The dashboard shows this per trade.
3. Are verdicts consistent? PEPE flipped EXIT then HOLD within an hour; if that is common, do not let them sell for real.
4. Only with thousands of verdicts and a clear gain: consider turning shadow EXIT into real EXIT, or an explicit
   brief hint (context for the AI, not a forced sale).

Query sketches: shadow verdicts are `jsonb_array_elements(actions)` where `type = 'SHADOW'`; prices come from 15m candles
joined to `AI_Crypto_Bot_Trades` (BUY and SELL via `position_id`); BTC 24h change is the 15m close versus 96 bars earlier.

## Follow-up tests: protecting profit (same day)

Concern: winners can fall back (PEPE peaked at +3.8% and is now about flat). The exit policy has no trailing or
break-even stop for the AI Trader: the stop is fixed at 3-3.5% below entry and only moves when the AI issues an ADJUST
at a review. The 8% hard stop is a safety net and does not follow the price.

Method for all tests below: the same 21 AI trades (12 closed, 9 open, open ones marked to the price at the time of
the query), 5m candles with high/low, net of 0.25% fee per side and 0.1% slippage on a simulated exit, partial sales
pay the fee on each part. Mechanical replay on historical data, not a live test. Euro amounts are net P&L.

### Test 3: stop rules that protect profit (total P&L of all 21 trades; actual: 45.86 EUR)

| Rule | Total EUR |
| --- | --- |
| A: break-even stop (+0.7%) once the peak reached +2% | 21.16 |
| B: trailing stop 2% below the peak once the peak reached +3% | 32.41 |
| C: trailing stop 1.5% below the peak once the peak reached +2% | 6.85 |
| D: A and B combined | 5.39 |
| E: stop keeps half of the peak gain once the peak reached +2% | 4.19 |

The rules fix PEPE (+0.5 to +2.8 EUR instead of -0.37 EUR) but cut the big runners (MON +13.4, ICNT +16.5, QNT, XPL).
Excluding MON and ICNT, the AI makes 15.9 EUR and B 16.8 EUR; A, C, D and E stay clearly worse.

### Test 4: sell half and let the rest run (rest follows the real AI exit; actual: 46.64 EUR)

| Variant | Total EUR | Without MON and ICNT (actual 16.67) |
| --- | --- | --- |
| S1: 50% at +2% | 23.73 | 6.63 |
| S2: 50% at +3% | 30.41 | 11.80 |
| S3: 50% at +3%, break-even stop on the rest | 30.39 | 11.78 |
| S4: 50% at +3%, 3% trailing stop on the rest | 23.93 | 9.78 |
| S5: 50% at +2%, break-even stop on the rest | 11.25 | 0.80 |

Costs about 16 EUR at best. The half that is sold misses the rest of the run. It only helps PEPE (+1.1 to +1.9 EUR).
The extra stop on the remaining half almost never triggers (S3 equals S2).

### Test 5: sell a small part at a higher threshold (actual: 46.64 EUR)

| Variant | Total EUR | Without MON and ICNT (actual 16.67) | Trades that hit it |
| --- | --- | --- | --- |
| V1: 25% at +4% | 40.55 | 15.51 | 9 |
| V2: 25% at +5% | 42.98 | 17.18 | 7 |
| V3: 33% at +5% | 41.80 | 17.34 | 7 |
| V4: 25% at +4%, 4% trailing stop on the rest | 40.55 | 15.51 | 9 |
| V5: 50% at +5% | 39.31 | 17.68 | 7 |
| V6: 33% at +6% | 43.30 | 17.84 | 5 |

Much cheaper (3 to 7 EUR), and slightly better than actual without the two outliers. V6 is closest to break-even.
Does not help PEPE (peak +3.8% is below every threshold). The trailing stop in V4 never triggered.

### Conclusion

No rule beats the current behaviour on these two days. A partial sale lowers variance but not expected value, and the
winners in this sample mostly kept running. If anything is built later, V6 (33% at +6%) is the candidate. A partial
sale needs new code: a partial-sell trade path and the `PARTIAL_PROFIT_TAKE` exit reason in the CHECK constraints
(removed with the retired strategies, see CHANGELOG), so a migration plus tests.

Re-test on a larger sample before building: same variants, together with the shadow EXIT verdicts check above.

## Plan for the re-check: are the AI's exit calls better than the real exit rules?

Goal of the operator (2026-12-18): a few euros of steady paper profit per day, not big returns. The experiment push stays on and data is collected. Re-check after a few days.

### Baseline on 2026-12-18 (about 22:00 local, 36 hours after the first AI trade)

Realized 45.43 EUR over 16 closed AI Trader trades (10 wins, 6 losses); about +24 EUR unrealized on 8 open positions. Sells by exit type, found through the reason text of the SELL decision in `AI_Crypto_Bot_AI_Decisions` (join `AI_Crypto_Bot_Trades.ai_decision_id`):

| Exit type (reason prefix) | Trades | Net EUR | Remark |
| --- | --- | --- | --- |
| `AI_TRADER_TARGET_REACHED` | 6 | +54.40 | all wins; the target was set by the AI at entry |
| `AI_TRADER_STOP_REACHED` | 8 | -4.86 | 5 losses, 3 wins (stops that the AI had raised above entry) |
| `AI_TRADER_MODEL_EXIT` (the AI asked to sell) | 2 | -4.11 | XRP -3.85 and PEPE -0.26; both cut a losing or stalled trade |

All 26 entries so far are experiment picks (confidence 60-62); without the push the AI bought nothing in its first 11 reviews.

### What to compare

1. **Shadow EXIT verdicts versus the real result.** Source: `SHADOW` items in `AI_Crypto_Bot_AI_Trader_Runs.actions` (`symbol`, `status` HOLD or EXIT, `price`, `pnlPct`, `detail`; recorded since 2026-12-18 11:22). Per EXIT verdict: net result if sold at that price (the verdict's `pnlPct` is before fees, so subtract the 0.35% selling cost) against the net result the trade really got. Count good exits (saved a loss or a fall) and bad exits (sold before a further rise).
2. **HOLD verdicts on trades that ended at the stop.** Did the AI say HOLD all the way down to a stop loss, and would an earlier EXIT have saved money after costs?
3. **Real EXIT actions versus leaving the trade to target, stop and time limit.** Replay the candles after the call (as done in the earlier tests) and compare.
4. **Plan quality.** Target hits versus time-outs; stops raised by ADJUST (37 accepted, 9 rejected as `STOP_NOT_TIGHTER` so far) and what they saved or cost.
5. **Consistency.** How often a verdict flips between reviews (PEPE went EXIT then HOLD within an hour on 2026-12-18).
6. **Entry origin.** Experiment picks versus any AI choice (the dashboard shows the origin).

### Suggested rule for making the AI's exit real

Only consider turning a shadow EXIT into a real exit when all of this holds: at least 30 EXIT verdicts over at least two different market phases; selling at the first EXIT verdict beats the actual outcome on those trades by more than the 0.35% selling cost; bad exits (sold before a further rise) are clearly fewer than good ones; verdicts are stable (few flips). Otherwise keep the AI's exit calls as advice and keep the current exit rules (AI-set target, stop and time limit, the AI's own EXIT action, the 8% safety stop).

### Reminder

Earlier replays on the first 21 trades found no stop or partial-sale rule that beat the current behaviour. Do not change exit rules before the larger sample above supports it.
