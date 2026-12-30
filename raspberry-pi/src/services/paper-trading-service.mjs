import { createHash, randomUUID } from "node:crypto";
import { MAX_PAPER_TRADING_MARKETS } from "../repositories/paper-trading-repository.mjs";
import { createPaperTradingFailureDiagnostic } from "./paper-trading-diagnostics.mjs";
import { CANDLE_INTERVAL_MS } from "./candle-intervals.mjs";
import { RUNTIME_CYCLE_INTERVAL_MS } from "./runtime-scheduler.mjs";
import {
  assessPositionExit,
  POSITION_EXIT_POLICY
} from "./position-exit-policy.mjs";
import {
  AI_TRADER_RULES,
  AI_TRADER_STRATEGY_VERSION,
  CRASH_REBOUND_RULES,
  CRASH_REBOUND_STRATEGY_VERSION,
  DEEP_DIP_RULES,
  DEEP_DIP_STRATEGY_VERSION,
  getPaperStrategyFamily,
  SQUEEZE_BREAKOUT_RULES,
  SQUEEZE_BREAKOUT_STRATEGY_VERSION,
  TREND_PULLBACK_RULES,
  TREND_PULLBACK_STRATEGY_VERSION
} from "./paper-strategy-engine.mjs";
import {
  buildStrategySwitchView,
  disabledVersionsFrom
} from "./strategy-switches.mjs";
import { buildTradingModeView } from "./trading-mode.mjs";
import { phaseBlocksEntry } from "./ai-trader-market-phase.mjs";
import { DEFAULT_STRATEGY_LIMITS, PORTFOLIO_POSITION_CEILING } from "./strategy-limits.mjs";
import { POSITION_SIZE_EUR, computeCapital, minPositionFor } from "./capital.mjs";

export const PAPER_TRADING_RULES = Object.freeze({
  maxPositionSizeFraction: 0.15,
  // Portfolio-wide maximum: 14 regular + 8 Squeeze Breakout + 10 AI Trader slots. Paper trading:
  // the number of positions should not block a good trade; shared cash is the real limit.
  maxOpenPositions: 32,
  maxOpenPositionsPerStrategy: 3,
  minimumConfidence: 70,
  cooldownMs: 60 * 60 * 1000,
  lossCooldownMs: 24 * 60 * 60 * 1000,
  crashReboundMaxOpenPositions: CRASH_REBOUND_RULES.basketSize,
  deepDipMaxOpenPositions: DEEP_DIP_RULES.maxOpenPositions,
  trendPullbackMaxOpenPositions: TREND_PULLBACK_RULES.maxOpenPositions,
  // Squeeze Breakout trades small positions from its own budget, outside the shared reserve
  // and the regular slot limit, so it cannot take budget or slots from the other strategies
  // (replay: docs/reports/SQUEEZE_BREAKOUT_STRATEGY_RESEARCH_2026-12-16.md). It still counts
  // toward the portfolio-wide maximum of open positions.
  squeezeBreakoutMaxOpenPositions: SQUEEZE_BREAKOUT_RULES.maxOpenPositions,
  squeezeBreakoutPositionFraction: 0.06,
  squeezeBreakoutReserve: 1000,
  // The AI Trader (a language model proposing trades) is deliberately small and has its own
  // budget and slots, outside the shared reserve and the regular slot limit, so an experiment
  // with model-driven trades cannot take budget from the rule-based strategies. It still
  // counts toward the portfolio-wide maximum of open positions and every drawdown limit.
  aiTraderMaxOpenPositions: AI_TRADER_RULES.maxOpenPositions,
  aiTraderPositionFraction: 0.075,
  aiTraderReserve: AI_TRADER_RULES.reserveEur,
  // Total euro budget the other strategies may have invested at once (entry value).
  regularPortfolioReserve: 2000,
  regularMaxOpenPositions: 14,
  marketDataFreshnessMs: 15 * 60 * 1000,
  futureTimestampToleranceMs: 60 * 1000,
  feeRate: 0.0025,
  slippageRate: 0.001,
  dailyDrawdownFraction: 0.05,
  maxPortfolioDrawdownFraction: 0.15,
  emergencyDrawdownFraction: 0.20
});

const TRADE_DECISIONS = new Set(["BUY", "SELL"]);
const SYMBOL_PATTERN = /^[A-Z0-9]+-EUR$/;
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const SCALE = 1_000_000_000_000n;

export class PaperTradingServiceError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = "PaperTradingServiceError";
    this.code = code;
    this.component = "paper-trading-service";
  }
}

export class PaperTradingConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = "PaperTradingConfigurationError";
    this.code = "PAPER_TRADING_CONFIGURATION_INVALID";
    this.component = "configuration";
  }
}

export function createPaperTradingDatabaseConfig(config, env = process.env) {
  const user = config.paperTrading?.databaseUser || "";
  const password = config.paperTrading?.databasePassword || "";
  const ingestionUser = env.INGESTION_DATABASE_USER?.trim() || config.database.user;
  const aiUser = config.aiAnalysis?.databaseUser || "";
  if (!user || !password) {
    throw new PaperTradingConfigurationError(
      "PAPER_DATABASE_USER and PAPER_DATABASE_PASSWORD are required for paper trading."
    );
  }
  if ([config.database.user, ingestionUser, aiUser].includes(user)) {
    throw new PaperTradingConfigurationError(
      "PAPER_DATABASE_USER must be distinct from the API, ingestion, and AI database users."
    );
  }
  return Object.freeze({
    ...config,
    database: Object.freeze({
      ...config.database,
      user,
      password
    })
  });
}

export function createPaperTradingService({
  repository,
  tradeNotifier = null,
  now = () => new Date(),
  logger = console,
  // { executor } from live-execution.mjs. Present only when ENABLE_LIVE_TRADING=true with valid
  // exchange credentials; without it a LIVE mode row never trades (fail closed).
  live = null,
  // { limits() } from strategy-limits.mjs: positions each strategy may hold (Settings page).
  strategyLimits = null,
  // { get(mode) } from trade-size-store.mjs: euro size of one position (Settings page).
  tradeSize = null,
  // () => share (0-1) of the starting capital the AI Trader may hold now, from the market situation
  // (ai-capital-share.mjs). Null or unreadable: no extra limit besides the usual ones.
  aiCapitalShare = null,
  // async () => the market phase in force ({ phase, fresh }) from the AI Trader review. Null or failing: unknown, no restriction.
  marketPhase = null
} = {}) {
  if (!repository
    || typeof repository.withTransaction !== "function"
    || typeof repository.tryAcquireRunLock !== "function"
    || typeof repository.getSystemPortfolio !== "function"
    || typeof repository.listLatestDecisions !== "function"
    || typeof repository.recordPaperExecutionAttempt !== "function"
    || typeof repository.recordPaperExitEvaluation !== "function"
    || typeof repository.listPositionExitCandles !== "function"
    || typeof repository.updatePositionExitState !== "function"
    || (tradeNotifier !== null && typeof tradeNotifier !== "function")
    || typeof now !== "function") {
    throw new TypeError("A paper-trading repository and clock are required.");
  }

  // PAPER unless the newest trading-mode row says exactly LIVE. A missing table is PAPER; any other
  // read error propagates, so the cycle fails instead of guessing.
  async function readTradingMode() {
    if (typeof repository.readTradingMode !== "function") {
      return "PAPER";
    }
    return buildTradingModeView(await repository.readTradingMode()).mode;
  }

  // When the operator last switched to LIVE (a Date), or null in PAPER mode. The live view uses it so that
  // it starts without anything from the paper period (decisions, AI reviews, analytics history).
  async function readLiveSince() {
    if (typeof repository.readTradingMode !== "function") {
      return null;
    }
    const view = buildTradingModeView(await repository.readTradingMode());
    const since = view.mode === "LIVE" && view.changedAt ? new Date(view.changedAt) : null;
    return since && Number.isFinite(since.getTime()) ? since : null;
  }

  function readTradeSize(mode = "PAPER") {
    try {
      return tradeSize?.get(mode) ?? POSITION_SIZE_EUR;
    } catch {
      return POSITION_SIZE_EUR;
    }
  }

  // The AI Trader's experiment-push buys ("[experiment pick]" thesis) have their own size (Settings, "PUSH").
  // In live trading the live trade size stays the largest single order, so the push size never exceeds it.
  function readBuySize(decision, isLive) {
    const base = readTradeSize(isLive ? "LIVE" : "PAPER");
    if (!isPushBuy(decision)) {
      return base;
    }
    try {
      const push = tradeSize?.get("PUSH");
      return Number.isFinite(push) ? (isLive ? Math.min(push, base) : push) : base;
    } catch {
      return base;
    }
  }

  function readAiShare() {
    try {
      const share = aiCapitalShare?.();
      return Number.isFinite(share) && share > 0 && share <= 1 ? share : null;
    } catch {
      return null;
    }
  }

  function readStrategyLimits(mode = "PAPER") {
    try {
      return strategyLimits?.limits(mode) ?? DEFAULT_STRATEGY_LIMITS;
    } catch {
      return DEFAULT_STRATEGY_LIMITS;
    }
  }

  // Sells open positions now at the latest market price: one position ("Sell now" button) or every
  // paper position (when switching to live). `dryRun` only returns what it would cost and yield.
  // Costs (fee and slippage) are included. Always allowed, also while trading is paused: it only
  // reduces risk. The idempotency key is the one of the automatic exit, so a position can never be
  // sold twice.
  async function sellPositionsNow({ mode, positionId = null, dryRun = true }) {
    if (mode !== "PAPER" && mode !== "LIVE") {
      throw new TypeError("The trading mode must be PAPER or LIVE.");
    }
    if (positionId !== null && !UUID_PATTERN.test(positionId)) {
      throw new PaperTradingServiceError("POSITION_ID_INVALID", "The position ID is invalid.");
    }
    if (mode === "LIVE" && !live?.executor) {
      throw new PaperTradingServiceError(
        "LIVE_TRADING_UNAVAILABLE", "Live trading is not available on this runtime.");
    }
    const currentTime = readTime(now());
    const executedTrades = [];
    const outcome = await repository.withTransaction(async (client) => {
      if (!await repository.tryAcquireRunLock(client)) {
        throw new PaperTradingServiceError(
          "RUN_IN_PROGRESS", "A trading cycle is running. Try again in a moment.");
      }
      const account = await repository.getSystemPortfolio(client, mode);
      if (!account || account.status !== "READY") {
        return Object.freeze({ items: Object.freeze([]), totalPnl: 0, skipped: Object.freeze([]) });
      }
      const portfolio = account.portfolio;
      let positions = await repository.listOpenPositions(client, portfolio.id);
      if (positionId !== null) {
        positions = positions.filter(({ id }) => id === positionId);
        if (positions.length === 0) {
          throw new PaperTradingServiceError(
            "POSITION_NOT_OPEN", "This position is no longer open.");
        }
      }
      const marketData = indexMarketData(await repository.listMarketData(
        client, [...new Set(positions.map(({ symbol }) => symbol))].sort()));
      const unresolved = mode === "LIVE"
        ? new Set(await repository.listUnresolvedLiveOrderSymbols(client)) : new Set();
      const items = [];
      const skippedItems = [];
      for (const position of positions) {
        const market = marketData.get(position.symbol);
        if (!market || !isFresh(market.captured_at, currentTime)) {
          skippedItems.push({ id: position.id, symbol: position.symbol, reason: "STALE_MARKET_DATA" });
          continue;
        }
        if (unresolved.has(position.symbol)) {
          skippedItems.push({ id: position.id, symbol: position.symbol, reason: "UNRESOLVED_LIVE_ORDERS" });
          continue;
        }
        const price = market.price;
        // The estimate always uses the paper cost model (0.25% fee, 0.10% slippage); a live fill
        // can differ slightly, and the real fill is what gets booked.
        let quote = await repository.quoteSell(client, {
          marketPrice: price, amount: position.amount, entryCostBasis: position.entry_cost_basis
        });
        if (dryRun) {
          items.push({
            id: position.id, symbol: position.symbol, strategyVersion: position.strategy_version,
            amount: Number(position.amount), price: Number(price), fee: Number(quote.fee),
            slippage: Number(quote.slippage), netProceeds: Number(quote.net_proceeds),
            pnl: Number(quote.realized_pnl)
          });
          continue;
        }
        let clientOrderId = null;
        if (mode === "LIVE") {
          clientOrderId = randomUUID();
          const sold = await live.executor.sell({
            portfolioId: portfolio.id, symbol: position.symbol, positionAmount: position.amount,
            entryCostBasis: position.entry_cost_basis, marketPrice: price, clientOrderId
          });
          if (!sold.ok) {
            skippedItems.push({ id: position.id, symbol: position.symbol, reason: sold.code || sold.reason });
            continue;
          }
          quote = sold.quote;
        }
        const tradeState = await repository.insertSell(client, {
          portfolioId: portfolio.id,
          decisionId: null,
          idempotencyKey: createPositionExitIdempotencyKey(portfolio.id, position.id),
          symbol: position.symbol,
          marketPrice: price,
          quote,
          positionId: position.id,
          strategyVersion: position.strategy_version,
          executionReason: "MANUAL_SELL"
        });
        if (clientOrderId) {
          await repository.markLiveOrderBooked(client, clientOrderId, tradeState.tradeId);
        }
        executedTrades.push({
          tradeId: tradeState.tradeId, mode, side: "SELL", symbol: position.symbol,
          strategyVersion: position.strategy_version, executionPrice: quote.execution_price,
          quantity: quote.amount, realizedPnl: quote.realized_pnl, executionReason: "MANUAL_SELL"
        });
        items.push({
          id: position.id, symbol: position.symbol, strategyVersion: position.strategy_version,
          amount: Number(quote.amount), price: Number(quote.execution_price), fee: Number(quote.fee),
          slippage: Number(quote.slippage), netProceeds: Number(quote.net_proceeds),
          pnl: Number(quote.realized_pnl)
        });
      }
      return Object.freeze({
        items: Object.freeze(items),
        skipped: Object.freeze(skippedItems),
        totalPnl: items.reduce((sum, item) => sum + item.pnl, 0)
      });
    });
    if (tradeNotifier) {
      await Promise.all(executedTrades.map(async (trade) => {
        try {
          await tradeNotifier(trade);
        } catch {
          logger.error(JSON.stringify({ event: "paper_trade_notification_failed", tradeId: trade.tradeId }));
        }
      }));
    }
    return outcome;
  }

  return Object.freeze({
    readTradingMode,
    readLiveSince,
    sellPositionsNow,
    async listOpenPositionSymbols() {
      const tradingMode = await readTradingMode();
      if (tradingMode === "LIVE" && !live?.executor) {
        return Object.freeze({ status: "LIVE_TRADING_UNAVAILABLE", symbols: Object.freeze([]) });
      }
      return repository.withTransaction(async (client) => {
        const systemAccount = await repository.getSystemPortfolio(client, tradingMode);
        if (!systemAccount
          || !["READY", "PROFILE_MISSING", "PORTFOLIO_MISSING"].includes(systemAccount.status)) {
          throw new PaperTradingServiceError(
            "PAPER_TRADING_SYSTEM_PROFILE_INVALID",
            "The system profile repository returned an invalid state."
          );
        }
        if (systemAccount.status !== "READY") {
          return Object.freeze({ status: systemAccount.status, symbols: Object.freeze([]) });
        }
        const positions = await repository.listOpenPositions(
          client,
          systemAccount.portfolio.id
        );
        if (positions.length > PORTFOLIO_POSITION_CEILING) {
          throw new PaperTradingServiceError(
            "PAPER_TRADING_POSITION_LIMIT_EXCEEDED",
            "The open-position count exceeds the configured monitor limit."
          );
        }
        return Object.freeze({
          status: "READY",
          symbols: Object.freeze(
            [...new Set(positions.map(({ symbol }) => symbol))].sort()
          )
        });
      });
    },

    async run({ analysisRunId = null, exitOnly = false } = {}) {
      const currentTime = readTime(now());
      if (typeof exitOnly !== "boolean") {
        throw new TypeError("The paper-trading exit-only mode must be a boolean.");
      }
      if (analysisRunId !== null && !UUID_PATTERN.test(analysisRunId)) {
        throw new PaperTradingServiceError(
          "PAPER_TRADING_ANALYSIS_RUN_ID_INVALID",
          "The AI analysis run ID is invalid."
        );
      }
      const evaluationRunId = randomUUID();
      const executedTrades = [];
      // Switched-off strategies open nothing. If the switches cannot be read, no strategy may
      // open a position either (fail safe); exits continue.
      let disabledStrategyVersions = new Set();
      let strategySwitchesUnavailable = false;
      if (!exitOnly && typeof repository.readStrategySwitches === "function") {
        try {
          disabledStrategyVersions = disabledVersionsFrom(
            buildStrategySwitchView(await repository.readStrategySwitches())
          );
        } catch (error) {
          strategySwitchesUnavailable = true;
          logger.error(JSON.stringify({
            event: "paper_strategy_switches_unavailable",
            code: typeof error?.code === "string" ? error.code : "UNKNOWN",
            component: "paper-trading-service"
          }));
        }
      }
      // Market phase (ai-trader-market-phase.mjs): in RISK_OFF Squeeze Breakout opens nothing, Trend Pullback only when the weakness is broad.
      let marketPhaseNow = null;
      if (!exitOnly && typeof marketPhase === "function") {
        marketPhaseNow = await Promise.resolve().then(() => marketPhase()).catch(() => null);
      }
      try {
        const tradingMode = await readTradingMode();
        const isLive = tradingMode === "LIVE";
        if (isLive && !live?.executor) {
          // The mode row says LIVE but this process cannot place real orders (flag or credentials
          // removed). Do nothing, loudly: existing live positions stay untouched on the exchange.
          logger.error(JSON.stringify({
            event: "live_trading_unavailable",
            component: "paper-trading-service"
          }));
          return skipped("LIVE_TRADING_UNAVAILABLE");
        }
        const tradingResult = await repository.withTransaction(async (client) => {
          if (!await repository.tryAcquireRunLock(client)) {
            return skipped("RUN_IN_PROGRESS");
          }
          const agentStatus = await repository.getAgentStatus(client, { forUpdate: true });
          if (!agentStatus) {
            throw new PaperTradingServiceError(
              "PAPER_TRADING_STATUS_ROW_MISSING",
              "The existing singleton runtime status row is missing."
            );
          }
          if (agentStatus.status === "ANALYZING") {
            return skipped("AI_ANALYSIS_IN_PROGRESS");
          }

          const systemAccount = await repository.getSystemPortfolio(client, tradingMode);
          if (!systemAccount
            || !["READY", "PROFILE_MISSING", "PORTFOLIO_MISSING"].includes(systemAccount.status)) {
            throw new PaperTradingServiceError(
              "PAPER_TRADING_SYSTEM_PROFILE_INVALID",
              "The system profile repository returned an invalid state."
            );
          }
          // Live: symbols with an unreconciled real order. No new order on them, and no new BUY at
          // all while any exists.
          const unresolvedLiveSymbols = isLive
            ? new Set(await repository.listUnresolvedLiveOrderSymbols(client))
            : new Set();
          if (systemAccount.status !== "READY") {
            const code = systemAccount.status === "PROFILE_MISSING"
              ? "SYSTEM_PROFILE_NOT_PROVISIONED"
              : "SYSTEM_PORTFOLIO_NOT_PROVISIONED";
            const message = JSON.stringify({
              event: "paper_trading_not_provisioned",
              code,
              component: "paper-trading-service"
            });
            const log = typeof logger.warn === "function" ? logger.warn : logger.error;
            log.call(logger, message);
            return skipped(code);
          }
          const portfolios = [systemAccount.portfolio];
          const decisions = exitOnly
            ? []
            : await repository.listLatestDecisions(client);
          const openPositionsByPortfolio = new Map();
          const symbols = new Set(decisions.map(({ symbol }) => symbol));
          for (const portfolio of portfolios) {
            const positions = await repository.listOpenPositions(client, portfolio.id);
            openPositionsByPortfolio.set(portfolio.id, positions);
            for (const position of positions) {
              symbols.add(position.symbol);
            }
          }
          const marketRows = await repository.listMarketData(client, [...symbols].sort());
          const marketData = indexMarketData(marketRows);
          let emergencyStatus = await repository.getLatestEmergencyStatus(client);
          let emergencyReasonCode = emergencyStatus === "PAUSED"
            ? "TRADING_PAUSED"
            : emergencyStatus === "EMERGENCY_STOP" ? "EMERGENCY_STOP_ACTIVE" : null;
          let effectiveAgentStatus = agentStatus.status;
          const result = {
            status: "COMPLETED",
            portfoliosProcessed: 0,
            decisionsProcessed: 0,
            tradesExecuted: 0,
            automaticExits: 0,
            exitEvaluations: 0,
            duplicates: 0,
            skipped: 0,
            signalsByStrategy: summarizeSignals(decisions),
            blockedOrdersByReason: {},
            staleMarkets: [],
            openPositions: [],
            availableBalance: "0",
            investedValue: "0",
            portfolioValue: "0"
          };
          const recordAttempt = async (attempt) => {
            await recordExecutionAttempt(repository, client, {
              ...attempt,
              market: marketData.get(attempt.decision.symbol) || null
            });
            if (attempt.outcome === "SKIPPED") {
              result.blockedOrdersByReason[attempt.reasonCode] =
                (result.blockedOrdersByReason[attempt.reasonCode] || 0) + 1;
            }
          };

          for (const portfolio of portfolios) {
            await repository.refreshOpenPositionPrices(
              client,
              portfolio.id,
              currentTime
            );
            let state = await repository.refreshPortfolioState(
              client,
              portfolio.id,
              currentTime
            );
            result.portfoliosProcessed += 1;
            if (isAtOrBelowFraction(
              state.portfolioValue,
              state.peakValue,
              1 - PAPER_TRADING_RULES.emergencyDrawdownFraction
            )) {
              if (emergencyStatus !== "EMERGENCY_STOP") {
                await repository.setEmergencyStop(
                  client,
                  `Portfolio ${portfolio.id} reached the 20% emergency drawdown threshold.`
                );
                emergencyStatus = "EMERGENCY_STOP";
              }
              emergencyReasonCode = "EMERGENCY_DRAWDOWN_STOP";
              effectiveAgentStatus = await repository.updateStatusInTransaction(client, {
                status: "STOPPED",
                errorMessage: isLive
                  ? "Live portfolio emergency drawdown threshold reached."
                  : "Paper portfolio emergency drawdown threshold reached.",
                lastRunAt: null,
                updatedAt: currentTime
              });
            }

            let openPositions = await repository.listOpenPositions(client, portfolio.id);
            const existingKeys = exitOnly
              ? new Map()
              : await repository.listExistingTradeKeys(
                client,
                decisions.map(({ id }) => createTradeIdempotencyKey(portfolio.id, id))
              );
            let cooldowns = new Map();
            let lossExitCooldowns = new Map();
            if (!exitOnly) {
              const cooldownState = await repository.listCooldowns(
                client,
                portfolio.id,
                [...new Set(decisions.map(({ symbol }) => symbol))].sort()
              );
              const allCooldowns = cooldownState instanceof Map
                ? cooldownState
                : cooldownState?.all;
              const lossExitCooldownMap = cooldownState instanceof Map
                || cooldownState?.lossExit === undefined
                ? new Map()
                : cooldownState.lossExit;
              if (!(allCooldowns instanceof Map) || !(lossExitCooldownMap instanceof Map)) {
                throw new PaperTradingServiceError(
                  "PAPER_TRADING_COOLDOWN_DATA_INVALID",
                  "The paper-trading repository returned invalid cooldown state."
                );
              }
              cooldowns = allCooldowns;
              lossExitCooldowns = lossExitCooldownMap;
            }

            const exitCandles = openPositions.length > 0
              ? await repository.listPositionExitCandles(client, openPositions, currentTime)
              : [];
            const candlesBySymbol = groupExitCandles(exitCandles);
            for (const position of [...openPositions]) {
              const market = marketData.get(position.symbol);
              const marketFresh = Boolean(market && isFresh(market.captured_at, currentTime));
              const assessment = assessPositionExit(
                position,
                marketFresh ? market.price : position.current_price,
                candlesBySymbol.get(position.symbol) || [],
                currentTime,
                marketFresh
              );
              const delayedCandleExit = assessment.shouldExit
                && assessment.triggerSource === "1M_CANDLE"
                && isExitCandleDelayed(assessment.lastExitCheckedAt, currentTime);
              const saveExitEvaluation = async ({
                outcome,
                reasonCode,
                tradeId = null,
                exitPrice = null,
                triggerSource = assessment.triggerSource || null
              }) => {
                await repository.recordPaperExitEvaluation(client, {
                  evaluationRunId,
                  analysisRunId,
                  portfolioId: portfolio.id,
                  positionId: position.id,
                  symbol: position.symbol,
                  strategyVersion: position.strategy_version,
                  evaluatedAt: currentTime,
                  outcome,
                  reasonCode,
                  triggerSource,
                  triggerCandleAt: assessment.triggerCandleAt || null,
                  marketPrice: market?.price ?? null,
                  marketSnapshotAt: market?.captured_at ?? null,
                  marketBid: market?.bid ?? null,
                  marketAsk: market?.ask ?? null,
                  exitPrice,
                  assessment,
                  tradeId
                });
                result.exitEvaluations += 1;
              };
              if (delayedCandleExit && !marketFresh) {
                await saveExitEvaluation({
                  outcome: "SKIPPED",
                  reasonCode: "STALE_MARKET_DATA",
                  triggerSource: "DELAYED_1M_CANDLE"
                });
                logPositionExitDeferred(logger, position, assessment);
                continue;
              }
              const savedExitState = await repository.updatePositionExitState(client, {
                positionId: position.id,
                highWaterPrice: assessment.highWaterPrice,
                trailingStopPrice: assessment.trailingStopPrice,
                lastExitCheckedAt: assessment.lastExitCheckedAt
              });
              if (!marketFresh) {
                logPositionExitDataQuality(
                  logger,
                  position,
                  market ? "STALE_MARKET_DATA" : "MISSING_MARKET_DATA"
                );
              }
              if (assessment.dataQuality !== "VALID") {
                logPositionExitDataQuality(logger, position, assessment.dataQuality);
              }
              if (!assessment.shouldExit) {
                await saveExitEvaluation({
                  outcome: "NO_ACTION",
                  reasonCode: "NO_EXIT_TRIGGERED"
                });
                continue;
              }
              if (!marketFresh && assessment.triggerSource !== "1M_CANDLE") {
                await saveExitEvaluation({
                  outcome: "SKIPPED",
                  reasonCode: "STALE_MARKET_DATA"
                });
                continue;
              }

              const exitPrice = delayedCandleExit
                ? market.price
                : assessment.exitPrice || market.price;
              const triggerSource = delayedCandleExit
                ? "DELAYED_1M_CANDLE"
                : assessment.triggerSource;
              let quote;
              let liveClientOrderId = null;
              if (isLive) {
                if (unresolvedLiveSymbols.has(position.symbol)) {
                  logLiveSkip(logger, position.symbol, "UNRESOLVED_LIVE_ORDERS");
                  continue;
                }
                liveClientOrderId = randomUUID();
                const sold = await live.executor.sell({
                  portfolioId: portfolio.id,
                  symbol: position.symbol,
                  positionAmount: position.amount,
                  entryCostBasis: position.entry_cost_basis,
                  marketPrice: exitPrice,
                  clientOrderId: liveClientOrderId
                });
                if (!sold.ok) {
                  // The position stays open; the exit is retried next cycle.
                  logLiveSkip(logger, position.symbol, sold.code || sold.reason);
                  continue;
                }
                quote = sold.quote;
              } else {
                quote = await repository.quoteSell(client, {
                  marketPrice: exitPrice,
                  amount: position.amount,
                  entryCostBasis: position.entry_cost_basis
                });
              }
              const tradeState = await repository.insertSell(client, {
                portfolioId: portfolio.id,
                decisionId: null,
                idempotencyKey: createPositionExitIdempotencyKey(
                  portfolio.id,
                  position.id
                ),
                symbol: position.symbol,
                marketPrice: exitPrice,
                quote,
                positionId: position.id,
                strategyVersion: position.strategy_version,
                executionReason: assessment.exitReason
              });
              if (liveClientOrderId) {
                await repository.markLiveOrderBooked(client, liveClientOrderId, tradeState.tradeId);
              }
              await saveExitEvaluation({
                outcome: "EXECUTED",
                reasonCode: assessment.exitReason,
                tradeId: tradeState.tradeId,
                exitPrice,
                triggerSource
              });
              executedTrades.push({
                tradeId: tradeState.tradeId,
                mode: tradingMode,
                side: "SELL",
                symbol: position.symbol,
                strategyVersion: position.strategy_version,
                executionPrice: quote.execution_price,
                quantity: quote.amount,
                realizedPnl: quote.realized_pnl,
                executionReason: assessment.exitReason
              });
              state = Object.freeze({ ...state, ...tradeState });
              openPositions = openPositions.filter(({ id }) => id !== position.id);
              cooldowns.set(position.symbol, currentTime);
              if (Number(quote.realized_pnl) < 0) {
                lossExitCooldowns.set(position.symbol, currentTime);
              }
              result.tradesExecuted += 1;
              result.automaticExits += 1;
              logPositionExitExecuted(
                logger,
                position,
                exitPrice,
                savedExitState,
                quote,
                triggerSource
              );
            }

            for (const decision of decisions) {
              result.decisionsProcessed += 1;
              const idempotencyKey = createTradeIdempotencyKey(portfolio.id, decision.id);
              if (existingKeys.has(idempotencyKey)) {
                result.duplicates += 1;
                if (TRADE_DECISIONS.has(decision.decision)) {
                  await recordAttempt({
                    evaluationRunId,
                    portfolioId: portfolio.id,
                    decision,
                    evaluatedAt: currentTime,
                    outcome: "DUPLICATE",
                    reasonCode: "DUPLICATE_TRADE",
                    tradeId: existingKeys.get(idempotencyKey)
                  });
                }
                continue;
              }
              if (!TRADE_DECISIONS.has(decision.decision)) {
                result.skipped += 1;
                continue;
              }
              if (isStale(decision.created_at, currentTime)
                || isTrendPullbackBuyFromSupersededCandle(decision, currentTime)) {
                result.skipped += 1;
                await recordAttempt({
                  evaluationRunId,
                  portfolioId: portfolio.id,
                  decision,
                  evaluatedAt: currentTime,
                  outcome: "SKIPPED",
                  reasonCode: "STALE_DECISION"
                });
                continue;
              }
              const market = marketData.get(decision.symbol);
              if (!market) {
                result.skipped += 1;
                await recordAttempt({
                  evaluationRunId,
                  portfolioId: portfolio.id,
                  decision,
                  evaluatedAt: currentTime,
                  outcome: "SKIPPED",
                  reasonCode: "MISSING_MARKET_DATA"
                });
                continue;
              }
              if (!isFresh(market.captured_at, currentTime)) {
                result.skipped += 1;
                await recordAttempt({
                  evaluationRunId,
                  portfolioId: portfolio.id,
                  decision,
                  evaluatedAt: currentTime,
                  outcome: "SKIPPED",
                  reasonCode: "STALE_MARKET_DATA"
                });
                continue;
              }

              if (decision.decision === "BUY") {
                const skipReason = getBuySkipReason({
                  decision,
                  emergencyStatus,
                  emergencyReasonCode,
                  agentStatus: effectiveAgentStatus,
                  openPositions,
                  marketData,
                  currentTime,
                  cooldownAt: cooldowns.get(decision.symbol),
                  lossExitAt: lossExitCooldowns.get(decision.symbol),
                  state,
                  limits: readStrategyLimits(isLive ? "LIVE" : "PAPER"),
                  tradeSizeEur: readBuySize(decision, isLive),
                  aiShare: readAiShare(),
                  strategyDisabled: strategySwitchesUnavailable
                    || disabledStrategyVersions.has(decision.strategy_version)
                }) || (isLive && unresolvedLiveSymbols.size > 0 ? "UNRESOLVED_LIVE_ORDERS" : null);
                if (skipReason) {
                  result.skipped += 1;
                  await recordAttempt({
                    evaluationRunId,
                    portfolioId: portfolio.id,
                    decision,
                    evaluatedAt: currentTime,
                    outcome: "SKIPPED",
                    reasonCode: skipReason
                  });
                  continue;
                }
                // The market phase is checked last (2026-12-23): a signal that a position limit, a cooldown or another
                // rule refuses anyway is logged with that reason, so MARKET_PHASE_RISK_OFF counts only the entries the
                // phase alone stopped.
                const phaseSkip = phaseBlocksEntry(decision.strategy_version, marketPhaseNow);
                if (phaseSkip === "MARKET_PHASE_RISK_OFF") {
                  result.skipped += 1;
                  await recordAttempt({
                    evaluationRunId,
                    portfolioId: portfolio.id,
                    decision,
                    evaluatedAt: currentTime,
                    outcome: "SKIPPED",
                    reasonCode: phaseSkip
                  });
                  continue;
                }

                // Whole starting capital, positions of 150 euro, never the realized profit.
                const capital = computeCapital({
                  startingBalance: state.startingBalance,
                  availableBalance: state.availableBalance,
                  openPositions
                });
                const maximumNotional = Math.min(
                  readBuySize(decision, isLive),
                  capital.usable / (1 + PAPER_TRADING_RULES.feeRate)
                );
                const quote = await repository.quoteBuy(client, {
                  marketPrice: market.price,
                  availableBalance: capital.usable.toFixed(12),
                  maxNotional: maximumNotional.toFixed(12),
                  feeRate: PAPER_TRADING_RULES.feeRate,
                  slippageRate: PAPER_TRADING_RULES.slippageRate
                });
                if (decimalCompare(quote.amount, "0") <= 0 || !quote.affordable) {
                  result.skipped += 1;
                  await recordAttempt({
                    evaluationRunId,
                    portfolioId: portfolio.id,
                    decision,
                    evaluatedAt: currentTime,
                    outcome: "SKIPPED",
                    reasonCode: quote.affordable ? "ZERO_POSITION_SIZE" : "INSUFFICIENT_FUNDS"
                  });
                  continue;
                }
                let buyQuote = quote;
                let liveBuyOrderId = null;
                if (isLive) {
                  // Sizing and every limit above came from the Risk Manager; the exchange now
                  // executes that size and the REAL fill is what gets booked.
                  liveBuyOrderId = randomUUID();
                  const bought = await live.executor.buy({
                    portfolioId: portfolio.id,
                    symbol: decision.symbol,
                    notionalEur: Number(quote.notional),
                    marketPrice: Number(market.price),
                    clientOrderId: liveBuyOrderId
                  });
                  if (!bought.ok) {
                    result.skipped += 1;
                    await recordAttempt({
                      evaluationRunId,
                      portfolioId: portfolio.id,
                      decision,
                      evaluatedAt: currentTime,
                      outcome: "SKIPPED",
                      reasonCode: LIVE_SKIP_REASONS.has(bought.reason) ? bought.reason : "LIVE_ORDER_FAILED"
                    });
                    continue;
                  }
                  buyQuote = bought.quote;
                }
                const buyResult = await repository.insertBuy(client, {
                  portfolioId: portfolio.id,
                  decisionId: decision.id,
                  idempotencyKey,
                  symbol: decision.symbol,
                  strategyVersion: decision.strategy_version,
                  quote: buyQuote,
                  marketPrice: market.price
                });
                const { tradeId, positionId, ...tradeState } = buyResult;
                if (liveBuyOrderId) {
                  await repository.markLiveOrderBooked(client, liveBuyOrderId, tradeId);
                }
                executedTrades.push({
                  tradeId,
                  mode: tradingMode,
                  side: "BUY",
                  symbol: decision.symbol,
                  strategyVersion: decision.strategy_version,
                  executionPrice: buyQuote.execution_price,
                  quantity: buyQuote.amount,
                  executionReason: "AI_DECISION"
                });
                state = Object.freeze({ ...state, ...tradeState });
                openPositions.push({
                  id: positionId,
                  symbol: decision.symbol,
                  amount: buyQuote.amount,
                  entry_price: buyQuote.entry_price,
                  current_price: market.price,
                  strategy_version: decision.strategy_version,
                  last_exit_checked_at: currentTime,
                  created_at: currentTime
                });
                await recordAttempt({
                  evaluationRunId,
                  portfolioId: portfolio.id,
                  decision,
                  evaluatedAt: currentTime,
                  outcome: "EXECUTED",
                  reasonCode: "TRADE_EXECUTED",
                  tradeId
                });
                existingKeys.set(idempotencyKey, tradeId);
              } else {
                const matchingPositions = openPositions.filter(
                  ({ symbol, strategy_version: strategyVersion }) =>
                    symbol === decision.symbol && strategyVersion === decision.strategy_version
                );
                if (matchingPositions.length === 0) {
                  result.skipped += 1;
                  await recordAttempt({
                    evaluationRunId,
                    portfolioId: portfolio.id,
                    decision,
                    evaluatedAt: currentTime,
                    outcome: "SKIPPED",
                    reasonCode: "NO_OPEN_POSITION"
                  });
                  continue;
                }
                const position = matchingPositions[0];
                const positionTotals = await repository.getOpenPositionTotals(
                  client,
                  portfolio.id,
                  decision.symbol
                );
                let quote;
                let liveSellOrderId = null;
                if (isLive) {
                  if (unresolvedLiveSymbols.has(decision.symbol)) {
                    result.skipped += 1;
                    await recordAttempt({
                      evaluationRunId,
                      portfolioId: portfolio.id,
                      decision,
                      evaluatedAt: currentTime,
                      outcome: "SKIPPED",
                      reasonCode: "UNRESOLVED_LIVE_ORDERS"
                    });
                    continue;
                  }
                  liveSellOrderId = randomUUID();
                  const sold = await live.executor.sell({
                    portfolioId: portfolio.id,
                    symbol: decision.symbol,
                    positionAmount: positionTotals.amount,
                    entryCostBasis: positionTotals.entryCostBasis,
                    marketPrice: Number(market.price),
                    clientOrderId: liveSellOrderId
                  });
                  if (!sold.ok) {
                    result.skipped += 1;
                    await recordAttempt({
                      evaluationRunId,
                      portfolioId: portfolio.id,
                      decision,
                      evaluatedAt: currentTime,
                      outcome: "SKIPPED",
                      reasonCode: LIVE_SKIP_REASONS.has(sold.reason) ? sold.reason : "LIVE_ORDER_FAILED"
                    });
                    continue;
                  }
                  quote = sold.quote;
                } else {
                  quote = await repository.quoteSell(client, {
                    marketPrice: market.price,
                    amount: positionTotals.amount,
                    entryCostBasis: positionTotals.entryCostBasis
                  });
                }
                const sellResult = await repository.insertSell(client, {
                  portfolioId: portfolio.id,
                  decisionId: decision.id,
                  idempotencyKey,
                  symbol: decision.symbol,
                  marketPrice: market.price,
                  quote,
                  positionId: position.id,
                  strategyVersion: decision.strategy_version
                });
                const { tradeId, ...tradeState } = sellResult;
                if (liveSellOrderId) {
                  await repository.markLiveOrderBooked(client, liveSellOrderId, tradeId);
                }
                executedTrades.push({
                  tradeId,
                  mode: tradingMode,
                  side: "SELL",
                  symbol: decision.symbol,
                  strategyVersion: decision.strategy_version,
                  executionPrice: quote.execution_price,
                  quantity: quote.amount,
                  realizedPnl: quote.realized_pnl,
                  executionReason: "AI_DECISION"
                });
                state = Object.freeze({ ...state, ...tradeState });
                await recordAttempt({
                  evaluationRunId,
                  portfolioId: portfolio.id,
                  decision,
                  evaluatedAt: currentTime,
                  outcome: "EXECUTED",
                  reasonCode: "TRADE_EXECUTED",
                  tradeId
                });
                existingKeys.set(idempotencyKey, tradeId);
                openPositions = openPositions.filter(({ id }) => id !== position.id);
              }
              cooldowns.set(decision.symbol, currentTime);
              if (decision.decision === "SELL" && Number(executedTrades.at(-1)?.realizedPnl) < 0) {
                lossExitCooldowns.set(decision.symbol, currentTime);
              }
              result.tradesExecuted += 1;
            }

            const positionMarketValue = openPositions.reduce((sum, position) => {
              const price = marketData.get(position.symbol)?.price || position.current_price;
              return sum + Number(position.amount) * Number(price);
            }, 0);
            result.openPositions = openPositions.map(({ id, symbol, strategy_version }) => ({
              id,
              symbol,
              strategyVersion: strategy_version
            }));
            result.availableBalance = state.availableBalance;
            result.investedValue = positionMarketValue.toFixed(12);
            result.portfolioValue = state.portfolioValue;
            result.staleMarkets = [...new Set([
              ...decisions.map(({ symbol }) => symbol),
              ...openPositions.map(({ symbol }) => symbol)
            ])].filter((symbol) => {
              const market = marketData.get(symbol);
              return !market || !isFresh(market.captured_at, currentTime);
            }).sort();
          }
          return Object.freeze({
            ...result,
            blockedOrdersByReason: Object.freeze({ ...result.blockedOrdersByReason }),
            openPositions: Object.freeze(result.openPositions.map((position) =>
              Object.freeze(position)
            )),
            staleMarkets: Object.freeze(result.staleMarkets)
          });
        });
        if (tradeNotifier) {
          await Promise.all(executedTrades.map(async (trade) => {
            try {
              await tradeNotifier(trade);
            } catch (error) {
              logger.error(JSON.stringify({
                event: "paper_trade_notification_failed",
                code: safeErrorCode(error),
                tradeId: trade.tradeId,
                side: trade.side,
                symbol: trade.symbol
              }));
            }
          }));
        }
        if (tradingResult.status === "COMPLETED") {
          const log = typeof logger.info === "function" ? logger.info : logger.log;
          if (typeof log === "function") {
            log.call(logger, JSON.stringify({
              event: "paper_trading_cycle_summary",
              component: "paper-trading-service",
              strategySignals: tradingResult.signalsByStrategy,
              blockedOrdersByReason: tradingResult.blockedOrdersByReason,
              staleMarkets: tradingResult.staleMarkets,
              openPositions: tradingResult.openPositions,
              cash: tradingResult.availableBalance,
              investedValue: tradingResult.investedValue,
              portfolioValue: tradingResult.portfolioValue,
              tradesExecuted: tradingResult.tradesExecuted,
              automaticExits: tradingResult.automaticExits
            }));
          }
        }
        return tradingResult;
      } catch (error) {
        const wrapped = error instanceof PaperTradingServiceError
          ? error
          : new PaperTradingServiceError(
            error?.code || "PAPER_TRADING_FAILED",
            "The paper trading cycle failed and was rolled back.",
            error
          );
        logger.error(JSON.stringify(createPaperTradingFailureDiagnostic(wrapped)));
        throw wrapped;
      }
    },
    readAgentStatus() {
      return repository.readAgentStatus();
    },
    async readStrategySwitches() {
      if (typeof repository.readStrategySwitches !== "function") {
        return buildStrategySwitchView([]);
      }
      return buildStrategySwitchView(await repository.readStrategySwitches());
    },
    async setStrategySwitch({ strategyKey, enabled, reason = null, changedBy }) {
      const changed = await repository.setStrategySwitch({ strategyKey, enabled, reason, changedBy });
      logger.info(JSON.stringify({
        event: "paper_strategy_switch_changed",
        strategy: strategyKey,
        enabled,
        changed,
        component: "paper-trading-service"
      }));
      return changed;
    },
    // Emergency control by the operator. New positions are blocked in every strategy while the state is
    // not NORMAL (see getBuySkipReason); automatic exits and market data collection continue.
    async setEmergencyState({ status, reason = null, changedBy = null }) {
      const changed = await repository.setEmergencyState({ status, reason });
      logger.warn?.(JSON.stringify({
        event: "paper_emergency_state_changed",
        status,
        changed,
        changedBy: typeof changedBy === "string" ? changedBy.slice(0, 100) : null,
        component: "paper-trading-service"
      }));
      return changed;
    },
    updateAgentStatus({ status, lastRunAt = null, errorMessage = null, updatedAt = now() }) {
      return repository.updateAgentStatus({
        status,
        lastRunAt,
        errorMessage,
        updatedAt: readTime(updatedAt)
      });
    }
  });
}

async function recordExecutionAttempt(repository, client, {
  evaluationRunId,
  portfolioId,
  decision,
  evaluatedAt,
  outcome,
  reasonCode,
  tradeId = null,
  market = null
}) {
  await repository.recordPaperExecutionAttempt(client, {
    evaluationRunId,
    portfolioId,
    decisionId: decision.id,
    symbol: decision.symbol,
    action: decision.decision,
    confidence: decision.confidence ?? null,
    decisionAt: decision.created_at,
    evaluatedAt,
    outcome,
    reasonCode,
    strategyVersion: decision.strategy_version,
    tradeId,
    analysisRunId: decision.analysis_run_id ?? null,
    marketPrice: market?.price ?? null,
    marketSnapshotAt: market?.captured_at ?? null,
    marketBid: market?.bid ?? null,
    marketAsk: market?.ask ?? null
  });
}

// A buy the AI Trader opened on the experiment push: its thesis starts with "[experiment pick]".
export function isPushBuy(decision) {
  return decision?.strategy_version === AI_TRADER_STRATEGY_VERSION
    && /^\[experiment pick\]/.test(String(decision?.indicators?.thesis ?? ""));
}

function getBuySkipReason({
  decision,
  emergencyStatus,
  emergencyReasonCode,
  agentStatus,
  openPositions,
  marketData,
  currentTime,
  cooldownAt,
  lossExitAt,
  state,
  limits = DEFAULT_STRATEGY_LIMITS,
  tradeSizeEur = POSITION_SIZE_EUR,
  aiShare = null,
  strategyDisabled = false
}) {
  if (emergencyStatus !== "NORMAL") {
    return emergencyReasonCode
      || (emergencyStatus === "PAUSED" ? "TRADING_PAUSED" : "EMERGENCY_STOP_ACTIVE");
  }
  if (strategyDisabled) {
    return "STRATEGY_DISABLED";
  }
  if (agentStatus === "STOPPED") {
    return "AGENT_STOPPED";
  }
  const confidence = typeof decision.confidence === "number"
    ? decision.confidence
    : typeof decision.confidence === "string" && decision.confidence.trim() !== ""
      ? Number(decision.confidence)
      : Number.NaN;
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 100
    || confidence < PAPER_TRADING_RULES.minimumConfidence) {
    return "LOW_CONFIDENCE";
  }
  if (openPositions.some((position) => {
    const positionMarket = marketData.get(position.symbol);
    return !positionMarket || !isFresh(positionMarket.captured_at, currentTime);
  })) {
    return "STALE_OPEN_POSITION_DATA";
  }
  const occupiedPosition = openPositions.find(({ symbol }) => symbol === decision.symbol);
  if (occupiedPosition) {
    return occupiedPosition.strategy_version === decision.strategy_version
      ? "POSITION_ALREADY_OPEN"
      : "MARKET_OCCUPIED_BY_OTHER_STRATEGY";
  }
  if (openPositions.length >= limits["portfolio-total"]) {
    return "MAX_OPEN_POSITIONS";
  }
  const isCrashRebound = decision.strategy_version === CRASH_REBOUND_STRATEGY_VERSION;
  const isDeepDip = decision.strategy_version === DEEP_DIP_STRATEGY_VERSION;
  const isTrendPullback = decision.strategy_version === TREND_PULLBACK_STRATEGY_VERSION;
  const isSqueezeBreakout = decision.strategy_version === SQUEEZE_BREAKOUT_STRATEGY_VERSION;
  const isAiTrader = decision.strategy_version === AI_TRADER_STRATEGY_VERSION;
  const strategyFamily = getPaperStrategyFamily(decision.strategy_version);
  if (strategyFamily === null || openPositions.filter(({ strategy_version: version }) =>
    getPaperStrategyFamily(version) === strategyFamily
  ).length >= (isCrashRebound
    ? limits["crash-rebound"]
    : isDeepDip
      ? limits["deep-dip"]
      : isTrendPullback
        ? limits["trend-pullback"]
        : isSqueezeBreakout
          ? limits["squeeze-breakout"]
          : isAiTrader
            ? limits["ai-trader"]
            : PAPER_TRADING_RULES.maxOpenPositionsPerStrategy)) {
    return "STRATEGY_POSITION_LIMIT";
  }
  // Squeeze Breakout and the AI Trader have their own budget and are outside the regular slot limit.
  if (!isSqueezeBreakout && !isAiTrader
    && openPositions.filter(isRegularPosition).length
      >= limits["regular-total"]) {
    return "REGULAR_STRATEGY_POSITION_LIMIT";
  }
  // The AI Trader may hold at most its market-dependent share of the starting capital, so the other
  // strategies keep room. Reported with the existing code STRATEGY_POSITION_LIMIT (no schema change).
  if (isAiTrader && aiShare !== null) {
    const aiInvested = openPositions
      .filter(({ strategy_version: version }) => version === AI_TRADER_STRATEGY_VERSION)
      .reduce((sum, position) => sum + Number(position.amount) * Number(position.entry_price ?? position.current_price), 0);
    if (aiInvested + minPositionFor(tradeSizeEur) > aiShare * Number(state.startingBalance)) {
      return "STRATEGY_POSITION_LIMIT";
    }
  }
  // No usable capital left (profit is locked and never used): no new position.
  if (computeCapital({
    startingBalance: state.startingBalance,
    availableBalance: state.availableBalance,
    openPositions
  }).usable / (1 + PAPER_TRADING_RULES.feeRate) < minPositionFor(tradeSizeEur)) {
    return "REGULAR_STRATEGY_BUDGET_EXHAUSTED";
  }
  if (isInCooldown(cooldownAt, currentTime, PAPER_TRADING_RULES.cooldownMs)) {
    return "COOLDOWN_ACTIVE";
  }
  // Crash Rebound buys right after market-wide stop-outs by design, so the 24-hour
  // per-market loss cooldown does not apply to it; the regular cooldown still does.
  if (!isCrashRebound
    && isInCooldown(lossExitAt, currentTime, PAPER_TRADING_RULES.lossCooldownMs)) {
    return "COOLDOWN_ACTIVE";
  }
  if (isAtOrBelowFraction(
    state.portfolioValue,
    state.dailyStartValue,
    1 - PAPER_TRADING_RULES.dailyDrawdownFraction
  )) {
    return "DAILY_DRAWDOWN_LIMIT";
  }
  if (isAtOrBelowFraction(
    state.portfolioValue,
    state.peakValue,
    1 - PAPER_TRADING_RULES.maxPortfolioDrawdownFraction
  )) {
    return "MAX_PORTFOLIO_DRAWDOWN";
  }
  return null;
}

// All strategies share one entry budget (regularPortfolioReserve). The name is kept from
// when Mean Reversion had a separate reserve, so logs and the export manifest stay stable.
function isRegularPosition(position) {
  return position.strategy_version !== SQUEEZE_BREAKOUT_STRATEGY_VERSION
    && position.strategy_version !== AI_TRADER_STRATEGY_VERSION;
}

function getStrategyBudget(openPositions, state) {
  let invested = 0;
  let squeezeInvested = 0;
  let aiTraderInvested = 0;
  for (const position of openPositions) {
    const amount = Number(position.amount);
    const entryPrice = Number(position.entry_price ?? position.current_price);
    if (!Number.isFinite(amount) || amount <= 0
      || !Number.isFinite(entryPrice) || entryPrice <= 0) {
      throw new PaperTradingServiceError(
        "PAPER_TRADING_POSITION_INVALID",
        "An open position has invalid exposure data."
      );
    }
    if (isRegularPosition(position)) {
      invested += amount * entryPrice;
    } else if (position.strategy_version === AI_TRADER_STRATEGY_VERSION) {
      aiTraderInvested += amount * entryPrice;
    } else {
      squeezeInvested += amount * entryPrice;
    }
  }
  const availableBalance = Number(state.availableBalance);
  if (!Number.isFinite(availableBalance) || availableBalance < 0) {
    throw new PaperTradingServiceError(
      "PAPER_TRADING_PORTFOLIO_INVALID",
      "The portfolio has invalid available-balance data."
    );
  }
  return {
    regularRemaining: Math.max(0, PAPER_TRADING_RULES.regularPortfolioReserve - invested),
    squeezeRemaining: Math.max(0, PAPER_TRADING_RULES.squeezeBreakoutReserve - squeezeInvested),
    aiTraderRemaining: Math.max(0, PAPER_TRADING_RULES.aiTraderReserve - aiTraderInvested),
    regularAvailableBalance: availableBalance
  };
}

export function createTradeIdempotencyKey(portfolioId, decisionId) {
  if (typeof portfolioId !== "string" || typeof decisionId !== "string") {
    throw new TypeError("Portfolio and decision UUIDs are required.");
  }
  const hash = createHash("md5").update(`${portfolioId}:${decisionId}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-`
    + `${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

export function createPositionExitIdempotencyKey(portfolioId, positionId) {
  if (typeof portfolioId !== "string" || typeof positionId !== "string") {
    throw new TypeError("Portfolio and position UUIDs are required.");
  }
  const hash = createHash("md5")
    .update(`${portfolioId}:${positionId}:${POSITION_EXIT_POLICY.version}`)
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-`
    + `${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

function groupExitCandles(candles) {
  if (!Array.isArray(candles)) {
    throw new PaperTradingServiceError(
      "PAPER_TRADING_EXIT_CANDLES_INVALID",
      "The trailing-exit repository returned invalid candle data."
    );
  }
  const grouped = new Map();
  for (const candle of candles) {
    if (!candle || typeof candle.symbol !== "string" || !SYMBOL_PATTERN.test(candle.symbol)) {
      throw new PaperTradingServiceError(
        "PAPER_TRADING_EXIT_CANDLES_INVALID",
        "The trailing-exit repository returned a candle with an invalid market."
      );
    }
    if (candle.interval !== "1m") {
      throw new PaperTradingServiceError(
        "PAPER_TRADING_EXIT_CANDLES_INVALID",
        "The position-exit repository returned an unsupported interval."
      );
    }
    const group = grouped.get(candle.symbol) || [];
    group.push(candle);
    grouped.set(candle.symbol, group);
  }
  return grouped;
}

function safeErrorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/.test(error.code)
    ? error.code
    : "NOTIFICATION_DELIVERY_FAILED";
}

function logPositionExitDataQuality(logger, position, reason) {
  const log = typeof logger.warn === "function" ? logger.warn : logger.error;
  log.call(logger, JSON.stringify({
    event: "paper_position_exit_atr_data_quality",
    component: "paper-trading-service",
    policy: POSITION_EXIT_POLICY.version,
    positionId: position.id,
    symbol: position.symbol,
    reason
  }));
}

function logPositionExitDeferred(logger, position, assessment) {
  const log = typeof logger.warn === "function" ? logger.warn : logger.error;
  log.call(logger, JSON.stringify({
    event: "paper_position_exit_deferred",
    component: "paper-trading-service",
    reason: "STALE_MARKET_DATA",
    positionId: position.id,
    symbol: position.symbol,
    triggerCandleAt: assessment.triggerCandleAt || assessment.lastExitCheckedAt
  }));
}

function logPositionExitExecuted(logger, position, marketPrice, exitState, quote, triggerSource) {
  const log = typeof logger.info === "function" ? logger.info : logger.log;
  if (typeof log !== "function") {
    return;
  }
  log.call(logger, JSON.stringify({
    event: "paper_position_closed_by_exit_policy",
    component: "paper-trading-service",
    policy: POSITION_EXIT_POLICY.version,
    positionId: position.id,
    symbol: position.symbol,
    strategyVersion: position.strategy_version,
    marketPrice,
    triggerSource,
    highWaterPrice: exitState.highWaterPrice,
    trailingStopPrice: exitState.trailingStopPrice,
    exitReason: exitState.exitReason,
    realizedPnl: quote.realized_pnl
  }));
}

const LIVE_SKIP_REASONS = new Set([
  "LIVE_ORDER_FAILED", "LIVE_ORDER_TOO_SMALL", "LIVE_MARKET_NOT_TRADABLE", "INSUFFICIENT_FUNDS"
]);

function logLiveSkip(logger, symbol, code) {
  logger.error(JSON.stringify({
    event: "live_exit_not_executed",
    component: "paper-trading-service",
    symbol,
    code: typeof code === "string" ? code.slice(0, 64) : "UNKNOWN"
  }));
}

function skipped(reason) {
  return Object.freeze({ status: "SKIPPED", reason });
}

function indexMarketData(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_PAPER_TRADING_MARKETS) {
    throw new PaperTradingServiceError(
      "PAPER_TRADING_MARKET_DATA_INVALID",
      "The market-data repository returned an invalid result."
    );
  }
  const indexed = new Map();
  for (const row of rows) {
    const bid = row?.bid === null || row?.bid === undefined ? null : row.bid;
    const ask = row?.ask === null || row?.ask === undefined ? null : row.ask;
    const volume = row?.volume === null || row?.volume === undefined ? null : row.volume;
    if (!row || typeof row.symbol !== "string" || !SYMBOL_PATTERN.test(row.symbol)
      || indexed.has(row.symbol) || decimalCompare(row.price, "0") <= 0
      || bid !== null && decimalCompare(bid, "0") <= 0
      || ask !== null && decimalCompare(ask, "0") <= 0
      || volume !== null && decimalCompare(volume, "0") < 0
      || bid !== null && ask !== null && decimalCompare(bid, ask) > 0) {
      throw new PaperTradingServiceError(
        "PAPER_TRADING_MARKET_DATA_INVALID",
        "The market-data repository returned an unknown or duplicate market."
      );
    }
    indexed.set(row.symbol, row);
  }
  return indexed;
}

// Trend Pullback records decisions only for markets near its trigger. When the next hourly
// candle closes and a market no longer qualifies, no new decision replaces its last BUY, so
// that BUY is valid only until the hourly candle after its signal candle has closed.
const TREND_PULLBACK_SIGNAL_CANDLE_MS = 60 * 60 * 1000;

function isTrendPullbackBuyFromSupersededCandle(decision, now) {
  if (decision.strategy_version !== TREND_PULLBACK_STRATEGY_VERSION || decision.decision !== "BUY") {
    return false;
  }
  const candleAt = Date.parse(decision.indicators?.candleAt);
  return !Number.isFinite(candleAt)
    || now.getTime() >= candleAt + 2 * TREND_PULLBACK_SIGNAL_CANDLE_MS;
}

function isStale(value, now, maxAgeMs = PAPER_TRADING_RULES.marketDataFreshnessMs) {
  const timestamp = timestampMilliseconds(value);
  return timestamp < now.getTime() - maxAgeMs
    || timestamp > now.getTime() + PAPER_TRADING_RULES.futureTimestampToleranceMs;
}

function isFresh(value, now, maxAgeMs = PAPER_TRADING_RULES.marketDataFreshnessMs) {
  return !isStale(value, now, maxAgeMs);
}

function isExitCandleDelayed(candleTimestamp, currentTime) {
  const candleCloseTime = Date.parse(candleTimestamp) + CANDLE_INTERVAL_MS["1m"];
  return currentTime.getTime() - candleCloseTime > RUNTIME_CYCLE_INTERVAL_MS;
}

function isInCooldown(value, now, cooldownMs = PAPER_TRADING_RULES.cooldownMs) {
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(timestamp)
    && timestamp >= now.getTime() - cooldownMs;
}

function summarizeSignals(decisions) {
  const summary = {};
  for (const decision of decisions) {
    const counts = summary[decision.strategy_version] || {
      BUY: 0,
      SELL: 0,
      HOLD: 0,
      WAIT: 0
    };
    counts[decision.decision] += 1;
    summary[decision.strategy_version] = counts;
  }
  return Object.freeze(Object.fromEntries(
    Object.entries(summary).map(([strategyVersion, counts]) => [
      strategyVersion,
      Object.freeze(counts)
    ])
  ));
}

function isAtOrBelowFraction(value, reference, fraction) {
  const [numerator, denominator] = fractionToRatio(fraction);
  return decimalToScaled(value) * denominator
    <= decimalToScaled(reference) * numerator;
}

function fractionToRatio(value) {
  if (value === 0.95) return [95n, 100n];
  if (value === 0.85) return [85n, 100n];
  if (value === 0.8) return [80n, 100n];
  throw new RangeError("An unsupported paper-trading risk threshold was supplied.");
}

function decimalCompare(left, right) {
  const leftValue = decimalToScaled(left);
  const rightValue = decimalToScaled(right);
  return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
}

function decimalToScaled(value) {
  const text = typeof value === "number" ? String(value) : value;
  const match = typeof text === "string"
    ? /^(-?)(\d+)(?:\.(\d{1,12}))?$/.exec(text)
    : null;
  if (!match) {
    throw new PaperTradingServiceError(
      "PAPER_TRADING_NUMERIC_INVALID",
      "A stored paper-trading amount is invalid."
    );
  }
  const fraction = (match[3] || "").padEnd(12, "0");
  const valueScaled = BigInt(match[2]) * SCALE + BigInt(fraction || "0");
  return match[1] === "-" ? -valueScaled : valueScaled;
}

function timestampMilliseconds(value) {
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new PaperTradingServiceError(
      "PAPER_TRADING_TIMESTAMP_INVALID",
      "A stored paper-trading timestamp is invalid."
    );
  }
  return timestamp;
}

function readTime(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new PaperTradingServiceError(
      "PAPER_TRADING_TIME_INVALID",
      "The paper-trading clock returned an invalid timestamp."
    );
  }
  return date;
}
