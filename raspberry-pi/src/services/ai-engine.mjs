export const AI_ANALYSIS_INTERVALS = Object.freeze(["1m", "5m", "15m", "1h", "4h", "1d"]);
export const AI_DECISION_INTERVAL = "1h";
export const MAX_CANDLES_PER_INTERVAL = 150;

export {
  ALL_PAPER_STRATEGIES,
  analyzePaperStrategies,
  LEGACY_PAPER_STRATEGIES,
  MIN_DAILY_TURNOVER_EUR,
  PAPER_STRATEGIES,
  PAPER_STRATEGY_INTERVALS,
  getPaperStrategyFamily,
  XSMOM_REBALANCE_INTERVAL_MS
} from "./paper-strategy-engine.mjs";
