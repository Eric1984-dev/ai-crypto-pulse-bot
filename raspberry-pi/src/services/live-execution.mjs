// Live execution: turns a Risk-Manager-approved BUY/SELL into a real Bitvavo market order and
// returns the REAL fill in the same "quote" shape the paper executor books. The Risk Manager,
// sizing, cooldowns and drawdown limits stay in paper-trading-service.mjs; this module only
// executes. Every failure path is fail-closed: no order is assumed, and any order whose outcome is
// not known is recorded as UNRESOLVED, which blocks new live BUYs until the operator reconciles.

const POLL_ATTEMPTS = 4;
const POLL_DELAY_MS = 600;
const FEE_HEADROOM = 1.01; // balance must cover the order plus fee and rounding
const FULL_FILL_RATIO = 0.999;
const FAILED_STATUSES = new Set([
  "canceled", "canceledAuction", "canceledSelfTradePrevention", "canceledIdLimit", "canceledMmp",
  "rejected", "expired", "expiredSelfTradePrevention"
]);

export const LIVE_ORDER_STATUS = Object.freeze({
  SUBMITTING: "SUBMITTING",
  FILLED_UNBOOKED: "FILLED_UNBOOKED",
  BOOKED: "BOOKED",
  REJECTED: "REJECTED",
  NOT_PLACED: "NOT_PLACED",
  UNKNOWN: "UNKNOWN",
  PARTIAL: "PARTIAL"
});

export function createLiveExecutor({
  exchange,
  orderLog,
  maxOrderEur,
  logger = console,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
} = {}) {
  if (!exchange || typeof exchange.placeMarketBuy !== "function"
    || typeof exchange.placeMarketSell !== "function" || typeof exchange.getOrder !== "function"
    || typeof exchange.getMarketRules !== "function" || typeof exchange.getBalances !== "function"
    || typeof exchange.findOrderByClientId !== "function") {
    throw new TypeError("A Bitvavo exchange client is required.");
  }
  if (!orderLog || typeof orderLog.begin !== "function" || typeof orderLog.update !== "function") {
    throw new TypeError("A live order log is required.");
  }
  const readMaxOrder = typeof maxOrderEur === "function" ? maxOrderEur : () => maxOrderEur;
  if (!Number.isFinite(readMaxOrder()) || readMaxOrder() < 5) {
    throw new RangeError("A maximum live order size of at least EUR 5 is required.");
  }

  function logEvent(level, event, fields) {
    const log = typeof logger[level] === "function" ? logger[level] : logger.error;
    log.call(logger, JSON.stringify({ event, component: "live-execution", ...fields }));
  }

  // Sends one order and returns the confirmed final order, or a failure object.
  async function submit({ market, side, clientOrderId, place }) {
    let order = null;
    try {
      order = await place();
    } catch (error) {
      if (!error?.outcomeUnknown) {
        await orderLog.update(clientOrderId, {
          status: error?.code === "EXCHANGE_REQUEST_REJECTED" ? LIVE_ORDER_STATUS.REJECTED
            : LIVE_ORDER_STATUS.NOT_PLACED,
          errorCode: safeCode(error),
          resolved: true
        });
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: safeCode(error) };
      }
      // The request may have reached the exchange. Look the order up by our own client order ID.
      try {
        order = await exchange.findOrderByClientId({ market, clientOrderId });
      } catch (lookupError) {
        await orderLog.update(clientOrderId, {
          status: LIVE_ORDER_STATUS.UNKNOWN,
          errorCode: safeCode(lookupError),
          resolved: false
        });
        logEvent("error", "live_order_outcome_unknown", { market, side, clientOrderId });
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: "ORDER_OUTCOME_UNKNOWN" };
      }
      if (!order) {
        await orderLog.update(clientOrderId, {
          status: LIVE_ORDER_STATUS.NOT_PLACED,
          errorCode: safeCode(error),
          resolved: true
        });
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: safeCode(error) };
      }
    }

    // A market order normally fills at once; confirm the final state with the exchange.
    for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
      if (order.status === "filled" || FAILED_STATUSES.has(order.status)) {
        break;
      }
      await sleep(POLL_DELAY_MS);
      try {
        order = await exchange.getOrder({ market, orderId: order.orderId });
      } catch {
        // Keep the last known state; the checks below fail closed.
      }
    }
    if (order.status !== "filled" && !FAILED_STATUSES.has(order.status)) {
      await orderLog.update(clientOrderId, {
        status: LIVE_ORDER_STATUS.UNKNOWN,
        exchangeOrderId: order.orderId,
        errorCode: "ORDER_NOT_FINAL",
        resolved: false
      });
      logEvent("error", "live_order_not_final", { market, side, clientOrderId, status: order.status });
      return { ok: false, reason: "LIVE_ORDER_FAILED", code: "ORDER_NOT_FINAL" };
    }
    return { ok: true, order };
  }

  return Object.freeze({
    async buy({ symbol, notionalEur, marketPrice, clientOrderId, portfolioId }) {
      let rules;
      try {
        rules = await exchange.getMarketRules(symbol);
      } catch (error) {
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: safeCode(error) };
      }
      if (!rules.tradable) {
        return { ok: false, reason: "LIVE_MARKET_NOT_TRADABLE", code: "MARKET_NOT_TRADABLE" };
      }
      const spend = Math.floor(Math.min(notionalEur, readMaxOrder()) * 100) / 100;
      if (!(spend >= rules.minOrderInQuoteAsset)) {
        return { ok: false, reason: "LIVE_ORDER_TOO_SMALL", code: "BELOW_EXCHANGE_MINIMUM" };
      }
      try {
        const balances = await exchange.getBalances("EUR");
        if ((balances.get("EUR")?.available ?? 0) < spend * FEE_HEADROOM) {
          return { ok: false, reason: "INSUFFICIENT_FUNDS", code: "EXCHANGE_BALANCE_TOO_LOW" };
        }
      } catch (error) {
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: safeCode(error) };
      }
      await orderLog.begin({
        portfolioId, clientOrderId, symbol, side: "BUY", requestedQuoteEur: spend, requestedAmount: null
      });
      const sent = await submit({
        market: symbol,
        side: "buy",
        clientOrderId,
        place: () => exchange.placeMarketBuy({ market: symbol, amountQuoteEur: spend, clientOrderId })
      });
      if (!sent.ok) {
        return sent;
      }
      const order = sent.order;
      if (!(order.filledAmount > 0) || !(order.filledAmountQuote > 0)) {
        await orderLog.update(clientOrderId, {
          status: LIVE_ORDER_STATUS.NOT_PLACED,
          exchangeOrderId: order.orderId,
          errorCode: order.status,
          resolved: true
        });
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: "NOTHING_FILLED" };
      }
      // Fee normally in EUR. If the exchange charged it in the bought asset, the received amount is
      // reduced and the fee converted at the fill price.
      const price = order.filledAmountQuote / order.filledAmount;
      const feeInBase = order.feeCurrency !== "EUR";
      const amount = feeInBase ? Math.max(0, order.filledAmount - order.feePaid) : order.filledAmount;
      const feeEur = feeInBase ? order.feePaid * price : order.feePaid;
      if (!(amount > 0)) {
        return markUnresolved(clientOrderId, order, "FEE_EXCEEDS_FILL");
      }
      const cash = order.filledAmountQuote + feeEur;
      const quote = Object.freeze({
        execution_price: n(price),
        amount: n(amount),
        notional: n(order.filledAmountQuote),
        fee: n(feeEur),
        slippage: n((price - marketPrice) * amount),
        cash_required: n(cash),
        entry_price: n(cash / amount),
        unrealized_pnl: n(marketPrice * amount - cash),
        affordable: true
      });
      await orderLog.update(clientOrderId, {
        status: LIVE_ORDER_STATUS.FILLED_UNBOOKED,
        exchangeOrderId: order.orderId,
        filledAmount: order.filledAmount,
        filledQuote: order.filledAmountQuote,
        feeEur,
        resolved: false
      });
      return { ok: true, quote, orderId: order.orderId, clientOrderId };
    },

    async sell({ symbol, positionAmount, entryCostBasis, marketPrice, clientOrderId, portfolioId }) {
      let rules;
      try {
        rules = await exchange.getMarketRules(symbol);
      } catch (error) {
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: safeCode(error) };
      }
      if (!rules.tradable) {
        return { ok: false, reason: "LIVE_MARKET_NOT_TRADABLE", code: "MARKET_NOT_TRADABLE" };
      }
      const base = symbol.split("-")[0];
      let available;
      try {
        available = (await exchange.getBalances(base)).get(base)?.available ?? 0;
      } catch (error) {
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: safeCode(error) };
      }
      // The exchange holding must match the tracked position. A real shortfall (coins moved or sold
      // by hand) is never papered over: stop and let the operator look.
      if (available < Number(positionAmount) * FULL_FILL_RATIO) {
        logEvent("error", "live_balance_mismatch", { symbol });
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: "EXCHANGE_BALANCE_MISMATCH" };
      }
      const amount = Math.min(Number(positionAmount), available);
      if (amount * marketPrice < rules.minOrderInQuoteAsset || amount < rules.minOrderInBaseAsset) {
        return { ok: false, reason: "LIVE_ORDER_TOO_SMALL", code: "BELOW_EXCHANGE_MINIMUM" };
      }
      await orderLog.begin({
        portfolioId, clientOrderId, symbol, side: "SELL", requestedQuoteEur: null, requestedAmount: amount
      });
      const sent = await submit({
        market: symbol,
        side: "sell",
        clientOrderId,
        place: () => exchange.placeMarketSell({ market: symbol, amountBase: amount, clientOrderId })
      });
      if (!sent.ok) {
        return sent;
      }
      const order = sent.order;
      if (!(order.filledAmount > 0) || !(order.filledAmountQuote > 0)) {
        await orderLog.update(clientOrderId, {
          status: LIVE_ORDER_STATUS.NOT_PLACED,
          exchangeOrderId: order.orderId,
          errorCode: order.status,
          resolved: true
        });
        return { ok: false, reason: "LIVE_ORDER_FAILED", code: "NOTHING_FILLED" };
      }
      if (order.filledAmount < Math.floor(amount * 1e8) / 1e8 * FULL_FILL_RATIO) {
        return markUnresolved(clientOrderId, order, "PARTIAL_SELL");
      }
      const price = order.filledAmountQuote / order.filledAmount;
      const net = order.filledAmountQuote - order.feePaid;
      const quote = Object.freeze({
        execution_price: n(price),
        amount: n(order.filledAmount),
        fee: n(order.feePaid),
        slippage: n((marketPrice - price) * order.filledAmount),
        net_proceeds: n(net),
        realized_pnl: n(net - Number(entryCostBasis))
      });
      await orderLog.update(clientOrderId, {
        status: LIVE_ORDER_STATUS.FILLED_UNBOOKED,
        exchangeOrderId: order.orderId,
        filledAmount: order.filledAmount,
        filledQuote: order.filledAmountQuote,
        feeEur: order.feePaid,
        resolved: false
      });
      return { ok: true, quote, orderId: order.orderId, clientOrderId };
    }
  });

  async function markUnresolved(clientOrderId, order, code) {
    await orderLog.update(clientOrderId, {
      status: LIVE_ORDER_STATUS.PARTIAL,
      exchangeOrderId: order.orderId,
      filledAmount: order.filledAmount,
      filledQuote: order.filledAmountQuote,
      feeEur: order.feePaid,
      errorCode: code,
      resolved: false
    });
    logEvent("error", "live_order_needs_reconciliation", { clientOrderId, code });
    return { ok: false, reason: "LIVE_ORDER_FAILED", code };
  }
}

function n(value) {
  return Number(value).toFixed(12);
}

function safeCode(error) {
  return typeof error?.code === "string" ? error.code.slice(0, 64) : "UNKNOWN";
}
