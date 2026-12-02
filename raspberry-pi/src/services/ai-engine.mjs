export const AI_ANALYSIS_INTERVALS = Object.freeze(["1m", "5m", "15m", "1h", "4h", "1d"]);
export const AI_DECISION_INTERVAL = "4h";
export const MAX_CANDLES_PER_INTERVAL = 150;

export {
  analyzePaperStrategies,
  MIN_DAILY_TURNOVER_EUR,
  PAPER_STRATEGIES,
  PAPER_STRATEGY_INTERVALS,
  XSMOM_REBALANCE_INTERVAL_MS
} from "./paper-strategy-engine.mjs";
