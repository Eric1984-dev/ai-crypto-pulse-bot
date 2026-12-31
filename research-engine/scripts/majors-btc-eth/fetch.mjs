import fs from "node:fs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const m of ["BTC-EUR", "ETH-EUR"]) {
  for (const [iv, start, ms] of [["1h", Date.UTC(2026, 11, 13, 20), 3600_000], ["15m", Date.UTC(2026, 11, 15, 20), 900_000]]) {
    const r = await fetch(`https://api.bitvavo.com/v2/${m}/candles?interval=${iv}&start=${start}&limit=1440`);
    const rows = await r.json();
    if (!Array.isArray(rows)) { console.log(m, iv, rows); continue; }
    const out = rows.map((x) => [x[0], +x[1], +x[2], +x[3], +x[4], +x[5]]).sort((a, b) => a[0] - b[0]);
    fs.writeFileSync(`data/${m}_${iv}_tail.json`, JSON.stringify(out));
    console.log(m, iv, out.length, new Date(out[0][0]).toISOString(), new Date(out.at(-1)[0]).toISOString());
    await sleep(400);
  }
}
