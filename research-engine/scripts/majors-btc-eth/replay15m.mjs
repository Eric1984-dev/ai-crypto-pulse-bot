// Same costs, 15m candles 2024-09 -> now: intraday peaks and troughs of BTC-EUR and ETH-EUR.
import fs from "node:fs";
const ROOT = "D:/GIT/Bots/_research-data/bitvavo-candles";
const HERE = new URL("./data", import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const FEE = 0.0025, SLIP = 0.001, SIZE = 150, Q = 900_000;
function load(m) {
  const mp = new Map();
  for (const p of [`${ROOT}/q2024-11_to_2025-12-20-15m-all-eur/${m}_15m.json`, `${ROOT}/q2025-11_to_2026-12-15-15m-all-eur/${m}_15m.json`, `${HERE}/${m}_15m_tail.json`])
    for (const r of JSON.parse(fs.readFileSync(p, "utf8"))) mp.set(r[0], r);
  const a = [...mp.values()].sort((x, y) => x[0] - y[0]); return a.slice(0, -1);
}
const C = {}; for (const m of ["BTC-EUR", "ETH-EUR"]) { C[m] = load(m); console.log(m, C[m].length, new Date(C[m][0][0]).toISOString().slice(0, 10), new Date(C[m].at(-1)[0]).toISOString().slice(0, 16)); }
const roll = (h, i, L) => { let m = -Infinity; for (let k = i - L; k < i; k++) m = Math.max(m, h[k]); return m; };
const sig = (c, kind, X) => { const s = []; const hi = c.map((r) => r[2]); for (let i = 200; i < c.length - 2; i++) { if (c[i + 1][0] - c[i][0] !== Q) continue;
  if (kind === "dip") { const mx = roll(hi, i, 16); if (c[i][4] / mx - 1 <= -X && c[i - 1][4] / roll(hi, i - 1, 16) - 1 > -X) s.push(i); }
  else if (kind === "rise") { if (c[i][4] / c[i][1] - 1 >= X) s.push(i); }
  else s.push(i); } return s; };
function sim(c, e, { tp, sl, hold }) { const o = c[e][1], entry = o * (1 + SLIP), stop = o * (1 - sl), tpP = o * (1 + tp); let exit = null, last = Math.min(e + hold - 1, c.length - 1), ex = last;
  for (let k = e; k <= last; k++) { if (c[k][3] <= stop) { exit = Math.min(stop, c[k][1]) * (1 - SLIP); ex = k; break; } if (c[k][2] >= tpP) { exit = tpP * (1 - SLIP); ex = k; break; } }
  if (exit === null) exit = c[last][4] * (1 - SLIP); return { net: exit / entry - 1 - 2 * FEE, ex, t: c[e][0] }; }
const run = (c, s, ex) => { const tr = []; let free = 0; for (const i of s) { const e = i + 1; if (e < free) continue; const r = sim(c, e, ex); tr.push(r); free = r.ex + 1; } return tr; };
const exits = []; for (const tp of [0.015, 0.02, 0.03]) for (const sl of [0.015, 0.02, 0.03]) for (const hold of [16, 48, 96]) exits.push({ tp, sl, hold });
const fams = [["Dip -1% van 4u-top", "dip", 0.01], ["Dip -1,5% van 4u-top", "dip", 0.015], ["Dip -2% van 4u-top", "dip", 0.02], ["Dip -3% van 4u-top", "dip", 0.03], ["15m-stijging >=1%", "rise", 0.01], ["Controle: elke 15m (placebo)", "all", 0]];
const SPLIT = Date.UTC(2026, 0, 1);
const rows = [];
for (const [name, kind, X] of fams) {
  const cand = exits.map((ex) => { let all = []; for (const m of Object.keys(C)) all = all.concat(run(C[m], sig(C[m], kind, X), ex)); const f = (t) => ({ n: t.length, avg: t.reduce((a, b) => a + b.net, 0) / (t.length || 1), eur: t.reduce((a, b) => a + b.net, 0) * SIZE }); return { ex, all: f(all), tr: f(all.filter((t) => t.t < SPLIT)), te: f(all.filter((t) => t.t >= SPLIT)) }; });
  const best = [...cand].sort((a, b) => b.all.avg - a.all.avg)[0], pick = [...cand].filter((x) => x.tr.n >= 30).sort((a, b) => b.tr.avg - a.tr.avg)[0];
  rows.push({ family: name, positiveOfN: `${cand.filter((x) => x.all.eur > 0).length}/${cand.length}`, bestAvgPct: +(100 * best.all.avg).toFixed(2), bestN: best.all.n, bestEur: Math.round(best.all.eur),
    trainPickTrainPct: pick ? +(100 * pick.tr.avg).toFixed(2) : null, testPct: pick ? +(100 * pick.te.avg).toFixed(2) : null, testN: pick?.te.n, testEur: pick ? Math.round(pick.te.eur) : null });
}
console.table(rows);
