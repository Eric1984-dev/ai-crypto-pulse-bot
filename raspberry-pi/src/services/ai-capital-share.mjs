// How much of the capital the AI Trader may have invested at once, depending on the market, so the other
// four strategies keep room to trade in their own kind of market (Crash Rebound and Deep Dip in weak
// markets, Trend Pullback in strong ones). The AI always keeps the largest share and priority.
// Only new purchases are limited: open positions are never sold because the market changed.
// Same for paper and live: the share applies to the starting capital of the active portfolio.
import { describeMarketSituation } from "./ai-trader-push-gate.mjs";

export const AI_CAPITAL_SHARES = Object.freeze({ STRONG: 0.75, MIXED: 0.65, WEAK: 0.55 });
// A change of situation only counts after it has lasted this long (no flipping).
export const AI_CAPITAL_SHARE_HOLD_MS = 3 * 3_600_000;

export function createCapitalShareState() {
  return { situation: null, candidate: null, candidateSinceMs: null };
}

// Returns { situation, share, downPercent }. Unknown breadth counts as MIXED.
export function evaluateCapitalShare(state, { downPercent, pausePercent, nowMs, holdMs = AI_CAPITAL_SHARE_HOLD_MS }) {
  const seen = describeMarketSituation(downPercent, pausePercent);
  const wanted = seen === "UNKNOWN" ? "MIXED" : seen;
  if (state.situation === null) {
    state.situation = wanted;
  } else if (wanted === state.situation) {
    state.candidate = null;
    state.candidateSinceMs = null;
  } else {
    if (state.candidate !== wanted) {
      state.candidate = wanted;
      state.candidateSinceMs = nowMs;
    }
    if (nowMs - state.candidateSinceMs >= holdMs) {
      state.situation = wanted;
      state.candidate = null;
      state.candidateSinceMs = null;
    }
  }
  return { situation: state.situation, share: AI_CAPITAL_SHARES[state.situation], downPercent: Number.isFinite(downPercent) ? downPercent : null };
}

// Euro the AI may still invest: its share of the starting capital minus what it holds.
export function aiShareRoomEur({ share, startingBalance, aiInvestedEur }) {
  const cap = Number(share) * Number(startingBalance);
  return Number.isFinite(cap) ? Math.max(0, cap - aiInvestedEur) : 0;
}
