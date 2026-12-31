import fs from "node:fs";
const ARCH = "D:/GIT/Bots/_research-data/bitvavo-candles/s628-long-12majors-1h-2021-11_to_2026-12";
const load = (m) => { const a = JSON.parse(fs.readFileSync(`${ARCH}/${m}_1h.json`)); const t = JSON.parse(fs.readFileSync(`data/${m}_1h_tail.json`)); const mp = new Map(); for (const r of [...a, ...t]) mp.set(r[0], r); return [...mp.values()].sort((x, y) => x[0] - y[0]); };
const COST = 0.007;
for (const m of ["BTC-EUR", "ETH-EUR"]) {
  const h = load(m), n = h.length, last = h.at(-1)[4];
  const lowIdx = (from) => { let k = n - 1, best = n - 1; for (; k >= n - from; k--) if (h[k][3] < h[best][3]) best = k; return best; };
  const l4 = lowIdx(96), l7 = lowIdx(168), l30 = lowIdx(720);
  const hi30 = Math.max(...h.slice(-720).map((x) => x[2])), hi7 = Math.max(...h.slice(-168).map((x) => x[2]));
  const yStart = h.find((x) => new Date(x[0]).getUTCFullYear() === 2026)[1], peak = Math.max(...h.map((x) => x[2]));
  console.log(`\n${m} now ${last} (${new Date(h.at(-1)[0]).toISOString().slice(0, 16)}Z)`);
  for (const [lbl, k] of [["4d low", l4], ["7d low", l7], ["30d low", l30]]) console.log(`  from ${lbl} ${h[k][3]} (${new Date(h[k][0]).toISOString().slice(5, 13)}): +${((last / h[k][3] - 1) * 100).toFixed(1)}%`);
  console.log(`  vs 7d high ${hi7} ${((last / hi7 - 1) * 100).toFixed(1)}%, 30d high ${hi30} ${((last / hi30 - 1) * 100).toFixed(1)}%; vs 2026-01-01 open ${((last / yStart - 1) * 100).toFixed(0)}%; vs all-time high in data ${peak.toFixed(0)} ${((last / peak - 1) * 100).toFixed(0)}%`);
  // event study: rise over past 96h >= X% (non-overlapping, one event per 72h); forward return after 24/72/168h
  const res = {};
  for (const X of [0.05, 0.07, 0.09]) {
    const fw = { 24: [], 72: [], 168: [] }; let free = 0;
    for (let i = 96; i < n - 168; i++) { if (i < free) continue; const rise = h[i][4] / h[i - 96][4] - 1; if (rise >= X) { for (const H of [24, 72, 168]) fw[H].push(h[i + H][4] / h[i][4] - 1); free = i + 72; } }
    res[X] = fw;
  }
  const base = { 24: [], 72: [], 168: [] }; for (let i = 96; i < n - 168; i += 24) for (const H of [24, 72, 168]) base[H].push(h[i + H][4] / h[i][4] - 1);
  const st = (a) => { const s = [...a].sort((x, y) => x - y); return { n: a.length, mean: +(100 * a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), median: +(100 * s[Math.floor(s.length / 2)]).toFixed(2), up: +(100 * a.filter((x) => x > 0).length / a.length).toFixed(0) }; };
  const rowsOut = [];
  for (const H of [24, 72, 168]) { rowsOut.push({ filter: "alle dagen", horizon: H + "h", ...st(base[H]) }); for (const X of [0.05, 0.07, 0.09]) rowsOut.push({ filter: `na +${X * 100}% in 4 dagen`, horizon: H + "h", ...st(res[X][H]) }); }
  console.table(rowsOut);
}
