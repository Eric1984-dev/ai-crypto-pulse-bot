# Market uptrend research

A fast research model used to screen "buy when the market trends up" ideas before
replaying the real engine. It builds hourly bars from 15-minute candles, computes the
indicators the engine uses (Wilder RSI14, daily EMA20, BTC-EUR 144-hour average,
24-hour turnover), and simulates a paper portfolio:

- 10% of portfolio value per position;
- the €1,100 shared regular budget and at most 7 positions;
- a 1-hour cooldown and a 24-hour loss cooldown;
- fills at the next hourly open, with 0.25% fee and 0.10% slippage on both sides;
- hard stops on hourly lows and trailing stops on hourly closes.

```bash
DATA_2025=<folder> DATA_2026=<folder> BOOK=<_book.json> node run.mjs
SPECS='[["TPX",{"minRise":8,"maxPos":5}]]' DATA_2025=... DATA_2026=... BOOK=... node run.mjs > out.txt
node rank.cjs out.txt min 20
```

`cands.mjs` holds the candidates: relative-strength leaders (`RS`), majors trend ride
(`MAJ`), Bitcoin regime flip (`FLIP`), volume breakouts (`BRK`), shallow and deep
oversold dips (`DIP`, `OS`), daily trend following (`DTF`) and generalised Trend
Pullback variants (`TPX`, `TPN`, `TPR`).

The model is a screen, not the verdict: the chosen settings were confirmed with
`../trend-pullback/replay.mjs`, which runs the real engine. Results are in
`docs/reports/MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md`.
