import test from "node:test";
import assert from "node:assert/strict";
import {
  BitvavoProviderError,
  createBitvavoPublicClient,
  createBitvavoRateState
} from "../src/services/bitvavo-public-client.mjs";
import {
  runMarketDataIngestionCommand,
  createIngestionDatabaseConfig,
  parseIngestionArguments
} from "../src/ingest-market-data.mjs";
import { createIngestionFailureDiagnostic } from "../src/services/ingestion-diagnostics.mjs";

function response(payload, {
  status = 200,
  ok = status >= 200 && status < 300,
  contentLength
} = {}) {
  return {
    status,
    ok,
    headers: {
      get(name) {
        return name === "content-length" ? contentLength ?? null : null;
      }
    },
    async json() {
      return payload;
    }
  };
}

test("Bitvavo client requests public tickers without credentials", async () => {
  const calls = [];
  const client = createBitvavoPublicClient({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return response([{ market: "BTC-EUR" }]);
    }
  });

  assert.deepEqual(await client.fetchTickers(), [{ market: "BTC-EUR" }]);
  assert.equal(calls[0].url, "https://api.bitvavo.com/v2/ticker/24h");
  assert.equal(calls[0].options.method, "GET");
  assert.deepEqual(calls[0].options.headers, { Accept: "application/json" });
  assert.equal(calls[0].options.cache, "no-store");
  assert.ok(calls[0].options.signal instanceof AbortSignal);
});

test("Bitvavo public requests stay below the shared unauthenticated rate limit", async () => {
  const starts = [];
  const client = createBitvavoPublicClient({
    fetchImpl: async (url) => {
      starts.push(Date.now());
      return response({ market: new URL(url).searchParams.get("market") });
    }
  });
  const symbols = ["BTC-EUR", "ETH-EUR", "SOL-EUR", "XRP-EUR"];

  await Promise.all(symbols.map((symbol) => client.fetchTicker(symbol)));

  assert.equal(starts.length, 4);
  assert.ok(starts.slice(1).every((startedAt, index) =>
    startedAt - starts[index] >= 120));
});

function limited(remaining, resetAt, status = 200) {
  const headers = { "bitvavo-ratelimit-remaining": String(remaining), "bitvavo-ratelimit-resetat": String(resetAt) };
  return { ...response([{ market: "BTC-EUR" }], { status }), headers: { get: (name) => headers[name] ?? null } };
}

test("Bitvavo client waits for the counter to reset when the remaining budget is low", async () => {
  const starts = [];
  let resetAt = 0;
  const client = createBitvavoPublicClient({
    fetchImpl: async () => {
      starts.push(Date.now());
      resetAt ||= Date.now() + 600;
      return limited(starts.length === 1 ? 299 : 900, resetAt);
    }
  });
  await client.fetchTickers();
  await client.fetchTickers();
  assert.ok(starts[1] >= resetAt, "the second request waits for the reset");
});

test("Bitvavo client sends nothing after a 429, also from a client that shares the rate state", async () => {
  const rateState = createBitvavoRateState();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return limited(0, Date.now() + 1000, 429);
  };
  await assert.rejects(createBitvavoPublicClient({ fetchImpl, rateState }).fetchTickers(), { code: "RATE_LIMITED" });
  await assert.rejects(createBitvavoPublicClient({ fetchImpl, rateState }).fetchTickers(), { code: "RATE_LIMITED" });
  assert.equal(calls, 1);
});

test("Bitvavo client requests a single-market ticker with the documented market parameter", async () => {
  const calls = [];
  const client = createBitvavoPublicClient({
    fetchImpl: async (url) => {
      calls.push(new URL(url));
      return response({
        market: "BTC-EUR",
        open: "100",
        last: "105",
        high: "110",
        low: "90",
        volume: "10"
      });
    }
  });

  assert.equal((await client.fetchTicker("BTC-EUR")).market, "BTC-EUR");
  assert.equal(calls[0].pathname, "/v2/ticker/24h");
  assert.equal(calls[0].searchParams.get("market"), "BTC-EUR");

  const mismatchedClient = createBitvavoPublicClient({
    fetchImpl: async () => response({ market: "ETH-EUR" })
  });
  await assert.rejects(mismatchedClient.fetchTicker("BTC-EUR"), {
    code: "INVALID_PROVIDER_RESPONSE"
  });
});

test("Bitvavo candle requests validate and bound symbols, intervals, limits, and checkpoints", async () => {
  const calls = [];
  const client = createBitvavoPublicClient({
    fetchImpl: async (url) => {
      calls.push(new URL(url));
      return response([]);
    }
  });

  await client.fetchCandles("BTC-EUR", "5m", { limit: 500, start: 123000 });
  assert.equal(calls[0].pathname, "/v2/BTC-EUR/candles");
  assert.equal(calls[0].searchParams.get("interval"), "5m");
  assert.equal(calls[0].searchParams.get("limit"), "500");
  assert.equal(calls[0].searchParams.get("start"), "123000");

  await assert.rejects(client.fetchCandles("BAD/SYMBOL", "5m", { limit: 1 }), TypeError);
  await assert.rejects(client.fetchCandles("BTC-EUR", "3m", { limit: 1 }), TypeError);
  await assert.rejects(client.fetchCandles("BTC-EUR", "1m", { limit: 501 }), RangeError);
  await assert.rejects(client.fetchCandles("BTC-EUR", "1m", { limit: 1, start: -1 }), TypeError);
});

test("provider HTTP errors, timeouts, malformed JSON, and oversized payloads are explicit", async (t) => {
  const cases = [
    { name: "empty ticker response", response: response([]), code: "PROVIDER_EMPTY" },
    { name: "rate limit", response: response({}, { status: 429 }), code: "RATE_LIMITED" },
    { name: "provider outage", response: response({}, { status: 503 }), code: "PROVIDER_UNAVAILABLE" },
    { name: "missing market", response: response({}, { status: 404 }), code: "MARKET_NOT_FOUND" },
    {
      name: "delisted market (HTTP 400, errorCode 205)",
      response: {
        ...response({}, { status: 400 }),
        async text() {
          return JSON.stringify({ errorCode: 205, error: "market parameter is invalid." });
        }
      },
      code: "MARKET_NOT_FOUND"
    },
    {
      name: "other bad request",
      response: {
        ...response({}, { status: 400 }),
        async text() {
          return JSON.stringify({ errorCode: 203, error: "limit is invalid." });
        }
      },
      code: "PROVIDER_REQUEST_FAILED"
    },
    {
      name: "oversized declared body",
      response: response([], { contentLength: "2048" }),
      code: "PROVIDER_RESPONSE_TOO_LARGE",
      maxResponseBytes: 1024
    },
    {
      name: "oversized decoded body",
      response: response([{ data: "x".repeat(1100) }]),
      code: "PROVIDER_RESPONSE_TOO_LARGE",
      maxResponseBytes: 1024
    },
    {
      name: "malformed JSON",
      response: { status: 200, ok: true, async json() { throw new SyntaxError("bad json"); } },
      code: "INVALID_PROVIDER_RESPONSE"
    }
  ];

  for (const item of cases) {
    await t.test(item.name, async () => {
      const client = createBitvavoPublicClient({
        fetchImpl: async () => item.response,
        ...(item.maxResponseBytes ? { maxResponseBytes: item.maxResponseBytes } : {})
      });
      await assert.rejects(client.fetchTickers(), { code: item.code });
    });
  }

  const timeoutClient = createBitvavoPublicClient({
    fetchImpl: async () => {
      throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    }
  });
  await assert.rejects(timeoutClient.fetchTickers(), { code: "PROVIDER_TIMEOUT" });
});

test("Bitvavo transport errors retain HTTP status and network root causes for diagnostics", async () => {
  const httpClient = createBitvavoPublicClient({
    fetchImpl: async () => response({}, { status: 503 })
  });
  await assert.rejects(httpClient.fetchTickers(), (error) => {
    assert.equal(error.httpStatus, 503);
    assert.equal(error.component, "bitvavo-public-client");
    assert.equal(createIngestionFailureDiagnostic(error).code, "BITVAVO_HTTP_503");
    return true;
  });

  const dnsCause = Object.assign(new Error("DNS lookup failed"), { code: "ENOTFOUND" });
  const dnsClient = createBitvavoPublicClient({
    fetchImpl: async () => {
      throw dnsCause;
    }
  });
  await assert.rejects(dnsClient.fetchTickers(), (error) => {
    assert.equal(error.cause, dnsCause);
    assert.equal(createIngestionFailureDiagnostic(error).code, "BITVAVO_DNS_FAILED");
    return true;
  });
});

test("Bitvavo client rejects unbounded ticker and candle arrays", async () => {
  const tickerClient = createBitvavoPublicClient({
    fetchImpl: async () => response(Array.from({ length: 2001 }, () => ({ market: "BTC-EUR" })))
  });
  await assert.rejects(tickerClient.fetchTickers(), { code: "INVALID_PROVIDER_RESPONSE" });

  const candleClient = createBitvavoPublicClient({
    fetchImpl: async () => response(Array.from({ length: 2 }, () => [0, 1, 1, 1, 1, 1]))
  });
  await assert.rejects(
    candleClient.fetchCandles("BTC-EUR", "1m", { limit: 1 }),
    BitvavoProviderError
  );
});

test("manual ingestion command accepts only an explicit supported interval set", () => {
  assert.throws(parseIngestionArguments.bind(null, []), /Select candle intervals explicitly/);
  assert.deepEqual(parseIngestionArguments(["--intervals=1m,1h"]), ["1m", "1h"]);
  assert.deepEqual(parseIngestionArguments(["--intervals=all"]), ["1m", "5m", "15m", "1h", "4h", "1d"]);
  assert.deepEqual(parseIngestionArguments(["--intervals=none"]), []);
  assert.throws(() => parseIngestionArguments(["--intervals=3m"]), /supported intervals/);
  assert.throws(() => parseIngestionArguments(["--intervals=1m,1m"]), /unique supported/);
  assert.throws(() => parseIngestionArguments(["--intervals=1m", "--other"]), /Use only/);
});

test("manual ingestion configuration failures carry their originating component", async () => {
  await assert.rejects(
    runMarketDataIngestionCommand({ args: ["--intervals=1m"], env: {} }),
    (error) => {
      const diagnostic = createIngestionFailureDiagnostic(error);
      assert.equal(diagnostic.code, "INGESTION_CONFIGURATION_INVALID");
      assert.equal(diagnostic.category, "configuration");
      assert.equal(diagnostic.component, "configuration");
      assert.match(diagnostic.message, /DATABASE_HOST/);
      return true;
    }
  );
});

test("manual ingestion can use an optional writer identity without changing API database settings", () => {
  const config = {
    database: Object.freeze({ host: "127.0.0.1", name: "existing", user: "reader", password: "read-secret" }),
    api: Object.freeze({ host: "127.0.0.1" })
  };
  const writerConfig = createIngestionDatabaseConfig(config, {
    INGESTION_DATABASE_USER: "writer",
    INGESTION_DATABASE_PASSWORD: "write-secret"
  });

  assert.equal(writerConfig.database.host, "127.0.0.1");
  assert.equal(writerConfig.database.name, "existing");
  assert.equal(writerConfig.database.user, "writer");
  assert.equal(writerConfig.database.password, "write-secret");
  assert.equal(writerConfig.api, config.api);
  assert.equal(config.database.user, "reader");
  assert.throws(
    () => createIngestionDatabaseConfig(config, { INGESTION_DATABASE_USER: "writer" }),
    /must be set together/
  );
  const ownerModeConfig = {
    ...config,
    ingestion: Object.freeze({ allowTableOwner: true })
  };
  assert.throws(
    () => createIngestionDatabaseConfig(ownerModeConfig, {}),
    /INGESTION_DATABASE_USER to differ from DATABASE_USER/
  );
  assert.throws(
    () => createIngestionDatabaseConfig(ownerModeConfig, {
      INGESTION_DATABASE_USER: "reader",
      INGESTION_DATABASE_PASSWORD: "write-secret"
    }),
    /INGESTION_DATABASE_USER to differ from DATABASE_USER/
  );
  const distinctOwnerConfig = createIngestionDatabaseConfig(ownerModeConfig, {
    INGESTION_DATABASE_USER: "owner",
    INGESTION_DATABASE_PASSWORD: "owner-secret"
  });
  assert.equal(distinctOwnerConfig.database.user, "owner");
  assert.equal(distinctOwnerConfig.database.password, "owner-secret");
  assert.equal(config.database.user, "reader");
});
