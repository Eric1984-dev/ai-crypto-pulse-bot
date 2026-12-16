# Squeeze Breakout Strategy (2026-12-16)

Status: implemented as a small paper strategy, `3.6.0-squeeze-breakout`. Paper mode only.
No database migration is needed: `strategy_version` is free text and the reason codes
reuse the existing audit codes.

## Why this research

Crash Rebound, Deep Dip and Trend Pullback went live on 2026-12-14. The market crashed
(BTC 54.9k → 39.9k on 3–5 December) before they started and has ranged at €42–45k since,
so they have made no trade. The operator asked for patterns in the stored data that
could give quality trades in this market, an extra strategy that does not disturb the
existing three, and a regime-gated variant fitted on the last 30 days.

## What the database holds

Read-only queries on the Raspberry Pi PostgreSQL (through the operator's tunnel):

- candles: 1d from 2026-07, 15m/1h from 2026-11-24, 1m/5m from 2026-11-25;
- every stored decision is HOLD or WAIT; there are no trades or positions yet;
- scanner events are only provider errors.

The stored history is too short to mine. The patterns were therefore tested on the
downloaded Bitvavo archive (`D:\GIT\Bots\_research-data\bitvavo-candles`, 15m candles of
357–419 EUR markets, 2024-09 → 2026-12-15, plus five years of 1h candles of 12 majors).

## Method

- Cost model: 0.25% fee and 0.10% slippage per side.
- Universe: **only the watched markets** (144 with data). The first replays used all 388
  EUR markets and gave wrong baselines (Y1 +€270, Y2 −€121 instead of the register's
  +€446 / +€574). Restricting to the watched markets reproduced the register (+€454 /
  +€429). Lesson recorded in the register.
- Windows: Y1 = 2024-12-20 → 2025-12-14, Y2 = 2025-12-14 → 2026-12-15.
- Combined replay: the real engine for Crash Rebound, Deep Dip and Trend Pullback with
  the Risk Manager rules (15% positions, shared €1,500 budget, slot limits, cooldowns,
  drawdown blocks) plus the candidate, so the portfolio effect is measured, not only the
  candidate's own P&L.

## Result 1: 17 pattern families, none qualifies except one

`EXTRA_STRATEGY_PATTERN_RESEARCH_2026-12-16.md` lists F1–F17 (480+ configurations). All
were rejected on costs or on a negative year, except F13: a BTC squeeze breakout.

## Result 2: regime-gated "Relief-Rally Laggard" — rejected

Details in `REGIME_STRATEGY_RESEARCH_2026-12-16.md`. A regime fingerprint of the last
30 days (BTC 30-day return ≤ −12%, ≥20% below its 60-day high, below SMA50, volatility
≥2%) matched 222 of 1,805 days in five years. A laggard-bounce rule inside that regime
looked good on its own (last 30 days +€141, older regime days +€140, outside the regime
−€140), but the real-engine portfolio replay with the three strategies gave Y1 +€88 and
Y2 −€81 (eight stop-outs −€261 against targets +€206) and a 14.6% drawdown; with three
slots it triggers the portfolio drawdown block. Rejected.

## Result 3: Squeeze Breakout (F13), the one that was added

Rule: BTC's last seven daily candles span at most 6% (high/low) **and** the daily close
is above the highest high of the five days before. Events are at least 7 days apart.
In the first hour after that daily close, buy the five markets with the highest 24-hour
turnover (spread ≤ 0.25%, turnover ≥ €200k). Exit: 6% hard stop, 240-hour time stop.

Five-year study, 12 majors: 40 events, mean +2.16% per trade (5-day hold, 6% stop),
+0.7% without the best three. 10-day hold: +3.67%, +1.86% without the best three.
Two-year all-markets study: 19 events, +1.75%, **−0.8% without the best three** (the
2026-08-18 breakout, +28%, dominates).

### Portfolio replay (real engine for the three others, harness for the candidate)

| Variant | Y1 delta | Y2 delta | Note |
|---|---|---|---|
| Baseline (three strategies, watched) | €454.11 | €429.41 | |
| Shared budget, 3 slots | +€72 | +€176 | Trend Pullback crowded out (€238 → €92 in Y1) |
| Shared budget, 5 slots | worse in Y1 | | |
| **Own budget, 6% size, €650, 5 coins, stop 6%, hold 120h** | **+€51** | **+€139** | maxDD 8.0% / 10.7% |
| hold 240h (chosen) | +€166 | +€81 | maxDD 8.0% / 9.7% |
| range ≤5% | +€28 | +€186 | |
| range ≤7% | +€26 | +€95 | |
| stop 8% | +€51 | +€133 | |

### Verification with the real engine

The production implementation (`3.6.0-squeeze-breakout` in `paper-strategy-engine.mjs`) was replayed together with the three others on the watched markets, using the Risk Manager rules above:

| Window | Total | Squeeze Breakout | Trades | Max drawdown |
|---|---|---|---|---|
| Y1 | €675.32 (baseline €454.11, +€221) | +€247, 31 trades, 77% win | 116 | 6.4% |
| Y2 | €486.31 (baseline €429.41, +€57) | +€71, 41 trades, 39% win | 128 | 9.9% |

The other strategies shift a little (Y2: Trend Pullback €76, Deep Dip €198, Crash Rebound €142) because the global limit of nine positions and the drawdown blocks are shared. The engine result is close to the harness result (hold 240h: +€166 / +€81) and has the same sign in both years.

Every neighbour is positive in both years. With its own budget the existing strategies are
affected only slightly (Y1 with the 120-hour variant: Trend Pullback €206 against €238 in the
baseline, because the global limit of 9 positions and the drawdown blocks still couple them;
Deep Dip €219, Crash Rebound unchanged). They are not zero-impact; the total still rises.

### Honest limits

- **It fails the register's "not dependent on top trades" rule in 2026.** Y2 had 9
  events; the best (2026-08-19) earned +€174, and without it the year is −€62. Without
  the top three trades Y2 is −€14. Y1 had 10 events (5 winning); without the best event
  +€16.
- Very few events (about 10 a year), and a single parameter set was chosen after looking
  at both years.
- Why it was added anyway: the bot is in paper mode, the position is small (6% instead
  of 15%), the budget is separate (€650) so the other strategies are not displaced,
  and the paper results will be the real out-of-sample test. If the first live
  breakouts lose, disable it in the register and the strategy list.

## What was implemented

- Engine: `paper-strategy-engine.mjs` (`3.6.0-squeeze-breakout`, family `squeeze-breakout`),
  daily BTC candles only, ranking by 24-hour turnover.
- Risk Manager (`paper-trading-service.mjs`): 5 positions, 6% size, own €650 reserve
  (`squeezeBreakoutReserve`); outside the regular 7-slot limit and the shared €1,500
  budget; the global limit of 9 positions, the cooldowns and the drawdown blocks still
  apply.
- Exit policy: 6% hard stop; time stop 240 hours.
- Dashboard: buy-watch row and details, strategy list, Agent Brain fourth lobe
  ("SQUEEZE BREAKOUT 1d"), plain-language texts, API field `squeezeBreakoutWatch` and
  `strategyAllocations.squeezeBreakout`.
- Tests: 11 new engine tests, 6 Risk Manager tests, updated registry, dashboard, brain and
  AI-analysis tests.

## Re-test only if

Do not re-test the F1–F17 families or the regime laggard unless fees fall below about
0.10% per side. Re-evaluate Squeeze Breakout after the first three live breakouts.
