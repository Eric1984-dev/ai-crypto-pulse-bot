// Limits the operator may change from the dashboard/Settings page without touching the Pi.
// Stored append-only (newest row wins); hard secrets and the daily token cap stay in .env.
export const AI_TRADER_SETTING_BOUNDS = Object.freeze({
  maxCallsPerDay: Object.freeze({ min: 1, max: 200 }),
  scanIntervalMinutes: Object.freeze({ min: 15, max: 360 }),
  reviewIntervalMinutes: Object.freeze({ min: 15, max: 240 })
});
const KEYS = Object.keys(AI_TRADER_SETTING_BOUNDS);

export class AiTraderSettingsValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "AiTraderSettingsValidationError";
    this.code = "INVALID_AI_TRADER_SETTINGS";
  }
}

export function validateAiTraderSettingsRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).length === 0 || Object.keys(body).some((key) => !KEYS.includes(key))) {
    throw new AiTraderSettingsValidationError("Provide maxCallsPerDay, scanIntervalMinutes and/or reviewIntervalMinutes.");
  }
  const result = {};
  for (const key of Object.keys(body)) {
    const { min, max } = AI_TRADER_SETTING_BOUNDS[key];
    if (!Number.isSafeInteger(body[key]) || body[key] < min || body[key] > max) {
      throw new AiTraderSettingsValidationError(`${key} must be a whole number from ${min} to ${max}.`);
    }
    result[key] = body[key];
  }
  return Object.freeze(result);
}

// Effective limits: the dashboard value when one was saved, else the .env default.
export function resolveAiTraderSettings(config, row) {
  const pick = (key, column, fallback) => {
    const { min, max } = AI_TRADER_SETTING_BOUNDS[key];
    const value = Number(row?.[column]);
    return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
  };
  return Object.freeze({
    maxCallsPerDay: pick("maxCallsPerDay", "max_calls_per_day", config.maxCallsPerDay),
    scanIntervalMinutes: pick("scanIntervalMinutes", "scan_interval_minutes", config.scanIntervalMinutes),
    reviewIntervalMinutes: pick("reviewIntervalMinutes", "review_interval_minutes", config.reviewIntervalMinutes),
    source: row ? "dashboard" : "default",
    changedAt: row?.created_at ? new Date(row.created_at).toISOString() : null
  });
}
