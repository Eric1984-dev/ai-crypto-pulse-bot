(function startBenchmark(windowRef, documentRef) {
  const root = documentRef.querySelector("[data-benchmark]");
  if (!root || !windowRef.CryptoPulseRuntimeApi) {
    return;
  }
  const select = root.querySelector("[data-benchmark-weeks]");
  const body = root.querySelector("[data-benchmark-body]");
  const status = root.querySelector("[data-benchmark-status]");
  const summary = root.querySelector("[data-benchmark-summary]");
  const notes = root.querySelector("[data-benchmark-notes]");
  let sequence = 0;

  const pp = (value, signed = true) => value === null || value === undefined || !Number.isFinite(value)
    ? "—"
    : `${signed && value > 0 ? "+" : ""}${value.toFixed(2)}%`;
  const verdictText = { BEAT: "Beat", LAGGED: "Lagged", IN_LINE: "In line" };
  const day = (iso) => new Date(iso).toISOString().slice(5, 10);

  function addCell(row, text, tone) {
    const cell = documentRef.createElement("td");
    cell.textContent = text;
    if (tone !== undefined && Number.isFinite(tone) && tone !== 0) {
      cell.dataset.valueTone = tone > 0 ? "positive" : "negative";
    }
    row.append(cell);
  }

  function render(data) {
    body.replaceChildren();
    for (const week of [...data.windows].reverse()) {
      const row = documentRef.createElement("tr");
      addCell(row, `${day(week.start)} → ${day(week.end)}`);
      if (week.status === "NO_DATA") {
        addCell(row, "No data");
        for (let index = 0; index < 6; index += 1) {
          addCell(row, "—");
        }
      } else {
        addCell(row, pp(week.portfolioReturnPct), week.portfolioReturnPct);
        addCell(row, `${week.averageExposurePct.toFixed(0)}%`);
        addCell(row, pp(week.basketReturnPct), week.basketReturnPct);
        addCell(row, pp(week.btcReturnPct), week.btcReturnPct);
        addCell(row, pp(week.exposureMatchedBasketPct), week.exposureMatchedBasketPct);
        addCell(row, `${pp(week.alphaPct)} pp`, week.alphaPct);
        addCell(row, `${verdictText[week.verdict]}${week.status === "PARTIAL" ? " (partial week)" : ""}${week.thinSample ? " · thin sample" : ""}`);
      }
      body.append(row);
    }
    const s = data.summary;
    summary.textContent = s.weeksScored === 0
      ? "No scored weeks yet."
      : `${s.weeksScored} week(s) scored: beat ${s.weeksBeat}, lagged ${s.weeksLagged}. `
        + `Summed alpha ${pp(s.cumulativeAlphaPct)} pp over ${s.closedTrades} closed trade(s). `
        + "Treat this as noise until there are many weeks across rising and falling markets.";
    notes.replaceChildren(...data.notes.map((text) => {
      const item = documentRef.createElement("li");
      item.textContent = text;
      return item;
    }));
  }

  async function load() {
    const current = ++sequence;
    status.textContent = "Loading benchmark…";
    try {
      const weeks = Number(select.value);
      const params = new URLSearchParams({ view: "benchmark", weeks: String(weeks) });
      const response = await windowRef.fetch(
        windowRef.CryptoPulseRuntimeApi.url(`/api/v1/dashboard-data?${params}`),
        { method: "GET", cache: "no-store", credentials: "include", headers: { Accept: "application/json" } }
      );
      if (response.status === 401) {
        windowRef.location.assign("/login.html?next=%2Fanalytics.html");
        return;
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = await response.json();
      if (!payload?.data || !Array.isArray(payload.data.windows) || !payload.data.summary
        || !Array.isArray(payload.data.notes)) {
        throw new Error("invalid response");
      }
      if (current === sequence) {
        render(payload.data);
        status.textContent = `Updated ${new Date(payload.data.generatedAt).toLocaleString()}`;
      }
    } catch {
      if (current === sequence) {
        status.textContent = "The benchmark could not be loaded. Reload the page to try again.";
      }
    }
  }

  select.addEventListener("change", load);
  const ready = windowRef.CryptoPulseAuthReady || Promise.resolve();
  ready.then(load);
})(window, document);
