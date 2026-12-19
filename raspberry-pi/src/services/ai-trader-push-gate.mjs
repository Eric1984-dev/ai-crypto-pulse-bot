// Market-weakness gate for the AI Trader's "experiment push" (the brief clause that asks for the best
// moderate-conviction pick after several reviews without a buy). It only removes that clause; the model is
// still asked every review and may propose a buy on its own, and the Risk Manager is unchanged.
// Works the same for paper and live: the breadth comes from the watched markets, not from the portfolio.
//
// Rule: pause the push while at least `pausePercent` of the liquid watched markets are down over 24 hours.
// It resumes only after the breadth has stayed below the limit for `resumeHours` (no flipping).
// Unknown breadth (too few markets with data) also pauses the push: no data, no pushed entries.
// Evidence: docs/reports/AI_TRADER_ANALYSIS_AND_FALLING_MARKET_TEST_2026-12-19.md.
export const PUSH_GATE_RESUME_HOURS = 3;

export function createPushGateState() {
  return { paused: false, belowSinceMs: null };
}

// Returns { paused, reason }, and updates `state`. pausePercent 0 switches the gate off.
export function evaluatePushGate(state, { breadth, pausePercent, nowMs }) {
  if (!(pausePercent > 0)) {
    state.paused = false;
    state.belowSinceMs = null;
    return { paused: false, reason: null };
  }
  const down = breadth?.h24?.downPercent;
  if (!Number.isFinite(down)) {
    state.paused = true;
    state.belowSinceMs = null;
    return { paused: true, reason: "market breadth unknown" };
  }
  const detail = `${down}% of ${breadth.h24.count} liquid markets are down over 24h (limit ${pausePercent}%)`;
  if (down >= pausePercent) {
    state.paused = true;
    state.belowSinceMs = null;
    return { paused: true, reason: detail };
  }
  if (!state.paused) {
    return { paused: false, reason: null };
  }
  if (state.belowSinceMs === null) {
    state.belowSinceMs = nowMs;
  }
  if (nowMs - state.belowSinceMs >= PUSH_GATE_RESUME_HOURS * 3_600_000) {
    state.paused = false;
    state.belowSinceMs = null;
    return { paused: false, reason: null };
  }
  return { paused: true, reason: `${detail}; resumes after ${PUSH_GATE_RESUME_HOURS} h below the limit` };
}

// Plain label for the dashboard badge: STRONG below (limit - 15) percent down, MIXED up to the limit,
// WEAK at or above the limit. Display only; the gate itself only compares with the limit.
export function describeMarketSituation(downPercent, pausePercent) {
  if (!Number.isFinite(downPercent)) {
    return "UNKNOWN";
  }
  const limit = pausePercent > 0 ? pausePercent : 55;
  return downPercent >= limit ? "WEAK" : downPercent >= limit - 15 ? "MIXED" : "STRONG";
}
