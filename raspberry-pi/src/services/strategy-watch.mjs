import {
  DEEP_DIP_RULES,
  DEEP_DIP_STRATEGY_VERSION,
  TREND_PULLBACK_RULES,
  TREND_PULLBACK_STRATEGY_VERSION
} from "./paper-strategy-engine.mjs";

// A watch built from decisions older than this is reported as unavailable, not as calm.
export const STRATEGY_WATCH_MAX_AGE_MS = 20 * 60 * 1000;
const MAX_CANDIDATES = 5;
const DEEP_DIP_POSITION_REASONS = new Set([
  "DEEP_DIP_POSITION_HELD",
  "DEEP_DIP_POSITION_DATA_UNAVAILABLE",
  "DEEP_DIP_STALE_15M_CANDLES",
  "DEEP_DIP_TARGET_REACHED",
  "DEEP_DIP_TIME_STOP"
]);
const TREND_PULLBACK_POSITION_REASONS = new Set([
  "TREND_PULLBACK_POSITION_HELD",
  "TREND_PULLBACK_POSITION_DATA_UNAVAILABLE",
  "TREND_PULLBACK_STALE_1H_CANDLES",
  "TREND_PULLBACK_TRAILING_STOP",
  "TREND_PULLBACK_TIME_STOP"
]);

/**
 * "How close is a buy?" for Deep Dip, from its latest analysis cycle: the deepest drop of
 * a liquid coin against the 18% trigger, and the coins that are close (12%+).
 * Presentation only; trading decisions are made by the strategy engine.
 */
export function buildDeepDipWatch(decisions, nowMs) {
  const rules = DEEP_DIP_RULES;
  const base = {
    strategyVersion: DEEP_DIP_STRATEGY_VERSION,
    triggerPct: rules.dropTriggerPct,
    watchPct: rules.watchDropPct,
    lookbackHours: rules.dropLookbackCandles / 4,
    maxSimultaneousTriggers: rules.maxSimultaneousTriggers,
    maxOpenPositions: rules.maxOpenPositions,
    minTurnover24hEur: rules.minTurnover24hEur,
    maxSpreadPercent: rules.maxSpreadPercent,
    targetPct: rules.targetPct,
    hardStopPct: rules.hardStopPct,
    maxHoldHours: rules.maxHoldHours
  };
  const cycle = latestCycle(decisions, DEEP_DIP_STRATEGY_VERSION, nowMs);
  if (cycle.status) {
    return Object.freeze({ ...base, ...cycle, closest: null, candidates: [], heldCount: 0, triggeredCount: null });
  }
  const rows = cycle.rows;
  // Rows of held positions (held, selling, or held with missing data) are not candidates.
  const held = rows.filter(({ reasonCode }) => DEEP_DIP_POSITION_REASONS.has(reasonCode));
  const measured = rows
    .filter((row) => !held.includes(row) && Number.isFinite(row.indicators.dropPct))
    .map((row) => Object.freeze({
      symbol: row.symbol,
      dropPct: round(row.indicators.dropPct),
      // Share of the way to the trigger, 0-100.
      progressPct: clampPct(row.indicators.dropPct / rules.dropTriggerPct * 100),
      decision: row.decision,
      reasonCode: row.reasonCode
    }))
    .sort((left, right) => right.dropPct - left.dropPct || left.symbol.localeCompare(right.symbol));
  const closest = measured[0] || null;
  // Liquid coins at the 18% trigger in this cycle, as the engine counted them for its
  // market-wide guard; the recorded rows are the fallback.
  const counted = rows.find(({ indicators }) => Number.isSafeInteger(indicators.simultaneousTriggers));
  const triggeredCount = counted
    ? counted.indicators.simultaneousTriggers
    : measured.filter(({ dropPct }) => dropPct >= rules.dropTriggerPct).length;
  let status = "WAITING";
  if (measured.some(({ decision }) => decision === "BUY")) {
    status = "BUYING";
  } else if (measured.some(({ dropPct }) => dropPct >= rules.watchDropPct)) {
    status = "CLOSE";
  }
  return Object.freeze({
    ...base,
    status,
    reason: null,
    evaluatedAt: cycle.evaluatedAt,
    closest,
    candidates: Object.freeze(measured
      .filter(({ dropPct }) => dropPct >= rules.watchDropPct)
      .slice(0, MAX_CANDIDATES)),
    heldCount: held.length,
    triggeredCount
  });
}

/**
 * "How close is a buy?" for Trend Pullback, from its latest analysis cycle: whether the
 * Bitcoin trend allows buying, how many coins rose enough, and how far the closest coins
 * are from the RSI dip that triggers a buy.
 */
export function buildTrendPullbackWatch(decisions, nowMs) {
  const rules = TREND_PULLBACK_RULES;
  const base = {
    strategyVersion: TREND_PULLBACK_STRATEGY_VERSION,
    minRisePct: rules.minRisePct,
    maxRsi: rules.maxRsi,
    watchRsi: rules.watchRsi,
    regimeHours: rules.regimeSmaHours,
    maxOpenPositions: rules.maxOpenPositions,
    minTurnover24hEur: rules.minTurnover24hEur,
    maxSpreadPercent: rules.maxSpreadPercent,
    trailingStopPct: rules.trailingStopPct,
    hardStopPct: rules.hardStopPct,
    maxHoldHours: rules.maxHoldHours
  };
  const cycle = latestCycle(decisions, TREND_PULLBACK_STRATEGY_VERSION, nowMs);
  if (cycle.status) {
    return Object.freeze({
      ...base,
      ...cycle,
      regime: null,
      risingCount: null,
      candidates: [],
      heldCount: 0
    });
  }
  const rows = cycle.rows;
  const reference = rows.find(({ indicators }) => typeof indicators.regimeOn === "boolean") || null;
  const regime = reference
    ? Object.freeze({
      on: reference.indicators.regimeOn === true,
      available: reference.indicators.regimeAvailable !== false,
      btcClose: finite(reference.indicators.btcClose),
      btcAverage: finite(reference.indicators.btcSma144h)
    })
    : null;
  const risingCount = reference && Number.isSafeInteger(reference.indicators.risingCount)
    ? reference.indicators.risingCount
    : null;
  const held = rows.filter(({ reasonCode }) => TREND_PULLBACK_POSITION_REASONS.has(reasonCode));
  const candidates = rows
    .filter((row) => !held.includes(row) && Number.isFinite(row.indicators.rsi)
      && Number.isFinite(row.indicators.risePct))
    .map((row) => Object.freeze({
      symbol: row.symbol,
      risePct: round(row.indicators.risePct),
      rsi: round(row.indicators.rsi),
      rsiFalling: Number.isFinite(row.indicators.previousRsi)
        ? row.indicators.rsi < row.indicators.previousRsi
        : null,
      // Share of the way from the watch level (RSI 45) down to the buy level (RSI 38).
      progressPct: clampPct((rules.watchRsi - row.indicators.rsi)
        / (rules.watchRsi - rules.maxRsi) * 100),
      decision: row.decision,
      reasonCode: row.reasonCode
    }))
    .sort((left, right) => left.rsi - right.rsi || left.symbol.localeCompare(right.symbol))
    .slice(0, MAX_CANDIDATES);
  let status = "WAITING";
  if (candidates.some(({ decision }) => decision === "BUY")) {
    status = "BUYING";
  } else if (regime && !regime.on) {
    status = "BLOCKED";
  } else if (candidates.length > 0) {
    status = "CLOSE";
  }
  return Object.freeze({
    ...base,
    status,
    reason: null,
    evaluatedAt: cycle.evaluatedAt,
    regime,
    risingCount,
    candidates: Object.freeze(candidates),
    heldCount: held.length
  });
}

function latestCycle(decisions, strategyVersion, nowMs) {
  const rows = (Array.isArray(decisions) ? decisions : [])
    .filter((decision) => decision
      && decision.strategy_version === strategyVersion
      && decision.indicators && typeof decision.indicators === "object"
      && Number.isFinite(Date.parse(decision.created_at)));
  if (rows.length === 0) {
    return { status: "UNAVAILABLE", reason: "NO_DECISIONS", evaluatedAt: null };
  }
  const latestMs = Math.max(...rows.map(({ created_at: createdAt }) => Date.parse(createdAt)));
  const evaluatedAt = new Date(latestMs).toISOString();
  if (!Number.isFinite(nowMs) || nowMs - latestMs > STRATEGY_WATCH_MAX_AGE_MS) {
    return { status: "UNAVAILABLE", reason: "STALE_DECISIONS", evaluatedAt };
  }
  return {
    status: null,
    evaluatedAt,
    rows: rows
      .filter(({ created_at: createdAt }) => Date.parse(createdAt) === latestMs)
      .map((row) => ({
        ...row,
        reasonCode: typeof row.reason === "string" ? row.reason.split(":")[0].trim() : null
      }))
  };
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function round(value) {
  return Number(value.toFixed(2));
}

function clampPct(value) {
  return Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value))) : 0;
}
