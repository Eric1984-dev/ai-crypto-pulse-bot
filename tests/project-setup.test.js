const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const zlib = require("node:zlib");
const {
  requiredDirectories,
  requiredPages,
  validateProject
} = require("../scripts/validate-project.js");

const rootDirectory = path.resolve(__dirname, "..");

test("project structure and local references are valid", () => {
  assert.deepEqual(validateProject(), []);
});

test("Vercel runs the build step that injects the runtime API configuration", () => {
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(rootDirectory, "vercel.json"), "utf8"));
  assert.equal(vercelConfig.buildCommand, "npm run build");
  assert.deepEqual(validateProject(), []);
});

test("all required project directories exist", () => {
  for (const directory of requiredDirectories) {
    assert.equal(fs.statSync(path.join(rootDirectory, directory)).isDirectory(), true);
  }
});

test("all required placeholder pages exist", () => {
  for (const page of requiredPages) {
    assert.equal(fs.statSync(path.join(rootDirectory, page)).isFile(), true);
  }
});

test("all pages use a dropdown for their top navigation", () => {
  const protectedPages = ["dashboard.html", "portfolio.html", "scanner.html", "strategies.html", "analytics.html", "recommendations.html", "history.html", "settings.html", "live-guide.html", "begrippen.html", "admin.html"];
  const accountPages = ["login.html", "register.html", "reset-password.html"];

  for (const page of requiredPages) {
    if (page === "dashboard.html") continue; // own rail navigation since the 2026-12-22 redesign
    const html = fs.readFileSync(path.join(rootDirectory, page), "utf8");
    const nav = html.match(/<nav\b[^>]*class="primary-nav"[\s\S]*?<\/nav>/);
    assert.ok(nav, `${page} should have a primary navigation`);
    assert.match(nav[0], /<details class="nav-dropdown">/);
    assert.match(nav[0], /<summary class="nav-trigger">Menu<\/summary>/);
    assert.match(nav[0], /<div class="nav-menu">[\s\S]*<\/div>\s*<\/details>/);

    const menu = nav[0].match(/<div class="nav-menu">([\s\S]*?)<\/div>/);
    assert.ok(menu);
    const menuItems = [...menu[1].matchAll(/<a\b[^>]*>([^<]*)<\/a>/g)]
      .map(([, label]) => label.trim());
    if (accountPages.includes(page)) {
      assert.deepEqual(menuItems, ["Sign In"]);
      assert.match(menu[1], /href="\/login\.html"/);
    } else {
      const expectedLinks = [
        "/dashboard.html",
        "/admin.html",
        "/recommendations.html",
        "/analytics.html",
        "/scanner.html",
        "/strategies.html",
        "/portfolio.html",
        "/settings.html",
        "/live-guide.html",
        "/begrippen.html",
        "/history.html"
      ];
      const expectedItems = [
        "Dashboard",
        "Admin",
        "AI Recommendations",
        "Analytics",
        "Market Scanner",
        "Strategies",
        "Portfolio",
        "Settings",
        "Live Guide",
        "Begrippen",
        "Trade History"
      ];
      if (!protectedPages.includes(page)) {
        expectedLinks.splice(1, 1);
        expectedItems.splice(1, 1);
      }
      assert.deepEqual(menuItems, expectedItems);
      assert.match(
        menu[1],
        /<a data-nav-link href="\/dashboard\.html">Dashboard<\/a>\s*<span class="nav-menu-divider" aria-hidden="true"><\/span>/
      );
      for (const href of expectedLinks) {
        assert.ok(menu[1].includes(`href="${href}"`), `${page} should retain ${href}`);
      }
    }

    if (protectedPages.includes(page)) {
      assert.match(menu[1], /data-auth-logout/);
    }
  }
});

test("all page brands use the shared home-screen icon and link to the dashboard", () => {
  for (const page of requiredPages) {
    if (page === "dashboard.html") continue; // own rail brand since the 2026-12-22 redesign
    const html = fs.readFileSync(path.join(rootDirectory, page), "utf8");
    const brand = html.match(/<a class="brand"[\s\S]*?<\/a>/);
    assert.ok(brand, `${page} should render the shared brand`);
    assert.match(brand[0], /href="\/dashboard\.html"/);
    assert.match(brand[0], /<img class="brand-mark" src="\/assets\/icons\/apple-touch-icon\.png" alt="" aria-hidden="true"><time class="header-clock" data-header-clock hidden><\/time>(?:<span class="brand-name">AI Crypto Bot<\/span> )?<span class="paper-mode-badge">PAPER MODE<\/span>/);
    assert.doesNotMatch(brand[0], />C<\/span>/);
    assert.match(html, /<meta name="apple-mobile-web-app-title" content="AI Crypto Bot">/);
  }
  const icon = fs.readFileSync(path.join(rootDirectory, "assets", "icons", "apple-touch-icon.png"));
  assert.equal(icon.toString("ascii", 1, 4), "PNG");
  assert.equal(icon.readUInt32BE(16), 180);
  assert.equal(icon.readUInt32BE(20), 180);
  assert.equal(icon[24], 8);
  assert.equal(icon[25], 6);
  const imageData = [];
  for (let offset = 8; offset < icon.length;) {
    const length = icon.readUInt32BE(offset);
    const type = icon.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT") imageData.push(icon.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
    if (type === "IEND") break;
  }
  const firstScanline = zlib.inflateSync(Buffer.concat(imageData));
  const background = firstScanline.subarray(1, 4);
  assert.ok(background[2] > background[0], "the home-screen icon background should be blue, not green");
  assert.ok(background[2] >= background[1] * 1.5, "the home-screen icon background should remain distinctly blue");
});

test("all pages enable standalone home-screen app mode", () => {
  const manifest = JSON.parse(fs.readFileSync(
    path.join(rootDirectory, "manifest.webmanifest"),
    "utf8"
  ));
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/dashboard.html");
  assert.equal(manifest.theme_color, "#0e1013");
  assert.equal(manifest.background_color, "#0e1013");
  assert.ok(manifest.icons.some(({ src }) => src === "/assets/icons/apple-touch-icon.png"));
  for (const [size, filename] of [
    [192, "cryptopulse-icon-192.png"],
    [512, "cryptopulse-icon-512.png"]
  ]) {
    assert.ok(manifest.icons.some(({ src, sizes }) =>
      src === `/assets/icons/${filename}` && sizes === `${size}x${size}`));
    const icon = fs.readFileSync(path.join(rootDirectory, "assets", "icons", filename));
    assert.equal(icon.toString("ascii", 1, 4), "PNG");
    assert.equal(icon.readUInt32BE(16), size);
    assert.equal(icon.readUInt32BE(20), size);
  }

  for (const page of requiredPages) {
    const html = fs.readFileSync(path.join(rootDirectory, page), "utf8");
    assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/);
    assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
    assert.match(html, page === "dashboard.html"
      ? /<meta name="theme-color" content="#090613">/
      : /<meta name="theme-color" content="#0e1013">/);
    assert.doesNotMatch(html, /<a\b[^>]*data-nav-link[^>]*target="_blank"/);
  }
});

test("global page layout does not force horizontal overflow on narrow screens", () => {
  const styles = fs.readFileSync(path.join(rootDirectory, "css", "styles.css"), "utf8");
  assert.doesNotMatch(styles, /body\s*\{[^}]*min-width:\s*320px/s);
});

test("shared page theme uses a charcoal background and directional financial colors", () => {
  const styles = fs.readFileSync(path.join(rootDirectory, "css", "styles.css"), "utf8");
  assert.match(styles, /background:\s*#111418;/);
  assert.doesNotMatch(styles, /radial-gradient\(ellipse at 12% 0%,\s*rgb\(91 156 255/);
  assert.match(styles, /--surface:\s*#1b2027;/);
  assert.match(styles, /--surface-raised:\s*#20252d;/);
  assert.match(styles, /--accent:\s*#5b9cff;/);
  assert.match(styles, /\.market-symbol\s*\{[^}]*color:\s*var\(--accent\);/s);
  assert.doesNotMatch(styles, /--market-accent:\s*#dfbd63;/);
  assert.match(styles, /--positive:\s*#34d399;/);
  assert.match(styles, /--negative:\s*#ff6078;/);
  assert.match(styles, /\.brand-mark\s*\{[^}]*0 0 26px rgb\(91 156 255 \/ 20%\)/s);
  assert.doesNotMatch(styles, /#b693df|#70528b|#423052/);
});

test("internal navigation resets to the top on mobile destination loads", () => {
  const source = fs.readFileSync(path.join(rootDirectory, "js", "main.js"), "utf8");
  const storage = new Map();
  const linkListeners = {};
  const dashboardLink = {
    pathname: "/history.html",
    target: "",
    addEventListener(name, callback) {
      linkListeners[name] = callback;
    },
    setAttribute() {}
  };
  const dashboardWindow = {
    location: { pathname: "/dashboard.html" },
    sessionStorage: {
      setItem(key, value) { storage.set(key, value); },
      getItem(key) { return storage.get(key) || null; },
      removeItem(key) { storage.delete(key); }
    },
    addEventListener() {},
    requestAnimationFrame(callback) { callback(); },
    scrollTo() {}
  };
  const createDocument = (links) => ({
    querySelectorAll() { return links; },
    querySelector() { return null; },
    addEventListener() {}
  });
  vm.runInNewContext(source, {
    window: dashboardWindow,
    document: createDocument([dashboardLink])
  });
  linkListeners.click({
    defaultPrevented: false,
    button: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false
  });
  assert.equal(storage.get("cryptopulse:navigation-target"), "/history.html");

  const windowListeners = {};
  const scrollCalls = [];
  const historyWindow = {
    location: { pathname: "/history.html" },
    sessionStorage: dashboardWindow.sessionStorage,
    addEventListener(name, callback) {
      windowListeners[name] = callback;
    },
    requestAnimationFrame(callback) { callback(); },
    scrollTo(...position) { scrollCalls.push(position); }
  };
  vm.runInNewContext(source, {
    window: historyWindow,
    document: createDocument([])
  });
  windowListeners.pageshow();

  assert.deepEqual(scrollCalls, [[0, 0]]);
  assert.equal(storage.has("cryptopulse:navigation-target"), false);
});

test("open navigation dropdown closes on an outside click but stays open for inside clicks", () => {
  const source = fs.readFileSync(path.join(rootDirectory, "js", "main.js"), "utf8");
  const documentListeners = {};
  const inside = {};
  const outside = {};
  const dropdown = {
    open: true,
    contains(target) {
      return target === inside;
    }
  };
  const documentRef = {
    querySelectorAll(selector) {
      return selector === ".nav-dropdown[open]" && dropdown.open ? [dropdown] : [];
    },
    querySelector() {
      return null;
    },
    addEventListener(name, callback) {
      documentListeners[name] = callback;
    }
  };
  const windowRef = {
    location: { pathname: "/dashboard.html" },
    addEventListener() {}
  };

  vm.runInNewContext(source, { window: windowRef, document: documentRef });
  documentListeners.click({ target: inside });
  assert.equal(dropdown.open, true);
  documentListeners.click({ target: outside });
  assert.equal(dropdown.open, false);
});

test("trade history filters start collapsed and the table supports vertical scrolling", () => {
  const historyHtml = fs.readFileSync(path.join(rootDirectory, "history.html"), "utf8");
  const styles = fs.readFileSync(path.join(rootDirectory, "css", "styles.css"), "utf8");

  assert.match(historyHtml, /<details class="history-filter-disclosure">\s*<summary class="history-filter-toggle">Search and filters<\/summary>/);
  assert.doesNotMatch(historyHtml, /<details class="history-filter-disclosure" open>/);
  assert.match(historyHtml, /<form class="history-filters" data-history-filters>/);
  assert.match(styles, /\.history-table-wrap\s*\{[^}]*max-height:\s*min\(60vh,\s*640px\)[^}]*overflow:\s*auto/s);
  assert.match(styles, /\.history-table thead th\s*\{[^}]*position:\s*sticky/s);
});

test("Vercel retains only the dashboard bridge functions and no scheduled jobs", () => {
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(rootDirectory, "vercel.json"), "utf8"));
  assert.equal(Object.prototype.hasOwnProperty.call(vercelConfig, "crons"), false);
  assert.deepEqual(
    fs.readdirSync(path.join(rootDirectory, "api"))
      .filter((name) => /\.(?:mjs|js)$/.test(name))
      .sort(),
    ["auth-session.mjs", "dashboard-data.mjs", "protected-page.mjs"]
  );
  assert.deepEqual(validateProject(), []);
});

test("Vercel serverless function count remains below the 12-function Hobby limit", () => {
  const apiDirectory = path.join(rootDirectory, "api");
  const functionCount = fs.readdirSync(apiDirectory)
    .filter((name) => /\.(?:mjs|js)$/.test(name))
    .length;
  assert.equal(functionCount, 3);
});

test("protected trading pages disclose paper-only mode and initialize the auth guard", () => {
  for (const page of ["dashboard.html", "portfolio.html", "scanner.html", "history.html"]) {
    const html = fs.readFileSync(path.join(rootDirectory, page), "utf8");
    assert.match(html, /class="paper-mode-badge">PAPER MODE<\/span>/);
    assert.match(html, /data-auth-page="protected"/);
    assert.match(html, /\/js\/auth\.js/);
  }
});

test("dashboard uses the header paper-mode badge without the redundant paper-mode banner", () => {
  const html = fs.readFileSync(path.join(rootDirectory, "dashboard.html"), "utf8");

  assert.match(html, /<h1 class="visually-hidden">Dashboard<\/h1>/);
  assert.match(html, /class="paper-mode-badge">PAPER MODE<\/span>/);
  assert.doesNotMatch(html, /PAPER ACTIVE|All amounts are simulated\. This dashboard does not place real orders\./);
  assert.doesNotMatch(html, /Paper portfolio|Je agent, portefeuille en recente activiteit uit Supabase\./);
  assert.doesNotMatch(html, /Status wordt gelezen uit AI_Crypto_Bot_Status|Visualisatie van de actuele status uit AI_Crypto_Bot_Status/);
});

test("application pages use the shared paper-mode header without duplicate notices", () => {
  for (const page of requiredPages) {
    const html = fs.readFileSync(path.join(rootDirectory, page), "utf8");

    assert.match(html, /class="paper-mode-badge">PAPER MODE<\/span>/, `${page} should show the shared mode badge`);
    assert.doesNotMatch(html, /PAPER ACTIVE|class="mode-banner"|class="mode-dot"/, `${page} should not repeat paper-mode messaging`);
  }
});

test("navigation uses a yellow paper-mode badge, blue hover glow, and overlays sticky tables", () => {
  const styles = fs.readFileSync(path.join(rootDirectory, "css", "styles.css"), "utf8");
  const badgeStyles = styles.match(/\.paper-mode-badge\s*\{([^}]+)\}/);
  const badgeDotStyles = styles.match(/\.paper-mode-badge::before\s*\{([^}]+)\}/);
  const menuHoverStyles = styles.match(/\.primary-nav \.nav-menu a:hover\s*\{([^}]+)\}/);
  const headerStyles = styles.match(/\.site-header\s*\{([^}]+)\}/);
  const stickyHeaderStyles = styles.match(/\.history-table thead th\s*\{([^}]+)\}/);

  assert.ok(badgeStyles);
  assert.match(badgeStyles[1], /border:\s*1px solid #9c7435;/);
  assert.match(badgeStyles[1], /color:\s*var\(--warning\);/);
  assert.ok(badgeDotStyles);
  assert.match(badgeDotStyles[1], /background:\s*var\(--warning\);/);
  assert.ok(menuHoverStyles);
  assert.match(menuHoverStyles[1], /box-shadow:\s*inset 0 0 0 1px var\(--accent-border\), 0 0 18px rgb\(91 156 255 \/ 15%\);/);
  assert.ok(headerStyles);
  assert.ok(stickyHeaderStyles);
  const headerZIndex = Number(headerStyles[1].match(/z-index:\s*(\d+)/)[1]);
  const stickyHeaderZIndex = Number(stickyHeaderStyles[1].match(/z-index:\s*(\d+)/)[1]);
  assert.ok(headerZIndex > stickyHeaderZIndex);
});

test("environment template keeps live trading disabled", () => {
  const envExample = fs.readFileSync(path.join(rootDirectory, ".env.example"), "utf8");
  assert.match(envExample, /^ENABLE_LIVE_TRADING=false$/m);
});

test("iPad-only header clock and brand text rules are limited to the touch tablet media query", () => {
  const css = fs.readFileSync(path.join(rootDirectory, "css", "styles.css"), "utf8");
  const query = "@media (min-width: 744px) and (max-width: 1366px) and (hover: none) and (pointer: coarse)";
  assert.match(css, /\.header-clock \{ display: none; \}/);
  assert.ok(css.includes(`${query} {\n  .brand-name { display: none; }`));
  const main = fs.readFileSync(path.join(rootDirectory, "js", "main.js"), "utf8");
  assert.ok(main.includes(query.replace("@media ", "")));
});
