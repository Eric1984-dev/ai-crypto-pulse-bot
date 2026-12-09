# Trade quality and code optimization analysis

**Analysis date:** 2026-12-09, approximately 20:12 CET  
**Mode:** read-only investigation of the paper-trading PostgreSQL database and local source  
**Scope:** trades recorded since the v3 paper-portfolio reset, entry decisions, execution audit, exit evaluations, strategy code, prior reports, and the five user-provided educational articles

No production data, strategy parameters, or code were changed for this analysis. The report does not repeat aggregate loss amounts. The current sample is analyzed rather than deferred to a documented minimum trade count; its small size still limits what can be inferred and does not prove a future edge.

## Executive conclusion

The near-€10 outcomes are not one shared bug:

1. **Seven regular-strategy positions** near that level exited through the configured `MAX_POSITION_LOSS_EXIT`. The executor recorded the expected hard-stop reason. The stored exit assessments show no broad evidence that this stop was bypassed; most of the evaluated triggers were processed shortly after their 1m trigger candle. One exit assessment noted gapped 1m data, and one older stop predates the retained exit-evaluation history.
2. **One separate Mean Reversion position, STRK-EUR,** entered using a market snapshot almost nine minutes old and stopped about twenty seconds later. The entry snapshot was already materially behind the observed market. This is a freshness-control failure, not evidence that the ordinary 0.6% Mean Reversion stop was set too wide.

The follow-up database analysis identifies specific reasons for both weak trade quality and low trade frequency: the Mean Reversion freshness guard rejects almost every market because the ticker snapshot is already several minutes old; 3.1.1 XSMOM is held behind a 24-hour timer restarted by any XSMOM trade, including a SELL; and Donchian is gated off while both BTC and ETH are below daily EMA50. These are concrete places to test, not permission to weaken safety gates.

The regular near-€10 outcomes are also consistent with the configured full-size position and 5% stop. Do not widen or remove that stop. Position sizing can lower the euro amount at risk directly; signal filters and stop-specific re-entry logic are the candidates for improving expectancy.

No candidate rule can be called profitable from this evidence. The recommended next step is a deterministic, paper-only replay of entry hypotheses with the existing risk, portfolio, and cost rules—not a direct production threshold change.

## Evidence and scope

The production read-only queries covered `AI_Crypto_Bot_Trades`, `AI_Crypto_Bot_Positions`, `AI_Crypto_Bot_AI_Decisions`, `AI_Crypto_Bot_Paper_Execution_Audit`, `AI_Crypto_Bot_Paper_Exit_Evaluations`, `AI_Crypto_Bot_Analysis_Runs`, and `AI_Crypto_Bot_Strategy_Forward_Metrics`.

- The v3 paper history begins after the reported 2026-12-02 reset. It is not the complete pre-reset history.
- SELL legs for the same `position_id` were aggregated into one position outcome; partial SELL rows were not counted as separate trades.
- The latest trade row in the queried database was at 17:08 CET; the latest completed analysis run was at 20:09 CET. The latest run reported the four active versions, including `3.1.1-xsmom-daily`.
- The latest run had no recorded `3.1.1` BUY decision, and the trade ledger has no `3.1.1` BUY position. Its forward trading outcome is therefore not yet observable in this snapshot.
- The operator confirms the local source is deployed on the Pi, and production runs record `3.1.1-xsmom-daily`. The production run hash differs from the local source fingerprint; that mismatch is not evidence that deployment did not happen, but this database comparison alone cannot establish byte-for-byte build identity.

This distinction matters: reports written earlier on 2026-12-09 described 15 closed v3.1 positions and no production `3.1.1` decisions. The later query found additional EMA and Mean Reversion closes and `3.1.1` in completed analysis runs; this report supersedes those earlier status snapshots.

### What the database volume does—and does not—mean

A read-only catalog query measured **1,326 MB** across project tables. The relevant records are not 1.3 GB of independent trade outcomes:

- The decision table contains 820,230 rows since the v3 reset, but only 44 rows are BUY decisions. Repeated HOLD/WAIT observations from the same symbols and strategy states are highly correlated.
- Those 44 BUY decisions have 40 execution-audit records: 22 executed and 18 skipped; four decisions have no matching audit row. The trade ledger has 22 BUY positions, of which 21 are closed and one remains open.
- The candle table contains 881,199 candles across 157 symbols: 474,114 1m, 202,537 5m, 103,600 15m, 47,081 1h, 29,623 4h, and 24,244 daily. Intraday coverage begins around 2026-11-24/25; daily coverage begins 2026-07-06.
- The gap tracker contains many unresolved `CANDLE_OMITTED` records: 155,775 for 1m, 37,395 for 5m, 10,167 for 15m, and 908 for 1h. A replay must treat these as missing observations, not interpolate favorable fills.

The large decision history is valuable for finding repeated gates and signal states. The candle history is useful for short-window path checks and candidate replay, but it does not provide months of continuous intraday coverage for every strategy. Repeated five-minute decisions must be collapsed to their underlying closed signal candle, and portfolio/risk rules must be replayed before treating a signal as a trade.

## Current closed-position picture

| Strategy version | Closed positions | Profitable | Other outcomes (net <= 0) | Near-€10 hard-stop outcomes |
|---|---:|---:|---:|---:|
| `3.1.0-ema-1h` | 6 | 2 | 4 | 3 |
| `3.1.0-xsmom-daily` | 11 | 4 | 7 | 4 |
| `3.1.0-meanrev-15m` | 1 | 0 | 1 | 1, from a stale-snapshot entry |
| `3.1.0-donchian-1h` | 0 | n/a | n/a | 0 |
| Legacy `3.0.0-xsmom-slow` | 3 | 2 | 1 | 0 |

The legacy rows are kept separate from current strategy versions. The current `3.1.0` EMA and XSMOM forward-metrics rows both have negative net expectancy and profit factor below one; that is a warning in the observed period, not proof that the strategy will always lose. Donchian has no closed outcome yet. The active `3.1.1` XSMOM trial has decisions but no BUY outcome in the queried period.

## What caused the near-€10 outcomes?

### Regular-strategy hard stops

All seven near-€10 EMA/XSMOM position outcomes have `MAX_POSITION_LOSS_EXIT` SELL rows. The current policy targets a modeled net loss of 5% of entry cost basis after fees and slippage. Regular entries can use up to 10% of portfolio value, so a correctly triggered stop on a full-size position can produce a loss of roughly half a percent of portfolio value before any gap or fill deviation. These are the designed risk controls doing their job; the realized amount is not a guaranteed ceiling.

The trade and exit data do not support changing that stop to make the strategy profitable. The stop limits damage after an entry goes wrong; it does not create positive expectancy. A wider stop could turn some stopped entries into recoveries, but also allows larger adverse moves. A tighter stop could close more noisy signals. Both changes require a replay that includes the full subsequent path, not just the losing trade.

### Mean Reversion stale entry

For STRK-EUR:

- The BUY decision was created at 14:08:10 CET with a snapshot from 14:00:00 CET, already about 8 minutes old.
- The BUY executed at 14:08:44 CET using that snapshot.
- The automatic stop followed at 14:09:04 CET. The exit evaluation identifies a fresh mark-price trigger; the stored candle at the time of the entry had already moved substantially below the old snapshot.
- The snapshot met the previous 15-minute freshness rule but was unsuitable for a strategy with a 0.6% price stop.

This one trade is a directly evidenced control defect. The local strategy engine now has a 60-second Mean Reversion snapshot limit, and the paper executor repeats the stricter check before BUY execution. Production decisions for STRK later changed to `WAIT / STALE_MARKET_DATA` from 14:28 CET onward, which is consistent with the signal-generation guard operating after the incident. The later source fingerprint differs from the current local checkout, so the exact active build is not fully identified; the separate execution-time guard has not been independently demonstrated by a stale BUY attempt after that change.

### Exit timing and data quality

For six of the seven regular hard-stop rows, a paper exit-evaluation record exists. Their saved trigger-to-evaluation intervals are around one to two minutes; five assessments report valid candle data and the ICNT-EUR assessment reports `GAPPED_1M_CANDLES`. The older ACU-EUR hard stop has no corresponding retained Phase 8.21 exit-evaluation row.

This means the database does not show evidence that all near-€10 losses were caused by a delayed exit. It does show that a stop price is a modeled trigger, not a guaranteed fill, and that candle gaps remain relevant to individual exits. Entry quality is the larger common factor to test.

## Entry quality findings

### EMA 1h: its current gates already passed on all three hard-stop entries

The current EMA BUY requires a 1h EMA(12/26) cross-up, current 1h volume at least equal to the prior 20-bar average, and daily close above daily EMA50. All three near-€10 EMA positions passed those checks.

- Their recorded volume ratios were approximately 3.17, 2.12, and 1.19.
- Their daily close was above EMA50 by approximately 0.1%, 20%, and 8.7%, respectively.
- One entry was barely above EMA50, while two had a material positive extension. Thus “daily price above EMA50” is too coarse to distinguish these entries, and a simple “require high volume” rule would not have blocked these three.

The two positive EMA entries in the same closed sample also mean neither a blanket EMA shutdown nor an unsupported single-indicator threshold is justified. The most useful test is whether the 1h cross is supported by broader trend structure and whether the entry is already extended relative to volatility.

**Replay candidates, not approved filters:**

1. Require a positive/rising 4h trend in addition to the existing 1h cross and daily regime.
2. Measure distance above daily EMA50 relative to ATR or another volatility-normalized measure, rather than choosing an arbitrary fixed percentage.
3. Distinguish directional volume confirmation from a high volume ratio alone; evaluate price direction and candle structure with it.

### XSMOM daily: rank and positive momentum did not prevent repeated stop-outs

The four near-€10 XSMOM hard stops were all high-ranked entries (three rank 1, one rank 2). Their recorded 3-day returns range from modestly positive to sharply extended. Three of the four would have passed the current 40% 3-day overextension cap; one exceeded it. The same historical sample includes a profitable entry around +32% over three days, which also passes that cap.

This gives a useful, limited conclusion: **the 40% cap can exclude one observed extreme loser, but it does not explain or filter most of the near-stop XSMOM outcomes.** It is an outcome-informed paper trial, not proof of an edge. Do not lower it based on the same few positions.

The repeated ALGO-EUR losses across multiple XSMOM rebalance dates—and an EMA loss on that market—are a cluster worth testing. They are not grounds to blacklist ALGO: another ALGO XSMOM position in the same sample had a partial-profit exit. A versioned, hard-stop-specific re-entry delay or a market-relative strength recovery condition can be compared in a replay, with missed winners counted.

### Mean Reversion 15m: oversold plus volume is not the same as a reversal

The code buys when Wilder RSI(14) is below 30 and the latest closed candle's volume is above the previous 20-candle mean. That condition does not require the latest close to rise, RSI to recover, or price to reclaim a short-term level. A volume surge during a continuing selloff can therefore qualify as a BUY rather than confirm a reversal.

For the only executed Mean Reversion position in this database, the entry was stale, so it cannot tell us whether a fresh-data version of the signal has an edge. The next valid hypothesis is to compare the current entry against a **completed-candle reversal confirmation** (for example, improving close/RSI after oversold), while preserving the freshness, spread, turnover, and risk gates. It must be simulated: confirmation may reduce falling-knife entries, but it may also enter later or miss sharp rebounds.

There is a second modeling issue: Mean Reversion charges an assumed maker entry fee even though the paper engine fills immediately. No resting limit order, queue, or maker-fill probability is modeled. Either simulate that limit-order lifecycle or use an execution-cost assumption consistent with an immediate fill. This makes the paper result more honest; it does not itself improve entry signal quality.

## Production blockers and actionable optimization candidates

### Mean Reversion is being disabled by the snapshot pipeline

The deployed Mean Reversion signal guard requires a market snapshot no older
than 60 seconds, and paper execution repeats that check. In production, the
database recorded **6,795 `WAIT / STALE_MARKET_DATA` decisions across 44
analysis runs**, affecting 154–155 symbols on each run. Those snapshots were
older by an average of 324 seconds (median 312; 90th percentile 514). The
latest sampled run rejected all 155 Mean Reversion markets, with an average
snapshot age of 587 seconds.

This is not evidence that the one-minute safety limit is too strict. The
runtime currently completes market ingestion before AI analysis, while market
ingestion captures ticker snapshots before loading its candle intervals. The
signal engine therefore consumes snapshots several minutes after capture.
The guard is correctly refusing stale execution prices, but its placement in
the pipeline makes the strategy almost entirely inactive.

**Highest-priority safe optimization:** keep the 60-second limit and refresh
the shared ticker snapshot after candle ingestion, immediately before
analysis. If a smaller refresh is needed, identify technical candidates from
closed 15m candles first, then obtain fresh ticker data for those candidates
and recheck it at execution. Do not restore the former 15-minute allowance.
Relevant ordering: [`runtime-cycle.mjs`](../../raspberry-pi/src/services/runtime-cycle.mjs),
[`market-data-ingestion.mjs`](../../raspberry-pi/src/services/market-data-ingestion.mjs),
and [`ai-analysis-service.mjs`](../../raspberry-pi/src/services/ai-analysis-service.mjs).

### XSMOM's zero `3.1.1` entries are caused by its rebalance clock, not the 40% cap

The production run at 19:09 UTC recorded 3.1.1 ranks but `rebalanceDue=false`;
all 6,505 stored `3.1.1` HOLD decisions in the sampled history were
`XSMOM_REBALANCE_NOT_DUE`. The latest XSMOM trade was a PROM SELL at 00:52:56
UTC. The repository query takes `MAX(created_at)` across the XSMOM strategy
versions without filtering by side, and the engine waits 24 hours from that
timestamp. Therefore the next rebalance was not due until 00:52:56 UTC on
2026-12-10. The 40% overextension guard did not cause the absence of `3.1.1`
BUYs in this observation window.

At that last sampled run, ranks 1–5 were TRUST (+80.97% 3d), ICNT (+36.80%),
PROM (+22.64%), PEPE (+22.12%), and ENA (+22.91%). The 40% cap would exclude
TRUST and allow the other four if those ranks persisted when the rebalance
became due; these are a snapshot, not promised future trades.

**Frequency hypothesis:** anchor the once-per-day portfolio rebalance to a
scheduled/rebalance-cycle timestamp rather than resetting it on every SELL.
Replay it with the existing position, cooldown, cost, and risk constraints.
This could allow a daily replacement cycle after an exit without allowing
unbounded intra-day entries. Keep the 40% cap as a separate test: among
3.1.0 XSMOM positions, it would have excluded one of four observed near-stop
entries (ALGO at +65.77% 3d) while retaining the observed +32.28% ALGO winner;
the other three near-stop entries were below 40%.

### Donchian currently has no entry observations because its global regime is off

Across 1,512 production analysis runs and 96 eligible symbols, all 143,090
`BTC_ETH_REGIME_OFF` Donchian HOLD rows recorded both BTC and ETH below their
daily EMA50. There are no closed Donchian positions. This is a strategy-wide
gate, not evidence that the 55-hour breakout itself is failing.

If more trades are desired, replay the existing gate against alternatives
such as market breadth, a one-of-two BTC/ETH regime, or a more responsive
trend measure. Do not remove the regime gate in production before measuring
drawdown and adverse-cost outcomes.

### Existing cooldowns are preventing a repeated-loss loop; test Mean Reversion separately

Nine EMA BUY evaluations for ALGO-EUR were skipped by the 60-minute cooldown
from 00:15 to 00:55 UTC after an ALGO entry had already hit its hard stop.
For each skipped snapshot, the following 1m path reached a low 5.33%–7.40%
below the proposed entry, which would have crossed the regular 5% modeled
stop. These repeated decisions are one correlated signal episode, not nine
independent opportunities. **Do not relax the global cooldown** to increase
trade count.

The two later STRK-EUR Mean Reversion BUYs skipped during cooldown show the
opposite, but still provisional, case: from their fresh snapshot prices, the
following hour's lowest 1m prices were only 0.05% and 0.27% lower, while the
hourly closes were 8.72% and 7.77% higher and the highs exceeded 10% higher.
These are overlapping gross price paths, not simulated paper profits. Replay
the exact Mean Reversion stop/trail, spread, fees, slippage, and one-new-closed-
15m-candle confirmation to test whether a **strategy-specific recovery
re-entry** could capture such rebounds without re-entering on the same
falling-candle signal.

### Entry filters and position risk

In the six closed EMA positions, the two positive outcomes had recorded
volume ratios of 3.89 and 4.76; the four non-positive outcomes ranged from
1.10 to 3.17. A post-hoc threshold between those ranges would separate this
tiny sample perfectly, which is exactly why it must not be deployed from
these trades alone. A separate six-candle, unique 1h cross-up screen found
four positive next-hour closes but a mean gross return of -0.09%; at four
hours, three were positive and mean gross return was -0.14%. A 3.2 volume
ratio screen retained only three of the six, with mean gross returns of
+1.07% at one hour and +0.06% at four hours. Those are not full stop/trail
replays, and routine round-trip fee/slippage assumptions already consume
about 0.7% before spread. There is no validated EMA threshold yet. Test
volume strength jointly with trend/volatility-normalized extension on
chronological, gap-aware candle replays.

The regular hard stop is designed around up to 10% of portfolio notional and
a 5% modeled net loss. At a €2,000 portfolio and full-size position, that
naturally produces a stop near €10 (about 0.5% of portfolio value). To cap a
full-stop loss near €5 instead, a simple risk-budget policy would limit such
positions to about 5% of portfolio value; that halves both stop losses and
potential gains. This is a direct risk-control choice, not a way to improve
entry expectancy. Keep the hard stop; test position-size rules separately
from signal filters.

## Spread, liquidity, costs, and skipped signals

- The regular strategies screen median daily turnover but do not use the Mean Reversion bid/ask spread gate. Recorded entry spreads vary across both winners and losers: several XSMOM stop-outs had narrow spreads, while some non-losing EMA entries had wider spreads. A single fixed spread cutoff is not supported by this sample and could reject winners.
- The Mean Reversion STRK snapshot passed the spread and turnover conditions; freshness, not the spread filter, was the confirmed failure.
- Regular simulated costs are 0.25% fee plus 0.10% adverse slippage on each side. Those costs materially raise the gross move required for a net winner. Future candidate evaluation must preserve these costs and include spread/market-impact stress, rather than optimize gross win rate.
- The execution audit shows position/cooldown constraints skip some BUY decisions (including strategy-cap skips for XSMOM). Those skips are not losses and do not prove the unexecuted signals were good or bad. The portfolio replay must keep shared cash, strategy slots, cooldown, and deterministic priority so a filter does not get credit for trades the actual portfolio could not take.

## What the linked articles contribute—and what they do not

The articles are educational overviews, not evidence that a specific indicator or threshold will make this bot profitable:

- [Gemini: A Beginner's Guide to Day Trading Crypto](https://www.gemini.com/es/cryptopedia/day-trading-crypto) discusses timeframe selection, moving averages, RSI, MACD, volume, liquidity, and regime-specific approaches such as range trading. Its useful engineering implication is to make the strategy regime explicit; it does not validate our current values.
- [IG: De 5 strategieën voor crypto trading](https://www.ig.com/nl/trading-strategieen/de-5-strategieen-voor-crypto-trading-die-elke-trader-moet-kennen-220823) covers MA crossovers, RSI, event-driven trading, scalping, and DCA. It is largely framed around CFD/Turbo products, so its execution and risk framing should not be copied directly into this spot-style paper engine.
- [Crypto.com: What is crypto day trading?](https://crypto.com/eea/crypto/learn/what-is-crypto-day-trading-beginners-guide) highlights liquidity, spreads, timeframe choice, stops/targets, and the limitations of indicators. This supports evaluating actual entry spread and realistic costs; it does not establish a profitable indicator combination.
- [Walbi: Cryptotradingstrategieën voor beginners](https://walbi.com/nl/blog/crypto-trading-strategies-for-beginners) emphasizes written, rule-based systems, backtesting, and paper-first evaluation. Those practices align with this project; the article's commercial strategy framing is not independent validation.
- [Kraken: Day-tradingstrategieën voor crypto](https://www.kraken.com/nl/learn/day-trading-strategies) distinguishes trend/momentum approaches from range, breakout, volatility, and mean-reversion approaches, and emphasizes matching rules to market regime and execution risk. This reinforces testing strategy-regime fit and adverse execution assumptions; the article does not validate any parameter for this bot.

The bot already implements MA crossover, momentum, breakout, and RSI-based mean reversion. Adding Bollinger Bands, news sentiment, arbitrage, scalping, or DCA merely because an article lists them would expand scope without evidence. Sentiment/news would also need reliable point-in-time inputs and a reproducible data source.

## Recommended optimization order

1. **Fix Mean Reversion data freshness without relaxing the guard.** Move or repeat ticker snapshot ingestion after candle loading and immediately before AI analysis; retain the <=60-second signal and execution checks. Confirm that stale waits fall and fresh data is being used before judging RSI or volume thresholds.
2. **Test daily XSMOM scheduling separately from SELL timing.** Compare the existing “24 hours after any trade” clock with an explicit once-per-day rebalance timestamp. Preserve the 40% cap, shared portfolio slots, and current risk rules; count skipped opportunities and hard-stop re-entries.
3. **Replay a Mean Reversion recovery entry.** Use a new closed 15m candle after a stop, require a measurable reversal condition, and simulate the two STRK cooldown-skipped paths with the actual stop/trail, spread, fees, and slippage. Do not simply remove the 30-minute strategy cooldown.
4. **Test XSMOM risk-adjusted entry selection.** Keep 40% as a candidate, but it blocks only one of four observed near-stop XSMOM entries. Compare 3d/7d momentum with volatility normalization, drawdown from recent highs, and a fresh 1h/4h recovery condition. Include the repeated ALGO hard stops and earlier ALGO winner; do not blacklist the symbol.
5. **Replay Donchian regime alternatives.** The current BTC-and-ETH-above-EMA50 gate produced no entries in the observed period. Compare narrower and broader point-in-time regimes out of sample before changing this gate.
6. **Test EMA confirmation on a chronological replay.** The six executed outcomes show a post-hoc volume-ratio separation, but the sample is too small and selected after seeing outcomes. Compare the existing >=1 volume ratio with a small preregistered threshold grid, trend context, and volatility-normalized extension; include all eligible signals, skipped trades, fees, and gaps.
7. **Set an explicit per-trade risk budget if €10 stops are too large.** For a 5% modeled stop, capping nominal stop risk near 0.25% of portfolio implies roughly 5% position notional rather than 10%. This halves losses and gains at that size; evaluate it as risk control, not an alpha improvement.
8. **Keep execution costs and data gaps in every candidate.** Immediate fills must use consistent maker/taker assumptions, bid/ask spread, fees, slippage, missing candles, and conservative same-candle ordering. Report base and adverse-cost cases.

## Appropriate next experiment

Phase 16 strategy simulation and Phase 16.1 historical candle backtesting are planned in the roadmap; neither justifies changing production strategy rules automatically. A useful first experiment should:

- Preserve the current strategy as an immutable baseline and compare one hypothesis at a time.
- Use only information available at each decision timestamp; use next-candle execution for candle replay and never future candles for filters.
- Use point-in-time market membership where available; do not apply today's watched-market or liquidity set retroactively.
- Replay the shared paper portfolio, deterministic execution order, position caps, cooldown, available cash, fees, slippage, spread assumptions, partial exits, hard stops, ATR trails, and missing-candle behavior.
- Aggregate partial exits by position, report skipped as well as executed signals, and include market/time-block clustering so repeated decisions on one symbol are not treated as independent.
- Keep any selected rule fixed for a later untouched paper period. No backtest can guarantee future profitability.

This analysis does not implement that simulator or any strategy change. It deliberately does not use a fixed number of trades as a reason to avoid analysis; the available evidence is presented now, with the remaining uncertainty stated plainly.

## Prior work and source references

- Current entry logic: [paper-strategy-engine.mjs](../../raspberry-pi/src/services/paper-strategy-engine.mjs)
- Risk and exit rules: [paper-trading-service.mjs](../../raspberry-pi/src/services/paper-trading-service.mjs), [position-exit-policy.mjs](../../raspberry-pi/src/services/position-exit-policy.mjs), [RISK_MANAGEMENT.md](../RISK_MANAGEMENT.md)
- Updated but earlier trade snapshot: [STRATEGY_LOSS_REVIEW_2026-12-09.md](./STRATEGY_LOSS_REVIEW_2026-12-09.md)
- Earlier Mean Reversion screen and limitations: [REPORT_3.1.0_MEANREV.md](./REPORT_3.1.0_MEANREV.md)
- Stale STRK-EUR incident: [STRK_EUR_STALE_ENTRY_INVESTIGATION_2026-12-09.md](./STRK_EUR_STALE_ENTRY_INVESTIGATION_2026-12-09.md)
- Exit-latency and open-position monitoring: [EXIT_LATENCY_INVESTIGATION_2026-12-04.md](./EXIT_LATENCY_INVESTIGATION_2026-12-04.md), [POSITION_EXIT_MONITOR_REPORT_2026-12-04.md](./POSITION_EXIT_MONITOR_REPORT_2026-12-04.md)
- Phase boundaries: [Phase 16 simulator prompt](../../prompts/16_STRATEGY_OPTIMIZATION_SIMULATOR.md), [Phase 16.1 backtesting plan](../../prompts/16.1_BACKTESTING_IMPLEMENTATION_PLAN.md)

**Validation boundary:** all production database queries were read-only. Exploratory SQL screens measured forward 1h/4h candle closes and intrahour high/low paths for the small set of executed or skipped BUY signals; they did not replay the full portfolio, fees, fills, cooldown state, or exit policy. No automated test was run because no code changed. The prior focused stale-entry tests are recorded in the incident report. No new deployment or profitability result is claimed.
