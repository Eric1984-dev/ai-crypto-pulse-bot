import fs from "node:fs";
const ARCH = "D:/GIT/Bots/_research-data/bitvavo-candles/s628-long-12majors-1h-2021-11_to_2026-12";
const load1h = (m) => { const a = JSON.parse(fs.readFileSync(`${ARCH}/${m}_1h.json`)); const t = JSON.parse(fs.readFileSync(`data/${m}_1h_tail.json`)).slice(0, -1); const mp = new Map(); for (const r of [...a, ...t]) mp.set(r[0], r); return [...mp.values()].sort((x, y) => x[0] - y[0]); };
const t15 = (m) => JSON.parse(fs.readFileSync(`data/${m}_15m_tail.json`));
const COST = 0.007;
function zigzag(prices, th) { // alternating swings of at least th (fraction), long-only capture = sum of up-swings
  let up = 0, ups = 0, downs = 0, lo = prices[0], hi = prices[0], dir = 0, capture = 0, net = 0;
  let pivotLo = prices[0], pivotHi = prices[0];
  for (const p of prices) {
    if (dir >= 0) { if (p > pivotHi) pivotHi = p; if (p <= pivotHi * (1 - th)) { if (dir === 0 || true) { if (pivotLo && pivotHi / pivotLo - 1 >= th && dir === 1) { ups++; capture += pivotHi / pivotLo - 1; net += pivotHi / pivotLo - 1 - COST; } } dir = -1; pivotLo = p; } }
    else { if (p < pivotLo) pivotLo = p; if (p >= pivotLo * (1 + th)) { downs++; dir = 1; pivotHi = p; } }
  }
  return { upSwings: ups, downSwings: downs, grossUpCapture: capture, netUpCapture: net };
}
for (const m of ["BTC-EUR", "ETH-EUR"]) {
  const h = load1h(m), s = t15(m);
  const days = {}; for (const r of h) { const d = new Date(r[0]).toISOString().slice(0, 10); (days[d] ??= []).push(r); }
  const dkeys = Object.keys(days).sort();
  const range = (d) => { const r = days[d]; const hi = Math.max(...r.map((x) => x[2])), lo = Math.min(...r.map((x) => x[3])); return (hi / lo - 1) * 100; };
  const last7 = dkeys.slice(-8, -1), prev = dkeys.slice(0, -8);
  const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
  const r7 = last7.map(range);
  const hist = prev.filter((d) => days[d].length === 24).map(range);
  const yr = (y) => med(prev.filter((d) => d.startsWith(y) && days[d].length === 24).map(range));
  console.log(`\n== ${m}: last 7 full days ${last7[0]}..${last7.at(-1)}`);
  console.log("daily high-low range % per day:", r7.map((x) => x.toFixed(1)).join(" "), "| avg", (r7.reduce((a, b) => a + b, 0) / 7).toFixed(2), "| history median", med(hist).toFixed(2), "| by year median:", ["2022", "2023", "2024", "2025", "2026"].map((y) => y + ":" + yr(y).toFixed(1)).join(" "));
  const wk = h.filter((r) => r[0] >= Date.UTC(2026, 11, 24) && r[0] < Date.UTC(2026, 11, 31));
  const first = wk[0][1], lastc = wk.at(-1)[4];
  console.log(`week open ${first.toFixed(0)} close ${lastc.toFixed(0)} (${((lastc / first - 1) * 100).toFixed(1)}%), high ${Math.max(...wk.map((x) => x[2])).toFixed(0)} low ${Math.min(...wk.map((x) => x[3])).toFixed(0)}`);
  const prices15 = s.filter((r) => r[0] >= Date.UTC(2026, 11, 24)).map((r) => r[4]);
  for (const th of [0.02, 0.03, 0.04]) { const z = zigzag(prices15, th); console.log(`swings >=${th * 100}% (15m closes, last 7d): up ${z.upSwings} down ${z.downSwings}; HINDSIGHT perfect long-only capture gross ${(z.grossUpCapture * 100).toFixed(1)}% net of 0.7% costs ${(z.netUpCapture * 100).toFixed(1)}% = EUR ${(z.netUpCapture * 150).toFixed(1)} per 150 (no real strategy can know the turning points)`); }
}
// the 12 blocked BTC signals of 2026-12-28 02:02-02:55 UTC (Trend Pullback): what would have happened
const h = load1h("BTC-EUR"); const e = h.findIndex((r) => r[0] >= Date.UTC(2026, 11, 28, 3));
const entry = h[e][1] * 1.001; let peak = entry, ex = null;
for (let k = e; k < Math.min(e + 144, h.length); k++) { if (h[k][3] <= entry * 0.94) { ex = [k, entry * 0.94]; break; } peak = Math.max(peak, h[k][2]); const gain = peak / entry - 1; const trail = gain >= 0.10 ? 0.025 : gain >= 0.06 ? 0.03 : 0.04; if (h[k][3] <= peak * (1 - trail) && k > e) { ex = [k, Math.max(peak * (1 - trail), 0) ]; break; } }
console.log("\nBTC 2026-12-28 03:00 entry", entry.toFixed(0), "highest since", peak.toFixed(0), `(${((peak / entry - 1) * 100).toFixed(1)}%)`, ex ? `Trend Pullback-style exit at ${new Date(h[ex[0]][0]).toISOString().slice(0, 13)} price ${ex[1].toFixed(0)} = ${((ex[1] * 0.999 / entry - 1 - 0.005) * 100).toFixed(2)}% net, EUR ${((ex[1] * 0.999 / entry - 1 - 0.005) * 150).toFixed(2)}` : "still open: price now " + h.at(-1)[4]);
