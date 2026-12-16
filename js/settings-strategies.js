(function attachStrategySettings(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.CryptoPulseStrategySettings = api;
  if (root.document && typeof root.document.addEventListener === "function") {
    root.document.addEventListener("DOMContentLoaded", () => {
      if (root.document.querySelector("[data-strategy-switch-list]")) {
        api.start({
          documentRef: root.document,
          fetchImpl: root.fetch.bind(root),
          auth: root.CryptoPulseAuth,
          runtimeApi: root.CryptoPulseRuntimeApi,
          confirmImpl: (message) => root.confirm(message),
          authReady: root.CryptoPulseAuthReady
        });
      }
    });
  }
})(globalThis, function createStrategySettingsApi() {
  const SWITCH_PATH = "/api/v1/strategy-switches";

  function formatChange(item) {
    if (!item.changedAt) {
      return "Never switched; active by default.";
    }
    const time = new Date(item.changedAt);
    const when = Number.isFinite(time.getTime())
      ? time.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
      : "unknown time";
    return `${item.enabled ? "Switched on" : "Switched off"} on ${when}.`;
  }

  function render(documentRef, strategies, { onToggle, busyKey = null }) {
    const list = documentRef.querySelector("[data-strategy-switch-list]");
    list.replaceChildren();
    for (const item of strategies) {
      const row = documentRef.createElement("li");
      row.className = `strategy-switch-row${item.enabled ? "" : " is-inactive"}`;
      row.dataset.strategySwitch = item.key;
      const name = documentRef.createElement("strong");
      name.textContent = `${item.name} ${item.interval}`;
      const pill = documentRef.createElement("span");
      pill.className = "status-pill";
      pill.dataset.state = item.enabled ? "active" : "inactive";
      pill.textContent = item.enabled ? "ACTIVE" : "INACTIVE";
      const note = documentRef.createElement("span");
      note.className = "strategy-switch-note";
      note.textContent = item.key === "ai-trader"
        ? `${formatChange(item)} While off, the AI makes no model calls and uses no tokens.`
        : formatChange(item);
      const button = documentRef.createElement("button");
      button.type = "button";
      button.className = "button-link";
      button.textContent = item.enabled ? "Switch off" : "Switch on";
      button.disabled = busyKey !== null;
      button.addEventListener("click", () => onToggle(item));
      row.append(name, pill, note, button);
      list.append(row);
    }
  }

  function start({
    documentRef,
    fetchImpl,
    auth,
    runtimeApi,
    confirmImpl = () => true,
    authReady = Promise.resolve()
  }) {
    const status = documentRef.querySelector("[data-strategy-switch-status]");
    const setStatus = (message, state = "info") => {
      if (status) {
        status.textContent = message;
        status.dataset.state = state;
      }
    };
    let strategies = [];

    async function readJson(response) {
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || !Array.isArray(payload?.data?.strategies)) {
        throw new Error(payload?.error?.message || "The strategy settings are unavailable.");
      }
      return payload.data.strategies;
    }

    async function load() {
      const response = await fetchImpl(runtimeApi.url(SWITCH_PATH), {
        method: "GET",
        credentials: "same-origin",
        headers: { accept: "application/json" },
        cache: "no-store"
      });
      strategies = await readJson(response);
    }

    async function toggle(item) {
      const enabling = !item.enabled;
      if (!enabling && !confirmImpl(
        `Switch off ${item.name}? It will open no new positions. Positions it already holds stay open and are still closed by their normal exits and stops.`
      )) {
        return;
      }
      render(documentRef, strategies, { onToggle: toggle, busyKey: item.key });
      setStatus(`Saving ${item.name}…`);
      try {
        const session = await auth.getSession();
        if (!session) {
          throw new Error("Your session has expired. Sign in again.");
        }
        const response = await fetchImpl(runtimeApi.url(SWITCH_PATH), {
          method: "PUT",
          credentials: "same-origin",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "x-csrf-token": session.csrfToken
          },
          body: JSON.stringify({ strategy: item.key, enabled: enabling }),
          cache: "no-store"
        });
        strategies = await readJson(response);
        setStatus(`${item.name} is now ${enabling ? "active" : "inactive"}.`, "ok");
      } catch (error) {
        setStatus(error.message || "The change could not be saved.", "error");
      }
      render(documentRef, strategies, { onToggle: toggle });
    }

    return Promise.resolve(authReady).then(load).then(() => {
      render(documentRef, strategies, { onToggle: toggle });
      setStatus("");
    }).catch((error) => {
      setStatus(error.message || "The strategy settings are unavailable.", "error");
    });
  }

  return Object.freeze({ start, render, formatChange });
});
