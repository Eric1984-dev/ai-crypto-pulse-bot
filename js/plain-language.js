(function attachCryptoPulsePlainLanguage(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined") {
    root.CryptoPulsePlainLanguage = api;
  }
})(globalThis, function createPlainLanguage() {
  const MARKET_TREND_NEGATIVE =
    "The overall market trend is negative (Bitcoin and Ethereum are not both above their 50-day average), so no new purchases are made.";

  const REASON_TEXT = Object.freeze({
    BTC_ETH_REGIME_OFF: MARKET_TREND_NEGATIVE,
    BTC_ETH_REGIME_DATA_UNAVAILABLE:
      "Bitcoin or Ethereum trend data is unavailable, so no new purchases are made.",
    MEANREV_ENTRIES_DISABLED: "Mean Reversion is switched off, so it makes no new purchases.",
    COOLDOWN_ACTIVE:
      "Temporary waiting period for this market after a recent trade (24 hours after a loss).",
    MAX_OPEN_POSITIONS: "The maximum number of open positions has been reached.",
    STRATEGY_POSITION_LIMIT: "This strategy already holds its maximum number of positions.",
    REGULAR_STRATEGY_POSITION_LIMIT:
      "The shared position limit for the active strategies has been reached.",
    REGULAR_STRATEGY_BUDGET_EXHAUSTED: "The budget for the active strategies is fully used.",
    MEANREV_BUDGET_EXHAUSTED: "Mean Reversion has no budget, because it is switched off.",
    MEANREV_MARKET_FILTER: "This market does not meet Mean Reversion's liquidity rules.",
    INVENTORY_SCALPER_POSITION_LIMIT: "The Inventory Scalper already holds its maximum positions.",
    INVENTORY_SCALPER_EXPOSURE_LIMIT: "The Inventory Scalper has reached its exposure limit.",
    INVENTORY_SCALPER_DAILY_ENTRY_LIMIT:
      "The Inventory Scalper reached its daily entry limit for this market.",
    INVENTORY_SCALPER_STOP_DISTANCE_INVALID:
      "The Inventory Scalper's protective stop would be too far away.",
    INVENTORY_SCALPER_RISK_BUDGET_EXHAUSTED: "The Inventory Scalper's risk budget is used up.",
    MARKET_OCCUPIED_BY_OTHER_STRATEGY: "Another strategy already holds a position in this market.",
    POSITION_ALREADY_OPEN: "This strategy already holds a position in this market.",
    LOW_CONFIDENCE: "The signal's confidence was below the required minimum.",
    TRADING_PAUSED: "Trading is paused, so no new purchases are made.",
    EMERGENCY_STOP_ACTIVE: "Emergency stop is active, so no new purchases are made.",
    EMERGENCY_DRAWDOWN_STOP: "Trading stopped after the emergency loss limit was reached.",
    AGENT_STOPPED: "The agent is stopped, so no new purchases are made.",
    DAILY_DRAWDOWN_LIMIT: "Today's loss limit was reached, so no new purchases are made.",
    MAX_PORTFOLIO_DRAWDOWN: "The portfolio loss limit was reached, so no new purchases are made.",
    INSUFFICIENT_FUNDS: "There is not enough available cash for this purchase.",
    ZERO_POSITION_SIZE: "The allowed position size was too small to trade.",
    STALE_MARKET_DATA: "Market prices were out of date, so the trade was skipped for safety.",
    MISSING_MARKET_DATA: "Market prices were missing, so the trade was skipped for safety.",
    STALE_OPEN_POSITION_DATA:
      "Prices for open positions were out of date, so the trade was skipped for safety.",
    STALE_DECISION: "The signal was too old to act on.",
    TIMEFRAME_MISALIGNMENT: "Short-term and long-term trends disagreed.",
    TIMEFRAME_ALIGNMENT_UNAVAILABLE: "Trend data was incomplete, so the trade was skipped.",
    NO_OPEN_POSITION: "There was no open position to close.",
    DUPLICATE_TRADE: "This trade had already been recorded.",
    TRADE_EXECUTED: "The paper trade was carried out.",
    AI_DECISION: "Closed because the strategy signalled an exit.",
    ATR_TRAILING_EXIT: "Profit secured by the trailing stop.",
    MAX_POSITION_LOSS_EXIT: "Position closed by the protective stop-loss.",
    PARTIAL_PROFIT_TAKE: "Half of the position was sold to lock in profit.",
    MEANREV_STOP_LOSS_EXIT: "Position closed by the Mean Reversion protective stop-loss.",
    MEANREV_TRAILING_TP_EXIT: "Profit secured by the Mean Reversion trailing stop.",
    INVENTORY_SCALPER_TARGET_EXIT: "Position closed after reaching its profit target.",
    INVENTORY_SCALPER_HARD_STOP_EXIT: "Position closed by the protective stop-loss.",
    INVENTORY_SCALPER_TIME_STOP_EXIT: "Position closed because its 30-minute time limit ended.",
    INVENTORY_SCALPER_REGIME_EXIT: "Position closed because the market trend turned negative."
  });

  const STRATEGY_NAMES = Object.freeze({
    "3.1.0-ema-1h": "EMA 1h",
    "3.1.0-donchian-1h": "Donchian 1h",
    "3.1.0-xsmom-daily": "Momentum daily",
    "3.1.1-xsmom-daily": "Momentum daily",
    "3.1.0-meanrev-15m": "Mean Reversion 15m",
    "3.2.0-inventory-scalper": "Inventory Scalper 5m"
  });

  const ACTIVE_STRATEGIES = Object.freeze([
    "EMA 1h",
    "Donchian 1h",
    "Momentum daily",
    "Inventory Scalper 5m"
  ]);
  const DISABLED_STRATEGIES = Object.freeze([
    "Mean Reversion 15m (new purchases switched off)"
  ]);

  function describeReason(code) {
    if (typeof code !== "string") {
      return null;
    }
    const key = code.trim();
    return Object.prototype.hasOwnProperty.call(REASON_TEXT, key) ? REASON_TEXT[key] : null;
  }

  function describeStrategy(version) {
    return typeof version === "string" && Object.prototype.hasOwnProperty.call(STRATEGY_NAMES, version)
      ? STRATEGY_NAMES[version]
      : "Unknown strategy";
  }

  function describeTradingStatus({ agentStatus, emergencyStatus, regime } = {}) {
    if (emergencyStatus === "EMERGENCY_STOP") {
      return "Emergency stop: no new purchases are made.";
    }
    if (emergencyStatus === "PAUSED") {
      return "Trading is paused: no new purchases are made.";
    }
    if (agentStatus === "STOPPED") {
      return "The agent is stopped: nothing is being traded.";
    }
    if (agentStatus === "ERROR") {
      return "The agent reported an error: no new purchases until it recovers.";
    }
    if (regime && regime.regimeAvailable === false) {
      return "Bitcoin and Ethereum trend data is unavailable: Donchian and Momentum make no new purchases.";
    }
    if (regime && regime.regimeBullish === false) {
      return "Market trend is negative: Donchian and Momentum make no new purchases. EMA 1h and Inventory Scalper can still trade.";
    }
    if (regime && regime.regimeBullish === true) {
      return "Trading is active and the market trend is positive.";
    }
    return "Trading is active. The market trend is not available yet.";
  }

  function describeMarketTrend(regime) {
    if (!regime) {
      return "Not available yet";
    }
    if (regime.regimeAvailable === false) {
      return "Unknown (Bitcoin or Ethereum data missing)";
    }
    return regime.regimeBullish
      ? "Positive (Bitcoin and Ethereum are above their 50-day average)"
      : "Negative (Bitcoin and/or Ethereum are below their 50-day average)";
  }

  return Object.freeze({
    ACTIVE_STRATEGIES,
    DISABLED_STRATEGIES,
    describeReason,
    describeStrategy,
    describeTradingStatus,
    describeMarketTrend
  });
});
