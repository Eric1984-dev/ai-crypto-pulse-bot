import {
  CRASH_REBOUND_RULES,
  CRASH_REBOUND_STRATEGY_VERSION
} from "./paper-strategy-engine.mjs";

// A watch built from decisions older than this is reported as unavailable, not as calm.
export const CRASH_REBOUND_WATCH_MAX_AGE_MS = 20 * 60 * 1000;

const IN_POSITION_REASONS = new Set([
  "CRASH_REBOUND_EPISODE_ACTIVE",
  "CRASH_REBOUND_POSITION_HELD"
]);

/**
 * Summarizes the latest Crash Rebound decisions for the dashboard: how far BTC is from
 * the crash trigger, whether a bounce is awaited, and which markets would be bought.
 * Presentation only; trading decisions are made by the strategy engine.
 */
export function buildCrashReboundWatch(decisions, nowMs) {
  const rules = CRASH_REBOUND_RULES;
  const base = {
    strategyVersion: CRASH_REBOUND_STRATEGY_VERSION,
    triggerPct: rules.drawdownTriggerPct,
    bouncePct: rules.bouncePct,
    basketSize: rules.basketSize
  };
  const rows = (Array.isArray(decisions) ? decisions : [])
    .filter((decision) => decision
      && decision.strategy_version === CRASH_REBOUND_STRATEGY_VERSION
      && decision.indicators && typeof decision.indicators === "object"
      && Number.isFinite(Date.parse(decision.created_at)));
  if (rows.length === 0) {
    return Object.freeze({ ...base, status: "UNAVAILABLE", reason: "NO_DECISIONS", candidates: [] });
  }
  const latestMs = Math.max(...rows.map(({ created_at: createdAt }) => Date.parse(createdAt)));
  const evaluatedAt = new Date(latestMs).toISOString();
  if (!Number.isFinite(nowMs) || nowMs - latestMs > CRASH_REBOUND_WATCH_MAX_AGE_MS) {
    return Object.freeze({
      ...base,
      status: "UNAVAILABLE",
      reason: "STALE_DECISIONS",
      evaluatedAt,
      candidates: []
    });
  }
  const current = rows.filter(({ created_at: createdAt }) => Date.parse(createdAt) === latestMs);
  const reference = current.find(({ indicators }) => Number.isFinite(indicators.btcDrawdownPct))
    || current[0];
  const indicators = reference.indicators;
  const reasonCode = (reason) => typeof reason === "string" ? reason.split(":")[0].trim() : null;
  const btcDrawdownPct = finite(indicators.btcDrawdownPct);
  const btcClose = finite(indicators.btcClose);
  const btcTriggerPrice = finite(indicators.btcTriggerPrice);
  const candidates = current
    .filter(({ indicators: values }) => Number.isSafeInteger(values.rank) && values.rank > 0)
    .map(({ symbol, decision, reason, indicators: values }) => Object.freeze({
      symbol,
      rank: values.rank,
      reboundPct: finite(values.reboundPct),
      inBasket: values.rank <= rules.basketSize,
      decision,
      reasonCode: reasonCode(reason)
    }))
    .sort((left, right) => left.rank - right.rank || left.symbol.localeCompare(right.symbol));
  const reasons = current.map(({ reason }) => reasonCode(reason));
  let status = "WAITING";
  if (btcDrawdownPct === null) {
    status = "UNAVAILABLE";
  } else if (reasons.some((code) => IN_POSITION_REASONS.has(code))) {
    status = "IN_POSITION";
  } else if (current.some(({ decision }) => decision === "BUY")) {
    status = "TRIGGERED";
  } else if (indicators.episodeArmed === true) {
    status = "ARMED";
  }
  return Object.freeze({
    ...base,
    status,
    reason: status === "UNAVAILABLE" ? reasonCode(reference.reason) : null,
    evaluatedAt,
    btc: Object.freeze({
      drawdownPct: btcDrawdownPct,
      close: btcClose,
      high72h: finite(indicators.btcHigh72h),
      triggerPrice: btcTriggerPrice,
      // How much further BTC must fall from its latest close to reach the trigger.
      distanceToTriggerPct: btcClose !== null && btcTriggerPrice !== null && btcClose > 0
        ? Math.max(0, roundTo((btcClose - btcTriggerPrice) / btcClose * 100, 2))
        : null,
      episodeLow: finite(indicators.episodeLow),
      bounceTargetPrice: finite(indicators.bounceTargetPrice),
      armedUntil: typeof indicators.armedUntil === "string" ? indicators.armedUntil : null
    }),
    candidates: Object.freeze(candidates)
  });
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function roundTo(value, digits) {
  return Number(value.toFixed(digits));
}
