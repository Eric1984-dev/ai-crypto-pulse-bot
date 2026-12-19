// Position counts are no longer limited per strategy or overall (operator decision 2026-12-19): the
// bot buys as long as usable capital is left (see capital.mjs). These values are only the safety
// ceiling the executor still applies; the position monitor refuses more than the ceiling.
export const PORTFOLIO_POSITION_CEILING = 60;

export const DEFAULT_STRATEGY_LIMITS = Object.freeze({
  "crash-rebound": PORTFOLIO_POSITION_CEILING,
  "deep-dip": PORTFOLIO_POSITION_CEILING,
  "trend-pullback": PORTFOLIO_POSITION_CEILING,
  "squeeze-breakout": PORTFOLIO_POSITION_CEILING,
  "ai-trader": PORTFOLIO_POSITION_CEILING,
  "regular-total": PORTFOLIO_POSITION_CEILING,
  "portfolio-total": PORTFOLIO_POSITION_CEILING
});
