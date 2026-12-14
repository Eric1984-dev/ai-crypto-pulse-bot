# Deep Dip research scripts

Offline research for `3.4.0-deep-dip`. The scripts use only public Bitvavo market data. They need no credentials and no database access.

`replay.mjs` imports the bot's own `analyzePaperStrategies` from `raspberry-pi/src/services/paper-strategy-engine.mjs`. It runs one engine cycle five minutes after every 15-minute close and simulates the paper-trading service rules that matter for this strategy:

- 10% position size and a €1,100 shared budget;
- at most 4 Deep Dip positions;
- 0.25% fee and 0.10% slippage per side;
- a 60-minute cooldown, and a 24-hour cooldown after a loss;
- a 15% net-loss hard stop.

```bash
# 1. Download 15-minute candles for every EUR market plus the order book (about 400 days)
node fetch-data.mjs /path/to/deep-dip-2026 2026-12-14T00:00:00Z
node fetch-data.mjs /path/to/deep-dip-2025 2025-12-20T00:00:00Z

# 2. Replay the real engine over each year
DATA_DIR=/path/to/deep-dip-2026 FROM=2025-12-14T00:00:00Z TO=2026-12-14T00:00:00Z node replay.mjs
DATA_DIR=/path/to/deep-dip-2025 BOOK=/path/to/deep-dip-2026/_book.json \
  FROM=2024-12-20T00:00:00Z TO=2025-12-17T00:00:00Z node replay.mjs

# 3. Optional: replay a copy of the engine with other Deep Dip rules
RULES='{"dropTriggerPct":16}' DATA_DIR=... FROM=... TO=... node replay.mjs
```

Both replays used the 2026-12-14 order book for spreads. Expected results with that data:

| Window | Trades | Net | Profit factor | Max drawdown |
| --- | --- | --- | --- | --- |
| 2025-12-14 → 2026-12-14 | 13 | +€123.53 | 8.80 | 1.7% |
| Last 30 days of that window | | +€97.40 | | |
| 2024-12-20 → 2025-12-17 | 27 | +€146.24 | 2.04 | 4.1% |

The replay needs 50 days of history before a market becomes eligible, so the first weeks of each window trade less.

See `docs/reports/DEEP_DIP_STRATEGY_RESEARCH_2026-12-15.md`.
