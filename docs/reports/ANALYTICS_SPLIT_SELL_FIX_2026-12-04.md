# Analytics Split-Sell and Quantity Precision Fix

## Finding

The ALGO-EUR position had one BUY for `2688.341112205161` units and two SELL ledger rows for `1344.170556102580` and `1344.170556102581` units. PostgreSQL quantities reconcile exactly, and the position is closed. JavaScript quantity subtraction nevertheless left a `2.2737367544323206e-13` residue, which Analytics misclassified as an unpaired BUY and an open trade without a position.

Analytics also counted each SELL row as a separate closed trade, even when both were exit legs for the same position.

## Changes

- Use a quantity-scale-aware floating-point tolerance when matching BUY and SELL quantities for hold-time and data-quality calculations.
- Aggregate SELL outcomes sharing a `position_id` into one trade sample for closed-trade counts, win/loss/breakeven rates, per-symbol trade counts, and best/worst trade. Rows without a position ID remain separate samples.
- Continue summing realized P&L and fees from every SELL ledger row.
- Increment the Analytics calculation version to `phase-11.2`.
- No database schema, production data, or trading behavior changes.

## Verification

- `node --test raspberry-pi/tests/dashboard-analytics.test.mjs raspberry-pi/tests/dashboard-repository.test.mjs raspberry-pi/tests/analytics-history.test.mjs` — passed (29 tests).
- `git diff --check` — passed.

## Rollout

The operator reports that the `phase-11.2` Analytics fix was deployed to the Raspberry Pi runtime on 2026-12-04. The deployed build and post-rollout production behavior have not been independently verified from this workspace.

A follow-up now extends position-level SELL grouping to Dashboard, Portfolio, and Trade History counts and win/loss statistics. History still displays every execution row and paginates by execution-row count. This follow-up is local; Pi API and static dashboard rollout are pending.

Follow-up verification: `node --test raspberry-pi/tests/dashboard-repository.test.mjs tests/dashboard.test.js tests/portfolio.test.js tests/trade-history.test.js` passed (53 tests); `git diff --check` passed.
