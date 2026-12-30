import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  BitvavoPrivateError,
  createBitvavoPrivateClient,
  isLiveCredentialFormatValid
} from "../src/services/bitvavo-private-client.mjs";
import { createLiveExecutor } from "../src/services/live-execution.mjs";
import {
  buildTradingModeView,
  LIVE_CONFIRMATION_PHRASE,
  liveStartBlockers,
  validateTradingModeRequest
} from "../src/services/trading-mode.mjs";
import { createTradingModeService, TradingModeError } from "../src/services/trading-mode-service.mjs";
import {
  createPaperTradingService,
  createPositionExitIdempotencyKey
} from "../src/services/paper-trading-service.mjs";
import { PAPER_STRATEGIES } from "../src/services/paper-strategy-engine.mjs";

const KEY = "k".repeat(32);
const SECRET = "s".repeat(48);
const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const ORDER_ID = "22222222-2222-4222-8222-222222222222";

function jsonResponse(payload, status = 200) {
  return { status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(payload) };
}

// ---- Bitvavo private client ----

test("private client signs every request with HMAC-SHA256 and never exposes the secret", async () => {
  const calls = [];
  const client = createBitvavoPrivateClient({
    apiKey: KEY, apiSecret: SECRET, operatorId: 7, now: () => 1_700_000_000_000,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return jsonResponse({
        orderId: ORDER_ID, clientOrderId: CLIENT_ID, market: "BTC-EUR", side: "buy",
        status: "filled", filledAmount: "0.0005", filledAmountQuote: "25", feePaid: "0.0625", feeCurrency: "EUR"
      });
    }
  });
  const order = await client.placeMarketBuy({ market: "BTC-EUR", amountQuoteEur: 25.019, clientOrderId: CLIENT_ID });
  const { url, options } = calls[0];
  assert.equal(url, "https://api.bitvavo.com/v2/order");
  assert.equal(options.method, "POST");
  const body = JSON.parse(options.body);
  assert.deepEqual(body, {
    market: "BTC-EUR", side: "buy", orderType: "market", amountQuote: "25.01",
    clientOrderId: CLIENT_ID, operatorId: 7
  });
  const expected = createHmac("sha256", SECRET)
    .update(`1700000000000POST/v2/order${options.body}`).digest("hex");
  assert.equal(options.headers["Bitvavo-Access-Signature"], expected);
  assert.equal(options.headers["Bitvavo-Access-Key"], KEY);
  assert.equal(JSON.stringify(options.headers).includes(SECRET), false);
  assert.equal(order.filledAmount, 0.0005);
  assert.equal(order.feeCurrency, "EUR");
});

test("private client floors sell amounts and flags ambiguous mutations", async () => {
  let sent;
  const client = createBitvavoPrivateClient({
    apiKey: KEY, apiSecret: SECRET,
    fetchImpl: async (_url, options) => {
      sent = JSON.parse(options.body);
      throw Object.assign(new Error("boom " + SECRET), { name: "TimeoutError" });
    }
  });
  await assert.rejects(
    client.placeMarketSell({ market: "ETH-EUR", amountBase: 0.123456789, clientOrderId: CLIENT_ID }),
    (error) => {
      assert.ok(error instanceof BitvavoPrivateError);
      assert.equal(error.code, "EXCHANGE_TIMEOUT");
      assert.equal(error.outcomeUnknown, true);
      assert.equal(String(error.message).includes(SECRET), false);
      return true;
    }
  );
  assert.equal(sent.amount, "0.12345678");
});

test("private client maps exchange rejections without copying exchange text", async () => {
  const client = createBitvavoPrivateClient({
    apiKey: KEY, apiSecret: SECRET,
    fetchImpl: async () => jsonResponse({ errorCode: 216, error: "insufficient balance for key " + KEY }, 400)
  });
  await assert.rejects(client.getBalances(), (error) => {
    assert.equal(error.code, "EXCHANGE_REQUEST_REJECTED");
    assert.equal(error.exchangeCode, 216);
    assert.equal(error.outcomeUnknown, false);
    assert.equal(error.message.includes(KEY), false);
    return true;
  });
  assert.equal(isLiveCredentialFormatValid("short", SECRET), false);
  assert.throws(() => createBitvavoPrivateClient({ apiKey: "x", apiSecret: "y" }), TypeError);
});

test("private client reads balances and market rules", async () => {
  const client = createBitvavoPrivateClient({
    apiKey: KEY, apiSecret: SECRET,
    fetchImpl: async (url) => url.includes("/balance")
      ? jsonResponse([{ symbol: "EUR", available: "123.45", inOrder: "0" }])
      : jsonResponse([{
        market: "BTC-EUR", status: "trading", orderTypes: ["market", "limit"],
        minOrderInQuoteAsset: "5", minOrderInBaseAsset: "0.0001"
      }])
  });
  assert.equal((await client.getBalances("EUR")).get("EUR").available, 123.45);
  const rules = await client.getMarketRules("BTC-EUR");
  assert.equal(rules.tradable, true);
  assert.equal(rules.minOrderInQuoteAsset, 5);
});

// ---- trading mode ----

test("anything but an exact LIVE row is PAPER", () => {
  assert.equal(buildTradingModeView(null).mode, "PAPER");
  assert.equal(buildTradingModeView({ mode: "live" }).mode, "PAPER");
  assert.equal(buildTradingModeView({ mode: "LIVE", created_at: "2026-12-19T10:00:00Z" }).mode, "LIVE");
});

test("starting LIVE needs the typed phrase, the acknowledgement and a sane amount", () => {
  const base = { mode: "LIVE", confirmation: LIVE_CONFIRMATION_PHRASE, acknowledgeRisk: true };
  assert.equal(validateTradingModeRequest(base).capitalEur, null);
  assert.equal(validateTradingModeRequest({ ...base, capitalEur: 100 }).capitalEur, 100);
  assert.equal(validateTradingModeRequest({ ...base, resetLivePortfolio: true }).resetLivePortfolio, true);
  for (const bad of [
    { ...base, confirmation: "start live trading" },
    { ...base, acknowledgeRisk: false },
    { ...base, capitalEur: 5 },
    { ...base, capitalEur: 1_000_000 },
    { ...base, capitalEur: "100" },
    { ...base, capitalEur: 100.123 },
    { ...base, extra: true },
    { mode: "BOTH" }
  ]) {
    assert.throws(() => validateTradingModeRequest(bad), { name: "TradingModeValidationError" });
  }
  assert.equal(validateTradingModeRequest({ mode: "PAPER" }).mode, "PAPER");
});

test("live start blockers list every missing precondition", () => {
  assert.deepEqual(liveStartBlockers({
    liveTradingEnabled: true, exchangeConfigured: true, exchangeReachable: true,
    unresolvedLiveOrders: 0, emergencyState: "NORMAL"
  }), []);
  const codes = liveStartBlockers({
    liveTradingEnabled: false, exchangeConfigured: false, exchangeReachable: null,
    unresolvedLiveOrders: 2, emergencyState: "EMERGENCY_STOP"
  }).map(({ code }) => code);
  assert.deepEqual(codes, [
    "EXCHANGE_NOT_CONFIGURED", "UNRESOLVED_LIVE_ORDERS", "EMERGENCY_STOP_ACTIVE"
  ]);
});

function makeModeRepository({ mode = null, funded = false, openPositions = 0, unresolved = 0 } = {}) {
  const switched = [];
  return {
    switched,
    readTradingMode: async () => mode ? { mode, created_at: "2026-12-19T10:00:00Z", changed_by: "op" } : null,
    readLiveSummary: async () => ({
      portfolioId: "p", startingBalance: funded ? 100 : 0, availableBalance: funded ? 100 : 0,
      portfolioValue: funded ? 100 : 0, openPositions, trades: 0
    }),
    countUnresolvedLiveOrders: async () => unresolved,
    readEmergencyStatus: async () => "NORMAL",
    switchTradingMode: async (change) => { switched.push(change); return { mode: change.mode, funded: change.capitalEur !== null }; }
  };
}

const LIVE_CONFIG = { enabled: true, maxCapitalEur: 250, maxOrderEur: 50 };
const richExchange = (eur) => ({ getBalances: async () => new Map([["EUR", { available: eur, inOrder: 0 }]]) });
const quiet = { warn() {}, error() {}, info() {} };

test("going live takes over the Bitvavo balance, capped by the configured maximum", async () => {
  const repository = makeModeRepository();
  const service = createTradingModeService({ repository, exchange: richExchange(400), config: LIVE_CONFIG, logger: quiet });
  const request = validateTradingModeRequest(
    { mode: "LIVE", confirmation: LIVE_CONFIRMATION_PHRASE, acknowledgeRisk: true });
  await service.switchMode(request, "operator");
  assert.equal(repository.switched[0].capitalEur, 250);
  assert.equal(repository.switched[0].changedBy, "operator");
});

test("going live refuses more than the account holds, a disabled flag and unreconciled orders", async () => {
  const request = validateTradingModeRequest(
    { mode: "LIVE", confirmation: LIVE_CONFIRMATION_PHRASE, acknowledgeRisk: true, capitalEur: 200 });
  const tooRich = createTradingModeService({
    repository: makeModeRepository(), exchange: richExchange(150), config: LIVE_CONFIG, logger: quiet });
  await assert.rejects(tooRich.switchMode(request, "op"), { code: "LIVE_CAPITAL_TOO_HIGH" });
  const disabled = createTradingModeService({
    repository: makeModeRepository(), exchange: null, config: { enabled: false }, logger: quiet });
  await assert.rejects(disabled.switchMode(request, "op"), { code: "EXCHANGE_NOT_CONFIGURED" });
  const unresolved = createTradingModeService({
    repository: makeModeRepository({ unresolved: 1 }), exchange: richExchange(500), config: LIVE_CONFIG, logger: quiet });
  await assert.rejects(unresolved.switchMode(request, "op"), { code: "UNRESOLVED_LIVE_ORDERS" });
});

test("a funded live portfolio resumes without new capital; a reset re-reads the balance", async () => {
  const repository = makeModeRepository({ funded: true });
  const service = createTradingModeService({ repository, exchange: richExchange(80), config: LIVE_CONFIG, logger: quiet });
  const base = { mode: "LIVE", confirmation: LIVE_CONFIRMATION_PHRASE, acknowledgeRisk: true };
  await service.switchMode(validateTradingModeRequest(base), "op");
  assert.equal(repository.switched[0].capitalEur, null);
  await service.switchMode(validateTradingModeRequest({ ...base, resetLivePortfolio: true }), "op");
  assert.equal(repository.switched[1].capitalEur, 80);
  assert.equal(repository.switched[1].resetLivePortfolio, true);
});

test("switching back to paper is always allowed; the repository guards open live positions", async () => {
  const repository = makeModeRepository({ mode: "LIVE", funded: true, openPositions: 1 });
  repository.switchTradingMode = async () => {
    throw Object.assign(new Error("x"), { code: "LIVE_POSITIONS_OPEN" });
  };
  const service = createTradingModeService({ repository, exchange: null, config: { enabled: false }, logger: quiet });
  await assert.rejects(service.switchMode(validateTradingModeRequest({ mode: "PAPER" }), "op"),
    (error) => error instanceof TradingModeError && error.code === "LIVE_POSITIONS_OPEN");
  const status = await service.status();
  assert.equal(status.mode, "LIVE");
  assert.equal(status.liveInactive, true);
});

// ---- live executor ----

function makeExchange(overrides = {}) {
  const calls = [];
  const exchange = {
    calls,
    getMarketRules: async () => ({ tradable: true, minOrderInQuoteAsset: 5, minOrderInBaseAsset: 0.0001 }),
    getBalances: async (symbol) => new Map([[symbol, { available: symbol === "EUR" ? 1000 : 2, inOrder: 0 }]]),
    placeMarketBuy: async (input) => {
      calls.push(["buy", input]);
      return { orderId: ORDER_ID, status: "filled", filledAmount: 0.5, filledAmountQuote: 50, feePaid: 0.125, feeCurrency: "EUR" };
    },
    placeMarketSell: async (input) => {
      calls.push(["sell", input]);
      return { orderId: ORDER_ID, status: "filled", filledAmount: input.amountBase, filledAmountQuote: 120, feePaid: 0.3, feeCurrency: "EUR" };
    },
    getOrder: async () => { throw new Error("not expected"); },
    findOrderByClientId: async () => null,
    ...overrides
  };
  return exchange;
}

function makeLog() {
  const entries = [];
  return {
    entries,
    begin: async (order) => entries.push({ begin: order }),
    update: async (id, fields) => entries.push({ id, ...fields })
  };
}

test("a live BUY books the real fill, caps the order size and logs before and after", async () => {
  const exchange = makeExchange();
  const orderLog = makeLog();
  const executor = createLiveExecutor({ exchange, orderLog, maxOrderEur: 40, logger: quiet });
  const result = await executor.buy({
    portfolioId: "p", symbol: "BTC-EUR", notionalEur: 90, marketPrice: 99, clientOrderId: CLIENT_ID });
  assert.equal(result.ok, true);
  assert.equal(exchange.calls[0][1].amountQuoteEur, 40);
  assert.equal(Number(result.quote.execution_price), 100);
  assert.equal(Number(result.quote.amount), 0.5);
  assert.equal(Number(result.quote.fee), 0.125);
  assert.equal(Number(result.quote.cash_required), 50.125);
  assert.equal(Number(result.quote.slippage), 0.5);
  assert.equal(orderLog.entries[0].begin.side, "BUY");
  assert.equal(orderLog.entries.at(-1).status, "FILLED_UNBOOKED");
  assert.equal(orderLog.entries.at(-1).resolved, false);
});

test("a live BUY below the exchange minimum or without balance sends no order", async () => {
  const exchange = makeExchange({ getBalances: async () => new Map([["EUR", { available: 3, inOrder: 0 }]]) });
  const executor = createLiveExecutor({ exchange, orderLog: makeLog(), maxOrderEur: 40, logger: quiet });
  const tiny = await executor.buy({ portfolioId: "p", symbol: "BTC-EUR", notionalEur: 4, marketPrice: 1, clientOrderId: CLIENT_ID });
  assert.equal(tiny.reason, "LIVE_ORDER_TOO_SMALL");
  const poor = await executor.buy({ portfolioId: "p", symbol: "BTC-EUR", notionalEur: 10, marketPrice: 1, clientOrderId: CLIENT_ID });
  assert.equal(poor.reason, "INSUFFICIENT_FUNDS");
  assert.equal(exchange.calls.length, 0);
});

test("an order with an unknown outcome stays unresolved and fails closed", async () => {
  const exchange = makeExchange({
    placeMarketBuy: async () => { throw new BitvavoPrivateError("EXCHANGE_TIMEOUT", "t", { outcomeUnknown: true }); },
    findOrderByClientId: async () => { throw new BitvavoPrivateError("EXCHANGE_UNAVAILABLE", "u"); }
  });
  const orderLog = makeLog();
  const executor = createLiveExecutor({ exchange, orderLog, maxOrderEur: 40, logger: quiet });
  const result = await executor.buy({ portfolioId: "p", symbol: "BTC-EUR", notionalEur: 10, marketPrice: 1, clientOrderId: CLIENT_ID });
  assert.equal(result.ok, false);
  assert.equal(result.code, "ORDER_OUTCOME_UNKNOWN");
  assert.equal(orderLog.entries.at(-1).status, "UNKNOWN");
  assert.equal(orderLog.entries.at(-1).resolved, false);
});

test("a timeout is recovered when the exchange shows the order", async () => {
  const exchange = makeExchange({
    placeMarketBuy: async () => { throw new BitvavoPrivateError("EXCHANGE_TIMEOUT", "t", { outcomeUnknown: true }); },
    findOrderByClientId: async () => ({
      orderId: ORDER_ID, status: "filled", filledAmount: 1, filledAmountQuote: 10, feePaid: 0.02, feeCurrency: "EUR" })
  });
  const executor = createLiveExecutor({ exchange, orderLog: makeLog(), maxOrderEur: 40, logger: quiet });
  const result = await executor.buy({ portfolioId: "p", symbol: "BTC-EUR", notionalEur: 10, marketPrice: 10, clientOrderId: CLIENT_ID });
  assert.equal(result.ok, true);
});

test("a rejected order is resolved and books nothing", async () => {
  const exchange = makeExchange({
    placeMarketBuy: async () => { throw new BitvavoPrivateError("EXCHANGE_REQUEST_REJECTED", "r", { exchangeCode: 216 }); }
  });
  const orderLog = makeLog();
  const executor = createLiveExecutor({ exchange, orderLog, maxOrderEur: 40, logger: quiet });
  const result = await executor.buy({ portfolioId: "p", symbol: "BTC-EUR", notionalEur: 10, marketPrice: 1, clientOrderId: CLIENT_ID });
  assert.equal(result.ok, false);
  assert.equal(orderLog.entries.at(-1).status, "REJECTED");
  assert.equal(orderLog.entries.at(-1).resolved, true);
});

test("a live SELL books net proceeds and realized P&L; a balance shortfall is refused", async () => {
  const exchange = makeExchange();
  const executor = createLiveExecutor({ exchange, orderLog: makeLog(), maxOrderEur: 40, logger: quiet });
  const sold = await executor.sell({
    portfolioId: "p", symbol: "BTC-EUR", positionAmount: "1", entryCostBasis: "100", marketPrice: 121, clientOrderId: CLIENT_ID });
  assert.equal(sold.ok, true);
  assert.equal(Number(sold.quote.net_proceeds), 119.7);
  assert.equal(Number(sold.quote.realized_pnl), 19.7);

  const short = makeExchange({ getBalances: async (s) => new Map([[s, { available: 0.4, inOrder: 0 }]]) });
  const refused = await createLiveExecutor({ exchange: short, orderLog: makeLog(), maxOrderEur: 40, logger: quiet })
    .sell({ portfolioId: "p", symbol: "BTC-EUR", positionAmount: "1", entryCostBasis: "100", marketPrice: 121, clientOrderId: CLIENT_ID });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "EXCHANGE_BALANCE_MISMATCH");
  assert.equal(short.calls.length, 0);
});

// ---- paper-trading service in LIVE mode ----

const NOW = new Date("2026-01-01T12:00:00.000Z");
const PORTFOLIO_ID = "00000000-0000-4000-8000-000000000001";
const DECISION_ID = "00000000-0000-4000-8000-000000000002";
const VERSION = "3.4.0-deep-dip";
const STRATEGY = PAPER_STRATEGIES.find(({ version }) => version === VERSION);

function makeLiveRepository({ mode = "LIVE", unresolved = [], positions = [] } = {}) {
  const log = { modes: [], booked: [], buys: [], audit: [] };
  const state = { availableBalance: "100", portfolioValue: "100", peakValue: "100", dailyStartValue: "100", openPositions: 0, startingBalance: "100" };
  return {
    log,
    withTransaction: (operation) => operation({}),
    tryAcquireRunLock: async () => true,
    getAgentStatus: async () => ({ status: "ACTIVE" }),
    readTradingMode: async () => ({ mode, created_at: NOW }),
    getSystemPortfolio: async (_client, requestedMode) => {
      log.modes.push(requestedMode);
      return { status: "READY", portfolio: { id: PORTFOLIO_ID, starting_balance: "100", available_balance: "100", portfolio_value: "100" } };
    },
    listUnresolvedLiveOrderSymbols: async () => unresolved,
    listLatestDecisions: async () => [{
      id: DECISION_ID, symbol: "BTC-EUR", decision: "BUY", confidence: "90", indicators: {},
      created_at: NOW, strategy_name: STRATEGY.name, strategy_version: VERSION
    }],
    recordPaperExecutionAttempt: async (_c, attempt) => { log.audit.push(attempt); },
    recordPaperExitEvaluation: async () => {},
    listOpenPositions: async () => positions,
    listPositionExitCandles: async () => [],
    updatePositionExitState: async (_c, s) => s,
    listMarketData: async () => [{ symbol: "BTC-EUR", price: "100", bid: "99.9", ask: "100.1", captured_at: NOW }],
    getLatestEmergencyStatus: async () => "NORMAL",
    refreshOpenPositionPrices: async () => {},
    refreshPortfolioState: async () => Object.freeze({ ...state }),
    listExistingTradeKeys: async () => new Map(),
    listCooldowns: async () => new Map(),
    quoteBuy: async () => ({ amount: "0.1", notional: "10", execution_price: "100.1", entry_price: "100", cash_required: "10.025", affordable: true }),
    insertBuy: async (_c, input) => {
      log.buys.push(input);
      return Object.freeze({ availableBalance: "90", portfolioValue: "100", openPositions: 1,
        tradeId: "00000000-0000-4000-8000-000000000010", positionId: "00000000-0000-4000-8000-000000000020" });
    },
    markLiveOrderBooked: async (_c, clientOrderId, tradeId) => { log.booked.push({ clientOrderId, tradeId }); },
    setEmergencyStop: async () => {},
    updateStatusInTransaction: async (_c, { status }) => status,
    readAgentStatus: async () => ({ status: "IDLE" }),
    updateAgentStatus: async ({ status }) => status
  };
}

const liveService = (repository, executor, notifications = []) => createPaperTradingService({
  repository, now: () => NOW, logger: quiet, tradeNotifier: async (t) => { notifications.push(t); },
  live: executor ? { executor } : null
});

test("LIVE mode books the real fill, links the order and tags the notification LIVE", async () => {
  const repository = makeLiveRepository();
  const orders = [];
  const executor = {
    buy: async (order) => {
      orders.push(order);
      return { ok: true, quote: Object.freeze({
        execution_price: "100.5", amount: "0.099", notional: "9.9495", fee: "0.02", slippage: "0.05",
        cash_required: "9.9695", entry_price: "100.7", unrealized_pnl: "-0.07", affordable: true }) };
    }
  };
  const notifications = [];
  const result = await liveService(repository, executor, notifications).run();
  assert.equal(result.tradesExecuted, 1);
  assert.deepEqual(repository.log.modes, ["LIVE"]);
  assert.equal(orders[0].notionalEur, 10);
  assert.equal(repository.log.buys[0].quote.amount, "0.099");
  assert.equal(repository.log.booked.length, 1);
  assert.equal(repository.log.booked[0].clientOrderId, orders[0].clientOrderId);
  assert.equal(notifications[0].mode, "LIVE");
});

test("LIVE mode without an exchange client trades nothing at all", async () => {
  const repository = makeLiveRepository();
  const result = await liveService(repository, null).run();
  assert.equal(result.status, "SKIPPED");
  assert.equal(result.reason, "LIVE_TRADING_UNAVAILABLE");
  assert.equal(repository.log.modes.length, 0);
  assert.equal(repository.log.buys.length, 0);
});

test("a failed live order is audited and books no position", async () => {
  const repository = makeLiveRepository();
  const executor = { buy: async () => ({ ok: false, reason: "LIVE_ORDER_TOO_SMALL", code: "BELOW_EXCHANGE_MINIMUM" }) };
  const result = await liveService(repository, executor).run();
  assert.equal(result.tradesExecuted, 0);
  assert.equal(repository.log.buys.length, 0);
  assert.equal(repository.log.audit.at(-1).reasonCode, "LIVE_ORDER_TOO_SMALL");
});

test("unreconciled live orders block every new live BUY", async () => {
  const repository = makeLiveRepository({ unresolved: ["ETH-EUR"] });
  let called = false;
  const executor = { buy: async () => { called = true; return { ok: false, reason: "LIVE_ORDER_FAILED" }; } };
  await liveService(repository, executor).run();
  assert.equal(called, false);
  assert.equal(repository.log.audit.at(-1).reasonCode, "UNRESOLVED_LIVE_ORDERS");
});

test("PAPER mode never touches the exchange executor", async () => {
  const repository = makeLiveRepository({ mode: "PAPER" });
  repository.insertBuy = async (_c, input) => {
    repository.log.buys.push(input);
    return Object.freeze({ availableBalance: "90", portfolioValue: "100", openPositions: 1,
      tradeId: "00000000-0000-4000-8000-000000000010", positionId: "00000000-0000-4000-8000-000000000020" });
  };
  let called = false;
  const executor = { buy: async () => { called = true; }, sell: async () => { called = true; } };
  await liveService(repository, executor).run();
  assert.equal(called, false);
  assert.deepEqual(repository.log.modes, ["PAPER"]);
  assert.equal(repository.log.booked.length, 0);
});

test("a live exit that the exchange cannot fill keeps the position open", async () => {
  const position = {
    id: "00000000-0000-4000-8000-000000000030", symbol: "BTC-EUR", amount: "1", entry_price: "130",
    entry_cost_basis: "130", current_price: "100", strategy_version: VERSION, high_water_price: "130",
    trailing_stop_price: null, created_at: new Date(NOW.getTime() - 3_600_000),
    last_exit_checked_at: new Date(NOW.getTime() - 300_000)
  };
  const repository = makeLiveRepository({ positions: [position] });
  repository.listLatestDecisions = async () => [];
  let sold = 0;
  const executor = { sell: async () => { sold += 1; return { ok: false, reason: "LIVE_ORDER_FAILED", code: "X" }; } };
  const result = await liveService(repository, executor).run();
  assert.equal(sold, 1, "the 20% loss exit must be attempted");
  assert.equal(result.automaticExits, 0);
  assert.equal(createPositionExitIdempotencyKey(PORTFOLIO_ID, position.id).length, 36);
});

// ---- Credentials saved on the Settings page ----
import { mkdtempSync, readFileSync as readTestFile, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { createLiveCredentialsStore, createManagedExchange } from "../src/services/live-credentials-store.mjs";

test("credentials store saves, hides the secret, keeps limits and clears", async () => {
  const dir = mkdtempSync(joinPath(tmpdir(), "cp-live-"));
  const file = joinPath(dir, "sub", "live.json");
  const store = createLiveCredentialsStore({ filePath: file });
  assert.equal(store.summary().configured, false);
  assert.throws(() => store.save({ maxOrderEur: 20 }), /Enter the Bitvavo API key/);
  assert.throws(() => store.save({ apiKey: "short", apiSecret: "x" }), /looks wrong/);
  store.save({ apiKey: "A".repeat(64), apiSecret: "b".repeat(128), maxCapitalEur: "300", maxOrderEur: 40 });
  const summary = store.summary();
  assert.equal(summary.configured, true);
  assert.equal(summary.keyHint, "AAAA");
  assert.equal(JSON.stringify(summary).includes("b".repeat(20)), false);
  assert.deepEqual(store.limits(), { maxCapitalEur: 300, maxOrderEur: 40 });
  // Limits can change later without re-entering the keys.
  store.save({ maxOrderEur: 25 });
  assert.equal(store.limits().maxOrderEur, 25);
  assert.equal(store.credentials().apiSecret, "b".repeat(128));
  assert.throws(() => store.save({ maxOrderEur: 1 }), /between/);
  if (process.platform !== "win32") {
    assert.equal(statSync(file).mode & 0o077, 0);
  }
  assert.match(readTestFile(file, "utf8"), /apiSecret/);
  store.clear();
  assert.equal(existsSync(file), false);
  assert.equal(store.summary().configured, false);
});

test("managed exchange refuses without keys and rebuilds after a save", async () => {
  const dir = mkdtempSync(joinPath(tmpdir(), "cp-live-"));
  const store = createLiveCredentialsStore({ filePath: joinPath(dir, "live.json") });
  const calls = [];
  const exchange = createManagedExchange({
    store,
    fetchImpl: async (url, init) => {
      calls.push({ url, key: init.headers["Bitvavo-Access-Key"] });
      return new Response(JSON.stringify([{ symbol: "EUR", available: "12.5", inOrder: "0" }]), { status: 200 });
    }
  });
  assert.equal(exchange.isConfigured(), false);
  await assert.rejects(() => exchange.getBalances("EUR"), { code: "LIVE_NOT_CONFIGURED" });
  store.save({ apiKey: "K".repeat(64), apiSecret: "s".repeat(128) });
  assert.equal(exchange.isConfigured(), true);
  const balances = await exchange.getBalances("EUR");
  assert.equal(balances.get("EUR").available, 12.5);
  assert.equal(calls[0].key, "K".repeat(64));
  store.save({ apiKey: "Q".repeat(64), apiSecret: "s".repeat(128) });
  await exchange.getBalances("EUR");
  assert.equal(calls[1].key, "Q".repeat(64));
});

test("going live first sells every paper position; it refuses if one cannot be sold", async () => {
  const request = validateTradingModeRequest(
    { mode: "LIVE", confirmation: LIVE_CONFIRMATION_PHRASE, acknowledgeRisk: true });
  const order = [];
  const repository = makeModeRepository();
  const original = repository.switchTradingMode;
  repository.switchTradingMode = async (change) => { order.push("switch"); return original(change); };
  const service = createTradingModeService({
    repository, exchange: richExchange(400), config: LIVE_CONFIG, logger: quiet,
    paperPositions: { sellAll: async () => { order.push("sell"); return { items: [{ pnl: -1.5 }, { pnl: 4 }], totalPnl: 2.5, skipped: [] }; } }
  });
  const status = await service.switchMode(request, "op");
  assert.deepEqual(order, ["sell", "switch"]);
  assert.deepEqual({ ...status.paperSold }, { count: 2, pnl: 2.5 });

  const blocked = makeModeRepository();
  const stuck = createTradingModeService({
    repository: blocked, exchange: richExchange(400), config: LIVE_CONFIG, logger: quiet,
    paperPositions: { sellAll: async () => ({ items: [], totalPnl: 0, skipped: [{ symbol: "ABC-EUR", reason: "STALE_MARKET_DATA" }] }) }
  });
  await assert.rejects(stuck.switchMode(request, "op"), { code: "PAPER_POSITIONS_NOT_CLOSED" });
  assert.equal(blocked.switched.length, 0, "live is not started while paper positions remain");
});

import { createTradeSizeStore } from "../src/services/trade-size-store.mjs";

test("trade size defaults to 150, is set per mode, validated and read back", () => {
  const dir = mkdtempSync(joinPath(tmpdir(), "cp-size-"));
  const store = createTradeSizeStore({ filePath: joinPath(dir, "sub", "size.json") });
  assert.equal(store.get("PAPER"), 150);
  assert.equal(store.get("LIVE"), 150);
  store.save({ LIVE: "75" }, "op");
  assert.equal(store.get("LIVE"), 75);
  assert.equal(store.get("PAPER"), 150, "paper keeps its own size");
  assert.equal(store.view().changedBy, "op");
  assert.throws(() => store.save({ LIVE: 5 }), { code: "INVALID_TRADE_SIZE" });
  assert.throws(() => store.save({ LIVE: 99999 }), { code: "INVALID_TRADE_SIZE" });
  assert.throws(() => store.save({ OTHER: 100 }), { code: "INVALID_TRADE_SIZE" });
  assert.equal(store.get("LIVE"), 75);
});

test("the push trade size defaults to 50, is saved separately and validated", () => {
  const dir = mkdtempSync(joinPath(tmpdir(), "cp-push-"));
  const store = createTradeSizeStore({ filePath: joinPath(dir, "size.json") });
  assert.equal(store.get("PUSH"), 50);
  assert.equal(store.view().sizes.PUSH, 50);
  store.save({ PUSH: "120" }, "op");
  assert.equal(store.get("PUSH"), 120);
  assert.equal(store.get("PAPER"), 150);
  assert.throws(() => store.save({ PUSH: 5 }), { code: "INVALID_TRADE_SIZE" });
  assert.equal(store.get("PUSH"), 120);
});
