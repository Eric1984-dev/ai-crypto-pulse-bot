// Shows, on every protected page, whether CryptoPulse trades with simulated money (PAPER) or with
// real money on Bitvavo (LIVE). The Raspberry Pi decides the mode; this script only displays it.
//
// LIVE is made impossible to miss: a red banner above the header, a red header badge, a red frame,
// a "LIVE" tab title and the text swaps below. Anything that is not exactly LIVE or PAPER (for
// example the API being unreachable) is shown as UNKNOWN and never as PAPER, so the page can not
// claim "simulated" while real money may be at work.
//
// Text swaps: an element with data-text-live="..." (and optionally data-aria-live="...") shows that
// text in LIVE mode and its original text otherwise.
(function attachTradingMode(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.CryptoPulseTradingMode = api;
  if (root.document && typeof root.document.addEventListener === "function") {
    root.document.addEventListener("DOMContentLoaded", () => {
      if (root.document.body?.dataset?.authPage !== "protected") {
        return;
      }
      api.start({
        documentRef: root.document,
        fetchImpl: root.fetch.bind(root),
        runtimeApi: root.CryptoPulseRuntimeApi,
        storage: safeSessionStorage(root),
        authReady: root.CryptoPulseAuthReady,
        setIntervalImpl: root.setInterval.bind(root)
      });
    });
  }

  function safeSessionStorage(scope) {
    try {
      return scope.sessionStorage || null;
    } catch {
      return null;
    }
  }
})(globalThis, function createTradingModeApi() {
  const MODE_PATH = "/api/v1/trading-mode";
  const CACHE_KEY = "cryptopulse.tradingMode";
  const REFRESH_MS = 60_000;
  const BANNER_ID = "live-mode-banner";
  const listeners = new Set();
  let current = { mode: "UNKNOWN", status: null };

  function normaliseMode(value) {
    return value === "LIVE" || value === "PAPER" ? value : "UNKNOWN";
  }

  // Picks the text for the current mode. UNKNOWN uses the neutral (live-safe) wording.
  function label(paperText, liveText) {
    return current.mode === "PAPER" ? paperText : liveText;
  }

  // "Paper Trade" / "LIVE Trade" / "Trade" (unknown) for trade rows and details.
  function tradeKind() {
    return current.mode === "PAPER" ? "Paper Trade" : current.mode === "LIVE" ? "LIVE Trade" : "Trade";
  }

  function badgeText(mode) {
    if (mode === "LIVE") {
      return "LIVE · REAL MONEY";
    }
    return mode === "PAPER" ? "PAPER MODE" : "MODE UNKNOWN";
  }

  function bannerMessage(mode, status) {
    if (mode === "LIVE" && status?.liveInactive) {
      return "LIVE mode is selected, but live trading is not active on the Raspberry Pi. Nothing is trading.";
    }
    if (mode === "LIVE") {
      return "LIVE TRADING · REAL MONEY · Orders are placed on your Bitvavo account";
    }
    return "Trading mode unknown · the Raspberry Pi did not report it";
  }

  // Mode-neutral wording for text that mentions paper/simulated trading. Elements marked
  // data-live-rewrite keep their original (PAPER) text and are rewritten while LIVE.
  const LIVE_REWRITES = Object.freeze([
    [/\bPaper-trading\b/g, "Live-trading"],
    [/\bpaper-trading\b/g, "live-trading"],
    [/\bPaper Trades\b/g, "Live Trades"],
    [/\bPaper Trading\b/g, "Live Trading"],
    [/\bPaper Portfolio\b/g, "Live Portfolio"],
    [/\bpaper-trade\b/g, "live-trade"],
    [/\bPaper BUY\/SELL\b/g, "Live BUY/SELL"],
    [/\bAll data is simulated; no real orders are placed\./g, "These are real-money trades placed on Bitvavo."],
    [/\bsimulated portfolios\b/g, "live Bitvavo portfolio"],
    [/\bsimulated portfolio\b/g, "live Bitvavo portfolio"],
    [/\bSimulated Balance\b/g, "Live Balance (real money)"],
    [/\bpaper (trades?|positions?|entry|strategies|portfolio|BUY|SELL)\b/gi, (_m, noun) => `live ${noun}`],
    [/\bpaper\b/gi, "live"],
    [/\bsimulated\b/gi, "real-money"]
  ]);

  function rewriteForLive(text) {
    return LIVE_REWRITES.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text);
  }

  function applyTextSwaps(documentRef, mode) {
    const live = mode === "LIVE";
    for (const element of documentRef.querySelectorAll("[data-live-rewrite]")) {
      if (element.dataset.textPaper === undefined) {
        element.dataset.textPaper = element.textContent;
      }
      element.textContent = live ? rewriteForLive(element.dataset.textPaper) : element.dataset.textPaper;
    }
    for (const element of documentRef.querySelectorAll("[data-text-live]")) {
      if (element.dataset.textPaper === undefined) {
        element.dataset.textPaper = element.textContent;
      }
      element.textContent = live ? element.dataset.textLive : element.dataset.textPaper;
    }
    for (const element of documentRef.querySelectorAll("[data-aria-live]")) {
      if (element.dataset.ariaPaper === undefined) {
        element.dataset.ariaPaper = element.getAttribute("aria-label") || "";
      }
      element.setAttribute("aria-label", live ? element.dataset.ariaLive : element.dataset.ariaPaper);
    }
  }

  function applyMode(documentRef, rawMode, status = null) {
    const mode = normaliseMode(rawMode);
    current = { mode, status };
    const body = documentRef.body;
    body.dataset.tradingMode = mode.toLowerCase();
    for (const badge of documentRef.querySelectorAll(".paper-mode-badge")) {
      badge.textContent = badgeText(mode);
      badge.dataset.tradingModeBadge = mode.toLowerCase();
    }
    const existing = documentRef.getElementById(BANNER_ID);
    if (mode === "PAPER") {
      existing?.remove();
    } else {
      const banner = existing || documentRef.createElement("div");
      banner.id = BANNER_ID;
      banner.className = `live-mode-banner${mode === "UNKNOWN" ? " is-unknown" : ""}`;
      banner.setAttribute("role", "status");
      banner.textContent = bannerMessage(mode, status);
      if (!existing) {
        body.prepend(banner);
      }
    }
    const title = documentRef.title.replace(/^(LIVE|UNKNOWN) · /, "");
    documentRef.title = mode === "LIVE" ? `LIVE · ${title}` : mode === "UNKNOWN" ? `UNKNOWN · ${title}` : title;
    applyTextSwaps(documentRef, mode);
    for (const listener of listeners) {
      listener(mode, status);
    }
    return mode;
  }

  function start({
    documentRef,
    fetchImpl,
    runtimeApi,
    storage = null,
    authReady = Promise.resolve(),
    setIntervalImpl = null
  }) {
    // Show the last known mode at once so a LIVE page never flashes as PAPER while loading.
    const cached = readCache(storage);
    if (cached) {
      applyMode(documentRef, cached);
    }

    async function refresh() {
      try {
        const response = await fetchImpl(runtimeApi.url(MODE_PATH), {
          method: "GET",
          credentials: "same-origin",
          headers: { accept: "application/json" },
          cache: "no-store"
        });
        const payload = response.ok ? await response.json() : null;
        const status = payload?.data?.tradingMode;
        const mode = normaliseMode(status?.mode);
        if (mode === "UNKNOWN") {
          throw new Error("The trading mode is not available.");
        }
        writeCache(storage, mode);
        applyMode(documentRef, mode, status);
        return status;
      } catch {
        // Keep a cached LIVE visible; otherwise do not claim PAPER.
        applyMode(documentRef, readCache(storage) === "LIVE" ? "LIVE" : "UNKNOWN", current.status);
        return null;
      }
    }

    const ready = Promise.resolve(authReady).then(refresh, refresh);
    if (setIntervalImpl) {
      setIntervalImpl(() => { void refresh(); }, REFRESH_MS);
    }
    return Object.assign(ready, { refresh });
  }

  function readCache(storage) {
    try {
      const value = storage?.getItem(CACHE_KEY);
      return value === "LIVE" || value === "PAPER" ? value : null;
    } catch {
      return null;
    }
  }

  function writeCache(storage, mode) {
    try {
      storage?.setItem(CACHE_KEY, mode);
    } catch {
      // Storage is optional.
    }
  }

  return Object.freeze({
    start,
    applyMode,
    rewriteForLive,
    label,
    tradeKind,
    mode: () => current.mode,
    status: () => current.status,
    isLive: () => current.mode === "LIVE",
    // Real-money wording unless the mode is known to be PAPER.
    isPaper: () => current.mode === "PAPER",
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  });
});
