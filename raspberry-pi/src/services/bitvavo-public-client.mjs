import { performance } from "node:perf_hooks";

const BITVAVO_API_BASE = "https://api.bitvavo.com/v2";
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
// Our own pace, 45% of Bitvavo's 1,000 weight points per minute per IP address. Until 2026-12-26 it was
// 180, which made this throttle, not Bitvavo, the reason a candle run took minutes.
const MAX_PUBLIC_RATE_LIMIT_POINTS_PER_MINUTE = 450;
// Exceeding the limit without an API key blocks the IP address for 15 minutes, so stop well before it:
// below this remaining budget (other users of the same IP count too) wait for the counter to reset.
const RATE_LIMIT_MINIMUM_REMAINING_POINTS = 300;
const RATE_LIMIT_MAXIMUM_WAIT_MS = 61_000;
const RATE_LIMIT_BLOCK_MS = 15 * 60_000;
const PUBLIC_RATE_LIMIT_POINT_INTERVAL_MS = Math.ceil(
  60_000 / MAX_PUBLIC_RATE_LIMIT_POINTS_PER_MINUTE
);
const MARKET_SYMBOL_PATTERN = /^[A-Z0-9]+-[A-Z0-9]+$/;
const CANDLE_INTERVALS = Object.freeze(["1m", "5m", "15m", "1h", "4h", "1d"]);
const MAX_CANDLES_PER_REQUEST = 500;
// Bitvavo answers HTTP 400 with errorCode 205 ("market parameter is invalid") for a
// market it no longer lists, for example after a delisting.
const INVALID_MARKET_ERROR_CODE = 205;
const MAX_ERROR_BODY_BYTES = 4096;

async function readBitvavoErrorCode(response) {
  try {
    const text = typeof response.text === "function" ? await response.text() : "";
    if (typeof text !== "string" || text.length > MAX_ERROR_BODY_BYTES) {
      return null;
    }
    const body = JSON.parse(text);
    return Number.isInteger(body?.errorCode) ? body.errorCode : null;
  } catch {
    return null;
  }
}

export class BitvavoProviderError extends Error {
  constructor(code, message, { cause, httpStatus } = {}) {
    super(message, { cause });
    this.name = "BitvavoProviderError";
    this.code = code;
    this.component = "bitvavo-public-client";
    if (Number.isInteger(httpStatus)) {
      this.httpStatus = httpStatus;
    }
  }
}

// What Bitvavo said about the budget of this IP address. Clients that share one state also share it.
export function createBitvavoRateState() {
  return { waitUntil: 0, blockedUntil: 0 };
}

export function createBitvavoPublicClient({
  rateState = createBitvavoRateState(),
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TypeError("A fetch implementation is required.");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
    throw new RangeError("The Bitvavo request timeout is outside its supported range.");
  }
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1024
    || maxResponseBytes > 8 * 1024 * 1024) {
    throw new RangeError("The Bitvavo response limit is outside its supported range.");
  }

  let nextRequestAt = 0;
  let requestSchedule = Promise.resolve();

  return Object.freeze({
    async fetchTickers() {
      const response = await requestJson("/ticker/24h", 25);
      if (!Array.isArray(response) || response.length === 0 || response.length > 2000) {
        const code = Array.isArray(response) && response.length === 0
          ? "PROVIDER_EMPTY"
          : "INVALID_PROVIDER_RESPONSE";
        throw new BitvavoProviderError(
          code,
          "Bitvavo returned an invalid ticker response."
        );
      }
      return response;
    },

    async fetchTicker(symbol) {
      if (typeof symbol !== "string" || !MARKET_SYMBOL_PATTERN.test(symbol)) {
        throw new TypeError("A valid watched-market symbol is required.");
      }
      const query = new URLSearchParams({ market: symbol });
      const response = await requestJson(`/ticker/24h?${query}`);
      if (!response || Array.isArray(response) || response.market !== symbol) {
        throw new BitvavoProviderError(
          "INVALID_PROVIDER_RESPONSE",
          "Bitvavo returned an invalid single-market ticker response."
        );
      }
      return response;
    },

    async fetchCandles(symbol, interval, { limit, start = null } = {}) {
      if (typeof symbol !== "string" || !MARKET_SYMBOL_PATTERN.test(symbol)) {
        throw new TypeError("A valid watched-market symbol is required.");
      }
      if (!CANDLE_INTERVALS.includes(interval)) {
        throw new TypeError("A supported candle interval is required.");
      }
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CANDLES_PER_REQUEST) {
        throw new RangeError("The candle request limit is outside its supported range.");
      }
      if (start !== null && (!Number.isSafeInteger(start) || start < 0)) {
        throw new TypeError("The candle checkpoint must be a non-negative timestamp.");
      }

      const query = new URLSearchParams({ interval, limit: String(limit) });
      if (start !== null) {
        query.set("start", String(start));
      }
      const response = await requestJson(`/${encodeURIComponent(symbol)}/candles?${query}`);
      if (!Array.isArray(response) || response.length > limit) {
        throw new BitvavoProviderError(
          "INVALID_PROVIDER_RESPONSE",
          "Bitvavo returned an invalid candle response."
        );
      }
      return response;
    }
  });

  async function requestJson(path, rateLimitWeight = 1) {
    let response;
    // After a 429 nothing is sent until the block has passed: more requests only risk a longer one.
    if (Date.now() < rateState.blockedUntil) {
      throw new BitvavoProviderError("RATE_LIMITED", "Bitvavo rate limit block is still active.");
    }
    try {
      await waitForPublicRequestSlot(rateLimitWeight);
      response = await fetchImpl(`${BITVAVO_API_BASE}${path}`, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      const code = error?.name === "TimeoutError" || error?.name === "AbortError"
        ? "PROVIDER_TIMEOUT"
        : "PROVIDER_UNAVAILABLE";
      throw new BitvavoProviderError(
        code,
        "Bitvavo public market data could not be loaded.",
        { cause: error }
      );
    }

    noteRateLimit(response);
    if (response.status === 429) {
      rateState.blockedUntil = Date.now() + RATE_LIMIT_BLOCK_MS;
      throw new BitvavoProviderError("RATE_LIMITED", "Bitvavo rate limit was reached.", {
        httpStatus: response.status
      });
    }
    if (response.status === 404
      || (response.status === 400 && await readBitvavoErrorCode(response) === INVALID_MARKET_ERROR_CODE)) {
      throw new BitvavoProviderError("MARKET_NOT_FOUND", "Bitvavo does not recognize this market.", {
        httpStatus: response.status
      });
    }
    if (!response.ok) {
      throw new BitvavoProviderError(
        response.status >= 500 ? "PROVIDER_UNAVAILABLE" : "PROVIDER_REQUEST_FAILED",
        "Bitvavo public market data could not be loaded.",
        { httpStatus: response.status }
      );
    }

    const declaredLength = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
      throw new BitvavoProviderError(
        "PROVIDER_RESPONSE_TOO_LARGE",
        "Bitvavo response exceeded the configured size limit."
      );
    }

    try {
      return await readBoundedJson(response, maxResponseBytes);
    } catch (error) {
      if (error instanceof BitvavoProviderError) {
        throw error;
      }
      if (error instanceof SyntaxError || error instanceof TypeError) {
        throw new BitvavoProviderError(
          "INVALID_PROVIDER_RESPONSE",
          "Bitvavo returned invalid JSON.",
          { cause: error }
        );
      }
      throw new BitvavoProviderError(
        "PROVIDER_UNAVAILABLE",
        "Bitvavo public market data could not be read.",
        { cause: error }
      );
    }
  }

  function noteRateLimit(response) {
    const remaining = readHeaderNumber(response, "bitvavo-ratelimit-remaining");
    const resetAt = readHeaderNumber(response, "bitvavo-ratelimit-resetat");
    if (remaining !== null && resetAt !== null && remaining < RATE_LIMIT_MINIMUM_REMAINING_POINTS) {
      rateState.waitUntil = Math.min(resetAt + 500, Date.now() + RATE_LIMIT_MAXIMUM_WAIT_MS);
    }
  }

  function waitForPublicRequestSlot(rateLimitWeight) {
    const scheduledRequest = requestSchedule.then(async () => {
      const currentTime = performance.now();
      const waitMs = Math.max(0, nextRequestAt - currentTime, rateState.waitUntil - Date.now());
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      nextRequestAt = performance.now()
        + PUBLIC_RATE_LIMIT_POINT_INTERVAL_MS * rateLimitWeight;
    });
    requestSchedule = scheduledRequest.then(() => undefined, () => undefined);
    return scheduledRequest;
  }
}

function readHeaderNumber(response, name) {
  const text = response.headers?.get?.(name);
  if (typeof text !== "string" || text.trim() === "") {
    return null;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

async function readBoundedJson(response, maxBytes) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const payload = await response.json();
    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    if (encoded.byteLength > maxBytes) {
      throw new BitvavoProviderError(
        "PROVIDER_RESPONSE_TOO_LARGE",
        "Bitvavo response exceeded the configured size limit."
      );
    }
    return payload;
  }

  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new BitvavoProviderError(
        "PROVIDER_RESPONSE_TOO_LARGE",
        "Bitvavo response exceeded the configured size limit."
      );
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
