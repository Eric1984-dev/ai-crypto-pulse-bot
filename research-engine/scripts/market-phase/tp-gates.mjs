// Research only, nothing is traded (2026-12-29). Which market condition should pause Trend Pullback entries?
// Replays the real engine (../trend-pullback/replay-exits.mjs) once per gate and year, and applies the same gates
// to the live Trend Pullback buys. Needs the breadth files of recovery-study.mjs:
//   BLOCK_DIR=<dir> node recovery-study.mjs && BLOCK_DIR=<dir> node tp-gates.mjs
// Results: docs/reports/MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md
import fs from "node:fs";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
const DIR = process.env.BLOCK_DIR;
const A = (process.env.ARCHIVE || "D:/GIT/Bots/_research-data/bitvavo-candles") + "/";
const REPLAY = fileURLToPath(new URL("../trend-pullback/replay-exits.mjs", import.meta.url));
const WATCH = fileURLToPath(new URL("../ai-trader-sim/watched-markets-2026-12-26.txt", import.meta.url));
const YEARS = { y1: ["q2024-11_to_2025-12-20-15m-all-eur", "2024-12-20", "2025-12-14"], y2: ["q2025-11_to_2026-12-15-15m-all-eur", "2025-12-14", "2026-12-15"] };
const recovering = (d4, m6) => d4 <= 30 && m6 > 0;
const falling = (d4, m6, x = 70) => d4 >= x && m6 < 0;
const GATES = {
  "no gate": () => false,
  "24h>=55 (AI today)": (d4, d24) => d24 >= 55,
  "24h>=60": (d4, d24) => d24 >= 60,
  "24h>=70": (d4, d24) => d24 >= 70,
  "24h>=80": (d4, d24) => d24 >= 80,
  "24h>=55 unless 4h recovering": (d4, d24, m6) => d24 >= 55 && !recovering(d4, m6),
  "24h>=70 unless 4h recovering": (d4, d24, m6) => d24 >= 70 && !recovering(d4, m6),
  "4h>=70 and falling": (d4, d24, m6) => falling(d4, m6),
  "4h>=80 and falling": (d4, d24, m6) => falling(d4, m6, 80),
  "24h>=55 and 4h>=50": (d4, d24) => d24 >= 55 && d4 >= 50,
  "24h>=70 and 4h>=50": (d4, d24) => d24 >= 70 && d4 >= 50,
  "24h>=70 and 4h>30": (d4, d24) => d24 >= 70 && d4 > 30,
  "24h>=70 or 4h falling": (d4, d24, m6) => d24 >= 70 || falling(d4, m6)
};
// Live Trend Pullback buys: [bought (UTC), symbol, 24h down %, 4h down %, 6h median, realized EUR], breadth at the
// buy hour from the Pi database (watched markets, 24h turnover > EUR 300k), queried 2026-12-28.
const LIVE = [["12-19 03", "LISTA", 6, 21, 2.78, 27.71], ["12-19 21", "LISTA", 9, 70, -0.39, 0.23], ["12-20 13", "FARTCOIN", 62, 51, 0.24, -2.84], ["12-20 13", "MMT", 62, 51, 0.24, -3.03], ["12-20 17", "LISTA", 70, 68, -0.15, 0.74], ["12-20 19", "WLD", 40, 30, -0.11, -4.54],
  ...[["PEPE", -4.65], ["ARB", -4.09], ["UNI", -2.71], ["RAY", -4.87], ["PUMP", -4.98], ["ENA", -3.65]].map(([s, p]) => ["12-20 23", s, 84, 91, -1.85, p]),
  ["12-21 02", "LIGHTER", 83, 93, -2.40, -4.62], ["12-21 03", "ETH", 76, 56, -2.04, -3.75], ["12-21 03", "AERO", 76, 56, -2.04, -3.43], ["12-21 08", "ALGO", 78, 46, 0.14, -4.54], ["12-23 14", "CC", 16, 87, -0.64, 13.10]];

const names = Object.keys(GATES);
const jobs = [];
for (const [yn, [dir, from, to]] of Object.entries(YEARS)) {
  const rows = JSON.parse(fs.readFileSync(`${DIR}/breadth-${yn}.json`));
  names.forEach((name, i) => {
    const block = `${DIR}/g${i}-${yn}.json`, out = `${DIR}/g${i}-${yn}-trades.json`;
    fs.writeFileSync(block, JSON.stringify(rows.filter(([, d4, d24, m6]) => GATES[name](d4, d24, m6)).map(([t]) => t)));
    jobs.push({ yn, i, out, env: { ...process.env, BLOCK: block, TRADES_OUT: out, WATCH, DATA_DIR: A + dir, FROM: from + "T00:00:00Z", TO: to + "T00:00:00Z" } });
  });
}
let next = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (next < jobs.length) {
    const job = jobs[next++];
    await new Promise((resolve, reject) => execFile(process.execPath, [REPLAY], { env: job.env, maxBuffer: 1e8 }, (e) => e ? reject(e) : resolve()));
  }
}));

const sum = (a) => a.reduce((s, x) => s + x, 0);
const eur = (x) => (x >= 0 ? "+" : "") + x.toFixed(0);
console.log("gate".padEnd(30), "trades  y1     y2    total  w/o best 3 | quarters better/worse than 24h>=55 | live buys kept, EUR | weekend kept");
const quarters = {};
names.forEach((name, i) => {
  const t = {}; for (const yn of ["y1", "y2"]) t[yn] = JSON.parse(fs.readFileSync(`${DIR}/g${i}-${yn}-trades.json`));
  const all = [...t.y1, ...t.y2];
  const q = {}; for (const x of all) { const d = new Date(x.exitT); const k = d.getUTCFullYear() + "Q" + (1 + Math.floor(d.getUTCMonth() / 3)); q[k] = (q[k] ?? 0) + x.pnl; }
  quarters[name] = q;
  const best3 = sum(all.map((x) => x.pnl).sort((a, b) => b - a).slice(0, 3));
  const kept = LIVE.filter(([, , d24, d4, m6]) => !GATES[name](d4, d24, m6));
  const weekend = kept.filter(([at]) => at >= "12-20 13" && at <= "12-21 08");
  const total = sum(all.map((x) => x.pnl));
  console.log(name.padEnd(30), String(all.length).padStart(5), [eur(sum(t.y1.map((x) => x.pnl))), eur(sum(t.y2.map((x) => x.pnl))), eur(total), eur(total - best3)].map((v) => v.padStart(6)).join(" "),
    "|", `${kept.length}/${LIVE.length}`.padStart(6), eur(sum(kept.map((x) => x[5]))).padStart(5), "|", weekend.length, eur(sum(weekend.map((x) => x[5]))));
});
const keys = [...new Set(Object.values(quarters).flatMap((q) => Object.keys(q)))].sort();
console.log("\nper quarter (EUR)".padEnd(31), keys.join(" "));
for (const name of names) console.log(name.padEnd(30), keys.map((k) => eur(quarters[name][k] ?? 0).padStart(6)).join(" "));
