import {
  buildTradingModeView,
  LIVE_CONFIRMATION_PHRASE,
  LIVE_DEFAULT_MAX_CAPITAL_EUR,
  LIVE_DEFAULT_MAX_ORDER_EUR,
  LIVE_MIN_CAPITAL_EUR,
  liveStartBlockers
} from "./trading-mode.mjs";

const EXCHANGE_CACHE_MS = 30_000;

export class TradingModeError extends Error {
  constructor(code, message, httpStatus = 409) {
    super(message);
    this.name = "TradingModeError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const REPOSITORY_ERRORS = Object.freeze({
  TRADING_MODE_BUSY: ["A trading cycle is running. Try again in a moment.", 409],
  LIVE_POSITIONS_OPEN: [
    "Live positions are still open. Pause trading and let them close first, or confirm that the bot may stop managing them.",
    409
  ],
  UNRESOLVED_LIVE_ORDERS: ["Live orders are not reconciled with the database. Resolve them first.", 409],
  LIVE_PORTFOLIO_NOT_PROVISIONED: ["The Phase 8.35 migration has not been applied.", 503],
  LIVE_CAPITAL_REQUIRED: ["A live capital amount is required.", 400]
});

// Reads and switches the trading mode. `exchange` is the signed Bitvavo client, present only when
// ENABLE_LIVE_TRADING=true with valid credentials; it is used here for READ-ONLY balance checks.
export function createTradingModeService({
  repository,
  exchange = null,
  config,
  now = () => Date.now(),
  logger = console
} = {}) {
  if (!repository || typeof repository.readTradingMode !== "function"
    || typeof repository.switchTradingMode !== "function") {
    throw new TypeError("A trading-mode repository is required.");
  }
  const liveEnabled = config?.enabled === true;
  const maxCapitalEur = config?.maxCapitalEur ?? LIVE_DEFAULT_MAX_CAPITAL_EUR;
  const maxOrderEur = config?.maxOrderEur ?? LIVE_DEFAULT_MAX_ORDER_EUR;
  let cached = null;

  async function readExchange({ fresh }) {
    if (!liveEnabled || !exchange) {
      return Object.freeze({ configured: false, reachable: null, eurAvailable: null });
    }
    if (!fresh && cached && now() - cached.at < EXCHANGE_CACHE_MS) {
      return cached.value;
    }
    let value;
    try {
      const balances = await exchange.getBalances("EUR");
      value = Object.freeze({
        configured: true,
        reachable: true,
        eurAvailable: balances.get("EUR")?.available ?? 0
      });
    } catch (error) {
      logger.warn?.(JSON.stringify({
        event: "live_exchange_check_failed",
        component: "trading-mode-service",
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      value = Object.freeze({ configured: true, reachable: false, eurAvailable: null });
    }
    cached = { at: now(), value };
    return value;
  }

  async function safe(read, fallback) {
    try {
      return await read();
    } catch {
      return fallback;
    }
  }

  async function status({ fresh = false } = {}) {
    let row = null;
    let modeReadable = true;
    try {
      row = await repository.readTradingMode();
    } catch {
      modeReadable = false;
    }
    const view = buildTradingModeView(row);
    const [liveSummary, unresolved, emergencyState, exchangeInfo] = await Promise.all([
      safe(() => repository.readLiveSummary(), null),
      safe(() => repository.countUnresolvedLiveOrders(), 0),
      safe(() => repository.readEmergencyStatus(), "NORMAL"),
      readExchange({ fresh })
    ]);
    const blockers = liveStartBlockers({
      liveTradingEnabled: liveEnabled,
      exchangeConfigured: exchangeInfo.configured,
      exchangeReachable: exchangeInfo.reachable,
      unresolvedLiveOrders: unresolved,
      emergencyState
    });
    const funded = Boolean(liveSummary && liveSummary.startingBalance > 0);
    // Mode says LIVE but this runtime cannot trade live: nothing trades until it is fixed.
    const liveInactive = view.mode === "LIVE" && !(liveEnabled && exchange);
    return Object.freeze({
      mode: view.mode,
      changedAt: view.changedAt,
      changedBy: view.changedBy,
      modeReadable,
      liveInactive,
      liveAvailable: blockers.length === 0 && modeReadable && liveSummary !== null,
      blockers,
      confirmationPhrase: LIVE_CONFIRMATION_PHRASE,
      limits: Object.freeze({
        minCapitalEur: LIVE_MIN_CAPITAL_EUR, maxCapitalEur, maxOrderEur
      }),
      exchange: Object.freeze({
        configured: exchangeInfo.configured,
        reachable: exchangeInfo.reachable,
        eurAvailable: exchangeInfo.eurAvailable
      }),
      live: Object.freeze({
        provisioned: liveSummary !== null,
        funded,
        startingBalance: liveSummary?.startingBalance ?? null,
        availableBalance: liveSummary?.availableBalance ?? null,
        portfolioValue: liveSummary?.portfolioValue ?? null,
        openPositions: liveSummary?.openPositions ?? 0,
        trades: liveSummary?.trades ?? 0,
        unresolvedOrders: unresolved
      })
    });
  }

  async function switchMode(request, changedBy) {
    const current = await status({ fresh: true });
    if (!current.modeReadable) {
      throw new TradingModeError("TRADING_MODE_UNAVAILABLE", "The trading mode could not be read.", 503);
    }
    let capitalEur = null;
    if (request.mode === "LIVE") {
      if (!current.live.provisioned) {
        throw new TradingModeError(
          "LIVE_PORTFOLIO_NOT_PROVISIONED", "The Phase 8.35 migration has not been applied.", 503
        );
      }
      const [first] = current.blockers;
      if (first) {
        throw new TradingModeError(first.code, first.message, 409);
      }
      const needsFunding = !current.live.funded || request.resetLivePortfolio;
      if (needsFunding) {
        // Default: take over the available EUR of the Bitvavo account (capped by the configured
        // maximum). An explicit amount may not exceed what the account really holds.
        const eur = current.exchange.eurAvailable;
        capitalEur = request.capitalEur ?? Math.floor(Math.min(eur, maxCapitalEur) * 100) / 100;
        if (!(capitalEur >= LIVE_MIN_CAPITAL_EUR)) {
          throw new TradingModeError(
            "LIVE_CAPITAL_TOO_LOW",
            `The Bitvavo account has EUR ${eur.toFixed(2)} available; at least EUR ${LIVE_MIN_CAPITAL_EUR} is needed.`
          );
        }
        if (capitalEur > eur || capitalEur > maxCapitalEur) {
          throw new TradingModeError(
            "LIVE_CAPITAL_TOO_HIGH",
            `The live capital may not exceed the available Bitvavo balance (EUR ${eur.toFixed(2)}) or the limit of EUR ${maxCapitalEur}.`
          );
        }
      }
    }
    let outcome;
    try {
      outcome = await repository.switchTradingMode({
        mode: request.mode,
        capitalEur,
        resetLivePortfolio: request.resetLivePortfolio === true,
        acknowledgeOpenPositions: request.acknowledgeOpenPositions === true,
        reason: request.reason,
        changedBy
      });
    } catch (error) {
      const known = REPOSITORY_ERRORS[error?.code];
      if (known) {
        throw new TradingModeError(error.code, known[0], known[1]);
      }
      throw error;
    }
    cached = null;
    logger.warn?.(JSON.stringify({
      event: "trading_mode_changed",
      component: "trading-mode-service",
      mode: outcome.mode,
      funded: outcome.funded,
      capitalEur
    }));
    return status({ fresh: true });
  }

  return Object.freeze({ status, switchMode });
}
