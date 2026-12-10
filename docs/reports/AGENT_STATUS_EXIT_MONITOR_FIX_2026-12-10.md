# Agent Status Exit-Monitor Fix

**Date:** 2026-12-10
**Scope:** Raspberry Pi paper-trading runtime; no production writes or service restart performed.

## Finding

Operator-shared Pi journal output recorded repeated
`PAPER_TRADING_EXIT_CANDLES_INVALID` failures at approximately 21:12, 21:13,
and 21:14 CET. The position-exit repository intentionally returns closed
1m, 1h, and 4h candles, but `groupExitCandles` accepted only 1m and 4h even
though it already had a destination group for 1h. As a result, exit-only
checks failed while grouping valid 1h candles and the runtime persisted Agent
Status `ERROR`.

The open position at the sampled production query was `PROM-EUR`,
`3.1.1-xsmom-daily`. The query returns 1h context for open positions
independently of strategy so the Inventory Scalper regime exit can use it.

The same journal excerpt contained one separate AI analysis failure:
`POSTGRES_QUERY_TIMEOUT` while reading batch 24 of 1d candles, after 8,335 ms.
This is independent of the exit-candle validation bug. No timeout or ingestion
configuration was changed; the query timeout's underlying cause has not been
established.

## Change

`groupExitCandles` now accepts 1h candles and routes them into its existing
`oneHour` group. A focused exit-only regression test uses an Inventory
Scalper position and a valid closed 1h candle, verifying that the pass
completes without an unsupported-interval error or an unintended exit.

## Validation

```powershell
Set-Location raspberry-pi
node --test --test-name-pattern="exit-only paper pass accepts 1h candles for Inventory Scalper regime checks" tests\paper-trading-service.test.mjs
```

Result: 1 test passed, 0 failed. `git diff --check` passed.

## Production boundary

An initial read-only PostgreSQL status inspection showed `ACTIVE`; a later
query confirmed persisted `ERROR` with
`Runtime cycle failed during paper-trading.` The latest analysis run had
completed over 156 markets, so the subsequent failure was in paper trading,
consistent with the same 1h candle being rejected by `groupExitCandles`.
The workspace fix has not been deployed to the Pi or verified against a
later paper/exit-monitor cycle. No production status row was manually changed,
and the runtime was not restarted. The independent 1d candle query timeout
remains open for separate investigation.
