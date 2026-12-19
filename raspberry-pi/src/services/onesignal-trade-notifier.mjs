const ONESIGNAL_NOTIFICATIONS_URL = "https://api.onesignal.com/notifications?c=push";
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SYMBOL_PATTERN = /^[A-Z0-9]+-EUR$/;
const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const SIGNED_DECIMAL_PATTERN = /^-?\d+(?:\.\d+)?$/;
const EUR_AMOUNT_FORMATTER = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
const RUNTIME_ERROR_STAGES = new Set([
  "market-ingestion",
  "ai-analysis",
  "paper-trading",
  "data-retention",
  "runtime-startup"
]);

export class OneSignalNotificationError extends Error {
  constructor(code, message, statusCode) {
    super(message);
    this.name = "OneSignalNotificationError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function createOneSignalTradeNotifier(config, {
  fetchImpl = globalThis.fetch,
  logger = console
} = {}) {
  const send = createOneSignalSender(config, fetchImpl, logger);
  if (!send) {
    return null;
  }

  return async function notifyExecutedTrade(trade) {
    validateTrade(trade);
    const sellPnl = trade.side === "SELL" ? formatSellPnl(trade.realizedPnl) : null;
    // Real-money trades are unmistakable in the notification itself.
    const isLive = trade.mode === "LIVE";
    await send({
      headings: {
        en: sellPnl
          ? `${sellPnl.marker}${isLive ? "LIVE " : ""}SELL ${sellPnl.styledOutcome}`
          : isLive ? "LIVE · AI-Crypto-Pulse-Bot" : "AI-Crypto-Pulse-Bot"
      },
      contents: {
        en: sellPnl
          ? `${isLive ? "REAL MONEY · " : ""}${trade.symbol}: ${sellPnl.amount} realized P&L.`
          : `${isLive ? "REAL MONEY · " : ""}A new Buy trade was executed: ${trade.symbol} at ${trade.executionPrice} EUR.`
      },
      accentColor: sellPnl ? sellPnl.accentColor : null,
      data: {
        tradeId: trade.tradeId,
        side: trade.side,
        mode: isLive ? "LIVE" : "PAPER",
        symbol: trade.symbol,
        executionPrice: trade.executionPrice,
        quantity: trade.quantity,
        executionReason: trade.executionReason,
        ...(sellPnl ? { realizedPnl: trade.realizedPnl } : {})
      },
      event: "onesignal_trade_notification_sent",
      logFields: {
        tradeId: trade.tradeId,
        side: trade.side,
        symbol: trade.symbol
      },
      description: "trade"
    });
  };
}

function formatSellPnl(realizedPnl) {
  const value = Number(realizedPnl);
  const cents = Math.round(Math.abs(value) * 100);
  const outcome = cents === 0 ? "BREAK-EVEN" : value > 0 ? "PROFIT" : "LOSS";
  const amount = EUR_AMOUNT_FORMATTER.format(cents / 100);
  // Push text cannot carry real colour or markup, so the outcome gets a coloured marker and bold
  // letters; Android additionally tints the notification accent green or red.
  const isProfit = cents !== 0 && value > 0;
  const isLoss = cents !== 0 && value < 0;
  return {
    outcome,
    marker: isProfit ? "\u{1F7E2} " : isLoss ? "\u{1F534} " : "",
    styledOutcome: isProfit || isLoss ? toBold(outcome) : outcome,
    accentColor: isProfit ? "FF16A34A" : isLoss ? "FFDC2626" : null,
    amount: cents === 0 ? amount : `${value > 0 ? "+" : "-"}${amount}`
  };
}

function toBold(text) {
  return Array.from(text, (character) => {
    const code = character.charCodeAt(0);
    return code >= 65 && code <= 90 ? String.fromCodePoint(0x1D5D4 + code - 65) : character;
  }).join("");
}

export function createOneSignalBackendErrorNotifier(config, {
  fetchImpl = globalThis.fetch,
  logger = console
} = {}) {
  const send = createOneSignalSender(config, fetchImpl, logger);
  if (!send) {
    return null;
  }

  return async function notifyBackendError(incident) {
    validateBackendError(incident);
    await send({
      headings: { en: "CryptoPulse backend error" },
      contents: {
        en: `CryptoPulse backend entered ERROR during ${incident.stage}. Check the dashboard or runtime logs.`
      },
      data: {
        type: "backend_error",
        status: "ERROR",
        stage: incident.stage,
        code: incident.code,
        occurredAt: incident.occurredAt
      },
      event: "onesignal_backend_error_notification_sent",
      logFields: {
        stage: incident.stage,
        code: incident.code
      },
      description: "backend error"
    });
  };
}

// A push when the Claude subscription's 5-hour or 7-day window passes the configured percentage.
export function createOneSignalPlanUsageNotifier(config, {
  fetchImpl = globalThis.fetch,
  logger = console
} = {}) {
  const send = createOneSignalSender(config, fetchImpl, logger);
  if (!send) {
    return null;
  }

  return async function notifyPlanUsage({ window, percent, resetsAt }) {
    if (!["fiveHour", "sevenDay"].includes(window)
      || !Number.isFinite(percent) || percent < 0 || percent > 100) {
      throw new TypeError("The plan usage is invalid for a OneSignal notification.");
    }
    const label = window === "fiveHour" ? "5-hour" : "7-day";
    const resets = typeof resetsAt === "string" && Number.isFinite(Date.parse(resetsAt))
      ? ` It resets at ${new Date(resetsAt).toISOString().slice(0, 16).replace("T", " ")} UTC.` : "";
    await send({
      headings: { en: "AI Trader: Claude plan usage" },
      contents: { en: `Your Claude plan ${label} window is ${Math.round(percent)}% used.${resets}` },
      data: { type: "plan_usage", window, percent: Math.round(percent), resetsAt: resetsAt ?? null },
      event: "onesignal_plan_usage_notification_sent",
      logFields: { window, percent: Math.round(percent) },
      description: "plan usage"
    });
  };
}

function createOneSignalSender(config, fetchImpl, logger) {
  if (!config || config.enabled !== true) {
    return null;
  }
  if (!UUID_PATTERN.test(config.appId || "")
    || typeof config.restApiKey !== "string"
    || config.restApiKey.trim() !== config.restApiKey
    || config.restApiKey.length < 1
    || config.restApiKey.length > 512
    || /[\r\n]/.test(config.restApiKey)
    || typeof fetchImpl !== "function"
    || !logger
    || typeof logger.info !== "function") {
    throw new TypeError("Valid OneSignal configuration, fetch, and logger are required.");
  }

  return async function sendNotification({
    headings,
    contents,
    data,
    accentColor,
    event,
    logFields,
    description
  }) {
    const response = await fetchImpl(ONESIGNAL_NOTIFICATIONS_URL, {
      method: "POST",
      headers: {
        Authorization: `Key ${config.restApiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        app_id: config.appId,
        included_segments: ["Total Subscriptions"],
        headings,
        contents,
        data,
        ...(accentColor ? { android_accent_color: accentColor } : {})
      }),
      signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) {
      throw new OneSignalNotificationError(
        "ONESIGNAL_REQUEST_FAILED",
        `OneSignal rejected the ${description} notification with HTTP ${response.status}.`,
        response.status
      );
    }

    const result = await response.json();
    logger.info(JSON.stringify({
      event,
      ...logFields,
      messageId: typeof result.id === "string" ? result.id : null,
      recipients: Number.isSafeInteger(result.recipients) ? result.recipients : null
    }));
  };
}

function validateTrade(trade) {
  if (!trade
    || !UUID_PATTERN.test(trade.tradeId || "")
    || !["BUY", "SELL"].includes(trade.side)
    || !SYMBOL_PATTERN.test(trade.symbol || "")
    || !DECIMAL_PATTERN.test(trade.executionPrice || "")
    || !DECIMAL_PATTERN.test(trade.quantity || "")
    || (trade.side === "SELL"
      && (typeof trade.realizedPnl !== "string"
        || !SIGNED_DECIMAL_PATTERN.test(trade.realizedPnl)
        || !Number.isFinite(Number(trade.realizedPnl))))
    || ![
      "AI_DECISION",
      "ATR_TRAILING_EXIT",
      "MAX_POSITION_LOSS_EXIT",
      "PARTIAL_PROFIT_TAKE",
      "MEANREV_STOP_LOSS_EXIT",
      "MEANREV_TRAILING_TP_EXIT",
      "MANUAL_SELL"
    ]
      .includes(trade.executionReason)
    || (trade.executionReason !== "AI_DECISION" && trade.side !== "SELL")) {
    throw new TypeError("The executed trade is invalid for a OneSignal notification.");
  }
}

function validateBackendError(incident) {
  if (!incident
    || !RUNTIME_ERROR_STAGES.has(incident.stage)
    || typeof incident.code !== "string"
    || !/^[A-Z0-9_]{1,64}$/.test(incident.code)
    || typeof incident.occurredAt !== "string"
    || !Number.isFinite(Date.parse(incident.occurredAt))) {
    throw new TypeError("The backend error is invalid for a OneSignal notification.");
  }
}
