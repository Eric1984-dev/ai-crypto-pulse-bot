# OneSignal trade push notifications

CryptoPulse uses OneSignal Web Push for the installed dashboard web app. The
Pi runtime sends a notification after a paper trade has committed and when the
persisted agent status enters `ERROR`. Provider failures are logged and do not
change trading or runtime results. Both AI BUY/SELL trades and automatic
hard-stop (`MAX_POSITION_LOSS_EXIT`) SELL exits are included. The notifier still
accepts the historical ATR, partial-profit and Mean Reversion exit reasons. Skipped decisions
do not produce notifications.

The AI Trader adds one more notification: when it runs on the `claude-cli`
provider and the Claude plan's 5-hour or 7-day window reaches
`AI_TRADER_PLAN_NOTIFY_PERCENT` (default 75, `0` switches it off), the runtime
sends "Your Claude plan 5-hour window is 78% used" once per window and reset
period. The figure is the plan usage the Claude CLI reports and covers all use of
the plan. The already-sent windows are remembered in memory, so a runtime
restart can repeat one notification.

## OneSignal setup

1. In OneSignal, create or select a **Web Push** app and configure its exact
   HTTPS website origin (the dashboard's deployed hostname).
2. Copy the app's **App ID**. This value is public.
3. Create a **REST API Key** for that app with permission to send push
   notifications. Keep this key private.
4. The dashboard sends to the `Total Subscriptions` segment, matching the
   default audience shown in the OneSignal composer. Every subscribed device
   in this app receives the notification.

The existing OneSignal composer messages are not automatically triggered by
the runtime. CryptoPulse sends the title and dynamic BUY/SELL text through the
OneSignal API. BUY messages include the market and execution price. SELL
messages omit the execution price and show the realized P&L with a clear
`PROFIT`, `LOSS`, or `BREAK-EVEN` title. Their data payload still carries the
execution price for clients that need the full trade details.

## Configure CryptoPulse

- Set `ONESIGNAL_APP_ID` in the Vercel project's build environment. The build
  places this public ID in `js/runtime-api-config.js`; it never includes the
  REST API Key.
- On the Raspberry Pi, set both `ONESIGNAL_APP_ID` and
  `ONESIGNAL_REST_API_KEY` in `raspberry-pi/.env`. They must identify the same
  OneSignal app. Restart the Pi runtime after updating the environment.
- Deploy the dashboard so it includes the Settings subscription controls and
  the root `OneSignalSDKWorker.js` service worker.
- On iPhone/iPad with iOS/iPadOS 16.4 or newer, open CryptoPulse from its Home
  Screen icon, go to **Settings**, and tap **Enable push notifications**.
  Permission must be granted by iOS. This opt-in covers paper-trade and backend
  error alerts. Use the Settings control to opt out later.

The `OneSignalSDKWorker.js` file must remain publicly accessible at the root of
the dashboard's HTTPS origin. No additional Vercel function or database
migration is required.

## Delivery behavior

Trade push requests are made only after the paper-trading transaction commits.
They contain the trade ID, side, market, execution price, quantity, and
execution reason as OneSignal data. SELL payloads also include realized P&L;
the visible message shows its rounded euro amount and outcome, not the SELL
price. BUY messages continue to show their execution price. Backend alerts include status `ERROR`, the
failing runtime stage, a safe error code, and timestamp; they do not include
credentials or raw database/provider messages. The runtime notifies once per
error episode and rearms the alert after a successful cycle. A runtime startup
that finds a persisted `ERROR` status also sends an alert. Consequently a
service restart while the status remains `ERROR` can send another alert.
Notifications are best-effort; provider errors are logged with a safe error
code, and there is no durable retry queue.
