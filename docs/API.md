# API Architecture

## Active dashboard bridge

The browser uses same-origin Vercel functions so the `__Host-cp_session` cookie can be forwarded without exposing the Pi session token, password hash, or database credentials. Vercel does not read or write application tables.

| Browser route | Behavior |
|---|---|
| `POST /api/auth-session` | Forwards credentials to `POST /api/v1/auth/login`; the Pi validates the configured username and bcrypt hash and returns the secure session cookie. |
| `GET /api/auth-session` | Forwards `GET /api/v1/auth/session` using the session cookie. |
| `DELETE /api/auth-session` | Forwards logout with the session cookie, exact Origin, and CSRF token. |
| Protected page routes | `/dashboard`, `/portfolio`, `/scanner`, `/analytics`, `/recommendations`, `/history`, `/exports`, `/settings`, and `/admin` are served through `/api/protected-page` after Pi session verification. |
| `GET /api/dashboard-data?path=<encoded-path>` | Forwards an authenticated request to an allowlisted Pi `/api/v1/` path on `CRYPTOPULSE_RUNTIME_API_ORIGIN`. |

The proxy accepts exactly one `path` query parameter and rejects missing, duplicate, or non-versioned paths. A direct legacy query such as `/api/dashboard-data?view=analytics` is not supported; the `view` belongs in the encoded Pi path, for example `/api/v1/dashboard-data?view=analytics`.

The only Vercel function files are `api/auth-session.mjs`, `api/protected-page.mjs`, and `api/dashboard-data.mjs` (3 of the Hobby limit of 12). `vercel.json` protects page routes and configures static hosting; it declares no Cron jobs.

## Raspberry Pi API

The Pi runtime is the sole application API and validates the session, request, and database access. The dashboard reads these route groups:

| Route | Purpose |
|---|---|
| `POST /api/v1/auth/login` | Single-admin login. |
| `GET /api/v1/auth/session` | Session validation and CSRF-token retrieval. |
| `DELETE /api/v1/auth/session` | CSRF-protected session revocation. |
| `GET /api/v1/health/live` and `/api/v1/health/ready` | Public liveness/readiness checks. |
| `GET /api/v1/dashboard-data` | Portfolio, positions, recent trades, decisions, snapshots, current system data, near-buy markets, and bounded shadow-exit scenarios/events retained for historical export. `recentTrades.count` is the total number of recorded BUY and SELL execution rows; `recentTrades.tradeCount` counts each BUY row and one grouped SELL outcome per `position_id` (SELL rows without a position ID remain separate); `recentTrades.items` contains only the latest five individual execution rows by default. Each `openPositionAiStatus.latestAiDecision` includes the latest market decision's strategy name/version, reason, and strategy indicators so the dashboard can explain strategy-specific context. It is the latest signal for the market, not necessarily the signal that opened the position; paper BUY/SELL execution is separate and risk-checked. `nearBuyMarkets` contains symbols whose latest decision (at most 10 minutes old) is BUY or a qualified HOLD near the signal threshold; open-position markets are excluded. The dashboard does not display shadow-exit scenarios. Shadow data reports `UNAVAILABLE` independently if its read grant or tables are unavailable. |
| `GET /api/v1/dashboard-data?view=analytics` | On-demand analytics data, including `strategyFunnel`: one row per strategy version with BUY decision count, audited BUY attempts, executed entries, global/per-strategy position-limit blocks, one-position-per-market blocks, other skips, duplicates, current open positions, and positions closed in the selected period. Decision counts use decision creation time, attempt counts use audit evaluation time, closed positions use SELL-trade time and distinct position IDs, and open positions are current. Decisions, audit attempts, and closures can therefore differ at period boundaries. BUY decisions are recorded strategy signals, not necessarily unique opportunities. Global cycle skips before per-decision evaluation have no audit row and are not represented. The decision summary uses one `GROUPING SETS` aggregation pass; Phase 8.22 adds its supporting covering index. Apply the operator-managed migration before the matching runtime update; see the [503 investigation](reports/ANALYTICS_503_INVESTIGATION_2026-12-04.md). |
| `GET /api/v1/dashboard-data?view=trade-history` | Filtered and paginated execution rows. `totalCount` and `totalPages` describe individual BUY/SELL rows for pagination; `tradeCount` reports BUY entries plus distinct SELL position groups under the active filters. The closed/win/loss statistics aggregate SELL realized P&L by position ID; SELL rows without a position ID remain separate. |
| `GET /api/v1/dashboard-data?view=analysis-export-manifest` | Fixed `asOf` boundary, source definitions, row/file limits, active markets, paper-risk metadata, expected source/anchor counts, and format version for a full-history export. The current bundle format is `cryptopulse-analysis-export-v4`. |
| `GET /api/v1/dashboard-data?view=analysis-export-page&source=trades&asOf=<UTC timestamp>&cursor=<opaque>` | Authenticated bounded keyset page for one allowlisted export source; pages are read sequentially by the browser. `paperExecutionAttempts` pages export the system portfolio's complete per-evaluation directional BUY/SELL audit rows with `evaluated_at <= asOf` and a trade ID when available. Cursor timestamps preserve PostgreSQL microsecond precision, with symbol tie-breakers for anchor pages. `candleWindows` pages return up to ten trade anchors and their linked AI-decision anchors, and at most 1,200 unique candle rows, each with its page-local anchor timestamps. The browser deduplicates across pages and writes separate anchor-to-candle links. |

The analysis-export manifest's `riskSettings.strategyAllocations` reports the
mean-reversion €900/two-position reserve and the €1,100/seven-position
regular-strategy allocation. Mean-reversion entries report a 0.15% maker-fee
assumption; automatic exits use the existing 0.25% taker-fee and 0.10%
slippage model. The operator reports the Pi code update and Phase 8.24
migration; shared `psql` output confirms the exit-reason constraint. The
runtime's active state and API response have not been independently verified.
| `GET /api/v1/markets`, `/api/v1/market`, `/api/v1/market-summary` | Watched markets, market detail, and scanner rankings. |
| `GET /api/v1/agent-status` | Current agent status. |
| `GET /api/v1/monitoring` | Pi model, host boot time, main runtime service start time, scheduler, process, host, database, and the latest open-position exit-check summary. `runtime.lastCycle.cycleAt` is the scheduled cycle slot. `runtime.lastCycle.stageTimes.aiAnalysis` and `.paperTrading` provide bounded actual start/completion timestamps for those stages; this data is in memory and resets when the runtime restarts. `runtime.positionExitMonitor` is also in-memory and contains bounded status/time/count/reason data, including `DEFERRED` with its scheduled and deferred timestamps while a due check waits for a safe cycle boundary; it resets when the runtime restarts. |

Data endpoints require the single-admin session and return no-store responses. Dashboard reads make one bounded retry after HTTP 429 using the server's `Retry-After` header. The dashboard polls `/api/v1/monitoring` once per minute while visible so the activity strip can display completed and deferred exit-check status. When a one-minute check comes due during the full cycle, due slots are coalesced and the exit-only check runs at the next safe boundary between runtime stages; paper trading is never run concurrently. The monitoring view and Exports page resource panel both display the Raspberry Pi model first, followed by temperature, CPU, memory, and disk metrics from `system`. Disk capacity is returned in bytes: `system.disk.totalBytes` is total filesystem capacity and `system.disk.usedBytes` is total capacity minus filesystem free blocks. The dashboard displays used and total capacity in decimal GB (`1 GB = 1,000,000,000 bytes`) alongside the existing percentage; `availableBytes` can be lower than free space because it excludes filesystem-reserved blocks. The dashboard health summary shows `system.bootTime` and `system.serviceStartTime` on the right, with the service time directly below the host boot time. The boot time is derived from operating-system uptime; the service start time is derived from the runtime Node.js process uptime, which is the main process launched by `cryptopulse-runtime.service`. The model is read from `/proc/device-tree/model` and is nullable when that file is unavailable. Exports remains a protected page but is intentionally omitted from the primary navigation; its API behavior is unchanged. Neither page calls the retired Vercel archive-health handler. Current contracts and bounds are maintained in the [Pi API implementation](../raspberry-pi/src/api/).

The full-history export uses the existing `/api/v1/dashboard-data` route and the existing Vercel proxy function; it adds no serverless function or write endpoint. Format v4 includes the `paperExecutionAttempts` JSONL source, expected source counts, and decision/trade/unique-anchor/candle/link invariants in the saved manifest. Decisions JSONL always includes every decision through `asOf`; candle windows default to trade anchors and AI decisions linked to those trades, avoiding windows for every non-executed decision. A source is complete only when its row count matches the manifest and pagination has no repeated cursor or duplicate identity. The browser saves bounded JSONL parts and a manifest locally, honors `Retry-After` on rate limiting, and does not upload data to an AI service. The fixed `asOf` boundary does not create a transactionally consistent database snapshot. Audit export requires the operator-applied Phase 8.15 Pi migration; global cycle skips that occur before decision evaluation cannot be attributed to individual decisions.

## Retired API surface

The former Vercel Supabase Auth/PostgREST endpoints, external-scheduler endpoints, Admin Actions, and duplicate market/status endpoints have been removed from `api/`. There is no Supabase fallback in the active dashboard proxy. PostgreSQL migrations remain in the repository as historical schema provenance and local test fixtures; they are not API routes or deployment instructions.

The optional Pi-side archive CLI is a separate manual utility, not an API or trading dependency. Its Supabase source connection uses isolated archive-specific configuration documented under `archive-server/`.
