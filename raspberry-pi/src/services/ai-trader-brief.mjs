import { AI_TRADER_RULES, isStablecoinSymbol } from "./paper-strategy-engine.mjs";
import { parseMarketPhase } from "./ai-trader-market-phase.mjs";

// Builds the compact market brief the model reads, and validates what the model answers.
// The model never sees secrets and never talks to the database: it only receives this text and
// may only answer with the JSON shape validated below. Everything it proposes is checked against
// the real market data again before a signal is stored.
export const AI_TRADER_BRIEF_LIMITS = Object.freeze({
  // 22 + 4: room for the "not late and turning up" bucket added on 2026-12-20.
  maxCandidates: 26,
  minTurnoverEur: 300_000,
  maxSpreadPercent: AI_TRADER_RULES.maxSpreadPercent,
  maxQuoteAgeMs: 15 * 60 * 1000,
  maxEntriesPerCall: 3,
  minConfidence: 70,
  // The prompt asks for 1.5; the validator accepts 1.4 so a proposal at 1.47 is not thrown away
  // over a rounding-sized gap (8 of 49 proposals in the first three days).
  minRewardRisk: 1.5,
  minRewardRiskAccepted: 1.4,
  minReviewMinutes: 15,
  maxReviewMinutes: 120,
  maxThesisLength: 400,
  maxMarketViewLength: 280,
  maxAnalysisLength: 700
});

// A market that already rose this much (percent) over 24 h is tagged LATE in the brief. Evidence
// (docs/reports/AI_TRADER_PRE_LIVE_REVIEW_2026-12-20.md): 13 buys after such a rise won 3 times
// (average -1.4%), buys of markets under it that were turning up won 14 of 19 (+3.1%).
export const LATE_RISE_PERCENT = 4;
// Bumped whenever the prompt or the brief changes in a way that matters for comparing reviews; stored with each run.
export const AI_TRADER_PROMPT_VERSION = "2026-12-30-phase-news-ab";

// Turn-risk measurement (2026-12-26): the model also rates the chance of a sharp broad fall in the next hours.
// Recorded only; nothing in the engine, the Risk Manager or the executor reads it.
export const TURN_WARNING_RISK = 60;
export const parseTurnRisk = (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
  ? Math.round(value) : null);

const PULSE_MINUTES = [15, 30, 60];
const FIVE_MINUTES_MS = 300_000;

// Short-term picture for the turn-risk rating: how BTC and ETH moved over the last minutes and how many liquid
// markets fell over the last hour. five: Map(symbol -> 5m candles, oldest first). Missing or stale data gives null.
export function computeMarketPulse({ five, features, now }) {
  const change = (symbol, price, minutes) => {
    const cutoff = now.getTime() - minutes * 60_000;
    const list = five?.get(symbol) ?? [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const end = new Date(list[i].timestamp).getTime() + FIVE_MINUTES_MS;
      if (end <= cutoff) {
        return cutoff - end <= 3 * FIVE_MINUTES_MS && list[i].close > 0 && price > 0 ? (price / list[i].close - 1) * 100 : null;
      }
    }
    return null;
  };
  const liquid = (Array.isArray(features) ? features : []).filter((item) =>
    item && item.turnoverEur >= AI_TRADER_BRIEF_LIMITS.minTurnoverEur && !isStablecoinSymbol(item.symbol));
  const majors = {};
  for (const symbol of ["BTC-EUR", "ETH-EUR"]) {
    const item = (features ?? []).find((feature) => feature?.symbol === symbol);
    majors[symbol] = PULSE_MINUTES.map((minutes) => change(symbol, item?.price, minutes));
  }
  const hour = liquid.map((item) => change(item.symbol, item.price, 60)).filter((value) => value !== null);
  if (hour.length < SIGNIFICANT_LIQUID_MARKETS && majors["BTC-EUR"].every((value) => value === null)) {
    return null;
  }
  return {
    btc: majors["BTC-EUR"], eth: majors["ETH-EUR"],
    down1hPercent: hour.length >= SIGNIFICANT_LIQUID_MARKETS ? Math.round(hour.filter((value) => value < 0).length / hour.length * 100) : null,
    median1hPercent: hour.length >= SIGNIFICANT_LIQUID_MARKETS ? median(hour) : null
  };
}

function describePulse(pulse) {
  const moves = (list) => PULSE_MINUTES.map((minutes, i) => `${minutes}m ${signed(list[i], 2)}%`).join(", ");
  return `Last minutes (for turn_risk): BTC ${moves(pulse.btc)}; ETH ${moves(pulse.eth)}`
    + (pulse.down1hPercent === null ? "." : `; ${pulse.down1hPercent}% of liquid markets are down over 1h (median ${signed(pulse.median1hPercent, 2)}%).`);
}

// Observation only (2026-12-21): the model also judges the open positions of the OTHER strategies, so we can measure
// whether its exit calls would have protected profit or avoided losses. It can never act on them.
const OBSERVED_STRATEGY_RULES = Object.freeze({
  "3.3.0-crash-rebound": "Crash Rebound: 12% trailing stop on hourly bars, 72 h time stop, 10% hard stop",
  "3.4.0-deep-dip": "Deep Dip: sells at +6% target, 48 h time stop, 15% hard stop",
  "3.5.1-trend-pullback": "Trend Pullback: 4% trailing stop on hourly closes (3% above +6%, 2.5% above +10%), profit floor (entry +0.7% after a +6% peak, +8% after +11%), 144 h time stop, 6% hard stop",
  "3.6.0-squeeze-breakout": "Squeeze Breakout: 10 day hold, 6% hard stop"
});
export const describeObservedStrategy = (version) => OBSERVED_STRATEGY_RULES[version] ?? "another strategy";
export const isLate = (item) => item?.r24h !== null && item?.r24h !== undefined && Number.isFinite(item.r24h)
  && item.r24h >= LATE_RISE_PERCENT;

const pct = (from, to) => (from > 0 ? (to / from - 1) * 100 : null);
const fixed = (value, digits = 1) => (value === null || !Number.isFinite(value) ? "n/a" : value.toFixed(digits));
const signed = (value, digits = 1) => (value === null || !Number.isFinite(value) ? "n/a"
  : `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`);

function rsi14(closes) {
  if (closes.length < 15) {
    return null;
  }
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= 14; i += 1) {
    const change = closes[i] - closes[i - 1];
    gain += Math.max(change, 0);
    loss += Math.max(-change, 0);
  }
  gain /= 14;
  loss /= 14;
  for (let i = 15; i < closes.length; i += 1) {
    const change = closes[i] - closes[i - 1];
    gain = (gain * 13 + Math.max(change, 0)) / 14;
    loss = (loss * 13 + Math.max(-change, 0)) / 14;
  }
  return loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)];
}

// How broad the market's move is: the share of liquid markets that fell or rose, and the median move.
// Gives the model the "is everything turning?" view that a shortlist of candidates cannot show.
export function marketBreadth(features) {
  const liquid = (Array.isArray(features) ? features : []).filter((item) =>
    item && item.turnoverEur >= AI_TRADER_BRIEF_LIMITS.minTurnoverEur && !isStablecoinSymbol(item.symbol));
  const part = (key) => {
    const values = liquid.map((item) => item[key]).filter((value) => value !== null && Number.isFinite(value));
    return values.length < 20 ? null : {
      count: values.length,
      downPercent: Math.round(values.filter((value) => value < 0).length / values.length * 100),
      median: median(values)
    };
  };
  const h4 = part("r4h");
  const h24 = part("r24h");
  const h6 = part("r6h"); // used by the weak-market entry block; null when too few markets have data
  return h4 && h24 ? { markets: Math.min(h4.count, h24.count), h4, h24, h6 } : null;
}

export function computeFeatures(symbol, quote, hourly, daily) {
  const price = quote.price;
  const closes = hourly.map(({ close }) => close);
  const dailyCloses = daily.map(({ close }) => close);
  const last7 = daily.slice(-7);
  const high7 = last7.length ? Math.max(...last7.map(({ high }) => high)) : null;
  const low7 = last7.length ? Math.min(...last7.map(({ low }) => low)) : null;
  const spread = quote.bid !== null && quote.ask !== null && quote.ask >= quote.bid && quote.bid > 0
    ? (quote.ask - quote.bid) / ((quote.ask + quote.bid) / 2) * 100 : null;
  const recentVolume = hourly.slice(-6).reduce((sum, { volume }) => sum + volume, 0) / 6;
  const priorVolumes = hourly.slice(-30, -6).map(({ volume }) => volume);
  const priorVolume = priorVolumes.length
    ? priorVolumes.reduce((sum, value) => sum + value, 0) / priorVolumes.length : 0;
  return Object.freeze({
    symbol,
    price,
    spreadPercent: spread,
    turnoverEur: median(daily.slice(-7).map(({ close, volume }) => close * volume)),
    r1h: closes.length >= 1 ? pct(closes.at(-1), price) : null,
    r4h: closes.length >= 4 ? pct(closes.at(-4), price) : null,
    r6h: closes.length >= 6 ? pct(closes.at(-6), price) : null,
    r24h: closes.length >= 24 ? pct(closes.at(-24), price) : null,
    r3d: dailyCloses.length >= 3 ? pct(dailyCloses.at(-3), price) : null,
    r7d: dailyCloses.length >= 7 ? pct(dailyCloses.at(-7), price) : null,
    fromHigh7d: high7 ? pct(high7, price) : null,
    fromLow7d: low7 ? pct(low7, price) : null,
    rsi1h: rsi14(closes),
    volumeRatio: priorVolume > 0 ? recentVolume / priorVolume : null
  });
}

// Deterministic shortlist: relative strength, markets that are not late and turning up, oversold
// bounces, breakouts near the weekly high and unusual volume, plus every market the AI Trader already
// holds. The not-late bucket comes second so the length cap can never cut it.
export function selectCandidates(features, { heldSymbols = new Set(), now }) {
  const eligible = features.filter((item) =>
    item.turnoverEur >= AI_TRADER_BRIEF_LIMITS.minTurnoverEur
    && item.spreadPercent !== null && item.spreadPercent <= AI_TRADER_BRIEF_LIMITS.maxSpreadPercent
    && item.r24h !== null && item.r3d !== null && item.r7d !== null
    && !isStablecoinSymbol(item.symbol) && now !== undefined);
  const picked = new Map();
  const take = (list, count) => {
    for (const item of list.slice(0, count)) {
      picked.set(item.symbol, item);
    }
  };
  const by = (key, direction = -1) => [...eligible]
    .filter((item) => item[key] !== null)
    .sort((a, b) => direction * (a[key] - b[key]) || a.symbol.localeCompare(b.symbol));
  take(by("r3d"), 7);
  take(by("r4h").filter((item) => !isLate(item) && item.r4h > 0 && (item.rsi1h ?? 50) < 60), 6);
  take(by("r24h", 1).filter((item) => (item.r1h ?? 0) > 0), 6);
  take(by("fromHigh7d").filter((item) => item.fromHigh7d > -3), 5);
  take(by("volumeRatio"), 5);
  const result = [...picked.values()].slice(0, AI_TRADER_BRIEF_LIMITS.maxCandidates);
  for (const symbol of heldSymbols) {
    const held = features.find((item) => item.symbol === symbol);
    if (held && !picked.has(symbol)) {
      result.push(held);
    }
  }
  return result;
}

const HOUR_MS = 3_600_000;
const SIGNIFICANT_LIQUID_MARKETS = 20;

// Facts about one held position that the model cannot see in a single price line: the highest price
// since the entry (hourly candles, so approximate), how far the price is below it, how the whole liquid
// market moved since the entry and the model's own last two verdicts. Display only.
// hourly: Map(symbol -> candles with timestamp, high, close); verdicts: [{ verdict, at: Date }] newest first.
// What the model was shown, kept with the run (review_context) so its choice can be compared with the other candidates.
const roundOrNull = (value, digits) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
export function describeShortlistForLog(candidates) {
  return (Array.isArray(candidates) ? candidates : []).map((item) => ({
    symbol: item.symbol,
    price: item.price ?? null,
    late: isLate(item),
    r1h: roundOrNull(item.r1h, 2), r4h: roundOrNull(item.r4h, 2), r24h: roundOrNull(item.r24h, 2),
    r3d: roundOrNull(item.r3d, 2), r7d: roundOrNull(item.r7d, 2),
    rsi1h: roundOrNull(item.rsi1h, 1), volumeRatio: roundOrNull(item.volumeRatio, 2),
    fromHigh7d: roundOrNull(item.fromHigh7d, 2), spreadPercent: roundOrNull(item.spreadPercent, 3),
    turnoverEur: roundOrNull(item.turnoverEur, 0)
  }));
}

export function computePositionFacts({ position, hourly, features, now, verdicts = [] }) {
  const entryMs = new Date(position.created_at).getTime();
  const entry = Number(position.entry_price);
  const price = Number(position.current_price);
  if (!Number.isFinite(entryMs) || !(entry > 0) || !(price > 0)) {
    return null;
  }
  const entryHour = Math.floor(entryMs / HOUR_MS) * HOUR_MS;
  let peak = Math.max(entry, price);
  let peakAtMs = price >= entry ? now.getTime() : entryMs;
  for (const candle of hourly.get(position.symbol) ?? []) {
    const at = new Date(candle.timestamp).getTime();
    // Only full hours after the entry hour, so a high from before the purchase is never counted.
    if (at >= entryHour + HOUR_MS && Number.isFinite(candle.high) && candle.high > peak) {
      peak = candle.high;
      peakAtMs = at;
    }
  }
  const moves = [];
  for (const item of Array.isArray(features) ? features : []) {
    if (!item || item.turnoverEur < AI_TRADER_BRIEF_LIMITS.minTurnoverEur || isStablecoinSymbol(item.symbol)) {
      continue;
    }
    const list = hourly.get(item.symbol) ?? [];
    const before = [...list].reverse().find((candle) => new Date(candle.timestamp).getTime() <= entryHour);
    if (before && before.close > 0 && Number.isFinite(item.price)) {
      moves.push((item.price / before.close - 1) * 100);
    }
  }
  const ownMove = (price / entry - 1) * 100;
  const marketMove = moves.length >= SIGNIFICANT_LIQUID_MARKETS ? median(moves) : null;
  return {
    peakPct: (peak / entry - 1) * 100,
    peakAgoHours: Math.max(0, (now.getTime() - peakAtMs) / HOUR_MS),
    belowPeakPct: (1 - price / peak) * 100,
    marketMovePct: marketMove,
    versusMarketPct: marketMove === null ? null : ownMove - marketMove,
    verdicts: verdicts.slice(0, 2)
  };
}

function describePlan(position, plan) {
  const entry = Number(position.entry_price);
  if (!plan || !(entry > 0)) {
    return " target=n/a stop=n/a maxHoldHours=n/a";
  }
  const target = (plan.targetPrice / entry - 1) * 100;
  // The model's stop_pct: positive = below entry, negative = above entry.
  const stop = (1 - plan.stopPrice / entry) * 100;
  return ` target=${fixed(target, 1)}% above entry (${fixed(plan.targetPrice, 6)})`
    + ` stop=${fixed(Math.abs(stop), 1)}% ${stop >= 0 ? "below" : "above"} entry (${fixed(plan.stopPrice, 6)})`
    + ` [your stop_pct is ${fixed(stop, 1)}; ADJUST only accepts a smaller number]`
    + ` maxHoldHours=${plan.holdHours}`;
}

function describeFacts(facts, now) {
  if (!facts) {
    return "";
  }
  const parts = [` peak=${signed(facts.peakPct, 1)}% (about ${fixed(facts.peakAgoHours, 1)}h ago), now ${fixed(facts.belowPeakPct, 1)}% below the peak`];
  if (facts.marketMovePct !== null) {
    parts.push(` market since entry ${signed(facts.marketMovePct, 1)}% (you are ${signed(facts.versusMarketPct, 1)} points versus the market)`);
  }
  if (facts.verdicts.length) {
    parts.push(` your last verdicts: ${facts.verdicts.map(({ verdict, at }) => `${verdict} ${ago(now.getTime() - at.getTime())} ago`).join(", ")}`);
  }
  return `;${parts.join(";")}`;
}

function featureLine(item) {
  return `${item.symbol} price=${item.price} spread=${fixed(item.spreadPercent, 2)}%`
    + ` turnover24h=EUR${fixed(item.turnoverEur / 1e6, 2)}M`
    + ` r1h=${signed(item.r1h)}% r4h=${signed(item.r4h)}% r24h=${signed(item.r24h)}%`
    + ` r3d=${signed(item.r3d)}% r7d=${signed(item.r7d)}%`
    + ` vs7dHigh=${signed(item.fromHigh7d)}% vs7dLow=${signed(item.fromLow7d)}%`
    + ` rsi1h=${fixed(item.rsi1h, 0)} volRatio=${fixed(item.volumeRatio, 1)}`
    + (isLate(item) ? ` tag=LATE(24h ${signed(item.r24h)}%)` : item.r24h === null || item.r24h === undefined ? "" : " tag=NOT_LATE");
}

export const buildSystemPrompt = ({ minConfidence = AI_TRADER_BRIEF_LIMITS.minConfidence } = {}) => [
  "You are the trading brain of CryptoPulse, a trading bot on Bitvavo EUR spot markets.",
  "You may only go long. A deterministic Risk Manager executes your proposals and can refuse them.",
  `Each side costs about 0.35% (fee 0.25% + slippage 0.10%), so a round trip costs about 0.7%. Prefer trades whose target is at least ${AI_TRADER_BRIEF_LIMITS.minRewardRisk}x the stop distance after costs.`,
  "Doing nothing is a good answer. Propose an entry only with a concrete thesis and clear invalidation. Simple rule-based momentum and breakout chasing was not reliably profitable in our research, so be selective and do not chase moves that already happened.",
  `Each candidate carries a tag: LATE means it already rose ${LATE_RISE_PERCENT}% or more in 24 h. In our results entries after such a rise lost more often than they won, while markets that had not risen yet and were turning up did best, so prefer NOT_LATE candidates.`,
  "Manage held positions too. EXIT when the thesis is broken, in any market. A target is a ceiling, not something to lower: in a STRONG or MIXED market (the brief states the market situation) do not lower a target. To protect a winner raise the stop in steps with ADJUST and keep it at least 2.5% under the current price so normal noise does not stop you out, then let the target or the stop decide. stop_pct is measured from the entry price (3.5 means 3.5% below entry, -0.5 means 0.5% above entry); for a position up 4% a stop 2.5% under the price is stop_pct -1.4. In a WEAK market protect profit earlier: put the stop just above entry once a position is up 1.5%, and you may lower the target when momentum fades. A stop can never be loosened.",
  "Answer with ONE JSON object and nothing else, in exactly this shape:",
  '{"analysis":"<=700 chars: think first, in plain sentences: what the market is doing, which 2-3 candidates are most interesting and why, what argues against each, then your decision","market_view":"<=280 chars","market_phase":"OK or LATE or RISK_OFF","turn_risk":0-100,"turn_note":"<=160 chars","actions":[',
  '{"type":"BUY","symbol":"XXX-EUR","confidence":0-100,"target_pct":2-25,"stop_pct":2-10,"max_hold_hours":4-240,"thesis":"<=400 chars"},',
  '{"type":"EXIT","symbol":"XXX-EUR","reason":"<=200 chars"},',
  '{"type":"ADJUST","symbol":"XXX-EUR","target_pct":2-25,"stop_pct":-10..10,"reason":"<=200 chars"}],',
  '"watchlist":[{"symbol":"XXX-EUR","waiting_for":"<=140 chars: what must happen before you would buy","closeness":0-100}],',
  '"positions":[{"symbol":"XXX-EUR","verdict":"HOLD or EXIT","reason":"<=160 chars"}],',
  '"next_review_minutes":15-120}',
  "market_phase is your judgement of the WHOLE market, not of one coin, and you must give it in every answer. OK = a healthy market, or a move that still has room to run. LATE = a broad rally that is overbought, stalling or fading (late-stage, momentum rolling over, a pullback is the main risk). RISK_OFF = broad weakness, most markets falling, rebounds unconfirmed: cash is the right position. The bot uses it: in LATE and RISK_OFF the experiment push to buy is switched off, and in RISK_OFF the Trend Pullback and Squeeze Breakout strategies open nothing. Be honest and early: calling LATE while the rally still looks fine costs little; calling OK too long costs real money. Once you call LATE or RISK_OFF, only your own strong, specific reason should lead to a new entry.",
  "turn_risk is your estimate of the chance (0 = none, 100 = certain) that the broad market falls sharply within the next 2 hours, or keeps falling sharply if it already is: a typical liquid market losing 1% or more. turn_note says what you base it on. Look at the latest minutes of BTC and ETH and how many markets are falling. This is only measured to learn whether you see turns early: it must not change your actions, verdicts or market_phase.",
  "next_review_minutes can only bring the next review forward (15 or more); the operator's interval is the maximum, so omit it unless something needs attention sooner.",
  `Use only symbols listed in the brief. A BUY needs confidence of at least ${minConfidence}, otherwise leave it out. At most 3 BUY actions.`,
  "watchlist: at most 3 markets you are following but are not buying yet; closeness is how near you are to a BUY (0 = far, 100 = would buy now). Leave it empty if nothing is close.",
  "positions: give one entry for EVERY open position of yours in the brief and one for EVERY position listed under 'Positions of other strategies'. It is only recorded to evaluate your judgement and never sells anything (real exits come from an EXIT action, the stop or the target). EXIT = you would sell it now (thesis broken, the market is turning against it, or the best of the move is done). HOLD = you would keep it. Judge each position on its own thesis and on the market breadth, not on whether the stop is still some distance away. The positions of other strategies are not yours: you can never trade them, their own rules decide, and your verdict is only recorded to learn whether your judgement would have protected profit or avoided a loss. For them EXIT = the move is over, profit is at risk or the market is turning against it; HOLD = their own rules should be left to work. Do not hold back out of respect for their rules.",
  "Each open position in the brief shows its target and stop as a distance from the entry, the highest price since the entry, how far the price is below that peak, how the whole market moved since the entry and your own last verdicts. Stay consistent with your earlier verdicts unless something changed, and say what changed. If you gave EXIT for a position at your previous review and it has not improved, send the EXIT action now instead of a verdict only."
].join("\n");

export const AI_TRADER_SYSTEM_PROMPT = buildSystemPrompt();

const ago = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m < 90 ? `${m} min` : `${(m / 60).toFixed(1)} h`; };

// News section of the brief (only for the review arm that sees news). Headlines are limited to the coins the model can act on
// (the shortlist and its own open positions). The rules sit next to the headlines, so the arm without news gets an unchanged brief.
export const NEWS_MAX_LINES = 12;
export function describeNews(matched, candidates, positions) {
  const tags = new Map((Array.isArray(candidates) ? candidates : []).map((item) => [item.symbol, isLate(item) ? "LATE" : "NOT_LATE"]));
  for (const position of Array.isArray(positions) ? positions : []) {
    if (!tags.has(position.symbol)) {
      tags.set(position.symbol, "HELD");
    }
  }
  const shown = (Array.isArray(matched) ? matched : []).filter((item) => tags.has(item.symbol)).slice(0, NEWS_MAX_LINES);
  const lines = ["", "News (public crypto-news RSS headlines of the last 6 hours that name a coin from this brief; unverified, may be wrong or already priced in):"];
  if (shown.length === 0) {
    lines.push("no headline for these coins.");
  }
  for (const item of shown) {
    lines.push(`${item.symbol} [${tags.get(item.symbol)}] ${item.source}, ${item.ageMin} min ago: ${String(item.title).slice(0, 160)}`);
  }
  lines.push("How to use the news: a headline is context, never a reason on its own. News on a LATE coin, or on a coin that already moved, is probably priced in and is not a reason to buy. A concrete, unexpected catalyst (new listing, mainnet launch, approval, partnership, upgrade) on a coin that has not reacted yet can raise your confidence. Analyst opinions, price predictions and general market updates are noise. A hack, exploit, lawsuit or delisting is a reason to avoid the coin or to exit. "
    + "In every BUY action add \"news_used\": true only if one of these headlines was part of your reason (and name it in a few words in the thesis), otherwise false.");
  return { lines, shown: shown.length, symbols: [...new Set(shown.map((item) => item.symbol))] };
}

export function buildBrief({ now, btc, candidates, positions, plans, entriesAllowed, slotsFree, budgetRemainingEur, previousRun = null, tradeDrive = null, breadth = null, cooldowns = [], situation = null, positionFacts = null, entriesBlockedReason = null, phaseNote = null, pulse = null, newsLines = null }) {
  const observed = positions.filter(({ strategy_version: version }) => version !== "4.0.0-ai-trader");
  const lines = [`Time (UTC): ${now.toISOString()}`];
  if (btc) {
    lines.push(`Bitcoin: ${featureLine(btc)}`);
  }
  if (breadth) {
    lines.push(`Market breadth (${breadth.markets} liquid markets): ${breadth.h4.downPercent}% are down over 4h (median ${signed(breadth.h4.median)}%), `
      + `${breadth.h24.downPercent}% are down over 24h (median ${signed(breadth.h24.median)}%).`);
  }
  if (pulse) {
    lines.push(describePulse(pulse));
  }
  if (situation && typeof situation.label === "string") {
    lines.push(`Market situation: ${situation.label}${Number.isFinite(situation.downPercent) ? ` (${situation.downPercent}% of liquid markets are down over 24h; WEAK from ${situation.weakFrom}%)` : ""}. Manage positions accordingly: in STRONG or MIXED do not lower targets, in WEAK protect profit earlier.`);
  }
  lines.push(entriesAllowed
    ? `You may open at most ${Math.max(0, slotsFree)} new position(s); budget left about EUR${fixed(budgetRemainingEur, 0)}.`
    : entriesBlockedReason
      ? `New entries are BLOCKED right now because the market is weak (${entriesBlockedReason}): manage held positions only. Do not propose a BUY; it would be rejected.`
      : "New entries are NOT allowed right now (paused, stopped or no free slot/budget): manage held positions only.");
  if (entriesAllowed && tradeDrive) {
    lines.push(`Experiment: your last ${tradeDrive.scans} reviews bought nothing. We need real outcomes to judge your judgement. Unless every candidate is clearly broken (falling hard, wide spread, no volume), propose the single best long with a tight stop even at moderate conviction (confidence ${tradeDrive.minConfidence}+), keeping reward/risk at 1.5 or better. Choose the best candidate that is NOT tagged LATE (a LATE market has already risen ${LATE_RISE_PERCENT}% or more in 24 h); take a LATE one only if nothing else is usable, and then say why in the thesis. Say honestly in the thesis that it is a moderate-conviction pick.`);
  }
  if (phaseNote) {
    lines.push(phaseNote);
  }
  if (previousRun) {
    lines.push("", `Your previous review (${ago(now.getTime() - previousRun.at.getTime())} ago; you have no other memory):`);
    if (previousRun.marketView) {
      lines.push(`market view: ${previousRun.marketView}`);
    }
    for (const item of previousRun.watchlist) {
      lines.push(`watching ${item.symbol} (closeness ${item.progressPct ?? 0}): ${item.detail ?? ""}`);
    }
    if (previousRun.analysis) {
      lines.push(`analysis: ${previousRun.analysis.slice(0, 300)}`);
    }
  }
  lines.push("", "Your open positions:");
  const held = positions.filter(({ strategy_version: version }) => version === "4.0.0-ai-trader");
  if (held.length === 0) {
    lines.push("none");
  }
  for (const position of held) {
    const plan = plans.get(position.symbol);
    const pnl = pct(position.entry_price, position.current_price);
    const hours = (now.getTime() - new Date(position.created_at).getTime()) / 3_600_000;
    lines.push(`${position.symbol} entry=${position.entry_price} now=${position.current_price} pnl=${signed(pnl, 2)}%`
      + ` heldHours=${fixed(hours, 1)}`
      + describePlan(position, plan)
      + describeFacts(positionFacts?.get(position.symbol) ?? null, now));
  }
  const others = observed.map(({ symbol }) => symbol);
  if (others.length) {
    lines.push(`Markets occupied by other strategies (cannot be bought): ${others.join(", ")}`);
    lines.push("", "Positions of other strategies (observation only: you cannot trade them; give a HOLD or EXIT verdict for each in \"positions\"):");
    for (const position of observed) {
      const pnl = pct(position.entry_price, position.current_price);
      const hours = (now.getTime() - new Date(position.created_at).getTime()) / 3_600_000;
      lines.push(`${position.symbol} [${describeObservedStrategy(position.strategy_version)}] entry=${position.entry_price} now=${position.current_price}`
        + ` pnl=${signed(pnl, 2)}% heldHours=${fixed(hours, 1)}`
        + describeFacts(positionFacts?.get(position.symbol) ?? null, now));
    }
  }
  if (cooldowns.length) {
    const left = (item) => {
      const minutes = Math.max(1, Math.round((item.until.getTime() - now.getTime()) / 60000));
      return minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
    };
    lines.push("Markets in cooldown after a recent trade (cannot be bought now, do not propose them): "
      + cooldowns.slice(0, 40).map((item) => `${item.symbol} (free in ${left(item)})`).join(", "));
  }
  lines.push("", "Candidate markets (percent changes are versus now; r1h/r4h/r24h from hourly closes):");
  for (const item of candidates) {
    lines.push(featureLine(item));
  }
  if (Array.isArray(newsLines) && newsLines.length) {
    lines.push(...newsLines);
  }
  return lines.join("\n");
}

const cleanText = (value, max) => (typeof value === "string"
  // eslint-disable-next-line no-control-regex
  ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const inRange = (value, min, max) => typeof value === "number" && Number.isFinite(value)
  && value >= min && value <= max;

export function extractJsonObject(text) {
  if (typeof text !== "string") {
    return null;
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return null;
  }
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// context: { prices: Map(symbol -> live price), occupied: Set(symbols held by any strategy),
//            plans: Map(symbol -> plan of a held AI position), entryPrices: Map(symbol -> entry),
//            entriesAllowed, slotsFree, now, validForMs }
export function validateModelOutput(text, context) {
  const parsed = extractJsonObject(text);
  if (!parsed || !Array.isArray(parsed.actions)) {
    return { ok: false, errorCode: "AI_TRADER_RESPONSE_INVALID", signals: [], actions: [], marketView: "", marketPhase: null, nextReviewMinutes: null };
  }
  const limits = AI_TRADER_BRIEF_LIMITS;
  const signals = [];
  const actions = [];
  const record = (action, status, detail, extra = {}) => actions.push({ type: action?.type ?? "?", symbol: action?.symbol ?? null, status, detail, ...extra });
  // Audit only: what an ADJUST proposed next to what the position had, so a rejection can be explained
  // afterwards. Never read by the engine, the Risk Manager or the executor.
  const num = (value) => (Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null);
  const adjustAudit = (action, plan, entry) => ({
    proposedTargetPct: num(action?.target_pct),
    proposedStopPct: num(action?.stop_pct),
    currentTargetPct: plan && entry > 0 ? num((plan.targetPrice / entry - 1) * 100) : null,
    currentStopPct: plan && entry > 0 ? num((1 - plan.stopPrice / entry) * 100) : null
  });
  let entries = 0;
  for (const action of parsed.actions.slice(0, 10)) {
    if (!action || typeof action !== "object" || typeof action.symbol !== "string") {
      record(action, "REJECTED", "INVALID_ACTION");
      continue;
    }
    const price = context.prices.get(action.symbol);
    if (action.type === "BUY") {
      const target = action.target_pct;
      const stop = action.stop_pct;
      const reason = !price ? "UNKNOWN_SYMBOL"
        : !context.entriesAllowed ? "ENTRIES_NOT_ALLOWED"
          : context.occupied.has(action.symbol) ? "MARKET_OCCUPIED"
            : context.cooldownSymbols?.has(action.symbol) ? "MARKET_IN_COOLDOWN"
            : entries >= Math.min(limits.maxEntriesPerCall, context.slotsFree) ? "NO_FREE_SLOT"
              : !inRange(action.confidence, context.minConfidence ?? limits.minConfidence, 100) ? "LOW_CONFIDENCE"
                : !inRange(target, AI_TRADER_RULES.minTargetPct, AI_TRADER_RULES.maxTargetPct) ? "TARGET_OUT_OF_RANGE"
                  : !inRange(stop, AI_TRADER_RULES.minStopPct, AI_TRADER_RULES.maxStopPct) ? "STOP_OUT_OF_RANGE"
                    : !inRange(action.max_hold_hours, AI_TRADER_RULES.minHoldHours, AI_TRADER_RULES.maxHoldHours) ? "HOLD_OUT_OF_RANGE"
                      : (target - 0.7) / stop < limits.minRewardRiskAccepted ? "REWARD_RISK_TOO_LOW"
                        : null;
      if (reason) {
        record(action, "REJECTED", reason);
        continue;
      }
      entries += 1;
      signals.push({
        kind: "ENTRY", symbol: action.symbol, referencePrice: price, targetPct: target, stopPct: stop,
        maxHoldHours: action.max_hold_hours, confidence: action.confidence,
        thesis: ((context.experiment ? "[experiment pick] " : "") + (context.newsShown === true && action.news_used === true ? "[news] " : "") + cleanText(action.thesis, limits.maxThesisLength)).trim() || null,
        validUntil: new Date(context.now.getTime() + context.validForMs)
      });
      record(action, "ACCEPTED", null, context.newsShown === true ? { newsUsed: action.news_used === true } : {});
    } else if (action.type === "EXIT") {
      if (!context.plans.has(action.symbol)) {
        record(action, "REJECTED", "NOT_HELD");
        continue;
      }
      signals.push({
        kind: "EXIT", symbol: action.symbol, referencePrice: price ?? null, targetPct: null, stopPct: null,
        maxHoldHours: null, confidence: null, thesis: cleanText(action.reason, 200) || null, validUntil: null
      });
      record(action, "ACCEPTED", null);
    } else if (action.type === "ADJUST") {
      const plan = context.plans.get(action.symbol);
      const entry = context.entryPrices.get(action.symbol);
      const hasTarget = action.target_pct !== undefined;
      const hasStop = action.stop_pct !== undefined;
      const reason = !plan ? "NOT_HELD"
        : !hasTarget && !hasStop ? "NOTHING_TO_ADJUST"
          : hasTarget && !inRange(action.target_pct, AI_TRADER_RULES.minTargetPct, AI_TRADER_RULES.maxTargetPct) ? "TARGET_OUT_OF_RANGE"
            : hasStop && !inRange(action.stop_pct, -AI_TRADER_RULES.maxStopPct, AI_TRADER_RULES.maxStopPct) ? "STOP_OUT_OF_RANGE"
              : hasStop && !(entry * (1 - action.stop_pct / 100) > plan.stopPrice) ? "STOP_NOT_TIGHTER"
                : hasStop && price && entry * (1 - action.stop_pct / 100) >= price ? "STOP_ABOVE_MARKET"
                  : null;
      const audit = adjustAudit(action, plan, entry);
      if (reason) {
        record(action, "REJECTED", reason, audit);
        continue;
      }
      signals.push({
        kind: "ADJUST", symbol: action.symbol, referencePrice: price ?? null,
        targetPct: hasTarget ? action.target_pct : null, stopPct: hasStop ? action.stop_pct : null,
        maxHoldHours: null, confidence: null, thesis: cleanText(action.reason, 200) || null, validUntil: null
      });
      record(action, "ACCEPTED", null, audit);
    } else {
      record(action, "REJECTED", "UNKNOWN_TYPE");
    }
  }
  // Shadow verdicts: what the model would do with each open position. Recorded only; they never
  // become a signal and never reach the Risk Manager or the executor.
  const reviewed = new Set();
  for (const item of (Array.isArray(parsed.positions) ? parsed.positions : []).slice(0, 40)) {
    const verdict = typeof item?.verdict === "string" ? item.verdict.trim().toUpperCase() : "";
    if (!item || typeof item.symbol !== "string" || reviewed.has(item.symbol) || !["HOLD", "EXIT"].includes(verdict)) {
      continue;
    }
    // A position of another strategy: recorded as an OBSERVE item with its strategy, never a signal.
    const observedPosition = context.observed?.get(item.symbol);
    if (observedPosition && !context.plans.has(item.symbol)) {
      const observedPrice = context.prices.get(item.symbol);
      if (Number.isFinite(observedPrice) && observedPosition.entryPrice > 0) {
        reviewed.add(item.symbol);
        actions.push({
          type: "OBSERVE", symbol: item.symbol, status: verdict, detail: cleanText(item.reason, 160) || null,
          price: observedPrice, pnlPct: Math.round((observedPrice / observedPosition.entryPrice - 1) * 10000) / 100,
          strategyVersion: String(observedPosition.strategyVersion ?? "").slice(0, 64)
        });
      }
      continue;
    }
    if (!context.plans.has(item.symbol)) {
      continue;
    }
    const price = context.prices.get(item.symbol);
    const entry = context.entryPrices?.get(item.symbol);
    if (!Number.isFinite(price) || !Number.isFinite(entry) || entry <= 0) {
      continue;
    }
    reviewed.add(item.symbol);
    actions.push({
      type: "SHADOW", symbol: item.symbol, status: verdict, detail: cleanText(item.reason, 160) || null,
      price, pnlPct: Math.round((price / entry - 1) * 10000) / 100
    });
  }
  const bought = new Set(signals.filter(({ kind }) => kind === "ENTRY").map(({ symbol }) => symbol));
  for (const item of (Array.isArray(parsed.watchlist) ? parsed.watchlist : []).slice(0, 3)) {
    if (!item || typeof item.symbol !== "string" || !context.prices.has(item.symbol) || bought.has(item.symbol)
      || context.occupied.has(item.symbol)) {
      continue;
    }
    const closeness = inRange(item.closeness, 0, 100) ? Math.round(item.closeness) : 0;
    actions.push({
      type: "WATCH", symbol: item.symbol, status: "WATCHING",
      detail: cleanText(item.waiting_for, 140) || null, progressPct: Math.min(95, closeness)
    });
  }
  const analysis = cleanText(parsed.analysis, limits.maxAnalysisLength);
  if (analysis) {
    actions.unshift({ type: "ANALYSIS", symbol: null, status: "INFO", detail: analysis });
  }
  const review = Number.isFinite(parsed.next_review_minutes)
    ? Math.min(limits.maxReviewMinutes, Math.max(limits.minReviewMinutes, Math.round(parsed.next_review_minutes)))
    : null;
  return {
    ok: true,
    errorCode: null,
    signals,
    actions,
    marketView: cleanText(parsed.market_view, limits.maxMarketViewLength),
    marketPhase: parseMarketPhase(parsed.market_phase),
    turnRisk: parseTurnRisk(parsed.turn_risk),
    turnNote: cleanText(parsed.turn_note, 160) || null,
    nextReviewMinutes: review
  };
}
