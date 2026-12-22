const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const agentBrain = require("../js/agent-brain.js");

const styles = fs.readFileSync(path.join(__dirname, "..", "css", "agent-brain.css"), "utf8");

function createContainer() {
  return {
    attributes: {},
    dataset: {},
    innerHTML: "",
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
  };
}

const telemetry = Object.freeze({
  emergencyState: "NORMAL",
  trackedMarkets: 156,
  strategies: {
    crash: { progress: 18, pill: "WAITING" },
    dip: { progress: 78, pill: "CLOSE" },
    pullback: { progress: 52, pill: "GETTING CLOSER" }
  },
  positions: [
    { symbol: "SOL-EUR", strategyVersion: "3.5.1-trend-pullback", pnlPercent: 3.42 },
    { symbol: "INJ-EUR", strategyVersion: "3.4.0-deep-dip", pnlPercent: -2.1 },
    { symbol: "ETH-EUR", strategyVersion: "3.3.0-crash-rebound", pnlPercent: 7.9 },
    { symbol: "OLD-EUR", strategyVersion: "3.1.0-ema-1h", pnlPercent: null }
  ]
});

function render(status, data = telemetry) {
  const container = createContainer();
  const brain = agentBrain.createAgentBrain({ container, initialStatus: status });
  brain.setTelemetry(data);
  return { container, brain, html: container.innerHTML };
}

test("Agent Status maps known and unknown states; only running states animate", () => {
  const expected = {
    ACTIVE: { animated: true, signalCount: 12 },
    ANALYZING: { animated: true, signalCount: 24 },
    IDLE: { animated: true, signalCount: 3 },
    STOPPED: { animated: false, signalCount: 0 },
    ERROR: { animated: true, signalCount: 6 },
    UNKNOWN: { animated: false, signalCount: 0 }
  };
  for (const [status, values] of Object.entries(expected)) {
    const config = agentBrain.mapAgentStatus(status);
    assert.equal(config.status, status);
    assert.equal(config.animated, values.animated);
    assert.equal(config.signalCount, values.signalCount);
  }
  assert.equal(agentBrain.mapAgentStatus("  analyzing ").status, "ANALYZING");
  assert.equal(agentBrain.mapAgentStatus("not-a-status").status, "UNKNOWN");
  assert.equal(agentBrain.mapAgentStatus(null).status, "UNKNOWN");
  assert.equal(agentBrain.mapEmergencyState("emergency_stop").state, "EMERGENCY_STOP");
  assert.equal(agentBrain.mapEmergencyState("bogus").state, "UNKNOWN");
});

test("the cortex is a self-contained vector SVG with core, five strategy lobes and a market ring", () => {
  const { html } = render("ANALYZING");
  assert.match(html, /<svg class="agent-circuit-art brain-cortex brain-cortex--analyzing brain-emergency--normal" viewBox="0 0 1000 1000"/);
  assert.doesNotMatch(html, /<image\b|\.png/);
  assert.match(html, /class="brain-core-status">ANALYZING</);
  assert.match(html, /class="brain-core-emergency-text">NORMAL</);
  for (const lobe of agentBrain.strategyLobes) {
    assert.match(html, new RegExp(`brain-lobe--${lobe.key} `));
    assert.ok(html.includes(lobe.label.toUpperCase()));
  }
  assert.equal(agentBrain.strategyLobes.length, 5);
  assert.equal((html.match(/class="brain-market-tick/g) || []).length, 156);
  assert.match(html, />156 MARKETS</);
  assert.ok(agentBrain.signalRoutes.length >= 20);
  assert.equal((html.match(/class="brain-trace"/g) || []).length, agentBrain.signalRoutes.length);
});

test("lobes show buy-watch progress, a short pill word and held positions", () => {
  const { html } = render("ACTIVE");
  // Without positions a lobe ring shows the buy closeness; the fixture holds three positions.
  const idle = render("ACTIVE", { ...telemetry, positions: [] }).html;
  assert.match(idle, /stroke-dasharray="78 100"/);
  assert.match(idle, /stroke-dasharray="52 100"/);
  assert.match(idle, /brain-lobe--dip brain-lobe--close/);
  // Without positions the buy-watch word is shown, shortened; with positions the lobe reads HOLDING
  // unless it is really buying (so the number and the word agree).
  assert.match(idle, /class="brain-lobe-pill">CLOSER</);
  assert.doesNotMatch(html, /GETTING CLOSER/);
  assert.doesNotMatch(html, /brain-lobe--pullback[\s\S]*?class="brain-lobe-pill">CLOSER</);
  assert.match(html, /brain-lobe--pullback[\s\S]*?class="brain-lobe-pill">HOLDING</);
  const buyingWhileHolding = render("ACTIVE", { ...telemetry, strategies: { ...telemetry.strategies, pullback: { progress: 100, pill: "BUYING" } } }).html;
  assert.match(buyingWhileHolding, /brain-lobe--pullback[\s\S]*?class="brain-lobe-pill">BUYING</);
  assert.equal((html.match(/class="brain-lobe-held"/g) || []).length, 3);
});

test("open positions light up on the ring, wired to their strategy, with P&L", () => {
  const { html } = render("ACTIVE");
  assert.equal((html.match(/class="brain-position-node"/g) || []).length, 4);
  assert.match(html, />SOL</);
  assert.match(html, /class="brain-position-pnl brain-pnl--up">\+3\.4%</);
  assert.match(html, /class="brain-position-pnl brain-pnl--down">−2\.1%</);
  // A retired-version position has no lobe, so no wire.
  assert.equal((html.match(/class="brain-position-wire"/g) || []).length, 3);
  assert.ok((html.match(/class="brain-market-tick brain-market-tick--held"/g) || []).length >= 1);
});

test("STOPPED and UNKNOWN render no moving parts", () => {
  for (const status of ["STOPPED", "UNKNOWN"]) {
    const { html } = render(status, { ...telemetry, strategies: { ...telemetry.strategies, pullback: { progress: 100, pill: "BUYING" } } });
    assert.doesNotMatch(html, /class="brain-synapse-pulse"|brain-lobe-flare|class="brain-shockwave"/, status);
    assert.match(html, new RegExp(`brain-cortex--${status.toLowerCase()}`), status);
  }
  const { html: analyzing } = render("ANALYZING");
  assert.match(analyzing, /class="brain-synapse-pulse"/);
  assert.match(analyzing, /class="brain-sweep"/);
  // The sweep exists for other running states too, but CSS shows it only while
  // ANALYZING or during a scan burst.
  assert.match(styles, /\.brain-sweep\s*\{\s*opacity:\s*0;/);
});

function createBurstBrain({ status = "ACTIVE", nowMs = Date.parse("2026-12-14T12:33:00Z") } = {}) {
  const container = createContainer();
  const stateElement = { dataset: {} };
  const timers = [];
  const brain = agentBrain.createAgentBrain({
    container,
    stateElement,
    initialStatus: status,
    now: () => nowMs,
    setTimeoutImpl(callback, delay) {
      timers.push({ callback, delay });
      return timers.length;
    },
    clearTimeoutImpl() {}
  });
  return { brain, stateElement, timers, container };
}

test("a newer analysis plays a one-shot scan burst, never on first load", () => {
  const { brain, stateElement, timers, container } = createBurstBrain();
  brain.setTelemetry({ ...telemetry, lastAnalysisAt: "2026-12-14T12:27:00Z" });
  assert.equal(stateElement.dataset.burst, undefined, "the first value is only a baseline");
  assert.match(container.innerHTML, /156 MARKETS · SCAN \d\d:\d\d/);

  brain.setTelemetry({ ...telemetry, lastAnalysisAt: "2026-12-14T12:27:00Z" });
  assert.equal(stateElement.dataset.burst, undefined);

  brain.setTelemetry({ ...telemetry, lastAnalysisAt: "2026-12-14T12:32:50Z" });
  assert.equal(stateElement.dataset.burst, "analysis");
  assert.equal(timers.at(-1).delay, 9000);
  timers.at(-1).callback();
  assert.equal(stateElement.dataset.burst, undefined);
});

test("no scan burst for old analyses or while STOPPED", () => {
  const old = createBurstBrain();
  old.brain.setTelemetry({ ...telemetry, lastAnalysisAt: "2026-12-14T12:00:00Z" });
  old.brain.setTelemetry({ ...telemetry, lastAnalysisAt: "2026-12-14T12:05:00Z" });
  assert.equal(old.stateElement.dataset.burst, undefined);

  const stopped = createBurstBrain({ status: "STOPPED" });
  stopped.brain.setTelemetry({ ...telemetry, lastAnalysisAt: "2026-12-14T12:27:00Z" });
  stopped.brain.setTelemetry({ ...telemetry, lastAnalysisAt: "2026-12-14T12:32:50Z" });
  assert.equal(stopped.stateElement.dataset.burst, undefined);

  const running = createBurstBrain();
  running.brain.setTelemetry({ ...telemetry, lastAnalysisAt: "2026-12-14T12:27:00Z" });
  running.brain.setTelemetry({ ...telemetry, lastAnalysisAt: "2026-12-14T12:32:50Z" });
  assert.equal(running.stateElement.dataset.burst, "analysis");
  running.brain.setStatus("STOPPED");
  assert.equal(running.stateElement.dataset.burst, undefined);
});

test("emergency states draw a shield and stop the strategy pulses", () => {
  const paused = render("ACTIVE", { ...telemetry, emergencyState: "PAUSED" }).html;
  assert.match(paused, /brain-shield--paused/);
  assert.match(paused, /brain-synapse--paused/);
  assert.doesNotMatch(paused, /brain-synapse-pulse/);
  assert.match(paused, /class="brain-core-emergency-text">PAUSED</);

  const stopped = render("ACTIVE", { ...telemetry, emergencyState: "EMERGENCY_STOP" }).html;
  assert.match(stopped, /brain-shield--stop/);
  assert.match(stopped, /class="brain-core-emergency-text">EMERGENCY STOP</);
  assert.match(stopped, /stroke-dasharray="0 100"/);
  assert.doesNotMatch(stopped, /brain-synapse-pulse/);
  // Existing positions stay visible during an emergency stop.
  assert.equal((stopped.match(/class="brain-position-node"/g) || []).length, 4);

  const normal = render("ACTIVE").html;
  assert.doesNotMatch(normal, /brain-shield/);
});

test("ERROR shows cracks; BUYING flares the lobe", () => {
  assert.match(render("ERROR").html, /class="brain-cracks"/);
  const buying = render("ACTIVE", { ...telemetry, strategies: { ...telemetry.strategies, pullback: { progress: 100, pill: "BUYING" } } }).html;
  assert.match(buying, /brain-lobe--pullback brain-lobe--buying/);
  assert.match(buying, /class="brain-lobe-flare"/);
});

test("telemetry is validated and escaped", () => {
  const normalized = agentBrain.normalizeTelemetry({
    trackedMarkets: "lots",
    strategies: { crash: { progress: 250, pill: "<script>" }, dip: { progress: -5 }, pullback: null },
    positions: [{ symbol: "<b>X</b>-EUR", strategyVersion: "3.4.0-deep-dip", pnlPercent: "NaN" }, null, 7],
    emergencyState: 42
  });
  assert.equal(normalized.trackedMarkets, 0);
  assert.deepEqual(normalized.strategies.crash, { progress: 100, pill: "NO DATA" });
  assert.deepEqual(normalized.strategies.dip, { progress: 0, pill: "NO DATA" });
  assert.deepEqual(normalized.strategies.pullback, { progress: 0, pill: "NO DATA" });
  assert.equal(normalized.positions.length, 1);
  assert.equal(normalized.positions[0].pnlPercent, null);
  assert.equal(normalized.emergency.state, "UNKNOWN");
  const html = agentBrain.createBrainMarkup("ACTIVE", {
    positions: [{ symbol: "<img onerror=x>", strategyVersion: "x" }]
  });
  assert.doesNotMatch(html, /<img/);
});

test("status updates keep accessibility and state in sync, and skip identical re-renders", () => {
  const container = createContainer();
  const stateElement = { dataset: {} };
  const brain = agentBrain.createAgentBrain({ container, stateElement, initialStatus: "IDLE" });
  assert.equal(stateElement.dataset.state, "idle");
  assert.equal(container.attributes["aria-label"], "Agent circuit visualization; status IDLE");

  brain.setStatus("ANALYZING");
  assert.equal(stateElement.dataset.state, "analyzing");
  assert.equal(container.attributes["aria-label"], "Agent circuit visualization; status ANALYZING");

  brain.setTelemetry(telemetry);
  assert.equal(stateElement.dataset.emergency, "normal");
  container.innerHTML = "sentinel";
  brain.setTelemetry({ ...telemetry });
  brain.setStatus("ANALYZING");
  assert.equal(container.innerHTML, "sentinel");
  brain.setStatus("STOPPED");
  assert.match(container.innerHTML, /brain-cortex--stopped/);
});

test("renderer handles missing containers and disposes safely", () => {
  const unavailable = agentBrain.createAgentBrain();
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.isAvailable(), false);
  unavailable.setTelemetry(telemetry);

  const container = createContainer();
  const brain = agentBrain.createAgentBrain({ container, initialStatus: "ACTIVE" });
  brain.dispose();
  brain.dispose();
  assert.equal(brain.isAvailable(), false);
  assert.equal(container.innerHTML, "");
  assert.throws(() => brain.setStatus("ACTIVE"), /disposed Agent Status visualization/);
  assert.throws(() => brain.setTelemetry(telemetry), /disposed Agent Status visualization/);
});

test("animations are gated on running states and removed for reduced motion", () => {
  // Every animation lives inside the no-preference media query, so reduced motion shows a still picture.
  const stripped = styles.replace(/@media \(prefers-reduced-motion: no-preference\)\s*\{[\s\S]*?\n\}\n/g, "");
  assert.doesNotMatch(stripped.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, ""), /\banimation(?:-name)?:(?!\s*none)/);
  const motion = [...styles.matchAll(/@media \(prefers-reduced-motion: no-preference\)\s*\{([\s\S]*?)\n\}\n/g)].map((match) => match[1]).join("\n");
  assert.match(motion, /\.brain-cortex:is\(\.brain-cortex--active, \.brain-cortex--analyzing, \.brain-cortex--idle, \.brain-cortex--error\) \.brain-synapse-pulse/);
  assert.match(motion, /\.brain-cortex--analyzing \.brain-sweep[^{]*\{[^}]*animation:/);
  const animated = [...motion.matchAll(/^\s*([^{}\n]+)\{[^}]*\banimation(?:-name)?:(?!\s*none)/gm)].map(([, selector]) => selector.trim());
  assert.ok(animated.length > 0);
  for (const selector of animated) {
    assert.doesNotMatch(selector, /brain-cortex--(stopped|unknown)/, selector);
    assert.match(selector, /brain-cortex--(active|analyzing|idle|error|ingesting)|data-burst|brain-emergency--emergency_stop/, selector);
  }
});

test("an ACTIVE cycle shows LOADING CANDLES until its analysis lands, and never when stopped or stale", () => {
  const cycleStartedAt = "2026-12-14T15:00:00.000Z";
  const startMs = Date.parse(cycleStartedAt);
  const loading = { ...telemetry, cycleStartedAt, lastAnalysisAt: "2026-12-14T14:57:10.000Z" };
  const container = createContainer();
  const brain = agentBrain.createAgentBrain({
    container,
    initialStatus: "ACTIVE",
    now: () => startMs + 4 * 60 * 1000,
    setTimeoutImpl: () => 1,
    clearTimeoutImpl: () => {}
  });
  brain.setTelemetry(loading);
  assert.equal(container.dataset.phase, "ingesting");
  assert.match(container.innerHTML, /LOADING CANDLES · SCAN/);
  assert.match(container.innerHTML, /class="brain-ring-label brain-ring-label--ingest"/);
  assert.match(container.innerHTML, /CANDLES IN/);

  // Decisions newer than the cycle start: the analysis is done, so loading has ended.
  brain.setTelemetry({ ...loading, lastAnalysisAt: "2026-12-14T15:06:30.000Z" });
  assert.equal(container.dataset.phase, undefined);
  assert.doesNotMatch(container.innerHTML, /LOADING CANDLES|brain-ingest-ripple/);
  assert.match(container.innerHTML, />AGENT</);

  const at = (minutes) => ({ nowMs: startMs + minutes * 60 * 1000 });
  assert.doesNotMatch(agentBrain.createBrainMarkup("ANALYZING", loading, at(4)), /LOADING CANDLES/);
  assert.doesNotMatch(agentBrain.createBrainMarkup("STOPPED", loading, at(4)), /LOADING CANDLES/);
  assert.doesNotMatch(agentBrain.createBrainMarkup("ACTIVE", loading, at(25)), /LOADING CANDLES/);
  assert.doesNotMatch(agentBrain.createBrainMarkup("ACTIVE", { ...loading, cycleStartedAt: null }, at(4)), /LOADING CANDLES/);
  assert.match(styles, /\.brain-cortex--ingesting \.brain-ingest-ripple\s*\{[^}]*animation:/);
});

test("a strategy switched off in Settings shows INACTIVE, crossed out, without pulses or progress", () => {
  const { html } = render("ACTIVE", {
    ...telemetry,
    strategies: {
      ...telemetry.strategies,
      dip: { progress: 78, pill: "INACTIVE", inactive: true }
    }
  });
  assert.match(html, /brain-lobe--dip brain-lobe--inactive/);
  assert.match(html, /class="brain-lobe-strike"/);
  assert.equal((html.match(/class="brain-lobe-strike"/g) || []).length, 1);
  assert.match(html, /class="brain-lobe-pill">INACTIVE</);
  // the inactive lobe has no synapse pulses and shows 0%
  const dipLobe = html.slice(html.indexOf("brain-lobe--dip"), html.indexOf("brain-lobe--squeeze"));
  assert.doesNotMatch(dipLobe, /brain-synapse-pulse/);
  assert.match(dipLobe, /class="brain-lobe-value">0</);
  // the other strategies are unaffected
  assert.match(html, /brain-lobe--crash brain-lobe--watching/);
});

test("telemetry marks a strategy inactive from the flag or the INACTIVE pill", () => {
  const normalized = agentBrain.normalizeTelemetry({
    strategies: { crash: { progress: 40, pill: "inactive" }, dip: { progress: 40, pill: "CLOSE", inactive: true } }
  });
  assert.deepEqual(normalized.strategies.crash, { progress: 0, pill: "INACTIVE", inactive: true });
  assert.deepEqual(normalized.strategies.dip, { progress: 0, pill: "INACTIVE", inactive: true });
  assert.deepEqual(normalized.strategies.pullback, { progress: 0, pill: "NO DATA" });
});

test("the AI Trader lobe shows AI ACTIVE, THINKING with a flare, OFF dimmed, and INACTIVE crossed out", () => {
  const withAi = (ai) => render("ACTIVE", { ...telemetry, strategies: { ...telemetry.strategies, ai } }).html;
  const active = withAi({ progress: 20, pill: "AI ACTIVE" });
  assert.match(active, /brain-lobe--ai brain-lobe--watching/);
  assert.match(active, /class="brain-lobe-pill">AI ACTIVE</);
  assert.match(active, /class="brain-lobe-value">AI</);
  assert.ok(active.includes("AI TRADER LLM"));
  const thinking = withAi({ progress: 100, pill: "THINKING" });
  assert.match(thinking, /brain-lobe--ai brain-lobe--thinking/);
  assert.match(thinking, /class="brain-lobe-flare"/);
  assert.match(withAi({ progress: 0, pill: "OFF" }), /brain-lobe--ai brain-lobe--off/);
  const inactive = withAi({ progress: 0, pill: "INACTIVE", inactive: true });
  assert.match(inactive, /brain-lobe--ai brain-lobe--inactive/);
  assert.match(inactive, /class="brain-lobe-strike"/);
  // A held AI position is wired to the AI lobe.
  const held = render("ACTIVE", { ...telemetry, positions: [{ symbol: "HYPE-EUR", strategyVersion: "4.0.0-ai-trader", pnlPercent: 1.2 }] }).html;
  assert.match(held, /class="brain-lobe-held"/);
});

test("the AI lobe shows when the model last reviewed and keeps a steady afterglow for a few minutes", () => {
  const withAi = (ai) => render("IDLE", { ...telemetry, strategies: { ...telemetry.strategies, ai } }).html;
  const recent = withAi({ progress: 20, pill: "WAITING", reviewedAt: new Date(Date.now() - 90_000).toISOString() });
  assert.match(recent, /brain-lobe--ai brain-lobe--watching brain-lobe--fresh/);
  assert.match(recent, /class="brain-lobe-age">2m ago</);
  const old = withAi({ progress: 20, pill: "WAITING", reviewedAt: new Date(Date.now() - 30 * 60_000).toISOString() });
  assert.doesNotMatch(old, /brain-lobe--fresh/);
  assert.match(old, />30m ago</);
  assert.doesNotMatch(withAi({ progress: 20, pill: "WAITING" }), /brain-lobe-age/);
});

test("a ring shows used slots once its strategy holds positions, and position wires stay outside every lobe", () => {
  const held = (count) => render("ACTIVE", {
    ...telemetry,
    strategies: { ...telemetry.strategies, ai: { progress: 20, pill: "HOLDING" } },
    positions: Array.from({ length: count }, (_, index) => ({ symbol: `AA${index}-EUR`, strategyVersion: "4.0.0-ai-trader", pnlPercent: 1 }))
  }).html;
  const aiRing = (html) => html.match(/brain-lobe--ai[\s\S]*?class="brain-lobe-progress"[^>]*stroke-dasharray="(\d+) 100"/)[1];
  // AI Trader has 10 slots: 8 open positions fill 80% of the ring and the value reads 8/10.
  assert.equal(aiRing(held(1)), "10");
  assert.equal(aiRing(held(3)), "30");
  assert.equal(aiRing(held(8)), "80");
  assert.equal(aiRing(held(10)), "100");
  assert.equal(aiRing(held(0)), "20");
  assert.match(held(8), /class="brain-lobe-value">8<tspan class="brain-lobe-unit" dx="2">\/10</);
  assert.doesNotMatch(held(0), /\/10</);
  // Strategies without a cap (since the capital model of 2026-12-19) show their plain position count
  // and their share of all open positions, also beyond 8 and beyond the 12 drawn nodes; empty, they
  // show the buy closeness.
  const pullbackHeld = (count, others = 0) => render("ACTIVE", {
    ...telemetry,
    strategies: { ...telemetry.strategies, pullback: { progress: 40, pill: "CLOSER" } },
    positions: [
      ...Array.from({ length: count }, (_, index) => ({ symbol: `PP${index}-EUR`, strategyVersion: "3.5.1-trend-pullback", pnlPercent: 1 })),
      ...Array.from({ length: others }, (_, index) => ({ symbol: `DD${index}-EUR`, strategyVersion: "3.4.0-deep-dip", pnlPercent: 1 }))
    ]
  }).html;
  const pullbackRing = (html) => html.match(/brain-lobe--pullback[\s\S]*?class="brain-lobe-progress"[^>]*stroke-dasharray="(\d+) 100"/)[1];
  assert.equal(pullbackRing(pullbackHeld(0)), "40");
  assert.equal(pullbackRing(pullbackHeld(3, 1)), "75");
  assert.match(pullbackHeld(9), /brain-lobe--pullback[\s\S]*?class="brain-lobe-value">9</);
  assert.doesNotMatch(pullbackHeld(9), /class="brain-lobe-value">\d+<tspan class="brain-lobe-unit" dx="2">\/8</);
  assert.match(pullbackHeld(15, 2), /brain-lobe--pullback[\s\S]*?class="brain-lobe-value">15</);
  // Each wire is a straight line that stops short of its own lobe and never touches another one.
  const centers = [[-126, 266], [-54, 266], [3, 266], [90, 266], [177, 266]]
    .map(([deg, dist]) => [500 + dist * Math.cos(deg * Math.PI / 180), 500 + dist * Math.sin(deg * Math.PI / 180)]);
  let checked = 0;
  for (const html of [held(1), held(3), render("ACTIVE").html]) {
    for (const wire of html.match(/<path d="[^"]*" class="brain-position-wire"/g) || []) {
      const [x0, y0, x1, y1] = wire.match(/-?[\d.]+/g).map(Number);
      assert.match(wire, /d="M[\d.]+ [\d.]+L[\d.]+ [\d.]+"/);
      const distances = centers.map(([cx, cy]) => Math.min(...Array.from({ length: 21 }, (_, step) =>
        Math.hypot(x0 + (x1 - x0) * step / 20 - cx, y0 + (y1 - y0) * step / 20 - cy))));
      distances.sort((p, q) => p - q);
      assert.ok(distances[0] >= 90, wire);
      assert.ok(distances[1] >= 150, wire);
      assert.ok(Math.hypot(x1 - x0, y1 - y0) >= 30, wire);
      checked += 1;
    }
  }
  assert.ok(checked >= 7);
  // The node at the end of a wire fades softly, only while the agent is running.
  assert.match(styles, /\.brain-position-node\s*\{/);
});

test("a strategy paused by the market phase reads PAUSED, stays dimmed and still, and keeps its held-position count", () => {
  const paused = { ...telemetry, strategies: { ...telemetry.strategies, pullback: { progress: 52, pill: "PAUSED" } } };
  const withPositions = render("ACTIVE", paused).html;
  assert.match(withPositions, /brain-lobe--pullback brain-lobe--blocked/);
  assert.match(withPositions, /brain-lobe--pullback[\s\S]*?class="brain-lobe-pill">PAUSED</);
  assert.equal((withPositions.match(/class="brain-lobe-held"/g) || []).length, 3, "held positions are still shown");
  assert.doesNotMatch(withPositions, /brain-lobe--pullback[\s\S]*?class="brain-lobe-pill">HOLDING</);
  const empty = render("ACTIVE", { ...paused, positions: [] }).html;
  assert.match(empty, /brain-lobe--pullback[\s\S]*?class="brain-lobe-pill">PAUSED</);
  assert.doesNotMatch(empty, /stroke-dasharray="52 100"/, "a paused strategy shows no buy closeness");
  assert.equal(agentBrain.normalizeTelemetry({ strategies: { pullback: { pill: "paused", progress: 40 } } }).strategies.pullback.pill, "PAUSED");
});
