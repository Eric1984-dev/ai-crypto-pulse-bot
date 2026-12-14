# Risk Management

## Phase 08 status

The limits below describe the v3 paper experiment. Browser clients cannot write trades, positions, balances, or snapshots. The executor uses stored AI decisions and stored market data only. The operator reports that the v3 runtime, Phase 8.18 and Phase 8.19 migrations, and the Phase 8.19 exit follow-up are deployed. Read-only production catalog checks confirm the Phase 8.19 execution-reason constraint, indexes, and multi-SELL metrics view; a later trade query found two `PARTIAL_PROFIT_TAKE` SELL rows. Earlier read-only queries confirmed XSMOM entries and automatic exits; this is operational evidence, not a profitability result.

### `3.2.0-inventory-scalper` forward paper pilot

The local experimental strategy is paper-only and is not yet reported deployed
or activated on the Pi. It reads only enabled watched markets, stored market
snapshots, completed 5m candles, and 1h candles. A candidate requires fresh
market/BTC 1h EMA50 regimes and a 5m pullback/reclaim with rising RSI; stale BTC
data fails entries closed.

The existing `3.1.0-meanrev-15m` remains the active paper strategy version.
Its BUY now additionally requires rising RSI and a completed 15m close above
the preceding candle high. Market data must be no older than 15 seconds at
signal creation and execution; the runtime refreshes watched-market snapshots
again immediately before paper execution. Immediate simulated BUY fills use
the existing 0.25% taker fee rather than assuming an unmodeled maker fill.
Open positions retain the fee rate from their original BUY ledger row for
stop calculations. These local changes are not a Pi deployment claim.

The pilot allows at most five concurrent scalper positions, 30% combined
portfolio exposure, six executed entries per market per UTC day, and one open
position per market. Position size remains bounded by the existing portfolio
and balance controls, the 10% per-position notional maximum, and a 0.25%
portfolio-value stop-risk budget. The stop distance is capped at 0.75%; size is
fixed after entry and cannot be increased. Global drawdown, emergency,
cooldown, position-lock, and available-balance controls remain authoritative.

Each position persists its entry, +0.50% after-modeled-cost net target price,
hard stop, 30-minute expiry, and target-net-profit percentage. Those strategy
fields are immutable after opening. The dedicated full-position exit branch
uses the existing 1m monitor for target/stop/time checks and stored 1h data for
regime invalidation. It never uses the generic 50% partial exit, EMA/Donchian
ATR trail, or XSMOM policy. A 1m monitor can observe the target after a price
gap or publication delay; the target is a paper fill model, not an exchange
limit order or guaranteed realized return.

Forward evaluation is for evidence collection only. Report executed entries,
distinct closed positions, realized net expectancy, costs, win rate, and
drawdown by the persisted strategy version. The local Analytics and
recommendation changes group realized outcomes by the originating position
version and count a closed position once, including automatic exits. Do not
infer profitability from signal volume or activate the pilot until the
operator has reviewed/applied Phase 8.27 and deployed the matching runtime.
Phase 16.1 replay remains planned and separate.

### V3.1 faster shared-portfolio paper experiment

The operator reports the active decision streams are `3.1.0-ema-1h` (1h EMA 12/26 cross,
volume confirmation, daily close above EMA50), `3.1.0-donchian-1h` (1h
Donchian-55 breakout with BTC/ETH daily-EMA50 regime), and
`3.1.0-xsmom-daily` (positive 3d/7d cross-sectional momentum, top-five entries,
holds ranks 1-8 and exits at rank 9 or worse, with a rebalance due every 24
hours after an executed XSMOM trade). They use one portfolio and shared cash.
The operator reports the v3.1 runtime and Phase 8.20 metrics-view migration
deployed/applied on the Pi; the exact runtime build has not been independently
fingerprinted. A later read-only query found 21 closed positions since the v3
reset: six EMA, eleven `3.1.0` XSMOM, one Mean Reversion, and three legacy
`3.0.0` XSMOM positions; no Donchian positions had closed. Seven regular
strategy outcomes near the configured hard stop and one separate stale-entry
Mean Reversion outcome warrant replay, but this small sample does not establish
an edge or justify tuning active strategy rules.

The operator reports that the Pi checkout contains the
`3.1.1-xsmom-daily` paper-trial code. Its entry-only rule now skips a new
XSMOM entry only when its positive 3-day return is strictly above 40%;
existing `3.1.0-xsmom-daily` positions retain their prior exits. The original
30% cap would have blocked a known historical winner (+32.28%, +€1.2520 net),
so the threshold was corrected before any `3.1.1` decisions were recorded.
At 40%, the read-only 2026-12-09 sample contains one >40% position (a hard
stop, -€10.0225) and ten positions at or below 40% (four profitable,
-€28.7775 net). This outcome-informed split preserves all four observed
winners but remains a tiny retrospective sample; it does not show that the
filter improves expected returns or will preserve future winners. The
operator confirms the local source is deployed on the Pi, and later read-only
records include `3.1.1-xsmom-daily` analysis runs but no `3.1.1` BUY position.
The recorded production hash differs from the local source fingerprint; this
does not contradict deployment, but does not prove byte-for-byte build
identity. The latest `3.1.1` decisions remained behind the 24-hour XSMOM
rebalance clock, and the execution-time freshness check has not been
independently demonstrated. Shared `psql` output verifies the Phase 8.25
metrics row; prospective results remain unconfirmed.

The previous `3.0.0-*` versions remain recognized for existing positions but
receive no new AI signal decisions. Those positions continue to use their
automatic loss-stop, trailing-stop, and partial-profit controls. Stablecoin
bases, stale/incomplete 1h or daily histories, and markets whose median
20-day daily turnover is below €100,000 are excluded for EMA, Donchian, and
XSMOM entries.
The original v3.1 strategies retain at most nine positions total, three per
strategy family including legacy positions, one position per market, and a
one-hour cooldown. The paper executor enforces the project minimum confidence
of 70; missing, invalid, or out-of-range confidence is rejected using the
`LOW_CONFIDENCE` audit reason. The historical daily/hourly-alignment execution
gate remains removed. Current v3 strategy decisions assign confidence 100 to
directional signals, so this gate currently enforces the policy but does not
rank or distinguish those signals. Confidence is not a calibrated probability
of profit.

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

### `3.1.0-meanrev-15m` paper allocation

The local code adds a fourth watched-market strategy; it is not confirmed
deployed. It has no 50-day trend or stablecoin exclusion. New entries require
fresh 24h turnover `price × volume > €500,000`, a valid bid/ask midpoint spread
below 0.15%, at least 21 contiguous closed 15m candles, Wilder RSI(14) below
30, and current volume strictly above the previous 20-candle mean.

**Update 2026-12-13 (local code, not deployed):** new mean-reversion entries are
switched off (`MEANREV_ENTRIES_ENABLED = false`; the engine returns HOLD with
`MEANREV_ENTRIES_DISABLED` instead of BUY) and its portfolio reserve is `0`
(`meanRevPortfolioReserve`), so any mean-reversion BUY that still reached the
executor would be rejected as `MEANREV_BUDGET_EXHAUSTED`. Positions it already
holds keep their stop-loss and trailing exits. The regular-strategy exposure cap
stays at €1,100, so the freed reserve raises the available balance but not that
cap. See the [change report](reports/STRATEGY_GATES_AND_DASHBOARD_PLAIN_LANGUAGE_2026-12-13.md). The allocation below describes the
retired design.

Its isolated allocation is at most two concurrent positions, €450 gross entry
notional per position, and €900 of combined entry-cost-basis headroom. Regular
strategies together are capped at seven positions and €1,100 of open
entry-cost-basis exposure. This preserves the nine-position system maximum
while reserving cash for mean reversion; the actual available balance must
still cover the simulated fill and fee. Mean reversion has a 30-minute
per-market cooldown based only on its own trades. Regular entries retain the
one-hour portfolio-wide per-market cooldown. An open position in the same
market always blocks another strategy.

Mean-reversion entry notional uses a 0.15% maker-fee assumption and existing
0.10% adverse entry slippage. This does not model a persistent limit order,
queue position, or maker fill probability: paper execution remains immediate.
The existing 1m monitor applies a hard stop 0.6% below the simulated entry fill
and arms the trailing stop once price reaches +0.7%; the stop then ratchets
0.25% below the high-water price. Thresholds are price returns from the
simulated fill, before fees. Automatic exits use the existing 0.25% taker-fee
and 0.10% slippage model, so realized net return can be lower; gaps can worsen
losses. Mean-reversion positions are excluded from the generic 50% partial
profit exit and do not require 4h ATR data. Existing daily/portfolio drawdown,
emergency, freshness, and one-position-per-market checks continue to apply.

The exit-reason database CHECK update is in the additive
[Phase 8.24 migration](../raspberry-pi/migrations/phase-8.24-meanrev-exit-reasons.sql).
The operator reports the code is on the Pi and Phase 8.24 was applied; shared
`psql` output confirms the constraint includes both exit reasons. The
runtime's active state and strategy results are not independently confirmed.
The one-time historical screen was negative and has substantial selection and
candle-fill limitations; details are in the
[mean-reversion report](reports/REPORT_3.1.0_MEANREV.md).

No v3 candidate has demonstrated positive out-of-sample expectancy. The
[strategy search report](reports/strategy_search_2026-12-02.md) is a limited
public-data screen, not proof of edge. Forward paper is required.

Prior V2.0/V2.1 research below and in the linked reports is historical evidence
only; its confidence, alignment, and BUY-filter rules are not current v3 entry
gates.

### `3.5.1-trend-pullback` (active next to Crash Rebound and Deep Dip since 2026-12-14)

`3.5.1` replaced `3.5.0` on 2026-12-14: a coin must have risen at least 8% (was 10%)
and up to 5 positions are allowed (was 4). See the
[market uptrend report](reports/MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md).

Trend Pullback passes through the same Risk Manager. The global limits apply unchanged:
- 9 open positions;
- 10% position notional;
- the €1,100 shared regular budget;
- confidence 70;
- the 60-minute cooldown and the 24-hour loss cooldown;
- the daily and portfolio drawdown limits;
- emergency state.

Three documented exceptions apply to this strategy only:

- up to 5 Trend Pullback positions (`trendPullbackMaxOpenPositions`);
- a 6% cost-basis hard stop instead of 5%, with no ATR or partial-profit exits;
- it replaces the shared 20-day median daily turnover filter (€100,000) with its own
  liquidity gate: at least €200,000 of turnover in the previous 24 hourly candles and
  a live spread of at most 0.25%. Stablecoins, new listings (fewer than 50 daily
  candles) and missing, stale or invalid data stay excluded.

Entries need BTC-EUR above its 144-hour average. Strategy exits are a 4% trailing
stop on closed hourly closes (from the entry price) and a 144-hour time stop. A BUY is
only executed before the next hourly candle closes; an older BUY is skipped as
`STALE_DECISION`. See the
[report](reports/TREND_PULLBACK_STRATEGY_RESEARCH_2026-12-14.md).

### `3.4.0-deep-dip` (active next to Crash Rebound since 2026-12-15)

Deep Dip passes through the same Risk Manager. The global limits apply unchanged:
- 9 open positions;
- 10% position notional;
- the €1,100 shared regular budget;
- confidence 70;
- the 60-minute cooldown and the 24-hour loss cooldown;
- the daily and portfolio drawdown limits;
- emergency state.

Two documented exceptions apply to this strategy only:

- up to 4 Deep Dip positions (`deepDipMaxOpenPositions`);
- a 15% cost-basis hard stop instead of 5%, with no ATR or partial-profit exits.

Strategy exits are a 6% target on a closed 15-minute candle and a 48-hour time
stop. Entries need at least €200,000 of turnover in the previous 24 hours and a
live spread of at most 0.25%. Deep Dip stands aside when more than four liquid
markets trigger at once. See the
[report](reports/DEEP_DIP_STRATEGY_RESEARCH_2026-12-15.md).

### `3.3.0-crash-rebound` (active since 2026-12-14)

Crash Rebound passes through the same Risk Manager. These global limits apply
unchanged:

- 9 open positions;
- 10% position notional;
- confidence 70;
- 60-minute cooldown;
- daily (5%) and portfolio (15%) drawdown limits;
- emergency state.

Three documented exceptions apply to this strategy only:

- up to 5 Crash Rebound positions (`crashReboundMaxOpenPositions`);
- a 10% cost-basis hard stop instead of 5%, with no ATR or partial-profit exits;
- no 24-hour per-market loss cooldown, because each episode buys once.

Strategy exits are a 12% trailing stop on hourly closes and a 72-hour time stop.

## Trading Mode

Current Mode:

PAPER ACTIVE

---

## Position Limits

Regular-strategy entry notional is capped at 10% of current portfolio value,
with the fee charged in addition. Mean-reversion entries are the documented
exception: at most €450 each and two open positions, within its separate €900
allocation.

Maximum Open Positions:

9

---

## Confidence Gate

The paper executor rejects BUY decisions below confidence 70. Missing,
non-numeric, or out-of-range confidence is rejected fail-closed with the
`LOW_CONFIDENCE` audit reason. SELL decisions remain available to close
positions regardless of confidence.

The current v3 strategy engine assigns confidence 100 to BUY/SELL signals as a
rule-match value. This satisfies the required floor but does not distinguish
signal quality. Do not interpret it as a probability or lower the threshold
based on historical row counts alone. A calibrated or strategy-specific score
requires a separate, cost-aware chronological evaluation and an untouched
holdout.

---

## Cooldown

Regular-strategy entry cooldown: one hour after any paper trade for that
market. Mean-reversion entries use a separate 30-minute cooldown based only on
that strategy's own trades. SELL exits are not blocked by entry cooldowns.

Loss cooldown (2026-12-13, local code, not deployed): after any SELL leg with a
negative `realized_pnl` in a market, no strategy may open a new BUY in that
market for 24 hours (`lossCooldownMs`). The existing one-hour and 30-minute
cooldowns are unchanged. Rejections reuse the audited reason `COOLDOWN_ACTIVE`;
no new reason code or migration was added. The cooldown is read from the
trade ledger and is also set in memory when a loss exit happens in the same
cycle.

XSMOM regime gate (2026-12-13, local code, not deployed): XSMOM entries now
require the same BTC and ETH daily-EMA50 regime as Donchian. Regime off gives
HOLD with `BTC_ETH_REGIME_OFF`; missing or ineligible BTC/ETH data gives HOLD
with `BTC_ETH_REGIME_DATA_UNAVAILABLE`. Held positions and XSMOM exits are
unchanged.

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
- Decisions and market snapshots older than 15 minutes, more than one minute in the future, missing, or invalid are rejected; no position is opened. Mean-reversion additionally requires its market snapshot to be no older than 15 seconds both when generating a signal and immediately before paper BUY execution. The runtime refreshes snapshots after AI analysis and immediately before paper execution. Other strategies retain the 15-minute market-data limit.
- Candle timestamps represent interval start times. Ingestion stores only aligned, fully closed candles; AI analysis also excludes any incomplete legacy candle and records stale, missing, and incomplete interval diagnostics.
- BUY and SELL execution use the database value from `AI_Crypto_Bot_Market_Data`; the executor never fetches exchange prices itself.
- A portfolio cannot exceed nine open positions, seven regular-strategy positions plus two mean-reversion positions, or hold multiple open positions for the same market through the executor.
- Simultaneous strategy signals are evaluated in fixed mean-reversion → EMA → Donchian → XSMOM order. A market already owned by another strategy is rejected with a reason-coded audit outcome.
- V2.1 confidence and daily/hourly-alignment BUY gates are not applied. Position size, freshness, cooldown, portfolio/emergency limits, and funds checks still apply.
- Buys are rejected when any open position lacks a fresh market snapshot, when the available balance cannot cover notional plus fees, or when an emergency/pause is active.
- Trades are linked to the source AI decision and use a unique deterministic idempotency key. A retried decision cannot create another trade.
- HOLD and WAIT decisions never create trades. SELL closes existing positions only; it cannot open a short position.
- Risk checks, balance updates, position changes, trade insertion, and snapshot writes run under database transaction and row-lock protection.
- Portfolio snapshot chronology uses `snapshot_order` to order snapshots that share a timestamp. The additive migration proposal [`phase-8.13-portfolio-snapshot-order.sql`](../raspberry-pi/migrations/phase-8.13-portfolio-snapshot-order.sql) must be reviewed and applied by the operator before deploying code that requires this column. The original execution order of historical same-timestamp rows cannot be recovered.

## Position Exits

- Every existing EMA, Donchian, XSMOM, and legacy position has a hard stop
  targeting a maximum modeled net loss of 5% of its fee/slippage-inclusive
  entry cost basis. Local mean-reversion positions instead use their dedicated
  0.6% price stop described above. All stops are simulated triggers, not
  guaranteed realized-loss ceilings.
- EMA, Donchian, and XSMOM v3 positions have one paper-only scale-out: when
  estimated net proceeds, after modeled exit fee and slippage, reach 1.0% above
  the current remaining entry cost basis, the executor sells 50% of the
  remaining amount. It is recorded as `PARTIAL_PROFIT_TAKE`; the
  remaining amount stays open and keeps its existing hard stop, trailing stop,
  and strategy-specific SELL rules. It is not a fixed full-position take-profit.
- EMA and Donchian positions maintain a monotonic high-water mark and a
  2.5 × ATR trail from 15 consecutive, closed 4h candles. XSMOM keeps its hard
  loss stop until estimated net profit reaches 0.5% of entry cost; it then
  raises the stop to lock at least 0.25% modeled net profit and trails the
  high-water mark by 1.5 × closed 4h ATR, whichever gives the higher stop. The
  persisted high-water and stop values apply this rule to existing open XSMOM
  positions. Local policy `POSITION_EXIT_POLICY_V3_3_1` additionally applies
  the same +0.5% estimated-net activation and +0.25% minimum-net floor to
  `3.1.0-ema-1h` and `3.1.0-donchian-1h`, while retaining their 2.5 × ATR
  trail and using the higher stop. The `3.0.0-*` exit behavior and existing
  XSMOM settings are unchanged.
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
  A delayed Inventory Scalper full-position target follows the same fresh-mark
  check: if the current mark is below the persisted target, the evaluation is
  recorded as skipped rather than filling below target. Its hard stop remains
  executable at the fresh mark.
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
  active and a fresh market mark is still checked. For the new 3.1 EMA/Donchian
  profit floor, activation must come from a newly processed 1m candle or a
  fresh market mark; a stale fallback mark cannot activate or trigger that
  floor. A previously persisted stop at or above the floor remains armed.
  Existing high-water values alone do not retroactively activate the new rule,
  avoiding an immediate rollout-time exit based only on an old peak.

The 2.5 × ATR trail, XSMOM and 3.1 EMA/Donchian +0.5% activation/+0.25%
minimum-profit floor, XSMOM 1.5 × ATR trail, +1.0% partial-profit trigger,
and 5% stop are experimental PAPER risk settings, not validated profitability
parameters. The V3_3_1 change is local and has not been independently verified
on the Pi. Stops remain simulated and cannot guarantee realized profit through
gaps or delayed checks. The production value of `ENABLE_LIVE_TRADING=false`
and any profitability result remain unverified.

---

## Risk Manager Authority

The Risk Manager always has final authority. No paper-trading control enables or routes to live trading; `ENABLE_LIVE_TRADING=false` remains the required environment default.

The AI Agent may not bypass risk controls.

## Shadow Exit Scenarios

The dashboard's Shadow Exit Scenarios are prospective simulations, not risk controls or executable orders. Their experimental take-profit/trailing-stop rules cannot invoke the AI SELL path or paper-trading executor and do not change positions, actual trades, balances, risk checks, or portfolio metrics. They use only fresh stored market marks; stale or invalid marks cannot trigger a scenario. The observed mark-based fill estimate applies the configured 0.10% adverse slippage and 0.25% exit fee, but historical bid/ask spread is unavailable and the estimate is not a guaranteed fill. No shadow candidate is selected or recommended from these outcomes.
