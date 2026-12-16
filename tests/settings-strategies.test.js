const assert = require("node:assert/strict");
const test = require("node:test");
const settings = require("../js/settings-strategies.js");

function createDocument() {
  const status = { textContent: "", dataset: {} };
  const list = {
    children: [],
    replaceChildren() { this.children = []; },
    append(...rows) { this.children.push(...rows); }
  };
  const create = () => {
    const element = {
      children: [], dataset: {}, className: "", textContent: "", disabled: false, listeners: {},
      append(...items) { this.children.push(...items); },
      addEventListener(name, handler) { this.listeners[name] = handler; }
    };
    return element;
  };
  return {
    list, status,
    querySelector: (selector) => selector === "[data-strategy-switch-list]" ? list
      : selector === "[data-strategy-switch-status]" ? status : null,
    createElement: create
  };
}

const view = (deepDipEnabled) => [
  { key: "crash-rebound", name: "Crash Rebound", interval: "1h", enabled: true, changedAt: null },
  { key: "deep-dip", name: "Deep Dip", interval: "15m", enabled: deepDipEnabled, changedAt: "2026-12-16T10:00:00Z" }
];

test("settings lists the strategies, asks before switching off and sends a CSRF-protected PUT", async () => {
  const documentRef = createDocument();
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const body = options.method === "PUT" ? view(false) : view(true);
    return { ok: true, json: async () => ({ data: { strategies: body } }) };
  };
  const confirmations = [];
  await settings.start({
    documentRef,
    fetchImpl,
    auth: { getSession: async () => ({ csrfToken: "t".repeat(43) }) },
    runtimeApi: { url: (path) => `/api/dashboard-data?path=${encodeURIComponent(path)}` },
    confirmImpl: (message) => { confirmations.push(message); return true; }
  });
  assert.equal(documentRef.list.children.length, 2);
  const deepDipRow = documentRef.list.children[1];
  assert.equal(deepDipRow.children[1].textContent, "ACTIVE");
  const button = deepDipRow.children[3];
  assert.equal(button.textContent, "Switch off");

  await button.listeners.click();
  assert.equal(confirmations.length, 1);
  const put = calls.find(({ options }) => options.method === "PUT");
  assert.equal(put.options.headers["x-csrf-token"], "t".repeat(43));
  assert.deepEqual(JSON.parse(put.options.body), { strategy: "deep-dip", enabled: false });
  assert.equal(documentRef.list.children[1].children[1].textContent, "INACTIVE");
  assert.match(documentRef.status.textContent, /Deep Dip is now inactive/);
});

test("declining the confirmation sends nothing", async () => {
  const documentRef = createDocument();
  const calls = [];
  await settings.start({
    documentRef,
    fetchImpl: async (url, options) => {
      calls.push(options.method);
      return { ok: true, json: async () => ({ data: { strategies: view(true) } }) };
    },
    auth: { getSession: async () => ({ csrfToken: "t".repeat(43) }) },
    runtimeApi: { url: (path) => path },
    confirmImpl: () => false
  });
  await documentRef.list.children[0].children[3].listeners.click();
  assert.deepEqual(calls, ["GET"]);
});

test("a failed save keeps the previous state and reports the error", async () => {
  const documentRef = createDocument();
  await settings.start({
    documentRef,
    fetchImpl: async (url, options) => options.method === "PUT"
      ? { ok: false, json: async () => ({ error: { message: "Saving failed." } }) }
      : { ok: true, json: async () => ({ data: { strategies: view(true) } }) },
    auth: { getSession: async () => ({ csrfToken: "t".repeat(43) }) },
    runtimeApi: { url: (path) => path },
    confirmImpl: () => true
  });
  await documentRef.list.children[1].children[3].listeners.click();
  assert.equal(documentRef.status.textContent, "Saving failed.");
  assert.equal(documentRef.list.children[1].children[1].textContent, "ACTIVE");
});
