import { queryReadOnly, readFiniteNumber, readTimestamp } from "./postgres-read.mjs";
import { profileIdForMode } from "../services/trading-mode.mjs";

// Read-only market data for the AI Trader brief (API pool). Writes go through the paper role.
const QUOTES_SQL = `
  SELECT market_data.symbol, market_data.price, market_data.volume, market_data.daily_change,
         market_data.high_24h, market_data.low_24h, market_data.bid, market_data.ask,
         market_data.captured_at
  FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market
  JOIN public."AI_Crypto_Bot_Market_Data" AS market_data
    ON market_data.symbol = watched_market.symbol
  WHERE watched_market.enabled IS TRUE
  ORDER BY watched_market.priority ASC, watched_market.symbol ASC
  LIMIT 500
`;
const CANDLES_SQL = `
  SELECT candle.symbol, candle."timestamp", candle.open, candle.high, candle.low, candle.close,
         candle.volume
  FROM public."AI_Crypto_Bot_Watched_Markets" AS watched_market
  CROSS JOIN LATERAL (
    SELECT stored.symbol, stored."timestamp", stored.open, stored.high, stored.low, stored.close,
           stored.volume
    FROM public."AI_Crypto_Bot_Candles" AS stored
    WHERE stored.symbol = watched_market.symbol AND stored.interval = $1
    ORDER BY stored."timestamp" DESC
    LIMIT $2
  ) AS candle
  WHERE watched_market.enabled IS TRUE
  ORDER BY candle.symbol ASC, candle."timestamp" ASC
`;
const OPEN_POSITIONS_SQL = `
  SELECT symbol, strategy_version, entry_price, amount, current_price, created_at
  FROM public."AI_Crypto_Bot_Positions"
  WHERE status = 'OPEN'
    AND portfolio_id IN (
      SELECT id FROM public."AI_Crypto_Bot_Portfolios" WHERE user_id = $1::uuid
    )
  ORDER BY created_at ASC
  LIMIT 50
`;

export class AiTraderRepository {
  constructor(pool, { logger = console, readTradingMode = null } = {}) {
    this.pool = pool;
    this.logger = logger;
    this.readTradingMode = readTradingMode;
  }

  async readQuotes() {
    const result = await queryReadOnly(this.pool, QUOTES_SQL, [], {
      logger: this.logger,
      operationName: "ai_trader_quotes"
    });
    return result.rows.map((row) => ({
      symbol: row.symbol,
      price: readFiniteNumber(row.price, "price"),
      volume: readFiniteNumber(row.volume, "volume"),
      dailyChange: readFiniteNumber(row.daily_change, "daily change"),
      high24h: readFiniteNumber(row.high_24h, "high"),
      low24h: readFiniteNumber(row.low_24h, "low"),
      bid: row.bid === null ? null : readFiniteNumber(row.bid, "bid"),
      ask: row.ask === null ? null : readFiniteNumber(row.ask, "ask"),
      capturedAt: readTimestamp(row.captured_at, "captured at")
    }));
  }

  // Candles per symbol, oldest first.
  async readCandles(interval, limit) {
    if (!["1h", "1d"].includes(interval) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new TypeError("A supported interval and a bounded limit are required.");
    }
    const result = await queryReadOnly(this.pool, CANDLES_SQL, [interval, limit], {
      logger: this.logger,
      operationName: `ai_trader_candles_${interval}`
    });
    const bySymbol = new Map();
    for (const row of result.rows) {
      const list = bySymbol.get(row.symbol) ?? [];
      list.push({
        timestamp: readTimestamp(row.timestamp, "candle timestamp"),
        open: readFiniteNumber(row.open, "open"),
        high: readFiniteNumber(row.high, "high"),
        low: readFiniteNumber(row.low, "low"),
        close: readFiniteNumber(row.close, "close"),
        volume: readFiniteNumber(row.volume, "volume")
      });
      bySymbol.set(row.symbol, list);
    }
    return bySymbol;
  }

  async readOpenPositions() {
    // The AI Trader manages the positions of the ACTIVE mode only (paper or live portfolio).
    const mode = this.readTradingMode ? await this.readTradingMode() : "PAPER";
    const result = await queryReadOnly(this.pool, OPEN_POSITIONS_SQL, [profileIdForMode(mode)], {
      logger: this.logger,
      operationName: "ai_trader_open_positions"
    });
    return result.rows.map((row) => ({
      symbol: row.symbol,
      strategy_version: row.strategy_version,
      entry_price: readFiniteNumber(row.entry_price, "entry price"),
      amount: readFiniteNumber(row.amount, "amount"),
      current_price: readFiniteNumber(row.current_price, "current price"),
      created_at: readTimestamp(row.created_at, "position opened at")
    }));
  }
}
