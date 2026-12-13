# Range / grid-style strategy research and dashboard fixes (2026-12-13)

Mode: PAPER ACTIVE. Research only for the strategy part; no strategy was added to the engine.

## 1. Dashboard fixes (implemented locally, not yet deployed)

| Symptom | Root cause | Fix |
|---|---|---|
| "Market trend: Not available yet" | The Pi route `GET /api/v1/dashboard-data` builds its response from an explicit field list in `raspberry-pi/src/api/data-routes.mjs`. The repository already returned `tradingRegime` and `latestRejectedTrade`, but the route dropped both, so the frontend always saw `null`. The database had the data (latest Donchian BTC decision has `regimeAvailable=true`, `regimeBullish=false`). | Route now passes `latestRejectedTrade` and `tradingRegime` through (`?? null`). Route test extended. |
| "Paused strategies: Mean Reversion 15m (new purchases switched off)" | Static glance row and a "Switched-off strategies" panel. | Both removed from `dashboard.html`; `DISABLED_STRATEGIES` removed from `js/plain-language.js`. Reason codes for historical Mean Reversion trades stay readable. |
| "Last runtime error" always visible | Rendered whenever `runtime.lastFailure` was set. | `renderRuntimeFailure` hides failures older than 12 hours (`occurredAt`); boundary tested (visible at exactly 12h, hidden after). `renderArchiveHealth` accepts an injectable `now`. |

Tests run: `tests/dashboard.test.js`, `tests/project-setup.test.js`, `tests/agent-brain.test.js` = 60/60 pass. `raspberry-pi/tests/data-api.test.mjs`: 19 pass, 2 fail; the same 2 failures exist on unmodified `9ac274a` (`exportCounts.recommendations`, `entryMakerFeeRate`).

## 2. Range / grid-style strategy: research result

Request: build a grid-like strategy next to the existing ones, replay it on PostgreSQL data, and iterate until profitable. **No configuration survived validation, so none was implemented.** Adding a strategy that loses money in every test only to compare later would add paper losses and (because new strategy versions and reason codes need migration-controlled CHECK values) production database changes, without evidence of an edge.

### Data
- Public Bitvavo candles (no credentials): 12 EUR markets, 15m and 1h, 2026-04-13 to 2026-12-13 (about 240 days; the PostgreSQL 5m table only holds about 11 days, too short to validate anything).
- Market context: the window is a strong bear market. BTC -33%, ETH -34%, SOL -30%, XRP -42% over the window; the last 40% of it fell 34-42%.
- Costs: AGENTS.md paper rules, 0.25% fee + 0.10% slippage per side (about 0.7% round trip). Entries at the next candle open, stop before target inside a candle (conservative), no lookahead.
- Split: first 60% of the time = train (144 days), last 40% = test (96 days). A configuration only counts if it is positive in both.

### Results
| Family | Combinations | Positive in train and test | Best train result | Same config in test |
|---|---|---|---|---|
| 15m range rebound (24h/48h range, 3-12% width, buy lower 15-35% of range on a green candle, target a fraction of range, stop under range low) | 1,296 | **0** | -€1.60/wk at €200/trade (PF 0.65) | PF 0.21 |
| Same, per-side cost reduced to 0.15% | 1,296 | **0** | +€0.35/wk (PF 1.03) | -€13.32/wk (PF 0.30) |
| Same, per-side cost 0.10% | 1,296 | **0** | not listed | not listed |
| 1h pullback in an uptrend (EMA50>EMA200, RSI < 30-50, green candle below EMA20, 2-5% target) | 162 | 2 (weak) | +€3.97/wk (PF 1.92) | +€0.21/wk (PF 1.03, essentially flat) |
| Multi-level grid, 1.5-3% steps, 4-6 levels, 14-day windows, 8 markets | 261 windows per setting | n/a | average -1.2% to -1.4% of grid capital per 14 days; 40-48% of windows positive | n/a |

### Reading
- Costs are not the only problem. Even at 0.15% per side, the 15m rebound has no edge that holds out of sample.
- A long-only grid loses when the range breaks to the downside, and this window is mostly that. The operator's real grid bot earned in a sideways-to-rising ETH market (August-October); the paper bot cannot simulate that regime from this data.
- The 1h pullback family is the only one that was positive in both halves, but the test result is flat (PF 1.03, 39 trades) and one of 162 neighbours; that is consistent with chance and should not be deployed.

### Limitations
Single bear-heavy 8-month window; 11 EUR markets; simulated fills at candle prices (no order book, no partial fills, no limit-order queue); no spread data for the 15m/1h history; research scripts live in a temporary scratch directory and were not committed, so the runs are described but not packaged for reproduction.

### Recommendation
1. Do not add a grid or range strategy now. Re-test when the history contains a sideways period, or once a month of 5m data per liquid market exists.
2. If a grid-style strategy is wanted, the first prerequisite is an explicit decision on how limit-order (maker) fills and fees are simulated; the current paper engine models market-order costs only.
3. Optional follow-up: package the research scripts under `scripts/` with a fixed data snapshot so the results become reproducible (AGENTS.md section 24).
