# Analytics HTTP 503 Investigation

Date: 2026-12-04
Scope: one request-ID-correlated Analytics failure, read-only production schema
and query-plan inspection, and a local performance correction.

## Finding

The Analytics request failed inside the Pi API while reading its decision
summary. The user-provided Pi journal lines for request
`43363d33-9fed-4ea3-90ad-f7d699f53f5a` recorded `POSTGRES_READ_FAILED` and HTTP
503. A second Analytics request at 11:57:37 local time failed the same way.
The low-level journal event contained no PostgreSQL SQLSTATE or client error
code, so its exact exception message was not available.

The matching production query plan reproduced a strong cause: the existing
materialized-CTE implementation executed in **7,967 ms**, read 9,762 shared
blocks, and spilled temporary data (18,326 blocks read and 1,666 written).
The API request itself returned 503 after 7,356 ms. Runtime configuration
defines a 5,000 ms default PostgreSQL query timeout, although the Pi's
environment override was not independently inspected. These measurements make
the decision-summary query exceeding its client timeout the likely root cause.

The live database contained approximately 185,000 decision rows (96 MB heap,
218 MB total relation size). The required Analytics tables and columns were
present, so the evidence does not indicate a missing Phase 8 schema object.
`pg_stat_statements` was not installed, limiting retrospective per-query
timing evidence.

## Change

The decision summary now uses PostgreSQL `GROUPING SETS` to compute all
existing dimensions in one aggregation pass. On the same production dataset,
the new read-only query plan completed in **4,462 ms** and reported no
temporary-file I/O. It preserves the API's existing dimensions and labels.

That result is still close to the code's 5-second default. The additive
[Phase 8.22 migration](../../raspberry-pi/migrations/phase-8.22-analytics-decision-summary-index.sql)
therefore adds a covering index on `created_at` including the five columns
used by the summary. PostgreSQL 17.11 is installed on the inspected database.
The migration has been tested with PGlite, but has **not** been applied to the
Pi.

## Status and limits

- The Analytics code and Phase 8.22 migration are local changes only.
- No production write or schema migration was performed.
- No Pi runtime deployment or Vercel deployment was performed for this fix.
- The operator-reported earlier Pi Analytics reliability change is separate;
  it does not include this newly identified query optimization.
- The dashboard screenshot already displays filesystem usage as
  **10.3 GB used · 30.9 GB total**. The disk-size rendering itself is working
  in the supplied image.
- Once the migration and matching runtime code are operator-deployed, verify
  that Analytics returns HTTP 200 and compare its response time and request
  logs. Do not raise the global query timeout as a substitute for reducing
  this read's cost.

## Validation performed

- Read-only production schema inspection: all referenced Analytics tables and
  columns exist.
- Production query-plan comparison: old query 7,967 ms with temporary I/O;
  optimized query 4,462 ms without temporary I/O.
- Focused local repository tests: 16 passed.
- Phase 8.22 PGlite migration test: 1 passed.
