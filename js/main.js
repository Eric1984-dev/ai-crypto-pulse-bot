const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";
const currentPage = currentPath === "/"
  ? "/index.html"
  : currentPath.endsWith(".html")
    ? currentPath
    : `${currentPath}.html`;
const navigationScrollKey = "cryptopulse:navigation-target";

for (const link of document.querySelectorAll("[data-nav-link]")) {
  if (link.pathname === currentPage) {
    link.setAttribute("aria-current", "page");
  }
  link.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || (link.target && link.target !== "_self")) {
      return;
    }

    const targetPath = link.pathname.replace(/\/+$/, "") || "/";
    if (targetPath === currentPage) {
      event.preventDefault();
      const dropdown = link.closest(".nav-dropdown");
      if (dropdown) {
        dropdown.open = false;
      }
      window.scrollTo(0, 0);
      return;
    }
    try {
      window.sessionStorage.setItem(navigationScrollKey, targetPath);
    } catch {
      return;
    }
  });
}

document.addEventListener("click", (event) => {
  for (const dropdown of document.querySelectorAll(".nav-dropdown[open]")) {
    if (!dropdown.contains(event.target)) {
      dropdown.open = false;
    }
  }
});

window.addEventListener("pageshow", () => {
  let targetPath;
  try {
    targetPath = window.sessionStorage.getItem(navigationScrollKey);
    window.sessionStorage.removeItem(navigationScrollKey);
  } catch {
    return;
  }
  if (targetPath !== currentPage) {
    return;
  }
  window.requestAnimationFrame(() => window.scrollTo(0, 0));
});

const currentYear = document.querySelector("[data-current-year]");
if (currentYear) {
  currentYear.textContent = String(new Date().getFullYear());
}

// iPad only: a large clock in the header. The element stays hidden by CSS everywhere else, and the
// timer only runs while the tablet media query matches.
const headerClock = document.querySelector("[data-header-clock]");
if (headerClock && typeof window.matchMedia === "function") {
  const tabletQuery = window.matchMedia("(min-width: 744px) and (max-width: 1366px) and (hover: none) and (pointer: coarse)");
  const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  let clockTimer = null;

  const tickClock = () => {
    const now = new Date();
    headerClock.textContent = timeFormat.format(now);
    headerClock.dateTime = now.toISOString();
  };
  const syncClock = () => {
    window.clearInterval(clockTimer);
    clockTimer = null;
    headerClock.hidden = !tabletQuery.matches;
    if (tabletQuery.matches) {
      tickClock();
      clockTimer = window.setInterval(tickClock, 1000);
    }
  };

  tabletQuery.addEventListener("change", syncClock);
  syncClock();
}
