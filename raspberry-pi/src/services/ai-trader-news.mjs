// News headlines kept next to each AI Trader review (measurement only).
//
// The headlines are NOT shown to the model and change no decision: they are stored in the run's
// review_context so that, after a few weeks, a read-only job can test whether coins with a catalyst
// did better than the rest. Every failure here (network, bad XML, timeout) leaves the news out and never
// touches the review. Public RSS feeds only, no key, nothing about the project is sent.

export const NEWS_FEEDS = Object.freeze([
  Object.freeze({ source: "coindesk", url: "https://www.coindesk.com/arc/outboundfeeds/rss/" }),
  Object.freeze({ source: "cointelegraph", url: "https://cointelegraph.com/rss" }),
  Object.freeze({ source: "decrypt", url: "https://decrypt.co/feed" })
]);

export const NEWS_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const MAX_STORED_MATCHES = 40;
const MAX_ITEMS_PER_FEED = 80;

// Names that headlines use instead of the ticker (the biggest coins only; tickers are matched as well).
const NAMES = Object.freeze({
  BTC: ["Bitcoin"], ETH: ["Ethereum", "Ether"], XRP: ["Ripple"], SOL: ["Solana"], ADA: ["Cardano"],
  DOGE: ["Dogecoin"], LINK: ["Chainlink"], AVAX: ["Avalanche"], SUI: ["Sui"], AAVE: ["Aave"],
  HBAR: ["Hedera"], UNI: ["Uniswap"], DOT: ["Polkadot"], NEAR: ["NEAR Protocol"], RENDER: ["Render"],
  FET: ["Fetch.ai"], TAO: ["Bittensor"], ENA: ["Ethena"], ONDO: ["Ondo"], HYPE: ["Hyperliquid"],
  PEPE: ["Pepe"], LTC: ["Litecoin"], TRX: ["Tron"], XLM: ["Stellar"], ALGO: ["Algorand"],
  ARB: ["Arbitrum"], OP: ["Optimism"], INJ: ["Injective"], WLD: ["Worldcoin"], TIA: ["Celestia"],
  SEI: ["Sei Network"], POL: ["Polygon"], ATOM: ["Cosmos"], FIL: ["Filecoin"], SHIB: ["Shiba Inu"]
});

const decode = (text) => String(text ?? "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<[^>]+>/g, " ")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"")
  .replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
  .replace(/\s+/g, " ").trim();

const pick = (block, tag) => {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? decode(match[1]) : "";
};

// RSS 2.0 (<item>) and Atom (<entry>). Items without a title or a readable date are dropped.
export function parseFeed(xml, source) {
  if (typeof xml !== "string" || xml.length === 0) {
    return [];
  }
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];
  const items = [];
  for (const block of blocks.slice(0, MAX_ITEMS_PER_FEED)) {
    const title = pick(block, "title").slice(0, 300);
    const dateText = pick(block, "pubDate") || pick(block, "published") || pick(block, "updated");
    const at = Date.parse(dateText);
    if (!title || !Number.isFinite(at)) {
      continue;
    }
    items.push({ source, title, summary: pick(block, "description").slice(0, 400) || pick(block, "summary").slice(0, 400), publishedAt: new Date(at).toISOString() });
  }
  return items;
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Which watched coins a headline is about. Tickers match in upper case only (so "near" or "one" in a normal
// sentence never counts), three letters or more as a word, two letters only as "(XX)" or "$XX".
export function matchHeadline(item, tickers) {
  const text = `${item.title} ${item.summary ?? ""}`;
  const hits = [];
  for (const ticker of tickers) {
    const via = [];
    const word = ticker.length >= 3 ? new RegExp(`(?<![A-Za-z0-9])\\$?${escapeRegex(ticker)}(?![A-Za-z0-9])`) : new RegExp(`(?:\\(${escapeRegex(ticker)}\\)|\\$${escapeRegex(ticker)}(?![A-Za-z0-9]))`);
    if (word.test(text)) {
      via.push("ticker");
    }
    for (const name of NAMES[ticker] ?? []) {
      if (new RegExp(`(?<![A-Za-z0-9])${escapeRegex(name)}(?![A-Za-z0-9])`).test(item.title)) {
        via.push("name");
        break;
      }
    }
    if (via.length) {
      hits.push({ ticker, via: via[0] });
    }
  }
  return hits;
}

// symbols: ["SOL-EUR", ...] (the liquid watched markets of this review). Returns a plain object for review_context.
export function matchNews(items, symbols, { nowMs }) {
  const tickers = [...new Set((Array.isArray(symbols) ? symbols : []).map((symbol) => String(symbol).split("-")[0]).filter(Boolean))];
  const matched = [];
  for (const item of items) {
    const age = nowMs - Date.parse(item.publishedAt);
    if (!(age >= -5 * 60 * 1000) || age > NEWS_MAX_AGE_MS) {
      continue;
    }
    for (const { ticker, via } of matchHeadline(item, tickers)) {
      matched.push({ symbol: `${ticker}-EUR`, via, source: item.source, title: item.title, publishedAt: item.publishedAt, ageMin: Math.max(0, Math.round(age / 60000)) });
    }
  }
  matched.sort((a, b) => a.ageMin - b.ageMin);
  return matched.slice(0, MAX_STORED_MATCHES);
}

// One collector per service: the feeds are fetched at most every ttlMs and never block a review for longer than timeoutMs.
export function createNewsCollector({ feeds = NEWS_FEEDS, fetchImpl = globalThis.fetch, ttlMs = 10 * 60 * 1000, timeoutMs = 8000, now = () => Date.now() } = {}) {
  let cache = null;
  async function readFeed(feed) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(feed.url, { signal: controller.signal, headers: { "user-agent": "rss-reader/1.0", accept: "application/rss+xml, application/xml, text/xml" } });
      if (!response.ok) {
        return { source: feed.source, ok: false, status: response.status, items: [] };
      }
      const xml = (await response.text()).slice(0, 2_000_000);
      return { source: feed.source, ok: true, items: parseFeed(xml, feed.source) };
    } catch (error) {
      return { source: feed.source, ok: false, error: error?.name === "AbortError" ? "TIMEOUT" : "FETCH_FAILED", items: [] };
    } finally {
      clearTimeout(timer);
    }
  }
  async function load() {
    const nowMs = now();
    if (cache && nowMs - cache.at < ttlMs) {
      return cache;
    }
    const results = await Promise.all(feeds.map(readFeed));
    cache = { at: nowMs, results };
    return cache;
  }
  return {
    // Never throws.
    async collect(symbols) {
      try {
        if (typeof fetchImpl !== "function") {
          return null;
        }
        const loaded = await load();
        const items = loaded.results.flatMap((result) => result.items);
        return {
          fetchedAt: new Date(loaded.at).toISOString(),
          feeds: loaded.results.map(({ source, ok, status = null, error = null, items: list }) => ({ source, ok, items: list.length, status, error })),
          matched: matchNews(items, symbols, { nowMs: now() })
        };
      } catch {
        return null;
      }
    }
  };
}
