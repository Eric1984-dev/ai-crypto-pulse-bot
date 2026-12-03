import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const STRATEGY_SOURCE_FILES = Object.freeze([
  "ai-engine.mjs",
  "ai-analysis-service.mjs",
  "../repositories/ai-analysis-repository.mjs",
  "candle-intervals.mjs",
  "market-data-ingestion.mjs",
  "paper-strategy-engine.mjs",
  "position-exit-policy.mjs",
  "paper-trading-service.mjs",
  "../repositories/paper-trading-repository.mjs"
]);

export async function createStrategyFingerprint(readSource = readFile) {
  if (typeof readSource !== "function") {
    throw new TypeError("A strategy source reader is required.");
  }
  const hash = createHash("sha256");
  for (const sourcePath of STRATEGY_SOURCE_FILES) {
    const source = await readSource(new URL(sourcePath, import.meta.url));
    hash.update(sourcePath, "utf8");
    hash.update("\0", "utf8");
    hash.update(source);
    hash.update("\0", "utf8");
  }
  return hash.digest("hex");
}
