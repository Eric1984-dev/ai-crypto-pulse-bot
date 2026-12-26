(function attachTradeHistory(root, createApi) {
  const formatters = typeof module !== "undefined" && module.exports
    ? require("./formatters.js")
    : root.CryptoPulseFormatters;
  const api = createApi(formatters);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    api.startTradeHistory({ windowRef: window, documentRef: document });
  }
})(globalThis, function createTradeHistoryApi(formatters) {
  const pageSize = 25;
  const refreshIntervalMs = 30000;
  const numberFormat = new Intl.NumberFormat("en-GB");
  const runtimeApiUrl = (path) => {
    if (!globalThis.CryptoPulseRuntimeApi) {
      throw new Error("Raspberry Pi runtime API is not configured.");
    }
    return globalThis.CryptoPulseRuntimeApi.url(path);
  };
  function buildTradeHistoryUrl({
    page = 1,
    search = "",
    side = "all",
    period = "all",
    strategy = "all",
    sort = "newest"
  } = {}) {
    const params = new URLSearchParams({
      view: "trade-history",
      page: String(page),
      side,
      period,
      strategy,
      sort
    });
    if (search.trim()) {
      params.set("search", search.trim());
    }
    return runtimeApiUrl(`/api/v1/dashboard-data?${params}`);
  }

  async function requestTradeHistory(fetchImpl, filters) {
    const response = await fetchImpl(buildTradeHistoryUrl(filters), {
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
      throw new Error("Trade history is unavailable.");
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Trade history response is invalid.");
    }
    if (!isValidTradeHistory(result && result.data)) {
      throw new Error("Trade history response is invalid.");
    }
    return result.data;
  }

  function isValidTradeHistory(data) {
    const stats = data && data.stats;
    return Boolean(
      data
      && Array.isArray(data.items)
      && Number.isInteger(data.page)
      && data.page >= 1
      && Number.isInteger(data.pageSize)
      && data.pageSize === pageSize
      && Number.isInteger(data.totalCount)
      && data.totalCount >= 0
      && (data.tradeCount === undefined
        || Number.isInteger(data.tradeCount) && data.tradeCount >= 0)
      && Number.isInteger(data.totalPages)
      && data.totalPages >= 0
      && stats
      && ["closedTrades", "winningTrades", "losingTrades"].every(
        (key) => Number.isInteger(stats[key]) && stats[key] >= 0
      )
      && ["averageProfit", "averageLoss", "bestTrade", "worstTrade"].every(
        (key) => stats[key] === null || Number.isFinite(stats[key])
      )
    );
  }

  function tradeKind() {
    return globalThis.CryptoPulseTradingMode ? globalThis.CryptoPulseTradingMode.tradeKind() : "Trade";
  }

  function renderTradeHistory(data, documentRef) {
    const stats = data.stats;
    setText(documentRef, "winningTrades", formatCount(stats.winningTrades));
    setText(documentRef, "losingTrades", formatCount(stats.losingTrades));
    setText(documentRef, "closedTrades", formatCount(stats.closedTrades));
    setText(documentRef, "averageProfit", formatCurrency(stats.averageProfit), stats.averageProfit);
    setText(documentRef, "averageLoss", formatCurrency(stats.averageLoss), stats.averageLoss);
    setText(documentRef, "bestTrade", formatCurrency(stats.bestTrade), stats.bestTrade);
    setText(documentRef, "worstTrade", formatCurrency(stats.worstTrade), stats.worstTrade);
    setText(documentRef, "totalCount", formatCount(data.totalCount));
    setText(documentRef, "tradeCount", formatCount(
      data.tradeCount === undefined ? data.totalCount : data.tradeCount
    ));
    setText(documentRef, "pageNumber", data.totalPages ? `${data.page} / ${data.totalPages}` : "0 / 0");

    const previousButton = documentRef.querySelector("[data-history-previous]");
    const nextButton = documentRef.querySelector("[data-history-next]");
    if (previousButton) {
      previousButton.disabled = data.page <= 1;
    }
    if (nextButton) {
      nextButton.disabled = data.page >= data.totalPages;
    }

    const table = documentRef.querySelector("[data-history-table]");
    const rows = documentRef.querySelector("[data-history-rows]");
    const emptyState = documentRef.querySelector("[data-history-empty]");
    if (rows) {
      rows.replaceChildren();
      for (const trade of data.items) {
        rows.append(createTradeRow(documentRef, trade));
      }
    }
    if (table) {
      table.hidden = data.items.length === 0;
    }
    if (emptyState) {
      emptyState.hidden = data.items.length > 0;
    }
  }

  function createTradeRow(documentRef, trade) {
    const row = documentRef.createElement("tr");
    row.dataset.tradeSide = typeof trade.side === "string" ? trade.side.toLowerCase() : "";
    const openPositionMetrics = trade.side === "BUY" && trade.openPosition
      ? formatters.getOpenPositionMetrics(trade.openPosition)
      : null;
    const closedTradeMetrics = trade.side === "SELL"
      ? formatters.getClosedTradeMetrics(trade)
      : null;
    const pnlAmount = openPositionMetrics
      ? openPositionMetrics.unrealizedPnl
      : trade.side === "SELL" ? trade.realized_pnl : null;
    const scalperMetadataDetails = trade.strategy_version === "3.2.0-inventory-scalper"
      && trade.target_price !== null && trade.target_price !== undefined
      ? [
        `Net Target: ${formatters.formatSignedPercent(trade.target_net_profit_pct)}`,
        `Target Price: ${formatters.formatPrice(trade.target_price)}`,
        `Stop Price: ${formatters.formatPrice(trade.stop_price)}`,
        `Expires: ${formatters.formatTimestamp(trade.expiry_timestamp)}`
      ]
      : [];
    const positionDetails = openPositionMetrics
      ? [
        `OPENED BY: ${trade.strategy_version || "legacy-unknown"}`,
        ...scalperMetadataDetails,
        `Entry Price: ${formatters.formatPrice(trade.openPosition.entry_price)}`,
        `Current Price: ${formatters.formatPrice(openPositionMetrics.currentPrice)}`,
        `Unrealized P&L: ${formatPnlSummary(openPositionMetrics.unrealizedPnl, openPositionMetrics.unrealizedPnlPercent)}`
      ]
      : trade.side === "SELL"
        ? [
          `PRODUCED BY: ${trade.strategy_version || "legacy-unknown"}`,
          ...scalperMetadataDetails,
          `Entry Price: ${formatters.formatPrice(closedTradeMetrics ? closedTradeMetrics.entryPrice : null)}`,
          `Exit Price: ${formatters.formatPrice(trade.price)}`,
          ...(trade.execution_reason === "ATR_TRAILING_EXIT"
            ? ["Exit Rule: strategy-specific ATR trailing stop"]
            : trade.execution_reason === "MANUAL_SELL"
              ? ["Exit Rule: sold by hand at the current price"]
            : trade.execution_reason === "MAX_POSITION_LOSS_EXIT"
              ? ["Exit Rule: 5% maximum modeled net loss from entry cost basis"]
              : trade.execution_reason === "PARTIAL_PROFIT_TAKE"
                ? ["Exit Rule: one-time 50% partial sale at +1.0% estimated net profit"]
                : trade.execution_reason === "MEANREV_STOP_LOSS_EXIT"
                  ? ["Exit Rule: mean-reversion hard stop at -0.6% from the fill"]
                  : trade.execution_reason === "MEANREV_TRAILING_TP_EXIT"
                    ? ["Exit Rule: mean-reversion trail armed at +0.7%, 0.25% under peak"]
                    : trade.execution_reason === "INVENTORY_SCALPER_TARGET_EXIT"
                      ? ["Exit Rule: Inventory Scalper +0.50% net target after modeled costs"]
                      : trade.execution_reason === "INVENTORY_SCALPER_HARD_STOP_EXIT"
                        ? ["Exit Rule: Inventory Scalper fixed hard stop"]
                        : trade.execution_reason === "INVENTORY_SCALPER_TIME_STOP_EXIT"
                          ? ["Exit Rule: Inventory Scalper 30-minute time stop"]
                          : trade.execution_reason === "INVENTORY_SCALPER_REGIME_EXIT"
                            ? ["Exit Rule: Inventory Scalper 1h regime invalidation"]
                    : []),
          `Realized P&L: ${formatPnlSummary(trade.realized_pnl, closedTradeMetrics ? closedTradeMetrics.realizedPnlPercent : null)}`
        ]
        : [
          `STRATEGY: ${trade.strategy_version || "legacy-unknown"}`,
          ...scalperMetadataDetails
        ];
    const values = [
      formatters.formatTimestamp(trade.created_at, "medium"),
      trade.symbol,
      trade.strategy_version || "legacy-unknown",
      trade.side,
      formatters.formatPrice(trade.price),
      formatters.formatQuantity(trade.quantity),
      formatters.formatTradeValueDetails(trade),
      formatCurrency(trade.fees),
      openPositionMetrics
        ? formatPnlSummary(openPositionMetrics.unrealizedPnl, openPositionMetrics.unrealizedPnlPercent)
        : trade.side === "SELL"
          ? formatPnlSummary(trade.realized_pnl, closedTradeMetrics ? closedTradeMetrics.realizedPnlPercent : null)
          : "—",
      positionDetails,
      trade.side === "BUY" && trade.openPosition
        ? "OPEN"
        : trade.side === "SELL"
          ? trade.execution_reason === "ATR_TRAILING_EXIT"
            ? `CLOSED · ATR Trailing Exit · ${tradeKind()}`
            : trade.execution_reason === "MANUAL_SELL"
              ? `CLOSED · Sold by hand · ${tradeKind()}`
            : trade.execution_reason === "MAX_POSITION_LOSS_EXIT"
              ? `CLOSED · 5% Net-Loss Stop · ${tradeKind()}`
              : trade.execution_reason === "PARTIAL_PROFIT_TAKE"
                ? `PARTIAL · +1.0% Net Profit Take · ${tradeKind()}`
                : trade.execution_reason === "MEANREV_STOP_LOSS_EXIT"
                  ? `CLOSED · Mean-Reversion -0.6% Stop · ${tradeKind()}`
                  : trade.execution_reason === "MEANREV_TRAILING_TP_EXIT"
                    ? `CLOSED · Mean-Reversion Trailing Take Profit · ${tradeKind()}`
                    : `CLOSED · ${tradeKind()}`
          : `Executed · ${tradeKind()}`
    ];
    for (const [index, value] of values.entries()) {
      const cell = documentRef.createElement("td");
      if (index === 6) {
        cell.className = "trade-value-cell";
        const breakdown = documentRef.createElement("div");
        breakdown.className = "trade-value-breakdown";
        for (const [detailIndex, detail] of value.entries()) {
          const line = documentRef.createElement("span");
          line.textContent = detail;
          if (detail.startsWith("Fees:")) {
            line.dataset.valueTone = "warning";
          } else if (trade.side === "SELL" && detailIndex === value.length - 1) {
            formatters.setValueTone(line, trade.realized_pnl);
          }
          breakdown.append(line);
        }
        cell.append(breakdown);
      } else if (index === 9) {
        cell.className = "trade-position-cell";
        if (value.length) {
          const breakdown = documentRef.createElement("div");
          breakdown.className = "trade-position-breakdown";
          for (const detail of value) {
            const line = documentRef.createElement("span");
            line.textContent = detail;
            if (detail.startsWith("Unrealized P&L:") || detail.startsWith("Realized P&L:")) {
              formatters.setValueTone(line, pnlAmount);
            }
            breakdown.append(line);
          }
          cell.append(breakdown);
        } else {
          cell.textContent = "—";
        }
      } else if (index === 2) {
        cell.className = "strategy-version-cell";
        cell.textContent = value;
        const originBadge = createEntryOriginBadge(documentRef, trade.entry_origin);
        if (originBadge) {
          cell.append(documentRef.createElement("br"), originBadge);
        }
        const shadow = formatters.describeShadowExit(trade);
        if (shadow) {
          const note = documentRef.createElement("div");
          note.className = "ai-verdict-note";
          note.dataset.verdictTone = shadow.tone;
          note.textContent = shadow.text;
          cell.append(note);
        }
        const turn = formatters.describeTurnWarning(trade);
        if (turn) {
          const note = documentRef.createElement("div");
          note.className = "ai-verdict-note";
          note.dataset.verdictTone = turn.tone;
          note.textContent = turn.text;
          cell.append(note);
        }
      } else if (index === 1) {
        cell.append(formatters.createMarketSymbol(documentRef, value));
      } else if (index === 3) {
        const actionLabel = formatters.createTradeActionLabel(documentRef, value);
        if (trade.side === "SELL") {
          formatters.setValueTone(actionLabel, trade.realized_pnl);
        }
        cell.append(actionLabel);
      } else if (index === 4 && trade.side === "SELL") {
        const price = documentRef.createElement("span");
        price.textContent = value === null || value === undefined ? "—" : value;
        formatters.setValueTone(price, trade.realized_pnl);
        cell.append(price);
      } else {
        cell.textContent = value === null || value === undefined ? "—" : value;
        if (index === 7) {
          cell.dataset.valueTone = "warning";
        } else if (index === 8) {
          formatters.setValueTone(cell, pnlAmount);
        }
      }
      row.append(cell);
    }
    return row;
  }

  // AI Trader only: tells a buy the AI chose itself from one it made under the "buy anyway" nudge.
  function createEntryOriginBadge(documentRef, origin) {
    const labels = { AI_CHOICE: "AI choice", EXPERIMENT_PICK: "Experiment pick" };
    if (!Object.hasOwn(labels, origin)) {
      return null;
    }
    const badge = documentRef.createElement("span");
    badge.className = "entry-origin-badge";
    badge.dataset.entryOrigin = origin === "AI_CHOICE" ? "ai-choice" : "experiment-pick";
    badge.textContent = labels[origin];
    return badge;
  }

  function formatPnlSummary(amount, percentage) {
    const formattedAmount = formatters.formatSignedCurrency(amount);
    return percentage === null || percentage === undefined
      ? formattedAmount
      : `${formattedAmount} (${formatters.formatSignedPercent(percentage)})`;
  }

  function startTradeHistory({
    windowRef = window,
    documentRef = document,
    fetchImpl = windowRef.fetch.bind(windowRef)
  } = {}) {
    if (!documentRef.querySelector("[data-history-page]")) {
      return () => {};
    }

    const form = documentRef.querySelector("[data-history-filters]");
    const searchInput = documentRef.querySelector("[data-history-search]");
    const sideFilter = documentRef.querySelector("[data-history-side]");
    const periodFilter = documentRef.querySelector("[data-history-period]");
    const strategyFilter = documentRef.querySelector("[data-history-strategy]");
    const sortFilter = documentRef.querySelector("[data-history-sort]");
    const loading = documentRef.querySelector("[data-history-loading]");
    const errorMessage = documentRef.querySelector("[data-history-error]");
    const retryButton = documentRef.querySelector("[data-history-retry]");
    const previousButton = documentRef.querySelector("[data-history-previous]");
    const nextButton = documentRef.querySelector("[data-history-next]");
    let page = 1;
    let activeLoad = null;
    let refreshPending = false;
    let pollingCleanup = null;
    let disposed = false;
    let realtimeCleanup = null;

    function currentFilters() {
      return {
        page,
        search: searchInput ? searchInput.value : "",
        side: sideFilter ? sideFilter.value : "all",
        period: periodFilter ? periodFilter.value : "all",
        strategy: strategyFilter ? strategyFilter.value : "all",
        sort: sortFilter ? sortFilter.value : "newest"
      };
    }

    function refresh() {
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
      if (errorMessage) {
        errorMessage.hidden = true;
        errorMessage.textContent = "";
      }
      if (retryButton) {
        retryButton.hidden = true;
      }

      activeLoad = requestTradeHistory(fetchImpl, currentFilters())
        .then((data) => {
          if (disposed) {
            return;
          }
          page = data.page;
          renderTradeHistory(data, documentRef);
        })
        .catch((error) => {
          if (disposed) {
            return;
          }
          if (error.status === 401 && typeof windowRef.location?.assign === "function") {
            windowRef.location.assign("/login.html?next=%2Fhistory.html");
            return;
          }
          if (errorMessage) {
            errorMessage.textContent = "Trade history could not be loaded. Please try again.";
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
    }

    function applyFilters() {
      page = 1;
      void refresh();
    }

    function onSubmit(event) {
      event.preventDefault();
      applyFilters();
    }

    function onPrevious() {
      page = Math.max(1, page - 1);
      void refresh();
    }

    function onNext() {
      page += 1;
      void refresh();
    }

    function stopPolling() {
      pollingCleanup?.();
      pollingCleanup = null;
    }

    function startPolling() {
      if (pollingCleanup === null && documentRef.visibilityState !== "hidden"
        && typeof windowRef.setInterval === "function") {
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
    }

    function startRealtime() {
      if (disposed || realtimeCleanup) {
        return;
      }
      const realtime = windowRef.CryptoPulseRealtime;
      if (realtime && typeof realtime.startPageRealtime === "function") {
        realtimeCleanup = realtime.startPageRealtime({
          documentRef,
          onUpdate: refresh,
          surface: "history",
          windowRef
        });
      }
    }

    function onVisibilityChange() {
      if (documentRef.visibilityState === "visible") {
        void refresh();
        startPolling();
      } else {
        stopPolling();
      }
    }

    function cleanup() {
      disposed = true;
      stopPolling();
      realtimeCleanup?.();
      realtimeCleanup = null;
      documentRef.removeEventListener?.("visibilitychange", onVisibilityChange);
      form?.removeEventListener("submit", onSubmit);
      previousButton?.removeEventListener("click", onPrevious);
      nextButton?.removeEventListener("click", onNext);
      retryButton?.removeEventListener("click", refresh);
      sideFilter?.removeEventListener("change", applyFilters);
      periodFilter?.removeEventListener("change", applyFilters);
      strategyFilter?.removeEventListener("change", applyFilters);
      sortFilter?.removeEventListener("change", applyFilters);
      windowRef.removeEventListener?.("pagehide", cleanup);
    }

    form?.addEventListener("submit", onSubmit);
    previousButton?.addEventListener("click", onPrevious);
    nextButton?.addEventListener("click", onNext);
    retryButton?.addEventListener("click", refresh);
    sideFilter?.addEventListener("change", applyFilters);
    periodFilter?.addEventListener("change", applyFilters);
    strategyFilter?.addEventListener("change", applyFilters);
    sortFilter?.addEventListener("change", applyFilters);
    documentRef.addEventListener?.("visibilitychange", onVisibilityChange);
    windowRef.addEventListener?.("pagehide", cleanup, { once: true });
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

  function setText(documentRef, name, value, toneValue) {
    const selector = `[data-history-value="${name}"]`;
    const elements = typeof documentRef.querySelectorAll === "function"
      ? documentRef.querySelectorAll(selector)
      : [documentRef.querySelector(selector)];
    for (const element of elements) {
      if (!element) {
        continue;
      }
      element.textContent = value;
      if (arguments.length > 3) {
        formatters.setValueTone(element, toneValue);
      }
    }
  }

  function formatCurrency(value) {
    return formatters.formatCurrency(value);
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

  return {
    buildTradeHistoryUrl,
    renderTradeHistory,
    requestTradeHistory,
    startTradeHistory
  };
});
