# Trend sleeve research (2026-12-26)

Daily candles of all Bitvavo EUR markets (`download-daily.mjs`, archive `_research-data/bitvavo-candles/daily-all-eur`).
`trend.mjs` is the engine (signal on the daily close, trade at the next open, 0.35% per side).
Run from a working folder: `trend-run.mjs` (variants), `extra.mjs` (calendar, weekly momentum), `robust.mjs`
(neighbours), `rob2.mjs` (lagged placebo, other coins, other decision hour), `comb.mjs` (next to the Trend
Pullback and Deep Dip replays; needs `tp-y1.json`, `dd-y1.json`, ... written with `TRADES_OUT`).
Results: `docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md`, section "Trend sleeve".
