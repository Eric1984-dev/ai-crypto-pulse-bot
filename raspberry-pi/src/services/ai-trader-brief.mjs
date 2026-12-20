import { AI_TRADER_RULES, isStablecoinSymbol } from "./paper-strategy-engine.mjs";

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
  return h4 && h24 ? { markets: Math.min(h4.count, h24.count), h4, h24 } : null;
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
  "You are the trading brain of CryptoPulse, a PAPER-trading bot (simulated money) on Bitvavo EUR spot markets.",
  "You may only go long. A deterministic Risk Manager executes your proposals and can refuse them.",
  `Each side costs about 0.35% (fee 0.25% + slippage 0.10%), so a round trip costs about 0.7%. Prefer trades whose target is at least ${AI_TRADER_BRIEF_LIMITS.minRewardRisk}x the stop distance after costs.`,
  "Doing nothing is a good answer. Propose an entry only with a concrete thesis and clear invalidation. Simple rule-based momentum and breakout chasing was not reliably profitable in our research, so be selective and do not chase moves that already happened.",
  `Each candidate carries a tag: LATE means it already rose ${LATE_RISE_PERCENT}% or more in 24 h. In our results entries after such a rise lost more often than they won, while markets that had not risen yet and were turning up did best, so prefer NOT_LATE candidates.`,
  "Manage held positions too. EXIT when the thesis is broken, in any market. A target is a ceiling, not something to lower: in a STRONG or MIXED market (the brief states the market situation) do not lower a target. To protect a winner raise the stop in steps with ADJUST and keep it at least 2.5% under the current price so normal noise does not stop you out, then let the target or the stop decide. stop_pct is measured from the entry price (3.5 means 3.5% below entry, -0.5 means 0.5% above entry); for a position up 4% a stop 2.5% under the price is stop_pct -1.4. In a WEAK market protect profit earlier: put the stop just above entry once a position is up 1.5%, and you may lower the target when momentum fades. A stop can never be loosened.",
  "Answer with ONE JSON object and nothing else, in exactly this shape:",
  '{"analysis":"<=700 chars: think first, in plain sentences: what the market is doing, which 2-3 candidates are most interesting and why, what argues against each, then your decision","market_view":"<=280 chars","actions":[',
  '{"type":"BUY","symbol":"XXX-EUR","confidence":0-100,"target_pct":2-25,"stop_pct":2-10,"max_hold_hours":4-240,"thesis":"<=400 chars"},',
  '{"type":"EXIT","symbol":"XXX-EUR","reason":"<=200 chars"},',
  '{"type":"ADJUST","symbol":"XXX-EUR","target_pct":2-25,"stop_pct":-10..10,"reason":"<=200 chars"}],',
  '"watchlist":[{"symbol":"XXX-EUR","waiting_for":"<=140 chars: what must happen before you would buy","closeness":0-100}],',
  '"positions":[{"symbol":"XXX-EUR","verdict":"HOLD or EXIT","reason":"<=160 chars"}],',
  '"next_review_minutes":15-120}',
  "next_review_minutes can only bring the next review forward (15 or more); the operator's interval is the maximum, so omit it unless something needs attention sooner.",
  `Use only symbols listed in the brief. A BUY needs confidence of at least ${minConfidence}, otherwise leave it out. At most 3 BUY actions.`,
  "watchlist: at most 3 markets you are following but are not buying yet; closeness is how near you are to a BUY (0 = far, 100 = would buy now). Leave it empty if nothing is close.",
  "positions: give one entry for EVERY open position in the brief. It is only recorded to evaluate your judgement and never sells anything (real exits come from an EXIT action, the stop or the target). EXIT = you would sell it now (thesis broken, the market is turning against it, or the best of the move is done). HOLD = you would keep it. Judge each position on its own thesis and on the market breadth, not on whether the stop is still some distance away."
].join("\n");

export const AI_TRADER_SYSTEM_PROMPT = buildSystemPrompt();

const ago = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m < 90 ? `${m} min` : `${(m / 60).toFixed(1)} h`; };

export function buildBrief({ now, btc, candidates, positions, plans, entriesAllowed, slotsFree, budgetRemainingEur, previousRun = null, tradeDrive = null, breadth = null, cooldowns = [], situation = null }) {
  const lines = [`Time (UTC): ${now.toISOString()}`];
  if (btc) {
    lines.push(`Bitcoin: ${featureLine(btc)}`);
  }
  if (breadth) {
    lines.push(`Market breadth (${breadth.markets} liquid markets): ${breadth.h4.downPercent}% are down over 4h (median ${signed(breadth.h4.median)}%), `
      + `${breadth.h24.downPercent}% are down over 24h (median ${signed(breadth.h24.median)}%).`);
  }
  if (situation && typeof situation.label === "string") {
    lines.push(`Market situation: ${situation.label}${Number.isFinite(situation.downPercent) ? ` (${situation.downPercent}% of liquid markets are down over 24h; WEAK from ${situation.weakFrom}%)` : ""}. Manage positions accordingly: in STRONG or MIXED do not lower targets, in WEAK protect profit earlier.`);
  }
  lines.push(entriesAllowed
    ? `You may open at most ${Math.max(0, slotsFree)} new position(s); budget left about EUR${fixed(budgetRemainingEur, 0)}.`
    : "New entries are NOT allowed right now (paused, stopped or no free slot/budget): manage held positions only.");
  if (entriesAllowed && tradeDrive) {
    lines.push(`Paper-trading experiment: your last ${tradeDrive.scans} reviews bought nothing. Simulated money is at stake, and we need real outcomes to judge your judgement. Unless every candidate is clearly broken (falling hard, wide spread, no volume), propose the single best long with a tight stop even at moderate conviction (confidence ${tradeDrive.minConfidence}+), keeping reward/risk at 1.5 or better. Choose the best candidate that is NOT tagged LATE (a LATE market has already risen ${LATE_RISE_PERCENT}% or more in 24 h); take a LATE one only if nothing else is usable, and then say why in the thesis. Say honestly in the thesis that it is a moderate-conviction pick.`);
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
      + ` heldHours=${fixed(hours, 1)} target=${plan ? fixed(plan.targetPrice, 6) : "n/a"}`
      + ` stop=${plan ? fixed(plan.stopPrice, 6) : "n/a"} maxHoldHours=${plan ? plan.holdHours : "n/a"}`);
  }
  const others = positions.filter(({ strategy_version: version }) => version !== "4.0.0-ai-trader")
    .map(({ symbol }) => symbol);
  if (others.length) {
    lines.push(`Markets occupied by other strategies (cannot be bought): ${others.join(", ")}`);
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
    return { ok: false, errorCode: "AI_TRADER_RESPONSE_INVALID", signals: [], actions: [], marketView: "", nextReviewMinutes: null };
  }
  const limits = AI_TRADER_BRIEF_LIMITS;
  const signals = [];
  const actions = [];
  const record = (action, status, detail) => actions.push({ type: action?.type ?? "?", symbol: action?.symbol ?? null, status, detail });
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
        thesis: ((context.experiment ? "[experiment pick] " : "") + cleanText(action.thesis, limits.maxThesisLength)).trim() || null,
        validUntil: new Date(context.now.getTime() + context.validForMs)
      });
      record(action, "ACCEPTED", null);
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
      if (reason) {
        record(action, "REJECTED", reason);
        continue;
      }
      signals.push({
        kind: "ADJUST", symbol: action.symbol, referencePrice: price ?? null,
        targetPct: hasTarget ? action.target_pct : null, stopPct: hasStop ? action.stop_pct : null,
        maxHoldHours: null, confidence: null, thesis: cleanText(action.reason, 200) || null, validUntil: null
      });
      record(action, "ACCEPTED", null);
    } else {
      record(action, "REJECTED", "UNKNOWN_TYPE");
    }
  }
  // Shadow verdicts: what the model would do with each open position. Recorded only; they never
  // become a signal and never reach the Risk Manager or the executor.
  const reviewed = new Set();
  for (const item of (Array.isArray(parsed.positions) ? parsed.positions : []).slice(0, 20)) {
    const verdict = typeof item?.verdict === "string" ? item.verdict.trim().toUpperCase() : "";
    if (!item || typeof item.symbol !== "string" || !context.plans.has(item.symbol) || reviewed.has(item.symbol)
      || !["HOLD", "EXIT"].includes(verdict)) {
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
    nextReviewMinutes: review
  };
}
