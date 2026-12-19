// Emergency control on the dashboard: stop all trading, resume, or sell every open position.
// "Stop" blocks new positions in every strategy (paper and live); the Pi keeps collecting candles and
// market data and keeps managing exits of positions that stay open. "Sell all" first shows what the
// sale yields in euros (fees and slippage included) and only sells after the operator confirms.
(function attachEmergency(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.CryptoPulseEmergency = api;
  if (root.document && typeof root.document.addEventListener === "function") {
    root.document.addEventListener("click", (event) => {
      const button = event.target?.closest?.("[data-emergency-action]");
      if (!button) {
        return;
      }
      void api.handle({
        action: button.dataset.emergencyAction,
        button,
        documentRef: root.document,
        fetchImpl: root.fetch.bind(root),
        auth: root.CryptoPulseAuth,
        runtimeApi: root.CryptoPulseRuntimeApi,
        done: () => root.location.reload()
      });
    });
  }
})(globalThis, function createEmergencyApi() {
  const PATH = "/api/v1/emergency";
  const LIVE_PHRASE = "SELL ALL";
  const eur = (value) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(value);
  const signed = (value) => `${value >= 0 ? "+" : "−"}${eur(Math.abs(value))}`;
  const tone = (value) => (value >= 0 ? "positive" : "negative");

  async function call(fetchImpl, auth, runtimeApi, body) {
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
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || !payload?.data) {
      throw new Error(payload?.error?.message || "The emergency action failed.");
    }
    return payload.data;
  }

  // Fills the popup with the preview: one row per position and the total, green or red as a whole.
  function renderPreview(documentRef, data) {
    const total = Number(data.totalPnl);
    const list = documentRef.querySelector("[data-emergency-items]");
    list.replaceChildren(...data.items.map((item) => {
      const row = documentRef.createElement("li");
      row.dataset.tone = tone(item.pnl);
      row.textContent = `${item.symbol}  ${signed(item.pnl)}`;
      return row;
    }));
    const totalNode = documentRef.querySelector("[data-emergency-total]");
    totalNode.textContent = data.items.length === 0 ? eur(0) : signed(total);
    totalNode.dataset.tone = tone(total);
    documentRef.querySelector("[data-emergency-costs]").textContent = data.items.length === 0
      ? "There are no open positions to sell."
      : `${data.items.length} position${data.items.length === 1 ? "" : "s"} · fees and slippage of ${eur(data.totalFees)} are already included.`;
    documentRef.querySelector("[data-emergency-skipped]").textContent = data.skipped.length > 0
      ? `Cannot be sold right now: ${data.skipped.map((item) => item.symbol).join(", ")}.`
      : "";
    const live = data.mode === "LIVE";
    documentRef.querySelector("[data-emergency-live-note]").hidden = !live;
    const phrase = documentRef.querySelector("[data-emergency-phrase]");
    phrase.hidden = !live;
    phrase.value = "";
    documentRef.querySelector("[data-emergency-confirm]").disabled = data.items.length === 0;
  }

  async function handle({ action, button, documentRef, fetchImpl, auth, runtimeApi, done }) {
    const notify = (message) => { documentRef.defaultView?.alert?.(message); };
    if (button) {
      button.disabled = true;
    }
    try {
      if (action === "stop" || action === "resume") {
        await call(fetchImpl, auth, runtimeApi, { action });
        done();
        return true;
      }
      if (action === "sell-all") {
        const preview = await call(fetchImpl, auth, runtimeApi, { action: "preview_sell_all" });
        const dialog = documentRef.querySelector("[data-emergency-dialog]");
        renderPreview(documentRef, preview);
        dialog.showModal();
        return true;
      }
      if (action === "confirm-sell-all") {
        const phrase = documentRef.querySelector("[data-emergency-phrase]");
        const result = await call(fetchImpl, auth, runtimeApi, {
          action: "sell_all", confirmation: phrase.hidden ? undefined : phrase.value.trim()
        });
        notify(`Trading stopped and ${result.items.length} position(s) sold. Result: ${signed(result.totalPnl)} (costs included).`);
        done();
        return true;
      }
      if (action === "cancel") {
        documentRef.querySelector("[data-emergency-dialog]").close();
        return false;
      }
      return false;
    } catch (error) {
      notify(error.message || "The action failed. Check the state on the dashboard.");
      return false;
    } finally {
      if (button) {
        button.disabled = false;
      }
    }
  }

  return Object.freeze({ handle, renderPreview, signed, tone, LIVE_PHRASE });
});
