# Crash Rebound research scripts

Offline research for `3.3.0-crash-rebound`. The scripts only use public Bitvavo market data: they need no credentials and no database access.

```bash
# 1. Download hourly candles for the 12 basket markets (Nov 2021 to now) into a data folder
node fetch-data.mjs /path/to/crash-rebound-data

# 2. Run the chosen configuration: episodes over history, plus the last-10-days trades
node backtest.mjs /path/to/crash-rebound-data

# 3. Optional: the full parameter grid (2,592 configurations)
node backtest.mjs /path/to/crash-rebound-data --grid
```

Expected output of step 2 with data up to 2026-12-14:

- history: net about €253.52, 35 trades, profit factor 2.43;
- last 10 days: about €74.48.

Results move slightly as new candles arrive.

The bot's own engine was also replayed hour by hour over the same 10 days. That replay gave +€66.69. See `docs/reports/CRASH_REBOUND_STRATEGY_RESEARCH_2026-12-14.md`.
