import assert from "node:assert/strict";
import test from "node:test";
import { assessPositionExit } from "../src/services/position-exit-policy.mjs";

const NOW = new Date("2026-01-01T12:00:00.000Z");
const FOUR_HOUR_MS = 4 * 60 * 60 * 1000;
const ONE_MINUTE_MS = 60 * 1000;
const EMA_VERSION = "3.0.0-ema-4h";
const FAST_EMA_VERSION = "3.1.0-ema-1h";
const FAST_DONCHIAN_VERSION = "3.1.0-donchian-1h";
const XSMOM_VERSION = "3.0.0-xsmom-slow";
const FAST_XSMOM_VERSION = "3.1.1-xsmom-daily";
const PREVIOUS_FAST_XSMOM_VERSION = "3.1.0-xsmom-daily";
const MEANREV_VERSION = "3.1.0-meanrev-15m";
const INVENTORY_SCALPER_VERSION = "3.2.0-inventory-scalper";

function fourHourCandles({
  high = "101",
  low = "99",
  close = "100",
  stale = false,
  gap = false,
  invalid = false
} = {}) {
  const latestStart = Math.floor(NOW.getTime() / FOUR_HOUR_MS) * FOUR_HOUR_MS
    - (stale ? 4 * FOUR_HOUR_MS : FOUR_HOUR_MS);
  return Array.from({ length: 15 }, (_, index) => {
    const candleIndex = gap && index >= 10 ? index + 1 : index;
    return {
      open: "100",
      high: invalid ? "98" : high,
      low,
      close,
      timestamp: new Date(latestStart - (14 - candleIndex) * FOUR_HOUR_MS)
    };
  });
}

function oneMinuteCandle({
  open = "100",
  high = "101",
  low = "99",
  close = "100"
} = {}) {
  return [{
    open,
    high,
    low,
    close,
    timestamp: new Date(NOW.getTime() - ONE_MINUTE_MS)
  }];
}

function inventoryScalperPosition(overrides = {}) {
  return position({
    strategy_version: INVENTORY_SCALPER_VERSION,
    entry_price: "100",
    entry_cost_basis: "100",
    target_price: "100.5",
    stop_price: "99",
    expiry_timestamp: new Date(NOW.getTime() + 30 * ONE_MINUTE_MS),
    target_net_profit_pct: "0.5",
    ...overrides
  });
}

function oneHourCandles({ belowEma = false } = {}) {
  const intervalMs = 60 * ONE_MINUTE_MS;
  const newestStart = NOW.getTime() - intervalMs;
  return Array.from({ length: 50 }, (_, index) => {
    const close = belowEma && index > 0 ? 99 : 100;
    return {
      open: close,
      high: close + 0.1,
      low: close - 0.1,
      close,
      timestamp: new Date(newestStart - (49 - index) * intervalMs)
    };
  });
}

function position(overrides = {}) {
  return {
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    high_water_price: "110",
    trailing_stop_price: null,
    current_price: "110",
    strategy_version: EMA_VERSION,
    last_exit_checked_at: new Date(NOW.getTime() - 2 * ONE_MINUTE_MS),
    created_at: new Date(NOW.getTime() - 60 * ONE_MINUTE_MS),
    ...overrides
  };
}

test("ATR ratchet uses 2.5 ATR and exits only after a pullback through the stop", () => {
  const candles = oneMinuteCandle({
    open: "110",
    high: "111",
    low: "109",
    close: "110"
  });
  const risingMark = assessPositionExit(position(), "110", candles, fourHourCandles(), NOW);
  assert.equal(risingMark.dataQuality, "VALID");
  assert.equal(risingMark.atr, "2.000000000000");
  assert.equal(risingMark.trailingStopPrice, "106.000000000000");
  assert.equal(risingMark.exitReason, "ATR_TRAILING_EXIT");
  assert.equal(risingMark.shouldExit, false);

  const pullback = assessPositionExit(position(), "104", candles, fourHourCandles(), NOW);
  assert.equal(pullback.trailingStopPrice, "106.000000000000");
  assert.equal(pullback.exitReason, "ATR_TRAILING_EXIT");
  assert.equal(pullback.shouldExit, true);
});

test("the initial stop caps modeled net loss at five percent of entry cost basis", () => {
  const assessment = assessPositionExit(position(), "100", [], [], NOW);
  const stop = Number(assessment.trailingStopPrice);
  const netProceeds = stop * 0.999 * 0.9975;

  assert.equal(assessment.exitReason, "MAX_POSITION_LOSS_EXIT");
  assert.equal(assessment.dataQuality, "INSUFFICIENT_4H_CANDLES");
  assert.equal(assessment.shouldExit, false);
  assert.ok(netProceeds - 100 >= -5);
  assert.ok(netProceeds - 100 < -4.999999);

  const triggered = assessPositionExit(
    position(),
    assessment.trailingStopPrice,
    [],
    [],
    NOW
  );
  assert.equal(triggered.shouldExit, true);
  assert.equal(triggered.exitReason, "MAX_POSITION_LOSS_EXIT");
});

test("a one-minute stop records the candle that triggered the exit", () => {
  const triggerCandle = oneMinuteCandle({
    open: "108",
    high: "109",
    low: "105",
    close: "106"
  })[0];
  const result = assessPositionExit(
    position({ trailing_stop_price: "106" }),
    "108",
    [triggerCandle],
    fourHourCandles(),
    NOW
  );

  assert.equal(result.shouldExit, true);
  assert.equal(result.triggerSource, "1M_CANDLE");
  assert.equal(new Date(result.triggerCandleAt).toISOString(), triggerCandle.timestamp.toISOString());
  assert.equal(new Date(result.lastExitCheckedAt).toISOString(), triggerCandle.timestamp.toISOString());
});

test("the one-time partial take-profit price covers modeled fees and slippage", () => {
  const activePosition = position({
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    high_water_price: "100",
    trailing_stop_price: null,
    profit_partial_taken: false
  });
  const triggered = assessPositionExit(activePosition, "102", [], [], NOW);
  const netProceeds = Number(triggered.partialProfitTakePrice) * 0.999 * 0.9975;

  assert.equal(triggered.shouldExit, false);
  assert.equal(triggered.shouldTakePartialProfit, true);
  assert.equal(triggered.triggerSource, "MARK_PRICE");
  assert.ok(netProceeds >= 101);

  const alreadyTaken = assessPositionExit(
    { ...activePosition, profit_partial_taken: true },
    "102",
    [],
    [],
    NOW
  );
  assert.equal(alreadyTaken.shouldTakePartialProfit, false);
});

test("a closed one-minute high can trigger partial profit, but a stop wins within the same candle", () => {
  const activePosition = position({
    amount: "1",
    entry_price: "100",
    entry_cost_basis: "100",
    high_water_price: "100",
    trailing_stop_price: "99.5",
    profit_partial_taken: false
  });
  const candle = oneMinuteCandle({
    open: "100",
    high: "102",
    low: "99.75",
    close: "101"
  });
  const partial = assessPositionExit(activePosition, "101", candle, [], NOW);

  assert.equal(partial.shouldExit, false);
  assert.equal(partial.shouldTakePartialProfit, true);
  assert.equal(partial.triggerSource, "1M_CANDLE");
  assert.equal(partial.exitPrice, partial.partialProfitTakePrice);

  const stopped = assessPositionExit(
    { ...activePosition, trailing_stop_price: "100" },
    "101",
    [{ ...candle[0], low: "99" }],
    [],
    NOW
  );
  assert.equal(stopped.shouldExit, true);
  assert.equal(stopped.shouldTakePartialProfit, false);
});

test("XSMOM retains its loss stop until net profit clears the activation threshold", () => {
  const hardStop = assessPositionExit(
    position({ strategy_version: XSMOM_VERSION, high_water_price: "100" }),
    "100",
    [],
    [],
    NOW
  );
  const belowActivation = assessPositionExit(
    position({ strategy_version: XSMOM_VERSION, high_water_price: "100" }),
    "100.7",
    [],
    fourHourCandles(),
    NOW
  );

  assert.equal(belowActivation.trailingStopPrice, hardStop.trailingStopPrice);
  assert.equal(belowActivation.exitReason, "MAX_POSITION_LOSS_EXIT");
  assert.equal(belowActivation.shouldExit, false);
});

test("fast EMA and Donchian lock minimum net profit after fresh activation", () => {
  for (const strategyVersion of [FAST_EMA_VERSION, FAST_DONCHIAN_VERSION]) {
    const activated = assessPositionExit(
      position({
        strategy_version: strategyVersion,
        entry_price: "100",
        entry_cost_basis: "100",
        current_price: "100",
        high_water_price: "100",
        trailing_stop_price: null
      }),
      "101",
      oneMinuteCandle({
        open: "100",
        high: "101",
        low: "100",
        close: "101"
      }),
      fourHourCandles(),
      NOW
    );
    const netProceeds = Number(activated.trailingStopPrice) * 0.999 * 0.9975;

    assert.equal(activated.exitReason, "ATR_TRAILING_EXIT");
    assert.equal(activated.shouldExit, false);
    assert.ok(netProceeds >= 100.25);
  }
});

test("fast EMA does not arm from a pre-policy high-water after price has fallen", () => {
  const assessment = assessPositionExit(
    position({
      strategy_version: FAST_EMA_VERSION,
      entry_price: "100",
      entry_cost_basis: "100",
      current_price: "101",
      high_water_price: "101",
      trailing_stop_price: "95"
    }),
    "97",
    [],
    fourHourCandles(),
    NOW
  );
  const netProceeds = Number(assessment.trailingStopPrice) * 0.999 * 0.9975;

  assert.equal(assessment.shouldExit, false);
  assert.ok(netProceeds < 100);
});

test("a stale mark cannot arm fast EMA profit protection", () => {
  const assessment = assessPositionExit(
    position({
      strategy_version: FAST_EMA_VERSION,
      entry_price: "100",
      entry_cost_basis: "100",
      current_price: "100",
      high_water_price: "100",
      trailing_stop_price: null
    }),
    "101",
    [],
    fourHourCandles(),
    NOW,
    false
  );

  assert.equal(assessment.shouldExit, false);
  assert.ok(Number(assessment.trailingStopPrice) < 100);
});

test("both current and previous faster XSMOM positions retain the existing exit policy", () => {
  for (const strategyVersion of [
    FAST_XSMOM_VERSION,
    PREVIOUS_FAST_XSMOM_VERSION
  ]) {
    const assessment = assessPositionExit(
      position({
        strategy_version: strategyVersion,
        high_water_price: "100"
      }),
      "101",
      [],
      fourHourCandles(),
      NOW
    );

    assert.equal(assessment.exitReason, "ATR_TRAILING_EXIT");
    assert.ok(Number(assessment.trailingStopPrice) > 100);
  }
});

test("mean-reversion hard stop triggers at -0.6% without requiring 4h candles", () => {
  const assessment = assessPositionExit(
    position({
      entry_price: "100.15",
      current_price: "100",
      high_water_price: "100",
      strategy_version: MEANREV_VERSION
    }),
    "99.4",
    [],
    [],
    NOW
  );

  assert.equal(assessment.trailingStopPrice, "99.400000000000");
  assert.equal(assessment.exitReason, "MEANREV_STOP_LOSS_EXIT");
  assert.equal(assessment.shouldExit, true);
  assert.equal(assessment.shouldTakePartialProfit, false);
  assert.equal(assessment.dataQuality, "NO_NEW_1M_CANDLES");
});

test("mean-reversion exit derives its hard stop from the persisted entry fee", () => {
  const assessment = assessPositionExit(
    position({
      entry_price: "100.25",
      current_price: "100",
      high_water_price: "100",
      strategy_version: MEANREV_VERSION,
      entry_fee_basis_points: 25
    }),
    "99.4",
    [],
    [],
    NOW
  );

  assert.equal(assessment.trailingStopPrice, "99.400000000000");
  assert.equal(assessment.exitReason, "MEANREV_STOP_LOSS_EXIT");
  assert.equal(assessment.shouldExit, true);
});

test("mean-reversion 1m monitor arms at +0.7% and trails 0.25% below the high", () => {
  const basePosition = position({
    entry_price: "100.15",
    current_price: "100",
    high_water_price: "100",
    trailing_stop_price: null,
    strategy_version: MEANREV_VERSION
  });

  test("Inventory Scalper exits the full position at target, hard stop, time stop, or 1h regime invalidation", () => {
    const target = assessPositionExit(
      inventoryScalperPosition(),
      "100",
      oneMinuteCandle({ open: "100", high: "100.6", low: "100", close: "100.4" }),
      [],
      NOW
    );
    assert.equal(target.shouldExit, true);
    assert.equal(target.exitReason, "INVENTORY_SCALPER_TARGET_EXIT");
    assert.equal(target.shouldTakePartialProfit, false);

    const stop = assessPositionExit(
      inventoryScalperPosition(),
      "100",
      oneMinuteCandle({ open: "100", high: "100.2", low: "98.9", close: "99.2" }),
      [],
      NOW
    );
    assert.equal(stop.shouldExit, true);
    assert.equal(stop.exitReason, "INVENTORY_SCALPER_HARD_STOP_EXIT");

    const expiredAt = new Date(NOW.getTime() + 31 * ONE_MINUTE_MS);
    const timeStop = assessPositionExit(
      inventoryScalperPosition({ expiry_timestamp: new Date(NOW.getTime() + 30 * ONE_MINUTE_MS) }),
      "100",
      [],
      [],
      expiredAt
    );
    assert.equal(timeStop.shouldExit, true);
    assert.equal(timeStop.exitReason, "INVENTORY_SCALPER_TIME_STOP_EXIT");

    const regimeExit = assessPositionExit(
      inventoryScalperPosition(),
      "100",
      [],
      [],
      NOW,
      true,
      oneHourCandles({ belowEma: true })
    );
    assert.equal(regimeExit.shouldExit, true);
    assert.equal(regimeExit.exitReason, "INVENTORY_SCALPER_REGIME_EXIT");
  });
  const armed = assessPositionExit(
    basePosition,
    "100.9",
    oneMinuteCandle({
      open: "100.8",
      high: "101",
      low: "100.8",
      close: "100.9"
    }),
    [],
    NOW
  );

  assert.equal(armed.trailingStopPrice, "100.747500000000");
  assert.equal(armed.exitReason, "MEANREV_TRAILING_TP_EXIT");
  assert.equal(armed.shouldExit, false);
  assert.equal(armed.shouldTakePartialProfit, false);

  const triggered = assessPositionExit(
    {
      ...basePosition,
      high_water_price: armed.highWaterPrice,
      trailing_stop_price: armed.trailingStopPrice
    },
    "100.7",
    [],
    [],
    NOW
  );
  assert.equal(triggered.shouldExit, true);
  assert.equal(triggered.exitReason, "MEANREV_TRAILING_TP_EXIT");
});

test("XSMOM activation from a fresh mark sets the minimum net-profit floor", () => {
  const activated = assessPositionExit(
    position({
      strategy_version: XSMOM_VERSION,
      high_water_price: "100",
      trailing_stop_price: null
    }),
    "101",
    [],
    fourHourCandles(),
    NOW
  );
  const netProceeds = Number(activated.trailingStopPrice) * 0.999 * 0.9975;

  assert.equal(activated.exitReason, "ATR_TRAILING_EXIT");
  assert.equal(activated.shouldExit, false);
  assert.ok(netProceeds >= 100.25);
});

test("XSMOM locks net profit on an existing position and trails at 1.5 ATR", () => {
  const hardStop = assessPositionExit(
    position({ strategy_version: XSMOM_VERSION, high_water_price: "100" }),
    "100",
    [],
    [],
    NOW
  );
  const existingPosition = position({
    strategy_version: XSMOM_VERSION,
    current_price: "100",
    high_water_price: "104",
    trailing_stop_price: hardStop.trailingStopPrice
  });
  const breakEven = assessPositionExit(
    existingPosition,
    "101",
    [],
    fourHourCandles({ high: "102", low: "98" }),
    NOW
  );
  assert.ok(Number(breakEven.trailingStopPrice) > 100.5);
  assert.ok(Number(breakEven.trailingStopPrice) < 104);
  assert.equal(breakEven.exitReason, "ATR_TRAILING_EXIT");
  assert.equal(breakEven.shouldExit, false);
  assert.ok(Number(breakEven.trailingStopPrice) * 0.999 * 0.9975 >= 100.25);

  const risingMark = assessPositionExit(
    position({
      strategy_version: XSMOM_VERSION,
      current_price: "110",
      high_water_price: "110",
      trailing_stop_price: breakEven.trailingStopPrice
    }),
    "110",
    [],
    fourHourCandles(),
    NOW
  );
  assert.equal(risingMark.atr, "2.000000000000");
  assert.equal(risingMark.trailingStopPrice, "107.000000000000");
  assert.equal(risingMark.shouldExit, false);

  const ratcheted = assessPositionExit(
    position({
      strategy_version: XSMOM_VERSION,
      current_price: "111",
      high_water_price: "110",
      trailing_stop_price: risingMark.trailingStopPrice
    }),
    "111",
    oneMinuteCandle({ open: "110", high: "112", low: "109", close: "111" }),
    fourHourCandles(),
    NOW
  );
  assert.equal(ratcheted.trailingStopPrice, "109.000000000000");
  assert.equal(ratcheted.shouldExit, false);

  const pullback = assessPositionExit(
    position({
      strategy_version: XSMOM_VERSION,
      current_price: "111",
      high_water_price: "112",
      trailing_stop_price: ratcheted.trailingStopPrice
    }),
    "108",
    [],
    fourHourCandles(),
    NOW
  );
  assert.equal(pullback.trailingStopPrice, "109.000000000000");
  assert.equal(pullback.exitReason, "ATR_TRAILING_EXIT");
  assert.equal(pullback.shouldExit, true);
});

test("a closed one-minute candle low triggers a stop using the stop or gap-open price", () => {
  const positionState = position({ trailing_stop_price: "105" });
  const intraminuteStop = assessPositionExit(
    positionState,
    "108",
    oneMinuteCandle({ open: "108", high: "110", low: "104", close: "108" }),
    [],
    NOW
  );
  assert.equal(intraminuteStop.shouldExit, true);
  assert.equal(intraminuteStop.triggerSource, "1M_CANDLE");
  assert.equal(intraminuteStop.exitPrice, "105.000000000000");

  const gapStop = assessPositionExit(
    positionState,
    "98",
    oneMinuteCandle({ open: "98", high: "100", low: "97", close: "98" }),
    [],
    NOW
  );
  assert.equal(gapStop.shouldExit, true);
  assert.equal(gapStop.exitPrice, "98.000000000000");
});

test("valid one-minute candles after a data gap are still checked for stop triggers", () => {
  const candles = [
    {
      open: "109",
      high: "110",
      low: "108",
      close: "109",
      timestamp: new Date(NOW.getTime() - 3 * ONE_MINUTE_MS)
    },
    {
      open: "104",
      high: "104",
      low: "103",
      close: "103",
      timestamp: new Date(NOW.getTime() - ONE_MINUTE_MS)
    }
  ];
  const result = assessPositionExit(
    position({
      trailing_stop_price: "105",
      last_exit_checked_at: new Date(NOW.getTime() - 4 * ONE_MINUTE_MS)
    }),
    "103",
    candles,
    [],
    NOW
  );

  assert.equal(result.dataQuality, "GAPPED_1M_CANDLES");
  assert.equal(result.shouldExit, true);
  assert.equal(result.exitPrice, "104.000000000000");
  assert.equal(result.lastExitCheckedAt, candles[1].timestamp.toISOString());
});

test("stale, sparse, and invalid four-hour histories cannot arm a trail", () => {
  const stale = assessPositionExit(
    position(),
    "110",
    [],
    fourHourCandles({ stale: true }),
    NOW
  );
  assert.equal(stale.dataQuality, "STALE_4H_CANDLES");
  assert.ok(Number(stale.trailingStopPrice) > 0);

  const incompleteCandles = fourHourCandles();
  incompleteCandles[14] = {
    ...incompleteCandles[14],
    timestamp: new Date(incompleteCandles[14].timestamp.getTime() + ONE_MINUTE_MS)
  };
  const incomplete = assessPositionExit(position(), "110", [], incompleteCandles, NOW);
  assert.equal(incomplete.dataQuality, "INVALID_4H_CANDLE");

  const gap = assessPositionExit(position(), "110", [], fourHourCandles({ gap: true }), NOW);
  assert.equal(gap.dataQuality, "GAPPED_4H_CANDLES");

  const invalid = assessPositionExit(
    position(),
    "110",
    [],
    fourHourCandles({ invalid: true }),
    NOW
  );
  assert.equal(invalid.dataQuality, "INVALID_4H_CANDLE");

  const zeroAtr = assessPositionExit(
    position(),
    "110",
    [],
    fourHourCandles({ high: "100", low: "100" }),
    NOW
  );
  assert.equal(zeroAtr.dataQuality, "ZERO_ATR");
});

test("a persisted stop never loosens when volatility expands or ATR data is unavailable", () => {
  const widenedAtr = assessPositionExit(
    position({ trailing_stop_price: "108" }),
    "109",
    oneMinuteCandle({ open: "109", high: "110", low: "109", close: "109" }),
    fourHourCandles({ high: "104", low: "96" }),
    NOW
  );
  assert.equal(widenedAtr.trailingStopPrice, "108.000000000000");
  assert.equal(widenedAtr.shouldExit, false);

  const noCandles = assessPositionExit(
    position({ trailing_stop_price: "108" }),
    "107",
    [],
    [],
    NOW
  );
  assert.equal(noCandles.trailingStopPrice, "108.000000000000");
  assert.equal(noCandles.shouldExit, true);
});
