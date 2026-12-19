// Settings card: switch between PAPER (simulated) and LIVE (real money on Bitvavo).
// The Raspberry Pi enforces every rule (flag, credentials, balance, confirmation phrase); this
// card only collects the operator's confirmation and shows why LIVE is or is not available.
(function attachTradingModeSettings(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.CryptoPulseTradingModeSettings = api;
  if (root.document && typeof root.document.addEventListener === "function") {
    root.document.addEventListener("DOMContentLoaded", () => {
      if (root.document.querySelector("[data-trading-mode-card]")) {
        api.start({
          documentRef: root.document,
          fetchImpl: root.fetch.bind(root),
          auth: root.CryptoPulseAuth,
          runtimeApi: root.CryptoPulseRuntimeApi,
          authReady: root.CryptoPulseAuthReady,
          reload: () => root.location.reload(),
          confirmImpl: (message) => root.confirm(message)
        });
      }
    });
  }
})(globalThis, function createTradingModeSettingsApi() {
  const MODE_PATH = "/api/v1/trading-mode";
  const CREDENTIALS_PATH = "/api/v1/live-credentials";
  const eur = (value) => Number.isFinite(value)
    ? new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(value)
    : "—";

  function render(documentRef, status) {
    const $ = (selector) => documentRef.querySelector(selector);
    const pill = $("[data-trading-mode-pill]");
    const since = $("[data-trading-mode-since]");
    const blockers = $("[data-trading-mode-blockers]");
    const facts = $("[data-trading-mode-facts]");
    const startForm = $("[data-trading-live-form]");
    const activePanel = $("[data-trading-live-active]");
    const isLive = status.mode === "LIVE";

    pill.textContent = isLive ? (status.liveInactive ? "LIVE · NOT ACTIVE" : "LIVE · REAL MONEY") : "PAPER · SIMULATED";
    pill.dataset.state = isLive ? "emergency_stop" : "paused";
    since.textContent = status.changedAt
      ? `Since ${new Date(status.changedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}`
      : "Default mode";

    blockers.replaceChildren();
    const showBlockers = !isLive && status.blockers.length > 0;
    for (const blocker of showBlockers ? status.blockers : []) {
      const item = documentRef.createElement("li");
      item.textContent = blocker.message;
      blockers.append(item);
    }
    blockers.hidden = !showBlockers;

    const rows = [
      ["Bitvavo EUR available", status.exchange.configured
        ? (status.exchange.reachable ? eur(status.exchange.eurAvailable) : "Not reachable")
        : "Save the Bitvavo keys below first"],
      ["Live portfolio value", status.live.funded ? eur(status.live.portfolioValue) : "Not started"],
      ["Open live positions", String(status.live.openPositions)],
      ["Largest single order", eur(status.limits.maxOrderEur)],
      ["Largest live capital", eur(status.limits.maxCapitalEur)]
    ];
    facts.replaceChildren();
    for (const [name, value] of rows) {
      const term = documentRef.createElement("dt");
      term.textContent = name;
      const detail = documentRef.createElement("dd");
      detail.textContent = value;
      facts.append(term, detail);
    }

    const saved = status.credentials;
    $("[data-bitvavo-saved]").textContent = saved?.configured
      ? `Keys saved (API key ending …${saved.keyHint}).`
      : "No Bitvavo keys saved yet.";
    for (const [selector, value] of [
      ["[data-bitvavo-max-capital]", status.limits.maxCapitalEur],
      ["[data-bitvavo-max-order]", status.limits.maxOrderEur]
    ]) {
      const input = $(selector);
      if (documentRef.activeElement !== input && input.value === "") {
        input.value = String(value);
      }
    }
    $("[data-bitvavo-test]").hidden = !saved?.configured;
    $("[data-bitvavo-clear]").hidden = !saved?.configured || isLive;

    startForm.hidden = isLive;
    activePanel.hidden = !isLive;
    $("[data-paper-ack-wrap]").hidden = status.live.openPositions === 0;
    $("[data-live-capital-wrap]").hidden = status.live.funded;
    $("[data-live-reset-details]").hidden = status.live.openPositions > 0;
    $("[data-live-start-note]").textContent = status.live.funded
      ? `The live portfolio keeps its history (${eur(status.live.portfolioValue)} now). Starting resumes it.`
      : "Leave the amount empty to trade with your available Bitvavo balance (capped at the largest live capital).";
  }

  function start({
    documentRef, fetchImpl, auth, runtimeApi,
    authReady = Promise.resolve(), reload = () => {}, confirmImpl = () => true
  }) {
    const $ = (selector) => documentRef.querySelector(selector);
    const statusLine = $("[data-trading-mode-status]");
    const setStatus = (message, state = "info") => {
      statusLine.textContent = message;
      statusLine.dataset.state = state;
    };
    let status = null;

    async function readStatus(response) {
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || !payload?.data?.tradingMode) {
        throw new Error(payload?.error?.message || "The trading mode is unavailable.");
      }
      return payload.data.tradingMode;
    }

    async function load() {
      status = await readStatus(await fetchImpl(runtimeApi.url(MODE_PATH), {
        method: "GET", credentials: "same-origin", headers: { accept: "application/json" }, cache: "no-store"
      }));
      render(documentRef, status);
      updateStartButton();
    }

    async function send(body, busyMessage) {
      setStatus(busyMessage);
      for (const button of documentRef.querySelectorAll("[data-trading-mode-card] button")) {
        button.disabled = true;
      }
      try {
        const session = await auth.getSession();
        if (!session) {
          throw new Error("Your session has expired. Sign in again.");
        }
        status = await readStatus(await fetchImpl(runtimeApi.url(MODE_PATH), {
          method: "PUT",
          credentials: "same-origin",
          headers: { accept: "application/json", "content-type": "application/json", "x-csrf-token": session.csrfToken },
          body: JSON.stringify(body),
          cache: "no-store"
        }));
        setStatus(status.mode === "LIVE" ? "LIVE trading is now ON. Reloading…" : "Back to paper trading. Reloading…", "ok");
        setTimeout(reload, 900);
      } catch (error) {
        setStatus(error.message || "The change could not be saved.", "error");
        render(documentRef, status);
        updateStartButton();
      }
    }

    async function sendCredentials(body, busyMessage) {
      const result = $("[data-bitvavo-result]");
      result.textContent = busyMessage;
      for (const button of documentRef.querySelectorAll("[data-bitvavo-form] button")) {
        button.disabled = true;
      }
      try {
        const session = await auth.getSession();
        if (!session) {
          throw new Error("Your session has expired. Sign in again.");
        }
        const response = await fetchImpl(runtimeApi.url(CREDENTIALS_PATH), {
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
        if (!response.ok) {
          throw new Error(payload?.error?.message || "The request failed.");
        }
        if (payload?.data?.tradingMode) {
          status = payload.data.tradingMode;
        }
        const test = payload?.data?.test;
        result.textContent = test
          ? (test.ok
            ? `Connected. EUR available: ${eur(test.eurAvailable)}${test.otherAssets.length ? `; other coins on the account: ${test.otherAssets.join(", ")} (the bot never touches these)` : ""}. BTC-EUR tradable: ${test.btcEurTradable ? "yes" : "no"}.`
            : test.message)
          : (body.action === "clear" ? "Keys removed." : "Saved.");
        $("[data-bitvavo-key]").value = "";
        $("[data-bitvavo-secret]").value = "";
        render(documentRef, status);
      } catch (error) {
        result.textContent = error.message || "The request failed.";
      } finally {
        for (const button of documentRef.querySelectorAll("[data-bitvavo-form] button")) {
          button.disabled = false;
        }
        if (status) {
          render(documentRef, status);
          updateStartButton();
        }
      }
    }

    $("[data-bitvavo-form]").addEventListener("submit", (event) => {
      event.preventDefault();
      void sendCredentials({
        action: "save",
        apiKey: $("[data-bitvavo-key]").value.trim(),
        apiSecret: $("[data-bitvavo-secret]").value.trim(),
        maxCapitalEur: $("[data-bitvavo-max-capital]").value.trim(),
        maxOrderEur: $("[data-bitvavo-max-order]").value.trim()
      }, "Saving…");
    });
    $("[data-bitvavo-test]").addEventListener("click", () => {
      void sendCredentials({ action: "test" }, "Testing the connection (read only, no order)…");
    });
    $("[data-bitvavo-clear]").addEventListener("click", () => {
      if (confirmImpl("Remove the saved Bitvavo keys from the Raspberry Pi?")) {
        void sendCredentials({ action: "clear" }, "Removing…");
      }
    });

    function phraseOk(input) {
      return input.value === (status?.confirmationPhrase || "START LIVE TRADING");
    }

    function updateStartButton() {
      if (!status) {
        return;
      }
      $("[data-live-start]").disabled = !(status.liveAvailable && phraseOk($("[data-live-phrase]")) && $("[data-live-ack]").checked);
      $("[data-live-reset]").disabled = !(status.liveAvailable && phraseOk($("[data-live-reset-phrase]")));
    }

    for (const selector of ["[data-live-phrase]", "[data-live-ack]", "[data-live-reset-phrase]"]) {
      $(selector).addEventListener("input", updateStartButton);
      $(selector).addEventListener("change", updateStartButton);
    }

    $("[data-trading-live-form]").addEventListener("submit", (event) => {
      event.preventDefault();
      const capital = $("[data-live-capital]").value.trim();
      if (!confirmImpl("Start LIVE trading with REAL money on your Bitvavo account? The bot will place real orders without asking per trade.")) {
        return;
      }
      void send({
        mode: "LIVE",
        confirmation: $("[data-live-phrase]").value,
        acknowledgeRisk: $("[data-live-ack]").checked,
        ...(capital ? { capitalEur: Number(capital) } : {})
      }, "Starting live trading…");
    });

    $("[data-live-reset]").addEventListener("click", () => {
      if (!confirmImpl("Reset the live portfolio to your current Bitvavo EUR balance? Its trade history stays, but its profit/loss starts again from this amount.")) {
        return;
      }
      void send({
        mode: "LIVE",
        confirmation: $("[data-live-reset-phrase]").value,
        acknowledgeRisk: true,
        resetLivePortfolio: true
      }, "Resetting the live portfolio…");
    });

    $("[data-paper-switch]").addEventListener("click", () => {
      if (!confirmImpl("Switch back to PAPER (simulated) trading? The bot stops placing real orders.")) {
        return;
      }
      void send({
        mode: "PAPER",
        acknowledgeOpenPositions: $("[data-paper-ack]").checked
      }, "Switching to paper trading…");
    });

    return Promise.resolve(authReady).then(load).then(() => setStatus("")).catch((error) => {
      setStatus(error.message || "The trading mode is unavailable.", "error");
    });
  }

  return Object.freeze({ start, render });
});
