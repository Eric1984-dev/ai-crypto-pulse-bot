# AI Trader: component flow

Which component does what when the AI Trader (strategy `4.0.0-ai-trader`) buys and sells. Paper trading only.
Details of the stored data are in [DATABASE.md](DATABASE.md), the wider picture in [ARCHITECTURE.md](ARCHITECTURE.md),
the limits in [RISK_MANAGEMENT.md](RISK_MANAGEMENT.md).

```
 Bitvavo API ──► Raspberry Pi runtime (Node.js) ──► PostgreSQL (candles, signals, decisions, positions, trades)
                          │
          ┌───────────────┴────────────────┐
          ▼                                ▼
    AI service (Node)                Strategy engine (Node)
    own timer, every 15-45 min       analysis cycle about every 5 min, no AI
          │                                │
    reads market data from PostgreSQL      │
    builds the brief (shortlist,           │
    open positions, previous review)       │
          │                                │
          ▼                                │
    Claude CLI (`claude -p`, Pro plan)     │
    -> analysis + BUY / EXIT / ADJUST      │
          │                                │
          ▼                                │
    Validator (Node, strict rules)         │
          │                                │
          ▼                                ▼
    PostgreSQL: AI signals ──────► Engine reads the signals + the live price
    (AI_Trader_Signals / _Runs)            │
                                    writes a DECISION (BUY / SELL / HOLD)
                                    -> PostgreSQL: AI_Decisions
                                           │
                                           ▼
                                    Risk Manager (Node, can refuse)
                                           │
                                           ▼
                                    Paper executor (Node)
                                           │
                          ┌────────────────┴────────────────┐
                          ▼                                 ▼
                  PostgreSQL: trade + position       OneSignal: push to the phone

 Dashboard (Vercel) ◄── Cloudflare Tunnel ◄── Pi API ◄── PostgreSQL
```

## Signals versus decisions

| Record | Table | Written by | Meaning |
| --- | --- | --- | --- |
| Signal (ENTRY, EXIT, ADJUST) | `AI_Crypto_Bot_AI_Trader_Signals` | AI service, after the validator accepted the model answer | A proposal with target, stop, holding time, thesis and validity. |
| Decision (BUY, SELL, HOLD) | `AI_Crypto_Bot_AI_Decisions` | Strategy engine | The actual decision, taken against the live price. It is what the Risk Manager sees. |

## Shadow verdicts (record only)

At every review the model also returns `positions`: one HOLD or EXIT verdict with a short reason for each open position. The validator stores them as `SHADOW` items in the run's `actions` (symbol, verdict, price, P&L % versus entry) and never turns them into signals, so they cannot sell anything. The brief includes a market-breadth line. The dashboard shows per trade what the AI would have done next to what happened. No schema change. The AI Trader panel also lists every open AI position with its latest verdict and reason (`positionVerdicts` in the status, read only, newest verdict per position out of the last eight runs), together with the plan the engine enforces for it (`positionPlans`: stop, target, time left). A real EXIT proposal that the engine is executing is labelled SELLING; a recorded EXIT verdict without a proposal is labelled AI WOULD SELL · NOT EXECUTED, because it sells nothing. Rows that need attention (an EXIT call, a stop within 1.5% or a time limit within two hours) come first and show the AI's note open.

## Who may do what

- **Claude CLI:** thinks and proposes. No database, exchange or shell access, and it cannot reach the Risk Manager.
- **Validator, engine, Risk Manager, executor:** plain code. Limits, price band, spread, target, stop and time are
  checked when the signal is stored and again just before execution.
- **Risk Manager:** the last word before every trade, sells included.
- **PostgreSQL:** the memory between all steps.
- **Dashboard (Vercel):** display only; it reads everything through the Pi.

## Buy

1. The AI service gate decides whether a request is due (switches, agent status, emergency state, daily limits,
   plan usage, minimum spacing; triggers are first run, a strong Bitcoin move, the interval, or a review of an open position; a Bitcoin drop of 1.5% or more in an hour also triggers a review while positions are held, even with no free slot).
2. The brief is built by code; Claude answers with JSON; the validator rejects unknown or occupied markets, a missing
   slot, too low confidence, target or stop out of range and a too low reward/risk.
3. An accepted ENTRY signal is valid for a limited time. The engine turns it into a BUY only while the live price is
   still inside the allowed band around the reference price and the spread is small enough.
4. Risk Manager, then the paper executor (fee and slippage), then the push notification.

After several completed reviews without a buy the brief asks for the best moderate-conviction pick; those signals carry
`[experiment pick]` in the thesis so they can be compared later.

## Sell

The engine checks every open AI position each analysis cycle, without a model call:

1. The AI asked for EXIT at a review.
2. The holding time of the plan has passed.
3. The bid reached the target.
4. The bid fell to the stop (the stop can only be tightened, never loosened).
5. The hard stop of the exit policy (safety net).

Otherwise the position is held. A SELL goes through the Risk Manager and the paper executor like a BUY.
At a review the AI may also ADJUST target or stop, or request EXIT.

## Late tag and not-late bucket (2026-12-20)

Every candidate line carries `tag=LATE(24h +x%)` (24 h rise of 4% or more) or `tag=NOT_LATE`. The shortlist adds up to 6 markets that are not late, rising over 4 h and under RSI 60 (second in order, cap 26 markets). The push clause asks for the best NOT_LATE candidate and a stated reason when a LATE one is chosen. The tag is information for the model; the validator and the Risk Manager do not use it. Code: `isLate`, `selectCandidates` in `ai-trader-brief.mjs`.

## Observing the other strategies' positions (2026-12-21)

The brief has a section "Positions of other strategies (observation only)": every open position of Crash Rebound, Deep Dip, Trend Pullback and Squeeze Breakout with its entry, price, P&L, hours held, the peak facts (as for AI positions), the model's own last verdicts and a one-line summary of that strategy's own exit rules. The model answers HOLD or EXIT per position in the existing `positions` array. For these positions the validator stores an action `{type: "OBSERVE", symbol, status: HOLD|EXIT, detail, price, pnlPct, strategyVersion}` in `AI_Crypto_Bot_AI_Trader_Runs.actions`. It is never a signal: nothing reaches the engine, the Risk Manager or the executor, and the model cannot sell these positions. The activity panel hides OBSERVE (like SHADOW) items. Same model call as before, no extra calls; the prompt version is `2026-12-21-observe` (the 2026-12-23 measurement of EXIT/ADJUST under `2026-12-20-abcd` covers only the reviews before the deployment of this version; the deployment time is in docs/OPERATIONS_LOG.md). `npm run report:observed-exits [ISO start]` (read-only, on the Pi) lists the first EXIT call per position and what the strategy's own rules did afterwards, in euro and per strategy. Evidence and decision rule: [PROFIT_PROTECTION_RESEARCH_2026-12-21.md](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md).

## Regime-aware profit management (2026-12-20)

The brief has a line `Market situation: STRONG|MIXED|WEAK (x% of liquid markets are down over 24h; WEAK from 55%)`. The system prompt asks the model: never lower a target in a STRONG or MIXED market; protect a winner by raising the stop in steps, at least 2.5% under the current price, and let the target or the stop decide; in a WEAK market put the stop just above entry once up 1.5% and lower the target when momentum fades; EXIT when the thesis is broken in any market. `stop_pct` is a distance from the entry price. Instructions only: the engine still lets a stop be tightened and never loosened.

## Position facts in the brief (2026-12-20)

Each open AI position line shows: target and stop as a distance from the entry (with the stop_pct the model must beat), the peak since the entry and the drop from it, the market move since the entry and the difference, and the model's own last two verdicts (`computePositionFacts` in `ai-trader-brief.mjs`; verdicts come from the SHADOW items of the last completed reviews). This is information only; sells still come from the engine (target, stop, time) or from an accepted EXIT.

## Neutral wording and audit dedupe (2026-12-20)

The system prompt and the push text do not say whether the money is simulated or real; the model gets the same text in paper and live mode. The execution audit stores a skip once per decision and reason (migration 8.37 grants the needed column reads); EXECUTED rows are always stored.

## ADJUST audit fields (2026-12-20)

Each ADJUST item in a run's `actions` carries `proposedTargetPct`, `proposedStopPct`, `currentTargetPct` and `currentStopPct` (percent from entry; stop positive = below entry, negative = above entry), whether the item was accepted or rejected. They are audit data only: the validator, the Risk Manager and the executor do not read them, and no schema change was needed (`actions` is jsonb). Older runs do not have them.

How to read a rejection: `STOP_NOT_TIGHTER` rejects the whole ADJUST, including a valid new target. The validator requires the stop to be strictly tighter than the current one whenever `stop_pct` is present, so an ADJUST that lowers the target and repeats the current stop is discarded as a whole. This is current behaviour, not changed: see the known issue "ADJUST that lowers the target is rejected as a whole" in [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Review context logging (2026-12-20)

Every run stores `review_context` (migration 8.38): prompt version, shortlist with numbers and LATE flag, market situation, push state, entry permission, slots and budget. Purpose: measure whether the model's pick beats the other candidates of the same review. Bump `AI_TRADER_PROMPT_VERSION` in `ai-trader-brief.mjs` when the prompt or brief changes.

## News log and news experiment (2026-12-30)

At every review the service reads three public crypto-news RSS feeds (CoinDesk, Cointelegraph, Decrypt; no key, cached 10 minutes, 8 second timeout) and stores the headlines of the last 6 hours that name a watched coin in `review_context.news` (`fetchedAt`, per-feed status, up to 40 `matched` items with symbol, `via` = ticker or name, source, title, time and age, plus `arm` and `shown`). A failing feed or parse only leaves the news out (`news` null); the review never depends on it. Matching is simple on purpose: upper-case tickers of three letters or more as a word, two-letter tickers only as `(XX)` or `$XX`, plus the common names of the biggest coins; a headline can name several coins and a short ticker can still match wrongly. Code: `ai-trader-news.mjs`.

**Experiment (A/B).** `AI_TRADER_NEWS_SHOW` (default `alternate`; `always`; `never` = store only): in `alternate` a random half of the reviews (`crypto.randomInt`) is the NEWS arm, the other half the CONTROL arm. Only the NEWS arm gets an extra "News" section at the end of the brief (`describeNews` in `ai-trader-brief.mjs`): up to 12 headlines for coins in the brief (shortlist and held positions) with the LATE/NOT_LATE tag, and the rules for using them (a headline is context, never a reason alone; news on a LATE coin is priced in; a concrete unexpected catalyst on a coin that has not reacted can raise confidence; opinions and predictions are noise; hack, exploit, lawsuit or delisting is a reason to avoid or exit) and the request to set `news_used` per BUY. The system prompt and the control brief are unchanged; the prompt version is `2026-12-30-phase-news-ab`. A BUY with `news_used: true` in a NEWS review gets the thesis prefix `[news]`, and the run action carries `newsUsed`. The Risk Manager, validator limits and push rules are unchanged; news adds no permission.

**Dashboard.** Market phase card: the "News log" row (feeds up, hits; it is read back from the last stored review after a restart), a list of the latest matched headlines (one card per headline), and "Helpt nieuws de AI Trader?": (1) all AI buys from reviews that showed the news against reviews that did not, (2) buys where the model named news as a reason against all other buys, each with average result per trade after costs, wins, and a verdict. The verdict is only given with at least 10 closed trades on both sides and a difference of about two standard errors (`ai-trader-news-experiment.mjs`, read-only SQL `readAiTraderNewsOutcomes`: buy trade, newest ENTRY signal for the coin in the three hours before it, its run's arm). Comparison (1) is the clean one (random assignment); (2) can be biased by the model's own choice. Switch the whole log off with `AI_TRADER_NEWS_LOG=false`.

Evaluation: not before about 20 closed trades per side (several weeks at the current trade rate); the review-level test (coins with a headline against the other shortlist coins, 48 h) is run offline, see AI_TRADER_NEXT_STEPS_2026-12-20.md.

## Cooldown list and reward/risk tolerance (2026-12-19)

The brief carries a line "Markets in cooldown after a recent trade" (any trade in the last hour, a losing sell in the last 24 hours, with the time left). The same list makes the validator reject a proposal as `MARKET_IN_COOLDOWN`. The Risk Manager still enforces the real cooldown. The validator accepts a reward/risk of 1.4 or better, computed as (target - 0.7) / stop; the prompt still asks for 1.5.

## Shadow test: trailing stop after the target

`npm run report:ai-trail` (read-only, run on the Pi) replays every sale at the target with a trailing stop that would have followed the price instead, and prints the money difference. It changes nothing. Judge it after at least 30 target sales, including a falling week, before any real change.

## Weak-market gate for the push (2026-12-19)

The experiment push is paused while at least `AI_TRADER_PUSH_PAUSE_DOWN_PERCENT` (default 55) percent of the liquid watched markets are down over 24 hours (the same breadth the brief shows). It resumes after 3 hours below the limit; unknown breadth pauses it; 0 switches the gate off. The model is still asked every review and may propose a buy by itself. A pause that blocked a due push is logged as a `PUSH` item in the run. Same behaviour in paper and live; the Risk Manager is unchanged. Since 2026-12-23 the pause is rebuilt from the stored reviews after a restart (the 3-hour wait no longer restarts at zero). Code: `raspberry-pi/src/services/ai-trader-push-gate.mjs`.

## Proof first: the push waits (2026-12-30)

The push adds a position only while fewer than `AI_TRADER_PUSH_MAX_UNPROVEN` (default 3, 0 = off) open AI positions are still less than 1% above their entry price (live price; a position without a price counts as not proven). The review still runs, the model may still buy by itself, and open positions are not touched. A withheld push is logged as a `PUSH` item `Push waiting: ...`; `review_context.push` carries `held` and `unproven`; the status shows it and the dashboard badge reads PUSH WAITING. It limits how often the same market bet is repeated and predicts nothing: in a two-year simulation the result per trade did not change, only the exposure. Code: `evaluatePushProof` in `ai-trader-push-gate.mjs`.

## Weak-market entry block (2026-12-21)

New AI positions are blocked while at least `AI_TRADER_WEAK_BLOCK_DOWN_PERCENT` (default 70) percent of the liquid watched markets are down over 4 hours and the median 6-hour move is negative (`ai-trader-weak-market-gate.mjs`; 0 = off). The review still runs: the brief tells the model that entries are blocked, a BUY is rejected as `ENTRIES_NOT_ALLOWED`, EXIT, ADJUST and OBSERVE still work, open positions are never touched, and a `BLOCK` INFO item is logged. The block opens again as soon as the market is no longer weak (`AI_TRADER_WEAK_BLOCK_RESUME_HOURS`, default 0); unknown breadth (fewer than 20 markets with a 4 h or 6 h reading) blocks. It is independent of the experiment push and of the capital share: in a strong or mixed market the AI Trader buys as before, with or without the push. Each review stores `down4hPercent`, `median6hPercent` and `weakBlock` in `review_context` and the status shows `weakBlock`.

## Market phase (2026-12-21)

One judgement per review about the whole market, not per coin: `market_phase` in the model's JSON answer, one of OK (healthy, or a move with room), LATE (a broad rally that is overbought, stalling or fading) and RISK_OFF (broad weakness, cash is right). It is stored as `review_context.marketPhase`; an unknown word is stored as unknown. `resolveMarketPhase` (`ai-trader-market-phase.mjs`) takes the newest review that stated a phase; it is fresh for 45 minutes. Uses, always on in paper mode: (1) the experiment push is off after a LATE or RISK_OFF review (the brief then says so and the model may still buy by itself; a `PUSH` INFO action `Push off: market phase ...` is logged); (2) Squeeze Breakout opens nothing in RISK_OFF; Trend Pullback only while RISK_OFF and at least 70% of the liquid markets are down over 24 h, taken from the same review (since 2026-12-29; `phaseBlocksEntry`, checked before the Risk Manager in `paper-trading-service.mjs`, audit reason `MARKET_PHASE_RISK_OFF`); Deep Dip and Crash Rebound are never restricted because they buy weakness on purpose. The status carries `marketPhase` (phase, fresh, reason, recent changes, which strategies are restricted); the dashboard shows it as a card and a header badge.

Basis and limits: in the 43 closed AI trades (+46.3) the 17 trades whose market view carried a LATE or RISK_OFF wording lost 25.6 and the other 26 made +71.9; 13 Trend Pullback trades under a RISK_OFF wording lost 38.9. The mapping was done with keywords after reading the weekend, so it is in-sample: an upper bound, not a forecast. The model's system prompt still says that Trend Pullback opens nothing in RISK_OFF; it is left unchanged on purpose so the phase judgement stays comparable (the model does not act on that strategy). Re-measure with the real `marketPhase` values after about two weeks and compare trades per phase.

## Capital share per market (2026-12-19)

The AI Trader may hold at most a share of the starting capital that depends on the market: 75% in a strong market (under 40% of the liquid markets down over 24 h), 65% in a mixed one and 55% in a weak one (push-pause limit, default 55%). The rest stays free for the other four strategies; the AI keeps the largest share and priority. The brief shows the remaining room as its budget, the Risk Manager refuses a purchase over the share with `STRATEGY_POSITION_LIMIT`, and a change of situation counts after 3 hours. Open positions are never sold because of it. The size per position is the Trade size from Settings. Code: `ai-capital-share.mjs`; status: `aiTrader.capitalShare`.

## Live view (2026-12-19)

In LIVE mode the status shows only reviews from the moment of going live (the `AI_Crypto_Bot_AI_Trader_Runs` table is not tied to a portfolio). In PAPER mode all reviews are shown.


## Turn-risk measurement (2026-12-26)

Measurement only: no engine, Risk Manager or executor code reads it. The brief gets one extra line (`computeMarketPulse`: BTC and ETH over 15, 30 and 60 minutes from 5m candles, share of liquid markets down over 1 h) and the model answers two extra fields, `turn_risk` (0-100: chance that a typical liquid market falls 1% or more within 2 hours) and `turn_note`. They are stored in `review_context.turnRisk` and `review_context.pulse`, as a `TURN` action of the run, and as `turnRisk` (and `turnNote` when 60 or higher) on every SHADOW and OBSERVE verdict of that review. A missing or invalid value stores nothing and never fails the review. The dashboard status carries `turnRisk`; recent trades and trade history carry `turn_warning` for the positions of every strategy (first review at 60+ while open, with that review's price).

**Evaluation, fixed before the data came in (not before 2027-01-09, at least 2 weeks):**
1. Turn hit: after a review, the median liquid market is 1% or more lower at some point in the next 2 hours.
2. Compare the hit rate of reviews rated 60+ with that of all reviews, and count episodes (warnings within 2 hours of each other are one).
3. Compare with the same ratings shifted by 3 and 11 days (placebo), as in the market-turn research.
4. Per trade: add up `selling at the warning` minus the real result, winners included.

Only if the warnings beat the base rate and the placebo in at least 8 episodes and item 4 is positive is an action on them proposed to the operator. The prompt change also means AI buys from 2026-12-26 are a new prompt version when results are compared.

## Push size (2026-12-30)

Buys that come from the experiment push (thesis prefix `[experiment pick]`) use their own size, set in Settings, Trade size, "AI Trader experiment push" (default EUR 50; limits EUR 10 to 5,000). Reason: the push only collects trades to judge the AI, and the research of 2026-12-30 found no filter that improves them, so each one carries less risk; raise it when the market is clearly healthy. Buys the AI makes on its own, and the other strategies, keep the normal size. In live trading the push size is capped at the live trade size (the largest single order). The Risk Manager, the AI share and the minimum position size use the same push size for these buys. Code: `isPushBuy` and `readBuySize` in `paper-trading-service.mjs`, `trade-size-store.mjs` (mode `PUSH`). Compare results in euros across 2026-12-30: positions before it were EUR 150 (or the then-set size).
