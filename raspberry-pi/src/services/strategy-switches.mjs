import {
  AI_TRADER_STRATEGY_VERSION,
  CRASH_REBOUND_STRATEGY_VERSION,
  DEEP_DIP_STRATEGY_VERSION,
  SQUEEZE_BREAKOUT_STRATEGY_VERSION,
  TREND_PULLBACK_STRATEGY_VERSION
} from "./paper-strategy-engine.mjs";

// The operator can switch each active paper strategy on or off (Settings page). A switched-off
// strategy opens no new positions; positions it already holds are still managed to their exit.
export const STRATEGY_SWITCHES = Object.freeze([
  Object.freeze({ key: "crash-rebound", name: "Crash Rebound", interval: "1h", version: CRASH_REBOUND_STRATEGY_VERSION }),
  Object.freeze({ key: "deep-dip", name: "Deep Dip", interval: "15m", version: DEEP_DIP_STRATEGY_VERSION }),
  Object.freeze({ key: "trend-pullback", name: "Trend Pullback", interval: "1h", version: TREND_PULLBACK_STRATEGY_VERSION }),
  Object.freeze({ key: "squeeze-breakout", name: "Squeeze Breakout", interval: "1d", version: SQUEEZE_BREAKOUT_STRATEGY_VERSION }),
  Object.freeze({ key: "ai-trader", name: "AI Trader", interval: "LLM", version: AI_TRADER_STRATEGY_VERSION })
]);

const SWITCH_KEYS = new Set(STRATEGY_SWITCHES.map(({ key }) => key));
export const STRATEGY_SWITCH_REASON_MAX_LENGTH = 200;

export class StrategySwitchValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "StrategySwitchValidationError";
    this.code = "INVALID_STRATEGY_SWITCH";
  }
}

// rows: the newest stored row per strategy_key ({ strategy_key, enabled, reason, changed_by, created_at }).
// A strategy without a row is enabled.
export function buildStrategySwitchView(rows) {
  const latest = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row && SWITCH_KEYS.has(row.strategy_key) && typeof row.enabled === "boolean") {
      latest.set(row.strategy_key, row);
    }
  }
  return Object.freeze(STRATEGY_SWITCHES.map((strategy) => {
    const row = latest.get(strategy.key);
    const changedAt = row?.created_at instanceof Date
      ? row.created_at.toISOString()
      : typeof row?.created_at === "string" ? row.created_at : null;
    return Object.freeze({
      key: strategy.key,
      name: strategy.name,
      interval: strategy.interval,
      version: strategy.version,
      enabled: row ? row.enabled : true,
      changedAt,
      reason: typeof row?.reason === "string" ? row.reason : null
    });
  }));
}

export function disabledVersionsFrom(view) {
  return new Set(view.filter(({ enabled }) => !enabled).map(({ version }) => version));
}

export function validateStrategySwitchRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some((key) => !["strategy", "enabled", "reason"].includes(key))) {
    throw new StrategySwitchValidationError("A strategy and an enabled flag are required.");
  }
  if (typeof body.strategy !== "string" || !SWITCH_KEYS.has(body.strategy)) {
    throw new StrategySwitchValidationError("The strategy is not supported.");
  }
  if (typeof body.enabled !== "boolean") {
    throw new StrategySwitchValidationError("The enabled flag must be true or false.");
  }
  let reason = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== "string" || body.reason.length > STRATEGY_SWITCH_REASON_MAX_LENGTH) {
      throw new StrategySwitchValidationError("The reason is too long.");
    }
    // eslint-disable-next-line no-control-regex
    reason = body.reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim() || null;
  }
  return Object.freeze({ strategyKey: body.strategy, enabled: body.enabled, reason });
}
