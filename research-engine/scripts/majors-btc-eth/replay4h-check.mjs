// 4h candles built from the 1h archive + tail. Same costs and rules as replay.mjs (stop before target in one candle).
import fs from "node:fs";
const ARCH = "D:/GIT/Bots/_research-data/bitvavo-candles/s628-long-12majors-1h-2021-11_to_2026-12";
const HERE = new URL("./data", import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const FEE = 0.0025, SLIP = 0.001, SIZE = 150, H4 = 4 * 3600_000;
function load(m) {
  const mp = new Map(); for (const r of [...JSON.parse(fs.readFileSync(`${ARCH}/${m}_1h.json`)), ...JSON.parse(fs.readFileSync(`${HERE}/${m}_1h_tail.json`))]) mp.set(r[0], r);
  const h = [...mp.values()].sort((a, b) => a[0] - b[0]); const out = []; let cur = null;
  for (const r of h) { const b = Math.floor(r[0] / H4) * H4; if (!cur || cur.t !== b) { if (cur && cur.n === 4) out.push([cur.t, cur.o, cur.h, cur.l, cur.c, cur.v]); cur = { t: b, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], n: 1 }; } else { cur.h = Math.max(cur.h, r[2]); cur.l = Math.min(cur.l, r[3]); cur.c = r[4]; cur.v += r[5]; cur.n++; } }
  return out; // the running (incomplete) bucket is dropped
}
const C = {}; for (const m of ["BTC-EUR", "ETH-EUR"]) { const c = load(m); const cl = c.map((x) => x[4]), hi = c.map((x) => x[2]), vo = c.map((x) => x[5]);
  const sma = (L) => cl.map((_, i) => { if (i < L - 1) return null; let s = 0; for (let k = i - L + 1; k <= i; k++) s += cl[k]; return s / L; });
  const rmax = (L) => hi.map((_, i) => { if (i < L) return null; let q = -Infinity; for (let k = i - L; k < i; k++) q = Math.max(q, hi[k]); return q; });
  const rsi = cl.map(() => null); { let g = 0, l = 0; for (let i = 1; i < cl.length; i++) { const d = cl[i] - cl[i - 1], u = Math.max(d, 0), dn = Math.max(-d, 0); if (i <= 14) { g += u; l += dn; if (i === 14) { g /= 14; l /= 14; rsi[i] = 100 - 100 / (1 + g / (l || 1e-9)); } } else { g = (g * 13 + u) / 14; l = (l * 13 + dn) / 14; rsi[i] = 100 - 100 / (1 + g / (l || 1e-9)); } } }
  const va = vo.map((_, i) => { if (i < 6) return null; let s = 0; for (let k = i - 6; k < i; k++) s += vo[k]; return s / 6; });
  C[m] = { c, cl, vo, rsi, s120: sma(120), s300: sma(300), m6: rmax(6), m18: rmax(18), m42: rmax(42), va }; console.log(m, c.length, new Date(c[0][0]).toISOString().slice(0, 10), new Date(c.at(-1)[0]).toISOString().slice(0, 16)); }
const W = 300;
const S = {
  dip: (d, X, up) => { const s = []; for (let i = W; i < d.c.length; i++) if (d.cl[i] / d.m6[i] - 1 <= -X && d.cl[i - 1] / d.m6[i - 1] - 1 > -X && (!up || d.cl[i] > d.s120[i])) s.push(i); return s; },
  rsi: (d, R, up) => { const s = []; for (let i = W; i < d.c.length; i++) if (d.rsi[i] <= R && d.rsi[i - 1] > R && (!up || d.cl[i] > d.s120[i])) s.push(i); return s; },
  brk: (d, key) => { const s = []; for (let i = W; i < d.c.length; i++) if (d[key][i] && d.cl[i] > d[key][i] && d.vo[i] >= 1.5 * d.va[i] && d.cl[i] > d.s300[i]) s.push(i); return s; },
  rise: (d, X) => { const s = []; for (let i = W; i < d.c.length; i++) if (d.c[i][4] / d.c[i][1] - 1 >= X) s.push(i); return s; },
  all: (d) => { const s = []; for (let i = W; i < d.c.length; i++) s.push(i); return s; }
};
function sim(c, e, { tp, sl, trail, hold }) { const o = c[e][1], entry = o * (1 + SLIP); let stop = o * (1 - sl), peak = o, exit = null, last = Math.min(e + hold - 1, c.length - 1), ex = last; const tpP = tp === null ? null : o * (1 + tp);
  for (let k = e; k <= last; k++) { if (c[k][3] <= stop) { exit = Math.min(stop, c[k][1]) * (1 - SLIP); ex = k; break; } if (tpP !== null && c[k][2] >= tpP) { exit = tpP * (1 - SLIP); ex = k; break; } if (trail) { peak = Math.max(peak, c[k][2]); stop = Math.max(stop, peak * (1 - trail)); } }
  if (exit === null) exit = c[last][4] * (1 - SLIP); return { net: exit / entry - 1 - 2 * FEE, ex, t: c[e][0] }; }
const run = (c, s, ex) => { const tr = []; let free = 0; for (const i of s) { const e = i + 1; if (e >= c.length - 1 || e < free) continue; const r = sim(c, e, ex); tr.push(r); free = r.ex + 1; } return tr; };
const exits = []; for (const tp of [0.03, 0.05, 0.08, 0.12]) for (const sl of [0.03, 0.05, 0.08]) for (const hold of [6, 18, 60]) exits.push({ tp, sl, trail: 0, hold });
for (const t of [0.04, 0.06, 0.1]) for (const hold of [18, 60]) exits.push({ tp: null, sl: t, trail: t, hold });
const fams = [["Dip -3% van 24u-top", (d) => S.dip(d, 0.03, false)], ["Dip -5% van 24u-top", (d) => S.dip(d, 0.05, false)], ["Dip -8% van 24u-top", (d) => S.dip(d, 0.08, false)],
  ["Dip -3% + opwaartse trend", (d) => S.dip(d, 0.03, true)], ["Dip -5% + opwaartse trend", (d) => S.dip(d, 0.05, true)],
  ["RSI(4u)<=30", (d) => S.rsi(d, 30, false)], ["RSI(4u)<=40 + opwaartse trend", (d) => S.rsi(d, 40, true)],
  ["Doorbraak 24u-hoog + volume", (d) => S.brk(d, "m6")], ["Doorbraak 3d-hoog + volume", (d) => S.brk(d, "m18")], ["Doorbraak 7d-hoog + volume", (d) => S.brk(d, "m42")],
  ["Stijgende 4u-candle >=2%", (d) => S.rise(d, 0.02)], ["Stijgende 4u-candle >=3%", (d) => S.rise(d, 0.03)], ["Controle: elke 4u (placebo)", S.all]];
const yr = (t) => new Date(t).getUTCFullYear();
const st = (tr) => { const w = tr.filter((t) => t.net > 0), l = tr.filter((t) => t.net <= 0); const sum = tr.reduce((a, b) => a + b.net, 0);
  return { n: tr.length, avgPct: +(100 * sum / (tr.length || 1)).toFixed(2), win: Math.round(100 * w.length / (tr.length || 1)), avgWin: +(100 * w.reduce((a, b) => a + b.net, 0) / (w.length || 1)).toFixed(1), avgLoss: +(100 * l.reduce((a, b) => a + b.net, 0) / (l.length || 1)).toFixed(1), eur: Math.round(sum * SIZE) }; };
const trendOnly = (d) => { const s = []; for (let i = W; i < d.c.length; i++) if (d.cl[i] > d.s300[i]) s.push(i); return s; };
const cands = [
  ["A: dip -5% (24u-top) + trend", (d) => S.dip(d, 0.05, true), { tp: 0.12, sl: 0.05, trail: 0, hold: 60 }],
  ["B: doorbraak 3d-hoog + volume", (d) => S.brk(d, "m18"), { tp: null, sl: 0.10, trail: 0.10, hold: 60 }],
  ["Controle B-exit: elke 4u boven 50d-gemiddelde", trendOnly, { tp: null, sl: 0.10, trail: 0.10, hold: 60 }],
  ["Controle B-exit: elke 4u", S.all, { tp: null, sl: 0.10, trail: 0.10, hold: 60 }],
  ["Controle A-exit: elke 4u boven 50d-gemiddelde", trendOnly, { tp: 0.12, sl: 0.05, trail: 0, hold: 60 }]
];
for (const [name, g, ex] of cands) {
  console.log("\n" + name, JSON.stringify(ex));
  const rows = [];
  let all = [];
  for (const m of Object.keys(C)) { const tr = run(C[m].c, g(C[m]), ex); all = all.concat(tr); rows.push({ slice: m, ...st(tr) }); }
  rows.push({ slice: "BTC+ETH", ...st(all) });
  for (const y of [2022, 2023, 2024, 2025, 2026]) rows.push({ slice: String(y), ...st(all.filter((t) => yr(t.t) === y)) });
  console.table(rows);
}
// neighbours of A and B: does the result survive small changes?
const nb = [];
for (const [name, g, base] of [["A", (X) => (d) => S.dip(d, X, true), [0.04, 0.05, 0.06]], ["B", (L) => (d) => S.brk(d, L), ["m6", "m18", "m42"]]]) for (const p of base) for (const sl of [0.04, 0.05, 0.06, 0.08, 0.10]) for (const hold of [18, 60]) {
  const ex = name === "A" ? { tp: 0.12, sl, trail: 0, hold } : { tp: null, sl, trail: sl, hold }; let all = []; for (const m of Object.keys(C)) all = all.concat(run(C[m].c, g(p)(C[m]), ex)); nb.push({ fam: name, param: p, sl, hold: hold * 4 + "h", ...st(all) }); }
console.table(nb);
// what is the signal doing right now: last 8 signals of A and B and open state
for (const m of Object.keys(C)) { const d = C[m]; const a = S.dip(d, 0.05, true).slice(-3), b = S.brk(d, "m18").slice(-3); console.log(m, "last A signals", a.map((i) => new Date(d.c[i][0]).toISOString().slice(0, 13)).join(", "), "| last B signals", b.map((i) => new Date(d.c[i][0]).toISOString().slice(0, 13)).join(", "), "| above 50d avg now:", d.cl.at(-1) > d.s300.at(-1)); }
