# AI Trader: next steps (plan, 2026-12-20)

Status: plan only. Nothing in this document is implemented. It follows the brainstorm after the pre-live review
([AI_TRADER_PRE_LIVE_REVIEW_2026-12-20.md](AI_TRADER_PRE_LIVE_REVIEW_2026-12-20.md)) and the four changes A to D.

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
