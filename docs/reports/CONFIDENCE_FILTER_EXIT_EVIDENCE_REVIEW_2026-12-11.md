# Confidence, Filter, and Exit Evidence Review

**Review date:** 2026-12-11  
**Scope:** reconcile the current paper-entry confidence policy and assess
existing strategy/filter/exit evidence by strategy version.  
**Method:** repository source and existing read-only reports only. No new
production query, historical replay, deployment, or database write was
performed.

## Confidence policy

The project rule sets minimum confidence to 70. The Raspberry Pi paper
executor now enforces that floor for BUY decisions. Missing, non-numeric,
out-of-range, or below-70 values fail closed with the existing
`LOW_CONFIDENCE` audit reason. SELL exits are unaffected. No database migration
is required because `LOW_CONFIDENCE` is already an allowed audit reason.

The old 70-to-67 experiment describes the historical SQL executor; it is not
the current Pi runtime policy. Current v3 paper-strategy decisions assign
confidence 100 to directional signals. Thus the gate now enforces the written
minimum, but it does not rank current v3 signals. This review does not invent a
new confidence formula: existing confidence analyses show weak or unstable
association and do not provide independent validation of a replacement score.

## Existing candidate-filter evidence

The candidate returns below include the configured 0.25% fee and 0.10%
adverse slippage on each side (0.70% nominal round-trip costs). Historical
bid/ask spread was unavailable. The measurements are candle-based forward
return proxies over stored BUY decisions, not full portfolio execution
replays; they do not model position-slot competition, all risk checks, or
actual exits.

| Candidate | Existing result | Assessment |
|---|---|---|
| Bullish daily trend alignment | In the deduplicated historical sample, baseline 24h net mean/PF was -3.683%/0.238 (133 outcomes); bullish-daily filter was -0.625%/0.794 (39 outcomes). The 4h filtered result remained -0.960% with PF 0.400 (42 outcomes). | Relative improvement, but still negative, short, regime-clustered, and not an untouched holdout. Do not activate from this result alone. |
| 1h volume ratio >0.50 | Deduplicated 24h net mean/PF was -1.829%/0.376 (56 outcomes); 4h was -0.986%/0.309 (59 outcomes). | Mixed improvement over the corresponding baseline, still negative after costs. Higher volume alone is not validated. |
| Daily trend AND volume >0.50 | Deduplicated 24h net mean/PF was -0.012%/0.992 (17 outcomes); 4h was -1.381%/0.213 (18 outcomes). | Not profitable after costs and removes most candidates; no evidence to enable. |
| XSMOM 3-day overextension cap at 40% | In a small closed-position sample, it would exclude one of four near-stop XSMOM entries while retaining the observed +32.28% winner. | Outcome-informed exploratory filter; not evidence of improved future expectancy. The 3.1.1 prospective sample had no BUY outcome in the cited snapshot. |
| Mean Reversion reversal confirmation | Local code now requires rising RSI and a completed 15m close above the prior candle high. Existing production losses predate this change and included stale market data. | Sensible hypothesis, but no post-change out-of-sample position outcomes establish benefit. Keep existing freshness and cost controls. |
| Donchian BTC/ETH regime | The cited production sample recorded no closed Donchian positions while the global regime gate was off. | No trade outcomes with which to compare regime alternatives. Do not infer the breakout strategy is unprofitable or loosen the gate to force trades. |
| Inventory Scalper | The 2026-12-11 report observed no BUY decisions, positions, or trades; spread and BTC-regime gates blocked candidates. | No performance sample. Keep fail-closed; do not score a zero-trade strategy as either profitable or unprofitable. |

These summaries are drawn from
[BUY Filter Effectiveness Analysis](./BUY_FILTER_EFFECTIVENESS_ANALYSIS.md),
[Trade Quality Optimization Analysis](./TRADE_QUALITY_OPTIMIZATION_ANALYSIS_2026-12-09.md),
and [Strategy Loss Root-Cause Review](./STRATEGY_LOSS_ROOT_CAUSE_2026-12-11.md).
The older higher-timeframe and confidence-model reports are historical
context, not validation of the current Raspberry Pi v3 paper strategies.

## Exit-interval evidence

The current exit policy uses closed 4h ATR trails for EMA/Donchian and
profit-protected XSMOM. Mean Reversion and Inventory Scalper use separate
strategy-specific exit branches rather than a universal ATR interval.

Existing exit records do not compare alternative ATR intervals. The
near-stop review found that the regular exits generally followed their
configured stop; some individual candle gaps or delayed observations affected
fills, but this does not demonstrate that changing ATR from 4h to 1h/15m would
improve net returns. No candidate interval has passed a cost-aware replay, and
no per-strategy untouched holdout comparison is available.

## Evidence boundary and next validation

The project's four-week/30-closed-position checkpoint is a minimum review
condition, not statistical proof. Current filter studies are retrospective
screens over the same short, regime-dependent history; they are not
independent out-of-sample tests. Per-strategy sample sizes remain particularly
limited for Mean Reversion and Donchian, while Inventory Scalper has no
executed outcomes.

Do not change signal filters or exit intervals on these reports alone. A
future authorized backtest should freeze one hypothesis at a time, use
chronological train/validation/untouched-holdout periods, preserve point-in-
time market eligibility and current portfolio/risk rules, and report results
by strategy version. It must include fees, slippage, spread sensitivity,
missing-candle behavior, conservative same-candle stop/target ordering,
position caps, cooldown, cash, and actual exit rules. Report gross and net
outcomes, trade count, expectancy, profit factor, drawdown, and excluded as
well as executed signals. No filter or alternative exit interval is validated
by the evidence reviewed here.
