// Agent Brain: a status-driven vector "neural cortex", drawn as a brain: two hemispheres with a
// fissure and a folded rim (see ringRadius).
//
// - The core shows the Agent Status (from AI_Crypto_Bot_Status) and the Emergency State.
// - Five lobes are the active strategies (the fifth is the AI Trader, a language model); each arc shows how close that strategy is to a buy.
// - The outer ring has one tick per tracked market; open positions light up as nodes that
//   are wired to the strategy that opened them.
// - While a cycle is still loading candles (ACTIVE, before its analysis), the ring reads
//   LOADING CANDLES and a loading wave runs around the market ticks.
// - Movement exists only while the agent is ACTIVE, ANALYZING, IDLE or ERROR, and only
//   through CSS classes gated on the brain's data-state. STOPPED and UNKNOWN render no
//   moving parts at all.
(function attachAgentBrain(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined") {
    window.CryptoPulseAgentBrain = api;
  }
})(globalThis, function createAgentBrainApi() {
  const SIZE = 1000;
  const CENTER = SIZE / 2;
  const CORE_RADIUS = 122;
  const LOBE_RADIUS = 84;
  const LOBE_RING_RADIUS = 196;
  const MARKET_RING_RADIUS = 392;
  const MAX_MARKET_TICKS = 360;
  const MAX_POSITION_NODES = 12;
  // Only two strategies still have a position cap of their own (the runtime rules): the Crash
  // Rebound basket of 5 and the AI Trader's 10 slots. Since the capital model of 2026-12-19 the
  // other strategies buy as long as usable capital is left, so they have no slot count: their
  // lobe shows how many positions they hold and the ring shows their share of all open positions.
  const SLOT_CAPACITY = Object.freeze({ crash: 5, ai: 10 });
  // A new analysis plays a one-shot scan burst, but only when it is this recent.
  const BURST_MAX_AGE_MS = 3 * 60 * 1000;
  const BURST_DURATION_MS = 9000;
  // A cycle that started longer ago than this is not shown as loading candles: the
  // runtime has most likely stopped without updating its status row.
  const INGESTION_MAX_AGE_MS = 20 * 60 * 1000;

  const statusMap = Object.freeze({
    ACTIVE: Object.freeze({ status: "ACTIVE", color: "#5b9cff", tint: "#7fe3ff", signalCount: 12, signalDuration: 3.2, animated: true }),
    ANALYZING: Object.freeze({ status: "ANALYZING", color: "#7fe3ff", tint: "#5b9cff", signalCount: 24, signalDuration: 2.2, animated: true }),
    IDLE: Object.freeze({ status: "IDLE", color: "#7188a6", tint: "#93a0b8", signalCount: 3, signalDuration: 7.5, animated: true }),
    STOPPED: Object.freeze({ status: "STOPPED", color: "#75808d", tint: "#75808d", signalCount: 0, signalDuration: 0, animated: false }),
    ERROR: Object.freeze({ status: "ERROR", color: "#ff6478", tint: "#ffb547", signalCount: 6, signalDuration: 2.4, animated: true }),
    UNKNOWN: Object.freeze({ status: "UNKNOWN", color: "#75808d", tint: "#75808d", signalCount: 0, signalDuration: 0, animated: false })
  });

  const emergencyMap = Object.freeze({
    NORMAL: Object.freeze({ state: "NORMAL", label: "NORMAL", color: "#3ddc97" }),
    PAUSED: Object.freeze({ state: "PAUSED", label: "PAUSED", color: "#ffb547" }),
    EMERGENCY_STOP: Object.freeze({ state: "EMERGENCY_STOP", label: "EMERGENCY STOP", color: "#ff4d5e" }),
    UNKNOWN: Object.freeze({ state: "UNKNOWN", label: "STATE UNKNOWN", color: "#75808d" })
  });

  // The five active strategies, at fixed places around the core.
  const strategyLobes = Object.freeze([
    Object.freeze({ key: "crash", label: "CRASH REBOUND", sub: "", color: "#f28b6b", angle: -126, distance: 266, family: "-crash-rebound" }),
    Object.freeze({ key: "dip", label: "DEEP DIP", sub: "", color: "#7fb8f0", angle: -54, distance: 266, family: "-deep-dip" }),
    Object.freeze({ key: "squeeze", label: "SQUEEZE BREAKOUT", sub: "", color: "#6fd6b0", angle: 3, distance: 266, family: "-squeeze-breakout" }),
    Object.freeze({ key: "ai", label: "AI TRADER", sub: "LLM", color: "#f2c14e", angle: 90, distance: 266, family: "-ai-trader" }),
    Object.freeze({ key: "pullback", label: "TREND PULLBACK", sub: "", color: "#c3a6f2", angle: 177, distance: 266, family: "-trend-pullback" })
  ]);

  // Buy-watch pill texts the brain accepts, mapped to a short word that fits in a lobe.
  const PILLS = Object.freeze({
    FAR: "FAR",
    WAITING: "WAITING",
    CLOSER: "CLOSER",
    "GETTING CLOSER": "CLOSER",
    CLOSE: "CLOSE",
    BLOCKED: "BLOCKED",
    // Held back by the market phase (RISK-OFF): the strategy is on but opens nothing new.
    PAUSED: "PAUSED",
    INACTIVE: "INACTIVE",
    BUYING: "BUYING",
    // AI Trader only: the model is configured and working, is being asked right now, or is off.
    "AI ACTIVE": "AI ACTIVE",
    THINKING: "THINKING",
    OFF: "OFF",
    "NO DATA": "NO DATA",
    WATCHING: "WATCHING",
    ARMED: "ARMED",
    "CRASH DETECTED": "ARMED",
    TRIGGERED: "BUYING",
    "IN POSITION": "HOLDING",
    HOLDING: "HOLDING"
  });

  function polar(radius, degrees) {
    const radians = degrees * Math.PI / 180;
    return { x: CENTER + radius * Math.cos(radians), y: CENTER + radius * Math.sin(radians) };
  }

  function fixed(value) {
    return Number(value.toFixed(1));
  }

  function point(radius, degrees) {
    const { x, y } = polar(radius, degrees);
    return `${fixed(x)} ${fixed(y)}`;
  }

  function seededRandom(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function angularDistance(a, b) {
    const difference = Math.abs(((a - b) % 360 + 540) % 360 - 180);
    return difference;
  }

  // The market ring is a circle. It stays a function so the ticks, the position nodes and the
  // signal routes all read the same radius.
  function ringRadius() {
    return MARKET_RING_RADIUS;
  }

  const signalRoutes = createSignalRoutes();

  // Circuit traces from the market ring to the core, drawn as PCB-style runs with one
  // jog. They avoid the five lobes. Each route starts outside and ends at the core, so a
  // signal moving along it reads as market data flowing into the brain.
  function createSignalRoutes() {
    const random = seededRandom(20261214);
    const routes = [];
    const count = 60;
    for (let index = 0; index < count; index += 1) {
      const angle = index * (360 / count) + (random() - 0.5) * 3;
      if (strategyLobes.some((lobe) => angularDistance(angle, lobe.angle) < 21)) {
        continue;
      }
      const jogAt = 212 + random() * 70;
      const outer = Math.max(ringRadius(angle) - 20 - random() * 46, jogAt + 50);
      const jog = (random() < 0.5 ? -1 : 1) * (5 + random() * 7);
      const inner = CORE_RADIUS + 34;
      routes.push(`M${point(outer, angle + jog)}L${point(jogAt + 34, angle + jog)}L${point(jogAt, angle)}L${point(inner, angle)}`);
    }
    return Object.freeze(routes);
  }

  function mapAgentStatus(status) {
    const key = typeof status === "string" ? status.trim().toUpperCase() : "";
    return statusMap[key] || statusMap.UNKNOWN;
  }

  function mapEmergencyState(state) {
    const key = typeof state === "string" ? state.trim().toUpperCase() : "";
    return emergencyMap[key] || emergencyMap.UNKNOWN;
  }

  function escapeText(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
    })[character]);
  }

  function clampProgress(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.round(Math.min(100, Math.max(0, number))) : 0;
  }

  function shortSymbol(symbol) {
    return String(symbol || "").toUpperCase().replace(/-EUR$/, "").replace(/[^A-Z0-9]/g, "").slice(0, 6) || "?";
  }

  function hashSymbol(symbol) {
    let hash = 2166136261;
    for (const character of String(symbol)) {
      hash ^= character.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function strategyKeyForVersion(version) {
    const text = String(version || "");
    const lobe = strategyLobes.find((candidate) => text.endsWith(candidate.family));
    return lobe ? lobe.key : null;
  }

  // Normalizes the optional live data the dashboard passes in. Anything invalid is dropped.
  function normalizeTelemetry(telemetry) {
    const source = telemetry && typeof telemetry === "object" ? telemetry : {};
    const strategies = {};
    for (const lobe of strategyLobes) {
      const entry = source.strategies && typeof source.strategies === "object" ? source.strategies[lobe.key] : null;
      const pill = entry && typeof entry.pill === "string" ? entry.pill.trim().toUpperCase() : "";
      // A strategy the operator switched off in Settings: it shows INACTIVE and does nothing.
      const inactive = Boolean(entry) && (entry.inactive === true || pill === "INACTIVE");
      strategies[lobe.key] = {
        progress: inactive ? 0 : entry ? clampProgress(entry.progress) : 0,
        pill: inactive ? "INACTIVE" : Object.hasOwn(PILLS, pill) ? PILLS[pill] : "NO DATA",
        ...(inactive ? { inactive: true } : {}),
        ...(lobe.key === "ai" && !inactive && Number.isFinite(Date.parse(entry?.reviewedAt)) ? { reviewedAt: Date.parse(entry.reviewedAt) } : {})
      };
    }
    const positions = Array.isArray(source.positions) ? source.positions : [];
    const validPositions = positions
      .filter((position) => position && typeof position === "object" && typeof position.symbol === "string");
    // Counted before the node limit below, so a lobe never under-reports what it holds.
    const heldCounts = {};
    for (const position of validPositions) {
      const key = strategyKeyForVersion(position.strategyVersion);
      if (key) {
        heldCounts[key] = (heldCounts[key] ?? 0) + 1;
      }
    }
    const normalizedPositions = validPositions
      .slice(0, MAX_POSITION_NODES)
      .map((position) => {
        const pnl = Number(position.pnlPercent);
        return {
          symbol: position.symbol,
          strategy: strategyKeyForVersion(position.strategyVersion),
          pnlPercent: Number.isFinite(pnl) ? pnl : null
        };
      });
    const marketCount = Number(source.trackedMarkets);
    const lastAnalysisMs = typeof source.lastAnalysisAt === "string" ? Date.parse(source.lastAnalysisAt) : NaN;
    const cycleStartedMs = typeof source.cycleStartedAt === "string" ? Date.parse(source.cycleStartedAt) : NaN;
    return {
      lastAnalysisAt: Number.isFinite(lastAnalysisMs) ? lastAnalysisMs : null,
      cycleStartedAt: Number.isFinite(cycleStartedMs) ? cycleStartedMs : null,
      strategies,
      positions: normalizedPositions,
      heldCounts,
      totalHeld: validPositions.length,
      trackedMarkets: Number.isSafeInteger(marketCount) && marketCount > 0 ? Math.min(marketCount, MAX_MARKET_TICKS) : 0,
      emergency: mapEmergencyState(source.emergencyState)
    };
  }

  // The runtime runs each cycle as: candle ingestion (status ACTIVE), analysis (ANALYZING),
  // then paper trading (ACTIVE). An ACTIVE cycle whose analysis has not yet produced
  // decisions newer than the cycle start is therefore still loading candles.
  function isIngesting(config, telemetry, nowMs) {
    const started = telemetry.cycleStartedAt;
    return config.status === "ACTIVE"
      && started !== null
      && nowMs - started >= -60 * 1000 // tolerate a browser clock running slightly behind
      && nowMs - started <= INGESTION_MAX_AGE_MS
      && (telemetry.lastAnalysisAt === null || telemetry.lastAnalysisAt < started);
  }

  // Spreads position nodes over the ring: start at a stable angle per symbol, then push
  // nodes apart until they are at least 22 degrees from each other.
  // A position sits on the market ring beside the lobe of the strategy that opened it (offsets
  // alternate left and right of the lobe, 15 degrees or more away so its wire is a visible
  // straight line). Positions of a retired strategy are spread by their symbol as before.
  const POSITION_OFFSETS = Object.freeze([15, -15, 30, -30, 45, -45]);

  function placePositions(positions) {
    const perLobe = new Map();
    const placed = [];
    const loose = [];
    for (const position of positions) {
      const lobe = strategyLobes.find((candidate) => candidate.key === position.strategy);
      if (!lobe) {
        loose.push({ ...position, angle: hashSymbol(position.symbol) % 360 });
        continue;
      }
      // Angles whose label would run off the picture (due left or right) or into the ring caption
      // (straight up) are skipped.
      const offsets = POSITION_OFFSETS.filter((offset) => {
        const radians = (lobe.angle + offset) * Math.PI / 180;
        return Math.abs(Math.cos(radians)) <= 0.985 && Math.abs(angularDistance(lobe.angle + offset, -90)) >= 20;
      });
      const used = perLobe.get(lobe.key) ?? 0;
      perLobe.set(lobe.key, used + 1);
      placed.push({ ...position, angle: lobe.angle + offsets[used % offsets.length] });
    }
    // Keep every pair of nodes (and so their labels) at least 16 degrees apart.
    const all = [...placed, ...loose].map((position) => ({ ...position, angle: ((position.angle % 360) + 360) % 360 }));
    all.sort((x, y) => x.angle - y.angle);
    for (let pass = 0; pass < 40; pass += 1) {
      for (let index = 0; index < all.length && all.length > 1; index += 1) {
        const next = all[(index + 1) % all.length];
        let gap = next.angle - all[index].angle;
        if (index === all.length - 1) {
          gap += 360;
        }
        if (gap < 16) {
          const push = (16 - gap) / 2;
          all[index].angle -= push;
          next.angle += push;
        }
      }
    }
    return all.map((position) => ({ ...position, angle: ((position.angle % 360) + 360) % 360 }));
  }

  function createDefs(config) {
    const strategyGradients = strategyLobes.map((lobe) => `
        <radialGradient id="brain-lobe-fill-${lobe.key}" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="${lobe.color}" stop-opacity="0.28"/>
          <stop offset="70%" stop-color="#0b1220" stop-opacity="0.92"/>
          <stop offset="100%" stop-color="#070b14" stop-opacity="1"/>
        </radialGradient>`).join("");
    return `<defs>
        <filter id="brain-soft-glow" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="18"/>
        </filter>
        <radialGradient id="brain-core-fill" cx="50%" cy="42%" r="60%">
          <stop offset="0%" stop-color="${config.color}" stop-opacity="0.55"/>
          <stop offset="55%" stop-color="#0c1526" stop-opacity="0.96"/>
          <stop offset="100%" stop-color="#05080f" stop-opacity="1"/>
        </radialGradient>
        <linearGradient id="brain-gloss" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.2"/>
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
        </linearGradient>
        <radialGradient id="brain-backdrop" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="${config.color}" stop-opacity="0.16"/>
          <stop offset="60%" stop-color="#0a1020" stop-opacity="0.05"/>
          <stop offset="100%" stop-color="#000" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="brain-sweep" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="${config.color}" stop-opacity="0"/>
          <stop offset="100%" stop-color="${config.color}" stop-opacity="0.34"/>
        </linearGradient>
        <pattern id="brain-hazard" width="26" height="26" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="13" height="26" fill="#ff4d5e"/>
          <rect x="13" width="13" height="26" fill="#1a0b10"/>
        </pattern>
        ${strategyGradients}
      </defs>`;
  }

  function createBackdrop() {
    const rings = [170, 240, 330, MARKET_RING_RADIUS + 34]
      .map((radius) => `<circle cx="${CENTER}" cy="${CENTER}" r="${radius}" class="brain-grid-ring"/>`)
      .join("");
    const spokes = [];
    for (let angle = 0; angle < 360; angle += 15) {
      spokes.push(`<path d="M${point(150, angle)}L${point(ringRadius(angle) - 14, angle)}" class="brain-grid-spoke"/>`);
    }
    const random = seededRandom(7);
    const dust = [];
    for (let index = 0; index < 70; index += 1) {
      const radius = 140 + random() * 330;
      const angle = random() * 360;
      const { x, y } = polar(radius, angle);
      dust.push(`<circle cx="${fixed(x)}" cy="${fixed(y)}" r="${fixed(1 + random() * 1.8)}" class="brain-dust"/>`);
    }
    return `<g class="brain-backdrop" aria-hidden="true">
        <circle cx="${CENTER}" cy="${CENTER}" r="${CENTER}" fill="url(#brain-backdrop)"/>
        ${rings}${spokes.join("")}${dust.join("")}
      </g>`;
  }

  function createTraces() {
    const traces = signalRoutes.map((route) => `<path d="${route}" class="brain-trace"/>`).join("");
    const pads = signalRoutes.map((route) => {
      const start = route.slice(1).split("L")[0].split(" ").map(Number);
      return `<circle cx="${start[0]}" cy="${start[1]}" r="5.5" class="brain-trace-pad"/>`;
    }).join("");
    return `<g class="brain-traces" aria-hidden="true">${traces}${pads}</g>`;
  }

  function createDataSignals(config) {
    if (!config.animated || config.signalCount === 0) {
      return "";
    }
    const signals = [];
    for (let index = 0; index < config.signalCount; index += 1) {
      const route = signalRoutes[(index * 7 + 3) % signalRoutes.length];
      const duration = config.signalDuration + (index % 4) * 0.37;
      const delay = -((index * 0.61) % duration);
      signals.push(`<circle r="${index % 5 === 0 ? 7 : 5}" class="brain-signal" style="offset-path: path('${route}'); animation-duration: ${duration.toFixed(2)}s; animation-delay: ${delay.toFixed(2)}s"/>`);
    }
    return `<g class="brain-signals brain-signals--${config.status.toLowerCase()}" aria-hidden="true">${signals.join("")}</g>`;
  }

  function createMarketRing(telemetry, placedPositions, ingesting) {
    const count = telemetry.trackedMarkets;
    const ticks = [];
    if (count > 0) {
      const step = 360 / count;
      for (let index = 0; index < count; index += 1) {
        const angle = index * step;
        const held = placedPositions.some((position) => angularDistance(position.angle, angle) <= step / 2);
        ticks.push(`<path d="M${point(MARKET_RING_RADIUS - 8, angle)}L${point(MARKET_RING_RADIUS + 8, angle)}" class="brain-market-tick${held ? " brain-market-tick--held" : ""}" style="--tick-delay: ${(((angle + 90) % 360) / 360 * 2.2).toFixed(2)}s"/>`);
      }
    }
    const scan = telemetry.lastAnalysisAt === null
      ? ""
      : ` · SCAN ${new Date(telemetry.lastAnalysisAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
    const label = ingesting
      ? `LOADING CANDLES${scan}`
      : `${count > 0 ? `${count} MARKETS` : "MARKETS"}${scan}`;
    return `<g class="brain-market-ring" aria-hidden="true">
        <circle cx="${CENTER}" cy="${CENTER}" r="${MARKET_RING_RADIUS}" class="brain-market-orbit"/>
        ${ingesting ? `<circle cx="${CENTER}" cy="${CENTER}" r="${MARKET_RING_RADIUS - 22}" class="brain-ingest-ring"/>` : ""}
        ${ticks.join("")}
        <text x="${CENTER}" y="72" class="brain-ring-label${ingesting ? " brain-ring-label--ingest" : ""}">${label}</text>
      </g>`;
  }

  // The radar sweep runs continuously while ANALYZING, and during a scan burst for any
  // other running status. STOPPED and UNKNOWN never get it.
  function createSweep(config) {
    if (!config.animated) {
      return "";
    }
    const radius = MARKET_RING_RADIUS;
    return `<circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 20}" class="brain-shockwave" aria-hidden="true"/>
      <g class="brain-sweep" aria-hidden="true">
        <path d="M${CENTER} ${CENTER}L${point(radius, -38)}A${radius} ${radius} 0 0 1 ${point(radius, 0)}Z" fill="url(#brain-sweep)"/>
        <path d="M${CENTER} ${CENTER}L${point(radius, 0)}" class="brain-sweep-edge"/>
      </g>`;
  }

  function lobeCenter(lobe) {
    return polar(lobe.distance, lobe.angle);
  }

  function synapsePath(lobe) {
    const start = polar(CORE_RADIUS + 8, lobe.angle);
    const end = polar(lobe.distance - LOBE_RADIUS - 6, lobe.angle);
    const bend = polar((CORE_RADIUS + lobe.distance - LOBE_RADIUS) / 2, lobe.angle + 9);
    return `M${fixed(start.x)} ${fixed(start.y)}Q${fixed(bend.x)} ${fixed(bend.y)} ${fixed(end.x)} ${fixed(end.y)}`;
  }

  function createLobe(lobe, strategy, config, telemetry, heldCount) {
    const center = lobeCenter(lobe);
    const cx = fixed(center.x);
    const cy = fixed(center.y);
    const inactive = strategy.inactive === true;
    const halted = telemetry.emergency.state === "EMERGENCY_STOP" || telemetry.emergency.state === "PAUSED";
    const hardBlocked = inactive || strategy.pill === "BLOCKED" || halted;
    // Paused by the market phase: dimmed and still, but positions it already holds are still counted.
    const phasePaused = !inactive && strategy.pill === "PAUSED";
    const blocked = hardBlocked || phasePaused;
    const off = !inactive && strategy.pill === "OFF";
    const thinking = !inactive && !off && strategy.pill === "THINKING";
    const buying = !inactive && (strategy.pill === "BUYING" || thinking);
    const paused = telemetry.emergency.state === "PAUSED";
    // While a strategy holds positions the ring shows how many of its slots are in use (8 of 10
    // = 80%), or, for a strategy without a cap, its share of all open positions, instead of the
    // buy closeness; without positions it shows the buy closeness.
    const capacity = SLOT_CAPACITY[lobe.key] ?? null;
    const slotFill = heldCount > 0 && !inactive && !off
      ? Math.min(100, Math.round(heldCount / (capacity ?? Math.max(telemetry.totalHeld, heldCount)) * 100)) : null;
    const progress = hardBlocked ? 0 : phasePaused ? slotFill ?? 0 : slotFill ?? strategy.progress;
    const pulseDuration = (3.4 - 2.6 * progress / 100).toFixed(2);
    const path = synapsePath(lobe);
    const pulses = config.animated && !blocked && !paused
      ? [0, 1, 2].map((index) => `<circle r="6" class="brain-synapse-pulse" style="offset-path: path('${path}'); animation-duration: ${pulseDuration}s; animation-delay: -${(index * pulseDuration / 3).toFixed(2)}s"/>`).join("")
      : "";
    const heldDots = [];
    for (let index = 0; index < Math.min(heldCount, 5); index += 1) {
      const dotX = fixed(center.x - (Math.min(heldCount, 5) - 1) * 9 + index * 18);
      heldDots.push(`<circle cx="${dotX}" cy="${fixed(center.y + 46)}" r="5.5" class="brain-lobe-held"/>`);
    }
    // Names follow the lobe's rim: over the top for the upper lobes, under the bottom for
    // the lower one, so they never cross the core.
    const below = lobe.angle > 0;
    const labelRadius = below ? LOBE_RADIUS + 32 : LOBE_RADIUS + 14;
    const rimX = labelRadius * Math.cos(Math.PI / 9);
    // Both arcs start and end 20 degrees below the lobe's horizontal, so they stay
    // concentric with the lobe: the lower one runs 140 degrees under it, the upper one
    // 220 degrees over the top (a large arc with its endpoints above the center would
    // be drawn on a circle shifted upward, leaving the name skewed off-center).
    const rimY = labelRadius * Math.sin(Math.PI / 9);
    const labelPath = `M${fixed(center.x - rimX)} ${fixed(center.y + rimY)}A${labelRadius} ${labelRadius} 0 ${below ? "0 0" : "1 1"} ${fixed(center.x + rimX)} ${fixed(center.y + rimY)}`;
    const flare = buying && config.animated
      ? `<circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS}" class="brain-lobe-flare"/>`
      : "";
    // A switched-off strategy is crossed out by a diagonal strike through its lobe.
    const strike = inactive
      ? `<path d="M${fixed(center.x - LOBE_RADIUS * 0.72)} ${fixed(center.y - LOBE_RADIUS * 0.72)}L${fixed(center.x + LOBE_RADIUS * 0.72)} ${fixed(center.y + LOBE_RADIUS * 0.72)}" class="brain-lobe-strike"/>`
      : "";
    // AI Trader only: how long ago the model last reviewed the market. A review in the last
    // few minutes leaves a steady (not animated) afterglow so a short run is not missed.
    const reviewAgeMs = lobe.key === "ai" && !inactive && !off && Number.isFinite(strategy.reviewedAt)
      ? Math.max(0, Date.now() - strategy.reviewedAt) : null;
    const fresh = reviewAgeMs !== null && !thinking && reviewAgeMs <= 3 * 60_000;
    const ageText = reviewAgeMs === null ? ""
      : `<text x="${cx}" y="${fixed(center.y - 42)}" class="brain-lobe-age">${reviewAgeMs < 60_000 ? "just now" : reviewAgeMs < 90 * 60_000 ? `${Math.round(reviewAgeMs / 60_000)}m ago` : `${Math.round(reviewAgeMs / 3_600_000)}h ago`}</text>`;
    // A strategy that holds positions reads HOLDING unless it is really buying or being asked
    // right now, so the number (positions held) and the word agree; how close a next buy is stays on
    // the dashboard's buy-watch rows.
    const pillText = heldCount > 0 && !inactive && !off && !blocked
      && !["BUYING", "THINKING", "BLOCKED", "PAUSED"].includes(strategy.pill) ? "HOLDING" : strategy.pill;
    const lobeState = inactive ? "inactive" : off ? "off" : blocked ? "blocked" : thinking ? "thinking" : buying ? "buying" : progress >= 70 ? "close" : "watching";
    // Holding positions: the value reads used/total slots (8/10) for a capped strategy and the
    // plain number of positions otherwise; the AI Trader without positions reads "AI".
    const valueText = slotFill !== null && !hardBlocked
      ? capacity === null
        ? `${heldCount}`
        : `${Math.min(heldCount, capacity)}<tspan class="brain-lobe-unit" dx="2">/${capacity}</tspan>`
      : lobe.key === "ai"
        ? `AI`
        : `${progress}<tspan class="brain-lobe-unit" dx="2">%</tspan>`;
    return `<g class="brain-lobe brain-lobe--${lobe.key} brain-lobe--${lobeState}${fresh ? " brain-lobe--fresh" : ""}" style="--lobe-color: ${lobe.color}">
        <path d="${path}" class="brain-synapse${paused ? " brain-synapse--paused" : ""}${blocked ? " brain-synapse--blocked" : ""}"/>
        ${pulses}
        ${flare}
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS + 10}" class="brain-lobe-aura" filter="url(#brain-soft-glow)"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS}" fill="url(#brain-lobe-fill-${lobe.key})" class="brain-lobe-body"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS + 6}" class="brain-lobe-rim"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS - 12}" class="brain-lobe-track"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS - 12}" class="brain-lobe-progress" pathLength="100" stroke-dasharray="${progress} 100" transform="rotate(-90 ${cx} ${cy})"/>
        <text x="${cx}" y="${fixed(center.y + 4)}" class="brain-lobe-value">${valueText}</text>
        <text x="${cx}" y="${fixed(center.y + 30)}" class="brain-lobe-pill">${escapeText(halted && !inactive ? (telemetry.emergency.state === "PAUSED" ? "PAUSED" : "STOPPED") : pillText)}</text>
        ${ageText}
        ${strike}
        ${heldDots.join("")}
        <path id="brain-lobe-label-${lobe.key}" d="${labelPath}" fill="none"/>
        <text class="brain-lobe-label"><textPath href="#brain-lobe-label-${lobe.key}" startOffset="50%" text-anchor="middle">${lobe.label}${lobe.sub ? `<tspan class="brain-lobe-sub" dx="8">${lobe.sub}</tspan>` : ""}</textPath></text>
      </g>`;
  }

  function createPositions(placedPositions) {
    return placedPositions.map((position) => {
      const lobe = strategyLobes.find((candidate) => candidate.key === position.strategy);
      const color = lobe ? lobe.color : "#c9d4e3";
      const node = polar(MARKET_RING_RADIUS, position.angle);
      const wire = lobe
        ? (() => {
          // A straight line from the node to just outside its own lobe (never touching it).
          const center = polar(lobe.distance, lobe.angle);
          const length = Math.hypot(node.x - center.x, node.y - center.y);
          const reach = (LOBE_RADIUS + 14) / length;
          const end = { x: center.x + (node.x - center.x) * reach, y: center.y + (node.y - center.y) * reach };
          return `<path d="M${fixed(node.x)} ${fixed(node.y)}L${fixed(end.x)} ${fixed(end.y)}" class="brain-position-wire" style="stroke: ${color}; color: ${color}"/>`;
        })()
        : "";
      // Low on the ring (near the bottom of the picture) the text goes beside the node, outwards,
      // instead of under it, so it is never cropped.
      const low = node.y - CENTER > MARKET_RING_RADIUS * 0.7;
      const labelPoint = low
        ? { x: node.x + (node.x >= CENTER ? 26 : -26), y: node.y - 2 }
        : polar(MARKET_RING_RADIUS + 34, position.angle);
      // Near the left and right edge the text is centred under (or over) the node so it never leaves the picture.
      const sideways = !low && Math.abs(labelPoint.x - CENTER) > 360;
      const anchor = low ? (node.x >= CENTER ? "start" : "end")
        : sideways ? "middle" : labelPoint.x < CENTER - 40 ? "end" : labelPoint.x > CENTER + 40 ? "start" : "middle";
      // Text that grows outwards stays inside the part of the picture that is always visible.
      if (anchor === "end") {
        labelPoint.x = Math.max(labelPoint.x, 170);
      } else if (anchor === "start") {
        labelPoint.x = Math.min(labelPoint.x, 830);
      }
      const pnlClass = position.pnlPercent === null ? "" : position.pnlPercent >= 0 ? " brain-pnl--up" : " brain-pnl--down";
      const pnlText = position.pnlPercent === null
        ? ""
        : `${position.pnlPercent >= 0 ? "+" : "−"}${Math.abs(position.pnlPercent).toFixed(1)}%`;
      const verticalShift = low ? 0 : labelPoint.y < CENTER - 300 ? -14 : labelPoint.y > CENTER + 300 ? 18 : sideways ? (labelPoint.y < CENTER ? -28 : 30) : 0;
      return `<g class="brain-position" style="--node-color: ${color}">
          ${wire}
          <circle cx="${fixed(node.x)}" cy="${fixed(node.y)}" r="20" class="brain-position-halo" filter="url(#brain-soft-glow)"/>
          <circle cx="${fixed(node.x)}" cy="${fixed(node.y)}" r="10" class="brain-position-node"/>
          <text x="${fixed(labelPoint.x)}" y="${fixed(labelPoint.y + verticalShift)}" text-anchor="${anchor}" class="brain-position-label">${escapeText(shortSymbol(position.symbol))}</text>
          ${pnlText ? `<text x="${fixed(labelPoint.x)}" y="${fixed(labelPoint.y + verticalShift + 26)}" text-anchor="${anchor}" class="brain-position-pnl${pnlClass}">${pnlText}</text>` : ""}
        </g>`;
    }).join("");
  }

  // A stylised brain: two hemispheres with a central fissure and folds (gyri), drawn in
  // coordinates relative to the core centre. The right half mirrors the left.
  const BRAIN_OUTLINE = "M-3,-64 C-26,-78 -66,-72 -84,-44 C-100,-30 -100,-4 -90,8 C-98,24 -88,44 -70,50 C-62,66 -34,70 -18,58 C-12,62 -6,60 -3,54 Z";
  const BRAIN_FOLDS = Object.freeze([
    "M-72,-40 C-56,-52 -36,-46 -40,-30 C-44,-16 -22,-14 -18,-30",
    "M-86,-6 C-68,-14 -56,0 -66,12 C-74,22 -52,28 -44,14",
    "M-62,36 C-48,26 -34,38 -44,48",
    "M-24,-52 C-14,-40 -26,-30 -16,-18",
    "M-20,20 C-8,14 -8,34 -18,40"
  ]);

  function mirrorPath(path) {
    return path.replace(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g, (match, x, y) => `${-Number(x)},${y}`);
  }

  // The two hemispheres inside the core ring (they stay within CORE_RADIUS): the left in the status colour, the right in
  // its tint (both from the dashboard palette), each with its folds.
  function createMind() {
    const half = (side, mirror) => {
      const outline = mirror ? mirrorPath(BRAIN_OUTLINE) : BRAIN_OUTLINE;
      const folds = BRAIN_FOLDS.map((path) => (mirror ? mirrorPath(path) : path))
        .map((path) => `<path d="${path}" class="brain-mind-fold"/>`).join("");
      return `<g class="brain-mind-half brain-mind-half--${side}"><path d="${outline}" class="brain-mind-outline"/>${folds}</g>`;
    };
    return `<g class="brain-core-mind" transform="translate(${CENTER} ${CENTER}) scale(1.12)" aria-hidden="true">${half("left", false)}${half("right", true)}</g>`;
  }

  // A ring that links the five lobes to each other, with a junction between each pair.
  function createLobeRing() {
    const junctions = strategyLobes.map((lobe, index) => {
      const next = strategyLobes[(index + 1) % strategyLobes.length];
      const mid = lobe.angle + (((next.angle - lobe.angle) % 360 + 360) % 360) / 2;
      const { x, y } = polar(LOBE_RING_RADIUS, mid);
      return `<circle cx="${fixed(x)}" cy="${fixed(y)}" r="5" class="brain-lobe-junction"/>`;
    }).join("");
    return `<g class="brain-lobe-network" aria-hidden="true">
        <circle cx="${CENTER}" cy="${CENTER}" r="${LOBE_RING_RADIUS}" class="brain-lobe-ring"/>
        <circle cx="${CENTER}" cy="${CENTER}" r="${LOBE_RING_RADIUS + 14}" class="brain-lobe-ring brain-lobe-ring--outer"/>
        ${junctions}
      </g>`;
  }

  function createCore(config, telemetry, ingesting) {
    const neurons = [];
    const random = seededRandom(42);
    const nodes = [];
    for (let index = 0; index < 30; index += 1) {
      const radius = 24 + random() * 82;
      const angle = random() * 360;
      nodes.push(polar(radius, angle));
    }
    // Every neuron connects to its two nearest neighbours: a dense but readable network.
    const linked = new Set();
    nodes.forEach((a, index) => {
      nodes
        .map((b, other) => ({ other, distance: Math.hypot(a.x - b.x, a.y - b.y) }))
        .filter(({ other }) => other !== index)
        .sort((left, right) => left.distance - right.distance)
        .slice(0, 2)
        .forEach(({ other }) => {
          const key = index < other ? `${index}-${other}` : `${other}-${index}`;
          if (!linked.has(key)) {
            linked.add(key);
            const b = nodes[other];
            neurons.push(`<path d="M${fixed(a.x)} ${fixed(a.y)}L${fixed(b.x)} ${fixed(b.y)}" class="brain-core-axon"/>`);
          }
        });
    });
    nodes.forEach((node, index) => {
      neurons.push(`<circle cx="${fixed(node.x)}" cy="${fixed(node.y)}" r="${index % 4 === 0 ? 4.5 : 2.8}" class="brain-core-neuron" style="animation-delay: -${(index * 0.37).toFixed(2)}s"/>`);
    });
    const arcs = [0, 120, 240].map((start) => {
      const from = polar(CORE_RADIUS + 18, start);
      const to = polar(CORE_RADIUS + 18, start + 80);
      return `<path d="M${fixed(from.x)} ${fixed(from.y)}A${CORE_RADIUS + 18} ${CORE_RADIUS + 18} 0 0 1 ${fixed(to.x)} ${fixed(to.y)}" class="brain-core-arc"/>`;
    }).join("");
    const emergency = telemetry.emergency;
    const pillWidth = Math.max(110, emergency.label.length * 12 + 40);
    return `<g class="brain-core">
        <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 30}" class="brain-core-aura" filter="url(#brain-soft-glow)"/>
        <g class="brain-core-ticks"><circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 30}" class="brain-core-tickring"/></g>
        <g class="brain-core-arcs">${arcs}</g>
        <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS}" fill="url(#brain-core-fill)" class="brain-core-body"/>
        <ellipse cx="${CENTER}" cy="${CENTER - 64}" rx="${CORE_RADIUS - 30}" ry="${Math.round(CORE_RADIUS * 0.42)}" fill="url(#brain-gloss)" class="brain-core-gloss"/>
        <g class="brain-core-network">${neurons.join("")}</g>
        ${createMind()}
        ${ingesting
          ? `<text x="${CENTER}" y="${CENTER - 36}" class="brain-core-caption brain-core-caption--ingest">CANDLES IN</text>`
          : `<text x="${CENTER}" y="${CENTER - 36}" class="brain-core-caption">AGENT</text>`}
        <text x="${CENTER}" y="${CENTER - 36}" class="brain-core-caption brain-core-caption--scan">NEW SCAN</text>
        <text x="${CENTER}" y="${CENTER + 14}" class="brain-core-status">${config.status}</text>
        <g class="brain-core-emergency" style="--emergency-color: ${emergency.color}">
          <rect x="${CENTER - pillWidth / 2}" y="${CENTER + 38}" width="${pillWidth}" height="36" rx="18" class="brain-core-emergency-pill"/>
          <text x="${CENTER}" y="${CENTER + 63}" class="brain-core-emergency-text">${emergency.label}</text>
        </g>
      </g>`;
  }

  function createEmergencyShield(telemetry) {
    const state = telemetry.emergency.state;
    if (state === "PAUSED") {
      return `<g class="brain-shield brain-shield--paused" aria-hidden="true">
          <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 52}" class="brain-shield-ring"/>
        </g>`;
    }
    if (state === "EMERGENCY_STOP") {
      const octagon = [];
      for (let index = 0; index < 8; index += 1) {
        octagon.push(point(CORE_RADIUS + 62, index * 45 + 22.5));
      }
      return `<g class="brain-shield brain-shield--stop" aria-hidden="true">
          <polygon points="${octagon.join(" ")}" class="brain-shield-octagon"/>
          <polygon points="${octagon.join(" ")}" class="brain-shield-octagon-edge"/>
        </g>`;
    }
    return "";
  }

  function createErrorCracks(config) {
    if (config.status !== "ERROR") {
      return "";
    }
    return `<g class="brain-cracks" aria-hidden="true">
        <path d="M${CENTER - 60} ${CENTER - 98}L${CENTER - 38} ${CENTER - 62}L${CENTER - 54} ${CENTER - 40}L${CENTER - 26} ${CENTER - 12}"/>
        <path d="M${CENTER + 92} ${CENTER + 70}L${CENTER + 64} ${CENTER + 54}L${CENTER + 70} ${CENTER + 30}"/>
      </g>`;
  }

  function createBrainMarkup(status, telemetryInput, { nowMs = Date.now() } = {}) {
    const config = mapAgentStatus(status);
    const telemetry = normalizeTelemetry(telemetryInput);
    const ingesting = isIngesting(config, telemetry, nowMs);
    const placedPositions = placePositions(telemetry.positions);
    const lobes = strategyLobes.map((lobe) => createLobe(
      lobe,
      telemetry.strategies[lobe.key],
      config,
      telemetry,
      telemetry.heldCounts[lobe.key] ?? 0
    )).join("");
    return `<svg class="agent-circuit-art brain-cortex brain-cortex--${config.status.toLowerCase()} brain-emergency--${telemetry.emergency.state.toLowerCase()}${ingesting ? " brain-cortex--ingesting" : ""}" viewBox="0 0 ${SIZE} ${SIZE}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false" style="--status-color: ${config.color}; --tint-color: ${config.tint}">
      ${createDefs(config)}
      ${createBackdrop()}
      ${createSweep(config)}
      ${createTraces()}
      ${createDataSignals(config)}
      ${createMarketRing(telemetry, placedPositions, ingesting)}
      ${createPositions(placedPositions)}
      ${createLobeRing()}
      ${lobes}
      ${createEmergencyShield(telemetry)}
      ${createCore(config, telemetry, ingesting)}
      ${createErrorCracks(config)}
    </svg>`;
  }

  function createUnavailableCircuit() {
    return {
      available: false,
      isAvailable() {
        return false;
      },
      setStatus() {},
      setTelemetry() {},
      dispose() {}
    };
  }

  function createAgentBrain({
    container,
    stateElement = container,
    initialStatus = null,
    initialTelemetry = null,
    now = Date.now,
    setTimeoutImpl = globalThis.setTimeout,
    clearTimeoutImpl = globalThis.clearTimeout
  } = {}) {
    if (!container || typeof container !== "object") {
      return createUnavailableCircuit();
    }

    let disposed = false;
    let currentStatus = mapAgentStatus(initialStatus);
    let currentTelemetry = initialTelemetry;
    let renderedSignature = null;
    let seenAnalysisAt = normalizeTelemetry(initialTelemetry).lastAnalysisAt;
    let burstTimer = null;

    function setBurst(active) {
      if (stateElement && stateElement.dataset) {
        if (active) {
          stateElement.dataset.burst = "analysis";
        } else {
          delete stateElement.dataset.burst;
        }
      }
    }

    function stopBurst() {
      if (burstTimer !== null && typeof clearTimeoutImpl === "function") {
        clearTimeoutImpl(burstTimer);
      }
      burstTimer = null;
      setBurst(false);
    }

    // A burst plays only when a newer analysis arrives while the page is open: the first
    // value seen is a baseline, so opening the dashboard never triggers it.
    function maybeStartBurst(analysisAt) {
      if (analysisAt === null) {
        return;
      }
      const previous = seenAnalysisAt;
      seenAnalysisAt = analysisAt;
      if (previous === null || analysisAt <= previous || !currentStatus.animated
        || now() - analysisAt > BURST_MAX_AGE_MS || typeof setTimeoutImpl !== "function") {
        return;
      }
      stopBurst();
      setBurst(true);
      burstTimer = setTimeoutImpl(() => {
        burstTimer = null;
        setBurst(false);
      }, BURST_DURATION_MS);
    }

    function render() {
      const nowMs = now();
      const normalized = normalizeTelemetry(currentTelemetry);
      const ingesting = isIngesting(currentStatus, normalized, nowMs);
      if (stateElement && stateElement.dataset) {
        if (ingesting) {
          stateElement.dataset.phase = "ingesting";
        } else {
          delete stateElement.dataset.phase;
        }
      }
      const signature = JSON.stringify([currentStatus.status, ingesting, normalized]);
      if (signature === renderedSignature) {
        return;
      }
      container.innerHTML = createBrainMarkup(currentStatus.status, currentTelemetry, { nowMs });
      renderedSignature = signature;
    }

    function assertUsable() {
      if (disposed) {
        throw new Error("Cannot update a disposed Agent Status visualization.");
      }
    }

    function setStatus(status) {
      assertUsable();
      currentStatus = mapAgentStatus(status);
      if (!currentStatus.animated) {
        stopBurst();
      }
      if (stateElement && stateElement.dataset) {
        stateElement.dataset.state = currentStatus.status.toLowerCase();
      }
      if (typeof container.setAttribute === "function") {
        container.setAttribute("aria-label", `Agent circuit visualization; status ${currentStatus.status}`);
      }
      render();
      return currentStatus;
    }

    function setTelemetry(telemetry) {
      assertUsable();
      currentTelemetry = telemetry;
      const normalized = normalizeTelemetry(telemetry);
      if (stateElement && stateElement.dataset) {
        stateElement.dataset.emergency = normalized.emergency.state.toLowerCase();
      }
      render();
      maybeStartBurst(normalized.lastAnalysisAt);
    }

    setStatus(initialStatus);
    return {
      available: true,
      isAvailable() {
        return !disposed;
      },
      setStatus,
      setTelemetry,
      dispose() {
        if (disposed) {
          return;
        }
        stopBurst();
        if (stateElement && stateElement.dataset) {
          delete stateElement.dataset.phase;
        }
        container.innerHTML = "";
        disposed = true;
      }
    };
  }

  return Object.freeze({
    createAgentBrain,
    createBrainMarkup,
    mapAgentStatus,
    mapEmergencyState,
    normalizeTelemetry,
    isIngesting,
    statusMap,
    emergencyMap,
    strategyLobes,
    signalRoutes
  });
});
