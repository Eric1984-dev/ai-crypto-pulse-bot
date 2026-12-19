import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { POSITION_SIZE_EUR } from "./capital.mjs";

// The euro size of one position, set on the Settings page separately for paper and live. Kept in a
// small file on the Pi next to the other operator settings; without a file the default (EUR 150) holds.
export const TRADE_SIZE_MIN_EUR = 10;
export const TRADE_SIZE_MAX_EUR = 5000;

export class TradeSizeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "TradeSizeError";
    this.code = code;
  }
}

const MODES = ["PAPER", "LIVE"];

export function createTradeSizeStore({ filePath } = {}) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    throw new TypeError("A trade size file path is required.");
  }
  function read() {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  function sizes() {
    const file = read();
    const result = {};
    for (const mode of MODES) {
      const value = file.sizes?.[mode];
      result[mode] = Number.isFinite(value) && value >= TRADE_SIZE_MIN_EUR && value <= TRADE_SIZE_MAX_EUR
        ? value : POSITION_SIZE_EUR;
    }
    return result;
  }
  return Object.freeze({
    get: (mode = "PAPER") => sizes()[mode === "LIVE" ? "LIVE" : "PAPER"],
    view() {
      const file = read();
      return {
        sizes: sizes(), defaultSize: POSITION_SIZE_EUR, min: TRADE_SIZE_MIN_EUR, max: TRADE_SIZE_MAX_EUR,
        changedAt: file.changedAt ?? null, changedBy: file.changedBy ?? null
      };
    },
    save(input, changedBy) {
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new TradeSizeError("INVALID_TRADE_SIZE", "The trade size is not valid.");
      }
      const next = sizes();
      for (const [mode, raw] of Object.entries(input)) {
        if (!MODES.includes(mode)) {
          throw new TradeSizeError("INVALID_TRADE_SIZE", "Unknown trading mode.");
        }
        const value = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
        if (!Number.isFinite(value) || value < TRADE_SIZE_MIN_EUR || value > TRADE_SIZE_MAX_EUR) {
          throw new TradeSizeError(
            "INVALID_TRADE_SIZE", `The trade size must be between EUR ${TRADE_SIZE_MIN_EUR} and EUR ${TRADE_SIZE_MAX_EUR}.`);
        }
        next[mode] = Math.round(value * 100) / 100;
      }
      mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
      const temporary = `${filePath}.tmp`;
      writeFileSync(temporary, JSON.stringify({
        sizes: next, changedAt: new Date().toISOString(), changedBy: String(changedBy ?? "operator").slice(0, 100)
      }), { mode: 0o600 });
      renameSync(temporary, filePath);
    }
  });
}
