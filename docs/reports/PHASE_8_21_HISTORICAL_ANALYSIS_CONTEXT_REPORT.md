# Phase 8.21 Historical Analysis Context Report

**Status:** Implemented; the operator reports the Raspberry Pi migration and
runtime rollout completed on 2026-12-03.
**Trading impact:** No entry, exit, position-sizing, fee, slippage, cooldown,
drawdown, or emergency-stop rules were changed.

Production evidence in this update is based on terminal output and query
results supplied by the operator. The workspace did not independently connect
to the production database.

## Objective

Persist enough time-bound context to connect strategy outputs, market
conditions, execution attempts, candle coverage, and position-exit outcomes
for later comparisons across the three paper strategies.

## Implementation

- Added the append-only `AI_Crypto_Bot_Analysis_Runs` lifecycle with a unique
  run UUID, active strategy names/versions, watched-market universe, counts,
  terminal status, safe failure code, and SHA-256 fingerprint of the
  strategy/execution source set.
- Added `AI_Crypto_Bot_Analysis_Run_Decisions` so a deterministic decision can
  be linked to more than one run without changing decision identity or
  deduplication behavior.
- Stored decision-time market price, snapshot timestamp, and bid/ask when
  available on AI decisions. Stored corresponding execution-time snapshot
  fields and the originating analysis-run ID on every evaluated directional
  BUY/SELL attempt, including skipped and duplicate outcomes.
- Extended market snapshots to retain provider bid/ask when supplied. Missing
  quotes remain `NULL`; invalid or crossed quotes are rejected.
- Added `AI_Crypto_Bot_Candle_Gaps` with symbol, interval, half-open time range,
  observation condition, optional known cause, retry schedule, and resolution
  time. Gap detection covers missing intervals during incremental catch-up and
  the initial bootstrap response window. Gaps are retried and resolved only
  when the expected candle timestamps are present; candles are never
  synthesized. Unknown causes remain `NULL`.
- Added `AI_Crypto_Bot_Paper_Exit_Evaluations` for per-position `NO_ACTION`,
  `SKIPPED`, and `EXECUTED` outcomes, including the exit assessment, triggering
  candle, market snapshot, strategy version, and trade link when executed.
- Updated database preflight contracts and the operator migration runbook.
  Provenance tables are planned without expiry; the retention planner still
  performs no deletion.

The strategy fingerprint identifies a source-code set, not a Git commit, Node
runtime, configuration, or exchange-data revision. Quote snapshots are
timestamped latest ticker marks, not tick history or guaranteed executable
fills. Recorded 1m candles improve later exit review but cannot recover
intra-candle price ordering.

## Database migration and rollout

The additive migration is
[`phase-8.21-historical-analysis-context.sql`](../../raspberry-pi/migrations/phase-8.21-historical-analysis-context.sql).
It creates four prefixed tables, adds context columns/constraints, and grants
scoped access to distinct dashboard, ingestion, AI, and paper database roles.
The existing Pi database remains the production source of truth.

The operator reports stopping the runtime, verifying a backup, configuring the
four existing role names in migration session settings, applying the migration,
verifying the schema/grants, and starting the matching runtime. The reported
backup was `/home/eric/ai_crypto_bot_store-before-migration-20261203T193805Z.dump`;
`pg_restore --list` succeeded. The migration output ended in `COMMIT`. The
operator then confirmed the four new tables and effective grants: dashboard
read, ingestion gap insert/update, AI run/link writes, and paper exit insert
were present, while paper exit table SELECT was absent.

The reported `runtime_started` event showed `database:"connected"`,
`contracts:"valid"`, 24 required tables, and 101 enabled markets. The first
post-migration cycle completed at `2026-12-03T19:45:00Z`, with analysis,
paper trading, and position-exit stages completed. Ingestion was partial:
Bitvavo returned HTTP 400 or missing market data for IQ-EUR, ADX-EUR, and
IKA-EUR. The cycle recorded no trades and no open positions. Persisted
analysis-run persistence was subsequently checked by an operator-shared
read-only query. It returned run
`b0899d1d-7cf0-4940-ab8d-fc079453cbbb`, status `COMPLETED`, strategy hash
`dd0e3980b638d740c53d0080152ea558deb50bd3df3864d6e186548895635b10`, three
strategy versions, 101 analyzed markets, 303 generated decisions, 297 newly
stored decisions, and 303 linked decisions. The six-row difference is
consistent with deterministic decision deduplication: the repository counts
new inserts as stored, verifies matching existing decision payloads, and
links both new and existing decisions to the run. This confirms persisted run
and link rows in the operator-provided query output; it is not an independent
workspace database query.

## Subsequent watched-market update

On 2026-12-03, the operator reported adding 58 EUR markets that passed a
20-day median-turnover screen of at least €100,000 and disabling the
unavailable IQ-EUR, ADX-EUR, and IKA-EUR entries. The operator's follow-up
query returned 156 enabled watched markets, zero of those three invalid
markets enabled, and all three disabled. This is operator-provided database
evidence, not an independent query from this workspace. The turnover screen
does not establish token quality or profitability, and the query did not
verify post-update ingestion or sufficient candle history for the new markets.

## Validation

The targeted tests were run from the repository root:

```powershell
node --test 'raspberry-pi\tests\ai-analysis.test.mjs' 'raspberry-pi\tests\ai-analysis-repository.test.mjs' 'raspberry-pi\tests\market-data-ingestion.test.mjs' 'raspberry-pi\tests\market-ingestion-repository.test.mjs' 'raspberry-pi\tests\paper-trading-service.test.mjs' 'raspberry-pi\tests\paper-trading-repository.test.mjs' 'raspberry-pi\tests\paper-trading-reset.test.mjs' 'raspberry-pi\tests\runtime-cycle.test.mjs' 'raspberry-pi\tests\contract-validation.test.mjs' 'raspberry-pi\tests\paper-trading-contract.test.mjs' 'raspberry-pi\tests\strategy-fingerprint.test.mjs'
```

**Result:** passed, 131 tests, 0 failures. The Phase 8.21 migration was
executed by its local PGlite test, not against production PostgreSQL.
`git diff --check` also passed. No full repository suite or build was run.
The operator-reported production rollout above occurred after those local
checks; it does not change what the test results establish.

## Files changed

- `raspberry-pi/migrations/phase-8.21-historical-analysis-context.sql`
- `raspberry-pi/src/services/strategy-fingerprint.mjs`
- AI analysis, market ingestion, paper trading, runtime-cycle, and database
  contract modules under `raspberry-pi/src/`
- Focused runtime, repository, contract, ingestion, and strategy-fingerprint
  tests under `raspberry-pi/tests/`
- `docs/DATABASE.md`, `docs/ARCHITECTURE.md`, `docs/STRATEGY_CHANGELOG.md`,
  `README.md`, `ROADMAP.md`, and the Pi migration runbook
