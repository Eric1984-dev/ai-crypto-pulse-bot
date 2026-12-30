import assert from "node:assert/strict";
import test from "node:test";
import { createNewsCollector, matchHeadline, matchNews, parseFeed } from "../src/services/ai-trader-news.mjs";

const NOW = Date.parse("2026-12-30T12:00:00Z");
const RSS = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[Solana (SOL) ETF filing expected &amp; priced in]]></title><description>Short text</description><pubDate>Wed, 30 Dec 2026 11:30:00 GMT</pubDate></item>
<item><title>Why you should be near a decision on one thing</title><pubDate>Wed, 30 Dec 2026 11:00:00 GMT</pubDate></item>
<item><title>Old item about Bitcoin</title><pubDate>Tue, 29 Dec 2026 01:00:00 GMT</pubDate></item>
<item><title>Item without a date</title></item>
<item><title>$AAVE listing news</title><pubDate>Wed, 30 Dec 2026 11:50:00 GMT</pubDate></item>
</channel></rss>`;

test("an RSS feed is parsed and items without a readable date are dropped", () => {
  const items = parseFeed(RSS, "demo");
  assert.equal(items.length, 4);
  assert.equal(items[0].title, "Solana (SOL) ETF filing expected & priced in");
  assert.equal(parseFeed("not xml", "demo").length, 0);
  assert.equal(parseFeed(null, "demo").length, 0);
});

test("headlines match upper-case tickers and a few names, and only fresh items count", () => {
  const items = parseFeed(RSS, "demo");
  const matched = matchNews(items, ["SOL-EUR", "NEAR-EUR", "ONE-EUR", "AAVE-EUR", "BTC-EUR"], { nowMs: NOW });
  assert.deepEqual(matched.map((m) => m.symbol).sort(), ["AAVE-EUR", "SOL-EUR"]);
  assert.equal(matched.find((m) => m.symbol === "SOL-EUR").ageMin, 30);
  // two-letter tickers need brackets or a dollar sign
  assert.deepEqual(matchHeadline({ title: "We hope to see OP rise" }, ["OP"]), []);
  assert.equal(matchHeadline({ title: "Optimism (OP) upgrade" }, ["OP"]).length, 1);
  assert.equal(matchHeadline({ title: "Bitcoin falls" }, ["BTC"])[0].via, "name");
});

test("the collector caches, survives a failing feed and never throws", async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    if (url.includes("bad")) {
      throw new Error("down");
    }
    return { ok: true, status: 200, text: async () => RSS };
  };
  const collector = createNewsCollector({ feeds: [{ source: "good", url: "https://good.test/rss" }, { source: "bad", url: "https://bad.test/rss" }], fetchImpl, now: () => NOW });
  const first = await collector.collect(["SOL-EUR"]);
  assert.deepEqual(first.feeds.map((f) => [f.source, f.ok]), [["good", true], ["bad", false]]);
  assert.equal(first.matched.length, 1);
  await collector.collect(["SOL-EUR"]);
  assert.equal(calls, 2);
  const none = createNewsCollector({ fetchImpl: null });
  assert.equal(await none.collect(["SOL-EUR"]), null);
});
