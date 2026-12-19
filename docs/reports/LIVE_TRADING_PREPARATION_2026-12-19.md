# Live Trading Preparation — 2026-12-19

Operator request: prepare everything needed to switch from paper trading to live trading with real money
on Bitvavo, with an easy switch in the app, and make it unmistakable everywhere in the app when real money
is in use. Everything stays on the Raspberry Pi (no Supabase). The ETH grid bot (which once traded live) was
used as reference and is excluded from git (`/ETH-Grid-Bot/` in `.gitignore`).

## What was learned from the ETH grid bot

- Bitvavo request signing (HMAC-SHA256 over `timestamp + METHOD + /v2 + path + body`), `Access-Window`.
- Every order needs an `operatorId` (error 203 otherwise).
- Market buy by EUR amount (`amountQuote`); sell amounts must be **floored**, not rounded.
- Never assume a fill: confirm with the exchange and book the **exchange's** numbers (filled amount,
  filled quote, fee). Sells: net proceeds = filled quote − fee.
- The operator's flow: deposit first, switch to LIVE behind a typed phrase, then reset to the real balance
  (pitfall: the reset box pre-fills the old capital). The new Settings card follows the same flow.

## What was built

| Area | Change |
|---|---|
| Mode | `AI_Crypto_Bot_Trading_Mode` (append-only). `PAPER` unless the newest row is exactly `LIVE`. |
| Data separation | Reserved live profile `00000000-0000-4000-8000-000000000101` with its own portfolio; every read (dashboard, analytics, AI strategy context, executor) follows the active mode. |
| Exchange | `bitvavo-private-client.mjs` (signed, 10 s timeout, secret never logged or returned), created only when `ENABLE_LIVE_TRADING=true` with valid keys. |
| Execution | `live-execution.mjs`: sizing stays with the Risk Manager; the executor places a market order, confirms the final state, and returns the real fill in the quote shape the booking code already uses. |
| Crash safety | `AI_Crypto_Bot_Live_Orders` is written before each order; unknown/partial/unbooked orders are *unresolved* and block new live BUYs. Booking is committed together with the trade. |
| Switch | `GET/PUT /api/v1/trading-mode` (operator role, CSRF, typed phrase, risk acknowledgement, Bitvavo balance check, caps). Settings → Trading mode card with start, reset-to-Bitvavo-balance and back-to-paper. No new Vercel function (existing proxy allow-lists the path). |
| Visibility | Red banner, badge, frame, tab title, `LIVE` push notifications, mode-aware wording on all pages (`js/trading-mode.js`), unknown mode never shown as paper. |
| Config | `ENABLE_LIVE_TRADING=true` now allowed but only with keys and the paper DB role; `LIVE_MAX_CAPITAL_EUR`, `LIVE_MAX_ORDER_EUR`, `BITVAVO_OPERATOR_ID`. |

## Wording sweep ("paper"/"simulated")

Every visible mention in the HTML pages and scripts was reviewed. Static texts carry `data-live-rewrite`
(rewritten to "live"/"real money" while LIVE) or `data-text-live` (explicit LIVE text); script-generated
labels use `CryptoPulseTradingMode.tradeKind()`; the public landing page, the admin text and the
emergency message were made mode-neutral. `tests/trading-mode-ui.test.js` fails if untagged paper wording
appears or if a rewrite leaves "paper"/"simulated" behind. Historical documents and the retired
Supabase code in `lib/paper-trading.mjs` were not changed.

## Verification (executed in this workspace)

- `raspberry-pi`: `npm test` — 558 passed, 0 failed (includes 23 new tests in `tests/live-trading.test.mjs`,
  an HTTP test for the new route, and a PGlite test that applies the Phase 8.35 migration SQL and exercises
  the repository: funding, reset, order log, guards).
- Repository root: `node --test` — all passing after adjusting two UI tests and the proxy test.
- Not executed: the migration on the real Pi database, any call to the real Bitvavo API, a browser run of the
  dashboard. No deployment was performed. Nothing was committed.

## Residual risks (see KNOWN_ISSUES.md)

Fee booking and `amountQuote` semantics must be checked against the first real order; reconciliation of an
unresolved order is manual; no top-up without reset; a LIVE mode row with the flag removed trades nothing
(open live positions are then unmanaged until the flag is restored).
