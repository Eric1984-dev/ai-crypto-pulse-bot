# BTC and ETH only: replay and event studies (2026-12-31)

Research for the question why BTC-EUR and ETH-EUR are never bought and whether a strategy is missing. Report: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md, section "BTC and ETH: why no trades, and is a strategy missing (2026-12-31)".

- `fetch.mjs`: downloads the newest 1h and 15m candles from the public Bitvavo API into `data/` (one request at a time). Run it first; run the other scripts from this folder.
- `replay.mjs`: 17 entry families x 18 fixed or trailing exits on 1h candles 2021-11 to now (archive `s628-long-12majors-1h-2021-11_to_2026-12` + the fetched tail). Costs 0.25% fee + 0.10% slippage per side, stop before target inside one candle.
- `replay2.mjs`: wide exits (target 5-12%, stop 4-8%, hold up to 240 h), cost sensitivity (0.7% down to 0.2% round trip).
- `replay3.mjs`: walk-forward: best configuration chosen on entries before 2025-01-01, judged on 2025-2026; buy and hold per year.
- `week.mjs`: swings of the last 7 days (hindsight upper bound) and the blocked BTC signals of 2026-12-28.
- `now.mjs`: distance from recent lows and highs, and forward returns after a 4-day rise.
- `replay4h.mjs`, `replay4h-check.mjs`: the same on 4h candles (built from the 1h data), plus per-coin, per-year, neighbour and trend-only control checks for the two surviving families.
- `replay15m.mjs`: the 15m version (archive 2024-11 to now).
- `replay1d.mjs`: the same on daily candles 2019-2026 (archive daily-all-eur).
