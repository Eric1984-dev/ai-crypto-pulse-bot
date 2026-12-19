import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  BitvavoPrivateError,
  createBitvavoPrivateClient,
  isLiveCredentialFormatValid
} from "./bitvavo-private-client.mjs";
import {
  LIVE_ABSOLUTE_MAX_CAPITAL_EUR,
  LIVE_DEFAULT_MAX_CAPITAL_EUR,
  LIVE_DEFAULT_MAX_ORDER_EUR,
  LIVE_MIN_CAPITAL_EUR
} from "./trading-mode.mjs";

// The Bitvavo API credentials and the live limits are entered on the Settings page and kept in one
// owner-only file on the Pi (never in the database, the repository, the browser or the logs). The
// secret can be written but never read back through the API. `LIVE_CREDENTIALS_FILE` moves the file.
export class LiveCredentialsError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LiveCredentialsError";
    this.code = code;
  }
}

const MIN_ORDER_EUR = 5;

function euro(value, name, min, max) {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new LiveCredentialsError("INVALID_LIVE_LIMIT", `${name} must be between EUR ${min} and EUR ${max}.`);
  }
  return Math.round(number * 100) / 100;
}

export function createLiveCredentialsStore({
  filePath,
  fallback = null,
  defaults = {}
} = {}) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    throw new TypeError("A credentials file path is required.");
  }
  const defaultCapital = defaults.maxCapitalEur ?? LIVE_DEFAULT_MAX_CAPITAL_EUR;
  const defaultOrder = defaults.maxOrderEur ?? LIVE_DEFAULT_MAX_ORDER_EUR;
  let version = 0;

  function readFile() {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  function current() {
    const file = readFile();
    const fileOk = file && isLiveCredentialFormatValid(file.apiKey, file.apiSecret);
    const base = fileOk
      ? { ...file, source: "settings" }
      : (fallback?.apiKey && isLiveCredentialFormatValid(fallback.apiKey, fallback.apiSecret)
        ? { ...fallback, source: "environment" }
        : null);
    const limitsSource = file ?? {};
    return {
      credentials: base
        ? {
          apiKey: String(base.apiKey).trim(),
          apiSecret: String(base.apiSecret).trim(),
          operatorId: Number.isSafeInteger(base.operatorId) ? base.operatorId : 1
        }
        : null,
      source: base?.source ?? null,
      maxCapitalEur: Number.isFinite(limitsSource.maxCapitalEur) ? limitsSource.maxCapitalEur : defaultCapital,
      maxOrderEur: Number.isFinite(limitsSource.maxOrderEur) ? limitsSource.maxOrderEur : defaultOrder
    };
  }

  function write(next) {
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    const temporary = `${filePath}.tmp`;
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
    try { chmodSync(temporary, 0o600); } catch { /* not supported on this platform */ }
    renameSync(temporary, filePath);
    version += 1;
  }

  return Object.freeze({
    version: () => version,
    credentials: () => current().credentials,
    limits() {
      const { maxCapitalEur, maxOrderEur } = current();
      return { maxCapitalEur, maxOrderEur };
    },
    // Safe to return to the dashboard: only the last four characters of the key.
    summary() {
      const state = current();
      return {
        configured: state.credentials !== null,
        source: state.source,
        keyHint: state.credentials ? state.credentials.apiKey.slice(-4) : null,
        operatorId: state.credentials?.operatorId ?? null,
        maxCapitalEur: state.maxCapitalEur,
        maxOrderEur: state.maxOrderEur
      };
    },
    save(input) {
      const state = current();
      const file = readFile() ?? {};
      const next = {
        apiKey: file.apiKey,
        apiSecret: file.apiSecret,
        operatorId: Number.isSafeInteger(file.operatorId) ? file.operatorId : 1,
        maxCapitalEur: state.maxCapitalEur,
        maxOrderEur: state.maxOrderEur
      };
      const hasKey = typeof input.apiKey === "string" && input.apiKey.trim() !== "";
      const hasSecret = typeof input.apiSecret === "string" && input.apiSecret.trim() !== "";
      if (hasKey || hasSecret) {
        if (!isLiveCredentialFormatValid(input.apiKey, input.apiSecret)) {
          throw new LiveCredentialsError(
            "INVALID_BITVAVO_CREDENTIALS", "The API key or secret looks wrong. Copy both again from Bitvavo.");
        }
        next.apiKey = input.apiKey.trim();
        next.apiSecret = input.apiSecret.trim();
      }
      if (input.operatorId !== undefined && input.operatorId !== null && input.operatorId !== "") {
        const operatorId = Number(input.operatorId);
        if (!Number.isSafeInteger(operatorId) || operatorId < 1 || operatorId > 2_147_483_647) {
          throw new LiveCredentialsError("INVALID_OPERATOR_ID", "The operator ID must be a positive whole number.");
        }
        next.operatorId = operatorId;
      }
      if (input.maxCapitalEur !== undefined && input.maxCapitalEur !== null && input.maxCapitalEur !== "") {
        next.maxCapitalEur = euro(input.maxCapitalEur, "The capital limit", LIVE_MIN_CAPITAL_EUR, LIVE_ABSOLUTE_MAX_CAPITAL_EUR);
      }
      if (input.maxOrderEur !== undefined && input.maxOrderEur !== null && input.maxOrderEur !== "") {
        next.maxOrderEur = euro(input.maxOrderEur, "The order limit", MIN_ORDER_EUR, LIVE_ABSOLUTE_MAX_CAPITAL_EUR);
      }
      if (!next.apiKey || !next.apiSecret) {
        throw new LiveCredentialsError("BITVAVO_CREDENTIALS_REQUIRED", "Enter the Bitvavo API key and secret first.");
      }
      write(next);
    },
    clear() {
      rmSync(filePath, { force: true });
      version += 1;
    }
  });
}

// The signed client, rebuilt whenever the stored credentials change, so a key saved on the Settings
// page works immediately without restarting the runtime or touching the .env.
export function createManagedExchange({ store, fetchImpl = globalThis.fetch } = {}) {
  let client = null;
  let builtFor = -1;
  function get() {
    const credentials = store.credentials();
    if (!credentials) {
      client = null;
      builtFor = -1;
      throw new BitvavoPrivateError("LIVE_NOT_CONFIGURED", "No Bitvavo API credentials are saved.");
    }
    if (!client || builtFor !== store.version()) {
      client = createBitvavoPrivateClient({ ...credentials, fetchImpl });
      builtFor = store.version();
    }
    return client;
  }
  const call = (name) => (...args) => {
    try {
      return Promise.resolve(get()[name](...args));
    } catch (error) {
      return Promise.reject(error);
    }
  };
  return Object.freeze({
    isConfigured: () => store.credentials() !== null,
    getBalances: call("getBalances"),
    getMarketRules: call("getMarketRules"),
    placeMarketBuy: call("placeMarketBuy"),
    placeMarketSell: call("placeMarketSell"),
    getOrder: call("getOrder"),
    findOrderByClientId: call("findOrderByClientId")
  });
}
