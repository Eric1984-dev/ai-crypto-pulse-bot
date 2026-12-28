// Agent Brain (Neural HUD): a status-driven vector "neural cortex", drawn as a brain: two hemispheres with a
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
  const CORE_RADIUS = 140;
  const LOBE_RADIUS = 70;
  const LOBE_RING_RADIUS = 226;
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
    ACTIVE: Object.freeze({ status: "ACTIVE", color: "#a98bff", tint: "#ffc978", signalCount: 12, signalDuration: 3.2, animated: true }),
    ANALYZING: Object.freeze({ status: "ANALYZING", color: "#7cc4ff", tint: "#c9a8ff", signalCount: 24, signalDuration: 2.2, animated: true }),
    IDLE: Object.freeze({ status: "IDLE", color: "#9aa6d6", tint: "#b7a8e8", signalCount: 3, signalDuration: 7.5, animated: true }),
    STOPPED: Object.freeze({ status: "STOPPED", color: "#8590a0", tint: "#8590a0", signalCount: 0, signalDuration: 0, animated: false }),
    ERROR: Object.freeze({ status: "ERROR", color: "#ff7aa8", tint: "#ffc978", signalCount: 6, signalDuration: 2.4, animated: true }),
    UNKNOWN: Object.freeze({ status: "UNKNOWN", color: "#8590a0", tint: "#8590a0", signalCount: 0, signalDuration: 0, animated: false })
  });

  const emergencyMap = Object.freeze({
    NORMAL: Object.freeze({ state: "NORMAL", label: "NORMAL", color: "#7fdcbc" }),
    PAUSED: Object.freeze({ state: "PAUSED", label: "PAUSED", color: "#e8c38a" }),
    EMERGENCY_STOP: Object.freeze({ state: "EMERGENCY_STOP", label: "EMERGENCY STOP", color: "#ee8a98" }),
    UNKNOWN: Object.freeze({ state: "UNKNOWN", label: "STATE UNKNOWN", color: "#8590a0" })
  });

  // The five active strategies, at fixed places around the core.
  const strategyLobes = Object.freeze([
    Object.freeze({ key: "crash", label: "Crash Rebound", sub: "", color: "#ff9f86", angle: -126, distance: 296, family: "-crash-rebound" }),
    Object.freeze({ key: "dip", label: "Deep Dip", sub: "", color: "#86b8ff", angle: -54, distance: 296, family: "-deep-dip" }),
    Object.freeze({ key: "squeeze", label: "Squeeze Breakout", sub: "", color: "#7fe6c8", angle: 16, distance: 296, family: "-squeeze-breakout" }),
    Object.freeze({ key: "ai", label: "AI Trader", sub: "LLM", color: "#efbf4a", angle: 90, distance: 312, family: "-ai-trader" }),
    Object.freeze({ key: "pullback", label: "Trend Pullback", sub: "", color: "#c5a8ff", angle: 164, distance: 296, family: "-trend-pullback" })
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

  // ---------------------------------------------------------------------------------------------
  // Visual layer (v2 "Neural HUD"). Everything below only turns telemetry into SVG markup; every
  // movement is a CSS animation that exists only under .brain-cortex--active / --analyzing /
  // --idle / --error (see css/agent-brain.css). STOPPED and UNKNOWN render no moving parts.
  // ---------------------------------------------------------------------------------------------
  const STATUS_COLORS = Object.freeze({ cyan: "#5eead4", violet: "#a78bfa" });

  // Small line glyphs (24 x 24 box around 0,0) for the five strategies.
  const GLYPHS = Object.freeze({
    crash: "M-10,-9 L-3,5 Q0,10 3,5 L10,-9",
    dip: "M0,-10 L0,4 M-6,-2 L0,4 L6,-2 M-9,9 L9,9",
    pullback: "M-10,8 L-3,-3 L1,2 L10,-9",
    squeeze: "M-10,-9 L-3,-2 M-10,9 L-3,2 M10,-9 L3,-2 M10,9 L3,2 M-3,0 L3,0",
    ai: "M0,-11 L2.6,-2.6 L11,0 L2.6,2.6 L0,11 L-2.6,2.6 L-11,0 L-2.6,-2.6 Z"
  });

  // A constellation brain: two hemispheres, neurons placed with a seeded random, linked to their
  // nearest neighbours. Built once; the same picture is reused for every render.
  const NEURON_BRAIN = (() => {
    const random = seededRandom(7741);
    const left = [];
    let guard = 0;
    while (left.length < 30 && guard < 4000) {
      guard += 1;
      const x = -98 + random() * 94;
      const y = -72 + random() * 136;
      const nx = (x + 48) / 51;
      const ny = (y + 4) / 68;
      if (nx * nx + ny * ny > 0.92 || x > -5) {
        continue;
      }
      if (left.some((other) => Math.hypot(other.x - x, other.y - y) < 17)) {
        continue;
      }
      left.push({ x, y });
    }
    const nodes = [];
    left.forEach((node) => {
      nodes.push({ x: fixed(node.x), y: fixed(node.y) });
      nodes.push({ x: fixed(-node.x + (random() - 0.5) * 3), y: fixed(node.y + (random() - 0.5) * 3) });
    });
    const edges = [];
    const seen = new Set();
    nodes.forEach((a, index) => {
      nodes
        .map((b, other) => ({ other, distance: Math.hypot(a.x - b.x, a.y - b.y) }))
        .filter(({ other, distance }) => other !== index && distance < 48)
        .sort((x, y) => x.distance - y.distance)
        .slice(0, 3)
        .forEach(({ other }) => {
          const key = index < other ? `${index}-${other}` : `${other}-${index}`;
          if (!seen.has(key)) {
            seen.add(key);
            edges.push([index, other]);
          }
        });
    });
    return Object.freeze({ nodes, edges });
  })();

  const NEURON_PULSE_EDGES = Object.freeze(
    NEURON_BRAIN.edges.filter((edge, index) => index % 5 === 0).slice(0, 16)
  );

  const ORBITS = Object.freeze([[330, 104, -22, 17], [356, 120, 26, 23]]);

  function createDefs(config) {
    const progressGradients = strategyLobes.map((lobe) => `
        <linearGradient id="bv2-prog-${lobe.key}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${lobe.color}"/>
          <stop offset="100%" stop-color="${lobe.color}"/>
        </linearGradient>
        <radialGradient id="bv2-orb-${lobe.key}" cx="38%" cy="30%" r="80%">
          <stop offset="0%" stop-color="${lobe.color}" stop-opacity="0.34"/>
          <stop offset="55%" stop-color="#0b1020" stop-opacity="0.94"/>
          <stop offset="100%" stop-color="#05070f" stop-opacity="1"/>
        </radialGradient>`).join("");
    return `<defs>
        <radialGradient id="bv2-bead" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="#ffffff"/><stop offset="0.3" stop-color="#f0b8ff"/><stop offset="0.7" stop-color="#b02cff"/><stop offset="1" stop-color="#6a10d6"/></radialGradient>
        <linearGradient id="bv2-shine" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd9ff"/><stop offset="0.35" stop-color="#c04bff"/><stop offset="0.7" stop-color="#ff7ae8"/><stop offset="1" stop-color="#9a5bff"/></linearGradient>
        <filter id="bv2-blur" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="16"/></filter>
        <clipPath id="bv2-core-clip"><circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS}"/></clipPath>
        <filter id="bv2-plasma" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="26"/></filter>
        <radialGradient id="bv2-core-fill" cx="50%" cy="44%" r="64%">
          <stop offset="0%" stop-color="#5b40bd"/>
          <stop offset="55%" stop-color="#34237c"/>
          <stop offset="100%" stop-color="#130e36"/>
        </radialGradient>
        <radialGradient id="bv2-vignette" cx="50%" cy="46%" r="62%">
          <stop offset="55%" stop-color="#030614" stop-opacity="0"/>
          <stop offset="100%" stop-color="#030614" stop-opacity="0.4"/>
        </radialGradient>
        <linearGradient id="bv2-rimspin" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
          <stop offset="35%" stop-color="${config.color}" stop-opacity="0.9"/>
          <stop offset="70%" stop-color="${config.tint}" stop-opacity="0.08"/>
          <stop offset="100%" stop-color="${config.color}" stop-opacity="0.5"/>
        </linearGradient>
        <filter id="bv2-blur-s" x="-100%" y="-300%" width="300%" height="700%"><feGaussianBlur stdDeviation="7"/></filter>
        ${ORBITS.map(([rx, ry, tilt], index) => `<clipPath id="bv2-front-${index}"><rect x="-300" y="${CENTER}" width="1600" height="900" transform="rotate(${tilt} ${CENTER} ${CENTER})"/></clipPath><clipPath id="bv2-back-${index}"><rect x="-300" y="-400" width="1600" height="${CENTER + 400}" transform="rotate(${tilt} ${CENTER} ${CENTER})"/></clipPath>`).join("")}
        <filter id="bv2-glow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="5" result="b"/>
          <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
        <radialGradient id="bv2-nebula" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="${config.color}" stop-opacity="0.22"/>
          <stop offset="45%" stop-color="#6d5dfc" stop-opacity="0.07"/>
          <stop offset="100%" stop-color="#000" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="bv2-core" cx="42%" cy="34%" r="78%">
          <stop offset="0%" stop-color="${config.color}" stop-opacity="0.55"/>
          <stop offset="38%" stop-color="#1b2a6b" stop-opacity="0.92"/>
          <stop offset="100%" stop-color="#070a1c" stop-opacity="1"/>
        </radialGradient>
        <linearGradient id="bv2-rim" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${config.color}"/>
          <stop offset="100%" stop-color="${config.tint}" stop-opacity="0.35"/>
        </linearGradient>
        <linearGradient id="bv2-sweep" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="${config.color}" stop-opacity="0"/>
          <stop offset="100%" stop-color="${config.color}" stop-opacity="0.34"/>
        </linearGradient>
        <linearGradient id="bv2-gloss" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fff" stop-opacity="0.2"/>
          <stop offset="100%" stop-color="#fff" stop-opacity="0"/>
        </linearGradient>
        ${progressGradients}
      </defs>`;
  }

  function createBackdrop() {
    const random = seededRandom(99);
    const stars = [];
    for (let index = 0; index < 70; index += 1) {
      const radius = 120 + random() * 380;
      const angle = random() * 360;
      const { x, y } = polar(radius, angle);
      stars.push(`<circle cx="${fixed(x)}" cy="${fixed(y)}" r="${(0.8 + random() * 1.6).toFixed(1)}" class="brain-star" style="--star-delay: -${(random() * 6).toFixed(2)}s"/>`);
    }
    const spokes = [];
    for (let index = 0; index < 48; index += 1) {
      spokes.push(`M${point(CORE_RADIUS + 70, index * 7.5)}L${point(MARKET_RING_RADIUS - 26, index * 7.5)}`);
    }
    return `<g class="brain-backdrop" aria-hidden="true">
        <circle cx="${CENTER}" cy="${CENTER}" r="490" fill="url(#bv2-nebula)"/>
        <circle cx="${CENTER}" cy="${CENTER}" r="${MARKET_RING_RADIUS - 26}" class="brain-grid-ring"/>
        <circle cx="${CENTER}" cy="${CENTER}" r="340" class="brain-grid-ring"/>
        <circle cx="${CENTER}" cy="${CENTER}" r="${LOBE_RING_RADIUS + 70}" class="brain-grid-ring brain-grid-ring--dash"/>
        <path d="${spokes.join("")}" class="brain-grid-spoke"/>
        ${stars.join("")}
        ${createOrbits()}
      </g>`;
  }

  // Two tilted orbits around the core with a light riding on each (the lights only move while running).
  function orbitPath(rx, ry, tilt) {
    const rad = tilt * Math.PI / 180;
    const dx = rx * Math.cos(rad);
    const dy = rx * Math.sin(rad);
    const a = `${fixed(CENTER + dx)} ${fixed(CENTER + dy)}`;
    const b = `${fixed(CENTER - dx)} ${fixed(CENTER - dy)}`;
    return `M${a}A${rx} ${ry} ${tilt} 1 1 ${b}A${rx} ${ry} ${tilt} 1 1 ${a}`;
  }

  // Back half of each orbit (behind the core) and front half (in front of it): the light that rides
  // the orbit really passes behind and in front of the sphere.
  function createOrbits() {
    return ORBITS.map(([rx, ry, tilt, seconds], index) => {
      const path = orbitPath(rx, ry, tilt);
      return `<path d="${path}" class="brain-orbit-line" clip-path="url(#bv2-back-${index})"/><circle r="5" class="brain-orbit-dot brain-orbit-dot--back" clip-path="url(#bv2-back-${index})" style="offset-path: path('${path}'); animation-duration: ${seconds}s; animation-delay: -${index * 7}s"/>`;
    }).join("");
  }

  function createOrbitsFront() {
    return `<g class="brain-orbits-front" aria-hidden="true">${ORBITS.map(([rx, ry, tilt, seconds], index) => {
      const path = orbitPath(rx, ry, tilt);
      return `<path d="${path}" class="brain-orbit-line brain-orbit-line--front" clip-path="url(#bv2-front-${index})"/><circle r="7.5" class="brain-orbit-dot brain-orbit-dot--front" clip-path="url(#bv2-front-${index})" style="offset-path: path('${path}'); animation-duration: ${seconds}s; animation-delay: -${index * 7}s"/>`;
    }).join("")}</g>`;
  }

  // PCB-style data lines from the market ring to the core, with a light packet running along each.
  function createTraces(config) {
    const traces = signalRoutes.map((route) => `<path d="${route}" class="brain-trace"/>`).join("");
    const packets = config.animated
      ? signalRoutes.filter((route, index) => index < config.signalCount).map((route, index) =>
        `<circle r="4" class="brain-packet" style="offset-path: path('${route}'); animation-duration: ${config.signalDuration}s; animation-delay: -${((index * 0.61) % config.signalDuration).toFixed(2)}s"/>`).join("")
      : "";
    return `<g class="brain-traces" aria-hidden="true">${traces}${packets}</g>`;
  }

  function createMarketRing(telemetry, placedPositions, ingesting) {
    const count = telemetry.trackedMarkets;
    const ticks = [];
    const random = seededRandom(31337);
    if (count > 0) {
      const step = 360 / count;
      for (let index = 0; index < count; index += 1) {
        const angle = index * step;
        const heldPosition = placedPositions.find((position) => angularDistance(position.angle, angle) <= step / 2);
        const heldLobe = heldPosition ? strategyLobes.find((lobe) => lobe.key === heldPosition.strategy) : null;
        const length = 7 + random() * 15;
        const hue = Math.round(252 + ((angle / 360) * 88));
        const stroke = `hsl(${hue} 82% 64%)`;
        ticks.push(`<path d="M${point(MARKET_RING_RADIUS - 6, angle)}L${point(MARKET_RING_RADIUS - 6 + length, angle)}" class="brain-market-tick" style="stroke: ${stroke}; --tick-delay: ${(((angle + 90) % 360) / 360 * 2.4).toFixed(2)}s"/>`);
      }
    }
    const scan = telemetry.lastAnalysisAt === null
      ? ""
      : ` · SCAN ${new Date(telemetry.lastAnalysisAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
    const label = ingesting
      ? `LOADING CANDLES${scan}`
      : `${count > 0 ? `${count} MARKETS` : "MARKETS"}${scan}`;
    const ripples = ingesting
      ? [0, 1, 2].map((index) => `<circle cx="${CENTER}" cy="${CENTER}" r="${MARKET_RING_RADIUS - 10}" class="brain-ingest-ripple" style="animation-delay: -${index * 1.1}s"/>`).join("")
      : "";
    return `<g class="brain-market-ring" aria-hidden="true">
        <circle cx="${CENTER}" cy="${CENTER}" r="${MARKET_RING_RADIUS - 12}" class="brain-market-orbit"/>
        ${ripples}
        ${ingesting ? `<circle cx="${CENTER}" cy="${CENTER}" r="${MARKET_RING_RADIUS + 4}" class="brain-ingest-ring" pathLength="100"/><circle cx="${CENTER}" cy="${CENTER}" r="${MARKET_RING_RADIUS + 4}" class="brain-ingest-ring brain-ingest-ring--b" pathLength="100"/>` : ""}
        ${ticks.join("")}
        <text x="40" y="62" class="brain-ring-label${ingesting ? " brain-ring-label--ingest" : ""}">${label}</text>
      </g>`;
  }

  function createSweep(config) {
    if (!config.animated) {
      return "";
    }
    const radius = MARKET_RING_RADIUS;
    return `<circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 20}" class="brain-shockwave" aria-hidden="true"/>
      <g class="brain-sweep" aria-hidden="true">
        <path d="M${CENTER} ${CENTER}L${point(radius, -46)}A${radius} ${radius} 0 0 1 ${point(radius, 0)}Z" fill="url(#bv2-sweep)"/>
        <path d="M${CENTER} ${CENTER}L${point(radius, 0)}" class="brain-sweep-edge"/>
      </g>`;
  }

  function lobeCenter(lobe) {
    return polar(lobe.distance, lobe.angle);
  }

  function synapsePath(lobe) {
    const start = polar(CORE_RADIUS + 14, lobe.angle);
    const end = polar(lobe.distance - LOBE_RADIUS - 20, lobe.angle);
    const bend = polar((CORE_RADIUS + lobe.distance - LOBE_RADIUS) / 2, lobe.angle + 11);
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
    // With positions the ring shows slot use (capped strategies) or the share of all open
    // positions; without positions it shows the closeness of the next buy.
    const capacity = SLOT_CAPACITY[lobe.key] ?? null;
    const slotFill = heldCount > 0 && !inactive && !off
      ? Math.min(100, Math.round(heldCount / (capacity ?? Math.max(telemetry.totalHeld, heldCount)) * 100)) : null;
    const progress = hardBlocked ? 0 : phasePaused ? slotFill ?? 0 : slotFill ?? strategy.progress;
    const pulseDuration = (3.6 - 2.7 * progress / 100).toFixed(2);
    const path = synapsePath(lobe);
    const pulses = config.animated && !blocked && !paused
      ? [0, 1, 2].map((index) => `<circle r="5" class="brain-synapse-pulse" style="offset-path: path('${path}'); animation-duration: ${pulseDuration}s; animation-delay: -${(index * pulseDuration / 3).toFixed(2)}s"/>`).join("")
      : "";
    const heldDots = [];
    for (let index = 0; index < Math.min(heldCount, 6); index += 1) {
      const dotX = fixed(center.x - (Math.min(heldCount, 6) - 1) * 8 + index * 16);
      heldDots.push(`<circle cx="${dotX}" cy="${fixed(center.y + LOBE_RADIUS + 34)}" r="4.5" class="brain-lobe-held"/>`);
    }
    const flare = buying && config.animated
      ? `<circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS + 6}" class="brain-lobe-flare"/><circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS + 6}" class="brain-lobe-flare brain-lobe-flare--late"/>`
      : "";
    const thinkingOrbit = thinking && config.animated
      ? `<g class="brain-lobe-orbit" style="transform-origin: ${cx}px ${cy}px"><circle cx="${cx}" cy="${fixed(center.y - LOBE_RADIUS - 24)}" r="5" class="brain-lobe-orbit-dot"/><circle cx="${cx}" cy="${fixed(center.y + LOBE_RADIUS + 24)}" r="3.5" class="brain-lobe-orbit-dot"/></g>`
      : "";
    const strike = inactive
      ? `<path d="M${fixed(center.x - LOBE_RADIUS * 0.7)} ${fixed(center.y - LOBE_RADIUS * 0.7)}L${fixed(center.x + LOBE_RADIUS * 0.7)} ${fixed(center.y + LOBE_RADIUS * 0.7)}" class="brain-lobe-strike"/>`
      : "";
    const reviewAgeMs = lobe.key === "ai" && !inactive && !off && Number.isFinite(strategy.reviewedAt)
      ? Math.max(0, Date.now() - strategy.reviewedAt) : null;
    const fresh = reviewAgeMs !== null && !thinking && reviewAgeMs <= 3 * 60_000;
    const ageText = reviewAgeMs === null ? ""
      : `<text x="${cx}" y="${fixed(center.y - 12)}" class="brain-lobe-age">${reviewAgeMs < 60_000 ? "just now" : reviewAgeMs < 90 * 60_000 ? `${Math.round(reviewAgeMs / 60_000)}m ago` : `${Math.round(reviewAgeMs / 3_600_000)}h ago`}</text>`;
    const pillText = heldCount > 0 && !inactive && !off && !blocked
      && !["BUYING", "THINKING", "BLOCKED", "PAUSED"].includes(strategy.pill) ? "HOLDING" : strategy.pill;
    const lobeState = inactive ? "inactive" : off ? "off" : blocked ? "blocked" : thinking ? "thinking" : buying ? "buying" : progress >= 70 ? "close" : "watching";
    const valueText = slotFill !== null && !hardBlocked
      ? capacity === null
        ? `${heldCount}`
        : `${Math.min(heldCount, capacity)}<tspan class="brain-lobe-unit" dx="2">/${capacity}</tspan>`
      : lobe.key === "ai"
        ? `AI`
        : `${progress}<tspan class="brain-lobe-unit" dx="2">%</tspan>`;
    const label = `${lobe.label}${lobe.sub ? ` ${lobe.sub}` : ""}`.toUpperCase();
    const chipWidth = Math.round(label.length * 12.6 + 34);
    const chipDx = { crash: -64, pullback: -64, dip: 50, squeeze: 50, ai: 94 }[lobe.key] ?? 0;
    const chipDy = lobe.key === "ai" ? 20 : 0;
    const chipWidthMid = Math.round(label.length * 15.4 + 36);
    const chipWidthLarge = Math.round(label.length * 18.2 + 38);
    const chipY = fixed(center.y - LOBE_RADIUS - 52 + chipDy);
    const trackRadius = LOBE_RADIUS + 13;
    return `<g class="brain-lobe brain-lobe--${lobe.key} brain-lobe--${lobeState}${fresh ? " brain-lobe--fresh" : ""}" style="--lobe-color: ${lobe.color}; --lx: ${cx}px; --ly: ${cy}px">
        <path d="${path}" class="brain-synapse${paused ? " brain-synapse--paused" : ""}${blocked ? " brain-synapse--blocked" : ""}"/>
        ${pulses}
        ${flare}
        <ellipse cx="${cx}" cy="${fixed(center.y + LOBE_RADIUS + 26)}" rx="${LOBE_RADIUS - 8}" ry="11" class="brain-lobe-shadow" filter="url(#bv2-blur-s)"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS + 18}" class="brain-lobe-aura" filter="url(#bv2-blur)"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS}" fill="url(#bv2-orb-${lobe.key})" class="brain-lobe-body"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS}" class="brain-lobe-rim"/>
        <ellipse cx="${fixed(center.x - 8)}" cy="${fixed(center.y - 38)}" rx="${LOBE_RADIUS - 24}" ry="${Math.round(LOBE_RADIUS * 0.34)}" fill="url(#bv2-gloss)" class="brain-lobe-gloss"/>
        <circle cx="${cx}" cy="${cy}" r="${trackRadius}" class="brain-lobe-track"/>
        <circle cx="${cx}" cy="${cy}" r="${trackRadius}" class="brain-lobe-progress" stroke="url(#bv2-prog-${lobe.key})" pathLength="100" stroke-dasharray="${progress} 100" transform="rotate(-90 ${cx} ${cy})"/>
        <g transform="translate(${cx} ${fixed(center.y - (ageText ? 42 : 26))}) scale(${ageText ? 0.9 : 1.05})" class="brain-lobe-glyph"><path d="${GLYPHS[lobe.key]}"/></g>
        <text x="${cx}" y="${fixed(center.y + (ageText ? 26 : 20))}" class="brain-lobe-value">${valueText}</text>
        <text x="${cx}" y="${fixed(center.y + (ageText ? 50 : 44))}" class="brain-lobe-pill">${escapeText(halted && !inactive ? (telemetry.emergency.state === "PAUSED" ? "PAUSED" : "STOPPED") : pillText)}</text>
        ${thinkingOrbit}
        ${strike}
        ${heldDots.join("")}
        ${ageText}
        <g class="brain-lobe-chip">
          <rect x="${fixed(center.x + chipDx - chipWidth / 2)}" y="${fixed(center.y - LOBE_RADIUS - 74 + chipDy)}" width="${chipWidth}" height="36" rx="18"/>
          <rect x="${fixed(center.x + chipDx - chipWidthMid / 2)}" y="${fixed(center.y - LOBE_RADIUS - 74 + chipDy)}" width="${chipWidthMid}" height="40" rx="20" class="brain-chip-bg brain-chip-bg--mid"/>
          <rect x="${fixed(center.x + chipDx - chipWidthLarge / 2)}" y="${fixed(center.y - LOBE_RADIUS - 76 + chipDy)}" width="${chipWidthLarge}" height="44" rx="22" class="brain-chip-bg brain-chip-bg--large"/>
          <text x="${fixed(Number(cx) + chipDx)}" y="${fixed(Number(chipY) + 0.5)}">${escapeText(label)}</text>
        </g>
      </g>`;
  }

  function createPositions(placedPositions) {
    return placedPositions.map((position) => {
      const lobe = strategyLobes.find((candidate) => candidate.key === position.strategy);
      const color = lobe ? lobe.color : "#cfd9ee";
      const node = polar(MARKET_RING_RADIUS + 34, position.angle);
      const wire = lobe
        ? (() => {
          const center = polar(lobe.distance, lobe.angle);
          const length = Math.hypot(node.x - center.x, node.y - center.y);
          const reach = (LOBE_RADIUS + 22) / length;
          const end = { x: center.x + (node.x - center.x) * reach, y: center.y + (node.y - center.y) * reach };
          const route = `M${fixed(end.x)} ${fixed(end.y)}L${fixed(node.x)} ${fixed(node.y)}`;
          return `<path d="${route}" class="brain-position-wire-glow" style="stroke: ${color}"/><path d="${route}" class="brain-position-wire" style="stroke: ${color}; color: ${color}"/><circle r="3.4" class="brain-position-packet" style="fill: ${color}; offset-path: path('${route}')"/>`;
        })()
        : "";
      const low = node.y - CENTER > MARKET_RING_RADIUS * 0.75;
      const labelPoint = low
        ? { x: node.x + (node.x >= CENTER ? 26 : -26), y: node.y + 2 }
        : polar(MARKET_RING_RADIUS + 66, position.angle);
      const sideways = !low && Math.abs(labelPoint.x - CENTER) > 360;
      const anchor = low ? (node.x >= CENTER ? "start" : "end")
        : sideways ? "middle" : labelPoint.x < CENTER - 40 ? "end" : labelPoint.x > CENTER + 40 ? "start" : "middle";
      if (anchor === "end") {
        labelPoint.x = Math.max(labelPoint.x, 150);
      } else if (anchor === "start") {
        labelPoint.x = Math.min(labelPoint.x, 850);
      }
      const pnlClass = position.pnlPercent === null ? "" : position.pnlPercent >= 0 ? " brain-pnl--up" : " brain-pnl--down";
      const pnlText = position.pnlPercent === null
        ? ""
        : `${position.pnlPercent >= 0 ? "+" : "−"}${Math.abs(position.pnlPercent).toFixed(1)}%`;
      const verticalShift = low ? 0 : labelPoint.y < CENTER - 300 ? -10 : labelPoint.y > CENTER + 300 ? 16 : sideways ? (labelPoint.y < CENTER ? -26 : 28) : 0;
      return `<g class="brain-position${position.pnlPercent !== null && position.pnlPercent < 0 ? " brain-position--down" : ""}" style="--node-color: ${color}">
          ${wire}
          <circle cx="${fixed(node.x)}" cy="${fixed(node.y)}" r="22" class="brain-position-halo" filter="url(#bv2-blur)"/>
          <circle cx="${fixed(node.x)}" cy="${fixed(node.y)}" r="9.5" class="brain-position-node"/>
          <circle cx="${fixed(node.x)}" cy="${fixed(node.y)}" r="15" class="brain-position-ring"/>
          <text x="${fixed(labelPoint.x)}" y="${fixed(labelPoint.y + verticalShift)}" text-anchor="${anchor}" class="brain-position-label">${escapeText(shortSymbol(position.symbol))}</text>
          ${pnlText ? `<text x="${fixed(labelPoint.x)}" y="${fixed(labelPoint.y + verticalShift + 26)}" text-anchor="${anchor}" class="brain-position-pnl${pnlClass}">${pnlText}</text>` : ""}
        </g>`;
    }).join("");
  }

  // Two arcs of light that link the five lobes to each other.
  function createLobeRing() {
    const junctions = strategyLobes.map((lobe, index) => {
      const next = strategyLobes[(index + 1) % strategyLobes.length];
      const mid = lobe.angle + (((next.angle - lobe.angle) % 360 + 360) % 360) / 2;
      const { x, y } = polar(LOBE_RING_RADIUS, mid);
      return `<circle cx="${fixed(x)}" cy="${fixed(y)}" r="4.5" class="brain-lobe-junction"/>`;
    }).join("");
    return `<g class="brain-lobe-network" aria-hidden="true">
        <circle cx="${CENTER}" cy="${CENTER}" r="${LOBE_RING_RADIUS}" class="brain-lobe-ring"/>
        <circle cx="${CENTER}" cy="${CENTER}" r="${LOBE_RING_RADIUS + 12}" class="brain-lobe-ring brain-lobe-ring--outer"/>
        ${junctions}
      </g>`;
  }

  function createNeuronBrain() {
    const { nodes, edges } = NEURON_BRAIN;
    const lines = edges.map(([a, b]) => `M${nodes[a].x} ${nodes[a].y}L${nodes[b].x} ${nodes[b].y}`).join("");
    const dots = nodes.map((node, index) =>
      `<circle cx="${node.x}" cy="${node.y}" r="${index % 5 === 0 ? 3.6 : 2.3}" class="brain-neuron" style="animation-delay: -${((index * 0.43) % 4).toFixed(2)}s"/>`).join("");
    const pulses = NEURON_PULSE_EDGES.map(([a, b], index) => {
      const route = `M${nodes[a].x} ${nodes[a].y}L${nodes[b].x} ${nodes[b].y}`;
      return `<circle r="2.6" class="brain-neuron-pulse" style="offset-path: path('${route}'); animation-delay: -${((index * 0.37) % 2.4).toFixed(2)}s"/>`;
    }).join("");
    return `<g class="brain-mind" transform="translate(${CENTER} ${CENTER - 30}) scale(1.0)" aria-hidden="true">
        <path d="${BRAIN_OUTLINE}" class="brain-mind-outline"/>
        <path d="${mirrorPath(BRAIN_OUTLINE)}" class="brain-mind-outline"/>
        ${BRAIN_FOLDS.map((fold) => `<path d="${fold}" class="brain-mind-fold"/><path d="${mirrorPath(fold)}" class="brain-mind-fold"/>`).join("")}
        <path d="${lines}" class="brain-axon-glow"/>
        <path d="${lines}" class="brain-axon"/>
        ${dots}
        ${pulses}
      </g>`;
  }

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

  function createCore(config, telemetry, ingesting) {
    const emergency = telemetry.emergency;
    // The emergency state pill sits centred above the core sphere.
    const EMERGENCY_DX = 0;
    const EMERGENCY_DY = 0;
    const pillWidth = Math.max(130, emergency.label.length * 12 + 44);
    const ticks = [];
    for (let index = 0; index < 120; index += 1) {
      const long = index % 5 === 0;
      ticks.push(`M${point(CORE_RADIUS + 40 - (long ? 7 : 0), index * 3)}L${point(CORE_RADIUS + 48, index * 3)}`);
    }
    const arcs = [0, 120, 240].map((start) => {
      const radius = CORE_RADIUS + 22;
      return `<path d="M${point(radius, start + 8)}A${radius} ${radius} 0 0 1 ${point(radius, start + 92)}" class="brain-core-arc"/>`;
    }).join("");
    const caption = ingesting ? "CANDLES IN" : "AGENT";
    return `<g class="brain-core">
        <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 36}" class="brain-core-aura" filter="url(#bv2-blur)"/>
        <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 2}" class="brain-core-ripple"/><circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 2}" class="brain-core-ripple brain-core-ripple--late"/>
        <g class="brain-core-ticks"><path d="${ticks.join("")}" class="brain-core-tickpath"/></g>
        <g class="brain-core-arcs">${arcs}</g>
        <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 12}" class="brain-core-dash"/>
        <g clip-path="url(#bv2-core-clip)" class="brain-core-body">
          <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS}" fill="url(#bv2-core-fill)"/>
          <g class="brain-plasma" filter="url(#bv2-plasma)">
            <circle class="brain-plasma-a" cx="${CENTER - 36}" cy="${CENTER - 20}" r="88" fill="${config.color}" opacity="0.62"/>
            <circle class="brain-plasma-b" cx="${CENTER + 46}" cy="${CENTER + 24}" r="82" fill="#7c5cff" opacity="0.55"/>
            <circle class="brain-plasma-c" cx="${CENTER + 4}" cy="${CENTER - 54}" r="66" fill="#ff7ab8" opacity="0.5"/>
          </g>
          <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS}" fill="url(#bv2-vignette)"/>
        </g>
        <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS}" class="brain-core-rim"/><circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS - 1}" class="brain-core-rimspin"/>
        <ellipse cx="${CENTER}" cy="${CENTER - 92}" rx="${CORE_RADIUS - 44}" ry="${Math.round(CORE_RADIUS * 0.3)}" fill="url(#bv2-gloss)" class="brain-core-gloss"/>
        ${createNeuronBrain()}
        <text x="${CENTER}" y="${CENTER + 58}" class="brain-core-caption${ingesting ? " brain-core-caption--ingest" : ""}">${caption}</text>
        <text x="${CENTER}" y="${CENTER + 58}" class="brain-core-caption brain-core-caption--scan">NEW SCAN</text>
        <g class="brain-core-badge brain-core-badge--${config.status.toLowerCase()}"><rect x="${CENTER - Math.round((config.status.length * 18 + 26) / 2)}" y="${CENTER + 64}" width="${config.status.length * 18 + 26}" height="32" rx="16" class="brain-core-badge-bg"/><text x="${CENTER}" y="${CENTER + 86}" class="brain-core-status">${config.status}</text></g>
        <g class="brain-core-emergency" style="--emergency-color: ${emergency.color}">
          <rect x="${CENTER + EMERGENCY_DX - pillWidth / 2}" y="${CENTER - CORE_RADIUS - 62 + EMERGENCY_DY}" width="${pillWidth}" height="34" rx="17" class="brain-core-emergency-pill"/>
          <text x="${CENTER + EMERGENCY_DX}" y="${CENTER - CORE_RADIUS - 39 + EMERGENCY_DY}" class="brain-core-emergency-text">${emergency.label}</text>
        </g>
      </g>`;
  }

  function createEmergencyShield(telemetry) {
    const state = telemetry.emergency.state;
    if (state === "PAUSED") {
      return `<g class="brain-shield brain-shield--paused" aria-hidden="true">
          <circle cx="${CENTER}" cy="${CENTER}" r="${CORE_RADIUS + 66}" class="brain-shield-ring"/>
        </g>`;
    }
    if (state === "EMERGENCY_STOP") {
      const octagon = [];
      for (let index = 0; index < 8; index += 1) {
        octagon.push(point(CORE_RADIUS + 78, index * 45 + 22.5));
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
        <path d="M${CENTER - 80} ${CENTER - 120}L${CENTER - 50} ${CENTER - 70}L${CENTER - 70} ${CENTER - 44}L${CENTER - 30} ${CENTER - 6}"/>
        <path d="M${CENTER + 110} ${CENTER + 84}L${CENTER + 78} ${CENTER + 62}L${CENTER + 88} ${CENTER + 30}"/>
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
      ${createTraces(config)}
      ${createMarketRing(telemetry, placedPositions, ingesting)}
      ${createPositions(placedPositions)}
      ${createLobeRing()}
      ${lobes}
      ${createEmergencyShield(telemetry)}
      ${createCore(config, telemetry, ingesting)}
      ${createOrbitsFront()}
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
      const markup = createBrainMarkup(currentStatus.status, currentTelemetry, { nowMs });
      container.innerHTML = globalThis.CryptoPulseTheme?.color(markup) ?? markup;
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
