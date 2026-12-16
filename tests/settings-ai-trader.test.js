const assert = require("node:assert/strict");
const test = require("node:test");
const settings = require("../js/settings-ai-trader.js");

function createDocument() {
  const nodes = new Map();
  const make = () => ({ value: "", min: "", max: "", textContent: "", dataset: {}, listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; } });
  return {
    nodes,
    querySelector(selector) {
      if (!nodes.has(selector)) {
        nodes.set(selector, make());
      }
      return nodes.get(selector);
    }
  };
}

const status = {
  enabled: true, provider: "claude-cli", model: "claude-sonnet-5-5", maxCallsPerDay: 12,
  scanIntervalMinutes: 60, reviewIntervalMinutes: 45, maxTokensPerDay: 1500000,
  today: { calls: 3, inputTokens: 60000, outputTokens: 2000 },
  settings: { bounds: { maxCallsPerDay: { min: 1, max: 100 }, scanIntervalMinutes: { min: 15, max: 360 }, reviewIntervalMinutes: { min: 15, max: 240 } } }
};

test("the form shows the saved limits, their bounds and today's usage", () => {
  const documentRef = createDocument();
  settings.render(documentRef, status);
  assert.equal(documentRef.nodes.get("[data-ai-setting-calls]").value, "12");
  assert.equal(documentRef.nodes.get("[data-ai-setting-calls]").max, "100");
  assert.match(documentRef.nodes.get("[data-ai-settings-usage]").textContent, /3 of 12 calls, 62\.0k of 1500\.0k tokens/);
  settings.render(documentRef, { enabled: false, reason: "AI_TRADER_ENABLED is not true" });
  assert.match(documentRef.nodes.get("[data-ai-settings-usage]").textContent, /not configured/);
});

test("saving sends the three whole numbers with the CSRF token and shows the result", async () => {
  const documentRef = createDocument();
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    return { ok: true, json: async () => ({ data: { aiTrader: { ...status, maxCallsPerDay: init.method === "PUT" ? 8 : 12 } } }) };
  };
  await settings.start({
    documentRef, fetchImpl, runtimeApi: { url: (path) => `https://api.example.com${path}` },
    auth: { getSession: async () => ({ csrfToken: "token" }) }
  });
  documentRef.nodes.get("[data-ai-setting-calls]").value = "8";
  await documentRef.nodes.get("[data-ai-settings-form]").listeners.submit({ preventDefault() {} });
  const put = requests.find(({ init }) => init.method === "PUT");
  assert.equal(put.url, "https://api.example.com/api/v1/ai-trader-settings");
  assert.equal(put.init.headers["x-csrf-token"], "token");
  assert.deepEqual(JSON.parse(put.init.body), { maxCallsPerDay: 8, scanIntervalMinutes: 60, reviewIntervalMinutes: 45 });
  assert.equal(documentRef.nodes.get("[data-ai-settings-status]").dataset.state, "ok");
  assert.throws(() => {
    documentRef.nodes.get("[data-ai-setting-scan]").value = "x";
    settings.readForm(documentRef);
  }, /whole numbers/);
});
