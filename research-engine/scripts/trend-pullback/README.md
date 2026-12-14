# Trend Pullback replay

`replay.mjs` replays the real paper engine (`analyzePaperStrategies`, Trend Pullback only)
over 15-minute history. It builds 1-hour and daily candles from them, runs one engine
cycle five minutes after every hourly close, and applies the Risk Manager limits that
matter for this strategy:

- 10% notional per position;
- the €1,100 shared budget;
- the 1-hour cooldown and the 24-hour loss cooldown;
- 4 positions;
- the 6% hard stop on 15-minute lows.

Fees (0.25%) and slippage (0.10%) are charged on both sides.

```bash
DATA_DIR=<folder with MARKET_15m.json files> BOOK=<_book.json> \
  FROM=2025-12-14T00:00:00Z TO=2026-12-14T00:00:00Z \
  node replay.mjs
```

Optional environment variables:

- `RULES='{"maxRsi":38}'` replays a temporary copy of the engine with other
  `TREND_PULLBACK_RULES`;
- `TRADES_OUT=<file>` writes the trade list as JSON;
- `TMP_DIR=<folder>` sets where the temporary engine copy is written;
- `DEBUG_SYMS=HBAR-EUR,ADA-EUR` prints the engine's decision for those markets every hour.

Fetch the data with `../deep-dip/fetch-data.mjs`. The results are in
`docs/reports/TREND_PULLBACK_STRATEGY_RESEARCH_2026-12-14.md`.
