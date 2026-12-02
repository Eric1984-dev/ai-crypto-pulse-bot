# Strategy search — limited public-data sanity screen

**Date:** 2026-12-02  
**Status:** Preliminary research only. This is not the requested Pi-snapshot walk-forward study and is not authorization to change or deploy the paper strategy.

## Executive summary

- The Pi tunnel answered on port 5433, but a read-only PostgreSQL connection was rejected with SQLSTATE `28P01` (authentication failure). No Pi query or write was made. The run therefore used only public Bitvavo data, not the Pi watched-market list or a Pi candle snapshot.
- A fixed-parameter screen of 39 current, relatively liquid EUR markets tested Donchian 20/10, EMA 12/26, and cross-sectional 3d/7d/14d momentum. It charged 0.70% round-trip costs, plus +0.1% and +0.2% full-spread stress cases.
- No candidate was profitable in both validation and the nominal held-out test segment. Donchian and cross-sectional momentum lost in validation and test. EMA 12/26 was positive on the test segment, but only across three trades (0.17/day), after losing in both training and validation.
- Cross-sectional momentum achieved 1.61 trades/day in test, but lost €162.96 at base costs (net expectancy -2.89%, PF 0.326). More activity did not imply edge.
- This screen is too narrow and has current-turnover universe-selection bias. It does not justify replacing V2.1, resetting a portfolio, or deploying any candidate.

## Data source, reproducibility, and limitations

The runner fetched public Bitvavo tickers and 4h/1d candles. It excluded listed stablecoin bases, required current `volumeQuote` of at least €100,000, considered the 40 highest-turnover pairs, and retained 39 with at least 100 valid 4h and 55 valid 1d candles. The selection logic is in [public-strategy-sanity.mjs](../../research-engine/scripts/public-strategy-sanity.mjs#L111) and the minimum-candle checks are in [the normalization function](../../research-engine/scripts/public-strategy-sanity.mjs#L141).

The request was captured at **2026-12-02 11:50:24 UTC**. The snapshot contains 40 raw markets; one did not meet the minimum history requirement. Candle rows are validated, incomplete bars are excluded, and bars are sorted before analysis ([closed-candle checks](../../research-engine/scripts/public-strategy-sanity.mjs#L170)). The reproducible input is outside Git:

```text
C:\Users\erics\AppData\Local\CryptoPulseResearch\public-strategy-sanity\snapshot-fa0db6938da3e9245b8be22e79643424be749fed70813bba70015060de315471.json
Snapshot SHA-256 (canonical snapshot JSON): fa0db6938da3e9245b8be22e79643424be749fed70813bba70015060de315471
Result JSON: C:\Users\erics\AppData\Local\CryptoPulseResearch\public-strategy-sanity\sanity-2026-12-02T11-50-27-113Z.json
```

Reproduce the exact input run from the repository root:

```powershell
node research-engine\scripts\public-strategy-sanity.mjs --snapshot="C:\Users\erics\AppData\Local\CryptoPulseResearch\public-strategy-sanity\snapshot-fa0db6938da3e9245b8be22e79643424be749fed70813bba70015060de315471.json"
```

The runner saves a snapshot and result under `%LOCALAPPDATA%\CryptoPulseResearch\public-strategy-sanity\`. A replay against the saved snapshot and `node --check` both completed successfully.

### Important selection and evidence limits

- The basket was selected using **current** 24-hour turnover, then tested historically. This creates survivorship/selection bias and means the nominal test segment is not a clean, point-in-time out-of-sample test.
- This is not the 101-market Pi watched-market universe. The current EUR market list, historical membership, historical liquidity, and historical spread are unavailable because Pi authentication failed.
- Current-turnover filtering is not a historical liquidity filter. No reliable spread proxy was available; the +0.1%/+0.2% cases are stress assumptions, not measured spreads.
- Only three of the originally discussed alternatives were screened. The V2.1 baseline, BTC/ETH cash regime, 4h/1h pullback, 15m mean-reversion and breakout, filter-on/off comparison, and the current-exit baseline were not run.
- No per-market/per-time-block attribution, bootstrap confidence interval, signal-blocking funnel, or intraday stop-cadence comparison is included. This screen therefore cannot answer those portions of the full research request.
- It uses a simplified 4h simulator, a 5% modeled loss stop and a 3×ATR(14) 4h trail, not the live Pi exit implementation. Stop fills are simulated, and do not establish achievable execution prices or order-book capacity.
- The result is a short, regime-dependent sample. These metrics are descriptive and have no statistical significance claim.

An earlier, narrower 14-market interim run reported cross-sectional test P&L of about +€11 on six trades. It did not persist its candle snapshot and is not reproducible; it is **not** included as a result. The expanded 39-market screen instead loses €162.96 on 29 cross-sectional test trades. This sensitivity to universe selection is another reason not to select a strategy from this exercise.

## Method

The 39 markets with sufficient history were evaluated over a union of their 4h timestamps, split chronologically 60%/20%/20%. The resulting segments were:

| Segment | UTC window | Length |
|---|---|---:|
| Train | 2026-09-02 00:00 – 2026-10-27 08:00 | about 55 days |
| Validation | 2026-10-27 08:00 – 2026-11-14 08:00 | 18 days |
| Nominal test | 2026-11-14 08:00 – 2026-12-02 08:00 | 18 days |

Signal parameters were fixed; the script does not use validation/test results to tune them. A simulated entry signal is formed from a closed 4h candle and filled at the next 4h open. Each segment starts independently with €2,000, at most nine positions, and at most 10% of equity per position. Positions are closed at the segment boundary, so drawdown is within-segment rather than one continuous portfolio history. Implementation: [simulation and split loop](../../research-engine/scripts/public-strategy-sanity.mjs#L25), [portfolio simulation](../../research-engine/scripts/public-strategy-sanity.mjs#L200).

Costs are 0.25% fee and 0.10% adverse slippage per side: **0.70% round-trip** at base. Spread stress adds the full assumed spread width, half on each side, for **0.80%** and **0.90%** round-trip scenarios. The simulator applies a 5% modeled net-loss stop and a 3×ATR(14) trailing stop on closed 4h candles ([cost and risk constants](../../research-engine/scripts/public-strategy-sanity.mjs#L9)).

### Candidates

1. **Donchian 20/10:** 20-bar 4h channel breakout, 10-bar channel exit, and a rising/positive daily EMA50 regime.
2. **EMA 12/26:** 4h EMA cross with 20-bar volume confirmation and the same daily EMA50 regime.
3. **Cross-sectional 3d/7d/14d momentum:** daily average of the three trailing returns; enter the top three positive-ranked markets and exit when outside the top five.

The strategy definitions are in [signal generation](../../research-engine/scripts/public-strategy-sanity.mjs#L319).

## Results at base costs

Net expectancy is the mean fee/slippage-inclusive return per closed trade; gross columns exclude modeled trading costs. P&L and maximum drawdown are calculated from the independent €2,000 segment portfolio.

| Strategy | Segment | Trades | Trades/day | Avg gross % | Avg gross winner % | Net P&L | Net expectancy % | PF | Win rate | Max DD |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Donchian 20/10 | Train | 94 | 1.70 | -0.85 | 16.42 | -€283.99 | -1.540 | 0.596 | 13.83% | 20.76% |
| Donchian 20/10 | Validation | 12 | 0.67 | -1.47 | 9.34 | -€51.86 | -2.156 | 0.392 | 16.67% | 3.74% |
| Donchian 20/10 | Test | 6 | 0.33 | -2.01 | 8.26 | -€32.75 | -2.698 | 0.478 | 16.67% | 5.90% |
| EMA 12/26 | Train | 48 | 0.87 | -2.97 | 2.03 | -€325.84 | -3.644 | 0.030 | 6.25% | 16.29% |
| EMA 12/26 | Validation | 12 | 0.67 | -4.17 | — | -€113.57 | -4.843 | 0.000 | 0.00% | 5.88% |
| EMA 12/26 | Test | 3 | 0.17 | 2.35 | 15.84 | +€9.32 | +1.635 | 1.448 | 33.33% | 3.60% |
| Cross-sectional momentum | Train | 87 | 1.57 | 4.65 | 35.97 | +€669.81 | +3.919 | 1.796 | 16.09% | 11.79% |
| Cross-sectional momentum | Validation | 31 | 1.72 | -0.70 | 7.07 | -€87.47 | -1.395 | 0.560 | 25.81% | 7.31% |
| Cross-sectional momentum | Test | 29 | 1.61 | -2.21 | 9.05 | -€162.96 | -2.892 | 0.326 | 17.24% | 9.51% |

Cross-sectional momentum is the only candidate with roughly the requested 1–5 trades/day in the test window, but its net result is materially negative. Its strong training result did not carry into validation or test. EMA's positive test outcome is only three trades and follows losses in both earlier segments; it is not evidence of a stable edge.

## Test-segment spread stress

| Strategy | Assumed round-trip cost | Trades/day | Net P&L | Net expectancy % | PF | Win rate | Max DD |
|---|---:|---:|---:|---:|---:|---:|---:|
| Donchian 20/10 | 0.70% | 0.33 | -€32.75 | -2.698 | 0.478 | 16.67% | 5.90% |
| Donchian 20/10 | 0.80% | 0.33 | -€33.34 | -2.748 | 0.472 | 16.67% | 5.92% |
| Donchian 20/10 | 0.90% | 0.33 | -€43.34 | -3.594 | 0.405 | 16.67% | 6.13% |
| EMA 12/26 | 0.70% | 0.17 | +€9.32 | +1.635 | 1.448 | 33.33% | 3.60% |
| EMA 12/26 | 0.80% | 0.17 | +€8.90 | +1.565 | 1.423 | 33.33% | 3.61% |
| EMA 12/26 | 0.90% | 0.17 | +€8.47 | +1.496 | 1.399 | 33.33% | 3.63% |
| Cross-sectional momentum | 0.70% | 1.61 | -€162.96 | -2.892 | 0.326 | 17.24% | 9.51% |
| Cross-sectional momentum | 0.80% | 1.61 | -€165.70 | -2.943 | 0.320 | 17.24% | 9.62% |
| Cross-sectional momentum | 0.90% | 1.61 | -€168.45 | -2.994 | 0.313 | 17.24% | 9.74% |

The average gross winning trade can exceed the round-trip cost while the strategy still loses: the loss frequency and average losing trade dominate. In test, cross-sectional momentum's average gross return across all trades was -2.21%; Donchian's was -2.01%.

## Conclusion and next steps

**No candidate survives this screen as a deployable strategy.** EMA is the nominal test-period winner, but three test trades and a strongly negative validation segment make it an inconclusive observation. Cross-sectional momentum meets the frequency objective but fails profitability in both out-of-sample segments. Donchian is negative throughout and below the trade-frequency target in validation/test.

1. Do not change V2.1, reset its portfolio, or deploy a replacement based on these results.
2. Restore local read-only database authentication without sending credentials in chat, or provide a verified candle snapshot/export. Confirm database identity before any query.
3. Rerun the originally requested point-in-time study on the Pi watched-market universe: V2.1 with/without the training-only universe filter; all specified candidate strategies and exit variants; current-exit baseline; per-market/time-block attribution; signal/rejection funnel; block bootstrap; and stop-cycle versus candle-low analysis.
4. Only if a candidate demonstrates positive validation and held-out net expectancy under the full cost model should it be considered for an isolated, version-labelled forward-paper portfolio. Production portfolio/reset/deployment decisions remain out of scope for this limited screen.

No Raspberry Pi code, production database, strategy, risk gate, scheduler, baseline portfolio, or deployment was changed.

## Implementation addendum

The analysis above is the limited public-data screen and remains unchanged;
its negative and inconclusive results were not upgraded into evidence of an
edge. A later user decision explicitly stopped further backtesting and
authorized a local forward-paper experiment with three versioned strategies
sharing one portfolio. That experiment is implemented locally and described in
[the implementation report](new_strategy_2026-12-02.md). The first report's
conclusion remains valid for the screen: **no candidate was demonstrated
profitable out of sample**.

The Pi database/runtime have not been accessed for this implementation.
Therefore there are no production trades, forward results, or reset/migration
verification to report. Do not interpret implementation tests as trading
performance results.

### Operator-reported rollout update — 2026-12-02

This implementation status was superseded later the same day. The user
subsequently reported a verified pre-reset backup, a committed paper reset to
€2,000, successful Phase 8.18 migration, v3 code pulled to the Pi, and systemd
runtime start. A one-shot analysis stored 303 decisions, including four XSMOM
BUY signals. The 1d ingestion pass was partial (99/101 markets refreshed;
14,685 candles persisted; IQ-EUR and IKA-EUR lacked market data, and IKA-EUR
returned HTTP 400).

No completed post-start cycle, executed v3 trade, or forward-performance
result is shown in the shared output. These rollout observations do not alter
the public-data screen's negative/inconclusive findings or demonstrate an
edge. Production state has not been independently queried by this workspace.
