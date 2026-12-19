# Live Trading Runbook (real money on Bitvavo)

Status: **prepared, not yet exercised against the real exchange.** Everything here was built and tested
with mocked exchange responses and an in-memory PostgreSQL. Nothing has placed a real order. Start with
a small amount and watch the first trades (see "First live session").

## What changes in live mode

- The strategies, the Risk Manager (15% positions, confidence 70, cooldowns, drawdown limits, emergency
  states) and the exits are **the same**. Only the last step differs: instead of simulating a fill, the
  Pi sends a **market order to Bitvavo** and books the **real fill** (price, amount, fee).
- Paper and live use **separate portfolios** (reserved profiles `…0100` paper, `…0101` live). Positions,
  trades, snapshots and statistics never mix. The dashboard follows the active mode.
- The whole app shows a red **LIVE · REAL MONEY** banner, a red header badge, a red frame, a `LIVE ·` tab
  title and "Live"/"real money" wording instead of "paper"/"simulated". Push notifications start with `LIVE`.
- An unreadable mode is shown as **MODE UNKNOWN** (amber), never as paper.

## Safety layers (all must allow live)

1. `ENABLE_LIVE_TRADING=true` and valid `BITVAVO_API_KEY` / `BITVAVO_API_SECRET` in the Pi `.env`
   (secrets are never entered in the dashboard). Without both, the runtime creates no exchange client.
2. The operator switches the mode on **Settings → Trading mode**: typed phrase `START LIVE TRADING`, a
   risk acknowledgement, and a Bitvavo balance check. Each switch is stored append-only in
   `AI_Crypto_Bot_Trading_Mode`. No row, or any read problem, means PAPER.
3. Hard caps from the `.env`: `LIVE_MAX_CAPITAL_EUR` (start capital) and `LIVE_MAX_ORDER_EUR` (single order).
4. Per order: market must be tradable, order ≥ Bitvavo's minimum, Bitvavo EUR balance must cover it, and
   every sell checks that Bitvavo really holds the coins.
5. Every order is logged in `AI_Crypto_Bot_Live_Orders` **before** it is sent. An order whose outcome is
   unknown, partly filled, or filled but not booked is **unresolved** and blocks all new live BUYs (and
   any order in that market) until you reconcile it.
6. Emergency stop, pause, daily 5% and portfolio 15% drawdown limits apply unchanged.

## One-time setup on the Pi

1. Create a Bitvavo API key: rights **view + trade**, **no withdrawals**, allow-list the Pi's public IP.
2. Apply the migration `raspberry-pi/migrations/phase-8.35-live-trading-preparation.sql` as the table owner
   (see `raspberry-pi/docs/database-migrations-on-pi.md`, section Phase 8.35). It needs
   `-c cryptopulse.paper_database_user=<PAPER_DATABASE_USER>`. It creates the mode table, the order log,
   the live profile and its empty portfolio, and grants. **Take a backup first.**
3. `git pull`, then edit the Pi `.env`: `ENABLE_LIVE_TRADING=true`, `BITVAVO_API_KEY`, `BITVAVO_API_SECRET`,
   optionally `BITVAVO_OPERATOR_ID`, `LIVE_MAX_CAPITAL_EUR`, `LIVE_MAX_ORDER_EUR`. Restart the service.
   Startup refuses `ENABLE_LIVE_TRADING=true` without valid keys and without the separate paper DB role.
4. Deploy the Vercel dashboard (the proxy now also forwards `PUT /api/v1/trading-mode`).
5. Open Settings → Trading mode. It must show your Bitvavo EUR balance and no blockers. The mode is still PAPER.

## Going live

1. Deposit EUR on Bitvavo (the grid bot's flow: **deposit first**, check it shows as available EUR).
2. Settings → Trading mode → leave the amount empty to take over your available Bitvavo balance (capped at
   `LIVE_MAX_CAPITAL_EUR`), or type a smaller amount. Type `START LIVE TRADING`, tick the acknowledgement,
   press **Start LIVE trading**. The page reloads with the red banner.
3. The live portfolio starts at that amount; the bot buys when strategies signal and the Risk Manager allows.

Only money you allotted is used: the live portfolio tracks its own cash. Other Bitvavo balances are never traded.

## Starting over / taking over a new Bitvavo balance (the "reset")

Settings → Trading mode (while LIVE) → **Start over with my current Bitvavo balance**. It re-reads the
available EUR on Bitvavo and sets it as the new starting capital of the live portfolio. Rules: no live
position may be open (close them first, e.g. pause trading and let exits run), no unresolved order. The live
trade history stays; profit/loss restarts from the new amount. Use it after depositing or withdrawing money.
Top-ups without a reset are not supported (the tracked cash would no longer match the exchange).

## Withdrawing money

Pause trading (emergency state PAUSED), let the open live positions close (or sell them on Bitvavo, then
use the reset), then withdraw on Bitvavo. The bot never withdraws and has no withdrawal right.

## Back to paper

Settings → **Switch back to PAPER**. With live positions still open you must tick that the bot will no longer
manage them (stops and exits stop). Better: PAUSED first, wait until the positions are closed, then switch.

## Reconciling an unresolved live order

Symptoms: audit reason `UNRESOLVED_LIVE_ORDERS`, Settings shows a blocker, logs show `live_order_*` events.
Check (read-only first):

```sql
SELECT id, created_at, symbol, side, status, error_code, exchange_order_id, filled_amount, filled_quote_eur
FROM public."AI_Crypto_Bot_Live_Orders"
WHERE resolved_at IS NULL AND status NOT IN ('BOOKED','REJECTED','NOT_PLACED') ORDER BY created_at;
```

Then compare with Bitvavo (order history and balances):

- Not on Bitvavo → it never executed: `UPDATE … SET status='NOT_PLACED', resolved_at=now()`.
- On Bitvavo, filled → the position/trade is missing in the database. Book it by hand with the same numbers
  (a position and a trade in the live portfolio, cash adjusted) or sell the coins on Bitvavo and use the reset;
  then set `status='BOOKED', resolved_at=now()`.
Do this only with a backup and while the runtime is paused. Never delete rows.

## First live session (recommended)

- Use the minimum sensible amount (e.g. EUR 50–100) and `LIVE_MAX_ORDER_EUR` of about EUR 15.
- Watch the first BUY: compare price, amount and fee on Bitvavo with the trade in Trade History; compare the
  Bitvavo EUR balance with the live "Available" balance. A difference means the fee booking needs review.
- Check that the first SELL closes the position and the coins are gone on Bitvavo.

## Not verified / known limits

See `docs/KNOWN_ISSUES.md` (Live trading preparation).
