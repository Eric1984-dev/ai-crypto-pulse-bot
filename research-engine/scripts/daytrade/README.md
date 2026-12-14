# Daytrade research

Scripts used for the daytrade research of 2026-12-14. No candidate qualified. The
results are in `docs/reports/DAYTRADE_STRATEGY_RESEARCH_2026-12-14.md`.

The hourly research model comes from `../market-uptrend/` (`lib.mjs`, `cands.mjs`). The
data are the public Bitvavo 15-minute candles from `../deep-dip/fetch-data.mjs`: one
folder per year plus `_book.json` for the spreads.

| Script | What it does |
|---|---|
| `season.mjs` | Hour-of-day and weekday returns per year |
| `mine.mjs` | Net forward returns per market state (coin drop, BTC drop, hour) |
| `cands.mjs` | Candidates: `SWP` liquidity sweep, `VWS` VWAP stretch, `UDP` up-day pullback, `FLR` flush rebound, `FLT` flush rebound with a BTC turn, `LCD` large-cap dip (Flash Dip) |
| `run.mjs` | Grid over both years; prints `++` when a setting is positive in both |
| `detail.mjs` | Trade detail for `LCD`: concentration, overlap with Deep Dip, months |
| `mkengine.cjs` | Writes a copy of the real engine with a Flash Dip strategy added (`3.6.0-flash-dip`, research only) |
| `replay.mjs` | Real-engine replay of all active strategies together, with the Risk Manager order, budget, cooldowns and hard stops |

```bash
DATA_2025=<2025 folder> DATA_2026=<2026 folder> BOOK=<_book.json> node season.mjs
SPECS='[["LCD",{"drop":12,"lookback":6,"minTo":5000000,"target":3,"hard":12}]]' DATA_2025=... DATA_2026=... BOOK=... node run.mjs

FD_RULES='{"maxBtcDropPct":4}' node mkengine.cjs <out>/engine-fd.mjs   # FD_INTERVAL=1h for 1h candles
ENGINE=<out>/engine-fd.mjs DATA_DIR=<2025 folder> BOOK=<_book.json> \
  FROM=2024-12-20 TO=2025-12-14 LABEL=2025 node replay.mjs
```

With `ENGINE=../../../raspberry-pi/src/services/paper-strategy-engine.mjs`, `replay.mjs`
gives the baseline of the three active strategies.
