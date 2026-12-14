// Usage: node fetch-data.mjs <dataDir> [endIso] [days]
// Downloads public Bitvavo 15-minute candles for every EUR market (no credentials) plus the
// current order book (_book.json, used for the spread of each market). Output per market:
// <MARKET>_15m.json = [[timeMs, open, high, low, close, volume], ...] ascending.
import fs from "node:fs";

const out = (process.argv[2] || "").replace(/\\/g, "/").replace(/\/?$/, "/");
if (out === "/") {
  console.error("Usage: node fetch-data.mjs <dataDir> [endIso] [days]");
  process.exit(1);
}
const END = process.argv[3] ? Date.parse(process.argv[3]) : Date.now();
const DAYS = Number(process.argv[4] || 400);
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(url) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await fetch(url).catch(() => null);
    if (response?.status === 429 || !response?.ok) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    return response.json();
  }
  throw new Error(`fetch failed ${url}`);
}

const book = await get("https://api.bitvavo.com/v2/ticker/book");
fs.writeFileSync(out + "_book.json", JSON.stringify(book));
const markets = book.map(({ market }) => market).filter((market) => /-EUR$/.test(market)).sort();
for (const market of markets) {
  const rows = new Map();
  let end = END;
  while (end > END - DAYS * 86400e3) {
    const batch = await get(`https://api.bitvavo.com/v2/${market}/candles?interval=15m&limit=1440&end=${end}`);
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const candle of batch) rows.set(candle[0], candle.slice(0, 6).map(Number));
    if (batch.length < 1440) break;
    end = Math.min(...batch.map((candle) => candle[0])) - 1;
    await sleep(80);
  }
  const sorted = [...rows.values()].sort((a, b) => a[0] - b[0]);
  fs.writeFileSync(`${out}${market}_15m.json`, JSON.stringify(sorted));
  console.log(market, sorted.length);
}
