import assert from "node:assert/strict";
import test from "node:test";
import { AI_TRADER_PROMPT_VERSION, computeMarketPulse, parseTurnRisk } from "../src/services/ai-trader-brief.mjs";
import {
  AI_TRADER_STRATEGY_VERSION,
  analyzePaperStrategies
} from "../src/services/paper-strategy-engine.mjs";
import { CANDLE_INTERVAL_MS } from "../src/services/candle-intervals.mjs";
import {
  buildBrief,
  isLate,
  computeFeatures,
  computePositionFacts,
  extractJsonObject,
  marketBreadth,
  selectCandidates,
  validateModelOutput
} from "../src/services/ai-trader-brief.mjs";
import {
  computeCostUsd,
  createAnthropicProvider,
  createClaudeCliProvider
} from "../src/services/ai-trader-providers.mjs";
import {
  createAiTraderService,
  decideAiTraderRun,
  readAiTraderConfig
} from "../src/services/ai-trader-service.mjs";
import { assessPositionExit, getHardStopBasisPoints } from "../src/services/position-exit-policy.mjs";

const AI = AI_TRADER_STRATEGY_VERSION;
const NOW = new Date("2026-12-16T12:00:00.000Z");
const HOUR = CANDLE_INTERVAL_MS["1h"];
const DAY = CANDLE_INTERVAL_MS["1d"];

function candles(symbol) {
  const hourStart = Math.floor(NOW.getTime() / HOUR) * HOUR - HOUR;
  const dayStart = Math.floor(NOW.getTime() / DAY) * DAY - DAY;
  return [
    ...Array.from({ length: 60 }, (_, i) => ({
      symbol, interval: "1h", open: 100, high: 100.1, low: 99.9, close: 100, volume: 100,
      timestamp: new Date(hourStart - (59 - i) * HOUR)
    })),
    ...Array.from({ length: 60 }, (_, i) => ({
      symbol, interval: "1d", open: 100, high: 100.5, low: 99.5, close: 100, volume: 5000,
      timestamp: new Date(dayStart - (59 - i) * DAY)
    }))
  ];
}
const snapshot = (symbol, price, spread = 0.001) => ({
  symbol, price, volume: 100000, bid: price * (1 - spread / 2), ask: price * (1 + spread / 2),
  captured_at: new Date(NOW.getTime() - 30_000)
});
const signal = (overrides = {}) => ({
  id: 1, symbol: "AAA-EUR", kind: "ENTRY", reference_price: 100, target_pct: 8, stop_pct: 4,
  max_hold_hours: 48, confidence: 80, thesis: "test thesis",
  valid_until: new Date(NOW.getTime() + 30 * 60_000), created_at: new Date(NOW.getTime() - 5 * 60_000),
  ...overrides
});

function analyze({ signals = [], openPositions = [], price = 100, spread = 0.001, active = [AI] } = {}) {
  const symbols = ["AAA-EUR", "BBB-EUR"];
  return analyzePaperStrategies({
    markets: symbols.map((symbol) => ({ symbol, enabled: true, priority: 1 })),
    candlesBySymbol: new Map(symbols.map((s) => [s, candles(s)])),
    snapshotsBySymbol: new Map([["AAA-EUR", snapshot("AAA-EUR", price, spread)],
      ["BBB-EUR", snapshot("BBB-EUR", 100)]]),
    openPositions, aiTraderSignals: signals, activeStrategyVersions: active, now: NOW
  });
}
const aiDecisions = (result) => result.decisions.filter(({ strategy_version: v }) => v === AI);
const held = (overrides = {}) => ({
  symbol: "AAA-EUR", strategy_version: AI, entry_price: 100,
  created_at: new Date(NOW.getTime() - 2 * HOUR).toISOString(), ...overrides
});
const heldSignals = (extra = []) => [
  signal({ created_at: new Date(NOW.getTime() - 3 * HOUR), valid_until: new Date(NOW.getTime() - 2 * HOUR) }),
  ...extra
];

test("without signals the AI Trader records nothing and opens nothing", () => {
  const result = analyze();
  assert.deepEqual(result.strategyErrors, []);
  assert.deepEqual(aiDecisions(result), []);
});

test("an unexpired entry signal becomes one BUY, ranked by model confidence", () => {
  const result = analyze({ signals: [signal(), signal({ id: 2, symbol: "BBB-EUR", confidence: 90 })] });
  const buys = aiDecisions(result).filter(({ decision }) => decision === "BUY");
  assert.deepEqual(buys.map(({ symbol, indicators }) => [symbol, indicators.rank]),
    [["AAA-EUR", 2], ["BBB-EUR", 1]]);
  assert.equal(buys[0].indicators.targetPct, 8);
  assert.match(buys[0].reason, /AI_TRADER_TRIGGERED/);
});

test("confidence and reason explain the decision without changing it", () => {
  const buys = aiDecisions(analyze({ signals: [signal({ confidence: 64 }), signal({ id: 2, symbol: "BBB-EUR", confidence: 88 })] }))
    .filter(({ decision }) => decision === "BUY");
  const byMarket = Object.fromEntries(buys.map((d) => [d.symbol, d]));
  // The model's 64 is floored at the Risk Manager minimum of 70; 88 passes through; raw value is kept.
  assert.equal(byMarket["AAA-EUR"].confidence, 70);
  assert.equal(byMarket["AAA-EUR"].indicators.modelConfidence, 64);
  assert.equal(byMarket["BBB-EUR"].confidence, 88);
  assert.match(byMarket["BBB-EUR"].reason, /^AI_TRADER_TRIGGERED: Bought on AI plan #1: target \+8%, stop -\d+(\.\d+)?%, max hold \d+h; .*AI thesis: /);
  const sold = aiDecisions(analyze({ signals: heldSignals(), openPositions: [held()], price: 108.5 }))[0];
  assert.equal(sold.confidence, 100);
  assert.match(sold.reason, /^AI_TRADER_TARGET_REACHED: Bid .* reached target .*after 2h/);
});

test("an expired signal, a moved price and a wide spread do not buy", () => {
  assert.deepEqual(aiDecisions(analyze({ signals: [signal({ valid_until: new Date(NOW.getTime() - 1000) })] })), []);
  const moved = aiDecisions(analyze({ signals: [signal()], price: 103 }))[0];
  assert.equal(moved.decision, "HOLD");
  assert.match(moved.reason, /AI_TRADER_PRICE_MOVED/);
  const wide = aiDecisions(analyze({ signals: [signal()], spread: 0.01 }))[0];
  assert.equal(wide.decision, "HOLD");
  assert.match(wide.reason, /AI_TRADER_WIDE_SPREAD/);
});

test("a later EXIT signal cancels an unused entry signal", () => {
  const exit = signal({ id: 3, kind: "EXIT", created_at: new Date(NOW.getTime() - 60_000), valid_until: null });
  assert.deepEqual(aiDecisions(analyze({ signals: [signal(), exit] })), []);
});

test("a held position sells at the model target, at its stop and on the time stop", () => {
  const sell = (price, extra = {}, signals = heldSignals()) => aiDecisions(analyze({
    signals, openPositions: [held(extra)], price
  }))[0];
  assert.match(sell(108.5).reason, /AI_TRADER_TARGET_REACHED/);
  assert.equal(sell(108.5).decision, "SELL");
  assert.match(sell(95.5).reason, /AI_TRADER_STOP_REACHED/);
  assert.equal(sell(100).decision, "HOLD");
  assert.match(sell(100).reason, /AI_TRADER_POSITION_HELD/);
  const oldPlan = [signal({ created_at: new Date(NOW.getTime() - 50 * HOUR), valid_until: new Date(NOW.getTime() - 49 * HOUR) })];
  const old = sell(100, { created_at: new Date(NOW.getTime() - 49 * HOUR).toISOString() }, oldPlan);
  assert.match(old.reason, /AI_TRADER_TIME_STOP/);
  assert.equal(old.decision, "SELL");
});

test("model EXIT sells; ADJUST can only tighten the stop and may move the target", () => {
  const exit = signal({ id: 5, kind: "EXIT", created_at: new Date(NOW.getTime() - 60_000), valid_until: null });
  const exited = aiDecisions(analyze({ signals: heldSignals([exit]), openPositions: [held()] }))[0];
  assert.match(exited.reason, /AI_TRADER_MODEL_EXIT/);
  const adjust = (stopPct, targetPct = null) => signal({
    id: 6, kind: "ADJUST", stop_pct: stopPct, target_pct: targetPct, valid_until: null,
    created_at: new Date(NOW.getTime() - 60 * 60_000)
  });
  // Stop moved to -1%: a bid at 98.5 now stops out.
  const tightened = aiDecisions(analyze({
    signals: heldSignals([adjust(1)]), openPositions: [held()], price: 98.5
  }))[0];
  assert.match(tightened.reason, /AI_TRADER_STOP_REACHED/);
  // A looser stop (-9%) never replaces the original -4% stop.
  const loosened = aiDecisions(analyze({
    signals: heldSignals([adjust(9)]), openPositions: [held()], price: 95.5
  }))[0];
  assert.match(loosened.reason, /AI_TRADER_STOP_REACHED/);
  // A negative stop distance locks in profit above the entry price.
  const locked = aiDecisions(analyze({
    signals: heldSignals([adjust(-2)]), openPositions: [held()], price: 101.5
  }))[0];
  assert.match(locked.reason, /AI_TRADER_STOP_REACHED/);
  const retargeted = aiDecisions(analyze({
    signals: heldSignals([adjust(null, 3)]), openPositions: [held()], price: 103.5
  }))[0];
  assert.match(retargeted.reason, /AI_TRADER_TARGET_REACHED/);
});

test("a held position without a stored plan still gets default exits", () => {
  const decision = aiDecisions(analyze({ signals: [], openPositions: [held()], price: 94 }))[0];
  assert.equal(decision.decision, "SELL");
  assert.match(decision.reason, /AI_TRADER_STOP_REACHED/);
});

test("a switched-off AI Trader decides nothing for new markets but still manages a held position", () => {
  const off = analyze({ signals: [signal()], active: [] });
  assert.deepEqual(aiDecisions(off), []);
  const managed = analyze({ signals: heldSignals(), openPositions: [held()], active: [], price: 109 });
  assert.equal(aiDecisions(managed)[0].decision, "SELL");
});

test("the AI Trader has an 8% hard stop behind its own plan", () => {
  assert.equal(getHardStopBasisPoints(AI), 800);
  assert.equal(typeof assessPositionExit, "function");
});

// ---- brief and validation -------------------------------------------------------------------

function featureSet(symbol, price, overrides = {}) {
  const hourly = Array.from({ length: 50 }, () => ({ close: price, volume: 10 }));
  const daily = Array.from({ length: 14 }, () => ({ close: price, high: price * 1.01, low: price * 0.99, volume: 50_000 }));
  return { ...computeFeatures(symbol, { price, bid: price * 0.9995, ask: price * 1.0005 }, hourly, daily), ...overrides };
}

test("the shortlist drops stablecoins, illiquid and wide-spread markets and keeps held markets", () => {
  const list = [
    featureSet("AAA-EUR", 100), featureSet("USDC-EUR", 1), featureSet("THIN-EUR", 5, { turnoverEur: 1000 }),
    featureSet("WIDE-EUR", 5, { spreadPercent: 2 }), featureSet("HELD-EUR", 10, { turnoverEur: 10 })
  ];
  const picked = selectCandidates(list, { heldSymbols: new Set(["HELD-EUR"]), now: NOW }).map(({ symbol }) => symbol);
  assert.deepEqual(picked.sort(), ["AAA-EUR", "HELD-EUR"]);
});

test("the brief is compact text with the plan of every held AI position", () => {
  const text = buildBrief({
    now: NOW, btc: featureSet("BTC-EUR", 40000), candidates: [featureSet("AAA-EUR", 100)],
    positions: [{ symbol: "AAA-EUR", strategy_version: AI, entry_price: 100, current_price: 102, created_at: NOW.toISOString() },
      { symbol: "ZZZ-EUR", strategy_version: "3.4.0-deep-dip", entry_price: 1, current_price: 1, created_at: NOW.toISOString() }],
    plans: new Map([["AAA-EUR", { targetPrice: 108, stopPrice: 96, holdHours: 48 }]]),
    entriesAllowed: true, slotsFree: 2, budgetRemainingEur: 300
  });
  assert.match(text, /AAA-EUR entry=100 now=102 pnl=\+2\.00%/);
  assert.match(text, /occupied by other strategies.*ZZZ-EUR/);
  assert.ok(text.length < 4000);
});

const ctx = (overrides = {}) => ({
  prices: new Map([["AAA-EUR", 100], ["BBB-EUR", 50], ["HELD-EUR", 10]]),
  occupied: new Set(["HELD-EUR"]),
  plans: new Map([["HELD-EUR", { stopPrice: 9.6 }]]),
  entryPrices: new Map([["HELD-EUR", 10]]),
  entriesAllowed: true, slotsFree: 2, now: NOW, validForMs: 45 * 60_000, ...overrides
});
const reply = (actions, extra = {}) => `Here you go:\n${JSON.stringify({ market_view: "calm", actions, next_review_minutes: 200, ...extra })}`;
const buy = (overrides = {}) => ({
  type: "BUY", symbol: "AAA-EUR", confidence: 80, target_pct: 8, stop_pct: 4, max_hold_hours: 48, thesis: "x", ...overrides
});

test("a valid BUY becomes an entry signal at the live price and the review time is bounded", () => {
  const result = validateModelOutput(reply([buy()]), ctx());
  assert.equal(result.ok, true);
  assert.equal(result.signals[0].kind, "ENTRY");
  assert.equal(result.signals[0].referencePrice, 100);
  assert.equal(result.nextReviewMinutes, 120);
  assert.equal(result.marketView, "calm");
});

test("an ADJUST records what it proposed next to the current plan, accepted or rejected", () => {
  // Entry 10, current stop 4% below entry (9.6), target 6.5% above (10.65), market price 10.
  const held = ctx({ plans: new Map([["HELD-EUR", { targetPrice: 10.65, stopPrice: 9.6 }]]) });
  const run = (action) => validateModelOutput(reply([action]), held).actions[0];
  const same = run({ type: "ADJUST", symbol: "HELD-EUR", target_pct: 3, stop_pct: 4 });
  assert.equal(same.status, "REJECTED");
  assert.equal(same.detail, "STOP_NOT_TIGHTER");
  assert.deepEqual([same.proposedTargetPct, same.proposedStopPct, same.currentTargetPct, same.currentStopPct], [3, 4, 6.5, 4]);
  const tighter = run({ type: "ADJUST", symbol: "HELD-EUR", stop_pct: 1 });
  assert.equal(tighter.status, "ACCEPTED");
  assert.equal(tighter.proposedTargetPct, null);
  assert.equal(tighter.proposedStopPct, 1);
  const result = validateModelOutput(reply([{ type: "ADJUST", symbol: "HELD-EUR", stop_pct: 1 }]), held);
  assert.equal(result.signals.length, 1, "the audit fields do not change what is executed");
  assert.equal(result.signals[0].stopPct, 1);
});

test("invalid model proposals are rejected with a reason and never stored", () => {
  const rejected = (action, context = ctx()) => validateModelOutput(reply([action]), context).actions[0].detail;
  assert.equal(rejected(buy({ symbol: "NOPE-EUR" })), "UNKNOWN_SYMBOL");
  assert.equal(rejected(buy({ symbol: "HELD-EUR" })), "MARKET_OCCUPIED");
  assert.equal(rejected(buy({ confidence: 60 })), "LOW_CONFIDENCE");
  assert.equal(rejected(buy({ target_pct: 50 })), "TARGET_OUT_OF_RANGE");
  assert.equal(rejected(buy({ stop_pct: 0.5 })), "STOP_OUT_OF_RANGE");
  assert.equal(rejected(buy({ max_hold_hours: 1 })), "HOLD_OUT_OF_RANGE");
  assert.equal(rejected(buy({ target_pct: 3, stop_pct: 4 })), "REWARD_RISK_TOO_LOW");
  assert.equal(rejected(buy(), ctx({ entriesAllowed: false })), "ENTRIES_NOT_ALLOWED");
  assert.equal(rejected({ type: "EXIT", symbol: "AAA-EUR" }), "NOT_HELD");
  assert.equal(rejected({ type: "ADJUST", symbol: "HELD-EUR", stop_pct: 9 }), "STOP_NOT_TIGHTER");
  assert.equal(rejected({ type: "SELLSHORT", symbol: "AAA-EUR" }), "UNKNOWN_TYPE");
  const none = validateModelOutput(reply([buy({ confidence: 10 })]), ctx());
  assert.deepEqual(none.signals, []);
});

test("entries are limited to the free slots and tightening a stop is accepted", () => {
  const result = validateModelOutput(reply([buy(), buy({ symbol: "BBB-EUR" }), buy({ symbol: "AAA-EUR" })]),
    ctx({ slotsFree: 1 }));
  assert.equal(result.signals.length, 1);
  const adjusted = validateModelOutput(reply([{ type: "ADJUST", symbol: "HELD-EUR", stop_pct: 1 }]), ctx());
  assert.equal(adjusted.signals[0].kind, "ADJUST");
});

test("unreadable model text is an invalid response and parses safely", () => {
  const watched = validateModelOutput(JSON.stringify({
    market_view: "x", actions: [],
    watchlist: [
      { symbol: "AAA-EUR", waiting_for: "a pullback", closeness: 70 },
      { symbol: "NOPE-EUR", waiting_for: "unknown market", closeness: 90 },
      { symbol: "BBB-EUR", waiting_for: "volume", closeness: 250 }
    ]
  }), ctx());
  assert.deepEqual(watched.actions.map((a) => [a.type, a.symbol, a.status, a.progressPct]),
    [["WATCH", "AAA-EUR", "WATCHING", 70], ["WATCH", "BBB-EUR", "WATCHING", 0]]);
  assert.equal(watched.signals.length, 0);
  assert.equal(validateModelOutput("no json here", ctx()).errorCode, "AI_TRADER_RESPONSE_INVALID");
  assert.equal(validateModelOutput("{broken", ctx()).ok, false);
  assert.equal(extractJsonObject("[1,2]"), null);
});

// ---- config, cadence and cost ----------------------------------------------------------------

test("the AI Trader is off unless explicitly enabled and fully configured", () => {
  assert.equal(readAiTraderConfig({}).enabled, false);
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true" }).enabled, false);
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "anthropic" }).enabled, false);
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "anthropic",
    ANTHROPIC_API_KEY: "k", AI_TRADER_MAX_CALLS_PER_DAY: "abc" }).enabled, false);
  const ok = readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" });
  assert.equal(ok.enabled, true);
  assert.equal(ok.model, "claude-sonnet-5-5");
  assert.equal(ok.maxCallsPerDay, 30);
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli" }).enabled, true);
});

// The weak-market entry block is off here so the older tests (which have too few markets for a breadth reading) are unaffected;
// its own tests switch it on.
const CONFIG = { ...readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli", AI_TRADER_MAX_TOKENS_PER_DAY: "400000" }), weakBlockDownPercent: 0 };
test("the CLI provider defaults to a higher daily token cap than the API provider", () => {
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli" }).maxTokensPerDay, 1_500_000);
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" }).maxTokensPerDay, 400_000);
});
const idle = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
const decide = (overrides = {}) => decideAiTraderRun({
  config: CONFIG, now: NOW, lastRun: null, usage: idle, switchEnabled: true, agentStatus: "ACTIVE",
  emergencyStatus: "NORMAL", openAiPositions: 0, slotsFree: 3, btcMove1hPercent: 0, ...overrides
});
const ranAgo = (minutes, extra = {}) => ({ started_at: new Date(NOW.getTime() - minutes * 60_000), status: "COMPLETED", ...extra });

test("when the switch is off the AI makes no call at all", () => {
  assert.deepEqual(decide({ switchEnabled: false }), { run: false, reason: "SWITCHED_OFF" });
  assert.deepEqual(decide({ switchEnabled: false, openAiPositions: 2, lastRun: ranAgo(500) }),
    { run: false, reason: "SWITCHED_OFF" });
});

test("cadence: scan hourly, review sooner with open positions, volatility triggers, caps stop everything", () => {
  assert.equal(decide().trigger, "FIRST");
  assert.equal(decide({ lastRun: ranAgo(30) }).run, false);
  assert.equal(decide({ lastRun: ranAgo(61) }).trigger, "SCAN");
  assert.equal(decide({ lastRun: ranAgo(46), openAiPositions: 1 }).trigger, "REVIEW");
  assert.equal(decide({ lastRun: ranAgo(10), btcMove1hPercent: 3 }).reason, "TOO_SOON");
  assert.equal(decide({ lastRun: ranAgo(25), btcMove1hPercent: -2 }).trigger, "VOLATILITY");
  // Full book (no free slot): only a Bitcoin drop wakes the review of held positions, a rise does not.
  assert.equal(decide({ lastRun: ranAgo(25), btcMove1hPercent: -2, openAiPositions: 10, slotsFree: 0 }).trigger, "VOLATILITY");
  assert.equal(decide({ lastRun: ranAgo(25), btcMove1hPercent: 2, openAiPositions: 10, slotsFree: 0 }).run, false);
  assert.equal(decide({ lastRun: ranAgo(10), btcMove1hPercent: -2, openAiPositions: 10, slotsFree: 0 }).reason, "TOO_SOON");
  // The configured interval (60 min here) is the maximum; the model can only ask for sooner.
  assert.equal(decide({ lastRun: ranAgo(61, { next_review_minutes: 120 }) }).run, true, "a later request is ignored");
  assert.equal(decide({ lastRun: ranAgo(31, { next_review_minutes: 30 }) }).run, true, "an earlier request is honoured");
  assert.equal(decide({ lastRun: ranAgo(20, { next_review_minutes: 30 }) }).reason, "NOT_DUE");
  assert.equal(decide({ lastRun: ranAgo(14, { next_review_minutes: 5 }) }).reason, "TOO_SOON", "never below 15 minutes");
  assert.equal(decide({ lastRun: ranAgo(16, { next_review_minutes: 5 }) }).run, true, "5 is treated as 15");
  assert.equal(decide({ lastRun: ranAgo(65, { status: "FAILED" }) }).run, true);
  assert.equal(decide({ lastRun: ranAgo(20, { status: "FAILED" }) }).reason, "FAILURE_BACKOFF");
  assert.equal(decide({ usage: { ...idle, calls: 30 } }).reason, "DAILY_CALL_LIMIT");
  assert.equal(decide({ usage: { ...idle, inputTokens: 390_000, outputTokens: 20_000 } }).reason, "DAILY_TOKEN_LIMIT");
  const priced = readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli", AI_TRADER_MAX_COST_USD_PER_DAY: "1" });
  assert.equal(decide({ config: priced, usage: { ...idle, costUsd: 1.2 } }).reason, "DAILY_COST_LIMIT");
  // The subscription guard: a nearly full 5-hour or 7-day window stops new requests until it resets.
  const nowMs = NOW.getTime();
  const full = { fiveHour: { utilization: 0.93, resetsAtMs: nowMs + 3600_000 }, sevenDay: { utilization: 0.2, resetsAtMs: nowMs + 86_400_000 } };
  assert.equal(decide({ planUsage: full }).reason, "PLAN_LIMIT_NEAR");
  assert.equal(decide({ planUsage: { ...full, fiveHour: { utilization: 0.93, resetsAtMs: nowMs - 1000 } } }).trigger, "FIRST");
  assert.equal(decide({ planUsage: { ...full, fiveHour: { utilization: 0.5, resetsAtMs: nowMs + 3600_000 } } }).trigger, "FIRST");
  assert.equal(decide({ config: { ...CONFIG, planStopPercent: 0 }, planUsage: full }).trigger, "FIRST");
});

test("no new entries while paused or full, but open positions are still reviewed", () => {
  assert.equal(decide({ emergencyStatus: "PAUSED" }).reason, "TRADING_NOT_NORMAL");
  assert.equal(decide({ emergencyStatus: "PAUSED", openAiPositions: 1 }).entriesAllowed, false);
  assert.equal(decide({ slotsFree: 0 }).reason, "NOTHING_TO_DO");
  assert.equal(decide({ agentStatus: "STOPPED" }).reason, "AGENT_STOPPED");
});

test("cost comes from the provider when reported, otherwise from configured prices", () => {
  assert.equal(computeCostUsd({ inputTokens: 1000, outputTokens: 1000, reportedCostUsd: 0.5 }, null), 0.5);
  assert.equal(computeCostUsd({ inputTokens: 1_000_000, outputTokens: 500_000, reportedCostUsd: null },
    { inputPerMtok: 3, outputPerMtok: 10 }), 8);
  assert.equal(computeCostUsd({ inputTokens: 5, outputTokens: 5 }, { inputPerMtok: 0, outputPerMtok: 0 }), 0);
});

// ---- providers -------------------------------------------------------------------------------

test("the Anthropic provider sends the key only in a header and reports the returned usage", async () => {
  let call;
  const provider = createAnthropicProvider({
    apiKey: "secret-key", model: "claude-sonnet-5-5", timeoutMs: 1000,
    fetchImpl: async (url, init) => {
      call = { url, init };
      return { ok: true, status: 200, json: async () => ({
        content: [{ type: "text", text: "{}" }], usage: { input_tokens: 1200, output_tokens: 300 }
      }) };
    }
  });
  const result = await provider.complete({ system: "s", user: "u" });
  assert.equal(call.url, "https://api.anthropic.com/v1/messages");
  assert.equal(call.init.headers["x-api-key"], "secret-key");
  assert.ok(!call.init.body.includes("secret-key"));
  assert.deepEqual([result.inputTokens, result.outputTokens], [1200, 300]);
  const failing = createAnthropicProvider({
    apiKey: "secret-key", model: "m", timeoutMs: 1000,
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: "secret-key" }) })
  });
  await assert.rejects(failing.complete({ system: "s", user: "u" }),
    (error) => error.code === "AI_TRADER_PROVIDER_HTTP_401" && !error.message.includes("secret-key"));
});

test("the Claude CLI provider reads the JSON result of a fake CLI", async () => {
  const { EventEmitter } = await import("node:events");
  const fake = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stdin = { end: () => setImmediate(() => {
      child.stdout.emit("data", [
        JSON.stringify({ type: "system", subtype: "init" }),
        JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: {
          five_hour: { utilization: 0.44, resetsAt: 1797422400 }, seven_day: { utilization: 0.6, resetsAt: 1797584400 } } } }),
        "not json at all",
        JSON.stringify({ type: "result", result: "{}", usage: { input_tokens: 10, output_tokens: 4 }, total_cost_usd: 0.01 })
      ].join("\n"));
      child.emit("close", 0);
    }) };
    return child;
  };
  let spawned;
  const provider = createClaudeCliProvider({ model: "claude-sonnet-5-5", timeoutMs: 1000,
    env: { ANTHROPIC_API_KEY: "must-not-pass", HOME: "/home/x" },
    spawnImpl: (command, args, options) => { spawned = { args, options }; return fake(); } });
  const result = await provider.complete({ system: "s", user: "u" });
  assert.deepEqual([result.text, result.inputTokens, result.outputTokens, result.reportedCostUsd], ["{}", 10, 4, 0.01]);
  assert.ok(spawned.args.includes("--tools") && spawned.args.includes("--no-session-persistence"));
  assert.ok(spawned.args.includes("stream-json") && spawned.args.includes("--verbose"));
  assert.deepEqual([result.planUsage.fiveHour.utilization, result.planUsage.sevenDay.utilization], [0.44, 0.6]);
  assert.equal(result.planUsage.fiveHour.resetsAtMs, 1797422400000);
  assert.equal(spawned.options.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(spawned.options.env.HOME, "/home/x");
});

// ---- service ---------------------------------------------------------------------------------

function serviceFixture({ switches = [], runs = [], usage = idle, text = null, positions = [], failProvider = false, plan = undefined, notify = null, cooldowns = undefined, onBrief = null, breadthDownOf = null, config = CONFIG, phaseRows = [], newsCollector = null, pickNewsArm = () => false, newsOutcomes = null, latestNews = null } = {}) {
  const stored = [];
  let calls = 0;
  const candles1h = new Map([["BTC-EUR", Array.from({ length: 50 }, () => ({ close: 100, volume: 10 }))],
    ["AAA-EUR", Array.from({ length: 50 }, () => ({ close: 100, volume: 10 }))]]);
  const candles1d = new Map([["BTC-EUR", Array.from({ length: 14 }, () => ({ close: 100, high: 101, low: 99, volume: 50000 }))],
    ["AAA-EUR", Array.from({ length: 14 }, () => ({ close: 100, high: 101, low: 99, volume: 50000 }))]]);
  const extra = breadthDownOf === null ? [] : Array.from({ length: 24 }, (_, i) => `M${i}-EUR`);
  for (const [i, symbol] of extra.entries()) {
    const past = i < breadthDownOf ? 110 : 90;
    candles1h.set(symbol, Array.from({ length: 50 }, () => ({ close: past, volume: 10 })));
    candles1d.set(symbol, Array.from({ length: 14 }, () => ({ close: 100, high: 101, low: 99, volume: 50000 })));
  }
  const quote = (symbol) => ({ symbol, price: 100, bid: 99.95, ask: 100.05, volume: 1, dailyChange: 0,
    high24h: 101, low24h: 99, capturedAt: new Date(NOW.getTime() - 60_000).toISOString() });
  const service = createAiTraderService({
    config: { ...config, maxCallsPerDay: 30 }, now: () => NOW, logger: { info() {}, warn() {}, error() {} },
    notifyPlanUsage: notify, newsCollector, pickNewsArm,
    providerFactory: () => ({ name: "fake", model: "fake-model", complete: async ({ user }) => {
      calls += 1;
      onBrief?.(user);
      if (failProvider) {
        throw Object.assign(new Error("x"), { code: "AI_TRADER_PROVIDER_TIMEOUT" });
      }
      return { text: text ?? JSON.stringify({ market_view: "calm", actions: [buy()], next_review_minutes: 60 }),
        inputTokens: 2000, outputTokens: 400, reportedCostUsd: null, planUsage: plan };
    } }),
    market: {
      readQuotes: async () => [quote("BTC-EUR"), quote("AAA-EUR"), ...extra.map(quote)],
      readCandles: async (interval) => (interval === "1d" ? candles1d : candles1h),
      readOpenPositions: async () => positions,
      ...(cooldowns === undefined ? {} : { readCooldowns: async () => { if (cooldowns instanceof Error) throw cooldowns; return cooldowns; } })
    },
    paper: {
      readStrategySwitches: async () => switches,
      readAgentStatus: async () => ({ status: "ACTIVE" }),
      readEmergencyStatus: async () => "NORMAL",
      readAiTraderRuns: async () => runs,
      readAiTraderPhases: async () => phaseRows,
      readAiTraderUsage: async () => usage,
      readAiTraderSignals: async () => [],
      recordAiTraderRun: async (run, signals) => { stored.push({ run, signals }); return 1; },
      ...(newsOutcomes ? { readAiTraderNewsOutcomes: async () => newsOutcomes } : {}),
      ...(latestNews ? { readAiTraderLatestNews: async () => latestNews } : {})
    }
  });
  return { service, stored, calls: () => calls };
}

test("a due run stores the run and the validated entry signal", async () => {
  const fixture = serviceFixture();
  const result = await fixture.service.tick();
  assert.deepEqual([result.ran, result.status, result.signals], [true, "COMPLETED", 1]);
  const { run, signals } = fixture.stored[0];
  assert.deepEqual([run.inputTokens, run.outputTokens, run.provider, run.trigger], [2000, 400, "fake", "FIRST"]);
  assert.equal(signals[0].symbol, "AAA-EUR");
  assert.equal(run.nextReviewMinutes, 60);
  // What the model saw is stored with the run, also for later comparison of its choice with the other candidates.
  assert.equal(run.reviewContext.promptVersion, AI_TRADER_PROMPT_VERSION);
  assert.ok(run.reviewContext.shortlist.length > 0);
  assert.ok(["symbol", "price", "late", "r24h", "rsi1h"].every((key) => key in run.reviewContext.shortlist[0]));
  assert.deepEqual(Object.keys(run.reviewContext.push).sort(), ["active", "held", "paused", "phaseOff", "unproven", "wanted"]);
  assert.equal(typeof run.reviewContext.marketSituation.label, "string");
});

test("the turn-risk rating is recorded with the run and the position verdicts, and changes nothing else", async () => {
  const positions = [{ symbol: "BTC-EUR", strategy_version: "3.5.1-trend-pullback", entry_price: 90, amount: 1, current_price: 100, created_at: new Date(NOW.getTime() - 3_600_000) }];
  const answer = { market_view: "calm", actions: [buy()], positions: [{ symbol: "BTC-EUR", verdict: "EXIT", reason: "turning" }] };
  const plain = serviceFixture({ positions, text: JSON.stringify(answer) });
  await plain.service.tick();
  let brief = "";
  const rated = serviceFixture({ positions, onBrief: (user) => { brief = user; }, text: JSON.stringify({ ...answer, turn_risk: 72.4, turn_note: "BTC slipping" }) });
  await rated.service.tick();
  const { run, signals } = rated.stored[0];
  assert.deepEqual(signals, plain.stored[0].signals);
  assert.equal(run.reviewContext.turnRisk, 72);
  const observed = run.actions.find(({ type }) => type === "OBSERVE");
  assert.deepEqual([observed.turnRisk, observed.turnNote, observed.status], [72, "BTC slipping", "EXIT"]);
  assert.deepEqual(run.actions.find(({ type }) => type === "TURN"), { type: "TURN", symbol: null, status: "INFO", risk: 72, detail: "BTC slipping" });
  // Without a rating (or with an invalid one) nothing is added.
  assert.equal(plain.stored[0].run.reviewContext.turnRisk, null);
  assert.ok(!plain.stored[0].run.actions.some(({ type }) => type === "TURN"));
  assert.equal(parseTurnRisk(150), null);
  assert.equal(parseTurnRisk("80"), null);
  assert.equal(typeof brief, "string");
});

test("the market pulse needs fresh five minute candles", () => {
  const five = new Map([["BTC-EUR", Array.from({ length: 16 }, (_, i) => ({ timestamp: new Date(NOW.getTime() - (16 - i) * 300_000).toISOString(), close: 100 }))]]);
  const features = [{ symbol: "BTC-EUR", price: 99, turnoverEur: 1_000_000 }];
  const pulse = computeMarketPulse({ five, features, now: NOW });
  assert.deepEqual(pulse.btc.map((value) => Math.round(value * 10) / 10), [-1, -1, -1]);
  assert.equal(pulse.down1hPercent, null);
  assert.equal(computeMarketPulse({ five: new Map(), features, now: NOW }), null);
  assert.equal(computeMarketPulse({ five, features, now: new Date(NOW.getTime() + 3 * 3_600_000) }), null);
});

test("a switched-off AI Trader never reaches the model", async () => {
  const fixture = serviceFixture({
    switches: [{ strategy_key: "ai-trader", enabled: false, created_at: NOW }]
  });
  assert.deepEqual(await fixture.service.tick(), { ran: false, reason: "SWITCHED_OFF" });
  assert.deepEqual(await fixture.service.tick({ force: true }), { ran: false, reason: "SWITCHED_OFF" });
  assert.equal(fixture.calls(), 0);
  assert.equal(fixture.stored.length, 0);
});

test("a failing provider is recorded as FAILED without signals and without throwing", async () => {
  const fixture = serviceFixture({ failProvider: true });
  const result = await fixture.service.tick();
  assert.equal(result.status, "FAILED");
  assert.equal(fixture.stored[0].run.errorCode, "AI_TRADER_PROVIDER_TIMEOUT");
  assert.deepEqual(fixture.stored[0].signals, []);
});

test("garbage from the model stores a FAILED run and no signal", async () => {
  const fixture = serviceFixture({ text: "I think you should buy everything" });
  const result = await fixture.service.tick();
  assert.equal(result.status, "FAILED");
  assert.deepEqual(fixture.stored[0].signals, []);
});

test("the daily call cap stops further model calls", async () => {
  const fixture = serviceFixture({ usage: { ...idle, calls: 30 } });
  assert.deepEqual(await fixture.service.tick(), { ran: false, reason: "DAILY_CALL_LIMIT" });
  assert.equal(fixture.calls(), 0);
});

test("a disabled configuration has no provider and never runs", async () => {
  const service = createAiTraderService({
    config: readAiTraderConfig({}), market: {}, paper: {}, logger: { info() {}, warn() {}, error() {} }
  });
  assert.deepEqual(await service.tick(), { ran: false, reason: "DISABLED_BY_CONFIG" });
});

// ---- dashboard-adjustable limits ---------------------------------------------------------------

import {
  AiTraderSettingsValidationError,
  resolveAiTraderSettings,
  validateAiTraderSettingsRequest
} from "../src/services/ai-trader-settings.mjs";

test("setting requests are validated strictly", () => {
  assert.deepEqual(validateAiTraderSettingsRequest({ maxCallsPerDay: 150 }), { maxCallsPerDay: 150 }, "phase 8.34 allows up to 200");
  assert.deepEqual(validateAiTraderSettingsRequest({ maxCallsPerDay: 12, reviewIntervalMinutes: 60 }),
    { maxCallsPerDay: 12, reviewIntervalMinutes: 60 });
  for (const body of [null, [], {}, { maxCallsPerDay: 0 }, { maxCallsPerDay: 201 }, { maxCallsPerDay: 5.5 },
    { maxCallsPerDay: "5" }, { scanIntervalMinutes: 10 }, { reviewIntervalMinutes: 241 }, { enabled: true },
    { maxCallsPerDay: 5, extra: 1 }]) {
    assert.throws(() => validateAiTraderSettingsRequest(body), AiTraderSettingsValidationError);
  }
});

test("saved limits override the .env defaults; invalid rows are ignored", () => {
  const defaults = resolveAiTraderSettings(CONFIG, null);
  assert.deepEqual([defaults.maxCallsPerDay, defaults.source], [30, "default"]);
  const saved = resolveAiTraderSettings(CONFIG, { max_calls_per_day: 8, scan_interval_minutes: 120,
    review_interval_minutes: 60, created_at: NOW });
  assert.deepEqual([saved.maxCallsPerDay, saved.scanIntervalMinutes, saved.reviewIntervalMinutes, saved.source],
    [8, 120, 60, "dashboard"]);
  assert.equal(resolveAiTraderSettings(CONFIG, { max_calls_per_day: 9999 }).maxCallsPerDay, 30);
});

test("the service honours a lower dashboard call limit and reports usage, history and settings", async () => {
  const fixture = serviceFixture({ usage: { ...idle, calls: 8 } });
  const lowered = createAiTraderService({
    config: CONFIG, now: () => NOW, logger: { info() {}, warn() {}, error() {} },
    providerFactory: () => ({ name: "fake", model: "m", complete: async () => { throw new Error("must not be called"); } }),
    market: { readQuotes: async () => [], readCandles: async () => new Map(), readOpenPositions: async () => [] },
    paper: {
      readStrategySwitches: async () => [], readAgentStatus: async () => ({ status: "ACTIVE" }),
      readEmergencyStatus: async () => "NORMAL", readAiTraderRuns: async () => [],
      readAiTraderUsage: async () => ({ ...idle, calls: 8 }), readAiTraderSignals: async () => [],
      readAiTraderSettings: async () => ({ max_calls_per_day: 8, scan_interval_minutes: 60, review_interval_minutes: 45, created_at: NOW }),
      readAiTraderDailyUsage: async () => [{ day: "2026-12-16", calls: 8, tokens: 90000, costUsd: 0 }]
    }
  });
  assert.deepEqual(await lowered.tick(), { ran: false, reason: "DAILY_CALL_LIMIT" });
  const status = await lowered.readStatus();
  assert.equal(status.maxCallsPerDay, 8);
  assert.equal(status.settings.source, "dashboard");
  assert.deepEqual(status.daily, [{ day: "2026-12-16", calls: 8, tokens: 90000, costUsd: 0 }]);
  assert.equal(fixture.calls(), 0);
});

test("the status carries the newest HOLD/EXIT verdict per position for display and keeps shadow items out of recentRuns", async () => {
  const at = (minutes) => new Date(NOW.getTime() - minutes * 60_000);
  const runs = [
    { started_at: at(5), status: "COMPLETED", actions: [
      { type: "SHADOW", symbol: "ALGO-EUR", status: "HOLD", detail: "newest ALGO", pnlPct: -2.1 },
      { type: "SHADOW", symbol: "PEPE-EUR", status: "EXIT", detail: "stale", pnlPct: -1.5 },
      { type: "SHADOW", symbol: "BAD-EUR", status: "MAYBE", detail: "ignored" }
    ] },
    { started_at: at(20), status: "FAILED", actions: [{ type: "SHADOW", symbol: "TAO-EUR", status: "HOLD", detail: "failed run" }] },
    { started_at: at(35), status: "COMPLETED", actions: [
      { type: "SHADOW", symbol: "ALGO-EUR", status: "EXIT", detail: "older ALGO", pnlPct: 0 },
      { type: "SHADOW", symbol: "ONDO-EUR", status: "HOLD", detail: "older ONDO", pnlPct: 0.4 }
    ] }
  ];
  const service = createAiTraderService({
    config: CONFIG, now: () => NOW, logger: { info() {}, warn() {}, error() {} },
    providerFactory: () => ({ name: "fake", model: "m", complete: async () => { throw new Error("must not be called"); } }),
    market: { readQuotes: async () => [], readCandles: async () => new Map(), readOpenPositions: async () => [] },
    paper: {
      readStrategySwitches: async () => [], readAgentStatus: async () => ({ status: "ACTIVE" }),
      readEmergencyStatus: async () => "NORMAL", readAiTraderRuns: async () => runs,
      readAiTraderUsage: async () => idle, readAiTraderSignals: async () => [],
      readAiTraderSettings: async () => null, readAiTraderDailyUsage: async () => []
    }
  });
  const status = await service.readStatus();
  assert.deepEqual(status.positionVerdicts.map((item) => [item.symbol, item.verdict, item.reason]), [
    ["ALGO-EUR", "HOLD", "newest ALGO"],
    ["PEPE-EUR", "EXIT", "stale"],
    ["ONDO-EUR", "HOLD", "older ONDO"]
  ]);
  assert.equal(status.positionVerdicts[0].reviewedAt, at(5).toISOString());
  assert.equal(status.positionVerdicts[0].pnlPct, -2.1);
  assert.ok(status.recentRuns.every((run) => run.actions.every((action) => action.type !== "SHADOW")));
});

test("the status carries the engine's plan (stop, target, time limit) per open AI position, display only", async () => {
  const opened = new Date(NOW.getTime() - 3 * 3600_000);
  const positions = [
    { symbol: "ALGO-EUR", strategy_version: "4.0.0-ai-trader", entry_price: 1, amount: 10, created_at: opened },
    { symbol: "XRP-EUR", strategy_version: "3.6.0-squeeze-breakout", entry_price: 1, amount: 10, created_at: opened }
  ];
  const signals = [
    { symbol: "ALGO-EUR", kind: "ENTRY", created_at: new Date(opened.getTime() - 60_000), reference_price: 1, target_pct: 6, stop_pct: 3, max_hold_hours: 24, confidence: 60, valid_until: new Date(opened.getTime() + 600_000) },
    { symbol: "ALGO-EUR", kind: "ADJUST", created_at: new Date(opened.getTime() + 600_000), stop_pct: -1 }
  ];
  const build = (readSignals) => createAiTraderService({
    config: CONFIG, now: () => NOW, logger: { info() {}, warn() {}, error() {} },
    providerFactory: () => ({ name: "fake", model: "m", complete: async () => { throw new Error("must not be called"); } }),
    market: { readQuotes: async () => [], readCandles: async () => new Map(), readOpenPositions: async () => positions },
    paper: {
      readStrategySwitches: async () => [], readAgentStatus: async () => ({ status: "ACTIVE" }),
      readEmergencyStatus: async () => "NORMAL", readAiTraderRuns: async () => [],
      readAiTraderUsage: async () => idle, readAiTraderSignals: readSignals,
      readAiTraderSettings: async () => null, readAiTraderDailyUsage: async () => []
    }
  });
  const status = await build(async () => signals).readStatus();
  assert.equal(status.positionPlans.length, 1, "only the AI Trader position has a plan");
  const [plan] = status.positionPlans;
  assert.equal(plan.symbol, "ALGO-EUR");
  assert.ok(Math.abs(plan.targetPrice - 1.06) < 1e-9);
  assert.ok(Math.abs(plan.stopPrice - 1.01) < 1e-9, "the stop was tightened above entry by the ADJUST");
  assert.equal(plan.holdHours, 24);
  assert.equal(plan.expiresAt, new Date(opened.getTime() + 24 * 3600_000).toISOString());
  assert.equal(plan.exitRequested, false);
  const failed = await build(async () => { throw new Error("db down"); }).readStatus();
  assert.deepEqual(failed.positionPlans, [], "a failed signal read leaves the plans empty and the status intact");
});

test("the status reports the subscription usage measured at the last request", async () => {
  const nowMs = NOW.getTime();
  const plan = { fiveHour: { utilization: 0.44, resetsAtMs: nowMs + 3600_000 }, sevenDay: { utilization: 0.6, resetsAtMs: nowMs - 1000 } };
  const fixture = serviceFixture({ plan });
  assert.equal((await fixture.service.readStatus()).planUsage, null);
  await fixture.service.tick();
  const status = await fixture.service.readStatus();
  assert.equal(status.planUsage.fiveHour.percent, 44);
  assert.equal(status.planUsage.fiveHour.stale, false);
  // A window whose reset time has passed is shown as 0% and flagged stale.
  assert.deepEqual([status.planUsage.sevenDay.percent, status.planUsage.sevenDay.stale], [0, true]);
  assert.equal(status.planStopPercent, 90);
});

test("one push per plan window when it passes the notify percentage", async () => {
  const nowMs = NOW.getTime();
  const plan = { fiveHour: { utilization: 0.78, resetsAtMs: nowMs + 3600_000 }, sevenDay: { utilization: 0.4, resetsAtMs: nowMs + 86_400_000 } };
  const sent = [];
  const fixture = serviceFixture({ plan, notify: async (message) => { sent.push(message); } });
  await fixture.service.tick();
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].window, Math.round(sent[0].percent)], ["fiveHour", 78]);
  await fixture.service.tick({ force: true });
  assert.equal(sent.length, 1, "the same window is not announced twice");
  const failing = serviceFixture({ plan, notify: async () => { throw new Error("push down"); } });
  assert.equal((await failing.service.tick()).ran, true, "a failed push never blocks the run");
});

test("saving limits merges with the current ones and stores who changed them", async () => {
  const saved = [];
  const service = createAiTraderService({
    config: CONFIG, now: () => NOW, logger: { info() {}, warn() {}, error() {} },
    market: {},
    paper: {
      readAiTraderRuns: async () => [], readAiTraderUsage: async () => idle,
      readAiTraderSettings: async () => null,
      setAiTraderSettings: async (row) => { saved.push(row); }
    }
  });
  await service.saveSettings({ maxCallsPerDay: 10 }, "tester");
  assert.deepEqual(saved, [{ maxCallsPerDay: 10, scanIntervalMinutes: 60, reviewIntervalMinutes: 45, changedBy: "tester" }]);
});

// ---- analysis, memory, lower confidence and trade drive ---------------------------------------
import { buildSystemPrompt } from "../src/services/ai-trader-brief.mjs";

test("the analysis is kept as an ANALYSIS action and the minimum confidence is configurable", () => {
  const answer = JSON.stringify({
    analysis: "BTC is flat. AAA looks best because of volume.", market_view: "calm",
    actions: [buy({ confidence: 62 })]
  });
  const strict = validateModelOutput(answer, ctx());
  assert.equal(strict.actions[0].type, "ANALYSIS");
  assert.equal(strict.actions[0].detail, "BTC is flat. AAA looks best because of volume.");
  assert.equal(strict.signals.length, 0);
  const loose = validateModelOutput(answer, ctx({ minConfidence: 60 }));
  assert.equal(loose.signals.length, 1);
  assert.equal(loose.signals[0].thesis, "x");
  const experiment = validateModelOutput(answer, ctx({ minConfidence: 60, experiment: true }));
  assert.equal(experiment.signals[0].thesis, "[experiment pick] x");
  assert.match(buildSystemPrompt({ minConfidence: 60 }), /confidence of at least 60/);
});

test("the brief carries the previous review and the trade drive clause only when asked", () => {
  const base = { now: NOW, btc: null, candidates: [], positions: [], plans: new Map(), entriesAllowed: true, slotsFree: 2, budgetRemainingEur: 400 };
  const plain = buildBrief(base);
  assert.doesNotMatch(plain, /experiment|previous review/);
  const text = buildBrief({
    ...base,
    previousRun: { at: new Date(NOW.getTime() - 40 * 60_000), marketView: "calm", watchlist: [{ symbol: "AAA-EUR", detail: "a pullback", progressPct: 60 }], analysis: "long text" },
    tradeDrive: { scans: 3, minConfidence: 60 }
  });
  assert.match(text, /previous review \(40 min ago/);
  assert.match(text, /watching AAA-EUR \(closeness 60\): a pullback/);
  assert.match(text, /last 3 reviews bought nothing/);
  assert.doesNotMatch(buildBrief({ ...base, entriesAllowed: false, tradeDrive: { scans: 3, minConfidence: 60 } }), /experiment/);
});

test("the new settings have defaults and bounds", () => {
  const config = readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli" });
  assert.equal(config.minConfidence, 60);
  assert.equal(config.forceAfterScans, 3);
});

test("shadow verdicts are recorded with price and P&L but never become signals", () => {
  const result = validateModelOutput(reply([], { positions: [
    { symbol: "HELD-EUR", verdict: "exit", reason: "The whole market is turning down." },
    { symbol: "HELD-EUR", verdict: "HOLD", reason: "duplicate is ignored" },
    { symbol: "AAA-EUR", verdict: "EXIT", reason: "not held is ignored" },
    { symbol: "HELD-EUR2", verdict: "EXIT" },
    { symbol: 5, verdict: "EXIT" }, null
  ] }), ctx({ prices: new Map([["AAA-EUR", 100], ["HELD-EUR", 9.7]]) }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.signals, [], "a verdict must never create a sell signal");
  const shadow = result.actions.filter(({ type }) => type === "SHADOW");
  assert.equal(shadow.length, 1);
  assert.deepEqual(shadow[0], {
    type: "SHADOW", symbol: "HELD-EUR", status: "EXIT", detail: "The whole market is turning down.",
    price: 9.7, pnlPct: -3
  });
  const bad = validateModelOutput(reply([], { positions: [{ symbol: "HELD-EUR", verdict: "SELL EVERYTHING" }] }), ctx());
  assert.equal(bad.actions.filter(({ type }) => type === "SHADOW").length, 0);
});

test("the brief states the market breadth and the prompt asks for a verdict per open position", () => {
  const liquid = (symbol, r4h, r24h) => featureSet(symbol, 10, { r4h, r24h, turnoverEur: 2_000_000 });
  const list = Array.from({ length: 24 }, (_, i) => liquid(`M${i}-EUR`, i < 20 ? -1 - i / 10 : 0.5, i < 18 ? -2 : 1));
  list.push(featureSet("USDC-EUR", 1, { r4h: -5, r24h: -5, turnoverEur: 9_000_000 }));
  const breadth = marketBreadth(list);
  assert.equal(breadth.markets, 24, "stablecoins are not counted");
  assert.equal(breadth.h4.downPercent, 83);
  assert.equal(breadth.h24.downPercent, 75);
  assert.equal(marketBreadth(list.slice(0, 5)), null, "too few markets give no breadth line");
  const text = buildBrief({
    now: NOW, btc: featureSet("BTC-EUR", 40000), candidates: [], positions: [], plans: new Map(),
    entriesAllowed: false, slotsFree: 0, budgetRemainingEur: 0, breadth
  });
  assert.match(text, /Market breadth \(24 liquid markets\): 83% are down over 4h .*75% are down over 24h/);
  const prompt = buildSystemPrompt();
  assert.match(prompt, /"positions":\[\{"symbol":"XXX-EUR","verdict":"HOLD or EXIT"/);
  assert.match(prompt, /never sells anything/);
  assert.doesNotMatch(buildBrief({ now: NOW, btc: null, candidates: [], positions: [], plans: new Map(),
    entriesAllowed: false, slotsFree: 0, budgetRemainingEur: 0 }), /Market breadth/);
});

test("markets in cooldown are listed in the brief and rejected when proposed", () => {
  const base = { now: NOW, btc: null, candidates: [], positions: [], plans: new Map(), entriesAllowed: true, slotsFree: 2, budgetRemainingEur: 400 };
  assert.doesNotMatch(buildBrief(base), /cooldown/);
  const text = buildBrief({ ...base, cooldowns: [
    { symbol: "MON-EUR", until: new Date(NOW.getTime() + 25 * 60_000) },
    { symbol: "TAO-EUR", until: new Date(NOW.getTime() + 20 * 3_600_000) }] });
  assert.match(text, /in cooldown.*MON-EUR \(free in 25 min\), TAO-EUR \(free in 20 h\)/);
  const result = validateModelOutput(reply([buy()]), ctx({ cooldownSymbols: new Set(["AAA-EUR"]) }));
  assert.equal(result.actions[0].detail, "MARKET_IN_COOLDOWN");
  assert.deepEqual(result.signals, []);
});

test("the reward/risk check accepts a proposal just under 1.5 but not a clearly weak one", () => {
  const detail = (target, stop) => validateModelOutput(reply([buy({ target_pct: target, stop_pct: stop })]), ctx()).actions[0];
  assert.equal(detail(6, 3.6).status, "ACCEPTED");
  assert.equal(detail(6, 3.8).detail, "REWARD_RISK_TOO_LOW");
  assert.equal(detail(6, 4).detail, "REWARD_RISK_TOO_LOW");
});

test("a review sends the cooldown list to the model and survives a failed cooldown read", async () => {
  let brief = "";
  const withList = serviceFixture({ cooldowns: [{ symbol: "AAA-EUR", until: new Date(NOW.getTime() + 30 * 60_000) }], onBrief: (text) => { brief = text; } });
  const result = await withList.service.tick();
  assert.match(brief, /Markets in cooldown.*AAA-EUR \(free in 30 min\)/);
  assert.equal(result.signals, 0);
  assert.equal(withList.stored[0].run.actions.find((a) => a.type === "BUY").detail, "MARKET_IN_COOLDOWN");
  const failing = serviceFixture({ cooldowns: new Error("db down") });
  assert.deepEqual([(await failing.service.tick()).status, failing.stored[0].signals.length], ["COMPLETED", 1]);
});

// ---- push gate -------------------------------------------------------------------------------

import { createPushGateState, evaluatePushGate, restorePushGateState } from "../src/services/ai-trader-push-gate.mjs";

test("the push gate pauses at the limit and resumes only after three hours below it", () => {
  const state = createPushGateState();
  const breadth = (down) => ({ markets: 120, h24: { count: 120, downPercent: down } });
  const at = (hours) => NOW.getTime() + hours * 3_600_000;
  assert.equal(evaluatePushGate(state, { breadth: breadth(40), pausePercent: 55, nowMs: at(0) }).paused, false);
  const paused = evaluatePushGate(state, { breadth: breadth(55), pausePercent: 55, nowMs: at(1) });
  assert.deepEqual([paused.paused, /55% of 120/.test(paused.reason)], [true, true]);
  assert.equal(evaluatePushGate(state, { breadth: breadth(50), pausePercent: 55, nowMs: at(2) }).paused, true);
  assert.equal(evaluatePushGate(state, { breadth: breadth(50), pausePercent: 55, nowMs: at(4.9) }).paused, true);
  assert.equal(evaluatePushGate(state, { breadth: breadth(50), pausePercent: 55, nowMs: at(5.1) }).paused, false);
  evaluatePushGate(state, { breadth: breadth(70), pausePercent: 55, nowMs: at(6) });
  evaluatePushGate(state, { breadth: breadth(50), pausePercent: 55, nowMs: at(7) });
  assert.equal(evaluatePushGate(state, { breadth: breadth(60), pausePercent: 55, nowMs: at(9) }).paused, true, "a new weak reading restarts the wait");
  assert.equal(evaluatePushGate(state, { breadth: breadth(10), pausePercent: 0, nowMs: at(10) }).paused, false, "0 switches the gate off");
  const unknown = evaluatePushGate(createPushGateState(), { breadth: null, pausePercent: 55, nowMs: at(0) });
  assert.deepEqual([unknown.paused, unknown.reason], [true, "market breadth unknown"]);
});

test("a weak market takes the experiment push away, logs it, and still asks the model", async () => {
  const quiet = { type: "BUY", status: "REJECTED" };
  const runs = Array.from({ length: 3 }, (_, i) => ({ status: "COMPLETED", started_at: new Date(NOW.getTime() - (i + 1) * 3_600_000), actions: [quiet], watchlist: [] }));
  const withBreadth = (down) => {
    let brief = "";
    const config = { ...CONFIG, pushPauseDownPercent: 55, forceAfterScans: 3 };
    const fixture = serviceFixture({ runs, breadthDownOf: down, onBrief: (text) => { brief = text; }, config });
    return { fixture, brief: () => brief };
  };
  const strong = withBreadth(5);
  await strong.fixture.service.tick({ force: true });
  assert.match(strong.brief(), /Experiment: your last/);
  assert.ok(!strong.fixture.stored[0].run.actions.some((a) => a.type === "PUSH"));
  const weak = withBreadth(20);
  const result = await weak.fixture.service.tick({ force: true });
  assert.equal(result.status, "COMPLETED");
  assert.doesNotMatch(weak.brief(), /Experiment: your last/);
  const note = weak.fixture.stored[0].run.actions.find((a) => a.type === "PUSH");
  assert.match(note.detail, /Push paused: 8\d% of 24? ?liquid|Push paused: \d+% of \d+ liquid markets/);
  assert.equal(weak.fixture.stored[0].signals.length, 1, "the model may still propose a buy on its own");
  const off = serviceFixture({ runs, breadthDownOf: 20, config: { ...CONFIG, pushPauseDownPercent: 0, forceAfterScans: 3 }, onBrief: () => {} });
  await off.service.tick({ force: true });
  assert.ok(!off.stored[0].run.actions.some((a) => a.type === "PUSH"), "gate off: no pause note");
});

test("the push gate setting has a default of 55 and is read from the environment", () => {
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli" }).pushPauseDownPercent, 55);
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli", AI_TRADER_PUSH_PAUSE_DOWN_PERCENT: "0" }).pushPauseDownPercent, 0);
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli", AI_TRADER_PUSH_PAUSE_DOWN_PERCENT: "150" }).enabled, false);
});

test("the status carries the push gate and the market situation for the dashboard badges", async () => {
  const runs = Array.from({ length: 3 }, (_, i) => ({ status: "COMPLETED", started_at: new Date(NOW.getTime() - (i + 1) * 3_600_000), actions: [{ type: "BUY", status: "REJECTED" }] }));
  const config = { ...CONFIG, pushPauseDownPercent: 55, forceAfterScans: 3 };
  const fixture = serviceFixture({ runs, breadthDownOf: 20, config });
  assert.equal((await fixture.service.readStatus()).pushGate, null, "unknown until the first review");
  assert.equal((await fixture.service.readStatus()).capitalShare, null, "unknown until the first review");
  assert.equal(fixture.service.capitalShare(), 0.65, "mixed until the first review");
  await fixture.service.tick({ force: true });
  const gate = (await fixture.service.readStatus()).pushGate;
  assert.deepEqual([gate.enabled, gate.paused, gate.situation, gate.limit], [true, true, "WEAK", 55]);
  assert.ok(gate.downPercent >= 55 && gate.markets >= 20);
  assert.deepEqual([gate.belowSince, gate.resumeAt], [null, null], "the resume clock has not started while the market is weak");
  assert.deepEqual([(await fixture.service.readStatus()).capitalShare.situation, fixture.service.capitalShare()], ["WEAK", 0.55]);
  const calm = serviceFixture({ runs, breadthDownOf: 2, config });
  await calm.service.tick({ force: true });
  assert.deepEqual([(await calm.service.readStatus()).pushGate.situation, (await calm.service.readStatus()).pushGate.paused], ["STRONG", false]);
  assert.equal(calm.service.capitalShare(), 0.75);
});

// ---- weak-market entry block -------------------------------------------------------------------

import { createWeakMarketGateState, evaluateWeakMarketGate } from "../src/services/ai-trader-weak-market-gate.mjs";

test("the weak-market block needs both signals, can wait for clear hours before opening, and blocks on unknown data", () => {
  const state = createWeakMarketGateState();
  const breadth = (down4, median6) => ({ markets: 130, h4: { count: 130, downPercent: down4, median: -1 }, h24: { count: 130, downPercent: 20, median: 1 }, h6: median6 === null ? null : { count: 130, downPercent: 60, median: median6 } });
  const at = (hours) => NOW.getTime() + hours * 3_600_000;
  const ask = (down4, median6, hours, extra = {}) => evaluateWeakMarketGate(state, { breadth: breadth(down4, median6), downPercent: 70, resumeHours: 3, nowMs: at(hours), ...extra });
  assert.equal(ask(69, -1, 0).blocked, false, "just under the limit");
  assert.equal(ask(80, 0.4, 1).blocked, false, "4 h breadth weak but the 6 h median is positive: not weak");
  assert.equal(ask(60, -1.5, 2).blocked, false, "6 h median negative but breadth under the limit");
  const blocked = ask(70, -0.01, 3);
  assert.deepEqual([blocked.blocked, /70% of 130 liquid markets are down over 4h.*6h median is -0\.01%/.test(blocked.reason)], [true, true]);
  assert.equal(ask(40, 0.5, 4).blocked, true, "clear for the first time: still blocked");
  assert.equal(ask(40, 0.5, 6.9).blocked, true, "clear for 2.9 hours");
  assert.equal(ask(40, 0.5, 7.1).blocked, false, "clear for more than 3 hours");
  ask(85, -2, 8);
  ask(40, 0.5, 9);
  assert.equal(ask(80, -1, 11).blocked, true, "a new weak reading restarts the wait");
  assert.equal(ask(80, -1, 12, { downPercent: 0 }).blocked, false, "0 switches the block off");
  const instant = createWeakMarketGateState();
  assert.equal(evaluateWeakMarketGate(instant, { breadth: breadth(90, -2), downPercent: 70, nowMs: at(0) }).blocked, true);
  assert.equal(evaluateWeakMarketGate(instant, { breadth: breadth(40, 0.5), downPercent: 70, nowMs: at(1) }).blocked, false, "default: open again as soon as the market is no longer weak");
  const unknown = evaluateWeakMarketGate(createWeakMarketGateState(), { breadth: null, downPercent: 70, nowMs: at(0) });
  assert.deepEqual([unknown.blocked, unknown.reason], [true, "market breadth unknown"]);
  const noSix = evaluateWeakMarketGate(createWeakMarketGateState(), { breadth: breadth(10, null), downPercent: 70, nowMs: at(0) });
  assert.equal(noSix.blocked, true, "no 6 h reading counts as unknown data");
});

test("marketBreadth carries the 6 hour reading", () => {
  const liquid = (symbol, r6h) => featureSet(symbol, 10, { r4h: -1, r24h: -1, r6h, turnoverEur: 2_000_000 });
  const list = Array.from({ length: 24 }, (_, i) => liquid(`B${i}-EUR`, i < 18 ? -2 : 1));
  const result = marketBreadth(list);
  assert.deepEqual([result.h6.count, result.h6.median < 0, result.h6.downPercent], [24, true, 75]);
  assert.equal(marketBreadth(list.slice(0, 10)), null, "too few markets");
});

test("a weak market blocks every new AI position but the review still runs and still handles exits", async () => {
  const config = { ...CONFIG, pushPauseDownPercent: 55, weakBlockDownPercent: 70 };
  let brief = "";
  const weak = serviceFixture({ breadthDownOf: 22, onBrief: (text) => { brief = text; }, config });
  const result = await weak.service.tick({ force: true });
  assert.equal(result.status, "COMPLETED", "the review still runs");
  assert.match(brief, /New entries are BLOCKED right now because the market is weak/);
  assert.equal(weak.stored[0].signals.length, 0, "no signal reaches the Risk Manager");
  const buy = weak.stored[0].run.actions.find((a) => a.type === "BUY");
  assert.equal(buy.status, "REJECTED");
  assert.equal(buy.detail, "ENTRIES_NOT_ALLOWED");
  assert.match(weak.stored[0].run.actions.find((a) => a.type === "BLOCK").detail, /Entries blocked: \d+% of \d+ liquid markets are down over 4h/);
  assert.equal(weak.stored[0].run.reviewContext.weakBlock.blocked, true);
  assert.equal(weak.stored[0].run.reviewContext.marketSituation.down4hPercent >= 70, true);
  const status = await weak.service.readStatus();
  assert.deepEqual([status.weakBlock.blocked, status.weakBlock.limit], [true, 70]);
  assert.equal(status.weakBlock.median6hPercent < 0, true);
  // A healthy market is not blocked and a strong market still buys: the block does not touch normal trading.
  const strong = serviceFixture({ breadthDownOf: 4, config });
  await strong.service.tick({ force: true });
  assert.equal(strong.stored[0].signals.length, 1, "strong market: the AI Trader still buys");
  assert.ok(!strong.stored[0].run.actions.some((a) => a.type === "BLOCK"));
  assert.equal((await strong.service.readStatus()).weakBlock.blocked, false);
  // Block off (0): the weak market no longer stops buying.
  const off = serviceFixture({ breadthDownOf: 22, config: { ...config, weakBlockDownPercent: 0 } });
  await off.service.tick({ force: true });
  assert.equal(off.stored[0].signals.length, 1);
  assert.equal((await off.service.readStatus()).weakBlock.blocked, false);
});

test("an open AI position can still be exited while entries are blocked", async () => {
  const config = { ...CONFIG, pushPauseDownPercent: 55, weakBlockDownPercent: 70 };
  const position = { symbol: "AAA-EUR", strategy_version: "4.0.0-ai-trader", amount: 1, entry_price: 100, current_price: 100, created_at: new Date(NOW.getTime() - 3_600_000).toISOString() };
  const exit = JSON.stringify({ market_view: "turning", actions: [{ type: "EXIT", symbol: "AAA-EUR", confidence: 80, thesis: "market turning" }], next_review_minutes: 30 });
  const fixture = serviceFixture({ breadthDownOf: 22, positions: [position], text: exit, config });
  const result = await fixture.service.tick({ force: true });
  assert.equal(result.status, "COMPLETED");
  const exitAction = fixture.stored[0].run.actions.find((a) => a.type === "EXIT");
  assert.ok(exitAction && exitAction.status !== "REJECTED", "the EXIT is not blocked by the entry block");
});

test("the weak-market block setting defaults to 70 and is read from the environment", () => {
  const read = (extra) => readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli", ...extra });
  assert.equal(read({}).weakBlockDownPercent, 70);
  assert.equal(read({ AI_TRADER_WEAK_BLOCK_DOWN_PERCENT: "0" }).weakBlockDownPercent, 0);
  assert.equal(read({ AI_TRADER_WEAK_BLOCK_DOWN_PERCENT: "150" }).enabled, false);
  assert.equal(read({}).weakBlockResumeHours, 0);
  assert.equal(read({ AI_TRADER_WEAK_BLOCK_RESUME_HOURS: "3" }).weakBlockResumeHours, 3);
  assert.equal(read({ AI_TRADER_WEAK_BLOCK_RESUME_HOURS: "30" }).enabled, false);
});

test("candidates carry a LATE or NOT_LATE tag from their 24 hour rise", () => {
  const late = featureSet("LATE-EUR", 10, { r24h: 6.2, turnoverEur: 2_000_000 });
  const calm = featureSet("CALM-EUR", 10, { r24h: 1.1, turnoverEur: 2_000_000 });
  const edge = featureSet("EDGE-EUR", 10, { r24h: 4, turnoverEur: 2_000_000 });
  assert.equal(isLate(late), true);
  assert.equal(isLate(edge), true, "exactly 4% counts as late");
  assert.equal(isLate(calm), false);
  assert.equal(isLate({ r24h: null }), false, "unknown is not tagged late");
  const text = buildBrief({
    now: NOW, btc: null, candidates: [late, calm], positions: [], plans: new Map(),
    entriesAllowed: true, slotsFree: 2, budgetRemainingEur: 400
  });
  assert.match(text, /LATE-EUR .*tag=LATE\(24h \+6\.2%\)/);
  assert.match(text, /CALM-EUR .*tag=NOT_LATE/);
  assert.match(buildSystemPrompt(), /LATE means it already rose 4% or more in 24 h/);
});

test("the shortlist has a not-late-and-turning-up bucket that the length cap cannot cut", () => {
  const liquid = (symbol, overrides) => featureSet(symbol, 10, { turnoverEur: 2_000_000, r24h: 0, r3d: 0, r7d: 0, r1h: 0, fromHigh7d: -10, volumeRatio: 1, ...overrides });
  // 30 strong 3-day runners fill every other bucket; the quiet riser must still be listed.
  const runners = Array.from({ length: 30 }, (_, i) => liquid(`RUN${i}-EUR`, { r3d: 30 - i, r24h: 8, r4h: -1, volumeRatio: 3, fromHigh7d: -1 }));
  const quiet = liquid("QUIET-EUR", { r24h: 1, r4h: 1.4, rsi1h: 52, r3d: -2 });
  const tooHot = liquid("HOT-EUR", { r24h: 2, r4h: 3, rsi1h: 71, r3d: -1 });
  const falling = liquid("FALL-EUR", { r24h: 1, r4h: -2, rsi1h: 40, r3d: -3 });
  const picked = selectCandidates([...runners, quiet, tooHot, falling], { now: NOW }).map(({ symbol }) => symbol);
  assert.ok(picked.includes("QUIET-EUR"), "not late and turning up is on the shortlist");
  assert.ok(!picked.includes("HOT-EUR"), "an overbought riser (RSI 60 or more) is not added by this bucket");
  assert.ok(picked.length <= 26);
});

test("the push clause asks for the best candidate that is not LATE", () => {
  const text = buildBrief({
    now: NOW, btc: null, candidates: [], positions: [], plans: new Map(), entriesAllowed: true, slotsFree: 2,
    budgetRemainingEur: 400, tradeDrive: { scans: 3, minConfidence: 60 }
  });
  assert.match(text, /best candidate that is NOT tagged LATE/);
  assert.match(text, /only if nothing else is usable, and then say why/);
});

test("the brief states the market situation and the prompt asks for regime-aware profit management", async () => {
  const text = buildBrief({
    now: NOW, btc: null, candidates: [], positions: [], plans: new Map(), entriesAllowed: true, slotsFree: 2,
    budgetRemainingEur: 400, situation: { label: "MIXED", downPercent: 47, weakFrom: 55 }
  });
  assert.match(text, /Market situation: MIXED \(47% of liquid markets are down over 24h; WEAK from 55%\)\. .*do not lower targets/);
  assert.doesNotMatch(buildBrief({ now: NOW, btc: null, candidates: [], positions: [], plans: new Map(),
    entriesAllowed: true, slotsFree: 2, budgetRemainingEur: 400 }), /Market situation/);
  const prompt = buildSystemPrompt();
  assert.match(prompt, /do not lower a target/);
  assert.match(prompt, /raise the stop in steps with ADJUST and keep it at least 2\.5% under the current price/);
  assert.match(prompt, /stop_pct is measured from the entry price .*stop_pct -1\.4/);
  assert.match(prompt, /In a WEAK market protect profit earlier/);
  assert.doesNotMatch(prompt, /best part of the move is done, ADJUST/, "the old management sentence is gone");
  // The service sends the situation derived from the breadth it measured.
  let brief = "";
  const config = { ...CONFIG, pushPauseDownPercent: 55 };
  await serviceFixture({ breadthDownOf: 20, onBrief: (t) => { brief = t; }, config }).service.tick({ force: true });
  assert.match(brief, /Market situation: WEAK \(\d+% of liquid markets are down over 24h; WEAK from 55%\)/);
  await serviceFixture({ breadthDownOf: 5, onBrief: (t) => { brief = t; }, config }).service.tick({ force: true });
  assert.match(brief, /Market situation: STRONG/);
});

// ---- position facts (C) --------------------------------------------------------------------

test("position facts: peak since entry, drop from the peak, market move since entry and own verdicts", () => {
  const entryAt = new Date(NOW.getTime() - 5 * HOUR); // 07:00, so only candles from 08:00 count for the peak
  const at = (hoursAgo) => new Date(NOW.getTime() - hoursAgo * HOUR);
  const markets = Array.from({ length: 24 }, (_, i) => `M${i}-EUR`);
  const hourly = new Map([["AAA-EUR", [
    { timestamp: at(5), high: 110, close: 100 },   // the entry hour: a high before the purchase must be ignored
    { timestamp: at(3), high: 106, close: 105 },
    { timestamp: at(1), high: 104, close: 103 }
  ]], ...markets.map((symbol) => [symbol, [{ timestamp: at(5), high: 101, close: 100 }]])]);
  const features = markets.map((symbol) => featureSet(symbol, 101, { turnoverEur: 2_000_000 }));
  const facts = computePositionFacts({
    position: { symbol: "AAA-EUR", entry_price: 100, current_price: 103, created_at: entryAt.toISOString() },
    hourly, features, now: NOW,
    verdicts: [{ verdict: "EXIT", at: at(0.3) }, { verdict: "HOLD", at: at(0.8) }, { verdict: "HOLD", at: at(2) }]
  });
  assert.equal(Math.round(facts.peakPct * 100) / 100, 6, "the 110 high of the entry hour is ignored");
  assert.equal(Math.round(facts.belowPeakPct * 100) / 100, 2.83);
  assert.equal(facts.peakAgoHours, 3);
  assert.equal(Math.round(facts.marketMovePct * 100) / 100, 1);
  assert.equal(Math.round(facts.versusMarketPct * 100) / 100, 2);
  assert.equal(facts.verdicts.length, 2, "the last two verdicts only");
  assert.equal(computePositionFacts({ position: { symbol: "AAA-EUR", entry_price: 0, current_price: 1, created_at: "x" }, hourly, features, now: NOW }), null);
  const few = computePositionFacts({
    position: { symbol: "AAA-EUR", entry_price: 100, current_price: 103, created_at: entryAt.toISOString() },
    hourly, features: features.slice(0, 5), now: NOW
  });
  assert.equal(few.marketMovePct, null, "fewer than 20 liquid markets give no market comparison");
});

test("the position line shows stop and target as a distance from entry and the extra facts", () => {
  const position = { symbol: "AAA-EUR", strategy_version: AI, entry_price: 100, current_price: 104, created_at: new Date(NOW.getTime() - 4 * HOUR).toISOString() };
  const base = { now: NOW, btc: null, candidates: [], positions: [position], entriesAllowed: true, slotsFree: 2, budgetRemainingEur: 300 };
  const below = buildBrief({ ...base, plans: new Map([["AAA-EUR", { targetPrice: 107, stopPrice: 96.5, holdHours: 36 }]]),
    positionFacts: new Map([["AAA-EUR", { peakPct: 5.2, peakAgoHours: 1.5, belowPeakPct: 1.1, marketMovePct: 0.4, versusMarketPct: 3.6,
      verdicts: [{ verdict: "HOLD", at: new Date(NOW.getTime() - 20 * 60_000) }, { verdict: "EXIT", at: new Date(NOW.getTime() - 80 * 60_000) }] }]]) });
  assert.match(below, /AAA-EUR entry=100 now=104 pnl=\+4\.00% heldHours=4\.0 target=7\.0% above entry \(107\.000000\) stop=3\.5% below entry \(96\.500000\) \[your stop_pct is 3\.5; ADJUST only accepts a smaller number\] maxHoldHours=36/);
  assert.match(below, /peak=\+5\.2% \(about 1\.5h ago\), now 1\.1% below the peak; market since entry \+0\.4% \(you are \+3\.6 points versus the market\); your last verdicts: HOLD 20 min ago, EXIT 80 min ago/);
  const above = buildBrief({ ...base, plans: new Map([["AAA-EUR", { targetPrice: 107, stopPrice: 100.5, holdHours: 36 }]]) });
  assert.match(above, /stop=0\.5% above entry \(100\.500000\) \[your stop_pct is -0\.5;/);
  assert.doesNotMatch(above, /peak=/, "without facts the line stays short");
  assert.match(buildSystemPrompt(), /send the EXIT action now instead of a verdict only/);
});

test("a review sends the peak, the market move and the earlier verdicts of an open position", async () => {
  const position = { symbol: "AAA-EUR", strategy_version: AI, entry_price: 100, current_price: 101, amount: 1,
    created_at: new Date(NOW.getTime() - 3 * HOUR).toISOString() };
  const shadow = (verdict) => ({ type: "SHADOW", symbol: "AAA-EUR", status: verdict, detail: "x", price: 100, pnlPct: 0 });
  const runs = [
    { status: "COMPLETED", started_at: new Date(NOW.getTime() - 20 * 60_000), actions: [shadow("EXIT")] },
    { status: "COMPLETED", started_at: new Date(NOW.getTime() - 40 * 60_000), actions: [shadow("HOLD")] },
    { status: "COMPLETED", started_at: new Date(NOW.getTime() - 60 * 60_000), actions: [shadow("HOLD")] }
  ];
  let brief = "";
  await serviceFixture({ positions: [position], runs, onBrief: (text) => { brief = text; } }).service.tick({ force: true });
  assert.match(brief, /AAA-EUR entry=100 now=101 pnl=\+1\.00% heldHours=3\.0 target=8\.0% above entry/);
  assert.match(brief, /peak=\+1\.0% .*below the peak.*your last verdicts: EXIT 20 min ago, HOLD 40 min ago/);
  // A failing facts computation must never stop a review.
  const broken = { ...position, created_at: "not a date" };
  const result = await serviceFixture({ positions: [broken], runs, onBrief: () => {} }).service.tick({ force: true });
  assert.equal(result.status, "COMPLETED");
});

// Observation of the other strategies' positions (2026-12-21): recorded for learning, never traded.
const otherPosition = (overrides = {}) => ({ symbol: "AAA-EUR", strategy_version: "3.5.1-trend-pullback",
  entry_price: 100, current_price: 97, amount: 1.5, created_at: new Date(NOW.getTime() - 5 * HOUR).toISOString(), ...overrides });

test("verdicts on positions of other strategies are recorded as OBSERVE items and never become signals", () => {
  const observed = new Map([["AAA-EUR", { entryPrice: 100, strategyVersion: "3.5.1-trend-pullback" }]]);
  const result = validateModelOutput(reply([], { positions: [
    { symbol: "AAA-EUR", verdict: "exit", reason: "The whole market is turning down." },
    { symbol: "AAA-EUR", verdict: "HOLD", reason: "duplicate is ignored" },
    { symbol: "BBB-EUR", verdict: "EXIT", reason: "not held by anyone is ignored" },
    { symbol: "HELD-EUR", verdict: "HOLD", reason: "own position still a SHADOW item" }
  ] }), ctx({ observed, prices: new Map([["AAA-EUR", 97], ["BBB-EUR", 50], ["HELD-EUR", 10]]) }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.signals, [], "an observation must never create a sell signal");
  const items = result.actions.filter(({ type }) => type === "OBSERVE");
  assert.deepEqual(items, [{
    type: "OBSERVE", symbol: "AAA-EUR", status: "EXIT", detail: "The whole market is turning down.",
    price: 97, pnlPct: -3, strategyVersion: "3.5.1-trend-pullback"
  }]);
  assert.equal(result.actions.filter(({ type }) => type === "SHADOW").length, 1, "the AI Trader's own position keeps its SHADOW item");
  // Without observed positions nothing changes: an unknown symbol is still ignored.
  assert.equal(validateModelOutput(reply([], { positions: [{ symbol: "AAA-EUR", verdict: "EXIT" }] }), ctx())
    .actions.filter(({ type }) => type === "OBSERVE").length, 0);
});

test("the brief lists the other strategies' positions with their own rules, and the prompt asks for a verdict on them", () => {
  const text = buildBrief({
    now: NOW, btc: null, candidates: [], positions: [otherPosition()], plans: new Map(),
    entriesAllowed: true, slotsFree: 5, budgetRemainingEur: 500
  });
  assert.match(text, /Positions of other strategies \(observation only: you cannot trade them/);
  assert.match(text, /AAA-EUR \[Trend Pullback: 4% trailing stop .*profit floor.*\] entry=100 now=97 pnl=-3\.00% heldHours=5\.0/);
  assert.doesNotMatch(buildBrief({ now: NOW, btc: null, candidates: [], positions: [], plans: new Map(),
    entriesAllowed: true, slotsFree: 5, budgetRemainingEur: 500 }), /Positions of other strategies/);
  const prompt = buildSystemPrompt();
  assert.match(prompt, /EVERY position listed under 'Positions of other strategies'/);
  assert.match(prompt, /you can never trade them/);
  assert.match(AI_TRADER_PROMPT_VERSION, /phase/);
});

test("a review stores OBSERVE verdicts for the other strategies' positions, with the strategy, and keeps them out of the activity list", async () => {
  const position = otherPosition();
  const text = JSON.stringify({ market_view: "falling", actions: [], positions: [
    { symbol: "AAA-EUR", verdict: "EXIT", reason: "Market is rolling over." }] });
  let brief = "";
  const fixture = serviceFixture({ positions: [position], text, onBrief: (value) => { brief = value; } });
  const result = await fixture.service.tick({ force: true });
  assert.equal(result.status, "COMPLETED");
  assert.match(brief, /Positions of other strategies/);
  const { run, signals } = fixture.stored[0];
  assert.deepEqual(signals, [], "observing never produces a signal");
  const observed = run.actions.filter(({ type }) => type === "OBSERVE");
  assert.equal(observed.length, 1);
  assert.deepEqual([observed[0].symbol, observed[0].status, observed[0].strategyVersion], ["AAA-EUR", "EXIT", "3.5.1-trend-pullback"]);
  assert.equal(run.reviewContext.observedPositions, 1);
  // The activity panel keeps its actions; observations have their own place.
  const status = await serviceFixture({ positions: [position], runs: [{ ...run, started_at: NOW, actions: run.actions }] }).service.readStatus();
  assert.equal(status.recentRuns[0].actions.some(({ type }) => type === "OBSERVE"), false);
});

// ---- market phase ------------------------------------------------------------------------------------

test("the model states a market phase: it is validated, stored with the review and shown in the status", async () => {
  const phased = (phase) => JSON.stringify({ market_view: "late-stage rally, 4h fading", market_phase: phase, actions: [], next_review_minutes: 60 });
  const ok = validateModelOutput(phased("late"), { prices: new Map(), occupied: new Set(), plans: new Map(), entryPrices: new Map(), entriesAllowed: true, slotsFree: 5, now: NOW, validForMs: 60_000, minConfidence: 60 });
  assert.equal(ok.marketPhase, "LATE", "case and spelling are normalised");
  const risk = validateModelOutput(phased("risk-off"), { prices: new Map(), occupied: new Set(), plans: new Map(), entryPrices: new Map(), entriesAllowed: true, slotsFree: 5, now: NOW, validForMs: 60_000, minConfidence: 60 });
  assert.equal(risk.marketPhase, "RISK_OFF");
  const bad = validateModelOutput(phased("panic"), { prices: new Map(), occupied: new Set(), plans: new Map(), entryPrices: new Map(), entriesAllowed: true, slotsFree: 5, now: NOW, validForMs: 60_000, minConfidence: 60 });
  assert.equal(bad.marketPhase, null, "an unknown word is no phase");
  assert.match(buildSystemPrompt(), /market_phase/);
  assert.match(buildSystemPrompt(), /RISK_OFF = broad weakness/);
  const fixture = serviceFixture({ breadthDownOf: 4, text: phased("LATE") });
  await fixture.service.tick({ force: true });
  assert.equal(fixture.stored[0].run.reviewContext.marketPhase, "LATE");
  const noPhase = serviceFixture({ breadthDownOf: 4, text: JSON.stringify({ market_view: "x", actions: [], next_review_minutes: 60 }) });
  await noPhase.service.tick({ force: true });
  assert.equal(noPhase.stored[0].run.reviewContext.marketPhase, null, "a missing phase is stored as unknown");
  const withHistory = serviceFixture({ breadthDownOf: 4, phaseRows: [
    { started_at: new Date(NOW.getTime() - 10 * 60_000), market_view: "falling", market_phase: "RISK_OFF" },
    { started_at: new Date(NOW.getTime() - 70 * 60_000), market_view: "stalling", market_phase: "LATE" },
    { started_at: new Date(NOW.getTime() - 130 * 60_000), market_view: "fine", market_phase: "OK" }] });
  const status = (await withHistory.service.readStatus()).marketPhase;
  assert.deepEqual([status.phase, status.fresh, status.pushOff, status.restrictedStrategies], ["RISK_OFF", true, true, ["3.5.1-trend-pullback", "3.6.0-squeeze-breakout"]]);
  assert.deepEqual(status.changes.map((item) => item.phase), ["RISK_OFF", "LATE", "OK"]);
  assert.equal((await serviceFixture({ breadthDownOf: 4 }).service.readStatus()).marketPhase.phase, null, "unknown before the first review");
});

test("the experiment push is off after a LATE or RISK_OFF review, but the model may still buy by itself", async () => {
  const quiet = Array.from({ length: 3 }, (_, i) => ({ status: "COMPLETED", started_at: new Date(NOW.getTime() - (i + 1) * 900_000), actions: [{ type: "BUY", status: "REJECTED" }] }));
  const config = { ...CONFIG, pushPauseDownPercent: 55, weakBlockDownPercent: 0, forceAfterScans: 3 };
  const run = async (phaseRows) => {
    let brief = "";
    const fixture = serviceFixture({ runs: quiet, breadthDownOf: 4, config, phaseRows, onBrief: (text) => { brief = text; } });
    await fixture.service.tick({ force: true });
    return { brief, fixture };
  };
  const recent = (phase, minutesAgo = 15) => [{ started_at: new Date(NOW.getTime() - minutesAgo * 60_000), market_view: "v", market_phase: phase }];
  const base = await run([]);
  assert.match(base.brief, /Experiment: your last 3 reviews bought nothing/, "unknown phase: the push works as before");
  assert.equal((await run(recent("OK"))).brief.includes("Experiment:"), true, "OK keeps the push on");
  for (const phase of ["LATE", "RISK_OFF"]) {
    const off = await run(recent(phase));
    assert.equal(off.brief.includes("Experiment:"), false, phase + ": no push clause");
    assert.match(off.brief, new RegExp("Your previous market_phase was " + phase + ": the experiment push is off"));
    const info = off.fixture.stored[0].run.actions.find((a) => a.type === "PUSH");
    assert.match(info.detail, new RegExp("Push off: market phase " + phase));
    assert.equal(off.fixture.stored[0].run.reviewContext.push.phaseOff, true);
    assert.equal(off.fixture.stored[0].signals.length, 1, "the model may still buy by itself");
  }
  assert.equal((await run(recent("LATE", 50))).brief.includes("Experiment:"), true, "a phase older than 45 minutes is ignored");
});

test("a restart restores the push pause from the stored reviews instead of ending it", () => {
  const T = NOW.getTime();
  const row = (minutesAgo, paused, down24) => ({ started_at: new Date(T - minutesAgo * 60_000).toISOString(), push_paused: String(paused), down24: String(down24) });
  // 2026-12-22 20:11 to 20:54: paused, 24 h breadth fell from 56 to 16 percent; the review at 20:33 was the first below 55.
  const rows = [row(0, true, 16), row(21, true, 19), row(43, true, 56), row(75, true, 77)];
  const restored = restorePushGateState(rows, { pausePercent: 55 });
  assert.deepEqual(restored, { paused: true, belowSinceMs: T - 21 * 60_000 });
  const state = createPushGateState();
  Object.assign(state, restored);
  const breadth = { markets: 43, h24: { count: 43, downPercent: 12 } };
  assert.equal(evaluatePushGate(state, { breadth, pausePercent: 55, nowMs: T + 30 * 60_000 }).paused, true, "still inside the three hours");
  assert.equal(evaluatePushGate(state, { breadth, pausePercent: 55, nowMs: T - 21 * 60_000 + 3 * 3_600_000 + 1 }).paused, false, "three hours after the first review below the limit");
  assert.deepEqual(restorePushGateState([row(0, true, 70)], { pausePercent: 55 }), { paused: true, belowSinceMs: null }, "still at or above the limit");
  assert.deepEqual(restorePushGateState([row(0, false, 20)], { pausePercent: 55 }), { paused: false, belowSinceMs: null });
  assert.equal(restorePushGateState([{ started_at: new Date(T).toISOString(), down24: "20" }], { pausePercent: 55 }), null, "an old review without the flag changes nothing");
  assert.equal(restorePushGateState([], { pausePercent: 55 }), null);
  assert.equal(restorePushGateState(rows, { pausePercent: 0 }), null, "gate switched off");
});

test("the push waits while three open AI positions are not yet 1% up, and the model is still asked", async () => {
  const runs = Array.from({ length: 3 }, (_, i) => ({ status: "COMPLETED", started_at: new Date(NOW.getTime() - (i + 1) * 3_600_000), actions: [{ type: "BUY", status: "REJECTED" }] }));
  const held = (symbol, entry_price) => ({ symbol, strategy_version: "4.0.0-ai-trader", entry_price, amount: 1, current_price: 100, created_at: new Date(NOW.getTime() - 3_600_000).toISOString() });
  const run = async (positions, pushMaxUnproven = 3) => {
    let brief = "";
    const config = { ...CONFIG, pushPauseDownPercent: 0, weakBlockDownPercent: 0, forceAfterScans: 3, pushMaxUnproven };
    const fixture = serviceFixture({ runs, positions, config, onBrief: (text) => { brief = text; } });
    await fixture.service.tick({ force: true });
    return { brief, fixture };
  };
  const flat = [held("B1-EUR", 100), held("B2-EUR", 100), held("B3-EUR", 99.5)];
  const waiting = await run(flat);
  assert.doesNotMatch(waiting.brief, /Experiment: your last/);
  assert.equal(waiting.fixture.calls(), 1);
  assert.match(waiting.fixture.stored[0].run.actions.find((a) => a.type === "PUSH").detail, /Push waiting: 3 open AI positions are below \+1%/);
  assert.equal(waiting.fixture.stored[0].run.reviewContext.push.held, true);
  assert.equal((await waiting.fixture.service.readStatus()).pushGate.held, true);
  assert.match((await run(flat.slice(0, 2))).brief, /Experiment: your last/, "two unproven: the push stays");
  assert.match((await run([flat[0], flat[1], held("B3-EUR", 98)])).brief, /Experiment: your last/, "a position 2% up is proven");
  assert.match((await run(flat, 0)).brief, /Experiment: your last/, "0 switches the rule off");
});

test("the proof-first setting defaults to 3 and rejects nonsense", () => {
  const env = { AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli" };
  assert.equal(readAiTraderConfig(env).pushMaxUnproven, 3);
  assert.equal(readAiTraderConfig({ ...env, AI_TRADER_PUSH_MAX_UNPROVEN: "0" }).pushMaxUnproven, 0);
  assert.equal(readAiTraderConfig({ ...env, AI_TRADER_PUSH_MAX_UNPROVEN: "99" }).enabled, false);
});

test("news headlines are stored with the run, never shown to the model, and a failing collector changes nothing", async () => {
  let brief = "";
  const item = { symbol: "AAA-EUR", via: "ticker", source: "coindesk", title: "AAA mainnet goes live", publishedAt: "2026-12-30T10:00:00.000Z", ageMin: 30 };
  const withNews = serviceFixture({ onBrief: (text) => { brief = text; }, newsCollector: { collect: async () => ({ fetchedAt: "x", feeds: [], matched: [item] }) } });
  await withNews.service.tick();
  assert.deepEqual(withNews.stored[0].run.reviewContext.news.matched, [item]);
  assert.equal(brief.includes("mainnet"), false);
  const broken = serviceFixture({ newsCollector: { collect: async () => null } });
  const result = await broken.service.tick();
  assert.equal(result.status, "COMPLETED");
  assert.equal(broken.stored[0].run.reviewContext.news, null);
  const status = await withNews.service.readStatus();
  assert.deepEqual([status.newsLog.feedsTotal, status.newsLog.matched, status.newsLog.headlines[0].symbol], [0, 1, "AAA-EUR"]);
  assert.equal((await serviceFixture().service.readStatus()).newsLog, null, "no collector, no news row");
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli" }).newsLog, true);
  assert.equal(readAiTraderConfig({ AI_TRADER_ENABLED: "true", AI_TRADER_PROVIDER: "claude-cli", AI_TRADER_NEWS_LOG: "false" }).newsLog, false);
});

test("the news experiment: the news arm shows headlines for coins in the brief and tags the buy, the control arm shows nothing", async () => {
  const headline = { symbol: "AAA-EUR", via: "ticker", source: "coindesk", title: "AAA mainnet goes live", publishedAt: "2026-12-30T10:00:00.000Z", ageMin: 30 };
  const other = { symbol: "ZZZ-EUR", via: "ticker", source: "decrypt", title: "ZZZ unrelated coin news", publishedAt: "2026-12-30T10:00:00.000Z", ageMin: 10 };
  const collector = { collect: async () => ({ fetchedAt: "x", feeds: [{ source: "coindesk", ok: true, items: 1 }], matched: [headline, other] }) };
  const reply = JSON.stringify({ market_view: "calm", actions: [{ ...buy(), news_used: true }], next_review_minutes: 60 });
  let seen = "";
  const news = serviceFixture({ text: reply, newsCollector: collector, pickNewsArm: () => true, onBrief: (text) => { seen = text; } });
  await news.service.tick();
  assert.match(seen, /AAA-EUR \[(LATE|NOT_LATE)\] coindesk, 30 min ago: AAA mainnet goes live/);
  assert.equal(seen.includes("ZZZ unrelated"), false, "headlines are limited to coins in the brief");
  assert.match(news.stored[0].signals[0].thesis, /^\[news\] /);
  assert.deepEqual([news.stored[0].run.reviewContext.news.arm, news.stored[0].run.reviewContext.news.shown], ["NEWS", 1]);
  assert.equal(news.stored[0].run.actions.find((a) => a.type === "BUY").newsUsed, true);
  let seenControl = "";
  const control = serviceFixture({ text: reply, newsCollector: collector, pickNewsArm: () => false, onBrief: (text) => { seenControl = text; } });
  await control.service.tick();
  assert.equal(seenControl.includes("mainnet"), false);
  assert.equal(seenControl.includes("How to use the news"), false);
  assert.doesNotMatch(control.stored[0].signals[0].thesis, /\[news\]/);
  assert.equal(control.stored[0].run.reviewContext.news.arm, "CONTROL");
});

test("the status carries the stored news after a restart and the experiment summary", async () => {
  const latest = { started_at: "2026-12-30T21:04:27.000Z", news: { arm: "NEWS", shown: 2, feeds: [{ ok: true }, { ok: true }, { ok: false }], matched: [{ symbol: "SOL-EUR", title: "t", source: "decrypt", ageMin: 5 }] } };
  const rows = Array.from({ length: 12 }, (_, i) => ({ symbol: "AAA-EUR", bought_at: "2026-12-30T22:00:00Z", eur: 100, pnl: i % 2 ? 2 : -1, thesis: "[news] x", arm: "NEWS", shown: 1 }));
  const fixture = serviceFixture({ newsCollector: { collect: async () => null }, latestNews: latest, newsOutcomes: rows });
  const status = await fixture.service.readStatus();
  assert.deepEqual([status.newsLog.arm, status.newsLog.feedsOk, status.newsLog.feedsTotal, status.newsLog.matched], ["NEWS", 2, 3, 1]);
  assert.equal(status.newsLog.experiment.used.closed, 12);
  assert.equal(status.newsLog.show, "alternate");
});
