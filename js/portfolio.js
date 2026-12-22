(function attachPortfolio(root, createApi) {
  const formatters = typeof module !== "undefined" && module.exports
    ? require("./formatters.js")
    : root.CryptoPulseFormatters;
  const api = createApi(formatters);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    api.startPortfolio({ windowRef: window, documentRef: document });
  }
})(globalThis, function createPortfolioApi(formatters) {
  const refreshIntervalMs = 30000;
  const numberFormat = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 8 });
  const runtimeApiUrl = (path) => {
    if (!globalThis.CryptoPulseRuntimeApi) {
      throw new Error("Raspberry Pi runtime API is not configured.");
    }
    return globalThis.CryptoPulseRuntimeApi.url(path);
  };

  async function requestPortfolioData(fetchImpl) {
    const response = await fetchImpl(runtimeApiUrl("/api/v1/dashboard-data"), {
      method: "GET",
      cache: "no-store",
      credentials: "include",
      headers: { Accept: "application/json" }
    });
    if (response.status === 401) {
      const error = new Error("Authentication is required.");
      error.status = 401;
      throw error;
    }
    if (!response.ok) {
      throw new Error("Portfolio data is unavailable.");
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Portfolio data response is invalid.");
    }
    if (!result || !result.data || typeof result.data !== "object"
      || !result.data.portfolio || !result.data.openPositions || !result.data.recentTrades) {
      throw new Error("Portfolio data response is invalid.");
    }
    return result.data;
  }

  function renderPortfolio(data, documentRef) {
    const portfolio = data.portfolio;
    setText(documentRef, "count", formatCount(portfolio.count));
    setText(documentRef, "portfolioValue", formatCurrency(portfolio.portfolioValue));
    setText(documentRef, "availableBalance", formatCurrency(portfolio.availableBalance));
    setText(documentRef, "totalPnl", formatCurrency(portfolio.totalPnl), portfolio.totalPnl);
    setText(documentRef, "realizedPnl", formatCurrency(portfolio.realizedPnl), portfolio.realizedPnl);
    setText(documentRef, "unrealizedPnl", formatCurrency(portfolio.unrealizedPnl), portfolio.unrealizedPnl);
    setText(documentRef, "dailyPnl", formatCurrency(portfolio.dailyPnl), portfolio.dailyPnl);
    setText(documentRef, "winRate", formatPercent(portfolio.winRate));
    setText(documentRef, "openPositions", formatCount(data.openPositions.count));
    setText(documentRef, "paperTrades", formatCount(
      data.recentTrades.tradeCount === undefined
        ? data.recentTrades.count
        : data.recentTrades.tradeCount
    ));

    renderCollection(documentRef, "positions", data.openPositions.items, (item) => {
      const currentPrice = item.current_market_price === undefined
        ? item.current_price
        : item.current_market_price;
      const metrics = item.current_market_price === undefined
        ? null
        : formatters.getOpenPositionMetrics(item);
      const unrealizedPnl = metrics ? metrics.unrealizedPnl : item.unrealized_pnl;
      const currentSignal = item.latest_ai_decision
        ? `${item.latest_ai_decision} (${item.latest_ai_strategy_version || "Unversioned"})`
        : "No current signal";
      const scalperExitDetails = item.opened_by_strategy_version === "3.2.0-inventory-scalper"
        ? ` · Net target ${formatPercent(item.target_net_profit_pct)} · Target ${formatters.formatPrice(item.target_price)} · Stop ${formatters.formatPrice(item.stop_price)} · Expires ${formatters.formatTimestamp(item.expiry_timestamp)}`
        : "";
      return [
        `${item.symbol || "—"} · ${formatters.formatQuantity(item.amount)} units`,
        `OPENED BY: ${item.opened_by_strategy_version} · CURRENT SIGNAL: ${currentSignal} · Entry ${formatters.formatPrice(item.entry_price)} · Current ${formatters.formatPrice(currentPrice)} · P&L ${formatCurrency(unrealizedPnl)} · Opened ${formatters.formatTimestamp(item.created_at)}${scalperExitDetails}`,
        item.symbol
      ];
    });
    renderCollection(documentRef, "trades", data.recentTrades.items, (item) => {
      const side = typeof item.side === "string" ? item.side.toUpperCase() : "—";
      const executionLabel = item.execution_reason === "PARTIAL_PROFIT_TAKE"
        ? " · Partial +1.0% net-profit take"
        : item.execution_reason === "MEANREV_STOP_LOSS_EXIT"
          ? " · Mean-reversion -0.6% stop"
          : item.execution_reason === "MEANREV_TRAILING_TP_EXIT"
            ? " · Mean-reversion trailing take profit"
            : item.execution_reason === "INVENTORY_SCALPER_TARGET_EXIT"
              ? " · Inventory Scalper net target"
              : item.execution_reason === "INVENTORY_SCALPER_HARD_STOP_EXIT"
                ? " · Inventory Scalper hard stop"
                : item.execution_reason === "INVENTORY_SCALPER_TIME_STOP_EXIT"
                  ? " · Inventory Scalper 30-minute time stop"
                  : item.execution_reason === "INVENTORY_SCALPER_REGIME_EXIT"
                    ? " · Inventory Scalper 1h regime exit"
                    : "";
      const scalperMetadata = item.strategy_version === "3.2.0-inventory-scalper"
        ? ` · Net target ${formatPercent(item.target_net_profit_pct)} · Target ${formatters.formatPrice(item.target_price)} · Stop ${formatters.formatPrice(item.stop_price)} · Expires ${formatters.formatTimestamp(item.expiry_timestamp)}`
        : "";
      return [
        `${side} ${item.symbol || "—"} · ${formatters.formatQuantity(item.quantity)} units`,
        `Strategy: ${item.strategy_version || "legacy-unknown"} · Price ${formatters.formatPrice(item.price)}${executionLabel}${scalperMetadata} · ${formatters.formatTradeValueDetails(item).join(" · ")} · Executed ${formatters.formatTimestamp(item.created_at)}`,
        item.symbol,
        side,
        item
      ];
    });
  }

  function startPortfolio({
    windowRef = window,
    documentRef = document,
    fetchImpl = windowRef.fetch.bind(windowRef)
  } = {}) {
    if (!documentRef.querySelector("[data-portfolio-page]")) {
      return () => {};
    }

    const loading = documentRef.querySelector("[data-portfolio-loading]");
    const errorMessage = documentRef.querySelector("[data-portfolio-error]");
    const retryButton = documentRef.querySelector("[data-portfolio-retry]");
    let activeLoad = null;
    let pollingCleanup = null;
    let refreshPending = false;
    let disposed = false;
    let realtimeCleanup = null;

    const refresh = () => {
      if (disposed) {
        return Promise.resolve();
      }
      if (activeLoad) {
        refreshPending = true;
        return activeLoad;
      }
      if (loading) {
        loading.hidden = false;
      }
      if (retryButton) {
        retryButton.hidden = true;
      }
      activeLoad = requestPortfolioData(fetchImpl)
        .then((data) => {
          renderPortfolio(data, documentRef);
          if (errorMessage) {
            errorMessage.hidden = true;
            errorMessage.textContent = "";
          }
        })
        .catch((error) => {
          if (error.status === 401 && typeof windowRef.location?.assign === "function") {
            windowRef.location.assign("/login.html");
            return;
          }
          if (errorMessage) {
            errorMessage.textContent = "Portfolio data could not be loaded. The last known values are still shown.";
            errorMessage.hidden = false;
          }
          if (retryButton) {
            retryButton.hidden = false;
          }
        })
        .finally(() => {
          if (loading) {
            loading.hidden = true;
          }
          activeLoad = null;
          if (refreshPending && !disposed) {
            refreshPending = false;
            void refresh();
          }
        });
      return activeLoad;
    };

    const onVisibilityChange = () => {
      if (documentRef.visibilityState === "visible") {
        refresh();
        startPolling();
      } else {
        stopPolling();
      }
    };
    const startPolling = () => {
      if (pollingCleanup === null && documentRef.visibilityState !== "hidden") {
        const realtime = windowRef.CryptoPulseRealtime;
        if (realtime && typeof realtime.startAlignedPolling === "function") {
          pollingCleanup = realtime.startAlignedPolling({
            callback: refresh,
            intervalMs: refreshIntervalMs,
            windowRef
          });
          return;
        }
        const timer = windowRef.setInterval(refresh, refreshIntervalMs);
        pollingCleanup = () => windowRef.clearInterval(timer);
      }
    };
    const stopPolling = () => {
      pollingCleanup?.();
      pollingCleanup = null;
    };
    const startRealtime = () => {
      if (disposed || realtimeCleanup) {
        return;
      }
      const realtime = windowRef.CryptoPulseRealtime;
      if (realtime && typeof realtime.startPageRealtime === "function") {
        realtimeCleanup = realtime.startPageRealtime({
          documentRef,
          onUpdate: refresh,
          surface: "portfolio",
          windowRef
        });
      }
    };
    const cleanup = () => {
      if (disposed) {
        return;
      }
      disposed = true;
      stopPolling();
      realtimeCleanup?.();
      realtimeCleanup = null;
      documentRef.removeEventListener("visibilitychange", onVisibilityChange);
      if (retryButton) {
        retryButton.removeEventListener("click", refresh);
      }
      windowRef.removeEventListener("pagehide", cleanup);
    };

    documentRef.addEventListener("visibilitychange", onVisibilityChange);
    windowRef.addEventListener("pagehide", cleanup, { once: true });
    if (retryButton) {
      retryButton.addEventListener("click", refresh);
    }
    void refresh();
    startPolling();
    const authReady = windowRef.CryptoPulseAuthReady;
    if (authReady && typeof authReady.then === "function") {
      authReady.then(startRealtime, () => {});
    } else {
      startRealtime();
    }
    return cleanup;
  }

  function renderCollection(documentRef, name, items, describeItem) {
    const list = documentRef.querySelector(`[data-portfolio-list="${name}"]`);
    const emptyState = documentRef.querySelector(`[data-portfolio-empty="${name}"]`);
    if (!list || !emptyState) {
      return;
    }

    list.replaceChildren();
    for (const item of items || []) {
      const row = documentRef.createElement("li");
      const title = documentRef.createElement("strong");
      const details = documentRef.createElement("ul");
      details.className = "position-facts";
      const [primaryText, secondaryText, marketSymbol, tradeAction, trade] = describeItem(item);
      if (marketSymbol || tradeAction) {
        formatters.setMarketAndTradeText(
          documentRef,
          title,
          primaryText,
          marketSymbol,
          tradeAction
        );
        if (tradeAction && String(tradeAction).toUpperCase() === "SELL" && trade) {
          formatters.setSellOutcomeTone(title, trade.realized_pnl);
        }
      } else {
        title.textContent = primaryText;
      }
      for (const fact of String(secondaryText).split(" · ").filter(Boolean)) {
        const bullet = documentRef.createElement("li");
        formatters.setTradeDetailsText(documentRef, bullet, fact);
        details.append(bullet);
      }
      row.append(title, details);
      list.append(row);
    }
    list.hidden = !items || items.length === 0;
    emptyState.hidden = Boolean(items && items.length);
  }

  function setText(documentRef, name, value, toneValue) {
    const element = documentRef.querySelector(`[data-portfolio-value="${name}"]`);
    if (element) {
      element.textContent = value;
      if (arguments.length > 3) {
        formatters.setValueTone(element, toneValue);
      }
    }
  }

  function formatCurrency(value) {
    return formatters.formatCurrency(value);
  }

  function formatPercent(value) {
    const number = numericValue(value);
    return number === null ? "—" : `${numberFormat.format(number)}%`;
  }

  function formatCount(value) {
    return Number.isInteger(value) ? numberFormat.format(value) : "—";
  }

  function numericValue(value) {
    if (value === null || value === undefined) {
      return null;
    }
    const number = typeof value === "number" ? value : Number(value);
    return Number.isFinite(number) ? number : null;
  }

  return { requestPortfolioData, renderPortfolio, startPortfolio };
});
