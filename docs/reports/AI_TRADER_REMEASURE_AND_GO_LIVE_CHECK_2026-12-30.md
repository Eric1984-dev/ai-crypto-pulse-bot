# AI Trader: re-measurement due 2026-12-30 and go-live readiness check

Written 2026-12-23. Operator decision of 2026-12-23: leave everything as it is now (no new rules, limit stays at 10, push stays, market phase stays); measure again in a week; go live later "with a calm mind". New ideas go to the living list ([AI_TRADER_NEXT_STEPS_2026-12-20.md](AI_TRADER_NEXT_STEPS_2026-12-20.md)).

## Why wait a week

At 2026-12-23 there were 43 closed AI Trader trades (+EUR 46.27, mean +1.08, standard deviation 5.78, 95% interval -0.65 to +2.80, t = 1.22), all from 4 days (16-19 December) in two very different markets (rally +95, turn -49). They are not 43 independent measurements. Roughly 250-300 trades would be needed to prove a mean of +EUR 1 per trade. Since the market phase and weak-market block went live (2026-12-21) only 5 push buys were made (TAO, ENA, SUI, QNT, PROM on 12-23), all still open. What is needed is more trades **and** more kinds of market (a rising, a sideways and a falling day).

## What to measure on or after 2026-12-30 (read-only, tunnel needed)

Read the newest reports, the operations log and `git log` first (AGENTS.md "Analysis Questions"), and check the Pi journal for restarts (it keeps 7 days since 2026-12-23).

1. **AI trades since the phase went live** (boundary 2026-12-21 21:37:51 UTC; prompt `2026-12-21-phase`): count, wins, net EUR, mean and 95% interval, split by the market phase at the buy (OK / LATE / RISK_OFF) and by market day type. Compare with the 43 earlier trades. Always show the sample size.
2. **Against the market**: the same trades against the equal-weight basket of the liquid markets over the same hold time (excess per trade), and against the not-late shortlist average of the same review (Claude against a random pick, step 1 of the plan). Query used on 2026-12-23: shortlist in `review_context`, 15m candles, 0.7% round-trip costs.
3. **Gates**: how many reviews were closed by phase, weak-market block and 24 h pause; what the not-late shortlist did after closed reviews (4 h and 12 h) and after open ones; any flapping; the one-review lag; the `ai_trader_push_gate_restored` journal lines after any restart.
4. **Exits**: EXIT/ADJUST under prompt `2026-12-20-abcd` and later against what the plan or the market would have given (spec: "Planned measurement" in the next-steps list); `OBSERVE` verdicts via `npm run report:observed-exits` logic (2026-12-23: 4 closed calls, +EUR 5.05 for Trend Pullback, Deep Dip ONDO -2.88; need 15 closed calls).
5. **Push pacing (open idea)**: only if there is a falling day in the data. 2026-12-23 result: soft markets (4 h breadth >= 50% down or 6 h median < 0) did better (+1.14% at 12 h, 45 reviews) than healthy ones (-0.72%, 17 reviews), from 2 days, so the idea is not supported yet.
6. **Portfolio**: value against 2038.86 (2026-12-23 11:46 UTC), drawdown, open positions, Trend Pullback and Deep Dip results for the same week.
7. **Health**: failed AI runs, partial ingestion cycles, warnings, token and cost per day (about USD 3), and the open items below.

Decision rule: keep everything unchanged unless a measurement shows a clear, repeated loss source; do not re-propose items listed as rejected in the next-steps list.

## Go-live readiness: what "a calm mind" needs

None of this is automatic; the operator decides. Live trading stays off (`ENABLE_LIVE_TRADING=false`) until the runbook steps in [LIVE_TRADING_RUNBOOK.md](../LIVE_TRADING_RUNBOOK.md) are done.

**Evidence (from the measurement above), suggested minimum**
- At least 100 closed AI trades in total and at least 2 distinct falling days with trades or deliberate non-trading, with the net result of the AI Trader not below zero after costs over the whole period (state the interval, not only the mean).
- The portfolio drawdown in the week stays inside the existing limits (daily 5%, portfolio 15%); no position closed by the emergency stop.
- No unexplained loss source: every losing cluster has a known cause in the documents.

**Technical (already built, to be verified in the first session)**
- Capital model and slots: EUR 150 per position, whole starting capital usable, realized profit locked, 60 positions as ceiling; in live use a much smaller amount first.
- Runbook "First live session": start with EUR 50-100 and `LIVE_MAX_ORDER_EUR` of about EUR 15; compare the first BUY and SELL with Bitvavo (price, fee, balance); check that coins are gone after the first SELL.
- Stops and targets do not wait for ingestion (C5, exit-check checkpoint deployed 2026-12-21); measure the gaps between exit checks live (baseline median 58 s, 95% within 219 s).
- Emergency stop, "Sell all" and pause work and are shown in the brain; `Back to paper` is known.

**Open items to settle before live**
- Live fills are not paper fills: stops filled about 0.3% below the stop level on average in paper (8 stops, worst 0.7%); expect more slippage in live on thin markets.
- The prompt is neutral about real or simulated money (change D, 2026-12-20).
- The capital-share situation still forgets its 3-hour wait after a restart (the push pause no longer does since 2026-12-23).
- Journal retention is 7 days (since 2026-12-23); PostgreSQL moves to an SSD at a date still to be chosen: after the move, check the runtime, the first slow cycle and the backups before going live.
- The sample of live-like conditions (spread, partial fills, rejected orders) only exists once real orders are placed; hence the small first session.

## Reminder

Memory note `todo-remeasure-ai-trades-2026-12-30` asks Claude to remind the operator when a session is opened on or after 2026-12-30.

## Update 2026-12-25: evidence-based, not date-based

Operator question 2026-12-25: wait for a date or for data? The interim check ([AI_TRADER_NEXT_STEPS_2026-12-20.md](AI_TRADER_NEXT_STEPS_2026-12-20.md), section "Interim check 2026-12-25") found 50 closed AI trades (95% interval -0.45 to +2.71) and no falling day yet. The go-live check therefore starts on **2026-12-30 or later, but only counts when at least 100 closed AI trades exist and at least 2 falling market days are in the sample**. On 2026-12-30 check whether both are met; if not, extend and say so. Always state the sample size and the number of independent market days.
