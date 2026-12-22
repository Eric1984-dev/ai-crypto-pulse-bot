// Dashboard effects. Pure presentation: a decoding-number effect, a pointer spotlight
// on the glass cards, the clock and the section chips. It never reads or changes dashboard data.
(function dashboardFx(windowRef, documentRef) {
  const reduceMotion = windowRef.matchMedia && windowRef.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // --- decoding numbers --------------------------------------------------------------------
  const GLYPHS = "0123456789";
  const running = new WeakMap();

  function decode(element, finalText) {
    const previous = running.get(element);
    if (previous) {
      windowRef.cancelAnimationFrame(previous);
    }
    const start = windowRef.performance.now();
    const duration = 850;
    const length = finalText.length;
    function frame(now) {
      const progress = Math.min(1, (now - start) / duration);
      let text = "";
      for (let index = 0; index < length; index += 1) {
        const character = finalText[index];
        const settled = progress >= (index + 1) / (length + 1) + 0.12 || progress >= 1;
        text += /\d/.test(character) && !settled ? GLYPHS[Math.floor(Math.random() * 10)] : character;
      }
      element.textContent = text;
      if (progress < 1) {
        running.set(element, windowRef.requestAnimationFrame(frame));
      } else {
        running.delete(element);
        element.textContent = finalText;
        element.dataset.fxText = finalText;
      }
    }
    running.set(element, windowRef.requestAnimationFrame(frame));
  }

  if (!reduceMotion && windowRef.MutationObserver) {
    const observer = new windowRef.MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const element = mutation.target.nodeType === 3 ? mutation.target.parentElement : mutation.target;
        if (!element || !element.matches || !element.matches("[data-dashboard-value]")) {
          continue;
        }
        const text = element.textContent;
        if (text === element.dataset.fxText || !/\d/.test(text) || element.closest("[data-dashboard-list]")) {
          continue;
        }
        if (running.has(element)) {
          continue;
        }
        // The observer fires for our own writes too: those equal the text we are animating towards.
        if (element.dataset.fxTarget === text) {
          continue;
        }
        element.dataset.fxTarget = text;
        decode(element, text);
      }
    });
    for (const element of documentRef.querySelectorAll("[data-dashboard-value]")) {
      observer.observe(element, { childList: true, characterData: true, subtree: true });
    }
  }

  // --- spotlight on glass cards --------------------------------------------------------------
  documentRef.addEventListener("pointermove", (event) => {
    const card = event.target.closest && event.target.closest(".glass, .metric-card, .buy-watch-row");
    if (!card) {
      return;
    }
    const box = card.getBoundingClientRect();
    card.style.setProperty("--mx", `${event.clientX - box.left}px`);
    card.style.setProperty("--my", `${event.clientY - box.top}px`);
  }, { passive: true });

  // --- brain parallax: depth follows the pointer over the brain (CSS applies it to running statuses only) ---
  const brainBox = documentRef.querySelector("[data-agent-brain]");
  if (brainBox && !reduceMotion && windowRef.matchMedia("(hover: hover)").matches) {
    brainBox.addEventListener("pointermove", (event) => {
      const box = brainBox.getBoundingClientRect();
      brainBox.style.setProperty("--tx", (((event.clientX - box.left) / box.width) * 2 - 1).toFixed(3));
      brainBox.style.setProperty("--ty", (((event.clientY - box.top) / box.height) * 2 - 1).toFixed(3));
    }, { passive: true });
    brainBox.addEventListener("pointerleave", () => {
      brainBox.style.setProperty("--tx", "0");
      brainBox.style.setProperty("--ty", "0");
    });
  }

  // --- chart look: no dots, soft grid, readable dates (Chart.js defaults, set before the first chart is drawn) ---
  if (windowRef.Chart && windowRef.Chart.defaults) {
    const defaults = windowRef.Chart.defaults;
    defaults.color = "#78a29d";
    defaults.borderColor = "rgba(130, 255, 235, 0.07)";
    defaults.font.family = "Instrument Sans, system-ui, sans-serif";
    if (defaults.elements && defaults.elements.point) {
      defaults.elements.point.radius = 0;
      defaults.elements.point.hoverRadius = 5;
    }
    if (defaults.elements && defaults.elements.line) {
      defaults.elements.line.borderWidth = 2.5;
      defaults.elements.line.tension = 0.35;
    }
    if (defaults.scale && defaults.scale.ticks) {
      defaults.scale.ticks.maxTicksLimit = 6;
      defaults.scale.ticks.maxRotation = 0;
    }
  }

  // Teal line and fill for the first portfolio, to match the theme (presentation only).
  if (windowRef.Chart && typeof windowRef.Chart.register === "function") {
    windowRef.Chart.register({
      id: "v2Tint",
      beforeUpdate(chart) {
        const first = chart.data.datasets[0];
        if (first) {
          first.borderColor = "#c4a6ff";
          first.pointRadius = 0;
          first.pointHoverRadius = 5;
          first.pointBackgroundColor = "#c4a6ff";
          const xScale = chart.options.scales && chart.options.scales.x;
          if (xScale && xScale.ticks) {
            xScale.ticks.maxTicksLimit = 5;
            xScale.ticks.maxRotation = 0;
          }
          first.backgroundColor = (context) => {
            const area = context.chart.chartArea;
            if (!area) { return "rgba(169, 139, 255, 0.12)"; }
            const gradient = context.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
            gradient.addColorStop(0, "rgba(169, 139, 255, 0.42)");
            gradient.addColorStop(1, "rgba(169, 139, 255, 0)");
            return gradient;
          };
        }
      }
    });
  }

  // --- clock ---------------------------------------------------------------------------------
  const clocks = [...documentRef.querySelectorAll("[data-dashboard-clock]")];
  if (clocks.length) {
    const format = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    const tick = () => { const text = format.format(new Date()); clocks.forEach((clock) => { clock.textContent = text; }); };
    tick();
    windowRef.setInterval(tick, 1000);
  }
  // --- rail: on iPad the first touch opens the labels, the next touch picks an item ----------
  const rail = documentRef.querySelector(".rail");
  if (rail && windowRef.matchMedia) {
    const narrow = windowRef.matchMedia("(min-width: 861px) and (max-width: 1280px)");
    let pointerType = "mouse";
    const setOpen = (open) => rail.classList.toggle("is-expanded", open);
    rail.addEventListener("pointerdown", (event) => { pointerType = event.pointerType || "mouse"; }, true);
    rail.addEventListener("click", (event) => {
      if (!narrow.matches || pointerType !== "touch") return;
      if (!rail.classList.contains("is-expanded")) {
        event.preventDefault();
        setOpen(true);
      }
    }, true);
    documentRef.addEventListener("pointerdown", (event) => {
      if (!rail.contains(event.target)) setOpen(false);
    });
    documentRef.addEventListener("keydown", (event) => { if (event.key === "Escape") setOpen(false); });
  }
}(window, document));
