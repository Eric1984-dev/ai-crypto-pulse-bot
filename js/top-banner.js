// Top banner on every page except the dashboard (which has its own): market situation, market phase,
// push gate, clock and trading mode. Display only; it reads /api/v1/dashboard-data and writes text with textContent.
(function () {
  "use strict";
  const doc = document;
  if (!doc.body.classList.contains("has-rail") || doc.querySelector("[data-market-badges]")) {
    return;
  }
  const anchor = doc.querySelector(".site-header") || doc.querySelector("main");
  if (!anchor) {
    return;
  }

  const bar = doc.createElement("div");
  bar.className = "top-banner";
  bar.innerHTML = `
    <div class="header-market-badges" data-market-badges role="status" aria-label="Market situation, market phase and push gate">
      <span class="status-pill" data-market-badge="situation" data-state="unknown">—</span>
      <span class="status-pill" data-market-badge="phase" data-state="unknown">PHASE —</span>
      <span class="status-pill" data-market-badge="push" data-state="unknown">PUSH —</span>
    </div>
    <time class="topbar-clock" data-top-banner-clock></time>
    <span class="paper-mode-badge">PAPER MODE</span>`;
  anchor.before(bar);

  const clock = bar.querySelector("[data-top-banner-clock]");
  const tick = () => { clock.textContent = new Date().toLocaleTimeString("en-GB"); };
  tick();
  setInterval(tick, 1000);

  const set = (selector, state, text, title) => {
    const element = bar.querySelector(`[data-market-badge="${selector}"]`);
    element.dataset.state = state;
    element.textContent = text;
    if (title) {
      element.title = title;
    }
  };

  function render(view) {
    const ai = view && typeof view.aiTrader === "object" && view.aiTrader ? view.aiTrader : {};
    const switches = Array.isArray(view && view.strategySwitches) ? view.strategySwitches : [];
    const gate = ai.pushGate && typeof ai.pushGate === "object" ? ai.pushGate : null;
    const switchedOff = switches.some((item) => item && item.key === "ai-trader" && item.enabled === false);
    if (!gate || ai.unavailable) {
      set("situation", "unknown", "—", "Known after the next AI review.");
    } else {
      const states = { STRONG: "active", MIXED: "paused", WEAK: "error" };
      set("situation", states[gate.situation] || "unknown",
        Number.isFinite(gate.downPercent) ? `${gate.situation || "UNKNOWN"} ${Math.round(gate.downPercent)}%` : (gate.situation || "UNKNOWN"),
        "Share of liquid markets that fell over the last 24 hours, as of the last AI review.");
    }
    const info = ai.marketPhase && typeof ai.marketPhase === "object" ? ai.marketPhase : null;
    const known = info && ["OK", "LATE", "RISK_OFF"].includes(info.phase);
    const fresh = known && info.fresh === true;
    const phaseStates = { OK: "active", LATE: "paused", RISK_OFF: "error" };
    const labels = { OK: "OK", LATE: "LATE", RISK_OFF: "RISK-OFF" };
    set("phase", fresh ? phaseStates[info.phase] : known ? "idle" : "unknown",
      known ? `PHASE ${labels[info.phase]}${fresh ? "" : " · OLD"}` : "PHASE —");
    if (ai.unavailable || ai.enabled === false || switchedOff) {
      set("push", "stopped", "AI OFF");
    } else if (ai.weakBlock && ai.weakBlock.blocked === true) {
      set("push", "error", "BUYS BLOCKED");
    } else if (ai.marketPhase && ai.marketPhase.pushOff === true) {
      const offMs = gate && gate.paused === true && typeof gate.resumeAt === "string" ? new Date(gate.resumeAt).getTime() : NaN;
      const offTime = Number.isFinite(offMs) ? new Date(offMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
      set("push", "paused", offTime ? `PUSH OFF · klok ~${offTime}` : "PUSH OFF",
        offTime ? `The weak-market clock can end from about ${offTime}; the push also needs market phase OK.` : "The push is off in this market phase.");
    } else if (!gate) {
      set("push", "unknown", "PUSH —");
    } else if (gate.enabled === false) {
      set("push", "stopped", "GATE OFF");
    } else if (!gate.paused && gate.held === true) {
      set("push", "paused", "PUSH WAITING");
    } else if (gate.paused) {
      const resumeMs = typeof gate.resumeAt === "string" ? new Date(gate.resumeAt).getTime() : NaN;
      const resumeTime = Number.isFinite(resumeMs) ? new Date(resumeMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
      set("push", "paused", resumeTime ? `PUSH PAUSED · ~${resumeTime}` : "PUSH PAUSED",
        resumeTime ? `The push can return at the first AI review from about ${resumeTime}, if the market stays below the limit and the phase is OK.`
          : "The 3 h resume clock has not started yet: it starts at the first AI review below the limit.");
    } else {
      set("push", "active", "PUSH ON");
    }
  }

  async function load() {
    try {
      if (!globalThis.CryptoPulseRuntimeApi) {
        return;
      }
      const response = await fetch(globalThis.CryptoPulseRuntimeApi.url("/api/v1/dashboard-data"), {
        method: "GET", cache: "no-store", credentials: "include", headers: { Accept: "application/json" }
      });
      if (!response.ok) {
        return;
      }
      const result = await response.json();
      if (result && result.data && typeof result.data === "object") {
        render(result.data);
      }
    } catch {
      // keep the neutral badges; the banner is display only
    }
  }
  load();
  setInterval(load, 60000);
})();
