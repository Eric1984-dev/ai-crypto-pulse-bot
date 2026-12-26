(function attachCryptoPulseFormatters(root, createApi) {
  const api = createApi();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined") {
    root.CryptoPulseFormatters = api;
  }
})(globalThis, function createFormatters() {
  const standardPriceFormat = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const subEuroPriceFormat = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 5
  });
  const microPriceFormat = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 8
  });
  const currencyFormat = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const quantityFormat = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 8 });
  const compactQuantityFormat = new Intl.NumberFormat("en-GB", {
    notation: "compact",
    maximumFractionDigits: 2
  });
  const percentFormat = new Intl.NumberFormat("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const timestampFormats = {
    short: new Intl.DateTimeFormat("en-GB", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "Europe/Brussels"
    }),
    medium: new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Europe/Brussels"
    }),
    time: new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Brussels"
    })
  };

  function createMarketSymbol(documentRef, symbol) {
    const text = typeof symbol === "string" ? symbol.trim() : "";
    const element = documentRef.createElement("span");
    element.textContent = text || "—";
    if (text) {
      element.className = "market-symbol";
    }
    return element;
  }

  function setMarketSymbolText(documentRef, element, text, symbol) {
    const value = typeof text === "string" ? text : String(text ?? "");
    const market = typeof symbol === "string" ? symbol.trim() : "";
    setHighlightedText(documentRef, element, value, market
      ? [{ text: market, className: "market-symbol" }]
      : []);
  }

  function setTradeActionText(documentRef, element, text, action) {
    const side = normalizeTradeSide(action);
    setHighlightedText(documentRef, element, text, side
      ? [{ text: side, className: `trade-action-${side.toLowerCase()}` }]
      : []);
  }

  function setMarketAndTradeText(documentRef, element, text, symbol, action) {
    const markers = [];
    const side = normalizeTradeSide(action);
    const market = typeof symbol === "string" ? symbol.trim() : "";
    if (side) {
      markers.push({
        text: side,
        className: `trade-action-${side.toLowerCase()}`
      });
    }
    if (market) {
      markers.push({ text: market, className: "market-symbol" });
    }
    setHighlightedText(documentRef, element, text, markers);
  }

  // A SELL label is red only when the trade lost money; a profitable (or break-even) sale is green,
  // like the P&L. Without a known result the label keeps its default look.
  function setSellOutcomeTone(element, realizedPnl) {
    const pnl = numericValue(realizedPnl);
    if (!element || !element.children || pnl === null) {
      return;
    }
    for (const child of Array.from(element.children)) {
      if (child && child.className === "trade-action-sell" && child.dataset) {
        child.dataset.valueTone = pnl < 0 ? "negative" : "positive";
      }
    }
  }

  function setTradeDetailsText(documentRef, element, text) {
    setHighlightedText(documentRef, element, text, []);
  }

  function setTradeDetailsTone(documentRef, element, text, markers) {
    setHighlightedText(documentRef, element, text, Array.isArray(markers)
      ? markers.map(({ text: markerText, value }) => {
        const marker = typeof markerText === "string" ? markerText : "";
        const markerIndex = marker ? String(text ?? "").indexOf(marker) : -1;
        return markerIndex < 0
          ? null
          : {
            text: marker,
            start: markerIndex,
            className: marker.toUpperCase() === "SELL" ? "trade-action-sell" : undefined,
            valueTone: toneForValue(value)
          };
      }).filter(Boolean)
      : []);
  }

  function setTradePriceTone(element, text, value) {
    const price = typeof text === "string" ? text : "";
    if (!element || !element.children) {
      return;
    }
    const priceElement = Array.from(element.children).find((child) => child.textContent === price);
    setValueTone(priceElement, value);
  }

  function createTradeActionLabel(documentRef, action) {
    const element = documentRef.createElement("span");
    const side = normalizeTradeSide(action);
    element.textContent = typeof action === "string" ? action.toUpperCase() : "—";
    if (side) {
      element.className = `trade-action-${side.toLowerCase()}`;
    }
    return element;
  }

  function setHighlightedText(documentRef, element, text, markers) {
    const value = typeof text === "string" ? text : String(text ?? "");
    const feeMarkers = Array.from(
      value.matchAll(/\bFees?:\s*-?€[\d,.]+/gi),
      (match) => ({
        text: match[0],
        start: match.index,
        valueTone: "warning"
      })
    );
    const pnlMarkers = Array.from(
      value.matchAll(/\b(?:(?:Net|Total|Realized|Unrealized)\s+)?P&L:?\s*([+-]?)€([\d,]+(?:\.\d+)?)(?:\s*\([+-]?[\d,.]+%\))?/gi),
      (match) => {
        const amount = Number(match[2].replace(/,/g, ""));
        return amount === 0
          ? null
          : {
            text: match[0],
            start: match.index,
            valueTone: match[1] === "-" ? "negative" : "positive"
          };
      }
    ).filter(Boolean);
    const matches = [...markers, ...feeMarkers, ...pnlMarkers].map((marker) => {
      const markerText = typeof marker.text === "string" ? marker.text : "";
      const index = Number.isInteger(marker.start)
        ? marker.start
        : markerText
          ? value.toUpperCase().indexOf(markerText.toUpperCase())
          : -1;
      return index < 0
        ? null
        : { ...marker, index, value: value.slice(index, index + markerText.length) };
    }).filter(Boolean).sort((left, right) => left.index - right.index);

    if (!matches.length) {
      element.textContent = value;
      return;
    }
    if (typeof element.replaceChildren === "function") {
      element.replaceChildren();
    } else {
      element.textContent = "";
    }

    let position = 0;
    for (const match of matches) {
      if (match.index < position) {
        continue;
      }
      element.append(value.slice(position, match.index));
      const highlighted = documentRef.createElement("span");
      if (match.className) {
        highlighted.className = match.className;
      }
      highlighted.textContent = match.value;
      if (match.valueTone) {
        highlighted.dataset.valueTone = match.valueTone;
      }
      element.append(highlighted);
      position = match.index + match.value.length;
    }
    element.append(value.slice(position));
  }

  function normalizeTradeSide(action) {
    const side = typeof action === "string" ? action.toUpperCase() : "";
    return side === "BUY" || side === "SELL" ? side : "";
  }

  function formatPrice(value) {
    const price = numericValue(value);
    if (price === null) {
      return "—";
    }
    if (price < 0.001) {
      return microPriceFormat.format(price);
    }
    return price < 1 ? subEuroPriceFormat.format(price) : standardPriceFormat.format(price);
  }

  function formatQuantity(value) {
    const quantity = numericValue(value);
    if (quantity === null) {
      return "—";
    }
    const absoluteQuantity = Math.abs(quantity);
    if (absoluteQuantity >= 1_000_000) {
      return compactQuantityFormat.format(quantity).replace(/([a-z])$/, (suffix) => suffix.toUpperCase());
    }
    return quantityFormat.format(quantity);
  }

  function formatCurrency(value) {
    const amount = numericValue(value);
    return amount === null ? "—" : currencyFormat.format(amount);
  }

  function setValueTone(element, value) {
    if (!element || !element.dataset) {
      return;
    }
    const amount = numericValue(value);
    const tone = toneForValue(amount);
    if (tone) {
      element.dataset.valueTone = tone;
    } else {
      delete element.dataset.valueTone;
    }
    const card = typeof element.closest === "function"
      ? element.closest(".metric-card")
      : null;
    if (card && card.dataset) {
      if (tone) {
        card.dataset.valueTone = tone;
      } else {
        delete card.dataset.valueTone;
      }
    }
  }

  function toneForValue(value) {
    const amount = numericValue(value);
    return amount === null || amount === 0 ? "" : amount < 0 ? "negative" : "positive";
  }

  function formatSignedCurrency(value) {
    const amount = numericValue(value);
    if (amount === null) {
      return "—";
    }
    return amount > 0 ? `+${currencyFormat.format(amount)}` : currencyFormat.format(amount);
  }

  function formatSignedPercent(value) {
    const percentage = numericValue(value);
    if (percentage === null) {
      return "—";
    }
    const formattedPercentage = `${percentFormat.format(percentage)}%`;
    return percentage > 0 ? `+${formattedPercentage}` : formattedPercentage;
  }

  function getOpenPositionMetrics(position) {
    if (!position || typeof position !== "object") {
      return null;
    }
    const amount = numericValue(position.amount);
    const entryPrice = numericValue(position.entry_price);
    const currentPrice = numericValue(
      position.current_market_price === undefined
        ? position.current_price
        : position.current_market_price
    );
    if (amount === null || amount <= 0 || entryPrice === null || entryPrice <= 0
      || currentPrice === null || currentPrice <= 0) {
      return null;
    }
    const costBasis = finiteAmount(entryPrice * amount);
    const unrealizedPnl = finiteAmount((currentPrice - entryPrice) * amount);
    if (costBasis === null || costBasis <= 0 || unrealizedPnl === null) {
      return null;
    }
    return {
      currentPrice,
      unrealizedPnl,
      unrealizedPnlPercent: unrealizedPnl / costBasis * 100
    };
  }

  // AI Trader shadow mode: what the AI said about this position (recorded only, never executed).
  // Returns { text, tone } or null. tone: positive = AI's call was better than what happened.
  function describeShadowExit(trade) {
    const shadow = trade && typeof trade === "object" ? trade.shadow_exit : null;
    if (!shadow || typeof shadow !== "object") {
      return null;
    }
    const side = String(trade.side).toUpperCase();
    const exitPnl = numericValue(shadow.exitPnlPct);
    const exitPrice = numericValue(shadow.exitPrice);
    const reviews = numericValue(shadow.reviews) || 0;
    const when = shadow.exitAt ? formatTimestamp(shadow.exitAt) : null;
    if (side === "SELL") {
      const metrics = getClosedTradeMetrics(trade);
      if (!when) {
        return { text: `AI would have held: no sell signal in ${reviews} review${reviews === 1 ? "" : "s"}`, tone: "neutral" };
      }
      const quantity = numericValue(trade.quantity);
      const actualPrice = numericValue(trade.price);
      const diff = quantity !== null && exitPrice !== null && actualPrice !== null
        ? finiteAmount((exitPrice - actualPrice) * quantity) : null;
      // The AI's percentage is the price move versus entry (before fees); the realized P&L is after fees.
      const signalPrice = exitPrice === null ? "" : ` at ${formatPrice(exitPrice)}`;
      const afterFees = metrics ? ` (${formatSignedPercent(metrics.realizedPnlPercent)} after fees)` : "";
      const minutes = shadow.exitAt && trade.created_at
        ? Math.round((new Date(trade.created_at) - new Date(shadow.exitAt)) / 60000) : null;
      if (trade.execution_reason === "AI_DECISION" && minutes !== null && minutes >= 0 && minutes <= 20) {
        // The AI's own EXIT call: the engine executes it at its next check.
        const gain = diff === null ? null : -diff;
        let own = `AI's own exit: signalled ${when}${signalPrice} (${formatSignedPercent(exitPnl)} before fees), sold ${minutes} min later at ${formatPrice(actualPrice)}${afterFees}`;
        if (gain !== null) {
          own += gain >= 0
            ? ` · ${formatCurrency(gain)} better than the signal price`
            : ` · ${formatCurrency(-gain)} worse than the signal price`;
        }
        return { text: own, tone: gain === null || gain === 0 ? "neutral" : gain > 0 ? "positive" : "negative" };
      }
      let text = `AI would have sold ${when}${signalPrice} (${formatSignedPercent(exitPnl)} before fees) · actual sale ${formatPrice(actualPrice)}${afterFees}`;
      if (diff !== null) {
        text += diff >= 0
          ? ` · AI price ${formatCurrency(diff)} better`
          : ` · AI price ${formatCurrency(-diff)} worse`;
      }
      return { text, tone: diff === null || diff === 0 ? "neutral" : diff > 0 ? "positive" : "negative" };
    }
    if (side === "BUY" && trade.openPosition) {
      if (shadow.lastVerdict === "EXIT") {
        return { text: `AI would sell now (first signal ${when || "—"} at ${formatSignedPercent(exitPnl)})`, tone: "warning" };
      }
      return { text: `AI would hold (${reviews} review${reviews === 1 ? "" : "s"}, no sell signal now)`, tone: "neutral" };
    }
    return null;
  }

  // Turn-risk measurement: what the price was when the AI first rated a sharp market fall as likely (60+).
  // Recorded only, nothing sells on it. Returns { text, tone } or null when the trade was not measured.
  function describeTurnWarning(trade) {
    const turn = trade && typeof trade === "object" ? trade.turn_warning : null;
    if (!turn || typeof turn !== "object") {
      return null;
    }
    const reviews = numericValue(turn.reviews) || 0;
    const warnPrice = numericValue(turn.warnPrice);
    const when = turn.warnAt ? formatTimestamp(turn.warnAt) : null;
    if (!when || warnPrice === null) {
      const highest = numericValue(turn.maxRisk);
      return { text: `Turn warning: none in ${reviews} review${reviews === 1 ? "" : "s"}${highest === null ? "" : ` (highest risk ${highest}/100)`}`, tone: "neutral" };
    }
    let text = `Turn warning (risk ${numericValue(turn.warnRisk)}/100) ${when}: price then ${formatPrice(warnPrice)}`;
    if (String(trade.side).toUpperCase() !== "SELL") {
      return { text, tone: "warning" };
    }
    const quantity = numericValue(trade.quantity);
    const actualPrice = numericValue(trade.price);
    if (quantity === null || actualPrice === null) {
      return { text, tone: "neutral" };
    }
    // Price difference times quantity; the fee of a sale is about the same either way and is left out.
    const diff = finiteAmount((warnPrice - actualPrice) * quantity);
    text += ` · sold at ${formatPrice(actualPrice)}`;
    if (diff !== null) {
      text += diff >= 0 ? ` · selling at the warning was ${formatCurrency(diff)} better` : ` · selling at the warning was ${formatCurrency(-diff)} worse`;
    }
    return { text, tone: diff === null || diff === 0 ? "neutral" : diff > 0 ? "positive" : "negative" };
  }

  function getClosedTradeMetrics(trade) {
    if (!trade || typeof trade !== "object" || String(trade.side).toUpperCase() !== "SELL") {
      return null;
    }
    const price = numericValue(trade.price);
    const quantity = numericValue(trade.quantity);
    const fees = numericValue(trade.fees);
    const realizedPnl = numericValue(trade.realized_pnl);
    if (price === null || price <= 0 || quantity === null || quantity <= 0
      || fees === null || fees < 0 || realizedPnl === null) {
      return null;
    }
    const grossProceeds = finiteAmount(price * quantity);
    const entryCostBasis = grossProceeds === null
      ? null
      : finiteAmount(grossProceeds - fees - realizedPnl);
    if (entryCostBasis === null || entryCostBasis <= 0) {
      return null;
    }
    return {
      entryPrice: entryCostBasis / quantity,
      exitPrice: price,
      realizedPnl,
      realizedPnlPercent: realizedPnl / entryCostBasis * 100
    };
  }

  function formatTradeValueDetails(trade) {
    if (!trade || typeof trade !== "object") {
      return [];
    }
    const side = typeof trade.side === "string" ? trade.side.toUpperCase() : "";
    const price = numericValue(trade.price);
    const quantity = numericValue(trade.quantity);
    const fees = numericValue(trade.fees);
    const grossAmount = price !== null && quantity !== null
      ? finiteAmount(price * quantity)
      : null;

    if (side === "BUY") {
      const totalCost = grossAmount !== null && fees !== null
        ? finiteAmount(grossAmount + fees)
        : null;
      return [
        `Invested Amount: ${formatCurrency(grossAmount)}`,
        `Fees: ${formatCurrency(fees)}`,
        `Total Cost: ${formatCurrency(totalCost)}`
      ];
    }
    if (side === "SELL") {
      const netProceeds = grossAmount !== null && fees !== null
        ? finiteAmount(grossAmount - fees)
        : null;
      return [
        `Gross Proceeds: ${formatCurrency(grossAmount)}`,
        `Fees: ${formatCurrency(fees)}`,
        `Net Proceeds: ${formatCurrency(netProceeds)}`,
        `Realized P&L: ${formatSignedCurrency(trade.realized_pnl)}`
      ];
    }
    return [];
  }

  function formatTimestamp(value, style = "short") {
    if (!Object.prototype.hasOwnProperty.call(timestampFormats, style)) {
      throw new RangeError("Unsupported timestamp format.");
    }
    const formatter = timestampFormats[style];
    if (value === null || value === undefined || value === "") {
      return "—";
    }
    if (!(value instanceof Date) && typeof value !== "string" && typeof value !== "number") {
      return "—";
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? formatter.format(date) : "—";
  }

  function numericValue(value) {
    if (value === null || value === undefined || value === "") {
      return null;
    }
    const amount = typeof value === "number" ? value : Number(value);
    return Number.isFinite(amount) ? amount : null;
  }

  function finiteAmount(value) {
    return Number.isFinite(value) ? value : null;
  }

  return {
    createMarketSymbol,
    formatCurrency,
    formatPrice,
    formatQuantity,
    formatSignedPercent,
    formatSignedCurrency,
    setValueTone,
    formatTimestamp,
    formatTradeValueDetails,
    getClosedTradeMetrics,
    describeShadowExit,
    describeTurnWarning,
    getOpenPositionMetrics,
    setMarketSymbolText,
    setTradeActionText,
    setMarketAndTradeText,
    setSellOutcomeTone,
    setTradeDetailsText,
    setTradeDetailsTone,
    createTradeActionLabel
  };
});
