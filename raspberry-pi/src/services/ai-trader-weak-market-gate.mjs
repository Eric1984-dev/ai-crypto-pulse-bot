// Weak-market entry block for the AI Trader (operator decision 2026-12-21).
// While the market is turning down, the AI Trader opens no NEW positions. Open positions are never touched:
// they keep their target, stop and time limit, and the model may still propose EXIT and ADJUST.
//
// Rule: block while at least `downPercent` of the liquid watched markets are down over 4 hours AND the median
// 6-hour move of those markets is negative. It opens again once both signals have been clear for `resumeHours`
// (default 0: as soon as the market is no longer weak). A wait of 3 hours was tested and rejected: on the 43 closed AI
// trades it blocked 19 trades worth +25.9 EUR (10 winners), because the AI Trader earns on the rebounds that follow a
// weak spell; without a wait the block is neutral (8 trades, -2.4 EUR). Unknown breadth blocks as well
// (AGENTS.md section 34: no market data, no new positions). `downPercent` 0 switches the block off.
// Same for paper and live: the breadth comes from the watched markets, not from the portfolio.
// Evidence and limits: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md (rule A, 43 closed AI trades, small sample).
export const WEAK_BLOCK_RESUME_HOURS = 0;

export function createWeakMarketGateState() {
  return { blocked: false, clearSinceMs: null };
}

const signed = (value) => `${value > 0 ? "+" : ""}${Math.round(value * 100) / 100}`;

// Returns { blocked, reason }, and updates `state`.
export function evaluateWeakMarketGate(state, { breadth, downPercent, nowMs, resumeHours = WEAK_BLOCK_RESUME_HOURS }) {
  if (!(downPercent > 0)) {
    state.blocked = false;
    state.clearSinceMs = null;
    return { blocked: false, reason: null };
  }
  const down4h = breadth?.h4?.downPercent;
  const median6h = breadth?.h6?.median;
  if (!Number.isFinite(down4h) || !Number.isFinite(median6h)) {
    state.blocked = true;
    state.clearSinceMs = null;
    return { blocked: true, reason: "market breadth unknown" };
  }
  const detail = `${down4h}% of ${breadth.h4.count} liquid markets are down over 4h (limit ${downPercent}%) and the 6h median is ${signed(median6h)}%`;
  if (down4h >= downPercent && median6h < 0) {
    state.blocked = true;
    state.clearSinceMs = null;
    return { blocked: true, reason: detail };
  }
  if (!state.blocked) {
    return { blocked: false, reason: null };
  }
  if (state.clearSinceMs === null) {
    state.clearSinceMs = nowMs;
  }
  if (nowMs - state.clearSinceMs >= resumeHours * 3_600_000) {
    state.blocked = false;
    state.clearSinceMs = null;
    return { blocked: false, reason: null };
  }
  return { blocked: true, reason: `${detail}; opens again after ${resumeHours} h without a weak market` };
}
