// Read-only evaluation of the model's observation verdicts on the positions of the OTHER strategies
// (AI Trader runs, action type OBSERVE). Question: would following its EXIT calls have protected profit or
// avoided losses compared with what the strategies' own rules did? Nothing here trades or writes.
const FEE = 0.0025;
const SLIPPAGE = 0.001;

export const OBSERVED_VERDICTS_SQL = `
  WITH verdicts AS (
    SELECT run.started_at,
           item ->> 'symbol' AS symbol,
           item ->> 'status' AS status,
           item ->> 'strategyVersion' AS strategy_version,
           (item ->> 'price')::numeric AS price,
           (item ->> 'pnlPct')::numeric AS pnl_pct,
           left(item ->> 'detail', 160) AS reason
    FROM public."AI_Crypto_Bot_AI_Trader_Runs" AS run
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(run.actions) AS item
    WHERE run.status = 'COMPLETED'
      AND item ->> 'type' = 'OBSERVE'
      AND run.started_at >= $1
  )
  SELECT verdict.*, buy.position_id, buy.quantity,
         sell.price AS sell_price, sell.created_at AS sold_at, sell.realized_pnl,
         position.current_price AS open_price
  FROM verdicts AS verdict
  JOIN public."AI_Crypto_Bot_Trades" AS buy
    ON buy.side = 'BUY' AND buy.symbol = verdict.symbol
   AND buy.strategy_version = verdict.strategy_version AND buy.created_at <= verdict.started_at
  LEFT JOIN LATERAL (
    SELECT closing.price, closing.created_at, closing.realized_pnl
    FROM public."AI_Crypto_Bot_Trades" AS closing
    WHERE closing.position_id = buy.position_id AND closing.side = 'SELL'
    ORDER BY closing.created_at ASC LIMIT 1
  ) AS sell ON TRUE
  LEFT JOIN public."AI_Crypto_Bot_Positions" AS position
    ON position.id = buy.position_id AND position.status = 'OPEN'
  WHERE sell.created_at IS NULL OR sell.created_at >= verdict.started_at
  ORDER BY verdict.started_at ASC
  LIMIT 5000
`;

// Money effect of selling at `verdictPrice` instead of `outcomePrice` (the price the strategy's own rules
// ended at, or the latest price while the position is still open). Positive = following the model would have been better.
export function exitAdvantageEur({ quantity, verdictPrice, outcomePrice }) {
  return quantity * (verdictPrice - outcomePrice) * (1 - SLIPPAGE) * (1 - FEE);
}

// rows: result rows of OBSERVED_VERDICTS_SQL. Only the FIRST EXIT verdict of a position counts as its exit call.
export function summarizeObservedExits(rows) {
  const positions = new Map();
  for (const row of rows) {
    const key = `${row.position_id}`;
    const entry = positions.get(key) ?? { reviews: 0, exitVotes: 0, first: null, row };
    entry.reviews += 1;
    if (row.status === "EXIT") {
      entry.exitVotes += 1;
      entry.first ??= row;
    }
    positions.set(key, entry);
  }
  const calls = [];
  const byStrategy = {};
  let heldOnly = 0;
  for (const entry of positions.values()) {
    if (!entry.first) {
      heldOnly += 1;
      continue;
    }
    const { first, row } = entry;
    const closed = row.sell_price !== null && row.sell_price !== undefined;
    const outcomePrice = Number(closed ? row.sell_price : row.open_price);
    if (!Number.isFinite(outcomePrice)) {
      continue;
    }
    const deltaEur = exitAdvantageEur({
      quantity: Number(row.quantity), verdictPrice: Number(first.price), outcomePrice
    });
    const call = {
      symbol: first.symbol, strategyVersion: first.strategy_version, verdictAt: new Date(first.started_at).toISOString(),
      verdictPnlPct: first.pnl_pct === null ? null : Number(first.pnl_pct), positionClosed: closed,
      reviews: entry.reviews, exitVotes: entry.exitVotes, advantageEur: Math.round(deltaEur * 100) / 100,
      reason: first.reason ?? null
    };
    calls.push(call);
    const group = byStrategy[call.strategyVersion] ??= { calls: 0, better: 0, advantageEur: 0 };
    group.calls += 1;
    group.better += deltaEur > 0 ? 1 : 0;
    group.advantageEur = Math.round((group.advantageEur + deltaEur) * 100) / 100;
  }
  const total = calls.reduce((sum, call) => sum + call.advantageEur, 0);
  return {
    positionsWithExitCall: calls.length,
    positionsOnlyHeld: heldOnly,
    closedCalls: calls.filter(({ positionClosed }) => positionClosed).length,
    openCalls: calls.filter(({ positionClosed }) => !positionClosed).length,
    exitCallsBetter: calls.filter(({ advantageEur }) => advantageEur > 0).length,
    totalAdvantageEur: Math.round(total * 100) / 100,
    byStrategy,
    calls
  };
}
