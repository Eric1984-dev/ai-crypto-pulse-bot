import { proxyRuntimeApiRequest } from "../lib/runtime-api-proxy.mjs";

export function createHandler({
  env = process.env,
  fetchImpl = globalThis.fetch
} = {}) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");

    if (req.method !== "GET" && req.method !== "PUT") {
      res.setHeader("Allow", "GET, PUT");
      sendJson(res, 405, {
        error: { code: "METHOD_NOT_ALLOWED", message: "Method not allowed." }
      });
      return;
    }

    const path = readRuntimeProxyPath(req);
    // The only writes the dashboard may forward: the strategy on/off switch, the AI Trader limits and the
    // trading mode (PAPER/LIVE; the Pi enforces the confirmation phrase, CSRF and operator role).
    let body;
    if (req.method === "PUT") {
      body = ALLOWED_WRITE_PATHS.has(path) ? serializeJsonBody(req.body) : null;
      if (body === null || body === undefined) {
        sendJson(res, 400, {
          error: { code: "INVALID_RUNTIME_API_REQUEST", message: "The request is invalid." }
        });
        return;
      }
    }
    if (path === null) {
      sendJson(res, 400, {
        error: {
          code: "INVALID_RUNTIME_API_PATH",
          message: "The runtime API path is invalid."
        }
      });
      return;
    }

    await proxyRuntimeApiRequest(req, res, {
      env,
      fetchImpl,
      path,
      ...(body === undefined ? {} : { method: "PUT", body })
    });
  };
}

const ALLOWED_WRITE_PATHS = new Set([
  "/api/v1/strategy-switches",
  "/api/v1/ai-trader-settings",
  "/api/v1/trading-mode",
  "/api/v1/live-credentials",
  "/api/v1/position-sell",
  "/api/v1/trade-size",
  "/api/v1/emergency"
]);

function serializeJsonBody(raw) {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const text = JSON.stringify(value);
  return text.length <= 1024 ? text : null;
}

function readRuntimeProxyPath(req) {
  if (req.query && Object.hasOwn(req.query, "path")) {
    return typeof req.query.path === "string" ? req.query.path : null;
  }
  try {
    const paths = new URL(req.url || "/", "http://localhost").searchParams.getAll("path");
    return paths.length === 1 ? paths[0] : null;
  } catch {
    return null;
  }
}

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

export default createHandler();
