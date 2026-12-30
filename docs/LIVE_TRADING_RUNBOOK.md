# Live Trading Runbook (real money on Bitvavo)

Status: **prepared, not yet exercised against the real exchange.** Everything here was built and tested
with mocked exchange responses and an in-memory PostgreSQL. Nothing has placed a real order. Start with
a small amount and watch the first trades (see "First live session").

## What changes in live mode

- The strategies, the Risk Manager (capital model with the Trade size per position, confidence 70, cooldowns, drawdown limits, emergency
  states) and the exits are **the same**. Only the last step differs: instead of simulating a fill, the
  Pi sends a **market order to Bitvavo** and books the **real fill** (price, amount, fee).
- Paper and live use **separate portfolios** (reserved profiles `…0100` paper, `…0101` live). Positions,
  trades, snapshots and statistics never mix. The dashboard follows the active mode.
- The whole app shows a red **LIVE · REAL MONEY** banner, a red header badge, a red frame, a `LIVE ·` tab
  title and "Live"/"real money" wording instead of "paper"/"simulated". Push notifications start with `LIVE`.
- An unreadable mode is shown as **MODE UNKNOWN** (amber), never as paper.

## Safety layers (all must allow live)

1. Bitvavo API key and secret saved on **Settings → Trading mode → Bitvavo connection**. They are written to an owner-only file on the Pi (`~/.cryptopulse/live-credentials.json`, or `LIVE_CREDENTIALS_FILE`), never to the database, git, the browser or the logs. The secret cannot be read back. Without saved keys no order can be sent. (`BITVAVO_*` in the Pi `.env` still works as a fallback; `ENABLE_LIVE_TRADING` is no longer needed.)
2. The operator switches the mode on **Settings → Trading mode**: typed phrase `START LIVE TRADING`, a
   risk acknowledgement, and a Bitvavo balance check. Each switch is stored append-only in
   `AI_Crypto_Bot_Trading_Mode`. No row, or any read problem, means PAPER.
3. The live trade size (Settings → Trade size, default EUR 150) is also the largest single order; the AI Trader push size (default EUR 50) never exceeds it. The starting capital is your available Bitvavo EUR (or a smaller amount you type); there is no separate capital cap.
4. Per order: market must be tradable, order ≥ Bitvavo's minimum, Bitvavo EUR balance must cover it, and
   every sell checks that Bitvavo really holds the coins.
5. Every order is logged in `AI_Crypto_Bot_Live_Orders` **before** it is sent. An order whose outcome is
   unknown, partly filled, or filled but not booked is **unresolved** and blocks all new live BUYs (and
   any order in that market) until you reconcile it.
6. Emergency stop, pause, daily 5% and portfolio 15% drawdown limits apply unchanged.

## Setup (no .env editing)

Done on 2026-12-19: migration 8.35 is applied on the Pi and the new code runs there (still PAPER).
What you do:

1. Create a Bitvavo API key (Bitvavo → Settings → API): rights **View** and **Trade**, **never Withdraw**. If you restrict IP addresses, allow the Pi's public IP (84.197.75.210 on 2026-12-19; it can change).
2. Open the dashboard → **Settings → Trading mode → Bitvavo connection**, paste key and secret, adjust the two limits if you want, **Save**, then **Test connection** (read only, no order). It must show your EUR balance.
3. Go on with "Going live".

## How the "separate portfolio" works (Bitvavo has only one wallet per account)

Bitvavo has one real wallet per account; the bot's *portfolios* are bookkeeping inside the Pi database. The paper portfolio is pure simulation. The live portfolio is the bot's own ledger of **what it bought and sold with real orders**, starting from the EUR amount you give it ("starting capital", at most the EUR available on Bitvavo and the capital limit). The bot only trades with that amount and only sells coins it bought itself. Everything else on your Bitvavo account (other coins, the rest of your euros) is never touched, but a sell order refuses to run if Bitvavo does not hold the coins. Reset = write a new starting capital from your current Bitvavo EUR; it does not move money. If you trade by hand on the same account at the same time, the two get mixed, so keep manual trading to other coins or do it while the bot is on PAPER.

## Sizing in live

Same capital model as paper: EUR 150 per position, the whole starting capital, and realized profit is locked (never reinvested). Change the amount per position on Settings → Trade size (live has its own value; it is also the largest single order). AI Trader experiment-push buys use their own push size, capped at the live value.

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

## In the dashboard

The same steps, written for non-technical use with icons, are on the **Live Guide** page of the dashboard (`live-guide.html`). Adding money later needs a reset: stop trading, close the live positions, deposit, then Settings -> Trading mode -> Start over with my current Bitvavo balance, then resume.
