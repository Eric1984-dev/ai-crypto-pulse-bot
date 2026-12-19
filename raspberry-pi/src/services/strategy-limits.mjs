import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  AI_TRADER_RULES,
  CRASH_REBOUND_RULES,
  DEEP_DIP_RULES,
  SQUEEZE_BREAKOUT_RULES,
  TREND_PULLBACK_RULES
} from "./paper-strategy-engine.mjs";

// How many positions each strategy may have open at once. The operator changes these on the
// Settings page; the defaults are the values the strategies were tuned with. The file lives next to
// the other operator settings on the Pi, every change is logged, and "Restore defaults" undoes all.
export const STRATEGY_LIMIT_DEFINITIONS = Object.freeze([
  { key: "crash-rebound", name: "Crash Rebound", defaultValue: CRASH_REBOUND_RULES.basketSize, max: 20 },
  { key: "deep-dip", name: "Deep Dip", defaultValue: DEEP_DIP_RULES.maxOpenPositions, max: 20 },
  { key: "trend-pullback", name: "Trend Pullback", defaultValue: TREND_PULLBACK_RULES.maxOpenPositions, max: 20 },
  { key: "squeeze-breakout", name: "Squeeze Breakout", defaultValue: SQUEEZE_BREAKOUT_RULES.maxOpenPositions, max: 20 },
  { key: "ai-trader", name: "AI Trader", defaultValue: AI_TRADER_RULES.maxOpenPositions, max: 20 },
  { key: "regular-total", name: "Crash Rebound, Deep Dip and Trend Pullback together", defaultValue: 14, max: 40 },
  { key: "portfolio-total", name: "All strategies together", defaultValue: 32, max: 60 }
]);
// Hard ceiling used by the position monitor, whatever the operator sets.
export const PORTFOLIO_POSITION_CEILING = 60;

export class StrategyLimitsError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "StrategyLimitsError";
    this.code = code;
  }
}

export const DEFAULT_STRATEGY_LIMITS = Object.freeze(Object.fromEntries(
  STRATEGY_LIMIT_DEFINITIONS.map(({ key, defaultValue }) => [key, defaultValue])
));

export function createStrategyLimitsStore({ filePath } = {}) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    throw new TypeError("A strategy limits file path is required.");
  }
  function readFile() {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  function current() {
    const file = readFile();
    const limits = {};
    for (const { key, defaultValue, max } of STRATEGY_LIMIT_DEFINITIONS) {
      const value = file.limits?.[key];
      limits[key] = Number.isSafeInteger(value) && value >= 0 && value <= max ? value : defaultValue;
    }
    return { limits, changedAt: file.changedAt ?? null, changedBy: file.changedBy ?? null };
  }
  return Object.freeze({
    limits: () => Object.freeze(current().limits),
    view() {
      const { limits, changedAt, changedBy } = current();
      return {
        strategies: STRATEGY_LIMIT_DEFINITIONS.map(({ key, name, defaultValue, max }) => ({
          key, name, value: limits[key], defaultValue, max
        })),
        changedAt,
        changedBy
      };
    },
    save(input, changedBy) {
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new StrategyLimitsError("INVALID_STRATEGY_LIMITS", "The limits are not valid.");
      }
      const next = { ...current().limits };
      for (const [key, raw] of Object.entries(input)) {
        const definition = STRATEGY_LIMIT_DEFINITIONS.find((item) => item.key === key);
        if (!definition) {
          throw new StrategyLimitsError("INVALID_STRATEGY_LIMITS", "Unknown strategy limit.");
        }
        const value = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
        if (!Number.isSafeInteger(value) || value < 0 || value > definition.max) {
          throw new StrategyLimitsError(
            "INVALID_STRATEGY_LIMITS", `${definition.name} must be a whole number from 0 to ${definition.max}.`);
        }
        next[key] = value;
      }
      mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
      const temporary = `${filePath}.tmp`;
      writeFileSync(temporary, JSON.stringify({
        limits: next, changedAt: new Date().toISOString(), changedBy: String(changedBy ?? "operator").slice(0, 100)
      }), { mode: 0o600 });
      renameSync(temporary, filePath);
      return next;
    },
    reset() {
      rmSync(filePath, { force: true });
    }
  });
}
