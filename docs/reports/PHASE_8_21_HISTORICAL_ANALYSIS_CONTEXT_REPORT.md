# Phase 8.21 Historical Analysis Context Report

**Status:** Implemented locally; the Raspberry Pi migration and runtime rollout
have not been performed.  
**Trading impact:** No entry, exit, position-sizing, fee, slippage, cooldown,
drawdown, or emergency-stop rules were changed.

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

The operator must stop the runtime, make and verify a backup, configure the
four existing role names in migration session settings, apply the migration,
verify the schema/grants, install the matching runtime, and confirm a healthy
cycle. No production query, migration, write, deployment, or service restart
was performed as part of this implementation.

## Validation

The targeted tests were run from the repository root:

```powershell
node --test 'raspberry-pi\tests\ai-analysis.test.mjs' 'raspberry-pi\tests\ai-analysis-repository.test.mjs' 'raspberry-pi\tests\market-data-ingestion.test.mjs' 'raspberry-pi\tests\market-ingestion-repository.test.mjs' 'raspberry-pi\tests\paper-trading-service.test.mjs' 'raspberry-pi\tests\paper-trading-repository.test.mjs' 'raspberry-pi\tests\paper-trading-reset.test.mjs' 'raspberry-pi\tests\runtime-cycle.test.mjs' 'raspberry-pi\tests\contract-validation.test.mjs' 'raspberry-pi\tests\paper-trading-contract.test.mjs' 'raspberry-pi\tests\strategy-fingerprint.test.mjs'
```

**Result:** passed, 131 tests, 0 failures. The Phase 8.21 migration was
executed by its local PGlite test, not against production PostgreSQL.
`git diff --check` also passed. No full repository suite or build was run.
No production migration, query, deployment, or service restart is claimed.

## Files changed

- `raspberry-pi/migrations/phase-8.21-historical-analysis-context.sql`
- `raspberry-pi/src/services/strategy-fingerprint.mjs`
- AI analysis, market ingestion, paper trading, runtime-cycle, and database
  contract modules under `raspberry-pi/src/`
- Focused runtime, repository, contract, ingestion, and strategy-fingerprint
  tests under `raspberry-pi/tests/`
- `docs/DATABASE.md`, `docs/ARCHITECTURE.md`, `docs/STRATEGY_CHANGELOG.md`,
  `README.md`, `ROADMAP.md`, and the Pi migration runbook
