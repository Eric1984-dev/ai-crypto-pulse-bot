# Dashboard UX Review — 2026-12-04

## Scope

Reviewed the dashboard summary, activity strip, status and position panels, shared page navigation, and the existing monitoring/export API boundaries. This is a focused dashboard review, not Phase 14's full release validation.

## Findings and changes

- **Required metrics were hidden.** Open positions, available balance, AI decisions, paper trades, and tracked markets were inside a closed accordion. They are now visible with portfolio value, total and daily P&L, and win rate. Realized P&L and estimated open-position P&L remain under a clearly named detail section.
- **The one-minute exit check was not visible.** The activity strip now shows whether it is running, when it last checked, how many positions it checked, whether an automatic sale occurred, and plain-language skip/failure states. The note clarifies that this check can only evaluate positions already held and cannot open a trade. Its summary is exposed through the existing monitoring API as a bounded in-memory field; it is not persisted and is empty until the first check after a restart.
- **The current-position AI panel could be mistaken for the entry signal.** Its heading now identifies these as current signals for open positions. The existing description still clarifies that the latest market signal may differ from the signal that opened the position.
- **Exports crowded the main menu.** Its navigation link was removed from the shared menus. The protected page and existing API remain available at `/exports.html` for manual downloads; no export code or route was deleted.
- **Other dashboard panels were retained.** Recent trades, near-buy signals, current positions, strategy descriptions, emergency state, and the collapsed infrastructure details each serve distinct operational purposes and were not removed.

## Remaining UX opportunities

- The main dashboard does not show Market Scanner events. The Scanner page remains the dedicated view; adding an event feed would require a clear definition of which stored events qualify and how many to show.
- Strategy descriptions still use terms such as EMA, Donchian, and XSMOM. Consider adding short plain-language labels if the dashboard is intended for less technical users.
- A failed exit check is shown as “Check failed”; detailed diagnostics remain in runtime logs rather than exposing internal error text on the dashboard.

## Validation and limitations

- Focused dashboard, navigation, export-page, runtime-health, and bootstrap tests: **66 passed, 0 failed**.
- Monitoring API route integration test: **1 passed, 0 failed**.
- `git diff --check`: passed.
- A local integrated-browser layout check at an effective 375 CSS-pixel viewport found no horizontal overflow; all nine core metrics and five activity entries rendered. The preview had no runtime API/auth configuration, so live values were unavailable.
- No cross-browser/device matrix, accessibility audit with assistive technology, performance/load measurement, or production verification was performed. The operator subsequently reported the Pi monitoring/API changes deployed, but the active build and resource impact have not been independently verified. Static dashboard HTML/CSS/JavaScript still requires a separate Vercel rollout, which was not performed here. The monitoring summary is polled once per minute while the dashboard is visible; that increases monitoring-route polling frequency from once every five minutes.
- Exact-top selling remains impossible; this display reports check activity and outcomes, not a way to predict a future price peak.

## Recommendation

Keep the focused exit monitor and its dashboard status, retain Exports as an unlinked manual tool, and do not add more dashboard feeds until the source data, operational value, and refresh/load cost are defined. Treat the Pi update as operator-reported until its running build is fingerprinted; the browser changes remain local until the operator rolls out and verifies the Vercel assets.
