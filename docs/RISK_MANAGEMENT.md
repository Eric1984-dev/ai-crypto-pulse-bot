# Risk Management

## Phase 08 status

The limits below describe the v3 paper experiment. Browser clients cannot write trades, positions, balances, or snapshots. The executor uses stored AI decisions and stored market data only. The operator reports that the v3 runtime, Phase 8.18 and Phase 8.19 migrations, and the Phase 8.19 exit follow-up are deployed. Read-only production catalog checks confirm the Phase 8.19 execution-reason constraint, indexes, and multi-SELL metrics view; no `PARTIAL_PROFIT_TAKE` trade has yet exercised the new trigger. Earlier read-only queries confirmed XSMOM entries and an automatic ATR exit; this is operational evidence, not a profitability result.

### V3.1 faster shared-portfolio paper experiment

The operator reports the active decision streams are `3.1.0-ema-1h` (1h EMA 12/26 cross,
volume confirmation, daily close above EMA50), `3.1.0-donchian-1h` (1h
Donchian-55 breakout with BTC/ETH daily-EMA50 regime), and
`3.1.0-xsmom-daily` (positive 3d/7d cross-sectional momentum, top-five entries,
holds ranks 1-8 and exits at rank 9 or worse, with a rebalance due every 24
hours after an executed XSMOM trade). They use one portfolio and shared cash.
The operator reports the v3.1 runtime and Phase 8.20 metrics-view migration
deployed/applied on the Pi; the exact runtime build has not been independently
fingerprinted. The shared metrics query showed zero closed v3.1 positions at
that check, so actual trade frequency and performance remain unmeasured.

The previous `3.0.0-*` versions remain recognized for existing positions but
receive no new AI signal decisions. Those positions continue to use their
automatic loss-stop, trailing-stop, and partial-profit controls. Stablecoin
bases, stale/incomplete 1h or daily histories, and markets whose median
20-day daily turnover is below €100,000 are excluded from new entries.
Execution order is EMA, Donchian, XSMOM, with at most nine positions total,
three per strategy family including legacy positions, one position per market,
and a one-hour cooldown. The V2.1 confidence >=70 and daily/hourly-alignment
execution gates remain removed. Confidence is informational and is not a
calibrated probability.

The 10%-of-portfolio position-notional cap, five-percent daily drawdown block,
15% portfolio drawdown block, 20% emergency stop, 0.25% fee, and 0.10%
slippage per side remain. The hard position stop targets a 5% modeled net loss.
EMA/Donchian positions additionally use a 2.5 × closed 4h ATR trailing stop;
EMA cross-down and Donchian 20-bar-low/regime exits are decision-driven. Closed 1m-candle triggers are evaluated by the separate one-minute exit-only
monitor and during the full paper cycle. The scheduler defers and coalesces
monitor checks that overlap a full cycle, then runs them at safe boundaries.
Missing minute bars are reported but do not prevent checking other valid bars.
A trigger discovered more than one runtime cycle after its candle is not filled
at that historical candle's open: a fresh current mark is used, otherwise the
exit is deferred without moving the candle cursor. Paper fills remain simulated
and cannot guarantee stop execution.

The first evaluation is after four weeks and at least 30 closed positions per
strategy. Below 30 is “te weinig frequentie,” not success or failure. V3.1 is
intended to increase the opportunity rate after the operator-reported low
V2.1 activity, but actual frequency is not yet measured and the change does
not guarantee 30 closures. A
strategy succeeds only with net expectancy >0 and profit factor >1.2; the
shared portfolio must have maximum drawdown <15%. Cash during a bearish market
is valid behavior. Shared cash, slots, and drawdown controls make strategy
attribution imperfect. If a candidate fails, change the hypothesis instead
of tuning it against the same observations.

No v3 candidate has demonstrated positive out-of-sample expectancy. The
[strategy search report](reports/strategy_search_2026-12-02.md) is a limited
public-data screen, not proof of edge. Forward paper is required.

Prior V2.0/V2.1 research below and in the linked reports is historical evidence
only; its confidence, alignment, and BUY-filter rules are not current v3 entry
gates.

## Trading Mode

Current Mode:

PAPER ACTIVE

---

## Position Limits

Maximum entry notional: 10% of the current portfolio value. The fee is charged in addition to the capped notional.

Maximum Open Positions:

9

---

## Confidence Value (informational)

There is no minimum confidence entry gate in the v3 paper executor. Strategy
decisions carry a rule-match value for traceability; it is not a calibrated
probability of profit. The historical V2.1 confidence floor of 70 is
superseded for this local experiment.

---

## Cooldown

Minimum per-market entry cooldown: one hour after any paper trade for that market. SELL exits are not blocked by the entry cooldown.

---

## Simulated Trading Costs

- Fee: 0.25% of simulated execution notional, charged on both entry and exit.
- Slippage: 0.10% adverse to the stored market price, applied to both entry and exit.
- BUY cost basis includes entry fees and simulated slippage. SELL realized P&L subtracts that basis, exit fees, and exit slippage.

---

## Daily Risk Controls

Daily drawdown limit: 5% from the most recent stored portfolio snapshot before the current UTC day (or starting balance if no prior snapshot exists). New entries are blocked at or beyond this limit.

---

## Portfolio Risk Controls

Maximum portfolio drawdown: 15% from the portfolio's stored peak value (at least its starting balance). New entries are blocked at or beyond this limit.

---

## Emergency Controls

Emergency stop level: 20% drawdown from the stored portfolio peak.

When triggered:

- No new positions
- Agent Status = STOPPED
- A new `EMERGENCY_STOP` row is appended to `AI_Crypto_Bot_Emergency_State`.
- The dashboard reads and displays the persisted emergency state.

Existing positions remain visible and can still be closed by a fresh, stored SELL decision. The AI analysis endpoint also observes `STOPPED` and does not create new decisions until an operator resets the status.

## Input and execution safeguards

- Only the newest stored decision for an enabled market is considered.
- Decisions and market snapshots older than 15 minutes, more than one minute in the future, missing, or invalid are rejected; no position is opened.
- Candle timestamps represent interval start times. Ingestion stores only aligned, fully closed candles; AI analysis also excludes any incomplete legacy candle and records stale, missing, and incomplete interval diagnostics.
- BUY and SELL execution use the database value from `AI_Crypto_Bot_Market_Data`; the executor never fetches exchange prices itself.
- A portfolio cannot exceed nine open positions, three per strategy, or hold multiple open positions for the same market through the executor.
- Simultaneous strategy signals are evaluated in fixed EMA → Donchian → XSMOM order. A market already owned by another strategy is rejected with a reason-coded audit outcome.
- V2.1 confidence and daily/hourly-alignment BUY gates are not applied. Position size, freshness, cooldown, portfolio/emergency limits, and funds checks still apply.
- Buys are rejected when any open position lacks a fresh market snapshot, when the available balance cannot cover notional plus fees, or when an emergency/pause is active.
- Trades are linked to the source AI decision and use a unique deterministic idempotency key. A retried decision cannot create another trade.
- HOLD and WAIT decisions never create trades. SELL closes existing positions only; it cannot open a short position.
- Risk checks, balance updates, position changes, trade insertion, and snapshot writes run under database transaction and row-lock protection.
- Portfolio snapshot chronology uses `snapshot_order` to order snapshots that share a timestamp. The additive migration proposal [`phase-8.13-portfolio-snapshot-order.sql`](../raspberry-pi/migrations/phase-8.13-portfolio-snapshot-order.sql) must be reviewed and applied by the operator before deploying code that requires this column. The original execution order of historical same-timestamp rows cannot be recovered.

## Position Exits

- Every open position has a hard stop targeting a maximum modeled net loss of
  5% of its fee/slippage-inclusive entry cost basis. It is a simulated trigger,
  not a guaranteed realized-loss ceiling.
- Every v3 position has one paper-only scale-out: when estimated net proceeds,
  after modeled exit fee and slippage, reach 1.0% above the current remaining
  entry cost basis, the executor sells 50% of the remaining amount. This applies
  to EMA, Donchian, and XSMOM. It is recorded as `PARTIAL_PROFIT_TAKE`; the
  remaining amount stays open and keeps its existing hard stop, trailing stop,
  and strategy-specific SELL rules. It is not a fixed full-position take-profit.
- EMA and Donchian positions maintain a monotonic high-water mark and a
  2.5 × ATR trail from 15 consecutive, closed 4h candles. XSMOM keeps its hard
  loss stop until estimated net profit reaches 0.5% of entry cost; it then
  raises the stop to lock at least 0.25% modeled net profit and trails the
  high-water mark by 1.5 × closed 4h ATR, whichever gives the higher stop. The
  persisted high-water and stop values apply this rule to existing open XSMOM
  positions.
- Closed 1m candle lows/highs are checked from the saved exit cursor during
  each existing five-minute paper cycle. Valid candles after missing-minute
  gaps are still checked, and the gap is logged. A low crossing a stop takes
  priority over a profit target within the same candle. A stop exits at its
  modeled stop price, or at the candle open if the market opened below it.
  The partial target is calculated to yield at least +1.0% modeled net P&L on
  the half sold. If its trigger candle is more than one cycle old, the executor
  uses a fresh market mark only if that mark still meets the target; otherwise
  it records the checked candle and waits for a later trigger. When an old
  trigger has stale market data, the exit is deferred and the cursor retained.
  For a delayed stop, a fresh mark below the modeled stop can produce a larger
  loss (or give back XSMOM's modeled profit floor); the stop is not a guaranteed
  realized-price boundary. This is not a one-minute scheduler or exchange
  order-book execution.
- Strategy-generated SELL conditions are:
  - **EMA 4h:** the closed-candle EMA(12) crosses below EMA(26).
  - **Donchian:** either the BTC/ETH daily regime is off or unavailable (both
    BTC and ETH daily closes must be above their EMA(50)), or the held market's
    closed 4h candle closes below the lowest low of the preceding 20 bars.
  - **XSMOM:** at a due rebalance (at least 24 hours after the latest executed
    XSMOM trade), an otherwise eligible held market is unranked or outside the
    top eight (rank 9 or worse). An ineligible market produces WAIT before this
    rank-exit check.
    Separately, the automatic net-profit stop activates at +0.5% of entry cost,
    then protects at least 0.25% estimated net profit and follows the
    high-water mark at 1.5 × closed 4h ATR.
- Strategy SELL decisions are stored with their AI-decision attribution.
  Automatic hard-stop/ATR and partial-profit exits are SELL trades without an
  AI-decision link and retain the opening strategy version. A partial exit
  creates a second SELL for the same position if it later fully closes; the
  Phase 8.19 metrics view combines all sell legs into one closed-position
  outcome.
- Missing/stale/gapped candles cannot advance the trail; the hard stop remains
  active and a fresh market mark is still checked.

The 2.5 × ATR, XSMOM +0.5% activation/+0.25% minimum-profit floor/1.5 × ATR
trail, +1.0% partial-profit trigger, and 5% stop are experimental PAPER risk
settings, not validated profitability parameters. The operator reports the
exit runtime deployed; production schema supports Phase 8.19, but no partial
profit-take event has yet been observed. The production value of
`ENABLE_LIVE_TRADING=false` and any profitability result remain unverified.

---

## Risk Manager Authority

The Risk Manager always has final authority. No paper-trading control enables or routes to live trading; `ENABLE_LIVE_TRADING=false` remains the required environment default.

The AI Agent may not bypass risk controls.

## Shadow Exit Scenarios

The dashboard's Shadow Exit Scenarios are prospective simulations, not risk controls or executable orders. Their experimental take-profit/trailing-stop rules cannot invoke the AI SELL path or paper-trading executor and do not change positions, actual trades, balances, risk checks, or portfolio metrics. They use only fresh stored market marks; stale or invalid marks cannot trigger a scenario. The observed mark-based fill estimate applies the configured 0.10% adverse slippage and 0.25% exit fee, but historical bid/ask spread is unavailable and the estimate is not a guaranteed fill. No shadow candidate is selected or recommended from these outcomes.
