import { randomInt } from "node:crypto";
import { NEWS_EXPERIMENT_START, summarizeNewsExperiment } from "./ai-trader-news-experiment.mjs";
import {
  AI_TRADER_RULES,
  AI_TRADER_STRATEGY_VERSION,
  resolveAiTraderSignals
} from "./paper-strategy-engine.mjs";
import {
  buildBrief,
  describeNews,
  buildSystemPrompt,
  computeFeatures,
  computePositionFacts, describeShortlistForLog, AI_TRADER_PROMPT_VERSION, computeMarketPulse, TURN_WARNING_RISK,
  marketBreadth,
  selectCandidates,
  validateModelOutput
} from "./ai-trader-brief.mjs";
import {
  computeCostUsd,
  createAnthropicProvider,
  createClaudeCliProvider
} from "./ai-trader-providers.mjs";
import { buildStrategySwitchView } from "./strategy-switches.mjs";
import { pushOffForPhase, resolveMarketPhase, restrictedStrategyVersions } from "./ai-trader-market-phase.mjs";
import { createWeakMarketGateState, evaluateWeakMarketGate } from "./ai-trader-weak-market-gate.mjs";
import { PUSH_GATE_RESUME_HOURS, createPushGateState, describeMarketSituation, evaluatePushGate, evaluatePushProof, restorePushGateState } from "./ai-trader-push-gate.mjs";
import { AI_CAPITAL_SHARES, aiShareRoomEur, createCapitalShareState, evaluateCapitalShare } from "./ai-capital-share.mjs";
import { AI_TRADER_SETTING_BOUNDS, resolveAiTraderSettings } from "./ai-trader-settings.mjs";

const MINUTE_MS = 60_000;
const SIGNAL_VALID_MS = 45 * MINUTE_MS;
// Signals older than this are no longer needed by the engine (plans are rebuilt from them).
export const AI_TRADER_SIGNAL_LOOKBACK_MS = 21 * 24 * 60 * MINUTE_MS;
const PROVIDERS = new Set(["off", "anthropic", "claude-cli"]);

function readNumber(raw, fallback, { min, max }) {
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

// Reads AI_TRADER_* settings. Anything invalid or missing leaves the AI Trader disabled with a
// reason; the rest of the bot never depends on it. The API key is returned only to the provider.
export function readAiTraderConfig(env = process.env) {
  const disabled = (reason) => Object.freeze({ enabled: false, reason, provider: "off" });
  if (String(env.AI_TRADER_ENABLED ?? "").toLowerCase() !== "true") {
    return disabled("AI_TRADER_ENABLED is not true");
  }
  const provider = String(env.AI_TRADER_PROVIDER ?? "off").toLowerCase();
  if (!PROVIDERS.has(provider) || provider === "off") {
    return disabled("AI_TRADER_PROVIDER must be anthropic or claude-cli");
  }
  const apiKey = (env.ANTHROPIC_API_KEY ?? "").trim();
  if (provider === "anthropic" && apiKey === "") {
    return disabled("ANTHROPIC_API_KEY is missing");
  }
  const model = (env.AI_TRADER_MODEL ?? "claude-sonnet-5-5").trim();
  const numbers = {
    maxCallsPerDay: readNumber(env.AI_TRADER_MAX_CALLS_PER_DAY, 30, { min: 1, max: 500 }),
    // The CLI adds about 10-15k tokens of fixed overhead to every call, so its default is higher.
    maxTokensPerDay: readNumber(env.AI_TRADER_MAX_TOKENS_PER_DAY,
      provider === "claude-cli" ? 1_500_000 : 400_000, { min: 1000, max: 20_000_000 }),
    maxCostUsdPerDay: readNumber(env.AI_TRADER_MAX_COST_USD_PER_DAY, 0, { min: 0, max: 1000 }),
    priceInputPerMtok: readNumber(env.AI_TRADER_PRICE_INPUT_PER_MTOK, 0, { min: 0, max: 1000 }),
    priceOutputPerMtok: readNumber(env.AI_TRADER_PRICE_OUTPUT_PER_MTOK, 0, { min: 0, max: 1000 }),
    scanIntervalMinutes: readNumber(env.AI_TRADER_SCAN_INTERVAL_MINUTES, 60, { min: 15, max: 720 }),
    reviewIntervalMinutes: readNumber(env.AI_TRADER_REVIEW_INTERVAL_MINUTES, 45, { min: 15, max: 720 }),
    timeoutMs: readNumber(env.AI_TRADER_TIMEOUT_SECONDS, 120, { min: 10, max: 600 }),
    // claude-cli only: stop asking when the plan's 5-hour or 7-day window is this full (0 = never).
    planStopPercent: readNumber(env.AI_TRADER_PLAN_STOP_PERCENT, 90, { min: 0, max: 100 }),
    // Push notification (OneSignal) once a plan window reaches this percent (0 = never).
    planNotifyPercent: readNumber(env.AI_TRADER_PLAN_NOTIFY_PERCENT, 75, { min: 0, max: 100 }),
    // Lowest confidence (0-100) at which a BUY proposal is accepted.
    minConfidence: readNumber(env.AI_TRADER_MIN_CONFIDENCE, 60, { min: 50, max: 90 }),
    // After this many consecutive reviews without a bought position the brief asks for the best
    // moderate-conviction pick (an experiment, marked as such). 0 = never.
    forceAfterScans: readNumber(env.AI_TRADER_FORCE_AFTER_SCANS, 3, { min: 0, max: 20 }),
    // The push is paused while this percentage of the liquid markets is down over 24 h (0 = gate off).
    pushPauseDownPercent: readNumber(env.AI_TRADER_PUSH_PAUSE_DOWN_PERCENT, 55, { min: 0, max: 100 }),
    // The push waits while this many open AI positions are not yet 1% above their entry (0 = off).
    pushMaxUnproven: readNumber(env.AI_TRADER_PUSH_MAX_UNPROVEN, 3, { min: 0, max: 20 }),
    // Store news headlines with each review (measurement only; AI_TRADER_NEWS_LOG=false switches it off).
    newsLog: String(env.AI_TRADER_NEWS_LOG ?? "true").toLowerCase() !== "false",
    // Which reviews show the headlines to the model: alternate (a random half, default), always, never (log only).
    newsShow: ["alternate", "always", "never"].includes(String(env.AI_TRADER_NEWS_SHOW ?? "alternate").toLowerCase()) ? String(env.AI_TRADER_NEWS_SHOW ?? "alternate").toLowerCase() : "alternate",
    // No new AI positions while this percentage of the liquid markets is down over 4 h and the 6 h median is
    // negative (0 = block off). Open positions are never touched.
    weakBlockDownPercent: readNumber(env.AI_TRADER_WEAK_BLOCK_DOWN_PERCENT, 70, { min: 0, max: 100 }),
    // Hours the market must stay clear of the weak signals before entries open again (0 = at once; 3 h cost money in the test).
    weakBlockResumeHours: readNumber(env.AI_TRADER_WEAK_BLOCK_RESUME_HOURS, 0, { min: 0, max: 24 })
  };
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/i.test(model) || Object.values(numbers).some((value) => value === null)) {
    return disabled("An AI_TRADER_* setting is invalid");
  }
  return Object.freeze({
    enabled: true,
    reason: null,
    provider,
    model,
    apiKey: provider === "anthropic" ? apiKey : "",
    ...numbers,
    timeoutMs: numbers.timeoutMs * 1000,
    cliCommand: (env.AI_TRADER_CLI_COMMAND ?? "claude").trim() || "claude"
  });
}

export function describeAiTraderConfig(config) {
  return Object.freeze({
    enabled: config.enabled,
    reason: config.reason,
    provider: config.provider,
    model: config.model ?? null,
    maxCallsPerDay: config.maxCallsPerDay ?? null,
    maxTokensPerDay: config.maxTokensPerDay ?? null,
    maxCostUsdPerDay: config.maxCostUsdPerDay ?? null,
    scanIntervalMinutes: config.scanIntervalMinutes ?? null,
    reviewIntervalMinutes: config.reviewIntervalMinutes ?? null,
    planStopPercent: config.planStopPercent ?? null,
    planNotifyPercent: config.planNotifyPercent ?? null,
    minConfidence: config.minConfidence ?? null,
    forceAfterScans: config.forceAfterScans ?? null,
    pushPauseDownPercent: config.pushPauseDownPercent ?? null,
    pushMaxUnproven: config.pushMaxUnproven ?? null,
    weakBlockDownPercent: config.weakBlockDownPercent ?? null,
    weakBlockResumeHours: config.weakBlockResumeHours ?? null
  });
}

const startOfUtcDay = (now) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

// Minutes between two requests: the configured interval, or sooner when the model asked for it
// in its last answer (never below 15 minutes, never above the configured interval).
export function nextCheckMinutes(lastRun, baseMinutes) {
  const asked = Number.isFinite(lastRun?.next_review_minutes) && lastRun.status === "COMPLETED"
    ? Math.max(lastRun.next_review_minutes, 15) : baseMinutes;
  return Math.min(baseMinutes, asked);
}

// True when a subscription window that has not reset yet is at least stopPercent full.
export function planIsNearLimit(planUsage, now, stopPercent) {
  return ["fiveHour", "sevenDay"].some((key) => {
    const window = planUsage?.[key];
    return window && window.utilization * 100 >= stopPercent
      && (window.resetsAtMs === null || window.resetsAtMs > now.getTime());
  });
}

// Decides whether a model call is due. Pure; every skip has a code so it can be shown and logged.
export function decideAiTraderRun({ config, now, lastRun, usage, switchEnabled, agentStatus, emergencyStatus,
  openAiPositions, slotsFree, btcMove1hPercent, planUsage = null }) {
  if (!config.enabled) {
    return { run: false, reason: "DISABLED_BY_CONFIG" };
  }
  if (!switchEnabled) {
    return { run: false, reason: "SWITCHED_OFF" };
  }
  if (agentStatus === "STOPPED") {
    return { run: false, reason: "AGENT_STOPPED" };
  }
  const entriesAllowed = emergencyStatus === "NORMAL" && agentStatus !== "ERROR" && slotsFree > 0;
  if (!entriesAllowed && openAiPositions === 0) {
    return { run: false, reason: emergencyStatus === "NORMAL" ? "NOTHING_TO_DO" : "TRADING_NOT_NORMAL" };
  }
  if (usage.calls >= config.maxCallsPerDay) {
    return { run: false, reason: "DAILY_CALL_LIMIT" };
  }
  if (usage.inputTokens + usage.outputTokens >= config.maxTokensPerDay) {
    return { run: false, reason: "DAILY_TOKEN_LIMIT" };
  }
  if (config.maxCostUsdPerDay > 0 && usage.costUsd >= config.maxCostUsdPerDay) {
    return { run: false, reason: "DAILY_COST_LIMIT" };
  }
  if (config.planStopPercent > 0 && planIsNearLimit(planUsage, now, config.planStopPercent)) {
    return { run: false, reason: "PLAN_LIMIT_NEAR" };
  }
  if (!lastRun) {
    return { run: true, trigger: "FIRST", entriesAllowed };
  }
  const sinceMin = (now.getTime() - new Date(lastRun.started_at).getTime()) / MINUTE_MS;
  if (lastRun.status === "FAILED" && sinceMin < 30) {
    return { run: false, reason: "FAILURE_BACKOFF" };
  }
  if (sinceMin < 15) {
    return { run: false, reason: "TOO_SOON" };
  }
  // A strong Bitcoin move triggers an early look for new entries. A Bitcoin DROP also triggers one while
  // positions are held, even with no free slot, so the model can call an exit before the next scheduled review.
  const btcMoved = Number.isFinite(btcMove1hPercent) && sinceMin >= 20;
  if (btcMoved && ((entriesAllowed && Math.abs(btcMove1hPercent) >= 1.5)
    || (openAiPositions > 0 && btcMove1hPercent <= -1.5))) {
    return { run: true, trigger: "VOLATILITY", entriesAllowed };
  }
  const base = openAiPositions > 0 ? config.reviewIntervalMinutes : config.scanIntervalMinutes;
  // The operator's interval is the maximum: the model may ask to look sooner, never later.
  const wanted = nextCheckMinutes(lastRun, base);
  if (sinceMin >= wanted) {
    return { run: true, trigger: openAiPositions > 0 ? "REVIEW" : "SCAN", entriesAllowed };
  }
  return { run: false, reason: "NOT_DUE" };
}

// The news block of a review as the dashboard shows it (also rebuilt from a stored review after a restart).
export function summarizeNews(news, at) {
  const feeds = Array.isArray(news?.feeds) ? news.feeds : [];
  const matched = Array.isArray(news?.matched) ? news.matched : [];
  return {
    at, fetchedAt: news?.fetchedAt ?? null, arm: typeof news?.arm === "string" ? news.arm : null, shown: Number(news?.shown) || 0,
    feedsOk: feeds.filter((f) => f?.ok).length, feedsTotal: feeds.length, matched: matched.length,
    headlines: matched.slice(0, 12).map(({ symbol, title, source, ageMin }) => ({ symbol, title: String(title).slice(0, 140), source, ageMin }))
  };
}

export function createAiTraderService({
  config, market, paper, logger = console, now = () => new Date(), providerFactory = null, notifyPlanUsage = null,
  // Euro the portfolio can still invest (starting capital minus invested, profit excluded). Without
  // it the old fixed AI budget is used.
  readUsableCapital = null,
  readStartingCapital = null,
  // () => Date|null: in LIVE mode the status shows only reviews from the live start on.
  readLiveSince = null,
  // Optional { collect(symbols) }: headlines stored with each review for a later measurement. Never shown to the model.
  newsCollector = null,
  // () => boolean: true = this review shows the news to the model (random half by default).
  pickNewsArm = () => randomInt(2) === 0
}) {
  if (!market || !paper) {
    throw new TypeError("Market and paper data sources are required.");
  }
  const provider = !config.enabled ? null
    : providerFactory ? providerFactory(config)
      : config.provider === "anthropic"
        ? createAnthropicProvider({ apiKey: config.apiKey, model: config.model, timeoutMs: config.timeoutMs })
        : createClaudeCliProvider({ command: config.cliCommand, model: config.model, timeoutMs: config.timeoutMs });
  const prices = { inputPerMtok: config.priceInputPerMtok, outputPerMtok: config.priceOutputPerMtok };
  const pushGate = createPushGateState();
  const shareState = createCapitalShareState();
  const weakMarketGate = createWeakMarketGateState();
  const state = { news: null, phaseCache: null, share: null, gate: null, weakBlock: null, thinking: false, lastSkipReason: null, lastCheckAt: null, planUsage: null, planObservedAt: null };
  let inFlight = false;
  // One push per window and reset period (kept in memory: a restart may repeat one).
  const notifiedWindows = new Set();
  async function maybeNotifyPlanUsage(planUsage) {
    if (typeof notifyPlanUsage !== "function" || !(config.planNotifyPercent > 0)) {
      return;
    }
    for (const field of ["fiveHour", "sevenDay"]) {
      const window = planUsage?.[field];
      const key = `${field}:${window?.resetsAtMs ?? "none"}`;
      if (!window || window.utilization * 100 < config.planNotifyPercent || notifiedWindows.has(key)
        || (window.resetsAtMs !== null && window.resetsAtMs <= now().getTime())) {
        continue;
      }
      notifiedWindows.add(key);
      try {
        await notifyPlanUsage({
          window: field,
          percent: window.utilization * 100,
          resetsAt: window.resetsAtMs === null ? null : new Date(window.resetsAtMs).toISOString()
        });
      } catch (error) {
        log("warn", "ai_trader_plan_notification_failed", { code: typeof error?.code === "string" ? error.code : "UNKNOWN" });
      }
    }
  }
  const log = (level, event, extra = {}) => logger?.[level]?.(JSON.stringify({
    event, component: "ai-trader", ...extra
  }));

  // The market phase in force (newest completed review that stated one), cached for a minute. A failed read
  // keeps the last known value; with nothing known the phase is unknown and restricts nothing.
  async function loadPhase(nowMs) {
    const cached = state.phaseCache;
    if (cached && nowMs - cached.readAtMs < 60_000) {
      return cached.resolved;
    }
    try {
      const rows = typeof paper.readAiTraderPhases === "function" ? await paper.readAiTraderPhases({ limit: 60 }) : [];
      state.phaseCache = { readAtMs: nowMs, resolved: resolveMarketPhase(rows, nowMs) };
    } catch {
      state.phaseCache = cached ? { ...cached, readAtMs: nowMs } : { readAtMs: nowMs, resolved: resolveMarketPhase([], nowMs) };
    }
    return state.phaseCache.resolved;
  }

  async function gather(entriesAllowedHint) {
    const [quotes, hourly, daily, positions, signals, cooldowns] = await Promise.all([
      market.readQuotes(), market.readCandles("1h", 50), market.readCandles("1d", 14),
      market.readOpenPositions(),
      paper.readAiTraderSignals({ since: new Date(now().getTime() - AI_TRADER_SIGNAL_LOOKBACK_MS) }),
      // A failed read must not stop a review: the Risk Manager still enforces the cooldown.
      Promise.resolve().then(() => market.readCooldowns?.(now()))
        .then((list) => (Array.isArray(list) ? list : [])).catch(() => [])
    ]);
    const current = now();
    const fresh = quotes.filter((quote) =>
      current.getTime() - new Date(quote.capturedAt).getTime() <= 15 * MINUTE_MS);
    const features = fresh.map((quote) => computeFeatures(
      quote.symbol, quote, hourly.get(quote.symbol) ?? [], daily.get(quote.symbol) ?? []));
    const plans = resolveAiTraderSignals(signals, positions, current).plans;
    const heldAi = new Set(positions.filter((p) => p.strategy_version === AI_TRADER_STRATEGY_VERSION)
      .map(({ symbol }) => symbol));
    const candidates = selectCandidates(features, { heldSymbols: heldAi, now: current });
    return { features, candidates, positions, plans, heldAi, current, entriesAllowedHint, cooldowns, hourly };
  }

  async function tick({ force = false } = {}) {
    if (!config.enabled || inFlight) {
      return { ran: false, reason: inFlight ? "IN_FLIGHT" : "DISABLED_BY_CONFIG" };
    }
    inFlight = true;
    try {
      const current = now();
      state.lastCheckAt = current.toISOString();
      const [switches, status, emergency, runs, usage, positions] = await Promise.all([
        paper.readStrategySwitches(), paper.readAgentStatus(), paper.readEmergencyStatus(),
        paper.readAiTraderRuns({ limit: 1 }), paper.readAiTraderUsage({ since: startOfUtcDay(current) }),
        market.readOpenPositions()
      ]);
      // Limits saved from the dashboard override the .env defaults; an unreadable row keeps them.
      const settingsRow = await paper.readAiTraderSettings?.().catch(() => null) ?? null;
      const effective = { ...config, ...resolveAiTraderSettings(config, settingsRow) };
      const switchEnabled = buildStrategySwitchView(switches).find(({ key }) => key === "ai-trader")?.enabled !== false;
      const aiPositions = positions.filter((p) => p.strategy_version === AI_TRADER_STRATEGY_VERSION);
      const slotsFree = AI_TRADER_RULES.maxOpenPositions - aiPositions.length;
      // The cheap pre-check (no model call, no tokens) runs before any market data is read.
      let btcMove = null;
      if (!force && switchEnabled) {
        const hourlyBtc = (await market.readCandles("1h", 2)).get("BTC-EUR");
        const quote = (await market.readQuotes()).find(({ symbol }) => symbol === "BTC-EUR");
        if (hourlyBtc?.length && quote) {
          btcMove = (quote.price / hourlyBtc.at(-1).close - 1) * 100;
        }
      }
      const decision = force && switchEnabled
        ? { run: true, trigger: "MANUAL", entriesAllowed: emergency === "NORMAL" && slotsFree > 0 }
        : decideAiTraderRun({
          config: effective, now: current, lastRun: runs[0] ?? null, usage, switchEnabled,
          agentStatus: status?.status, emergencyStatus: emergency,
          openAiPositions: aiPositions.length, slotsFree, btcMove1hPercent: btcMove, planUsage: state.planUsage
        });
      if (!decision.run) {
        state.lastSkipReason = decision.reason;
        return { ran: false, reason: decision.reason };
      }
      state.lastSkipReason = null;
      return await runOnce(decision);
    } catch (error) {
      log("error", "ai_trader_tick_failed", { code: typeof error?.code === "string" ? error.code : "UNKNOWN" });
      return { ran: false, reason: "TICK_FAILED" };
    } finally {
      inFlight = false;
      state.thinking = false;
    }
  }

  async function runOnce({ trigger, entriesAllowed }) {
    const startedAt = now();
    const data = await gather(entriesAllowed);
    const aiPositions = data.positions.filter((p) => p.strategy_version === AI_TRADER_STRATEGY_VERSION);
    const slotsFree = AI_TRADER_RULES.maxOpenPositions - aiPositions.length;
    const investedEur = aiPositions.reduce((sum, p) => sum + p.amount * p.entry_price, 0);
    const breadth = marketBreadth(data.features);
    // The AI may hold only its market-dependent share of the capital, so the other strategies keep room.
    const share = evaluateCapitalShare(shareState, {
      downPercent: breadth?.h24?.downPercent, pausePercent: config.pushPauseDownPercent ?? 0, nowMs: data.current.getTime() });
    state.share = { ...share, evaluatedAt: data.current.toISOString() };
    let budgetRemainingEur = readUsableCapital
      ? Math.max(0, await readUsableCapital().catch(() => 0))
      : Math.max(0, AI_TRADER_RULES.reserveEur - investedEur);
    if (readStartingCapital) {
      const starting = await readStartingCapital().catch(() => null);
      if (Number.isFinite(starting)) {
        state.share.roomEur = Math.round(aiShareRoomEur({ share: share.share, startingBalance: starting, aiInvestedEur: investedEur }));
        budgetRemainingEur = Math.min(budgetRemainingEur, state.share.roomEur);
      }
    }
    // Weak market: no new positions at all (open ones are untouched). Fast in, slow out; unknown data blocks too.
    const weakBlock = evaluateWeakMarketGate(weakMarketGate, { breadth, downPercent: config.weakBlockDownPercent ?? 0, resumeHours: config.weakBlockResumeHours ?? 0, nowMs: data.current.getTime() });
    state.weakBlock = { evaluatedAt: data.current.toISOString(), blocked: weakBlock.blocked, reason: weakBlock.reason ?? null,
      limit: config.weakBlockDownPercent ?? 0, down4hPercent: breadth?.h4?.downPercent ?? null, median6hPercent: breadth?.h6?.median ?? null };
    const allowEntries = entriesAllowed && !weakBlock.blocked && slotsFree > 0 && budgetRemainingEur > 20;
    const btc = data.features.find(({ symbol }) => symbol === "BTC-EUR") ?? null;
    const minConfidence = config.minConfidence ?? 60;
    const recent = (await paper.readAiTraderRuns({ limit: 8 }).catch(() => [])) ?? [];
    const completed = recent.filter(({ status }) => status === "COMPLETED");
    if (!state.pushGateRestored) {
      // First review after a start: rebuild the pause from the stored reviews instead of starting open.
      state.pushGateRestored = true;
      try {
        const restored = restorePushGateState(typeof paper.readAiTraderPhases === "function" ? await paper.readAiTraderPhases({ limit: 60 }) : [], { pausePercent: config.pushPauseDownPercent ?? 0 });
        if (restored) {
          pushGate.paused = restored.paused;
          pushGate.belowSinceMs = restored.belowSinceMs;
          log("info", "ai_trader_push_gate_restored", { paused: restored.paused, belowSince: restored.belowSinceMs === null ? null : new Date(restored.belowSinceMs).toISOString() });
        }
      } catch {
        log("warn", "ai_trader_push_gate_restore_failed");
      }
    }
    const gate = evaluatePushGate(pushGate, { breadth, pausePercent: config.pushPauseDownPercent ?? 0, nowMs: data.current.getTime() });
    // Kept for the dashboard badges: the market situation and whether the push is paused, as of this review.
    state.gate = { evaluatedAt: data.current.toISOString(), paused: gate.paused, reason: gate.reason ?? null,
      downPercent: breadth?.h24?.downPercent ?? null, markets: breadth?.h24?.count ?? null, limit: config.pushPauseDownPercent ?? 0,
      // Earliest moment the pause can end: 3 h after the first review below the limit. Null while that clock has not started.
      belowSince: gate.paused && pushGate.belowSinceMs !== null ? new Date(pushGate.belowSinceMs).toISOString() : null,
      resumeAt: gate.paused && pushGate.belowSinceMs !== null ? new Date(pushGate.belowSinceMs + PUSH_GATE_RESUME_HOURS * 3_600_000).toISOString() : null };
    const wantedDrive = allowEntries && config.forceAfterScans > 0 && completed.length >= config.forceAfterScans
      && completed.slice(0, config.forceAfterScans).every((run) => !(Array.isArray(run.actions) ? run.actions : [])
        .some((action) => action?.type === "BUY" && action?.status === "ACCEPTED"))
      ? { scans: config.forceAfterScans, minConfidence } : null;
    // The previous review's market phase: in LATE and RISK_OFF the push is off as well. The model is still asked and may
    // propose a buy by itself.
    const phaseBefore = await loadPhase(data.current.getTime());
    const phasePushOff = phaseBefore.fresh === true && pushOffForPhase(phaseBefore.phase);
    // A weak market takes the push away; the model is still asked and may propose a buy by itself.
    const proof = evaluatePushProof(aiPositions, { maxUnproven: config.pushMaxUnproven ?? 0, prices: new Map(data.features.map((f) => [f.symbol, f.price])) });
    state.gate = { ...state.gate, held: proof.held, heldReason: proof.reason, unproven: proof.unproven, maxUnproven: proof.limit };
    const tradeDrive = gate.paused || phasePushOff || proof.held ? null : wantedDrive;
    const previous = completed[0] ?? null;
    const previousRun = previous ? {
      at: new Date(previous.started_at),
      marketView: previous.market_view ?? null,
      watchlist: (Array.isArray(previous.actions) ? previous.actions : []).filter((a) => a?.type === "WATCH").slice(0, 3),
      analysis: (Array.isArray(previous.actions) ? previous.actions : []).find((a) => a?.type === "ANALYSIS")?.detail ?? null
    } : null;
    // The model has no memory of its own: give it the peak, the market move and its last verdicts per position.
    const verdictsBySymbol = new Map();
    for (const completedRun of completed) {
      for (const item of Array.isArray(completedRun.actions) ? completedRun.actions : []) {
        if (["SHADOW", "OBSERVE"].includes(item?.type) && typeof item.symbol === "string" && ["HOLD", "EXIT"].includes(item.status)) {
          const list = verdictsBySymbol.get(item.symbol) ?? [];
          if (list.length < 2) {
            list.push({ verdict: item.status, at: new Date(completedRun.started_at) });
          }
          verdictsBySymbol.set(item.symbol, list);
        }
      }
    }
    let positionFacts = new Map();
    try {
      positionFacts = new Map(data.positions.map((position) => [position.symbol, computePositionFacts({
        position, hourly: data.hourly, features: data.features, now: data.current,
        verdicts: verdictsBySymbol.get(position.symbol) ?? []
      })]));
    } catch {
      positionFacts = new Map(); // facts are only extra information: a review never fails because of them
    }
    // Extra information for the turn-risk rating only; a failed read just leaves the line out.
    let pulse = null;
    try {
      pulse = computeMarketPulse({ five: await market.readCandles("5m", 16), features: data.features, now: data.current });
    } catch {
      log("warn", "ai_trader_pulse_unavailable");
    }
    // Headlines of the last hours for the watched coins. They are always stored with the run; half of the reviews (chosen at random,
    // AI_TRADER_NEWS_SHOW) also show them to the model, so the result with news can be compared with the result without it.
    const news = newsCollector ? await newsCollector.collect(data.features.map((f) => f.symbol)) : null;
    const newsArm = !news ? "OFF" : config.newsShow === "always" ? "NEWS" : config.newsShow === "never" ? "LOG" : pickNewsArm() ? "NEWS" : "CONTROL";
    const newsBrief = newsArm === "NEWS" ? describeNews(news.matched, data.candidates, data.positions) : null;
    if (news) {
      news.arm = newsArm;
      news.shown = newsBrief ? newsBrief.shown : 0;
    }
    state.news = news ? summarizeNews(news, startedAt.toISOString()) : state.news ?? null;
    const brief = buildBrief({
      newsLines: newsBrief ? newsBrief.lines : null,
      pulse,
      now: data.current, btc, candidates: data.candidates, positions: data.positions,
      plans: data.plans, entriesAllowed: allowEntries, slotsFree, budgetRemainingEur, previousRun, tradeDrive,
      breadth, cooldowns: data.cooldowns, positionFacts, entriesBlockedReason: weakBlock.blocked ? weakBlock.reason : null,
      phaseNote: phasePushOff ? `Your previous market_phase was ${phaseBefore.phase}: the experiment push is off. Open a new position only on your own strong, specific reason, and say what makes this one different from the market you described.` : null,
      situation: {
        label: describeMarketSituation(breadth?.h24?.downPercent, config.pushPauseDownPercent ?? 0),
        downPercent: breadth?.h24?.downPercent ?? null,
        weakFrom: (config.pushPauseDownPercent ?? 0) > 0 ? config.pushPauseDownPercent : 55
      }
    });
    const prices_ = new Map(data.features.map((f) => [f.symbol, f.price]));
    const entryPrices = new Map(aiPositions.map((p) => [p.symbol, p.entry_price]));
    // Positions of the other strategies: judged by the model for learning only, never traded.
    const observed = new Map(data.positions.filter((p) => p.strategy_version !== AI_TRADER_STRATEGY_VERSION)
      .map((p) => [p.symbol, { entryPrice: Number(p.entry_price), strategyVersion: p.strategy_version }]));
    const run = {
      startedAt, finishedAt: startedAt, provider: provider.name, model: provider.model,
      status: "FAILED", trigger, inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0,
      candidates: data.candidates.length, marketView: null, actions: [], errorCode: null, nextReviewMinutes: null,
      reviewContext: null
    };
    try {
      // What the model sees, stored with the run. Extra information only: a failure here never stops a review.
      run.reviewContext = {
        promptVersion: AI_TRADER_PROMPT_VERSION,
        marketSituation: { label: describeMarketSituation(breadth?.h24?.downPercent, config.pushPauseDownPercent ?? 0),
          downPercent: breadth?.h24?.downPercent ?? null, markets: breadth?.h24?.count ?? null,
          down4hPercent: breadth?.h4?.downPercent ?? null, median6hPercent: breadth?.h6?.median ?? null },
        weakBlock: { blocked: weakBlock.blocked === true, limit: config.weakBlockDownPercent ?? 0 },
        push: { wanted: wantedDrive !== null, paused: gate.paused === true, phaseOff: phasePushOff === true, held: proof.held, unproven: proof.unproven, active: tradeDrive !== null },
        marketPhase: null,
        pulse,
        turnRisk: null,
        entriesAllowed: allowEntries === true, slotsFree, budgetRemainingEur: Math.round(budgetRemainingEur),
        observedPositions: observed.size,
        shortlist: describeShortlistForLog(data.candidates),
        news
      };
    } catch {
      run.reviewContext = null;
    }
    let signals = [];
    state.thinking = true;
    const began = Date.now();
    try {
      const reply = await provider.complete({ system: buildSystemPrompt({ minConfidence }), user: brief });
      run.inputTokens = reply.inputTokens;
      run.outputTokens = reply.outputTokens;
      run.costUsd = computeCostUsd(reply, prices);
      if (reply.planUsage) {
        state.planUsage = reply.planUsage;
        state.planObservedAt = now().toISOString();
        await maybeNotifyPlanUsage(reply.planUsage);
      }
      const checked = validateModelOutput(reply.text, {
        prices: prices_, occupied: new Set(data.positions.map(({ symbol }) => symbol)),
        plans: data.plans, entryPrices, observed, entriesAllowed: allowEntries, slotsFree, now: data.current,
        validForMs: SIGNAL_VALID_MS, minConfidence, experiment: tradeDrive !== null, newsShown: newsArm === "NEWS" && (news?.shown ?? 0) > 0,
        cooldownSymbols: new Set(data.cooldowns.map(({ symbol }) => symbol))
      });
      run.actions = checked.actions;
      if (weakBlock.blocked) {
        // Logged so the block can be judged later: this review could not open a position.
        run.actions.push({ type: "BLOCK", symbol: null, status: "INFO", detail: `Entries blocked: ${weakBlock.reason}`.slice(0, 200) });
      }
      if (wantedDrive && gate.paused) {
        // Logged so a pause can be judged later: the push was due but the market was too weak.
        run.actions.push({ type: "PUSH", symbol: null, status: "INFO", detail: `Push paused: ${gate.reason}`.slice(0, 200) });
      }
      run.marketView = checked.marketView || null;
      // Measurement only: the rating is stored with the run and with each position verdict (with that verdict's
      // price), so a closed trade can show what the price was when the model first warned.
      if (checked.ok && checked.turnRisk !== null) {
        for (const action of run.actions) {
          if (action.type === "SHADOW" || action.type === "OBSERVE") {
            action.turnRisk = checked.turnRisk;
            if (checked.turnRisk >= TURN_WARNING_RISK && checked.turnNote) {
              action.turnNote = checked.turnNote;
            }
          }
        }
        run.actions.push({ type: "TURN", symbol: null, status: "INFO", risk: checked.turnRisk, detail: checked.turnNote });
        if (run.reviewContext) {
          run.reviewContext.turnRisk = checked.turnRisk;
        }
      }
      if (run.reviewContext && checked.marketPhase) {
        run.reviewContext.marketPhase = checked.marketPhase;
      }
      if (wantedDrive && phasePushOff && !gate.paused) {
        run.actions.push({ type: "PUSH", symbol: null, status: "INFO", detail: `Push off: market phase ${phaseBefore.phase} at the previous review`.slice(0, 200) });
      }
      if (wantedDrive && proof.held && !gate.paused && !phasePushOff) {
        // Logged so the rule can be judged later: the push was due but earlier buys had not proven themselves.
        run.actions.push({ type: "PUSH", symbol: null, status: "INFO", detail: `Push waiting: ${proof.reason}`.slice(0, 200) });
      }
      run.nextReviewMinutes = checked.nextReviewMinutes;
      if (checked.ok) {
        run.status = "COMPLETED";
        signals = checked.signals;
      } else {
        run.errorCode = checked.errorCode;
      }
    } catch (error) {
      run.errorCode = typeof error?.code === "string" ? error.code.slice(0, 64) : "AI_TRADER_PROVIDER_FAILED";
    }
    run.latencyMs = Date.now() - began;
    run.finishedAt = now();
    await paper.recordAiTraderRun(run, signals);
    state.phaseCache = null;
    log(run.status === "COMPLETED" ? "info" : "warn", "ai_trader_run", {
      status: run.status, trigger, provider: run.provider, model: run.model,
      inputTokens: run.inputTokens, outputTokens: run.outputTokens, costUsd: run.costUsd,
      signals: signals.length, errorCode: run.errorCode
    });
    return { ran: true, status: run.status, signals: signals.length };
  }

  // A window whose reset time has passed is shown as 0%: the real figure is unknown until the next request.
  const planWindow = (window, current) => {
    if (!window) {
      return null;
    }
    const expired = window.resetsAtMs !== null && window.resetsAtMs <= current.getTime();
    return {
      percent: expired ? 0 : Math.round(window.utilization * 100),
      resetsAt: window.resetsAtMs === null ? null : new Date(window.resetsAtMs).toISOString(),
      stale: expired
    };
  };

  // Compact status for the dashboard and the Agent Brain. No secrets, no prompt text.
  async function readStatus() {
    const current = now();
    const liveSince = await Promise.resolve(readLiveSince?.()).catch(() => null);
    // After a restart the news of the last review is read back from the database instead of showing WAITING.
    let newsExperiment = null;
    if (newsCollector && typeof paper.readAiTraderNewsOutcomes === "function") {
      newsExperiment = await paper.readAiTraderNewsOutcomes({ since: NEWS_EXPERIMENT_START }).then((rows) => summarizeNewsExperiment(rows)).catch(() => null);
    }
    let storedNews = null;
    if (newsCollector && !state.news && typeof paper.readAiTraderLatestNews === "function") {
      const row = await paper.readAiTraderLatestNews().catch(() => null);
      storedNews = row?.news ? summarizeNews(row.news, new Date(row.started_at).toISOString()) : null;
    }
    const [allRuns, usage, settingsRow, daily] = await Promise.all([
      paper.readAiTraderRuns({ limit: 8 }),
      paper.readAiTraderUsage({ since: startOfUtcDay(current) }),
      paper.readAiTraderSettings?.().catch(() => null) ?? null,
      paper.readAiTraderDailyUsage?.({ since: new Date(startOfUtcDay(current).getTime() - 6 * 86_400_000) })
        .catch(() => []) ?? []
    ]);
    const runs = liveSince instanceof Date
      ? allRuns.filter((run) => new Date(run.started_at).getTime() >= liveSince.getTime()) : allRuns;
    const settings = resolveAiTraderSettings(config, settingsRow);
    const lastStart = runs[0] ? new Date(runs[0].started_at).getTime() : null;
    // The review interval applies while an AI position is open, the scan interval otherwise.
    const openAiPositions = await Promise.resolve(market.readOpenPositions?.())
      .then((items) => (Array.isArray(items) ? items.filter((p) => p.strategy_version === AI_TRADER_STRATEGY_VERSION) : []))
      .catch(() => []);
    const openAi = openAiPositions.length;
    // Display only: the plan the engine itself uses for each open AI position (stop, target, time limit),
    // rebuilt with the same function. Nothing here is written or fed back to the engine.
    let positionPlans = [];
    if (openAi > 0) {
      try {
        const planSignals = await paper.readAiTraderSignals({ since: new Date(current.getTime() - AI_TRADER_SIGNAL_LOOKBACK_MS) });
        const plans = resolveAiTraderSignals(planSignals, openAiPositions, current).plans;
        positionPlans = openAiPositions.map((position) => {
          const plan = plans.get(position.symbol);
          const openedMs = Date.parse(position.created_at);
          if (!plan || !Number.isFinite(plan.stopPrice) || !Number.isFinite(plan.targetPrice)) {
            return null;
          }
          return {
            symbol: String(position.symbol).slice(0, 20),
            stopPrice: plan.stopPrice,
            targetPrice: plan.targetPrice,
            holdHours: Number.isFinite(plan.holdHours) ? plan.holdHours : null,
            expiresAt: Number.isFinite(openedMs) && Number.isFinite(plan.holdHours)
              ? new Date(openedMs + plan.holdHours * 3_600_000).toISOString() : null,
            exitRequested: Boolean(plan.exitRequested)
          };
        }).filter(Boolean);
      } catch {
        positionPlans = [];
      }
    }
    const intervalMinutes = nextCheckMinutes(runs[0], openAi > 0 ? settings.reviewIntervalMinutes : settings.scanIntervalMinutes);
    // An estimate: the real decision also depends on Bitcoin's move and the limits.
    const nextDueAt = lastStart === null ? null
      : new Date(Math.max(current.getTime(), lastStart + intervalMinutes * MINUTE_MS)).toISOString();
    const compact = (run) => ({
      startedAt: new Date(run.started_at).toISOString(),
      status: run.status,
      trigger: run.trigger,
      model: run.model,
      inputTokens: Number(run.input_tokens) || 0,
      outputTokens: Number(run.output_tokens) || 0,
      costUsd: Number(run.cost_usd) || 0,
      latencyMs: Number(run.latency_ms) || 0,
      marketView: run.market_view ?? null,
      errorCode: run.error_code ?? null,
      // Shadow verdicts have their own place on the trade pages; the activity panel keeps its actions.
      actions: (Array.isArray(run.actions) ? run.actions : []).filter((action) => !["SHADOW", "OBSERVE", "TURN"].includes(action?.type)).slice(0, 14).map((action) => ({
        type: String(action.type ?? "?").slice(0, 10),
        symbol: typeof action.symbol === "string" ? action.symbol.slice(0, 20) : null,
        status: action.status === "ACCEPTED" ? "ACCEPTED" : action.status === "WATCHING" ? "WATCHING"
          : action.status === "INFO" ? "INFO" : "REJECTED",
        detail: typeof action.detail === "string"
          ? action.detail.slice(0, action.status === "INFO" ? 700 : action.status === "WATCHING" ? 140 : 40) : null,
        progressPct: action.status === "WATCHING" && Number.isFinite(action.progressPct)
          ? Math.min(95, Math.max(0, Math.round(action.progressPct))) : null
      }))
    });
    const lastRun = runs[0] ? compact(runs[0]) : null;
    // Display only: the newest recorded HOLD/EXIT verdict per position out of the recent runs
    // (runs are newest first). Nothing here is read by the engine, the Risk Manager or the executor.
    const positionVerdicts = [];
    const verdictSeen = new Set();
    for (const run of runs) {
      if (run.status !== "COMPLETED") {
        continue;
      }
      for (const action of Array.isArray(run.actions) ? run.actions : []) {
        if (action?.type !== "SHADOW" || typeof action.symbol !== "string" || verdictSeen.has(action.symbol)
          || !["HOLD", "EXIT"].includes(action.status)) {
          continue;
        }
        verdictSeen.add(action.symbol);
        positionVerdicts.push({
          symbol: action.symbol.slice(0, 20),
          verdict: action.status,
          reason: typeof action.detail === "string" ? action.detail.slice(0, 160) : null,
          pnlPct: Number.isFinite(action.pnlPct) ? action.pnlPct : null,
          reviewedAt: new Date(run.started_at).toISOString()
        });
      }
    }
    const turnRun = runs.find((run) => run.status === "COMPLETED");
    const turnItem = (Array.isArray(turnRun?.actions) ? turnRun.actions : []).find((action) => action?.type === "TURN");
    return Object.freeze({
      // Measurement only (nothing acts on it): the newest review's rating of a sharp fall within 2 hours.
      turnRisk: turnItem && Number.isFinite(turnItem.risk) ? {
        risk: turnItem.risk, warning: turnItem.risk >= TURN_WARNING_RISK,
        note: typeof turnItem.detail === "string" ? turnItem.detail.slice(0, 160) : null,
        evaluatedAt: new Date(turnRun.started_at).toISOString()
      } : null,
      ...describeAiTraderConfig(config),
      maxCallsPerDay: settings.maxCallsPerDay,
      scanIntervalMinutes: settings.scanIntervalMinutes,
      reviewIntervalMinutes: settings.reviewIntervalMinutes,
      settings: { ...settings, bounds: AI_TRADER_SETTING_BOUNDS },
      daily: (daily ?? []).slice(0, 7),
      nextDueAt,
      thinking: state.thinking,
      lastSkipReason: state.lastSkipReason,
      // Measured by the CLI at the last request (claude-cli only); null until the first request
      // after a restart and always null for the API provider.
      planUsage: state.planUsage ? {
        fiveHour: planWindow(state.planUsage.fiveHour, current),
        sevenDay: planWindow(state.planUsage.sevenDay, current),
        observedAt: state.planObservedAt
      } : null,
      lastCheckAt: state.lastCheckAt,
      today: usage,
      lastRun,
      nextReviewMinutes: runs[0]?.next_review_minutes ?? null,
      recentRuns: runs.map(compact),
      positionVerdicts,
      positionPlans,
      capitalShare: state.share ? { situation: state.share.situation, share: state.share.share,
        roomEur: state.share.roomEur ?? null, evaluatedAt: state.share.evaluatedAt } : null,
      marketPhase: await loadPhase(current.getTime()).then((phase) => ({
        phase: phase.phase, fresh: phase.fresh, evaluatedAt: phase.evaluatedAt, reason: phase.reason, numbers: phase.numbers, changes: phase.changes,
        pushOff: phase.fresh === true && pushOffForPhase(phase.phase),
        restrictedStrategies: restrictedStrategyVersions(phase)
      })),
      weakBlock: state.weakBlock ? { ...state.weakBlock, reason: typeof state.weakBlock.reason === "string" ? state.weakBlock.reason.slice(0, 200) : null } : null,
      // Headline log (measurement only): null when switched off. Display only.
      newsLog: newsCollector ? { ...(state.news ?? storedNews ?? { waiting: true }), show: config.newsShow ?? "alternate", experiment: newsExperiment } : null,
      // Display only. Null until the first review after a restart.
      pushGate: state.gate ? {
        enabled: state.gate.limit > 0, paused: state.gate.paused, limit: state.gate.limit,
        downPercent: state.gate.downPercent, markets: state.gate.markets,
        held: state.gate.held === true, unproven: state.gate.unproven ?? null, maxUnproven: state.gate.maxUnproven ?? null,
        heldReason: state.gate.heldReason ?? null,
        belowSince: state.gate.belowSince ?? null, resumeAt: state.gate.resumeAt ?? null,
        situation: describeMarketSituation(state.gate.downPercent, state.gate.limit),
        reason: typeof state.gate.reason === "string" ? state.gate.reason.slice(0, 200) : null,
        evaluatedAt: state.gate.evaluatedAt
      } : null
    });
  }

  async function saveSettings(change, changedBy) {
    const row = await paper.readAiTraderSettings?.() ?? null;
    const current = resolveAiTraderSettings(config, row);
    const merged = {
      maxCallsPerDay: change.maxCallsPerDay ?? current.maxCallsPerDay,
      scanIntervalMinutes: change.scanIntervalMinutes ?? current.scanIntervalMinutes,
      reviewIntervalMinutes: change.reviewIntervalMinutes ?? current.reviewIntervalMinutes
    };
    await paper.setAiTraderSettings({ ...merged, changedBy });
    log("info", "ai_trader_settings_changed", merged);
    return readStatus();
  }

  return Object.freeze({
    tick,
    readStatus,
    saveSettings,
    isThinking: () => state.thinking,
    // Share (0-1) of the capital the AI may hold now; MIXED until the first review after a restart.
    capitalShare: () => state.share?.share ?? AI_CAPITAL_SHARES.MIXED,
    // The market phase in force (see ai-trader-market-phase.mjs); never throws.
    marketPhase: () => loadPhase(now().getTime()).catch(() => null),
    snapshot: () => Object.freeze({ ...state })
  });
}
