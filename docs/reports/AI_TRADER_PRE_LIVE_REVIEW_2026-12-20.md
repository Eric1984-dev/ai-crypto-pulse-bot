# AI Trader pre-live review (2026-12-20)

Read-only review of every trade, the AI brief, the engine, the Risk Manager and the weak-market gate, done against the live
Raspberry Pi database (tunnel open, SELECT only) and the code at commit `3587a29`. Nothing was changed, deployed or written.
Paper trading only. Times are Europe/Brussels unless stated.

## 1. Verdict in five lines

1. **Plumbing is sound.** Bookkeeping reconciles to the cent, the Risk Manager and engine do what the documents say, the AI service never failed (275 reviews, 0 errors, about 10 s each).
2. **The AI has shown no stock-picking edge yet.** 37 closed trades: picks gained +1.77% gross against +1.95% for the equal-weight liquid market over the same windows (excess -0.18 points per trade, t = -0.33). The earlier +0.9 was 24 trades against a different index.
3. **All profit is the Dec 16-19 rally.** Day by day (by buy date): Dec 17 +25, Dec 18 +66, Dec 19 -33 (including 6 open), Dec 20 -3. The market has been flat at +14-15% since Dec 16 for about 36 hours; it has not fallen. The system has not met a falling market.
4. **The AI never buys by itself.** 50 of 50 entry signals are "experiment picks" (confidence 60-62); in 275 reviews it never proposed a conviction of 63 or more. This is the main reason not to read the paper result as proof of skill.
5. **The push stays (operator decision).** It pauses itself in a weak market (dashboard at the time of writing: MARKET WEAK 73%, PUSH PAUSED). The aim is a bot that keeps trading and gets more out of each trade, not one that trades less. The only go-live fix that is not about quality is the prompt wording ("simulated money" is also sent in LIVE mode). Sections 6 and 8 hold the numbers and the proposals.

## 2. All trades

| | Closed | Wins | Net EUR |
|---|---|---|---|
| AI Trader `4.0.0-ai-trader` | 37 (+6 open, -3.23 unrealised) | 21 | +63.22 |
| Trend Pullback `3.5.1` | 2 | 2 | +27.94 |
| Deep Dip `3.4.0` | 2 | 2 | +15.71 |
| All | 41 | | +106.86 realised, equity 2,103.6 (peak 2,149.8, worst drawdown about 2%) |

Equity check: 2,000 + 106.86 - 3.23 = 2,103.63, matches the snapshot.

AI Trader by when the position was bought:

| Period | Trades | Wins | Net EUR |
|---|---|---|---|
| Up to Dec 19 11:00 (rally) | 30 | 19 | +79.29 |
| Dec 19 11:00-16:50 (turn) | 4 | 1 | -8.85 |
| Dec 19 16:51 to the first gate pause (Dec 20 02:49) | 3 closed (+6 open) | 1 | -7.22 closed |

Exit types (engine decision reason): target 10 trades +81.43 (avg +6.0%), stop 15 trades -6.43 (avg +0.5% because the AI moved many stops to break-even), AI exit 12 trades -11.77 (3 wins, avg -0.2%), time stop 0.

Costs: 0.25% fee per side plus about 0.1% slippage per side. On 37 round trips that is about EUR 38 against about EUR 101 gross price result (about 37%). The AI opens about 12 positions a day, so costs run at roughly EUR 12 a day; a "few euros a day" goal needs a gross edge above that before it earns anything.

## 3. Is the AI doing its job?

Mechanics: yes. Stored signals carry target/stop/hold; the engine enforces them every cycle; reviews are on time; no invalid JSON; shadow verdicts are recorded for every position.

Judgement: not proven.

- **Edge versus market (37 closed trades):** pick +1.77%, market +1.95%, excess -0.18 (sd 3.3). Rally period -0.13 (n 30), after the turn -0.39 (n 7). To prove an edge of +0.7 points at 80% power about 175 trades are needed, which at 12 a day is about two weeks, and they must include non-rising weeks.
- **Chasing:** by the price rise in the 72 hours before the buy:

  | Entry | Trades | Wins | Avg net per trade |
  |---|---|---|---|
  | rose less than 7% in 72 h | 24 | 16 | +2.33% |
  | rose 7-15% | 12 | 5 | -0.67% |
  | rose 15% or more | 7 | 3 | -0.45% |

  Caution: 23 of the 24 "not run" entries fall in the rally and 10 of 11 post-turn entries had already run, so regime and chasing are mixed up. Inside the rally alone: +2.40% (n 23) against +0.34% (n 9), t about 1.5. Suggestive, not proven, and one of several splits tried.
- **Breadth gate inputs:** 4-hour breadth at the buy did not separate outcomes (>= 70% down: +0.49%, n 7; < 45% down: +1.13%, n 28). There is no data support for gating on 4-hour breadth, so the gate was left alone.
- **Shadow EXIT verdicts:** 19 EXIT verdicts moved 0.95 points worse than the market over the next 4 hours, HOLD verdicts 0.09 worse (1,342 HOLD). Right direction, small sample. The 12 executed AI exits ended about equal to what the original plan would have given (sum -22.8 against -23.3 points).
- **ADJUST/EXIT management overall:** replaying each of the 37 trades with only its original target, stop and hold time (15-minute candles, a touch of high or low counts, so optimistic for targets) gives +58.1 points against +46.7 actual. No evidence that the active management adds value, none that it hurts. Previous finding (break-even stops and partial sales do not help) stands.

## 4. Engine, Risk Manager and gate

Verified in code and data:

- Realised P&L = quantity x price difference - fees on every one of 37 trades (max difference 0.0000 EUR). Fee 0.2500% on both sides; paper fills at 0.07% (buy) and 0.04% (sell) from the quote.
- Plans: the highest stop wins (never loosened), targets and time limits are enforced on the live bid; no time stops fired; 6 open positions all inside their plan.
- Risk Manager order: emergency state, strategy switch, agent stopped, confidence, stale data, occupied market, position limits, AI capital share, usable capital, cooldown 60 min / 24 h after a loss, daily 5% and portfolio 15% drawdown. No missing check found.
- Cooldown fix (Dec 19): all 7 signals lost to cooldown were before the fix; none since.
- Gate: first paused at review 239 (Dec 20 02:49) when 24-hour breadth reached 56%; 29 pushes withheld since, no gated buy. Working as designed. Known weakness: 24-hour breadth lags a turn by about 10 hours, so 7 pushed buys (Dec 19 16:51-23:06) went through while the AI itself wrote "risk-off". The data above gives no better trigger, so no change is proposed.

Findings that are not bugs but should be fixed:

- **Confidence is masked.** The engine floors the AI's confidence to 70 (`aiTraderConfidence`), so the Risk Manager's "minimum 70" never sees the AI's real 60. The real floor is `AI_TRADER_MIN_CONFIDENCE=60`. Section 9 of AGENTS.md says 70.
- **Audit noise.** 9,279 DUPLICATE and 1,507 STALE_DECISION rows in `Paper_Execution_Audit`: one decision re-evaluated every cycle until superseded (up to 4,300 a day). No duplicate trade resulted; it is table bloat.
- **32 ADJUST proposals rejected `STOP_NOT_TIGHTER`** (64 accepted). The brief shows the stop as a price, the model answers in percent from entry and keeps proposing stops that are not tighter than the one it already set.
- 10 BUY proposals rejected at reward/risk (the 1.4 tolerance was added on Dec 19; check later if it still happens).
- `docs/RISK_MANAGEMENT.md` still lists 9 open positions, 15% position size and the EUR 1,500 budget for the older strategies; the code and AGENTS.md follow the capital model of 2026-12-19.

## 5. The brief the model receives

What it gets: UTC time, Bitcoin features, breadth line (4 h and 24 h), slots and budget, the push paragraph when due, its previous review (market view, watchlist, 300 characters of analysis), open positions with target, stop and hold time, occupied markets, cooldown list, 22 candidates with r1h/r4h/r24h/r3d/r7d, distance to the 7-day high and low, RSI, volume ratio.

What is wrong or missing:

1. **Contradictory instructions.** The system prompt says doing nothing is a good answer and not to chase; the push paragraph says buy the best long "even at moderate conviction". The model obeys the push and says so in the thesis ("made for the experiment"), while its own market view in the same review says "no clean setup".
2. **Shortlist bias.** `selectCandidates` takes the 8 best 3-day gainers, 6 oversold bounces, 6 markets within 3% of the 7-day high and 5 volume spikes: about 19 of 25 slots are strength or breakout names, so the model keeps writing "alts are extended" and still has to pick from them. The 6 oversold bounces are the only counterweight.
3. **No feedback on its own results.** "You have no other memory." It never sees that chasers lost, how its last trades ended or that its earlier stop tightening already exists.
4. **Mode blindness (blocker).** `buildSystemPrompt` has no mode parameter and states "PAPER-trading bot (simulated money)"; the push says "Simulated money is at stake". In LIVE the live wording sweep covered the HTML but not the prompt.
5. Stop and target are shown as prices, not as percent from entry (cause of the 32 rejects).
6. Not shown: how much of the daily and portfolio drawdown is used, which would let the model size its caution.

## 6. Improvement proposals (push kept, trading volume kept)

Baseline for every number below: the 37 closed AI trades, 46.7 net points, EUR 63.22 (rally 30 trades +58.3 points, weak period 7 trades -11.6 points). One point is about EUR 1.5 at a trade size of EUR 150. All effects are in-sample on 4 days and one regime change: treat them as upper bounds and plan to halve them until confirmed.

### Proposal A: tell Claude which candidates are late (entry)

- **Evidence:** 13 buys after a 24-hour rise of 4% or more: 3 wins, average -1.40% (late and fading -1.52%, still rising -0.99%); sign negative in the rally and in the weak period. 19 buys under 4% and turning up over 4 hours: 14 wins, +3.12%. The 20 losers had risen +4.4% in 24 h before the buy, the 23 winners +0.6%.
- **Change:** in the brief, add `r24h` rank and a `LATE` tag (24 h rise of 4% or more) to each candidate line; add a shortlist bucket "not late and turning up" (24 h under 4%, 4 h positive, RSI under 60; 16-35 of 44 liquid markets qualify at almost any time except the rally peak, where only 3-8 did); change the push paragraph to: "Pick the best candidate that is not tagged LATE. A LATE name only if nothing else is usable, and then say why."
- **Effect on the baseline:** the 13 late trades contributed -18 points. If they are replaced by an average trade (+1.1) the gain is about +32 points (EUR 49); if replaced by nothing, +18 (EUR 27). Number of trades unchanged in the first case.
- **Risk:** the sample is small; the late groups had only 4 trades in the weak period. Keep the tag as information to Claude, not a hard validator rule, until 100 more trades agree.

### Proposal B: regime-aware profit management (exit)

- **Evidence:** AI management against the plain original plan: rally 58.3 against 72.6 (-14.3 points, caused by lowering targets to 2-4% on 14 trades, 42.6 against 52.6, and break-even stops); weak period -11.6 against -14.3 (+2.7). Best of both worlds on the baseline: 72.6 - 11.6 = 61.0 against 46.7, about +14 points (EUR 21).
- **Change (prompt, no new engine rule):**
  - STRONG or MIXED market (share of liquid markets down over 24 h under the push limit): "Do not lower a target. To protect a winner raise the stop in steps (ADJUST), keep it at least 2.5% under the current price, and let the target or the stop decide."
  - WEAK market: "Protect profit early: lock a break-even stop at +1.5% and lower the target when momentum fades; EXIT a position that is not above its entry after 6 hours."
  - Tell Claude the regime in the brief as one line (the dashboard badge value) so it does not have to infer it.
- **Why not a fixed trailing stop:** neighbouring settings swing between 43 and 62 points (8.4), so any single value would be a lucky pick.

### Proposal C: give Claude the facts it lacks about its positions (exit quality)

- **Evidence:** the model "has no other memory" and 5 of 8 stand-alone EXIT verdicts flipped back to HOLD the next review; 32 ADJUST proposals were rejected because they were not tighter than the stop already set; winners keep 79% of their peak (+6.2% peak, about +4.9% gross sold) so the room for better peak timing is about 1.3 points per winner (EUR 40 on 21 winners, a ceiling, not a target).
- **Change:** per open position add: peak since entry and drop from the peak, its own last two verdicts (HOLD/EXIT and the time), the move versus the market since entry, the current stop and target as percent from entry. Require that an EXIT verdict repeated at two reviews is reported as an EXIT action.
- **Effect:** removes the 32 wasted ADJUSTs, stops flip-flopping, gives B something to act on. No euro claim; measured through fewer reversed verdicts and the trailing-shadow report.

### Proposal D: go-live fixes that are not about quality

1. The prompt and the push text say "simulated money" also in LIVE mode: make them mode-aware (real money, capital first). No change in paper.
2. Document that the engine floors the AI confidence to 70 for the Risk Manager; the validator's 60 is the real floor while the push exists.
3. One audit row per decision (today up to 4,300 duplicate rows a day).

### Corrected numbers after a replay (same day; supersedes the effect lines of A and B above)

Replay of A: at each of the 43 real buy moments, every one of the 44 liquid markets was bought with the same plan (target 6.5%, stop 3.5%, 36 h, costs 0.7%), 1,881 simulations, no model involved.

| Candidate group | Simulations | Avg net | Wins | Rally | Weak period |
|---|---|---|---|---|---|
| LATE (24 h up 4%+) | 902 | +1.15% | 57% | +1.56 | +0.12 |
| Not late, 4 h falling | 382 | +1.74% | 62% | +2.50 | +0.10 |
| Not late, 4 h rising | 597 | +2.36% | 68% | +2.88 | -0.08 |
| All liquid markets | 1,881 | +1.65% | 61% | +2.20 | +0.07 |
| The real AI picks (for reference) | 43 | +1.07% | 21 of 37 closed | | |

- **A is worth about +1.2 points per replaced trade** (late 1.15 against not-late-rising 2.36), so about +16 points (EUR 24) over the 13 late trades in 4 days, almost all of it in rally conditions. In the weak period the groups are equal (differences of 0.2 points, within noise). The earlier +18 to +32 points was too high.
- **The real AI picks (+1.07%) were not better than the average liquid market under the same plan (+1.65%)**, which is the same finding as the market-adjusted -0.18 points per trade: the model's choice among candidates adds nothing yet; the filter works on the candidate pool, not on the model's judgement.
- **B, with the gate's own regime definition (24 h breadth at least 55% down = weak):** 35 of 37 trades were bought in a NOT-weak state (the push is paused in weak markets), 2 in a weak one.

| Regime at entry | Trades | AI management (actual) | Original plan only | Trail 3.5% after +3% |
|---|---|---|---|---|
| NOT weak | 35 | 39.3 | 52.0 | 54.2 |
| WEAK | 2 | 7.4 | 8.9 | 6.7 |

  So the part of B that is supported is "do not lower targets; ratchet the stop in steps": +12.7 points (EUR 19) on 35 trades, in-sample. The "weak market, protect early" half has only 2 trades behind it and 7 trades from the weak period of the time split (+2.7 points in favour of the AI's management). Treat the weak branch as a plain instruction without a measured gain.
- **Worst case against today, measured:** A about -0.2 points per replaced trade in a weak market (13 trades, about -EUR 4); B about -2.7 points (-EUR 4) if the target-lowering protected profit in a falling market. Together about -EUR 8 over 4 days, not -EUR 30.
- **Daily results by sale date (all strategies):** Dec 17 +29.26, Dec 18 +33.85, Dec 19 +38.29, Dec 20 so far +5.47 EUR, every day positive. AI Trader alone: +29.26, +33.85, +10.58, -10.46 (Dec 20 so far). The earlier "Dec 19 -33" is by buy date including open positions and must not be read as a daily result.
- **Number of trades:** A and C and D do not change when or how often the push fires (it fires after 3 reviews without a buy and the not-late pool is almost never empty). B can change it slightly: the 10 AI slots were full in only 10% of the 263 reviews since Dec 17 (on average 7.1 of 10 in use), so holding winners longer blocks few new entries.

### What the data rejects

| Idea | Result on the 37 trades |
|---|---|
| Exit early when not green after 2/4/6/8 h (12 variants) | -10 to -26 points |
| Sell at the first EXIT verdict | -6.9 points, 10 of 14 worse |
| Fixed trailing stop (6 variants) | 20-62 points against plan-only 58 and actual 47: unstable |
| Gate the push on 4-hour breadth | no separation (+0.49% vs +1.13%) |

### Order and measurement

Build A and C first (brief only, no engine change), then B (prompt only). Compare against the baseline above after 100 more trades including a non-rising week: success = average net per trade above +1.1% with late entries under 15% of buys, and in weak weeks no more than the plan-only loss.

## 7. Method and limits

- Trades, positions, signals, runs, decisions and audit from the Pi; candles (1h, 15m) since Dec 14 for the replays. Index: equal-weight of the 43 markets with at least EUR 300,000 daily turnover (not the 62-market watched-universe index used on Dec 19), so the old +0.9 and the new -0.18 are not strictly comparable.
- Open positions are excluded from the excess-return test and included in euro tables where stated.
- The replay counts a 15-minute high or low touch as a fill and the live engine checks the bid about every 5 minutes, so target fills in the replay are optimistic.
- The 72-hour grouping is a post-hoc split on 43 trades in one regime; treat it as a hypothesis.
- No code, schema or setting was changed; no tests were run because nothing changed.

## 8. Exit and entry management study (addendum, same day)

Question from the operator: can Claude get more out of each trade, letting a trade run to a good moment or leaving early when it turns down, without trading less? All figures are the 37 closed AI trades unless stated; 15-minute candles; costs 0.7% per round trip.

**8.1 Did we stop too early?** Price after the sale against the equal-weight market over the same hours:

| Exit type | Trades | Coin +24 h | Market +24 h | Excess |
|---|---|---|---|---|
| Target reached | 10 | +4.06% | +3.62% | +0.44 |
| Stop, original | 4 | +7.05% | +6.77% | +0.27 |
| Stop, tightened by the AI | 4 | +1.14% | +2.62% | -1.48 |
| AI exit | 6 | +0.69% | +2.06% | -1.37 |

The coins kept rising after the sale, but only as fast as the market. No exit type left coin-specific money behind; AI exits and tightened stops sold coins that then lagged.

**8.2 Did we stop too late when the AI warned?** For the 9 losing trades the AI closed itself, the first EXIT verdict came on average 2.8 hours before the sale at -2.62% net; the sale was at -2.55%. Waiting cost nothing. Of the 3 losing original-stop trades only 1 was warned in advance. One target winner had a false EXIT warning at -1.9% and ended +4.1%.

**8.3 Early-exit rules.** Winners and losers cannot be told apart in the first hours: after 3 hours 6 of 21 future winners are below their entry, 10 of 14 losers. Twelve rules (exit after 2, 4, 6 or 8 h when under 0, -0.5 or -1%) all lose 10-26 points against actual (rally -11 to -25, weak period -2.5 to +3.6). Winners peaked at +6.2% on average (all 21 at least +2%), losers at +0.6% (12 of 13 never reached +2%), but that is only visible afterwards.

**8.4 Exit policies replayed (net points over 37 trades; actual 46.7, rally 58.3 on 30, weak period -11.6 on 7).** The replay is faithful: for the 15 trades the AI never adjusted it reproduces the actual result exactly (-38.1 and -38.1).

| Policy | Total | Rally | Weak period |
|---|---|---|---|
| Original plan only (no ADJUST, no EXIT) | 58.2 | 72.6 | -14.3 |
| Trail 3.5% after +3%, no target | 61.7 | 70.5 | -8.8 |
| Trail 4% after +5%, no target | 51.2 | 62.1 | -10.9 |
| Trail 2.5% after +3%, no target | 48.9 | 60.9 | -12.0 |
| Trail 3% after +4%, no target | 43.1 | 57.7 | -14.7 |
| Trail 2.5% after +3%, target kept | 42.8 | 54.8 | -12.0 |
| Trail 2% after +2%, no target | 20.5 | 29.6 | -9.1 |
| Actual (AI management) | 46.7 | 58.3 | -11.6 |

Reading: trailing results jump between neighbouring settings (43 to 62), so no fixed trailing rule has a stable edge. What is stable is the regime pattern: the AI's management is below the plain plan in the rally (14 trades where it lowered the target: 42.6 against 52.6) and above it in the weak period. Hence proposal B.

**8.5 Verdicts as real exits.** 20 EXIT verdicts exist: 12 coincided with the real EXIT action; of the 8 stand-alone ones 5 were reversed to HOLD at the next review and 3 repeated. Selling at the first verdict: -6.9 points (4 better, 10 worse); at two consecutive verdicts: +0.6 on only 2 trades.

**8.6 What distinguishes good entries.** Coin features at the buy (1-hour candles), 43 trades:

| Group | Trades | Wins | Avg net | Rally | Weak period |
|---|---|---|---|---|---|
| Up 4%+ in 24 h and falling over 4 h (late) | 9 | 1 | -1.52 | -0.87 (6) | -2.82 (3) |
| Up 4%+ in 24 h, still rising | 4 | 2 | -0.99 | -1.57 (3) | +0.72 (1) |
| Under 4% in 24 h, falling over 4 h | 10 | 6 | +0.56 | +0.84 (6) | +0.15 (4) |
| Under 4% in 24 h, rising over 4 h | 19 | 14 | +3.12 | +4.07 (16) | -2.00 (3) |

Losers sat at 69% of their 24-hour range at the buy, winners at 54%. Liquid markets under +4% in 24 h: 8 of 44 at the rally peak (Dec 19 13:00), then 30, 35, 39, 39 of 44.

**8.7 Other strategies (as intended).**

| Strategy | Last 24 h | Verdict |
|---|---|---|
| Deep Dip 15m | 3 buys, 2 sales at target (MMT +8.19 and +7.51 within 1.5-6 h) | Works |
| Trend Pullback 1h | LISTA +27.71 (trailing stop), re-entry +0.23, FARTCOIN bought 13:03 | Works: BTC 43,607 above its 144 h average 42,496 (regime on), coin up 16.8%, RSI 37.9 under the limit 38 and turning |
| Crash Rebound 1h | 3,360 HOLD `NO_TRIGGER`, 0 buys | Waiting for a market-wide stop-out by design |
| Squeeze Breakout 1d | 280 HOLD `NO_SIGNAL`, 0 buys | Waiting for a daily-close breakout by design |

Trend Pullback issued 26 BUY decisions for 3 executed buys: the same decision repeats each cycle while the Risk Manager skips it (cooldown, stale). Harmless, same audit noise as in section 4. Its regime gate (BTC against its 144-hour average) is independent of the breadth gate, so it can buy while the AI push is paused; that is by design.
