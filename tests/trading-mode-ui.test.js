"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const tradingMode = require("../js/trading-mode.js");
const settings = require("../js/settings-trading-mode.js");

const root = path.resolve(__dirname, "..");
const PROTECTED = ["admin", "analytics", "dashboard", "history", "portfolio", "recommendations", "scanner", "settings"];

function makeDocument() {
  const badge = { textContent: "PAPER MODE", dataset: {} };
  const rewrite = { textContent: "No paper trades recorded.", dataset: { }, };
  const swap = { textContent: "No real orders.", dataset: { textLive: "LIVE: real orders on Bitvavo." } };
  const body = { dataset: {}, children: [], prepend(el) { this.children.unshift(el); } };
  let banner = null;
  return {
    body, badge, rewrite, swap, title: "Dashboard · CryptoPulse",
    get banner() { return banner; },
    getElementById: (id) => (banner && banner.id === id ? banner : null),
    createElement: () => ({ id: "", className: "", textContent: "", setAttribute() {}, remove() { banner = null; body.children.shift(); } , _make: true }),
    querySelectorAll(selector) {
      if (selector === ".paper-mode-badge") return [badge];
      if (selector === "[data-live-rewrite]") return [rewrite];
      if (selector === "[data-text-live]") return [swap];
      return [];
    },
    _setBanner(el) { banner = el; }
  };
}

function apply(doc, mode, status) {
  // The fake keeps the banner reference through prepend.
  const prepend = doc.body.prepend.bind(doc.body);
  doc.body.prepend = (el) => { prepend(el); doc._setBanner(el); };
  return tradingMode.applyMode(doc, mode, status);
}

test("LIVE shows the red banner, the LIVE badge, a LIVE title and real-money wording", () => {
  const doc = makeDocument();
  doc.rewrite.dataset.liveRewrite = "";
  apply(doc, "LIVE", { liveInactive: false });
  assert.equal(doc.body.dataset.tradingMode, "live");
  assert.equal(doc.badge.textContent, "LIVE · REAL MONEY");
  assert.match(doc.banner.textContent, /LIVE TRADING · REAL MONEY/);
  assert.match(doc.title, /^LIVE · /);
  assert.equal(doc.rewrite.textContent, "No live trades recorded.");
  assert.equal(doc.swap.textContent, "LIVE: real orders on Bitvavo.");
  // Back to paper restores everything.
  tradingMode.applyMode(doc, "PAPER", null);
  assert.equal(doc.badge.textContent, "PAPER MODE");
  assert.equal(doc.body.dataset.tradingMode, "paper");
  assert.equal(doc.title, "Dashboard · CryptoPulse");
  assert.equal(doc.rewrite.textContent, "No paper trades recorded.");
  assert.equal(doc.swap.textContent, "No real orders.");
});

test("an unreadable mode is never shown as PAPER", () => {
  const doc = makeDocument();
  apply(doc, undefined, null);
  assert.equal(doc.badge.textContent, "MODE UNKNOWN");
  assert.equal(doc.body.dataset.tradingMode, "unknown");
  assert.match(doc.banner.className, /is-unknown/);
  assert.equal(tradingMode.isPaper(), false);
  assert.equal(tradingMode.isLive(), false);
});

test("a selected LIVE mode that the Pi cannot trade is flagged as not active", () => {
  const doc = makeDocument();
  apply(doc, "LIVE", { liveInactive: true });
  assert.match(doc.banner.textContent, /not active on the Raspberry Pi/);
});

test("start() keeps a cached LIVE visible when the API fails and caches the fetched mode", async () => {
  const doc = makeDocument();
  const store = new Map([["cryptopulse.tradingMode", "LIVE"]]);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const failing = tradingMode.start({
    documentRef: doc, storage, runtimeApi: { url: (p) => p },
    fetchImpl: async () => { throw new Error("offline"); }
  });
  await failing;
  assert.equal(tradingMode.mode(), "LIVE");
  const ok = tradingMode.start({
    documentRef: doc, storage, runtimeApi: { url: (p) => p },
    fetchImpl: async () => ({ ok: true, json: async () => ({ data: { tradingMode: { mode: "PAPER" } } }) })
  });
  await ok;
  assert.equal(tradingMode.mode(), "PAPER");
  assert.equal(store.get("cryptopulse.tradingMode"), "PAPER");
});

test("every protected page loads the trading-mode script and has the mode badge", () => {
  for (const page of PROTECTED) {
    const html = fs.readFileSync(path.join(root, `${page}.html`), "utf8");
    assert.match(html, /<script src="\/js\/trading-mode\.js" defer><\/script>/, page);
    assert.match(html, /class="paper-mode-badge"/, page);
  }
});

test("all paper/simulated wording is either mode-aware or neutral after the live rewrite", () => {
  for (const file of fs.readdirSync(root).filter((name) => name.endsWith(".html"))) {
    const html = fs.readFileSync(path.join(root, file), "utf8");
    for (const match of html.matchAll(/<(\w+)[^>]*data-live-rewrite[^>]*>([^<]*)<\/\1>/g)) {
      assert.doesNotMatch(tradingMode.rewriteForLive(match[2]), /paper|simulat/i, `${file}: ${match[2].slice(0, 60)}`);
    }
    // Visible text that says paper/simulated must be tagged; meta tags, ids, classes and data names are not text.
    const visible = html
      .replace(/<head>[\s\S]*?<\/head>/, "")
      .replace(/<section[^>]*data-trading-mode-card[\s\S]*?<\/section>/, "")
      .replace(/<[^>]*data-live-rewrite[^>]*>[^<]*<\/\w+>/g, "")
      .replace(/<[^>]*data-text-live[^>]*>[^<]*<\/\w+>/g, "")
      .replace(/<[^>]+>/g, (tag) => (/data-live-rewrite|data-text-live/.test(tag) ? tag : ""));
    // The index page is public (mode unknown) and the settings card explains both modes.
    const allowed = /PAPER MODE|real orders|paper or live|paper \(simulated\)|paper-trade executions|settings-trading-mode|trading-mode-|PAPER \(simulated\)|Switch back to PAPER|paper means|<strong>paper<\/strong>|Back to paper|Paper trading \(simulated\)|Live trading \(real money\)/i;
    for (const line of visible.split("\n")) {
      if (/paper|simulat/i.test(line) && !allowed.test(line)) {
        assert.fail(`${file}: untagged paper wording: ${line.trim().slice(0, 120)}`);
      }
    }
  }
});

test("the settings card shows why LIVE cannot start and enables the button only when everything is confirmed", async () => {
  const elements = {};
  const make = (name, extra = {}) => (elements[name] = { textContent: "", dataset: {}, hidden: false, disabled: false, value: "", checked: false, listeners: {}, children: [],
    replaceChildren() { this.children = []; }, append(...c) { this.children.push(...c); },
    addEventListener(event, fn) { this.listeners[event] = fn; }, ...extra });
  for (const name of ["pill", "since", "blockers", "facts", "form", "active", "ackwrap", "capwrap", "resetdetails", "note", "phrase", "ack", "resetphrase", "start", "reset", "paperswitch", "paperack", "capital", "status", "bform", "bsaved", "bkey", "bsecret", "bcap", "border", "bsave", "btest", "bclear", "bresult"]) make(name);
  const map = {
    "[data-trading-mode-pill]": "pill", "[data-trading-mode-since]": "since", "[data-trading-mode-blockers]": "blockers",
    "[data-trading-mode-facts]": "facts", "[data-trading-live-form]": "form", "[data-trading-live-active]": "active",
    "[data-paper-ack-wrap]": "ackwrap", "[data-live-capital-wrap]": "capwrap", "[data-live-reset-details]": "resetdetails",
    "[data-live-start-note]": "note", "[data-live-phrase]": "phrase", "[data-live-ack]": "ack",
    "[data-live-reset-phrase]": "resetphrase", "[data-live-start]": "start", "[data-live-reset]": "reset",
    "[data-paper-switch]": "paperswitch", "[data-paper-ack]": "paperack", "[data-live-capital]": "capital",
    "[data-trading-mode-status]": "status", "[data-bitvavo-form]": "bform", "[data-bitvavo-saved]": "bsaved",
    "[data-bitvavo-key]": "bkey", "[data-bitvavo-secret]": "bsecret", "[data-bitvavo-max-capital]": "bcap",
    "[data-bitvavo-max-order]": "border", "[data-bitvavo-save]": "bsave", "[data-bitvavo-test]": "btest",
    "[data-bitvavo-clear]": "bclear", "[data-bitvavo-result]": "bresult"
  };
  const documentRef = {
    querySelector: (s) => elements[map[s]] || null,
    querySelectorAll: () => [],
    createElement: () => ({ textContent: "", children: [], append() {} })
  };
  const status = {
    mode: "PAPER", changedAt: null, liveInactive: false, liveAvailable: true, confirmationPhrase: "START LIVE TRADING",
    blockers: [], limits: { minCapitalEur: 20, maxCapitalEur: 250, maxOrderEur: 50 },
    exchange: { configured: true, reachable: true, eurAvailable: 120 },
    credentials: { configured: true, keyHint: "AB12", maxCapitalEur: 250, maxOrderEur: 50 },
    live: { provisioned: true, funded: false, openPositions: 0, trades: 0, portfolioValue: null }
  };
  const calls = [];
  await settings.start({
    documentRef, auth: { getSession: async () => ({ csrfToken: "csrf" }) }, runtimeApi: { url: (p) => p },
    fetchImpl: async (url, options) => { calls.push(options); return { ok: true, json: async () => ({ data: { tradingMode: options.method === "PUT" ? { ...status, mode: "LIVE" } : status } }) }; },
    reload: () => {}, confirmImpl: () => true
  });
  assert.equal(elements.pill.textContent, "PAPER · SIMULATED");
  assert.equal(elements.form.hidden, false);
  assert.equal(elements.start.disabled, true);
  elements.phrase.value = "START LIVE TRADING";
  elements.phrase.listeners.input();
  assert.equal(elements.start.disabled, true, "needs the risk acknowledgement too");
  elements.ack.checked = true;
  elements.ack.listeners.change();
  assert.equal(elements.start.disabled, false);
  elements.capital.value = "100";
  elements.form.listeners.submit({ preventDefault() {} });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const put = calls.find((c) => c.method === "PUT");
  assert.deepEqual(JSON.parse(put.body), { mode: "LIVE", confirmation: "START LIVE TRADING", acknowledgeRisk: true, capitalEur: 100 });
  assert.equal(put.headers["x-csrf-token"], "csrf");
  assert.match(elements.bsaved.textContent, /AB12/);
  assert.equal(elements.bkey.value, "");
  elements.bkey.value = " K ";
  elements.bsecret.value = "S";
  elements.bform.listeners.submit({ preventDefault() {} });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const credentialPut = calls.filter((c) => c.method === "PUT")[1];
  assert.deepEqual(JSON.parse(credentialPut.body), { action: "save", apiKey: "K", apiSecret: "S", maxCapitalEur: "250", maxOrderEur: "50" });
  assert.equal(elements.bsecret.value, "", "the secret field is cleared after saving");
});
