import { pathToFileURL } from "node:url";
import { readRuntimeConfig } from "./config/runtime-config.mjs";
import { createPostgresPool } from "./database/pool.mjs";
import { queryReadOnly } from "./repositories/postgres-read.mjs";
import {
  simulateTargetTrail,
  TARGET_TRAIL_RULE,
  trailShadowDeltaEur
} from "./services/ai-trader-trail-shadow.mjs";

// Read-only report: every AI Trader sale at the target, and what a trailing stop after the target
// would have done instead. Nothing is written and no setting is changed. Run: npm run report:ai-trail
const TARGET_EXITS_SQL = `
  SELECT sell.symbol, sell.created_at AS exit_at, sell.price AS exit_price, sell.realized_pnl,
         buy.quantity
  FROM public."AI_Crypto_Bot_Trades" AS sell
  JOIN public."AI_Crypto_Bot_Trades" AS buy
    ON buy.position_id = sell.position_id AND buy.side = 'BUY'
  JOIN public."AI_Crypto_Bot_AI_Decisions" AS decision ON decision.id = sell.ai_decision_id
  WHERE sell.side = 'SELL'
    AND sell.strategy_version = '4.0.0-ai-trader'
    AND decision.reason LIKE 'AI_TRADER_TARGET_REACHED%'
  ORDER BY sell.created_at ASC
  LIMIT 500
`;
const CANDLES_SQL = `
  SELECT "timestamp", high, low, close
  FROM public."AI_Crypto_Bot_Candles"
  WHERE symbol = $1 AND interval = '15m' AND "timestamp" > $2
    AND "timestamp" <= $2::timestamptz + make_interval(hours => $3)
  ORDER BY "timestamp" ASC
`;

export async function buildTrailShadowReport(pool, { now = new Date(), logger = console } = {}) {
  const exits = (await queryReadOnly(pool, TARGET_EXITS_SQL, [], { logger, operationName: "ai_trail_exits" })).rows;
  const rows = [];
  for (const exit of exits) {
    const windowEnd = new Date(exit.exit_at).getTime() + TARGET_TRAIL_RULE.windowHours * 3_600_000;
    if (windowEnd > now.getTime()) {
      continue; // the window is still open: judged on a later run
    }
    const candles = (await queryReadOnly(pool, CANDLES_SQL,
      [exit.symbol, exit.exit_at, TARGET_TRAIL_RULE.windowHours],
      { logger, operationName: "ai_trail_candles" })).rows.map((row) => ({
      timestamp: row.timestamp, high: Number(row.high), low: Number(row.low), close: Number(row.close)
    }));
    const price = Number(exit.exit_price);
    const result = simulateTargetTrail({ targetPrice: price, candles });
    rows.push({
      symbol: exit.symbol, exitAt: new Date(exit.exit_at).toISOString(), reason: result.reason,
      deltaEur: trailShadowDeltaEur({
        quantity: Number(exit.quantity), actualPrice: price, hypotheticalPrice: result.price
      })
    });
  }
  const total = rows.reduce((sum, row) => sum + row.deltaEur, 0);
  return {
    rule: TARGET_TRAIL_RULE, judged: rows.length, pending: exits.length - rows.length,
    betterCount: rows.filter((row) => row.deltaEur > 0).length,
    totalDeltaEur: Math.round(total * 100) / 100, rows
  };
}

async function main() {
  const pool = createPostgresPool(readRuntimeConfig());
  try {
    console.info(JSON.stringify(await buildTrailShadowReport(pool), null, 2));
  } finally {
    await pool.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(JSON.stringify({ event: "ai_trail_report_failed", code: error?.code ?? "REPORT_FAILED" }));
    process.exitCode = 1;
  });
}
