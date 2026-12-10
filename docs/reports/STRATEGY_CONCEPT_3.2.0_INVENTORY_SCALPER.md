# Strategy Concept: `3.2.0-inventory-scalper`

**Status:** Proposal only; not implemented, replayed, or enabled  
**Mode:** Paper trading only  
**Recommendation:** Conditional go for isolated historical evaluation; no-go for the active paper executor until the cost-aware replay gates below pass.

## Executive summary

`3.2.0-inventory-scalper` is a long-only, trend-gated pullback strategy. It attempts to buy a single confirmed short-term dislocation in a liquid, broadly rising market and close that entire position near short-term fair value. It is not a grid: it never adds to a losing position, increases size, or averages down. A market can have at most one position, and that position consumes a small, explicitly capped strategy allocation until closed.

The central feasibility risk is execution cost. The regular paper fill assumptions are 0.25% fee and 0.10% adverse slippage on each side: approximately 0.70% round-trip cost before any separately modelled bid/ask spread. Therefore, a move that looks like a small gross win can still be a net loss. Every entry must have enough price room to exceed all-in costs plus a minimum net-profit buffer. If the measured opportunity is too small, the strategy waits rather than lowering the threshold to manufacture trade count.

No evidence currently establishes that this strategy is profitable. The parameters below are starting hypotheses to preregister and test, not validated settings.

## 1. Strategy concept

- **Purpose:** Harvest repeatable intraday pullbacks across several liquid watched markets, while keeping inventory short-lived and bounded.
- **Direction:** Long-only, matching the current paper portfolio and execution model; no short selling.
- **Signal shape:** Buy a confirmed reclaim from a short-term lower-value area, but only when both the market and broad-market regime are not bearish.
- **Inventory rule:** One entry, one position, one full exit. No scale-ins, averaging down, martingale sizing, or simultaneous positions in the same market from another strategy.
- **Source of truth:** `AI_Crypto_Bot_Watched_Markets`; no hard-coded symbols and no new market-data provider.
- **Primary objective:** Positive after-cost expectancy and controlled drawdown. Win rate and trade count are secondary diagnostics, not success criteria.

## 2. Entry logic

Evaluate only enabled watched markets with fresh snapshots and contiguous, closed candles. Use a deterministic function of stored inputs; do not use the candle currently being formed.

### Regime and market gates

1. Require the market's 1h close above its 1h EMA(50), with EMA(50) non-falling over the configured lookback.
2. Require BTC-EUR's 1h close above its EMA(50) and that EMA not falling. If BTC data is stale or unavailable, do not open new scalper positions.
3. Exclude markets with stale/missing required candles, insufficient turnover, excessive bid/ask spread, or abnormal volatility.
4. Require the expected path to the exit target to exceed modeled fees, slippage, spread, and the minimum net-profit buffer. If not, do not enter.

### Pullback trigger

Use the last 12 completed 5m candles to calculate a volume-weighted typical-price anchor and a volatility band. This is candle-derived VWAP-like context, not exchange trade-level VWAP.

An initial candidate trigger is:

- A completed 5m candle traded below the lower band (anchor minus a volatility-scaled distance).
- A subsequent completed 5m candle closes back above that lower band and above the preceding close.
- RSI(14) is rising from an oversold reading; it confirms the reclaim but does not independently create a trade.
- The cost-adjusted target at or near the anchor remains reachable with the required net margin.

Generate one ordinary, versioned `BUY` decision only after all conditions pass. In replay, fill no earlier than the next eligible observation; never fill at the same candle price that revealed the signal. If the executor has no fresh decision-time quote, skip the entry.

All numerical band, RSI, and volatility thresholds are configurable constants for this version and must be fixed before the holdout replay. They must not be tuned against the holdout.

## 3. Exit logic

Close the full position on the first applicable condition:

1. **Net target:** The executable exit price implies at least **+0.25% net return on entry cost basis**, after entry/exit fees, modeled slippage, and measured spread. The target price is computed per entry from the actual cost assumptions; it is not a fixed gross percentage.
2. **Hard stop:** Exit if a valid closed 1m candle breaches the initial structure/ATR stop. Candidate initial stop: below the signal swing low, with stop distance capped at 1.0 × 5m ATR and at 0.75% of entry price. If a valid stop cannot be placed inside that cap, reject the entry. These values require replay validation.
3. **Time stop:** Close after 30 minutes if the net target has not been reached. This prevents a scalp from becoming a long-term bag-holding position.
4. **Regime invalidation:** Close if the market's 1h trend filter turns bearish; do not wait for a fresh BUY/SELL AI decision to honor a risk exit.
5. **Data-safety exit/defer:** Missing or stale data blocks new entries. For an existing position, follow the repository's existing safe exit-monitor behavior and explicit diagnostics; never silently treat missing candles as a healthy hold.

The position must use a strategy-specific exit branch in the existing 1m monitor. It must not accidentally inherit the generic v3 50% partial-profit and 4h ATR policy, because this strategy's design is a single, full-position turnover. Stop gaps and delayed monitoring can still produce worse-than-planned outcomes; the replay must model those conservatively.

## 4. Position sizing model

Use the smaller of:

- **5% of current portfolio value per position** as the initial pilot notional cap;
- the amount permitted by the strategy's remaining allocation;
- the amount permitted by a proposed **0.25% of current portfolio value risk budget** at the stop distance;
- the existing Risk Manager's normal per-position, available-balance, confidence, freshness, and portfolio controls.

Cap the strategy at **two simultaneous positions** and **10% of portfolio value total exposure** during the initial evaluation. These are stricter experimental limits, not permission to increase the portfolio-wide 10% per-position or nine-position limits. On a €2,000 portfolio, the proposed 5% cap is €100 per position; actual size may be lower.

Position size is fixed at entry and cannot be increased. Stop gaps can exceed the planned risk budget, so this sizing calculation is a limit, not a guarantee of maximum realized loss.

## 5. Market selection model

- Rank only enabled markets from `AI_Crypto_Bot_Watched_Markets`.
- Restrict to markets denominated in the portfolio's supported quote currency.
- Prefer the top liquid markets by existing rolling turnover data; reject low-turnover markets and those with a wide or missing bid/ask.
- Candidate initial filters for replay: at least €1,000,000 median 20-day turnover and midpoint-relative spread no greater than 0.05%. Treat these as hypotheses; freeze them before the holdout test.
- Use volatility only within a range where the cost-adjusted target is reachable and the stop remains inside the sizing cap.
- Rank qualified simultaneous signals by liquidity, then by net reward-to-risk; use symbol as a deterministic final tie-breaker.

Market eligibility is rechecked at execution time. The watched-market list remains the runtime universe; no strategy-specific hard-coded market list is introduced.

## 6. Risk controls

All BUY decisions must pass through the existing Risk Manager and paper executor. The strategy does not write positions or trades itself and cannot bypass portfolio locks, idempotency, market occupancy, balance, drawdown, or emergency controls.

Additional proposed scalper-only controls:

- One open position per market across **all** strategies.
- Maximum two open scalper positions; maximum 10% total scalper notional.
- Maximum three entries per market per UTC day.
- Pause new scalper entries for the day after scalper realized plus marked-to-market P&L reaches -1% of start-of-day portfolio value.
- Inherit the global 5% daily drawdown, 15% maximum portfolio drawdown, and 20% emergency-stop behavior; the stricter scalper limit applies first.
- No new long entries when the BTC or individual-market regime gate fails.
- Require fresh snapshot/quotes and valid candles. Fail closed on missing, stale, malformed, or conflicting data.
- Every signal, accepted/rejected entry, exit assessment, and execution outcome must retain strategy version, reason code, source timestamps, and modeled costs.

The initial two-position/10% strategy cap must be reserved within the existing regular-strategy allocation, not added on top of current portfolio capacity. If the Risk Manager cannot enforce a separate cap and cooldown by strategy version, do not enable the strategy until that capability is added and tested.

## 7. Cooldowns

- 15-minute per-market cooldown after a profitable close.
- 60-minute per-market cooldown after a stop-loss or regime-invalidation loss.
- Three entries in one market in a UTC day pauses that market until the next UTC day.
- A new entry always requires a fresh signal after cooldown; a still-open or previously rejected signal cannot be replayed as a new opportunity.

These are proposed strategy-specific controls. They must be enforced by the existing execution/risk path, not only by the signal generator.

## 8. Failure modes and mitigations

| Failure mode | Consequence | Required mitigation |
|---|---|---|
| Fees, spread, and slippage exceed the predicted move | High win rate can still have negative net P&L | Use executable bid/ask or a non-duplicative spread model; require a net target after all costs; assume taker fees unless a real resting-order simulation exists |
| Trend filter lags a sudden market break | Multiple correlated positions can hit stops together | BTC regime gate, two-position cap, strategy daily stop, hard market-level stops |
| Lower-band reclaim is a falling-knife bounce | Stop-loss cluster | Require higher-timeframe rising regime and completed-candle confirmation; never average down |
| Candle gaps, monitor delay, or intrabar ordering ambiguity | Stop/target fill can be optimistic | Replay next-observation fills and adverse stop-first ordering when a candle touches both stop and target; report gaps |
| Stale or incomplete data | False signals or unmonitored positions | Fail closed for entries; preserve explicit exit-monitor failure status |
| Correlated altcoin signals | Hidden portfolio concentration | Two-position limit, portfolio-level risk checks, BTC gate; consider a later correlation cap only if supported by existing data |
| Strategy shares a market with another strategy | Conflicting signal/exits or duplicated inventory | Enforce global one-position-per-market and retain the opening strategy version on the position |
| Repeated parameter tuning on the same history | Overfit replay results | Freeze the rules before holdout; keep out-of-sample results untouched |
| Paper fill model is more favorable than live execution | Paper profitability does not transfer | Do not assume maker fees or queue priority; no live-trading inference from this strategy |

## 9. Expected advantages

- Structurally prevents inventory accumulation: one fixed-size entry per market, no scale-ins, and a time stop.
- Trades a broader watched-market universe rather than concentrating inventory in ETH.
- Avoids deliberately buying into sustained market/asset downtrends.
- Makes transaction costs a pre-entry feasibility test rather than a post-hoc explanation.
- Uses the existing stored decisions, snapshots, candles, paper executor, audit trail, portfolio, and strategy-version attribution.
- Has deterministic inputs and can be replayed without an external AI provider or new data source.

## 10. Expected weaknesses

- The current paper executor simulates immediate fills; it does not model a resting limit order, queue position, or maker-fill probability. A scalper cannot claim maker economics without a separate, validated fill model.
- The regular modeled round-trip fees and slippage are already about 0.70% before spread. Requiring a positive net target may sharply reduce apparent opportunities; relaxing the threshold to force more trades would invalidate the objective.
- Candle-derived bands and 1m monitoring cannot reproduce tick-level order flow or exact stop/target ordering.
- The trend gate reduces bear exposure but can still be late and may miss sharp reversals.
- Frequent trades can magnify small execution-model errors, correlated losses, and fee drag.
- A strategy-specific exit path and risk budget need integration work; current shared v3 exits should not be assumed compatible by default.
- No replay or forward paper evidence presently supports a profitability claim.

## 11. Comparison with current strategies

| Strategy | Main signal / horizon | Difference from `3.2.0-inventory-scalper` | Main risk contrast |
|---|---|---|---|
| EMA | 1h EMA trend alignment with volume and daily trend context | Scalper buys short pullback reclaims within a rising regime and exits intraday | EMA is trend-following and slower; scalper is more exposed to spread, execution costs, and false short-term reversals |
| Donchian | 1h channel breakout with BTC/ETH daily trend filters | Scalper seeks a pullback toward short-term value, not a channel breakout | Donchian risks false breakouts; scalper risks catching a local breakdown |
| XSMOM | Daily cross-market relative momentum and periodic ranking | Scalper is market-by-market and intraday; it does not rotate a multi-day momentum portfolio | XSMOM has lower turnover; scalper's fee/slippage burden is materially higher |
| Mean Reversion | 15m oversold RSI reversal, volume confirmation, separate bounded allocation and exits | Scalper uses 5m value-band reclaim, a broad trend gate, a short time stop, and a full cost-adjusted target | Both can buy reversals; the scalper adds a stronger bear filter and tighter inventory/time limits, but remains vulnerable to failed reversion |

These are design distinctions, not evidence that the new strategy is better.

## 12. Recommendation and evaluation gates

**Conditional go for isolated historical evaluation; no-go for active paper-trading enablement today.**

First implement or use the planned isolated backtesting path. Keep simulations separate from production paper trades, live portfolio balances, recommendations, and strategy-performance history. Preserve deterministic inputs and source fingerprints; use only stored watched-market snapshots and candles. For each replay:

1. Freeze the candidate parameters before the holdout interval.
2. Use only information available at the decision timestamp and enter at the next eligible observation.
3. Include the current taker fee and slippage assumptions, plus measured spread without double-counting it.
4. Model ambiguous stop/target bars conservatively and include stale-data/gap behavior.
5. Report trade-by-trade gross P&L, all modeled costs, net P&L, holding time, reason, market, and regime; also report net expectancy, profit factor, drawdown, and results by market/regime.
6. Compare against both a no-trade baseline and the existing strategy outcomes over the same timestamps. Do not select only the best market or period.

Suggested pre-registered pilot gate: positive net expectancy on untouched out-of-sample data after all costs, profit factor above 1.0, no single market accounting for most of the net profit, and drawdown within the new strategy cap. Require a sufficiently broad sample across multiple markets and time periods before interpreting those metrics; a small winning sample is not proof of edge. If any gate fails, revise only on training data and reserve a new holdout.

If the replay passes, proceed to a small, separately attributed paper pilot with the two-position and 10%-exposure caps, then compare realized paper fills with replay assumptions. Keep recommendations advisory and do not let them auto-apply parameter changes. Phase 17 optimization, live trading, exchange orders, schema changes, deployment, and changes to existing strategy behavior are out of scope for this proposal.

## Architecture compatibility requirements

- Implement as a pure, deterministic strategy in `raspberry-pi/src/services/paper-strategy-engine.mjs`, emitting ordinary versioned decisions.
- Reuse `AI_Crypto_Bot_Watched_Markets`, stored market snapshots, and existing closed 5m/1h candles; use the existing 1m position-exit monitor.
- Route every entry through the existing paper executor and Risk Manager. Do not write directly to positions, trades, balances, or snapshots.
- Persist `3.2.0-inventory-scalper` consistently on decisions, positions, trades, and execution/exit audits so Analytics can attribute signals, skips, opens, and closed outcomes by strategy version.
- Ensure Analytics and advisory Recommendations include the new version without changing their existing aggregation semantics. Recommendations remain non-persistent/advisory by default and must describe sample-size limits.
- Keep any future backtest records/results isolated from paper-trading source tables. No migration is justified merely to add this strategy unless a verified schema constraint or required isolated-simulation design demands one.
