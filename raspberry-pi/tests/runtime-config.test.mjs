import test from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createPoolOptions, readRuntimeConfig } from "../src/config/runtime-config.mjs";

function validEnvironment(overrides = {}) {
  return {
    DATABASE_HOST: "127.0.0.1",
    DATABASE_NAME: "cryptopulse",
    DATABASE_USER: "runtime_reader",
    DATABASE_PASSWORD: "test-password",
    DATABASE_SSL: "false",
    DASHBOARD_USERNAME: "operator",
    DASHBOARD_PASSWORD_HASH: "$2a$10$mqVzXb8xEv/4khOjtskpme6LMSS9d/BQTwDX/LLAm7ig6xKOgptea",
    ...overrides
  };
}

test("runtime config defaults to loopback API and disables live trading", () => {
  const config = readRuntimeConfig(validEnvironment());

  assert.deepEqual(config.api, {
    host: "127.0.0.1",
    port: 3002,
    dashboardAuth: {
      username: "operator",
      passwordHash: "$2a$10$mqVzXb8xEv/4khOjtskpme6LMSS9d/BQTwDX/LLAm7ig6xKOgptea"
    },
    corsOrigins: [],
    cloudflareAccess: {
      enabled: false,
      issuer: "",
      audience: "",
      allowedOperatorEmails: []
    },
    sessionTtlMs: 604800000,
    sessionAbsoluteTtlMs: 2592000000,
    sessionMax: 1000,
    sessionStorePath: join(homedir(), ".local", "state", "cryptopulse", "dashboard-sessions.json"),
    rateLimitWindowMs: 60000,
    rateLimitMaxRequests: 60
  });
  assert.equal(config.liveTradingEnabled, false);
  assert.equal("xsmomRebalanceClockMode" in config, false);
  assert.equal(config.ingestion.allowTableOwner, false);
  assert.deepEqual(config.aiAnalysis, {
    databaseUser: "",
    databasePassword: ""
  });
  assert.deepEqual(config.paperTrading, {
    databaseUser: "",
    databasePassword: ""
  });
  assert.deepEqual(config.analytics, {
    databaseUser: "",
    databasePassword: ""
  });
  assert.deepEqual(config.pushNotifications, {
    enabled: false,
    oneSignalAppId: "",
    oneSignalRestApiKey: ""
  });
  assert.equal(config.database.poolMax, 4);
  assert.equal(config.database.queryTimeoutMillis, 10000);
  assert.equal(createPoolOptions(config).query_timeout, 10000);
  assert.equal(createPoolOptions(config).options, "-c default_transaction_read_only=on");
});

test("runtime config preserves an explicit PostgreSQL query timeout override", () => {
  const config = readRuntimeConfig(validEnvironment({
    PG_QUERY_TIMEOUT_MS: "5000"
  }));

  assert.equal(config.database.queryTimeoutMillis, 5000);
  assert.equal(createPoolOptions(config).query_timeout, 5000);
});

test("runtime config ignores the retired XSMOM_REBALANCE_CLOCK_MODE setting", () => {
  for (const value of ["persistent", "legacy", "anything"]) {
    const config = readRuntimeConfig(validEnvironment({ XSMOM_REBALANCE_CLOCK_MODE: value }));
    assert.equal("xsmomRebalanceClockMode" in config, false);
  }
});

test("runtime config requires one dashboard username and a bounded bcrypt hash", () => {
  assert.deepEqual(readRuntimeConfig(validEnvironment()).api.dashboardAuth, {
    username: "operator",
    passwordHash: "$2a$10$mqVzXb8xEv/4khOjtskpme6LMSS9d/BQTwDX/LLAm7ig6xKOgptea"
  });
  assert.throws(() => readRuntimeConfig(validEnvironment({
    DASHBOARD_USERNAME: ""
  })), /DASHBOARD_USERNAME/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    DASHBOARD_PASSWORD_HASH: "plain-text-password"
  })), /valid bcrypt hash/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    DASHBOARD_USERNAME: "operator\nadmin"
  })), /DASHBOARD_USERNAME/);
});

test("runtime config requires AI writer credentials as a pair", () => {
  const config = readRuntimeConfig(validEnvironment({
    AI_DATABASE_USER: "ai_writer",
    AI_DATABASE_PASSWORD: "writer-password"
  }));
  assert.deepEqual(config.aiAnalysis, {
    databaseUser: "ai_writer",
    databasePassword: "writer-password"
  });
  assert.throws(() => readRuntimeConfig(validEnvironment({
    AI_DATABASE_USER: "ai_writer"
  })), /AI_DATABASE_USER and AI_DATABASE_PASSWORD/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    AI_DATABASE_PASSWORD: "writer-password"
  })), /AI_DATABASE_USER and AI_DATABASE_PASSWORD/);
});

test("runtime config requires paper-writer credentials as a pair", () => {
  const config = readRuntimeConfig(validEnvironment({
    PAPER_DATABASE_USER: "paper_writer",
    PAPER_DATABASE_PASSWORD: "paper-password"
  }));
  assert.deepEqual(config.paperTrading, {
    databaseUser: "paper_writer",
    databasePassword: "paper-password"
  });
  assert.throws(() => readRuntimeConfig(validEnvironment({
    PAPER_DATABASE_USER: "paper_writer"
  })), /PAPER_DATABASE_USER and PAPER_DATABASE_PASSWORD/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    PAPER_DATABASE_PASSWORD: "paper-password"
  })), /PAPER_DATABASE_USER and PAPER_DATABASE_PASSWORD/);
});

test("runtime config accepts isolated analytics writer credentials only as a pair", () => {
  const config = readRuntimeConfig(validEnvironment({
    ANALYTICS_DATABASE_USER: "analytics_writer",
    ANALYTICS_DATABASE_PASSWORD: "analytics-password"
  }));
  assert.deepEqual(config.analytics, {
    databaseUser: "analytics_writer",
    databasePassword: "analytics-password"
  });
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ANALYTICS_DATABASE_USER: "analytics_writer"
  })), /ANALYTICS_DATABASE_USER and ANALYTICS_DATABASE_PASSWORD/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ANALYTICS_DATABASE_PASSWORD: "analytics-password"
  })), /ANALYTICS_DATABASE_USER and ANALYTICS_DATABASE_PASSWORD/);
});

test("runtime config requires valid OneSignal app ID and REST API key together", () => {
  const config = readRuntimeConfig(validEnvironment({
    ONESIGNAL_APP_ID: "123e4567-e89b-12d3-a456-426614174000",
    ONESIGNAL_REST_API_KEY: "server-only-key"
  }));
  assert.deepEqual(config.pushNotifications, {
    enabled: true,
    oneSignalAppId: "123e4567-e89b-12d3-a456-426614174000",
    oneSignalRestApiKey: "server-only-key"
  });
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ONESIGNAL_APP_ID: "123e4567-e89b-12d3-a456-426614174000"
  })), /must be set together/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ONESIGNAL_REST_API_KEY: "server-only-key"
  })), /must be set together/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ONESIGNAL_APP_ID: "invalid",
    ONESIGNAL_REST_API_KEY: "server-only-key"
  })), /ONESIGNAL_APP_ID must be a UUID/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ONESIGNAL_APP_ID: "123e4567-e89b-12d3-a456-426614174000",
    ONESIGNAL_REST_API_KEY: "bad\r\nkey"
  })), /ONESIGNAL_REST_API_KEY/);
});

test("runtime config requires explicit boolean opt-in for ingestion table ownership", () => {
  assert.equal(readRuntimeConfig(validEnvironment({
    INGESTION_ALLOW_TABLE_OWNER: "true"
  })).ingestion.allowTableOwner, true);
  assert.equal(readRuntimeConfig(validEnvironment({
    INGESTION_ALLOW_TABLE_OWNER: "false"
  })).ingestion.allowTableOwner, false);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    INGESTION_ALLOW_TABLE_OWNER: "yes"
  })), /INGESTION_ALLOW_TABLE_OWNER/);
});

test("runtime config rejects remote plaintext DB, public API binding, and live trading", () => {
  assert.throws(() => readRuntimeConfig(validEnvironment({
    DATABASE_HOST: "db.example.net"
  })), /DATABASE_SSL=false/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    API_HOST: "0.0.0.0"
  })), /loopback/);
});

test("live trading needs the explicit flag AND valid exchange credentials", () => {
  const credentials = {
    BITVAVO_API_KEY: "k".repeat(64),
    BITVAVO_API_SECRET: "s".repeat(64),
    PAPER_DATABASE_USER: "paper_role",
    PAPER_DATABASE_PASSWORD: "x"
  };
  const off = readRuntimeConfig(validEnvironment({ ...credentials }));
  assert.equal(off.liveTradingEnabled, false);
  assert.equal(off.liveTrading.enabled, false);
  assert.equal(off.liveTrading.apiKey, "");
  assert.equal(off.liveTrading.apiSecret, "");
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ENABLE_LIVE_TRADING: "true", PAPER_DATABASE_USER: "paper_role", PAPER_DATABASE_PASSWORD: "x"
  })), /BITVAVO_API_KEY/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ENABLE_LIVE_TRADING: "true", ...credentials, BITVAVO_API_SECRET: "short"
  })), /BITVAVO_API_KEY/);
  const on = readRuntimeConfig(validEnvironment({
    ENABLE_LIVE_TRADING: "true", ...credentials, LIVE_MAX_CAPITAL_EUR: "100", LIVE_MAX_ORDER_EUR: "20"
  }));
  assert.equal(on.liveTradingEnabled, true);
  assert.equal(on.liveTrading.maxCapitalEur, 100);
  assert.equal(on.liveTrading.maxOrderEur, 20);
  assert.equal(on.liveTrading.operatorId, 1);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ENABLE_LIVE_TRADING: "true", ...credentials, LIVE_MAX_ORDER_EUR: "1"
  })), /LIVE_MAX_ORDER_EUR/);
  assert.throws(() => readRuntimeConfig(validEnvironment({
    ENABLE_LIVE_TRADING: "yes"
  })), /ENABLE_LIVE_TRADING/);
});

test("runtime config rejects out-of-range pool and port settings", () => {
  assert.throws(() => readRuntimeConfig(validEnvironment({ PG_POOL_MAX: "5" })), /PG_POOL_MAX/);
  assert.throws(() => readRuntimeConfig(validEnvironment({ DATABASE_PORT: "0" })), /DATABASE_PORT/);
});

test("runtime config accepts only absolute persistent dashboard session paths", () => {
  assert.throws(() => readRuntimeConfig(validEnvironment({
    API_SESSION_STORE_PATH: "relative/sessions.json"
  })), /Invalid runtime setting: API_SESSION_STORE_PATH/);
  const filePath = resolve(homedir(), "cryptopulse", "sessions.json");
  assert.equal(readRuntimeConfig(validEnvironment({
    API_SESSION_STORE_PATH: filePath
  })).api.sessionStorePath, filePath);
});

test("runtime config validates origins and bounded API controls", () => {
  const config = readRuntimeConfig(validEnvironment({
    API_CORS_ORIGINS: "https://dashboard.example.com,http://localhost:5173",
    API_RATE_LIMIT_MAX_REQUESTS: "120"
  }));
  assert.deepEqual(config.api.corsOrigins, [
    "https://dashboard.example.com",
    "http://localhost:5173"
  ]);
  assert.equal(config.api.rateLimitMaxRequests, 120);

  for (const origin of ["*", "https://dashboard.example.com/path", "http://example.com"]) {
    assert.throws(() => readRuntimeConfig(validEnvironment({
      API_CORS_ORIGINS: origin
    })), /API_CORS_ORIGINS/);
  }
  assert.throws(() => readRuntimeConfig(validEnvironment({
    API_SESSION_MAX: "0"
  })), /API_SESSION_MAX/);
});

test("Cloudflare Access requires a valid issuer, audience, and operator allowlist", () => {
  const config = readRuntimeConfig(validEnvironment({
    CLOUDFLARE_ACCESS_ENABLED: "true",
    CLOUDFLARE_ACCESS_ISSUER: "https://team.cloudflareaccess.com",
    CLOUDFLARE_ACCESS_AUDIENCE: "application-audience",
    ALLOWED_OPERATOR_EMAILS: "Ops@example.com,viewer@example.com"
  }));
  assert.deepEqual(config.api.cloudflareAccess, {
    enabled: true,
    issuer: "https://team.cloudflareaccess.com",
    audience: "application-audience",
    allowedOperatorEmails: ["ops@example.com", "viewer@example.com"]
  });

  test("Cloudflare Access can remain disabled without issuer, audience, or operator allowlist", () => {
    const config = readRuntimeConfig(validEnvironment({
      CLOUDFLARE_ACCESS_ENABLED: "false"
    }));
    assert.deepEqual(config.api.cloudflareAccess, {
      enabled: false,
      issuer: "",
      audience: "",
      allowedOperatorEmails: []
    });
  });

  for (const overrides of [
    { CLOUDFLARE_ACCESS_ISSUER: "" },
    { CLOUDFLARE_ACCESS_AUDIENCE: "" },
    { ALLOWED_OPERATOR_EMAILS: "" },
    { ALLOWED_OPERATOR_EMAILS: "operator@example.com,operator@example.com" },
    { CLOUDFLARE_ACCESS_ISSUER: "http://team.cloudflareaccess.com" }
  ]) {
    assert.throws(() => readRuntimeConfig(validEnvironment({
      CLOUDFLARE_ACCESS_ENABLED: "true",
      CLOUDFLARE_ACCESS_ISSUER: "https://team.cloudflareaccess.com",
      CLOUDFLARE_ACCESS_AUDIENCE: "application-audience",
      ALLOWED_OPERATOR_EMAILS: "operator@example.com",
      ...overrides
    })), /Cloudflare Access|CLOUDFLARE_ACCESS/);
  }
});
