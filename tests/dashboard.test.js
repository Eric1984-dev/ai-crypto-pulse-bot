const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
require("./helpers/runtime-api.js");
const dashboard = require("../js/dashboard.js");

const rootDirectory = path.resolve(__dirname, "..");
const generatedAt = new Date("2026-03-20T12:00:00.000Z");

function createElement() {
  const styleProperties = new Map();
  return {
    textContent: "",
    hidden: false,
    disabled: false,
    dataset: {},
    style: {
      setProperty(name, value) {
        styleProperties.set(name, value);
      },
      getPropertyValue(name) {
        return styleProperties.get(name) || "";
      },
      removeProperty(name) {
        styleProperties.delete(name);
      }
    },
    children: [],
    listeners: {},
    classList: { contains: () => false },
    getBoundingClientRect() {
      if (!this.parentNode) {
        return { top: 100, bottom: 100 };
      }
      const index = this.parentNode.children.indexOf(this);
      const itemHeight = this.className === "position-ai-status-card" ? 80 : 40;
      const gap = Number(this.parentNode.dataset.mockRowGap || 0);
      const top = 100 + index * (itemHeight + gap) - (this.parentNode.scrollTop || 0);
      return { top, bottom: top + itemHeight };
    },
    replaceChildren() {
      this.children = [];
      this.textContent = "";
    },
    append(...children) {
      for (const child of children) {
        if (typeof child !== "string" && child) {
          child.parentNode = this;
        }
      }
      this.children.push(...children);
      this.textContent += children.map((child) => (
        typeof child === "string" ? child : child && child.textContent || ""
      )).join("");
    },
    addEventListener(name, callback) {
      this.listeners[name] = callback;
    },
    setAttribute(name, value) {
      this.attributes = this.attributes || {};
      this.attributes[name] = value;
    },
    getContext() {
      return {};
    }
  };
}

function createDashboardDocument() {
  const selectors = [
    "[data-dashboard-value=\"portfolioValue\"]",
    "[data-dashboard-value=\"totalPnl\"]",
    "[data-dashboard-value=\"realizedPnl\"]",
    "[data-dashboard-value=\"unrealizedPnl\"]",
    "[data-dashboard-value=\"dailyPnl\"]",
    "[data-dashboard-value=\"winRate\"]",
    "[data-dashboard-value=\"openPositions\"]",
    "[data-dashboard-value=\"openPositionAiStatus\"]",
    "[data-dashboard-value=\"nearBuyMarkets\"]",
    "[data-dashboard-value=\"availableBalance\"]",
    "[data-dashboard-value=\"paperTrades\"]",
    "[data-dashboard-value=\"recentTradeItems\"]",
    "[data-dashboard-value=\"trackedMarkets\"]",
    "[data-dashboard-value=\"portfolioCount\"]",
    "[data-dashboard-activity=\"ai-analysis\"]",
    "[data-dashboard-activity=\"paper-trading-run\"]",
    "[data-dashboard-activity-status=\"ai-analysis\"]",
    "[data-dashboard-activity-status=\"paper-trading\"]",
    "[data-dashboard-activity-strip]",
    "[data-dashboard-activity=\"market-data\"]",
    "[data-dashboard-activity=\"paper-trade\"]",
    "[data-dashboard-runtime-error]",
    "[data-dashboard-activity-status=\"position-exit-monitor\"]",
    "[data-dashboard-activity=\"position-exit-monitor\"]",
    "[data-dashboard-status=\"agent\"]",
    "[data-dashboard-status=\"emergency\"]",
    "[data-dashboard-pi-health]",
    "[data-dashboard-pi-health-state]",
    "[data-dashboard-pi-boot-time]",
    "[data-dashboard-pi-service-start-time]",
    "[data-archive-health=\"server\"]",
    "[data-archive-health=\"model\"]",
    "[data-archive-health=\"postgresql\"]",
    "[data-archive-health=\"database\"]",
    "[data-archive-health=\"disk-usage\"]",
    "[data-archive-health=\"disk-sizes\"]",
    "[data-archive-health=\"ssd-usage\"]",
    "[data-archive-health=\"ssd-sizes\"]",
    "[data-archive-health-meter=\"ssd-usage\"]",
    "[data-archive-health=\"database-size\"]",
    "[data-archive-health=\"last-check\"]",
    "[data-archive-health-meter]",
    "[data-dashboard-list=\"positions\"]",
    "[data-dashboard-list=\"trades\"]",
    "[data-dashboard-list=\"position-ai-status\"]",
    "[data-dashboard-list=\"near-buy-markets\"]",
    "[data-dashboard-empty=\"positions\"]",
    "[data-dashboard-empty=\"trades\"]",
    "[data-dashboard-empty=\"position-ai-status\"]",
    "[data-dashboard-empty=\"near-buy-markets\"]",
    "[data-portfolio-chart]",
    "[data-dashboard-chart-empty]",
    "[data-dashboard-loading]",
    "[data-dashboard-error]",
    "[data-dashboard-retry]",
    "[data-agent-brain]",
    "[data-agent-brain-stage]",
    "[data-agent-brain-fallback]"
  ];
  const elements = new Map(selectors.map((selector) => [selector, [createElement()]]));
  elements.set("[data-dashboard-value=\"openPositions\"]", [createElement(), createElement()]);
  elements.set("[data-dashboard-value=\"nearBuyMarkets\"]", [createElement()]);
  elements.set("[data-dashboard-value=\"recentTradeItems\"]", [createElement()]);
  const dashboardDocument = {
    body: { dataset: { authPage: "protected" } },
    visibilityState: "visible",
    documentElement: { classList: { contains: () => false } },
    listeners: {},
    querySelector(selector) {
      return (elements.get(selector) || [])[0] || null;
    },
    querySelectorAll(selector) {
      return elements.get(selector) || [];
    },
    addEventListener(name, callback) {
      this.listeners[name] = callback;
    },
    removeEventListener(name) {
      delete this.listeners[name];
    },
    createElement() {
      return createElement();
    }
  };
  return { dashboardDocument, elements };
}

test("dashboard distinguishes offline services from unavailable monitoring data", () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const health = {
    server: "online",
    postgresql: "online",
    database: "online",
    diskUsage: 12.5,
    databaseSize: "<b>2.3 GB</b>",
    lastHealthCheck: "2026-11-06T12:00:00.000Z",
    system: {
      model: "Raspberry Pi 5 Model B Rev 1.0",
      bootTime: "2026-11-06T08:00:00.000Z",
      serviceStartTime: "2026-11-06T11:50:00.000Z",
      temperatureC: 40,
      cpuUsagePercent: 20,
      memory: { usedPercent: 50 },
      disk: {
        totalBytes: 10000000000,
        usedBytes: 3500000000,
        availableBytes: 6000000000,
        usedPercent: 40
      },
      dataDisk: {
        totalBytes: 250000000000,
        usedBytes: 5000000000,
        availableBytes: 245000000000,
        usedPercent: 2
      }
    },
    runtime: {
      lastCycle: {
        cycleAt: "2026-11-06T11:55:00.000Z",
        stages: { aiAnalysis: "completed", paperTrading: "SKIPPED" },
        stageTimes: {
          aiAnalysis: {
            startedAt: "2026-11-06T11:55:03.000Z",
            completedAt: "2026-11-06T11:55:17.000Z"
          },
          paperTrading: {
            startedAt: "2026-11-06T11:55:17.000Z",
            completedAt: "2026-11-06T11:55:21.000Z"
          }
        }
      },
      positionExitMonitor: {
        status: "COMPLETED",
        checkedAt: "2026-11-06T11:56:00.000Z",
        positionsChecked: 2,
        automaticExits: 1
      },
      lastFailure: {
        stage: "ai-analysis",
        code: "AI_DECISION_WRITE_FAILED",
        occurredAt: "2026-11-06T11:58:00.000Z"
      }
    }
  };
  const failureClock = { now: Date.parse("2026-11-06T12:00:00.000Z") };
  dashboard.renderArchiveHealth(health, dashboardDocument, failureClock);

  assert.equal(elements.get("[data-dashboard-activity-status=\"ai-analysis\"]")[0].textContent, "Completed");
  assert.equal(elements.get("[data-dashboard-activity-status=\"paper-trading\"]")[0].textContent, "Skipped");
  assert.equal(elements.get("[data-dashboard-activity=\"ai-analysis\"]")[0].dateTime, "2026-11-06T11:55:17.000Z");
  assert.equal(elements.get("[data-dashboard-activity=\"ai-analysis\"]")[0].dataset.timestampKind, "completion");
  assert.equal(elements.get("[data-dashboard-activity=\"paper-trading-run\"]")[0].dateTime, "2026-11-06T11:55:21.000Z");
  assert.equal(elements.get("[data-dashboard-activity=\"paper-trading-run\"]")[0].dataset.timestampKind, "completion");
  assert.equal(elements.get("[data-dashboard-activity-status=\"position-exit-monitor\"]")[0].textContent, "Checked 2 positions · 1 automatic sale");
  assert.equal(elements.get("[data-dashboard-activity-status=\"position-exit-monitor\"]")[0].dataset.state, "completed");
  assert.equal(elements.get("[data-dashboard-activity=\"position-exit-monitor\"]")[0].dateTime, "2026-11-06T11:56:00.000Z");
  dashboard.renderArchiveHealth({
    ...health,
    runtime: {
      ...health.runtime,
      lastCycle: { ...health.runtime.lastCycle, stageTimes: null }
    }
  }, dashboardDocument);
  assert.match(elements.get("[data-dashboard-activity=\"ai-analysis\"]")[0].textContent, /scheduled/);
  assert.equal(elements.get("[data-dashboard-activity=\"ai-analysis\"]")[0].dataset.timestampKind, "scheduled");
  dashboard.renderArchiveHealth({
    ...health,
    runtime: {
      ...health.runtime,
      currentStage: "position-exit-monitor"
    }
  }, dashboardDocument);
  assert.equal(elements.get("[data-dashboard-activity-status=\"position-exit-monitor\"]")[0].textContent, "Checking open positions…");
  assert.equal(elements.get("[data-dashboard-activity=\"position-exit-monitor\"]")[0].dateTime, "");
  dashboard.renderArchiveHealth({
    ...health,
    runtime: {
      ...health.runtime,
      positionExitMonitor: {
        status: "SKIPPED",
        checkedAt: "2026-11-06T11:57:00.000Z",
        positionsChecked: 0,
        automaticExits: 0,
        reason: "NO_OPEN_POSITIONS"
      },
      lastFailure: {
        stage: "ai-analysis",
        code: "AI_DECISION_WRITE_FAILED",
        occurredAt: "2026-11-06T11:58:00.000Z"
      }
    }
  }, dashboardDocument);
  assert.equal(elements.get("[data-dashboard-activity-status=\"position-exit-monitor\"]")[0].textContent, "No open positions at this check");
  dashboard.renderArchiveHealth({
    ...health,
    runtime: {
      ...health.runtime,
      positionExitMonitor: {
        status: "DEFERRED",
        checkedAt: "2026-11-06T11:57:00.000Z",
        deferredAt: "2026-11-06T11:58:02.000Z",
        scheduledAt: "2026-11-06T11:58:00.000Z",
        positionsChecked: 0,
        automaticExits: 0,
        reason: "FULL_CYCLE_RUNNING"
      }
    }
  }, dashboardDocument);
  assert.equal(
    elements.get("[data-dashboard-activity-status=\"position-exit-monitor\"]")[0].textContent,
    "Waiting for the main cycle to reach a safe point"
  );
  assert.equal(
    elements.get("[data-dashboard-activity-status=\"position-exit-monitor\"]")[0].dataset.state,
    "deferred"
  );
  assert.equal(
    elements.get("[data-dashboard-activity=\"position-exit-monitor\"]")[0].dateTime,
    "2026-11-06T11:58:00.000Z"
  );
  assert.equal(elements.get("[data-archive-health=\"model\"]")[0].textContent, "Raspberry Pi 5 Model B Rev 1.0");
  assert.equal(elements.get("[data-archive-health=\"server\"]")[0].textContent, "Online");
  assert.equal(elements.get("[data-archive-health=\"server\"]")[0].dataset.state, "online");
  assert.equal(elements.get("[data-archive-health=\"postgresql\"]")[0].textContent, "Online");
  assert.equal(elements.get("[data-archive-health=\"database\"]")[0].textContent, "Online");
  assert.equal(elements.get("[data-dashboard-pi-health]")[0].dataset.state, "normal");
  assert.equal(elements.get("[data-dashboard-pi-health-state]")[0].textContent, "System running normally");
  assert.match(elements.get("[data-dashboard-pi-boot-time]")[0].textContent, /^Last boot: /);
  assert.equal(elements.get("[data-dashboard-pi-boot-time]")[0].dateTime, "2026-11-06T08:00:00.000Z");
  assert.match(elements.get("[data-dashboard-pi-service-start-time]")[0].textContent, /^Last service start: /);
  assert.equal(elements.get("[data-dashboard-pi-service-start-time]")[0].dateTime, "2026-11-06T11:50:00.000Z");
  assert.equal(elements.get("[data-archive-health=\"disk-usage\"]")[0].textContent, "12.5%");
  assert.equal(elements.get("[data-archive-health=\"disk-sizes\"]")[0].textContent, "3.5 GB used · 10.0 GB total");
  assert.equal(elements.get("[data-archive-health=\"ssd-usage\"]")[0].textContent, "2%");
  assert.equal(elements.get("[data-archive-health=\"ssd-sizes\"]")[0].textContent, "5.0 GB used · 250.0 GB total");
  assert.equal(elements.get("[data-archive-health-meter=\"ssd-usage\"]")[0].hidden, false);
  assert.equal(elements.get("[data-archive-health-meter]")[0].value, 12.5);
  assert.equal(elements.get("[data-archive-health=\"database-size\"]")[0].textContent, "<b>2.3 GB</b>");
  assert.match(elements.get("[data-archive-health=\"last-check\"]")[0].textContent, /2026/);

  dashboard.renderArchiveHealth(health, dashboardDocument, { unavailable: true });
  assert.equal(elements.get("[data-dashboard-pi-health]")[0].dataset.state, "error");
  assert.equal(elements.get("[data-dashboard-pi-health-state]")[0].textContent, "System status unavailable");
  assert.equal(elements.get("[data-archive-health=\"server\"]")[0].textContent, "Unknown");
  assert.equal(elements.get("[data-archive-health=\"server\"]")[0].dataset.state, "unknown");
  assert.equal(elements.get("[data-archive-health=\"disk-usage\"]")[0].textContent, "12.5%");
  assert.match(elements.get("[data-archive-health=\"last-check\"]")[0].textContent, /Unavailable · last success/);

  dashboard.renderArchiveHealth(null, dashboardDocument);
  assert.equal(elements.get("[data-dashboard-pi-health]")[0].dataset.state, "error");
  assert.equal(elements.get("[data-dashboard-pi-health-state]")[0].textContent, "System status unavailable");
  assert.equal(elements.get("[data-archive-health=\"server\"]")[0].textContent, "Unknown");
  assert.equal(elements.get("[data-archive-health=\"server\"]")[0].dataset.state, "unknown");
  assert.equal(elements.get("[data-archive-health=\"postgresql\"]")[0].textContent, "Unknown");
  assert.equal(elements.get("[data-archive-health=\"database\"]")[0].textContent, "Unknown");
  assert.equal(elements.get("[data-archive-health=\"model\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-dashboard-pi-boot-time]")[0].textContent, "Last boot: —");
  assert.equal(elements.get("[data-dashboard-pi-boot-time]")[0].dateTime, "");
  assert.equal(elements.get("[data-dashboard-pi-service-start-time]")[0].textContent, "Last service start: —");
  assert.equal(elements.get("[data-dashboard-pi-service-start-time]")[0].dateTime, "");
  assert.equal(elements.get("[data-dashboard-activity-status=\"ai-analysis\"]")[0].textContent, "No run yet");
  assert.equal(elements.get("[data-dashboard-activity-status=\"paper-trading\"]")[0].textContent, "No run yet");
  assert.equal(elements.get("[data-dashboard-activity=\"ai-analysis\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-dashboard-activity=\"paper-trading-run\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-dashboard-activity-status=\"position-exit-monitor\"]")[0].textContent, "Not available yet");
  assert.equal(elements.get("[data-dashboard-activity=\"position-exit-monitor\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-archive-health=\"disk-usage\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-archive-health=\"disk-sizes\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-archive-health-meter]")[0].hidden, true);
  assert.equal(elements.get("[data-archive-health=\"database-size\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-archive-health=\"last-check\"]")[0].textContent, "—");
});

// Recent trades are a bullet list: one bullet per fact; the text joins them with line breaks.
function tradeParts(secondary) {
  return secondary.children.flatMap((bullet) => bullet.children);
}

function tradeLines(secondary) {
  return secondary.children.map((bullet) => bullet.textContent).join("\n");
}

test("dashboard renders database summaries, recent lists, and an actual-snapshot chart", () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  let chartConfig;
  class FakeChart {
    constructor(context, config) {
      assert.ok(context);
      chartConfig = config;
    }
  }
  const data = {
    agentStatus: { status: "ANALYZING", last_run: "2026-03-20T11:55:00.000Z" },
    lastMarketDataAt: "2026-03-20T11:59:00.000Z",
    emergencyState: { status: "PAUSED" },
    portfolio: {
      count: 1,
      portfolioValue: 1100,
      totalPnl: 100,
      realizedPnl: 20,
      unrealizedPnl: 100,
      dailyPnl: 20,
      availableBalance: 800,
      winRate: 50
    },
    openPositions: {
      count: 2,
      items: [
        {
          symbol: "<img src=x>",
          amount: 0.01,
          entry_price: 0.00453954,
          current_price: 0.05671234,
          unrealized_pnl: 100,
          opened_by_strategy_version: "3.2.0-inventory-scalper",
          latest_ai_decision: "SELL",
          latest_ai_strategy_version: "current-signal-v1",
          target_price: 0.06,
          stop_price: 0.0045,
          expiry_timestamp: "2026-03-20T10:30:00.000Z",
          target_net_profit_pct: 0.5,
          created_at: "2026-03-20T10:00:00.000Z"
        },
        {
          symbol: "BEAM-EUR",
          amount: 220837,
          entry_price: 0.00454,
          current_price: 0.00397,
          unrealized_pnl: -125.78,
          created_at: "2026-03-20T09:00:00.000Z"
        }
      ]
    },
    openPositionAiStatus: {
      count: 2,
      items: [
        {
          symbol: "BEAM-EUR",
          amount: 1000,
          entry_price: 1,
          current_price: 0.87422,
          current_market_price: 0.87422,
          unrealized_pnl: -125.78,
          latestAiDecision: {
            decision: "HOLD",
            confidence: 55.55,
            marketStrength: -7.59,
            created_at: "2026-03-20T11:01:00.000Z"
          }
        },
        {
          symbol: "WIN-EUR",
          amount: 1000,
          entry_price: 1,
          current_price: 1.03452,
          current_market_price: 1.03452,
          unrealized_pnl: 34.52,
          latestAiDecision: null
        }
      ]
    },
    nearBuyMarkets: {
      count: 1,
      items: [{ symbol: "SOL-EUR" }]
    },
    recentTrades: {
      count: 15,
      tradeCount: 14,
      items: [
        {
          side: "SELL",
          symbol: "BTC-EUR",
          quantity: 1,
          price: 1124,
          fees: 2.81,
          realized_pnl: 118.69,
          strategy_version: "3.2.0-inventory-scalper",
          execution_reason: "INVENTORY_SCALPER_TARGET_EXIT",
          target_price: 1124,
          stop_price: 990,
          expiry_timestamp: "2026-03-20T10:30:00.000Z",
          target_net_profit_pct: 0.5,
          created_at: generatedAt.toISOString()
        },
        {
          side: "BUY",
          symbol: "WIN-EUR",
          quantity: "16348102.95927201",
          price: "0.000061",
          created_at: generatedAt,
          openPosition: {
            amount: "16348102.95927201",
            entry_price: "0.00006123",
            current_market_price: "0.000067"
          }
        },
        {
          side: "SELL",
          symbol: "BEAM-EUR",
          quantity: 220837,
          price: 0.00397,
          fees: 0.22,
          realized_pnl: -125.78,
          created_at: generatedAt.toISOString()
        },
        {
          side: "SELL",
          symbol: "BILL-EUR",
          quantity: 50,
          price: 0.005,
          fees: 0.125,
          realized_pnl: 0.1,
          execution_reason: "PARTIAL_PROFIT_TAKE",
          created_at: generatedAt.toISOString()
        },
        {
          side: "SELL",
          symbol: "ETH-EUR",
          quantity: 2,
          price: 1800,
          fees: 0.9,
          realized_pnl: -12,
          execution_reason: "MEANREV_STOP_LOSS_EXIT",
          created_at: generatedAt.toISOString()
        }
      ]
    },
    watchedMarkets: { count: 1, items: [{ symbol: "BTC-EUR", priority: 1 }] },
    aiDecisions: {
      count: 1,
      items: [{
        decision: "HOLD",
        symbol: "BTC-EUR",
        confidence: 80,
        reason: "No action.",
        created_at: generatedAt.toISOString()
      }]
    },
    portfolioSnapshots: [
      { portfolio_id: "portfolio-1", portfolio_value: "1100", captured_at: "2026-03-20T11:00:00.000Z" },
      { portfolio_id: "portfolio-1", portfolio_value: "1050", captured_at: "2026-03-20T10:00:00.000Z" }
    ]
  };

  data.portfolio.totalPnl = -25;
  dashboard.renderDashboard(data, dashboardDocument, FakeChart);

  assert.match(elements.get("[data-dashboard-value=\"portfolioValue\"]")[0].textContent, /1,100/);
  assert.equal(elements.get("[data-dashboard-value=\"totalPnl\"]")[0].dataset.valueTone, "negative");
  assert.equal(elements.get("[data-dashboard-value=\"openPositions\"]")[0].textContent, "2");
  assert.equal(elements.get("[data-dashboard-value=\"openPositions\"]")[1].textContent, "2");
  assert.equal(elements.get("[data-dashboard-value=\"paperTrades\"]")[0].textContent, "14");
  assert.equal(elements.get("[data-dashboard-value=\"recentTradeItems\"]")[0].textContent, "5");
  assert.equal(elements.get("[data-dashboard-status=\"agent\"]")[0].textContent, "ANALYZING");
  assert.equal(elements.get("[data-dashboard-activity-strip]")[0].dataset.agentState, "analyzing");
  assert.equal(elements.get("[data-dashboard-status=\"emergency\"]")[0].dataset.state, "paused");
  assert.equal(elements.get("[data-dashboard-activity=\"market-data\"]")[0].textContent, "20/03/2026, 12:59");
  assert.equal(elements.get("[data-dashboard-activity=\"paper-trade\"]")[0].textContent, "20/03/2026, 13:00");
  assert.equal(elements.get("[data-dashboard-list=\"positions\"]")[0].children[0].children[0].textContent, "<img src=x> · 0.01 units");
  assert.equal(
    elements.get("[data-dashboard-list=\"positions\"]")[0].children[0].children[0].children[1].className,
    "market-symbol"
  );
  assert.match(
    elements.get("[data-dashboard-list=\"positions\"]")[0].children[0].children[1].textContent,
    /OPENED BY: 3\.2\.0-inventory-scalperCURRENT SIGNAL: SELL \(current-signal-v1\).*Entry €\s?0\.00454Current €\s?0\.05671P&L €\s?100\.00Opened .*Net target 0\.5%Target €\s?0\.06Stop €\s?0\.0045/s
  );
  // The money put in (units × entry price) is shown, not only the price.
  assert.match(
    elements.get("[data-dashboard-list=\"positions\"]")[0].children[0].children[1].textContent,
    /Invested €\s?[\d,.]+Entry €/
  );
  // The facts under a position are a bullet list.
  assert.ok(elements.get("[data-dashboard-list=\"positions\"]")[0].children[0].children[1].children.length > 5);
  assert.match(
    tradeLines(elements.get("[data-dashboard-list=\"trades\"]")[0].children[0].children[1]),
    /SELL · Quantity: 1\n[\s\S]*Invested: €\s?[\d,.]+\nEntry: €/
  );
  assert.match(
    tradeLines(elements.get("[data-dashboard-list=\"trades\"]")[0].children[1].children[1]),
    /BUY · Quantity: 16\.35M\nInvested: €\s?[\d,.]+\nEntry: €/
  );
  assert.ok(elements.get("[data-dashboard-list=\"positions\"]")[0].children[0].children[1].children.flatMap((bullet) => bullet.children).some((child) => (
    child && child.dataset && child.dataset.valueTone === "positive"
      && child.textContent === "P&L €100.00"
  )));
  assert.ok(elements.get("[data-dashboard-list=\"positions\"]")[0].children[1].children[1].children.flatMap((bullet) => bullet.children).some((child) => (
    child && child.dataset && child.dataset.valueTone === "negative"
      && child.textContent === "P&L -€125.78"
  )));
  assert.match(
    tradeLines(elements.get("[data-dashboard-list=\"trades\"]")[0].children[0].children[1]),
    /Strategy: 3\.2\.0-inventory-scalper\nSELL · Quantity: 1\nNet target: 0\.5%\nTarget: €\s?1,124\.00\nStop: €\s?990\.00.*\+€118\.69 \(\+11\.84%\).*13:00.*Status: CLOSED/s
  );
  const sellLabel0 = tradeParts(elements.get("[data-dashboard-list=\"trades\"]")[0].children[0].children[1]).find((child) => child.className === "trade-action-sell");
  assert.ok(sellLabel0);
  assert.equal(sellLabel0.dataset.valueTone, "positive");
  assert.equal(
    tradeParts(elements.get("[data-dashboard-list=\"trades\"]")[0].children[0].children[1]).find((child) => child && child.dataset && child.dataset.valueTone === "positive" && String(child.textContent).startsWith("Exit:")).dataset.valueTone,
    "positive"
  );
  assert.equal(
    elements.get("[data-dashboard-list=\"trades\"]")[0].children[1].children[0].textContent,
    "WIN-EUR"
  );
  assert.match(
    tradeLines(elements.get("[data-dashboard-list=\"trades\"]")[0].children[1].children[1]),
    /BUY · Quantity: 16\.35M.*Entry: €\s?0\.00006123.*Current: €\s?0\.000067.*P&L: \+€.*\(\+9\.42%\).*Status: OPEN/s
  );
  assert.ok(tradeParts(elements.get("[data-dashboard-list=\"trades\"]")[0].children[1].children[1]).some((child) => child.className === "trade-action-buy"));
  assert.ok(tradeParts(elements.get("[data-dashboard-list=\"trades\"]")[0].children[2].children[1]).some((child) => (
    child && child.dataset && child.dataset.valueTone === "negative"
      && child.textContent.startsWith("P&L: -€125.78")
  )));
  assert.equal(
    tradeParts(elements.get("[data-dashboard-list=\"trades\"]")[0].children[2].children[1]).find((child) => child.className === "trade-action-sell").dataset.valueTone,
    "negative"
  );
  assert.equal(
    tradeParts(elements.get("[data-dashboard-list=\"trades\"]")[0].children[2].children[1]).find((child) => child && child.dataset && child.dataset.valueTone === "negative" && String(child.textContent).startsWith("Exit:")).dataset.valueTone,
    "negative"
  );
  assert.match(
    tradeLines(elements.get("[data-dashboard-list=\"trades\"]")[0].children[3].children[1]),
    /SELL · Quantity: 50.*Reason: Half of the position was sold to lock in profit\..*Status: PARTIAL · Position remains open/s
  );
  assert.match(
    tradeLines(elements.get("[data-dashboard-list=\"trades\"]")[0].children[4].children[1]),
    /SELL · Quantity: 2.*Reason: Position closed by the Mean Reversion protective stop-loss\..*Status: CLOSED/s
  );
  assert.equal(elements.get("[data-dashboard-value=\"openPositionAiStatus\"]")[0].textContent, "2");
  const statusCards = elements.get("[data-dashboard-list=\"position-ai-status\"]")[0].children;
  assert.equal(statusCards.length, 2);
  assert.match(statusCards[0].textContent, /BEAM-EUR.*DecisionHOLD.*StrategyNot recorded.*Strategy ContextMarket strength: Neutral\..*Decision RationaleNo strong bullish or bearish trend detected\..*Current Unrealized P&L-€125\.78 \(-12\.58%\).*Updated20\/03\/2026, 12:01/s);
  assert.equal(statusCards[0].children[1].children[4].children[1].dataset.valueTone, "negative");
  assert.doesNotMatch(statusCards[0].textContent, /Confidence|55\.55|-7\.59/);
  assert.match(statusCards[1].textContent, /WIN-EUR.*DecisionNo decision.*StrategyNo recent signal.*Strategy ContextNo recent signal is available for this market\..*Decision RationaleNo recent AI decision is available for this market\..*Current Unrealized P&L\+€34\.52 \(\+3\.45%\).*Updated—/s);
  assert.equal(elements.get("[data-dashboard-list=\"positions\"]")[0].hidden, false);
  assert.equal(elements.get("[data-dashboard-empty=\"positions\"]")[0].hidden, true);
  assert.equal(elements.get("[data-dashboard-value=\"trackedMarkets\"]")[0].textContent, "1");
  assert.equal(elements.get("[data-dashboard-value=\"nearBuyMarkets\"]")[0].textContent, "1");
  assert.equal(elements.get("[data-dashboard-list=\"near-buy-markets\"]")[0].children[0].children[0].textContent, "SOL-EUR");
  assert.equal(elements.get("[data-dashboard-list=\"near-buy-markets\"]")[0].children[0].children[1].textContent, "Near Buy");
  assert.equal(elements.has("[data-dashboard-list=\"markets\"]"), false);
  assert.equal(elements.get("[data-portfolio-chart]")[0].hidden, false);
  assert.deepEqual(chartConfig.data.datasets[0].data, [1050, 1100]);
  assert.equal(chartConfig.data.datasets[0].fill, true);
  assert.equal(chartConfig.data.datasets[0].pointRadius, 2.5);
  assert.equal(chartConfig.data.datasets[1].label, "Starting value");
  assert.equal(chartConfig.data.datasets[1].data[0], 1050);
  assert.equal(chartConfig.options.plugins.tooltip.displayColors, false);
  assert.equal(chartConfig.options.plugins.tooltip.callbacks.filter({
    dataset: { label: "Starting value" }
  }), false);
  assert.equal(chartConfig.options.scales.x.grid.display, false);
  assert.ok(chartConfig.data.labels.some((label) => label.endsWith("12:00")));
  dashboard.renderDashboard({
    agentStatus: { status: "ERROR" },
    nearBuyMarkets: { count: 0, items: [] },
    recentTrades: { count: 0, items: [] }
  }, dashboardDocument, FakeChart);
  assert.equal(elements.get("[data-dashboard-activity-strip]")[0].dataset.agentState, "error");
  assert.equal(elements.get("[data-dashboard-value=\"nearBuyMarkets\"]")[0].textContent, "0");
  assert.equal(elements.get("[data-dashboard-list=\"near-buy-markets\"]")[0].hidden, true);
  assert.equal(elements.get("[data-dashboard-empty=\"near-buy-markets\"]")[0].hidden, false);
});

test("dashboard maps market-strength boundaries to readable strategy context", () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const strengths = [-40, -39.99, -20, -19.99, 19.99, 20, 39.99, 40];
  const expectedViews = [
    "Strong Bearish",
    "Bearish",
    "Bearish",
    "Neutral",
    "Neutral",
    "Bullish",
    "Bullish",
    "Strong Bullish"
  ];

  dashboard.renderDashboard({
    openPositionAiStatus: {
      count: strengths.length,
      items: strengths.map((marketStrength, index) => ({
        symbol: `TEST${index}-EUR`,
        amount: 1,
        entry_price: 1,
        current_price: 1,
        unrealized_pnl: 0,
        latestAiDecision: {
          decision: "HOLD",
          confidence: 50,
          marketStrength,
          created_at: generatedAt.toISOString()
        }
      }))
    }
  }, dashboardDocument, null);

  const cards = elements.get("[data-dashboard-list=\"position-ai-status\"]")[0].children;
  assert.deepEqual(cards.map((card) => (
    card.children[1].children[2].children[1].textContent
  )), expectedViews.map((view) => `Market strength: ${view}.`));

  dashboard.renderDashboard({
    openPositionAiStatus: {
      count: 1,
      items: [{
        symbol: "MIX-EUR",
        amount: 1,
        entry_price: 1,
        current_price: 1,
        unrealized_pnl: 0,
        latestAiDecision: {
          decision: "BUY",
          marketStrength: 86,
          directionalAlignment: false
        }
      }]
    }
  }, dashboardDocument, null);
  const mixedCard = elements.get("[data-dashboard-list=\"position-ai-status\"]")[0].children[0];
  assert.match(mixedCard.textContent, /Strategy ContextMixed timeframe trends\./);
  assert.match(mixedCard.textContent, /new entries are blocked/);
});

test("dashboard rationale is short, decision-aware, and adapts HOLD to strategy context", () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const cases = [
    ["BUY", 40, "Bullish trend detected. AI currently favors upward continuation."],
    ["SELL", -40, "Bearish trend detected. Downside risk currently outweighs upside potential."],
    ["WAIT", null, "Insufficient or unreliable data. AI is waiting for better market conditions."],
    ["HOLD", 0, "No strong bullish or bearish trend detected."],
    ["HOLD", 20, "Bullish conditions are present, but the AI currently recommends holding."],
    ["HOLD", -20, "Bearish pressure is present, but the AI currently recommends holding."],
    ["HOLD", null, "This strategy does not provide an aggregate market-strength score; see its context above."]
  ];

  dashboard.renderDashboard({
    openPositionAiStatus: {
      count: cases.length,
      items: cases.map(([decision, marketStrength], index) => ({
        symbol: `TEST${index}-EUR`,
        amount: 1,
        entry_price: 1,
        current_market_price: 1,
        latestAiDecision: {
          decision,
          confidence: 83.25,
          marketStrength
        }
      }))
    }
  }, dashboardDocument, null);

  const cards = elements.get("[data-dashboard-list=\"position-ai-status\"]")[0].children;
  assert.deepEqual(cards.map((card) => card.children[1].children[3].children[1].textContent), (
    cases.map(([, , commentary]) => commentary)
  ));
  for (const card of cards) {
    assert.doesNotMatch(card.textContent, /Confidence|83\.25|Market Strength|(?:^|\s)(?:40|-40|20|-20)(?:\s|$)/);
  }
});

test("position AI status explains v3 Donchian context instead of reporting missing market data", () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  dashboard.renderDashboard({
    openPositionAiStatus: {
      count: 1,
      items: [{
        symbol: "ALGO-EUR",
        amount: 1,
        entry_price: 1,
        current_market_price: 1,
        latestAiDecision: {
          decision: "HOLD",
          strategyName: "CryptoPulse Donchian Regime",
          strategyVersion: "3.0.0-donchian-regime",
          reason: "BTC_ETH_REGIME_OFF: CryptoPulse Donchian Regime (3.0.0-donchian-regime).",
          marketStrength: null,
          strategyIndicators: {
            regimeAvailable: true,
            regimeBullish: false,
            btcAboveDailyEma50: false,
            ethAboveDailyEma50: false,
            marketData: { available: true }
          }
        }
      }]
    }
  }, dashboardDocument, null);

  const card = elements.get("[data-dashboard-list=\"position-ai-status\"]")[0].children[0];
  assert.match(card.textContent, /StrategyCryptoPulse Donchian Regime · 3\.0\.0-donchian-regime/);
  assert.match(card.textContent, /Strategy ContextBTC and ETH are below their daily EMA50 \(regime off\)\./);
  assert.match(card.textContent, /Decision RationaleThe Donchian BTC\/ETH daily EMA50 filter is off\./);
  assert.doesNotMatch(card.textContent, /Unavailable|market conditions are unavailable/i);

  dashboard.renderDashboard({
    openPositionAiStatus: {
      count: 1,
      items: [{
        symbol: "DATA-EUR",
        amount: 1,
        entry_price: 1,
        latestAiDecision: {
          decision: "WAIT",
          strategyVersion: "legacy",
          strategyIndicators: { marketData: { available: false } }
        }
      }]
    }
  }, dashboardDocument, null);
  const unavailableCard = elements.get("[data-dashboard-list=\"position-ai-status\"]")[0].children[0];
  assert.match(unavailableCard.textContent, /Strategy ContextMarket data was unavailable for this signal\./);
});

test("position AI status explains v3.1 signal rules and candle exclusions", () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const strategies = [
    {
      symbol: "EMA-EUR",
      version: "3.1.0-ema-1h",
      name: "CryptoPulse EMA 1h",
      decision: "HOLD",
      reason: "EMA_ENTRY_NOT_CONFIRMED: entry checks failed.",
      indicators: {
        universeEligible: true,
        marketData: { available: true },
        entryChecks: { crossUp: false, volumeConfirmed: true, dailyTrendPositive: true }
      }
    },
    {
      symbol: "DON-EUR",
      version: "3.1.0-donchian-1h",
      name: "CryptoPulse Donchian 1h Regime",
      decision: "BUY",
      reason: "DONCHIAN_BREAKOUT_55_1H: breakout.",
      indicators: {
        universeEligible: true,
        marketData: { available: true },
        regimeAvailable: true,
        regimeBullish: true,
        btcAboveDailyEma50: true,
        ethAboveDailyEma50: true
      }
    },
    {
      symbol: "XSMOM-EUR",
      version: "3.1.1-xsmom-daily",
      name: "CryptoPulse Cross-Sectional Momentum Daily",
      decision: "HOLD",
      reason: "XSMOM_3D_RETURN_OVEREXTENDED: filtered.",
      indicators: {
        universeEligible: true,
        marketData: { available: true },
        rank: 1,
        return3dPct: 40,
        positiveAbsoluteMomentum: true,
        rebalanceDue: true,
        maxEntryReturn3dPct: 40
      }
    },
    {
      symbol: "STALE-EUR",
      version: "3.1.0-ema-1h",
      name: "CryptoPulse EMA 1h",
      decision: "WAIT",
      reason: "STALE_1D_CANDLES: daily data is stale.",
      indicators: {
        universeEligible: false,
        exclusionReason: "STALE_1D_CANDLES",
        marketData: { available: true }
      }
    }
  ];

  dashboard.renderDashboard({
    openPositionAiStatus: {
      count: strategies.length,
      items: strategies.map((strategy) => ({
        symbol: strategy.symbol,
        amount: 1,
        entry_price: 1,
        current_market_price: 1,
        latestAiDecision: {
          decision: strategy.decision,
          strategyName: strategy.name,
          strategyVersion: strategy.version,
          reason: strategy.reason,
          marketStrength: null,
          strategyIndicators: strategy.indicators
        }
      }))
    }
  }, dashboardDocument, null);

  const cards = elements.get("[data-dashboard-list=\"position-ai-status\"]")[0].children;
  assert.equal(cards.length, 4);
  assert.match(cards[0].textContent, /1-hour EMA\(12\/26\) crossover not confirmed/);
  assert.match(cards[0].textContent, /1-hour cross, volume, and daily EMA50 entry checks/);
  assert.doesNotMatch(cards[0].textContent, /4-hour/);
  assert.match(cards[1].textContent, /1-hour Donchian-55; BTC and ETH are above their daily EMA50/);
  assert.match(cards[1].textContent, /previous 55 one-hour-candle highs/);
  assert.match(cards[2].textContent, /rank #1 among positive-momentum markets \(3-day \+40\.00%\)/);
  assert.match(cards[2].textContent, /3-day return at or below 40%/);
  assert.match(cards[2].textContent, /3-day return exceeds the experimental 40% entry cap/);
  assert.match(cards[3].textContent, /latest closed daily candle is older than the 72-hour freshness limit/);
  assert.doesNotMatch(cards[3].textContent, /market conditions are unavailable/i);
});

test("dashboard omits all scanner content and uses only its watched-market summary", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  const script = fs.readFileSync(path.join(rootDirectory, "js", "dashboard.js"), "utf8");

  assert.doesNotMatch(html, /Top Gainers|Top Losers|Highest Volume|Strongest Momentum|AI Opportunities|scanner-preview/i);
  assert.doesNotMatch(script, /market-summary|scanner-gainers|scanner-opportunities/i);
  assert.match(html, /href="\/scanner\.html"/);
  assert.match(html, /Portfolio history/);
  assert.match(html, /data-portfolio-chart/);
  // The strategy overview moved from the dashboard to its own Strategies page (with the on/off switches).
  assert.doesNotMatch(html, /paper-strategies-heading|class="strategy-item /);
  const strategiesHtml = fs.readFileSync(path.join(rootDirectory, "strategies.html"), "utf8");
  const strategyOverview = strategiesHtml.match(
    /<section class="placeholder-card" aria-labelledby="strategies-overview-heading">([\s\S]*?)<\/section>/
  );
  assert.ok(strategyOverview);
  assert.match(strategiesHtml, /data-strategy-switch-list/);
  assert.match(strategyOverview[1], /3\.3\.0-crash-rebound/);
  for (const inactive of ["ema-1h", "donchian-1h", "xsmom-daily", "meanrev", "inventory-scalper", "Mean Reversion"]) {
    assert.doesNotMatch(strategyOverview[1], new RegExp(inactive));
  }
  assert.doesNotMatch(html, /disabled-strategies-heading|Switched-off strategies|Paused strategies|glancePausedStrategies/);
  assert.doesNotMatch(html, /Mean Reversion 15m/);
  assert.match(html, /<script src="\/js\/plain-language\.js" defer><\/script>/);
  assert.match(strategyOverview[1], /class="dashboard-list strategy-list"/);
  assert.equal([...strategyOverview[1].matchAll(/class="strategy-item /g)].length, 5);
  assert.match(strategyOverview[1], /strategy-item-crash/);
  assert.match(strategyOverview[1], /strategy-item-dip/);
  assert.match(strategyOverview[1], /Deep Dip 15m · 3\.4\.0-deep-dip/);
  assert.match(strategyOverview[1], /strategy-item-pullback/);
  assert.match(strategyOverview[1], /Trend Pullback 1h · 3\.5\.1-trend-pullback/);
  assert.match(strategyOverview[1], /minstens 8% gestegen/);
  assert.match(strategyOverview[1], /minstens 18% onder de prijs van 12 uur eerder/);
  assert.match(strategyOverview[1], /Bitcoin minstens 20% onder zijn hoogste prijs van de laatste 72 uur/);
  assert.match(strategyOverview[1], /meelopende stop van 12%[^.]*uiterlijk na 72 uur, of bij een harde stop van 10%/);
  const styles = fs.readFileSync(path.join(rootDirectory, "css", "styles.css"), "utf8");
  assert.match(styles, /\.strategy-list > \.strategy-item > span\s*\{[^}]*font-size:\s*12px;/s);
  assert.match(strategyOverview[1], /Crash Rebound, Deep Dip, Trend Pullback, Squeeze Breakout and the AI Trader are the only strategies that open new paper positions/);
  assert.match(styles, /\.strategy-item-dip\s*\{\s*--strategy-color:\s*#[0-9a-f]{6};\s*\}/i);
  assert.match(styles, /\.strategy-item-pullback\s*\{\s*--strategy-color:\s*#[0-9a-f]{6};\s*\}/i);
  assert.match(styles, /\.strategy-item-crash\s*\{\s*--strategy-color:\s*#[0-9a-f]{6};\s*\}/i);
  assert.match(html, /A BUY signal is not the same as an executed paper entry/);
});

test("infrastructure metrics have their own collapsed block below the Agent Brain stage", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  const statusPanel = html.match(/<div class="stage-grid status-panel">([\s\S]*?)<div class="agent-status-monitor">/);
  assert.ok(statusPanel);
  // Not inside the Agent Brain stage.
  assert.doesNotMatch(statusPanel[1], /archive-health|Infrastructure/);
  const blockStart = html.indexOf('<details class="dashboard-section dashboard-list-panel dashboard-infra');
  assert.ok(blockStart > html.indexOf('class="agent-status-monitor"'));
  assert.ok(blockStart < html.indexOf('id="activity-heading"'));
  const block = html.slice(blockStart, html.indexOf("</details>", blockStart));
  assert.match(block, /<summary class="panel-heading">[\s\S]*<h2 id="infra-heading">Infrastructure<\/h2>/);
  // Collapsed by default.
  assert.doesNotMatch(block.slice(0, block.indexOf(">") + 1), /\bopen\b/);
  assert.ok(block.indexOf('data-archive-health="model"') < block.indexOf('data-archive-health="server"'));
  for (const field of ["model", "server", "postgresql", "database", "disk-usage", "disk-sizes", "temperature", "cpu-usage", "memory-usage", "database-size", "last-check"]) {
    assert.equal((html.match(new RegExp(`data-archive-health="${field}"`, "g")) || []).length, 1, field);
  }
  assert.match(html, /aria-label="Disk usage"/);
  assert.match(html, /class="archive-health-disk-sizes" data-archive-health="disk-sizes"/);
  assert.doesNotMatch(html, />Archive Server<\/h2>|aria-label="Archive server disk usage"/);
});

test("the Agent Brain is the centre of the stage, with Risk Control inside the system section", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  const dashboardCss = fs.readFileSync(path.join(rootDirectory, "css", "dashboard.css"), "utf8");
  const stage = html.indexOf('<section class="stage glass" id="agent"');
  const brain = html.indexOf("data-agent-brain-stage", stage);
  const left = html.indexOf("stage-left", stage);
  const right = html.indexOf("stage-right", stage);
  const monitor = html.indexOf('class="agent-status-monitor"', stage);
  const positions = html.indexOf("data-ai-panel");
  const risk = html.indexOf('class="dashboard-panel emergency-panel');

  assert.ok(stage >= 0 && left > stage);
  // The brain sits between the two KPI columns and is the eye-catcher of the page.
  assert.ok(brain > left && brain < right && right < monitor && monitor < positions);
  assert.ok(risk > html.indexOf('id="activity-heading"'));
  assert.match(html, /class="agent-status-monitor"[\s\S]*Live backend signal[\s\S]*status-wave/);
  assert.match(html, /Agent circuit visualization; status UNKNOWN/);
  assert.match(html, /Circuit visualization unavailable/);
  assert.match(dashboardCss, /\.stage \.agent-brain-stage\s*\{[^}]*width:\s*min\(100%,\s*92vh\);/s);
  assert.match(dashboardCss, /\.agent-status-monitor\s*\{[^}]*margin-top:\s*6px;/s);
  assert.match(dashboardCss, /@media \(prefers-reduced-motion: reduce\)/);
});

test("portfolio chart legend icons are gray without recoloring chart datasets", () => {
  const defaultLabels = [{
    text: "Portfolio 1",
    fillStyle: "#5b9cff22",
    strokeStyle: "#5b9cff",
    datasetIndex: 0
  }];
  const ChartConstructor = {
    defaults: {
      plugins: {
        legend: {
          labels: {
            generateLabels: () => defaultLabels
          }
        }
      }
    }
  };
  const config = dashboard.createPortfolioChartConfig([
    { portfolio_id: "one", captured_at: "2026-03-20T10:00:00.000Z", portfolio_value: "100" },
    { portfolio_id: "two", captured_at: "2026-03-20T10:00:00.000Z", portfolio_value: "200" }
  ], ChartConstructor);
  const labels = config.options.plugins.legend.labels.generateLabels({
    data: config.data,
    isDatasetVisible: () => true
  });

  assert.equal(config.options.plugins.legend.display, true);
  assert.equal(config.data.datasets[0].fill, true);
  assert.equal(config.data.datasets[2].label, "Starting value");
  assert.equal(labels[0].fillStyle, "#8792a1");
  assert.equal(labels[0].strokeStyle, "#8792a1");
  assert.notEqual(config.data.datasets[0].borderColor, "#8792a1");
});

test("dashboard renders safe empty states without inventing portfolio history", () => {
  const { dashboardDocument, elements } = createDashboardDocument();

  dashboard.renderDashboard(dashboard.emptyDashboardData(), dashboardDocument, null);

  assert.equal(elements.get("[data-dashboard-value=\"portfolioValue\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-dashboard-value=\"totalPnl\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-dashboard-value=\"trackedMarkets\"]")[0].textContent, "0");
  assert.equal(elements.get("[data-dashboard-status=\"agent\"]")[0].textContent, "UNKNOWN");
  assert.equal(elements.get("[data-dashboard-activity=\"market-data\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-dashboard-activity=\"paper-trade\"]")[0].textContent, "—");
  assert.equal(elements.get("[data-dashboard-list=\"positions\"]")[0].hidden, true);
  assert.equal(elements.get("[data-dashboard-empty=\"positions\"]")[0].hidden, false);
  assert.equal(elements.get("[data-portfolio-chart]")[0].hidden, true);
  assert.equal(elements.get("[data-dashboard-chart-empty]")[0].hidden, false);
  assert.match(elements.get("[data-dashboard-chart-empty]")[0].textContent, /first database snapshot/);
});

test("dashboard summary lists show two complete items and scroll for the rest", () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const data = dashboard.emptyDashboardData();
  const createdAt = generatedAt.toISOString();
  const positions = (count) => Array.from({ length: count }, (_, index) => ({
    symbol: `M${index}-EUR`,
    amount: 1,
    entry_price: 1,
    current_price: 1,
    unrealized_pnl: 0,
    created_at: createdAt
  }));
  const trades = (count) => Array.from({ length: count }, (_, index) => ({
    side: "BUY",
    symbol: `M${index}-EUR`,
    quantity: 1,
    price: 1,
    created_at: createdAt
  }));
  const monitoredPositions = (count) => Array.from({ length: count }, (_, index) => ({
    symbol: `M${index}-EUR`,
    amount: 1,
    entry_price: 1,
    current_price: 1,
    unrealized_pnl: 0,
    created_at: createdAt,
    latestAiDecision: null
  }));

  const positionMonitoringList = elements.get('[data-dashboard-list="position-ai-status"]')[0];
  positionMonitoringList.dataset.mockRowGap = "12";
  data.openPositions = { count: 2, items: positions(2) };
  data.recentTrades = { count: 2, items: trades(2) };
  data.openPositionAiStatus = { count: 2, items: monitoredPositions(2) };
  dashboard.renderDashboard(data, dashboardDocument, null);

  const lists = [
    elements.get('[data-dashboard-list="positions"]')[0],
    elements.get('[data-dashboard-list="trades"]')[0],
    elements.get('[data-dashboard-list="position-ai-status"]')[0]
  ];
  assert.deepEqual(lists.map(({ dataset }) => dataset.scrollable), ["false", "false", "false"]);

  data.openPositions = { count: 3, items: positions(3) };
  data.recentTrades = { count: 3, items: trades(3) };
  data.openPositionAiStatus = { count: 3, items: monitoredPositions(3) };
  dashboard.renderDashboard(data, dashboardDocument, null);
  assert.deepEqual(lists.map(({ dataset }) => dataset.scrollable), ["true", "true", "true"]);
  const styles = fs.readFileSync(path.join(rootDirectory, "css", "styles.css"), "utf8");
  assert.match(
    styles,
    /\.dashboard-list\[data-scrollable="true"\]\s*\{[^}]*max-height:\s*var\(--dashboard-list-max-height,\s*200px\);[^}]*overflow-y:\s*auto;/s
  );
  assert.match(
    styles,
    /\.dashboard-list\[data-dashboard-list="position-ai-status"\]\[data-scrollable="true"\]\s*\{[^}]*grid-template-columns:\s*1fr;[^}]*max-height:\s*var\(--dashboard-list-max-height,\s*520px\);/s
  );
  for (const listName of ["positions", "trades", "position-ai-status"]) {
    assert.equal(elements.get(`[data-dashboard-list="${listName}"]`)[0].children.length, 3);
  }
  assert.equal(lists[0].style.getPropertyValue("--dashboard-list-max-height"), "80px");
  assert.equal(lists[1].style.getPropertyValue("--dashboard-list-max-height"), "80px");
  assert.equal(lists[2].style.getPropertyValue("--dashboard-list-max-height"), "172px");

  data.openPositions = { count: 2, items: positions(2) };
  data.recentTrades = { count: 2, items: trades(2) };
  data.openPositionAiStatus = { count: 2, items: monitoredPositions(2) };
  dashboard.renderDashboard(data, dashboardDocument, null);
  assert.deepEqual(lists.map(({ dataset }) => dataset.scrollable), ["false", "false", "false"]);
  assert.deepEqual(
    lists.map((list) => list.style.getPropertyValue("--dashboard-list-max-height")),
    ["", "", ""]
  );
});

test("dashboard KPI information is accessible, English-only, and covers all portfolio metrics", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  const requiredKpis = [
    ["portfolio-value", "Portfolio Value"],
    ["total-pnl", "Total P&amp;L"],
    ["unrealized-pnl", "Open Positions Gain/Loss", "Explain gain or loss on open positions"],
    ["daily-pnl", "Daily P&amp;L"],
    ["available-balance", "Available Balance"],
    ["win-rate-m", "Win Rate", "Explain Win Rate"],
    ["open-positions-m", "Open Positions", "Explain Open Positions"],
    ["realized-pnl-m", "Realized P&amp;L", "Explain Realized P&amp;L"],
    ["locked-profit", "Locked Profit"],
    ["usable-capital", "Usable Capital"],
    ["paper-trades", "Paper Trades"],
    ["tracked-markets", "Tracked Markets"]
  ];

  assert.match(html, /<html lang="en"/);
  assert.equal((html.match(/data-dashboard-kpi-info/g) || []).length, requiredKpis.length);
  for (const [id, label, ariaLabel = `Explain ${label}`] of requiredKpis) {
    assert.match(html, new RegExp(`aria-label="${ariaLabel}"`));
    assert.match(html, new RegExp(`aria-controls="kpi-info-${id}"`));
    assert.match(html, new RegExp(`aria-describedby="kpi-info-${id}"`));
    assert.match(html, new RegExp(`id="kpi-info-${id}" role="tooltip" hidden`));
  }
  assert.match(
    html,
    /<span class="metric-label">Open Positions Gain\/Loss<\/span>/
  );
  assert.match(
    html,
    /id="kpi-info-unrealized-pnl" role="tooltip" hidden>Estimated gain or loss on positions you still hold, based on current prices\. It is not realized profit or loss from a completed sale\./
  );
  assert.doesNotMatch(html, /Hoofdnavigatie|Instellingen|Uitloggen|Alle bedragen|Databasegegevens|Opnieuw proberen|Overzicht|afzonderlijk|Geen echte orders/i);
});

test("dashboard KPI info icons use neutral gray while retaining keyboard focus visibility", () => {
  const styles = fs.readFileSync(path.join(rootDirectory, "css/styles.css"), "utf8");

  assert.match(
    styles,
    /\.kpi-info-trigger\s*\{[^}]*border:\s*1px solid #6d7785;[^}]*background:\s*var\(--surface-raised\);[^}]*color:\s*var\(--muted\);/s
  );
  assert.match(styles, /\.kpi-info-trigger:hover,[\s\S]*?background:\s*#303741;/);
  assert.match(styles, /\.kpi-info-trigger:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\);/s);
});

test("BUY and SELL labels use the shared positive and negative colors", () => {
  const styles = fs.readFileSync(path.join(rootDirectory, "css/styles.css"), "utf8");

  assert.match(styles, /\.trade-action-buy\s*\{[^}]*color:\s*var\(--positive\);/s);
  assert.match(styles, /\.trade-action-sell\s*\{[^}]*color:\s*var\(--negative\);/s);
  assert.match(styles, /\.history-filters option\[value="buy"\]\s*\{[^}]*color:\s*var\(--positive\);/s);
  assert.match(styles, /\.history-filters option\[value="sell"\]\s*\{[^}]*color:\s*var\(--negative\);/s);
});

test("dashboard keeps core metrics visible and collapses balance and tracked markets", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  const winRateIndex = html.indexOf('data-dashboard-value="unrealizedPnl"');
  const detailsIndex = html.indexOf('<details class="dashboard-extra-metrics');
  const summarySection = html.match(/<section class="stage glass" id="agent"[^>]*>([\s\S]*?)<\/section>/);
  const primaryMetrics = [summarySection[1], summarySection[1].slice(0, summarySection[1].indexOf('<details class="dashboard-extra-metrics'))];

  assert.ok(winRateIndex >= 0);
  assert.ok(detailsIndex > winRateIndex);
  assert.ok(primaryMetrics);
  assert.match(html, /<details class="dashboard-extra-metrics glass-soft">\s*<summary>Show detailed P&amp;L<\/summary>/);
  assert.doesNotMatch(html, /<details class="dashboard-extra-metrics[^"]*"[^>]*\bopen\b/);
  for (const value of [
    "portfolioValue",
    "totalPnl",
    "dailyPnl",
    "unrealizedPnl"
  ]) {
    assert.match(primaryMetrics[1], new RegExp(`data-dashboard-value="${value}"`));
  }
  // Win Rate, Open Positions and Realized P&L live in the detailed P&L fold
  const fold = summarySection[1].slice(summarySection[1].indexOf('<details class="dashboard-extra-metrics'));
  for (const value of ["winRate", "openPositions", "realizedPnl"]) {
    assert.match(fold, new RegExp(`data-dashboard-value="${value}"`));
    assert.doesNotMatch(primaryMetrics[1], new RegExp(`data-dashboard-value="${value}"`));
  }
  assert.match(html, /data-stage-trades-list/);
  assert.doesNotMatch(
    primaryMetrics[1],
    /data-dashboard-value="availableBalance"|data-dashboard-value="aiDecisions"/
  );
  assert.doesNotMatch(summarySection[1], /<span class="metric-label">AI Decisions<\/span>/);
  const detailsStart = summarySection[1].indexOf('<details class="dashboard-extra-metrics');
  const detailsEnd = summarySection[1].indexOf("</details>", detailsStart);
  const trackedMarketsIndex = summarySection[1].indexOf('data-dashboard-value="trackedMarkets"');
  assert.ok(trackedMarketsIndex > detailsStart && trackedMarketsIndex < detailsEnd);
  const availableBalanceIndex = summarySection[1].indexOf('data-dashboard-value="availableBalance"');
  assert.ok(availableBalanceIndex > detailsStart && availableBalanceIndex < detailsEnd);
  // Paper Trades lives in the collapsed detail section; Open Positions Gain/Loss is on the main row.
  const paperTradesIndex = summarySection[1].lastIndexOf('data-dashboard-value="paperTrades"');
  assert.ok(paperTradesIndex > detailsStart && paperTradesIndex < detailsEnd);
  assert.ok(summarySection[1].indexOf('data-dashboard-value="unrealizedPnl"') < detailsStart);
  assert.equal((summarySection[1].match(/data-dashboard-value="trackedMarkets"/g) || []).length, 1);
});

test("dashboard list panels sit in the positions, AI and system sections and clarify latest AI signals", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  const styles = fs.readFileSync(path.join(rootDirectory, "css", "dashboard.css"), "utf8");
  // Since the 2026-12-22 redesign the list panels live in their own sections; since 2026-12-22 every group below the brain and portfolio is closed by default.
  const panels = [...html.matchAll(/<details class="dashboard-panel dashboard-list-panel glass"( open)?>([\s\S]*?)<\/summary>/g)];
  assert.deepEqual(panels.map(([, open, panel]) => [panel.match(/<p class="eyebrow">([^<]+)<\/p>/)[1], Boolean(open)]), [
    ["Portfolio", false],
    ["Activity", false],
    ["Buy watch", false],
    ["Latest AI signal", false]
  ]);
  // Order of the page: brain, market phase, AI Trader, positions, trades, buy watch, infrastructure,
  // current signals, system activity, risk control. Every group below the brain can be folded.
  const order = ['id="agent"', 'id="phase"', "data-ai-panel>", 'data-dashboard-list="positions"', 'data-dashboard-list="trades"',
    "data-crash-watch", 'id="infra-heading"', 'data-dashboard-list="position-ai-status"', 'id="activity-heading"', "emergency-panel"]
    .map((needle) => html.indexOf(needle));
  assert.ok(order.every((index, position) => index >= 0 && (position === 0 || index > order[position - 1])), order.join(","));
  assert.doesNotMatch(html, /Market universe|data-dashboard-list="markets"/);
  assert.doesNotMatch(html, /Near Buy|data-dashboard-list="near-buy-markets"/);
  for (const [title, value] of [
    ["Open Positions", "openPositions"],
    ["Recent Trades", "recentTradeItems"],
    ["Current signals for open positions", "openPositionAiStatus"]
  ]) {
    assert.match(
      html,
      new RegExp(`<h2>${title} <span class="dashboard-panel-count">\\(<span data-dashboard-value="${value}">0<\\/span>\\)<\\/span><\\/h2>`)
    );
  }
  assert.doesNotMatch(html, /class="count-pill"/);
  for (const listName of ["positions", "trades", "position-ai-status"]) {
    assert.match(html, new RegExp(`data-dashboard-list="${listName}"`));
  }
  assert.doesNotMatch(html, /Recent AI Decisions/);
  assert.match(html, /href="\/history\.html">View history<\/a>/);

  const activityStrip = html.match(/<dl class="activity-strip"[^>]*>([\s\S]*?)<\/dl>/);
  assert.ok(activityStrip);
  assert.match(activityStrip[1], /AI analysis[\s\S]*data-dashboard-activity="ai-analysis"/);
  assert.match(activityStrip[1], /Paper-trading run[\s\S]*data-dashboard-activity="paper-trading-run"/);
  assert.match(activityStrip[1], /Market data updated[\s\S]*data-dashboard-activity="market-data"/);
  assert.match(activityStrip[1], /Last paper trade[\s\S]*data-dashboard-activity="paper-trade"/);
  assert.match(activityStrip[1], /Open-position check[\s\S]*data-dashboard-activity-status="position-exit-monitor"/);
  assert.match(html, /never opens a trade/);
  assert.doesNotMatch(activityStrip[1], /Analytics|Market scan|On demand/);
  const stage = html.match(/<section class="stage glass" id="agent"[^>]*>([\s\S]*?)<\/section>/);
  assert.ok(stage);
  const beforeDetails = stage[1].slice(0, stage[1].indexOf('<details class="dashboard-extra-metrics'));
  for (const [label, value] of [
    ["Portfolio value", "portfolioValue"],
    ["Total P&amp;L", "totalPnl"],
    ["Daily P&amp;L", "dailyPnl"],
    ["Open Positions Gain/Loss", "unrealizedPnl"]
  ]) {
    assert.match(beforeDetails, new RegExp(`${label}[\\s\\S]*data-dashboard-value="${value}"`));
  }
  assert.match(stage[1], /<summary>Show detailed P&amp;L<\/summary>/);
  assert.match(styles, /\.activity-strip\s*\{/);

  assert.doesNotMatch(html, /Experimental · Monitoring only|Shadow Exit Scenarios|data-shadow-exit-/);
  assert.doesNotMatch(styles, /\.shadow-exit-/);
});

test("dashboard KPI information opens, toggles, dismisses outside, and closes with Escape", () => {
  function createInfoElement(controlId = null) {
    return {
      attributes: controlId ? { "aria-controls": controlId, "aria-expanded": "false" } : {},
      descendants: new Set(),
      hidden: true,
      listeners: {},
      addEventListener(name, callback) {
        this.listeners[name] = callback;
      },
      removeEventListener(name) {
        delete this.listeners[name];
      },
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
      getAttribute(name) {
        return this.attributes[name] || null;
      },
      contains(target) {
        return target === this || this.descendants.has(target);
      },
      focus() {
        this.focused = true;
      },
      dispatch(name, event = {}) {
        this.listeners[name]?.(event);
      }
    };
  }

  const firstTrigger = createInfoElement("kpi-info-first");
  const secondTrigger = createInfoElement("kpi-info-second");
  const firstPopover = createInfoElement();
  const secondPopover = createInfoElement();
  const firstPopoverContent = {};
  firstPopover.descendants.add(firstPopoverContent);
  const documentRef = {
    listeners: {},
    querySelectorAll() {
      return [firstTrigger, secondTrigger];
    },
    getElementById(id) {
      return {
        "kpi-info-first": firstPopover,
        "kpi-info-second": secondPopover
      }[id] || null;
    },
    addEventListener(name, callback) {
      this.listeners[name] = callback;
    },
    removeEventListener(name) {
      delete this.listeners[name];
    },
    dispatch(name, event = {}) {
      this.listeners[name]?.(event);
    }
  };
  const dispose = dashboard.initializeKpiInfo(documentRef);

  firstTrigger.dispatch("click");
  documentRef.dispatch("click", { target: firstTrigger });
  assert.equal(firstPopover.hidden, false);
  assert.equal(firstTrigger.attributes["aria-expanded"], "true");

  documentRef.dispatch("click", { target: firstPopoverContent });
  assert.equal(firstPopover.hidden, false);

  secondTrigger.dispatch("click");
  documentRef.dispatch("click", { target: secondTrigger });
  assert.equal(firstPopover.hidden, true);
  assert.equal(firstTrigger.attributes["aria-expanded"], "false");
  assert.equal(secondPopover.hidden, false);

  let escapePrevented = false;
  documentRef.dispatch("keydown", {
    key: "Escape",
    preventDefault() {
      escapePrevented = true;
    }
  });
  assert.equal(secondPopover.hidden, true);
  assert.equal(secondTrigger.attributes["aria-expanded"], "false");
  assert.equal(secondTrigger.focused, true);
  assert.equal(escapePrevented, true);

  firstTrigger.dispatch("click");
  documentRef.dispatch("click", { target: firstTrigger });
  documentRef.dispatch("click", { target: {} });
  assert.equal(firstPopover.hidden, true);
  assert.equal(firstTrigger.attributes["aria-expanded"], "false");

  dispose();
  assert.equal(firstTrigger.listeners.click, undefined);
  assert.equal(documentRef.listeners.click, undefined);
  assert.equal(documentRef.listeners.keydown, undefined);
});

test("chart rendering failures do not hide already-rendered dashboard values", () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  class BrokenChart {
    constructor() {
      throw new Error("chart library failure");
    }
  }
  const data = dashboard.emptyDashboardData();
  data.portfolio.portfolioValue = 1200;
  data.portfolioSnapshots = [{
    portfolio_id: "portfolio-1",
    portfolio_value: "1200",
    captured_at: "2026-03-20T11:00:00.000Z"
  }];

  dashboard.renderDashboard(data, dashboardDocument, BrokenChart);

  assert.match(elements.get("[data-dashboard-value=\"portfolioValue\"]")[0].textContent, /1,200/);
  assert.equal(elements.get("[data-portfolio-chart]")[0].hidden, true);
  assert.equal(elements.get("[data-dashboard-chart-empty]")[0].hidden, false);
  assert.match(elements.get("[data-dashboard-chart-empty]")[0].textContent, /chart is currently unavailable/);
});

test("dashboard requests Raspberry Pi API data and validates error responses", async () => {
  let request;
  const expected = { data: { portfolioValue: 12 } };
  assert.deepEqual(await dashboard.requestDashboardData(async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, json: async () => expected };
  }), expected.data);
  assert.equal(request.url, "/api/v1/dashboard-data");
  assert.equal(request.options.credentials, "include");
  assert.equal(request.options.cache, "no-store");

  let statusRequest;
  assert.equal(await dashboard.requestAgentStatus(async (url, options) => {
    statusRequest = { url, options };
    return { ok: true, status: 200, json: async () => ({ data: { status: "ACTIVE" } }) };
  }), "ACTIVE");
  assert.equal(statusRequest.url, "/api/v1/agent-status");
  assert.equal(statusRequest.options.credentials, "include");
  assert.equal(statusRequest.options.cache, "no-store");

  await assert.rejects(
    () => dashboard.requestDashboardData(async () => ({ ok: false, status: 401 })),
    (error) => error.status === 401
  );
  await assert.rejects(
    () => dashboard.requestDashboardData(async () => ({ ok: true, status: 200, json: async () => ({}) })),
    /response is invalid/
  );
  await assert.rejects(
    () => dashboard.requestAgentStatus(async () => ({ ok: false, status: 503 })),
    /status is unavailable/
  );
});

test("dashboard retries one rate-limited request after Retry-After", async () => {
  let requests = 0;
  const data = await dashboard.requestDashboardData(async () => {
    requests += 1;
    if (requests === 1) {
      return {
        ok: false,
        status: 429,
        headers: { get: () => "0" }
      };
    }
    return { ok: true, status: 200, json: async () => ({ data: { portfolioValue: 12 } }) };
  });

  assert.deepEqual(data, { portfolioValue: 12 });
  assert.equal(requests, 2);
});

test("dashboard waits for authentication and offers retry after a load error", async () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  let resolveAuth;
  const fetchCalls = [];
  const authReady = new Promise((resolve) => { resolveAuth = resolve; });
  const windowRef = {
    CryptoPulseAuthReady: authReady,
    location: { replace() {} },
    setInterval: () => 1,
    clearInterval() {},
    fetch: async (url) => {
      fetchCalls.push(url);
      throw new Error("network unavailable");
    }
  };

  dashboard.startDashboard({ windowRef, documentRef: dashboardDocument });
  await Promise.resolve();
  assert.equal(fetchCalls.length, 0);

  resolveAuth();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(fetchCalls, [
    "/api/v1/dashboard-data",
    "/api/v1/monitoring"
  ]);
  assert.equal(elements.get("[data-dashboard-error]")[0].hidden, false);
  assert.equal(elements.get("[data-dashboard-retry]")[0].hidden, false);
});

test("dashboard keeps the tracked-markets KPI without displaying the market list", async () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const dashboardData = dashboard.emptyDashboardData();
  dashboardData.watchedMarkets = {
    count: 1,
    items: [{ symbol: "BTC-EUR", priority: 1 }]
  };
  const windowRef = {
    CryptoPulseAuthReady: Promise.resolve(),
    CryptoPulseAgentBrain: {
      createAgentBrain: () => ({ available: true, setStatus() {}, dispose() {} })
    },
    location: { replace() {} },
    setInterval: () => 1,
    clearInterval() {},
    fetch: async (url) => {
      if (url === "/api/v1/dashboard-data") {
        return { ok: true, status: 200, json: async () => ({ data: dashboardData }) };
      }
      if (url === "/api/v1/agent-status") {
        return { ok: true, status: 200, json: async () => ({ data: { status: null } }) };
      }
      throw new Error(`Unexpected dashboard request: ${url}`);
    }
  };

  const controller = dashboard.startDashboard({
    windowRef,
    documentRef: dashboardDocument,
    ChartConstructor: null,
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(elements.get("[data-dashboard-value=\"trackedMarkets\"]")[0].textContent, "1");
  assert.equal(elements.has("[data-dashboard-list=\"markets\"]"), false);
  controller.dispose();
});

test("dashboard refreshes all data periodically and when returning to the foreground", async () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const dashboardData = dashboard.emptyDashboardData();
  dashboardData.agentStatus = { status: "ACTIVE" };
  const requests = [];
  const intervals = new Map();
  let nextIntervalId = 0;
  let holdNextDashboardRequest = false;
  let failNextDashboardRequest = false;
  let failNextArchiveRequest = false;
  let resolveHeldDashboardRequest;
  const windowRef = {
    CryptoPulseAuthReady: Promise.resolve(),
    CryptoPulseAgentBrain: {
      createAgentBrain: () => ({ available: true, setStatus() {}, dispose() {} })
    },
    location: { replace() {} }
  };
  const controller = dashboard.startDashboard({
    windowRef,
    documentRef: dashboardDocument,
    ChartConstructor: null,
    fetchImpl: async (url) => {
      requests.push(url);
      if (url === "/api/v1/dashboard-data") {
        if (failNextDashboardRequest) {
          failNextDashboardRequest = false;
          return { ok: false, status: 503 };
        }
        if (holdNextDashboardRequest) {
          holdNextDashboardRequest = false;
          return new Promise((resolve) => {
            resolveHeldDashboardRequest = () => resolve({
              ok: true,
              status: 200,
              json: async () => ({ data: dashboardData })
            });
          });
        }
        return { ok: true, status: 200, json: async () => ({ data: dashboardData }) };
      }
      if (url === "/api/v1/agent-status") {
        return { ok: true, status: 200, json: async () => ({ data: { status: "ACTIVE" } }) };
      }
      if (url === "/api/v1/monitoring") {
        if (failNextArchiveRequest) {
          failNextArchiveRequest = false;
          return { ok: false, status: 503 };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              server: "online",
              postgresql: "online",
              database: "online",
              diskUsage: 12,
              databaseSize: "2.3 GB",
              lastHealthCheck: "2026-11-06T12:00:00.000Z"
            }
          })
        };
      }
      throw new Error(`Unexpected dashboard request: ${url}`);
    },
    setIntervalImpl(callback, delay) {
      const id = ++nextIntervalId;
      intervals.set(id, { callback, delay });
      return id;
    },
    clearIntervalImpl(id) {
      intervals.delete(id);
    }
  });
  const flushDashboardLoad = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  };
  await flushDashboardLoad();

  assert.equal(requests.filter((url) => url === "/api/v1/dashboard-data").length, 1);
  assert.equal(requests.some((url) => url.includes("market-summary")), false);
  assert.deepEqual(
    [...intervals.values()].map(({ delay }) => delay).sort(),
    [15000, 30000, 60000]
  );
  const dashboardInterval = [...intervals.values()].find(({ delay }) => delay === 30000);
  const archiveInterval = [...intervals.values()].find(({ delay }) => delay === 60000);
  assert.equal(elements.get("[data-archive-health=\"server\"]")[0].textContent, "Online");

  dashboardData.watchedMarkets.count = 2;
  await dashboardInterval.callback();
  assert.equal(requests.filter((url) => url === "/api/v1/dashboard-data").length, 2);
  assert.equal(requests.some((url) => url.includes("market-summary")), false);
  assert.equal(elements.get("[data-dashboard-value=\"trackedMarkets\"]")[0].textContent, "2");

  holdNextDashboardRequest = true;
  const heldRefresh = dashboardInterval.callback();
  await Promise.resolve();
  const duplicateRefresh = controller.load();
  assert.equal(requests.filter((url) => url === "/api/v1/dashboard-data").length, 3);

  dashboardDocument.visibilityState = "hidden";
  dashboardDocument.listeners.visibilitychange();
  assert.equal(intervals.size, 0);
  const requestCountWhileHidden = requests.length;
  await dashboardInterval.callback();
  assert.equal(requests.length, requestCountWhileHidden);

  dashboardData.watchedMarkets.count = 4;
  dashboardDocument.visibilityState = "visible";
  dashboardDocument.listeners.visibilitychange();
  assert.equal(intervals.size, 3);
  resolveHeldDashboardRequest();
  await Promise.all([heldRefresh, duplicateRefresh]);
  await flushDashboardLoad();
  assert.equal(requests.filter((url) => url === "/api/v1/dashboard-data").length, 4);
  assert.equal(requests.some((url) => url.includes("market-summary")), false);
  assert.equal(elements.get("[data-dashboard-value=\"trackedMarkets\"]")[0].textContent, "4");

  dashboardDocument.visibilityState = "hidden";
  dashboardDocument.listeners.visibilitychange();
  assert.equal(intervals.size, 0);
  const requestCountAfterBackgrounding = requests.length;
  await dashboardInterval.callback();
  assert.equal(requests.length, requestCountAfterBackgrounding);

  dashboardData.watchedMarkets.count = 5;
  dashboardDocument.visibilityState = "visible";
  dashboardDocument.listeners.visibilitychange();
  await flushDashboardLoad();
  assert.equal(requests.filter((url) => url === "/api/v1/dashboard-data").length, 5);
  assert.equal(requests.some((url) => url.includes("market-summary")), false);
  assert.equal(elements.get("[data-dashboard-value=\"trackedMarkets\"]")[0].textContent, "5");
  assert.equal(intervals.size, 3);

  failNextArchiveRequest = true;
  await archiveInterval.callback();
  assert.equal(elements.get("[data-archive-health=\"server\"]")[0].textContent, "Unknown");
  assert.equal(elements.get("[data-dashboard-error]")[0].hidden, true);
  assert.equal(elements.get("[data-dashboard-value=\"trackedMarkets\"]")[0].textContent, "5");

  failNextDashboardRequest = true;
  await dashboardInterval.callback();
  assert.equal(elements.get("[data-dashboard-value=\"trackedMarkets\"]")[0].textContent, "5");
  assert.equal(elements.get("[data-dashboard-error]")[0].hidden, false);
  assert.equal(elements.get("[data-dashboard-retry]")[0].hidden, false);

  controller.dispose();
  assert.equal(intervals.size, 0);
});

test("dashboard redirects to login when the data API reports an expired session", async () => {
  const { dashboardDocument } = createDashboardDocument();
  const redirects = [];
  const windowRef = {
    CryptoPulseAuthReady: Promise.resolve(),
    location: { replace: (target) => redirects.push(target) },
    setInterval: () => 1,
    clearInterval() {},
    fetch: async () => ({ ok: false, status: 401 })
  };

  dashboard.startDashboard({ windowRef, documentRef: dashboardDocument });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(redirects, ["/login.html?next=%2Fdashboard.html"]);
});

test("dashboard applies live database status updates and pauses polling while hidden", async () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const statusUpdates = [];
  const intervals = new Map();
  const clearedIntervals = [];
  let nextIntervalId = 0;
  let pollStatus = "ANALYZING";
  const dashboardData = dashboard.emptyDashboardData();
  dashboardData.agentStatus = { status: "ACTIVE" };
  const agentBrainApi = {
    createAgentBrain(options) {
      statusUpdates.push(options.initialStatus);
      return {
        available: true,
        setStatus(status) {
          statusUpdates.push(status);
        },
        dispose() {}
      };
    }
  };
  const windowRef = {
    CryptoPulseAuthReady: Promise.resolve(),
    CryptoPulseAgentBrain: agentBrainApi,
    location: { replace() {} },
    fetch: async (url) => {
      if (url === "/api/v1/dashboard-data") {
        return { ok: true, status: 200, json: async () => ({ data: dashboardData }) };
      }
      if (url === "/api/v1/agent-status") {
        return { ok: true, status: 200, json: async () => ({ data: { status: pollStatus } }) };
      }
      throw new Error(`Unexpected dashboard request: ${url}`);
    }
  };
  const controller = dashboard.startDashboard({
    windowRef,
    documentRef: dashboardDocument,
    ChartConstructor: null,
    setIntervalImpl(callback, delay) {
      const id = ++nextIntervalId;
      intervals.set(id, { callback, delay });
      return id;
    },
    clearIntervalImpl(id) {
      clearedIntervals.push(id);
      intervals.delete(id);
    }
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(elements.get("[data-dashboard-status=\"agent\"]")[0].textContent, "ACTIVE");
  assert.equal(elements.get("[data-agent-brain-fallback]")[0].hidden, true);
  assert.deepEqual(statusUpdates, ["ACTIVE"]);
  assert.equal(intervals.size, 3);
  const [intervalId, interval] = [...intervals.entries()]
    .find(([, currentInterval]) => currentInterval.delay === 15000);
  const [dashboardIntervalId, dashboardInterval] = [...intervals.entries()]
    .find(([, currentInterval]) => currentInterval.delay === 30000);
  const [archiveIntervalId, archiveInterval] = [...intervals.entries()]
    .find(([, currentInterval]) => currentInterval.delay === 60000);
  assert.equal(interval.delay, 15000);
  assert.equal(dashboardInterval.delay, 30000);
  assert.equal(archiveInterval.delay, 60000);

  await controller.refreshAgentStatus();
  assert.equal(elements.get("[data-dashboard-status=\"agent\"]")[0].textContent, "ANALYZING");
  elements.get("[data-agent-brain-fallback]")[0].hidden = false;
  await controller.refreshAgentStatus();
  assert.equal(elements.get("[data-agent-brain-fallback]")[0].hidden, true);
  assert.deepEqual(statusUpdates, ["ACTIVE", "ANALYZING", "ANALYZING"]);

  dashboardDocument.visibilityState = "hidden";
  dashboardDocument.listeners.visibilitychange();
  assert.equal(intervals.size, 0);
  assert.deepEqual(
    new Set(clearedIntervals),
    new Set([intervalId, dashboardIntervalId, archiveIntervalId])
  );
  const callsBeforeHiddenPoll = statusUpdates.length;
  await interval.callback();
  await dashboardInterval.callback();
  await archiveInterval.callback();
  assert.equal(statusUpdates.length, callsBeforeHiddenPoll);

  dashboardDocument.visibilityState = "visible";
  pollStatus = "STOPPED";
  dashboardData.agentStatus.status = "STOPPED";
  dashboardDocument.listeners.visibilitychange();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(elements.get("[data-dashboard-status=\"agent\"]")[0].textContent, "STOPPED");
  assert.equal(intervals.size, 3);
  controller.dispose();
  assert.equal(intervals.size, 0);
});

test("dashboard keeps the circuit static and accessible when status is UNKNOWN", async () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const dashboardData = dashboard.emptyDashboardData();
  dashboardData.agentStatus = null;
  const windowRef = {
    CryptoPulseAuthReady: Promise.resolve(),
    CryptoPulseAgentBrain: require("../js/agent-brain.js"),
    location: { replace() {} },
    setInterval: () => 1,
    clearInterval() {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ data: dashboardData }) })
  };

  dashboard.startDashboard({
    windowRef,
    documentRef: dashboardDocument,
    ChartConstructor: null
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(elements.get("[data-dashboard-status=\"agent\"]")[0].textContent, "UNKNOWN");
  assert.equal(elements.get("[data-agent-brain]")[0].dataset.state, "unknown");
  assert.equal(elements.get("[data-agent-brain]")[0].dataset.visualization, "ready");
  assert.equal(elements.get("[data-agent-brain-fallback]")[0].hidden, true);
  assert.match(elements.get("[data-agent-brain-stage]")[0].innerHTML, /brain-cortex--unknown/);
  assert.doesNotMatch(elements.get("[data-agent-brain-stage]")[0].innerHTML, /brain-signal"|brain-synapse-pulse/);
  assert.equal(
    elements.get("[data-agent-brain-stage]")[0].attributes["aria-label"],
    "Agent circuit visualization; status UNKNOWN"
  );
});

test("dashboard retries circuit initialization after a transient failure", async () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const dashboardData = dashboard.emptyDashboardData();
  let initializationAttempts = 0;
  const windowRef = {
    CryptoPulseAuthReady: Promise.resolve(),
    CryptoPulseAgentBrain: {
      createAgentBrain() {
        initializationAttempts += 1;
        if (initializationAttempts === 1) {
          return {
            available: false,
            setStatus() {},
            dispose() {}
          };
        }
        return {
          available: true,
          setStatus() {},
          dispose() {}
        };
      }
    },
    location: { replace() {} },
    setInterval: () => 1,
    clearInterval() {},
    fetch: async (url) => {
      if (url === "/api/v1/dashboard-data") {
        return { ok: true, status: 200, json: async () => ({ data: dashboardData }) };
      }
      return { ok: true, status: 200, json: async () => ({ data: { status: null } }) };
    }
  };
  const controller = dashboard.startDashboard({
    windowRef,
    documentRef: dashboardDocument,
    ChartConstructor: null
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(initializationAttempts, 1);
  assert.equal(elements.get("[data-agent-brain-fallback]")[0].hidden, false);
  assert.equal(elements.get("[data-agent-brain]")[0].dataset.visualization, "unavailable");

  await controller.refreshAgentStatus();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(initializationAttempts, 2);
  assert.equal(elements.get("[data-agent-brain-fallback]")[0].hidden, true);
  assert.equal(elements.get("[data-agent-brain]")[0].dataset.visualization, "ready");
  controller.dispose();
});

test("dashboard keeps fallback hidden when the circuit survives a status update error", async () => {
  const { dashboardDocument, elements } = createDashboardDocument();
  const dashboardData = dashboard.emptyDashboardData();
  dashboardData.agentStatus = { status: "ACTIVE" };
  let disposeCalls = 0;
  const windowRef = {
    CryptoPulseAuthReady: Promise.resolve(),
    CryptoPulseAgentBrain: {
      createAgentBrain() {
        return {
          available: true,
          isAvailable: () => true,
          setStatus() {
            throw new Error("Status animation update failed.");
          },
          dispose() {
            disposeCalls += 1;
          }
        };
      }
    },
    location: { replace() {} },
    setInterval: () => 1,
    clearInterval() {},
    fetch: async (url) => {
      if (url === "/api/v1/dashboard-data") {
        return { ok: true, status: 200, json: async () => ({ data: dashboardData }) };
      }
      return { ok: true, status: 200, json: async () => ({ data: { status: "ANALYZING" } }) };
    }
  };
  const controller = dashboard.startDashboard({
    windowRef,
    documentRef: dashboardDocument,
    ChartConstructor: null
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  await controller.refreshAgentStatus();

  assert.equal(elements.get("[data-agent-brain-fallback]")[0].hidden, true);
  assert.equal(elements.get("[data-agent-brain]")[0].dataset.visualization, "ready");
  assert.equal(disposeCalls, 0);
  controller.dispose();
});

test("plain-language texts cover every execution reason and audit reason code", () => {
  const plain = require("../js/plain-language.js");
  const codes = [
    "AI_DECISION", "ATR_TRAILING_EXIT", "MAX_POSITION_LOSS_EXIT", "PARTIAL_PROFIT_TAKE",
    "MEANREV_STOP_LOSS_EXIT", "MEANREV_TRAILING_TP_EXIT", "INVENTORY_SCALPER_TARGET_EXIT",
    "INVENTORY_SCALPER_HARD_STOP_EXIT", "INVENTORY_SCALPER_TIME_STOP_EXIT",
    "INVENTORY_SCALPER_REGIME_EXIT", "COOLDOWN_ACTIVE", "BTC_ETH_REGIME_OFF",
    "BTC_ETH_REGIME_DATA_UNAVAILABLE", "MEANREV_ENTRIES_DISABLED", "MAX_OPEN_POSITIONS",
    "STRATEGY_POSITION_LIMIT", "REGULAR_STRATEGY_POSITION_LIMIT",
    "REGULAR_STRATEGY_BUDGET_EXHAUSTED", "MEANREV_MARKET_FILTER", "MEANREV_BUDGET_EXHAUSTED",
    "INVENTORY_SCALPER_POSITION_LIMIT", "INVENTORY_SCALPER_EXPOSURE_LIMIT",
    "INVENTORY_SCALPER_DAILY_ENTRY_LIMIT", "INVENTORY_SCALPER_STOP_DISTANCE_INVALID",
    "INVENTORY_SCALPER_RISK_BUDGET_EXHAUSTED", "MARKET_OCCUPIED_BY_OTHER_STRATEGY",
    "POSITION_ALREADY_OPEN", "LOW_CONFIDENCE", "TRADING_PAUSED", "EMERGENCY_STOP_ACTIVE",
    "EMERGENCY_DRAWDOWN_STOP", "AGENT_STOPPED", "DAILY_DRAWDOWN_LIMIT",
    "MAX_PORTFOLIO_DRAWDOWN", "INSUFFICIENT_FUNDS", "ZERO_POSITION_SIZE", "STALE_MARKET_DATA",
    "MISSING_MARKET_DATA", "STALE_OPEN_POSITION_DATA", "STALE_DECISION",
    "TIMEFRAME_MISALIGNMENT", "TIMEFRAME_ALIGNMENT_UNAVAILABLE", "NO_OPEN_POSITION",
    "DUPLICATE_TRADE", "TRADE_EXECUTED"
  ];
  for (const code of codes) {
    const message = plain.describeReason(code);
    assert.ok(message, code);
    assert.doesNotMatch(message, /[A-Z]{2,}_[A-Z_]+/, code);
  }
  assert.equal(plain.describeReason("UNKNOWN_CODE"), null);
  assert.equal(plain.describeReason(undefined), null);
  assert.equal(plain.describeStrategy("3.1.0-meanrev-15m"), "Mean Reversion 15m");
  assert.equal(plain.describeStrategy("nonsense"), "Unknown strategy");
});

function createGenericDocument() {
  const nodes = new Map();
  const makeNode = () => ({
    textContent: "",
    hidden: false,
    dataset: {},
    style: {},
    children: [],
    className: "",
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    append(...children) {
      this.children.push(...children);
      this.textContent += children.map((child) => child.textContent || "").join(" ");
    },
    replaceChildren() { this.children = []; this.textContent = ""; }
  });
  return {
    nodes,
    querySelector(selector) {
      if (!nodes.has(selector)) {
        nodes.set(selector, makeNode());
      }
      return nodes.get(selector);
    },
    createElement: makeNode
  };
}

test("agent error banner is shown only while the status is ERROR, with a plain explanation", () => {
  const documentRef = createGenericDocument();
  const banner = documentRef.querySelector("[data-dashboard-agent-error]");
  dashboard.renderAgentError(documentRef, {
    status: "ERROR",
    errorMessage: "Runtime cycle failed during ai-analysis (POSTGRES_READ_FAILED).",
    updatedAt: "2026-12-14T08:00:00.000Z"
  });
  assert.equal(banner.hidden, false);
  assert.match(documentRef.querySelector("[data-dashboard-agent-error-detail]").textContent,
    /analysing the markets.*database on the Raspberry Pi did not respond in time/);
  assert.match(documentRef.querySelector("[data-dashboard-agent-error-technical]").textContent,
    /POSTGRES_READ_FAILED.*since/);
  for (const status of ["ACTIVE", "ANALYZING", "IDLE", null]) {
    dashboard.renderAgentError(documentRef, { status });
    assert.equal(banner.hidden, true, `hidden for ${status}`);
    assert.equal(documentRef.querySelector("[data-dashboard-agent-error-detail]").textContent, "");
  }
});

test("Crash Rebound watch explains the distance to a buy and the would-be basket", () => {
  const documentRef = createGenericDocument();
  const candidates = ["XLM-EUR", "XRP-EUR", "DOT-EUR", "SOL-EUR", "LTC-EUR", "ADA-EUR", "ETH-EUR"]
    .map((symbol, index) => ({ symbol, rank: index + 1, reboundPct: 10 - index, inBasket: index < 5 }));
  dashboard.renderCrashReboundWatch(documentRef, {
    status: "WAITING",
    triggerPct: 20,
    bouncePct: 3,
    basketSize: 5,
    evaluatedAt: "2026-12-14T08:00:00.000Z",
    btc: { drawdownPct: -5, close: 45000, high72h: 47368.42, triggerPrice: 37894.74, distanceToTriggerPct: 15.79 },
    candidates
  });
  assert.equal(documentRef.querySelector("[data-crash-watch-status]").textContent, "WAITING");
  assert.match(documentRef.querySelector("[data-crash-watch-headline]").textContent, /No crash right now.*5% below/);
  assert.match(documentRef.querySelector("[data-crash-watch-next]").textContent, /another 15\.8% down/);
  assert.equal(documentRef.querySelector("[data-crash-watch-meter-fill]").style.width, "25.0%");
  assert.equal(documentRef.querySelector("[data-crash-watch-candidates]").children.length, 5);
  assert.match(documentRef.querySelector("[data-crash-watch-reserve]").textContent, /Next in line: ADA-EUR, ETH-EUR/);

  dashboard.renderCrashReboundWatch(documentRef, {
    status: "ARMED",
    btc: { drawdownPct: -22, episodeLow: 36000, bounceTargetPrice: 37080, armedUntil: "2026-12-15T08:00:00.000Z" },
    candidates
  });
  assert.equal(documentRef.querySelector("[data-crash-watch-status]").textContent, "CRASH DETECTED");
  assert.match(documentRef.querySelector("[data-crash-watch-next]").textContent, /close at or above €37,080\.00/);
  assert.equal(documentRef.querySelector("[data-crash-watch-meter-fill]").style.width, "100.0%");

  dashboard.renderCrashReboundWatch(documentRef, { status: "UNAVAILABLE", reason: "STALE_DECISIONS" });
  assert.equal(documentRef.querySelector("[data-crash-watch-status]").textContent, "NO DATA");
  assert.match(documentRef.querySelector("[data-crash-watch-headline]").textContent, /more than 20 minutes old/);
});

test("dashboard collapses the portfolio chart and replaces runtime-error and Near Buy blocks", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  const chartPanel = html.match(/<details class="dashboard-panel dashboard-list-panel chart-panel glass"[^>]*data-dashboard-chart-panel>/);
  assert.ok(chartPanel);
  assert.doesNotMatch(chartPanel[0], /\sopen(?:\s|>)/);
  assert.match(html, /<div class="dashboard-agent-error" data-dashboard-agent-error role="alert" hidden>/);
  assert.doesNotMatch(html, /data-dashboard-runtime-error/);
  assert.match(html, /data-crash-watch /);
  assert.ok(html.indexOf("data-crash-watch ") > html.indexOf("data-agent-brain-stage"));
});

test("buy watch shows how close every active strategy is to a buy in plain words", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  assert.match(html, /How close is each strategy to a buy\?/);
  for (const key of ["crash", "dip", "pullback"]) {
    assert.match(html, new RegExp(`data-buy-watch-row="${key}"`));
    assert.match(html, new RegExp(`data-buy-watch-fill="${key}"`));
  }
  assert.doesNotMatch(html, /Would be bought if it triggered now/);
  assert.match(html, /Shopping list if a crash and bounce happened now/);
  assert.match(html, /Nothing is bought yet/);

  const documentRef = createGenericDocument();
  const q = (selector) => documentRef.querySelector(selector);
  dashboard.renderCrashReboundWatch(documentRef, {
    status: "WAITING",
    triggerPct: 20,
    bouncePct: 3,
    btc: { drawdownPct: -5, distanceToTriggerPct: 15.8 },
    candidates: []
  });
  assert.equal(q('[data-buy-watch-fill="crash"]').style.width, "20%");
  assert.match(q('[data-buy-watch-summary="crash"]').textContent,
    /Bitcoin is 5% below its 72-hour high\. It buys only after a 20% crash and then a 3% bounce\./);

  dashboard.renderDeepDipWatch(documentRef, {
    status: "WAITING",
    triggerPct: 18,
    watchPct: 12,
    lookbackHours: 12,
    closest: { symbol: "SOL-EUR", dropPct: 7.2, progressPct: 40 },
    candidates: [],
    heldCount: 0
  });
  assert.equal(q('[data-buy-watch-status="dip"]').textContent, "FAR");
  assert.equal(q('[data-buy-watch-fill="dip"]').style.width, "40%");
  assert.match(q('[data-buy-watch-summary="dip"]').textContent,
    /Deepest drop now: SOL-EUR fell 7\.2% in 12 hours\. Deep Dip buys at 18% \(10\.8% to go\)\./);
  assert.match(q('[data-buy-watch-detail="dip"]').textContent, /more than 4 coins reach that drop at the same time.*Crash Rebound/);
  assert.match(q('[data-buy-watch-steps="dip"]').textContent,
    /✗ A liquid coin fell 18% in 12 hours: the deepest drop now is SOL-EUR at −7\.2%\..*\? Not a market-wide crash.*unknown.*✓ Room to buy: no position limit for Deep Dip \(0 open\); the usable capital decides\./);
  assert.match(q('[data-buy-watch-rules="dip"]').textContent,
    /at least €200k traded in the previous 24 hours and a spread of at most 0\.25%\. Exits: .*6% above the entry price, after 48 hours, or at the 15% hard stop\./);
  assert.match(q('[data-buy-watch-candidates="dip"]').textContent, /SOL-EUR −7\.2% of −18% needed/,
    "below the watch level the deepest drop is still listed");
  assert.equal(q('[data-buy-watch-empty="dip"]').hidden, false);
  assert.match(q('[data-buy-watch-empty="dip"]').textContent, /No coin fell 12% or more; this is the deepest drop/);

  dashboard.renderDeepDipWatch(documentRef, {
    status: "CLOSE",
    triggerPct: 18,
    closest: { symbol: "ADA-EUR", dropPct: 16.2, progressPct: 90 },
    candidates: [{ symbol: "ADA-EUR", dropPct: 16.2, progressPct: 90 }]
  });
  assert.equal(q('[data-buy-watch-status="dip"]').textContent, "CLOSE");
  assert.equal(q('[data-buy-watch-candidates="dip"]').children.length, 1);
  assert.match(q('[data-buy-watch-candidates="dip"]').textContent, /ADA-EUR −16\.2% of −18% needed/);
  assert.equal(q('[data-buy-watch-empty="dip"]').hidden, true);

  dashboard.renderDeepDipWatch(documentRef, {
    status: "CLOSE",
    triggerPct: 18,
    maxSimultaneousTriggers: 4,
    maxOpenPositions: 4,
    triggeredCount: 6,
    heldCount: 4,
    closest: { symbol: "ADA-EUR", dropPct: 21, progressPct: 100 },
    candidates: [{ symbol: "ADA-EUR", dropPct: 21, progressPct: 100 }]
  });
  assert.match(q('[data-buy-watch-steps="dip"]').textContent,
    /✓ A liquid coin fell 18%.*✗ Not a market-wide crash: 6 coins are at −18% now; Deep Dip stands aside above 4\..*✓ Room to buy: no position limit for Deep Dip \(4 open\)/);

  dashboard.renderDeepDipWatch(documentRef, {
    status: "BUYING",
    closest: { symbol: "XRP-EUR", dropPct: 19, progressPct: 100, decision: "BUY" },
    candidates: [{ symbol: "XRP-EUR", dropPct: 19, progressPct: 100, decision: "BUY" }]
  });
  assert.equal(q('[data-buy-watch-fill="dip"]').style.width, "100%");
  assert.match(q('[data-buy-watch-summary="dip"]').textContent, /^Buying now: XRP-EUR fell 19%/);

  dashboard.renderTrendPullbackWatch(documentRef, {
    status: "BLOCKED",
    minRisePct: 10,
    maxRsi: 38,
    regime: { on: false, available: true, btcClose: 80000, btcAverage: 82000 },
    risingCount: 4,
    candidates: []
  });
  assert.equal(q('[data-buy-watch-status="pullback"]').textContent, "BLOCKED");
  assert.equal(q('[data-buy-watch-fill="pullback"]').style.width, "0%");
  assert.match(q('[data-buy-watch-summary="pullback"]').textContent,
    /Not buying: Bitcoin is below its 6-day average \(€80,000\.00 vs\. average €82,000\.00\).*4 coins rose 10% or more this week/);
  assert.match(q('[data-buy-watch-steps="pullback"]').textContent, /✗ Bitcoin trend up/);

  dashboard.renderTrendPullbackWatch(documentRef, {
    status: "CLOSE",
    maxRsi: 38,
    regime: { on: true, available: true, btcClose: 90000, btcAverage: 88000 },
    risingCount: 6,
    candidates: [{ symbol: "ADA-EUR", risePct: 22, rsi: 39, rsiFalling: true, progressPct: 86 }]
  });
  assert.equal(q('[data-buy-watch-status="pullback"]').textContent, "CLOSE");
  assert.equal(q('[data-buy-watch-fill="pullback"]').style.width, "86%");
  assert.match(q('[data-buy-watch-summary="pullback"]').textContent,
    /Closest: ADA-EUR rose 22% this week and its hourly RSI is 39\. It buys at RSI 38 or lower\./);
  assert.match(q('[data-buy-watch-steps="pullback"]').textContent, /✓ Bitcoin trend up.*✓ 6 coins rose/);
  assert.match(q('[data-buy-watch-candidates="pullback"]').textContent, /ADA-EUR up 22% · RSI 39 → 38/);
  assert.match(q('[data-buy-watch-steps="pullback"]').textContent, /✓ Room to buy: no position limit for Trend Pullback \(0 open\); the usable capital decides\./);
  assert.match(q('[data-buy-watch-rules="pullback"]').textContent,
    /Exits: a 4% trailing stop on hourly closes, a time stop after 144 hours, or the 6% hard stop\./);
  dashboard.renderTrendPullbackWatch(documentRef, {
    status: "CLOSE", maxRsi: 38, trailingStopPct: 4, tightTrailFromGainPct: 6, tightTrailPct: 3, tighterTrailFromGainPct: 10,
    tighterTrailPct: 2.5, floorBreakEvenFromGainPct: 3, floorBreakEvenPct: 0.7, floorProfitFromGainPct: 5, floorProfitPct: 2,
    regime: { on: true, available: true, btcClose: 90000, btcAverage: 88000 }, risingCount: 6, candidates: []
  });
  assert.match(q('[data-buy-watch-rules="pullback"]').textContent,
    /Exits: a 4% trailing stop on hourly closes \(tightening to 3% above \+6% and 2\.5% above \+10%\), a profit floor \(entry \+0\.7% after a \+3% peak, entry \+2% after \+5%\), a time stop/);
  // With the floor switched off (999, the default since 2026-12-21) only the tiers are shown.
  dashboard.renderTrendPullbackWatch(documentRef, {
    status: "CLOSE", maxRsi: 38, trailingStopPct: 4, tightTrailFromGainPct: 6, tightTrailPct: 3, tighterTrailFromGainPct: 10,
    tighterTrailPct: 2.5, floorBreakEvenFromGainPct: 999, floorBreakEvenPct: 0.7, floorProfitFromGainPct: 999, floorProfitPct: 2,
    regime: { on: true, available: true, btcClose: 90000, btcAverage: 88000 }, risingCount: 6, candidates: []
  });
  assert.match(q('[data-buy-watch-rules="pullback"]').textContent,
    /Exits: a 4% trailing stop on hourly closes \(tightening to 3% above \+6% and 2\.5% above \+10%\), a time stop/);
  assert.doesNotMatch(q('[data-buy-watch-rules="pullback"]').textContent, /profit floor/);

  dashboard.renderTrendPullbackWatch(documentRef, { status: "UNAVAILABLE", reason: "NO_DECISIONS" });
  assert.equal(q('[data-buy-watch-status="pullback"]').textContent, "NO DATA");
  assert.match(q('[data-buy-watch-summary="pullback"]').textContent, /distance to a buy is unknown/);
  assert.match(q('[data-buy-watch-steps="pullback"]').textContent, /\? Room to buy for Trend Pullback: unknown\./);
  assert.equal(q('[data-buy-watch-empty="pullback"]').textContent, "No recent analysis.");

  const html2 = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");
  for (const key of ["dip", "pullback"]) {
    assert.match(html2, new RegExp(`data-buy-watch-steps="${key}"`));
    assert.match(html2, new RegExp(`data-buy-watch-rules="${key}"`));
    assert.match(html2, new RegExp(`data-buy-watch-empty="${key}" hidden`));
  }
});

test("brain telemetry uses buy-watch rows, open positions and the newest analysis time", () => {
  const nodes = {
    '[data-buy-watch-row="crash"]': { dataset: { progress: "12" } },
    "[data-crash-watch-status]": { textContent: "WAITING" },
    '[data-buy-watch-row="dip"]': { dataset: { progress: "80" } },
    '[data-buy-watch-status="dip"]': { textContent: "CLOSE" }
  };
  const documentRef = { querySelector: (selector) => nodes[selector] || null };
  const telemetry = dashboard.buildBrainTelemetry({
    openPositions: { items: [{ symbol: "SOL-EUR", opened_by_strategy_version: "3.5.1-trend-pullback", amount: "2", entry_price: "100", current_market_price: "110" }] },
    watchedMarkets: { count: 156 },
    emergencyState: { status: "NORMAL" },
    crashReboundWatch: { evaluatedAt: "2026-12-14T12:27:00Z" },
    deepDipWatch: { evaluatedAt: "2026-12-14T12:32:50Z" },
    trendPullbackWatch: { evaluatedAt: "not a date" }
  }, documentRef);
  assert.deepEqual(telemetry.strategies, {
    crash: { progress: 12, pill: "WAITING" },
    dip: { progress: 80, pill: "CLOSE" },
    pullback: { progress: 0, pill: "NO DATA" },
    squeeze: { progress: 0, pill: "NO DATA" },
    ai: { progress: 0, pill: "NO DATA" }
  });
  assert.equal(telemetry.positions[0].strategyVersion, "3.5.1-trend-pullback");
  assert.ok(Math.abs(telemetry.positions[0].pnlPercent - 10) < 1e-9);
  assert.equal(telemetry.trackedMarkets, 156);
  assert.equal(telemetry.emergencyState, "NORMAL");
  assert.equal(telemetry.lastAnalysisAt, "2026-12-14T12:32:50Z");
});

test("applyStrategySwitches marks a switched-off strategy INACTIVE and the brain follows", () => {
  const makeElement = () => {
    const classes = new Set();
    return {
      textContent: "", dataset: {}, style: {},
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), has: (name) => classes.has(name) }
    };
  };
  const nodes = {
    '[data-buy-watch-row="dip"]': makeElement(),
    '[data-buy-watch-status="dip"]': makeElement(),
    '[data-buy-watch-summary="dip"]': makeElement(),
    '[data-buy-watch-fill="dip"]': makeElement(),
    '[data-buy-watch-row="crash"]': makeElement(),
    "[data-crash-watch-status]": Object.assign(makeElement(), { textContent: "WAITING" })
  };
  const item = makeElement();
  const documentRef = {
    querySelector: (selector) => nodes[selector] || null,
    querySelectorAll: (selector) => (selector === ".strategy-item-dip.strategy-item" ? [item] : [])
  };
  const switches = [
    { key: "deep-dip", name: "Deep Dip", enabled: false },
    { key: "crash-rebound", name: "Crash Rebound", enabled: true }
  ];
  dashboard.applyStrategySwitches(documentRef, switches);
  assert.equal(nodes['[data-buy-watch-status="dip"]'].textContent, "INACTIVE");
  assert.equal(nodes['[data-buy-watch-status="dip"]'].dataset.state, "inactive");
  assert.match(nodes['[data-buy-watch-summary="dip"]'].textContent, /Switched off in Settings/);
  assert.equal(nodes['[data-buy-watch-row="dip"]'].classList.has("is-inactive"), true);
  assert.equal(item.classList.has("is-inactive"), true);
  assert.equal(nodes["[data-crash-watch-status]"].textContent, "WAITING");
  assert.equal(nodes['[data-buy-watch-row="crash"]'].classList.has("is-inactive"), false);

  const telemetry = dashboard.buildBrainTelemetry({ strategySwitches: switches }, documentRef);
  assert.deepEqual(telemetry.strategies.dip, { progress: 0, pill: "INACTIVE", inactive: true });
  assert.equal(telemetry.strategies.crash.inactive, undefined);
});

function createAiWatchDocument() {
  const nodes = new Map();
  const makeElement = () => ({
    textContent: "", dataset: {}, style: {}, hidden: false, children: [],
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {}, append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; }
  });
  return {
    nodes,
    querySelector(selector) {
      if (!nodes.has(selector)) {
        nodes.set(selector, makeElement());
      }
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
    createElement: makeElement
  };
}

test("the AI Trader row shows OFF, THINKING, WAITING and HOLDING with calls, tokens and proposals", () => {
  const off = createAiWatchDocument();
  dashboard.renderAiTraderWatch(off, { enabled: false, reason: "AI_TRADER_ENABLED is not true" }, { items: [] });
  assert.equal(off.nodes.get('[data-buy-watch-status="ai"]').textContent, "OFF");
  assert.match(off.nodes.get('[data-buy-watch-summary="ai"]').textContent, /No model calls, no tokens/);

  const status = {
    enabled: true, provider: "anthropic", model: "claude-sonnet-5-5", maxCallsPerDay: 30, thinking: false,
    today: { calls: 6, inputTokens: 12000, outputTokens: 2400, costUsd: 0.05 },
    lastRun: { startedAt: new Date(Date.now() - 12 * 60000).toISOString(), status: "COMPLETED", marketView: "Range-bound.", errorCode: null },
    recentRuns: [{ startedAt: new Date().toISOString(), actions: [
      { type: "BUY", symbol: "HYPE-EUR", status: "ACCEPTED", detail: null },
      { type: "BUY", symbol: "LTC-EUR", status: "REJECTED", detail: "LOW_CONFIDENCE" }
    ] }]
  };
  const active = createAiWatchDocument();
  dashboard.renderAiTraderWatch(active, status, { items: [{ opened_by_strategy_version: "4.0.0-ai-trader" }] });
  assert.equal(active.nodes.get('[data-buy-watch-status="ai"]').textContent, "HOLDING");
  const summary = active.nodes.get('[data-buy-watch-summary="ai"]').textContent;
  assert.match(summary, /12 min ago/);
  assert.match(summary, /6 calls and 14\.4k tokens today/);
  assert.match(summary, /Holding 1 AI position/);
  assert.equal(active.nodes.get('[data-buy-watch-candidates="ai"]').children.length, 2);

  const waiting = createAiWatchDocument();
  dashboard.renderAiTraderWatch(waiting, status, { items: [] });
  assert.equal(waiting.nodes.get('[data-buy-watch-status="ai"]').textContent, "WAITING");
  const thinking = createAiWatchDocument();
  dashboard.renderAiTraderWatch(thinking, { ...status, thinking: true }, { items: [] });
  assert.equal(thinking.nodes.get('[data-buy-watch-status="ai"]').textContent, "THINKING");
});

test("the AI row shows how close the followed markets are to a buy, like the other strategies", () => {
  const documentRef = createAiWatchDocument();
  dashboard.renderAiTraderWatch(documentRef, {
    enabled: true, provider: "claude-cli", model: "m", maxCallsPerDay: 12, thinking: false,
    today: { calls: 1, inputTokens: 10000, outputTokens: 500 },
    lastRun: { startedAt: new Date().toISOString(), status: "COMPLETED", marketView: "Quiet.", errorCode: null },
    recentRuns: [{ startedAt: new Date().toISOString(), status: "COMPLETED", actions: [
      { type: "WATCH", symbol: "HYPE-EUR", status: "WATCHING", detail: "a pullback to the 4h EMA", progressPct: 60 },
      { type: "WATCH", symbol: "LTC-EUR", status: "WATCHING", detail: "volume confirmation", progressPct: 25 }
    ] }]
  }, { items: [] });
  assert.equal(documentRef.nodes.get('[data-buy-watch-row="ai"]').dataset.progress, "60");
  assert.match(documentRef.nodes.get('[data-buy-watch-summary="ai"]').textContent, /Closest to a buy: 60%/);
  const list = documentRef.nodes.get('[data-buy-watch-candidates="ai"]');
  assert.equal(list.children.length, 2);
  assert.match(list.children[0].children[1].textContent, /60% to a buy · waiting for: a pullback to the 4h EMA/);
});

test("the AI panel shows the real subscription usage reported by the CLI", () => {
  const documentRef = createAiWatchDocument();
  dashboard.renderAiTraderPanel(documentRef, {
    enabled: true, provider: "claude-cli", model: "m", maxCallsPerDay: 12, scanIntervalMinutes: 60, reviewIntervalMinutes: 45,
    planStopPercent: 90,
    planUsage: {
      fiveHour: { percent: 93, resetsAt: new Date(Date.now() + 2 * 3600_000).toISOString(), stale: false },
      sevenDay: { percent: 60, resetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), stale: false }
    }
  }, []);
  assert.equal(documentRef.nodes.get('[data-ai-kpi="plan5"]').textContent, "93%");
  assert.equal(documentRef.nodes.get('[data-ai-kpi="plan7"]').textContent, "60%");
  assert.equal(documentRef.nodes.get('[data-ai-meter="plan5"]').dataset.level, "high");
  assert.match(documentRef.nodes.get('[data-ai-kpi-note="plan5"]').textContent, /resets in ~2 h/);
  assert.match(documentRef.nodes.get("[data-ai-panel-summary]").textContent, /Paused: your subscription is at least 90% used/);
  const none = createAiWatchDocument();
  dashboard.renderAiTraderPanel(none, { enabled: true, provider: "claude-cli", model: "m" }, []);
  assert.equal(none.nodes.get('[data-ai-kpi="plan5"]').textContent, "—");
  assert.match(none.nodes.get('[data-ai-kpi-note="plan5"]').textContent, /measured at the next request/);
});

test("a switched-off AI Trader is INACTIVE and says it uses no tokens", () => {
  const documentRef = createAiWatchDocument();
  dashboard.applyStrategySwitches(documentRef, [{ key: "ai-trader", name: "AI Trader", enabled: false }]);
  assert.equal(documentRef.nodes.get('[data-buy-watch-status="ai"]').textContent, "INACTIVE");
  assert.match(documentRef.nodes.get('[data-buy-watch-summary="ai"]').textContent, /no model calls and uses no tokens/);
  const telemetry = dashboard.buildBrainTelemetry({ strategySwitches: [{ key: "ai-trader", enabled: false }] }, documentRef);
  assert.deepEqual(telemetry.strategies.ai, { progress: 0, pill: "INACTIVE", inactive: true });
});

test("the AI panel lists each open AI position with plan facts and the AI's verdict, attention rows first", () => {
  const documentRef = createAiWatchDocument();
  const section = documentRef.querySelector("[data-ai-positions]");
  const list = documentRef.querySelector("[data-ai-position-list]");
  const nowMs = Date.parse("2026-12-18T18:00:00Z");
  const status = {
    enabled: true,
    positionVerdicts: [
      { symbol: "ALGO-EUR", verdict: "HOLD", reason: "Flat and fading.", pnlPct: -2.49, reviewedAt: new Date(nowMs - 10 * 60000).toISOString() },
      { symbol: "UNI-EUR", verdict: "HOLD", reason: "Stop raised.", pnlPct: 4, reviewedAt: new Date(nowMs - 10 * 60000).toISOString() }
    ],
    positionPlans: [
      { symbol: "ALGO-EUR", stopPrice: 0.97, targetPrice: 1.07, holdHours: 24, expiresAt: new Date(nowMs + 14 * 3600000).toISOString(), exitRequested: false },
      { symbol: "UNI-EUR", stopPrice: 3.8, targetPrice: 4.4, holdHours: 36, expiresAt: new Date(nowMs + 30 * 3600000).toISOString(), exitRequested: false },
      { symbol: "TAO-EUR", stopPrice: 90, targetPrice: 110, holdHours: 24, expiresAt: new Date(nowMs + 30 * 60000).toISOString(), exitRequested: false }
    ]
  };
  const positions = { items: [
    { symbol: "UNI-EUR", opened_by_strategy_version: "4.0.0-ai-trader", amount: "10", entry_price: "3.7", current_market_price: "4" },
    { symbol: "ALGO-EUR", opened_by_strategy_version: "4.0.0-ai-trader", amount: "100", entry_price: "1", current_market_price: "0.98" },
    { symbol: "TAO-EUR", opened_by_strategy_version: "4.0.0-ai-trader", amount: "1", entry_price: "100", current_market_price: "101" },
    { symbol: "BTC-EUR", opened_by_strategy_version: "3.6.0-squeeze-breakout", amount: "1", entry_price: "1", current_market_price: "1" }
  ] };
  dashboard.renderAiTraderPositions(documentRef, status, positions, nowMs);
  assert.equal(section.hidden, false);
  assert.equal(list.children.length, 3, "only AI Trader positions are listed");
  const names = list.children.map((row) => row.children[0].children[0].textContent);
  // ALGO is 1.0% above its stop and TAO has 30 minutes left: both need attention and come before UNI.
  assert.deepEqual(names.slice(2), ["UNI-EUR"]);
  assert.deepEqual(list.children.map((row) => row.dataset.attention), ["true", "true", "false"]);
  const algo = list.children[names.indexOf("ALGO-EUR")];
  assert.equal(algo.dataset.verdict, "hold");
  assert.match(algo.children[0].children[1].textContent, /^-2\.00% /);
  assert.match(algo.children[1].textContent, /^Current price \D*0[.,]98 · bought at \D*1[.,]00\n/);
  assert.match(algo.children[1].textContent, /Sells by itself if the price falls to \D*0[.,]97 \(1\.0% lower\)\. That is below the purchase price, so a loss is still possible\./);
  assert.match(algo.children[1].textContent, /Sells by itself at \D*1[.,]07 \(9\.2% higher\)\./);
  assert.match(algo.children[1].textContent, /Closes at the latest in 14 h\./);
  assert.equal(algo.children[2].open, true, "the AI note is open on a row that needs attention");
  assert.match(algo.children[2].children[0].textContent, /What the AI thinks · 10 min ago/);
  assert.equal(algo.children[2].children[1].textContent, "The AI would keep this position. Flat and fading.");
  const uni = list.children[2];
  assert.match(uni.children[1].textContent, /That is above the purchase price plus selling costs, so a profit is secured\./);

  // Between the purchase price and the selling costs (about +0.35%) the result is about zero, not a profit.
  const nearEntry = { ...status, positionPlans: [{ symbol: "UNI-EUR", stopPrice: 3.705, targetPrice: 4.4, holdHours: 36, expiresAt: new Date(nowMs + 30 * 3600000).toISOString(), exitRequested: false }] };
  dashboard.renderAiTraderPositions(documentRef, nearEntry, { items: [positions.items[0]] }, nowMs);
  assert.match(list.children[0].children[1].textContent, /only just above the purchase price, so after selling costs the result will be about zero\./);
  dashboard.renderAiTraderPositions(documentRef, status, positions, nowMs);
  assert.equal(uni.children[2].open, false);
  const tao = list.children[names.indexOf("TAO-EUR")];
  assert.equal(tao.dataset.verdict, "none");
  assert.match(tao.children[0].children[2].textContent, /NO REVIEW YET/);
  assert.match(tao.children[1].textContent, /Closes at the latest in 30 min\./);

  // A shadow EXIT is only an opinion: labelled as not executed.
  const exitStatus = { ...status, positionVerdicts: [{ symbol: "UNI-EUR", verdict: "EXIT", reason: "Done.", reviewedAt: new Date(nowMs).toISOString() }] };
  dashboard.renderAiTraderPositions(documentRef, exitStatus, positions, nowMs);
  assert.equal(list.children[0].children[0].children[0].textContent, "UNI-EUR", "an EXIT verdict comes first");
  assert.equal(list.children[0].children[0].children[2].textContent, "AI WOULD SELL · NOT EXECUTED");
  assert.equal(list.children[0].dataset.verdict, "exit");

  // A real EXIT proposal that the engine is executing is labelled SELLING and goes before a shadow EXIT.
  const sellingStatus = {
    ...exitStatus,
    positionPlans: status.positionPlans.map((plan) => plan.symbol === "TAO-EUR" ? { ...plan, exitRequested: true } : plan)
  };
  dashboard.renderAiTraderPositions(documentRef, sellingStatus, positions, nowMs);
  assert.equal(list.children[0].children[0].children[0].textContent, "TAO-EUR");
  assert.equal(list.children[0].children[0].children[2].textContent, "SELLING");
  assert.equal(list.children[0].dataset.verdict, "selling");
  assert.equal(list.children[1].children[0].children[2].textContent, "AI WOULD SELL · NOT EXECUTED");

  dashboard.renderAiTraderPositions(documentRef, status, { items: [] }, nowMs);
  assert.equal(section.hidden, true);
  assert.equal(list.children.length, 0);
  dashboard.renderAiTraderPositions(documentRef, { unavailable: true }, positions, nowMs);
  assert.equal(section.hidden, true);
  dashboard.renderAiTraderPositions(documentRef, { enabled: false }, positions, nowMs);
  assert.equal(section.hidden, true);
});

test("the AI panel shows requests and tokens against their limits, timing and 7-day history, without cost", () => {
  const documentRef = createAiWatchDocument();
  const base = {
    enabled: true, provider: "claude-cli", model: "claude-sonnet-5-5", maxCallsPerDay: 12, maxTokensPerDay: 1500000,
    scanIntervalMinutes: 60, reviewIntervalMinutes: 45,
    today: { calls: 11, inputTokens: 200000, outputTokens: 10000, costUsd: 0.8 },
    lastRun: { startedAt: new Date(Date.now() - 5 * 60000).toISOString(), status: "COMPLETED", latencyMs: 12000, marketView: "Quiet." },
    nextDueAt: new Date(Date.now() + 40 * 60000).toISOString(),
    daily: [{ day: "2026-12-16", calls: 11, tokens: 210000, costUsd: 0.8 }]
  };
  dashboard.renderAiTraderPanel(documentRef, base, []);
  const text = (selector) => documentRef.nodes.get(selector).textContent;
  assert.equal(text("[data-ai-panel-status]"), "WAITING");
  assert.equal(text('[data-ai-kpi="calls"]'), "11 / 12");
  assert.equal(text('[data-ai-kpi="tokens"]'), "210.0k / 1500.0k");
  assert.equal(documentRef.nodes.get('[data-ai-meter="calls"]').dataset.level, "high");
  assert.equal(documentRef.nodes.get('[data-ai-meter="tokens"]').dataset.level, "ok");
  assert.equal(documentRef.nodes.has('[data-ai-kpi="cost"]'), false);
  assert.doesNotMatch(documentRef.nodes.get("[data-ai-daily]").children[0].textContent, /\$/);
  assert.match(text('[data-ai-kpi="last"]'), /5 min ago/);
  assert.match(text('[data-ai-kpi="next"]'), /~\d+ min/);
  assert.equal(documentRef.nodes.has("[data-ai-panel-view]"), false, "the raw market view is no longer shown");
  assert.equal(documentRef.nodes.has("[data-ai-panel-analysis]"), false, "the raw analysis is no longer shown");
  assert.equal(documentRef.nodes.get("[data-ai-daily]").children.length, 1);

  dashboard.renderAiTraderPanel(documentRef, base, [{ key: "ai-trader", enabled: false }]);
  assert.equal(text("[data-ai-panel-status]"), "INACTIVE");
  assert.match(text("[data-ai-panel-summary]"), /no requests and uses no tokens/);
  assert.equal(text('[data-ai-kpi="next"]'), "—");
  dashboard.renderAiTraderPanel(documentRef, { enabled: false, reason: "x" }, []);
  assert.equal(text("[data-ai-panel-status]"), "OFF");
  dashboard.renderAiTraderPanel(documentRef, { unavailable: true }, []);
  assert.equal(text("[data-ai-panel-status]"), "NO DATA");
});

test("the market badges show the situation and whether the push is paused", () => {
  const badge = (documentRef, name) => documentRef.nodes.get(`[data-market-badge="${name}"]`);
  const gate = (extra) => ({ enabled: true, aiTrader: true, limit: 55, markets: 120, evaluatedAt: "2026-12-19T12:00:00.000Z", reason: null, paused: false, ...extra });
  const render = (status, switches = []) => {
    const documentRef = createAiWatchDocument();
    dashboard.renderMarketBadges(documentRef, status, switches);
    return documentRef;
  };
  const strong = render({ enabled: true, pushGate: gate({ downPercent: 14, situation: "STRONG" }) });
  assert.deepEqual([badge(strong, "situation").dataset.state, badge(strong, "situation").textContent], ["idle", "24H: 14% DOWN"]);
  assert.deepEqual([badge(strong, "push").dataset.state, badge(strong, "push").textContent], ["active", "PUSH ON"]);
  const mixed = render({ enabled: true, pushGate: gate({ downPercent: 47, situation: "MIXED" }) });
  assert.equal(badge(mixed, "situation").dataset.state, "idle");
  const weak = render({ enabled: true, pushGate: gate({ downPercent: 62, situation: "WEAK", paused: true, reason: "62% of 120 liquid markets are down over 24h (limit 55%)" }) });
  assert.deepEqual([badge(weak, "situation").dataset.state, badge(weak, "situation").textContent], ["idle", "24H: 62% DOWN"]);
  assert.deepEqual([badge(weak, "push").dataset.state, badge(weak, "push").textContent], ["paused", "PUSH PAUSED"]);
  assert.match(badge(weak, "push").title, /62% of 120 liquid markets/);
  assert.match(badge(weak, "push").title, /clock has not started/);
  const counting = render({ enabled: true, pushGate: gate({ downPercent: 30, situation: "STRONG", paused: true, resumeAt: "2026-12-31T21:48:00.000Z" }) });
  assert.match(badge(counting, "push").textContent, /^PUSH PAUSED · ~\d{2}:\d{2}$/);
  assert.match(badge(counting, "push").title, /clock is running/);
  const off = render({ enabled: true, pushGate: gate({ downPercent: 62, situation: "WEAK", enabled: false }) });
  assert.equal(badge(off, "push").textContent, "GATE OFF");
  const phaseOff = render({ enabled: true, marketPhase: { phase: "LATE", fresh: true, pushOff: true },
    pushGate: gate({ downPercent: 30, situation: "STRONG", paused: true, resumeAt: "2026-12-31T21:48:00.000Z" }) });
  assert.match(badge(phaseOff, "push").textContent, /^PUSH OFF · klok ~\d{2}:\d{2}$/);
  assert.match(badge(phaseOff, "push").title, /phase OK/);
  const phaseOnly = render({ enabled: true, marketPhase: { phase: "LATE", fresh: true, pushOff: true }, pushGate: gate({ downPercent: 30, situation: "STRONG" }) });
  assert.equal(badge(phaseOnly, "push").textContent, "PUSH OFF");
  const unknown = render({ enabled: true });
  assert.deepEqual([badge(unknown, "situation").textContent, badge(unknown, "push").textContent], ["—", "PUSH —"]);
  const blocked = render({ enabled: true, pushGate: gate({ downPercent: 20, situation: "STRONG" }),
    weakBlock: { blocked: true, reason: "78% of 130 liquid markets are down over 4h (limit 70%) and the 6h median is -1.2%" } });
  assert.deepEqual([badge(blocked, "push").dataset.state, badge(blocked, "push").textContent], ["error", "BUYS BLOCKED"]);
  assert.match(badge(blocked, "push").title, /78% of 130 liquid markets/);
  const notBlocked = render({ enabled: true, pushGate: gate({ downPercent: 20, situation: "STRONG" }), weakBlock: { blocked: false, reason: null } });
  assert.equal(badge(notBlocked, "push").textContent, "PUSH ON");
  const switchedOff = render({ enabled: true, pushGate: gate({ downPercent: 5, situation: "STRONG" }) }, [{ key: "ai-trader", enabled: false }]);
  assert.equal(badge(switchedOff, "push").textContent, "AI OFF");
  const unavailable = render({ unavailable: true });
  assert.equal(badge(unavailable, "push").textContent, "AI OFF");
  assert.doesNotThrow(() => dashboard.renderMarketBadges({ querySelector: () => null }, {}, []));
});

test("the emergency banner shows while trading is stopped or paused", () => {
  const { renderEmergencyBanner } = require("../js/dashboard.js");
  const title = { textContent: "" };
  const banner = { hidden: true, dataset: {}, querySelector: () => title };
  const documentRef = { querySelector: () => banner };
  renderEmergencyBanner(documentRef, "NORMAL");
  assert.equal(banner.hidden, true);
  renderEmergencyBanner(documentRef, "EMERGENCY_STOP");
  assert.equal(banner.hidden, false);
  assert.equal(title.textContent, "TRADING STOPPED");
  renderEmergencyBanner(documentRef, "PAUSED");
  assert.equal(banner.dataset.state, "paused");
  renderEmergencyBanner(documentRef, null);
  assert.equal(banner.hidden, true);
});

test("emergency buttons: only the fitting ones show, and Sell all is tinted by the total result", () => {
  const { renderEmergencyControls } = require("../js/dashboard.js");
  const make = (nets) => {
    const stop = { hidden: false, dataset: {} };
    const sellAll = { hidden: false, dataset: {}, textContent: "" };
    const note = { hidden: true };
    const sells = nets.map((net) => ({ dataset: { netIfSold: String(net) } }));
    const documentRef = {
      querySelector: (selector) => selector.includes('"stop"') ? stop : selector.includes('"sell-all"') ? sellAll : note,
      querySelectorAll: () => sells
    };
    return { documentRef, stop, sellAll, note };
  };
  let ui = make([5, -2]);
  renderEmergencyControls(ui.documentRef, "NORMAL");
  assert.deepEqual([ui.stop.hidden, ui.sellAll.hidden, ui.note.hidden], [false, false, true]);
  assert.equal(ui.sellAll.dataset.tone, "positive");
  assert.match(ui.sellAll.textContent, /^Sell all · \+/);
  ui = make([-5, 1]);
  renderEmergencyControls(ui.documentRef, "NORMAL");
  assert.equal(ui.sellAll.dataset.tone, "negative");
  assert.match(ui.sellAll.textContent, /^Sell all · −/);
  renderEmergencyControls(ui.documentRef, "EMERGENCY_STOP");
  assert.deepEqual([ui.stop.hidden, ui.sellAll.hidden, ui.note.hidden], [true, true, false]);
  renderEmergencyControls(make([]).documentRef, "NORMAL");
});

test("the hidden attribute always wins over button styles, so a hidden button is never shown", () => {
  const styles = fs.readFileSync(path.join(rootDirectory, "css", "styles.css"), "utf8");
  assert.match(styles, /\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
});

test("the market phase card and the header badge show OK, LATE and RISK-OFF, and what each strategy may do", () => {
  const phaseDoc = (aiStatus) => {
    const documentRef = createAiWatchDocument();
    dashboard.renderMarketPhase(documentRef, aiStatus);
    return documentRef;
  };
  const node = (documentRef, selector) => documentRef.nodes.get(selector);
  const at = new Date(Date.now() - 5 * 60000).toISOString();
  const earlier = new Date(Date.now() - 95 * 60000).toISOString();
  const info = (phase, extra = {}) => ({ enabled: true, marketPhase: { phase, fresh: true, evaluatedAt: at, reason: "Late-stage rally, 4h breadth weakening.", numbers: { down24: 41, down4h: 63.4, median6h: -1.26 }, changes: [{ phase, at, reason: "Late-stage rally, 4h breadth weakening." }, { phase: "OK", at: earlier, reason: "healthy" }], pushOff: false, restrictedStrategies: [], ...extra } });

  const ok = phaseDoc(info("OK"));
  assert.deepEqual([node(ok, "[data-market-phase-badge]").dataset.state, node(ok, "[data-market-phase-badge]").textContent], ["active", "OK"]);
  assert.deepEqual([node(ok, '[data-market-badge="phase"]').dataset.state, node(ok, '[data-market-badge="phase"]').textContent], ["active", "PHASE OK"]);
  assert.equal(node(ok, "[data-market-phase-card]").dataset.state, "active");

  // Phase OK but the weak-market gate still paused (resumes after 3 h below the limit): the card says OFF like the header badge.
  const gated = phaseDoc({ ...info("OK"), pushGate: { enabled: true, paused: true } });
  assert.equal(node(gated, "[data-market-phase-effects]").children[0].children[1].textContent, "OFF");
  const gateOff = phaseDoc({ ...info("OK"), pushGate: { enabled: false, paused: true } });
  assert.equal(node(gateOff, "[data-market-phase-effects]").children[0].children[1].textContent, "ON", "a switched-off gate pauses nothing");

  // Trend Pullback blocked by the Bitcoin 6-day-average rule (not the phase): the card says BLOCKED like the buy-watch row and the brain.
  const btcBlockedDoc = createAiWatchDocument();
  dashboard.renderMarketPhase(btcBlockedDoc, info("OK"), { trendPullback: { status: "BLOCKED" } });
  assert.deepEqual(node(btcBlockedDoc, "[data-market-phase-effects]").children[1].children.map((c) => c.textContent), ["Trend Pullback", "BLOCKED"]);
  const btcWaitingDoc = createAiWatchDocument();
  dashboard.renderMarketPhase(btcWaitingDoc, info("OK"), { trendPullback: { status: "WAITING" } });
  assert.equal(node(btcWaitingDoc, "[data-market-phase-effects]").children[1].children[1].textContent, "OPEN");
  const phaseWins = createAiWatchDocument();
  dashboard.renderMarketPhase(phaseWins, info("RISK_OFF", { restrictedStrategies: ["3.5.1-trend-pullback"] }), { trendPullback: { status: "BLOCKED" } });
  assert.equal(node(phaseWins, "[data-market-phase-effects]").children[1].children[1].textContent, "PAUSED", "the phase pause wins over the Bitcoin block");

  const late = phaseDoc(info("LATE", { pushOff: true }));
  assert.deepEqual([node(late, "[data-market-phase-badge]").dataset.state, node(late, '[data-market-badge="phase"]').textContent], ["paused", "PHASE LATE"]);
  assert.match(node(late, "[data-market-phase-reason]").textContent, /^Moe: 41% van de liquide markten daalt over 24 uur, 63% over de laatste 4 uur, de middelste munt staat −1\.3% over 6 uur\.$/);
  assert.match(node(late, "[data-market-phase-reason]").title, /Late-stage rally/, "the English original stays as tooltip");
  assert.match(node(late, "[data-market-phase-meaning]").textContent, /^LATE:/);
  const noNl = phaseDoc(info("RISK_OFF", { numbers: null }));
  assert.match(node(noNl, "[data-market-phase-reason]").textContent, /Brede zwakte/, "without a Dutch text the Dutch phase hint is shown");
  const lateRows = node(late, "[data-market-phase-effects]").children.map((item) => [item.children[0].textContent, item.children[1].textContent]);
  assert.deepEqual(lateRows, [["AI Trader push", "OFF"], ["Trend Pullback", "OPEN"], ["Squeeze Breakout", "OPEN"], ["Deep Dip", "OPEN"], ["Crash Rebound", "OPEN"]]);
  // The headline log row (measurement only): waiting, then feeds and hits with the latest headlines as tooltip, and absent when switched off.
  const newsRows = (newsLog) => node(phaseDoc({ ...info("LATE", { pushOff: true }), newsLog }), "[data-market-phase-effects]").children.map((item) => [item.children[0].textContent, item.children[1].textContent, item.children[1].dataset.state, item.title]);
  assert.deepEqual(newsRows({ waiting: true }).at(-1).slice(0, 3), ["News log", "WAITING", "idle"]);
  const live = newsRows({ feedsOk: 3, feedsTotal: 3, matched: 2, headlines: [{ symbol: "SOL-EUR", title: "Solana upgrade live", source: "coindesk", ageMin: 25 }] }).at(-1);
  assert.deepEqual(live.slice(0, 3), ["News log", "3/3 feeds · 2 hits", "active"]);
  assert.match(live[3], /SOL \(coindesk, 25 min\): Solana upgrade live/);
  assert.equal(newsRows({ feedsOk: 0, feedsTotal: 3, matched: 0, headlines: [] }).at(-1)[2], "error");
  assert.equal(newsRows(null).length, 5, "no row when the log is switched off");
  const newsDoc = phaseDoc({ ...info("LATE", { pushOff: true }), newsLog: { feedsOk: 3, feedsTotal: 3, matched: 1, headlines: [{ symbol: "SOL-EUR", title: "Solana upgrade live", source: "coindesk", ageMin: 25 }] } });
  const list = node(newsDoc, "[data-market-news-list]");
  assert.equal(list.hidden, false);
  assert.equal(list.children.length, 1);
  const [top, title] = list.children[0].children;
  assert.equal(title.textContent, "Solana upgrade live");
  assert.deepEqual(top.children.map((c) => c.textContent), ["SOL", "CoinDesk · 25 min geleden"]);
  const grouped = phaseDoc({ ...info("LATE", { pushOff: true }), newsLog: { feedsOk: 3, feedsTotal: 3, matched: 3, headlines: [
    { symbol: "ETH-EUR", title: "ETFs closing", source: "decrypt", ageMin: 243 }, { symbol: "SOL-EUR", title: "ETFs closing", source: "decrypt", ageMin: 243 }, { symbol: "TAO-EUR", title: "Hack", source: "cointelegraph", ageMin: 0 }] } });
  const cards = node(grouped, "[data-market-news-list]").children;
  assert.equal(cards.length, 2, "one card per headline");
  assert.deepEqual(cards[0].children[0].children.map((c) => c.textContent), ["ETH", "SOL", "Decrypt · 4 u 3 min geleden"]);
  assert.equal(cards[1].children[0].children[1].textContent, "Cointelegraph · zojuist");
  assert.equal(node(phaseDoc({ ...info("LATE", { pushOff: true }), newsLog: null }), "[data-market-news-list]").hidden, true);
  // The experiment box: plain sentences, no verdict with too few trades, BETTER/WORSE only from the Pi.
  const grp = (closed, avgPct, extra = {}) => ({ trades: closed, closed, open: 0, wins: Math.round(closed / 2), avgPct, sumEur: 0, ...extra });
  const exp = (over) => ({ minPerGroup: 10, shown: grp(4, 1.5), hidden: grp(5, -0.5), used: grp(2, 3), notUsed: grp(7, 0),
    shownVersusHidden: { verdict: "TOO_FEW", differencePct: 2, needed: 10 }, usedVersusNot: { verdict: "TOO_FEW", differencePct: 3, needed: 10 }, recent: [], ...over });
  const boxText = (experiment, show = "alternate") => {
    const box = node(phaseDoc({ ...info("LATE", { pushOff: true }), newsLog: { feedsOk: 3, feedsTotal: 3, matched: 0, headlines: [], show, experiment } }), "[data-market-news-experiment]");
    const flat = (n) => [n.textContent ?? "", ...(n.children ?? []).map(flat)].join(" ");
    return { hidden: box.hidden, text: box.children.map(flat).join(" | ") };
  };
  const early = boxText(exp({}));
  assert.equal(early.hidden, false);
  assert.match(early.text, /Helpt nieuws de AI Trader\?/);
  assert.match(early.text, /Een willekeurige helft/);
  assert.match(early.text, /Nog te weinig afgeronde trades \(minimaal 10 per kant\)/);
  assert.match(early.text, /\+1,5%/);
  assert.match(early.text, /Nog geen trade waarbij de AI nieuws als reden noemde/);
  const better = boxText(exp({ shownVersusHidden: { verdict: "BETTER", differencePct: 2.5, needed: 10 }, recent: [{ symbol: "SOL-EUR", pct: 1.2, open: false, thesis: "Mainnet launch" }, { symbol: "ADA-EUR", pct: null, open: true, thesis: "" }] }), "always");
  assert.match(better.text, /Met nieuws ging het beter: 2,5 procentpunt/);
  assert.match(better.text, /Elke AI-review krijgt het nieuws te zien/);
  assert.match(better.text, /SOL .*\+1,2%.*Mainnet launch/);
  assert.match(better.text, /ADA .*nog open/);
  assert.match(boxText(exp({ usedVersusNot: { verdict: "WORSE", differencePct: -1.4, needed: 10 } })).text, /Met nieuws ging het slechter: 1,4 procentpunt/);
  assert.equal(boxText(null).hidden, true, "no experiment data, no box");

  const risk = phaseDoc(info("RISK_OFF", { pushOff: true, restrictedStrategies: ["3.5.1-trend-pullback", "3.6.0-squeeze-breakout"] }));
  assert.deepEqual([node(risk, "[data-market-phase-badge]").dataset.state, node(risk, "[data-market-phase-badge]").textContent], ["error", "RISK-OFF"]);
  assert.equal(node(risk, '[data-market-badge="phase"]').textContent, "PHASE RISK-OFF");
  const riskRows = node(risk, "[data-market-phase-effects]").children.map((item) => [item.children[0].textContent, item.children[1].textContent, item.children[1].dataset.state]);
  assert.deepEqual(riskRows.slice(0, 3), [["AI Trader push", "OFF", "paused"], ["Trend Pullback", "PAUSED", "error"], ["Squeeze Breakout", "PAUSED", "error"]]);
  assert.deepEqual(riskRows.slice(3).map((row) => row[1]), ["OPEN", "OPEN"], "Deep Dip and Crash Rebound are never restricted");

  const old = phaseDoc({ enabled: true, marketPhase: { phase: "RISK_OFF", fresh: false, evaluatedAt: earlier, reason: "x", changes: [], pushOff: true, restrictedStrategies: ["3.5.1-trend-pullback"] } });
  assert.deepEqual([node(old, "[data-market-phase-badge]").dataset.state, node(old, "[data-market-phase-badge]").textContent], ["idle", "RISK-OFF · OLD"]);
  assert.equal(node(old, "[data-market-phase-effects]").children[1].children[1].textContent, "OPEN", "an old phase restricts nothing");
  assert.match(node(old, '[data-market-badge="phase"]').title, /restricts nothing/);

  for (const status of [null, { enabled: true }, { enabled: true, marketPhase: { phase: null } }, { enabled: true, marketPhase: { phase: "PANIC", fresh: true } }]) {
    const unknown = phaseDoc(status);
    assert.deepEqual([node(unknown, "[data-market-phase-badge]").dataset.state, node(unknown, '[data-market-badge="phase"]').textContent], ["unknown", "PHASE —"]);
  }
  const poisoned = phaseDoc(info("LATE", { reason: "<img src=x onerror=alert(1)>" }));
  assert.equal(node(poisoned, "[data-market-phase-reason]").title, "<img src=x onerror=alert(1)>", "text only, never markup");
});

test("the push badge says the push is off because of the market phase, and a phase-blocked buy is explained in the buy-watch", () => {
  const documentRef = createAiWatchDocument();
  const gate = { enabled: true, limit: 55, markets: 120, evaluatedAt: "2026-12-21T12:00:00.000Z", reason: null, paused: false, downPercent: 14, situation: "STRONG" };
  dashboard.renderMarketBadges(documentRef, { enabled: true, pushGate: gate, marketPhase: { phase: "LATE", fresh: true, pushOff: true } }, []);
  const push = documentRef.nodes.get('[data-market-badge="push"]');
  assert.deepEqual([push.dataset.state, push.textContent], ["paused", "PUSH OFF"]);
  assert.match(push.title, /Market phase LATE/);
  const watch = createAiWatchDocument();
  dashboard.renderTrendPullbackWatch(watch, { status: "CLOSE", candidates: [], blockedBuys: [{ symbol: "AAA-EUR", reasonCode: "MARKET_PHASE_RISK_OFF" }], regime: null });
  assert.match(watch.nodes.get('[data-buy-watch-summary="pullback"]').textContent, /AAA-EUR \(paused: market phase RISK-OFF\)/);
});

test("in RISK-OFF the Trend Pullback and Squeeze Breakout rows say they are paused (the brain reads the PAUSED pill)", () => {
  const documentRef = createAiWatchDocument();
  const q = (selector) => documentRef.nodes.get(selector);
  dashboard.renderTrendPullbackWatch(documentRef, { status: "WAITING", candidates: [], regime: { on: true, available: true, btcClose: 90, btcAverage: 80 }, risingCount: 2 });
  dashboard.renderSqueezeBreakoutWatch(documentRef, { status: "WAITING", btc: { available: true, rangePct: 4 }, candidates: [] });
  dashboard.renderDeepDipWatch(documentRef, { status: "WAITING", candidates: [] });
  const dipBefore = q('[data-buy-watch-status="dip"]').textContent;
  const live = { enabled: true, marketPhase: { phase: "RISK_OFF", fresh: true, restrictedStrategies: ["3.5.1-trend-pullback", "3.6.0-squeeze-breakout"] } };
  dashboard.applyMarketPhasePause(documentRef, live);
  for (const key of ["pullback", "squeeze"]) {
    assert.equal(q(`[data-buy-watch-status="${key}"]`).textContent, "PAUSED");
    assert.equal(q(`[data-buy-watch-status="${key}"]`).dataset.state, "paused");
    assert.match(q(`[data-buy-watch-summary="${key}"]`).textContent, /^Paused: the AI calls the market RISK-OFF \(broad weakness\)/);
    assert.equal(q(`[data-buy-watch-fill="${key}"]`).style.width, "0%");
  }
  assert.equal(q('[data-buy-watch-status="dip"]').textContent, dipBefore, "Deep Dip is untouched");
  const calm = createAiWatchDocument();
  dashboard.renderTrendPullbackWatch(calm, { status: "WAITING", candidates: [], regime: { on: true, available: true, btcClose: 90, btcAverage: 80 }, risingCount: 2 });
  const before = calm.nodes.get('[data-buy-watch-status="pullback"]').textContent;
  dashboard.applyMarketPhasePause(calm, { enabled: true, marketPhase: { phase: "LATE", fresh: true, restrictedStrategies: [] } });
  dashboard.applyMarketPhasePause(calm, { enabled: true, marketPhase: { phase: "RISK_OFF", fresh: false, restrictedStrategies: ["3.5.1-trend-pullback"] } });
  dashboard.applyMarketPhasePause(calm, null);
  assert.equal(calm.nodes.get('[data-buy-watch-status="pullback"]').textContent, before, "LATE, an old phase or no data change nothing");
});
