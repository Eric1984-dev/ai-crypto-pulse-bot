import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createBitvavoPublicClient } from "../../raspberry-pi/src/services/bitvavo-public-client.mjs";

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_FEE_RATE = 0.0025;
const BASE_SLIPPAGE_RATE = 0.001;
const STARTING_BALANCE = 2000;
const MAX_POSITIONS = 9;
const MAX_POSITION_FRACTION = 0.1;
const MAX_POSITION_LOSS_FRACTION = 0.05;
const ATR_MULTIPLE = 3;
const MIN_DAILY_TURNOVER_EUR = 100_000;
const MARKET_LIMIT = 40;
const STABLECOIN_BASES = new Set([
  "DAI", "EURC", "EURCV", "FDUSD", "PYUSD", "TUSD", "USDC", "USDE",
  "USDP", "USDT"
]);
const STRATEGIES = Object.freeze(["DONCHIAN_20_10", "EMA_12_26", "CROSS_SECTIONAL_3D_7D_14D"]);
const SPLITS = Object.freeze(["train", "validation", "test"]);

async function main() {
  const snapshotArgument = process.argv.find((argument) => argument.startsWith("--snapshot="));
  const snapshot = snapshotArgument
    ? JSON.parse(await readFile(resolve(snapshotArgument.slice("--snapshot=".length)), "utf8"))
    : await fetchSnapshot();
  validateSnapshot(snapshot);
  const markets = normalizeMarkets(snapshot);
  if (markets.length < 3) {
    throw new Error(`Only ${markets.length} liquid, non-stable EUR markets have usable candles.`);
  }

  const timeline = [...new Set(markets.flatMap(({ fourHourCandles }) =>
    fourHourCandles.map(({ timestamp }) => timestamp)
  ))].sort((left, right) => left - right);
  if (timeline.length < 100) {
    throw new Error(`Only ${timeline.length} common timeline points are available.`);
  }
  const splitAt = [Math.floor(timeline.length * 0.6), Math.floor(timeline.length * 0.8)];
  const snapshotHash = createHash("sha256")
    .update(JSON.stringify(snapshot))
    .digest("hex");
  const results = [];

  for (const strategy of STRATEGIES) {
    for (const split of SPLITS) {
      const startIndex = split === "train" ? 0 : split === "validation" ? splitAt[0] : splitAt[1];
      const endIndex = split === "train" ? splitAt[0] : split === "validation" ? splitAt[1] : timeline.length;
      for (const spreadStressPct of [0, 0.1, 0.2]) {
        const simulation = simulate({
          markets,
          timeline,
          startIndex,
          endIndex,
          strategy,
          spreadStressPct
        });
        results.push({
          strategy,
          split,
          spreadStressPct,
          ...summarize(simulation, timeline[startIndex], timeline[endIndex - 1])
        });
      }
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    source: "public Bitvavo candles and 24-hour quote turnover; not Pi watched-market history",
    snapshotHash,
    marketCount: markets.length,
    symbols: markets.map(({ symbol }) => symbol),
    candleCoverage: summarizeCoverage(markets),
    assumptions: {
      startBalanceEur: STARTING_BALANCE,
      maxOpenPositions: MAX_POSITIONS,
      maxPositionFraction: MAX_POSITION_FRACTION,
      feePerSidePct: BASE_FEE_RATE * 100,
      slippagePerSidePct: BASE_SLIPPAGE_RATE * 100,
      spreadStressPct: "full round-trip spread width, charged half per side",
      maxNetLossFraction: MAX_POSITION_LOSS_FRACTION,
      atrTrail: `${ATR_MULTIPLE}x ATR(14) on closed 4h candles`,
      entries: "strategy signal at closed 4h bar; simulated fill at next 4h open",
      stopFill: "gap-aware stop-price simulation with adverse slippage; intrabar path unknown",
      candidateSelection: "fixed parameters; validation/test are not used to tune"
    },
    results
  };
  const outputDirectory = join(
    process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"),
    "CryptoPulseResearch",
    "public-strategy-sanity"
  );
  await mkdir(outputDirectory, { recursive: true });
  const inputSnapshotPath = join(outputDirectory, `snapshot-${snapshotHash}.json`);
  try {
    await writeFile(inputSnapshotPath, `${JSON.stringify(snapshot)}\n`, { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  report.inputSnapshotPath = inputSnapshotPath;
  const outputPath = join(outputDirectory, `sanity-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
  console.log(JSON.stringify({ outputPath, ...report }, null, 2));
}

async function fetchSnapshot() {
  const client = createBitvavoPublicClient();
  const tickers = await client.fetchTickers();
  const selected = tickers
    .filter((ticker) => typeof ticker.market === "string"
      && /^[A-Z0-9]+-EUR$/.test(ticker.market)
      && !STABLECOIN_BASES.has(ticker.market.split("-")[0])
      && Number.isFinite(Number(ticker.volumeQuote))
      && Number(ticker.volumeQuote) >= MIN_DAILY_TURNOVER_EUR)
    .sort((left, right) => Number(right.volumeQuote) - Number(left.volumeQuote))
    .slice(0, MARKET_LIMIT);
  const markets = await mapLimit(selected, 2, async (ticker) => {
    const [fourHourRows, dailyRows] = await Promise.all([
      client.fetchCandles(ticker.market, "4h", { limit: 500 }),
      client.fetchCandles(ticker.market, "1d", { limit: 500 })
    ]);
    return {
      symbol: ticker.market,
      volumeQuote24h: Number(ticker.volumeQuote),
      fourHourCandles: fourHourRows,
      dailyCandles: dailyRows
    };
  });
  return {
    asOf: new Date().toISOString(),
    source: "public Bitvavo API",
    markets
  };
}

function normalizeMarkets(snapshot) {
  const asOfMs = Date.parse(snapshot.asOf);
  return snapshot.markets.flatMap((market) => {
    const symbol = market.symbol;
    const volumeQuote24h = Number(market.volumeQuote24h);
    if (typeof symbol !== "string" || !/^[A-Z0-9]+-EUR$/.test(symbol)
      || STABLECOIN_BASES.has(symbol.split("-")[0])
      || !Number.isFinite(volumeQuote24h) || volumeQuote24h < MIN_DAILY_TURNOVER_EUR) {
      return [];
    }
    const fourHourCandles = normalizeCandles(market.fourHourCandles, FOUR_HOURS_MS, asOfMs);
    const dailyCandles = normalizeCandles(market.dailyCandles, DAY_MS, asOfMs);
    if (fourHourCandles.length < 100 || dailyCandles.length < 55) {
      return [];
    }
    return [{
      symbol,
      volumeQuote24h,
      fourHourCandles,
      dailyCandles,
      fourHourByTimestamp: new Map(fourHourCandles.map((candle) => [candle.timestamp, candle])),
      fourHourIndexByTimestamp: new Map(fourHourCandles.map((candle, index) => [candle.timestamp, index])),
      atrByIndex: calculateAtrSeries(fourHourCandles),
      ema12: calculateEmaSeries(fourHourCandles.map(({ close }) => close), 12),
      ema26: calculateEmaSeries(fourHourCandles.map(({ close }) => close), 26)
    }];
  });
}

function normalizeCandles(rows, intervalMs, asOfMs) {
  if (!Array.isArray(rows)) {
    return [];
  }
  const unique = new Map();
  for (const row of rows) {
    const candle = Array.isArray(row)
      ? {
        timestamp: Number(row[0]),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5])
      }
      : null;
    if (!candle || !Number.isSafeInteger(candle.timestamp)
      || candle.timestamp % intervalMs !== 0
      || candle.timestamp + intervalMs > asOfMs
      || ![candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite)
      || candle.open <= 0 || candle.close <= 0 || candle.low <= 0 || candle.volume < 0
      || candle.high < Math.max(candle.open, candle.close, candle.low)
      || candle.low > Math.min(candle.open, candle.close)) {
      continue;
    }
    unique.set(candle.timestamp, candle);
  }
  return [...unique.values()].sort((left, right) => left.timestamp - right.timestamp);
}

function simulate({ markets, timeline, startIndex, endIndex, strategy, spreadStressPct }) {
  const extraCostPerSide = spreadStressPct / 200;
  const adverseFactor = 1 - BASE_SLIPPAGE_RATE - extraCostPerSide;
  const buyAdverseFactor = 1 + BASE_SLIPPAGE_RATE + extraCostPerSide;
  let cash = STARTING_BALANCE;
  const positions = new Map();
  const marketStates = new Map(markets.map((market) => [market.symbol, market]));
  const pending = new Map();
  const closedTrades = [];
  const equityCurve = [];
  const segmentTimes = timeline.slice(startIndex, endIndex);

  for (const timestamp of segmentTimes) {
    const barBySymbol = new Map(markets.flatMap((market) => {
      const candle = market.fourHourByTimestamp.get(timestamp);
      return candle ? [[market.symbol, candle]] : [];
    }));

    for (const [symbol, position] of [...positions]) {
      const candle = barBySymbol.get(symbol);
      if (!candle) {
        continue;
      }
      const stopTriggered = candle.low <= position.stopPrice;
      const pendingExit = pending.get(symbol) === "SELL";
      if (stopTriggered || pendingExit) {
        const rawExit = stopTriggered
          ? Math.min(candle.open, position.stopPrice)
          : candle.open;
        closePosition(symbol, position, rawExit, adverseFactor, closedTrades, (value) => {
          cash += value;
        });
        positions.delete(symbol);
        pending.delete(symbol);
        continue;
      }
      position.highWater = Math.max(position.highWater, candle.high);
      const index = marketIndexByTimestamp(marketBySymbol(markets, symbol), timestamp);
      const atr = marketBySymbol(markets, symbol).atrByIndex[index];
      if (atr > 0) {
        position.stopPrice = Math.max(position.maximumLossStop, position.highWater - ATR_MULTIPLE * atr);
      }
    }

    for (const [symbol, action] of [...pending]) {
      pending.delete(symbol);
      if (action !== "BUY" || positions.has(symbol)) {
        continue;
      }
      const candle = barBySymbol.get(symbol);
      const market = marketStates.get(symbol);
      if (!candle || positions.size >= MAX_POSITIONS) {
        continue;
      }
      const equity = markPortfolio(cash, positions, barBySymbol);
      const notional = Math.min(equity * MAX_POSITION_FRACTION, cash / (1 + BASE_FEE_RATE));
      if (notional <= 0) {
        continue;
      }
      const executionPrice = candle.open * buyAdverseFactor;
      const amount = notional / executionPrice;
      const entryFee = notional * BASE_FEE_RATE;
      const costBasis = notional + entryFee;
      cash -= costBasis;
      const signalIndex = marketIndexByTimestamp(market, timestamp - FOUR_HOURS_MS);
      const atr = signalIndex >= 0 ? market.atrByIndex[signalIndex] : 0;
      const maximumLossStop = costBasis * (1 - MAX_POSITION_LOSS_FRACTION)
        / (amount * adverseFactor * (1 - BASE_FEE_RATE));
      positions.set(symbol, {
        amount,
        entryPrice: candle.open,
        costBasis,
        highWater: executionPrice,
        maximumLossStop,
        stopPrice: Math.max(maximumLossStop, executionPrice - ATR_MULTIPLE * atr),
        lastMark: candle.open
      });
    }

    const closeSignals = signalAtClose(strategy, markets, timestamp, positions);
    for (const [symbol, action] of closeSignals) {
      if (action === "SELL" && positions.has(symbol)) {
        pending.set(symbol, "SELL");
      } else if (action === "BUY" && !positions.has(symbol)) {
        pending.set(symbol, "BUY");
      }
    }

    for (const [symbol, position] of positions) {
      const candle = barBySymbol.get(symbol);
      if (candle) {
        position.lastMark = candle.close;
      }
    }
    equityCurve.push({
      timestamp,
      equity: markPortfolio(cash, positions, barBySymbol)
    });
  }

  if (segmentTimes.length) {
    const finalTimestamp = segmentTimes.at(-1);
    for (const [symbol, position] of [...positions]) {
      const candle = marketStates.get(symbol).fourHourByTimestamp.get(finalTimestamp);
      closePosition(
        symbol,
        position,
        candle?.close ?? position.lastMark,
        adverseFactor,
        closedTrades,
        (value) => { cash += value; }
      );
      positions.delete(symbol);
    }
    equityCurve.push({ timestamp: finalTimestamp, equity: cash });
  }
  return { trades: closedTrades, equityCurve };
}

function signalAtClose(strategy, markets, timestamp, positions) {
  if (strategy === "CROSS_SECTIONAL_3D_7D_14D") {
    if ((timestamp + FOUR_HOURS_MS) % DAY_MS !== 0) {
      return [];
    }
    const ranked = markets.flatMap((market) => {
      const dailyIndex = lastClosedIndex(market.dailyCandles, timestamp + FOUR_HOURS_MS, DAY_MS);
      if (dailyIndex < 14) {
        return [];
      }
      const closes = market.dailyCandles.map(({ close }) => close);
      const score = [3, 7, 14].reduce((total, lookback) =>
        total + (closes[dailyIndex] / closes[dailyIndex - lookback] - 1), 0) / 3;
      return score > 0 ? [{ symbol: market.symbol, score }] : [];
    }).sort((left, right) => right.score - left.score);
    const topThree = new Set(ranked.slice(0, 3).map(({ symbol }) => symbol));
    const topFive = new Set(ranked.slice(0, 5).map(({ symbol }) => symbol));
    return markets.flatMap(({ symbol }) => {
      if (positions.has(symbol) && !topFive.has(symbol)) return [[symbol, "SELL"]];
      if (!positions.has(symbol) && topThree.has(symbol)) return [[symbol, "BUY"]];
      return [];
    });
  }

  return markets.flatMap((market) => {
    const index = marketIndexByTimestamp(market, timestamp);
    if (index < 56) {
      return [];
    }
    const candle = market.fourHourCandles[index];
    const previous = market.fourHourCandles[index - 1];
    const currentDailyIndex = lastClosedIndex(market.dailyCandles, timestamp + FOUR_HOURS_MS, DAY_MS);
    if (!hasBullishDailyRegime(market.dailyCandles, currentDailyIndex)) {
      return positions.has(market.symbol) ? [[market.symbol, "SELL"]] : [];
    }
    if (strategy === "DONCHIAN_20_10") {
      const priorHigh = Math.max(...market.fourHourCandles.slice(index - 20, index)
        .map(({ high }) => high));
      const previousChannelHigh = Math.max(...market.fourHourCandles.slice(index - 21, index - 1)
        .map(({ high }) => high));
      if (candle.close > priorHigh && previous.close <= previousChannelHigh) {
        return [[market.symbol, "BUY"]];
      }
      const exitFloor = Math.min(...market.fourHourCandles.slice(index - 10, index)
        .map(({ low }) => low));
      return candle.close < exitFloor && positions.has(market.symbol)
        ? [[market.symbol, "SELL"]]
        : [];
    }
    const averageVolume = market.fourHourCandles.slice(index - 20, index)
      .reduce((total, row) => total + row.volume, 0) / 20;
    const crossedUp = market.ema12[index] > market.ema26[index]
      && market.ema12[index - 1] <= market.ema26[index - 1]
      && candle.volume >= averageVolume;
    const crossedDown = market.ema12[index] < market.ema26[index]
      && market.ema12[index - 1] >= market.ema26[index - 1];
    if (crossedUp) return [[market.symbol, "BUY"]];
    return crossedDown && positions.has(market.symbol) ? [[market.symbol, "SELL"]] : [];
  });
}

function actionFor(strategy, market, index) {
  if (strategy === "DONCHIAN_20_10") {
    const floor = Math.min(...market.fourHourCandles.slice(index - 10, index)
      .map(({ low }) => low));
    return market.fourHourCandles[index].close < floor ? "SELL" : null;
  }
  return market.ema12[index] < market.ema26[index]
    && market.ema12[index - 1] >= market.ema26[index - 1] ? "SELL" : null;
}

function hasBullishDailyRegime(candles, index) {
  if (index < 54) {
    return false;
  }
  const closes = candles.slice(0, index + 1).map(({ close }) => close);
  const currentEma = calculateEma(closes, 50);
  const previousEma = calculateEma(closes.slice(0, -5), 50);
  return currentEma !== null && previousEma !== null
    && candles[index].close > currentEma && currentEma > previousEma;
}

function closePosition(symbol, position, rawPrice, adverseFactor, trades, addCash) {
  const executionPrice = rawPrice * adverseFactor;
  const grossProceeds = position.amount * executionPrice;
  const exitFee = grossProceeds * BASE_FEE_RATE;
  const netProceeds = grossProceeds - exitFee;
  const netPnl = netProceeds - position.costBasis;
  const grossPnl = (rawPrice - position.entryPrice) * position.amount;
  addCash(netProceeds);
  trades.push({
    symbol,
    entryPrice: position.entryPrice,
    exitPrice: rawPrice,
    netPnl,
    netReturnPct: netPnl / position.costBasis * 100,
    grossReturnPct: (rawPrice / position.entryPrice - 1) * 100,
    grossPnl,
    costEur: grossPnl - netPnl
  });
}

function markPortfolio(cash, positions, barBySymbol) {
  let marketValue = 0;
  for (const [symbol, position] of positions) {
    marketValue += position.amount * (barBySymbol.get(symbol)?.close ?? position.lastMark);
  }
  return cash + marketValue;
}

function summarize({ trades, equityCurve }, start, end) {
  const winners = trades.filter(({ netPnl }) => netPnl > 0);
  const losers = trades.filter(({ netPnl }) => netPnl < 0);
  const grossWinners = trades.filter(({ grossPnl }) => grossPnl > 0);
  const grossLosers = trades.filter(({ grossPnl }) => grossPnl < 0);
  const positiveSum = winners.reduce((total, trade) => total + trade.netPnl, 0);
  const negativeSum = Math.abs(losers.reduce((total, trade) => total + trade.netPnl, 0));
  let peak = STARTING_BALANCE;
  let maxDrawdownPct = 0;
  for (const { equity } of equityCurve) {
    peak = Math.max(peak, equity);
    if (peak > 0) maxDrawdownPct = Math.max(maxDrawdownPct, (peak - equity) / peak * 100);
  }
  const days = Math.max((end - start + FOUR_HOURS_MS) / DAY_MS, 1 / 6);
  const netPnl = trades.reduce((total, trade) => total + trade.netPnl, 0);
  return {
    startUtc: new Date(start).toISOString(),
    endUtc: new Date(end + FOUR_HOURS_MS).toISOString(),
    trades: trades.length,
    tradesPerDay: round(trades.length / days),
    netPnlEur: round(netPnl),
    netExpectancyEur: trades.length ? round(netPnl / trades.length) : null,
    netExpectancyPct: trades.length
      ? round(trades.reduce((total, trade) => total + trade.netReturnPct, 0) / trades.length)
      : null,
    averageGrossReturnPct: trades.length
      ? round(trades.reduce((total, trade) => total + trade.grossReturnPct, 0) / trades.length)
      : null,
    averageGrossWinningReturnPct: grossWinners.length
      ? round(grossWinners.reduce((total, trade) => total + trade.grossReturnPct, 0) / grossWinners.length)
      : null,
    averageGrossLosingReturnPct: grossLosers.length
      ? round(grossLosers.reduce((total, trade) => total + trade.grossReturnPct, 0) / grossLosers.length)
      : null,
    profitFactor: negativeSum > 0 ? round(positiveSum / negativeSum) : null,
    winRatePct: trades.length ? round(winners.length / trades.length * 100) : null,
    maxDrawdownPct: round(maxDrawdownPct),
    totalCostsEur: round(trades.reduce((total, trade) => total + trade.costEur, 0))
  };
}

function summarizeCoverage(markets) {
  return markets.map(({ symbol, fourHourCandles, dailyCandles, volumeQuote24h }) => ({
    symbol,
    volumeQuote24h: round(volumeQuote24h),
    fourHourCount: fourHourCandles.length,
    dailyCount: dailyCandles.length,
    first4h: new Date(fourHourCandles[0].timestamp).toISOString(),
    last4h: new Date(fourHourCandles.at(-1).timestamp).toISOString()
  }));
}

function calculateAtrSeries(candles) {
  return candles.map((_, index) => {
    if (index < 14) return null;
    const recent = candles.slice(index - 13, index + 1);
    let total = 0;
    for (let offset = 1; offset < recent.length; offset += 1) {
      const previousClose = recent[offset - 1].close;
      const candle = recent[offset];
      total += Math.max(
        candle.high - candle.low,
        Math.abs(candle.high - previousClose),
        Math.abs(candle.low - previousClose)
      );
    }
    return total / (recent.length - 1);
  });
}

function calculateEmaSeries(values, period) {
  return values.map((_, index) => calculateEma(values.slice(0, index + 1), period));
}

function calculateEma(values, period) {
  if (values.length < period) return null;
  const multiplier = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((total, value) => total + value, 0) / period;
  for (let index = period; index < values.length; index += 1) {
    ema = values[index] * multiplier + ema * (1 - multiplier);
  }
  return ema;
}

function lastClosedIndex(candles, closeTime, intervalMs) {
  let low = 0;
  let high = candles.length - 1;
  let result = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (candles[middle].timestamp + intervalMs <= closeTime) {
      result = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return result;
}

function marketBySymbol(markets, symbol) {
  const market = markets.find((candidate) => candidate.symbol === symbol);
  if (!market) throw new Error(`Missing market state for ${symbol}.`);
  return market;
}

function marketIndexByTimestamp(market, timestamp) {
  return market.fourHourIndexByTimestamp.get(timestamp) ?? -1;
}

async function mapLimit(values, limit, mapper) {
  const results = Array(values.length);
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= values.length) return;
      results[index] = await mapper(values[index]);
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
  return results;
}

function validateSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object"
    || !Number.isFinite(Date.parse(snapshot.asOf))
    || !Array.isArray(snapshot.markets) || snapshot.markets.length > 100) {
    throw new TypeError("Snapshot must contain an as-of timestamp and a bounded market array.");
  }
}

function round(value) {
  return Number.isFinite(value) ? Number(value.toFixed(4)) : null;
}

await main();
