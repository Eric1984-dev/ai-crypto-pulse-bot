// Agent Brain orbit (display only): the strategy lobes circle the core like planets around a planet, seen
// from an angle. Lobes in front are larger and brighter, lobes behind are smaller and dimmer; labels stay
// upright. The open trades circle with their own lobe, close beside it, and their wires stay attached.
// The three rings around the core flip open and shut in 3D, against the direction of the planets.
//
// Rules (AGENTS.md section 6): the orbit moves only while the brain is ACTIVE, ANALYZING, IDLE or ERROR and the
// emergency state is NORMAL. STOPPED, UNKNOWN, PAUSED and EMERGENCY_STOP stay static (the brain is drawn
// in its normal places), and so does a visitor who prefers reduced motion. Nothing moves in a hidden tab.
(function attachAgentBrainOrbit(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    api.autoStart(window, document);
  }
})(globalThis, function createAgentBrainOrbitApi() {
  const NS = "http://www.w3.org/2000/svg";
  const CENTER = 500;
  const TILT = (50 * Math.PI) / 180;
  const FOCAL = 2000;
  const PERIOD_SECONDS = 40;
  const RING_PERIOD_SECONDS = 9;
  const FRAME_MS = 33;
  // Touch devices and tablets: a light drawing mode (no blur filters, no travelling light pulses on the moving parts), about 30 frames per second.
  const LITE_QUERY = "(hover: none), (max-width: 1180px)";
  // Trades circle beside their lobe: a little further out and a few degrees ahead or behind it.
  const TRADE_EXTRA_DISTANCE = 120;
  const TRADE_ANGLE_OFFSET = (7 * Math.PI) / 180;
  // One clock for the whole page: when the brain is redrawn (new data) the planets continue where they were.
  const EPOCH = typeof performance !== "undefined" ? performance.now() : 0;
  const MOVING_CLASS = /brain-cortex--(active|analyzing|idle|error)\b/;
  const HALTED_CLASS = /brain-emergency--(paused|emergency_stop)\b/;

  // Position of a point on a tilted circular orbit. Pure function, used by the animation and the tests.
  function project(angle, distance) {
    const x = distance * Math.cos(angle);
    const depthAxis = distance * Math.sin(angle);
    const y = -depthAxis * Math.sin(TILT);
    const z = depthAxis * Math.cos(TILT);
    const scale = FOCAL / (FOCAL - z);
    return { x: CENTER + x * scale, y: CENTER + y * scale, scale, z, depth: (z / 420 + 1) / 2 };
  }

  function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }

  function shouldMove(svgClass, reducedMotion) {
    const cls = String(svgClass || "");
    return !reducedMotion && MOVING_CLASS.test(cls) && !HALTED_CLASS.test(cls);
  }

  function startOrbit(win, doc, svg) {
    const lite = typeof win.matchMedia === "function" && win.matchMedia(LITE_QUERY).matches;
    svg.classList.add("brain-cortex--orbiting");
    if (lite) svg.classList.add("brain-cortex--lite");
    const frameMs = FRAME_MS;
    const lobes = [...svg.querySelectorAll(".brain-lobe")].map((group) => {
      const match = /--lx: ([\d.]+)px; --ly: ([\d.]+)px/.exec(group.getAttribute("style") || "");
      if (!match) return null;
      const lx = Number(match[1]);
      const ly = Number(match[2]);
      return { group, lx, ly, angle: Math.atan2(ly - CENTER, lx - CENTER), distance: Math.hypot(lx - CENTER, ly - CENTER), q: null };
    }).filter(Boolean);
    if (!lobes.length) return () => {};

    const links = doc.createElementNS(NS, "g");
    links.setAttribute("class", "brain-orbit-links");
    const network = svg.querySelector(".brain-lobe-network");
    (network || svg.querySelector(".brain-core")).before(links);
    // A lobe's wire to the core and its pulses are drawn separately so only the orb itself is moved.
    for (const lobe of lobes) {
      lobe.synapse = lobe.group.querySelector(".brain-synapse");
      lobe.pulses = [...lobe.group.querySelectorAll(".brain-synapse-pulse")];
      if (!lobe.synapse) continue;
      const holder = doc.createElementNS(NS, "g");
      holder.style.setProperty("--lobe-color", win.getComputedStyle(lobe.group).getPropertyValue("--lobe-color"));
      holder.append(lobe.synapse, ...lobe.pulses);
      links.append(holder);
      lobe.holder = holder;
    }
    const nearestLobe = (x, y) => lobes.reduce((a, b) => (Math.hypot(a.lx - x, a.ly - y) <= Math.hypot(b.lx - x, b.ly - y) ? a : b));
    const trades = [...svg.querySelectorAll(".brain-position")].map((group, index) => {
      const node = group.querySelector(".brain-position-node");
      const wire = group.querySelector(".brain-position-wire");
      if (!node || !wire) return null;
      const nx = Number(node.getAttribute("cx"));
      const ny = Number(node.getAttribute("cy"));
      const start = /M([\d.]+) ([\d.]+)/.exec(wire.getAttribute("d") || "");
      const lobe = nearestLobe(start ? Number(start[1]) : nx, start ? Number(start[2]) : ny);
      const side = Math.atan2(ny - CENTER, nx - CENTER) - lobe.angle;
      const sign = Math.sin(side) >= 0 ? 1 : -1;
      const glow = group.querySelector(".brain-position-wire-glow");
      const packet = group.querySelector(".brain-position-packet");
      const holder = doc.createElementNS(NS, "g");
      holder.append(...[glow, wire, packet].filter(Boolean));
      links.append(holder);
      return { group, nx, ny, lobe, holder, wire, glow, packet, offset: sign * TRADE_ANGLE_OFFSET * (1 + Math.floor(index / 2) * 0.5) };
    }).filter(Boolean);

    const orbits = doc.createElementNS(NS, "g");
    orbits.setAttribute("fill", "none");
    orbits.setAttribute("stroke", "#b9a2ff");
    orbits.setAttribute("class", "brain-orbit-paths");
    const radii = new Set(lobes.map((l) => Math.round(l.distance / 12) * 12));
    for (const trade of trades) radii.add(Math.round((trade.lobe.distance + TRADE_EXTRA_DISTANCE) / 12) * 12);
    for (const radius of radii) {
      const ellipse = doc.createElementNS(NS, "ellipse");
      ellipse.setAttribute("cx", CENTER);
      ellipse.setAttribute("cy", CENTER);
      ellipse.setAttribute("rx", radius);
      ellipse.setAttribute("ry", (radius * Math.sin(TILT)).toFixed(1));
      ellipse.setAttribute("stroke-width", "1.6");
      ellipse.setAttribute("stroke-opacity", "0.28");
      ellipse.setAttribute("stroke-dasharray", "2 10");
      orbits.append(ellipse);
    }
    const core = svg.querySelector(".brain-core");
    core.before(orbits);

    const rings = [".brain-core-ticks", ".brain-core-arcs", ".brain-core-dash"].map((q) => svg.querySelector(q)).filter(Boolean);
    for (const ring of rings) {
      ring.style.animation = "none";
      ring.style.transformOrigin = "500px 500px";
      ring.style.transformBox = "view-box";
    }

    const front = svg.querySelector(".brain-orbits-front");
    const place = (el, q, lx, ly, factor) => {
      const scale = factor * clamp(q.scale, 0.75, 1.25);
      el.style.transformOrigin = "0 0";
      el.style.transformBox = "view-box";
      el.style.transform = `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px) scale(${scale.toFixed(3)}) translate(${-lx}px, ${-ly}px)`;
      return scale;
    };
    // Lobes are drawn above the core and never reordered while they move (moving a node restarts its animations and flickers).
    for (const lobe of lobes) (front || core.nextSibling ? (front || core.nextSibling).before(lobe.group) : svg.append(lobe.group));
    if (lite) {
      // a thin ring with a soft glow instead of the blurred disc
      for (const lobe of lobes) {
        const aura = lobe.group.querySelector(".brain-lobe-aura");
        if (!aura) continue;
        aura.setAttribute("r", "92");
        const glow = aura.cloneNode(false);
        glow.setAttribute("class", "brain-lobe-aura-glow");
        glow.removeAttribute("filter");
        aura.after(glow);
      }
    }
    let frameId = 0;
    let lastDraw = 0;
    let stopped = false;

    function draw(now) {
      lastDraw = now;
      const seconds = (now - EPOCH) / 1000;
      const turn = seconds * ((2 * Math.PI) / PERIOD_SECONDS);
      for (const lobe of lobes) {
        const q = project(lobe.angle + turn, lobe.distance);
        lobe.q = q;
        const scale = place(lobe.group, q, lobe.lx, lobe.ly, 0.88);
        lobe.group.style.opacity = (0.5 + 0.5 * q.depth).toFixed(2);
        if (lobe.synapse) {
          const dx = q.x - CENTER;
          const dy = q.y - CENTER;
          const length = Math.hypot(dx, dy) || 1;
          const d = `M${(CENTER + (dx / length) * 120).toFixed(1)} ${(CENTER + (dy / length) * 120).toFixed(1)}L${(q.x - (dx / length) * 78 * scale).toFixed(1)} ${(q.y - (dy / length) * 78 * scale).toFixed(1)}`;
          lobe.synapse.setAttribute("d", d);
          if (!lite) for (const pulse of lobe.pulses) pulse.style.offsetPath = `path('${d}')`;
          lobe.holder.style.opacity = (0.35 + 0.65 * q.depth).toFixed(2);
        }
      }
      for (const trade of trades) {
        const q = project(trade.lobe.angle + trade.offset + turn, trade.lobe.distance + TRADE_EXTRA_DISTANCE);
        place(trade.group, q, trade.nx, trade.ny, 0.88);
        trade.group.style.opacity = (0.45 + 0.55 * q.depth).toFixed(2);
        const lq = trade.lobe.q || { x: trade.lobe.lx, y: trade.lobe.ly, scale: 1 };
        const dx = q.x - lq.x;
        const dy = q.y - lq.y;
        const length = Math.hypot(dx, dy) || 1;
        const reach = 70 * clamp(lq.scale, 0.75, 1.25);
        const d = `M${(lq.x + (dx / length) * reach).toFixed(1)} ${(lq.y + (dy / length) * reach).toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
        trade.wire.setAttribute("d", d);
        if (trade.glow) trade.glow.setAttribute("d", d);
        if (trade.packet && !lite) trade.packet.style.offsetPath = `path('${d}')`;
        trade.holder.style.opacity = (0.4 + 0.6 * q.depth).toFixed(2);
      }
      // The rings flip against the direction of the planets.
      const phi = -seconds * ((2 * Math.PI) / RING_PERIOD_SECONDS);
      rings.forEach((ring, i) => {
        ring.style.transform = `rotate(-18deg) scaleX(${Math.cos(phi * (1 + i * 0.25)).toFixed(3)}) rotate(18deg)`;
      });
    }
    function frame(now) {
      if (stopped) return;
      frameId = win.requestAnimationFrame(frame);
      if (now - lastDraw < frameMs) return;
      draw(now);
    }
    draw(win.performance.now()); // first picture at once, so a redraw never shows the lobes in their old places for a frame
    frameId = win.requestAnimationFrame(frame);
    const stopOrbit = () => {
      svg.classList.remove("brain-cortex--orbiting", "brain-cortex--lite");
      stopped = true;
      win.cancelAnimationFrame(frameId);
    };
    stopOrbit.lastDraw = () => lastDraw;
    return stopOrbit;
  }

  function autoStart(win, doc) {
    const reduced = typeof win.matchMedia === "function" ? win.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
    let stop = null;
    let current = null;

    function refresh() {
      const stage = doc.querySelector("[data-agent-brain-stage]");
      const svg = stage ? stage.querySelector(".brain-cortex") : null;
      if (svg === current) return;
      if (stop) stop();
      stop = null;
      current = svg;
      if (!svg || !shouldMove(svg.getAttribute("class"), reduced.matches)) return;
      try {
        stop = startOrbit(win, doc, svg);
      } catch (error) {
        stop = null; // the brain stays as drawn
      }
    }

    // Safety net: if the drawing loop has stalled (a tab that was frozen, a redraw race), start it again.
    function restart() {
      if (stop) stop();
      stop = null;
      current = null;
      refresh();
    }
    win.setInterval(() => {
      if (stop && !doc.hidden && win.performance.now() - stop.lastDraw() > 1500) restart();
    }, 2000);
    doc.addEventListener("visibilitychange", () => { if (!doc.hidden && stop) restart(); });
    win.addEventListener("pageshow", () => { if (stop) restart(); });

    function watch() {
      const stage = doc.querySelector("[data-agent-brain-stage]");
      if (!stage || typeof win.MutationObserver !== "function") return;
      new win.MutationObserver(refresh).observe(stage, { childList: true });
      refresh();
    }
    if (doc.readyState === "loading") {
      doc.addEventListener("DOMContentLoaded", watch);
    } else {
      watch();
    }
  }

  return Object.freeze({ project, shouldMove, startOrbit, autoStart, TILT, FOCAL });
});
