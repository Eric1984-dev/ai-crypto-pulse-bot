# AI Trader: improvements and next steps (the one living list, started 2026-12-20)

Status: plan only. Nothing in this document is implemented. It follows the brainstorm after the pre-live review
([AI_TRADER_PRE_LIVE_REVIEW_2026-12-20.md](AI_TRADER_PRE_LIVE_REVIEW_2026-12-20.md)) and the four changes A to D.

Operator decision (2026-12-21): this is the single place for possible improvements. New ideas from later analyses are added here
(section "Candidate improvements"), not in separate reports. Analysis reports stay as evidence and are linked from here.

## Candidate improvements (open, waiting for measurement)

| # | Candidate | Evidence | Decision |
|---|---|---|---|
| C1 | **Block a BUY when the coin rose 7% or more in the 24 hours before the buy** (validator rule; the AI Trader then takes the next candidate or buys nothing). It only affects buying; it never sells anything and changes no target or stop. | 5 of 42 closed AI trades, 4 lost, -15.8 EUR. Under +2%: 19 trades, +70.3 EUR. Replacing the 5 by an average trade gives about +21 EUR in 4 days. Small sample, rally period. | Operator 2026-12-21: wait for the measurement of 2026-12-23, do not build yet. |
| C2 | Extend the block to a 24 h rise of 4% or more (today only the LATE tag in the prompt) | 4-7%: 9 trades, -8.3 EUR | Decide after the LATE-tag measurement below. |
| C3 | Faster market-turn measure for the weak-market gate (24 h breadth lags about 10 hours) | 16 of 21 losing trades happened while the market fell 0.5% or more. A first test of a basket momentum signal found nothing usable. | Built 2026-12-21 as an entry block on 4 h breadth (70% down) plus the 6 h median, opening again at once (see the paragraph below); not deployed. Re-test on 80-100 trades. |
| C4 | Maximum hold 24 h instead of 36 h | +2.2 EUR on 6 trades (noise) | Low priority. |
| C5 | **Stop and target checks must not wait for market ingestion** (go-live item). The one-minute exit monitor is deferred while a full cycle runs and is only served after the candle ingestion stage (`runtime-cycle.mjs`, `runPendingPositionExitCheck`). Ingestion takes 115 s on average in a plain 5-minute slot (max 268 s), 166 s at :15/:30/:45 and 234 s at the full hour (max 299 s). Measured gaps between exit checks: median 58 s, 95% within 219 s, 43 gaps over 5 minutes in 3.5 days, worst 11.4 min (restarts and deploys). Stops fill about 0.3% below the stop level on average (8 stops, worst 0.7%). | Fix options: (a) call the pending exit check between candle batches inside ingestion; (b) run a check at the start of every cycle before ingestion; (c) let the monitor run next to ingestion and keep the exclusive lock only for the paper-trading stage. (a) is the smallest and keeps the existing lock. Needs a test for the scheduler and cycle, and a restart right after a completed cycle. | Option (a) built 2026-12-21 (code in git, not yet deployed; tests in market-data-ingestion and runtime-cycle). After the Pi restart, re-measure: gaps between exit evaluations should stay near 60 s, with a 95th percentile well under 219 s. |

| C6 | **Minimum margin of BTC above its 144-hour average for Trend Pullback entries** (for example 2%; today only "above") | Replay of two years: entries with a margin under 2%: 78 trades, −€2; from 2%: 79 trades, +€392; the pattern is the same in both years, the threshold was chosen afterwards. The cluster of 20 December 23:04 UTC bought with a margin of 1.3%. | Test with the real engine (new rule) before building; see [PROFIT_PROTECTION_RESEARCH_2026-12-21.md](PROFIT_PROTECTION_RESEARCH_2026-12-21.md) section 5. |
| C7 | **Capital share keeps its 3-hour wait over a restart** (low priority). The held situation of `ai-capital-share.mjs` (STRONG 75% / MIXED 65% / WEAK 55%) and a change waiting for its 3 hours live in memory; after a restart the share follows the current reading at once (at most 20 points, about EUR 400 or 2-3 positions, only for new AI buys during a situation change). | Same fix as the push pause (2026-12-23): replay the stored reviews (`review_context.marketSituation.downPercent`, 60 rows from `readAiTraderPhases`) through `evaluateCapitalShare` on the first review after a start; no migration. A drafted version passed everything but one of its own tests and was reverted unreleased (the test needs a look). | Operator 2026-12-23: only note it; build it together with the next restart that happens anyway (for example the PostgreSQL move to the SSD). |

Rejected with numbers on 2026-12-21 for Trend Pullback (replay of the real engine, two years, see [PROFIT_PROTECTION_RESEARCH_2026-12-21.md](PROFIT_PROTECTION_RESEARCH_2026-12-21.md) and the register): tighter hard stops, closing everything on a market fall, blocking buys on a market fall, exit without progress, BTC exit, selling half at +4% or +6%.

Tested 2026-12-21 (replay of the real engine on the 153 watched markets, two years, EUR 150 per position, 60 positions; old exits = without tiers and floor, built exits = with tiers and floor; profit year 1 + year 2, maximum drawdown per year): old exits +393 (dd 99/101). BTC margin of at least 1% +453 (79/101), at least 2% +382 (60/101), at least 3% +280 (53/93). Limit of new entries per rolling window: 2 per 3 h +235, 3 per 6 h +189; margin 2% combined with a limit +100 to +188. With the built exits: base +241 (91/74), margin 2% +170 (56/75), limit 3 per 6 h +122, both -13. Result: entry limits are rejected (they remove the good simultaneous entries and cost 40-70% of the profit); a BTC margin does not lower the drawdown in year 2 and results are not monotonic in the threshold, so C6 is not built. AI Trader market gate on the 43 closed AI trades (market state at the buy from the 1 h candles of the watched markets): blocking when at least 70% of the markets are down over 4 h and the 6 h median is negative blocks 8 trades (-2.4 EUR, 3 winners); at least 60%: 11 trades (+2.2); 6 h median below zero alone: 15 trades (+15.2, so it would cost money). A rule fitted afterwards to the weekend (4 h breadth at least 55% down and 24 h breadth below 30% down, a rally rolling over) blocks 11 trades (-16.4, 3 winners) but is overfitted on 4 days; it is only a hypothesis to measure. On 2026-12-18 the same weak 4 h breadth (up to 90% down) produced winners (UNI +7.1, WLFI +8.1, BCH +9.4), and on 2026-12-19 06:00-10:00 four trades lost -14 EUR while 4 h breadth was healthy, so no market-state rule separates the losers cleanly yet.

Built 2026-12-21 (operator decision): the entry block of `ai-trader-weak-market-gate.mjs` (rule A, no wait). Closed AI trades, hourly evaluation, resume wait in hours: 0 h blocks 8 buys worth -2.4 EUR (kept +48.7 of +46.3); 1 h blocks 13 worth +12.8; 2 h blocks 15 worth +10.7; 3 h blocks 19 worth +25.9 (kept only +20.3). The default is therefore 0 h. Effect of everything built on 2026-12-21 on the executed trades (estimate, second-order effects such as freed capital ignored): AI block +2.4 EUR; Trend Pullback tiers and floor on the three LISTA trades (the only Trend Pullback trades since 2026-12-15 that ever stood above +3%): -4.2 (trade of 12-19, left at about +6.3% instead of +9.1%), +2.2 (12-19 evening, left at about +1.9% instead of +0.4%), +1.4 (12-20, left at about +1.9% instead of +1.0%), together about -0.6; the 12 other Trend Pullback trades never rose above +2.2% and are unchanged. Portfolio value 2046.48 EUR (2026-12-21 16:32 UTC) would have been about 2048 EUR.

Rejected with numbers on 2026-12-21 (do not propose again): moving the stop to entry or above after a profit, exiting when a trade shows no progress after 2 to 12 hours,
exiting when the market falls after the buy. Each rule that saved losing trades cut about as many winners (results -38 to +3 EUR on 42 trades).
Details and tables: [LOSS_AFTER_PROFIT_ANALYSIS_2026-12-21.md](LOSS_AFTER_PROFIT_ANALYSIS_2026-12-21.md).

Measurement due 2026-12-23: besides the EXIT/ADJUST measurement at the end of this document, count the closed AI trades that were bought after the LATE tag went live
(2026-12-20 14:44) and compare late (24 h rise 4% or more) against not late, with the sample size next to every number. Feeds C1 and C2.

Claude on the other strategies (veto only, shadow first) is step 2 below.

Built 2026-12-21 (code in git, starts logging after the deployment): Claude gives a HOLD or EXIT verdict on the open positions of the other strategies in the same model call (observation only, action type `OBSERVE`, never executed). Read it with `npm run report:observed-exits`. Decide after at least 15 EXIT calls on closed positions or two weeks: only a clearly positive total after costs justifies a live exit step, and then as a separate, bounded step. Details: [PROFIT_PROTECTION_RESEARCH_2026-12-21.md](PROFIT_PROTECTION_RESEARCH_2026-12-21.md).

## Why this plan

The review found that the AI Trader earned money in a rising market, but the data does not yet show that its picks are better than a
plain basket of the same liquid markets (excess return per trade about -0.18 points, t = -0.33, 37 trades). Before Claude gets more
influence over the bot, we first need a way to tell whether it adds anything. So the order is: measure first, then let Claude brake the other
strategies (never accelerate them), then learn from its own results.

Guard rails that apply to every step below (AGENTS.md sections 8, 9, 28 and 34): nothing bypasses the Risk Manager, Claude never
changes deployment settings, environment variables or live trading, every Claude decision is logged, and a failing model call never opens a position
(fail safe, no new entry).

## Step 1. Measure Claude against a random pick (do this first)

Status 2026-12-20: the logging is in place (migration 8.38, `review_context` per run). Only reviews from the deployment onward carry the shortlist; earlier runs do not.

Goal: after a few weeks, know with numbers whether Claude's choice from the shortlist is better than a random choice from the same shortlist.

Design:
- At each review the brief already contains about 26 shortlisted candidates. Store that list (symbols, price at review time, tags) with the run.
  Check first whether the existing run and signal tables already hold it; if not, one new column or table is needed, which means a migration
  and documentation (AGENTS.md section 12) and the `AI_Crypto_Bot_` prefix.
- A read-only job computes, for each review, the forward return of Claude's pick and of every other shortlist candidate after the same
  holding rules (target, stop, maximum hold time from the signal), with fees and slippage. The "random pick" result is the average over the other candidates.
- Output: per week and in total, Claude's average result per trade, the shortlist average, the difference and a confidence interval. Shown in
  Analytics or as a report; no effect on trading.

Why first: it costs nothing in risk, and it decides whether steps 2 to 4 are worth building.

Decision rule: with at least 60 trades and a clearly positive difference, continue to steps 2 and 3. If the difference stays around zero, keep Claude
as an experiment push only and do not widen its role.

## Step 2. Claude as a brake on the other strategies (veto only)

Idea: Deep Dip, Trend Pullback and Crash Rebound keep their fixed rules. Before the Risk Manager, a signal can optionally be shown to Claude with the market
situation and the coin's own facts, and Claude answers ALLOW or VETO with a one-line reason.

Rules:
- Claude can only remove a signal, never create one or change size, target or stop.
- Timeout, invalid answer, model error: ALLOW (the original rule decides). A veto is an extra safety, not a dependency.
- Each veto is logged with its reason and the later outcome of the vetoed coin (what would have happened), so the value of the brake is measurable.
- Start in shadow mode: Claude answers and the answer is stored, but the trade is not blocked. After enough signals compare the vetoed
  group with the allowed group. Only when the vetoed group clearly did worse, enable blocking.
- Cost: one short call per signal. These strategies fire rarely, so the extra tokens are small. Daily call and token limits stay in force.

Open questions: whether Claude gets any news source (without news he can only judge price action), and whether Crash Rebound and Squeeze Breakout (very rare,
bigger bets) should be excluded because there is too little data to ever evaluate a veto.

## Step 3. Lessons from Claude's own results

Idea: after every closed AI trade a small record is built from numbers, not written by Claude: entry context (late tag, 24 h rise, market situation),
outcome, time held, whether the target, the stop or the time limit ended it. A summary of the last 20 to 30 such records per context goes into the brief
("late buys: 3 of 13 won; not late and rising: 14 of 19 won").

Rules:
- The statistics are computed by code, so Claude cannot talk himself into a pattern from three trades.
- Show the sample size next to every number; hide contexts with fewer than 8 trades.
- No new table is needed if the numbers can be derived from existing trades, signals and run rows (preferred, in line with the
  on-demand principle in AGENTS.md). If a table turns out to be necessary: migration, documentation, verification.

## Step 4. Strategy advice from Claude (advice only)

Claude writes a short, regular advice: which strategy fits the current market situation, whether his own share should go up or down, which
strategy has been unreliable. It is shown on the dashboard or the Strategies page and logged. No automatic action; the operator decides.
This fits AGENTS.md sections 22 and 23 (compare strategy performance, recommend improvements). Build it after steps 1 and 3, because it needs their numbers.

## Step 5. Daily summary in plain language

A morning report in Dutch: what happened, which strategy contributed, where the risk sits. Low risk, little value for results, so it comes last.

## Not planned (and why)

- A second model for exits: the review found that every tested early-exit rule lost points; only worthwhile if step 1 shows Claude is clearly better than fixed rules at this.
- Ranking a wider list with a cheaper model: more construction work for an uncertain gain; reconsider only if step 1 shows that Claude's choice is noise.

## Order and effort (rough)

| Step | Risk to trading | Needs migration | Rough size |
|---|---|---|---|
| 1 Measure against a random pick | none | maybe | medium |
| 2 Veto on other strategies (shadow first) | none in shadow, low when blocking | likely (veto log) | medium |
| 3 Lessons from own results | none (brief only) | probably not | small to medium |
| 4 Strategy advice | none (advice only) | no | small |
| 5 Daily summary | none | no | small |

## Operations note: the 15:06 engine error on 2026-12-20

Cause: change D contained a database-level dedupe for the execution audit (insert a skipped decision only once). The query read
`outcome` and `reason_code` from `AI_Crypto_Bot_Paper_Execution_Audit`, but the paper writer role only has column-level SELECT on
`evaluation_run_id`, `portfolio_id`, `decision_id` (migration 8.16) and `strategy_version` (migration 8.28). PostgreSQL answered SQLSTATE 42501
(permission denied), the paper-trading stage of one cycle failed (`runtime_cycle_failed`, code 42501) and an error notification was sent. The failure appeared right after
the first run following the restart with commit D. The earlier cycles with commits A to C were clean.

Fix: the dedupe code and its test were reverted (commit "Revert the audit dedupe"), the engine was restarted. The service was never down; one cycle's paper-trading stage did not run.
The unit test did not catch it because the in-memory database test connects as a superuser, so privileges were not exercised.

Follow-up (optional, small): a migration `GRANT SELECT (outcome, reason_code) ON TABLE public."AI_Crypto_Bot_Paper_Execution_Audit"` to the paper writer role would
allow the dedupe again. That fits the standing exception for read-only grants (migration file in `raspberry-pi/migrations/`, CHANGELOG and DATABASE.md,
verification afterwards, report to the operator). The audit table grows by duplicate skip rows until this is done; that was already the case before D.

## Planned measurement: EXIT and ADJUST under prompt version 2026-12-20-abcd (due 2026-12-23)

Reason: the first review under the new prompt (2026-12-20 15:46, TAO-EUR, EXIT at -3.1% in a WEAK market) sold earlier than the previous verdicts suggested. The aim of B and C is to protect profit and limit loss in a weak market; whether that pays off is not yet measured (the weak branch of B rests on 2 trades).

Do on or after 2026-12-23 (at least about 50 reviews with `review_context.promptVersion = '2026-12-20-abcd'`):
1. Take every accepted EXIT action and every ADJUST that raised a stop since 2026-12-20 15:46 (signals table, joined to the runs with the prompt version), plus the same kinds before that time as baseline.
2. For each EXIT: price at the sale, and what the coin did after (1 h, 4 h, 24 h, plus what the stop or target of the original plan would have given). Report euros saved or lost against letting the plan run, split by market situation (WEAK or not).
3. For each stop raise: was the position later stopped out near that raised stop, and what would the original stop have given.
4. Compare with the EXITs from before the new prompt and with the baseline in the pre-live review (average net per trade above +1.1%, late entries under 15%, weak weeks no worse than plan-only).
5. Decide: keep the weak-market rule, soften it (for example require a larger loss or a broken structure before EXIT), or drop it. Do not change it before this measurement unless something clearly breaks.

Before starting, first check the Pi journal for runtime restarts in the period (a restart delays exits and makes the first cycle slow; see docs/KNOWN_ISSUES.md).

## Update 2026-12-21 (evening): could the weekend losses have been recognised in advance?

- Trend Pullback, replay of the real engine over two years (tiers on, floor off, 60 positions, costs included; script `research-engine/scripts/trend-pullback/replay-exits.mjs`, new entry filter `EX.breadth = [hours, percentDown]`): base +EUR 343 (drawdown 97 / 83); skip entries when 24h breadth >= 70% down: +291 (87 / 94); >= 80%: +275; 4h breadth >= 70%: +108; both: +251. Conclusion: a breadth filter on Trend Pullback costs EUR 50-235 of profit and does not lower the drawdown. Rejected. The dips bought in weak markets also produce many of the winners.
- Live Trend Pullback trades since 2026-12-01 (14 closed): 24h breadth >= 70% down at entry: 11 trades, 1 win, -EUR 38.0; below 70%: 3 trades, +23.4. One cluster (the weekend), not enough to overrule the two-year replay.
- All Trend Pullback entries from 12-20 13:00 UTC were made at 24h breadth 70-93% down, while the BTC regime (BTC above its 144h average) stayed ON (BTC 0.4-3.3% above it). The regime only looks at BTC.
- First Claude OBSERVE verdicts after the restart: PEPE EXIT (engine sold 1 h later, about 0.4% lower), AERO EXIT (engine sold 1 h later, about 1% lower), ONDO EXIT twice (price rebounded, still open +EUR 1.3). Too few to judge.
- Since the portfolio peak (2026-12-19 11:53 UTC): AI Trader 20 sales, 4 wins, -48.4; Trend Pullback 14 sales, 3 wins, -14.6; Deep Dip +15.7; open positions -5.0.

### AI Trader by market phase (2026-12-21, 43 closed AI trades, UTC)

| Phase | Trades | Wins | P&L |
|---|---|---|---|
| Before 12-19 00:00 (healthy market) | 24 | 18 | +95.8 |
| 12-19 00:00-12:00 (top of the rally: 24h median +5..7%, 24h breadth only 4-14% down) | 9 | 2 | -17.8 |
| After 12-19 12:00 (market turns; 4h breadth >= 70% down from about 17:00) | 10 | 1 | -31.7 |
| Total | 43 | 21 | +46.3 |

- The weak signal was not late in Claude's own words: from 12-19 02:48 the market view said "alts overbought, a broad pullback is the main risk", at 06:15 "rally stalled", at 11:49 "late-stage, 4h momentum fading", at 17:53 "risk-off drift". He still bought at almost every hourly review (19 buys in 22 hours). The experiment push (only after 3 reviews without a buy) cannot have been the cause.
- Candidate rules on these 43 trades (fitted afterwards, tiny sample): 4h >= 70% down and 6h median < 0 (built) blocks 7 trades for -2.3; 24h median >= +4% blocks 17 trades (5 winners) for -6.8; >= +5% blocks 14 for -16.8; max 3 buys per 12 h gives +63 vs +46 but is a one-sample fit. Caution words in the market view do not separate winners from losers (17 cautious trades before 12-19: +56.3). No robust rule found; all candidates are hypotheses to re-test on 80-100 trades.

### Push check (2026-12-21): the push was on for nearly every AI buy

41 of the 43 AI buys came as the 4th review after 3 reviews without a bought position, i.e. when the push clause was active (in the healthy phase as well). The push pause uses 24h breadth (>= 55% down); on 12-19 that was only 4-25%, so it never paused. Idea to test: let the model state a market phase per review and switch the push off (not the model's own buying) at LATE / RISK_OFF. Retro-test on the market-view text (words stall / late-stage / fading / risk-off / weakening / pullback risk, picked after reading, so a hypothesis only): 16 flagged buys -25.6 (avg -1.60), 26 unflagged +71.9 (avg +2.77). Confidence is a constant 70 on every buy, so it carries no information.

### Built 2026-12-21 (evening): market phase

The idea of the previous sections is built (docs/AI_TRADER_FLOW.md, "Market phase"): the model states OK, LATE or RISK_OFF every review; push off in LATE and RISK_OFF; Trend Pullback and Squeeze Breakout open nothing in RISK_OFF; Deep Dip and Crash Rebound exempt; always on in paper mode. Retro figures on the executed trades (keyword proxy, in-sample): AI Trader 43 trades +46.3 becomes 26 trades +71.9; Trend Pullback 16 trades -18.8 becomes 3 trades +20.1 (LATE is deliberately not restricted there, it would remove LISTA, +27.7); Deep Dip unchanged +16.0; total +43.5 becomes +108.0 on 32 of 62 trades, about +64. Measure again on real phase values after about two weeks.

## Open: did Claude see the turn in time? (noted 2026-12-22)

First check of the market phase (2026-12-22): 20 of 20 reviews since 2026-12-21 21:39 UTC stated RISK_OFF, all valid and consistent with their own text; Trend Pullback was blocked 12 times each on ENA, PUMP and VET (05:03-05:56 UTC, audit reason `MARKET_PHASE_RISK_OFF`). The phase has not changed yet, so its timing cannot be judged. To do once the phase has left RISK_OFF for the first time and the market has run on for about 1-2 days: compare the first better phase with the real turn (4h and 24h breadth, BTC, what Deep Dip, Trend Pullback and the AI Trader would have earned in between); check whether the phase was too sticky (2026-12-22 03:18-04:51 UTC the 4h breadth was only 12-21% down but the phase stayed RISK_OFF because 24h breadth was still 79-88% down); check flapping and the AI buys after the switch.
Also in that check, the missed-profit question (operator, 2026-12-22): which buys did the phase rule stop, and how much did it leave on the table? Trend Pullback and Squeeze Breakout: every blocked signal is in `AI_Crypto_Bot_Paper_Execution_Audit` (reason `MARKET_PHASE_RISK_OFF`, with symbol, time and price); replay each distinct signal with the real exit rules on the candles (`research-engine/` replay) and add up the result, counting a signal that repeats every 5 minutes only once and respecting the slot and budget limits. AI Trader: no buys are logged when the push is off, so only the shortlist stored in `review_context` and the AI's own comments show what it passed on; treat that part as an estimate. Compare both with the losses the rule avoided in the same weeks, so the net effect is known.

### Market phase review and replay of the blocked signals (2026-12-23)

Data: 82 completed reviews 2026-12-21 21:39 to 2026-12-23 10:39 UTC (no gap over 31 minutes, no failed run), basket of 45 liquid markets, live positions and audit. Phases: RISK_OFF to 12-22 20:11, OK 20:33, LATE 20:54 to 12-23 01:45, RISK_OFF 02:16 to 05:53, OK from 06:24; no flapping.

- LATE was right: not-late shortlist coins lost -0.3% to -3.4% in the 4 hours after each LATE review. RISK_OFF on 12-22 02:16-05:22 was right (-1% to -2% in 4 h). Gate closed during the spike of 12-22 16:34-20:11 (+4% to +6.5% in 4 h): not foreseeable; the first OK came after the jump. RISK_OFF reviews outside that spike: mean 4 h forward -0.16% (n=37), -0.86% after costs, so opening them would not have paid.
- Replay of the real Trend Pullback engine (archive plus database 15m candles, 112 markets, 12-16 to 12-23): the three phase-blocked signals of 12-22 05:00 (ENA, PUMP, VET). ENA and PUMP were also refused by the 24 h loss cooldown (the phase check ran first); replayed without the cooldown they lose -3.8% (-5.75) and -5.3% (-7.92), both stopped out just before the evening spike. VET: hand calculation, about -0.4%, still open. The phase block saved up to EUR 13.7 and cost nothing. Trend Pullback since 12-16: 16 live trades, about -19 EUR, 13 losers; the loss comes from the six simultaneous entries of 12-20 23:04 (about -27), not from the phase gate. Entry limits stay rejected.
- All four AI buys of 12-23 (TAO, ENA, SUI, QNT) were push buys (every 4th review); the AI never bought on its own in this period. The push reads the phase of the previous review (one review of lag). A rule to reject a push BUY when the same answer says LATE or RISK_OFF would have changed nothing in 82 reviews (both lag cases were already stopped by the 24 h pause or the weak-market block), so it is not built.
- Built: audit order (cooldown before phase) and restoring the push pause after a restart. Open: AI buys of 12-23 (4 open, -1.1% to +0.4% at the time of writing); OBSERVE verdicts are 109 EXIT against 2 HOLD under the phase prompt (EXIT-biased, judge with the two-week measurement); capital-share situation also forgets its 3-hour wait on restart; consider pacing push buys (one per hour fills the six free slots in half a day, correlated) only after measurement.

### Second pass over the AI Trader logs (2026-12-23, midday)

- Portfolio value (snapshots): 2147.90 at the peak 12-19 11:53, 2094.46 at 12-20 15:45 (A-D live), 2046.33 at 12-21 16:48 (weak-market block live), 2038.86 at 12-23 11:46. The bleeding is -102 in the 53 hours before the weak-market block and -7.5 in the 43 hours after it. Part of that is a flat market and no new trades; the last Trend Pullback sale was 12-22 06:03.
- Simulated cost of having no gates: a push buy at every 4th review from 12-21 21:39 to 12-23 06:24 (17 hypothetical buys of EUR 150, average of the not-late shortlist, 0.7% costs, plain 4 h or 12 h hold): about -9 EUR (4 h) to 0 (12 h), 7 of 17 above costs. So the gates avoided little money in that flat stretch; the evidence for them is the LATE and 12-22 02:00 windows (-2% to -3% per entry) and the earlier week.
- Claude is not a stock picker yet: coins he put on WATCH (353 observations, not late) did 0.00% in 4 h and -1.05% in 12 h against -0.44% and -0.94% for the other not-late shortlist coins; only 23-24% of either group beat the costs.
- OBSERVE verdicts since 12-21 16:48 (report logic of observed-exit-report.mjs): 4 closed Trend Pullback positions, Claude said EXIT earlier on all four, advantage +EUR 5.05 (all in a falling market); Deep Dip ONDO, still open, 94 EXIT votes at -1.7% while the position is now -0.2%: -2.88. Total +2.17 on 5 positions, far below the 15 closed calls the plan asks for. If an exit role is ever given it should exclude Deep Dip.
- Push buys still go ahead when Claude calls the market selective (all five buys of 12-23, TAO to PROM, carry texts like "BTC rally on thin volume", "selective, small-risk entries only"); phase OK is a wide label. Candidate: pace the push (one per 2 hours while 4 h breadth is above 50% down or the 6 h median is negative) or let a "cash" market_view switch the push off. Needs measurement first; five open positions are at -1.0% to +0.8%.
- Journal retention on the Pi is about 9 hours (journald holds 17 MB; the oldest line is 12-23 03:20 local), so restart, gap and failure analysis of earlier days is no longer possible. Candidate (needs a root change on the Pi, operator decision): raise the journald limit (SystemMaxUse) so at least 7 days stay.
- Health: since 12-23 02:20 UTC 111 cycles completed, no partial ingestion, no warning or error lines; 0 failed AI runs since 12-19; cost about USD 3 per day at about 19k input tokens per review.

### Push pacing and 4 h breadth rule: simulated on the real push buys (2026-12-23, evening)

Trigger: six push buys of 12-23 (TAO, ENA, SUI, QNT, PROM, TRUST), all "[experiment pick]" at confidence 60-62, all `push.wanted = true`, all in phase OK with 24 h breadth STRONG (14-27% down), while the model's own market view said "selective, BTC rally on thin volume". QNT hit its stop (-3.8%), TRUST was exited by the model after one hour (-2.5%). The phase turned LATE only at 14:33, after the last buy. Question: would pacing the push (at most one buy per 2 hours) plus switching it off while at least 50% of the liquid markets are down over 4 h have helped?

Data: the 47 push buys of 12-16 to 12-23 that became a position (each matched to its signal; proposals the validator or Risk Manager rejected are not in it), real realized P&L (open ones at the unrealized value), 4 h breadth rebuilt from candles (mean error 4.5 points against the stored value on 50 reviews). Script `research-engine/scripts/ai-trader-sim/push-pacing-sim.mjs`, rows `push-pacing-rows-2026-12-23.json`, query `push-pacing-rows.sql`.

| Rule | Buys kept | P&L (EUR) | Difference |
|---|---|---|---|
| none (actual) | 47 | +37.19 | |
| 4 h breadth >= 50% down | 30 | +8.74 | **-28.45** |
| at most one per 2 hours | 34 | +47.22 | +10.03 |
| both | 25 | +14.01 | -23.18 |
| 4 h >= 60% and pace 2 h | 29 | +32.19 | -5.00 |

- The 4 h rule blocks 17 buys worth **+28.45** (10 winners): weak 4 h tape was often a rebound (12-18: ICNT, WLFI, BCH, SOL, UNI winners). Same conclusion as the 2026-12-21 note ("no market-state rule separates the losers cleanly yet"). **Rejected.** On 12-23 alone it would have removed the two winners (TAO, PROM) and cost -2.85.
- Pacing alone: +10.03 on 47 buys (+5.82 on the 6 of 12-23), but the standard deviation per trade is about EUR 5 (standard error of the sum about EUR 35), so this is inside the noise; blocked buys are removed without a replacement (upper bound); capital, slots and cooldowns are ignored. **Open as a hypothesis, no build.** Keep it on the candidate list with the earlier note on pacing.
- Also checked: the "stricter" Trend Pullback rules of the last days are the BTC regime (since 12-14), the RISK_OFF pause (12-21 22:30) and the tiered trail (exit, 12-21); the position limits became looser (5 to 8 to none on 12-19). The Trend Pullback entry limits and market-fall blocks were already rejected with a two-year replay (see above), so the "TP blocked in LATE" and "max TP entries per hour" ideas are **not** re-proposed. One open observation: CC-EUR (Trend Pullback) was bought at 15:04 while the AI said LATE ("entries blocked"); LATE does not pause Trend Pullback, only RISK_OFF does. One case, no evidence yet.

**Re-run rule:** a new analysis of the push, of pacing or of a market-state gate must re-run this simulation on the then-current data instead of quoting these numbers: regenerate the rows with `push-pacing-rows.sql` (tunnel needed; from 2026-12-21 17:00 the stored `down4hPercent` exists and is used first), run `node push-pacing-sim.mjs rows.json --cut=<date>`, and state the number of buys and the number of days. Do it at the 2026-12-30 measurement at the latest, and split by market day type (a falling day is still missing from the sample).

### Tighter Trend Pullback trail (2% from +8%): rejected, no gain (2026-12-25, operator question)

Question: the trail gives back part of a peak (CC-EUR peaked +10.4%, sells near +6%); what would a tighter step have earned? Variant A: 4% / 3% from +6% / **2% from +8%** (now 2.5% from +10%). Read-only; real trades from the Pi database and the real engine in `research-engine/scripts/trend-pullback/replay-exits.mjs` with `RULES='{"tighterTrailFromGainPct":8,"tighterTrailPct":2}'`.

- **Real Trend Pullback trades (17, 2026-12-19 to 2026-12-25, hourly closes from the database):** only LISTA (peak +10.9%) differs: -0.57 EUR (sold at 07:00 instead of 11:00 UTC). The other 16 never reached +8% (13 of the 16 closed trades lost 2.7 to 5.0 EUR each at the 4% step; only 3 trades ever passed +6%). CC-EUR (best close +9.4%) is unchanged so far: with A the stop would be 0.07966 instead of 0.07885, about +1.1 points more if it falls from here. Note: the three LISTA trades of 12-19 to 12-21 ran with the old flat 4% trail (before the tiers), so the simulation of the current rules does not reproduce their real exits (+27.71 / +0.23 / +0.74).
- **Two-year replay of the real engine (EUR 150 per position, 60 positions, 0.25% fee + 0.10% slippage per side, current watched list: 77 markets year 1, 99 markets year 2):** current rules +137.5 / +205.5 = **+343.0**; variant A +117.4 / +220.0 = **+337.4**. Difference -5.6 EUR over two years, year 1 -20.1 and year 2 +14.5: inside the noise. The baseline +343 equals the trail-only result of docs/reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md.
- **Verdict:** a tighter top step neither helps nor hurts measurably; the rule stays. Not re-proposed unless a new sample (more trades above +8%) says otherwise. An even tighter step (2% from +5%) would have sold CC-EUR on 12-24 at +1.7 EUR instead of +9.0 EUR (simulation, real trades), so it is not worth testing further here.

### Interim check 2026-12-25 (read-only; window 2026-12-23 10:39 UTC to 2026-12-25 ~21:00 UTC)

Documents used: the 12-30 measurement spec, this list, OPERATIONS_LOG, CHANGELOG, KNOWN_ISSUES, `git log`, Pi journal (since 12-23), live database via the tunnel. Times below are UTC unless marked CET.

- **Health:** 653 cycles, 0 warn/error lines, no RUNTIME_ACTIVITY_INTERRUPTED. Pi outage 16:07-18:17 UTC on 12-25 (planned shutdown). 169 AI reviews, 0 failed, 0 null market phase, only prompt `2026-12-21-phase`.
- **C5 (exit-check gap) verified:** median 60 s, p95 63 s, max 72 s (12-21 to 12-23) and max 123 s (12-23 to 12-25), no gap over 5 minutes outside the outage and restarts. Baseline was median 58 s, p95 219 s, 43 gaps over 5 minutes. The fix works.
- **New observation, not fixed:** one 5-minute slot is skipped at every 4-hour mark (00/04/08/12/16/20 UTC), about 6 per day, because candle ingestion runs long there (median 116 s, p95 253 s, max 392 s). Harmless so far (exit checks stay within 123 s), but note it.
- **AI Trader cost:** about USD 5-6 per full day (12-23: 5.38, 12-24: 6.12), higher than the earlier ~USD 3 estimate. Average input about 19k tokens per run, latency about 10 s.
- **Portfolio:** 2057.40 (+57.40); peak 2149.76 on 12-19, maximum drawdown 5.7% (limit 15%). Only CC-EUR open.
- **Market phase fill:** valid in 169/169 reviews: LATE 118 (70%), OK 31, RISK_OFF 20; 9 phase changes in about 59 hours. Push wanted in 128 reviews but fired only 4 (all 12-23): 27 stopped by the 24 h pause, 97 by the previous review's phase (LATE/RISK_OFF). No AI buy since 12-23 21:33 CET (about 2 days idle). In this window the phase did not predict market direction (the whole market drifted up); gates cost about nothing, evidence inconclusive (overlapping reviews, one rebound, about 3 episodes).
- **AI trades (50 closed, +56.56, mean +1.13, SD 5.59, 95% interval about -0.45 to +2.71, still includes 0):** by 24 h rise at buy: under 4%: 36 trades +88.06; 4% or more: 14 trades -31.50 (3 winners). Exits: TARGET 12 (+95.71), STOP 17 (-17.29), model EXIT 20 (-21.07), TIME 1 (-0.78). Since the market phase went live: 7 trades, all phase OK, +10.29.
- **C1/C2 (block 24 h rise of 7% / 4%):** the pattern holds, but the LATE tag already avoids it: since the tag (buys from 12-20 14:44 UTC) only 1 late trade (-1.11) vs 6 not-late (+11.40). A hard block would have touched 1 trade. **Recommendation: do not build.**
- **Model EXIT vs original plan (20 exits, 15 m candles, stop fill -0.3%, target/time -0.1%):** plan minus actual = -3.71 EUR (model exits slightly better); without the outliers XRP (+9.47) and PEPE (+4.90): -18.08 on 18 exits. Not significant (SE about 0.65 EUR per exit; ADJUST effects ignored). **No change** to the weak-market rule or the prompt.
- **OBSERVE (`report:observed-exits`, since 12-11):** 5 closed calls (4 better, +3.56 in total), CC-EUR still open (Claude voted EXIT in 66 of 157 reviews; following it now would cost -10.53). Claude calls EXIT on nearly everything; no evidence for a live exit role; criterion of 15 closed calls not met.
- **CC/CFG candles:** CC-EUR and CFG-EUR have 1m/15m/1h/4h/1d candles through 12-25 20:00 UTC. CC-EUR has 684 decisions since 12-23, CFG-EUR 0. Only 37 of 146 enabled markets have any decision row since 12-23; **checked later on 12-25: normal.** The latest analysis runs cover all 146 markets (CFG-EUR and CC-EUR are in the universe) but store only about 18 decisions per run: each strategy writes a decision only for markets that pass its own pre-filter (Crash Rebound for a fixed set of large markets, Trend Pullback for markets in an uptrend or watched/held, Deep Dip for markets near a dip). CFG-EUR simply never passed a pre-filter. Verified later: CFG-EUR fails the liquidity filter. Its 24 h turnover is about EUR 49k against the EUR 200k minimum of Trend Pullback and Deep Dip (rise over 7 days about +11% and price above the daily average would pass). Crash Rebound records only a fixed list of large markets. CFG-EUR is therefore analysed but too thin to trade; no bug. Decision for the 2027-01-05 watched-markets re-check: CFG-EUR is a candidate to disable if it stays this thin.
- **SSD:** one unexplained USB disconnect 65 s after the 19:17 boot, not repeated; SMART not available (smartmontools not installed, operator declined).
- **Status of the list:** C3 built, C5 verified, C6 rejected, C7 open (low), push pacing still an open hypothesis (re-run the simulation on fresh rows at the 12-30 check), tighter trail rejected.

### Thin markets: what a lower turnover threshold would earn (2026-12-25, operator question after CFG-EUR)

Question: CFG-EUR is rising but fails the EUR 200k turnover filter (Trend Pullback, Deep Dip) and the EUR 300k brief filter (AI Trader). Do we leave profit on the table, and what is the risk? Read-only. Real engine replays (`trend-pullback/replay-exits.mjs`, `deep-dip/replay.mjs`, both now with `SLIP`, `WATCH`, `NOTIONAL` and, for Deep Dip, `SHARED_TURNOVER` options), 146 watched markets (99 in year 2), two years (2024-12-20 to 2025-12-14 and 2025-12-14 to 2026-12-15), EUR 150 per position, 60 positions, 0.25% fee. Thresholds: 200k (now), 100k, 50k and none (Deep Dip also lowers its shared 20-day median filter to half). The 0.25% spread gate stays on (spreads come from the 2026-12-15 order book). Two cost cases: slippage 0.10% (as always) and 0.30% per side (thin coins). Summary script: `research-engine/scripts/trend-pullback/thin-market-summary.mjs`.

| Strategy | Threshold | Trades | Net, slip 0.10% | Net, slip 0.30% | Extra trades vs now (0.10% / 0.30%) |
|---|---|---|---|---|---|
| Trend Pullback | 200k (now) | 157 | +343 | +251 | - |
| Trend Pullback | 100k | 175 | +333 | +230 | 18 trades: -10 / -20 |
| Trend Pullback | 50k | 182 | +340 | +211 | 25 trades: -3 / -40 |
| Trend Pullback | none | 183 | +333 | +205 | 26 trades: -10 / -46 |
| Deep Dip | 200k (now) | 40 | +180 | +160 | - |
| Deep Dip | 100k | 46 | +201 | +182 | 6 trades: +21 / +22 |
| Deep Dip | 50k | 48 | +188 | +169 | 8 trades: +9 / +9 |
| Deep Dip | none | 52 | +200 | +179 | 12 trades: +20 / +19 |

- **Trend Pullback: nothing left on the table.** The extra thin-market trades (up to 26 in two years, 19 markets) net -3 to -10 EUR at normal costs and -20 to -46 EUR at higher slippage. Winners (+96) and losers (-106) cancel. The 2026-12-14 finding that thin coins "wake up" is true, but it is already caught by the 200k gate; below it the gain disappears into costs.
- **Deep Dip: about +20 EUR over two years at best (about 10 per year), 6-12 extra trades.** Not stable (100k +21, 50k +9, none +20), inside the noise, and the sample is tiny. Not worth a rule change.
- **Crash Rebound and Squeeze Breakout: by design nothing to gain.** Crash Rebound trades a fixed list of 12 large markets; Squeeze Breakout buys only the 5 most liquid markets on an event day, so a lower threshold changes nothing.
- **AI Trader: not testable with a replay** (the model cannot be replayed); its EUR 300k brief filter stays.
- **Risk of taking thin markets:** the worst single trade does not change (Trend Pullback -9.5 EUR, Deep Dip -22.6 EUR), so the hard stops hold in the replay. What the replay cannot show is real depth: in live trading a thin book fills worse than the order-book spread suggests, and a stop may not fill at the stop price. EUR 150 is about 0.3% of a EUR 50k day, so size is not the problem, but exits are. That is the live risk, not the paper risk.
- **Bias note:** the 146 watched markets were chosen with hindsight (a survivor set), so thin-coin results here are, if anything, flattered.
- **Verdict:** together at most about +20 EUR in two years (about +5% of the Deep Dip result, and zero for Trend Pullback) against a clear cost and live-risk side. **Do not lower the thresholds.** CFG-EUR stays a candidate to disable at the 2027-01-05 watched-markets re-check.

### Profit lock research (2026-12-26, operator question)

Evidence: [PROFIT_LOCK_RESEARCH_2026-12-26.md](PROFIT_LOCK_RESEARCH_2026-12-26.md). Operator 2026-12-26: floor +6% -> +0.7% and +11% -> +8% switched on (replay +14 EUR in two years, small). Open: the same floor for Squeeze Breakout and Crash Rebound is untested; shadow candidate "4 h breadth >= 80% down and gain > 6% -> trail 2%" (+13 to +17). Rejected: locks closer than about 4 points under the peak, any lock below +6%, take-profit under +30%, volatility-based stops, a sell right for Claude.

### Market turn: can the loss be limited by selling? (2026-12-26, operator question)

Trigger: 2026-12-26, four AI push buys closed at -9.79 EUR after the market turned around 02:40 UTC (first strong BTC/ETH 5m candle); Claude stated RISK_OFF at 03:06 UTC. All times UTC. Position size EUR 100.

**Real trades, sell at the turn** (difference against the actual result, EUR):

| Rule | Result |
|---|---|
| Claude switches to RISK_OFF (3 moments since 2026-12-21) | -17.7 (of which CC-EUR, still open, -15.4); 2026-12-26 alone +4.3 |
| Claude leaves OK (LATE or RISK_OFF) | -26.1 |
| 70% of liquid markets down over 4 h and 6 h median < 0 (since 12-16) | -10.5: days 20/21 +51.5, days 18/23 -63.9 |
| BTC -0.5% / -0.75% / -1% in 15 min | AI Trader trades -111 / -111 / -82; Trend Pullback +22 / +22 / -14 |

**Two-year replay of the real Trend Pullback engine** (`replay-exits.mjs`, `EXITS='{"btcDrop":0.5}'`, watched list of 2026-12-26, both years): no trigger +357; BTC 15m drop 0.5% +93; 0.75% +119; 1% +369; 1.5% +362. Selling only the positions in profit at the trigger: 0.5% +113, 1% +354.

**Simulated AI-like entries, two years** (`research-engine/scripts/ai-trader-sim/market-turn-exit-sim.mjs`: 11,275 + 12,947 entries, target +5%, stop -3%, 36 h, costs 0.7% per round trip; 7 triggers x 9 actions, then 7 x 5 with a placebo). Selling or tightening at a broad turn looks positive in both years (up to +0.08% per trade, +1% on the worst 10% of days), but the **same triggers shifted by 3 and 11 days give as much or more**. The excess over the placebo is at most +0.006% per trade. The "gain" is only less time in a sample with negative drift; the triggers have no skill in seeing a further fall. Faster signals (1 h breadth >= 85/90%, BTC -0.7% in 30 min) did not change this.

**Entry conditions on the same entries** (`market-turn-entry-sim.mjs`): BTC near its 7 d high on thin volume (the state of the night of 12-26), thin volume alone and night hours do not separate. 4 h breadth >= 50% down is worse in both years but small (-0.29 and -0.11 point).

**Cap on simultaneous push positions** (51 real push buys 12-16 to 12-26, blocked buys simply removed, sale days in CET):

| Cap | Buys | P&L | Largest fall of the running total | Worst day |
|---|---|---|---|---|
| none | 51 | +29.6 | 55.1 | -25.0 |
| 5 | 34 | +27.3 | 33.1 | -20.8 |
| 4 | 30 | +23.5 | 29.9 | -17.5 |
| 3 | 22 | +19.3 | 21.6 | -12.4 |
| 2 | 16 | +17.7 | 16.0 | -7.0 |

On 2026-12-26 a cap of 3 would have skipped HYPE (+2.7 EUR).

**Verdict:**
- **No sell-at-the-turn rule.** Rejected for Claude's phase, breadth, BTC drop and fast variants; do not re-propose without a placebo test that shows an excess.
- **What does limit a turn loss is less exposure beforehand.** A cap on open push positions is the candidate (cap 3 or 4). It is a risk limit, not a better forecast: it gives up some profit (about -10 EUR at cap 3 in this sample), the sample is 8 buy days and the cap values were compared after the fact. **Not built; operator decision.**
- Model confidence 60-62 is only the entry gate (minimum 60); all AI buys are at 62 or lower, so raising it amounts to no buys.


### Turn-risk measurement built (2026-12-26)

Operator request after the market-turn research: does Claude see a turn earlier with faster data? Built as measurement only (docs/AI_TRADER_FLOW.md, "Turn-risk measurement", with the evaluation rules). Evaluate not before 2027-01-09. Do not act on the rating before that.

### Derivatives data as a turn signal: tested, nothing usable (2026-12-26, operator question)

Data: Binance USD-M public open interest, long/short ratios, taker ratio and funding for BTC and ETH, 5-minute, 2024-12-10 to 2026-12-26 (`D:\GIT\Bots\_research-data\binance-derivatives`, scripts in `research-engine/scripts/market-turn-derivatives/`). 7,326 hourly moments and the simulated entries of the market-turn research. Sharp fall = the median liquid Bitvavo market is 1% or more lower within 2 h (base rate 22% in year 1, 15% in year 2). Thresholds from year 1, year 2 as the check; 80 signal variants, so single good cells are expected by chance.

- Extreme open interest moves make sharp falls more frequent (up to about 33%), but sharp rises too: it is mostly volatility, as price volatility alone also shows.
- Best survivor: ETH open interest up in 1 h (top 10%): fall 27% / 25% against 22% / 15%, above all three time-shifted placebos in both years. Still no fall in about 3 of 4 cases, and the simulated entries are not worse in both years (+0.24 / -0.69 point).
- "Top long/short ratio high" and "long/short falling" do not beat the placebo on the entries; our own trades bought while "long/short top 10%" was on made +48.7 EUR (14 trades).
- Night of 2026-12-26: no signal was on before the drop of 02:40 UTC (open interest and long/short were flat or falling slowly; the first flag, BTC open interest up, came at 04:30, during the fall).

**Verdict: nothing built, not added to the brief.** Not tested: liquidations (no free history) and order book data.

### Order flow (CVD) as a turn signal (2026-12-26, operator question)

Data: Binance spot 5m BTC and ETH candles with taker buy volume, two years; same moments, simulated entries and placebo method as the derivatives test. CVD = (aggressive buys - aggressive sells) / volume.

- Divergence (price up while sellers dominate) and BTC CVD: no consistent excess over the placebo.
- **Sharp falls are not predicted** by heavy selling (no lift over base).
- **Entry condition candidate:** simulated entries made while ETH CVD over 1 h (bottom 3%) or 4 h (bottom 3% and 10%) was very negative did worse than other entries by 0.7 to 1.5 point in both years, beyond the worst of three time-shifted placebos. Small overall effect (skipping the 10% variant is worth about 0.08 point per trade), found among about 80 variants, simulated entries only. Our own trades: 2 buys flagged since 12-16 (-5.6 EUR); none of the night of 12-26.
- Rare variant: ETH falling 15 min while buyers are aggressive (1% of the time) precedes more falls; it never fired on a trade of ours.
- Night of 2026-12-26: CVD turned negative together with the price (about 03:00 UTC), not before it.

**Verdict: nothing built.** Next step if wanted: the ETH CVD entry condition on the real Trend Pullback engine over two years. Order book and liquidations have no free history and could only be measured forward.

### Capital rotation as a turn signal (2026-12-26, operator question)

`rotation.mjs`, 48 variants (ETH/BTC, BTC against the median altcoin, over 4 h, 24 h, 7 d), same moments, entries and time-shifted placebos.

- BTC beating the altcoins strongly over 4 h (top 10%): sharp falls a little more frequent than every placebo in both years (+7.5 / +9.6 point), entries not worse.
- **Entry condition candidate:** altcoins falling over 4 h while BTC is within 1% (bottom 10%): simulated entries 1.6 / 2.2 point worse in both years (worst placebo -0.5). No consistent warning of a sharp fall.
- Neither was on before the drop of 2026-12-26 (altcoins were flat to slightly up).
- Not tested: USDT dominance (no free history; rises mechanically when crypto falls), Nasdaq/DXY (closed on the night in question: 03:40 CET on a Saturday after Christmas), put/call and social data (paid or heavy), option expiry (about 24 monthly events in two years, too few; the drop came the night after the December quarterly expiry of 12-25, one case).

**Verdict: nothing built.** If followed up, test this and the ETH selling condition together on the real Trend Pullback engine.

### The two entry conditions on the real Trend Pullback engine: rejected (2026-12-26)

Two-year replay (`replay-exits.mjs` with `BLOCK=`, times from `market-turn-derivatives/entry-block-times.mjs`, watched list of 2026-12-26, thresholds from year 1, three time-shifted placebos per condition). Without a block: +148.1 / +208.7 = +356.9 EUR.

| Block new buys when | Year 1 | Year 2 | Total | Difference | Placebo totals |
|---|---|---|---|---|---|
| ETH CVD 1 h bottom 3% | +148.2 | +184.1 | +332.3 | -24.6 | 297 / 356 / 361 |
| ETH CVD 4 h bottom 10% | +191.0 | +109.6 | +300.6 | -56.3 | 290 / 353 / 362 |
| ETH CVD 4 h bottom 3% | +174.4 | +191.7 | +366.1 | +9.3 | 297 / 359 / 369 |
| Altcoins falling, BTC flat (4 h, bottom 10%) | +184.6 | +191.4 | +376.0 | +19.1 | 350 / 357 / 361 |
| ETH CVD 4 h 10% or altcoins | +246.2 | +109.6 | +355.8 | -1.1 | 291 / 353 / 366 |

No condition helps in both years; the small gains sit within the spread of the placebos. **Not built.** The advantage seen on the simulated entries does not carry over to the real strategy.

### Trend sleeve and other untested ideas (2026-12-26, operator question: how to earn more)

Daily Bitvavo candles 2020-01 to 2026-12-25, 0.35% per side, signal on the daily close, trade at the next open (`research-engine/scripts/trend-sleeve/`).

**C8 (rejected): hold BTC and ETH (half each) only while the coin closes above its 50-day average, otherwise cash.** Not built: rejected by the operator on 2026-12-26 (long holds, about 3 of 4 entries lose a little). Do not propose again without new evidence.

- 2020-2026: +58.7% per year, largest fall 52% (buy and hold: +41%, 74%). This period includes the 2020-2021 bull market; do not expect it.
- Decided at six different hours, 2022-2026 only: +10% to +20% per year, largest fall 36-46%, 2022 about -40%, 2023-2026 positive every year.
- Neighbours 30 to 75 days: +42% to +62% per year (2020-2026). Better than the same rule with a random delay (95th percentile +37%).
- Replay windows (year 1 / year 2): +19.6% / +13.8%, fall 20%. SMA100: +11.7% / -5.9%. Last 90 days: -9%.
- With EUR 500 next to Trend Pullback + Deep Dip (EUR 150 per trade): year 1 +116 on top of +261, year 2 +86 on top of +276; monthly correlation about 0.6; monthly drawdown 50->85 and 92->114 EUR.
- Weaknesses: on other single coins the rule is mixed (LTC, LINK, BCH, DOT lose); BTC+ETH and 50 days were picked after comparing variants.
- State on 2026-12-26: BTC 10% and ETH 3% below their average, so the sleeve would hold cash now.

**Rejected:** Donchian ensemble from the literature (Zarattini et al.), top 5/10/20 with volatility sizing: +8% to +19% per year with a small fall (14-29%), but negative in both replay windows (-13% / -0.5% on top 10). Weekly momentum top 5 of 20: depends on the rebalance weekday (+21% to +41%) and window (7 days +14%, 60 days +9%), inflated by missing delisted coins. BTC calendar rules (turn of month, weekend, Monday): no result after costs. Listing effect: already rejected 2026-12-14. Lower costs: the next Bitvavo fee tier needs about EUR 100k per month; maker orders were already worse. Staking: ETH 0.6-2.0%, SOL 1.1-3.2% per year, only on coins held.

**Trade size (no new rule, operator setting):** replay over two years at EUR 150: Trend Pullback +357, Deep Dip +180 (40 trades, worst -22.6). Live since 12-13: Trend Pullback -23 (16 sales, 3 wins), Deep Dip +15 (3), AI Trader +47 (54 sales, fees 37; not proven). A size per strategy would need a code change.

Operator 2026-12-26: also take a first look at the turn-risk measurement on 2026-12-30, together with the AI Trader re-measurement. It is an interim look (about 4 days of data): report it with the number of ratings and sharp falls, and decide nothing from it; the evaluation from 2027-01-09 in docs/AI_TRADER_FLOW.md stays.

### Market phase timing (2026-12-29, operator question)

Evidence: [MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md](MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md). The phase follows the 24 h breadth (164 of 165 reviews RISK_OFF at >= 70% down) and turns a median 11-12 h after the first 4 h recovery; over two years the market moved on average less than the costs in that gap, so no earlier switch for the AI Trader. Built 2026-12-29 (operator approval): Trend Pullback pauses only at RISK_OFF **and** 24 h breadth >= 70% down (replay +321 against +118 for today's behaviour; the gain rests on two days in September 2026). At the next measurement, judge the live Trend Pullback buys made at RISK_OFF with 55-70% down.

### LATE sticks to itself; volume figure distorted (2026-12-29, operator question)

Evidence: second part of [MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md](MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md). No buys missed overnight. Model replay: the push-off sentence naming the previous phase makes LATE repeat (LATE 8/8 with it, OK 9/9 without). `volumeRatio` is low every night by construction. Candidates, not built, after the 2026-12-30 measurement: remove the previous phase from that sentence; volume against the same hours of the previous days. More facts in the brief did not change the phase and no replay showed profit from an earlier OK.

**Rejected (2026-12-29):** buying at the bottom of a broad weak market, including small targets, coin selection, retest, breakout, two-step buying and large coins only. See the third part of [MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md](MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md).

**Rejected (2026-12-29):** coin picking by Claude's own criteria, as fixed rules (two years) and as blind model picks at 100 recovering weak moments (equal to the average coin, -0.75% per trade after costs). A 2-of-3 winning night is mostly the market. See the fourth part of [MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md](MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md).

### Re-measurement, run on 2026-12-29 instead of 12-30 (operator request)

Data to about 2026-12-29 09:20 UTC, Pi database through the tunnel. **The go-live condition is not met: 58 closed AI trades of the 100 required.**

| Closed AI trades | n | wins | net EUR (fees) | mean EUR (95%) | versus liquid basket, same hold, gross (95%) |
|---|---|---|---|---|---|
| Before the phase (buys 16-19 Dec) | 43 | 21 | +46.27 (31.35) | +1.08 (±1.73) | +0.15% (±0.95) |
| Since the phase (buys 23-27 Dec) | 15 | 5 | +0.18 (7.52) | +0.01 (±1.92) | +0.56% (±1.67) |
| All | 58 | 26 | +46.45 (38.87) | +0.80 (±1.37) | +0.25% (±0.82) |

- All 58 are push buys. Without the 3 best: +6.98.
- Against the other not-late shortlist coins with the same target/stop/time (15 trades): pick +0.13%, others -0.62%, difference +0.75 (±2.04), pick better in 7.
- 24 h rise before the buy: no buy at 4% or more since the phase went live, so C1/C2 have nothing to act on now; do not build. Since the phase: under 2% 9 trades -11.66, 2-4% 6 trades +11.84.
- EXIT versus the original plan: 14 closes, +2.2 points in total (before 12-23 +2.6 on 4, since -0.4 on 10): neutral. ADJUST without an EXIT: -3.0 points on 3 trades since the new prompt (older prompt -14.7 on 20): too few.
- OBSERVE verdicts: 6 closed calls, -11.66 EUR (CC -15.22), needs 15.
- Turn risk (interim): 178 ratings; a fall of 1% within 2 h in 10 large coins (approximation of the defined measure) followed 35. Mean rating before a fall 31, otherwise 29. Ratings >= 50: 11, 6 followed by a fall. No conclusion.
- Portfolio 1051.81 (start 1000 since 12-28), no open positions. 419 reviews since 12-23, all completed, USD 28.78.

### Why the AI Trader never buys without the push (2026-12-29)

Script `research-engine/scripts/ai-trader-sim/push-why-replay.mjs`, claude-sonnet-5-5: 16 stored moments where entries were allowed and the push was not active, one change per variant.

| Variant | Moments with a BUY |
|---|---|
| as is | 0 of 16 |
| without volRatio on the candidates | 0 of 16 |
| without the caution sentences in the system prompt | 0 of 16 |
| without the previous review | 0 of 16 |
| asked for its best coin and honest confidence | 0 of 16; confidence 40-50 (threshold 60) |
| with the push | 16 of 16, confidence 60-62 |

The model's own conviction in its best coin is below the threshold; the push asks for 60+ and the answer states 60-62. The confidence of a push buy therefore carries no information. In the live data 533 reviews without the push had no BUY proposal at all. Limits: variants were not combined; replayed briefs have no open positions. **Decision proposed: keep the push unchanged** (it is the only source of trades and its result is not negative); no evidence that its picks beat the market.

Push rules re-run on fresh rows (`push-pacing-rows-2026-12-29.json`, 56 matched push buys, +41.50 EUR): 4 h breadth >= 50% down -39.44, one buy per 2 h -14.86 (was +10.03 on 12-23: noise), both -47.21. **Neither is supported; do not build.**

## Losing day 2026-12-30: cause, and why 17 and 23 December did win (2026-12-30, operator question)

Read-only, database until 2026-12-30 about 20:30 CET; times CET. 64 AI buys (one, AAVE, still open and marked at the last price).

**Today.** Five push buys at 12:02, 13:03, 14:11, 15:11 and 16:16 (SUI, ONDO, SOL, HBAR, AAVE), while the model's own market view said "no clean early entry" at most of the reviews around them. Peaks only +0.5% to +1.2% against targets of 5-7%; four hit the stop between 18:55 and 20:03 when the whole market turned. It was one market bet taken five times, about one per hour (reviews every 15 minutes since 2026-12-18, push at every 4th).

**Winning against losing days.** The day result follows the market after the buy, not anything visible before it.

| Buy days | Buys | P&L (EUR) | Liquid basket 24 h after the buy | Target reached |
|---|---|---|---|---|
| 16-18 | 24 | +95.8 | +1.4% to +6.4% | 18 |
| 19-20 | 19 | -49.5 | -0.4% to -3% | 4 |
| 23-24 | 7 | +10.3 | +2.8% | 3 |
| 25-30 | 14 | -31.2 | -3.5% to +0.2% | 2 |

Coins' typical daily range fell from about 8% (16-18) to 6% (25-30) while targets stayed 5-6%.

**Claude's choice.** Against the other not-late shortlist coins with the same plan (6% / 3.5% / 48 h, 0.7% costs, 18 buys with a stored shortlist): +0.41 point per trade, 95% interval ±1.96. Not distinguishable from zero. No shortlist feature (1 h to 7 d returns, RSI, distance from the 7 d high, volume ratio, turnover, spread; 4,107 rows) ranks coins consistently in both halves.

**Two years of simulated push-like entries** (liquid, 24 h rise under 4%, rising over 1 h; 1,312 moments per year). Net per trade is -0.77% / -0.88% with plan 6/3.5/48 and between -0.71% and -1.00% with every other plan tried (3/3/24, 4/6/48, 10/5/48, 12/3.5/48, hold 48 h, volatility-scaled). Sixteen market features known before the buy (returns 1 h to 7 d, breadth, BTC, volume, volatility, share of candidates, result of the buys of the previous 12-48 h), split in fifths: no fifth is positive in both years.

**Candidate (not built, operator decision): push adds a position only while fewer than N open AI positions are below +1%.** The model's own buys stay free. Real trades, blocked buys removed:

| Rule | Buys | P&L (EUR) | Largest fall | 17 / 18 / 23 Dec | 30 Dec |
|---|---|---|---|---|---|
| actual | 64 | +21.6 | 73.1 | +25 / +66 / +10 | -21 |
| N=3 | 40 | +32.2 | 28.7 | +20 / +36 / +8 | -14 |
| N=2 | 31 | +12.7 | 26.4 | +13 / +22 / +7 | -9 |
| N=1 | 19 | -12.1 | 23.1 | -3 / +7 / -1 | -5 |

Limits: chosen after the fact, P&L is not monotonic in N, and in the two-year portfolio simulation (5 random seeds, one buy per hour) none of the open-position rules or caps changes the result per trade (-0.82% to -1.01%); they only lower exposure, total loss and the worst day. It limits damage, it does not predict.

Not tested: whether a stronger model ranks the stored shortlists better (needs model calls).

### Opus against Sonnet, and a richer brief (2026-12-30, operator question)

Replays through the Claude CLI, no tools, nothing traded. Net results include 0.7% costs; ± is a 95% interval.

**Where the money came from (63 closed AI trades):** market during the hold +76.1, coin choice and exit together +7.5, costs -58.3, total +25.3 EUR. Market rose during the hold: 31 trades, 23 won, +102.9. Market fell: 32 trades, 3 won, -77.5. Over two years of simulated entries about 30% of days were good; three days after a good day the result is the same as after any other day.

**Buying (93 moments, 1 Nov to 28 Dec, every 15 h; each model scores every candidate; plan +6% / -3.5% / 48 h).** Richer brief: hourly paths of BTC, market and coins, normal day range, 30-day base rate of target before stop, breadth over 48 h, volume against the coin's own 7 days, 30-day position. Average candidate -1.68% net.

| Model and brief | Ranking (rank correlation, 0 = guess) | Its best coin against the average candidate |
|---|---|---|
| Sonnet 5.5, current brief (live) | -0.07 ±0.06 | -0.66 ±0.50 |
| Sonnet 5.5, richer brief | -0.03 ±0.06 | -0.54 ±0.58 |
| Opus 5.6, current brief | -0.04 ±0.07 | -0.35 ±0.58 |
| Opus 5.6, richer brief | -0.05 ±0.07 | -0.55 ±0.54 |

No arm ranks coins better than chance. Opus minus Sonnet (current brief): +0.30 ±0.52 on the best coin. The richer brief seemed to improve the judgement of the whole market (correlation 0.25 Sonnet, 0.19 Opus), but it is not stable (first half -0.04 / -0.16), equals the plain base-rate fact in the brief (0.24), and even the most hopeful third lost 0.8% per trade.

**Turns (104 moments, 20 to 30 Dec, 13 followed by a fall of 1% within 2 h).** Turn-risk AUC 0.71 Sonnet, 0.72 Opus (0.5 = guess): some skill, no difference. At risk 40 or more: Sonnet 30 warnings, 7 right; Opus 7 warnings, 3 right. Too few falls to act on.

**Selling (39 closed positions, about every 2 h).** Selling at the first EXIT: Sonnet +9.07 EUR, Opus +15.29 against the real result; selling at random moments with the same frequency +20.55 / +21.57. In this mostly falling period selling early always helped, so neither model shows skill. After an Opus EXIT the coin did -1.22% in 12 h, after a HOLD +0.21% (Sonnet -0.85% / +0.04%): a hint, from one falling period.

**Verdict:** stay on Sonnet (Opus costs about twice as much per call), do not build the richer brief, no exit right. Limits: briefs without positions or previous review in the buying test; one two-month, mostly falling period.

## Small fixed take-profit for the AI Trader (2026-12-30)

Question from the operator: lock small profits (even EUR 0.30) instead of hoping for more.

- Real AI trades (63 closed, 16-30 Dec, 15m candles, costs 0.7% round trip): selling at +0.8/1/1.5/2% gross gives -42 to -63 EUR against +25.3 actual, because the winners (average peak +6.4%) are cut. First half (16-24 Dec, rising market) -74 to -95; second half (25-30 Dec, falling market) only +4 to +18.
- Made conditional on a falling market at the moment of the hit (basket 4h < 0, or >= 60% of markets down over 4h): still -25 to -44 against actual, worse in both halves.
- Two years, random push-like entries (about 7,000 moments per year, plan 6%/3.5%/48h): small take-profit gains only +0.1 to +0.3 points per trade (best: +1% when the basket fell over the last hour, -0.62 against -0.87 and -0.65 against -0.93), but the trade stays negative net, so it softens losses and does not create profit.
- Conclusion: no small take-profit is built. It helps in a falling market and costs much in a rising one, and the real trades show the switch cannot be detected in time. Consistent with 2026-12-25 and 2026-12-26 (tighter exits lose).

## Stricter push gate (option "fewer, clearer trades") replayed (2026-12-30)

- Real AI trades (63, +25.3 EUR): every stricter gate would have blocked the best trades. 24h breadth down < 30%: allowed 49 trades -27.9, blocked 14 trades +53.3; < 40%: allowed -12.1, blocked 8 trades +37.5; < 50%: allowed -8.6, blocked 5 trades +34.0. The same for 4h and 1h breadth and for the basket return (blocked trades average +1.3 to +7 EUR, allowed -0.5 to +0.5). The trades bought in a weak market were rebounds that won; in the second half (25-30 Dec) the allowed sum is about -55 whatever the gate.
- Two years, random push-like entries (about 7,000 per year), net per trade by 24h breadth down: year 1 -0.85 / -1.07 / -0.36 / -1.19 / -0.88 for 0-30 / 30-45 / 45-55 / 55-70 / 70-100%; year 2 -0.94 / -1.45 / -1.12 / -1.04 / -0.73. By 4h breadth: no order either. No band is positive and none is consistently better.
- Conclusion: a stricter gate only means fewer trades, not better trades (every band loses about 0.7-1.4% per trade after costs). Not built. The current gates stay.

## New signal sources: futures funding and Fear & Greed (2026-12-30)

Not tried before (checked against STRATEGY_RESEARCH_REGISTER.md and the reports: only price/volume features and candle seasonality were tested, never external data). Public data fetched: Binance perpetual funding rates (126 of the watched coins, from 2024-12-01) and the Fear & Greed index (alternative.me, daily). Same two-year simulation as before (random push-like entries, plan 6/3.5/48, 0.7% costs; about 3,800 / 4,300 moments).

- Coin funding does not rank coins. Terciles low/mid/high: year 1 -0.72 / -0.72 / -0.92, year 2 -1.07 / -0.93 / -0.89 (no common order). The two lowest-funding candidates per moment: -0.75 / -1.11 (all candidates -0.77 / -0.94).
- BTC funding low (below 0.3 bp per 8 h) is better in both years but still negative: year 1 -0.64 against -0.77, year 2 -0.53 against -0.94. Combined with coin funding below 0: -0.43 / -0.64. Effect +0.2 to +0.5 points per trade, never positive, few independent regimes behind it.
- Fear & Greed has no order in either year (0-15: -1.92 / -0.81; 15-25: +0.16 / -0.89).
- Why nothing makes it positive: with a 6% target and a 3.5% stop a random entry has about zero gross result, so the net result is the 0.7% costs (-0.8% to -1.0% per trade measured). A signal needs a gross edge above 0.7% per trade to pay.
- Pattern across all research (register "Lessons"): frequent small trades lose to costs; the profit sits in rare large moves (crashes, deep dips, dips in strong trends). The AI Trader push is the frequent kind; its real-money result so far follows the market during the hold.
- Order book depth/imbalance: no public history exists (only the live book), so it cannot be replayed; it would need forward collection on the Pi (a new table = migration, operator approval needed).

## Relative strength, liquidity and longer horizons (2026-12-30, outside suggestions checked)

Same two-year simulation, random push-like entries, 0.7% costs.
- Relative strength against BTC (24 h, 7 d), distance to the 20 d and 7 d average: no order that holds in both years. Strongest 7 d leaders (>= +10 points) are worst in both years (-1.02, -1.06). Far below the 20 d average: -0.38 in year 1 but -0.86 in year 2; the middle band (-10..-3%) is worst in both.
- Turnover (0.3M to above 20M per day): no benefit from higher liquidity in the simulation (-0.63..-0.97 in year 1, -0.92..-1.05 in year 2). A higher floor is only a live-trading precaution (real slippage on thin books is not in the paper model).
- Longer horizons (plan target/stop/max hold): 6/3.5/2d -0.78 / -0.92; 12/5/7d -0.92 / -1.15; 15/6/10d -1.09 / -1.07; 10/5/5d -0.87 / -1.17; 20/8/10d -1.61 / -0.89; 30/10/10d -2.40 / -0.64; no target, stop 8%, 10d -2.03 / -0.29 (year 1 / year 2). A random entry has no gross edge, so a longer horizon changes the spread of results and follows the market drift of that year, not the 0.7% cost.
- Not testable on history: news and catalysts (no point-in-time news archive; a look-ahead-free test needs headlines stored at review time). Can only be collected forward.

### News measurement built (2026-12-30)

Built as measurement only (`ai-trader-news.mjs`, docs/AI_TRADER_FLOW.md "News log"): headlines stay hidden from the model, so the baseline of the AI Trader is not disturbed. Evaluate no earlier than 2027-01-20 (about three weeks, 1,500+ reviews): for every review, the NOT_LATE shortlist coins with a matched headline against the other NOT_LATE shortlist coins of the same review, plan 6/3.5/48 and 0.7% costs, split by headline type that I label afterwards (hard catalyst, noise, negative), per week and with a confidence interval. Rule for the model afterwards (only if it shows an edge): news on a LATE coin is never a reason to buy; a headline is a reason only while the coin has not yet reacted. Known limits: ticker matching can be wrong for short tickers; RSS shows only the latest 15-33 items per feed, so quiet hours have no news; news is often priced in within minutes.

## Outside suggestions: funding squeeze, maker orders, exit manager, cross-exchange lead (2026-12-30)

Same two-year simulation (random push-like entries, plan 6/3.5/48, 15m candles, about 3,400 / 3,700 moments).
- Funding squeeze (very negative funding): coin funding below -1 bp per 8 h gives -0.76 / -1.03 (all candidates -0.77 / -0.94); below -2 bp it is worse (-0.95 / -1.24); with a flat price -0.79 / -0.95. No squeeze edge. Open interest has no history beyond 30 days (Binance), so it cannot be replayed.
- Maker orders (entry as a limit order at the last price for 15 minutes, market fallback; target as a limit sell; stop and time exit stay taker; fee 0.15% maker, 0.35% taker incl. slippage): net per trade -0.65 / -0.79 against -0.80 / -0.94 at market, so +0.15 point per trade, not +0.4, because stops stay taker, 13-15% of the limits are not filled and the unfilled ones are the coins that ran away. With the fill needing the price to trade 0.05% through the limit, the gain shrinks to +0.1 or less. Still negative in every variant. The fill model is optimistic (a touch counts as a fill, no queue). Earlier register result: limit execution for the three dip strategies lost in all variants. Worth about EUR 10 per 15 days at the current trade rate; only relevant for live trading.
- Claude as exit manager only: already measured (exit verdicts of Sonnet and Opus: selling at the first EXIT was no better than random sells of the same frequency; OBSERVE exits on other strategies' positions -8.65 EUR on 6 positions). Not repeated.
- Cross-exchange lead-lag (Binance/Coinbase against Bitvavo): not tested. The register's one-minute pump signals entered 1-5 minutes later show +0.1% to +0.27% gross, below the 0.7% costs, and a lead of minutes is arbitraged by faster bots. It would also need five-minute data of both exchanges for two years; low expected value.

## Coin tiers (A/B/C by fundamental quality) against the Deep Dip history (2026-12-30, research only, no code)

Replay of the real engine (`research-engine/scripts/deep-dip/replay.mjs`, watched markets, EUR 150 per position): 2024-12-20 to 2025-12-17 27 trades, +112.49 EUR; 2025-12-14 to 2026-12-14 13 trades, +67.32 EUR. Together 40 trades on 17 coins, +179.8 EUR, 30 wins.
- The four hard stops (-22.6 EUR each: PEPE 2025-02-03, WIF 2025-03-04, STRK and XAI 2025-11-21) were all coins in the top 20 by turnover at that moment; the time stops (TOWNS -10.3, TAO -9.8, LTC -4.4, NMR -2.9, DOS -1.9) are small. 39 of the 40 trades were in the top 20 of 24 h turnover, so liquidity does not separate winners from losers (the dip itself brings volume).
- Per coin: PEPE net +13.0 (4 wins, 1 stop), WIF +27.0 (5 wins, 1 stop), STRK +2.1, TAO -1.4, DOS +5.7; only XAI (-22.6), TOWNS (-10.3) and NMR (-2.9) are net losers. Blocking "weak" coins would have saved about 36 EUR if exactly those three were Tier C, and would have cost 40 to 60 EUR if memecoins (PEPE, WIF, DOGE) were Tier C. The outcome depends on who is in the tier, which is chosen afterwards; 40 trades cannot decide it.
- Survivorship: the candle archive holds only markets that exist today (delisted coins are missing), and a model that knows 2025-2026 would sort coins by what happened afterwards (look-ahead). A valid test needs tiers made point in time (rank by data available on that date, listing age, drawdown, anonymised features) or a forward log: write the tier next to every signal and judge later.
- Mechanism (if ever tested): smaller position size for Tier C is the least risky to try; a deeper threshold (-22% instead of -18%) removes trades from a sample of 20 per year; blocking removes information. Not built; the 2-year random-entry simulation showed no turnover or strength pattern either.

## Dynamic Deep Dip threshold by market regime (2026-12-30, research only, no code)

Real-engine replay of Deep Dip (watched markets, EUR 150 per position, same engine rules except the trigger) at triggers 14, 16, 18, 20 and 22% over both years; every trade labelled by a regime known the day before entry (BTC daily closes, both years chained for the 50-day average): PANIC_BEAR = BTC under its 50-day average and (7-day move <= -8% or >= 70% of coins down over 24 h), CALM_BULL = BTC above the 50-day average, 30-day volatility under the median (2.05% a day) and 7-day move above -3%, CHOPPY = the rest. Days (BTC-only proxy): CALM_BULL 26%, CHOPPY 65%, PANIC_BEAR 8%.
- Totals per trigger (year 1 / year 2, EUR): 14%: +46.6 / +77.7 (54 / 23 trades); 16%: +29.5 / +81.5; 18% (live): +112.5 / +67.3 (27 / 13 trades); 20%: +5.3 / +38.7; 22%: +40.5 / +15.4. No monotonic order.
- Per regime (both years, trades / sum EUR): 18%: CALM_BULL 8 / +44, CHOPPY 5 / +33, PANIC_BEAR 27 / +103. 14%: CALM_BULL 12 / -47, CHOPPY 19 / +69, PANIC_BEAR 46 / +102. 16%: -15 / +20 / +106. 20%: -27 / +23 / +48. 22%: +1 / +35 / +20.
- Deep Dip at 18% had no trade in 13 of the 24 months. In the calm bull days (26% of the time) it traded 8 times (+44). Lowering the trigger there to 14% adds 4 trades and turns the regime result from +44 to -47: nothing is left on the table in calm markets, the extra dips lose.
- The profit sits in PANIC_BEAR (+103 of +180 at 18%). The proposed switch 14 / 18 / 22 gives +6, 14 / 18 / pause gives -14, 18 / 18 / pause +77, against +180 for the static 18%.
- Caveats: 40 trades in total, one regime definition (thresholds fixed before looking, not tuned), per-regime sums of standalone replays (not one combined run, so cooldowns and slots differ), and the regime proxies themselves are an input to later tests.
- The AI market phase (OK / LATE / RISK_OFF) exists only since 2026-12-21, so an AI-made regime cannot be backtested; a model replay over history would see the outcome (look-ahead). Rule-based proxies can be backtested, and they already exist in the code (Bitcoin against its 6-day average, breadth gates).

## Deep Dip execution (trailing stop, split entry) and a one-hour liquidation-capitulation signal (2026-12-30, research only, no code)

Real-engine replays as above (watched markets, EUR 150, 0.25% fee + 0.10% slippage per side); the exit and entry variants are post-processed on the 15m candles from the replayed trades.
- Trailing stop instead of selling at +6% (peak tracked from the sell moment, intrabar low fills at the stop, 48 h time stop and 15% hard stop kept). Actual live rule: +112.5 EUR year 1 (21 of 27 trades are target exits), +67.3 year 2 (10 of 13). Trail 1%: +105.9 / +62.8; 1.5%: +98.5 / +59.4; 2%: +112.6 / +57.2; 3%: +90.7 / +48.6; 4%: +61.8 / +39.6. Sell half at +6% and trail 1.5% on the rest: +105.5 / +63.4. At best equal in year 1 (2%), worse in year 2 and for 15 to 18 of 21 trades in year 1, 7 to 8 of 10 in year 2: after the +6% bounce the price usually gives it back, so the fixed target is right for a mean-reversion trade.
- Split entry, half at -16% and half at -20% (second half only if the price trades 20% under the reference of 12 h earlier before the exit; exit as the -16% trade): year 1 +47.0 EUR (second half filled in 19 of 33 trades, invested EUR 3,900, return 1.20%), year 2 +81.9 (11 of 16, return 4.04%). Same trades fully at -16%: +29.5 / +81.5; fully at -18% (live): +112.5 / +67.3 (return 2.78% / 3.45%); fully at -20%: +5.3 / +38.7. The split beats -16% alone in both years but only beats the live -18% in year 2. Simplifications: no cooldowns or slot limits, exit timing not recomputed on the blended price.
- One-hour capitulation (close 4 candles ago to now, 24 h turnover before the event at least EUR 200k, volume of the hour against the median of the 24 previous hours, at most one event per coin per 2 h, entry at the next open): drop 8-12% with at least 5x volume: 72 events (48 days) in year 1, 122 (71 days) in year 2. Gross move after the event: +1 h -0.97% / +0.14%, +4 h -2.19% / -0.32%, +12 h -1.88% / -1.58%, +24 h -2.24% / -2.02%. Net EUR at EUR 150 per trade for target 6% / stop 10% / 48 h: -231 / -170; target 4% / stop 6% / 24 h: -158 / -304; target 8% / stop 15% / 72 h: -233 / +101. All drops of 8% or more with 5x volume (108 / 156 events): gross after 24 h -2.80% / -4.35%, net -227 / -225 (6% plan). Without overlap with the 12 h Deep Dip trigger and with at most 4 coins in the same hour: -65 / -151. Only 15 and 13 events overlap with Deep Dip. Volume 3x or 8x, or 6-8% and over 12% drops, show the same picture; the only positive cells (drop over 12% with 6% plan +5 in year 1, 8% target / 15% stop +69 to +168 in year 2) do not repeat in the other year.
- Conclusion: no edge after costs in a one-hour crash; price keeps falling in the following hours (the 12 h Deep Dip waits for the exhaustion that the one-hour signal buys too early). Not built.

## On-chain TVL divergence (DeFiLlama), research only (2026-12-30)

Data: public DeFiLlama API (`/protocols`, `/v2/chains`, `/protocol/{slug}`, `/v2/historicalChainTvl/{chain}`), fetched once by a script outside the bot. Of the 146 watched coins 92 match a protocol or chain by symbol; after removing wrong matches (for example DOT, SOL protocol, ARB bridge) and tiny or short series, 33 coins have a usable daily TVL history of at least 800 days: protocol tokens AAVE, UNI, CRV, LDO, COMP, MORPHO, SKY (MKR successor), JTO, KMNO, RAY, ORCA, SYRUP, ENA; chain tokens ETH, SOL, SUI, ARB, OP, AVAX, NEAR, ADA, ALGO, APT, TRX, BNB, POL, SEI, INJ, HBAR, STRK, XLM, CRO, HYPE. Not usable: LINK and DOGE (no TVL), BTC (wrapped only), and 54 symbol matches that are bridges, forks or EUR 0M series. TVL is in USD, so it moves with the token price itself; "TVL stable or up while the price falls" really means new deposits.
Test: event when the Bitvavo price falls 10% or more over 3 or 7 days (00:00 UTC to 00:00 UTC), TVL change over the same days read one day earlier (no look-ahead), entry at the next 15m open, plan 6% / 3.5% / 48 h, 0.7% costs, one event per coin per N days. Average net % per trade (± 95% interval), year 1 / year 2:
- 3 days: all watched coins, any 10% drop -1.26 (n 659) / -1.19 (572); coins with TVL data, no filter -2.02 / -1.84; TVL stable or up -1.70 (n 49) / -1.38 (38); TVL up >= 2% -1.70 (32) / -0.27 (20); TVL down -2.13 / -1.98.
- 7 days: all watched coins -1.21 (665) / -1.24 (684); coins with TVL, no filter -1.62 / -1.62; TVL stable or up -0.69 (38) / -1.53 (28); TVL up >= 2% -0.74 (30) / -0.81 (17); TVL down -1.86 / -1.64.
- Intervals of the TVL-up groups are +-1.2 to +-2.1 points wide, so the +0.3 to +1.1 point advantage over TVL-down is not distinguishable from chance, and every group stays negative. Protocol tokens and chain tokens separately show the same. Conclusion: no TVL divergence edge; a 10% drop is a bad entry at the standard plan with or without TVL (the same as the dip-depth results). Not built.

## Slots and budget for Deep Dip and Crash Rebound (2026-12-30, research only, no code)

Real-engine replay of Crash Rebound and Deep Dip together (`research-engine/scripts/slot-capacity/combined-replay.mjs`, watched markets, budget EUR 1,000, 0.25% fee + 0.10% slippage, cooldowns, hard stops). The AI Trader cannot be replayed, so it is a fixed load on the budget (EUR 0 / 300 / 550 / 750, the last is its 75% cap). Year 1 = 2024-12-20 to 2025-12-17 (Crash Rebound never fired, 9 of 12 basket markets present), year 2 = 2025-12-14 to 2026-12-14.
- Profit days are not 3 Feb, 4 Mar and 21 Nov 2025 (Deep Dip hard stops, day result +24.6 / +2.2 / -36.2). They are 10-11 Oct 2025 (+80), 6 Feb 2026 (+78, Crash Rebound) and 4-5 Dec 2026 (+110).
- Unconstrained at EUR 150: year 1 +112.5 (27 Deep Dip), year 2 +193.5 (13 Deep Dip +67, 9 Crash Rebound +126).
- By AI load (year 1 / year 2, EUR): 0: +112 / +143; 300: +111 / +126; 550: +92 / +77; 750: +61 / +46. The loss is almost all Crash Rebound (5 positions = EUR 750 at once): 4 of 9 trades missed even at load 0 (Deep Dip positions open), 8 of 9 at 750.
- Size per position with load 0 (year 1 / year 2): 250: +169 / +184; 300: +184 / +155 (only 3 positions fit, fewer Crash Rebound). Realised drawdown 80 / 33 (250) and 96 / 40 (300) against 48 / 20 at 150; the 5% daily and 15% portfolio limits never blocked a buy.
- Same-cycle conflicts are rare (9 of 64 signal cycles, maximum 4). Choosing k of a wave by deepest drop, highest turnover, first come or shallowest drop: no criterion beats random in all of k = 1, 2, 3; Spearman with outcome 0.18 (drop) and 0.26 (turnover) on 40 trades (0.31 needed). News as tie-breaker is not testable (no point-in-time archive).
- Live: 4 Deep Dip signals, 3 traded, the fourth refused by cooldown; no Crash Rebound signal yet. Live occupancy since the budget cut (50 h): total mean EUR 79, p90 360, max 720.
- Conclusion: the push size of EUR 50 (2026-12-30) already moves the load towards the 0-300 rows. No change needed. Check after the first live Crash Rebound episode whether it got its 5 positions.

## BTC and ETH: why no trades, and is a strategy missing (2026-12-31, research only, no code)

Trigger: operator question. BTC and ETH were never bought and the chart of the last days shows clear peaks. Documents used: this file (market phase, trend sleeve C8, maker orders, Trend Pullback replays), STRATEGY_RESEARCH_REGISTER.md, CHANGELOG and OPERATIONS_LOG of the last days, `git log`; data: live database (read-only, 2026-12-31 about 01:00 UTC), Bitvavo candles (archive plus public API tail up to 2026-12-31 01:00 UTC). Scripts: `research-engine/scripts/majors-btc-eth/` (README there).

**Facts from the database (since the first position on 2026-12-16; 85 positions in total)**
- BTC-EUR: no position, no trade. ETH-EUR: one trade, Trend Pullback, bought 2026-12-21 03:04 UTC at 1,407.57, sold 2026-12-22 06:03 at 1,361.66, -3.75 EUR.
- Both are enabled in `AI_Crypto_Bot_Watched_Markets` (priority 1 and 2). Nothing in the code excludes them; they are even the regime coins of Trend Pullback and Squeeze Breakout and part of the Crash Rebound basket.
- Per strategy: Crash Rebound needs a 20% drop within 72 h (BTC and ETH: 4,642 HOLD decisions each, no trigger); Deep Dip needs 18% in 12 h (BTC 17 HOLD, ETH 9 HOLD); Squeeze Breakout needs a quiet week then a daily breakout (never fired); Trend Pullback needs +8% in 7 days, above the daily EMA20, hourly RSI at 38 or lower and BTC above its 144 h average (large coins rarely have all of this at once).
- Trend Pullback did fire on BTC: 12 BUY signals on 2026-12-28 02:02-02:55 UTC (price 45,603), all skipped with `MARKET_PHASE_RISK_OFF` (24 h breadth was at or above 70% down). BTC rose after it: an entry at 03:00 (45,447) was +6.8% at 01:00 UTC on 12-31 (highest +7%) and would still be open under the 4% trail (about +9 EUR on 150 before exit costs). One case, not evidence; the replay of 2026-12-29 (market phase timing) found Trend Pullback loses trades at 70%+ down.
- AI Trader: BTC was on the shortlist in 292 of 644 completed reviews (45%), ETH in 223 (35%). Result: 0 BUY proposals for either out of 84 BUY actions, 0 entry signals out of 72 (35 markets), 114 WATCH actions. The model's own words, repeatedly: "no edge after 0.7% costs", "no clear invalidation", "BTC overbought/LATE, the move already happened". Rules that work against majors: the validator wants target 2-25%, stop 2-10% and reward/risk of at least 1.4 (so about a 3% target for a 2% stop), the LATE tag starts at +4% in 24 h (a normal strong day for BTC), and costs are 0.7% per round trip.

**What the last days look like (hourly and 15m candles)**
- Week 12-24 to 12-30 (full days): BTC daily high-low range 3.9% on average (median since 2021: 3.3%), ETH 4.4% (median 4.4%): an active week, not an extraordinary one. BTC +7.0% over the week, ETH +5.3%.
- Now (2026-12-31 01:00 UTC): BTC 48,531 EUR, +10.4% from the 7-day low, +28.4% from the 30-day low (37,794), still -35% since 2026-01-01 and -55% from the high in the data. ETH 1,555, +11.8% / +35.1% (30-day low 1,150.83), -38% since 2026-01-01, -63% from the high.
- Swings of the last 7 days (15m closes), a hindsight upper bound that nobody can trade: swings of 2% or more: BTC 3 up-swings = 8.8% net of costs = 13 EUR per 150; ETH 5 up-swings = 16.3% = 24 EUR. Swings of 3% or more: BTC 1 (6 EUR), ETH 3 (17 EUR). So the peaks are real, but the prize per 150 EUR position is a few euros even with perfect timing, because 0.7% of every swing goes to costs.

**Replay of BTC and ETH only (long only, 0.25% fee + 0.10% slippage per side, stop before target inside a candle, 150 EUR per trade, trades per coin do not overlap)**

| Test | Data | Configurations | Result |
|---|---|---|---|
| 17 entry families x 18 exits (dips of 2-6% from the 24 h high, with and without a trend filter, RSI 30-40, lower Bollinger band, 24 h and 72 h breakouts with volume, rising hour, 7 d breakout with trailing stop) | 1h, 2021-11 to 2026-12-31 | 282 | 0 positive. Best family -0.27% per trade, random entry every hour (control) -0.72%. |
| Wider exits (target 5-12%, stop 4-8%, hold up to 10 days) | same | 126 | 7 positive. Best: dip of 3% in an uptrend, target 12 / stop 6 / 240 h: +0.30% per trade, 193 trades, +88 EUR in 5 years (about 17 EUR a year), but 2022 -1.4%, 2025 -0.7%. Chosen from 18, so mostly luck. |
| Walk-forward: pick the best exit on entries before 2025-01-01, judge on 2025-2026 | same | 17 x 42 | Best picks lose on the unseen years: dip in uptrend -0.24% (65 trades, -24 EUR), 24 h breakout +0.07% (80 trades, +9 EUR, the only non-negative), the rest -0.2% to -1.5%. The control -1.22%. |
| Peaks on 15 minutes (dips of 1-3% from the 4 h high, 15m rise of 1%, control) | 15m, 2024-11 to now | 162 | 0 positive. Best -0.67% per trade; unseen 2026: -0.7% to -0.9%. |
| 4h candles (13 families x 42 exits: dips of 3-8% from the 24 h high with and without trend filter, RSI, 24 h / 3 d / 7 d breakouts with volume, rising 4h candle) | 4h built from 1h, 2021-11 to 2026-12-30 | 546 | 27 positive (control: 0 of 42). Only two families survive the unseen years, see the 4h section below. |
| Cost sensitivity (best configuration of each family) | 1h | - | At 0.7% round trip all negative. Only at about 0.4% or less (maker fees with no slippage) the best families (dip in uptrend, 72 h breakout, 7 d trend) reach 0 to +0.2% per trade. Maker orders were already measured worse (see 2026-12-30); the next fee tier needs about 100k EUR a month. |
| Event study: forward return of BTC and ETH after a rise of 5%, 7% or 9% in 4 days | 1h, 2021-11 to now | - | Gross returns are about as large as on any day (0 to +0.6% mean) and flip sign between thresholds and coins; the only plus is BTC after 9%: +1.4% in 72 h on 71 events (ETH +0.1%, BTC after 7% -0.05% at 7 days). Costs take 0.7%. No stable edge. |

Buy and hold per year (hourly candles): BTC 2022 -62%, 2023 +149%, 2024 +135%, 2025 -17%, 2026 -35%; ETH -66%, +86%, +55%, -21%, -39%. Long-only strategies on majors have had a headwind for two years; the C8 sleeve (rejected 2026-12-26, long holds) is the only majors idea that earned money, and only in the bull years.

**Conclusion**
1. The bot does not buy BTC and ETH because no rule asks for them: the three dip strategies want crashes of 18-20% (majors rarely do that), Trend Pullback wants +8% in a week plus a calm market, and the AI Trader judges that a 1-3% move does not beat 0.7% costs. This is by design, not a bug, and one real Trend Pullback signal on BTC (12-28) was blocked by the market phase.
2. A separate majors strategy is not missing in the sense that something profitable is lying around: 1h and 15m show nothing (7 of 408 and 0 of 162 positive, nothing survives an unseen period). The 4h timeframe is the only one with a weak sign (below): about 35 EUR a year per 150 EUR for the best variant, and a large part of it is just being long in an uptrend. The peaks of the last days are visible only in hindsight.
3. The only real lever is cost (0.7% round trip, 0.3-0.4% would be needed), which is outside this project unless live trading ever gets maker access at a lower fee tier.

**4h candles (added the same day, operator question; script `replay4h.mjs` and `replay4h-check.mjs`)**

Same costs, 546 configurations, entries per coin without overlap, 150 EUR per trade. 4h is the first timeframe where something is positive, so it was checked harder.
- **B, breakout above the 3-day high with 1.5x volume while above the 50-day average, 10% trailing stop, at most 10 days:** 148 trades, +0.81% per trade, 44% wins (average win +8.5%, average loss -5.2%), +180 EUR in 5 years (about 35 EUR a year). BTC +1.09% (72 trades, +118 EUR), ETH +0.55% (76 trades, +62 EUR). By year: 2022 -2.0%, 2023 +2.7%, 2024 +0.1%, 2025 +1.9%, 2026 +0.8%. Chosen on entries before 2025: +0.52% on 148-51=97 trades; unseen 2025-2026: +1.37% on 51 trades (+105 EUR).
- **Control for B:** entering every 4h candle while the coin is above its 50-day average, with the same exit, gives +0.26% per trade (251 trades, +96 EUR); entering every 4h candle gives -0.68%. So most of B's result is "be long in an uptrend with a loose stop"; the breakout adds about +0.5 point per trade. Neighbouring settings: tight stops (4-6%) are negative, only loose stops (8-10%) with 10 days are positive (about 10 of 30 variants), so it is a slow trend rule, not a precise trigger. It is the same family as C8 (rejected 2026-12-26: long holds, more than half of the entries lose a little).
- **A, dip of 5% from the 24 h high while above the 50-day average, target 12%, stop 5%, 10 days:** 84 trades, +0.70%, +88 EUR in 5 years; unseen 2025-2026 +0.72% on 30 trades (+32 EUR). Fragile: dips of 4% lose (-0.3% to -0.5%), dips of 6% give only +0.1% to +0.4%; control (above the 50-day average, same exit) -0.07%.
- **Verdict:** a weak, slow trend signal on 4h, about 150 trades in five years, losing in 2022 and with a trend-only control that already earns a third of it. Too small to build a strategy on (about 35 EUR a year per 150 EUR position, 350 EUR at 1,500 EUR with the drawdowns of a 5-10% stop). Right now neither fires: BTC is below its 50-day average, ETH is above it; the last B signals were in September and October 2026, the last A signals on ETH 2026-12-21 and 12-28.

**Daily candles (added the same day, operator question; script `replay1d.mjs`)**

Daily archive BTC-EUR and ETH-EUR 2019-03 to 2026-12-25 (includes the 2020-21 bull market), same costs, 15 families x 27 exits (targets 10-20%, stops 5-12% or trailing 8-20%, holds 10-180 days), train before 2024, test 2024-2026.
- Results look big in percent because holds last weeks to months: the best families earn +3% to +7% per trade (breakout above the 55-day high while above the 100-day average, 20% trailing stop, up to 180 days: 40 trades, +6.8% per trade, +406 EUR in 7.8 years, about 50 EUR a year per 150 EUR; 20-day breakout with volume: 42 trades, +6.5%, +407 EUR). All 27 exit variants of the breakouts are positive.
- But the controls earn the same: entering on **every** day (placebo, 20% trail, 180 days) +3.9% per trade (132 trades, +773 EUR); every day above the 100-day average +5.0% (86 trades, +651 EUR). The breakout adds about +1 to +1.5 points per trade over simply being long in an uptrend. This is the C8 result again (rejected 2026-12-26): crypto trended up in 2020, 2023, 2024 and a trailing stop rides that.
- By year the best breakout variants: 2020 +18 to +22%, 2022 -15%, 2023 +14 to +19%, 2025 +8 to +14%, 2026 -4 to -7%. Unseen 2024-2026: +0.8% (16 trades), +5.0% (12), +6.0% (11): too few trades to say anything.
- Dips on the daily chart (-12% from the 7-day high): +6.8% per trade, 90 trades, +923 EUR, but the same pattern (rides the bull years; 2022 -3%, 2026 -1%; unseen years +2.8% on 33 trades). RSI(14d) at 30 or lower is negative (0 of 27). Rising day of 4% or more: +3.8%, no better than the placebo.
- Now: BTC 46,626 and ETH 1,484 (daily close of 12-25) are both below their 100-day average, so no trend entry fires; RSI(14d) 50 and 55; both within 1% of the 20-day high.
- Verdict: nothing new that the 4h result and C8 did not show. It is a slow trend-following sleeve with 12 to 180 days per position and 10 to 20% stops; it only pays in uptrends and lost 15% per trade in 2022. Not a strategy for this bot (it needs long holds and a big capital share per euro earned).

**If it is still wanted (not recommended now)**
- Cheapest measurement: an extra shadow-only row for the 4h breakout B above (BTC or ETH closes above its 3-day high on 1.5x volume while above the 50-day average; paper exit 10% trailing, 10 days), or the 1h "majors dip in uptrend" (3% under the 24 h high while above the 20-day average, target 12%, stop 6%, 10 days) written next to the AI decisions, no orders. About 40 signals a year would need two years to say anything. Integration point would be a fifth entry in `PAPER_STRATEGIES` with the existing Risk Manager path, restricted to a `markets` list like Crash Rebound.
- Do not lower the AI Trader's LATE threshold or minimum target for majors: the replay gives no reason.
- Do not re-propose without new evidence: 1h and 15m dip, RSI, Bollinger, breakout, rising-hour and 7 d trend entries on BTC and ETH.
