// Settings card: the euro size of one position, separately for paper and live trading.
(function attachTradeSize(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.CryptoPulseTradeSize = api;
  if (root.document && typeof root.document.addEventListener === "function") {
    root.document.addEventListener("DOMContentLoaded", () => {
      if (root.document.querySelector("[data-trade-size-form]")) {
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
})(globalThis, function createTradeSizeApi() {
  const PATH = "/api/v1/trade-size";

  function start({ documentRef, fetchImpl, auth, runtimeApi, authReady = Promise.resolve() }) {
    const $ = (selector) => documentRef.querySelector(selector);
    const status = $("[data-trade-size-status]");
    const setStatus = (message, state = "info") => {
      status.textContent = message;
      status.dataset.state = state;
    };
    const show = (view) => {
      $("[data-trade-size-paper]").value = String(view.sizes.PAPER);
      $("[data-trade-size-live]").value = String(view.sizes.LIVE);
      $("[data-trade-size-push]").value = String(view.sizes.PUSH ?? view.pushDefaultSize ?? 50);
      for (const input of [$("[data-trade-size-paper]"), $("[data-trade-size-live]"), $("[data-trade-size-push]")]) {
        input.min = String(view.min);
        input.max = String(view.max);
      }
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
      if (!response.ok || !payload?.data?.tradeSize) {
        throw new Error(payload?.error?.message || "The trade size is unavailable.");
      }
      return payload.data.tradeSize;
    }

    $("[data-trade-size-form]").addEventListener("submit", (event) => {
      event.preventDefault();
      setStatus("Saving…");
      call("PUT", {
        sizes: {
          PAPER: $("[data-trade-size-paper]").value.trim(),
          LIVE: $("[data-trade-size-live]").value.trim(),
          PUSH: $("[data-trade-size-push]").value.trim()
        }
      }).then((view) => { show(view); setStatus("Saved. The next trading cycle uses these sizes.", "ok"); })
        .catch((error) => setStatus(error.message || "The trade size could not be saved.", "error"));
    });

    return Promise.resolve(authReady)
      .then(() => call("GET"))
      .then((view) => { show(view); setStatus(""); })
      .catch((error) => setStatus(error.message || "The trade size is unavailable.", "error"));
  }

  return Object.freeze({ start });
});
