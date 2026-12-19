const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
require("./helpers/runtime-api.js");
const analytics = require("../js/analytics.js");

function createNode() {
  return {
    textContent: "",
    hidden: false,
    dataset: {},
    children: [],
    append(...children) {
      this.children.push(...children);
      this.textContent += children.map((child) => (
        typeof child === "string" ? child : child && child.textContent || ""
      )).join("");
    },
    addEventListener(name, callback) {
      this.listeners ||= {};
      this.listeners[name] = callback;
    },
    removeEventListener(name) {
      delete this.listeners?.[name];
    },
    async trigger(name) {
      return this.listeners?.[name]?.({ preventDefault() {} });
    },
    replaceChildren(...children) {
      this.children = children;
      this.textContent = children.map((child) => (
        typeof child === "string" ? child : child && child.textContent || ""
      )).join("");
    },
    getContext() {
      return null;
    }
  };
}

function createDocument() {
  const nodes = new Map();
  return {
    nodes,
    querySelector(selector) {
      if (!nodes.has(selector)) {
        nodes.set(selector, createNode());
      }
      return nodes.get(selector);
    },
    createElement() {
      return createNode();
    }
  };
}

function buildAnalyticsData() {
  return {
    generatedAt: "2026-03-20T12:00:00.000Z",
    period: "30d",
    tradePerformance: {
      winRate: 75,
      lossRate: 25,
      averageWin: 30,
      averageLoss: -10,
      profitFactor: 3,
      realizedPnl: 50,
      unrealizedPnl: -5,
      totalPnl: 45,
      bestTrade: { symbol: "BTC-EUR", realizedPnl: 40 },
      worstTrade: { symbol: "ETH-EUR", realizedPnl: -10 },
      largestWinner: { symbol: "BTC-EUR", realizedPnl: 40 },
      largestLoser: { symbol: "ETH-EUR", realizedPnl: -10 },
      averageHoldTimeSeconds: 3660,
      openPositions: 1,
      closedPositions: 4,
      closedTrades: 4,
      bestSymbols: [{
        symbol: "BTC-EUR",
        closedTrades: 2,
        winRate: 100,
        realizedPnl: 60
      }],
      worstSymbols: [{
        symbol: "ETH-EUR",
        closedTrades: 2,
        winRate: 50,
        realizedPnl: -10
      }]
    },
    aiPerformance: {
      decisionCount: 6,
      below70Count: 1,
      confidenceBuckets: [{
        label: "70–75",
        decisionCount: 2,
        scoredCount: 1,
        winRate: 100,
        averagePnl: 12,
        netPnl: 12
      }],
      bestConfidenceRange: { label: "70–75", winRate: 100 },
      worstConfidenceRange: { label: "80–85", winRate: 0 },
      actions: {
        BUY: { decisionCount: 2, scoredCount: 1, unscoredCount: 1, winRate: 100, netPnl: 12 },
        SELL: { decisionCount: 1, scoredCount: 1, unscoredCount: 0, winRate: 0, netPnl: -2 },
        HOLD: { decisionCount: 2, scoredCount: 1, unscoredCount: 1, winRate: 100, netPnl: 5 },
        WAIT: { decisionCount: 1, scoredCount: 0, unscoredCount: 1, winRate: null, netPnl: 0 }
      },
      strategies: [{
        label: "Momentum · 1.0",
        decisionCount: 3,
        scoredCount: 2,
        winRate: 50,
        netPnl: 10
      }]
    },
    strategyFunnel: [{
      strategyVersion: "3.1.0-xsmom-daily",
      buyDecisions: 8,
      buyAttempts: 6,
      executedEntries: 3,
      positionLimitBlocks: 2,
      marketOccupancyBlocks: 1,
      otherSkippedEntries: 1,
      duplicateAttempts: 0,
      openPositions: 2,
      closedPositions: 4
    }],
    strategyVersionPerformance: {
      versions: [{
        strategyName: "Inventory Scalper",
        strategyVersion: "3.2.0-inventory-scalper",
        tradeCount: 1,
        winRate: 100,
        profitFactor: null,
        expectancy: 2,
        realizedPnl: 2,
        maxDrawdown: 0
      }]
    },
    portfolio: {
      growthPercent: 4.5,
      equityCurve: [{ period: "2026-03-20", portfolioValue: 1045, growthPercent: 4.5 }],
      drawdownHistory: [{ period: "2026-03-20", drawdownPercent: 2 }],
      dailyPerformance: [{ period: "2026-03-20", pnl: 10, portfolioValue: 1045 }],
      weeklyPerformance: [],
      monthlyPerformance: []
    },
    dataQuality: {}
  };
}

test("analytics API request uses the existing authenticated dashboard-data view", async () => {
  let request;
  const data = buildAnalyticsData();
  const result = await analytics.requestAnalytics(async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, async json() { return { data }; } };
  });

  assert.equal(request.url, "/api/v1/dashboard-data?view=analytics&period=30d");
  assert.equal(request.options.credentials, "include");
  assert.equal(request.options.cache, "no-store");
  assert.equal(result, data);
});

test("analytics retries a rate-limited request once using Retry-After", async () => {
  let requests = 0;
  const data = buildAnalyticsData();
  const result = await analytics.requestAnalytics(async () => {
    requests += 1;
    if (requests === 1) {
      return {
        ok: false,
        status: 429,
        headers: { get: () => "0" }
      };
    }
    return { ok: true, status: 200, async json() { return { data }; } };
  });

  assert.equal(requests, 2);
  assert.equal(result, data);
});

test("analytics load errors show HTTP status and request reference", async () => {
  const documentRef = createDocument();
  let requests = 0;
  const windowRef = {
    fetch: async () => {
      requests += 1;
      return {
        ok: false,
        status: 503,
        headers: { get: () => "analytics-request-123" }
      };
    },
    addEventListener() {},
    removeEventListener() {},
    location: { assign() {} }
  };
  const cleanup = analytics.startAnalytics({
    windowRef,
    documentRef,
    requestOptions: { retryDelayMs: 0 }
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(requests, 2, "a 503 is retried once before the error is shown");

  const error = documentRef.querySelector("[data-analytics-error]");
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /HTTP 503/);
  assert.match(error.textContent, /analytics-request-123/);
  cleanup();
});

test("analytics page renders EUR metrics, outcome tables, portfolio periods, and empty states", () => {
  const documentRef = createDocument();
  analytics.renderAnalytics(buildAnalyticsData(), documentRef, null);

  assert.equal(documentRef.querySelector('[data-analytics-value="winRate"]').textContent, "75%");
  assert.equal(documentRef.querySelector('[data-analytics-value="averageLoss"]').textContent, "-€10.00");
  assert.equal(documentRef.querySelector('[data-analytics-value="averageLoss"]').dataset.valueTone, "negative");
  assert.equal(documentRef.querySelector('[data-analytics-value="unrealizedPnl"]').dataset.valueTone, "negative");
  assert.equal(documentRef.querySelector('[data-analytics-value="averageHoldTime"]').textContent, "1h 1m");
  assert.equal(documentRef.querySelector("[data-analytics-confidence]").children.length, 1);
  assert.equal(documentRef.querySelector("[data-analytics-actions]").children.length, 3);
  assert.equal(
    documentRef.querySelector("[data-analytics-actions]").children[0].children[0].children[0].className,
    "trade-action-buy"
  );
  assert.equal(
    documentRef.querySelector("[data-analytics-actions]").children[1].children[0].children[0].className,
    "trade-action-sell"
  );
  assert.equal(documentRef.querySelector("[data-analytics-actions]").children[1].children[5].dataset.valueTone, "negative");
  assert.equal(documentRef.querySelector("[data-analytics-strategies]").children.length, 1);
  const strategyVersions = documentRef.querySelector("[data-analytics-strategy-versions]");
  assert.equal(strategyVersions.children.length, 1);
  assert.match(strategyVersions.children[0].children[0].textContent, /3\.2\.0-inventory-scalper/);
  const funnel = documentRef.querySelector("[data-analytics-strategy-funnel]");
  assert.equal(funnel.children.length, 1);
  assert.equal(funnel.children[0].children.length, 10);
  assert.equal(funnel.children[0].children[1].textContent, "8");
  assert.equal(funnel.children[0].children[3].textContent, "3");
  assert.equal(funnel.children[0].children[4].textContent, "2");
  assert.equal(funnel.children[0].children[5].textContent, "1");
  assert.equal(
    documentRef.querySelector("[data-analytics-symbols]").children[0].children[0].children[0].className,
    "market-symbol"
  );
  assert.equal(
    documentRef.querySelector('[data-analytics-value="bestTrade"]').children[1].className,
    "market-symbol"
  );
  assert.equal(documentRef.querySelector('[data-analytics-period="daily"]').children.length, 1);
  assert.equal(documentRef.querySelector('[data-analytics-period-empty="weekly"]').hidden, false);
  assert.equal(documentRef.querySelector('[data-analytics-chart-empty="equity"]').hidden, false);
  assert.match(documentRef.querySelector("[data-analytics-updated]").textContent, /Last 30 days/);
});

test("analytics page remains usable with an older runtime response without the funnel", async () => {
  const documentRef = createDocument();
  const data = buildAnalyticsData();
  delete data.strategyFunnel;
  const result = await analytics.requestAnalytics(async () => ({
    ok: true,
    status: 200,
    async json() { return { data }; }
  }));
  analytics.renderAnalytics(result, documentRef, null);

  assert.equal(documentRef.querySelector('[data-analytics-value="winRate"]').textContent, "75%");
  assert.equal(documentRef.querySelector("[data-analytics-strategy-funnel]").children.length, 0);
  assert.equal(documentRef.querySelector("[data-analytics-strategy-funnel-empty]").hidden, false);
  assert.match(
    documentRef.querySelector("[data-analytics-strategy-funnel-empty]").textContent,
    /not available from this runtime yet/
  );
});

test("analytics range changes request only the selected supported period", async () => {
  const documentRef = createDocument();
  const range = documentRef.querySelector("[data-analytics-range]");
  range.value = "30d";
  const requests = [];
  const windowRef = {
    fetch: async (url) => {
      requests.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return { data: buildAnalyticsData() };
        }
      };
    },
    addEventListener() {},
    removeEventListener() {},
    location: { assign() {} }
  };
  const cleanup = analytics.startAnalytics({ windowRef, documentRef });
  await new Promise((resolve) => setImmediate(resolve));
  range.value = "90d";
  await range.trigger("change");
  await new Promise((resolve) => setImmediate(resolve));
  cleanup();

  assert.deepEqual(requests, [
    "/api/v1/dashboard-data?view=analytics&period=30d",
    "/api/v1/dashboard-data?view=analytics&period=90d"
  ]);
});

test("analytics tables have accessible captions and scoped column headers", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "analytics.html"), "utf8");
  const tables = [...html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/g)];

  assert.equal(tables.length, 10);
  for (const [table] of tables) {
    assert.match(table, /<caption class="visually-hidden"[^>]*>[^<]+<\/caption>/);
    const headers = [...table.matchAll(/<th\b[^>]*>/g)];
    assert.ok(headers.length > 0);
    assert.ok(headers.every(([header]) => /\bscope="col"/.test(header)));
  }
});

test("analytics requests time out and retry once instead of loading forever", async () => {
  let calls = 0;
  const response = await analytics.fetchAnalyticsResponse(async () => {
    calls += 1;
    if (calls === 1) {
      return new Promise(() => {});
    }
    return { ok: true, status: 200 };
  }, "/api", {}, { timeoutMs: 10, retryDelayMs: 0 });
  assert.equal(calls, 2);
  assert.equal(response.status, 200);
});

test("analytics shows recent cached data immediately and keeps it when a refresh fails", async () => {
  const documentRef = createDocument();
  const store = new Map();
  const sessionStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value)
  };
  let fail = false;
  const windowRef = {
    sessionStorage,
    fetch: async () => fail
      ? { ok: false, status: 500, headers: { get: () => null } }
      : { ok: true, status: 200, async json() { return { data: buildAnalyticsData() }; } },
    addEventListener() {},
    removeEventListener() {},
    location: { assign() {} }
  };
  const firstCleanup = analytics.startAnalytics({ windowRef, documentRef });
  await new Promise((resolve) => setTimeout(resolve, 10));
  firstCleanup();
  assert.equal(store.size, 1);

  const secondDocument = createDocument();
  fail = true;
  const cleanup = analytics.startAnalytics({ windowRef, documentRef: secondDocument });
  assert.equal(secondDocument.querySelector('[data-analytics-value="winRate"]').textContent, "75%");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(secondDocument.querySelector("[data-analytics-error]").hidden, true);
  assert.match(secondDocument.querySelector("[data-analytics-updated]").textContent, /saved data/);
  cleanup();
});
