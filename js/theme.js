/*
 * App styles. "indigo" is the default and uses the original stylesheets untouched. Every other style
 * is the same app recoloured: css/themes/<id>/*.css is generated from the original stylesheets by
 * scripts/build-themes.js (run it after any CSS change), and colours that live in scripts (Agent
 * Brain, charts) pass through color() here. The choice is kept per device in localStorage.
 *
 * Load this file without "defer", directly after the stylesheet links.
 */
(function attachTheme(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root.document) {
    root.CryptoPulseTheme = api;
    api.start(root);
  }
})(globalThis, function createThemeApi() {
  const STORAGE_KEY = "cryptopulse-theme";
  const DEFAULT_THEME = "indigo";

  // base: hue of surfaces and text; sat: saturation factor; accent: [hue, saturation, lightness] that
  // replaces amber. Profit and loss colours are never changed. "double" keeps the approved Deep Sea
  // look, which converts hex colours twice.
  const themes = Object.freeze({
    indigo: { label: "Indigo", note: "Purple glass with amber accents (default)", swatch: ["#1a1238", "#9b8cff", "#fab742"] },
    deepsea: {
      label: "Deep Sea", note: "Dark petrol with an aqua glow and coral accents", swatch: ["#0c2e34", "#5fd4e4", "#ff8a65"],
      base: 188, sat: 1, accent: [14, 1, 0.68], double: true, browserColor: "#061518",
      dashboard: `
:root{--radius:30px;--radius-sm:20px}
.metric-card{border-radius:999px 26px 26px 26px / 60px 26px 26px 26px!important}
.ambient i:nth-child(1){background:#0aa5b8!important}
.ambient i:nth-child(2){background:#1b5fd0!important}
.ambient i:nth-child(3){background:#ff8a65!important}
.ambient::after{display:none}`
    },
    neon: {
      label: "Neon Sunset", note: "Plum with pink and cyan neon edges", swatch: ["#2a0a3d", "#ff2f9a", "#22c8ff"],
      base: 292, sat: 1.05, accent: [328, 1, 0.66], browserColor: "#12031f",
      dashboard: `
:root{--radius:22px;--radius-sm:14px}
.ambient{background:linear-gradient(180deg,#12031f 0%,#2a0a3d 55%,#5a1245 100%)!important}
.ambient i:nth-child(1){background:#ff7a2f!important;opacity:.5!important}
.ambient i:nth-child(2){background:#22c8ff!important;opacity:.3!important}
.ambient i:nth-child(3){background:#ff2f9a!important;opacity:.35!important}
.ambient::after{opacity:1!important;mask-image:linear-gradient(transparent 45%,#000)!important;background-image:linear-gradient(rgba(255,80,200,.28) 1px,transparent 1px),linear-gradient(90deg,rgba(255,80,200,.28) 1px,transparent 1px)!important;background-size:64px 40px!important}
.glass,.rail{border-color:rgba(255,95,200,.45)!important;box-shadow:0 0 32px -10px rgba(255,60,180,.55),inset 0 0 40px -28px #22c8ff!important}
.stage .metric-card,.stage-trades{border-color:rgba(60,210,255,.45)!important;box-shadow:0 0 22px -10px #22c8ff!important}
.eyebrow,.pi-health-kicker,.rail-name small{color:#5fe0ff!important}
.paper-mode-badge{background:linear-gradient(90deg,#ff2f9a,#ff8a3d)!important;color:#1a0420!important}`,
      pages: `
.rail,.placeholder-card{border-color:rgba(255,95,200,.4)!important;box-shadow:0 0 28px -12px rgba(255,60,180,.55)!important}
.eyebrow,.rail-name small{color:#5fe0ff!important}`
    },
    gold: {
      label: "Obsidian Gold", note: "Warm black with champagne gold", swatch: ["#17120d", "#f6dc9a", "#b9832f"],
      base: 32, sat: 0.2, accent: [42, 0.72, 0.62], browserColor: "#0d0b09",
      dashboard: `
:root{--radius:18px;--radius-sm:12px}
.ambient{background:radial-gradient(900px 600px at 50% 0%,#2a2115,transparent 70%),#0d0b09!important}
.ambient i{opacity:.16!important}
.ambient i:nth-child(1){background:#d9a441!important}
.ambient i:nth-child(2){background:#8a5a22!important}
.ambient i:nth-child(3){background:#f3d58c!important}
.ambient::after{display:none}
.glass,.rail,.stage .metric-card,.stage-trades{background:linear-gradient(165deg,rgba(44,37,28,.92),rgba(17,14,11,.94))!important;border:1px solid rgba(226,184,102,.34)!important;box-shadow:inset 0 1px 0 rgba(255,226,160,.22),0 26px 50px -26px #000!important}
.rail-nav a[aria-current="page"],.paper-mode-badge{background:linear-gradient(135deg,#f6dc9a,#b9832f)!important;color:#1b1307!important}
.rail-nav a[aria-current="page"] svg{color:#1b1307!important}
[data-dashboard-value="portfolioValue"]{color:#f3d58c!important}`,
      pages: `
.rail,.placeholder-card{border-color:rgba(226,184,102,.34)!important;box-shadow:inset 0 1px 0 rgba(255,226,160,.2),0 26px 50px -26px #000!important}`
    },
    carbon: {
      label: "Carbon", note: "Graphite weave with bright blue accents", swatch: ["#15171b", "#c9ced6", "#479cff"],
      base: 222, sat: 0.1, accent: [212, 1, 0.64], browserColor: "#0a0b0d",
      dashboard: `
:root{--radius:14px;--radius-sm:10px}
.ambient{background:#0a0b0d!important}
.ambient i{display:none}
.ambient::after{opacity:1!important;mask-image:none!important;background-image:repeating-linear-gradient(45deg,rgba(255,255,255,.028) 0 2px,transparent 2px 6px),repeating-linear-gradient(-45deg,rgba(255,255,255,.028) 0 2px,transparent 2px 6px)!important;background-size:auto!important}
.glass,.rail,.stage .metric-card,.stage-trades{background:linear-gradient(180deg,#1b1e23,#121418)!important;border:1px solid #2c3038!important;border-top-color:#454b56!important;box-shadow:0 18px 36px -22px #000!important;backdrop-filter:none!important}
.stage .metric-card{border-left:3px solid #479cff!important}
.paper-mode-badge{color:#061222!important}`,
      pages: `
.rail,.placeholder-card{border-color:#2c3038!important;border-top-color:#454b56!important}`
    }
  });

  function toHsl(red, green, blue) {
    const r = red / 255;
    const g = green / 255;
    const b = blue / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lightness = (max + min) / 2;
    const delta = max - min;
    if (!delta) return [0, 0, lightness];
    const saturation = delta / (1 - Math.abs(2 * lightness - 1));
    const sector = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    return [(sector * 60 + 360) % 360, saturation, lightness];
  }

  function toRgb(hue, saturation, lightness) {
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
    const m = lightness - chroma / 2;
    const [r, g, b] = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x]
      : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x];
    return [r, g, b].map((value) => Math.round((value + m) * 255));
  }

  function mapColor(theme, red, green, blue, alpha) {
    let [hue, saturation, lightness] = toHsl(red, green, blue);
    const profitOrLoss = (hue >= 130 && hue <= 185 && saturation > 0.35)
      || ((hue >= 335 || hue <= 15) && saturation > 0.4);
    const amber = hue >= 22 && hue <= 55 && saturation > 0.45;
    if (!profitOrLoss && amber) {
      [hue, saturation] = theme.accent;
      if (lightness > 0.3) lightness = theme.accent[2] + (lightness - 0.63) * 0.6;
    } else if (!profitOrLoss) {
      // translucent black stays black (shadows)
      if (lightness < 0.02 && alpha < 1) return [red, green, blue, alpha];
      hue = theme.base;
      saturation = Math.min(1, saturation * theme.sat);
    }
    return [...toRgb(hue, saturation, Math.max(0, Math.min(1, lightness))), alpha];
  }

  const HEX = /#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
  const RGB = /rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/g;
  const ANY = new RegExp(`${HEX.source}|${RGB.source}`, "g");

  function mapHex(theme, digits) {
    const full = digits.length < 6 ? [...digits].map((c) => c + c).join("") : digits;
    const channel = (index, fallback) => full.length > index ? parseInt(full.slice(index, index + 2), 16) : fallback;
    return `rgba(${mapColor(theme, channel(0), channel(2), channel(4), channel(6, 255) / 255).join(",")})`;
  }

  function mapRgb(theme, red, green, blue, alpha) {
    const value = alpha === undefined ? 1 : alpha.endsWith("%") ? parseFloat(alpha) / 100 : Number(alpha);
    return `rgba(${mapColor(theme, Number(red), Number(green), Number(blue), value).join(",")})`;
  }

  // Recolours every colour in a text (a colour value, a stylesheet or SVG markup).
  function recolour(id, text) {
    const theme = themes[id];
    if (!theme || id === DEFAULT_THEME) return text;
    if (theme.double) {
      return text.replace(HEX, (all, digits) => mapHex(theme, digits))
        .replace(RGB, (all, r, g, b, a) => mapRgb(theme, r, g, b, a));
    }
    return text.replace(ANY, (all, digits, r, g, b, a) =>
      digits ? mapHex(theme, digits) : mapRgb(theme, r, g, b, a));
  }

  function storedTheme(storage) {
    try {
      const value = storage?.getItem(STORAGE_KEY);
      return value && Object.hasOwn(themes, value) ? value : DEFAULT_THEME;
    } catch {
      return DEFAULT_THEME;
    }
  }

  let current = DEFAULT_THEME;

  function applyStylesheets(documentRef, windowRef, id) {
    const links = Array.from(documentRef.querySelectorAll('link[rel="stylesheet"][href^="/css/"]'));
    const page = documentRef.documentElement;
    // Keep the page hidden until the chosen stylesheets are in, so the default never flashes.
    let pending = links.length;
    const reveal = () => { page.style.visibility = ""; };
    const done = () => { pending -= 1; if (pending <= 0) reveal(); };
    if (pending) page.style.visibility = "hidden";
    windowRef.setTimeout(reveal, 2000);
    for (const link of links) {
      link.addEventListener("load", done, { once: true });
      link.addEventListener("error", done, { once: true });
      link.setAttribute("href", link.getAttribute("href").replace("/css/", `/css/themes/${id}/`));
    }
    documentRef.querySelector('meta[name="theme-color"]')?.setAttribute("content", themes[id].browserColor);
  }

  function renderPicker(documentRef, windowRef) {
    const host = documentRef.querySelector("[data-theme-picker]");
    if (!host) return;
    host.replaceChildren(...Object.entries(themes).map(([id, theme]) => {
      const label = documentRef.createElement("label");
      label.className = "theme-option";
      const input = documentRef.createElement("input");
      input.type = "radio";
      input.name = "app-theme";
      input.value = id;
      input.checked = id === current;
      const swatch = documentRef.createElement("span");
      swatch.className = "theme-swatch";
      swatch.setAttribute("aria-hidden", "true");
      // set from here so the preview keeps its own colours in every style
      swatch.style.background = `linear-gradient(135deg, ${theme.swatch[0]} 0 45%, ${theme.swatch[1]} 45% 72%, ${theme.swatch[2]} 72%)`;
      const text = documentRef.createElement("span");
      const name = documentRef.createElement("strong");
      name.textContent = theme.label;
      const note = documentRef.createElement("small");
      note.textContent = theme.note;
      text.append(name, note);
      label.append(input, swatch, text);
      input.addEventListener("change", () => {
        try {
          windowRef.localStorage.setItem(STORAGE_KEY, id);
        } catch {
          const status = documentRef.querySelector("[data-theme-status]");
          if (status) status.textContent = "This browser does not allow saving the theme.";
          return;
        }
        windowRef.location.reload();
      });
      return label;
    }));
  }

  function start(windowRef) {
    const documentRef = windowRef.document;
    let storage = null;
    try {
      storage = windowRef.localStorage;
    } catch {
      storage = null;
    }
    current = storedTheme(storage);
    documentRef.documentElement.dataset.theme = current;
    if (current !== DEFAULT_THEME) applyStylesheets(documentRef, windowRef, current);
    documentRef.addEventListener("DOMContentLoaded", () => renderPicker(documentRef, windowRef));
  }

  return Object.freeze({
    themes,
    DEFAULT_THEME,
    STORAGE_KEY,
    recolour,
    storedTheme,
    color: (value) => recolour(current, value),
    start
  });
});
