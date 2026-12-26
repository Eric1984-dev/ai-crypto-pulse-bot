"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
require("./helpers/runtime-api.js");
const tradingMode = require("../js/trading-mode.js");
const history = require("../js/history.js");
const formatters = require("../js/formatters.js");
const rootDirectory = path.resolve(__dirname, "..");

function createTradeRow(overrides = {}) {
  return {
    id: "trade-1",
    symbol: "BTC-EUR",
    side: "SELL",
    price: "100",
    quantity: "0.5",
    fees: "0.25",
    realized_pnl: "10",
    created_at: "2026-03-20T11:00:00.000Z",
    ...overrides
  };
}

test("trade history query construction preserves search, filter, sort, and page state", () => {
  const url = new URL(history.buildTradeHistoryUrl({
    page: 3,
    search: "btc",
    side: "sell",
    period: "30d",
    strategy: "trend-pullback",
    sort: "pnl-low"
  }), "https://cryptopulse.local");

  assert.equal(url.pathname, "/api/v1/dashboard-data");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    view: "trade-history",
    page: "3",
    side: "sell",
    period: "30d",
    strategy: "trend-pullback",
    sort: "pnl-low",
    search: "btc"
  });
  const plain = new URL(history.buildTradeHistoryUrl({}), "https://cryptopulse.local");
  assert.equal(plain.searchParams.get("strategy"), "all", "no strategy chosen means all strategies");
});

test("trade rows are labelled Paper Trade in paper mode and LIVE Trade in live mode", () => {
  const documentRef = { body: { dataset: {}, prepend() {} }, title: "History", querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ setAttribute() {} }) };
  tradingMode.applyMode(documentRef, "PAPER");
  assert.equal(tradingMode.tradeKind(), "Paper Trade");
  tradingMode.applyMode(documentRef, "LIVE");
  assert.equal(tradingMode.tradeKind(), "LIVE Trade");
  tradingMode.applyMode(documentRef, "something-else");
  assert.equal(tradingMode.tradeKind(), "Trade");
  assert.equal(tradingMode.mode(), "UNKNOWN");
  tradingMode.applyMode(documentRef, "PAPER");
});

test("trade history renders all required fields as text and treats buys as unrealized", () => {
  tradingMode.applyMode({ body: { dataset: {}, prepend() {} }, title: "", querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ setAttribute() {} }) }, "PAPER");
  const values = [
    "winningTrades",
    "losingTrades",
    "closedTrades",
    "averageProfit",
    "averageLoss",
    "bestTrade",
    "worstTrade",
    "tradeCount",
    "totalCount",
    "pageNumber"
  ];
  const elements = new Map(values.map((value) => [
    `[data-history-value="${value}"]`,
    { textContent: "", hidden: false, disabled: false, dataset: {} }
  ]));
  const rows = {
    children: [],
    replaceChildren() {
      this.children = [];
    },
    append(row) {
      this.children.push(row);
    }
  };
  const table = { hidden: true };
  const empty = { hidden: true };
  const previous = { disabled: false };
  const next = { disabled: false };
  const footerTradeCount = { textContent: "" };
  const footerTotalCount = { textContent: "" };
  const documentRef = {
    querySelector(selector) {
      return elements.get(selector) || ({
        "[data-history-table]": table,
        "[data-history-rows]": rows,
        "[data-history-empty]": empty,
        "[data-history-previous]": previous,
        "[data-history-next]": next
      })[selector] || null;
    },
    querySelectorAll(selector) {
      const element = this.querySelector(selector);
      if (!element) {
        return [];
      }
      if (selector === '[data-history-value="tradeCount"]') {
        return [element, footerTradeCount];
      }
      if (selector === '[data-history-value="totalCount"]') {
        return [element, footerTotalCount];
      }
      return [element];
    },
    createElement() {
      return {
        textContent: "",
        dataset: {},
        children: [],
        append(...children) {
          this.children.push(...children);
          this.textContent += children.map((child) => (
            typeof child === "string" ? child : child && child.textContent || ""
          )).join("");
        }
      };
    }
  };

  history.renderTradeHistory({
    page: 2,
    pageSize: 25,
    totalCount: 26,
    tradeCount: 25,
    totalPages: 2,
    items: [
      createTradeRow({
        symbol: "<img src=x>",
        side: "BUY",
        strategy_version: "3.2.0-inventory-scalper",
        price: "1000",
        quantity: "1",
        fees: "2.5",
        realized_pnl: "0",
        target_price: "1020",
        stop_price: "990",
        expiry_timestamp: "2026-03-20T10:30:00.000Z",
        target_net_profit_pct: "0.5",
        openPosition: {
          amount: "1",
          entry_price: "1000",
          current_market_price: "1100",
          target_price: "1020",
          stop_price: "990",
          expiry_timestamp: "2026-03-20T10:30:00.000Z",
          target_net_profit_pct: "0.5"
        }
      }),
      createTradeRow({
        id: "trade-2",
        price: "1124",
        quantity: "1",
        fees: "2.81",
        realized_pnl: "118.69",
        execution_reason: "ATR_TRAILING_EXIT"
      }),
      createTradeRow({
        id: "trade-3",
        side: "SELL",
        price: "0.98123456",
        execution_reason: "MEANREV_STOP_LOSS_EXIT"
      }),
      createTradeRow({
        id: "trade-4",
        side: "SELL",
        price: "12.3456",
        execution_reason: "MEANREV_TRAILING_TP_EXIT"
      }),
      createTradeRow({
        id: "trade-5",
        price: "69421.22",
        realized_pnl: "-10",
        execution_reason: "MAX_POSITION_LOSS_EXIT"
      }),
      createTradeRow({
        id: "trade-6",
        quantity: "0.5",
        price: "101.90",
        realized_pnl: "0.50",
        execution_reason: "PARTIAL_PROFIT_TAKE"
      })
    ],
    stats: {
      closedTrades: 1,
      winningTrades: 1,
      losingTrades: 1,
      averageProfit: 10,
      averageLoss: -4,
      bestTrade: 10,
      worstTrade: -10
    }
  }, documentRef);

  assert.equal(table.hidden, false);
  assert.equal(empty.hidden, true);
  assert.equal(rows.children.length, 6);
  assert.equal(elements.get('[data-history-value="closedTrades"]').textContent, "1");
  assert.equal(elements.get('[data-history-value="tradeCount"]').textContent, "25");
  assert.equal(elements.get('[data-history-value="totalCount"]').textContent, "26");
  assert.equal(footerTradeCount.textContent, "25");
  assert.equal(footerTotalCount.textContent, "26");
  assert.match(rows.children[0].children[0].textContent, /12:00/);
  assert.equal(rows.children[0].children[1].textContent, "<img src=x>");
  assert.equal(rows.children[0].children[1].children[0].className, "market-symbol");
  assert.equal(rows.children[0].children[2].textContent, "3.2.0-inventory-scalper");
  assert.equal(rows.children[1].children[2].textContent, "legacy-unknown");
  assert.equal(rows.children[0].children[3].children[0].className, "trade-action-buy");
  assert.equal(rows.children[1].children[3].children[0].className, "trade-action-sell");
  assert.equal(rows.children[1].children[3].children[0].dataset.valueTone, "positive");
  assert.equal(rows.children[4].children[3].children[0].dataset.valueTone, "negative");
  assert.equal(rows.children[1].children[4].children[0].dataset.valueTone, "positive");
  assert.equal(rows.children[4].children[4].children[0].dataset.valueTone, "negative");
  assert.match(rows.children[0].children[4].textContent, /1,000\.00$/);
  assert.match(rows.children[1].children[4].textContent, /1,124\.00$/);
  assert.match(rows.children[2].children[4].textContent, /0\.98123$/);
  assert.match(rows.children[3].children[4].textContent, /12\.35$/);
  assert.match(rows.children[4].children[4].textContent, /69,421\.22$/);
  assert.equal(rows.children[0].dataset.tradeSide, "buy");
  assert.equal(rows.children[1].dataset.tradeSide, "sell");
  assert.equal(rows.children[1].children[8].dataset.valueTone, "positive");
  assert.equal(rows.children[4].children[8].dataset.valueTone, "negative");
  assert.equal(elements.get('[data-history-value="worstTrade"]').dataset.valueTone, "negative");
  assert.deepEqual(
    rows.children[0].children[6].children[0].children.map((line) => line.textContent),
    [
      "Invested Amount: €1,000.00",
      "Fees: €2.50",
      "Total Cost: €1,002.50"
    ]
  );
  assert.equal(rows.children[0].children[6].children[0].children[1].dataset.valueTone, "warning");
  assert.equal(rows.children[0].children[7].dataset.valueTone, "warning");
  assert.deepEqual(
    rows.children[1].children[6].children[0].children.map((line) => line.textContent),
    [
      "Gross Proceeds: €1,124.00",
      "Fees: €2.81",
      "Net Proceeds: €1,121.19",
      "Realized P&L: +€118.69"
    ]
  );
  assert.equal(rows.children[0].children[10].textContent, "OPEN");
  assert.equal(rows.children[0].children[8].textContent, "+€100.00 (+10.00%)");
  const openPositionDetails = rows.children[0].children[9].children[0].children
    .map((line) => line.textContent);
  assert.deepEqual(openPositionDetails.slice(0, 4), [
    "OPENED BY: 3.2.0-inventory-scalper",
    "Net Target: +0.50%",
    "Target Price: €1,020.00",
    "Stop Price: €990.00"
  ]);
  assert.match(openPositionDetails[4], /^Expires: /);
  assert.deepEqual(openPositionDetails.slice(5), [
    "Entry Price: €1,000.00",
    "Current Price: €1,100.00",
    "Unrealized P&L: +€100.00 (+10.00%)"
  ]);
  assert.equal(
    rows.children[1].children[10].textContent,
    "CLOSED · ATR Trailing Exit · Paper Trade"
  );
  assert.equal(rows.children[4].children[10].textContent, "CLOSED · 5% Net-Loss Stop · Paper Trade");
  assert.match(rows.children[4].children[9].textContent, /5% maximum modeled net loss/);
  assert.equal(
    rows.children[2].children[10].textContent,
    "CLOSED · Mean-Reversion -0.6% Stop · Paper Trade"
  );
  assert.match(rows.children[2].children[9].textContent, /hard stop at -0.6%/);
  assert.equal(
    rows.children[3].children[10].textContent,
    "CLOSED · Mean-Reversion Trailing Take Profit · Paper Trade"
  );
  assert.match(rows.children[3].children[9].textContent, /armed at \+0.7%/);
  assert.equal(
    rows.children[5].children[10].textContent,
    "PARTIAL · +1.0% Net Profit Take · Paper Trade"
  );
  assert.match(rows.children[5].children[9].textContent, /one-time 50% partial sale/);
  assert.equal(rows.children[1].children[8].textContent, "+€118.69 (+11.84%)");
  assert.deepEqual(
    rows.children[1].children[9].children[0].children.map((line) => line.textContent),
    [
      "PRODUCED BY: legacy-unknown",
      "Entry Price: €1,002.50",
      "Exit Price: €1,124.00",
      "Exit Rule: strategy-specific ATR trailing stop",
      "Realized P&L: +€118.69 (+11.84%)"
    ]
  );
  assert.equal(previous.disabled, false);
  assert.equal(next.disabled, true);
  assert.equal(elements.get('[data-history-value="pageNumber"]').textContent, "2 / 2");
});

test("dashboard links its recent trades to the complete history", () => {
  const dashboardHtml = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  assert.match(dashboardHtml, /href="\/history\.html"[^>]*>View history<\/a>/);
});

test("trade history badges AI Trader entries as AI choice or experiment pick", () => {
  const rows = { children: [], replaceChildren() { this.children = []; }, append(row) { this.children.push(row); } };
  const documentRef = {
    querySelector(selector) { return selector === "[data-history-rows]" ? rows : null; },
    querySelectorAll() { return []; },
    createElement() {
      return {
        textContent: "", dataset: {}, children: [], className: "",
        append(...children) {
          this.children.push(...children);
          this.textContent += children.map((child) => (typeof child === "string" ? child : child && child.textContent || "")).join("");
        }
      };
    }
  };
  history.renderTradeHistory({
    page: 1, pageSize: 25, totalCount: 3, tradeCount: 3, totalPages: 1,
    items: [
      createTradeRow({ id: "a", side: "BUY", strategy_version: "4.0.0-ai-trader", entry_origin: "AI_CHOICE" }),
      createTradeRow({ id: "b", side: "BUY", strategy_version: "4.0.0-ai-trader", entry_origin: "EXPERIMENT_PICK" }),
      createTradeRow({ id: "c", side: "BUY", strategy_version: "3.0.0-xsmom-slow", entry_origin: null })
    ],
    stats: {}
  }, documentRef);
  const badge = (row) => row.children[2].children.find((child) => child.className === "entry-origin-badge");
  assert.equal(badge(rows.children[0]).textContent, "AI choice");
  assert.equal(badge(rows.children[0]).dataset.entryOrigin, "ai-choice");
  assert.equal(badge(rows.children[1]).textContent, "Experiment pick");
  assert.equal(badge(rows.children[1]).dataset.entryOrigin, "experiment-pick");
  assert.equal(badge(rows.children[2]), undefined);
});

test("a shadow exit that the engine executed is shown as the AI's own exit with the delay", () => {
  const note = formatters.describeShadowExit({
    side: "SELL", price: "0.702445851", quantity: "211.3086159", fees: "0.371082", realized_pnl: "-3.852896",
    created_at: "2026-12-18T13:22:17.826Z", execution_reason: "AI_DECISION",
    shadow_exit: { reviews: 11, exitVotes: 1, lastVerdict: "EXIT", exitAt: "2026-12-18T13:17:44.340Z", exitPrice: 0.7013, exitPnlPct: -2.45 }
  });
  assert.match(note.text, /own exit: signalled .* sold 5 min later/);
  assert.match(note.text, /better than the signal price/);
  assert.doesNotMatch(note.text, /\+€/);
  assert.equal(note.tone, "positive");
});

test("trade history shows the AI shadow exit in both directions", () => {
  const rows = { children: [], replaceChildren() { this.children = []; }, append(row) { this.children.push(row); } };
  const documentRef = {
    querySelector(selector) { return selector === "[data-history-rows]" ? rows : null; },
    querySelectorAll() { return []; },
    createElement() {
      return {
        textContent: "", dataset: {}, children: [], className: "",
        append(...children) {
          this.children.push(...children);
          this.textContent += children.map((child) => (typeof child === "string" ? child : child && child.textContent || "")).join("");
        }
      };
    }
  };
  history.renderTradeHistory({
    page: 1, pageSize: 25, totalCount: 3, tradeCount: 3, totalPages: 1,
    items: [
      // Loss, AI would have sold earlier at a smaller loss.
      createTradeRow({ id: "loss", price: "90", quantity: "1", fees: "0.2", realized_pnl: "-10",
        strategy_version: "4.0.0-ai-trader",
        shadow_exit: { reviews: 5, exitVotes: 2, lastVerdict: "EXIT", exitAt: "2026-03-20T08:00:00.000Z", exitPrice: 95, exitPnlPct: -5, exitReason: null } }),
      // Profit, AI would have sold earlier for less.
      createTradeRow({ id: "win", price: "110", quantity: "1", fees: "0.2", realized_pnl: "9.8",
        strategy_version: "4.0.0-ai-trader",
        shadow_exit: { reviews: 4, exitVotes: 1, lastVerdict: "HOLD", exitAt: "2026-03-20T08:00:00.000Z", exitPrice: 104, exitPnlPct: 4, exitReason: null } }),
      // AI never wanted out.
      createTradeRow({ id: "held", strategy_version: "4.0.0-ai-trader",
        shadow_exit: { reviews: 3, exitVotes: 0, lastVerdict: "HOLD", exitAt: null, exitPrice: null, exitPnlPct: null, exitReason: null } })
    ],
    stats: {}
  }, documentRef);
  const note = (row) => row.children[2].children.find((child) => child.className === "ai-verdict-note");
  assert.equal(note(rows.children[0]).dataset.verdictTone, "positive");
  assert.match(note(rows.children[0]).textContent, /AI would have sold .* \(-5\.00% before fees\)/);
  assert.match(note(rows.children[0]).textContent, /better/);
  assert.equal(note(rows.children[1]).dataset.verdictTone, "negative");
  assert.match(note(rows.children[1]).textContent, /worse/);
  assert.equal(note(rows.children[2]).dataset.verdictTone, "neutral");
  assert.match(note(rows.children[2]).textContent, /no sell signal in 3 reviews/);
});

test("a turn warning shows the price at the warning next to the real sale", () => {
  const trade = { side: "SELL", price: 95, quantity: 2, turn_warning: { reviews: 6, maxRisk: 80, warnAt: "2026-12-26T02:00:00.000Z", warnPrice: 98, warnRisk: 75 } };
  const better = formatters.describeTurnWarning(trade);
  assert.equal(better.tone, "positive");
  assert.match(better.text, /risk 75\/100.*selling at the warning was .*better/);
  assert.equal(formatters.describeTurnWarning({ ...trade, price: 99 }).tone, "negative");
  assert.match(formatters.describeTurnWarning({ ...trade, turn_warning: { reviews: 2, maxRisk: 20, warnAt: null } }).text, /none in 2 reviews \(highest risk 20\/100\)/);
  assert.equal(formatters.describeTurnWarning({ side: "SELL" }), null);
});
