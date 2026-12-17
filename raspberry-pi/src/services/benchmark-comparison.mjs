// Weekly benchmark comparison: does the portfolio beat simply holding the market?
// Pure functions only. Read-only; nothing is persisted (recommendation architecture).

export const BENCHMARK_CALCULATION_VERSION = "benchmark-1.0";
export const BENCHMARK_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_BENCHMARK_WEEKS = 12;
export const BTC_SYMBOL = "BTC-EUR";
// Alpha below this many percentage points is reported as "in line" rather than a win or loss.
export const BENCHMARK_NOISE_PP = 0.25;
// A week with fewer closed trades than this is flagged as a thin sample.
export const BENCHMARK_MIN_CLOSED_TRADES = 10;

export function benchmarkWindows(now, weeks) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())
    || !Number.isInteger(weeks) || weeks < 1 || weeks > MAX_BENCHMARK_WEEKS) {
    throw new TypeError("Benchmark window parameters are invalid.");
  }
  const windows = [];
  for (let index = 0; index < weeks; index += 1) {
    const end = now.getTime() - index * BENCHMARK_WEEK_MS;
    windows.push({ start: new Date(end - BENCHMARK_WEEK_MS), end: new Date(end) });
  }
  return windows.reverse();
}

// snapshots: [{ capturedAt: Date, portfolioValue, availableBalance }] sorted ascending.
// closedTrades: [{ createdAt: Date, realizedPnl }] SELL trades.
// prices: { [boundaryIso]: Map<symbol, closePrice> } price at each window boundary.
export function buildWeeklyBenchmark({ now, weeks, snapshots, closedTrades = [], prices }) {
  const windows = benchmarkWindows(now, weeks);
  const rows = windows.map(({ start, end }) => {
    const inWindow = snapshots.filter(({ capturedAt }) =>
      capturedAt >= start && capturedAt <= end);
    const before = lastAtOrBefore(snapshots, start);
    const startSnapshot = before || inWindow[0] || null;
    const endSnapshot = lastAtOrBefore(snapshots, end);
    const startPrices = prices[start.toISOString()];
    const endPrices = prices[end.toISOString()];

    const base = {
      start: start.toISOString(),
      end: end.toISOString(),
      closedTrades: closedTrades.filter(({ createdAt }) => createdAt > start && createdAt <= end).length
    };
    if (!startSnapshot || !endSnapshot || endSnapshot.capturedAt <= startSnapshot.capturedAt
      || !(startSnapshot.portfolioValue > 0) || !startPrices || !endPrices) {
      return { ...base, status: "NO_DATA" };
    }

    const partial = !before; // portfolio did not exist yet at the window start
    const portfolioReturn = pct(endSnapshot.portfolioValue / startSnapshot.portfolioValue - 1);
    const exposure = averageExposure(inWindow.length > 0 ? inWindow : [startSnapshot]);

    const returns = [];
    for (const [symbol, startPrice] of startPrices) {
      const endPrice = endPrices.get(symbol);
      if (startPrice > 0 && endPrice > 0) {
        returns.push({ symbol, value: endPrice / startPrice - 1 });
      }
    }
    if (returns.length === 0) {
      return { ...base, status: "NO_DATA" };
    }
    const basket = pct(mean(returns.map(({ value }) => value)));
    const basketMedian = pct(median(returns.map(({ value }) => value)));
    const btc = returns.find(({ symbol }) => symbol === BTC_SYMBOL);
    const btcReturn = btc ? pct(btc.value) : null;
    const advancing = returns.filter(({ value }) => value > 0).length;

    // Cash earns nothing, so the fair yardstick is the basket scaled by how invested we were.
    const exposureMatched = round(basket * exposure, 2);
    const alpha = round(portfolioReturn - exposureMatched, 2);
    const closedTradeCount = base.closedTrades;

    return {
      ...base,
      status: partial ? "PARTIAL" : "OK",
      portfolioReturnPct: portfolioReturn,
      averageExposurePct: round(exposure * 100, 1),
      basketReturnPct: basket,
      basketMedianReturnPct: basketMedian,
      btcReturnPct: btcReturn,
      exposureMatchedBasketPct: exposureMatched,
      alphaPct: alpha,
      verdict: alpha > BENCHMARK_NOISE_PP ? "BEAT" : alpha < -BENCHMARK_NOISE_PP ? "LAGGED" : "IN_LINE",
      marketsCompared: returns.length,
      marketsAdvancing: advancing,
      thinSample: closedTradeCount < BENCHMARK_MIN_CLOSED_TRADES
    };
  });

  const scored = rows.filter(({ status }) => status === "OK" || status === "PARTIAL");
  return {
    calculationVersion: BENCHMARK_CALCULATION_VERSION,
    generatedAt: now.toISOString(),
    weeks,
    windows: rows,
    summary: {
      weeksScored: scored.length,
      weeksBeat: scored.filter(({ verdict }) => verdict === "BEAT").length,
      weeksLagged: scored.filter(({ verdict }) => verdict === "LAGGED").length,
      cumulativeAlphaPct: round(scored.reduce((sum, { alphaPct }) => sum + alphaPct, 0), 2),
      closedTrades: scored.reduce((sum, { closedTrades: count }) => sum + count, 0)
    },
    notes: [
      "Windows are rolling 7-day periods ending now, not calendar weeks.",
      "Basket = equal-weight average of the markets enabled now that have prices at both window edges; markets disabled earlier are not included (survivorship).",
      "Exposure-matched benchmark = basket return x average share of the portfolio that was invested; idle cash earns 0.",
      "Alpha = portfolio return minus the exposure-matched basket, in percentage points; weekly alphas are summed, not compounded.",
      "Results from weeks with few closed trades are noise; a verdict needs many weeks across rising and falling markets."
    ]
  };
}

function lastAtOrBefore(snapshots, moment) {
  let found = null;
  for (const snapshot of snapshots) {
    if (snapshot.capturedAt <= moment) {
      found = snapshot;
    } else {
      break;
    }
  }
  return found;
}

function averageExposure(snapshots) {
  const values = snapshots
    .filter(({ portfolioValue }) => portfolioValue > 0)
    .map(({ portfolioValue, availableBalance }) =>
      Math.min(1, Math.max(0, 1 - availableBalance / portfolioValue)));
  return values.length === 0 ? 0 : mean(values);
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function pct(fraction) {
  return round(fraction * 100, 2);
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
