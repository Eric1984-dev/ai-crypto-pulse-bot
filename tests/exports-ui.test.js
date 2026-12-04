const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
require("./helpers/runtime-api.js");
const exportsPage = require("../js/exports.js");

const rootDirectory = path.resolve(__dirname, "..");

function createControl(value = "") {
  return {
    value,
    textContent: "",
    hidden: false,
    disabled: false,
    dataset: {},
    listeners: {},
    addEventListener(name, callback) {
      this.listeners[name] = callback;
    },
    removeEventListener(name) {
      delete this.listeners[name];
    },
    async trigger(name) {
      return this.listeners[name]?.({ preventDefault() {} });
    }
  };
}

function createMemoryDirectory() {
  const files = new Map();
  const directories = new Map();
  const directoryHandle = {
    async getDirectoryHandle(name, options = {}) {
      if (!directories.has(name)) {
        if (!options.create) {
          const error = new Error("Directory does not exist.");
          error.name = "NotFoundError";
          throw error;
        }
        directories.set(name, createDirectory());
      }
      return directories.get(name);
    }
  };
  function createDirectory() {
    return {
      async getFileHandle(name) {
        return {
          async createWritable() {
            files.set(name, "");
            return {
              async write(chunk) {
                files.set(name, files.get(name) + chunk);
              },
              async close() {}
            };
          }
        };
      }
    };
  }
  return { directoryHandle, files, directories };
}

function jsonResponse(data, status = 200, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get(name) {
        return headers[name] || null;
      }
    },
    async json() {
      return { data };
    }
  };
}

function createExportsDocument() {
  const analysisExportControls = {
    "[data-analysis-export-start]": createControl(),
    "[data-analysis-export-cancel]": createControl(),
    "[data-analysis-export-progress]": createControl(),
    "[data-analysis-export-status]": createControl()
  };
  return {
    analysisExportControls,
    querySelector(selector) {
      if (selector === "[data-exports-page]") {
        return {};
      }
      return analysisExportControls[selector] || null;
    },
  };
}

function createExportManifest(asOf, {
  expectedSourceCounts = {},
  expectedCandleAnchorCounts = {}
} = {}) {
  const sources = [
    "trades",
    "positions",
    "decisions",
    "paperExecutionAttempts",
    "portfolioSnapshots",
    "shadowExitScenarios",
    "shadowExitEvents",
    "analyticsRuns",
    "candleWindows"
  ];
  return {
    formatVersion: "cryptopulse-analysis-export-v4",
    asOf,
    sources,
    candleSelectionMode: "trades-and-linked-decisions",
    expectedSourceCounts: Object.fromEntries(
      sources.filter((source) => source !== "candleWindows")
        .map((source) => [source, expectedSourceCounts[source] || 0])
    ),
    expectedCandleAnchorCounts: {
      tradeAnchors: 0,
      decisionAnchors: 0,
      uniqueAnchors: 0,
      ...expectedCandleAnchorCounts
    },
    limits: { maxFileBytes: 1024 }
  };
}

test("Exports page shows the Raspberry Pi model as its first resource metric", async () => {
  const panel = createControl();
  const state = createControl();
  const updated = createControl();
  const modelCard = createControl();
  const modelValue = createControl();
  const elements = new Map([
    ["[data-exports-page]", createControl()],
    ["[data-pi-health]", panel],
    ["[data-pi-health-state]", state],
    ["[data-pi-health-updated]", updated],
    ['[data-pi-metric="model"]', modelCard],
    ['[data-pi-health-value="model"]', modelValue]
  ]);
  const documentRef = {
    hidden: false,
    querySelector(selector) {
      return elements.get(selector) || null;
    },
    addEventListener() {},
    removeEventListener() {}
  };
  const windowRef = {
    addEventListener() {},
    removeEventListener() {},
    setInterval() {
      return 1;
    },
    clearInterval() {}
  };
  const stop = exportsPage.startExports({
    windowRef,
    documentRef,
    fetchImpl: async () => jsonResponse({
      system: { model: "Raspberry Pi 5 Model B Rev 1.0" }
    })
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(modelValue.textContent, "Raspberry Pi 5 Model B Rev 1.0");
  assert.equal(modelCard.dataset.state, "normal");
  stop();

  const html = fs.readFileSync(path.join(rootDirectory, "exports.html"), "utf8");
  assert.ok(html.indexOf('data-pi-metric="model"') < html.indexOf('data-pi-metric="temperature"'));
});

test("full-history export paginates sequentially, retries rate limits, and splits bounded JSONL files", async () => {
  const { directoryHandle, files, directories } = createMemoryDirectory();
  const asOf = "2026-11-12T20:00:00.000Z";
  const requests = [];
  let activeRequests = 0;
  let maximumActiveRequests = 0;
  let rateLimitSent = false;
  const anchors = [
    { symbol: "BTC-EUR", anchorAt: "2026-11-12T10:00:00.000Z", tradeAnchorCount: 1, decisionAnchorCount: 0 },
    { symbol: "BTC-EUR", anchorAt: "2026-11-12T11:00:00.000Z", tradeAnchorCount: 0, decisionAnchorCount: 1 },
    { symbol: "BTC-EUR", anchorAt: "2026-11-12T12:00:00.000Z", tradeAnchorCount: 1, decisionAnchorCount: 1 }
  ];
  const fetchImpl = async (url) => {
    activeRequests += 1;
    maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
    requests.push(url);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      const params = new URL(url, "https://cryptopulse.local").searchParams;
      if (params.get("view") === "analysis-export-manifest") {
        return jsonResponse(createExportManifest(asOf, {
          expectedSourceCounts: { trades: 2, decisions: 251, paperExecutionAttempts: 1 },
          expectedCandleAnchorCounts: {
            tradeAnchors: 2,
            decisionAnchors: 2,
            uniqueAnchors: 3
          }
        }));
      }
      const source = params.get("source");
      const cursor = params.get("cursor");
      if (source === "trades" && !cursor && !rateLimitSent) {
        rateLimitSent = true;
        return {
          status: 429,
          ok: false,
          headers: { get: () => "0" }
        };
      }
      if (source === "trades") {
        return jsonResponse({
          source,
          asOf,
          items: [{ id: cursor ? "2" : "1", detail: "x".repeat(700) }],
          hasMore: !cursor,
          nextCursor: cursor ? null : "page-2"
        });
      }
      if (source === "decisions") {
        const pageNumber = cursor ? 2 : 1;
        const items = pageNumber === 1
          ? Array.from({ length: 250 }, (_, index) => ({ id: `decision-${index + 1}` }))
          : [{ id: "decision-251" }];
        return jsonResponse({
          source,
          asOf,
          items,
          hasMore: pageNumber === 1,
          nextCursor: pageNumber === 1 ? "decisions-page-2" : null
        });
      }
      if (source === "candleWindows") {
        const pageAnchors = cursor ? anchors.slice(2) : anchors.slice(0, 2);
        return jsonResponse({
          source,
          asOf,
          anchors: pageAnchors,
          candleWindows: [{
            symbol: "BTC-EUR",
            interval: "1m",
            timestamp: "2026-11-12T10:00:00.000Z",
            anchorTimes: pageAnchors.map(({ anchorAt }) => anchorAt),
            open: 1,
            high: 2,
            low: 0.5,
            close: 1.5,
            volume: 5
          }],
          hasMore: !cursor,
          nextCursor: cursor ? null : "candle-page-2"
        });
      }
      if (source === "paperExecutionAttempts") {
        return jsonResponse({
          source,
          asOf,
          items: [{
            id: "00000000-0000-4000-8000-000000000001",
            evaluation_run_id: "00000000-0000-4000-8000-000000000002",
            portfolio_id: "00000000-0000-4000-8000-000000000003",
            decision_id: "00000000-0000-4000-8000-000000000004",
            symbol: "BTC-EUR",
            action: "BUY",
            confidence: 90,
            decision_at: asOf,
            evaluated_at: asOf,
            outcome: "EXECUTED",
            reason_code: "TRADE_EXECUTED",
            trade_id: "00000000-0000-4000-8000-000000000005"
          }],
          hasMore: false,
          nextCursor: null
        });
      }
      return jsonResponse({
        source,
        asOf,
        items: [],
        hasMore: false,
        nextCursor: null
      });
    } finally {
      activeRequests -= 1;
    }
  };

  const result = await exportsPage.exportFullHistory({
    fetchImpl,
    directoryHandle
  });
  assert.equal(result.manifest.exportStatus, "complete");
  assert.equal(result.manifest.sourceCounts.trades.records, 2);
  assert.equal(result.manifest.sourceCounts.decisions.records, 251);
  assert.equal(result.manifest.sourceCounts.candleWindows.records, 7);
  assert.equal(result.manifest.sourceCounts.candleWindows.anchors, 3);
  assert.equal(result.manifest.sourceCounts.candleWindows.uniqueCandles, 1);
  assert.equal(result.manifest.sourceCounts.candleWindows.windowLinks, 3);
  assert.equal(maximumActiveRequests, 1);
  assert.match([...directories.keys()][0], /^cryptopulse-analysis-\d{14}$/);
  assert.ok(requests.some((url) => url.includes("view=analysis-export-page")));
  const runFiles = files;
  const manifest = JSON.parse(runFiles.get("manifest.json"));
  assert.equal(manifest.exportStatus, "complete");
  assert.equal(manifest.formatVersion, "cryptopulse-analysis-export-v4");
  assert.equal(manifest.candleDataFormat.candleRowsAreUnique, true);
  const tradeFiles = [...runFiles.entries()].filter(([name]) => name.startsWith("trades-"));
  assert.equal(tradeFiles.length, 2);
  assert.ok(tradeFiles.every(([, contents]) => new TextEncoder().encode(contents).byteLength <= 1024));
  assert.equal(result.manifest.sourceCounts.paperExecutionAttempts.records, 1);
  const decisionFiles = [...runFiles.entries()].filter(([name]) => name.startsWith("decisions-"));
  const decisionRows = decisionFiles.flatMap(([, contents]) =>
    contents.trim().split("\n").map((line) => JSON.parse(line)));
  assert.equal(decisionRows.length, 251);
  assert.equal(new Set(decisionRows.map(({ id }) => id)).size, 251);
  const executionFile = [...runFiles.entries()].find(([name]) =>
    name.startsWith("paperExecutionAttempts-"))[1];
  assert.equal(JSON.parse(executionFile).reason_code, "TRADE_EXECUTED");
  const anchorFile = runFiles.get("candle-anchors-0001.jsonl");
  const candleFile = runFiles.get("candle-windows-0001.jsonl");
  const linkFile = runFiles.get("candle-window-links-0001.jsonl");
  assert.equal(anchorFile.trim().split("\n").length, 3);
  assert.equal(candleFile.trim().split("\n").length, 1);
  assert.equal(linkFile.trim().split("\n").length, 3);
  assert.deepEqual(
    JSON.parse(candleFile.trim()),
    {
      symbol: "BTC-EUR",
      interval: "1m",
      timestamp: "2026-11-12T10:00:00.000Z",
      open: 1,
      high: 2,
      low: 0.5,
      close: 1.5,
      volume: 5
    }
  );
  assert.deepEqual(
    linkFile.trim().split("\n").map((line) => JSON.parse(line).anchorAt),
    anchors.map(({ anchorAt }) => anchorAt)
  );
  assert.equal(result.manifest.sourceCounts.candleWindows.tradeAnchors, 2);
  assert.equal(result.manifest.sourceCounts.candleWindows.decisionAnchors, 2);
  assert.equal(result.manifest.sourceCounts.candleWindows.anchors, 3);
});

test("full-history export leaves a cancelled status in the manifest", async () => {
  const { directoryHandle, files } = createMemoryDirectory();
  const controller = new AbortController();
  const asOf = "2026-11-12T20:00:00.000Z";
  let started;
  const requestStarted = new Promise((resolve) => {
    started = resolve;
  });
  const fetchImpl = async (url, options) => {
    const params = new URL(url, "https://cryptopulse.local").searchParams;
    if (params.get("view") === "analysis-export-manifest") {
      return jsonResponse(createExportManifest(asOf));
    }
    started();
    return new Promise((resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    });
  };
  const exportPromise = exportsPage.exportFullHistory({
    fetchImpl,
    directoryHandle,
    signal: controller.signal
  });
  await requestStarted;
  controller.abort();
  await assert.rejects(exportPromise, { name: "AbortError" });
  assert.equal(JSON.parse(files.get("manifest.json")).exportStatus, "cancelled");
});

test("full-history export records a safe API failure code and request ID", async () => {
  const { directoryHandle, files } = createMemoryDirectory();
  const asOf = "2026-11-12T20:00:00.000Z";
  const fetchImpl = async (url) => {
    const params = new URL(url, "https://cryptopulse.local").searchParams;
    if (params.get("view") === "analysis-export-manifest") {
      return jsonResponse(createExportManifest(asOf, {
        expectedSourceCounts: { trades: 1 }
      }));
    }
    return {
      status: 503,
      ok: false,
      headers: { get: () => null },
      async json() {
        return {
          error: {
            code: "ANALYSIS_EXPORT_UNAVAILABLE",
            message: "A historical analysis export page is temporarily unavailable.",
            requestId: "request-123"
          }
        };
      }
    };
  };

  await assert.rejects(
    exportsPage.exportFullHistory({ fetchImpl, directoryHandle }),
    { code: "ANALYSIS_EXPORT_UNAVAILABLE" }
  );
  const manifest = JSON.parse(files.get("manifest.json"));
  assert.equal(manifest.exportStatus, "failed");
  assert.deepEqual(manifest.failure, {
    code: "ANALYSIS_EXPORT_UNAVAILABLE",
    message: "A historical analysis export page is temporarily unavailable.",
    requestId: "request-123"
  });
});

test("full-history export fails closed on a repeated multi-page cursor", async () => {
  const { directoryHandle, files } = createMemoryDirectory();
  const asOf = "2026-11-12T20:00:00.000Z";
  let tradePage = 0;
  const fetchImpl = async (url) => {
    const params = new URL(url, "https://cryptopulse.local").searchParams;
    if (params.get("view") === "analysis-export-manifest") {
      return jsonResponse(createExportManifest(asOf, {
        expectedSourceCounts: { trades: 3 }
      }));
    }
    if (params.get("source") === "trades") {
      tradePage += 1;
      const nextCursor = ["cursor-a", "cursor-b", "cursor-a"][tradePage - 1];
      return jsonResponse({
        source: "trades",
        asOf,
        items: [{ id: `trade-${tradePage}` }],
        hasMore: true,
        nextCursor
      });
    }
    return jsonResponse({
      source: params.get("source"),
      asOf,
      ...(params.get("source") === "candleWindows"
        ? { anchors: [], candleWindows: [] }
        : { items: [] }),
      hasMore: false,
      nextCursor: null
    });
  };

  await assert.rejects(
    exportsPage.exportFullHistory({ fetchImpl, directoryHandle }),
    { code: "EXPORT_CURSOR_CYCLE" }
  );
  const manifest = JSON.parse(files.get("manifest.json"));
  assert.equal(tradePage, 3);
  assert.equal(manifest.exportStatus, "failed");
  assert.equal(manifest.failure.code, "EXPORT_CURSOR_CYCLE");
  assert.equal(manifest.completedSources.includes("trades"), false);
});

test("Exports page wires folder selection and displays completed export status", async () => {
  const documentRef = createExportsDocument();
  const { directoryHandle } = createMemoryDirectory();
  const asOf = "2026-11-12T20:00:00.000Z";
  let pickerCalls = 0;
  const windowRef = {
    fetch: async (url) => {
      const params = new URL(url, "https://cryptopulse.local").searchParams;
      if (params.get("view") === "analysis-export-manifest") {
        return jsonResponse(createExportManifest(asOf));
      }
      return jsonResponse({
        source: params.get("source"),
        asOf,
        ...(params.get("source") === "candleWindows" ? {} : { items: [] }),
        ...(params.get("source") === "candleWindows"
          ? { anchors: [], candleWindows: [] }
          : {}),
        hasMore: false,
        nextCursor: null
      });
    },
    showDirectoryPicker: async () => {
      pickerCalls += 1;
      return directoryHandle;
    },
    addEventListener() {},
    removeEventListener() {}
  };
  const cleanup = exportsPage.startExports({ windowRef, documentRef });
  await documentRef.analysisExportControls["[data-analysis-export-start]"].trigger("click");
  assert.equal(pickerCalls, 1);
  assert.equal(
    documentRef.analysisExportControls["[data-analysis-export-status]"].dataset.state,
    "success"
  );
  assert.match(
    documentRef.analysisExportControls["[data-analysis-export-progress]"].textContent,
    /9 sources exported/i
  );
  cleanup();
});

test("Exports page shows only the primary complete-history export", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "exports.html"), "utf8");
  const script = fs.readFileSync(path.join(rootDirectory, "js", "exports.js"), "utf8");

  assert.match(html, /<html lang="en"/);
  assert.match(html, /data-auth-page="protected"/);
  assert.doesNotMatch(html, /href="\/exports\.html">Exports<\/a>/);
  assert.match(html, /Complete Historical Export/);
  assert.match(html, /data-analysis-export-start/);
  assert.match(html, /data-analysis-export-cancel/);
  assert.doesNotMatch(html, /data-export-card|Download CSV|Data Exports|Recommendation History/);
  assert.doesNotMatch(script, /data-export-card|buildExportUrl|requestExportCount/);
  assert.match(script, /\/api\/v1\/dashboard-data/);
  assert.match(script, /Retry-After/);
  assert.match(script, /showDirectoryPicker/);
});
