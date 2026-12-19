const test = require("node:test");
const assert = require("node:assert/strict");
const emergency = require("../js/emergency.js");

test("signed euros and tone follow the total", () => {
  assert.equal(emergency.tone(3), "positive");
  assert.equal(emergency.tone(0), "positive");
  assert.equal(emergency.tone(-0.01), "negative");
  assert.match(emergency.signed(-12.5), /^−/);
  assert.match(emergency.signed(12.5), /^\+/);
});

function fakeDocument() {
  const nodes = {};
  const make = (name) => (nodes[name] = { textContent: "", dataset: {}, hidden: false, value: "", disabled: false, replaceChildren(...c) { this.children = c; } });
  for (const name of ["[data-emergency-items]", "[data-emergency-total]", "[data-emergency-costs]",
    "[data-emergency-skipped]", "[data-emergency-live-note]", "[data-emergency-phrase]", "[data-emergency-confirm]"]) make(name);
  return { nodes, querySelector: (s) => nodes[s], createElement: () => ({ dataset: {}, textContent: "" }) };
}

test("the popup shows the total in the right colour and the live phrase only in live", () => {
  const doc = fakeDocument();
  emergency.renderPreview(doc, { mode: "PAPER", totalPnl: -4.2, totalFees: 1.1, skipped: [],
    items: [{ symbol: "A-EUR", pnl: -5 }, { symbol: "B-EUR", pnl: 0.8 }] });
  assert.equal(doc.nodes["[data-emergency-total]"].dataset.tone, "negative");
  assert.match(doc.nodes["[data-emergency-total]"].textContent, /^−/);
  assert.equal(doc.nodes["[data-emergency-phrase]"].hidden, true);
  assert.equal(doc.nodes["[data-emergency-items]"].children[1].dataset.tone, "positive");
  emergency.renderPreview(doc, { mode: "LIVE", totalPnl: 9, totalFees: 1, skipped: [], items: [{ symbol: "A-EUR", pnl: 9 }] });
  assert.equal(doc.nodes["[data-emergency-total]"].dataset.tone, "positive");
  assert.equal(doc.nodes["[data-emergency-phrase]"].hidden, false);
  emergency.renderPreview(doc, { mode: "PAPER", totalPnl: 0, totalFees: 0, skipped: [], items: [] });
  assert.equal(doc.nodes["[data-emergency-confirm]"].disabled, true);
});

test("stop sends the stop action and reloads", async () => {
  const sent = [];
  let reloaded = false;
  const ok = await emergency.handle({
    action: "stop", button: { disabled: false }, documentRef: {},
    auth: { getSession: async () => ({ csrfToken: "t" }) },
    runtimeApi: { url: (p) => p },
    fetchImpl: async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ data: { emergencyState: "EMERGENCY_STOP" } }) }; },
    done: () => { reloaded = true; }
  });
  assert.equal(ok, true);
  assert.deepEqual(sent, [{ action: "stop" }]);
  assert.equal(reloaded, true);
});
