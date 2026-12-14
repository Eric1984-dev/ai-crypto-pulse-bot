// Writes a copy of the real engine with the Flash Dip strategy added (rules overridable via FD_RULES).
const fs = require("fs");
const SRC = require("path").join(__dirname, "../../../raspberry-pi/src/services/paper-strategy-engine.mjs");
const out = process.argv[2];
const over = JSON.parse(process.env.FD_RULES || "{}");
let s = fs.readFileSync(SRC, "utf8").replace(/\r\n/g, "\n");
const rep = (a, b) => { if (s.split(a).length !== 2) throw new Error("anchor " + a.slice(0, 60)); s = s.replace(a, () => b); };
rep(`    priority: 7,
    active: true
  })
]);`, `    priority: 7,
    active: true
  }),
  Object.freeze({
    name: "CryptoPulse Flash Dip 15m",
    version: "3.6.0-flash-dip",
    family: "flash-dip",
    priority: 8,
    active: true
  })
]);`);
const rules = { dropLookbackCandles: 24, dropTriggerPct: 12, watchDropPct: 9, maxSimultaneousTriggers: 3, turnoverCandles: 96,
  minTurnover24hEur: 5_000_000, maxSpreadPercent: 0.25, targetPct: 3, hardStopPct: 12, maxHoldHours: 36, maxOpenPositions: 3, maxBtcDropPct: 99, ...over };
rep(`export const TREND_PULLBACK_STRATEGY_VERSION`, `export const FLASH_DIP_STRATEGY_VERSION = "3.6.0-flash-dip";
export const FLASH_DIP_RULES = Object.freeze(${JSON.stringify(rules)});
export const TREND_PULLBACK_STRATEGY_VERSION`);
rep(`const TREND_PULLBACK_STRATEGY = strategyByVersion(TREND_PULLBACK_STRATEGY_VERSION);`,
 `const TREND_PULLBACK_STRATEGY = strategyByVersion(TREND_PULLBACK_STRATEGY_VERSION);
const FLASH_DIP_STRATEGY = strategyByVersion(FLASH_DIP_STRATEGY_VERSION);`);
rep(`      for (const context of contexts) {
        const heldPosition = openPositionByStrategy.get(`, `      if (strategy.version === FLASH_DIP_STRATEGY.version) {
        strategyState = Object.freeze({ marketContexts, flashDip: assessFlashDip(contexts, analysisTime) });
      }
      for (const context of contexts) {
        const heldPosition = openPositionByStrategy.get(`);
rep(`          || (strategy.version === TREND_PULLBACK_STRATEGY.version
            && !strategyState.trendPullback.signals.has(context.symbol)`, `          || (strategy.version === FLASH_DIP_STRATEGY.version
            && !strategyState.flashDip.signals.has(context.symbol))
          || (strategy.version === TREND_PULLBACK_STRATEGY.version
            && !strategyState.trendPullback.signals.has(context.symbol)`);
rep(`  throw new TypeError("The paper strategy version is not supported.");`, `  if (strategy.version === FLASH_DIP_STRATEGY.version) {
    return analyzeFlashDipStrategy(context, heldPosition, strategyState.flashDip);
  }
  throw new TypeError("The paper strategy version is not supported.");`);
s += `
// Flash Dip: a large, liquid coin closes at least 12% below its 15-minute close six hours
// earlier, while at most three such coins fall that hard at once. Exits: a closed 15m close
// 3% above entry or a 36-hour time stop (strategy SELL), and a 12% hard stop (exit policy).
function measureFlashDip(fifteenMinuteCandles, now) {
  const rules = FLASH_DIP_RULES;
  const tail = contiguousTail(fifteenMinuteCandles, FIFTEEN_MINUTE_MS);
  const required = Math.max(rules.dropLookbackCandles, rules.turnoverCandles) + 1;
  if (tail.length < required || !isFresh(tail.at(-1), FIFTEEN_MINUTE_MS, FIFTEEN_MINUTE_MAX_AGE_MS, now)) {
    return null;
  }
  const latest = tail.at(-1);
  const reference = tail.at(-1 - rules.dropLookbackCandles);
  if (!(reference.close > 0) || !(latest.close > 0)) {
    return null;
  }
  const turnover24hEur = tail.slice(-1 - rules.turnoverCandles, -1).reduce((sum, { close, volume }) => sum + close * volume, 0);
  return Object.freeze({ dropPct: (1 - latest.close / reference.close) * 100, referenceClose: reference.close,
    latestClose: latest.close, candleAt: latest.timestamp, turnover24hEur: Number.isFinite(turnover24hEur) ? turnover24hEur : 0 });
}

function assessFlashDip(contexts, now) {
  const rules = FLASH_DIP_RULES;
  const signals = new Map();
  const btcCtx = contexts.find((c) => c.symbol === "BTC-EUR");
  const btc = btcCtx ? measureFlashDip(btcCtx.candles.get("15m").candles, now) : null;
  const btcDropPct = btc ? btc.dropPct : 0;
  for (const context of contexts) {
    if (!context.eligible) continue;
    const measure = measureFlashDip(context.candles.get("15m").candles, now);
    if (!measure || measure.turnover24hEur < rules.minTurnover24hEur) continue;
    if (measure.dropPct >= rules.watchDropPct) signals.set(context.symbol, measure);
  }
  const triggered = [...signals].filter(([, m]) => m.dropPct >= rules.dropTriggerPct)
    .sort(([a, l], [b, r]) => r.dropPct - l.dropPct || a.localeCompare(b));
  return Object.freeze({ signals, btcDropPct, triggeredCount: triggered.length, ranks: new Map(triggered.map(([s], i) => [s, i + 1])) });
}

function analyzeFlashDipStrategy(context, heldPosition, state) {
  const rules = FLASH_DIP_RULES;
  const measure = state.signals.get(context.symbol) || null;
  const spreadPercent = deepDipSpreadPercent(context.marketData);
  const indicators = { dropPct: measure ? round(measure.dropPct) : null, dropTriggerPct: rules.dropTriggerPct,
    turnover24hEur: measure ? Math.round(measure.turnover24hEur) : null, spreadPercent: spreadPercent === null ? null : round(spreadPercent),
    rank: state.ranks.get(context.symbol) ?? null, simultaneousTriggers: state.triggeredCount,
    targetPct: rules.targetPct, hardStopPct: rules.hardStopPct, maxHoldHours: rules.maxHoldHours };
  if (heldPosition) return assessFlashDipExit(context, heldPosition, indicators);
  if (!context.eligible) return createDecision(FLASH_DIP_STRATEGY, context, "WAIT", context.exclusionReason, indicators);
  if (!measure) return createDecision(FLASH_DIP_STRATEGY, context, "HOLD", "FLASH_DIP_NO_SIGNAL", indicators);
  if (spreadPercent === null || spreadPercent > rules.maxSpreadPercent) return createDecision(FLASH_DIP_STRATEGY, context, "WAIT", "FLASH_DIP_WIDE_SPREAD", indicators);
  if (measure.dropPct < rules.dropTriggerPct) return createDecision(FLASH_DIP_STRATEGY, context, "HOLD", "FLASH_DIP_WATCHING", indicators);
  if (state.triggeredCount > rules.maxSimultaneousTriggers) return createDecision(FLASH_DIP_STRATEGY, context, "HOLD", "FLASH_DIP_MARKET_WIDE", indicators);
  if (state.btcDropPct >= rules.maxBtcDropPct) return createDecision(FLASH_DIP_STRATEGY, context, "HOLD", "FLASH_DIP_BTC_FALLING", indicators);
  return createDecision(FLASH_DIP_STRATEGY, context, "BUY", "FLASH_DIP_TRIGGERED", indicators);
}

function assessFlashDipExit(context, heldPosition, indicators) {
  const rules = FLASH_DIP_RULES;
  const openedAt = heldPosition.created_at instanceof Date ? heldPosition.created_at.getTime() : Date.parse(heldPosition.created_at);
  const entryPrice = finiteNumber(heldPosition.entry_price);
  if (!Number.isFinite(openedAt) || entryPrice === null || entryPrice <= 0) return createDecision(FLASH_DIP_STRATEGY, context, "HOLD", "FLASH_DIP_POSITION_DATA_UNAVAILABLE", indicators);
  const tail = contiguousTail(context.candles.get("15m").candles, FIFTEEN_MINUTE_MS);
  if (tail.length === 0 || !isFresh(tail.at(-1), FIFTEEN_MINUTE_MS, FIFTEEN_MINUTE_MAX_AGE_MS, context.now)) return createDecision(FLASH_DIP_STRATEGY, context, "HOLD", "FLASH_DIP_STALE_15M_CANDLES", indicators);
  const targetPrice = entryPrice * (1 + rules.targetPct / 100);
  const closedSinceEntry = tail.filter(({ timestamp }) => Date.parse(timestamp) + FIFTEEN_MINUTE_MS > openedAt);
  const bestClose = closedSinceEntry.reduce((best, { close }) => Math.max(best, close), 0);
  const heldHours = (context.now.getTime() - openedAt) / ONE_HOUR_MS;
  const ex = { ...indicators, entryPrice: round(entryPrice), targetPrice: round(targetPrice), heldHours: round(heldHours) };
  if (closedSinceEntry.length > 0 && bestClose >= targetPrice) return createDecision(FLASH_DIP_STRATEGY, context, "SELL", "FLASH_DIP_TARGET_REACHED", ex);
  if (heldHours >= rules.maxHoldHours) return createDecision(FLASH_DIP_STRATEGY, context, "SELL", "FLASH_DIP_TIME_STOP", ex);
  return createDecision(FLASH_DIP_STRATEGY, context, "HOLD", "FLASH_DIP_POSITION_HELD", ex);
}
`;
if (process.env.FD_INTERVAL === '1h') {
  s = s.replace('const measure = measureFlashDip(context.candles.get("15m").candles, now);', 'const measure = measureFlashDip(context.candles.get("1h").candles, now);');
  s = s.replace(/function measureFlashDip[\s\S]*?const tail = contiguousTail\(fifteenMinuteCandles, FIFTEEN_MINUTE_MS\);\n  const required = Math.max\(rules.dropLookbackCandles, rules.turnoverCandles\) \+ 1;\n  if \(tail.length < required \|\| !isFresh\(tail.at\(-1\), FIFTEEN_MINUTE_MS, FIFTEEN_MINUTE_MAX_AGE_MS, now\)\) \{/,
    (m) => m.replace('contiguousTail(fifteenMinuteCandles, FIFTEEN_MINUTE_MS)', 'contiguousTail(fifteenMinuteCandles, ONE_HOUR_MS)').replace('isFresh(tail.at(-1), FIFTEEN_MINUTE_MS, FIFTEEN_MINUTE_MAX_AGE_MS, now)', 'isFresh(tail.at(-1), ONE_HOUR_MS, ONE_HOUR_MAX_AGE_MS, now)'));
  if (!s.includes('contiguousTail(fifteenMinuteCandles, ONE_HOUR_MS)')) throw new Error('1h patch failed');
}
fs.writeFileSync(out, s);
