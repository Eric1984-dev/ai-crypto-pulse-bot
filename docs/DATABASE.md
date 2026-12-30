# Database Design

> **Current runtime:** Supabase is no longer used by this project. The complete backend runs on the Raspberry Pi, and its existing PostgreSQL database is the operational source of truth. SQL files under `PostgreSQL/migrations/` are retained only as historical schema provenance and local PGlite test fixtures; they are not applied to production or used to connect to a Supabase project.

## Where the data lives (since 2026-12-25)

The production cluster `17/main` stores its data on an SSD: `data_directory = /mnt/cryptopulse-ssd/postgresql/17/main` (ext4, owner `postgres`, mode 700). The SD card no longer holds the live database; the old directory `/var/lib/postgresql/17/main.sd-old-2026-12-25` is a stale copy and is deleted only with the operator's approval. No schema change was involved, so there is no migration. Backups: `pg_dump -Fc` files in `/mnt/cryptopulse-ssd/backups` (first one: `ai_crypto_bot_store-2026-12-25-1928.dump`, 149 MB). See [POSTGRES_SSD_MIGRATION.md](POSTGRES_SSD_MIGRATION.md).

## Operator-managed PostgreSQL access

For development diagnostics, the operator can open a local SSH tunnel to the Raspberry Pi:

```bash
ssh -N -L 5433:localhost:5432 eric@192.168.0.50
```

While that tunnel is open, connect to the existing PostgreSQL database at `localhost:5433` using the configured PostgreSQL client and the existing local database name and credentials. The SSH tunnel forwards the connection; it does not supply database credentials. The operator starts and stops the tunnel. The assistant must not manage the tunnel, and should ask the operator to open it if database access is unavailable.

For operator-run schema migrations, the preferred workflow is Windows
PowerShell invoking SSH to `eric@192.168.0.50`; run the checked-in migration
from the Pi checkout with `sudo -u postgres psql --file=...`. This avoids
Windows-side PostgreSQL credentials and copying migration files when the
operator has already pulled the repository on the Pi. See the
[Pi migration runbook](../raspberry-pi/docs/database-migrations-on-pi.md) for
the stop, backup, apply, verify, and start sequence.

Use read-only SQL by default for diagnostics. Production data writes and schema changes require explicit user authorization and must follow the [Raspberry Pi migration procedure](../raspberry-pi/docs/database-migrations-on-pi.md). Never place database credentials in source files or logs.

## Historical Phase 03 schema and Phase 08 runtime usage

The historical Phase 03 description adds the application schema through versioned migrations. Later historical phases use the existing portfolio, position, trade, snapshot, decision, market-data, and status tables. The current Pi backend uses its PostgreSQL database directly; browser writes remain prohibited.

The archived migrations describe a former Supabase deployment, including its managed `auth.users` integration. They deliberately do not use `IF NOT EXISTS`; a conflicting object stopped that historical migration for review instead of hiding a schema mismatch.

### Phase 8.22 Analytics summary index

The Analytics decision summary reads `symbol`, `decision`, `confidence`, `strategy_name`, and `strategy_version` for decisions in the selected time window. The additive [Phase 8.22 migration](../raspberry-pi/migrations/phase-8.22-analytics-decision-summary-index.sql) creates a covering index on `created_at` with those columns included, allowing PostgreSQL to avoid reading the wider decision heap where visibility permits. The decision-group calculation also uses a single `GROUPING SETS` aggregation instead of repeatedly scanning a materialized result. The migration is local and has not been applied to production; follow the [Pi migration runbook](../raspberry-pi/docs/database-migrations-on-pi.md). No table data or privileges change.

### Phase 8.23 Candle autovacuum thresholds

The [Phase 8.23 migration](../raspberry-pi/migrations/phase-8.23-candle-autovacuum-tuning.sql) sets table-specific regular and insert-triggered vacuum thresholds on `public."AI_Crypto_Bot_Candles"` to `1000 + 0.05 × table rows`. A read-only statistics snapshot reported 59,751 estimated dead tuples and 594,222 estimated live tuples, while the global regular-vacuum trigger was approximately 118,894 dead tuples. The table-specific trigger was approximately 30,711 at that snapshot, making the table eligible sooner. In operator-shared Pi output at 2026-12-06 20:51 +01, all four options were present, `n_dead_tup` was 8,818, and `last_autovacuum` was 20:47:24 +01 (`autovacuum_count=1`). This confirms the reported migration settings and a recorded autovacuum run; it does not prove that autovacuum alone caused or will prevent intermittent query timeouts. PostgreSQL schedules autovacuum asynchronously. The migration changes no row data, table columns, indexes, or grants; see the [migration runbook](../raspberry-pi/docs/database-migrations-on-pi.md).

### Retired strategy objects (2026-12-14)

The retired strategy code was removed on 2026-12-14 without a schema change. These objects stay in place but receive no new data:

- `AI_Crypto_Bot_Strategy_Rebalance_State` (Phase 8.26): no longer read or written. The contract validation still accepts it, with or without grants.
- The scalper columns on `AI_Crypto_Bot_Positions` (Phase 8.27): new positions leave them NULL.
- The retired exit reasons (`ATR_TRAILING_EXIT`, `PARTIAL_PROFIT_TAKE`, `MEANREV_*`, `INVENTORY_*`) in the trade and audit CHECK constraints: the runtime now writes only `AI_DECISION` and `MAX_POSITION_LOSS_EXIT` on trades. Historical rows keep their reasons.
- The retired versions in `AI_Crypto_Bot_Strategy_Forward_Metrics`: after the paper reset they have 0 closed trades (read-only check on 2026-12-14).

Dropping any of these needs a new migration and explicit authorization. The historical dashboard and export reads still use them.

### Phase 8.24 Mean-reversion exit reasons

The additive [Phase 8.24 migration](../raspberry-pi/migrations/phase-8.24-meanrev-exit-reasons.sql) extends the `AI_Crypto_Bot_Trades_execution_reason_valid` CHECK constraint with `MEANREV_STOP_LOSS_EXIT` and `MEANREV_TRAILING_TP_EXIT`. It changes no rows, columns, indexes, or grants. The operator reports it was applied on the Pi; shared `psql` output confirms both reasons are present in the constraint. Runtime service state is not independently verified. See the operator-managed [Pi migration runbook](../raspberry-pi/docs/database-migrations-on-pi.md).

### Phase 8.25 XSMOM forward metrics

The additive [Phase 8.25 migration](../raspberry-pi/migrations/phase-8.25-xsmom-overextension-metrics.sql) updates `AI_Crypto_Bot_Strategy_Forward_Metrics` to include `3.1.1-xsmom-daily` while retaining all existing versions. It changes no rows, tables, grants, or indexes. The operator reports it was applied after Phase 8.24; shared `psql` output returned exactly one row for `3.1.1-xsmom-daily`. The Pi runtime's active state and prospective results are not independently verified.

### Phase 8.26 persistent XSMOM rebalance clock

The additive [Phase 8.26 migration](../raspberry-pi/migrations/phase-8.26-xsmom-rebalance-clock.sql) creates `AI_Crypto_Bot_Strategy_Rebalance_State`, conditionally backfills only a fully completed `3.1.1-xsmom-daily` run with a complete linked decision set where every eligible decision explicitly records `rebalanceDue=true`, and grants the AI runtime role only SELECT/INSERT/UPDATE on that table. It never uses trade timestamps as backfill evidence. Without qualifying evidence the table stays empty; the persistent runtime treats missing state as due on its first successful analysis. The runtime default remains `XSMOM_REBALANCE_CLOCK_MODE=legacy`; persistent mode requires this migration and explicit operator configuration. A SELL does not update the clock. Only a complete, successful rebalance decision set advances it in the same transaction that marks its analysis run complete. The changed clock can increase rebalance/trading frequency; its return impact is unknown and no profitability improvement is claimed. See the [operator migration and activation procedure](../raspberry-pi/docs/database-migrations-on-pi.md#phase-826-persistent-xsmom-rebalance-clock).

### Phase 8.27 Inventory Scalper metadata and attribution

The additive [Phase 8.27 migration](../raspberry-pi/migrations/phase-8.27-inventory-scalper-metadata.sql)
adds nullable scalper-only target price, stop price, expiry timestamp, and
target-net-profit fields to `AI_Crypto_Bot_Positions`, with a constraint that
requires valid metadata for `3.2.0-inventory-scalper` and forbids those fields
on other strategy versions. A trigger makes the originating version, entry
price, target, stop, expiry, and target percentage immutable after creation.
The migration adds/backfills non-null `strategy_version` on
`AI_Crypto_Bot_Paper_Execution_Audit`, extends the audit and trade reason
constraints, and registers the version in the existing
`AI_Crypto_Bot_Strategy_Forward_Metrics` view. It creates no tables and does
not reset paper data.

Operator-shared output on 2026-12-10 confirms Phase 8.27 schema checks and
subsequent Phase 8.28 recovery on the Pi. The corrective
[Phase 8.28 migration](../raspberry-pi/migrations/phase-8.28-inventory-scalper-audit-select.sql)
grants SELECT on only the new audit `strategy_version` column to the
configured `PAPER_DATABASE_USER`. It changes no table data or schema and does
not grant table-wide SELECT. After the fix, the runtime started, the local
unauthenticated session endpoint returned `401`, and the operator reports
that dashboard access is restored. See the
[Pi migration runbook](../raspberry-pi/docs/database-migrations-on-pi.md).

Phase 8.27 is transactional and expects the existing audit/reason constraints
and strategy-forward-metrics view; stop on any unexpected schema collision
and inspect rather than retrying with `IF NOT EXISTS`.

### Phase 8.29 hourly Analytics decision summary

The additive [Phase 8.29 migration](../raspberry-pi/migrations/phase-8.29-hourly-decision-summary.sql)
creates `AI_Crypto_Bot_Decision_Summary_Hours`, backfills existing decision
history, and maintains hourly aggregates for inserts, updates, and deletes.
The dashboard database role receives SELECT on the new table. Analytics uses
complete interior hours from the summary and reads the raw decision table only
for the selected period's first and last partial hours; the Analytics source
count follows the same boundaries. This retains exact inclusive period
semantics and leaves the original decision ledger unchanged. The transaction
locks the decisions table against writes during the backfill; stop the runtime
and apply it during a maintenance window. The migration and runtime change are
reported applied on the Pi on 2026-12-11. A read-only verification confirmed
222 hourly `total` rows summing to 1,021,158 decisions, matching the source
decision count; the dashboard role has SELECT, and all three insert/update/
delete maintenance triggers are enabled. These catalog/count checks confirm
the installed schema and backfill consistency, not analytics latency or
runtime health. Do not reapply the migration. See the operator [Pi migration
runbook](../raspberry-pi/docs/database-migrations-on-pi.md).

### Phase 8.30 AI candle read index

The additive [Phase 8.30 migration](../raspberry-pi/migrations/phase-8.30-covering-candle-read-index.sql)
adds a covering index on `(symbol, interval, timestamp DESC)` with OHLCV
columns included. It targets the bounded latest-candle reads used by AI
analysis, preserving the existing 150-candle input and all strategy
calculations. The larger index consumes disk and adds candle-write overhead; index-only
reads also depend on PostgreSQL visibility-map state. The migration is
reported applied on the Pi on 2026-12-11; a read-only catalog query confirmed
the index definition and an observed size of 88 MB. This is not a measured
latency improvement. Monitor candle-query duration, write performance, and
free disk; see the operator [Pi migration
runbook](../raspberry-pi/docs/database-migrations-on-pi.md).

## Naming

All application tables, functions, triggers, policies, and explicitly named indexes use the required `AI_Crypto_Bot_` prefix. Table and object identifiers preserve the required mixed-case spelling and therefore must be double-quoted in PostgreSQL SQL and PostgREST table names. Unquoted PostgreSQL identifiers fold to lowercase.

The historical objects live in the `public` schema. The `auth.users` references describe the former Supabase authentication integration and are not used by the current Pi backend.

## Tables

| Table | Ownership and purpose |
|---|---|
| `AI_Crypto_Bot_Profiles` | User-owned profile; `id` is the Supabase Auth user ID. |
| `AI_Crypto_Bot_Portfolios` | User-owned paper portfolio and balances. |
| `AI_Crypto_Bot_Positions` | User-owned positions, scoped through their portfolio. |
| `AI_Crypto_Bot_Trades` | User-owned paper trade history, scoped through its portfolio. |
| `AI_Crypto_Bot_Paper_Execution_Audit` | Per-evaluation outcomes for directional paper BUY/SELL decisions, including analysis-run and market-snapshot context, reason codes, and optional trade linkage. |
| `AI_Crypto_Bot_AI_Decisions` | Server-managed decision history; authenticated users may read it. |
| `AI_Crypto_Bot_Analysis_Runs` | Lifecycle, strategy-source SHA-256, strategy versions, and watched-market universe for each analysis run. |
| `AI_Crypto_Bot_Analysis_Run_Decisions` | Links each run to its decisions without changing deterministic decision IDs or deduplication. |
| `AI_Crypto_Bot_Status` | Server-managed singleton containing the current agent status. |
| `AI_Crypto_Bot_Watched_Markets` | Global market universe; authenticated users may read it. |
| `AI_Crypto_Bot_Market_Data` | Latest market-data snapshot per watched symbol, including bid/ask when supplied. |
| `AI_Crypto_Bot_Candles` | Historical OHLCV data for the supported intervals. |
| `AI_Crypto_Bot_Candle_Gaps` | Explicit, retryable missing-candle ranges with observation condition and optional known cause. |
| `AI_Crypto_Bot_Paper_Exit_Evaluations` | Per-position exit outcomes, assessment payload, market snapshot, and optional executed-trade link. |
| `AI_Crypto_Bot_Strategies` | Server-managed, versioned strategy catalog. |
| `AI_Crypto_Bot_Strategy_Changes` | Append-only history of strategy changes. |
| `AI_Crypto_Bot_Strategy_Performance` | Historical strategy metrics and ranking inputs. |
| `AI_Crypto_Bot_Backtests` | Backtest results, kept separate from paper-trading records. |
| `AI_Crypto_Bot_Portfolio_Snapshots` | User-owned portfolio history, scoped through its portfolio. |
| `AI_Crypto_Bot_Scanner_Events` | Server-managed scanner history; authenticated users may read it. |
| `AI_Crypto_Bot_Emergency_State` | Server-managed emergency-state event history. |
| `AI_Crypto_Bot_Shadow_Exit_Scenarios` | Per-position, per-rule durable state for hypothetical exit scenarios; no trading authority. |
| `AI_Crypto_Bot_Shadow_Exit_Events` | Append-only activation, trigger, data-quality/failure, and actual-close comparison events. |

### User, portfolio, and trading tables

- `AI_Crypto_Bot_Profiles`: `id uuid` primary key and foreign key to `auth.users.id`; nullable unique `email`; `created_at` and `updated_at` timestamps.
- `AI_Crypto_Bot_Portfolios`: UUID ID, `user_id`, starting/available balances, portfolio value, and timestamps. Balances use exact numeric types and cannot be negative. `peak_reset_at` (migration 8.40, nullable) marks a manual reset of the drawdown peak; `created_at` is shown on the dashboard as the start date.
- `AI_Crypto_Bot_Positions`: portfolio and watched-market references, positive amount/prices, unrealized P&L, and `OPEN`/`CLOSED` status.
- `AI_Crypto_Bot_Trades`: portfolio and watched-market references, optional AI decision reference for legacy compatibility, required unique idempotency key, `BUY`/`SELL` side, positive price/quantity, nonnegative fees/slippage, realized P&L, and creation time.
- `AI_Crypto_Bot_Paper_Execution_Audit`: evaluation-run ID, portfolio and decision IDs, symbol/action/confidence, decision/evaluation timestamps, `EXECUTED`/`SKIPPED`/`DUPLICATE` outcome, reason code, nullable trade ID, analysis-run ID, and the execution-time market price/snapshot timestamp/bid/ask when available. A unique `(evaluation_run_id, portfolio_id, decision_id)` key prevents duplicate attempts when the same transaction run is retried while retaining later evaluations as separate records. The table was created by Phase 8.15 and extended by Phase 8.21.
- `AI_Crypto_Bot_Portfolio_Snapshots`: portfolio reference, portfolio value, available balance, nonnegative open-position count, and capture time.

### Agent, market, and strategy tables

- `AI_Crypto_Bot_AI_Decisions`: watched symbol, `BUY`/`SELL`/`HOLD`/`WAIT` decision, confidence from 0 to 100, JSON object of indicators, reason, optional strategy name/version snapshot, and creation time. Phase 8.21 adds the analysis-run ID and decision-time market price, snapshot timestamp, bid, and ask. Strategy text is an immutable historical snapshot, not a foreign key.
- `AI_Crypto_Bot_Status`: one row enforced by a singleton key; status is `ACTIVE`, `ANALYZING`, `IDLE`, `STOPPED`, or `ERROR`. Boolean status flags are constrained to agree with the status value.
- `AI_Crypto_Bot_Watched_Markets`: unique market symbol, enabled flag, positive priority, and timestamps. This table is the runtime market-universe source of truth.
- `AI_Crypto_Bot_Market_Data`: one latest row per watched symbol, with price, volume, daily change, 24-hour high/low, optional bid/ask, and capture time.
- `AI_Crypto_Bot_Candles`: watched symbol, interval (`1m`, `5m`, `15m`, `1h`, `4h`, `1d`), OHLCV values, and timestamp. OHLC consistency is checked and `(symbol, interval, timestamp)` is unique. Phase 8.21 records omitted expected timestamps as gaps; it does not synthesize candles or infer an unknown cause.
- `AI_Crypto_Bot_Analysis_Runs`: unique run UUID, start/completion time, terminal status, SHA-256 fingerprint of the strategy/execution source set, strategy name/version snapshots, analyzed market universe, result counts, and safe failure code. `AI_Crypto_Bot_Analysis_Run_Decisions` preserves the many-to-many run/decision relationship when deterministic decision IDs are deduplicated.
- `AI_Crypto_Bot_Candle_Gaps`: one row per symbol/interval/start timestamp, with an exclusive end timestamp, observed condition, nullable cause code, retry/resolution timestamps, and retry count. Successful candle persistence resolves a gap only after every expected interval timestamp in its range exists. Repeated unchanged observations of an unresolved gap do not rewrite the row more than hourly; changes to its end, condition, or known cause apply immediately.
- `AI_Crypto_Bot_Paper_Exit_Evaluations`: per-position evaluation-run records, including analysis-run link where available, strategy version, outcome/reason, trigger candle, market snapshot, serialized assessment, and trade link for executed exits. For a candle-triggered stop, `trigger_candle_at` is the actual 1m candle start timestamp; compare its close time (start plus one minute) with `evaluated_at` to measure processing delay. It records no-action and skipped evaluations as well as executed exits.
- `AI_Crypto_Bot_Strategies`: unique name/version, enabled flag, score, description, and timestamps.
- `AI_Crypto_Bot_Strategy_Changes`: strategy reference, required unique idempotency key, change type, old/new values, reason, and creation time. The key prevents duplicate scheduled changes/optimization events.
- `AI_Crypto_Bot_Strategy_Performance`: strategy reference, win rate, profit factor, average profit/loss, drawdown, score, trade count, net profit, risk-adjusted return, average trade duration, and creation time.
- `AI_Crypto_Bot_Backtests`: strategy reference, P&L and performance metrics, fees, slippage, spread, optional data range, reproducibility configuration, and creation time.
- `AI_Crypto_Bot_Scanner_Events`: watched symbol, event type, reason, optional confidence, and creation time. Candle-storage failure reasons include a safe database operation name and classified error code when available; raw PostgreSQL messages and query parameters are not persisted.
- `AI_Crypto_Bot_Emergency_State`: append-only state events with `NORMAL`, `PAUSED`, or `EMERGENCY_STOP`, optional reason, and creation time. The newest event represents the current emergency state; this is independent of Agent Status. Events are written by the automatic 20% drawdown stop and, since 2026-12-19, by the operator's Stop/Resume/Sell all actions (`PUT /api/v1/emergency`, written with the paper writer role). No schema change.

Phase 09 Market Scanner adds no tables, columns, indexes, policies, or migrations. It performs authenticated read-only queries against enabled watched markets, snapshots, daily/hourly candles, and stored AI decisions. Candle and decision reads use bounded PostgREST range pagination so the default response cap does not silently omit later rows; scanner results are derived in memory and are not persisted.

Phase 10 Trade History adds no tables or columns. It pages stored trade rows through the existing authenticated dashboard API and relies on the existing `AI_Crypto_Bot_Trades` portfolio ownership policy. Its new stable `AI_Crypto_Bot_Trade_History_Stats()` SQL function is `SECURITY INVOKER`, reads only `SELL` rows visible under RLS, and computes all-time closed/winning/losing counts, average positive/negative realized P&L, and best/worst realized P&L in the database. `PUBLIC` and `anon` cannot execute it; `authenticated` can. The function avoids transferring the full history to the server or browser just to calculate statistics.

Phase 06 candle refresh uses the stable, read-only `AI_Crypto_Bot_Get_Latest_Candle_Checkpoints(text[], text)` RPC to return the latest stored timestamp for each requested symbol and supported interval. It uses a `LATERAL` latest-row lookup against the existing `(symbol, interval, timestamp)` index, runs as `SECURITY INVOKER` with an empty `search_path`, and is executable only by `service_role`. It adds no tables or indexes and leaves candle selection, refresh freshness, overlap, and bootstrap behavior unchanged.

Phase 11 adds no tables, columns, policies, or Vercel Functions. Its versioned migration adds the existing status, emergency-state, portfolio, position, trade, snapshot, decision, watched-market, market-data, and candle tables to the existing `supabase_realtime` publication. The migration fails if that Supabase-managed publication is absent and skips tables already included, making it safe to apply to projects with preconfigured publication membership. Existing table grants and RLS continue to govern which authenticated user's changes are visible. The browser ignores change payloads and refreshes through the existing authenticated APIs.

Phase 13 Analytics and its production-loading fix add no tables, columns, indexes, policies, RPCs, migrations, or Vercel Functions. The existing authenticated dashboard-data function reads `AI_Crypto_Bot_Trades`, `AI_Crypto_Bot_Positions`, `AI_Crypto_Bot_AI_Decisions`, `AI_Crypto_Bot_Portfolios`, and `AI_Crypto_Bot_Portfolio_Snapshots` with the caller's JWT; all source reads remain subject to existing RLS policies. Historical trades and decisions use a rolling `created_at` cutoff, and snapshots use `captured_at`; the supported windows are 30, 90, and 365 days. Portfolio and position metrics remain current-state reads. Query pages remain limited to 500 records with a maximum of four prefetched pages per source, bounded by exact caller-visible counts. Analytics aggregates are derived at request time and are not stored as duplicate history.

Phase 15 AI Recommendations adds no tables, columns, indexes, policies, RPCs, migrations, or Vercel Functions. It derives recommendations from existing Analytics aggregates and their authenticated, RLS-scoped reads of portfolios, positions, trades, AI decisions, and snapshots. Recommendations are generated on demand and are never written back to Supabase. Recommendation History CSVs recompute the selected historical window; they are not a persistent archive of prior recommendation generations.

Analytics query failures continue to return the generic dashboard-data `503` response. Internal logs identify the safe query/table, operation, page/range, HTTP status, allowlisted PostgREST error code, and failure category; raw response bodies, row data, tokens, and secrets are excluded. This makes hosted RLS/schema/database failures diagnosable without changing the existing API response contract.

## Relationships and deletion behavior

- `AI_Crypto_Bot_Profiles.id` references `auth.users.id`; deleting an Auth user cascades to its profile.
- `AI_Crypto_Bot_Portfolios.user_id` references `AI_Crypto_Bot_Profiles.id`; deleting a profile cascades through its portfolios and their positions, trades, and snapshots.
- Positions, trades, and portfolio snapshots reference their portfolio and cascade with it.
- Market data, candles, positions, trades, AI decisions, and scanner events reference `AI_Crypto_Bot_Watched_Markets.symbol`. Market deletion is restricted while dependent history exists; disable a market instead of deleting it.
- Strategy changes, performance records, and backtests reference a strategy. Strategy deletion is restricted to preserve history.
- AI decision strategy name/version values are snapshots so old decisions remain interpretable if a strategy catalog entry changes.

All timestamps use `timestamptz` and represent UTC instants; no local-time conversion is written to the database. Browser display converts UTC values to `Europe/Brussels` without changing persisted data. UUIDs are generated by PostgreSQL except profile IDs, which come from Supabase Auth. Numeric financial and price values use `numeric`, not floating-point types. Checks reject invalid status, interval, confidence, range, and nonnegative-value inputs.

The paper-trading database function derives the idempotency UUID from the portfolio ID and stored AI-decision ID, and records the source in `AI_Crypto_Bot_Trades.ai_decision_id`. The unique database constraint is the final duplicate guard. A new decision is a distinct operation; the per-market cooldown and open-position check prevent repeated BUY decisions from stacking exposure.

## Supabase Auth integration

The migration backfills profiles for existing Auth users and installs prefixed triggers to create profiles at signup and synchronize email changes. Phase 08 backfills profiles without a portfolio with one simulated €10,000 portfolio and an initial snapshot; the profile-insert trigger provisions the same paper portfolio for new profiles. Existing portfolios are preserved. Profile identity always comes from `auth.users.id`; the browser cannot create or change profile identity records directly. Email is nullable to remain compatible with Supabase identities that do not have an email address.

Phase 02's Auth client and HttpOnly cookie continue to protect page delivery. The Phase 04 dashboard API and Phase 05 Agent Status API separately verify the access token and preserve the caller's JWT when querying through PostgREST, allowing RLS to remain authoritative. Phase 06 market APIs likewise verify the session and use the caller JWT for RLS reads. The scheduled refresh and server-side writes use `SUPABASE_SERVICE_ROLE_KEY`, which must remain server-only.

Phase 07's scheduler-protected AI analysis service reads enabled watched markets, stored market snapshots, candles, and the current agent status using the server-side service role. The `20261105120000_ai_candle_history_rpc.sql` migration adds the original flat-row RPC. The additive `20261105150000_ai_candle_rpc_compact_payload.sql` migration creates `AI_Crypto_Bot_Get_Latest_AI_Candles_Compact`, leaving the original function available for callers during rollout. The compact function accepts one supported interval and one to four unique uppercase `*-EUR` symbols, and SQL rejects symbols not enabled in `AI_Crypto_Bot_Watched_Markets`. A disable between the caller's market read and RPC call therefore fails closed. Each requested symbol receives one result group with at most 150 newest-first JSON tuples ordered as `[timestamp, open, high, low, close, volume]`; markets without candles receive an empty tuple array. The query uses the existing `(symbol, interval, timestamp)` index and keeps the 150-row limit independent for every market. The caller requests `count=exact`, validates `Content-Range`, group order, symbol identity, and tuple shape, and fails closed on missing or partial results. The compact PostgREST response is bounded to at most four top-level rows, so that function requires `max_rows >= 4`; retain `max_rows >= 600` until all legacy callers have moved off the original flat-row function. The former Supabase `max_rows` and hosted project settings are not part of the current Pi deployment. Neither RPC adds a table or RLS policy. The analysis service inserts only generated rows into `AI_Crypto_Bot_AI_Decisions` and updates the singleton `AI_Crypto_Bot_Status` row, including `updated_at`; it does not write market data, candles, portfolios, positions, trades, or other tables.

Migration `20261106120000_ai_analysis_database_mode.sql` adds the opt-in `AI_Crypto_Bot_Run_Database_AI_Analysis(p_analysis_time)` function. It reads the enabled watched-market universe and corresponding snapshots/candles, limits candle input to the newest 150 rows per market and interval, applies the JavaScript engine's indicator and decision logic, and inserts into the existing AI decisions table. Its only PostgREST result is one aggregate summary row. Calculation helpers reside in the unexposed `AI_Crypto_Bot_Internal` schema; `PUBLIC`, `anon`, and `authenticated` have no schema usage or function execution, while `service_role` alone can call the helpers and public analysis RPC. Every function is `SECURITY INVOKER` with an empty search path. This migration adds no tables, indexes, policies, or Vercel routes. It must be applied manually before `AI_ANALYSIS_MODE=database` is used; local tests do not apply it to Supabase.

The additive `20261109120000_ai_analysis_interval_batching.sql` migration replaces the public analysis function with the same signature, security settings, grants, calculation logic, and output. For each enabled market, one ordered SQL statement retrieves and aggregates the latest 150 candles for each of the six intervals through the existing `(symbol, interval, timestamp)` index, instead of executing six separate PL/pgSQL queries. It adds no tables, indexes, policies, or endpoints. The user reports executing this migration script in production on 2026-11-09; a successful hosted analysis run after execution remains to be verified. Local parity tests do not apply it to a hosted project.

In JavaScript mode, AI-decision inserts use `Prefer: return=minimal` because returned rows are unused. A successful HTTP status confirms the insert; no response body is parsed. Status updates continue to request `return=representation` and validate exactly one returned status row.

## Row Level Security and grants

RLS is enabled on all 16 application tables. `anon` and `PUBLIC` receive no table privileges. Authenticated users receive read-only `SELECT`; all direct user writes are denied so clients cannot edit balances, trades, positions, agent state, or risk controls.

| Table group | Authenticated read policy | Writes |
|---|---|---|
| Profiles | `auth.uid() = id` | Server only; signup/email trigger maintains the row. |
| Portfolios | `auth.uid() = user_id` | Server only. |
| Positions, trades, snapshots | Portfolio belongs to `auth.uid()` | Server only. |
| Watched markets, market data, candles | All authenticated users | Server only. |
| AI decisions, status, strategies, strategy changes, performance, backtests, scanner events, emergency state | All authenticated users | Server only. |

The scoped child-table policies resolve ownership through `portfolio_id`. They do not assume the child tables contain a `user_id` column. Tables with no matching read policy deny access under RLS. No client-side `INSERT`, `UPDATE`, or `DELETE` policy is created.

`service_role` is granted server-side CRUD access and bypasses RLS by Supabase design. It must never be exposed to the browser. Future server endpoints using it must derive the user identity from a verified Supabase session and perform explicit ownership and risk checks; possession of the service role alone is not user authorization.

The prepared migration `20261107120000_ai_decision_archive_reader.sql` adds the separate `AI_Crypto_Bot_Archive_Decision_Reader` role and a table-specific SELECT policy for the Raspberry Pi copy-only archive CLI. It grants only database `CONNECT`, `public` schema `USAGE`, and `SELECT` on `AI_Crypto_Bot_AI_Decisions`; the role starts `NOLOGIN` and has a read-only transaction default. Its postflight requires exactly the Supabase-managed membership edge where `postgres` is a member of the reader role, granted by `supabase_admin` with `ADMIN=true`, `INHERIT=false`, and `SET=false`; every other membership involving the reader is rejected. `ADMIN=true` allows `postgres` to grant the reader role to other roles; `INHERIT=false` and `SET=false` mean `postgres` does not automatically inherit the reader's privileges and cannot switch into it. The edge does not give the reader membership in `postgres`; Supabase manages the grant and does not permit revoking it. The policy is additive and does not change the existing `authenticated` policy or bot behavior. Postflight requires effective schema `USAGE` only on `public` among non-system schemas, and checks other relation, column, and sequence privileges only in schemas the reader can access. Thus a `PUBLIC` object grant in a schema with no effective reader `USAGE` is not treated as reachable; grants in `public` or any other accessible schema still fail. No `PUBLIC` grants are changed. Other postflight assertions reject persistent schema/database creation or project routine execution. The migration is prepared but has not been applied, and the role has not been activated. The direct-login design accepts Supabase's shared `PUBLIC` temporary-object and large-object routine capabilities; these are not revoked because doing so would affect other database users. The default read-only transaction is defense in depth, not an absolute restriction on an administrator using the login. See the [archive source access proposal](./reports/AI_DECISION_ARCHIVE_SOURCE_ACCESS_PROPOSAL.md) and [installation guide](./reports/AI_DECISION_ARCHIVE_AGENT_INSTALLATION.md) for the residual-risk boundary and activation steps.

## Indexes

Primary-key and unique constraints provide indexes for row IDs, profile email, watched-market symbol, market-data symbol, candle identity, strategy name/version, and the status singleton. Additional prefixed indexes support:

- Portfolio ownership lookups.
- Enabled-market priority ordering.
- Portfolio position/status and trade-history queries.
- Trade date filters and ordering reuse the existing portfolio/time index; statistics aggregate in PostgreSQL under the existing trade RLS policy. Page-size limits keep response transfers bounded.
- Market-data freshness.
- Strategy change, performance, and backtest history.
- AI decision and scanner-event history by symbol and time.
- Portfolio snapshot history.
- Emergency-state history.
- Latest-decision selection and per-portfolio/per-market trade cooldowns.

The candle uniqueness index is also the lookup index for symbol/interval/time-range reads; no duplicate index is added.

## Market seeds

`config/markets.js` is the centralized configured market universe. The original seed migration remains append-only and inserts the initial five markets (`BTC-EUR`, `ETH-EUR`, `SOL-EUR`, `XRP-EUR`, and `ADA-EUR`); build and test validation ensures those rows still match the configuration without requiring the original migration to be changed. Conflicts use `DO NOTHING`. Phase 06 validates configured symbols against Bitvavo's public catalog, inserts only valid missing markets, and never overwrites or removes existing enabled/priority settings. The initial Bitvavo validation excluded `SWEAT-EUR` because it was not listed as an available EUR market.

The scheduled refresh upserts ticker snapshots in `AI_Crypto_Bot_Market_Data` and incrementally refreshes all six supported intervals in `AI_Crypto_Bot_Candles`. It reads the latest stored candle timestamp per enabled market/interval, requests only due candles (with a one-candle overlap for updates), and uses a bounded 500-candle bootstrap only when an interval has no stored history. Upserts continue to use the existing `(symbol, interval, timestamp)` key. Authenticated market requests can also refresh a selected interval. Scanner/provider and missing-data failures are recorded in `AI_Crypto_Bot_Scanner_Events`. RLS remains read-only for authenticated browser users. No schema migration was added for Phase 06 or its scheduled-candle optimization.

The Phase 03 seed migration creates the initial `IDLE` agent status and `NORMAL` emergency-state event. Phase 08 creates only simulated starting balances and snapshots; it never seeds positions or trades.

## Migrations and operations

### Current Raspberry Pi audit migration

`raspberry-pi/migrations/phase-8.15-paper-execution-audit.sql` creates `AI_Crypto_Bot_Paper_Execution_Audit`, its idempotency/history indexes and data constraints, grants dashboard-reader SELECT, and grants INSERT to the role named by `cryptopulse.paper_database_user` (`PAPER_DATABASE_USER`). The repository's insert uses `ON CONFLICT (evaluation_run_id, portfolio_id, decision_id) DO NOTHING`; PostgreSQL also requires SELECT on those conflict-key columns. The additive Phase 8.16 migration grants only those three columns to the paper writer, not table-wide SELECT. Runtime preflight verifies each column privilege before startup. The operator reports the Phase 8.15 table migration and equivalent column grant applied on the Pi, followed by a successful paper-trading cycle; Phase 8.16 formalizes that grant for migration-managed installations. Phase 8.37 (`phase-8.37-audit-dedupe-select.sql`) additionally grants the paper writer SELECT on `outcome` and `reason_code`, used by the `INSERT ... WHERE NOT EXISTS` dedupe (one row per decision, outcome and reason; EXECUTED rows always stored). Applied on the Pi 2026-12-20 and verified with `has_column_privilege`. Both migrations must be reviewed and applied manually by an authorized schema owner after backup. See [the Pi migration procedure](../raspberry-pi/docs/database-migrations-on-pi.md).

HOLD/WAIT decisions are not audited. The evaluator writes one row only for directional candidates it reaches after the paper-trading run lock and provisioned-portfolio checks; global skips before per-decision evaluation (for example `RUN_IN_PROGRESS`, `AI_ANALYSIS_IN_PROGRESS`, or a missing system portfolio) have no corresponding attempt rows. AI BUY generation does not require aligned daily/hourly trends; alignment is reflected in scoring and confidence. The paper executor skips BUY candidates without explicit V2 daily/hourly EMA alignment and audits them as `TIMEFRAME_MISALIGNMENT` or `TIMEFRAME_ALIGNMENT_UNAVAILABLE`; SELL decisions remain eligible to reduce exposure. Automatic stop, trailing, and partial-profit sells have no AI decision and are deliberately excluded from AI-decision matching; their trade rows remain linked by the existing execution-reason field.

The additive Phase 8.17 Pi migration expands the trade-execution reason constraint for `MAX_POSITION_LOSS_EXIT` and the audit-reason constraint for the two timeframe-alignment skips. It adds no tables or columns and must be applied after Phases 8.15 and 8.16 by the operator before deploying the corresponding runtime.

The additive Phase 8.19 Pi migration enables `PARTIAL_PROFIT_TAKE`, replaces the unique trade position/side index with a non-unique lookup plus a unique BUY-per-position index, and updates `AI_Crypto_Bot_Strategy_Forward_Metrics` to aggregate every SELL leg into one completed-position result. It adds no tables or columns and must be applied after Phase 8.18 before deploying the partial-exit runtime. The operator reports it deployed; a read-only production catalog check confirms the expected constraint, indexes, and view definition. No partial-profit trade has yet been recorded, so live trigger behavior remains unobserved. Do not apply it automatically or reset the paper portfolio for this migration.

The Phase 8.20 migration replaces only `AI_Crypto_Bot_Strategy_Forward_Metrics` so it reports both legacy v3.0 and faster v3.1 strategy versions. It retains Phase 8.19's aggregation of every SELL leg per closed position and changes no portfolio rows or risk controls. The operator reports applying it on the Pi before deploying the v3.1 runtime; the shared terminal output showed `CREATE VIEW` and `COMMIT`, and a subsequent query returned all six v3.0/v3.1 versions. This workspace did not independently connect to production.

The additive Phase 8.21 Pi migration adds run-level strategy fingerprints and
decision/run links; decision- and execution-time market price, snapshot time,
bid, and ask; retryable candle-gap history; and per-position exit-evaluation
history. Its four runtime identities must be distinct, existing, limited login
roles: `DATABASE_USER` (dashboard/read), `INGESTION_DATABASE_USER`,
`AI_DATABASE_USER`, and `PAPER_DATABASE_USER`. It grants only the required
table access to each role and does not change trade/risk rules, create an API
route, or activate live trading. The operator reports applying the migration
after a verified backup and checking the new tables/grants on 2026-12-03.
The operator also reports a successful runtime startup and completed first
cycle; ingestion was partial because Bitvavo returned missing/invalid data for
IQ-EUR, ADX-EUR, and IKA-EUR. These results are operator-provided and were not
independently queried from this workspace. A subsequent operator-shared
read-only query confirmed a completed analysis run over 101 markets and three
strategy versions, with 303 decision links: 297 new decision rows and six
verified existing decisions linked to the run. The retention planner leaves
the new provenance tables without an expiry cutoff; the planner does not
delete data (`deletionEnabled` remains false).

On 2026-12-03, the operator subsequently reported adding 58 EUR markets that
passed a 20-day median-turnover screen of at least €100,000 and disabling the
unavailable IQ-EUR, ADX-EUR, and IKA-EUR watched-market rows. The operator's
verification query returned 156 enabled markets, zero of those three invalid
markets enabled, and all three disabled. This is operator-provided production
state, not an independent database query. The turnover screen is not a
token-quality or profitability assessment; ingestion and sufficient candle
history for the added markets were not confirmed by that query.

Historical migration files are stored in `PostgreSQL/migrations/` and run in timestamp order:

1. `20261031190000_create_agent_tables.sql` creates the prefixed schema, constraints, indexes, Auth synchronization triggers, RLS policies, and grants.
2. `20261031190100_seed_initial_data.sql` inserts default markets and initial agent/emergency states.
3. `20261101154600_phase08_paper_trading.sql` adds the trade-to-decision reference, provisions paper portfolios, and installs service-role-only valuation, risk, and execution functions.
4. `20261102120000_trade_history_stats.sql` adds the authenticated, RLS-preserving aggregate function for all-time stored SELL-trade statistics.
5. `20261102130000_phase11_realtime_publication.sql` adds the required existing-table membership to the Supabase Realtime publication.
6. `20261102140000_paper_trading_confidence_experiment.sql` adjusts only the BUY-entry confidence threshold.
7. `20261102150000_candle_checkpoint_rpc.sql` adds the service-role-only latest-candle checkpoint lookup.
8. `20261105104400_shadow_exit_scenarios.sql` adds the shadow scenario/event tables, constraints, indexes, RLS policies, and a service-role-only evaluator. It does not modify the paper-trading executor or actual trading records.
9. `20261105120000_ai_candle_history_rpc.sql` adds the original flat-row candle history RPC.
10. `20261105150000_ai_candle_rpc_compact_payload.sql` adds the bounded compact candle RPC without removing the legacy RPC.
11. `20261106120000_ai_analysis_database_mode.sql` adds the opt-in database-side AI analysis function without changing the default JavaScript engine.
12. `20261107120000_ai_decision_archive_reader.sql` prepares a NOLOGIN, decision-table SELECT-only source identity and additive RLS policy for the manual Raspberry Pi archive CLI. It does not activate a login, set a password, or copy data; the Supabase PUBLIC temporary-object and large-object capability limitation is documented and accepted for preparation.
13. `20261109120000_ai_analysis_interval_batching.sql` replaces the opt-in analysis function with an equivalent interval-batched implementation; it adds no database objects and retains the service-role-only execution grant.
14. `20261110120000_ai_engine_v2_replacement.sql` replaces the existing database-analysis function's directional score and confidence calculation with V2 and persists the existing strategy snapshot as `Deterministic Technical Analysis V2` / `2.0.0`. It adds no tables, columns, indexes, policies, or API functions and retains the existing RPC signature and service-role-only grant. Apply this migration before enabling database analysis with the V2 engine; local PGlite validation does not establish that it has been applied to Supabase.

The separate Raspberry Pi archive CLI itself adds no schema or data operation. Its dedicated source-access migration is additive and prepares only the NOLOGIN role, grants, and RLS policy described above. The CLI reads only `AI_Crypto_Bot_AI_Decisions` in a read-only source transaction and upserts the explicit decision columns into the already-deployed archive schema. The archive's watched-market symbol rows must be present first because decisions reference them. The CLI does not modify or delete source rows, does not delete archive rows, and does not change trading behavior. See the [decision archive installation](./reports/AI_DECISION_ARCHIVE_AGENT_INSTALLATION.md) and [validation](./reports/AI_DECISION_ARCHIVE_AGENT_VALIDATION.md) guides.

These historical migration files are retained for local PGlite contract validation and are not the current Pi database deployment workflow. The directory was renamed from `supabase/`, so the default Supabase CLI commands are not configured for this repository. Do not apply these migrations to a remote database; the Raspberry Pi PostgreSQL schema remains the production source of truth.

Migrations are append-only. Corrective schema changes must use a new reviewed migration; do not edit an already-applied migration or modify production tables outside the migration history. Restoring a prior database state requires the approved backup/restore procedure.

The automated database suite executes the tracked SQL migrations and exercises them in an embedded PostgreSQL engine. It covers RLS ownership, role grants, Auth/profile/portfolio provisioning, seed idempotency, trade idempotency and aggregate-statistics isolation, real-decision execution, position limits, fees, slippage, cooldown, valuation, drawdowns, emergency stop, shadow-rule state/transition constraints, stale and invalid marks, retries, and actual-close finalization. It does not connect to a Supabase project. Local Supabase CLI reset/push and remote provider checks must be run separately where the CLI, Docker, and project access are available.

## Phase 08 paper-trading transaction

`AI_Crypto_Bot_Run_Paper_Trading()` is the only public RPC in the paper-trading migration and is executable only by `service_role`. It serializes scheduled invocations with a transaction-scoped advisory lock, selects the newest stored decision for each enabled market, and applies it to each user portfolio inside the database. Per-portfolio row locks protect risk checks and balance changes; the unique trade idempotency key protects retries. Internal valuation and decision functions are not executable by `anon` or `authenticated`.

The process reads `AI_Crypto_Bot_Market_Data` and `AI_Crypto_Bot_AI_Decisions`; stale or missing inputs are rejected. Buys debit simulated notional plus fees, store execution slippage, and open positions with fee-inclusive cost basis. Sells close all open positions for that market and credit proceeds after fees; realized P&L includes the entry cost basis and exit costs. Portfolio value is available balance plus the stored-market-price value of open positions. Every refresh/trade writes a real portfolio snapshot. No exchange order, account balance, private API, or live-trading permission is used.

## Prospective shadow exit evaluation

The `20261105104400_shadow_exit_scenarios.sql` migration adds seven pre-registered version `1.0.0` scenarios per tracked position: fixed take-profit at +5%, +10%, +15%, and +20%, and trailing stops armed at +5% with 5%, 10%, and 15% drawdown from the observed high-water mark. The evaluator uses only fresh, valid stored market marks; it does not use candle highs/lows or reconstruct history before tracking starts. Existing open positions begin tracking at their first fresh evaluation.

`AI_Crypto_Bot_Shadow_Exit_Scenarios` stores compact per-rule state, including position/rule identity, tracking and evaluation times, last valid mark, trailing activation/high-water state, hypothetical trigger/fill estimate, data quality, and actual-close comparison. `AI_Crypto_Bot_Shadow_Exit_Events` stores meaningful append-only transitions rather than one event per dashboard poll. A separate advisory lock serializes evaluation; stable scenario/event idempotency keys protect retries. The `service_role` grant described by the archived migration is historical. On the active Pi runtime, the evaluator is installed from the Pi-compatible `raspberry-pi/migrations/phase-8.11-shadow-exit-evaluator-installation.sql` migration when absent; it grants `EXECUTE` only to `PAPER_DATABASE_USER`. If the evaluator already exists, `raspberry-pi/migrations/phase-8.9-shadow-exit-runtime-permissions.sql` grants that permission after validating its security contract. The read-only dashboard `DATABASE_USER` receives `SELECT` through `raspberry-pi/migrations/phase-8.10-shadow-exit-dashboard-read.sql`. The browser never accesses or writes these tables directly.

The modeled hypothetical sell applies adverse 0.10% exit slippage to the observed trigger mark and a 0.25% exit fee; net outcome includes the position's fee-inclusive entry basis. Historical bid/ask spread is unavailable, so this is not a guaranteed executable fill or a complete spread-aware simulation. These prospective scenarios are not risk controls and cannot execute SELLs or alter positions, trades, balances, or portfolio snapshots.

## Raspberry Pi position-aware paper exits

The Pi paper executor no longer evaluates the shadow candidate grid during each paper cycle. It persists `high_water_price` and `trailing_stop_price` on each position and stores automatic exit attribution in `AI_Crypto_Bot_Trades.execution_reason`. An initial modeled net-loss stop targets 5% of the entry cost basis after modeled exit costs. EMA/Donchian positions use a 2.5 × ATR trail from 15 consecutive, closed, fresh 4h candles. XSMOM positions activate profit protection after estimated net profit reaches 0.5% of entry cost; the stop then locks at least 0.25% modeled net profit and trails the high-water mark by 1.5 × closed 4h ATR. Every v3 strategy also sells half of a position once estimated net profit reaches 1.0%, after modeled exit costs. The remaining half retains its existing exit rules. Valid 1m candles are evaluated across missing-minute gaps; a delayed partial-profit trigger uses a fresh mark only if it still meets the target, and a stale mark defers an old trigger without moving the cursor. These paper thresholds do not guarantee realized outcomes when prices gap below them.

Automatic SELL trades set `ai_decision_id` to NULL. Since 2026-12-14 they always use `MAX_POSITION_LOSS_EXIT` (the per-strategy hard stop of exit policy V4); historical rows can also carry `ATR_TRAILING_EXIT`, `PARTIAL_PROFIT_TAKE`, `MEANREV_STOP_LOSS_EXIT`, or `MEANREV_TRAILING_TP_EXIT`. Actual trade analytics include their realized P&L; automatic SELLs are not counted as AI SELL decisions. A partial exit creates one SELL ledger row and reduces the existing position amount; a later full close creates another SELL row for the same position. Phase 8.19 removes the one-SELL-per-position restriction while preserving a unique BUY per position, and aggregates sell rows into a single closed-position strategy metric. The operator reports Phase 8.19 deployed and production schema checks confirm its contract; no partial-profit event has been recorded. The 1.0%/50% paper rule is not a profitability claim.

## AI Trader (Phase 8.32)

[`raspberry-pi/migrations/phase-8.32-ai-trader.sql`](../raspberry-pi/migrations/phase-8.32-ai-trader.sql) creates `AI_Crypto_Bot_AI_Trader_Runs` (one row per model call: provider, model, status `COMPLETED`/`FAILED`, trigger, input/output tokens, `cost_usd`, latency, candidate count, the model's market view, the proposed actions as JSON with accepted/rejected status, error code, requested next review) and `AI_Crypto_Bot_AI_Trader_Signals` (validated proposals: `ENTRY` with reference price, target, stop, holding time, confidence and expiry; `ADJUST` and `EXIT` for open positions). `AI_Crypto_Bot_AI_Trader_Settings` stores the limits changed from the dashboard (append-only, newest row wins; calls 1-100, scan 15-360 min, review 15-240 min, who changed it). It widens the strategy-switch key check with `ai-trader` and grants the paper role SELECT and INSERT on both tables. The paper-role contract lists them as optional insert tables, so a database without the migration still starts (no signals, no AI Trader). No prompt text and no secrets are stored. Rows are append-only and are not pruned. Since 2026-12-18 `actions` may also hold `SHADOW` items (record-only HOLD/EXIT verdicts per open position: symbol, verdict, price, P&L %), and [`phase-8.33-ai-trader-shadow-read.sql`](../raspberry-pi/migrations/phase-8.33-ai-trader-shadow-read.sql) grants `ai_crypto_bot_runtime_reader` SELECT on the runs table so the dashboard can show them.

[`raspberry-pi/migrations/phase-8.34-ai-trader-call-limit.sql`](../raspberry-pi/migrations/phase-8.34-ai-trader-call-limit.sql) replaces the CHECK constraint `AI_Crypto_Bot_AI_Trader_Settings_values_valid` so that `max_calls_per_day` may be up to 200 instead of 100 (the other bounds are unchanged; no data is touched; run as the schema owner). The Settings page, the API validation (`AI_TRADER_SETTING_BOUNDS`) and the form follow the same bound. Applied on the Raspberry Pi on 2026-12-18 at the operator's request and verified with `pg_get_constraintdef`.

## Strategy switches (Phase 8.31)

[`raspberry-pi/migrations/phase-8.31-strategy-switches.sql`](../raspberry-pi/migrations/phase-8.31-strategy-switches.sql) creates `AI_Crypto_Bot_Strategy_Switches`, an append-only table: `strategy_key` (`crash-rebound`, `deep-dip`, `trend-pullback`, `squeeze-breakout`), `enabled`, an optional `reason`, `changed_by` and `created_at`. The newest row per `strategy_key` is the current setting and the older rows are the change history; a strategy without a row is enabled. The migration also adds `STRATEGY_DISABLED` to the `AI_Crypto_Bot_Paper_Execution_Audit_reason_valid` constraint and grants the configured paper role (`cryptopulse.paper_database_user`) SELECT and INSERT on the new table. Nothing else changes. Until the migration is applied the runtime treats every strategy as enabled and the Settings page cannot save a switch. This migration is not applied to production by the repository; follow the [Pi migration runbook](../raspberry-pi/docs/database-migrations-on-pi.md#phase-831-strategy-switches).

## Live trading preparation (Phase 8.35, applied on the Pi 2026-12-19)

[`raspberry-pi/migrations/phase-8.35-live-trading-preparation.sql`](../raspberry-pi/migrations/phase-8.35-live-trading-preparation.sql) creates `AI_Crypto_Bot_Trading_Mode` (append-only; the newest row decides PAPER or LIVE, anything unreadable means PAPER) and `AI_Crypto_Bot_Live_Orders` (order log with a unique `client_order_id`; statuses SUBMITTING, FILLED_UNBOOKED, BOOKED, REJECTED, NOT_PLACED, UNKNOWN, PARTIAL). It adds the reserved live profile `00000000-0000-4000-8000-000000000101` with one empty portfolio (unique index `AI_Crypto_Bot_Live_Profile_One_Portfolio`; the paper profile is `...0100`), allows the audit reasons `LIVE_ORDER_FAILED`, `LIVE_ORDER_TOO_SMALL`, `LIVE_MARKET_NOT_TRADABLE`, `UNRESOLVED_LIVE_ORDERS`, and grants the paper role SELECT/INSERT on the mode table and SELECT/INSERT/UPDATE on the order log (SELECT on both for `ai_crypto_bot_runtime_reader`). Apply it as described in [the Pi migration runbook](../raspberry-pi/docs/database-migrations-on-pi.md). Verification on the real database is still outstanding; the PGlite repository tests cover the SQL.


### Phase 8.38 AI Trader review context

[`raspberry-pi/migrations/phase-8.38-ai-trader-review-context.sql`](../raspberry-pi/migrations/phase-8.38-ai-trader-review-context.sql) adds the nullable column `review_context jsonb` (must be a JSON object when set) to `AI_Crypto_Bot_AI_Trader_Runs`. The runtime writes, per review, the prompt version, the shortlist shown to the model with its numbers and LATE flag, the market situation, the push state (wanted, paused, active), entry permission, free slots and remaining budget. It is only used for later analysis; nothing reads it at runtime. Rows written before the migration stay NULL. No grant change: the paper role already has table-level SELECT and INSERT. Apply with the Pi migration procedure; the runtime code that writes it needs the column, so apply the migration before deploying the code.

Since 2026-12-30 `review_context.news` (no schema change) holds the news log of the review: `fetchedAt`, `feeds` (source, ok, items), and `matched` headlines for watched coins from the last 6 hours (symbol, via, source, title, publishedAt, ageMin), or null when the log is off or failed. `news.arm` (NEWS, CONTROL, LOG or OFF) and `news.shown` (headlines shown to the model) record the news experiment; an AI entry signal whose thesis starts with `[news]` (after an optional `[experiment pick]`) is a buy where the model named a headline as a reason. No schema change; see docs/AI_TRADER_FLOW.md.

`raspberry-pi/migrations/phase-8.39-market-phase-audit-reason.sql` adds `MARKET_PHASE_RISK_OFF` to the `AI_Crypto_Bot_Paper_Execution_Audit_reason_valid` constraint (a BUY of Trend Pullback or Squeeze Breakout skipped because the AI review calls the market RISK_OFF). No new table, no data change, no grant. The market phase itself lives in the existing `AI_Crypto_Bot_AI_Trader_Runs.review_context` jsonb (`marketPhase`), no schema change. Applied on the Pi as the schema owner (`sudo -u postgres psql`, one transaction) and verified with `pg_get_constraintdef`; see docs/OPERATIONS_LOG.md.
