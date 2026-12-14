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
  CRASH_REBOUND_RULES,
  CRASH_REBOUND_STRATEGY_VERSION,
  DEEP_DIP_RULES,
  DEEP_DIP_STRATEGY_VERSION,
  getPaperStrategyFamily,
  INVENTORY_SCALPER_STRATEGY_VERSION,
  INVENTORY_SCALPER_TARGET_NET_PROFIT_PCT,
  INVENTORY_SCALPER_MAX_STOP_DISTANCE_PCT,
  MEANREV_MARKET_DATA_MAX_AGE_MS,
  MEANREV_MAX_SPREAD_PERCENT,
  MEANREV_MIN_DAILY_TURNOVER_EUR,
  TREND_PULLBACK_RULES,
  TREND_PULLBACK_STRATEGY_VERSION
} from "./paper-strategy-engine.mjs";

const MEANREV_STRATEGY_VERSION = "3.1.0-meanrev-15m";

export const PAPER_TRADING_RULES = Object.freeze({
  maxPositionSizeFraction: 0.10,
  maxOpenPositions: 9,
  maxOpenPositionsPerStrategy: 3,
  minimumConfidence: 70,
  cooldownMs: 60 * 60 * 1000,
  lossCooldownMs: 24 * 60 * 60 * 1000,
  meanRevMaxPositionNotional: 450,
  meanRevPortfolioReserve: 0,
  meanRevMaxOpenPositions: 2,
  meanRevCooldownMs: 30 * 60 * 1000,
  inventoryScalperMaxOpenPositions: 5,
  inventoryScalperMaxPortfolioExposureFraction: 0.30,
  inventoryScalperMaxDailyEntriesPerMarket: 6,
  inventoryScalperRiskBudgetFraction: 0.0025,
  inventoryScalperTimeStopMs: 30 * 60 * 1000,
  crashReboundMaxOpenPositions: CRASH_REBOUND_RULES.basketSize,
  deepDipMaxOpenPositions: DEEP_DIP_RULES.maxOpenPositions,
  trendPullbackMaxOpenPositions: TREND_PULLBACK_RULES.maxOpenPositions,
  meanRevFeeRate: 0.0025,
  regularPortfolioReserve: 1100,
  regularMaxOpenPositions: 7,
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
  logger = console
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
    || typeof repository.insertPartialSell !== "function"
    || (tradeNotifier !== null && typeof tradeNotifier !== "function")
    || typeof now !== "function") {
    throw new TypeError("A paper-trading repository and clock are required.");
  }

  return Object.freeze({
    async listOpenPositionSymbols() {
      return repository.withTransaction(async (client) => {
        const systemAccount = await repository.getSystemPortfolio(client);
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
        if (positions.length > PAPER_TRADING_RULES.maxOpenPositions) {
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
      try {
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

          const systemAccount = await repository.getSystemPortfolio(client);
          if (!systemAccount
            || !["READY", "PROFILE_MISSING", "PORTFOLIO_MISSING"].includes(systemAccount.status)) {
            throw new PaperTradingServiceError(
              "PAPER_TRADING_SYSTEM_PROFILE_INVALID",
              "The system profile repository returned an invalid state."
            );
          }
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
            partialProfitTakes: 0,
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
                errorMessage: "Paper portfolio emergency drawdown threshold reached.",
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
            let meanRevCooldowns = new Map();
            let lossExitCooldowns = new Map();
            let inventoryScalperDailyEntries = new Map();
            if (!exitOnly) {
              const cooldownState = await repository.listCooldowns(
                client,
                portfolio.id,
                [...new Set(decisions.map(({ symbol }) => symbol))].sort(),
                MEANREV_STRATEGY_VERSION
              );
              const allCooldowns = cooldownState instanceof Map
                ? cooldownState
                : cooldownState?.all;
              const meanRevCooldownMap = cooldownState instanceof Map
                ? new Map()
                : cooldownState?.meanRev;
              const lossExitCooldownMap = cooldownState instanceof Map
                || cooldownState?.lossExit === undefined
                ? new Map()
                : cooldownState.lossExit;
              if (!(allCooldowns instanceof Map) || !(meanRevCooldownMap instanceof Map)
                || !(lossExitCooldownMap instanceof Map)) {
                throw new PaperTradingServiceError(
                  "PAPER_TRADING_COOLDOWN_DATA_INVALID",
                  "The paper-trading repository returned invalid cooldown state."
                );
              }
              cooldowns = allCooldowns;
              meanRevCooldowns = meanRevCooldownMap;
              lossExitCooldowns = lossExitCooldownMap;
              if (decisions.some(({ strategy_version: version }) =>
                version === INVENTORY_SCALPER_STRATEGY_VERSION
              )) {
                if (typeof repository.listInventoryScalperDailyEntryCounts !== "function") {
                  throw new PaperTradingServiceError(
                    "PAPER_TRADING_DAILY_ENTRY_COUNT_UNAVAILABLE",
                    "Inventory Scalper requires its persisted UTC-day entry counts."
                  );
                }
                inventoryScalperDailyEntries =
                  await repository.listInventoryScalperDailyEntryCounts(
                    client,
                    portfolio.id,
                    currentTime
                  );
              }
            }

            const exitCandles = openPositions.length > 0
              ? await repository.listPositionExitCandles(client, openPositions, currentTime)
              : [];
            const candlesBySymbol = groupExitCandles(exitCandles);
            for (const position of [...openPositions]) {
              const market = marketData.get(position.symbol);
              const marketFresh = Boolean(market && isFresh(market.captured_at, currentTime));
              const positionCandles = candlesBySymbol.get(position.symbol)
                || { oneMinute: [], oneHour: [], fourHour: [] };
              const assessment = assessPositionExit(
                position,
                marketFresh ? market.price : position.current_price,
                positionCandles.oneMinute,
                positionCandles.fourHour,
                currentTime,
                marketFresh,
                positionCandles.oneHour
              );
              const delayedCandleExit = assessment.shouldExit
                && assessment.triggerSource === "1M_CANDLE"
                && isExitCandleDelayed(assessment.lastExitCheckedAt, currentTime);
              const delayedPartialProfitTake = assessment.shouldTakePartialProfit
                && assessment.triggerSource === "1M_CANDLE"
                && isExitCandleDelayed(assessment.triggerCandleAt, currentTime);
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
              if ((delayedCandleExit || delayedPartialProfitTake) && !marketFresh) {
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
              if (!assessment.shouldExit && !assessment.shouldTakePartialProfit) {
                await saveExitEvaluation({
                  outcome: "NO_ACTION",
                  reasonCode: "NO_EXIT_TRIGGERED"
                });
                continue;
              }
              if (!assessment.shouldExit && assessment.shouldTakePartialProfit) {
                if (!marketFresh && assessment.triggerSource !== "1M_CANDLE") {
                  await saveExitEvaluation({
                    outcome: "SKIPPED",
                    reasonCode: "STALE_MARKET_DATA"
                  });
                  continue;
                }
                const exitPrice = delayedPartialProfitTake
                  ? market.price
                  : assessment.exitPrice || market.price;
                if (delayedPartialProfitTake
                  && decimalCompare(exitPrice, assessment.partialProfitTakePrice) < 0) {
                  await saveExitEvaluation({
                    outcome: "SKIPPED",
                    reasonCode: "FRESH_MARK_BELOW_TARGET",
                    exitPrice,
                    triggerSource: "DELAYED_1M_CANDLE"
                  });
                  logPartialProfitTakeSkipped(logger, position, "FRESH_MARK_BELOW_TARGET");
                  continue;
                }
                const partialAmount = getPartialCloseAmount(position.amount);
                if (partialAmount === null) {
                  await saveExitEvaluation({
                    outcome: "SKIPPED",
                    reasonCode: "INSUFFICIENT_QUANTITY_PRECISION",
                    exitPrice
                  });
                  logPartialProfitTakeSkipped(
                    logger,
                    position,
                    "INSUFFICIENT_QUANTITY_PRECISION"
                  );
                  continue;
                }
                const remainingAmount = decimalSubtract(position.amount, partialAmount);
                const entryCostBasis = decimalMultiply(position.entry_price, partialAmount);
                const quote = await repository.quoteSell(client, {
                  marketPrice: exitPrice,
                  amount: partialAmount,
                  entryCostBasis
                });
                const partialState = await repository.insertPartialSell(client, {
                  portfolioId: portfolio.id,
                  idempotencyKey: createPositionPartialProfitIdempotencyKey(
                    portfolio.id,
                    position.id
                  ),
                  symbol: position.symbol,
                  marketPrice: exitPrice,
                  quote,
                  positionId: position.id,
                  remainingAmount,
                  strategyVersion: position.strategy_version
                });
                await saveExitEvaluation({
                  outcome: "EXECUTED",
                  reasonCode: "PARTIAL_PROFIT_TAKE",
                  tradeId: partialState.tradeId,
                  exitPrice,
                  triggerSource: delayedPartialProfitTake
                    ? "DELAYED_1M_CANDLE"
                    : assessment.triggerSource
                });
                executedTrades.push({
                  tradeId: partialState.tradeId,
                  side: "SELL",
                  symbol: position.symbol,
                  strategyVersion: position.strategy_version,
                  executionPrice: quote.execution_price,
                  quantity: quote.amount,
                  realizedPnl: quote.realized_pnl,
                  executionReason: "PARTIAL_PROFIT_TAKE"
                });
                state = Object.freeze({ ...state, ...partialState });
                openPositions = openPositions.map((openPosition) => openPosition.id === position.id
                  ? {
                    ...openPosition,
                    amount: remainingAmount,
                    entry_cost_basis: decimalMultiply(
                      openPosition.entry_price,
                      remainingAmount
                    ),
                    current_price: marketFresh ? market.price : exitPrice,
                    unrealized_pnl: decimalMultiply(
                      decimalSubtract(
                        marketFresh ? market.price : exitPrice,
                        openPosition.entry_price
                      ),
                      remainingAmount
                    ),
                    profit_partial_taken: true
                  }
                  : openPosition);
                state = updatePeak(state);
                result.tradesExecuted += 1;
                result.partialProfitTakes += 1;
                logPartialProfitTakeExecuted(logger, position, exitPrice, quote);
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
              if (delayedCandleExit
                && assessment.exitReason === "INVENTORY_SCALPER_TARGET_EXIT"
                && decimalCompare(exitPrice, assessment.exitPrice) < 0) {
                await saveExitEvaluation({
                  outcome: "SKIPPED",
                  reasonCode: "FRESH_MARK_BELOW_TARGET",
                  exitPrice,
                  triggerSource: "DELAYED_1M_CANDLE"
                });
                logPositionExitTargetSkipped(logger, position);
                continue;
              }
              const triggerSource = delayedCandleExit
                ? "DELAYED_1M_CANDLE"
                : assessment.triggerSource;
              const quote = await repository.quoteSell(client, {
                marketPrice: exitPrice,
                amount: position.amount,
                entryCostBasis: position.entry_cost_basis
              });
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
              await saveExitEvaluation({
                outcome: "EXECUTED",
                reasonCode: assessment.exitReason,
                tradeId: tradeState.tradeId,
                exitPrice,
                triggerSource
              });
              executedTrades.push({
                tradeId: tradeState.tradeId,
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
              if (position.strategy_version === MEANREV_STRATEGY_VERSION) {
                meanRevCooldowns.set(position.symbol, currentTime);
              }
              if (Number(quote.realized_pnl) < 0) {
                lossExitCooldowns.set(position.symbol, currentTime);
              }
              state = updatePeak(state);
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
              const marketDataMaxAgeMs = decision.strategy_version === MEANREV_STRATEGY_VERSION
                ? MEANREV_MARKET_DATA_MAX_AGE_MS
                : PAPER_TRADING_RULES.marketDataFreshnessMs;
              if (!isFresh(market.captured_at, currentTime, marketDataMaxAgeMs)) {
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
                  inventoryScalperDailyEntryCount:
                    inventoryScalperDailyEntries.get(decision.symbol) || 0,
                  cooldownAt: decision.strategy_version === MEANREV_STRATEGY_VERSION
                    ? meanRevCooldowns.get(decision.symbol)
                    : cooldowns.get(decision.symbol),
                  lossExitAt: lossExitCooldowns.get(decision.symbol),
                  state
                });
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

                const budget = getStrategyBudget(openPositions, state);
                const isMeanRev = decision.strategy_version === MEANREV_STRATEGY_VERSION;
                const isInventoryScalper =
                  decision.strategy_version === INVENTORY_SCALPER_STRATEGY_VERSION;
                const inventoryExposureRemaining = isInventoryScalper
                  ? getInventoryScalperExposureRemaining(openPositions, state)
                  : Number.POSITIVE_INFINITY;
                const stopDistanceFraction = isInventoryScalper
                  ? getInventoryScalperStopDistanceFraction(decision, market.price)
                  : null;
                const stopRiskNotional = isInventoryScalper && stopDistanceFraction !== null
                  ? Number(state.portfolioValue)
                    * PAPER_TRADING_RULES.inventoryScalperRiskBudgetFraction
                    / stopDistanceFraction
                  : Number.POSITIVE_INFINITY;
                const maximumNotional = isMeanRev
                  ? Math.min(PAPER_TRADING_RULES.meanRevMaxPositionNotional,
                    budget.meanRevRemaining / (1 + PAPER_TRADING_RULES.meanRevFeeRate))
                  : isInventoryScalper
                    ? Math.min(
                      Number(state.portfolioValue)
                        * PAPER_TRADING_RULES.maxPositionSizeFraction,
                      budget.regularRemaining / (1 + PAPER_TRADING_RULES.feeRate),
                      inventoryExposureRemaining / (1 + PAPER_TRADING_RULES.feeRate),
                      stopRiskNotional
                    )
                    : Math.min(
                      Number(state.portfolioValue) * PAPER_TRADING_RULES.maxPositionSizeFraction,
                      budget.regularRemaining / (1 + PAPER_TRADING_RULES.feeRate)
                    );
                const strategyAvailableBalance = isMeanRev
                  ? Number(state.availableBalance)
                  : budget.regularAvailableBalance;
                const quote = await repository.quoteBuy(client, {
                  marketPrice: market.price,
                  availableBalance: strategyAvailableBalance.toFixed(12),
                  maxNotional: maximumNotional.toFixed(12),
                  feeRate: isMeanRev
                    ? PAPER_TRADING_RULES.meanRevFeeRate
                    : PAPER_TRADING_RULES.feeRate,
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
                const positionMetadata = isInventoryScalper
                  ? createInventoryScalperPositionMetadata(
                    decision,
                    quote.entry_price,
                    market,
                    currentTime
                  )
                  : null;
                if (isInventoryScalper && positionMetadata === null) {
                  result.skipped += 1;
                  await recordAttempt({
                    evaluationRunId,
                    portfolioId: portfolio.id,
                    decision,
                    evaluatedAt: currentTime,
                    outcome: "SKIPPED",
                    reasonCode: "INVENTORY_SCALPER_STOP_DISTANCE_INVALID"
                  });
                  continue;
                }
                const buyResult = await repository.insertBuy(client, {
                  portfolioId: portfolio.id,
                  decisionId: decision.id,
                  idempotencyKey,
                  symbol: decision.symbol,
                  strategyVersion: decision.strategy_version,
                  quote,
                  marketPrice: market.price,
                  positionMetadata
                });
                const { tradeId, positionId, ...tradeState } = buyResult;
                executedTrades.push({
                  tradeId,
                  side: "BUY",
                  symbol: decision.symbol,
                  strategyVersion: decision.strategy_version,
                  executionPrice: quote.execution_price,
                  quantity: quote.amount,
                  executionReason: "AI_DECISION"
                });
                state = Object.freeze({ ...state, ...tradeState });
                openPositions.push({
                  id: positionId,
                  symbol: decision.symbol,
                  amount: quote.amount,
                  entry_price: quote.entry_price,
                  current_price: market.price,
                  strategy_version: decision.strategy_version,
                  last_exit_checked_at: currentTime,
                  created_at: currentTime,
                  ...(positionMetadata ? {
                    target_price: positionMetadata.targetPrice,
                    stop_price: positionMetadata.stopPrice,
                    expiry_timestamp: positionMetadata.expiryTimestamp,
                    target_net_profit_pct: positionMetadata.targetNetProfitPct
                  } : {})
                });
                if (isInventoryScalper) {
                  inventoryScalperDailyEntries.set(
                    decision.symbol,
                    (inventoryScalperDailyEntries.get(decision.symbol) || 0) + 1
                  );
                }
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
                const quote = await repository.quoteSell(client, {
                  marketPrice: market.price,
                  amount: positionTotals.amount,
                  entryCostBasis: positionTotals.entryCostBasis
                });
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
                executedTrades.push({
                  tradeId,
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
              if (decision.strategy_version === MEANREV_STRATEGY_VERSION) {
                meanRevCooldowns.set(decision.symbol, currentTime);
              }
              if (decision.decision === "SELL" && Number(executedTrades.at(-1)?.realizedPnl) < 0) {
                lossExitCooldowns.set(decision.symbol, currentTime);
              }
              state = updatePeak(state);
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

function getBuySkipReason({
  decision,
  emergencyStatus,
  emergencyReasonCode,
  agentStatus,
  openPositions,
  marketData,
  currentTime,
  inventoryScalperDailyEntryCount,
  cooldownAt,
  lossExitAt,
  state
}) {
  if (emergencyStatus !== "NORMAL") {
    return emergencyReasonCode
      || (emergencyStatus === "PAUSED" ? "TRADING_PAUSED" : "EMERGENCY_STOP_ACTIVE");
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
  if (openPositions.length >= PAPER_TRADING_RULES.maxOpenPositions) {
    return "MAX_OPEN_POSITIONS";
  }
  const isMeanRev = decision.strategy_version === MEANREV_STRATEGY_VERSION;
  const isInventoryScalper =
    decision.strategy_version === INVENTORY_SCALPER_STRATEGY_VERSION;
  const isCrashRebound = decision.strategy_version === CRASH_REBOUND_STRATEGY_VERSION;
  const isDeepDip = decision.strategy_version === DEEP_DIP_STRATEGY_VERSION;
  const isTrendPullback = decision.strategy_version === TREND_PULLBACK_STRATEGY_VERSION;
  if (isMeanRev && !isMeanRevMarketEligible(marketData.get(decision.symbol))) {
    return "MEANREV_MARKET_FILTER";
  }
  if (isInventoryScalper) {
    const scalperPositions = openPositions.filter(({ strategy_version: version }) =>
      version === INVENTORY_SCALPER_STRATEGY_VERSION
    );
    if (scalperPositions.length >= PAPER_TRADING_RULES.inventoryScalperMaxOpenPositions) {
      return "INVENTORY_SCALPER_POSITION_LIMIT";
    }
    if (getInventoryScalperExposureRemaining(openPositions, state) <= 0) {
      return "INVENTORY_SCALPER_EXPOSURE_LIMIT";
    }
    if (inventoryScalperDailyEntryCount
      >= PAPER_TRADING_RULES.inventoryScalperMaxDailyEntriesPerMarket) {
      return "INVENTORY_SCALPER_DAILY_ENTRY_LIMIT";
    }
    if (getInventoryScalperStopDistanceFraction(decision, marketData.get(decision.symbol)?.price)
      === null) {
      return "INVENTORY_SCALPER_STOP_DISTANCE_INVALID";
    }
  }
  const strategyFamily = getPaperStrategyFamily(decision.strategy_version);
  if (strategyFamily === null || openPositions.filter(({ strategy_version: version }) =>
    getPaperStrategyFamily(version) === strategyFamily
  ).length >= (isMeanRev
    ? PAPER_TRADING_RULES.meanRevMaxOpenPositions
    : isInventoryScalper
      ? PAPER_TRADING_RULES.inventoryScalperMaxOpenPositions
      : isCrashRebound
        ? PAPER_TRADING_RULES.crashReboundMaxOpenPositions
        : isDeepDip
          ? PAPER_TRADING_RULES.deepDipMaxOpenPositions
          : isTrendPullback
            ? PAPER_TRADING_RULES.trendPullbackMaxOpenPositions
            : PAPER_TRADING_RULES.maxOpenPositionsPerStrategy)) {
    return "STRATEGY_POSITION_LIMIT";
  }
  const budget = getStrategyBudget(openPositions, state);
  if (isMeanRev && budget.meanRevRemaining <= 0) {
    return "MEANREV_BUDGET_EXHAUSTED";
  }
  if (!isMeanRev && openPositions.filter(({ strategy_version: version }) =>
    version !== MEANREV_STRATEGY_VERSION
  ).length >= PAPER_TRADING_RULES.regularMaxOpenPositions) {
    return "REGULAR_STRATEGY_POSITION_LIMIT";
  }
  if (!isMeanRev && budget.regularRemaining <= 0) {
    return "REGULAR_STRATEGY_BUDGET_EXHAUSTED";
  }
  if (isInCooldown(
    cooldownAt,
    currentTime,
    isMeanRev ? PAPER_TRADING_RULES.meanRevCooldownMs : PAPER_TRADING_RULES.cooldownMs
  )) {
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

function getInventoryScalperExposureRemaining(openPositions, state) {
  const exposure = openPositions
    .filter(({ strategy_version: version }) => version === INVENTORY_SCALPER_STRATEGY_VERSION)
    .reduce((sum, position) => sum + Number(position.amount) * Number(position.entry_price), 0);
  const portfolioValue = Number(state.portfolioValue);
  if (!Number.isFinite(exposure) || !Number.isFinite(portfolioValue) || portfolioValue <= 0) {
    throw new PaperTradingServiceError(
      "PAPER_TRADING_INVENTORY_SCALPER_EXPOSURE_INVALID",
      "Inventory Scalper exposure data is invalid."
    );
  }
  return Math.max(
    0,
    portfolioValue * PAPER_TRADING_RULES.inventoryScalperMaxPortfolioExposureFraction
      - exposure
  );
}

function getInventoryScalperStopDistanceFraction(decision, marketPrice) {
  const stopPrice = Number(decision.indicators?.stopPrice);
  const price = Number(marketPrice);
  if (!Number.isFinite(stopPrice) || stopPrice <= 0
    || !Number.isFinite(price) || price <= stopPrice) {
    return null;
  }
  const distanceFraction = (price - stopPrice) / price;
  if (distanceFraction <= 0
    || distanceFraction > INVENTORY_SCALPER_MAX_STOP_DISTANCE_PCT / 100) {
    return null;
  }
  return distanceFraction;
}

function createInventoryScalperPositionMetadata(decision, entryPrice, market, now) {
  const stopPrice = Number(decision.indicators?.stopPrice);
  const entry = Number(entryPrice);
  const bid = Number(market.bid);
  const ask = Number(market.ask);
  const midpoint = (bid + ask) / 2;
  if (!Number.isFinite(stopPrice) || stopPrice <= 0 || stopPrice >= entry
    || !Number.isFinite(entry) || entry <= 0
    || !Number.isFinite(midpoint) || midpoint <= 0
    || !Number.isFinite(bid) || bid <= 0
    || !Number.isFinite(ask) || ask < bid) {
    return null;
  }
  const spreadFraction = (ask - bid) / midpoint;
  const exitNetFactor = (1 - PAPER_TRADING_RULES.slippageRate)
    * (1 - PAPER_TRADING_RULES.feeRate)
    * (1 - spreadFraction);
  if (exitNetFactor <= 0) {
    return null;
  }
  const targetPrice = entry * (1 + INVENTORY_SCALPER_TARGET_NET_PROFIT_PCT / 100)
    / exitNetFactor;
  const stopDistanceFraction = (entry - stopPrice) / entry;
  if (!Number.isFinite(targetPrice) || targetPrice <= entry
    || stopDistanceFraction <= 0
    || stopDistanceFraction > INVENTORY_SCALPER_MAX_STOP_DISTANCE_PCT / 100) {
    return null;
  }
  return Object.freeze({
    targetPrice: targetPrice.toFixed(12),
    stopPrice: stopPrice.toFixed(12),
    expiryTimestamp: new Date(now.getTime()
      + PAPER_TRADING_RULES.inventoryScalperTimeStopMs).toISOString(),
    targetNetProfitPct: INVENTORY_SCALPER_TARGET_NET_PROFIT_PCT.toFixed(6)
  });
}

function getStrategyBudget(openPositions, state) {
  let meanRevInvested = 0;
  let regularInvested = 0;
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
    const exposure = amount * entryPrice;
    if (position.strategy_version === MEANREV_STRATEGY_VERSION) {
      meanRevInvested += exposure;
    } else {
      regularInvested += exposure;
    }
  }
  const availableBalance = Number(state.availableBalance);
  if (!Number.isFinite(availableBalance) || availableBalance < 0) {
    throw new PaperTradingServiceError(
      "PAPER_TRADING_PORTFOLIO_INVALID",
      "The portfolio has invalid available-balance data."
    );
  }
  const meanRevRemaining = Math.max(
    0,
    PAPER_TRADING_RULES.meanRevPortfolioReserve - meanRevInvested
  );
  return {
    meanRevRemaining,
    regularRemaining: Math.max(
      0,
      PAPER_TRADING_RULES.regularPortfolioReserve - regularInvested
    ),
    regularAvailableBalance: Math.max(0, availableBalance - meanRevRemaining)
  };
}

function isMeanRevMarketEligible(market) {
  if (!market) {
    return false;
  }
  const price = Number(market.price);
  const volume = Number(market.volume);
  const bid = Number(market.bid);
  const ask = Number(market.ask);
  if (!Number.isFinite(price) || price <= 0
    || !Number.isFinite(volume) || volume < 0
    || !Number.isFinite(bid) || bid <= 0
    || !Number.isFinite(ask) || ask < bid
    || price * volume <= MEANREV_MIN_DAILY_TURNOVER_EUR) {
    return false;
  }
  const midpoint = (bid + ask) / 2;
  return midpoint > 0
    && (ask - bid) / midpoint * 100 < MEANREV_MAX_SPREAD_PERCENT;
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

export function createPositionPartialProfitIdempotencyKey(portfolioId, positionId) {
  if (typeof portfolioId !== "string" || typeof positionId !== "string") {
    throw new TypeError("Portfolio and position UUIDs are required.");
  }
  const hash = createHash("md5")
    .update(`${portfolioId}:${positionId}:${POSITION_EXIT_POLICY.version}:PARTIAL_PROFIT_TAKE`)
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-`
    + `${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

function getPartialCloseAmount(amount) {
  const total = decimalToScaled(amount);
  const partial = total
    * BigInt(POSITION_EXIT_POLICY.partialProfitTakeNumerator)
    / BigInt(POSITION_EXIT_POLICY.partialProfitTakeDenominator);
  return partial > 0n && partial < total ? scaledToDecimal(partial) : null;
}

function decimalSubtract(left, right) {
  return scaledToDecimal(decimalToScaled(left) - decimalToScaled(right));
}

function decimalMultiply(left, right) {
  return scaledToDecimal(decimalToScaled(left) * decimalToScaled(right) / SCALE);
}

function scaledToDecimal(value) {
  const sign = value < 0n ? "-" : "";
  const absoluteValue = value < 0n ? -value : value;
  const whole = absoluteValue / SCALE;
  const fraction = (absoluteValue % SCALE).toString().padStart(12, "0");
  return `${sign}${whole}.${fraction}`;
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
    if (!["1m", "1h", "4h"].includes(candle.interval)) {
      throw new PaperTradingServiceError(
        "PAPER_TRADING_EXIT_CANDLES_INVALID",
        "The position-exit repository returned an unsupported interval."
      );
    }
    const groups = grouped.get(candle.symbol) || {
      oneMinute: [],
      oneHour: [],
      fourHour: []
    };
    const key = candle.interval === "1m"
      ? "oneMinute"
      : candle.interval === "1h" ? "oneHour" : "fourHour";
    groups[key].push(candle);
    grouped.set(candle.symbol, groups);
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

function logPartialProfitTakeSkipped(logger, position, reason) {
  const log = typeof logger.warn === "function" ? logger.warn : logger.error;
  log.call(logger, JSON.stringify({
    event: "paper_partial_profit_take_skipped",
    component: "paper-trading-service",
    policy: POSITION_EXIT_POLICY.version,
    positionId: position.id,
    symbol: position.symbol,
    reason
  }));
}

function logPositionExitTargetSkipped(logger, position) {
  const log = typeof logger.warn === "function" ? logger.warn : logger.error;
  log.call(logger, JSON.stringify({
    event: "paper_position_exit_skipped",
    component: "paper-trading-service",
    policy: POSITION_EXIT_POLICY.version,
    positionId: position.id,
    symbol: position.symbol,
    reason: "FRESH_MARK_BELOW_TARGET"
  }));
}

function logPartialProfitTakeExecuted(logger, position, marketPrice, quote) {
  const log = typeof logger.info === "function" ? logger.info : logger.log;
  if (typeof log !== "function") {
    return;
  }
  log.call(logger, JSON.stringify({
    event: "paper_position_partial_profit_taken",
    component: "paper-trading-service",
    policy: POSITION_EXIT_POLICY.version,
    positionId: position.id,
    symbol: position.symbol,
    strategyVersion: position.strategy_version,
    marketPrice,
    quantity: quote.amount,
    executionPrice: quote.execution_price,
    realizedPnl: quote.realized_pnl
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

function updatePeak(state) {
  return decimalCompare(state.portfolioValue, state.peakValue) > 0
    ? Object.freeze({ ...state, peakValue: state.portfolioValue })
    : state;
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
