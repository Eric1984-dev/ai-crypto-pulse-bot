# Pre-change review — 2026-12-02

## Scope and evidence status

This is the required review before changing the Raspberry Pi paper strategy. No
runtime code, database row, schema, portfolio, or deployment has been changed
for this task.

The project guidance, root and Pi READMEs, roadmap/changelogs, architecture,
decisions, risk, scheduling, operations and known-issues documents were
reviewed, along with the Pi migration/reset runbooks and relevant strategy,
trade-generation, BUY-filter, and stop-forensic reports. The cited
`PI_PAPER_TRADING_DIAGNOSIS_2026-12-02.md` and
`strategy_search_2026-12-02.md` are not present in the current checkout. The
earlier diagnosis figures in the conversation (19 closed trades, -€89.99 net,
PF 0.24, and recent USDC-EUR BUYs) are therefore historical context, not a
fresh production query. A prior local snapshot path also failed to open because
its manifest was absent; no walk-forward result is treated here as verified.

Relevant existing research reaches a consistent caution: the V2 model is
daily-EMA-led; V2.1's positive-momentum and hourly-volume BUY filters were
hypothesis-generating, not validated; and the small stop-forensic sample
supports testing entry-timeframe conflicts but not asserting a profitable
replacement. See [November strategy findings](STRATEGY_ARCHITECTURE_FINDINGS_2026-11.md),
[BUY-filter effectiveness](BUY_FILTER_EFFECTIVENESS_ANALYSIS.md),
[V2.1 filter experiment](VOLUME_POSITIVE_MOMENTUM_ENTRY_FILTER_EXPERIMENT.md),
and [position-loss stop forensics](MAX_POSITION_LOSS_EXIT_FORENSIC_ANALYSIS_2026-11-16.md).

## Current signal-to-paper pipeline

1. **Schedule and stages.** The Pi scheduler is fixed at five-minute UTC
   intervals ([scheduler](../../raspberry-pi/src/services/runtime-scheduler.mjs#L1)).
   A successful cycle runs market ingestion, AI analysis, then paper trading;
   a failed upstream stage prevents downstream execution
   ([cycle](../../raspberry-pi/src/services/runtime-cycle.mjs#L41)).
2. **Decision generation.** The current analyzer identifies itself as
   Deterministic Technical Analysis V2 `2.1.0`
   ([engine constants](../../raspberry-pi/src/services/ai-engine.mjs#L7)).
   It discards incomplete/stale candles, scores primarily from daily EMA plus
   alignment, hourly volume, daily RSI and a volatility penalty, then requires
   Market Strength magnitude ≥20 and confidence ≥65 for a directional
   decision. A candidate BUY is subsequently changed to HOLD unless 1d
   momentum is positive and hourly volume score is at least 0.25
   ([analysis and post-score filters](../../raspberry-pi/src/services/ai-engine.mjs#L30),
   [V2 score](../../raspberry-pi/src/services/ai-engine.mjs#L291)).
3. **Persistence and routing.** Each enabled market gets a latest decision
   selected from the existing decision table; the executor's query currently
   selects the latest row without strategy-version filtering
   ([latest-decision query](../../raspberry-pi/src/repositories/paper-trading-repository.mjs#L87)).
   The AI analysis service tags decisions with their strategy identity and
   persists them in the existing table
   ([AI service](../../raspberry-pi/src/services/ai-analysis-service.mjs#L77)).
4. **Paper risk gates.** The executor limits notional to 10% of portfolio
   value, allows at most nine open positions, uses a 15-minute market cooldown,
   and currently requires confidence ≥70 and explicit daily/hourly alignment;
   freshness, emergency, daily drawdown, portfolio drawdown, funds, and
   duplicate protections are separate checks
   ([rules](../../raspberry-pi/src/services/paper-trading-service.mjs#L9),
   [BUY gates](../../raspberry-pi/src/services/paper-trading-service.mjs#L542)).
   These 2.1-specific gates are not appropriate for a distinct v3 strategy,
   but the portfolio/risk/safety controls remain required.
5. **Exits.** The existing policy models a maximum 5% net loss and a 1.5×
   closed-5m-ATR trailing stop after a €3 net-profit floor
   ([policy](../../raspberry-pi/src/services/position-exit-policy.mjs#L9)).
   The paper service evaluates it during the same five-minute execution cycle
   using the stored market mark
   ([exit evaluation](../../raspberry-pi/src/services/paper-trading-service.mjs#L206)).
   It does not currently execute against an intrabar candle low.

## Sanity-screen update and safety boundary

A limited public-data screen was completed after this review. It used a
current-turnover-selected Bitvavo universe, not the Pi watched-market history.
None of its three tested candidates was positive in both validation and the
nominal test segment. Donchian 20/10 and cross-sectional momentum were negative
in both; EMA 12/26 was positive in the test segment on only three trades after
negative training and validation results. The expanded 39-market run is
documented in the [limited public-data strategy screen](strategy_search_2026-12-02.md).

The Pi tunnel is reachable, but the current local credentials were rejected
with PostgreSQL SQLSTATE `28P01`; no Pi query or write was made. This public
screen has current-universe selection bias and does not include V2.1, the full
candidate set, the current exit baseline, bootstrap, per-market/time-block
analysis, or the requested signal-blocking funnel. It does not justify selecting
or deploying a replacement strategy.

Accordingly, no runtime implementation, strategy-version routing, portfolio
reset, database migration, or deployment is included in this work. The
previously described v3 design elements remain proposals only. Before
implementation, obtain a verified read-only Pi candle snapshot and complete
the full point-in-time walk-forward study. Any later destructive reset or
migration must follow the Pi runbooks, including runtime stop and backup, and
must preserve `ENABLE_LIVE_TRADING=false`.

## Outstanding verification

- The current Pi database and runtime binary have not yet been re-queried for
  this change.
- No strategy has yet been shown profitable after realistic costs.
- No change or test has yet been performed. Any later backtest is
  hypothesis-screening only; prospective paper results, with a predeclared
  sample and duration, determine whether the candidate survives.

## Implementation addendum — 2026-12-02

The implementation decision changed after this review was written. Per the
subsequent user instruction, the local code now prepares the three shared-
portfolio paper strategies described in the forward experiment; the earlier
statement that they remain proposals is historical and no longer describes the
local worktree. See [the implementation report](new_strategy_2026-12-02.md)
and [strategy-search addendum](strategy_search_2026-12-02.md#implementation-addendum).

This update is local only. No Raspberry Pi database was queried or changed,
the portfolio was not reset, Phase 8.18 was not applied, and the Pi runtime
was not deployed. Prior Pi authentication failed with SQLSTATE `28P01`; the
available SSH path was also reported unavailable. The public-data screen
remains preliminary research, not a validated strategy selection or a claim of
profitability. The next production attempt must follow the operator runbooks
for runtime stop, backup, reset, migration ordering, reload, and verification.

## Operator-reported rollout update — 2026-12-02

The preceding status records the state when this review and its addendum were
written; it was superseded later the same day. The user subsequently reported
that the backup was verified, the paper reset committed at €2,000, Phase 8.18
committed, the v3 code was pulled to the Pi, and systemd started the runtime.
The shared output also shows a partial 1d ingestion (99/101 markets refreshed,
14,685 candles persisted) and a successful one-shot AI analysis (303 stored
decisions, four XSMOM BUY signals). The IKA-EUR provider request returned HTTP
400, and IQ-EUR/IKA-EUR were reported without market data.

This later output is operator-provided, not an independent database/runtime
check. It does not show a completed post-start cycle, an executed v3 trade,
the live-trading environment value, or profitability. The public-data screen
and its negative/inconclusive results above remain unchanged.
