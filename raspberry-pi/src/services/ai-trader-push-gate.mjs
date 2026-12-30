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

// After a restart the gate state in memory is gone, which used to end a pause at once (2026-12-22 21:08: the
// pause ended after 51 minutes instead of 3 hours). The state is rebuilt from the stored reviews instead:
// every review stores whether the push was paused (`review_context.push.paused`) and the 24 h breadth.
// rows: completed reviews, newest first: { startedAt|started_at, pushPaused|push_paused, down24 }.
// Returns { paused, belowSinceMs } or null when the newest review carries no usable data (the gate then starts
// as before). A pause that was running keeps running: it only ends 3 hours after the first review below the limit.
export function restorePushGateState(rows, { pausePercent } = {}) {
  if (!(pausePercent > 0) || !Array.isArray(rows)) {
    return null;
  }
  const read = (row) => {
    const flag = row?.pushPaused ?? row?.push_paused;
    const paused = flag === true || flag === "true" ? true : flag === false || flag === "false" ? false : null;
    const down = row?.down24 === null || row?.down24 === undefined || row?.down24 === "" ? NaN : Number(row.down24);
    const at = new Date(row?.startedAt ?? row?.started_at).getTime();
    return { paused, down, at };
  };
  const reviews = rows.map(read);
  const latest = reviews[0];
  if (!latest || latest.paused === null || !Number.isFinite(latest.at)) {
    return null;
  }
  if (latest.paused === false) {
    return { paused: false, belowSinceMs: null };
  }
  if (!Number.isFinite(latest.down) || latest.down >= pausePercent) {
    return { paused: true, belowSinceMs: null };
  }
  let belowSinceMs = latest.at;
  for (const review of reviews.slice(1)) {
    if (review.paused !== true || !Number.isFinite(review.down) || review.down >= pausePercent || !Number.isFinite(review.at)) {
      break;
    }
    belowSinceMs = review.at;
  }
  return { paused: true, belowSinceMs };
}

// "Proof first" (operator decision 2026-12-30): the push adds a position only while fewer than `maxUnproven` open AI
// positions are still below +PUSH_PROVEN_PERCENT versus their entry. It limits how many pushed buys can stand open on
// the same market bet; it does not predict anything. The model's own buys are not affected. maxUnproven 0 = off.
// Evidence: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md, section "Losing day 2026-12-30".
export const PUSH_PROVEN_PERCENT = 1;

export function evaluatePushProof(positions, { maxUnproven, prices = new Map() }) {
  // A position without a usable price counts as not proven: no data, no extra pushed entry.
  const unproven = positions.filter((position) => {
    const price = Number(prices.get(position.symbol) ?? position.current_price);
    return !((price / Number(position.entry_price) - 1) * 100 >= PUSH_PROVEN_PERCENT);
  }).length;
  const held = maxUnproven > 0 && unproven >= maxUnproven;
  return { held, unproven, limit: maxUnproven,
    reason: held ? `${unproven} open AI positions are below +${PUSH_PROVEN_PERCENT}% (limit ${maxUnproven})` : null };
}
