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
    Object.freeze({ key: "crash", label: "CRASH REBOUND", sub: "1h", color: "#f28b6b", angle: -135.8, distance: 244, family: "-crash-rebound" }),
    Object.freeze({ key: "dip", label: "DEEP DIP", sub: "15m", color: "#7fb8f0", angle: -44.2, distance: 244, family: "-deep-dip" }),
    Object.freeze({ key: "squeeze", label: "SQUEEZE BREAKOUT", sub: "1d", color: "#6fd6b0", angle: 29.8, distance: 251, family: "-squeeze-breakout" }),
    Object.freeze({ key: "ai", label: "AI TRADER", sub: "LLM", color: "#f2c14e", angle: 90, distance: 232, family: "-ai-trader" }),
    Object.freeze({ key: "pullback", label: "TREND PULLBACK", sub: "1h", color: "#c3a6f2", angle: 150.2, distance: 251, family: "-trend-pullback" })
  ]);

  // Buy-watch pill texts the brain accepts, mapped to a short word that fits in a lobe.
  const PILLS = Object.freeze({
    FAR: "FAR",
    WAITING: "WAITING",
    CLOSER: "CLOSER",
    "GETTING CLOSER": "CLOSER",
    CLOSE: "CLOSE",
    BLOCKED: "BLOCKED",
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

  // ---- Brain geometry ---------------------------------------------------------------------
  // The left hemisphere's outline as cubic Béziers, in pixels relative to the centre; the right
  // one mirrors it. Modelled on a brain seen from above: a rounded front, widest behind the
  // middle, narrowing towards the back, with a shallow notch where the fissure ends.
  const HEMISPHERE_SEGMENTS = Object.freeze([
    [[-8, -296], [-70, -322], [-205, -336], [-292, -288]],
    [[-292, -288], [-352, -248], [-374, -150], [-370, -42]],
    [[-370, -42], [-366, 70], [-346, 190], [-286, 258]],
    [[-286, 258], [-236, 312], [-140, 338], [-62, 326]],
    [[-62, 326], [-30, 320], [-12, 306], [-8, 288]]
  ]);
  const HEMISPHERE_CENTER_X = -185;
  let brainGeometryCache = null;

  function getBrainGeometry() {
    if (brainGeometryCache) {
      return brainGeometryCache;
    }
    const raw = [];
    HEMISPHERE_SEGMENTS.forEach(([p0, c1, c2, p1], segment) => {
      for (let step = segment === 0 ? 0 : 1; step <= 16; step += 1) {
        const t = step / 16;
        const u = 1 - t;
        raw.push([
          u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p1[0],
          u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p1[1]
        ]);
      }
    });
    // Small bumps along the edge: the outer ends of the folds (gyri) show on the outline.
    const total = raw.length;
    const left = raw.map(([x, y], index) => {
      const fade = Math.min(1, index / 6, (total - 1 - index) / 6);
      const dx = x - HEMISPHERE_CENTER_X;
      const length = Math.hypot(dx, y) || 1;
      const ripple = fade * (5.5 * Math.sin(index * 0.95) + 3 * Math.sin(index * 2.1 + 1));
      return [CENTER + x + (dx / length) * ripple, CENTER + y + (y / length) * ripple];
    });
    const right = left.map(([x, y]) => [SIZE - x, y]);
    const outline = left.concat([...right].reverse());
    // Distance from the centre to the outline for every whole degree (ray casting).
    const table = new Array(360).fill(330);
    for (let degrees = 0; degrees < 360; degrees += 1) {
      const radians = degrees * Math.PI / 180;
      const dx = Math.cos(radians);
      const dy = Math.sin(radians);
      let best = 0;
      for (let index = 0; index < outline.length; index += 1) {
        const a = outline[index];
        const b = outline[(index + 1) % outline.length];
        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        const denominator = dx * ey - dy * ex;
        if (Math.abs(denominator) < 1e-9) {
          continue;
        }
        const ax = a[0] - CENTER;
        const ay = a[1] - CENTER;
        const t = (ax * ey - ay * ex) / denominator;
        const u = (dy * ax - dx * ay) / denominator;
        if (t > 0 && u >= 0 && u <= 1 && t > best) {
          best = t;
        }
      }
      if (best > 0) {
        table[degrees] = best;
      }
    }
    brainGeometryCache = Object.freeze({ left, right, table });
    return brainGeometryCache;
  }

  // Distance from the centre to the edge of the brain at an angle (0 = east, -90 = top). Market
  // ticks, open-position nodes and the signal routes all follow this edge.
  function ringRadius(angle) {
    const { table } = getBrainGeometry();
    const degrees = ((angle % 360) + 360) % 360;
    const low = Math.floor(degrees);
    const fraction = degrees - low;
    return table[low % 360] * (1 - fraction) + table[(low + 1) % 360] * fraction;
  }

  function ringPath(offset) {
    const points = [];
    for (let angle = 0; angle < 360; angle += 2) {
      points.push(point(ringRadius(angle) + offset, angle));
    }
    return `M${points.join("L")}Z`;
  }

  function hemispherePath(side) {
    const { left, right } = getBrainGeometry();
    return `M${(side < 0 ? left : right).map(([x, y]) => `${fixed(x)} ${fixed(y)}`).join("L")}Z`;
  }

  function insidePolygon(x, y, polygon) {
    let inside = false;
    for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
      const [xi, yi] = polygon[index];
      const [xj, yj] = polygon[previous];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }

  // The folds (gyri) of the left hemisphere: meandering strokes found by a seeded random walk that
  // stays inside the brain and clear of the core and the strategy lobes, which sit on top. The
  // right hemisphere is the mirror image, as in a real brain.
  function createGyri() {
    const { left } = getBrainGeometry();
    const random = seededRandom(1234);
    const hemisphereCenter = [CENTER + HEMISPHERE_CENTER_X, CENTER];
    const lobeCenters = strategyLobes.map(lobeCenter);
    const inside = (x, y) => {
      if (x > CENTER - 12 || Math.hypot(x - CENTER, y - CENTER) < CORE_RADIUS + 28) {
        return false;
      }
      if (lobeCenters.some((center) => Math.hypot(x - center.x, y - center.y) < LOBE_RADIUS + 8)) {
        return false;
      }
      // Stay a little inside the edge: test the same point scaled outwards from the middle.
      return insidePolygon(
        hemisphereCenter[0] + (x - hemisphereCenter[0]) / 0.93,
        hemisphereCenter[1] + (y - hemisphereCenter[1]) / 0.93,
        left
      );
    };
    const curves = [];
    for (let attempt = 0; attempt < 900 && curves.length < 80; attempt += 1) {
      let x = CENTER - 372 + random() * 360;
      let y = CENTER - 340 + random() * 680;
      if (!inside(x, y)) {
        continue;
      }
      let heading = random() * Math.PI * 2;
      const points = [[x, y]];
      for (let step = 0; step < 9; step += 1) {
        heading += (random() - 0.5) * 2.2;
        const length = 16 + random() * 10;
        const nextX = x + Math.cos(heading) * length;
        const nextY = y + Math.sin(heading) * length;
        if (!inside(nextX, nextY)) {
          break;
        }
        x = nextX;
        y = nextY;
        points.push([x, y]);
      }
      if (points.length >= 3) {
        curves.push(points);
      }
    }
    const draw = (points, mirror) => {
      const pts = points.map(([px, py]) => [mirror ? SIZE - px : px, py]);
      let d = `M${fixed(pts[0][0])} ${fixed(pts[0][1])}`;
      for (let index = 1; index < pts.length - 1; index += 1) {
        const midX = (pts[index][0] + pts[index + 1][0]) / 2;
        const midY = (pts[index][1] + pts[index + 1][1]) / 2;
        d += `Q${fixed(pts[index][0])} ${fixed(pts[index][1])} ${fixed(midX)} ${fixed(midY)}`;
      }
      const last = pts[pts.length - 1];
      return `${d}L${fixed(last[0])} ${fixed(last[1])}`;
    };
    const build = (mirror) => curves.map((points, index) => {
      const end = points[points.length - 1];
      const node = index % 3 === 0
        ? `<circle cx="${fixed(mirror ? SIZE - end[0] : end[0])}" cy="${fixed(end[1])}" r="2.8" class="brain-gyrus-node"/>`
        : "";
      return `<path d="${draw(points, mirror)}" class="brain-gyrus"/>${node}`;
    }).join("");
    return `<g class="brain-gyri brain-gyri--left">${build(false)}</g><g class="brain-gyri brain-gyri--right">${build(true)}</g>`;
  }

  // The brain itself: two glowing hemispheres in two tones of the dashboard palette, their folds
  // and the fissure between them. It stays behind the lobes, so strategies remain readable.
  function createBrainBody() {
    const [, topY] = [0, CENTER + HEMISPHERE_SEGMENTS[0][0][1]];
    const bottomY = CENTER + HEMISPHERE_SEGMENTS[4][3][1];
    return `<g class="brain-body">
        <path d="${hemispherePath(-1)}" class="brain-half-glow brain-half-glow--left" filter="url(#brain-soft-glow)"/>
        <path d="${hemispherePath(1)}" class="brain-half-glow brain-half-glow--right" filter="url(#brain-soft-glow)"/>
        <path d="${hemispherePath(-1)}" class="brain-half brain-half--left"/>
        <path d="${hemispherePath(1)}" class="brain-half brain-half--right"/>
        ${createGyri()}
        <path d="M${CENTER} ${fixed(topY - 6)}L${CENTER} ${fixed(bottomY + 6)}" class="brain-fissure"/>
      </g>`;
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
        ...(inactive ? { inactive: true } : {})
      };
    }
    const positions = Array.isArray(source.positions) ? source.positions : [];
    const normalizedPositions = positions
      .filter((position) => position && typeof position === "object" && typeof position.symbol === "string")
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
  function placePositions(positions) {
    const placed = positions
      .map((position) => ({ ...position, angle: hashSymbol(position.symbol) % 360 }))
      .sort((a, b) => a.angle - b.angle);
    for (let pass = 0; pass < 24; pass += 1) {
      for (let index = 0; index < placed.length; index += 1) {
        const next = placed[(index + 1) % placed.length];
        if (placed.length < 2) {
          break;
        }
        let gap = next.angle - placed[index].angle;
        if (index === placed.length - 1) {
          gap += 360;
        }
        if (gap < 22) {
          const push = (22 - gap) / 2;
          placed[index].angle -= push;
          next.angle += push;
        }
      }
    }
    return placed.map((position) => ({ ...position, angle: ((position.angle % 360) + 360) % 360 }));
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
    const rings = [170, 240, 330]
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
        ${createBrainBody()}${rings}${spokes.join("")}${dust.join("")}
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
        ticks.push(`<path d="M${point(ringRadius(angle) - 8, angle)}L${point(ringRadius(angle) + 8, angle)}" class="brain-market-tick${held ? " brain-market-tick--held" : ""}" style="--tick-delay: ${(((angle + 90) % 360) / 360 * 2.2).toFixed(2)}s"/>`);
      }
    }
    const scan = telemetry.lastAnalysisAt === null
      ? ""
      : ` · SCAN ${new Date(telemetry.lastAnalysisAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
    const label = ingesting
      ? `LOADING CANDLES${scan}`
      : `${count > 0 ? `${count} MARKETS` : "MARKETS"}${scan}`;
    return `<g class="brain-market-ring" aria-hidden="true">
        <path d="${ringPath(10)}" class="brain-market-orbit"/>
        ${ingesting ? `<circle cx="${CENTER}" cy="${CENTER}" r="330" class="brain-ingest-ring"/>` : ""}
        ${ticks.join("")}
        <text x="${CENTER}" y="52" class="brain-ring-label${ingesting ? " brain-ring-label--ingest" : ""}">${label}</text>
      </g>`;
  }

  // The radar sweep runs continuously while ANALYZING, and during a scan burst for any
  // other running status. STOPPED and UNKNOWN never get it.
  function createSweep(config) {
    if (!config.animated) {
      return "";
    }
    const radius = 340;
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
    const blocked = inactive || strategy.pill === "BLOCKED" || telemetry.emergency.state === "EMERGENCY_STOP";
    const off = !inactive && strategy.pill === "OFF";
    const thinking = !inactive && !off && strategy.pill === "THINKING";
    const buying = !inactive && (strategy.pill === "BUYING" || thinking);
    const paused = telemetry.emergency.state === "PAUSED";
    const progress = blocked ? 0 : strategy.progress;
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
    const lobeState = inactive ? "inactive" : off ? "off" : blocked ? "blocked" : thinking ? "thinking" : buying ? "buying" : progress >= 70 ? "close" : "watching";
    // The AI Trader's arc is the share of its daily call budget used; its value reads "AI".
    const valueText = lobe.key === "ai"
      ? `AI`
      : `${progress}<tspan class="brain-lobe-unit" dx="2">%</tspan>`;
    return `<g class="brain-lobe brain-lobe--${lobe.key} brain-lobe--${lobeState}" style="--lobe-color: ${lobe.color}">
        <path d="${path}" class="brain-synapse${paused ? " brain-synapse--paused" : ""}${blocked ? " brain-synapse--blocked" : ""}"/>
        ${pulses}
        ${flare}
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS + 10}" class="brain-lobe-aura" filter="url(#brain-soft-glow)"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS}" fill="url(#brain-lobe-fill-${lobe.key})" class="brain-lobe-body"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS + 6}" class="brain-lobe-rim"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS - 12}" class="brain-lobe-track"/>
        <circle cx="${cx}" cy="${cy}" r="${LOBE_RADIUS - 12}" class="brain-lobe-progress" pathLength="100" stroke-dasharray="${progress} 100" transform="rotate(-90 ${cx} ${cy})"/>
        <text x="${cx}" y="${fixed(center.y + 4)}" class="brain-lobe-value">${valueText}</text>
        <text x="${cx}" y="${fixed(center.y + 30)}" class="brain-lobe-pill">${escapeText(strategy.pill)}</text>
        ${strike}
        ${heldDots.join("")}
        <path id="brain-lobe-label-${lobe.key}" d="${labelPath}" fill="none"/>
        <text class="brain-lobe-label"><textPath href="#brain-lobe-label-${lobe.key}" startOffset="50%" text-anchor="middle">${lobe.label}<tspan class="brain-lobe-sub" dx="8">${lobe.sub}</tspan></textPath></text>
      </g>`;
  }

  function createPositions(placedPositions) {
    return placedPositions.map((position) => {
      const lobe = strategyLobes.find((candidate) => candidate.key === position.strategy);
      const color = lobe ? lobe.color : "#c9d4e3";
      const node = polar(ringRadius(position.angle), position.angle);
      const wire = lobe
        ? (() => {
          const target = polar(lobe.distance + LOBE_RADIUS * 0.2, lobe.angle);
          const control = polar(lobe.distance + 60, (position.angle + lobe.angle) / 2 + (Math.abs(position.angle - lobe.angle) > 180 ? 180 : 0));
          return `<path d="M${fixed(node.x)} ${fixed(node.y)}Q${fixed(control.x)} ${fixed(control.y)} ${fixed(target.x)} ${fixed(target.y)}" class="brain-position-wire" style="stroke: ${color}"/>`;
        })()
        : "";
      const labelPoint = polar(ringRadius(position.angle) + 34, position.angle);
      const anchor = labelPoint.x < CENTER - 40 ? "end" : labelPoint.x > CENTER + 40 ? "start" : "middle";
      const pnlClass = position.pnlPercent === null ? "" : position.pnlPercent >= 0 ? " brain-pnl--up" : " brain-pnl--down";
      const pnlText = position.pnlPercent === null
        ? ""
        : `${position.pnlPercent >= 0 ? "+" : "−"}${Math.abs(position.pnlPercent).toFixed(1)}%`;
      const verticalShift = labelPoint.y < CENTER - 300 ? -14 : labelPoint.y > CENTER + 300 ? 18 : 0;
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

  function createMind() {
    const paths = [BRAIN_OUTLINE, mirrorPath(BRAIN_OUTLINE)]
      .map((path) => `<path d="${path}" class="brain-mind-outline"/>`)
      .concat(BRAIN_FOLDS.flatMap((path) => [path, mirrorPath(path)])
        .map((path) => `<path d="${path}" class="brain-mind-fold"/>`));
    return `<g class="brain-core-mind" transform="translate(${CENTER} ${CENTER})" aria-hidden="true">${paths.join("")}</g>`;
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
      telemetry.positions.filter((position) => position.strategy === lobe.key).length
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
