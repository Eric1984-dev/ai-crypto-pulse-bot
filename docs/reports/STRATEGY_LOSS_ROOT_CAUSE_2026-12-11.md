# Strategy Loss and Inventory Scalper Root-Cause Review

**Review date:** 2026-12-11
**Mode:** Read-only production PostgreSQL review through the operator-opened tunnel
**Scope:** `3.2.0-inventory-scalper` activity and the recent losing/rapid exits attributed to existing strategies

No production data, schema, runtime configuration, or strategy code was changed.
This review reports causes and safe next steps; it does not claim that a
proposed strategy change is profitable.

## Executive conclusion

There are two different issues, not one:

1. **The new `3.2.0-inventory-scalper` is active but has not opened a position.**
   Its analysis runs complete and store decisions, but every recorded decision
   is `WAIT`. The entry executor, risk manager, portfolio limits, cooldown,
   and cost-feasibility check are not rejecting BUYs: there are no BUY decisions
   reaching those stages. In the latest run the BTC 1h regime failed for every
   watched market. Separately, the first-failure reason is predominantly the
   0.05% spread ceiling. Staying out under the current BTC regime is expected
   risk behavior, not an execution failure.
2. **The recent loss pattern belongs to `3.1.0-meanrev-15m`, not the new
   Inventory Scalper.** The recorded Mean Reversion entry reason and indicators
   show an oversold RSI plus above-average volume, but do not record a
   confirmed upward reversal. That can buy into continuing sell pressure. The
   fast KITE-EUR stop also used a quote nearly one minute old; an older STRK-EUR
   incident used a quote over eight minutes old. Separately, a PEPE-EUR stop
   candle was processed several minutes after its trigger because the 1m data
   was gapped. These explain immediate stop-outs and some stop overshoot;
   fees are additional drag, not the primary signal-quality cause.

## Inventory Scalper: production evidence

The completed production analysis runs include
`3.2.0-inventory-scalper` in their recorded strategy-version list. The
strategy is code-defined; the absence of a matching row in
`AI_Crypto_Bot_Strategies` is not evidence that it is disabled. The database
has a forward-metrics row for the version, but no closed result is available.
There are no Inventory Scalper BUY decisions, execution-audit rows, positions,
or trades. The backend has versioned decisions and forward metrics for
Analytics attribution; a live Vercel dashboard rollout was not verified here.

### Entry blockers

The mutually exclusive first-failure reasons across the observed Inventory
Scalper decisions were:

| First recorded blocker | Share | Interpretation |
|---|---:|---|
| Spread above the configured maximum | 85.54% | The 0.05% midpoint-relative spread gate excludes most watched-market evaluations. |
| Turnover below the configured minimum | 7.00% | These markets fail before the regime and setup checks. |
| BTC regime data unavailable | 4.20% | A temporary historical/startup data blocker; BTC 1h history is now present. |
| BTC 1h regime off | 3.25% | The regime itself did not qualify when this was the first failed check. |
| Spread unavailable | 0.01% | Invalid or absent quote data fails closed. |

These are **first-failure** shares, not independent blocker rates. The code
checks spread and turnover before BTC, so those reasons hide later blockers.
In the latest completed run, all markets also failed the BTC 1h EMA regime
when evaluated independently. Only a small subset passed the individual
market EMA, spread, turnover, or contiguous-candle gates. Therefore removing
the spread gate alone would still not create eligible entries.

The BTC-EUR 1h candles are present, current enough for the configured
freshness window, and have the required contiguous history. The data is not
missing: the latest run's BTC close/EMA regime is bearish or falling under
the strategy's rule. The 1h data is present across the enabled universe, but
some symbols are stale and only a minority pass the per-market EMA regime.
5m candle rows exist for the enabled markets, but a material portion is stale
or lacks the required contiguous tail. At the latest run, quotes were fresh;
5m freshness and continuity were not universally satisfied.

There are no recorded Inventory Scalper
`INVENTORY_SCALPER_TARGET_NOT_ECONOMIC`, stop-distance, reclaim, or stale-5m
rejections. This does **not** show that cost feasibility passed: spread,
turnover, and BTC gates prevented the setup calculation from being reached.
RSI, reclaim, and cost feasibility are therefore not evidenced as the current
limiting factors. Risk-manager, portfolio, position, and cooldown limits are
also not the cause because no BUY was generated for the executor to evaluate.

### What not to change

Do not loosen the BTC regime, spread, candle-freshness, or cost gates merely to
force trade frequency. The strategy targets a positive after-cost move, so
accepting wider spreads while BTC is below/falling relative to its 1h EMA
would weaken both the market-quality premise and the risk filter. Reassess
only when the BTC regime and the downstream market/candle conditions actually
qualify.

## Why Mean Reversion has losing and very fast exits

The production forward-metrics row for `3.1.0-meanrev-15m` shows negative net
expectancy and an average gross return that is already slightly negative
before modeled round-trip costs. That means fees alone do not explain the
losses.

The persisted entry reason is
`MEANREV_RSI_OVERSOLD_VOLUME_CONFIRMATION`; recorded entry indicators show
RSI below 30 and volume above its previous average. They do not record an
upward close/reclaim or rising RSI confirmation. An oversold reading and a
volume surge can occur during capitulation and continued decline, so the
current signal can enter before a reversal exists. This is the primary
strategy-level cause supported by the production decision trail.

The quick exits reveal a separate execution/data-timing weakness:

- **KITE-EUR:** sold nine seconds after entry by the mark-price stop path, not
  by a new 1m candle. Its entry snapshot was 58 seconds old—just inside the
  60-second Mean Reversion freshness limit—and the fresh mark was already
  through the stop. This indicates the freshness limit is too permissive for
  a tight intraday stop or the quote must be refreshed immediately before
  execution. The stop itself fired as designed.
- **STRK-EUR:** a prior stop followed 20 seconds after entry, but the entry
  snapshot was over eight minutes old. The post-incident local code added a
  60-second guard; the KITE event shows that merely being under that ceiling
  still leaves inadequate protection for a fast-moving market.
- **PEPE-EUR:** the recorded stop candle preceded the SELL by about seven and
  a half minutes. The exit assessment records gapped 1m data and a delayed
  candle trigger. This is exit overshoot from observation latency/data gaps,
  not evidence that the stop rule was bypassed.

The 60-second freshness check is therefore not a sufficient execution-price
guarantee for the Mean Reversion stop width. The immediate KITE exit cannot be
attributed solely to a faulty stop; the evidence points to stale-at-entry
pricing plus a signal that does not require reversal confirmation. The
delayed PEPE exit is a distinct 1m candle-gap/processing issue.

There was also a paper-model inconsistency: Mean Reversion assumed a maker
entry fee while the simulator fills immediately and does not model a resting
limit order, queue, or maker-fill probability. This made its reported
economics optimistic; it did not explain the negative gross price movement or
the stop-outs. The local fix now uses the taker fee for new immediate fills.

## Recommended solution

1. **Keep the Inventory Scalper fail-closed.** Treat the current zero-trade
   result as no qualifying market setup under the BTC regime, spread, and
   candle-quality gates. Do not relax those gates based on the absence of
   trades.
2. **Mean Reversion entry confirmation is now implemented locally in the
    existing `3.1.0-meanrev-15m` code**, as requested: BUY requires rising RSI
    and a completed close above the previous candle high in addition to the
    existing oversold and volume conditions. This is a paper-strategy behavior
    change, not a new version or a profitability finding.
3. **Quote freshness is tightened locally to 15 seconds**, and the runtime
    refreshes all watched-market snapshots again immediately before paper
    execution. The executor continues to fail closed on stale quotes.
4. **Instrument and protect exit latency.** Keep stop-first conservative
   candle ordering, alert on missing 1m bars, and verify that the exit-only
   monitor processes a trigger promptly. Do not infer a maximum loss from a
   stop price when the market can gap or the monitor can observe it late.
5. **Immediate Mean Reversion paper fills now use the existing 0.25% taker
    fee** instead of assuming maker economics without a limit-order model.
    The exit policy reads each position's recorded BUY fee, preserving the
    stop calculations for already-open positions created under the old fee.
6. **Keep rollout operator-managed.** The user confirmed the pre-change latest
   source was on the Pi. This fix changes only the local working tree and has
   not been deployed or verified in production.

## Verification boundaries

- Queries were read-only and used production decisions, analysis runs,
  execution audits, positions, trades, exit assessments, candle data, and
  forward metrics.
- The Inventory Scalper version is present in completed runs and in the
  forward-metrics view; the run data confirms it is active.
- Current BTC 1h data is available, while its latest regime fails. 5m data is
  present but not universally fresh/contiguous.
- The production/local strategy fingerprints differed before this task; the
  user confirms the pre-change latest code is on the Pi.
- Focused local tests passed: 130 tests across strategy, execution, exit
  policy, runtime, and repository coverage. No configuration, schema, or
  production data was changed. Pi rollout and post-rollout verification remain
  outstanding.
