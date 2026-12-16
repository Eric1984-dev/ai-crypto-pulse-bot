(function attachAiTraderSettings(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.CryptoPulseAiTraderSettings = api;
  if (root.document && typeof root.document.addEventListener === "function") {
    root.document.addEventListener("DOMContentLoaded", () => {
      if (root.document.querySelector("[data-ai-settings-form]")) {
        api.start({
          documentRef: root.document,
          fetchImpl: root.fetch.bind(root),
          auth: root.CryptoPulseAuth,
          runtimeApi: root.CryptoPulseRuntimeApi,
          authReady: root.CryptoPulseAuthReady
        });
      }
    });
  }
})(globalThis, function createAiTraderSettingsApi() {
  const PATH = "/api/v1/ai-trader-settings";
  const FIELDS = Object.freeze([
    ["maxCallsPerDay", "data-ai-setting-calls"],
    ["scanIntervalMinutes", "data-ai-setting-scan"],
    ["reviewIntervalMinutes", "data-ai-setting-review"]
  ]);

  function formatTokens(value) {
    const number = Number(value) || 0;
    return number >= 1000 ? `${(number / 1000).toFixed(1)}k` : String(number);
  }

  // Fills the form and the usage summary from the AI Trader status object.
  function render(documentRef, status) {
    const data = status && typeof status === "object" ? status : {};
    const bounds = data.settings && data.settings.bounds ? data.settings.bounds : {};
    for (const [key, attribute] of FIELDS) {
      const input = documentRef.querySelector(`[${attribute}]`);
      if (!input) {
        continue;
      }
      if (Number.isFinite(data[key])) {
        input.value = String(data[key]);
      }
      if (bounds[key]) {
        input.min = String(bounds[key].min);
        input.max = String(bounds[key].max);
      }
    }
    const usage = documentRef.querySelector("[data-ai-settings-usage]");
    if (usage) {
      const today = data.today || {};
      usage.textContent = data.enabled === true
        ? `Today: ${Number(today.calls) || 0} of ${data.maxCallsPerDay ?? "?"} calls, ${formatTokens((Number(today.inputTokens) || 0) + (Number(today.outputTokens) || 0))} of ${formatTokens(data.maxTokensPerDay)} tokens. Provider: ${data.provider}, model ${data.model}.`
        : `The AI Trader is not configured on the Raspberry Pi (${data.reason || "unknown"}), so no model calls are made.`;
    }
  }

  function readForm(documentRef) {
    const body = {};
    for (const [key, attribute] of FIELDS) {
      const input = documentRef.querySelector(`[${attribute}]`);
      const value = input ? Number(input.value) : NaN;
      if (!Number.isSafeInteger(value)) {
        throw new Error("Enter whole numbers in every field.");
      }
      body[key] = value;
    }
    return body;
  }

  function start({ documentRef, fetchImpl, auth, runtimeApi, authReady = Promise.resolve() }) {
    const status = documentRef.querySelector("[data-ai-settings-status]");
    const setStatus = (message, state = "info") => {
      if (status) {
        status.textContent = message;
        status.dataset.state = state;
      }
    };

    async function readStatus(response) {
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || !payload?.data?.aiTrader) {
        throw new Error(payload?.error?.message || "The AI Trader settings are unavailable.");
      }
      return payload.data.aiTrader;
    }

    async function load() {
      const response = await fetchImpl(runtimeApi.url(PATH), {
        method: "GET", credentials: "same-origin", headers: { accept: "application/json" }, cache: "no-store"
      });
      render(documentRef, await readStatus(response));
    }

    async function save(event) {
      event?.preventDefault?.();
      setStatus("Saving…");
      try {
        const body = readForm(documentRef);
        const session = await auth.getSession();
        if (!session) {
          throw new Error("Your session has expired. Sign in again.");
        }
        const response = await fetchImpl(runtimeApi.url(PATH), {
          method: "PUT",
          credentials: "same-origin",
          headers: { accept: "application/json", "content-type": "application/json", "x-csrf-token": session.csrfToken },
          body: JSON.stringify(body),
          cache: "no-store"
        });
        render(documentRef, await readStatus(response));
        setStatus("Saved. The new limits apply from the next check (within a minute).", "ok");
      } catch (error) {
        setStatus(error.message || "The settings could not be saved.", "error");
      }
    }

    documentRef.querySelector("[data-ai-settings-form]")?.addEventListener("submit", save);
    return Promise.resolve(authReady).then(load).then(() => setStatus("")).catch((error) => {
      setStatus(error.message || "The AI Trader settings are unavailable.", "error");
    });
  }

  return Object.freeze({ render, readForm, start });
});
