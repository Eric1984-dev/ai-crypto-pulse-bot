// Market phase (2026-12-21): one judgement per AI review about the whole market, not per coin.
//
//   OK        a healthy market, or a move that still has room.
//   LATE      a broad rally that is overbought, stalling or fading: a pullback is likely.
//   RISK_OFF  broad weakness: cash is the right position.
//
// The model states it in every review (field market_phase). It is stored in review_context.marketPhase and used for:
//   - the AI Trader's own experiment push: off in LATE and RISK_OFF (the model may still buy by itself);
//   - the other strategies: Squeeze Breakout opens nothing in RISK_OFF; Trend Pullback only when RISK_OFF is also
//     broad (at least 70% of the liquid markets down over 24 h, 2026-12-29). Deep Dip and Crash Rebound buy
//     weakness on purpose and are never restricted.
// An unknown, invalid or stale (older than 45 minutes) phase restricts nothing: this is an extra filter, not a
// safety fuse. Basis: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md (AI trades by market phase). The mapping
// from the model's wording to a phase was only back-tested with keywords on 62 trades, so every entry is
// logged with the phase in force and the result is to be re-measured.
export const MARKET_PHASES = Object.freeze(["OK", "LATE", "RISK_OFF"]);
export const MARKET_PHASE_FRESH_MS = 45 * 60_000;

const TREND_PULLBACK_VERSION = "3.5.1-trend-pullback";
const SQUEEZE_BREAKOUT_VERSION = "3.6.0-squeeze-breakout";

// Strategy version -> phases in which it opens no new position.
export const PHASE_ENTRY_RESTRICTIONS = Object.freeze({
  [TREND_PULLBACK_VERSION]: Object.freeze(["RISK_OFF"]),
  [SQUEEZE_BREAKOUT_VERSION]: Object.freeze(["RISK_OFF"])
});

// Strategy version -> the restriction applies only while at least this share of the liquid markets is down over
// 24 h. A missing number keeps the restriction. In practice the model stays RISK_OFF from about 55% down; the
// replay (docs/reports/MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md) found Trend Pullback loses trades there.
export const PHASE_MIN_DOWN_24H_PERCENT = Object.freeze({
  [TREND_PULLBACK_VERSION]: 70
});

export const parseMarketPhase = (value) => {
  const text = typeof value === "string" ? value.trim().toUpperCase().replace(/[\s-]+/g, "_") : "";
  return MARKET_PHASES.includes(text) ? text : null;
};

// The experiment push is a nudge to buy: it is off whenever the market is not plainly healthy.
export const pushOffForPhase = (phase) => phase === "LATE" || phase === "RISK_OFF";

const num = (value) => { const n = value === null || value === undefined || value === "" ? NaN : Number(value); return Number.isFinite(n) ? n : null; };

// rows: completed AI reviews, newest first: { startedAt, marketView, marketPhase }.
// Returns the phase in force, whether it is fresh, and the last phase changes (newest first).
export function resolveMarketPhase(rows, nowMs, { historyLimit = 12 } = {}) {
  const reviews = (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      at: new Date(row?.startedAt ?? row?.started_at).getTime(),
      phase: parseMarketPhase(row?.marketPhase ?? row?.market_phase),
      numbers: { down24: num(row?.down24), down4h: num(row?.down4h), median6h: num(row?.median6h) },
      reason: typeof (row?.marketView ?? row?.market_view) === "string" ? (row.marketView ?? row.market_view).slice(0, 280) : null
    }))
    .filter((row) => Number.isFinite(row.at));
  const latest = reviews.find((row) => row.phase !== null) ?? null;
  const changes = [];
  // Oldest to newest, so a change is the first review of a new phase.
  const chronological = reviews.filter((row) => row.phase !== null).reverse();
  let last = null;
  for (const row of chronological) {
    if (row.phase !== last) {
      changes.push({ phase: row.phase, at: new Date(row.at).toISOString(), reason: row.reason, numbers: row.numbers });
      last = row.phase;
    }
  }
  return Object.freeze({
    phase: latest ? latest.phase : null,
    evaluatedAt: latest ? new Date(latest.at).toISOString() : null,
    reason: latest ? latest.reason : null,
    numbers: latest ? latest.numbers : null,
    fresh: latest ? nowMs - latest.at <= MARKET_PHASE_FRESH_MS : false,
    changes: changes.reverse().slice(0, historyLimit)
  });
}

// null = may open; otherwise a short code for the log.
export function phaseBlocksEntry(strategyVersion, resolved) {
  const restricted = PHASE_ENTRY_RESTRICTIONS[strategyVersion];
  if (!restricted || !resolved || resolved.fresh !== true || !resolved.phase) {
    return null;
  }
  if (!restricted.includes(resolved.phase)) {
    return null;
  }
  const minDown = PHASE_MIN_DOWN_24H_PERCENT[strategyVersion];
  const down24 = resolved.numbers?.down24;
  if (minDown !== undefined && Number.isFinite(down24) && down24 < minDown) {
    return null;
  }
  return `MARKET_PHASE_${resolved.phase}`;
}

// The strategy versions that open nothing right now (for the status and the dashboard).
export const restrictedStrategyVersions = (resolved) =>
  Object.keys(PHASE_ENTRY_RESTRICTIONS).filter((version) => phaseBlocksEntry(version, resolved) !== null);
