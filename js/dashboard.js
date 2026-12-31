(function attachDashboard(root, createApi) {
  const formatters = typeof module !== "undefined" && module.exports
    ? require("./formatters.js")
    : root.CryptoPulseFormatters;
  const plainLanguage = typeof module !== "undefined" && module.exports
    ? require("./plain-language.js")
    : root.CryptoPulsePlainLanguage;
  const api = createApi(formatters, plainLanguage);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    api.startDashboard({ windowRef: window, documentRef: document });
  }
})(globalThis, function createDashboardApi(formatters, plainLanguage) {
  const themeColor = (value) => globalThis.CryptoPulseTheme?.color(value) ?? value;
  const numberFormat = new Intl.NumberFormat("en-GB");
  const percentFormat = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
  const currencyFormat = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 2
  });
  const chartColors = [themeColor("#5b9cff"), themeColor("#34d399"), themeColor("#fbbf24"), themeColor("#a78bfa"), themeColor("#ff6078")];
  const supportedAgentStatuses = ["ACTIVE", "ANALYZING", "IDLE", "STOPPED", "ERROR"];
  const agentStatusPollIntervalMs = 15000;
  const dashboardRefreshIntervalMs = 30000;
  const monitoringRefreshIntervalMs = 60000;
  const dashboardListVisibleItemCount = 2;
  const dashboardListNames = ["near-buy-markets", "positions", "trades", "position-ai-status"];
  const runtimeApiUrl = (path) => {
    if (!globalThis.CryptoPulseRuntimeApi) {
      throw new Error("Raspberry Pi runtime API is not configured.");
    }
    return globalThis.CryptoPulseRuntimeApi.url(path);
  };

  function getRateLimitRetryDelay(response) {
    const retryAfter = response.headers?.get?.("Retry-After");
    if (retryAfter && /^\d+(?:\.\d+)?$/.test(retryAfter)) {
      return Math.min(3600000, Math.max(0, Number(retryAfter) * 1000));
    }
    const retryAt = retryAfter ? Date.parse(retryAfter) : NaN;
    return Number.isFinite(retryAt)
      ? Math.min(3600000, Math.max(0, retryAt - Date.now()))
      : 1000;
  }

  function waitForRateLimitRetry(delayMs) {
    return new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  async function fetchDashboardResponse(fetchImpl, url, options) {
    let response = await fetchImpl(url, options);
    if (response.status === 429) {
      await waitForRateLimitRetry(getRateLimitRetryDelay(response));
      response = await fetchImpl(url, options);
    }
    return response;
  }

  function emptyDashboardData() {
    return {
      agentStatus: null,
      emergencyState: null,
      lastMarketDataAt: null,
      portfolio: {
        count: 0,
        portfolioValue: null,
        totalPnl: null,
        realizedPnl: null,
        unrealizedPnl: null,
        dailyPnl: null,
        availableBalance: null,
        winRate: null
      },
      openPositions: { count: 0, items: [] },
      nearBuyMarkets: { count: 0, items: [] },
      recentTrades: { count: 0, items: [] },
      watchedMarkets: { count: 0, items: [] },
      aiDecisions: { count: 0, items: [] },
      portfolioSnapshots: []
    };
  }

  async function requestDashboardData(fetchImpl) {
    const response = await fetchDashboardResponse(fetchImpl, runtimeApiUrl("/api/v1/dashboard-data"), {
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
    if (response.status === 429) {
      throw new Error("Dashboard data is rate limited. Please try again shortly.");
    }
    if (!response.ok) {
      throw new Error("Dashboard data is unavailable.");
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Dashboard data response is invalid.");
    }
    if (!result || !result.data || typeof result.data !== "object") {
      throw new Error("Dashboard data response is invalid.");
    }
    return result.data;
  }

  async function requestAgentStatus(fetchImpl) {
    return (await requestAgentStatusSnapshot(fetchImpl)).status;
  }

  async function requestAgentStatusSnapshot(fetchImpl) {
    const response = await fetchDashboardResponse(fetchImpl, runtimeApiUrl("/api/v1/agent-status"), {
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
    if (response.status === 429) {
      throw new Error("Agent status is rate limited.");
    }
    if (!response.ok) {
      throw new Error("Agent status is unavailable.");
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Agent status response is invalid.");
    }
    if (!result || !result.data || !Object.prototype.hasOwnProperty.call(result.data, "status")) {
      throw new Error("Agent status response is invalid.");
    }
    return {
      status: result.data.status,
      errorMessage: typeof result.data.errorMessage === "string" ? result.data.errorMessage : null,
      updatedAt: typeof result.data.updatedAt === "string" ? result.data.updatedAt : null,
      cycleStartedAt: typeof result.data.cycleStartedAt === "string" ? result.data.cycleStartedAt : null
    };
  }

  // The dashboard-data status row carries last_run and updated_at: a cycle is running
  // while an ACTIVE/ANALYZING row has an updated_at newer than its last_run.
  function readRunningCycleStart(statusRow) {
    if (!statusRow || !["ACTIVE", "ANALYZING"].includes(String(statusRow.status || "").toUpperCase())) {
      return null;
    }
    const updatedMs = Date.parse(statusRow.updated_at);
    const lastRunMs = typeof statusRow.last_run === "string" ? Date.parse(statusRow.last_run) : null;
    if (!Number.isFinite(updatedMs) || (lastRunMs !== null && !(updatedMs > lastRunMs))) {
      return null;
    }
    return new Date(updatedMs).toISOString();
  }

  async function requestArchiveHealth(fetchImpl) {
    const response = await fetchDashboardResponse(fetchImpl, runtimeApiUrl("/api/v1/monitoring"), {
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
    if (response.status === 429) {
      throw new Error("System monitoring is rate limited.");
    }
    if (!response.ok) {
      throw new Error("Archive server health is unavailable.");
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("Archive server health response is invalid.");
    }
    if (!result || !result.data || typeof result.data !== "object") {
      throw new Error("Archive server health response is invalid.");
    }
    return result.data;
  }

  function renderArchiveHealth(
    health,
    documentRef,
    { unavailable = false, cpuCriticalSamples = 0, now = Date.now() } = {}
  ) {
    const statusFields = ["server", "postgresql", "database"];
    const serviceStates = [];
    for (const field of statusFields) {
      const element = documentRef.querySelector(`[data-archive-health="${field}"]`);
      const value = health && typeof health[field] === "string"
        ? health[field].trim().toLowerCase()
        : "";
      const state = unavailable
        ? "unknown"
        : value === "online" || value === "offline" ? value : "unknown";
      serviceStates.push(state);
      if (!element) {
        continue;
      }
      element.textContent = state === "online"
        ? "Online"
        : state === "offline" ? "Offline" : "Unknown";
      element.dataset.state = state;
    }

    const diskUsageElement = documentRef.querySelector("[data-archive-health=\"disk-usage\"]");
    const diskUsageMeter = documentRef.querySelector("[data-archive-health-meter]");
    const diskUsage = health && typeof health.diskUsage === "number"
      && Number.isFinite(health.diskUsage) && health.diskUsage >= 0 && health.diskUsage <= 100
      ? health.diskUsage
      : null;
    if (diskUsageElement) {
      diskUsageElement.textContent = diskUsage === null
        ? "—"
        : `${new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(diskUsage)}%`;
    }
    if (diskUsageMeter) {
      diskUsageMeter.hidden = diskUsage === null;
      if (diskUsage !== null) {
        diskUsageMeter.value = diskUsage;
      }
    }

    const system = health && health.system && typeof health.system === "object"
      ? health.system
      : {};
    const disk = system.disk && typeof system.disk === "object"
      ? system.disk
      : {};
    const diskSizesElement = documentRef.querySelector(
      "[data-archive-health=\"disk-sizes\"]"
    );
    const diskTotalBytes = Number.isSafeInteger(disk.totalBytes) && disk.totalBytes > 0
      ? disk.totalBytes
      : null;
    const diskUsedBytes = Number.isSafeInteger(disk.usedBytes) && disk.usedBytes >= 0
      ? disk.usedBytes
      : null;
    const validDiskSizes = diskTotalBytes !== null
      && diskUsedBytes !== null
      && diskUsedBytes <= diskTotalBytes;
    if (diskSizesElement) {
      diskSizesElement.textContent = validDiskSizes
        ? `${formatGigabytes(diskUsedBytes)} used · ${formatGigabytes(diskTotalBytes)} total`
        : "—";
    }
    renderDataDisk(system.dataDisk, documentRef);
    renderRuntimeActivity(health, documentRef, now);
    const modelElement = documentRef.querySelector("[data-archive-health=\"model\"]");
    const model = typeof system.model === "string" ? system.model.trim() : "";
    const validModel = model.length > 0 && model.length <= 128
      && !/[\u0000-\u001f\u007f]/.test(model);
    if (modelElement) {
      modelElement.textContent = validModel ? model : "—";
    }
    const bootTimeElement = documentRef.querySelector("[data-dashboard-pi-boot-time]");
    const bootTime = typeof system.bootTime === "string" ? new Date(system.bootTime) : null;
    const validBootTime = bootTime && Number.isFinite(bootTime.getTime());
    if (bootTimeElement) {
      bootTimeElement.textContent = validBootTime
        ? `Last boot: ${formatters.formatTimestamp(bootTime)}`
        : "Last boot: —";
      bootTimeElement.dateTime = validBootTime ? bootTime.toISOString() : "";
    }
    const serviceStartTimeElement = documentRef.querySelector(
      "[data-dashboard-pi-service-start-time]"
    );
    const serviceStartTime = typeof system.serviceStartTime === "string"
      ? new Date(system.serviceStartTime)
      : null;
    const validServiceStartTime = serviceStartTime
      && Number.isFinite(serviceStartTime.getTime());
    if (serviceStartTimeElement) {
      serviceStartTimeElement.textContent = validServiceStartTime
        ? `Last service start: ${formatters.formatTimestamp(serviceStartTime)}`
        : "Last service start: —";
      serviceStartTimeElement.dateTime = validServiceStartTime
        ? serviceStartTime.toISOString()
        : "";
    }
    const systemMetrics = [
      {
        name: "temperature",
        value: system.temperatureC,
        unit: "°C",
        maximum: 200,
        fractionDigits: 1
      },
      {
        name: "cpu-usage",
        value: system.cpuUsagePercent,
        unit: "%",
        maximum: 100,
        fractionDigits: 0
      },
      {
        name: "memory-usage",
        value: system.memory && system.memory.usedPercent,
        unit: "%",
        maximum: 100,
        fractionDigits: 0
      }
    ];
    const systemMetricStates = [];
    for (const metric of systemMetrics) {
      const valueElement = documentRef.querySelector(
        `[data-archive-health="${metric.name}"]`
      );
      const meter = documentRef.querySelector(
        `[data-archive-health-meter="${metric.name}"]`
      );
      const value = typeof metric.value === "number"
        && Number.isFinite(metric.value)
        && metric.value >= 0
        && metric.value <= metric.maximum
        ? metric.value
        : null;
      let state = "unavailable";
      if (value !== null) {
        if (metric.name === "temperature") {
          state = value >= 80 ? "critical" : value >= 70 ? "warning" : "normal";
        } else if (metric.name === "memory-usage") {
          state = value >= 90 ? "critical" : value >= 80 ? "warning" : "normal";
        } else {
          state = value >= 90
            ? cpuCriticalSamples >= 2 ? "critical" : "warning"
            : value >= 75 ? "warning" : "normal";
        }
      }
      systemMetricStates.push(state);
      if (valueElement) {
        valueElement.textContent = value === null
          ? "—"
          : `${new Intl.NumberFormat("en-GB", {
            maximumFractionDigits: metric.fractionDigits
          }).format(value)}${metric.unit}`;
      }
      if (meter) {
        if (!unavailable) {
          meter.dataset.state = state;
        }
        meter.hidden = value === null;
        if (value !== null) {
          meter.value = Math.min(value, 100);
        }
      }
    }
    renderDashboardPiHealthSummary({
      serviceStates,
      systemMetricStates,
      unavailable
    }, documentRef);

    const databaseSizeElement = documentRef.querySelector("[data-archive-health=\"database-size\"]");
    const databaseSize = health && typeof health.databaseSize === "string"
      ? health.databaseSize.trim()
      : "";
    if (databaseSizeElement) {
      databaseSizeElement.textContent = databaseSize && databaseSize.length <= 64
        ? databaseSize
        : "—";
    }
    const piDatabaseSizeElement = documentRef.querySelector("[data-dashboard-pi-database-size]");
    if (piDatabaseSizeElement) {
      piDatabaseSizeElement.textContent = `Database: ${databaseSize && databaseSize.length <= 64 ? databaseSize : "—"}`;
    }

    const lastCheckElement = documentRef.querySelector("[data-archive-health=\"last-check\"]");
    const lastCheck = health && typeof health.lastHealthCheck === "string"
      ? new Date(health.lastHealthCheck)
      : null;
    const formattedLastCheck = lastCheck && Number.isFinite(lastCheck.getTime())
      ? formatters.formatTimestamp(lastCheck)
      : null;
    if (lastCheckElement) {
      lastCheckElement.textContent = unavailable
        ? formattedLastCheck
          ? `Unavailable · last success ${formattedLastCheck}`
          : "Unavailable"
        : formattedLastCheck || "—";
    }
  }

  function renderDashboardPiHealthSummary(
    { serviceStates, systemMetricStates, unavailable },
    documentRef
  ) {
    const summary = documentRef.querySelector("[data-dashboard-pi-health]");
    const status = documentRef.querySelector("[data-dashboard-pi-health-state]");
    if (!summary || !status) {
      return;
    }

    let state = "error";
    let label = "System status unavailable";
    if (!unavailable) {
      if (serviceStates.includes("offline")) {
        label = "System service offline";
      } else if (serviceStates.includes("unknown")) {
        label = "System status unavailable";
      } else if (systemMetricStates.includes("critical")) {
        label = "High system load";
      } else if (systemMetricStates.includes("warning")) {
        label = "Elevated system load";
      } else if (systemMetricStates.some((metricState) => metricState !== "unavailable")) {
        state = "normal";
        label = "System running normally";
      } else {
        label = "Metrics unavailable";
      }
    }

    summary.dataset.state = state;
    status.textContent = label;
  }

  function renderPortfolioStart(documentRef, portfolio) {
    const note = documentRef.querySelector("[data-dashboard-portfolio-start]");
    if (!note) {
      return;
    }
    const startedAt = portfolio.startedAt ? new Date(portfolio.startedAt) : null;
    const hasStart = Number.isFinite(portfolio.startingBalance) && portfolio.startingBalance > 0
      && startedAt && Number.isFinite(startedAt.getTime());
    note.hidden = !hasStart;
    note.textContent = hasStart
      ? `Started with ${formatCurrency(portfolio.startingBalance)} on ${startedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`
      : "";
  }

  function renderDashboard(data, documentRef, ChartConstructor, previousChart = null) {
    const view = data || emptyDashboardData();
    const portfolio = view.portfolio || emptyDashboardData().portfolio;
    const openPositions = view.openPositions || { count: 0, items: [] };
    const openPositionAiStatus = view.openPositionAiStatus || { count: 0, items: [] };
    const nearBuyMarkets = view.nearBuyMarkets || { count: 0, items: [] };
    const recentTrades = view.recentTrades || { count: 0, items: [] };
    const watchedMarkets = view.watchedMarkets || { count: 0, items: [] };

    setText(documentRef, "portfolioValue", formatCurrency(portfolio.portfolioValue));
    renderPortfolioStart(documentRef, portfolio);
    setText(documentRef, "totalPnl", formatCurrency(portfolio.totalPnl), portfolio.totalPnl);
    setText(documentRef, "realizedPnl", formatCurrency(portfolio.realizedPnl), portfolio.realizedPnl);
    setText(documentRef, "unrealizedPnl", formatCurrency(portfolio.unrealizedPnl), portfolio.unrealizedPnl);
    setText(documentRef, "dailyPnl", formatCurrency(portfolio.dailyPnl), portfolio.dailyPnl);
    setText(documentRef, "winRate", formatWinRate(portfolio.winRate));
    setText(documentRef, "openPositions", formatCount(openPositions.count));
    setText(documentRef, "openPositionAiStatus", formatCount(openPositionAiStatus.count));
    setText(documentRef, "nearBuyMarkets", formatCount(nearBuyMarkets.items.length));
    setText(documentRef, "availableBalance", formatCurrency(portfolio.availableBalance));
    setText(documentRef, "lockedProfit", portfolio.lockedProfit === undefined ? "—" : formatCurrency(portfolio.lockedProfit));
    setText(documentRef, "usableCapital", portfolio.usableCapital === undefined ? "—" : formatCurrency(portfolio.usableCapital));
    setText(documentRef, "paperTrades", formatCount(
      recentTrades.tradeCount === undefined ? recentTrades.count : recentTrades.tradeCount
    ));
    setText(documentRef, "recentTradeItems", formatCount(
      Array.isArray(recentTrades.items) ? recentTrades.items.length : 0
    ));
    setText(
      documentRef,
      "trackedMarkets",
      formatCount(watchedMarkets.count)
    );

    setStatus(documentRef, "agent", view.agentStatus && view.agentStatus.status);
    setStatus(documentRef, "emergency", view.emergencyState && view.emergencyState.status);
    renderEmergencyBanner(documentRef, view.emergencyState && view.emergencyState.status);
    renderActivityTimestamps(documentRef, view, recentTrades);
    setText(documentRef, "portfolioCount", formatCount(portfolio.count || 0));

    renderCollection(documentRef, "positions", openPositions.items, (item) => {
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
      // Result of selling right now: exit fee and slippage come off the proceeds; the entry price
      // already contains the entry fee.
      const sellAmount = Number(item.amount);
      const sellPrice = Number(currentPrice);
      const sellEntry = Number(item.entry_price);
      const netIfSold = sellAmount > 0 && sellPrice > 0 && sellEntry > 0
        ? sellAmount * sellPrice * (1 - POSITION_EXIT_COST_RATE) - sellAmount * sellEntry
        : null;
      return [
        `${item.symbol || "—"} · ${formatters.formatQuantity(item.amount)} units`,
        `OPENED BY: ${item.opened_by_strategy_version} · CURRENT SIGNAL: ${currentSignal} · Invested ${formatInvestedAmount(item.amount, item.entry_price)} · Entry ${formatters.formatPrice(item.entry_price)} · Current ${formatters.formatPrice(currentPrice)} · P&L ${formatCurrency(unrealizedPnl)} · Opened ${formatters.formatTimestamp(item.created_at)}${scalperExitDetails}`,
        item.symbol,
        undefined,
        undefined,
        undefined,
        item.id,
        netIfSold
      ];
    });
    renderStageOpenTrades(documentRef, openPositions.items);
    renderCollection(documentRef, "trades", recentTrades.items, (item) => [
      item.symbol || "—",
      describeRecentTrade(item),
      item.symbol,
      item.side,
      item,
      `Exit: ${formatters.formatPrice(item.price)}`
    ]);
    renderCollection(documentRef, "near-buy-markets", nearBuyMarkets.items, (item) => [
      item.symbol || "—",
      "Near Buy",
      item.symbol
    ]);
    renderPositionAiStatus(documentRef, openPositionAiStatus.items);
    renderCrashReboundWatch(documentRef, view.crashReboundWatch);
    renderDeepDipWatch(documentRef, view.deepDipWatch);
    renderTrendPullbackWatch(documentRef, view.trendPullbackWatch);
    renderSqueezeBreakoutWatch(documentRef, view.squeezeBreakoutWatch);
    applyMarketPhasePause(documentRef, view.aiTrader);
    renderAiTraderWatch(documentRef, view.aiTrader, view.openPositions);
    renderAiTraderPanel(documentRef, view.aiTrader, view.strategySwitches);
    renderMarketBadges(documentRef, view.aiTrader, view.strategySwitches);
    renderMarketPhase(documentRef, view.aiTrader, { trendPullback: view.trendPullbackWatch });
    renderEmergencyControls(documentRef, view.emergencyState && view.emergencyState.status);
    renderAiTraderPositions(documentRef, view.aiTrader, view.openPositions);
    applyStrategySwitches(documentRef, view.strategySwitches);
    const chart = renderPortfolioChart(
      documentRef,
      view.portfolioSnapshots || [],
      ChartConstructor,
      previousChart
    );
    return chart;
  }

  function renderPortfolioChart(documentRef, snapshots, ChartConstructor, previousChart) {
    const canvas = documentRef.querySelector("[data-portfolio-chart]");
    const emptyState = documentRef.querySelector("[data-dashboard-chart-empty]");
    if (previousChart && typeof previousChart.destroy === "function") {
      previousChart.destroy();
    }

    if (!Array.isArray(snapshots) || snapshots.length === 0) {
      if (canvas) {
        canvas.hidden = true;
      }
      if (emptyState) {
        emptyState.hidden = false;
        emptyState.textContent = "Portfolio history will appear after the first database snapshot.";
      }
      return null;
    }

    if (typeof ChartConstructor !== "function" || !canvas || typeof canvas.getContext !== "function") {
      if (canvas) {
        canvas.hidden = true;
      }
      if (emptyState) {
        emptyState.hidden = false;
        emptyState.textContent = "The portfolio chart is currently unavailable.";
      }
      return null;
    }

    const chartContext = canvas.getContext("2d");
    if (!chartContext) {
      canvas.hidden = true;
      if (emptyState) {
        emptyState.hidden = false;
        emptyState.textContent = "The portfolio chart is currently unavailable.";
      }
      return null;
    }

    canvas.hidden = false;
    if (emptyState) {
      emptyState.hidden = true;
    }
    try {
      return new ChartConstructor(chartContext, createPortfolioChartConfig(snapshots, ChartConstructor));
    } catch {
      canvas.hidden = true;
      if (emptyState) {
        emptyState.hidden = false;
        emptyState.textContent = "The portfolio chart is currently unavailable.";
      }
      return null;
    }
  }

  function createPortfolioChartConfig(snapshots, ChartConstructor) {
    const timestamps = [...new Set(snapshots.map((snapshot) => snapshot.captured_at))]
      .filter((timestamp) => Number.isFinite(Date.parse(timestamp)))
      .sort((left, right) => Date.parse(left) - Date.parse(right));
    const portfolioIds = [...new Set(snapshots.map((snapshot) => snapshot.portfolio_id))];
    const labels = timestamps.map((timestamp) => formatters.formatTimestamp(timestamp));
    const datasets = portfolioIds.map((portfolioId, index) => {
      const snapshotsByTime = new Map(
        snapshots
          .filter((snapshot) => snapshot.portfolio_id === portfolioId)
          .map((snapshot) => [snapshot.captured_at, numericValue(snapshot.portfolio_value)])
      );
      return {
        label: `Portfolio ${index + 1}`,
        data: timestamps.map((timestamp) => snapshotsByTime.get(timestamp) ?? null),
        borderColor: chartColors[index % chartColors.length],
        backgroundColor(context) {
          const chart = context.chart;
          const area = chart && chart.chartArea;
          const ctx = chart && chart.ctx;
          if (!area || !ctx || typeof ctx.createLinearGradient !== "function") {
            return `${chartColors[index % chartColors.length]}22`;
          }
          const gradient = ctx.createLinearGradient(0, area.top, 0, area.bottom);
          gradient.addColorStop(0, `${chartColors[index % chartColors.length]}55`);
          gradient.addColorStop(1, `${chartColors[index % chartColors.length]}03`);
          return gradient;
        },
        fill: true,
        borderWidth: 2.5,
        pointRadius: 2.5,
        pointHoverRadius: 5,
        pointHitRadius: 12,
        pointBackgroundColor: themeColor("#111418"),
        pointBorderColor: chartColors[index % chartColors.length],
        pointBorderWidth: 2,
        pointHoverBackgroundColor: chartColors[index % chartColors.length],
        pointHoverBorderColor: themeColor("#edf1f7"),
        tension: 0.3,
        spanGaps: false
      };
    });
    const openingValues = datasets.map((dataset) => dataset.data.find((value) => value !== null))
      .filter((value) => Number.isFinite(value));
    if (openingValues.length) {
      datasets.push({
        label: "Starting value",
        data: timestamps.map((_, timestampIndex) => openingValues.length === 1 || timestampIndex === 0
          ? openingValues[0]
          : null),
        borderColor: themeColor("rgba(156, 168, 186, 0.45)"),
        borderWidth: 1,
        borderDash: [5, 5],
        pointRadius: 0,
        pointHoverRadius: 0,
        pointHitRadius: 0,
        fill: false,
        tension: 0,
        spanGaps: true,
        order: 1
      });
    }

    const legendLabels = ChartConstructor
      && ChartConstructor.defaults
      && ChartConstructor.defaults.plugins
      && ChartConstructor.defaults.plugins.legend
      && ChartConstructor.defaults.plugins.legend.labels;
    const defaultGenerateLabels = legendLabels && legendLabels.generateLabels;

    return {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            display: portfolioIds.length > 1,
            labels: {
              color: themeColor("#9ca8ba"),
              generateLabels(chart) {
                const labels = typeof defaultGenerateLabels === "function"
                  ? defaultGenerateLabels.call(legendLabels, chart)
                  : chart.data.datasets.map((dataset, index) => ({
                    text: dataset.label,
                    fillStyle: dataset.backgroundColor,
                    strokeStyle: dataset.borderColor,
                    lineWidth: dataset.borderWidth,
                    hidden: typeof chart.isDatasetVisible === "function"
                      ? !chart.isDatasetVisible(index)
                      : false,
                    datasetIndex: index
                  }));
                return labels.map((label) => ({
                  ...label,
                  fillStyle: themeColor("#8792a1"),
                  strokeStyle: themeColor("#8792a1")
                }));
              }
            }
          },
          tooltip: {
            mode: "index",
            intersect: false,
            displayColors: false,
            padding: 12,
            cornerRadius: 8,
            backgroundColor: themeColor("rgba(17, 20, 24, 0.96)"),
            borderColor: themeColor("rgba(156, 168, 186, 0.2)"),
            borderWidth: 1,
            titleColor: themeColor("#edf1f7"),
            bodyColor: themeColor("#c7d0dd"),
            callbacks: {
              filter(item) {
                return item.dataset.label !== "Starting value";
              },
              title(items) {
                const timestamp = timestamps[items[0] && items[0].dataIndex];
                return timestamp ? formatters.formatTimestamp(timestamp, "medium") : "";
              },
              label(context) {
                if (context.dataset.label === "Starting value") {
                  return `Starting value · ${currencyFormat.format(context.parsed.y)}`;
                }
                return `${context.dataset.label} · ${currencyFormat.format(context.parsed.y)}`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: { color: themeColor("#9ca8ba"), maxTicksLimit: 5, maxRotation: 0 }
          },
          y: {
            grid: { color: themeColor("rgba(156, 168, 186, 0.09)") },
            border: { display: false },
            ticks: {
              color: themeColor("#9ca8ba"),
              callback(value) {
                return currencyFormat.format(value);
              }
            }
          }
        }
      }
    };
  }

  const POSITION_EXIT_COST_RATE = 0.0025 + 0.001;

  function renderCollection(documentRef, name, items, describeItem) {
    const list = documentRef.querySelector(`[data-dashboard-list="${name}"]`);
    const emptyState = documentRef.querySelector(`[data-dashboard-empty="${name}"]`);
    const safeItems = Array.isArray(items) ? items : [];
    if (list) {
      list.replaceChildren();
      list.hidden = safeItems.length === 0;
      list.dataset.scrollable = String(safeItems.length > dashboardListVisibleItemCount);
      for (const item of safeItems) {
        const [primaryText, secondaryText, marketSymbol, tradeAction, trade, priceText, sellPositionId, netIfSold] = describeItem(item);
        const row = documentRef.createElement("li");
        const primary = documentRef.createElement("span");
        const asBullets = name === "positions";
        const tradeBullets = name === "trades";
        const secondary = documentRef.createElement(asBullets || tradeBullets ? "ul" : "span");
        primary.className = "dashboard-row-primary";
        secondary.className = asBullets ? "dashboard-row-secondary position-facts"
          : tradeBullets ? "dashboard-row-secondary trade-facts" : "dashboard-row-secondary";
        if (marketSymbol || tradeAction) {
          formatters.setMarketAndTradeText(
            documentRef,
            primary,
            primaryText,
            marketSymbol,
            tradeAction
          );
        } else {
          primary.textContent = primaryText;
        }
        if (tradeBullets) {
          const isSell = Boolean(tradeAction) && tradeAction.toUpperCase() === "SELL" && trade && trade.realized_pnl !== undefined;
          for (const line of String(secondaryText).split("\n").filter(Boolean)) {
            const bullet = documentRef.createElement("li");
            const startsWithSide = tradeAction && line.toUpperCase().startsWith(String(tradeAction).toUpperCase());
            if (startsWithSide) {
              if (isSell) {
                formatters.setTradeDetailsTone(documentRef, bullet, line, [{ text: "SELL", value: trade.realized_pnl }]);
              } else {
                formatters.setTradeActionText(documentRef, bullet, line, tradeAction);
              }
            } else if (isSell && priceText && line.includes(priceText)) {
              formatters.setTradeDetailsTone(documentRef, bullet, line, [{ text: priceText, value: trade.realized_pnl }]);
            } else {
              formatters.setTradeDetailsText(documentRef, bullet, line);
            }
            secondary.append(bullet);
          }
        } else if (tradeAction) {
          if (tradeAction.toUpperCase() === "SELL" && trade && trade.realized_pnl !== undefined) {
            formatters.setTradeDetailsTone(
              documentRef,
              secondary,
              secondaryText,
              [
                { text: "SELL", value: trade.realized_pnl },
                { text: priceText, start: secondaryText.indexOf(priceText), value: trade.realized_pnl }
              ]
            );
          } else {
            formatters.setTradeActionText(documentRef, secondary, secondaryText, tradeAction);
          }
        } else if (asBullets) {
          for (const fact of String(secondaryText).split(" · ")) {
            const bullet = documentRef.createElement("li");
            formatters.setTradeDetailsText(documentRef, bullet, fact);
            secondary.append(bullet);
          }
        } else {
          formatters.setTradeDetailsText(documentRef, secondary, secondaryText);
        }
        row.append(primary, secondary);
        if (typeof sellPositionId === "string" && name === "positions") {
          const sell = documentRef.createElement("button");
          sell.type = "button";
          sell.className = "button-link dashboard-sell-now";
          const tone = Number.isFinite(netIfSold) ? (netIfSold >= 0 ? "positive" : "negative") : "neutral";
          sell.dataset.tone = tone;
          sell.textContent = Number.isFinite(netIfSold)
            ? `Sell now · ${netIfSold >= 0 ? "+" : "−"}${formatCurrency(Math.abs(netIfSold))}`
            : "Sell now";
          sell.title = "Result if sold now, after the exit fee and slippage";
          sell.dataset.sellNow = "";
          sell.dataset.netIfSold = Number.isFinite(netIfSold) ? String(netIfSold) : "";
          sell.dataset.positionId = sellPositionId;
          sell.dataset.symbol = marketSymbol || "";
          row.append(sell);
        }
        list.append(row);
      }
      updateDashboardListViewport(list);
    }
    if (emptyState) {
      emptyState.hidden = safeItems.length > 0;
    }
  }

  // iPad/desktop: the list of open trades next to the brain, with the result in euro.
  function renderStageOpenTrades(documentRef, items) {
    const list = documentRef.querySelector("[data-stage-trades-list]");
    if (!list) return;
    const safeItems = Array.isArray(items) ? items : [];
    const rows = safeItems.map((item) => {
      const metrics = item.current_market_price === undefined ? null : formatters.getOpenPositionMetrics(item);
      const pnl = metrics ? metrics.unrealizedPnl : item.unrealized_pnl;
      const pct = metrics ? metrics.unrealizedPnlPercent : null;
      return { symbol: item.symbol || "—", pnl: Number.isFinite(Number(pnl)) && pnl !== null ? Number(pnl) : null, pct: Number.isFinite(Number(pct)) && pct !== null ? Number(pct) : null };
    }).sort((a, b) => (b.pnl ?? -Infinity) - (a.pnl ?? -Infinity));
    list.replaceChildren();
    for (const row of rows) {
      const li = documentRef.createElement("li");
      const name = documentRef.createElement("span");
      const value = documentRef.createElement("span");
      const detail = documentRef.createElement("span");
      li.className = "stage-trade";
      li.dataset.tone = row.pnl > 0 ? "positive" : row.pnl < 0 ? "negative" : "neutral";
      name.className = "stage-trade-symbol";
      name.textContent = row.symbol;
      value.className = "stage-trade-pnl";
      value.textContent = row.pnl === null ? "—" : formatCurrency(row.pnl);
      detail.className = "stage-trade-pct";
      detail.textContent = row.pct === null ? "" : formatSignedPercent(row.pct);
      li.append(name, value, detail);
      list.append(li);
    }
    const count = documentRef.querySelector("[data-stage-trades-count]");
    const empty = documentRef.querySelector("[data-stage-trades-empty]");
    if (count) count.textContent = String(rows.length);
    if (empty) empty.hidden = rows.length > 0;
  }

  function renderPositionAiStatus(documentRef, items) {
    const list = documentRef.querySelector('[data-dashboard-list="position-ai-status"]');
    const emptyState = documentRef.querySelector('[data-dashboard-empty="position-ai-status"]');
    const safeItems = Array.isArray(items) ? items : [];

    if (list) {
      list.replaceChildren();
      list.hidden = safeItems.length === 0;
      list.dataset.scrollable = String(safeItems.length > dashboardListVisibleItemCount);
      for (const item of safeItems) {
        const latestDecision = item.latestAiDecision || null;
        const decision = typeof latestDecision?.decision === "string"
          ? latestDecision.decision.toUpperCase()
          : "No decision";
        const metrics = item.current_market_price === undefined
          ? null
          : formatters.getOpenPositionMetrics(item);
        const unrealizedPnl = metrics ? metrics.unrealizedPnl : item.unrealized_pnl;
        const card = documentRef.createElement("li");
        const symbol = documentRef.createElement("h3");
        const details = documentRef.createElement("dl");
        card.className = "position-ai-status-card";
        symbol.className = "position-ai-status-symbol";
        symbol.textContent = item.symbol || "—";
        details.className = "position-ai-status-details";

        const strategyContext = describeStrategyContext(latestDecision);
        appendPositionAiField(documentRef, details, "decision", "Decision", decision);
        appendPositionAiField(
          documentRef,
          details,
          "strategy",
          "Strategy",
          describePositionStrategy(latestDecision)
        );
        appendPositionAiField(
          documentRef,
          details,
          "strategyContext",
          "Strategy Context",
          strategyContext
        );
        appendPositionAiField(
          documentRef,
          details,
          "aiCommentary",
          "Decision Rationale",
          describeAiCommentary(latestDecision, strategyContext)
        );
        appendPositionAiField(
          documentRef,
          details,
          "unrealizedPnl",
          "Current Unrealized P&L",
          formatPnlSummary(
            unrealizedPnl,
            metrics ? metrics.unrealizedPnlPercent : null
          ),
          unrealizedPnl
        );
        appendPositionAiField(
          documentRef,
          details,
          "decisionTimestamp",
          "Updated",
          latestDecision && latestDecision.created_at
            ? formatters.formatTimestamp(latestDecision.created_at)
            : "—"
        );
        card.append(symbol, details);
        list.append(card);
      }
      updateDashboardListViewport(list);
    }

    if (emptyState) {
      emptyState.hidden = safeItems.length > 0;
    }
  }

  function updateDashboardListViewport(list) {
    if (!list || !list.style) {
      return;
    }

    if (list.dataset.scrollable !== "true") {
      list.style.removeProperty("--dashboard-list-max-height");
      return;
    }

    if (!list.dataset.scrollToggleBound) {
      const panel = typeof list.closest === "function" ? list.closest("details") : null;
      if (panel && typeof panel.addEventListener === "function") {
        panel.addEventListener("toggle", () => updateDashboardListViewport(list));
        list.dataset.scrollToggleBound = "true";
      }
    }

    const visibleItems = Array.from(list.children).slice(0, dashboardListVisibleItemCount);
    if (visibleItems.length !== dashboardListVisibleItemCount
      || typeof list.getBoundingClientRect !== "function"
      || typeof visibleItems[1].getBoundingClientRect !== "function") {
      return;
    }

    const listTop = list.getBoundingClientRect().top;
    const lastVisibleItemBottom = visibleItems[1].getBoundingClientRect().bottom;
    const maxHeight = lastVisibleItemBottom - listTop + (list.scrollTop || 0);
    if (Number.isFinite(maxHeight) && maxHeight > 0) {
      list.style.setProperty("--dashboard-list-max-height", `${maxHeight}px`);
    }
  }

  function updateDashboardListViewports(documentRef) {
    for (const name of dashboardListNames) {
      updateDashboardListViewport(
        documentRef.querySelector(`[data-dashboard-list="${name}"]`)
      );
    }
  }

  function appendPositionAiField(documentRef, details, name, label, text, toneValue) {
    const field = documentRef.createElement("div");
    const term = documentRef.createElement("dt");
    const value = documentRef.createElement("dd");
    field.className = name === "aiCommentary"
      ? "position-ai-status-field position-ai-status-commentary"
      : "position-ai-status-field";
    term.textContent = label;
    value.dataset.positionAiField = name;
    value.textContent = text;
    if (toneValue !== undefined) {
      formatters.setValueTone(value, toneValue);
    }
    field.append(term, value);
    details.append(field);
  }

  function describePositionStrategy(latestDecision) {
    if (!latestDecision) {
      return "No recent signal";
    }
    const name = typeof latestDecision.strategyName === "string"
      ? latestDecision.strategyName.trim()
      : "";
    const version = typeof latestDecision.strategyVersion === "string"
      ? latestDecision.strategyVersion.trim()
      : "";
    return [name, version].filter(Boolean).join(" · ") || "Not recorded";
  }

  function describeStrategyContext(latestDecision) {
    if (!latestDecision) {
      return "No recent signal is available for this market.";
    }
    const indicators = latestDecision.strategyIndicators
      && typeof latestDecision.strategyIndicators === "object"
      ? latestDecision.strategyIndicators
      : {};
    const strategyVersion = latestDecision.strategyVersion || indicators.strategyVersion;
    const reasonCode = getDecisionReasonCode(latestDecision.reason);
    if (indicators.universeEligible === false) {
      return describeStrategyExclusion(indicators.exclusionReason);
    }

    if (strategyVersion === "3.0.0-donchian-regime"
      || strategyVersion === "3.1.0-donchian-1h") {
      const currentVersion = strategyVersion === "3.1.0-donchian-1h";
      const prefix = currentVersion ? "1-hour Donchian-55; " : "";
      if (indicators.regimeAvailable !== true) {
        return currentVersion
          ? "BTC/ETH daily EMA50 regime data unavailable."
          : "BTC/ETH regime data unavailable.";
      }
      if (indicators.regimeBullish === true) {
        return `${prefix}BTC and ETH are above their daily EMA50 (regime on).`;
      }
      if (indicators.btcAboveDailyEma50 === false
        && indicators.ethAboveDailyEma50 === false) {
        return `${prefix}BTC and ETH are below their daily EMA50 (regime off).`;
      }
      return currentVersion
        ? `${prefix}the BTC/ETH daily EMA50 regime filter is off.`
        : "The BTC/ETH daily EMA50 regime is off.";
    }

    if (strategyVersion === "3.0.0-ema-4h" || strategyVersion === "3.1.0-ema-1h") {
      const interval = strategyVersion === "3.1.0-ema-1h" ? "1-hour" : "4-hour";
      const emaLabel = strategyVersion === "3.1.0-ema-1h" ? "EMA(12/26)" : "EMA";
      if (reasonCode === "EMA_POSITION_HELD") {
        return `The ${interval} ${emaLabel} exit condition has not triggered.`;
      }
      const checks = indicators.entryChecks;
      if (checks && typeof checks === "object") {
        if (checks.crossDown === true) {
          return `The ${interval} ${emaLabel} crossover turned down.`;
        }
        const missingChecks = [];
        if (checks.crossUp !== true) {
          missingChecks.push(`${interval} ${emaLabel} crossover not confirmed`);
        }
        if (checks.volumeConfirmed !== true) {
          missingChecks.push("volume not confirmed");
        }
        if (checks.dailyTrendPositive !== true) {
          missingChecks.push("daily close not above EMA50");
        }
        if (missingChecks.length === 0) {
          return `${interval} ${emaLabel}, volume, and daily EMA50 checks are confirmed.`;
        }
        return missingChecks.join("; ");
      }
    }

    if (strategyVersion === "3.1.0-xsmom-daily"
      || strategyVersion === "3.1.1-xsmom-daily") {
      return describeV31XsmomContext(indicators);
    }

    if (strategyVersion === "3.0.0-xsmom-slow") {
      if (Number.isSafeInteger(indicators.rank) && indicators.rank > 0) {
        return `Cross-sectional momentum rank #${indicators.rank}.`;
      }
      if (indicators.positiveAbsoluteMomentum === false) {
        return "7-day and 14-day momentum are not both positive.";
      }
      if (indicators.rebalanceDue === false) {
        return "The momentum rebalance is not due.";
      }
    }

    if (indicators.marketData && indicators.marketData.available === false) {
      return "Market data was unavailable for this signal.";
    }
    if (latestDecision.directionalAlignment === false) {
      return "Mixed timeframe trends.";
    }
    const marketView = describeMarketView(latestDecision.marketStrength);
    if (marketView !== null) {
      return `Market strength: ${marketView}.`;
    }
    if (indicators.marketData && indicators.marketData.available === true) {
      return "Market data is available; this strategy does not provide an aggregate market-strength score.";
    }
    return "No market-strength score was stored with this signal.";
  }

  function describeStrategyExclusion(reason) {
    const explanations = {
      STABLECOIN_MARKET: "Stablecoin-base markets are excluded from strategy signals.",
      MISSING_MARKET_DATA: "No current market-data snapshot is available.",
      INVALID_MARKET_DATA: "The current market-data snapshot failed validation.",
      STALE_MARKET_DATA: "The current market-data snapshot is older than 15 minutes.",
      INSUFFICIENT_CLOSED_CANDLES: "At least 56 closed 1-hour and 50 closed daily candles are required.",
      STALE_1H_CANDLES: "The latest closed 1-hour candle is older than the 2-hour freshness limit.",
      STALE_1D_CANDLES: "The latest closed daily candle is older than the 72-hour freshness limit.",
      INVALID_CANDLES: "One or more 1-hour or daily candles failed validation.",
      LOW_DAILY_TURNOVER: "Median 20-day daily turnover is below the €100,000 eligibility floor."
    };
    return explanations[reason] || `This market is excluded from new signals (${reason || "reason not recorded"}).`;
  }

  function describeV31XsmomContext(indicators) {
    const returns = [];
    if (Number.isFinite(indicators.return3dPct)) {
      returns.push(`3-day ${formatStrategyReturn(indicators.return3dPct)}`);
    }
    if (Number.isFinite(indicators.return7dPct)) {
      returns.push(`7-day ${formatStrategyReturn(indicators.return7dPct)}`);
    }
    const returnSummary = returns.length ? ` (${returns.join(", ")})` : "";
    const rank = Number.isSafeInteger(indicators.rank) && indicators.rank > 0
      ? `rank #${indicators.rank} among positive-momentum markets`
      : indicators.positiveAbsoluteMomentum === false
        ? "not ranked because both 3-day and 7-day returns must be positive"
        : "rank unavailable";
    const cadence = indicators.rebalanceDue === false
      ? "Next daily rebalance is not due"
      : "Daily rebalance";
    const maxEntryReturn = Number.isFinite(indicators.maxEntryReturn3dPct)
      ? `; new entries require 3-day return at or below ${indicators.maxEntryReturn3dPct}%`
      : "";
    return `${cadence}: ${rank}${returnSummary}; enter the top 5${maxEntryReturn}, hold ranks 1-8, and exit at rank 9 or worse.`;
  }

  function formatStrategyReturn(value) {
    return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
  }

  function describeMarketView(value) {
    const strength = value === null || value === undefined
      ? null
      : typeof value === "number" ? value : Number(value);
    if (strength === null || !Number.isFinite(strength)) {
      return null;
    }
    if (strength <= -40) {
      return "Strong Bearish";
    }
    if (strength <= -20) {
      return "Bearish";
    }
    if (strength < 20) {
      return "Neutral";
    }
    if (strength < 40) {
      return "Bullish";
    }
    return "Strong Bullish";
  }

  function getDecisionReasonCode(reason) {
    return typeof reason === "string" && reason.trim()
      ? reason.split(":", 1)[0].trim()
      : "";
  }

  function describeAiCommentary(latestDecision, strategyContext) {
    if (!latestDecision) {
      return "No recent AI decision is available for this market.";
    }
    const normalizedDecision = typeof latestDecision.decision === "string"
      ? latestDecision.decision.toUpperCase()
      : "";
    const reasonCode = getDecisionReasonCode(latestDecision.reason);
    const indicators = latestDecision.strategyIndicators
      && typeof latestDecision.strategyIndicators === "object"
      ? latestDecision.strategyIndicators
      : {};
    if (indicators.universeEligible === false) {
      return strategyContext;
    }
    const strategyVersion = latestDecision.strategyVersion || indicators.strategyVersion;
    const v31Rationale = describeV31StrategyRationale(
      strategyVersion,
      reasonCode,
      indicators
    );
    if (v31Rationale) {
      return v31Rationale;
    }
    const strategyRationales = {
      BTC_ETH_REGIME_OFF: "The Donchian BTC/ETH daily EMA50 filter is off.",
      BTC_ETH_REGIME_DATA_UNAVAILABLE: "BTC/ETH regime data was unavailable for this analysis.",
      DONCHIAN_CLOSE_BELOW_20_BAR_LOW: "Price closed below the prior 20-bar low.",
      DONCHIAN_BREAKOUT_55: "Price broke above the prior 55-bar high.",
      DONCHIAN_BREAKOUT_NOT_CONFIRMED: "Price did not break above the prior 55-bar high.",
      EMA_CROSS_DOWN_4H: "The 4-hour EMA crossed down.",
      EMA_POSITION_HELD: "The 4-hour EMA exit condition has not triggered.",
      EMA_CROSS_UP_4H: "The 4-hour EMA crossover, volume, and daily-trend checks passed.",
      EMA_ENTRY_NOT_CONFIRMED: "The 4-hour EMA entry checks are not all confirmed.",
      XSMOM_REBALANCE_NOT_DUE: "The next momentum rebalance is not due.",
      XSMOM_OUTSIDE_TOP_5: "This market is outside the top five momentum ranks.",
      XSMOM_TOP_5: "This market is among the top five by 7-day and 14-day momentum.",
      XSMOM_OUTSIDE_TOP_10: "This market is outside the top ten momentum ranks.",
      XSMOM_HYSTERESIS_HOLD: "The market remains within the momentum strategy's hold range."
    };
    if (Object.prototype.hasOwnProperty.call(strategyRationales, reasonCode)) {
      return strategyRationales[reasonCode];
    }
    if (typeof latestDecision.reason === "string"
      && latestDecision.reason.trim()
      && !latestDecision.reason.includes(":")) {
      return latestDecision.reason.trim();
    }
    if (normalizedDecision === "BUY") {
      if (strategyContext === "Mixed timeframe trends.") {
        return "The daily-led BUY conflicts with the hourly trend; new entries are blocked.";
      }
      return "Bullish trend detected. AI currently favors upward continuation.";
    }
    if (normalizedDecision === "SELL") {
      if (strategyContext === "Mixed timeframe trends.") {
        return "The timeframes conflict; this SELL remains available to reduce exposure.";
      }
      return "Bearish trend detected. Downside risk currently outweighs upside potential.";
    }
    if (normalizedDecision === "WAIT") {
      return "Insufficient or unreliable data. AI is waiting for better market conditions.";
    }
    if (normalizedDecision === "HOLD") {
      if (strategyContext === "Mixed timeframe trends.") {
        return "The daily and hourly trends conflict; no new directional entry is allowed.";
      }
      if (strategyContext === "Market strength: Bullish."
        || strategyContext === "Market strength: Strong Bullish.") {
        return "Bullish conditions are present, but the AI currently recommends holding.";
      }
      if (strategyContext === "Market strength: Bearish."
        || strategyContext === "Market strength: Strong Bearish.") {
        return "Bearish pressure is present, but the AI currently recommends holding.";
      }
      if (strategyContext === "Market strength: Neutral.") {
        return "No strong bullish or bearish trend detected.";
      }
      return "This strategy does not provide an aggregate market-strength score; see its context above.";
    }
    return "No recent AI decision is available for this market.";
  }

  function describeV31StrategyRationale(strategyVersion, reasonCode, indicators) {
    if (strategyVersion === "3.1.0-ema-1h") {
      const rationales = {
        EMA_CROSS_DOWN_1H: "The 1-hour EMA(12/26) crossed down; the strategy signals an exit.",
        EMA_POSITION_HELD: "No 1-hour EMA(12/26) down-cross has occurred, so the strategy holds.",
        EMA_CROSS_UP_1H: "The 1-hour EMA(12/26) crossed up with volume confirmation and a positive daily EMA50 trend.",
        EMA_ENTRY_NOT_CONFIRMED: "The 1-hour cross, volume, and daily EMA50 entry checks are not all satisfied."
      };
      return rationales[reasonCode] || null;
    }

    if (strategyVersion === "3.1.0-donchian-1h") {
      const rationales = {
        BTC_ETH_REGIME_OFF: "The BTC/ETH daily EMA50 regime requirement is not met.",
        BTC_ETH_REGIME_DATA_UNAVAILABLE: "BTC or ETH daily data was unavailable for the regime check.",
        DONCHIAN_BREAKOUT_55_1H: "The latest 1-hour close broke above the previous 55 one-hour-candle highs.",
        DONCHIAN_BREAKOUT_NOT_CONFIRMED: "The latest 1-hour close has not exceeded the previous 55-candle high.",
        DONCHIAN_CLOSE_BELOW_20_BAR_LOW: "The latest 1-hour close fell below the previous 20-candle low.",
        DONCHIAN_POSITION_HELD: "The bullish regime remains on and no 20-candle exit condition has triggered."
      };
      return rationales[reasonCode] || null;
    }

    if (strategyVersion === "3.1.0-xsmom-daily"
      || strategyVersion === "3.1.1-xsmom-daily") {
      const rationales = {
        BTC_ETH_REGIME_OFF: plainLanguage.describeReason("BTC_ETH_REGIME_OFF"),
        BTC_ETH_REGIME_DATA_UNAVAILABLE: plainLanguage.describeReason("BTC_ETH_REGIME_DATA_UNAVAILABLE"),
        XSMOM_REBALANCE_NOT_DUE: "Cross-sectional momentum entries and exits are evaluated once per day.",
        XSMOM_OUTSIDE_TOP_5: "This market is not in the top-five entry ranks for positive 3-day and 7-day momentum.",
        XSMOM_TOP_5: "This market ranks in the top five for positive 3-day and 7-day momentum.",
        XSMOM_3D_RETURN_OVEREXTENDED: "The 3-day return exceeds the experimental 40% entry cap.",
        XSMOM_HYSTERESIS_HOLD: "The position remains within the top-eight hold range."
      };
      if (reasonCode === "XSMOM_OUTSIDE_TOP_8"
        || reasonCode === "XSMOM_OUTSIDE_TOP_10") {
        return Number.isSafeInteger(indicators.rank) && indicators.rank > 8
          ? `Rank #${indicators.rank} is outside the top-eight hold range; an exit is signaled.`
          : "The market no longer qualifies for ranking on positive 3-day and 7-day momentum; an exit is signaled.";
      }
      return rationales[reasonCode] || null;
    }

    if (strategyVersion === "3.1.0-meanrev-15m") {
      const rationales = {
        MEANREV_ENTRIES_DISABLED: plainLanguage.describeReason("MEANREV_ENTRIES_DISABLED"),
        MEANREV_POSITION_HELD: "The existing position is managed by its protective stop and trailing stop.",
        MEANREV_ENTRY_NOT_CONFIRMED: "No oversold rebound is confirmed, and new purchases are switched off anyway."
      };
      return rationales[reasonCode] || null;
    }

    return null;
  }

  function renderActivityTimestamps(documentRef, view, recentTrades) {
    const latestTrade = Array.isArray(recentTrades.items) ? recentTrades.items[0] : null;
    const values = {
      "market-data": view.lastMarketDataAt,
      "paper-trade": latestTrade && latestTrade.created_at
    };

    for (const [name, value] of Object.entries(values)) {
      const target = documentRef.querySelector(`[data-dashboard-activity="${name}"]`);
      if (!target) {
        continue;
      }
      const timestamp = typeof value === "string" && Number.isFinite(Date.parse(value))
        ? value
        : "";
      target.textContent = timestamp ? formatters.formatTimestamp(timestamp) : "—";
      target.dateTime = timestamp;
    }
  }

  const CRASH_WATCH_STATES = Object.freeze({
    WAITING: ["WAITING", "idle"],
    ARMED: ["CRASH DETECTED", "paused"],
    TRIGGERED: ["BUYING", "active"],
    IN_POSITION: ["IN POSITION", "active"],
    UNAVAILABLE: ["NO DATA", "unknown"]
  });

  const CRASH_WATCH_UNAVAILABLE_TEXT = Object.freeze({
    NO_DECISIONS: "no Crash Rebound analysis has been stored yet",
    STALE_DECISIONS: "the latest Crash Rebound analysis is more than 20 minutes old",
    CRASH_REBOUND_BTC_DATA_UNAVAILABLE: "not enough Bitcoin hourly candles",
    CRASH_REBOUND_STALE_BTC_CANDLES: "Bitcoin hourly candles are not up to date"
  });

  function formatWatchPercent(value) {
    return typeof value === "number" && Number.isFinite(value)
      ? `${Math.abs(value).toLocaleString("en-GB", { maximumFractionDigits: 1 })}%`
      : "—";
  }

  function formatWatchPrice(value) {
    return typeof value === "number" && Number.isFinite(value) ? formatCurrency(value) : "—";
  }

  // "How close is a buy?" for Crash Rebound: distance to the crash trigger, the bounce
  // that is awaited, and the markets that would be bought if it fired now.
  function renderCrashReboundWatch(documentRef, watch) {
    const panel = documentRef.querySelector("[data-crash-watch]");
    if (!panel) {
      return;
    }
    const data = watch && typeof watch === "object" ? watch : { status: "UNAVAILABLE", reason: "NO_DECISIONS" };
    const status = Object.prototype.hasOwnProperty.call(CRASH_WATCH_STATES, data.status)
      ? data.status
      : "UNAVAILABLE";
    const btc = data.btc && typeof data.btc === "object" ? data.btc : {};
    const triggerPct = Number.isFinite(data.triggerPct) ? data.triggerPct : 20;
    const bouncePct = Number.isFinite(data.bouncePct) ? data.bouncePct : 3;
    const basketSize = Number.isSafeInteger(data.basketSize) ? data.basketSize : 5;
    panel.dataset.state = status.toLowerCase();
    const pill = documentRef.querySelector("[data-crash-watch-status]");
    if (pill) {
      pill.textContent = CRASH_WATCH_STATES[status][0];
      pill.dataset.state = CRASH_WATCH_STATES[status][1];
    }
    const drawdown = Number.isFinite(btc.drawdownPct) ? btc.drawdownPct : null;
    let headline;
    let next;
    if (status === "UNAVAILABLE") {
      headline = `Watch data is not available right now: ${CRASH_WATCH_UNAVAILABLE_TEXT[data.reason] || "the analysis did not produce usable data"}.`;
      next = "The bot cannot open Crash Rebound positions until this data is back.";
    } else if (status === "ARMED") {
      headline = `Crash detected: Bitcoin fell ${formatWatchPercent(drawdown)} below its 72-hour high. Now waiting for a bounce.`;
      const until = typeof btc.armedUntil === "string" && Number.isFinite(Date.parse(btc.armedUntil))
        ? ` before ${formatters.formatTimestamp(btc.armedUntil)}`
        : "";
      next = `A buy follows on the first hourly Bitcoin close at or above ${formatWatchPrice(btc.bounceTargetPrice)} that is also higher than its open (${bouncePct}% above the crash low of ${formatWatchPrice(btc.episodeLow)})${until}. Without that bounce the alert expires.`;
    } else if (status === "TRIGGERED") {
      headline = "Bounce confirmed after a crash: the markets below are being bought now.";
      next = "Positions close on a 12% trailing stop, after 72 hours, or at a 10% hard stop.";
    } else if (status === "IN_POSITION") {
      headline = "Crash Rebound positions from the current crash are open.";
      next = "No new Crash Rebound buys until these positions are closed (12% trailing stop, 72 hours, or 10% hard stop).";
    } else {
      headline = `No crash right now. Bitcoin is ${formatWatchPercent(drawdown)} below its 72-hour high; Crash Rebound only acts from −${triggerPct}%.`;
      next = `A buy needs two steps. 1) Bitcoin closes an hour at or below ${formatWatchPrice(btc.triggerPrice)} (another ${formatWatchPercent(btc.distanceToTriggerPct)} down). 2) Within 72 hours an hourly close rises at least ${bouncePct}% above the crash low.`;
    }
    const headlineElement = documentRef.querySelector("[data-crash-watch-headline]");
    if (headlineElement) {
      headlineElement.textContent = headline;
    }
    const nextElement = documentRef.querySelector("[data-crash-watch-next]");
    if (nextElement) {
      nextElement.textContent = next;
    }
    const fill = documentRef.querySelector("[data-crash-watch-meter-fill]");
    if (fill) {
      const progress = drawdown === null ? 0 : Math.min(100, Math.max(0, -drawdown / triggerPct * 100));
      fill.style.width = `${progress.toFixed(1)}%`;
    }
    const meter = documentRef.querySelector("[data-crash-watch-meter]");
    if (meter) {
      meter.setAttribute?.("aria-valuenow", drawdown === null ? "0" : String(Math.min(triggerPct, Math.max(0, -drawdown)).toFixed(1)));
    }
    for (const [name, value] of [
      ["btcClose", formatWatchPrice(btc.close)],
      ["btcHigh", formatWatchPrice(btc.high72h)],
      ["triggerPrice", formatWatchPrice(btc.triggerPrice)],
      ["distance", status === "WAITING" ? formatWatchPercent(btc.distanceToTriggerPct) : status === "UNAVAILABLE" ? "—" : "Reached"]
    ]) {
      const element = documentRef.querySelector(`[data-crash-watch-fact="${name}"]`);
      if (element) {
        element.textContent = value;
      }
    }
    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    const list = documentRef.querySelector("[data-crash-watch-candidates]");
    if (list) {
      list.replaceChildren();
      for (const candidate of candidates.filter(({ inBasket }) => inBasket).slice(0, basketSize)) {
        const item = documentRef.createElement("li");
        const symbol = documentRef.createElement("span");
        symbol.className = "crash-watch-symbol";
        symbol.textContent = candidate.symbol;
        const rebound = documentRef.createElement("span");
        rebound.className = "crash-watch-rebound";
        rebound.textContent = Number.isFinite(candidate.reboundPct)
          ? `+${candidate.reboundPct.toLocaleString("en-GB", { maximumFractionDigits: 1 })}% from its 72h low`
          : "—";
        item.append(symbol, rebound);
        list.append(item);
      }
      list.hidden = list.children.length === 0;
    }
    const reserve = documentRef.querySelector("[data-crash-watch-reserve]");
    if (reserve) {
      const nextInLine = candidates.filter(({ inBasket }) => !inBasket).slice(0, 3).map(({ symbol }) => symbol);
      reserve.textContent = nextInLine.length
        ? `Next in line: ${nextInLine.join(", ")}. The ranking is recalculated every cycle; the top ${basketSize} at the moment of the bounce are bought.`
        : status === "UNAVAILABLE"
          ? ""
          : `The ranking is recalculated every cycle; the top ${basketSize} at the moment of the bounce are bought.`;
    }
    const updated = documentRef.querySelector("[data-crash-watch-updated]");
    if (updated) {
      updated.textContent = typeof data.evaluatedAt === "string" && Number.isFinite(Date.parse(data.evaluatedAt))
        ? `Last analysis: ${formatters.formatTimestamp(data.evaluatedAt)}`
        : "";
    }
    // Overview row: the Bitcoin drop fills the bar up to 80%; a detected crash waiting
    // for its bounce is 85%; only buying fills it.
    let overviewProgress = 0;
    let overviewSummary;
    if (status === "UNAVAILABLE") {
      overviewSummary = "No recent Crash Rebound analysis, so the distance to a buy is unknown.";
    } else if (status === "ARMED") {
      overviewProgress = 85;
      overviewSummary = `Crash detected (Bitcoin −${formatWatchPercent(drawdown)}). It buys as soon as Bitcoin bounces ${bouncePct}% from the low.`;
    } else if (status === "TRIGGERED") {
      overviewProgress = 100;
      overviewSummary = "Buying now: a crash was followed by a bounce.";
    } else if (status === "IN_POSITION") {
      overviewSummary = "Holding positions from the current crash; no new Crash Rebound buys until they close.";
    } else {
      overviewProgress = drawdown === null ? 0 : Math.min(80, Math.max(0, -drawdown / triggerPct * 80));
      overviewSummary = `Bitcoin is ${formatWatchPercent(drawdown)} below its 72-hour high. It buys only after a ${triggerPct}% crash and then a ${bouncePct}% bounce.`;
    }
    setBuyWatchRow(documentRef, "crash", { progress: overviewProgress, summary: overviewSummary });
  }

  const BUY_WATCH_PILLS = Object.freeze({
    FAR: ["FAR", "idle"],
    WAITING: ["WAITING", "idle"],
    CLOSER: ["GETTING CLOSER", "paused"],
    CLOSE: ["CLOSE", "paused"],
    BLOCKED: ["BLOCKED", "idle"],
    PAUSED: ["PAUSED", "paused"],
    BUYING: ["BUYING", "active"],
    HOLDING: ["HOLDING", "active"],
    THINKING: ["THINKING", "analyzing"],
    OFF: ["OFF", "stopped"],
    UNAVAILABLE: ["NO DATA", "unknown"]
  });

  function formatWatchNumber(value, digits = 1) {
    return typeof value === "number" && Number.isFinite(value)
      ? value.toLocaleString("en-GB", { maximumFractionDigits: digits })
      : "—";
  }

  function pluralCoins(count) {
    return `${count} ${count === 1 ? "coin" : "coins"}`;
  }

  // One overview row: a bar from 0 (far) to 100 (buying now) and one plain sentence.
  function setBuyWatchRow(documentRef, key, { progress = 0, summary = "", pill = null } = {}) {
    const value = Math.round(Math.min(100, Math.max(0, Number.isFinite(progress) ? progress : 0)));
    const fill = documentRef.querySelector(`[data-buy-watch-fill="${key}"]`);
    if (fill) {
      fill.style.width = `${value}%`;
    }
    const bar = documentRef.querySelector(`[data-buy-watch-bar="${key}"]`);
    if (bar) {
      bar.setAttribute?.("aria-valuenow", String(value));
    }
    const text = documentRef.querySelector(`[data-buy-watch-summary="${key}"]`);
    if (text) {
      text.textContent = summary;
    }
    if (pill) {
      const element = documentRef.querySelector(`[data-buy-watch-status="${key}"]`);
      if (element) {
        element.textContent = BUY_WATCH_PILLS[pill][0];
        element.dataset.state = BUY_WATCH_PILLS[pill][1];
      }
    }
    const row = documentRef.querySelector(`[data-buy-watch-row="${key}"]`);
    if (row) {
      row.dataset.progress = String(value);
    }
  }

  function renderBuyWatchCandidates(documentRef, key, items, describe) {
    const list = documentRef.querySelector(`[data-buy-watch-candidates="${key}"]`);
    if (!list) {
      return;
    }
    list.replaceChildren();
    for (const item of items) {
      const entry = documentRef.createElement("li");
      const symbol = documentRef.createElement("span");
      symbol.className = "crash-watch-symbol";
      symbol.textContent = item.symbol;
      const detail = documentRef.createElement("span");
      detail.className = "crash-watch-rebound";
      detail.textContent = describe(item);
      const bar = documentRef.createElement("span");
      bar.className = "buy-watch-mini-bar";
      const fill = documentRef.createElement("span");
      fill.className = "buy-watch-bar-fill";
      fill.style.width = `${Math.min(100, Math.max(0, Number(item.progressPct) || 0))}%`;
      bar.append(fill);
      entry.append(symbol, detail, bar);
      list.append(entry);
    }
    list.hidden = list.children.length === 0;
  }

  // A checklist of buy conditions: done is true (✓), false (✗) or null (unknown, ?).
  function renderBuyWatchSteps(documentRef, key, steps) {
    const list = documentRef.querySelector(`[data-buy-watch-steps="${key}"]`);
    if (!list) {
      return;
    }
    list.replaceChildren();
    for (const [done, text] of steps) {
      const item = documentRef.createElement("li");
      item.dataset.done = done === null ? "unknown" : String(done);
      item.textContent = `${done === null ? "?" : done ? "✓" : "✗"} ${text}`;
      list.append(item);
    }
  }

  function setBuyWatchText(documentRef, attribute, key, text) {
    const element = documentRef.querySelector(`[${attribute}="${key}"]`);
    if (element) {
      element.textContent = text;
      if (attribute === "data-buy-watch-empty") {
        element.hidden = !text;
      }
    }
  }

  // €200,000 -> "€200k", €5,000,000 -> "€5M".
  function formatWatchEuro(value) {
    if (!Number.isFinite(value)) {
      return "—";
    }
    return value >= 1_000_000
      ? `€${formatWatchNumber(value / 1_000_000)}M`
      : value >= 1_000 ? `€${formatWatchNumber(value / 1_000)}k` : `€${formatWatchNumber(value)}`;
  }

  function liquidityText(data) {
    const turnover = Number.isFinite(data.minTurnover24hEur) ? data.minTurnover24hEur : 200_000;
    const spread = Number.isFinite(data.maxSpreadPercent) ? data.maxSpreadPercent : 0.25;
    return `Liquid means at least ${formatWatchEuro(turnover)} traded in the previous 24 hours and a spread of at most ${formatWatchNumber(spread, 2)}%.`;
  }

  function setWatchUpdated(documentRef, key, evaluatedAt) {
    const element = documentRef.querySelector(`[data-buy-watch-updated="${key}"]`);
    if (element) {
      element.textContent = typeof evaluatedAt === "string" && Number.isFinite(Date.parse(evaluatedAt))
        ? `Last analysis: ${formatters.formatTimestamp(evaluatedAt)}`
        : "";
    }
  }

  // "How close is a buy?" for Deep Dip: the deepest drop of a liquid coin against the
  // 18%-in-12-hours rule, and the coins that fell 12% or more.
  function renderDeepDipWatch(documentRef, watch) {
    const data = watch && typeof watch === "object" ? watch : { status: "UNAVAILABLE" };
    const triggerPct = Number.isFinite(data.triggerPct) ? data.triggerPct : 18;
    const watchPct = Number.isFinite(data.watchPct) ? data.watchPct : 12;
    const hours = Number.isFinite(data.lookbackHours) ? data.lookbackHours : 12;
    const closest = data.closest && typeof data.closest === "object" ? data.closest : null;
    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    const held = (Number.isSafeInteger(data.heldCount) && data.heldCount > 0
      ? ` Holding ${data.heldCount} Deep Dip ${data.heldCount === 1 ? "position" : "positions"}.`
      : "") + blockedBuysText(data);
    let pill;
    let progress = 0;
    let summary;
    if (data.status === "UNAVAILABLE" || !["WAITING", "CLOSE", "BUYING"].includes(data.status)) {
      pill = "UNAVAILABLE";
      summary = "No recent Deep Dip analysis, so the distance to a buy is unknown.";
    } else if (data.status === "BUYING") {
      pill = "BUYING";
      progress = 100;
      const buying = candidates.find(({ decision }) => decision === "BUY") || closest;
      summary = `Buying now: ${buying?.symbol || "a coin"} fell ${formatWatchNumber(buying?.dropPct)}% within ${hours} hours.${held}`;
    } else if (closest) {
      progress = Math.min(95, closest.progressPct);
      const toGo = Math.max(0, triggerPct - closest.dropPct);
      pill = data.status === "CLOSE" ? "CLOSE" : progress >= 50 ? "CLOSER" : "FAR";
      summary = closest.dropPct > 0
        ? `Deepest drop now: ${closest.symbol} fell ${formatWatchNumber(closest.dropPct)}% in ${hours} hours. Deep Dip buys at ${triggerPct}% (${formatWatchNumber(toGo)}% to go).${held}`
        : `No liquid coin is lower than ${hours} hours ago. Deep Dip buys a coin that falls ${triggerPct}% within ${hours} hours.${held}`;
    } else {
      pill = "FAR";
      summary = `No liquid coin is falling right now. Deep Dip buys a coin that falls ${triggerPct}% within ${hours} hours.${held}`;
    }
    setBuyWatchRow(documentRef, "dip", { progress, summary, pill });
    const maxTriggers = Number.isSafeInteger(data.maxSimultaneousTriggers) ? data.maxSimultaneousTriggers : 4;
    const target = Number.isFinite(data.targetPct) ? data.targetPct : 6;
    const hardStop = Number.isFinite(data.hardStopPct) ? data.hardStopPct : 15;
    const maxHold = Number.isFinite(data.maxHoldHours) ? data.maxHoldHours : 48;
    const known = pill !== "UNAVAILABLE";
    const heldCount = Number.isSafeInteger(data.heldCount) ? data.heldCount : 0;
    const triggered = Number.isSafeInteger(data.triggeredCount) ? data.triggeredCount : null;
    setBuyWatchText(documentRef, "data-buy-watch-detail", "dip",
      `Deep Dip buys a liquid coin whose price is at least ${triggerPct}% below its price ${hours} hours earlier. When more than ${maxTriggers} coins reach that drop at the same time, it is a market-wide crash: Deep Dip stands aside and leaves it to Crash Rebound.`);
    renderBuyWatchSteps(documentRef, "dip", [
      [known ? (closest ? closest.dropPct >= triggerPct : false) : null, !known
        ? `A liquid coin fell ${triggerPct}% in ${hours} hours: unknown.`
        : closest && closest.dropPct > 0
          ? `A liquid coin fell ${triggerPct}% in ${hours} hours: the deepest drop now is ${closest.symbol} at −${formatWatchNumber(closest.dropPct)}%.`
          : `A liquid coin fell ${triggerPct}% in ${hours} hours: no liquid coin is lower than ${hours} hours ago.`],
      [known && triggered !== null ? triggered <= maxTriggers : null, triggered === null || !known
        ? `Not a market-wide crash (at most ${maxTriggers} coins at −${triggerPct}% together): unknown.`
        : `Not a market-wide crash: ${triggered === 1 ? "1 coin is" : triggered + " coins are"} at −${triggerPct}% now; Deep Dip stands aside above ${maxTriggers}.`],
      [known ? true : null, known
        ? `Room to buy: no position limit for Deep Dip (${heldCount} open); the usable capital decides.`
        : `Room to buy for Deep Dip: unknown.`]
    ]);
    setBuyWatchText(documentRef, "data-buy-watch-rules", "dip",
      `${liquidityText(data)} Exits: it sells when a closed 15-minute candle is ${formatWatchNumber(target)}% above the entry price, after ${maxHold} hours, or at the ${formatWatchNumber(hardStop)}% hard stop.`);
    // Below the watch level the engine records only the deepest drop, so that coin is shown.
    const listed = candidates.length > 0 ? candidates : closest && closest.dropPct > 0 ? [closest] : [];
    renderBuyWatchCandidates(documentRef, "dip", listed, (item) =>
      `−${formatWatchNumber(item.dropPct)}% of −${triggerPct}% needed`);
    setBuyWatchText(documentRef, "data-buy-watch-empty", "dip", !known
      ? "No recent analysis."
      : candidates.length > 0
        ? ""
        : listed.length > 0
          ? `No coin fell ${watchPct}% or more; this is the deepest drop of a liquid coin right now.`
          : `No liquid coin is lower than ${hours} hours ago.`);
    setWatchUpdated(documentRef, "dip", data.evaluatedAt);
  }

  // "How close is a buy?" for Trend Pullback: the Bitcoin trend, how many coins rose
  // enough this week, and how close the best of them is to the RSI dip that buys.
  // A buy signal the executor did not act on (cooldown, market held by another strategy, ...).
  const BLOCKED_BUY_REASON = Object.freeze({
    COOLDOWN_ACTIVE: "in cooldown",
    MARKET_OCCUPIED_BY_OTHER_STRATEGY: "held by another strategy",
    MARKET_PHASE_RISK_OFF: "paused: market phase RISK-OFF"
  });
  function blockedBuysText(data) {
    const blocked = Array.isArray(data.blockedBuys) ? data.blockedBuys.filter((item) => item && typeof item.symbol === "string") : [];
    if (blocked.length === 0) {
      return "";
    }
    const list = blocked.slice(0, 3).map((item) => `${item.symbol} (${BLOCKED_BUY_REASON[item.reasonCode] || "not executed"})`).join(", ");
    return ` Buy signal but nothing bought: ${list}.`;
  }

  function renderTrendPullbackWatch(documentRef, watch) {
    const data = watch && typeof watch === "object" ? watch : { status: "UNAVAILABLE" };
    const minRise = Number.isFinite(data.minRisePct) ? data.minRisePct : 8;
    const maxRsi = Number.isFinite(data.maxRsi) ? data.maxRsi : 38;
    const regime = data.regime && typeof data.regime === "object" ? data.regime : null;
    const rising = Number.isSafeInteger(data.risingCount) ? data.risingCount : null;
    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    const best = candidates[0] || null;
    const held = (Number.isSafeInteger(data.heldCount) && data.heldCount > 0
      ? ` Holding ${data.heldCount} Trend Pullback ${data.heldCount === 1 ? "position" : "positions"}.`
      : "") + blockedBuysText(data);
    const risingText = rising === null
      ? "The number of rising coins is unknown"
      : rising === 0
        ? `No coin rose ${minRise}% or more this week`
        : `${pluralCoins(rising)} rose ${minRise}% or more this week`;
    let pill;
    let progress = 0;
    let summary;
    if (!["WAITING", "CLOSE", "BUYING", "BLOCKED"].includes(data.status)) {
      pill = "UNAVAILABLE";
      summary = "No recent Trend Pullback analysis, so the distance to a buy is unknown.";
    } else if (data.status === "BUYING") {
      pill = "BUYING";
      progress = 100;
      const buying = candidates.find(({ decision }) => decision === "BUY") || best;
      summary = `Buying now: ${buying?.symbol || "a coin"} dipped (RSI ${formatWatchNumber(buying?.rsi, 0)}) after rising ${formatWatchNumber(buying?.risePct)}% this week.${held}`;
    } else if (data.status === "BLOCKED") {
      pill = "BLOCKED";
      const regimeValues = regime && Number.isFinite(regime.btcAverage)
        ? ` (${formatWatchPrice(regime.btcClose)} vs. average ${formatWatchPrice(regime.btcAverage)})`
        : "";
      summary = `Not buying: Bitcoin is below its 6-day average${regimeValues}, so the market trend is down. ${risingText}.${held}`;
    } else if (best) {
      progress = Math.min(95, best.progressPct);
      pill = progress >= 70 ? "CLOSE" : "CLOSER";
      const waitForFall = best.rsi <= maxRsi && best.rsiFalling === false
        ? " Its RSI must still tick down for a buy."
        : "";
      summary = `Closest: ${best.symbol} rose ${formatWatchNumber(best.risePct)}% this week and its hourly RSI is ${formatWatchNumber(best.rsi, 0)}. It buys at RSI ${maxRsi} or lower.${waitForFall}${held}`;
    } else {
      pill = rising ? "WAITING" : "FAR";
      summary = rising
        ? `Bitcoin trend is up. ${risingText}, but none has dipped yet (it buys at hourly RSI ${maxRsi} or lower).${held}`
        : `Bitcoin trend is up. ${risingText}, so there is nothing to buy on a dip yet.${held}`;
    }
    setBuyWatchRow(documentRef, "pullback", { progress, summary, pill });
    const regimeKnown = regime && regime.available !== false;
    const trail = Number.isFinite(data.trailingStopPct) ? data.trailingStopPct : 4;
    // The floor is part of the text only while it is switched on (a from-gain of 999 means off).
    const profitProtectionText = (rules) => {
      if (!Number.isFinite(rules.tightTrailFromGainPct)) {
        return "";
      }
      const tiers = `tightening to ${formatWatchNumber(rules.tightTrailPct)}% above +${formatWatchNumber(rules.tightTrailFromGainPct)}% and ${formatWatchNumber(rules.tighterTrailPct)}% above +${formatWatchNumber(rules.tighterTrailFromGainPct)}%`;
      const floorOn = Number.isFinite(rules.floorProfitFromGainPct) && rules.floorProfitFromGainPct < 100;
      return floorOn
        ? ` (${tiers}), a profit floor (entry +${formatWatchNumber(rules.floorBreakEvenPct)}% after a +${formatWatchNumber(rules.floorBreakEvenFromGainPct)}% peak, entry +${formatWatchNumber(rules.floorProfitPct)}% after +${formatWatchNumber(rules.floorProfitFromGainPct)}%)`
        : ` (${tiers})`;
    };
    const hardStop = Number.isFinite(data.hardStopPct) ? data.hardStopPct : 6;
    const maxHold = Number.isFinite(data.maxHoldHours) ? data.maxHoldHours : 144;
    const heldCount = Number.isSafeInteger(data.heldCount) ? data.heldCount : 0;
    const known = pill !== "UNAVAILABLE";
    renderBuyWatchSteps(documentRef, "pullback", [
        [regimeKnown ? regime.on : null, regimeKnown
          ? `Bitcoin trend up: ${formatWatchPrice(regime.btcClose)} against a 6-day average of ${formatWatchPrice(regime.btcAverage)}${regime.on ? "." : " (below, so no buys)."}`
          : "Bitcoin trend up: unknown."],
        [rising === null ? null : rising > 0, `${risingText}, above their 20-day average and liquid enough.`],
        [best ? best.rsi <= maxRsi : false, best
          ? `Short dip: best candidate ${best.symbol} has hourly RSI ${formatWatchNumber(best.rsi, 0)}; a buy needs ${maxRsi} or lower and falling.`
          : `Short dip: no rising coin has an hourly RSI near ${maxRsi} yet.`],
      [known ? true : null, known
        ? `Room to buy: no position limit for Trend Pullback (${heldCount} open); the usable capital decides.`
        : `Room to buy for Trend Pullback: unknown.`]
    ]);
    setBuyWatchText(documentRef, "data-buy-watch-rules", "pullback",
      `${liquidityText(data)} Exits: a ${formatWatchNumber(trail)}% trailing stop on hourly closes${profitProtectionText(data)}, a time stop after ${maxHold} hours, or the ${formatWatchNumber(hardStop)}% hard stop.`);
    renderBuyWatchCandidates(documentRef, "pullback", candidates, (item) =>
      `up ${formatWatchNumber(item.risePct)}% · RSI ${formatWatchNumber(item.rsi, 0)} → ${maxRsi}`);
    setBuyWatchText(documentRef, "data-buy-watch-empty", "pullback", !known
      ? "No recent analysis."
      : candidates.length > 0 ? "" : `No rising coin has an hourly RSI of ${data.watchRsi ?? 45} or lower yet.`);
    setWatchUpdated(documentRef, "pullback", data.evaluatedAt);
  }

  // "How close is a buy?" for Squeeze Breakout: Bitcoin's 7-day range, whether it just broke
  // above its 5-day high, and the most-traded coins that would be bought in that hour.
  function renderSqueezeBreakoutWatch(documentRef, watch) {
    const data = watch && typeof watch === "object" ? watch : { status: "UNAVAILABLE" };
    const btc = data.btc && typeof data.btc === "object" ? data.btc : null;
    const maxRange = Number.isFinite(data.maxRangePct) ? data.maxRangePct : 6;
    const rangeDays = Number.isSafeInteger(data.rangeDays) ? data.rangeDays : 7;
    const lookback = Number.isSafeInteger(data.breakoutLookbackDays) ? data.breakoutLookbackDays : 5;
    const topMarkets = Number.isSafeInteger(data.topMarkets) ? data.topMarkets : 5;
    const hardStop = Number.isFinite(data.hardStopPct) ? data.hardStopPct : 6;
    const maxHold = Number.isFinite(data.maxHoldHours) ? data.maxHoldHours : 240;
    const heldCount = Number.isSafeInteger(data.heldCount) ? data.heldCount : 0;
    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    const btcKnown = Boolean(btc && btc.available);
    const held = (heldCount > 0
      ? ` Holding ${heldCount} Squeeze Breakout ${heldCount === 1 ? "position" : "positions"}.`
      : "") + blockedBuysText(data);
    let pill;
    let progress = 0;
    let summary;
    if (!["WAITING", "CLOSE", "BUYING"].includes(data.status)) {
      pill = "UNAVAILABLE";
      summary = "No recent Squeeze Breakout analysis, so the distance to a buy is unknown.";
    } else if (data.status === "BUYING") {
      pill = "BUYING";
      progress = 100;
      summary = `Buying now: Bitcoin broke out of a ${rangeDays}-day range of ${formatWatchNumber(btc?.rangePct)}%.${held}`;
    } else if (!btcKnown) {
      pill = "UNAVAILABLE";
      summary = "Bitcoin's daily candles are unavailable, so Squeeze Breakout does not buy.";
    } else if (btc.squeezeActive) {
      pill = "CLOSE";
      progress = 60;
      summary = `Bitcoin is squeezed: its ${rangeDays}-day range is ${formatWatchNumber(btc.rangePct)}% (limit ${formatWatchNumber(maxRange)}%). A daily close above ${formatWatchPrice(btc.priorHigh)} triggers a buy.${held}`;
    } else {
      pill = btc.rangePct !== null && btc.rangePct <= maxRange * 1.5 ? "WAITING" : "FAR";
      progress = btc.rangePct > 0 ? Math.min(45, Math.round((45 * maxRange) / btc.rangePct)) : 0;
      summary = `Bitcoin is not squeezed: its ${rangeDays}-day range is ${formatWatchNumber(btc.rangePct)}%, a breakout needs it within ${formatWatchNumber(maxRange)}%.${held}`;
    }
    setBuyWatchRow(documentRef, "squeeze", { progress, summary, pill });
    const known = pill !== "UNAVAILABLE";
    renderBuyWatchSteps(documentRef, "squeeze", [
      [btcKnown ? btc.rangePct <= maxRange : null, btcKnown
        ? `Tight range: Bitcoin's ${rangeDays}-day range is ${formatWatchNumber(btc.rangePct)}% (needs ${formatWatchNumber(maxRange)}% or less).`
        : "Tight range: unknown."],
      [btcKnown ? btc.eventToday === true : null, btcKnown
        ? `Breakout: Bitcoin ${btc.eventToday ? "closed" : "has not closed"} above its ${lookback}-day high of ${formatWatchPrice(btc.priorHigh)}.`
        : "Breakout: unknown."],
      [btcKnown ? btc.windowOpen === true : null, btcKnown
        ? `Buying window: only the first hour after the daily close${btc.windowOpen ? " (open now)." : "."}`
        : "Buying window: unknown."],
      [known ? true : null, known
        ? `Room to buy: no position limit for Squeeze Breakout (${heldCount} open); the usable capital decides.`
        : `Room to buy for Squeeze Breakout: unknown.`]
    ]);
    setBuyWatchText(documentRef, "data-buy-watch-rules", "squeeze",
      `It buys the ${topMarkets} most-traded coins with a tight spread, using small positions from its own reserve. Exits: a time stop after ${Math.round(maxHold / 24)} days or the ${formatWatchNumber(hardStop)}% hard stop. A breakout is followed by a 7-day pause.${btc && btc.daysSinceEvent !== null ? ` Last breakout: ${btc.daysSinceEvent} days ago.` : ""}`);
    renderBuyWatchCandidates(documentRef, "squeeze", candidates, (item) =>
      `#${item.rank} · turnover €${formatWatchNumber((item.turnover24hEur || 0) / 1000000, 1)}M`);
    setBuyWatchText(documentRef, "data-buy-watch-empty", "squeeze", !known
      ? "No recent analysis."
      : candidates.length > 0 ? "" : "No ranked coins in the latest analysis.");
    setWatchUpdated(documentRef, "squeeze", data.evaluatedAt);
  }

  function describeAge(iso, nowMs = Date.now()) {
    const time = Date.parse(iso);
    if (!Number.isFinite(time)) {
      return "never";
    }
    const minutes = Math.max(0, Math.round((nowMs - time) / 60000));
    return minutes < 1 ? "just now" : minutes < 90 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
  }

  function formatTokens(value) {
    const number = Number(value) || 0;
    return number >= 1000 ? `${(number / 1000).toFixed(1)}k` : String(number);
  }

  // The AI Trader: a language model that proposes and manages paper trades. Shows clearly
  // whether the AI is on, working right now, and what it did (calls, tokens, proposals).
  function renderAiTraderWatch(documentRef, status, openPositions) {
    const data = status && typeof status === "object" ? status : { enabled: false, reason: "NO_DATA" };
    const held = (Array.isArray(openPositions?.items) ? openPositions.items : [])
      .filter((item) => String(item.opened_by_strategy_version || item.strategy_version || "").endsWith("-ai-trader"))
      .length;
    const heldText = held > 0 ? ` Holding ${held} AI ${held === 1 ? "position" : "positions"}.` : "";
    const today = data.today && typeof data.today === "object" ? data.today : {};
    const calls = Number(today.calls) || 0;
    const maxCalls = Number(data.maxCallsPerDay) || 0;
    const run = data.lastRun && typeof data.lastRun === "object" ? data.lastRun : null;
    let pill = "UNAVAILABLE";
    let summary;
    if (data.unavailable) {
      summary = "The AI Trader status is temporarily unavailable.";
    } else if (data.enabled !== true) {
      pill = "OFF";
      summary = `The AI Trader is not switched on in the Raspberry Pi configuration (${data.reason || "not configured"}). No model calls, no tokens.${heldText}`;
    } else if (data.thinking === true) {
      pill = "THINKING";
      summary = `The AI is analysing the market right now (${data.model || "model"}).${heldText}`;
    } else {
      pill = held > 0 ? "HOLDING" : "WAITING";
      summary = `AI on and waiting for its next review (${data.model || "model"}). Last review ${run ? describeAge(run.startedAt) : "pending"}; ${calls} ${calls === 1 ? "call" : "calls"} and ${formatTokens((Number(today.inputTokens) || 0) + (Number(today.outputTokens) || 0))} tokens today.${heldText}`;
    }
    // Like the other strategies, the bar shows how close the AI is to a buy: the closest market it
    // follows (or 100 when it just accepted a BUY), not how many requests are used.
    const latestActions = ((Array.isArray(data.recentRuns) ? data.recentRuns : []).find((item) => item.status === "COMPLETED")?.actions) || [];
    const closeness = held === 0 && latestActions.some((action) => action.type === "BUY" && action.status === "ACCEPTED")
      ? 100
      : Math.max(0, ...latestActions.filter((action) => action.type === "WATCH").map((action) => Number(action.progressPct) || 0));
    if (data.enabled === true && !data.unavailable && closeness > 0) {
      summary += ` Closest to a buy: ${closeness}%.`;
    }
    setBuyWatchRow(documentRef, "ai", { progress: closeness, summary, pill });
    const known = data.enabled === true && !data.unavailable;
    renderBuyWatchSteps(documentRef, "ai", [
      [data.enabled === true, `Configured on the Raspberry Pi (${data.provider || "off"}${data.model ? ", " + data.model : ""})`],
      [known ? run !== null && run.status === "COMPLETED" : null,
        run ? `Last model call ${describeAge(run.startedAt)}: ${run.status}${run.errorCode ? " (" + run.errorCode + ")" : ""}` : "No model call yet"],
      [known ? maxCalls > calls : null, `Calls today: ${calls} of ${maxCalls || "?"}; tokens today: ${formatTokens((Number(today.inputTokens) || 0) + (Number(today.outputTokens) || 0))}`],
      [known ? held < 10 : null, `A free AI position: ${held} of 10 in use`]
    ]);
    setBuyWatchText(documentRef, "data-buy-watch-rules", "ai",
      `${run && run.marketView ? "Model's market view: " + run.marketView + " " : ""}Every proposal is checked against live prices and the Risk Manager. Targets, stops and holding times are set by the model per trade and are checked every analysis cycle (about 5 minutes); an 8% hard stop runs behind them.`);
    const proposals = [];
    const runs = Array.isArray(data.recentRuns) ? data.recentRuns : [];
    for (const item of runs) {
      for (const action of Array.isArray(item.actions) ? item.actions : []) {
        if (action.type !== "WATCH" && action.type !== "ANALYSIS") {
          proposals.push({ symbol: action.symbol || "—", type: action.type, ok: action.status === "ACCEPTED", detail: action.detail, at: item.startedAt });
        }
      }
    }
    // What the AI is following right now (latest completed run): how close each market is to a BUY.
    const latest = runs.find((item) => item.status === "COMPLETED");
    const watching = (latest && Array.isArray(latest.actions) ? latest.actions : [])
      .filter((action) => action.type === "WATCH")
      .map((action) => ({
        symbol: action.symbol || "—",
        progressPct: Number(action.progressPct) || 0,
        text: `${Number(action.progressPct) || 0}% to a buy · waiting for: ${action.detail || "a clearer setup"}`
      }));
    renderBuyWatchCandidates(documentRef, "ai", [
      ...watching,
      ...proposals.slice(0, 6).map((item) => ({
        symbol: item.symbol,
        progressPct: item.ok ? 100 : 0,
        text: `${item.type} ${item.ok ? "accepted" : "rejected" + (item.detail ? " (" + item.detail + ")" : "")} · ${describeAge(item.at)}`
      }))
    ], (item) => item.text);
    setBuyWatchText(documentRef, "data-buy-watch-empty", "ai", known && watching.length === 0 && proposals.length === 0
      ? "The AI is following no market closely yet; waiting is a valid answer." : "");
    setWatchUpdated(documentRef, "ai", run ? run.startedAt : null);
  }

  function setAiMeter(documentRef, key, used, limit) {
    const meter = documentRef.querySelector(`[data-ai-meter="${key}"]`);
    if (!meter) {
      return;
    }
    const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    meter.setAttribute?.("aria-valuenow", String(percent));
    meter.dataset.level = percent >= 90 ? "high" : percent >= 70 ? "warn" : "ok";
    const fill = meter.querySelector?.("span");
    if (fill) {
      fill.style.width = `${percent}%`;
    }
  }

  function describeFuture(iso, nowMs = Date.now()) {
    const time = Date.parse(iso);
    if (!Number.isFinite(time)) {
      return "—";
    }
    const minutes = Math.round((time - nowMs) / 60000);
    return minutes <= 1 ? "any minute" : minutes < 90 ? `in ~${minutes} min` : `in ~${Math.round(minutes / 60)} h`;
  }

  // Clear overview of what the AI costs: requests and tokens against their limits, cost, timing,
  // a 7-day history, and a pointer to the Settings page where the limits can be changed.
  // Small badges at the top: how weak or strong the market is (share of liquid markets down over 24 h,
  // as of the last AI review) and whether the AI Trader's experiment push is paused. Display only.
  // Shows a clear banner while trading is paused or stopped (Emergency State other than NORMAL).
  function renderEmergencyBanner(documentRef, state) {
    const banner = documentRef.querySelector("[data-emergency-banner]");
    if (!banner) {
      return;
    }
    const stopped = state === "EMERGENCY_STOP";
    const paused = state === "PAUSED";
    banner.hidden = !(stopped || paused);
    banner.dataset.state = stopped ? "stopped" : "paused";
    const title = banner.querySelector("[data-emergency-banner-title]");
    if (title) {
      title.textContent = stopped ? "TRADING STOPPED" : "TRADING PAUSED";
    }
  }

  // Emergency buttons: while trading runs the panel shows Stop and Sell all; while it is stopped or paused
  // only the Resume button (in the banner) is shown. Sell all is tinted like the Sell now buttons: green
  // when everything together is in profit after exit costs, red when not.
  function renderEmergencyControls(documentRef, state) {
    const halted = state === "EMERGENCY_STOP" || state === "PAUSED";
    const stop = documentRef.querySelector('[data-emergency-action="stop"]');
    const sellAll = documentRef.querySelector('[data-emergency-action="sell-all"]');
    const note = documentRef.querySelector("[data-emergency-stopped-note]");
    if (stop) {
      stop.hidden = halted;
    }
    if (note) {
      note.hidden = !halted;
    }
    if (!sellAll) {
      return;
    }
    sellAll.hidden = halted;
    const values = [...documentRef.querySelectorAll("[data-sell-now]")]
      .map((button) => (button.dataset.netIfSold === "" || button.dataset.netIfSold === undefined ? NaN : Number(button.dataset.netIfSold)));
    if (values.length === 0 || values.some((value) => !Number.isFinite(value))) {
      sellAll.dataset.tone = "neutral";
      sellAll.textContent = "Sell all open positions";
      return;
    }
    const total = values.reduce((sum, value) => sum + value, 0);
    sellAll.dataset.tone = total >= 0 ? "positive" : "negative";
    sellAll.textContent = `Sell all · ${total >= 0 ? "+" : "−"}${formatCurrency(Math.abs(total))}`;
  }

  // While the AI calls the market RISK-OFF, Squeeze Breakout (and Trend Pullback in broad weakness) open nothing (the Pi enforces it). The
  // buy-watch rows (and with them the Agent Brain lobes, which read these pills) say so instead of promising a buy.
  function applyMarketPhasePause(documentRef, status) {
    const info = status && typeof status === "object" && status.marketPhase && typeof status.marketPhase === "object" ? status.marketPhase : null;
    if (!info || info.fresh !== true || !Array.isArray(info.restrictedStrategies)) {
      return;
    }
    for (const [key, version, name] of [["pullback", "3.5.1-trend-pullback", "Trend Pullback"], ["squeeze", "3.6.0-squeeze-breakout", "Squeeze Breakout"]]) {
      if (!info.restrictedStrategies.includes(version)) {
        continue;
      }
      const previous = documentRef.querySelector(`[data-buy-watch-summary="${key}"]`)?.textContent || "";
      setBuyWatchRow(documentRef, key, {
        progress: 0,
        summary: `Paused: the AI calls the market ${String(info.phase).replace("_", "-")} (broad weakness), so ${name} opens nothing new until that improves. ${previous}`.trim(),
        pill: "PAUSED"
      });
    }
  }

  // The market phase the AI states at every review (OK, LATE, RISK_OFF) and what it does per strategy.
  // Display only: the Pi applies the rules; the text is written with textContent only.
  // "Does news help the AI Trader?": two plain comparisons of realized results, computed on the Pi (see ai-trader-news-experiment.mjs).
function renderNewsExperiment(documentRef, box, news) {
  const exp = news && typeof news.experiment === "object" ? news.experiment : null;
  box.hidden = !exp;
  if (!exp) {
    box.replaceChildren();
    return;
  }
  const el = (tag, className, text) => {
    const node = documentRef.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };
  const pct = (value) => (Number.isFinite(value) ? `${value > 0 ? "+" : ""}${String(value).replace(".", ",")}%` : "n.v.t.");
  const side = (label, group) => {
    const cell = el("div", "market-news-side");
    cell.append(el("span", "market-news-side-label", label));
    cell.append(el("strong", "market-news-side-value", group.closed ? pct(group.avgPct) : "—"));
    cell.append(el("span", "market-news-side-note", `${group.closed} afgerond${group.open ? ` · ${group.open} open` : ""}${group.closed ? ` · ${group.wins} winst` : ""}`));
    return cell;
  };
  const sentence = (cmp) => {
    if (!cmp || cmp.verdict === "TOO_FEW") {
      return `Nog te weinig afgeronde trades (minimaal ${exp.minPerGroup} per kant) om iets te zeggen.`;
    }
    const diff = Math.abs(cmp.differencePct);
    return cmp.verdict === "BETTER" ? `Met nieuws ging het beter: ${String(diff).replace(".", ",")} procentpunt per trade, en dat is groter dan toeval.`
      : cmp.verdict === "WORSE" ? `Met nieuws ging het slechter: ${String(diff).replace(".", ",")} procentpunt per trade, en dat is groter dan toeval.`
        : "Geen verschil dat groter is dan toeval.";
  };
  const block = (title, explain, left, right, cmp) => {
    const wrap = el("div", "market-news-compare");
    wrap.append(el("p", "market-news-compare-title", title), el("p", "market-news-compare-explain", explain));
    const sides = el("div", "market-news-sides");
    sides.append(side(left[0], left[1]), side(right[0], right[1]));
    const verdict = el("p", "market-news-verdict", sentence(cmp));
    verdict.dataset.state = cmp && (cmp.verdict === "BETTER" ? "active" : cmp.verdict === "WORSE" ? "error" : "idle") || "idle";
    wrap.append(sides, verdict);
    return wrap;
  };
  const modeText = news.show === "always" ? "Elke AI-review krijgt het nieuws te zien."
    : news.show === "never" ? "De AI krijgt het nieuws niet te zien; het wordt alleen bewaard."
      : "Een willekeurige helft van de AI-reviews krijgt het nieuws te zien, de andere helft niet. Zo kunnen we eerlijk vergelijken.";
  const recent = Array.isArray(exp.recent) ? exp.recent : [];
  const recentList = el("ul", "market-news-trades");
  for (const trade of recent) {
    const li = el("li");
    li.append(el("strong", "market-news-coin", String(trade.symbol).replace("-EUR", "")),
      el("span", "market-news-trade-result", trade.open ? "nog open" : pct(trade.pct)),
      el("span", "market-news-trade-why", trade.thesis || ""));
    recentList.append(li);
  }
  box.replaceChildren(
    el("p", "market-news-heading-strong", "Helpt nieuws de AI Trader?"),
    el("p", "market-news-compare-explain", modeText),
    block("Reviews met nieuws tegenover reviews zonder", "Alle AI-trades, gesplitst naar of de review het nieuws zag. Dit is de eerlijkste vergelijking.",
      ["Met nieuws", exp.shown], ["Zonder nieuws", exp.hidden], exp.shownVersusHidden),
    block("Trades waarvoor de AI zelf nieuws als reden noemde", "Gemiddeld resultaat per trade, na kosten, tegenover alle andere AI-trades.",
      ["Nieuws als reden", exp.used], ["Andere trades", exp.notUsed], exp.usedVersusNot),
    ...(recent.length ? [el("p", "market-news-compare-title", "Trades waarbij nieuws meespeelde"), recentList] : [el("p", "market-news-compare-explain", "Nog geen trade waarbij de AI nieuws als reden noemde.")])
  );
}

function renderMarketPhase(documentRef, status, watches = {}) {
    const data = status && typeof status === "object" ? status : {};
    const info = data.marketPhase && typeof data.marketPhase === "object" ? data.marketPhase : null;
    const card = documentRef.querySelector("[data-market-phase-card]");
    const headerBadge = documentRef.querySelector('[data-market-badge="phase"]');
    const known = info && ["OK", "LATE", "RISK_OFF"].includes(info.phase);
    const fresh = known && info.fresh === true;
    const states = { OK: "active", LATE: "paused", RISK_OFF: "error" };
    const labels = { OK: "OK", LATE: "LATE", RISK_OFF: "RISK-OFF" };
    const hint = { OK: "A healthy market, or a move that still has room.", LATE: "A rally that is tiring: the AI Trader's experiment push is off.", RISK_OFF: "Broad weakness: the push is off, Squeeze Breakout opens nothing, and neither does Trend Pullback while at least 70% of markets are down over 24 h." };
    const hintNl = { OK: "Een gezonde markt, of een stijging die nog ruimte heeft.", LATE: "Een stijging die moe wordt: de AI Trader krijgt geen duwtje meer om te kopen.", RISK_OFF: "Brede zwakte: geen duwtje voor de AI Trader en Squeeze Breakout koopt niets. Trend Pullback ook niet zolang minstens 70% van de markten over 24 uur daalt." };
    const meaningNl = {
      OK: "OK: de markt is gezond of de stijging heeft nog ruimte. Alles werkt zoals normaal.",
      LATE: "LATE: de stijging is al ver en wordt moe. Een terugval is het grootste risico. De AI Trader krijgt geen duwtje meer om te kopen, de andere strategieën gaan gewoon door.",
      RISK_OFF: "RISK-OFF: bijna alles daalt en herstel is nog niet bevestigd. Cash houden is dan het veiligst: de AI Trader krijgt geen duwtje en Squeeze Breakout koopt niets. Trend Pullback koopt ook niets zolang minstens 70% van de markten over 24 uur daalt. Deep Dip en Crash Rebound kopen juist zwakte en blijven open."
    };
    const state = fresh ? states[info.phase] : known ? "idle" : "unknown";
    const label = known ? `PHASE ${labels[info.phase]}${fresh ? "" : " · OLD"}` : "PHASE —";
    const clock = (iso) => {
      const date = new Date(iso);
      return Number.isFinite(date.getTime()) ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—";
    };
    if (headerBadge) {
      headerBadge.dataset.state = state;
      headerBadge.textContent = label;
      headerBadge.title = known ? `${hint[info.phase]} Set by the AI review at ${clock(info.evaluatedAt)}${fresh ? "" : " (older than 45 minutes, so it restricts nothing)"}.` : "Known after the next AI review.";
    }
    if (!card) {
      return;
    }
    card.dataset.state = state;
    const text = (selector, value) => {
      const element = documentRef.querySelector(selector);
      if (element) {
        element.textContent = value;
      }
    };
    const badge = documentRef.querySelector("[data-market-phase-badge]");
    if (badge) {
      badge.dataset.state = state;
      badge.textContent = known ? `${labels[info.phase]}${fresh ? "" : " · OLD"}` : "PHASE —";
    }
    text("[data-market-phase-time]", known ? `AI review at ${clock(info.evaluatedAt)}` : "no review yet");
    // Dutch text from the AI when it gave one (reasonNl); the English reason is kept in the database and shown as a tooltip.
    // Built here from the phase and the stored market numbers; the AI itself keeps working in English.
    const n = info && info.numbers && typeof info.numbers === "object" ? info.numbers : {};
    const pct = (value) => (Number.isFinite(value) ? `${Math.round(value)}%` : null);
    const parts = [];
    if (pct(n.down24)) { parts.push(`${pct(n.down24)} van de liquide markten daalt over 24 uur`); }
    if (pct(n.down4h)) { parts.push(`${pct(n.down4h)} over de laatste 4 uur`); }
    if (Number.isFinite(n.median6h)) { parts.push(`de middelste munt staat ${n.median6h >= 0 ? "+" : "−"}${Math.abs(n.median6h).toFixed(1)}% over 6 uur`); }
    const reasonNl = known && parts.length ? `${{ OK: "Gezond", LATE: "Moe", RISK_OFF: "Zwak" }[info.phase]}: ${parts.join(", ")}.` : "";
    const reasonEl = documentRef.querySelector("[data-market-phase-reason]");
    if (reasonEl) {
      reasonEl.textContent = known ? (reasonNl || hintNl[info.phase]) : "Bekend na de volgende AI-review.";
      reasonEl.title = known && typeof info.reason === "string" ? info.reason : "";
    }
    text("[data-market-phase-meaning]", known ? meaningNl[info.phase] : "Bekend na de volgende AI-review.");
    // Turn-risk measurement: the AI's rating of a sharp fall within 2 hours. Shown only; the bot does nothing with it.
    const turn = data.turnRisk && typeof data.turnRisk === "object" && Number.isFinite(data.turnRisk.risk) ? data.turnRisk : null;
    const turnEl = documentRef.querySelector("[data-market-turn-risk]");
    if (turnEl) {
      turnEl.dataset.state = !turn ? "unknown" : turn.warning ? "error" : "idle";
      turnEl.textContent = turn
        ? `Omslagrisico komende 2 uur: ${turn.risk}/100${turn.warning ? " · waarschuwing" : ""} (om ${clock(turn.evaluatedAt)}). Alleen een meting: de bot doet hier niets mee.`
        : "Omslagrisico komende 2 uur: bekend na de volgende AI-review.";
      turnEl.title = turn && typeof turn.note === "string" ? turn.note : "";
    }
    const effects = documentRef.querySelector("[data-market-phase-effects]");
    if (effects) {
      const restricted = new Set(fresh && Array.isArray(info.restrictedStrategies) ? info.restrictedStrategies : []);
      // The push is also off while the weak-market gate is paused (it resumes only after 3 h below the limit),
      // the same condition as the PUSH PAUSED badge at the top, so both places always agree.
      const gatePaused = data.pushGate && typeof data.pushGate === "object" && data.pushGate.enabled !== false && data.pushGate.paused === true;
      const pushOff = (fresh && info.pushOff === true) || gatePaused;
      // "Proof first": the push waits while too many earlier AI buys are not yet 1% up.
      const pushWaiting = !pushOff && Boolean(data.pushGate && data.pushGate.held === true);
      const news = data.newsLog && typeof data.newsLog === "object" ? data.newsLog : null;
      const newsRow = !news ? null : news.waiting === true
        ? ["News log", "WAITING", "idle", "Stores crypto-news headlines with each AI review, for a measurement in a few weeks. The AI does not see them. First review after the restart is awaited."]
        : ["News log", `${Number(news.feedsOk) || 0}/${Number(news.feedsTotal) || 0} feeds · ${Number(news.matched) || 0} hits`, Number(news.feedsOk) > 0 ? "active" : "error",
          `Headlines of the last 6 hours that name a watched coin, stored with each AI review (measurement only, the AI does not see them).${Array.isArray(news.headlines) && news.headlines.length ? " Latest: " + news.headlines.map((h) => `${String(h.symbol).replace("-EUR", "")} (${h.source}, ${h.ageMin} min): ${h.title}`).join(" | ") : " No matching headline in the last review."}`];
      const rows = [
        ["AI Trader push", pushOff ? "OFF" : pushWaiting ? "WAITING" : "ON", pushOff || pushWaiting ? "paused" : "active", pushWaiting ? "Earlier AI buys are not yet 1% up: the push waits. The AI may still buy on its own strong reason." : pushOff ? (gatePaused && !(fresh && info.pushOff === true) ? "Paused by the weak-market gate: it resumes after 3 hours below the limit. The AI may still buy on its own strong reason." : "The AI may still buy on its own strong reason.") : "Nudges the AI to pick after reviews without a buy."],
        // Trend Pullback has its own block besides the phase: Bitcoin below its 6-day average (the same BLOCKED pill
        // as in the buy-watch row and the brain). The phase pause wins; otherwise the card shows that block too.
        restricted.has("3.5.1-trend-pullback")
          ? ["Trend Pullback", "PAUSED", "error", "Opens nothing in RISK-OFF while at least 70% of markets are down over 24 h."]
          : watches && watches.trendPullback && watches.trendPullback.status === "BLOCKED"
            ? ["Trend Pullback", "BLOCKED", "idle", "Not because of the market phase: Bitcoin is below its 6-day average, so Trend Pullback buys nothing until it is back above."]
            : ["Trend Pullback", "OPEN", "active", "Opens nothing in RISK-OFF while at least 70% of markets are down over 24 h."],
        ["Squeeze Breakout", restricted.has("3.6.0-squeeze-breakout") ? "PAUSED" : "OPEN", restricted.has("3.6.0-squeeze-breakout") ? "error" : "active", "Opens nothing in RISK-OFF."],
        ["Deep Dip", "OPEN", "active", "Buys weakness on purpose: never restricted."],
        ["Crash Rebound", "OPEN", "active", "Buys weakness on purpose: never restricted."],
        ...(newsRow ? [newsRow] : [])
      ];
      const newsList = documentRef.querySelector("[data-market-news-list]");
      const newsTitle = documentRef.querySelector("[data-market-news-title]");
      if (newsList) {
        const heads = news && Array.isArray(news.headlines) ? news.headlines : [];
        newsList.hidden = heads.length === 0;
        if (newsTitle) {
          newsTitle.hidden = heads.length === 0;
        }
        // One card per headline: a headline that names several coins shows them as chips on the same card.
        const grouped = [];
        for (const h of heads) {
          const found = grouped.find((g) => g.title === h.title && g.source === h.source);
          if (found) {
            found.coins.push(String(h.symbol).replace("-EUR", ""));
          } else {
            grouped.push({ title: String(h.title), source: String(h.source), ageMin: Number(h.ageMin) || 0, coins: [String(h.symbol).replace("-EUR", "")] });
          }
        }
        const ageText = (min) => (min < 1 ? "zojuist" : min < 60 ? `${min} min geleden` : `${Math.floor(min / 60)} u ${min % 60 ? `${min % 60} min ` : ""}geleden`);
        const sourceName = { coindesk: "CoinDesk", cointelegraph: "Cointelegraph", decrypt: "Decrypt" };
        newsList.replaceChildren(...grouped.map((g) => {
          const li = documentRef.createElement("li");
          const top = documentRef.createElement("div");
          top.className = "market-news-top";
          for (const coin of g.coins) {
            const chip = documentRef.createElement("strong");
            chip.className = "market-news-coin";
            chip.textContent = coin;
            top.append(chip);
          }
          const meta = documentRef.createElement("span");
          meta.className = "market-news-meta";
          meta.textContent = `${sourceName[g.source] ?? g.source} · ${ageText(g.ageMin)}`;
          top.append(meta);
          const text = documentRef.createElement("p");
          text.className = "market-news-title";
          text.textContent = g.title;
          li.append(top, text);
          return li;
        }));
      }
      const experimentBox = documentRef.querySelector("[data-market-news-experiment]");
      if (experimentBox) {
        renderNewsExperiment(documentRef, experimentBox, news);
      }
      effects.replaceChildren(...rows.map(([name, value, tone, title]) => {
        const item = documentRef.createElement("li");
        item.title = title;
        const label_ = documentRef.createElement("span");
        label_.className = "market-phase-effect-name";
        label_.textContent = name;
        const chip = documentRef.createElement("span");
        chip.className = "status-pill";
        chip.dataset.state = tone;
        chip.textContent = value;
        item.append(label_, chip);
        return item;
      }));
    }
  }

  function renderMarketBadges(documentRef, status, switches) {
    const situation = documentRef.querySelector('[data-market-badge="situation"]');
    const push = documentRef.querySelector('[data-market-badge="push"]');
    if (!situation || !push) {
      return;
    }
    const set = (element, state, text, title) => {
      element.dataset.state = state;
      element.textContent = text;
      if (title) {
        element.title = title;
      }
    };
    const data = status && typeof status === "object" ? status : {};
    const gate = data.pushGate && typeof data.pushGate === "object" ? data.pushGate : null;
    const switchedOff = (Array.isArray(switches) ? switches : []).some((item) => item && item.key === "ai-trader" && item.enabled === false);
    if (!gate || data.unavailable) {
      set(situation, "unknown", "—", "Known after the next AI review.");
    } else {
      const down = Number.isFinite(gate.downPercent) ? `${Math.round(gate.downPercent)}% down` : "breadth unknown";
      const when = typeof gate.evaluatedAt === "string" ? new Date(gate.evaluatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—";
      // A neutral fact, not a verdict: the colours of the phase and buy pills say whether buying is favourable now.
      set(situation, "idle", Number.isFinite(gate.downPercent) ? `24H: ${Math.round(gate.downPercent)}% DOWN` : "24H: —",
        `Fact only: ${down} of ${gate.markets ?? "?"} liquid markets over the last 24 hours, as of the AI review at ${when}. This is the slow, big picture and is not a verdict. The phase and buy pills next to it say whether buying is favourable right now.`
          + (data.capitalShare && Number.isFinite(data.capitalShare.share)
            ? ` In this market the AI may hold up to ${Math.round(data.capitalShare.share * 100)}% of the capital; the rest stays free for the other strategies.` : ""));
    }
    if (data.unavailable || data.enabled === false || switchedOff) {
      set(push, "stopped", "AI OFF", "The AI Trader is switched off, so there is no push.");
    } else if (data.weakBlock && data.weakBlock.blocked === true) {
      set(push, "error", "BUYS BLOCKED", `The market is falling right now, even if the 24 h picture still looks fine: ${data.weakBlock.reason || "the AI Trader opens no new positions"}. Open positions stay managed; new buys open again as soon as the fall eases.`);
    } else if (data.marketPhase && data.marketPhase.pushOff === true) {
      // While the weak-market clock is also running, show when it can end: the push then only waits for phase OK.
      const offMs = gate && gate.paused === true && typeof gate.resumeAt === "string" ? new Date(gate.resumeAt).getTime() : NaN;
      const offTime = Number.isFinite(offMs) ? new Date(offMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
      set(push, "paused", offTime ? `PUSH OFF · klok ~${offTime}` : "PUSH OFF",
        `Market phase ${String(data.marketPhase.phase).replace("_", "-")}: the experiment push is off. The AI may still buy on its own strong reason.`
          + (offTime ? ` The weak-market clock can end from about ${offTime}; the push also needs market phase OK.` : ""));
    } else if (!gate) {
      set(push, "unknown", "PUSH —", "Known after the next AI review.");
    } else if (gate.enabled === false) {
      set(push, "stopped", "GATE OFF", "The weak-market gate is switched off (AI_TRADER_PUSH_PAUSE_DOWN_PERCENT=0).");
    } else if (!gate.paused && gate.held === true) {
      set(push, "paused", "PUSH WAITING", `${gate.heldReason || "Earlier AI buys are not yet in profit"}: the push waits until they are. The AI may still buy on its own.`);
    } else if (gate.paused) {
      // Subtle hint: the earliest time the pause can end (3 h after the first review below the limit).
      const resumeMs = typeof gate.resumeAt === "string" ? new Date(gate.resumeAt).getTime() : NaN;
      const resumeTime = Number.isFinite(resumeMs) ? new Date(resumeMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
      set(push, "paused", resumeTime ? `PUSH PAUSED · ~${resumeTime}` : "PUSH PAUSED",
        `Weak market: ${gate.reason || "the experiment push is paused"}. ${resumeTime
          ? `The 3 h clock is running; the push can return at the first AI review from about ${resumeTime}, if the market stays below the limit and the market phase is OK.`
          : "The 3 h resume clock has not started yet: it starts at the first AI review below the limit."} The AI may still buy on its own.`);
    } else {
      set(push, "active", "PUSH ON", `The market is not weak (limit ${gate.limit}% down): the AI is nudged to pick after reviews without a buy.`);
    }
  }

  function renderAiTraderPanel(documentRef, status, switches) {
    const data = status && typeof status === "object" ? status : {};
    const set = (selector, text) => {
      const element = documentRef.querySelector(selector);
      if (element) {
        element.textContent = text;
      }
    };
    const switchedOff = (Array.isArray(switches) ? switches : []).some((item) => item && item.key === "ai-trader" && item.enabled === false);
    const pill = documentRef.querySelector("[data-ai-panel-status]");
    let label = "NO DATA";
    let state = "unknown";
    let summary = "The AI status is temporarily unavailable.";
    if (data.unavailable) {
      // keep defaults
    } else if (switchedOff) {
      label = "INACTIVE";
      state = "inactive";
      summary = "Switched off in Settings: the AI makes no requests and uses no tokens.";
    } else if (data.enabled !== true) {
      label = "OFF";
      state = "stopped";
      summary = `Not configured on the Raspberry Pi (${data.reason || "unknown"}). No requests, no tokens.`;
    } else if (data.thinking === true) {
      label = "THINKING";
      state = "analyzing";
      summary = `The AI is working on a request now (${data.provider}, ${data.model}).`;
    } else {
      label = "WAITING";
      state = "idle";
      summary = `${data.provider}, ${data.model}. Limits: ${data.maxCallsPerDay} requests per day, new trades every ${data.scanIntervalMinutes} min, reviews every ${data.reviewIntervalMinutes} min while a position is open.`;
    }
    if (pill) {
      pill.textContent = label;
      pill.dataset.state = state;
    }
    set("[data-ai-panel-summary]", summary);
    const today = data.today && typeof data.today === "object" ? data.today : {};
    const calls = Number(today.calls) || 0;
    const tokens = (Number(today.inputTokens) || 0) + (Number(today.outputTokens) || 0);
    const maxCalls = Number(data.maxCallsPerDay) || 0;
    const maxTokens = Number(data.maxTokensPerDay) || 0;
    const known = !data.unavailable;
    set('[data-ai-kpi="calls"]', known ? `${calls} / ${maxCalls || "?"}` : "—");
    set('[data-ai-kpi="tokens"]', known ? `${formatTokens(tokens)} / ${maxTokens ? formatTokens(maxTokens) : "?"}` : "—");
    setAiMeter(documentRef, "calls", calls, maxCalls);
    setAiMeter(documentRef, "tokens", tokens, maxTokens);
    // The real subscription usage, as the Claude CLI reports it at each request (all use of the plan).
    const plan = data.planUsage && typeof data.planUsage === "object" ? data.planUsage : null;
    for (const [key, field] of [["plan5", "fiveHour"], ["plan7", "sevenDay"]]) {
      const window = plan && plan[field] && typeof plan[field] === "object" ? plan[field] : null;
      const percent = window ? Math.max(0, Math.min(100, Number(window.percent) || 0)) : 0;
      set(`[data-ai-kpi="${key}"]`, window ? `${percent}%` : "—");
      set(`[data-ai-kpi-note="${key}"]`, window
        ? (window.stale ? "window has reset; measured again at the next request"
          : `all plan use, incl. chat · resets ${describeFuture(window.resetsAt)}`)
        : data.provider === "claude-cli" ? "measured at the next request" : "only with the claude-cli provider");
      setAiMeter(documentRef, key, percent, 100);
    }
    if (plan && Number(data.planStopPercent) > 0) {
      const near = ["fiveHour", "sevenDay"].some((field) => plan[field] && !plan[field].stale && plan[field].percent >= data.planStopPercent);
      if (near) {
        set("[data-ai-panel-summary]", `Paused: your subscription is at least ${data.planStopPercent}% used, so the AI asks nothing until the window resets.`);
      }
    }
    const run = data.lastRun && typeof data.lastRun === "object" ? data.lastRun : null;
    set('[data-ai-kpi="last"]', run ? describeAge(run.startedAt) : "—");
    set('[data-ai-kpi-note="last"]', run ? `${run.status}${run.errorCode ? " · " + run.errorCode : ""}${run.latencyMs ? " · " + Math.round(run.latencyMs / 1000) + " s" : ""}` : "no request yet");
    set('[data-ai-kpi="next"]', switchedOff || data.enabled !== true ? "—" : describeFuture(data.nextDueAt));
    const skipText = {
      TOO_SOON: "at least 15 min between requests", NOT_DUE: "not due yet", DAILY_CALL_LIMIT: "daily request limit reached",
      DAILY_TOKEN_LIMIT: "daily token limit reached", DAILY_COST_LIMIT: "daily cost limit reached", PLAN_LIMIT_NEAR: "plan window nearly full",
      FAILURE_BACKOFF: "waiting after a failed request", NOTHING_TO_DO: "no free AI slot and no open position"
    };
    const skip = data.lastSkipReason ? (skipText[data.lastSkipReason] || String(data.lastSkipReason).toLowerCase().replaceAll("_", " ")) : "";
    set('[data-ai-kpi-note="next"]', skip ? `last check: ${skip}` : "");
    // The AI's market view and analysis stay in the database but are not shown: they read as raw model text.
    const list = documentRef.querySelector("[data-ai-daily]");
    if (list) {
      list.replaceChildren();
      for (const day of Array.isArray(data.daily) ? data.daily : []) {
        const item = documentRef.createElement("li");
        item.textContent = `${day.day} · ${day.calls} requests · ${formatTokens(day.tokens)} tokens`;
        list.append(item);
      }
    }
  }

  // One row per open AI position: current P&L, the plan the engine enforces (stop, target, time limit)
  // and the AI's latest recorded HOLD/EXIT verdict. Rows that need attention come first and show the
  // AI's note open. SELLING = a real EXIT proposal the engine is executing; AI WOULD SELL = only the
  // recorded opinion, which never sells anything (see docs/AI_TRADER_FLOW.md).
  // A position's entry price already contains the entry fee, so only the selling costs remain:
  // 0.25% fee and 0.10% slippage, a net factor of 0.9965025 (the engine's exit policy).
  const AI_POSITION_EXIT_NET_FACTOR = 0.9965025;

  function formatSignedPercent(value) {
    const number = Number(value);
    return Number.isFinite(number) ? `${number > 0 ? "+" : ""}${number.toFixed(2)}%` : "—";
  }

  function describeTimeLeft(expiresAt, nowMs) {
    const time = Date.parse(expiresAt);
    if (!Number.isFinite(time)) {
      return null;
    }
    const minutes = Math.round((time - nowMs) / 60000);
    return minutes <= 0 ? "now" : minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
  }

  function renderAiTraderPositions(documentRef, status, openPositions, nowMs = Date.now()) {
    const section = documentRef.querySelector("[data-ai-positions]");
    const list = documentRef.querySelector("[data-ai-position-list]");
    if (!section || !list) {
      return;
    }
    const data = status && typeof status === "object" ? status : {};
    const held = (Array.isArray(openPositions?.items) ? openPositions.items : [])
      .filter((item) => String(item.opened_by_strategy_version || item.strategy_version || "").endsWith("-ai-trader"));
    list.replaceChildren();
    section.hidden = held.length === 0 || data.unavailable === true || data.enabled !== true;
    if (section.hidden) {
      return;
    }
    const bySymbol = (items) => new Map((Array.isArray(items) ? items : [])
      .filter((item) => item && typeof item.symbol === "string")
      .map((item) => [item.symbol, item]));
    const verdicts = bySymbol(data.positionVerdicts);
    const plans = bySymbol(data.positionPlans);
    const rows = held.map((position) => {
      const verdict = verdicts.get(position.symbol) || null;
      const plan = plans.get(position.symbol) || null;
      const metrics = formatters.getOpenPositionMetrics(position);
      const price = metrics ? metrics.currentPrice : null;
      const entry = Number(position.entry_price);
      const stopDistance = plan && price ? (plan.stopPrice / price - 1) * 100 : null;
      const targetDistance = plan && price ? (plan.targetPrice / price - 1) * 100 : null;
      const timeLeft = plan ? describeTimeLeft(plan.expiresAt, nowMs) : null;
      const minutesLeft = plan && Date.parse(plan.expiresAt) ? (Date.parse(plan.expiresAt) - nowMs) / 60000 : null;
      // A real EXIT proposal is being executed by the engine; a shadow EXIT verdict is only an opinion.
      const selling = Boolean(plan && plan.exitRequested === true);
      const wouldSell = !selling && Boolean(verdict && verdict.verdict === "EXIT");
      const exitCall = selling || wouldSell;
      const nearStop = stopDistance !== null && stopDistance > -1.5;
      const nearTime = minutesLeft !== null && minutesLeft <= 120;
      return { position, verdict, plan, metrics, price, entry, stopDistance, targetDistance, timeLeft, selling, wouldSell, exitCall,
        attention: exitCall || nearStop || nearTime };
    }).sort((left, right) => Number(right.selling) - Number(left.selling)
      || Number(right.exitCall) - Number(left.exitCall)
      || Number(right.attention) - Number(left.attention)
      || (right.stopDistance ?? -Infinity) - (left.stopDistance ?? -Infinity));
    for (const item of rows) {
      const { position, verdict, plan, metrics } = item;
      const row = documentRef.createElement("li");
      row.className = "ai-position";
      row.dataset.verdict = item.selling ? "selling" : item.wouldSell ? "exit" : verdict ? verdict.verdict.toLowerCase() : "none";
      row.dataset.attention = item.attention ? "true" : "false";
      const head = documentRef.createElement("div");
      head.className = "ai-position-head";
      const name = documentRef.createElement("strong");
      name.className = "market-symbol";
      name.textContent = position.symbol || "—";
      const pnl = documentRef.createElement("span");
      pnl.className = "ai-position-pnl";
      if (metrics) {
        pnl.dataset.tone = metrics.unrealizedPnl > 0 ? "positive" : metrics.unrealizedPnl < 0 ? "negative" : "neutral";
        pnl.textContent = `${formatSignedPercent(metrics.unrealizedPnlPercent)} · ${formatCurrency(metrics.unrealizedPnl)}`;
      } else {
        pnl.textContent = "—";
      }
      const badge = documentRef.createElement("span");
      badge.className = "ai-position-verdict";
      badge.textContent = item.selling ? "SELLING" : item.wouldSell ? "AI WOULD SELL · NOT EXECUTED" : verdict ? verdict.verdict : "NO REVIEW YET";
      head.append(name, pnl, badge);
      // Plain sentences, one per line: where the position stands and what the engine will do on its own.
      const facts = documentRef.createElement("p");
      facts.className = "ai-position-facts";
      const lines = item.price
        ? [`Current price ${formatters.formatPrice(item.price)} · bought at ${formatters.formatPrice(item.entry)}`]
        : [];
      if (plan && item.price) {
        const profitSecured = plan.stopPrice >= item.entry / AI_POSITION_EXIT_NET_FACTOR;
        const aboveEntry = plan.stopPrice >= item.entry;
        lines.push(item.stopDistance > 0
          ? `The stop (${formatters.formatPrice(plan.stopPrice)}) is at or above the current price, so it sells at the next check.`
          : `Sells by itself if the price falls to ${formatters.formatPrice(plan.stopPrice)} (${Math.abs(item.stopDistance).toFixed(1)}% lower). ${profitSecured
            ? "That is above the purchase price plus selling costs, so a profit is secured."
            : aboveEntry
              ? "That is only just above the purchase price, so after selling costs the result will be about zero."
              : "That is below the purchase price, so a loss is still possible."}`);
        lines.push(item.targetDistance > 0
          ? `Sells by itself at ${formatters.formatPrice(plan.targetPrice)} (${item.targetDistance.toFixed(1)}% higher).`
          : "The target is reached, so it sells at the next check.");
        if (item.timeLeft) {
          lines.push(item.timeLeft === "now"
            ? "The time limit is reached, so it closes at the next check."
            : `Closes at the latest in ${item.timeLeft}.`);
        }
      } else {
        lines.push("Stop, target and time limit are not available yet.");
      }
      facts.textContent = lines.join("\n");
      const note = documentRef.createElement("details");
      note.className = "ai-position-note";
      note.open = item.attention;
      const summary = documentRef.createElement("summary");
      summary.textContent = verdict ? `What the AI thinks · ${describeAge(verdict.reviewedAt, nowMs)}` : "What the AI thinks";
      const reason = documentRef.createElement("p");
      reason.className = "ai-position-reason";
      const stance = item.selling
        ? "The AI asked to sell this position and the engine is selling it."
        : item.wouldSell
          ? "The AI would sell this position now, but it is only its opinion and nothing is sold."
          : "The AI would keep this position.";
      reason.textContent = verdict
        ? `${stance} ${verdict.reason || "No reason given."}`
        : "The AI has not reviewed this position since verdicts were recorded.";
      note.append(summary, reason);
      row.append(head, facts, note);
      list.append(row);
    }
  }

  const SWITCH_ROW_KEYS = Object.freeze({
    "crash-rebound": "crash",
    "deep-dip": "dip",
    "trend-pullback": "pullback",
    "squeeze-breakout": "squeeze",
    "ai-trader": "ai"
  });

  function inactiveStrategyKeys(switches) {
    return (Array.isArray(switches) ? switches : [])
      .filter((item) => item && item.enabled === false && SWITCH_ROW_KEYS[item.key])
      .map((item) => SWITCH_ROW_KEYS[item.key]);
  }

  // A strategy the operator switched off in Settings: clearly INACTIVE in the buy watch and the
  // strategy list; the brain reads the same state (buildBrainTelemetry).
  function applyStrategySwitches(documentRef, switches) {
    const list = Array.isArray(switches) ? switches : [];
    for (const item of list) {
      const rowKey = item && SWITCH_ROW_KEYS[item.key];
      if (!rowKey) {
        continue;
      }
      const inactive = item.enabled === false;
      const row = documentRef.querySelector(`[data-buy-watch-row="${rowKey}"]`);
      row?.classList?.toggle("is-inactive", inactive);
      for (const element of documentRef.querySelectorAll?.(`.strategy-item-${rowKey}.strategy-item`) || []) {
        element.classList?.toggle("is-inactive", inactive);
      }
      if (!inactive) {
        continue;
      }
      const pill = documentRef.querySelector(rowKey === "crash"
        ? "[data-crash-watch-status]"
        : `[data-buy-watch-status="${rowKey}"]`);
      if (pill) {
        pill.textContent = "INACTIVE";
        pill.dataset.state = "inactive";
      }
      const summary = documentRef.querySelector(`[data-buy-watch-summary="${rowKey}"]`);
      if (summary) {
        summary.textContent = rowKey === "ai"
          ? "Switched off in Settings. The AI makes no model calls and uses no tokens; it opens no new positions."
          : "Switched off in Settings. This strategy opens no new positions.";
      }
      const fill = documentRef.querySelector(`[data-buy-watch-fill="${rowKey}"]`);
      if (fill) {
        fill.style.width = "0%";
      }
      if (row) {
        row.dataset.progress = "0";
      }
      if (rowKey === "crash") {
        const headline = documentRef.querySelector("[data-crash-watch-headline]");
        if (headline) {
          headline.textContent = "Switched off in Settings. Crash Rebound opens no new positions.";
        }
      }
    }
  }

  // Shown only while the agent status is ERROR; it disappears as soon as a run succeeds.
  // Live data for the Agent Brain: each strategy's buy-watch progress and pill (as just
  // rendered in the buy watch), open positions, tracked markets and the emergency state.
  function buildBrainTelemetry(data, documentRef) {
    const view = data && typeof data === "object" ? data : {};
    const strategies = {};
    for (const key of ["crash", "dip", "pullback", "squeeze", "ai"]) {
      const row = documentRef.querySelector?.(`[data-buy-watch-row="${key}"]`);
      const pill = documentRef.querySelector?.(key === "crash"
        ? "[data-crash-watch-status]"
        : `[data-buy-watch-status="${key}"]`);
      const inactive = inactiveStrategyKeys(view.strategySwitches).includes(key);
      strategies[key] = {
        progress: inactive ? 0 : Number(row?.dataset?.progress ?? 0),
        pill: inactive ? "INACTIVE" : typeof pill?.textContent === "string" ? pill.textContent : "NO DATA",
        ...(inactive ? { inactive: true } : {}),
        // The AI lobe also shows when the model last reviewed the market.
        ...(key === "ai" && typeof view.aiTrader?.lastRun?.startedAt === "string" ? { reviewedAt: view.aiTrader.lastRun.startedAt } : {})
      };
    }
    const items = Array.isArray(view.openPositions?.items) ? view.openPositions.items : [];
    return {
      strategies,
      positions: items.map((item) => ({
        symbol: item.symbol,
        strategyVersion: item.opened_by_strategy_version || item.strategy_version || null,
        pnlPercent: formatters.getOpenPositionMetrics(item)?.unrealizedPnlPercent ?? null
      })),
      trackedMarkets: view.watchedMarkets?.count ?? 0,
      emergencyState: view.emergencyState?.status ?? null,
      lastAnalysisAt: [view.crashReboundWatch, view.deepDipWatch, view.trendPullbackWatch, view.squeezeBreakoutWatch]
        .map((watch) => watch?.evaluatedAt)
        .filter((value) => typeof value === "string" && Number.isFinite(Date.parse(value)))
        .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null
    };
  }

  function renderAgentError(documentRef, { status, errorMessage = null, updatedAt = null } = {}) {
    const banner = documentRef.querySelector("[data-dashboard-agent-error]");
    if (!banner) {
      return;
    }
    const active = typeof status === "string" && status.trim().toUpperCase() === "ERROR";
    banner.hidden = !active;
    const detail = documentRef.querySelector("[data-dashboard-agent-error-detail]");
    const technical = documentRef.querySelector("[data-dashboard-agent-error-technical]");
    if (!active) {
      if (detail) {
        detail.textContent = "";
      }
      if (technical) {
        technical.textContent = "";
      }
      return;
    }
    if (detail) {
      detail.textContent = plainLanguage.describeAgentError(errorMessage);
    }
    if (technical) {
      const since = typeof updatedAt === "string" && Number.isFinite(Date.parse(updatedAt))
        ? ` · since ${formatters.formatTimestamp(updatedAt)}`
        : "";
      technical.textContent = `${errorMessage || "No technical details stored."}${since}`;
    }
  }

  function renderRuntimeActivity(health, documentRef, nowMs) {
    const cycle = health && health.runtime && health.runtime.lastCycle;
    const runtime = health && health.runtime;
    const cycleAt = cycle && typeof cycle.cycleAt === "string"
      && Number.isFinite(Date.parse(cycle.cycleAt))
      ? cycle.cycleAt
      : "";
    const stages = cycle && cycle.stages && typeof cycle.stages === "object"
      ? cycle.stages
      : {};
    const statusLabels = {
      completed: ["Completed", "completed"],
      COMPLETED: ["Completed", "completed"],
      FAILED: ["Failed", "failed"],
      SKIPPED: ["Skipped", "skipped"]
    };

    for (const [activity, stage, timeActivity] of [
      ["ai-analysis", "aiAnalysis", "ai-analysis"],
      ["paper-trading", "paperTrading", "paper-trading-run"]
    ]) {
      const statusElement = documentRef.querySelector(
        `[data-dashboard-activity-status="${activity}"]`
      );
      const timeElement = documentRef.querySelector(
        `[data-dashboard-activity="${timeActivity}"]`
      );
      const timing = cycle && cycle.stageTimes && cycle.stageTimes[stage];
      const completedAt = timing && typeof timing.completedAt === "string"
        && Number.isFinite(Date.parse(timing.completedAt))
        ? timing.completedAt
        : "";
      const stageStatus = stages[stage];
      const mappedStatus = typeof stageStatus === "string"
        && Object.hasOwn(statusLabels, stageStatus)
        ? statusLabels[stageStatus]
        : null;
      const [label, state] = mappedStatus
        || [cycle ? "Not run" : "No run yet", "unknown"];

      if (statusElement) {
        statusElement.textContent = label;
        statusElement.dataset.state = state;
      }
      if (timeElement) {
        const timestamp = completedAt || cycleAt;
        const formattedTime = timestamp ? formatters.formatTimestamp(timestamp) : "";
        timeElement.textContent = completedAt
          ? formattedTime
          : cycleAt
            ? `${formattedTime} (scheduled)`
            : "—";
        timeElement.dateTime = timestamp;
        timeElement.dataset.timestampKind = completedAt ? "completion" : cycleAt ? "scheduled" : "unavailable";
        timeElement.title = completedAt
          ? "Actual stage completion time"
          : cycleAt
            ? "Scheduled cycle time; actual stage timing is unavailable"
            : "";
      }
    }

    const monitor = runtime && runtime.positionExitMonitor;
    const isRunning = runtime && runtime.currentStage === "position-exit-monitor";
    const statusElement = documentRef.querySelector(
      "[data-dashboard-activity-status=\"position-exit-monitor\"]"
    );
    const timeElement = documentRef.querySelector(
      "[data-dashboard-activity=\"position-exit-monitor\"]"
    );
    let monitorLabel = "Not available yet";
    let monitorState = "unknown";
    if (isRunning) {
      monitorLabel = "Checking open positions…";
      monitorState = "running";
    } else if (monitor && monitor.status === "COMPLETED") {
      const positions = Number.isSafeInteger(monitor.positionsChecked)
        ? monitor.positionsChecked
        : null;
      const exits = Number.isSafeInteger(monitor.automaticExits)
        ? monitor.automaticExits
        : null;
      monitorLabel = positions === null
        ? "Check completed"
        : `Checked ${positions} ${positions === 1 ? "position" : "positions"}`;
      if (exits !== null && exits > 0) {
        monitorLabel += ` · ${exits} automatic ${exits === 1 ? "sale" : "sales"}`;
      } else if (exits === 0) {
        monitorLabel += " · no sale triggered";
      }
      monitorState = "completed";
    } else if (monitor && monitor.status === "SKIPPED") {
      const reasons = {
        NO_OPEN_POSITIONS: "No open positions at this check",
        SYSTEM_PORTFOLIO_NOT_PROVISIONED: "Portfolio is not ready",
        LIVE_TRADING_UNAVAILABLE: "Live trading is not active on the Raspberry Pi",
        CURRENT_MARK_UNAVAILABLE: "Could not check: current price unavailable"
      };
      monitorLabel = Object.hasOwn(reasons, monitor.reason)
        ? reasons[monitor.reason]
        : "Check skipped";
      monitorState = "skipped";
    } else if (monitor && monitor.status === "FAILED") {
      monitorLabel = "Check failed";
      monitorState = "failed";
    } else if (monitor && monitor.status === "DEFERRED"
      && monitor.reason === "FULL_CYCLE_RUNNING") {
      monitorLabel = "Waiting for the main cycle to reach a safe point";
      monitorState = "deferred";
    }

    if (statusElement) {
      statusElement.textContent = monitorLabel;
      statusElement.dataset.state = monitorState;
    }
    if (timeElement) {
      const deferredAt = monitor && monitor.status === "DEFERRED"
        && typeof monitor.scheduledAt === "string"
        && Number.isFinite(Date.parse(monitor.scheduledAt))
        ? monitor.scheduledAt
        : "";
      const lastCheckedAt = !isRunning && monitor && typeof monitor.checkedAt === "string"
        && Number.isFinite(Date.parse(monitor.checkedAt))
        ? monitor.checkedAt
        : "";
      const displayTimestamp = deferredAt || lastCheckedAt;
      timeElement.textContent = displayTimestamp
        ? `${formatters.formatTimestamp(displayTimestamp)}${deferredAt ? " (due)" : ""}`
        : "—";
      timeElement.dateTime = displayTimestamp;
      timeElement.title = deferredAt
        ? "Scheduled check time; waiting for a safe point in the main cycle"
        : lastCheckedAt ? "Last check time" : "";
    }
  }

  // SSD that holds the PostgreSQL data (null when the runtime does not report it).
  function renderDataDisk(dataDisk, documentRef) {
    const disk = dataDisk && typeof dataDisk === "object" ? dataDisk : {};
    const usageElement = documentRef.querySelector("[data-archive-health=\"ssd-usage\"]");
    const sizesElement = documentRef.querySelector("[data-archive-health=\"ssd-sizes\"]");
    const meter = documentRef.querySelector("[data-archive-health-meter=\"ssd-usage\"]");
    const totalBytes = Number.isSafeInteger(disk.totalBytes) && disk.totalBytes > 0
      ? disk.totalBytes
      : null;
    const usedBytes = Number.isSafeInteger(disk.usedBytes) && disk.usedBytes >= 0
      ? disk.usedBytes
      : null;
    const usedPercent = typeof disk.usedPercent === "number"
      && Number.isFinite(disk.usedPercent) && disk.usedPercent >= 0 && disk.usedPercent <= 100
      ? disk.usedPercent
      : null;
    const validSizes = totalBytes !== null && usedBytes !== null && usedBytes <= totalBytes;
    if (usageElement) {
      usageElement.textContent = usedPercent === null
        ? "—"
        : `${new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(usedPercent)}%`;
    }
    if (sizesElement) {
      sizesElement.textContent = validSizes
        ? `${formatGigabytes(usedBytes)} used · ${formatGigabytes(totalBytes)} total`
        : "—";
    }
    if (meter) {
      meter.hidden = usedPercent === null;
      if (usedPercent !== null) {
        meter.value = usedPercent;
      }
    }
  }

  function formatGigabytes(bytes) {
    return `${new Intl.NumberFormat("en-GB", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1
    }).format(bytes / 1e9)} GB`;
  }

  function setText(documentRef, name, text, toneValue) {
    const targets = documentRef.querySelectorAll(`[data-dashboard-value="${name}"]`);
    for (const target of targets) {
      target.textContent = text;
      if (arguments.length > 3) {
        formatters.setValueTone(target, toneValue);
      }
    }
  }

  function setStatus(documentRef, name, value) {
    const target = documentRef.querySelector(`[data-dashboard-status="${name}"]`);
    const normalized = typeof value === "string" && value ? value.toUpperCase() : "";
    if (target) {
      target.textContent = normalized || "UNKNOWN";
      target.dataset.state = normalized ? normalized.toLowerCase() : "unknown";
    }
    if (name === "agent") {
      const activityStrip = documentRef.querySelector("[data-dashboard-activity-strip]");
      if (activityStrip) {
        activityStrip.dataset.agentState = normalized ? normalized.toLowerCase() : "unknown";
      }
    }
  }

  function formatCurrency(value) {
    const number = numericValue(value);
    return number === null ? "—" : currencyFormat.format(number);
  }

  function formatPercent(value) {
    const number = numericValue(value);
    return number === null ? "—" : `${numberFormat.format(number)}%`;
  }

  function formatWinRate(value) {
    const number = numericValue(value);
    return number === null ? "—" : `${percentFormat.format(number)}%`;
  }

  function formatCount(value) {
    const number = numericValue(value);
    return number === null ? "0" : numberFormat.format(number);
  }

  function describeRecentTrade(trade) {
    const side = typeof trade.side === "string" ? trade.side.toUpperCase() : "—";
    const details = [
      `Strategy: ${trade.strategy_version || "legacy-unknown"}`,
      ...(trade.entry_origin === "AI_CHOICE" ? ["Origin: AI choice"]
        : trade.entry_origin === "EXPERIMENT_PICK" ? ["Origin: Experiment pick (AI nudged to buy)"] : []),
      `${side} · Quantity: ${formatters.formatQuantity(trade.quantity)}`,
      ...(() => {
        const shadow = formatters.describeShadowExit(trade);
        return shadow ? [`Shadow: ${shadow.text}`] : [];
      })(),
      ...(() => {
        const turn = formatters.describeTurnWarning?.(trade);
        return turn ? [turn.text] : [];
      })()
    ];
    if (trade.strategy_version === "3.2.0-inventory-scalper") {
      details.push(
        `Net target: ${formatPercent(trade.target_net_profit_pct)}`,
        `Target: ${formatters.formatPrice(trade.target_price)}`,
        `Stop: ${formatters.formatPrice(trade.stop_price)}`,
        `Time stop: ${formatters.formatTimestamp(trade.expiry_timestamp)}`
      );
    }
    if (side === "BUY" && trade.openPosition) {
      const metrics = formatters.getOpenPositionMetrics(trade.openPosition);
      details.push(
        `Invested: ${formatInvestedAmount(trade.quantity, trade.price)}`,
        `Entry: ${formatters.formatPrice(trade.openPosition.entry_price)}`,
        `Current: ${formatters.formatPrice(trade.openPosition.current_market_price)}`,
        `P&L: ${formatPnlSummary(
          metrics ? metrics.unrealizedPnl : null,
          metrics ? metrics.unrealizedPnlPercent : null
        )}`,
        `Date: ${formatters.formatTimestamp(trade.created_at)}`,
        "Status: OPEN"
      );
    } else if (side === "SELL") {
      const metrics = formatters.getClosedTradeMetrics(trade);
      const exitReason = plainLanguage.describeReason(trade.execution_reason);
      details.push(
        `Invested: ${formatInvestedAmount(trade.quantity, metrics ? metrics.entryPrice : null)}`,
        `Entry: ${formatters.formatPrice(metrics ? metrics.entryPrice : null)}`,
        `Exit: ${formatters.formatPrice(trade.price)}`,
        ...(exitReason ? [`Reason: ${exitReason}`] : []),
        `P&L: ${formatPnlSummary(
          trade.realized_pnl,
          metrics ? metrics.realizedPnlPercent : null
        )}`,
        `Date: ${formatters.formatTimestamp(trade.created_at)}`,
        trade.execution_reason === "PARTIAL_PROFIT_TAKE"
          ? "Status: PARTIAL · Position remains open"
          : "Status: CLOSED"
      );
    } else {
      details.push(
        `Execution: ${formatters.formatPrice(trade.price)}`,
        `Date: ${formatters.formatTimestamp(trade.created_at)}`,
        `Status: Executed · ${globalThis.CryptoPulseTradingMode ? globalThis.CryptoPulseTradingMode.tradeKind() : "Trade"}`
      );
    }
    return details.join("\n");
  }

  // The money put into a position (units × entry price), not the price itself.
  function formatInvestedAmount(quantity, price) {
    const units = numericValue(quantity);
    const unitPrice = numericValue(price);
    if (units === null || unitPrice === null || units < 0 || unitPrice < 0) {
      return "—";
    }
    return formatCurrency(units * unitPrice);
  }

  function formatPnlSummary(amount, percentage) {
    const formattedAmount = formatters.formatSignedCurrency(amount);
    return percentage === null || percentage === undefined
      ? formattedAmount
      : `${formattedAmount} (${formatters.formatSignedPercent(percentage)})`;
  }

  function numericValue(value) {
    if (value === null || value === undefined || value === "") {
      return null;
    }
    const number = typeof value === "number" ? value : Number(value);
    return Number.isFinite(number) ? number : null;
  }

  // Shifts an opened info popover sideways so it stays inside the page area (narrow cards at the edge
  // are smaller than the popover itself).
  function keepKpiInfoInView(trigger, popover, documentRef) {
    if (typeof popover.getBoundingClientRect !== "function") {
      return;
    }
    popover.style.transform = "";
    const box = popover.getBoundingClientRect();
    const area = trigger.closest?.(".content")?.getBoundingClientRect();
    const viewport = documentRef.documentElement.clientWidth;
    const left = Math.max(area ? area.left : 0, 0) + 8;
    const right = Math.min(area ? area.right : viewport, viewport) - 8;
    const shift = box.left < left ? left - box.left : Math.min(0, right - box.right);
    if (shift) {
      popover.style.transform = `translateX(${Math.round(shift)}px)`;
    }
  }

  function initializeKpiInfo(documentRef) {
    const triggers = Array.from(documentRef.querySelectorAll("[data-dashboard-kpi-info]"));
    let openInfo = null;

    function closeOpenInfo(restoreFocus = false) {
      if (!openInfo) {
        return;
      }
      const { trigger, popover } = openInfo;
      popover.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      openInfo = null;
      if (restoreFocus && typeof trigger.focus === "function") {
        trigger.focus();
      }
    }

    const entries = triggers.map((trigger) => {
      const popover = documentRef.getElementById(trigger.getAttribute("aria-controls"));
      if (!popover) {
        return null;
      }
      const onClick = () => {
        if (openInfo && openInfo.trigger === trigger) {
          closeOpenInfo();
          return;
        }
        closeOpenInfo();
        popover.hidden = false;
        trigger.setAttribute("aria-expanded", "true");
        openInfo = { trigger, popover };
        keepKpiInfoInView(trigger, popover, documentRef);
      };
      trigger.addEventListener("click", onClick);
      return { trigger, onClick };
    }).filter(Boolean);

    function onDocumentClick(event) {
      if (openInfo
        && !openInfo.trigger.contains(event.target)
        && !openInfo.popover.contains(event.target)) {
        closeOpenInfo();
      }
    }

    function onDocumentKeydown(event) {
      if (event.key === "Escape" && openInfo) {
        event.preventDefault();
        closeOpenInfo(true);
      }
    }

    documentRef.addEventListener("click", onDocumentClick);
    documentRef.addEventListener("keydown", onDocumentKeydown);

    return function disposeKpiInfo() {
      closeOpenInfo();
      for (const { trigger, onClick } of entries) {
        trigger.removeEventListener("click", onClick);
      }
      documentRef.removeEventListener("click", onDocumentClick);
      documentRef.removeEventListener("keydown", onDocumentKeydown);
    };
  }

  function startDashboard({
    windowRef = window,
    documentRef = document,
    fetchImpl = windowRef.fetch.bind(windowRef),
    ChartConstructor = windowRef.Chart,
    setIntervalImpl = windowRef.setInterval
      ? windowRef.setInterval.bind(windowRef)
      : globalThis.setInterval,
    clearIntervalImpl = windowRef.clearInterval
      ? windowRef.clearInterval.bind(windowRef)
      : globalThis.clearInterval
  } = {}) {
    const disposeKpiInfo = initializeKpiInfo(documentRef);
    let chart = null;
    let requestInProgress = false;
    let statusRequestInProgress = false;
    let archiveRequestInProgress = false;
    let archiveForegroundRefreshPending = false;
    let archiveCpuCriticalSamples = 0;
    let lastArchiveHealth = null;
    let foregroundRefreshPending = false;
    let loginRedirected = false;
    let dashboardDataLoaded = false;
    let dashboardPollingCleanup = null;
    let statusPollingTimer = null;
    let archivePollingTimer = null;
    let brain = null;
    let brainTelemetry = null;
    let currentAgentStatus = null;
    let disposed = false;
    let realtimeCleanup = null;
    const onDashboardResize = () => updateDashboardListViewports(documentRef);
    // The portfolio chart starts collapsed; Chart.js must re-measure once it becomes visible.
    const chartPanel = documentRef.querySelector("[data-dashboard-chart-panel]");
    const onChartPanelToggle = () => {
      if (chartPanel?.open && chart && typeof chart.resize === "function") {
        chart.resize();
      }
    };
    function redirectToLogin() {
      if (loginRedirected) {
        return;
      }
      loginRedirected = true;
      foregroundRefreshPending = false;
      windowRef.location.replace("/login.html?next=%2Fdashboard.html");
    }
    const loading = documentRef.querySelector("[data-dashboard-loading]");
    const errorBanner = documentRef.querySelector("[data-dashboard-error]");
    const retryButton = documentRef.querySelector("[data-dashboard-retry]");
    const brainElement = documentRef.querySelector("[data-agent-brain]");
    const brainStage = documentRef.querySelector("[data-agent-brain-stage]");
    const brainFallback = documentRef.querySelector("[data-agent-brain-fallback]");
    async function load() {
      if (requestInProgress || disposed || documentRef.visibilityState === "hidden") {
        return;
      }
      requestInProgress = true;
      if (loading && !dashboardDataLoaded) {
        loading.hidden = false;
      }
      if (errorBanner) {
        errorBanner.hidden = true;
      }
      if (retryButton) {
        retryButton.disabled = true;
        retryButton.hidden = true;
      }

      try {
        const data = await requestDashboardData(fetchImpl);
        if (disposed) {
          return;
        }
        chart = renderDashboard(data, documentRef, ChartConstructor, chart);
        brainTelemetry = buildBrainTelemetry(data, documentRef);
        applyAgentStatus(data.agentStatus && data.agentStatus.status, {
          errorMessage: data.agentStatus && data.agentStatus.errorMessage,
          updatedAt: data.agentStatus && data.agentStatus.updated_at,
          cycleStartedAt: readRunningCycleStart(data.agentStatus)
        });
        dashboardDataLoaded = true;
      } catch (error) {
        if (disposed) {
          return;
        }
        if (error && error.status === 401) {
          redirectToLogin();
          return;
        }
        if (!dashboardDataLoaded) {
          chart = renderDashboard(emptyDashboardData(), documentRef, ChartConstructor, chart);
          applyAgentStatus(null);
        }
        if (errorBanner) {
          errorBanner.textContent = dashboardDataLoaded
            ? "Dashboard data could not be refreshed. Please try again."
            : "Dashboard data could not be loaded. Please try again.";
          errorBanner.hidden = false;
        }
        if (retryButton) {
          retryButton.hidden = false;
        }
      } finally {
        requestInProgress = false;
        if (loading) {
          loading.hidden = true;
        }
        if (retryButton) {
          retryButton.disabled = false;
        }
        runPendingForegroundRefresh();
      }
    }

    function applyAgentStatus(status, details = {}) {
      const normalizedStatus = typeof status === "string"
        ? status.trim().toUpperCase()
        : "";
      currentAgentStatus = supportedAgentStatuses.includes(normalizedStatus)
        ? normalizedStatus
        : null;
      if (brainTelemetry) {
        brainTelemetry = {
          ...brainTelemetry,
          cycleStartedAt: typeof details.cycleStartedAt === "string" ? details.cycleStartedAt : null
        };
      }
      setStatus(documentRef, "agent", currentAgentStatus);
      renderAgentError(documentRef, { status: currentAgentStatus, ...details });
      if (brainElement) {
        brainElement.dataset.state = (currentAgentStatus || "UNKNOWN").toLowerCase();
      }
      if (brainStage) {
        brainStage.setAttribute(
          "aria-label",
          `Agent circuit visualization; status ${currentAgentStatus || "UNKNOWN"}`
        );
      }

      if (brain) {
        if (!hasAvailableBrain()) {
          if (typeof brain.dispose === "function") {
            brain.dispose();
          }
          brain = null;
          setBrainFallback(true);
        } else {
          try {
            brain.setStatus(currentAgentStatus);
            if (brainTelemetry && typeof brain.setTelemetry === "function") {
              brain.setTelemetry(brainTelemetry);
            }
            setBrainFallback(false);
          } catch (error) {
            logBrainError(error);
            if (!hasAvailableBrain()) {
              brain.dispose();
              brain = null;
              setBrainFallback(true);
            } else {
              setBrainFallback(false);
            }
          }
          return;
        }
      }
      if (!brainStage) {
        return;
      }
      if (!windowRef.CryptoPulseAgentBrain) {
        logBrainError(new Error("Agent circuit visualization module is unavailable."));
        setBrainFallback(true);
        return;
      }

      try {
        const initializedBrain = windowRef.CryptoPulseAgentBrain.createAgentBrain({
          container: brainStage,
          stateElement: brainElement,
          initialStatus: currentAgentStatus,
          initialTelemetry: brainTelemetry
        });
        if (!initializedBrain || initializedBrain.available !== true) {
          if (initializedBrain && typeof initializedBrain.dispose === "function") {
            initializedBrain.dispose();
          }
          throw initializedBrain && initializedBrain.error
            ? initializedBrain.error
            : new Error("Agent circuit visualization could not be initialized.");
        }
        brain = initializedBrain;
        setBrainFallback(false);
      } catch (error) {
        logBrainError(error);
        brain = null;
        setBrainFallback(true);
      }
    }

    function setBrainFallback(isVisible) {
      const rendererIsReady = hasAvailableBrain();
      const shouldShowFallback = isVisible && !rendererIsReady;
      if (brainFallback) {
        brainFallback.hidden = !shouldShowFallback;
      }
      if (brainElement) {
        brainElement.dataset.visualization = rendererIsReady
          ? "ready"
          : shouldShowFallback ? "unavailable" : "loading";
      }
    }

    function hasAvailableBrain() {
      if (!brain || brain.available !== true) {
        return false;
      }
      if (typeof brain.isAvailable !== "function") {
        return true;
      }
      try {
        return brain.isAvailable() === true;
      } catch {
        return false;
      }
    }

    function logBrainError(error) {
      if (windowRef.console && typeof windowRef.console.error === "function") {
        windowRef.console.error("Agent circuit visualization initialization or update failed.", error);
      }
    }

    async function refreshAgentStatus() {
      if (statusRequestInProgress || requestInProgress || disposed
        || documentRef.visibilityState === "hidden") {
        return;
      }
      statusRequestInProgress = true;
      try {
        const snapshot = await requestAgentStatusSnapshot(fetchImpl);
        if (!disposed && documentRef.visibilityState !== "hidden") {
          applyAgentStatus(snapshot.status, snapshot);
        }
      } catch (error) {
        if (disposed) {
          return;
        }
        if (error && error.status === 401) {
          redirectToLogin();
          return;
        }
        applyAgentStatus(null);
      } finally {
        statusRequestInProgress = false;
        runPendingForegroundRefresh();
      }
    }

    async function refreshArchiveHealth() {
      if (archiveRequestInProgress) {
        archiveForegroundRefreshPending = documentRef.visibilityState !== "hidden";
        return;
      }
      if (disposed || documentRef.visibilityState === "hidden") {
        return;
      }
      archiveRequestInProgress = true;
      try {
        const health = await requestArchiveHealth(fetchImpl);
        if (!disposed && documentRef.visibilityState !== "hidden") {
          lastArchiveHealth = health;
          const cpuUsage = health.system?.cpuUsagePercent;
          archiveCpuCriticalSamples = typeof cpuUsage === "number"
            && Number.isFinite(cpuUsage)
            && cpuUsage >= 90
            && cpuUsage <= 100
            ? archiveCpuCriticalSamples + 1
            : 0;
          renderArchiveHealth(health, documentRef, {
            cpuCriticalSamples: archiveCpuCriticalSamples
          });
        }
      } catch (error) {
        if (disposed) {
          return;
        }
        if (error && error.status === 401) {
          redirectToLogin();
          return;
        }
        archiveCpuCriticalSamples = 0;
        renderArchiveHealth(lastArchiveHealth, documentRef, {
          unavailable: true,
          cpuCriticalSamples: archiveCpuCriticalSamples
        });
      } finally {
        archiveRequestInProgress = false;
        if (archiveForegroundRefreshPending && !disposed
          && documentRef.visibilityState !== "hidden") {
          archiveForegroundRefreshPending = false;
          void refreshArchiveHealth();
        }
      }
    }

    function startDashboardPolling() {
      if (dashboardPollingCleanup !== null || disposed
        || documentRef.visibilityState === "hidden"
        || typeof setIntervalImpl !== "function") {
        return;
      }
      const realtime = windowRef.CryptoPulseRealtime;
      if (realtime && typeof realtime.startAlignedPolling === "function") {
        dashboardPollingCleanup = realtime.startAlignedPolling({
          callback: load,
          intervalMs: dashboardRefreshIntervalMs,
          windowRef,
          setIntervalImpl,
          clearIntervalImpl
        });
        return;
      }
      const timer = setIntervalImpl(load, dashboardRefreshIntervalMs);
      dashboardPollingCleanup = () => clearIntervalImpl(timer);
    }

    function stopDashboardPolling() {
      dashboardPollingCleanup?.();
      dashboardPollingCleanup = null;
    }

    function refreshDashboardOnForeground() {
      if (requestInProgress || statusRequestInProgress) {
        foregroundRefreshPending = true;
        return;
      }
      foregroundRefreshPending = false;
      load();
    }

    function runPendingForegroundRefresh() {
      if (!foregroundRefreshPending || requestInProgress || statusRequestInProgress
        || disposed || documentRef.visibilityState === "hidden") {
        return;
      }
      foregroundRefreshPending = false;
      load();
    }

    function startStatusPolling() {
      if (statusPollingTimer !== null || disposed
        || documentRef.visibilityState === "hidden"
        || typeof setIntervalImpl !== "function") {
        return;
      }
      statusPollingTimer = setIntervalImpl(refreshAgentStatus, agentStatusPollIntervalMs);
    }

    function stopStatusPolling() {
      if (statusPollingTimer !== null) {
        clearIntervalImpl(statusPollingTimer);
        statusPollingTimer = null;
      }
    }

    function startArchivePolling() {
      if (archivePollingTimer !== null || disposed
        || documentRef.visibilityState === "hidden"
        || typeof setIntervalImpl !== "function") {
        return;
      }
      archivePollingTimer = setIntervalImpl(
        refreshArchiveHealth,
        monitoringRefreshIntervalMs
      );
    }

    function stopArchivePolling() {
      if (archivePollingTimer !== null) {
        clearIntervalImpl(archivePollingTimer);
        archivePollingTimer = null;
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
          onUpdate: refreshDashboardOnForeground,
          surface: "dashboard",
          windowRef
        });
      }
    }

    function onVisibilityChange() {
      if (documentRef.visibilityState === "hidden") {
        stopDashboardPolling();
        stopStatusPolling();
        stopArchivePolling();
        return;
      }
      if (documentRef.body.dataset.authPage === "protected"
        && !documentRef.documentElement.classList.contains("auth-pending")) {
        startDashboardPolling();
        startStatusPolling();
        startArchivePolling();
        void refreshArchiveHealth();
        refreshDashboardOnForeground();
      }
    }

    function onPageHide(event) {
      if (event && event.persisted) {
        stopDashboardPolling();
        stopStatusPolling();
        stopArchivePolling();
        return;
      }
      dispose();
    }

    function onPageShow(event) {
      if (event && event.persisted) {
        onVisibilityChange();
      }
    }

    function dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      foregroundRefreshPending = false;
      stopDashboardPolling();
      stopStatusPolling();
      stopArchivePolling();
      realtimeCleanup?.();
      realtimeCleanup = null;
      if (typeof documentRef.removeEventListener === "function") {
        documentRef.removeEventListener("visibilitychange", onVisibilityChange);
      }
      disposeKpiInfo();
      if (typeof windowRef.removeEventListener === "function") {
        windowRef.removeEventListener("pagehide", onPageHide);
        windowRef.removeEventListener("pageshow", onPageShow);
        windowRef.removeEventListener("resize", onDashboardResize);
      }
      chartPanel?.removeEventListener?.("toggle", onChartPanelToggle);
      if (brain && typeof brain.dispose === "function") {
        brain.dispose();
      }
      if (chart && typeof chart.destroy === "function") {
        chart.destroy();
      }
    }

    retryButton?.addEventListener("click", load);
    documentRef.addEventListener?.("visibilitychange", onVisibilityChange);
    windowRef.addEventListener?.("pagehide", onPageHide);
    windowRef.addEventListener?.("pageshow", onPageShow);
    windowRef.addEventListener?.("resize", onDashboardResize);
    chartPanel?.addEventListener?.("toggle", onChartPanelToggle);
    const authReady = windowRef.CryptoPulseAuthReady;
    if (authReady && typeof authReady.then === "function") {
      authReady.then(async () => {
        if (documentRef.body.dataset.authPage === "protected"
          && !documentRef.documentElement.classList.contains("auth-pending")) {
          await load();
          startDashboardPolling();
          startStatusPolling();
          startArchivePolling();
          void refreshArchiveHealth();
          startRealtime();
        }
        return undefined;
      });
    }
    return { dispose, load, refreshAgentStatus, refreshArchiveHealth };
  }

  return {
    buildBrainTelemetry,
    createPortfolioChartConfig,
    emptyDashboardData,
    initializeKpiInfo,
    renderAgentError,
    renderCrashReboundWatch,
    renderDeepDipWatch,
    renderTrendPullbackWatch,
    renderSqueezeBreakoutWatch,
    renderAiTraderWatch,
    renderAiTraderPanel,
    renderMarketBadges,
    renderMarketPhase,
    applyMarketPhasePause,
    renderEmergencyBanner,
    renderEmergencyControls,
    renderAiTraderPositions,
    applyStrategySwitches,
    requestAgentStatus,
    requestArchiveHealth,
    renderArchiveHealth,
    renderDashboard,
    requestDashboardData,
    startDashboard
  };
});
