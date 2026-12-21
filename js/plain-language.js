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
    TRADE_EXECUTED: "The trade was carried out.",
    LIVE_ORDER_FAILED: "The live order could not be completed on Bitvavo, so nothing was bought or sold.",
    LIVE_ORDER_TOO_SMALL: "The order was below Bitvavo's minimum order size, so it was skipped.",
    LIVE_MARKET_NOT_TRADABLE: "Bitvavo is not accepting market orders for this coin right now.",
    UNRESOLVED_LIVE_ORDERS: "A live order still has to be checked by hand, so no new live buys are made.",
    AI_DECISION: "Closed because the strategy signalled an exit.",
    MANUAL_SELL: "Sold by hand at the current price (Sell now).",
    ATR_TRAILING_EXIT: "Profit secured by the trailing stop.",
    MAX_POSITION_LOSS_EXIT: "Position closed by the protective stop-loss.",
    PARTIAL_PROFIT_TAKE: "Half of the position was sold to lock in profit.",
    MEANREV_STOP_LOSS_EXIT: "Position closed by the Mean Reversion protective stop-loss.",
    MEANREV_TRAILING_TP_EXIT: "Profit secured by the Mean Reversion trailing stop.",
    INVENTORY_SCALPER_TARGET_EXIT: "Position closed after reaching its profit target.",
    INVENTORY_SCALPER_HARD_STOP_EXIT: "Position closed by the protective stop-loss.",
    INVENTORY_SCALPER_TIME_STOP_EXIT: "Position closed because its 30-minute time limit ended.",
    INVENTORY_SCALPER_REGIME_EXIT: "Position closed because the market trend turned negative.",
    CRASH_REBOUND_TRIGGERED: "Bought after a market crash and a confirmed bounce.",
    CRASH_REBOUND_TRAILING_STOP: "Crash Rebound position closed by its 12% trailing stop.",
    CRASH_REBOUND_TIME_STOP: "Crash Rebound position closed after its 72-hour holding time.",
    DEEP_DIP_TRIGGERED: "Bought after this coin fell at least 18% within 12 hours.",
    DEEP_DIP_TARGET_REACHED: "Deep Dip position closed at its 6% profit target.",
    DEEP_DIP_TIME_STOP: "Deep Dip position closed after its 48-hour holding time.",
    DEEP_DIP_WATCHING: "Falling fast, but not yet 18% below its price of 12 hours ago.",
    DEEP_DIP_MARKET_WIDE_CRASH: "Too many coins are crashing at once; Deep Dip leaves market-wide crashes to Crash Rebound.",
    DEEP_DIP_WIDE_SPREAD: "The gap between buy and sell price is too wide to buy safely.",
    TREND_PULLBACK_TRIGGERED: "Bought a short dip in a coin that rose at least 8% this week while Bitcoin is in an uptrend.",
    TREND_PULLBACK_TRAILING_STOP: "Trend Pullback position closed by its trailing stop (4%, tightening to 3% above +6% and 2.5% above +10%).",
    TREND_PULLBACK_PROFIT_FLOOR: "Trend Pullback position closed by its profit floor: it had been well in profit and fell back to the protected level.",
    TREND_PULLBACK_TIME_STOP: "Trend Pullback position closed after its 6-day holding time.",
    TREND_PULLBACK_WATCHING: "Rising strongly this week; waiting for a short dip before buying.",
    TREND_PULLBACK_REGIME_OFF: "Rising strongly, but Bitcoin is below its 6-day average, so Trend Pullback does not buy.",
    TREND_PULLBACK_WIDE_SPREAD: "The gap between buy and sell price is too wide to buy safely.",
    TREND_PULLBACK_NO_SIGNAL: "Reference check of the Bitcoin trend for Trend Pullback; nothing to buy here.",
    TREND_PULLBACK_POSITION_HELD: "Trend Pullback position held; its trailing stop and profit floor are being followed.",
    AI_TRADER_TRIGGERED: "Bought on the AI's proposal, after a live check of price and spread; the Risk Manager approved it.",
    AI_TRADER_TARGET_REACHED: "Sold because the price reached the profit target the AI set for this trade.",
    AI_TRADER_STOP_REACHED: "Sold because the price fell to the stop the AI set (or moved up to) for this trade.",
    AI_TRADER_TIME_STOP: "Sold because the AI's maximum holding time for this trade ran out.",
    AI_TRADER_MODEL_EXIT: "Sold because the AI judged its reason for the trade was no longer valid.",
    AI_TRADER_POSITION_HELD: "AI position held until its target, stop or time limit, or until the AI exits it.",
    AI_TRADER_POSITION_DATA_UNAVAILABLE: "AI position held; its plan or price data is temporarily unavailable.",
    AI_TRADER_MARKET_DATA_UNAVAILABLE: "AI position held; market data is stale, so target and stop are not checked this cycle.",
    AI_TRADER_PRICE_MOVED: "The price moved too far from where the AI analysed it, so the proposal is not bought.",
    AI_TRADER_WIDE_SPREAD: "The spread is too wide for the AI's proposal to be bought now.",
    SQUEEZE_BREAKOUT_TRIGGERED: "Bought after Bitcoin broke out of a tight multi-day range; this coin is among the most-traded.",
    SQUEEZE_BREAKOUT_TIME_STOP: "Squeeze Breakout position closed after its 10-day holding time.",
    SQUEEZE_BREAKOUT_NO_SIGNAL: "Reference check of Bitcoin's daily range for Squeeze Breakout; no breakout today.",
    SQUEEZE_BREAKOUT_SQUEEZE_ACTIVE: "Bitcoin is moving in a tight range; waiting for it to close above its five-day high.",
    SQUEEZE_BREAKOUT_WINDOW_CLOSED: "Bitcoin broke out, but the one-hour buying window after the daily close has passed.",
    SQUEEZE_BREAKOUT_NOT_TOP_MARKET: "Not among the five most-traded coins, so Squeeze Breakout skips it.",
    SQUEEZE_BREAKOUT_REGIME_UNAVAILABLE: "Bitcoin's daily candles are unavailable, so Squeeze Breakout does not buy.",
    SQUEEZE_BREAKOUT_POSITION_HELD: "Squeeze Breakout position held until its 10-day limit or 6% hard stop.",
    SQUEEZE_BREAKOUT_POSITION_DATA_UNAVAILABLE: "Squeeze Breakout position held; its price data is temporarily unavailable.",
    DEEP_DIP_NOT_CLOSE: "The coin falling most right now, but still far from the 18% drop Deep Dip needs.",
    DEEP_DIP_POSITION_HELD: "Deep Dip position held until its 6% target or 48-hour limit."
  });

  const STRATEGY_NAMES = Object.freeze({
    "3.1.0-ema-1h": "EMA 1h",
    "3.1.0-donchian-1h": "Donchian 1h",
    "3.1.0-xsmom-daily": "Momentum daily",
    "3.1.1-xsmom-daily": "Momentum daily",
    "3.1.0-meanrev-15m": "Mean Reversion 15m",
    "3.2.0-inventory-scalper": "Inventory Scalper 5m",
    "3.3.0-crash-rebound": "Crash Rebound 1h",
    "3.4.0-deep-dip": "Deep Dip 15m",
    "3.5.0-trend-pullback": "Trend Pullback 1h",
    "3.5.1-trend-pullback": "Trend Pullback 1h",
    "3.6.0-squeeze-breakout": "Squeeze Breakout 1d",
    "4.0.0-ai-trader": "AI Trader (LLM)"
  });

  const ACTIVE_STRATEGIES = Object.freeze([
    "Crash Rebound 1h",
    "Deep Dip 15m",
    "Trend Pullback 1h",
    "Squeeze Breakout 1d",
    "AI Trader (LLM)"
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

  function describeTradingStatus({ agentStatus, emergencyStatus } = {}) {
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
    return "Yes, active. It buys as soon as one of these signals appears:";
  }

  // One bullet per active strategy for "Is the bot trading?". Returns [] when the bot cannot buy.
  function describeTradingStrategies({ agentStatus, emergencyStatus, regime, inactiveStrategies = [] } = {}) {
    if (emergencyStatus === "EMERGENCY_STOP" || emergencyStatus === "PAUSED"
      || agentStatus === "STOPPED" || agentStatus === "ERROR") {
      return [];
    }
    const bitcoinDown = Boolean(regime && regime.regimeAvailable === true && regime.regimeBullish === false);
    const inactive = new Set(Array.isArray(inactiveStrategies) ? inactiveStrategies : []);
    return [
      {
        name: "Trend Pullback",
        text: "buys a short dip in a coin that rose at least 8% this week, only while Bitcoin trends up.",
        note: bitcoinDown
          ? `On hold now: Bitcoin is below its 6-day average${describeRegimeValues(regime)}.`
          : null
      },
      {
        name: "Deep Dip",
        text: "buys a coin that falls at least 18% within 12 hours.",
        note: null
      },
      {
        name: "Crash Rebound",
        text: "buys after Bitcoin falls at least 20% within 72 hours and then bounces.",
        note: null
      },
      {
        name: "Squeeze Breakout",
        text: "buys the most-traded coins right after Bitcoin breaks out of a tight multi-day range.",
        note: null
      },
      {
        name: "AI Trader",
        text: "a language model proposes a few well-argued trades with their own target and stop; the Risk Manager still decides.",
        note: null
      }
    ].map((item) => inactive.has(item.name)
      ? { ...item, note: "INACTIVE: switched off in Settings, so it buys nothing." }
      : item);
  }

  function describeMarketTrend(regime) {
    if (!regime) {
      return "Not available yet";
    }
    if (regime.regimeAvailable === false) {
      return "Unknown (Bitcoin data missing)";
    }
    return regime.regimeBullish
      ? `Positive (Bitcoin is above its 6-day average${describeRegimeValues(regime)})`
      : `Negative (Bitcoin is below its 6-day average${describeRegimeValues(regime)})`;
  }

  const EURO_FORMAT = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0
  });

  function positivePrice(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
  }

  // ": €80,000 vs. average €82,000", or "" when the values were not recorded.
  function describeRegimeValues(regime) {
    const close = positivePrice(regime && regime.btcClose);
    const average = positivePrice(regime && regime.btcAverage);
    if (average === null) {
      return "";
    }
    return close === null
      ? ` of ${EURO_FORMAT.format(average)}`
      : `: ${EURO_FORMAT.format(close)} vs. average ${EURO_FORMAT.format(average)}`;
  }

  const AGENT_ERROR_STAGES = Object.freeze({
    "market-ingestion": "while fetching market prices and candles from Bitvavo",
    "snapshot-refresh": "while refreshing current market prices",
    "execution-snapshot-refresh": "while refreshing prices just before trading",
    "ai-analysis": "while the strategy was analysing the markets",
    "paper-trading": "while processing trades",
    "position-exits": "while checking open positions",
    "position-exit-monitor": "while checking open positions",
    retention: "while cleaning up old data"
  });

  const AGENT_ERROR_FIXED_MESSAGES = Object.freeze({
    "Interrupted runtime activity was detected during startup.":
      "The bot was restarted while it was busy, so the interrupted run was marked as failed.",
    "Runtime position exit monitor failed.":
      "The one-minute check of open positions failed.",
    "Paper portfolio emergency drawdown threshold reached.":
      "The portfolio loss limit was reached, so trading was stopped for safety.",
    "Live portfolio emergency drawdown threshold reached.":
      "The live portfolio loss limit was reached, so trading was stopped for safety."
  });

  function describeAgentErrorCause(code) {
    if (/POSTGRES|DATABASE|_READ_FAILED|_WRITE_FAILED|STORAGE/.test(code)) {
      return "The database on the Raspberry Pi did not respond in time.";
    }
    if (/BITVAVO|PROVIDER|MARKET_DATA|TICKER|CANDLE/.test(code)) {
      return "Market data from Bitvavo could not be fetched or stored.";
    }
    if (/TIMEOUT/.test(code)) {
      return "A step took longer than allowed.";
    }
    return "An unexpected error occurred.";
  }

  // Explains a stored agent error message ("Runtime cycle failed during <stage> (<CODE>).").
  function describeAgentError(message) {
    if (typeof message !== "string" || !message.trim()) {
      return "The agent reported an error. No details are available yet.";
    }
    const text = message.trim();
    if (Object.prototype.hasOwnProperty.call(AGENT_ERROR_FIXED_MESSAGES, text)) {
      return AGENT_ERROR_FIXED_MESSAGES[text];
    }
    const match = /^Runtime cycle failed during ([a-z][a-z0-9-]*) \(([A-Z0-9_]+)\)\.$/.exec(text);
    if (!match) {
      return "The agent reported an error.";
    }
    const [, stage, code] = match;
    const where = AGENT_ERROR_STAGES[stage] || `during the ${stage} step`;
    return `The last run failed ${where}. ${describeAgentErrorCause(code)}`;
  }

  return Object.freeze({
    ACTIVE_STRATEGIES,
    describeAgentError,
    describeReason,
    describeStrategy,
    describeTradingStatus,
    describeTradingStrategies,
    describeMarketTrend
  });
});
