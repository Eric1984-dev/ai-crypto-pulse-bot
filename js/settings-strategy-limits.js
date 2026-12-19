// Settings card: how many positions each strategy may keep open at once.
(function attachStrategyLimits(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.CryptoPulseStrategyLimits = api;
  if (root.document && typeof root.document.addEventListener === "function") {
    root.document.addEventListener("DOMContentLoaded", () => {
      if (root.document.querySelector("[data-strategy-limits-form]")) {
        api.start({
          documentRef: root.document,
          fetchImpl: root.fetch.bind(root),
          auth: root.CryptoPulseAuth,
          runtimeApi: root.CryptoPulseRuntimeApi,
          authReady: root.CryptoPulseAuthReady,
          confirmImpl: (message) => root.confirm(message)
        });
      }
    });
  }
})(globalThis, function createStrategyLimitsApi() {
  const PATH = "/api/v1/strategy-limits";

  function render(documentRef, view) {
    const list = documentRef.querySelector("[data-strategy-limits-list]");
    list.replaceChildren();
    for (const item of view.strategies) {
      const isCap = item.key === "regular-total" || item.key === "portfolio-total";
      const label = documentRef.createElement("label");
      label.textContent = isCap
        ? `Extra cap: ${item.name.toLowerCase()} (0–${item.max}, standard ${item.defaultValue})`
        : `${item.name} (0–${item.max}, standard ${item.defaultValue})`;
      const input = documentRef.createElement("input");
      input.type = "number";
      input.inputMode = "numeric";
      input.step = "1";
      input.min = "0";
      input.max = String(item.max);
      input.value = String(item.value);
      input.dataset.strategyLimit = item.key;
      label.append(input);
      list.append(label);
    }
    const hint = documentRef.createElement("p");
    hint.className = "card-description";
    hint.dataset.strategyLimitsSums = "";
    list.append(hint);
    const update = () => updateSums(documentRef);
    for (const input of list.querySelectorAll("[data-strategy-limit]")) {
      input.addEventListener("input", update);
    }
    update();
  }

  // The two "together" lines are caps, not sums; show what the single limits add up to.
  function updateSums(documentRef) {
    const value = (key) => Number(documentRef.querySelector(`[data-strategy-limit="${key}"]`)?.value) || 0;
    const regular = value("crash-rebound") + value("deep-dip") + value("trend-pullback");
    const all = regular + value("squeeze-breakout") + value("ai-trader");
    const hint = documentRef.querySelector("[data-strategy-limits-sums]");
    if (hint) {
      hint.textContent = `The limits above add up to ${regular} for the first three strategies and ${all} for all. The extra caps only matter when they are lower than these sums.`;
    }
  }

  function start({ documentRef, fetchImpl, auth, runtimeApi, authReady = Promise.resolve(), confirmImpl = () => true }) {
    const status = documentRef.querySelector("[data-strategy-limits-status]");
    const modeSelect = documentRef.querySelector("[data-strategy-limits-mode]");
    let all = null;
    const show = () => render(documentRef, all[modeSelect.value]);
    const form = documentRef.querySelector("[data-strategy-limits-form]");
    const setStatus = (message, state = "info") => {
      status.textContent = message;
      status.dataset.state = state;
    };

    async function call(method, body) {
      const headers = { accept: "application/json" };
      if (method === "PUT") {
        const session = await auth.getSession();
        if (!session) {
          throw new Error("Your session has expired. Sign in again.");
        }
        headers["content-type"] = "application/json";
        headers["x-csrf-token"] = session.csrfToken;
      }
      const response = await fetchImpl(runtimeApi.url(PATH), {
        method, credentials: "same-origin", headers, cache: "no-store",
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || !payload?.data?.strategyLimits?.PAPER) {
        throw new Error(payload?.error?.message || "The position limits are unavailable.");
      }
      return payload.data.strategyLimits;
    }

    async function run(method, body, doneMessage) {
      try {
        setStatus("Saving…");
        all = await call(method, body);
        show();
        setStatus(doneMessage, "ok");
      } catch (error) {
        setStatus(error.message || "The request failed.", "error");
      }
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const limits = {};
      for (const input of documentRef.querySelectorAll("[data-strategy-limit]")) {
        limits[input.dataset.strategyLimit] = input.value.trim();
      }
      void run("PUT", { mode: modeSelect.value, limits }, `Saved for ${modeSelect.value === "LIVE" ? "live" : "paper"} trading. The next trading cycle uses these limits.`);
    });
    documentRef.querySelector("[data-strategy-limits-reset]").addEventListener("click", () => {
      if (confirmImpl("Restore the standard position limits for this mode?")) {
        void run("PUT", { mode: modeSelect.value, reset: true }, "Standard limits restored.");
      }
    });

    modeSelect.addEventListener("change", () => { if (all) { show(); } });

    return Promise.resolve(authReady)
      .then(() => call("GET"))
      .then((view) => {
        all = view;
        modeSelect.value = view.activeMode === "LIVE" ? "LIVE" : "PAPER";
        show();
        setStatus("");
      })
      .catch((error) => setStatus(error.message || "The position limits are unavailable.", "error"));
  }

  return Object.freeze({ start, render });
});
