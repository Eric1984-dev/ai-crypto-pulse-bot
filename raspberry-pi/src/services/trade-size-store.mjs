import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { POSITION_SIZE_EUR } from "./capital.mjs";

// The euro size of one position, set on the Settings page separately for paper and live. Kept in a
// small file on the Pi next to the other operator settings; without a file the default (EUR 150) holds.
// PUSH is the size of a position the AI Trader opens on the experiment push (thesis "[experiment pick]").
// It defaults to EUR 50 so the experiment collects trades for a third of the risk; the operator raises it.
export const PUSH_TRADE_SIZE_DEFAULT_EUR = 50;
export const TRADE_SIZE_MIN_EUR = 10;
export const TRADE_SIZE_MAX_EUR = 5000;

export class TradeSizeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "TradeSizeError";
    this.code = code;
  }
}

const MODES = ["PAPER", "LIVE", "PUSH"];
const defaultFor = (mode) => (mode === "PUSH" ? PUSH_TRADE_SIZE_DEFAULT_EUR : POSITION_SIZE_EUR);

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
        ? value : defaultFor(mode);
    }
    return result;
  }
  return Object.freeze({
    get: (mode = "PAPER") => sizes()[mode === "LIVE" ? "LIVE" : mode === "PUSH" ? "PUSH" : "PAPER"],
    view() {
      const file = read();
      return {
        sizes: sizes(), defaultSize: POSITION_SIZE_EUR, pushDefaultSize: PUSH_TRADE_SIZE_DEFAULT_EUR, min: TRADE_SIZE_MIN_EUR, max: TRADE_SIZE_MAX_EUR,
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
