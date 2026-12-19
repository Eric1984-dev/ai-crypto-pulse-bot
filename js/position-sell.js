// "Sell now" button on an open position: asks the Raspberry Pi what the sale would yield after
// costs, shows it in euros, and only sells after the operator confirms. In live mode the sale is a
// real market order on Bitvavo.
(function attachPositionSell(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.CryptoPulsePositionSell = api;
  if (root.document && typeof root.document.addEventListener === "function") {
    root.document.addEventListener("click", (event) => {
      const button = event.target?.closest?.("[data-sell-now]");
      if (!button) {
        return;
      }
      void api.sellNow({
        positionId: button.dataset.positionId,
        symbol: button.dataset.symbol,
        button,
        fetchImpl: root.fetch.bind(root),
        auth: root.CryptoPulseAuth,
        runtimeApi: root.CryptoPulseRuntimeApi,
        confirmImpl: (message) => root.confirm(message),
        notify: (message) => root.alert(message),
        mode: root.CryptoPulseTradingMode?.mode?.() ?? null,
        done: () => root.location.reload()
      });
    });
  }
})(globalThis, function createPositionSellApi() {
  const PATH = "/api/v1/position-sell";
  const eur = (value) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(value);
  const signed = (value) => `${value >= 0 ? "+" : "−"}${eur(Math.abs(value))}`;

  function describe(sale, symbol, live) {
    return [
      `Sell ${symbol} now at the current price?`,
      "",
      `Price: ${eur(sale.price)}  ·  amount: ${sale.amount}`,
      `Costs: fee ${eur(sale.fee)} + slippage ${eur(sale.slippage)} (already included below)`,
      `You receive about ${eur(sale.netProceeds)}`,
      `Result of this trade: ${signed(sale.pnl)}`,
      "",
      live
        ? "LIVE: this places a REAL market order on Bitvavo. The final amount can differ slightly."
        : "Paper trading: simulated, no real money."
    ].join("\n");
  }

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
    if (!response.ok || !payload?.data?.sale) {
      throw new Error(payload?.error?.message || "The sale could not be prepared.");
    }
    return payload.data;
  }

  async function sellNow({ positionId, symbol, button, fetchImpl, auth, runtimeApi, confirmImpl, notify, mode, done }) {
    if (button) {
      button.disabled = true;
    }
    try {
      const { sale } = await call(fetchImpl, auth, runtimeApi, { action: "preview", positionId });
      if (!confirmImpl(describe(sale, symbol, mode === "LIVE"))) {
        return false;
      }
      const result = await call(fetchImpl, auth, runtimeApi, { action: "execute", positionId });
      notify(`Sold ${symbol}. Result: ${signed(result.sale.pnl)} (costs included).`);
      done();
      return true;
    } catch (error) {
      notify(error.message || "The sale failed. Nothing was changed.");
      return false;
    } finally {
      if (button) {
        button.disabled = false;
      }
    }
  }

  return Object.freeze({ sellNow, describe });
});
