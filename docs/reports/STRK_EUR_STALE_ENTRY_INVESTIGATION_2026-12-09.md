# STRK-EUR Stale Entry Investigation

## Status

Production investigation used read-only PostgreSQL queries through the
operator-opened tunnel. No production rows or schema objects were changed.
The operator confirms the local safeguard code is on the Pi. Later production
decisions recorded `WAIT / STALE_MARKET_DATA`, consistent with the
signal-generation freshness gate. The production/local fingerprint difference
does not contradict deployment, but does not establish byte-for-byte build
identity. The repeated stale decisions also show that snapshots are already
several minutes old by analysis time; refresh them after candle ingestion
rather than relaxing the one-minute limit. This does not independently verify
the execution-time check.

## Incident evidence

On 2026-12-09, `AI_Crypto_Bot_Trades` recorded:

- BUY at 14:08:44.134 CET, strategy `3.1.0-meanrev-15m`, execution price
  €0.038721683.
- The BUY's decision and execution audit both reference a market snapshot
  captured at 14:00:00.480 CET, 8 minutes 43.654 seconds before execution.
- The 14:08 1m candle closed at €0.038081, already about 1.7% below the
  snapshot-based entry price.
- Automatic `MEANREV_STOP_LOSS_EXIT` at 14:09:04.128 CET, only 20 seconds
  after entry, using a fresh 14:09:00.301 market snapshot at €0.038081.
- Realized paper P&L: -€9.668464557054.

The saved exit assessment identifies a mark-price trigger and the expected
mean-reversion stop. The stop was not bypassed: the position was opened using
a quote that was almost nine minutes old, and by the time the fresh exit mark
arrived, price had already moved well past the 0.6% stop. The configured
15-minute market-data freshness check was too permissive for that strategy's
tight stop.

## Local safeguard

Mean-reversion market data is now limited to one minute old:

- Signal generation returns `WAIT` with `STALE_MARKET_DATA` for an older
  snapshot, avoiding a stale price/spread/liquidity-based BUY decision.
- Paper execution repeats the one-minute check immediately before a BUY,
  protecting against snapshots that become stale after analysis.
- Regular strategies retain the existing 15-minute market-data limit.
- No migration or new service/API route is required.

This prevents stale-snapshot entries; it cannot prevent a genuine rapid price
move, guarantee a stop fill, or guarantee a maximum realized loss. The
historical paper trade is unchanged; production must remain operator-managed.

## Validation

The focused command
`node --test .\raspberry-pi\tests\paper-strategy-engine.test.mjs .\raspberry-pi\tests\paper-trading-service.test.mjs`
passed **61 tests, 0 failed**. `git diff --check` passed.

The full test suite was not run. No deployment, Pi restart, or
post-deployment verification is claimed.
