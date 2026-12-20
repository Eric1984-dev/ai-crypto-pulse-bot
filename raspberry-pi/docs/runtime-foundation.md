# Raspberry Pi runtime, API, ingestion, AI, and paper trading

## Scope and ownership

The package is an isolated Node.js runtime for the existing Raspberry Pi PostgreSQL database. The Phase 4 API remains read-only. Phase 5's one-shot Bitvavo ingestion and Phase 6's one-shot AI command remain available for explicit operation; Phase 7 also wires them into the long-running Node.js runtime with paper-only trade processing.

The runtime uses only the existing `AI_Crypto_Bot_Watched_Markets` universe and existing PostgreSQL tables. The paper worker applies stored AI decisions and the current versioned PAPER exit policy; it does not invoke the experimental shadow-exit evaluator, database AI, or exchange order functions. For v3 positions, closed 1-minute candles drive stop and partial-exit triggers, while closed 4-hour candles provide ATR for trailing stops. The worker updates persisted high-water/stop state. The API, ingestion, AI, and paper-trading roles are separately validated; the latter three use bounded worker connections. No schema creation, migration, seed, live trade, or private exchange API is performed by the runtime.

## Lifecycle and database access

1. Parse configuration, enforce loopback binding and `ENABLE_LIVE_TRADING=false`.
2. Create the API pool (two connections maximum), acquire the exclusive PostgreSQL session advisory lock, and validate the API contract.
3. Validate ingestion and AI identities/contracts with one short-lived connection each. Open a one-connection paper writer pool and validate its exact existing-table grants.
4. Require the singleton status row. A leftover `ANALYZING` state is changed to `ERROR`; `STOPPED` is never cleared automatically.
5. Start the API and an in-process scheduler. UTC cycles run every five minutes and do not replay missed slots. The API pool is capped at two connections including its reserved owner-lock connection, the paper pool at one, and the sequential worker pool at one; total concurrent PostgreSQL connections remain at most four.
6. Each cycle ingests due candles without writing market snapshots, services any pending position-exit check, performs a snapshot-only refresh immediately before AI analysis, then runs paper trading (including the active position-exit policy) and a non-destructive retention plan. A failed candle-ingestion or snapshot-refresh stage skips dependent downstream stages; safely partial per-market ingestion can continue to AI, where stale snapshots remain blocked.
7. On `SIGINT` or `SIGTERM`, stop scheduling, wait up to 120 seconds for the active cycle, preserve `STOPPED`, set status to `IDLE` only when safe, release the lock, and close pools.

The `npm run ingest:market-data -- --intervals=...` command separately validates the existing ingestion contract, reads enabled watched markets, and runs one snapshot/candle pass. It uses no Vercel function, HTTP trigger, external scheduler, or `systemd` timer. Each write uses an explicit `BEGIN READ WRITE` transaction; API repositories continue to use `BEGIN READ ONLY`. No write targets the watched-market table. Database/provider failures are logged with safe codes; credentials and raw error details are never logged.

### Backend ERROR push alerts

When a runtime cycle successfully persists agent status `ERROR`, the Pi sends
one OneSignal push for that failure episode. Consecutive failed cycles do not
repeat the alert; a successfully completed cycle rearms it. On startup, an
already-persisted `ERROR` status or interrupted active/analyzing state also
produces an alert. Messages contain only the stage, safe error code, and time.
OneSignal delivery is best-effort and does not alter runtime/trading outcomes;
there is no durable retry queue, and restarting while status remains `ERROR`
can produce another alert. The existing Settings subscription covers both
these alerts and committed paper-trade notifications.

### Operator-managed database tunnel

For local PostgreSQL diagnostics, the operator can open the SSH tunnel documented in the [database guide](../../docs/DATABASE.md). Once open, the Raspberry Pi database is reachable from the development machine at `localhost:5433` using the existing database configuration. The assistant must not start or stop the tunnel; if it is unavailable, ask the operator to open it. Use read-only queries by default, and require explicit authorization before production writes or migrations.

## Phase 7 scheduler and paper trading

The internal scheduler aligns to five-minute UTC slots. It requests due candles on the current defaults: `1m` every five minutes, `5m` every fifteen minutes, `15m` every thirty minutes, `1h` hourly, `4h` every four hours, and `1d` daily, then refreshes snapshots immediately before analysis. The `1h`, `4h`, and `1d` active production cadences were not independently verified; confirm them against the external scheduler before cutover. Missed slots are skipped; bounded ingestion checkpoints advance only during later normal cycles.

Decisions on a market snapshot older than 15 minutes are recorded as `STALE_MARKET_DATA`. The stricter Mean Reversion and Inventory Scalper limits were removed with those strategies on 2026-12-14. Each AI run logs snapshot age (average, p95, and maximum) plus its `STALE_MARKET_DATA` decision count; each completed runtime cycle logs candle-ingestion and final snapshot-refresh durations and repeats the stale-decision count. These measurements distinguish slow candle ingestion from a slow final snapshot pass. The refresh ordering restores data eligibility only and is not evidence of profitable trades.

A process-level session advisory lock (`882018082`) prevents a second runtime instance and is checked at pipeline-stage boundaries. Losing the lock stops further scheduling. Paper runs also take a separate transaction-level lock (`882018081`) and persist a deterministic idempotency key for each portfolio/decision pair. BUY sizing and SELL accounting keep numeric arithmetic in PostgreSQL. The runtime honors confidence, position count/size, cooldown, market freshness, daily/portfolio drawdown, emergency stop, fees, and slippage rules. It never uses an authenticated Bitvavo API.

### Paper-only strategy scoring update (2026-11-16)

The Raspberry Pi AI engine applies a 20-point penalty to Market Strength and confidence when the 1h and 1d trends do not establish the same non-sideways direction. Alignment affects scoring but is not a hard AI BUY-label gate. The paper executor separately requires explicit alignment before opening a position. The existing ATR-based average volatility penalty is capped at five confidence points. These changes do not alter the executor confidence threshold of 70, sizing, position/cooldown limits, drawdown protections, emergency stop, or exit rules. The AI signal floor remains 65. Historical replay figures are preliminary and have not been independently reproduced; this runtime-foundation note describes the earlier rollout stage and is not evidence of the current Pi build.

The retention service creates a plan for candle and AI-decision age cutoffs but issues no `DELETE` or other data-removal statement. Its deletion flag remains false until a separately authorized implementation changes that policy.

### Latest-decision lookup performance (2026-11-16)

The paper worker selects the latest stored decision for each enabled watched market. A read-only production `EXPLAIN ANALYZE` of the former `DISTINCT ON` query scanned about 55,000 decision rows, spilled sort data to disk, and took 3.62 seconds; the Pi's then-reported `PG_QUERY_TIMEOUT_MS` was 5,000 ms. The local implementation now performs one bounded `LATERAL` lookup per enabled market using the existing `(symbol, created_at DESC, id DESC)` index. No schema migration or permission change is needed. Separately, following later operator-shared 5-second transaction timeouts, the code default and `.env.example` now use 10,000 ms. The operator reports setting the Pi's explicit `.env` override to 8,000 ms as a middle ground; the effective runtime value and post-change behavior are not independently verified. This is a bounded temporary tolerance, not a storage fix.

### Candle-query performance (2026-11-16)

The Market Scanner requests the newest 35 daily and 12 hourly candles for each enabled watched market. Its previous `ROW_NUMBER()` query read and sorted every stored candle in the requested interval before discarding older rows. The repository now uses one bounded `LATERAL` index lookup per enabled requested market and keeps the existing response ordering and per-market limits.

Candle ingestion now obtains each market/interval checkpoint with one descending index lookup and `LIMIT 1`, instead of aggregating `MAX(timestamp)` across every historical candle in the batch. A market with no candle history still has no checkpoint and follows the existing bounded bootstrap path. Both changes use the existing `(symbol, interval, timestamp)` key; they add no table, index, function, permission, API route, or dependency.

The pre-rollout, read-only production plan comparison used warm-cache `EXPLAIN ANALYZE`:

| Query | Previous form | Bounded per-market form |
|---|---:|---:|
| Scanner, 1d; 101 markets, 35 each | 15,110 rows scanned; 3,535 returned; 199 ms | 3,535 rows returned; 53 ms |
| Scanner, 1h; 101 markets, 12 each | 18,490 rows scanned; 1,212 returned; 218 ms | 1,212 rows returned; 29 ms |
| 1m checkpoint, first five active markets | 14,401 rows scanned; 5 checkpoints; 53 ms | 5 index lookups; 5 checkpoints; 2 ms |

These are single read-only samples, not cold-cache benchmarks or post-deployment guarantees. The new SQL has local PGlite regressions for enabled/disabled markets, duplicate requested symbols, interval isolation, latest-N bounds and ordering, and missing candle history. The tests do not verify the live Pi query plan or production results.

Expected benefit is lower history-reading and sorting work as candles accumulate. The main correctness risk is changing which candles are returned or how missing markets are handled; the local tests check those semantics. After an operator-managed Pi rollout, verify scanner rankings and runtime health, then compare the deployed plans and query latency under representative load. No production migration, write, or deployment was performed for this change.

The systemd sample is `deploy/cryptopulse-runtime.service`. systemd starts and restarts the single Node service; it is not a timer and does not trigger pipeline cycles.

## Read-only repositories and result bounds

| Repository | Existing table(s) | Bound |
|---|---|---:|
| Watched markets | `AI_Crypto_Bot_Watched_Markets` | At most 500 enabled markets; overflow fails closed. |
| Market data and candles | `AI_Crypto_Bot_Watched_Markets`, `AI_Crypto_Bot_Market_Data`, `AI_Crypto_Bot_Candles` | At most 500 snapshots and 500 candles; one market query is constrained to an enabled symbol. |
| AI decisions | `AI_Crypto_Bot_AI_Decisions` | Most recent 5 for dashboard foundation; repository hard cap 100. |
| Runtime status | `AI_Crypto_Bot_Status` | At most one singleton row. |
| Shadow exits | `AI_Crypto_Bot_Shadow_Exit_Scenarios`, `AI_Crypto_Bot_Shadow_Exit_Events` | Up to 350 scenario rows, with up to 10 latest events per scenario; dashboard queries are read-only and optional failures are reported independently. |
| Ingestion snapshots | `AI_Crypto_Bot_Market_Data` | Upsert the latest snapshot for each existing symbol; the existing unique symbol key prevents snapshot history. |
| Ingestion candles | `AI_Crypto_Bot_Candles` | At most 500 fetched candles per market/interval and 100 stored rows per write chunk. |
| Ingestion failure events | `AI_Crypto_Bot_Scanner_Events` | Best-effort, bounded event inserts for missing/invalid provider data and persistence failures. |

Market-list ordering is database-defined as `priority ASC, symbol ASC`. The application does not consult `config/markets.js`, a hardcoded symbol list, or any fallback market configuration.

## API endpoints

All data endpoints use the existing authentication middleware and return the common `{ "data": ... }` wrapper on success. Query parameters not declared by an endpoint, repeated parameters, invalid symbols/intervals/limits, and disabled/untracked symbols are rejected.

| Method and path | Behavior |
|---|---|
| `GET /api/v1/markets` | Returns `{ "data": { "count": n, "items": [...] } }` for enabled watched-market rows. |
| `GET /api/v1/market?symbol=BTC-EUR&interval=1m&limit=200` | Returns the existing market shape: `symbol`, `interval`, `marketData` (nullable), `candles` (newest first), and `refreshStatus: "read-only"`. Defaults are `1m` and `200`; supported intervals are `1m`, `5m`, `15m`, `1h`, `4h`, `1d`; the maximum candle limit is 500. Missing/malformed symbol is `400`; disabled and nonexistent symbols both return `404 MARKET_NOT_TRACKED`. |
| `GET /api/v1/dashboard-data` | Returns portfolio and current dashboard data, plus up to 350 shadow-exit scenario rows grouped by position and the latest 10 events per scenario. It includes open positions awaiting their first fresh mark and tracked positions closed within 30 days. Shadow data failures return `shadowExitScenarios.status: "UNAVAILABLE"` without hiding actual portfolio data. |
| `GET /api/v1/agent-status` | Returns `{ "data": { "status": "ACTIVE\|ANALYZING\|IDLE\|STOPPED\|ERROR" } }`; missing or unknown status is `null`. |
| `GET /api/v1/market-summary` | Returns stored active/data-bearing counts, market snapshot items, `refreshedAt`, and `refreshStatus: "read-only"`. No scanner rankings or refresh is performed. |

An empty result is represented by the real empty/null stored state (for example `candles: []`, `marketData: null`, or `status: null`). It is not replaced with synthetic trading/dashboard values. The `market-summary` scanner-ranking subtree is deliberately absent: ranking logic is not migrated in this phase, and no candle history is currently present. This API has not been wired into the existing frontend.

## Market-data ingestion

### Provider and market source

- The provider adapter uses only public `https://api.bitvavo.com/v2` GET endpoints: `/ticker/24h` and `/{symbol}/candles`.
- No API key, private account endpoint, or exchange order endpoint is used.
- Each run obtains the complete enabled market list from `public."AI_Crypto_Bot_Watched_Markets"` in priority/symbol order. No market catalog, seed, config list, or symbol fallback is consulted. Existing market rows are never written.
- Ticker payloads are capped at 2,000 entries and 2 MiB. Each candle request is capped at 500 rows and 2 MiB, with an 8-second timeout.

### Batching, checkpointing, and storage

- Every enabled market is processed. A batch contains at most five markets; 102 markets therefore require 21 batches per interval.
- Candle intervals remain sequential. Up to two market batches run concurrently, with at most five per-market workers in each batch (ten provider requests in flight at most). Public Bitvavo requests are paced to at most 180 rate-limit points per minute, below the documented default 1,000-point/minute unauthenticated allowance. Single-market ticker and candlestick requests cost one point each; the all-ticker request costs 25. Provider fetching remains concurrent, while all candle-ingestion repository operations (checkpoint/gap reads and writes) share one serialized queue for the one-connection worker pool. After fetching, validated candle rows for each five-market batch are grouped into one repository upsert; SQL statements remain capped at 100 rows. Candle upsert, gap recording/retry/resolution statements, and their transaction boundaries use a bounded 15-second minimum client timeout, preserving any longer configured timeout. Unchanged unresolved gap observations do not rewrite their rows more often than hourly; changed gap metadata applies immediately. Existing gaps are resolved once per batch. A non-fatal grouped-upsert failure falls back to isolated per-market upserts. Unchanged OHLCV values remain no-op conflicts while provider corrections are retained. The two-batch ceiling is active in Pi commit `897284c`; the query-timeout and gap-write-coalescing follow-up awaits operator rollout and cycle-duration verification.
- `market_candle_batch_completed` includes batch wall time, p50/p95/max provider-request duration, and `databaseTimings` by operation. Each database timing reports queue wait and repository-operation duration; it is not SQL-only timing. Provider-request duration includes local rate-limit queueing and response parsing. Compare these fields with batch wall time and `runtime_cycle_completed.candleIngestionDurationMs` to locate remaining latency. The five-minute cycle is not guaranteed by this optimization; verify the active Pi build and measured duration after operator-managed rollout.
- When a market/interval has no stored checkpoint, ingestion bootstraps at most the latest 150 candles, matching the AI engine's per-interval read limit. Existing history resumes from its stored checkpoint and retains a separate catch-up request limit of 500 candles; longer gaps require a later run. Checkpointing, closed-candle validation, interval alignment, and idempotent upserts remain unchanged, and no existing candle rows are modified by this limit change.
- All six intervals are supported: `1m`, `5m`, `15m`, `1h`, `4h`, and `1d`. The CLI requires an explicit interval selection. `--intervals=all` may produce up to 612 candle API requests for 102 markets (plus the single ticker request), and a first pass can store up to 91,800 candle rows. Operators should begin with selected intervals and measure Pi resource use.
- Candle writes update a matching `(symbol, interval, timestamp)` row or insert it. The standard path uses the existing unique key. If that legacy constraint is absent, a bounded transaction obtains a table write lock, updates matching rows, and inserts only keys not already present; no table or constraint is created. Duplicate keys already present in an inconsistent database are not deleted or repaired.
- The existing snapshot table has a unique `symbol` key and stores one latest row per market. The ingestion command updates that row, so persistent snapshot history is not available without a prohibited schema change.
- Bitvavo errors or invalid data for one market do not discard successful markets. A 429 or provider-wide 5xx stops queued requests for the affected interval/run; existing stored rows remain unchanged. Database connection/permission failures stop further persistence and make the command exit non-zero.

### Validation and role findings

- API startup retains its strict read-only contract.
- Ingestion performs a separate read-only preflight. It warns—but does not stop—on missing legacy constraints and write-capable table/sequence grants, and does not require PostgreSQL runtime functions. It still requires the existing tables/columns, correct database identity, safe role properties, and `INSERT`/`UPDATE` capability on the existing snapshot and candle tables. Table ownership remains rejected by default; `INGESTION_ALLOW_TABLE_OWNER=true` explicitly permits ownership of known project tables for ingestion only, with a warning. The API's read-only contract is unchanged.
- The ingestion command may use the paired `INGESTION_DATABASE_USER` and `INGESTION_DATABASE_PASSWORD` settings, leaving the API's `DATABASE_USER` read-only. If those optional settings are absent, it uses `DATABASE_USER`; the API's strict read-only preflight will not accept that writer identity. Owner opt-in requires the separate ingestion identity and cannot fall back to `DATABASE_USER`.
- The one-shot AI analysis command requires separate `AI_DATABASE_USER` and `AI_DATABASE_PASSWORD` credentials. Its non-owner role may read the five existing runtime read-contract tables and insert into `AI_Crypto_Bot_AI_Decisions`; it may not update, delete, truncate, own project tables, or write other tables. The command is not started by the API runtime and does not schedule future analysis.
- Writes use only parameterized SQL against existing market-data, candle, and best-effort scanner-event tables. No `CREATE`, `ALTER`, `DELETE`, `TRUNCATE`, market-list update, or project runtime-function call is issued.
- Ingestion is not scheduled or started by `npm start`; running the one-shot command is an explicit operator action.

## Security

- The API binds only to loopback; do not expose it through a public proxy or tunnel.
- The default authentication provider denies access. Data routes therefore return `401` until a trusted provider is injected; provider integration, OIDC, login, registration, password reset, and session creation remain outside scope.
- CORS defaults to an empty exact-origin allowlist. HTTPS origins or loopback HTTP origins can be configured, but wildcard origins are rejected.
- Unsafe methods require an exact allowed Origin and a session-bound CSRF token; this phase registers only GET data routes.
- Request validation rejects unknown/repeated query keys; error responses contain only a safe code, generic message, and request ID.
- Security headers and `Cache-Control: no-store` are applied. Rate limiting uses socket peer addresses and does not trust forwarded headers.

## Validation and limitations

Tests use local PostgreSQL mocks and an injected trusted identity for successful data-route calls. They assert read-only transaction boundaries, explicit `SELECT` columns, parameterized limits/values, disabled-market filtering, empty-result behavior, bounded failures, and the absence of writes. Tests do not independently verify the live Pi database, network connectivity, Node.js ARM compatibility, or Pi resource headroom.

Market-ingestion tests additionally cover the 102-market/21-batch model, all supported intervals, checkpoints, request and write bounds, duplicate protection, and per-market failure isolation. An ephemeral PGlite integration check exercised snapshot/candle upsert and the no-unique-constraint fallback; it did not connect to or alter the Raspberry Pi database.

No Supabase calls were added to the Raspberry Pi package. Existing Vercel/Supabase endpoints remain unchanged until a separately approved dashboard-cutover phase. Authentication, real Pi endpoint access, scanner ranking, full dashboard parity, scheduler integration, and production validation remain open.
