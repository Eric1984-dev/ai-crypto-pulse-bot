import { createHmac } from "node:crypto";

// Signed (private) Bitvavo client used ONLY by live trading. It is never created unless
// ENABLE_LIVE_TRADING=true and both API credentials are configured. The secret never leaves this
// closure: it is not logged, not part of an error, and not returned by any method.
//
// Request signing (Bitvavo REST v2): HMAC-SHA256 over `${timestamp}${METHOD}/v2${path}${body}`
// with the API secret. The same scheme was used by the earlier ETH grid bot, which traded real
// money on Bitvavo. Every order mutation carries an `operatorId` (error 203 without it).

const BITVAVO_API_BASE = "https://api.bitvavo.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const ACCESS_WINDOW_MS = 10_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MARKET_PATTERN = /^[A-Z0-9]+-EUR$/;
const ASSET_PATTERN = /^[A-Z0-9]{1,12}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const MARKET_RULES_TTL_MS = 10 * 60 * 1000;

export class BitvavoPrivateError extends Error {
  constructor(code, message, { cause, httpStatus, exchangeCode, outcomeUnknown = false } = {}) {
    super(message, { cause });
    this.name = "BitvavoPrivateError";
    this.code = code;
    this.component = "bitvavo-private-client";
    if (Number.isInteger(httpStatus)) {
      this.httpStatus = httpStatus;
    }
    if (Number.isInteger(exchangeCode)) {
      this.exchangeCode = exchangeCode;
    }
    // True when a mutating request may or may not have reached the exchange (timeout, dropped
    // connection, 5xx). The caller must then verify the order before assuming anything.
    this.outcomeUnknown = outcomeUnknown;
  }
}

export function isLiveCredentialFormatValid(key, secret) {
  return typeof key === "string" && typeof secret === "string"
    && /^[A-Za-z0-9]{16,128}$/.test(key.trim())
    && /^[A-Za-z0-9]{16,256}$/.test(secret.trim());
}

export function createBitvavoPrivateClient({
  apiKey,
  apiSecret,
  operatorId = 1,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("A fetch implementation is required.");
  }
  if (!isLiveCredentialFormatValid(apiKey, apiSecret)) {
    throw new TypeError("Bitvavo API credentials are missing or malformed.");
  }
  if (!Number.isSafeInteger(operatorId) || operatorId < 1 || operatorId > 2_147_483_647) {
    throw new RangeError("The Bitvavo operator ID must be a positive integer.");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60_000) {
    throw new RangeError("The Bitvavo request timeout is outside its supported range.");
  }
  const key = apiKey.trim();
  const secret = apiSecret.trim();
  const rulesCache = new Map();

  function sign(timestamp, method, path, body) {
    return createHmac("sha256", secret)
      .update(`${timestamp}${method}/v2${path}${body}`)
      .digest("hex");
  }

  async function request(method, path, payload = null) {
    const body = payload ? JSON.stringify(payload) : "";
    const timestamp = String(now());
    const isMutation = method !== "GET";
    let response;
    try {
      response = await fetchImpl(`${BITVAVO_API_BASE}/v2${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "Bitvavo-Access-Key": key,
          "Bitvavo-Access-Signature": sign(timestamp, method, path, body),
          "Bitvavo-Access-Timestamp": timestamp,
          "Bitvavo-Access-Window": String(ACCESS_WINDOW_MS)
        },
        ...(body ? { body } : {}),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
      throw new BitvavoPrivateError(
        timedOut ? "EXCHANGE_TIMEOUT" : "EXCHANGE_UNAVAILABLE",
        "Bitvavo could not be reached.",
        { cause: error, outcomeUnknown: isMutation }
      );
    }
    let text = "";
    try {
      text = typeof response.text === "function" ? await response.text() : "";
    } catch (error) {
      throw new BitvavoPrivateError("EXCHANGE_RESPONSE_UNREADABLE", "Bitvavo answered unreadably.", {
        cause: error,
        httpStatus: response.status,
        outcomeUnknown: isMutation
      });
    }
    if (text.length > MAX_RESPONSE_BYTES) {
      throw new BitvavoPrivateError("EXCHANGE_RESPONSE_TOO_LARGE", "Bitvavo answered too much data.", {
        httpStatus: response.status,
        outcomeUnknown: isMutation
      });
    }
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!response.ok) {
      const exchangeCode = Number.isInteger(parsed?.errorCode) ? parsed.errorCode : undefined;
      throw new BitvavoPrivateError(
        response.status === 429 ? "EXCHANGE_RATE_LIMITED"
          : response.status === 401 || response.status === 403 || exchangeCode === 304
            || exchangeCode === 305 || exchangeCode === 309 || exchangeCode === 310
            || exchangeCode === 312 || exchangeCode === 315
            ? "EXCHANGE_AUTH_FAILED"
            : response.status >= 500 ? "EXCHANGE_UNAVAILABLE" : "EXCHANGE_REQUEST_REJECTED",
        // Only the numeric error code is kept; the exchange's free text is not copied (it can echo
        // request details).
        `Bitvavo rejected the request${exchangeCode ? ` (error ${exchangeCode})` : ""}.`,
        { httpStatus: response.status, exchangeCode, outcomeUnknown: isMutation && response.status >= 500 }
      );
    }
    if (parsed === null) {
      throw new BitvavoPrivateError("EXCHANGE_RESPONSE_INVALID", "Bitvavo returned invalid JSON.", {
        httpStatus: response.status,
        outcomeUnknown: isMutation
      });
    }
    return parsed;
  }

  function requireMarket(market) {
    if (typeof market !== "string" || !MARKET_PATTERN.test(market)) {
      throw new TypeError("A valid EUR market is required.");
    }
  }

  return Object.freeze({
    // Available and in-order amounts per asset. Optionally one asset.
    async getBalances(symbol = null) {
      if (symbol !== null && (typeof symbol !== "string" || !ASSET_PATTERN.test(symbol))) {
        throw new TypeError("A valid asset symbol is required.");
      }
      const result = await request("GET", symbol ? `/balance?symbol=${symbol}` : "/balance");
      if (!Array.isArray(result)) {
        throw new BitvavoPrivateError("EXCHANGE_RESPONSE_INVALID", "Bitvavo returned an invalid balance.");
      }
      const balances = new Map();
      for (const row of result) {
        const available = Number(row?.available);
        const inOrder = Number(row?.inOrder);
        if (typeof row?.symbol === "string" && Number.isFinite(available) && available >= 0
          && Number.isFinite(inOrder) && inOrder >= 0) {
          balances.set(row.symbol, Object.freeze({ available, inOrder }));
        }
      }
      return balances;
    },

    // Trading rules of one market (cached for ten minutes): status, base-asset step and minimum order.
    async getMarketRules(market) {
      requireMarket(market);
      const cached = rulesCache.get(market);
      if (cached && now() - cached.at < MARKET_RULES_TTL_MS) {
        return cached.rules;
      }
      const result = await request("GET", `/markets?market=${market}`);
      const row = Array.isArray(result) ? result.find((item) => item?.market === market) : result;
      const minQuote = Number(row?.minOrderInQuoteAsset);
      const minBase = Number(row?.minOrderInBaseAsset);
      if (!row || row.market !== market || !Number.isFinite(minQuote) || minQuote <= 0
        || !Number.isFinite(minBase) || minBase <= 0 || typeof row.status !== "string") {
        throw new BitvavoPrivateError("EXCHANGE_RESPONSE_INVALID", "Bitvavo returned invalid market rules.");
      }
      const orderTypes = Array.isArray(row.orderTypes) ? row.orderTypes : [];
      const rules = Object.freeze({
        market,
        status: row.status,
        tradable: row.status === "trading" && orderTypes.includes("market"),
        minOrderInQuoteAsset: minQuote,
        minOrderInBaseAsset: minBase
      });
      rulesCache.set(market, { at: now(), rules });
      return rules;
    },

    // Market BUY for a EUR amount (fee is charged by the exchange).
    async placeMarketBuy({ market, amountQuoteEur, clientOrderId }) {
      requireMarket(market);
      if (!Number.isFinite(amountQuoteEur) || amountQuoteEur <= 0) {
        throw new RangeError("A positive EUR amount is required.");
      }
      requireClientOrderId(clientOrderId);
      return normaliseOrder(await request("POST", "/order", {
        market,
        side: "buy",
        orderType: "market",
        amountQuote: (Math.floor(amountQuoteEur * 100) / 100).toFixed(2),
        clientOrderId,
        operatorId
      }));
    },

    // Market SELL of a base amount. The amount is floored (never rounded up past the holding).
    async placeMarketSell({ market, amountBase, clientOrderId }) {
      requireMarket(market);
      if (!Number.isFinite(amountBase) || amountBase <= 0) {
        throw new RangeError("A positive amount is required.");
      }
      requireClientOrderId(clientOrderId);
      return normaliseOrder(await request("POST", "/order", {
        market,
        side: "sell",
        orderType: "market",
        amount: floorTo8(amountBase),
        clientOrderId,
        operatorId
      }));
    },

    async getOrder({ market, orderId }) {
      requireMarket(market);
      if (typeof orderId !== "string" || !UUID_PATTERN.test(orderId)) {
        throw new TypeError("A valid exchange order ID is required.");
      }
      return normaliseOrder(await request("GET", `/order?market=${market}&orderId=${orderId}`));
    },

    // Recovery after an ambiguous order request: the newest orders of the market, matched on our
    // own client order ID. Returns null when no such order exists.
    async findOrderByClientId({ market, clientOrderId }) {
      requireMarket(market);
      requireClientOrderId(clientOrderId);
      const result = await request("GET", `/orders?market=${market}&limit=50`);
      if (!Array.isArray(result)) {
        throw new BitvavoPrivateError("EXCHANGE_RESPONSE_INVALID", "Bitvavo returned invalid orders.");
      }
      const match = result.find((order) => order?.clientOrderId === clientOrderId);
      return match ? normaliseOrder(match) : null;
    }
  });
}

function requireClientOrderId(value) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new TypeError("A UUID client order ID is required.");
  }
}

function floorTo8(value) {
  return (Math.floor(value * 1e8) / 1e8).toFixed(8);
}

function normaliseOrder(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.orderId !== "string"
    || !UUID_PATTERN.test(raw.orderId) || typeof raw.status !== "string") {
    throw new BitvavoPrivateError("EXCHANGE_RESPONSE_INVALID", "Bitvavo returned an invalid order.", {
      outcomeUnknown: true
    });
  }
  const filledAmount = Number(raw.filledAmount ?? 0);
  const filledAmountQuote = Number(raw.filledAmountQuote ?? 0);
  const feePaid = Number(raw.feePaid ?? 0);
  if (![filledAmount, filledAmountQuote, feePaid].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new BitvavoPrivateError("EXCHANGE_RESPONSE_INVALID", "Bitvavo returned invalid fill data.", {
      outcomeUnknown: true
    });
  }
  return Object.freeze({
    orderId: raw.orderId,
    clientOrderId: typeof raw.clientOrderId === "string" ? raw.clientOrderId : null,
    market: typeof raw.market === "string" ? raw.market : null,
    side: raw.side === "buy" || raw.side === "sell" ? raw.side : null,
    status: raw.status,
    filledAmount,
    filledAmountQuote,
    feePaid,
    feeCurrency: typeof raw.feeCurrency === "string" ? raw.feeCurrency : "EUR"
  });
}
