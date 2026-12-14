# Retired strategy code cleanup (2026-12-14)

## Summary

The paper engine, Risk Manager and exit policy now contain only the code of the three
active strategies:

| Strategy | Version | Hard stop |
|---|---|---|
| Crash Rebound 1h | `3.3.0-crash-rebound` | 10% |
| Deep Dip 15m | `3.4.0-deep-dip` | 15% |
| Trend Pullback 1h | `3.5.1-trend-pullback` | 6% |

The code of EMA, Donchian, XSMOM, Mean Reversion, Inventory Scalper and
`3.5.0-trend-pullback` was removed. The rules of the active strategies did not change. A
replay of the engine before and after the cleanup gave byte-identical decisions.

Every retired strategy and every rejected strategy idea is now listed, with the numbers
that ruled it out, in the [strategy research register](../STRATEGY_RESEARCH_REGISTER.md).

Status: local working copy. Nothing was committed, deployed or written to the database.

## What was removed

| Area | Removed |
|---|---|
| `paper-strategy-engine.mjs` | Analyzers of EMA (4h and 1h), Donchian (regime and 1h), XSMOM (slow and daily), Mean Reversion 15m and Inventory Scalper. The engine reads 15m, 1h and 1d candles only. |
| AI analysis (`ai-engine`, `ai-analysis-service`, `ai-analysis-repository`, `analyze-ai`, `worker-stages`) | The XSMOM rebalance clock and its options. The strategy context holds only open positions. |
| `paper-trading-service.mjs` | Mean Reversion and scalper rules, budgets, cooldowns, freshness windows and sizing; the scalper daily entry limit; partial profit taking. |
| `paper-trading-repository.mjs` | `insertPartialSell`, `listInventoryScalperDailyEntryCounts`, scalper position metadata, the retired execution reasons. `insertTrade` accepts only `AI_DECISION` and `MAX_POSITION_LOSS_EXIT`. |
| `position-exit-policy.mjs` | ATR trails, the XSMOM profit floor, partial profit, Mean Reversion and scalper exits. Now `POSITION_EXIT_POLICY_V4_0_0`. |
| `runtime-config.mjs`, `.env.example` | `XSMOM_REBALANCE_CLOCK_MODE` (now ignored). |
| `data-api` manifest | The `meanReversion` allocation block. |

In the runtime code, 2,366 lines were removed and 111 added. In the tests, 2,502 lines
were removed and 346 added; tests of removed behaviour were deleted and the rest were
rewritten for the active strategies.

## What was kept on purpose

- **Version strings** of all retired strategies in `LEGACY_PAPER_STRATEGIES`. Stored
  decisions, positions and trades stay readable. A position of a retired version gets no
  strategy decision and only the 5% fallback hard stop. After the paper reset, no such
  position was open.
- **Database objects:** `AI_Crypto_Bot_Strategy_Rebalance_State`, the scalper columns on
  `AI_Crypto_Bot_Positions`, the retired reasons in the CHECK constraints, and the
  retired rows of `AI_Crypto_Bot_Strategy_Forward_Metrics` (all with 0 closed trades in a
  read-only check). Dropping them needs a migration and explicit authorization.
- **Dashboard labels and export readers** for historical reason codes and strategy names
  (`js/plain-language.js`, `js/dashboard.js`, `js/history.js`, `js/portfolio.js`, the
  dashboard repository and analytics, and the OneSignal notifier). Some decision
  descriptions in `js/dashboard.js` can no longer be reached by new data; they can be
  removed in a separate frontend cleanup.
- **Migrations and their tests**, including Phase 8.26.
- The shadow-exit history feature.

## Behaviour changes

- The exit policy version changed from V3 to `POSITION_EXIT_POLICY_V4_0_0`. It is part of
  the idempotency key of new exit evaluations only.
- The automatic exit result no longer contains `atr`, `shouldTakePartialProfit` or
  `partialProfitTakePrice`. No consumer used them.
- Decisions on a market snapshot older than 15 minutes are `STALE_MARKET_DATA`. The
  stricter limits of Mean Reversion (15 seconds) and the scalper are gone.
- `listPaperStrategyContext()` returns `{ openPositions }` only.

## Verification

| Check | Result |
|---|---|
| Engine parity: the same candle replay through the old and the new engine | 2,784 cycles, 31,054 decisions, byte-identical output (same SHA-256) |
| Exit parity: 20,000 random Crash Rebound, Deep Dip and Trend Pullback cases, old and new policy | 12,687 exits, 0 differences |
| Trend Pullback year replay (2025-12-14 to 2026-12-14) with the new engine | 63 trades, +€176.40, PF 1.73, max drawdown 5.3%; unchanged |
| Backend suite `node --test tests/*.test.mjs` in `raspberry-pi` | 447 tests: 446 pass, 1 fail |
| Frontend tests (dashboard, analytics-ui, project-setup, auth, realtime, portfolio, trade-history, recommendations-ui, recommendations) | 95/95 pass |
| `node scripts/validate-project.js` | Passed |

The one backend failure is in `tests/data-api.test.mjs`, "analytics and recommendations
endpoints handle recommendation generator inputs": `exportCounts.recommendations` expects
3 and gets 2. It failed in the same way before this cleanup and is not related to it. The
other earlier failure in that file (the Mean Reversion fee in the export manifest) is
fixed, because the block is gone.

No coverage tooling was run.

## Deployment

1. Commit and push.
2. Pull on the Pi in `/home/eric/ai-crypto-pulse-bot`.
3. The operator restarts the runtime: `sudo systemctl restart cryptopulse-runtime.service`.
4. Optional: remove `XSMOM_REBALANCE_CLOCK_MODE` from the Pi `.env`. It is ignored.

No migration is needed. Rollback: revert the commit, pull and restart.
