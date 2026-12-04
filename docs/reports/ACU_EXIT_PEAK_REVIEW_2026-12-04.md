# ACU exit and peak-profit review — 2026-12-04

## Finding

The latest ACU-EUR paper SELL was an automatic XSMOM `ATR_TRAILING_EXIT`, not
an AI SELL or the 5% hard stop. The position sold at 10:03:28 UTC for
€0.063777 realized net profit (about 0.032% of cost basis). The highest
recorded 1m candle/position high-water price was €0.09787 at 09:51 UTC. A
hypothetical sale at that mark, using the same modeled sell fees and slippage,
would have returned about €1.055621 net (0.525%).

That is a real giveback of about €0.992 from the highest *recorded* mark, but
not proof that the exchange's true intraday peak was €0.09787. Several minutes
of 1m candles were missing, so the exact market peak and intrabar sequence are
unknown.

## Production timeline

| UTC time | Evidence |
|---|---|
| 08:52:17.930 | BUY executed. Quantity: 2,073.594494238003 ACU. Effective entry cost basis: €201.177279795680. |
| 09:51:00 | Highest stored 1m candle/high-water: €0.09787. |
| 09:52:20.495 | Exit evaluation had processed only through 09:48. Stored trailing stop was €0.092491178513. |
| 09:57:25.528 | Evaluation used the 09:55 market snapshot at €0.09787 and processed candles through 09:51. The XSMOM profit floor ratcheted the stop to €0.097602533115; no exit triggered because the observed mark remained above it. |
| 09:56 candle | The next available candle opened at €0.09753 and traded down to/closed at €0.09739, crossing the stored stop. |
| 10:00:51.011 | The gap detector recorded the unresolved 09:52–09:56 1m gap. This is a gap-observation time, not proof of when the 09:56 candle first became available. |
| 10:03:28.513 | The exit evaluation processed through 09:56 and sold using the 10:00 snapshot (€0.09739), captured 3m28s before evaluation. Actual execution price after modeled slippage was €0.09729261. |

The stop-candle processing delay was about 6m29s after the 09:56 candle
closed. `trigger_candle_at` was NULL in production; the timestamp survives in
`exit_assessment.lastExitCheckedAt` as 09:56. The operator reports that the
runtime change to write the explicit trigger column has since been deployed to
the Pi; the running build and new production records have not been independently
verified.

## Modeled outcomes

The calculations below use the position's €201.177279795680 entry cost basis
and the repository's existing 0.10% adverse sell slippage and 0.25% exit fee.
They are paper-model scenarios, not guaranteed fills.

| Assumed market mark | Modeled net P&L | Interpretation |
|---:|---:|---|
| €0.09739 | +€0.063777 (+0.032%) | Actual 10:00 snapshot used by the delayed evaluation. |
| €0.09753 | +€0.353065 (+0.175%) | The 09:56 candle open. The current policy uses the open when it is below the stop, so this is the approximate timely candle-trigger scenario. |
| €0.097602533115 | +€0.502943 (+0.250%) | Stored XSMOM minimum-profit stop, assuming no gap-through and a timely mark. |
| €0.09787 | +€1.055621 (+0.525%) | Hypothetical exit at the highest recorded price; this is not knowable in real time. |

Thus, roughly €0.289 of the modeled result was lost between the candle-open
scenario and the delayed mark used by the service. The full difference from
the recorded high is about €0.992. Even a timely stop would not have sold at
the peak: the candle opened below the stop, and the current fill model would
use that lower open.

## Critical assessment of the exit logic

1. **The code cannot know the future peak.** A rule that exits at the exact
   maximum is impossible without hindsight. A trailing exit can only trade
   some upside for less giveback, and a tighter trail will also close winners
   that later continue upward.
2. **The XSMOM rule intentionally retained only a +0.25% modeled-net floor.**
   The observed high reached about +0.525% net, activating that floor. At that
   point the 1.5 × 4h ATR candidate was below the floor, so changing the ATR
   multiple would not have materially tightened this particular stop. The
   giveback from the peak to the stop was therefore largely allowed by the
   configured minimum-profit rule; the additional drop to the delayed mark
   was operational latency.
3. **The 1% partial-profit target was not reached on the available data.**
   The modeled net at the recorded high was only about +0.525%, so a correctly
   active +1% target would not have sold half. However, the production
   assessment has `partialProfitTakePrice: null`. This position had one BUY and
   one full `ATR_TRAILING_EXIT` SELL and no `PARTIAL_PROFIT_TAKE` SELL. The
   current local repository derives the partial-taken flag from such a SELL
   and would calculate a target when none exists. The NULL payload is
   inconsistent with that local code and merits verifying the exact Pi build
   and runtime position flag before assuming the deployed code matches this
   checkout.
4. **The delayed-stop fallback used a loosely fresh market mark.** The
   evaluation happened 3m28s after its market snapshot. The current generic
   paper-trading freshness window is 15 minutes, so the mark passed validation
   even though it was not contemporaneous with the exit evaluation. The
   service does not fetch a new ticker specifically for the open position
   before executing the delayed exit.
5. **The system only observes candles and snapshots.** The 09:52–09:55 candles
   were missing, and 1m OHLC cannot reveal the exact order of a candle's high
   and low. No code change can recover an unobserved peak after the fact.

## Recommendation

Do not change the XSMOM profit threshold or ATR multiple based on this single
trade. First, verify the deployed Pi build because the NULL partial-target
field differs from current local behavior. Then prioritize evaluating an
isolated, single-owner exit monitor for open positions: refresh a current mark
for those symbols, process closed 1m candles promptly, and retain the current
idempotency/risk controls. This targets the measured delay without running
analysis and ingestion for all 156 markets every minute.

After latency is addressed, compare candidate peak-giveback rules using
fee/slippage-aware historical replay and forward paper results across many
closed trades. Candidate rules should specify a minimum net activation and a
maximum allowed giveback from the high-water mark, but no threshold is
recommended here: ACU alone is insufficient evidence, and coarse/missing
candles can make an apparent backtest exit unrealistically optimistic.

No trading logic, production data, schema, or scheduler was changed for this
review. The report uses read-only production queries and local source review.
