// Trading mode: PAPER (simulated) or LIVE (real orders on Bitvavo with real money).
//
// Safety model, strictest first:
//  1. ENABLE_LIVE_TRADING=true and valid Bitvavo credentials in the Pi's .env (operator-only).
//  2. The operator switches the mode on the Settings page: typed phrase, capital and a risk
//     acknowledgement. The change is appended to AI_Crypto_Bot_Trading_Mode (never edited).
//  3. Anything unreadable, missing or inconsistent means PAPER, never LIVE.
//
// PAPER and LIVE use separate reserved profiles, so portfolios, positions, trades, snapshots and
// statistics of the two modes never mix.

export const TRADING_MODES = Object.freeze(["PAPER", "LIVE"]);
export const PAPER_PROFILE_ID = "00000000-0000-4000-8000-000000000100";
export const LIVE_PROFILE_ID = "00000000-0000-4000-8000-000000000101";
export const LIVE_CONFIRMATION_PHRASE = "START LIVE TRADING";
export const LIVE_REASON_MAX_LENGTH = 200;
export const LIVE_MIN_CAPITAL_EUR = 20;
// No practical cap: live trades with the Bitvavo EUR balance (or a smaller amount you type). Only the
// absolute ceiling below stays as a sanity bound.
export const LIVE_DEFAULT_MAX_CAPITAL_EUR = 100_000;
export const LIVE_DEFAULT_MAX_ORDER_EUR = 150;
export const LIVE_ABSOLUTE_MAX_CAPITAL_EUR = 100_000;

export class TradingModeValidationError extends Error {
  constructor(message, code = "INVALID_TRADING_MODE") {
    super(message);
    this.name = "TradingModeValidationError";
    this.code = code;
  }
}

export function profileIdForMode(mode) {
  return mode === "LIVE" ? LIVE_PROFILE_ID : PAPER_PROFILE_ID;
}

export function isLiveMode(mode) {
  return mode === "LIVE";
}

// row: the newest AI_Crypto_Bot_Trading_Mode row, or null/undefined. Anything that is not exactly
// "LIVE" is PAPER, so a damaged row can never start real trading.
export function buildTradingModeView(row) {
  const mode = row && row.mode === "LIVE" ? "LIVE" : "PAPER";
  const changedAt = row?.created_at instanceof Date
    ? row.created_at.toISOString()
    : typeof row?.created_at === "string" ? row.created_at : null;
  return Object.freeze({
    mode,
    changedAt: row ? changedAt : null,
    changedBy: typeof row?.changed_by === "string" ? row.changed_by : null,
    reason: typeof row?.reason === "string" ? row.reason : null
  });
}

export function validateTradingModeRequest(body, { maxCapitalEur = LIVE_DEFAULT_MAX_CAPITAL_EUR } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some((key) => ![
      "mode", "confirmation", "capitalEur", "acknowledgeRisk", "acknowledgeOpenPositions", "resetLivePortfolio", "reason"
    ].includes(key))) {
    throw new TradingModeValidationError("A trading mode is required.");
  }
  if (!TRADING_MODES.includes(body.mode)) {
    throw new TradingModeValidationError("The trading mode must be PAPER or LIVE.");
  }
  let reason = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== "string" || body.reason.length > LIVE_REASON_MAX_LENGTH) {
      throw new TradingModeValidationError("The reason is too long.");
    }
    // eslint-disable-next-line no-control-regex
    reason = body.reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim() || null;
  }
  if (body.mode === "PAPER") {
    if (body.acknowledgeOpenPositions !== undefined && typeof body.acknowledgeOpenPositions !== "boolean") {
      throw new TradingModeValidationError("The open-positions acknowledgement must be true or false.");
    }
    return Object.freeze({
      mode: "PAPER",
      acknowledgeOpenPositions: body.acknowledgeOpenPositions === true,
      capitalEur: null,
      resetLivePortfolio: false,
      reason
    });
  }
  if (body.confirmation !== LIVE_CONFIRMATION_PHRASE) {
    throw new TradingModeValidationError(
      `To start live trading with real money type exactly: ${LIVE_CONFIRMATION_PHRASE}`,
      "LIVE_CONFIRMATION_REQUIRED"
    );
  }
  if (body.acknowledgeRisk !== true) {
    throw new TradingModeValidationError(
      "Confirm that you understand real money can be lost.",
      "LIVE_RISK_ACKNOWLEDGEMENT_REQUIRED"
    );
  }
  let capitalEur = null;
  if (body.capitalEur !== undefined && body.capitalEur !== null) {
    if (typeof body.capitalEur !== "number" || !Number.isFinite(body.capitalEur)
      || Math.round(body.capitalEur * 100) !== body.capitalEur * 100) {
      throw new TradingModeValidationError("The live capital must be an amount in euros with at most two decimals.");
    }
    if (body.capitalEur < LIVE_MIN_CAPITAL_EUR || body.capitalEur > maxCapitalEur) {
      throw new TradingModeValidationError(
        `The live capital must be between EUR ${LIVE_MIN_CAPITAL_EUR} and EUR ${maxCapitalEur}.`,
        "LIVE_CAPITAL_OUT_OF_RANGE"
      );
    }
    capitalEur = body.capitalEur;
  }
  if (body.resetLivePortfolio !== undefined && typeof body.resetLivePortfolio !== "boolean") {
    throw new TradingModeValidationError("The reset flag must be true or false.");
  }
  // capitalEur null = take over the available EUR balance of the Bitvavo account (capped by
  // LIVE_MAX_CAPITAL_EUR). resetLivePortfolio = start the live portfolio again from that amount.
  return Object.freeze({
    mode: "LIVE",
    acknowledgeOpenPositions: false,
    capitalEur,
    resetLivePortfolio: body.resetLivePortfolio === true,
    reason
  });
}

// Why LIVE cannot be started right now (empty list = it can). Order matters for display.
export function liveStartBlockers({
  liveTradingEnabled,
  exchangeConfigured,
  exchangeReachable,
  unresolvedLiveOrders,
  emergencyState
}) {
  const blockers = [];
  if (!liveTradingEnabled && exchangeConfigured) {
    blockers.push({
      code: "LIVE_TRADING_DISABLED",
      message: "Live trading is switched off on the Raspberry Pi."
    });
  }
  if (!exchangeConfigured) {
    blockers.push({
      code: "EXCHANGE_NOT_CONFIGURED",
      message: "No Bitvavo API key is saved yet. Enter it under Bitvavo connection."
    });
  } else if (exchangeReachable === false) {
    blockers.push({
      code: "EXCHANGE_UNREACHABLE",
      message: "The Bitvavo account could not be read. Check the API key rights and the Pi's IP allow-list."
    });
  }
  if (unresolvedLiveOrders > 0) {
    blockers.push({
      code: "UNRESOLVED_LIVE_ORDERS",
      message: `${unresolvedLiveOrders} live order(s) are not reconciled with the database. Resolve them first.`
    });
  }
  if (emergencyState === "EMERGENCY_STOP") {
    blockers.push({
      code: "EMERGENCY_STOP_ACTIVE",
      message: "Emergency stop is active."
    });
  }
  return Object.freeze(blockers);
}
