# Risk Management

Last checked against the code on 2026-12-20: `paper-trading-service.mjs` (Risk Manager),
`strategy-limits.mjs`, `capital.mjs`, `position-exit-policy.mjs`, `paper-strategy-engine.mjs`
and `ai-trader-service.mjs` in `raspberry-pi/src/services/`.

## Current strategies

Five paper strategies are active. All of them pass through the same Risk Manager in
`raspberry-pi/src/services/paper-trading-service.mjs`:

| Strategy | Version | Hard stop (exit policy) | How it picks markets |
|---|---|---|---|
| Crash Rebound 1h | `3.3.0-crash-rebound` | 10% of cost basis | the five strongest of its 12 large markets after a market-wide crash |
| Deep Dip 15m | `3.4.0-deep-dip` | 15% of cost basis | liquid markets that fell at least 18% in 12 hours (stands aside when more than four trigger at once) |
| Trend Pullback 1h | `3.5.1-trend-pullback` | 6% of cost basis | rising coins with a falling hourly RSI, only while BTC-EUR is above its 144-hour average |
| Squeeze Breakout 1d | `3.6.0-squeeze-breakout` | 6% of cost basis | the five markets with the highest 24-hour turnover, in the first hour after the daily close of a BTC squeeze breakout |
| AI Trader | `4.0.0-ai-trader` | 8% of cost basis | the model proposes target, stop and holding time; see below |

Position counts are not limited per strategy or per strategy group (operator decision
2026-12-19, see "Capital model" below). The only count limit is the safety ceiling of 60 open
positions (`PORTFOLIO_POSITION_CEILING` in `strategy-limits.mjs`, audit reason
`MAX_OPEN_POSITIONS`); the real limit is the usable capital. The `maxOpenPositions` values in the
strategy rule objects (for example 8) are only shown on the dashboard watch cards; they are not
enforced. Squeeze Breakout no longer has its own budget or position size; it uses the shared
capital model like every other strategy. See
[the research report](reports/SQUEEZE_BREAKOUT_STRATEGY_RESEARCH_2026-12-16.md).

## Strategy switches

The operator can switch each strategy on or off on the Strategies page. A switched-off strategy is INACTIVE:

- the AI analysis makes no entry decisions for it (an unreadable switch table switches every strategy off for that cycle);
- the Risk Manager refuses any BUY of it with the audit reason `STRATEGY_DISABLED` (also when the switches cannot be read);
- positions it already holds stay open and are still closed by its normal exits and hard stop, because abandoning an open position would be the less safe choice;
- the dashboard and the Agent Brain show it as INACTIVE.

### AI Trader

The AI Trader (`4.0.0-ai-trader`) is a language model (Claude CLI) that proposes trades, in paper and in live. It never trades by itself: its validated proposals become BUY decisions that pass the same Risk Manager as every other strategy. At most 10 AI positions are open at once (`AI_TRADER_RULES.maxOpenPositions`, which the AI service uses to tell the model how many slots are free), and the AI may hold only its share of the starting capital (see "AI Trader capital share per market" below). Each position uses the trade size from Settings (paper and live separately); cooldowns (60 minutes after any trade, 24 hours after a losing sale), the daily 5% and portfolio 15% drawdown limits and the emergency states still apply. Each trade carries a model-set target (2–25%), stop (2–10%) and holding time (4–240 h), evaluated every analysis cycle, with an 8% hard stop behind them. The validator rejects a proposal when the market is unknown, not free, in cooldown (`MARKET_IN_COOLDOWN`), below the confidence floor, or when (target − 0.7% costs) / stop is below 1.4 (the prompt still asks for 1.5). After three completed reviews without a purchase the brief asks for the best moderate-conviction pick (the experiment push); while 55% or more of the liquid markets are down over 24 hours (`AI_TRADER_PUSH_PAUSE_DOWN_PERCENT`) that push is paused and resumes after 3 hours below the limit. Hold/exit verdicts and a trailing stop after the target are shadow data only. Model calls are bounded by `AI_TRADER_MAX_CALLS_PER_DAY`, `AI_TRADER_MAX_TOKENS_PER_DAY` and an optional cost cap, and stop while the strategy is switched off, the agent is STOPPED, or there is nothing to do. See [AI_TRADER_FLOW.md](AI_TRADER_FLOW.md).

Every change is stored append-only in `AI_Crypto_Bot_Strategy_Switches` and logged. Switching a strategy on again needs no restart. The change takes effect with the next analysis cycle (at most one cycle).

Browser clients cannot write trades, positions, balances, or snapshots. The executor uses
stored AI decisions and stored market data only.

Retired strategies (EMA, Donchian, XSMOM, Mean Reversion, Inventory Scalper and
`3.5.0-trend-pullback`) and every rejected strategy idea are listed with their evidence
in the [Strategy Research Register](STRATEGY_RESEARCH_REGISTER.md). Their analyzer and
exit code was removed on 2026-12-14. Older versions of this document describe their risk
rules; see git history.

### `3.5.1-trend-pullback` (active since 2026-12-14)

`3.5.1` replaced `3.5.0` on 2026-12-14: a coin must have risen at least 8% (was 10%).
See the [market uptrend report](reports/MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md).

The global limits apply unchanged:
- the capital model (see below) and the 60-position safety ceiling;
- confidence 70;
- the 60-minute cooldown and the 24-hour loss cooldown;
- the daily and portfolio drawdown limits;
- emergency state.

Two documented exceptions apply to this strategy only:

- a 6% cost-basis hard stop instead of the 5% fallback;
- it replaces the shared 20-day median daily turnover filter (€100,000) with its own
  liquidity gate: at least €200,000 of turnover in the previous 24 hourly candles and
  a live spread of at most 0.25%. Stablecoins, new listings (fewer than 50 daily
  candles) and missing, stale or invalid data stay excluded.

Entries need BTC-EUR above its 144-hour average. Strategy exits are a 4% trailing
stop on closed hourly closes (from the entry price) that tightens to 3% once the best close is +6% above the entry
and to 2.5% from +10%, a profit floor on the live bid (after a +6% peak the position is sold at entry +0.7%, after
+11% at entry +8%; checked every engine cycle, about every 5 minutes; switched on by the operator on 2026-12-26 with
these levels, [profit lock research](reports/PROFIT_LOCK_RESEARCH_2026-12-26.md); it is a sell signal, not a guaranteed price) and a 144-hour time stop (tiers since 2026-12-21, [profit protection](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md); set the `...FromGainPct` rules to 999 to switch a step off). A BUY is
only executed before the next hourly candle closes; an older BUY is skipped as
`STALE_DECISION`. See the
[report](reports/TREND_PULLBACK_STRATEGY_RESEARCH_2026-12-14.md).

### `3.4.0-deep-dip` (active since 2026-12-14)

The global limits apply unchanged:
- the capital model (see below) and the 60-position safety ceiling;
- confidence 70;
- the 60-minute cooldown and the 24-hour loss cooldown;
- the daily and portfolio drawdown limits;
- emergency state.

One documented exception applies to this strategy only:

- a 15% cost-basis hard stop instead of the 5% fallback.

Strategy exits are a 6% target on a closed 15-minute candle and a 48-hour time
stop. Entries need at least €200,000 of turnover in the previous 24 hours and a
live spread of at most 0.25%. Deep Dip stands aside when more than four liquid
markets trigger at once. See the
[report](reports/DEEP_DIP_STRATEGY_RESEARCH_2026-12-15.md) (its file name carries
2026-12-15; the strategy was added on 2026-12-14).

### `3.3.0-crash-rebound` (active since 2026-12-14)

These global limits apply unchanged:

- the capital model (see below) and the 60-position safety ceiling;
- confidence 70;
- 60-minute cooldown;
- daily (5%) and portfolio (15%) drawdown limits;
- emergency state.

Two documented exceptions apply to this strategy only:

- a 10% cost-basis hard stop instead of the 5% fallback;
- no 24-hour per-market loss cooldown, because each episode buys once.

Strategy exits are a 12% trailing stop on hourly closes and a 72-hour time stop.

## Trading Mode

Current Mode:

PAPER ACTIVE (the default; live trading is only reachable through the explicit Settings
switch, see "Risk Manager Authority" below)

---

## Position size and limits

The position size is the Trade size from the Settings page (default EUR 150, separate for paper
and live). A BUY uses `min(trade size, usable capital / (1 + fee rate))`, so a position can be
smaller than the trade size when little capital is left; the fee is charged in addition. A
position smaller than a third of the trade size (and at least EUR 10) is not opened
(`minPositionFor` in `capital.mjs`). The available balance must still cover the simulated fill
and fee. The old 15% position cap and the separate strategy budgets (`maxPositionSizeFraction`,
`regularPortfolioReserve`, `squeezeBreakoutReserve`, `aiTraderReserve`) remain in the code
constants but are not used for decisions; see "Capital model" below.

Exception (2026-12-30): an AI Trader buy that came from the experiment push (thesis starts with `[experiment pick]`) uses the separate push size from Settings (default EUR 50, paper and live; in live it is capped at the live size, which stays the largest single order). The AI share check and the minimum position use the same size. Buys the AI makes on its own, and all other strategies, use the normal size.

Maximum Open Positions (safety ceiling):

60

---

## Confidence Gate

The paper executor rejects BUY decisions below confidence 70. Missing,
non-numeric, or out-of-range confidence is rejected fail-closed with the
`LOW_CONFIDENCE` audit reason. SELL decisions remain available to close
positions regardless of confidence.

The rule-based strategy engine assigns confidence 100 to BUY/SELL signals as a rule-match value.
This satisfies the required floor but does not distinguish signal quality. Do not
interpret it as a probability. An AI Trader BUY carries the model's own confidence, floored at 70
(the model's raw value stays in the decision indicators as `modelConfidence`).

---

## Cooldown

Entry cooldown: one hour after any paper trade for that market. SELL exits are not
blocked by entry cooldowns.

Loss cooldown: after any SELL with a negative `realized_pnl` in a market, no strategy may
open a new BUY in that market for 24 hours (`lossCooldownMs`). Crash Rebound is exempt.
Rejections use the audited reason `COOLDOWN_ACTIVE`. The cooldown is read from the trade
ledger and is also set in memory when a loss exit happens in the same cycle.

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

Maximum portfolio drawdown: 15% from the portfolio's peak. New entries are blocked at or beyond this limit.

The peak follows realized profit only (operator decision 2026-12-28, migration 8.40): starting capital plus the highest cumulative realized result of the trades. A gain that exists only in open positions never raises it, while the value compared with it does include open positions, so open losses still trigger the limits. A manual peak reset sets `AI_Crypto_Bot_Portfolios.peak_reset_at`; the peak then starts again at the realized value of that moment. The historical drawdown charts on the Analytics page still use the stored portfolio values (open positions included).

---

## Emergency Controls

Emergency stop level: 20% drawdown from the same portfolio peak.

When triggered:

- No new positions
- Agent Status = STOPPED
- A new `EMERGENCY_STOP` row is appended to `AI_Crypto_Bot_Emergency_State`.
- The dashboard reads and displays the persisted emergency state.

### AI Trader capital share per market (2026-12-19)

The Risk Manager refuses a new AI Trader position (reason `STRATEGY_POSITION_LIMIT`) when what the AI holds plus the minimum position size would exceed its share of the starting capital: 75% in a strong market (under 40% of the liquid watched markets down over 24 h), 65% in a mixed market (40% up to the push-pause limit, default 55%) and 55% in a weak market. Unknown breadth counts as mixed, and a change of situation counts only after 3 hours. The rest of the capital stays free for the other strategies; the AI keeps the largest share and priority. Open positions are never sold because of a change. The size per position is the Trade size from Settings, so the number of positions follows it. Paper and live use the same rule. Code: `ai-capital-share.mjs`.

### Operator emergency control (2026-12-19)

The dashboard (Emergency State panel) has three operator actions, through `PUT /api/v1/emergency` (admin/operator and CSRF):

- **Stop all trading** appends `EMERGENCY_STOP`. Every strategy, paper and live, stops opening positions (the existing `TRADING_PAUSED` / `EMERGENCY_STOP_ACTIVE` buy skip). Candles, market data and analysis keep running. Open positions keep their stop and exit rules, so they are never left unguarded.
- **Resume trading** appends `NORMAL`. If the 20% drawdown condition still holds, the automatic emergency stop triggers again.
- **Sell all open positions** shows a popup with the total result after fee and slippage (green when positive, red when negative) and one line per position; on confirmation it stops trading first, then sells everything of the active mode (`MANUAL_SELL`). In LIVE the operator must type `SELL ALL` because real market orders are placed.

The agent brain shows the state (all strategy lobes read STOPPED or PAUSED) and a red banner appears at the top of the dashboard while trading is not NORMAL.

Existing positions remain visible and can still be closed by a fresh, stored SELL decision. The AI analysis endpoint also observes `STOPPED` and does not create new decisions until an operator resets the status.

## Input and execution safeguards

- Only the newest stored decision per enabled market and active strategy is considered.
- Decisions and market snapshots older than 15 minutes, more than one minute in the future, missing, or invalid are rejected; no position is opened. The runtime refreshes snapshots after AI analysis and immediately before paper execution.
- Candle timestamps represent interval start times. Ingestion stores only aligned, fully closed candles; AI analysis also excludes any incomplete candle and records stale, missing, and incomplete interval diagnostics.
- BUY and SELL execution use the database value from `AI_Crypto_Bot_Market_Data`; the executor never fetches exchange prices itself.
- A portfolio cannot exceed the safety ceiling of 60 open positions or hold multiple open positions for the same market. A market already owned by another strategy is rejected with `MARKET_OCCUPIED_BY_OTHER_STRATEGY`.
- Simultaneous signals are evaluated in strategy priority order: Crash Rebound, Deep Dip, Trend Pullback, Squeeze Breakout, AI Trader. Within a strategy, SELL comes before BUY and ranked BUYs by rank.
- Buys are rejected when any open position lacks a fresh market snapshot, when the available balance cannot cover notional plus fees, or when an emergency/pause is active.
- Trades are linked to the source AI decision and use a unique deterministic idempotency key. A retried decision cannot create another trade.
- HOLD and WAIT decisions never create trades. SELL closes existing positions only; it cannot open a short position.
- Risk checks, balance updates, position changes, trade insertion, and snapshot writes run under database transaction and row-lock protection.
- Portfolio snapshot chronology uses `snapshot_order` to order snapshots that share a timestamp.

## Position Exits

There are two kinds of exit:

1. **Strategy SELL decisions**: the trailing stops, targets and time stops listed per strategy
   above, evaluated on closed candles. They are stored with their AI-decision attribution. The
   AI Trader's own exits (the model's target, stop and holding time, or an accepted model EXIT)
   are also strategy SELL decisions, checked every analysis cycle, with the reasons
   `AI_TRADER_TARGET_REACHED`, `AI_TRADER_STOP_REACHED`, `AI_TRADER_TIME_STOP` and
   `AI_TRADER_MODEL_EXIT`.
2. **The automatic hard stop** in `raspberry-pi/src/services/position-exit-policy.mjs`
   (`POSITION_EXIT_POLICY_V4_0_0`). It targets a maximum modeled net loss of the
   strategy's hard-stop percentage of the fee- and slippage-inclusive entry cost basis
   (Crash Rebound 10%, Deep Dip 15%, Trend Pullback 6%, Squeeze Breakout 6%, AI Trader 8%).
   A position of any other version falls back to 5%. The exit is a SELL trade with
   reason `MAX_POSITION_LOSS_EXIT`, without an AI-decision link, and keeps the opening
   strategy version.

How the hard stop is checked:

- Closed 1m candle lows are checked from the saved exit cursor in every paper cycle and
  by the separate one-minute exit-only monitor. The scheduler defers and coalesces
  monitor checks that overlap a full cycle.
- A low at or below the stop exits at the modeled stop price, or at the candle open if
  the market opened below it.
- Valid candles after missing-minute gaps are still checked, and the gap is logged.
- A fresh market mark at or below the stop also exits. A stale mark never triggers an
  exit.
- A trigger discovered more than one runtime cycle after its candle is not filled at that
  historical candle's open: a fresh current mark is used, otherwise the exit is deferred
  without moving the candle cursor.

Paper fills remain simulated. A stop is not a guaranteed realized-price boundary: gaps
and delayed checks can produce a larger loss.

The ATR trailing stop, the XSMOM profit floor and the one-time 50% partial profit take
(`PARTIAL_PROFIT_TAKE`) belonged to retired strategies and were removed with policy
version V4. Historical trades with those reasons stay readable in the dashboard and
exports.

---

## Risk Manager Authority

The Risk Manager always has final authority. Live trading is only reachable through the explicit Settings switch (flag, keys, typed phrase, risk acknowledgement; see [LIVE_TRADING_RUNBOOK.md](LIVE_TRADING_RUNBOOK.md)); `ENABLE_LIVE_TRADING=false` remains the environment default. In LIVE the Risk Manager still decides first, and live additionally enforces: the largest single order is the live trade size from Settings, the Bitvavo minimum order size and balance, and the live capital limit (adjustable in Settings; the default is the maximum of EUR 100,000, so in practice the starting capital is the available Bitvavo EUR or the smaller amount the operator types). Buys are blocked while a live order is unresolved (`UNRESOLVED_LIVE_ORDERS`). A failed live exit leaves the position open and retries.

The AI Agent may not bypass risk controls.

## Shadow Exit Scenarios

The Shadow Exit Scenarios were prospective simulations, not risk controls or executable orders. Their dashboard panel was removed; historical shadow records and the read-only scenario data remain available. They cannot invoke the AI SELL path or paper-trading executor and do not change positions, actual trades, balances, risk checks, or portfolio metrics. They use only fresh stored market marks; stale or invalid marks cannot trigger a scenario. The observed mark-based fill estimate applies the configured 0.10% adverse slippage and 0.25% exit fee, but historical bid/ask spread is unavailable and the estimate is not a guaranteed fill. No shadow candidate is selected or recommended from these outcomes.

## Capital model (operator decision 2026-12-19)

Paper and live use the same rule. The bot may use the whole starting capital of the active portfolio, in positions of the trade size set on the Settings page (default EUR 150, separate for paper and live; minimum a third of it), and is limited only by usable capital. Realized profit is never used: usable capital = starting capital - invested cost, capped by the cash that exists. The earlier 15% position size, the 32 open-position maximum, the per-strategy slot limits and the separate strategy budgets no longer apply; the daily 5% / portfolio 15% drawdown limits, cooldowns, emergency states and the 60-position safety ceiling do. In live the trade size is also the largest single order. AI Trader experiment-push buys use their own push size (default EUR 50, never above the live trade size in live), see the exception under the position size rule above.

## AI Trader entry rules added 2026-12-19

These rules only make the AI Trader more careful or save it from wasted proposals; the Risk Manager limits above are unchanged and still have the last word.

- **Proof first for the experiment push (2026-12-30).** The push waits while 3 or more open AI positions are less than 1% above their entry (`AI_TRADER_PUSH_MAX_UNPROVEN`, 0 = off). The model's own buys and the Risk Manager are unchanged.
- **Weak-market gate for the experiment push.** While at least 55% of the liquid watched markets are down over 24 hours (`AI_TRADER_PUSH_PAUSE_DOWN_PERCENT`, 0 = off) the brief no longer asks the model for a moderate-conviction pick after three reviews without a buy. It resumes after 3 hours below the limit; unknown breadth pauses it. The model may still propose a buy by itself. Paper and live behave the same. Each pause is logged as a `PUSH` item.
- **Weak-market entry block (2026-12-21).** While at least 70% of the liquid watched markets are down over 4 hours and the 6-hour median move is negative (`AI_TRADER_WEAK_BLOCK_DOWN_PERCENT`, 0 = off) the AI Trader opens no new position; it opens again as soon as that is no longer true (`AI_TRADER_WEAK_BLOCK_RESUME_HOURS`, default 0). Unknown breadth blocks. Open positions, EXIT and ADJUST are not affected, and the Risk Manager is unchanged. Paper and live behave the same. Each blocked review is logged as a `BLOCK` item.
- **Cooldown markets** (any trade within 1 hour, a losing sell within 24 hours) are listed in the brief and rejected as `MARKET_IN_COOLDOWN`.
- **Reward/risk** (target minus 0.7% costs, divided by the stop) must be at least 1.4 (the prompt still asks for 1.5).

Evidence and limits of that evidence: [AI_TRADER_ANALYSIS_AND_FALLING_MARKET_TEST_2026-12-19.md](reports/AI_TRADER_ANALYSIS_AND_FALLING_MARKET_TEST_2026-12-19.md). The gate was tuned on a replay with a stand-in that has no skill; no falling week with the real AI exists yet.

## Market phase restriction (2026-12-21)

The AI review's market phase (OK, LATE, RISK_OFF; docs/AI_TRADER_FLOW.md) limits new entries, in paper mode and always on: in RISK_OFF Squeeze Breakout opens nothing and Trend Pullback opens nothing while at least 70% of the liquid watched markets are also down over 24 h (`PHASE_MIN_DOWN_24H_PERCENT`, operator decision 2026-12-29; an unknown number keeps the pause), and in LATE and RISK_OFF the AI Trader's experiment push is off. Deep Dip and Crash Rebound are exempt. Exits, stops and open positions are never touched. An unknown, invalid or stale (over 45 minutes) phase restricts nothing, because this is an extra filter and not a safety fuse. The Risk Manager rules above are unchanged.
