# PostgreSQL Write Failure Diagnostics — 2026-12-04

## Finding

After the Phase 8.22 index was verified, operator-shared Pi logs showed repeated partial 1m candle-ingestion cycles. Failures appeared in `candle_gap_resolution`, `candle_gaps`, `candle_gap_retry`, and `market_data` writes. The 13:05 cycle reported three failed markets (SXT-EUR, PIXEL-EUR, and AUDIO-EUR), but analysis and paper trading completed; no positions were open and no trades ran.

Read-only production checks through the operator-opened SSH tunnel found:

- The PostgreSQL log settings were `log_min_error_statement=error`, `log_min_messages=warning`, and `log_destination=stderr`, with `logging_collector=off`. Searches of the PostgreSQL cluster log for the sampled failure minutes returned no matching server-side errors.
- A later `pg_stat_activity` snapshot showed `max_connections=100`, six sessions, and no active session. The application-role sessions were idle in a separate snapshot. These observations do not rule out a short-lived condition during the earlier failures.
- Market-data rows for the affected symbols were refreshed in the following 13:10 cycle. This supports recovery, not a confirmed root cause.
- Candle-gap records include unresolved `CANDLE_OMITTED` observations. Those describe missing candle data and are distinct from the transient write exceptions.

The exact cause remains unconfirmed. The failures were not recorded as PostgreSQL statement errors, and the runtime's previous diagnostics did not include enough phase timing to distinguish a pool-acquisition problem from a client-side query timeout. The configured Pi value of `PG_QUERY_TIMEOUT_MS` was not independently inspected. No timeout increase is justified by the available evidence.

## Diagnostic change

Failed write transactions now emit `postgres_write_transaction_failed` with:

- A fixed, validated repository operation label.
- The failing phase: `pool_acquire`, `begin`, `operation`, or `commit`.
- `poolAcquireMs`, `phaseDurationMs`, and `transactionElapsedMs` timings where applicable.
- Existing safe error `code`, `category`, and `causeCode` classification.

Rollback failures also include the operation label and rollback timing. The logs do not include SQL text, bind values, or raw database error messages. Successful transaction output, transaction semantics, query timeouts, retries, schemas, and trading behavior are unchanged. Timings are diagnostic measurements; an `operation` duration covers the repository callback and can include more than one statement.

This adds observability for a future recurrence; it does not retroactively identify or fix the sampled production failure.

## Validation and rollout

Focused tests: `node --test raspberry-pi/tests/market-ingestion-repository.test.mjs raspberry-pi/tests/ingestion-diagnostics.test.mjs raspberry-pi/tests/market-data-ingestion.test.mjs`.

The repository change does not deploy to the Pi; runtime rollout remains operator-managed. No production writes, migration, or timeout change were performed for this diagnostic update.
