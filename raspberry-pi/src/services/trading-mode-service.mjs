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
  store = null,
  // { get(mode) }: the live trade size, which is also the largest single live order.
  tradeSize = null,
  // { sellAll() } from the paper-trading service: sells every open paper position at the current
  // price when the operator goes live, so the paper portfolio is flat while live trading runs.
  paperPositions = null,
  config,
  now = () => Date.now(),
  logger = console
} = {}) {
  if (!repository || typeof repository.readTradingMode !== "function"
    || typeof repository.switchTradingMode !== "function") {
    throw new TypeError("A trading-mode repository is required.");
  }
  // Live is available as soon as Bitvavo credentials are saved (Settings page) and stay available
  // only while they exist. The limits come from the same store, so no .env edit is ever needed.
  const isLiveEnabled = () => (typeof exchange?.isConfigured === "function"
    ? exchange.isConfigured() : config?.enabled === true);
  const limitsNow = () => ({
    maxCapitalEur: store?.limits().maxCapitalEur ?? config?.maxCapitalEur ?? LIVE_DEFAULT_MAX_CAPITAL_EUR,
    maxOrderEur: tradeSize?.get("LIVE") ?? store?.limits().maxOrderEur ?? config?.maxOrderEur ?? LIVE_DEFAULT_MAX_ORDER_EUR
  });
  let cached = null;

  async function readExchange({ fresh }) {
    if (!isLiveEnabled() || !exchange) {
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
    const liveEnabled = isLiveEnabled();
    const { maxCapitalEur, maxOrderEur } = limitsNow();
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
      credentials: store ? Object.freeze(store.summary()) : null,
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
    const { maxCapitalEur } = limitsNow();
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
    let paperSold = null;
    if (request.mode === "LIVE" && current.mode !== "LIVE" && paperPositions) {
      try {
        paperSold = await paperPositions.sellAll();
      } catch (error) {
        const retryable = error?.code === "RUN_IN_PROGRESS";
        throw new TradingModeError(
          retryable ? "TRADING_MODE_BUSY" : "PAPER_POSITIONS_NOT_CLOSED",
          retryable
            ? "A trading cycle is running. Try again in a moment."
            : "The open paper positions could not be sold, so live trading was not started.",
          retryable ? 409 : 503
        );
      }
      if (paperSold.skipped.length > 0) {
        throw new TradingModeError(
          "PAPER_POSITIONS_NOT_CLOSED",
          `Some paper positions could not be sold right now (${paperSold.skipped.map(({ symbol }) => symbol).join(", ")}). Live trading was not started; try again in a minute.`,
          409
        );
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
    const fresh = await status({ fresh: true });
    return paperSold && paperSold.items.length > 0
      ? Object.freeze({
        ...fresh,
        paperSold: Object.freeze({
          count: paperSold.items.length,
          pnl: Math.round(paperSold.totalPnl * 100) / 100
        })
      })
      : fresh;
  }

  async function saveCredentials(input) {
    if (!store) {
      throw new TradingModeError("LIVE_SETTINGS_UNAVAILABLE", "Saving Bitvavo settings is not available.", 503);
    }
    try {
      store.save(input);
    } catch (error) {
      if (error?.name === "LiveCredentialsError") {
        throw new TradingModeError(error.code, error.message, 400);
      }
      logger.error?.(JSON.stringify({
        event: "live_credentials_save_failed", component: "trading-mode-service",
        code: typeof error?.code === "string" ? error.code : "UNKNOWN"
      }));
      throw new TradingModeError(
        "LIVE_SETTINGS_UNAVAILABLE", "The Bitvavo settings could not be saved on the Pi.", 503);
    }
    cached = null;
    logger.warn?.(JSON.stringify({ event: "live_credentials_saved", component: "trading-mode-service" }));
    return status({ fresh: true });
  }

  async function clearCredentials() {
    const current = await status();
    if (current.mode === "LIVE") {
      throw new TradingModeError(
        "LIVE_ACTIVE", "Switch back to paper trading before removing the Bitvavo keys.");
    }
    try {
      store?.clear();
    } catch {
      throw new TradingModeError(
        "LIVE_SETTINGS_UNAVAILABLE", "The Bitvavo settings could not be removed on the Pi.", 503);
    }
    cached = null;
    logger.warn?.(JSON.stringify({ event: "live_credentials_cleared", component: "trading-mode-service" }));
    return status({ fresh: true });
  }

  // Read-only check of the saved keys: balance call plus the rules of one market. Places no order.
  async function testConnection() {
    if (!isLiveEnabled() || !exchange) {
      throw new TradingModeError("LIVE_NOT_CONFIGURED", "Save the Bitvavo API key and secret first.");
    }
    try {
      const balances = await exchange.getBalances();
      const rules = await exchange.getMarketRules("BTC-EUR");
      cached = null;
      return Object.freeze({
        ok: true,
        eurAvailable: balances.get("EUR")?.available ?? 0,
        eurInOrder: balances.get("EUR")?.inOrder ?? 0,
        otherAssets: [...balances.entries()]
          .filter(([symbol, value]) => symbol !== "EUR" && value.available + value.inOrder > 0)
          .map(([symbol]) => symbol).slice(0, 20),
        btcEurTradable: rules.tradable === true
      });
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "UNKNOWN";
      const exchangeCode = Number.isInteger(error?.exchangeCode) ? error.exchangeCode : null;
      const detail = {
        305: "Bitvavo says there is no active API key. Check that the key is activated in Bitvavo (confirm the activation e-mail or switch the key on).",
        306: "Bitvavo says there is no active API key. Check that the key is activated in Bitvavo (confirm the activation e-mail or switch the key on) and that the key and secret were copied completely.",
        307: "The key is restricted to other IP addresses. Allow the Raspberry Pi's public IP or remove the restriction.",
        309: "The secret does not match the key. Copy the secret again (Bitvavo shows it only once; create a new key if it is lost).",
        310: "The key does not have the right for this request. Switch on 'View' and 'Trade'.",
        312: "The key does not have the right for this request. Switch on 'View' and 'Trade'."
      }[exchangeCode];
      const hint = code === "EXCHANGE_AUTH_FAILED"
        ? `Bitvavo rejected the keys${exchangeCode ? ` (error ${exchangeCode})` : ""}. ${detail ?? "Check the key and secret, the IP restriction and the 'View' and 'Trade' rights."}`
        : "Bitvavo could not be reached or answered unexpectedly.";
      return Object.freeze({ ok: false, code, message: hint });
    }
  }

  return Object.freeze({ status, switchMode, saveCredentials, clearCredentials, testConnection });
}
