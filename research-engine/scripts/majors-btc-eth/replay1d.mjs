// Daily candles 2019 -> 2026-12-25 (archive daily-all-eur). Same costs; stop before target inside a candle. Trades per coin do not overlap.
import fs from "node:fs";
const FEE = 0.0025, SLIP = 0.001, SIZE = 150, W = 200;
const load = (m) => JSON.parse(fs.readFileSync(`D:/GIT/Bots/_research-data/bitvavo-candles/daily-all-eur/${m}_1d.json`)).filter((r) => r[0] < Date.UTC(2026, 11, 26));
const C = {}; for (const m of ["BTC-EUR", "ETH-EUR"]) { const c = load(m); const cl = c.map((x) => x[4]), hi = c.map((x) => x[2]), vo = c.map((x) => x[5]);
  const sma = (L) => cl.map((_, i) => { if (i < L - 1) return null; let s = 0; for (let k = i - L + 1; k <= i; k++) s += cl[k]; return s / L; });
  const rmax = (L) => hi.map((_, i) => { if (i < L) return null; let q = -Infinity; for (let k = i - L; k < i; k++) q = Math.max(q, hi[k]); return q; });
  const rsi = cl.map(() => null); { let g = 0, l = 0; for (let i = 1; i < cl.length; i++) { const d = cl[i] - cl[i - 1], u = Math.max(d, 0), dn = Math.max(-d, 0); if (i <= 14) { g += u; l += dn; if (i === 14) { g /= 14; l /= 14; rsi[i] = 100 - 100 / (1 + g / (l || 1e-9)); } } else { g = (g * 13 + u) / 14; l = (l * 13 + dn) / 14; rsi[i] = 100 - 100 / (1 + g / (l || 1e-9)); } } }
  const va = vo.map((_, i) => { if (i < 20) return null; let s = 0; for (let k = i - 20; k < i; k++) s += vo[k]; return s / 20; });
  C[m] = { c, cl, vo, rsi, s100: sma(100), s200: sma(200), m7: rmax(7), m20: rmax(20), m55: rmax(55), va };
  console.log(m, c.length, new Date(c[0][0]).toISOString().slice(0, 10), new Date(c.at(-1)[0]).toISOString().slice(0, 10)); }
const S = {
  dip: (d, X, up) => { const s = []; for (let i = W; i < d.c.length; i++) if (d.cl[i] / d.m7[i] - 1 <= -X && d.cl[i - 1] / d.m7[i - 1] - 1 > -X && (!up || d.cl[i] > d.s100[i])) s.push(i); return s; },
  rsi: (d, R, up) => { const s = []; for (let i = W; i < d.c.length; i++) if (d.rsi[i] <= R && d.rsi[i - 1] > R && (!up || d.cl[i] > d.s100[i])) s.push(i); return s; },
  brk: (d, key, vol) => { const s = []; for (let i = W; i < d.c.length; i++) if (d[key][i] && d.cl[i] > d[key][i] && (!vol || d.vo[i] >= 1.5 * d.va[i]) && d.cl[i] > d.s100[i]) s.push(i); return s; },
  rise: (d, X) => { const s = []; for (let i = W; i < d.c.length; i++) if (d.c[i][4] / d.c[i][1] - 1 >= X) s.push(i); return s; },
  trend: (d) => { const s = []; for (let i = W; i < d.c.length; i++) if (d.cl[i] > d.s100[i] && d.cl[i - 1] <= d.s100[i - 1]) s.push(i); return s; },
  all: (d) => { const s = []; for (let i = W; i < d.c.length; i++) s.push(i); return s; },
  up: (d) => { const s = []; for (let i = W; i < d.c.length; i++) if (d.cl[i] > d.s100[i]) s.push(i); return s; }
};
function sim(c, e, { tp, sl, trail, hold }) { const o = c[e][1], entry = o * (1 + SLIP); let stop = o * (1 - sl), peak = o, exit = null, last = Math.min(e + hold - 1, c.length - 1), ex = last; const tpP = tp === null ? null : o * (1 + tp);
  for (let k = e; k <= last; k++) { if (c[k][3] <= stop) { exit = Math.min(stop, c[k][1]) * (1 - SLIP); ex = k; break; } if (tpP !== null && c[k][2] >= tpP) { exit = tpP * (1 - SLIP); ex = k; break; } if (trail) { peak = Math.max(peak, c[k][2]); stop = Math.max(stop, peak * (1 - trail)); } }
  if (exit === null) exit = c[last][4] * (1 - SLIP); return { net: exit / entry - 1 - 2 * FEE, ex, t: c[e][0] }; }
const run = (c, s, ex) => { const tr = []; let free = 0; for (const i of s) { const e = i + 1; if (e >= c.length - 1 || e < free) continue; const r = sim(c, e, ex); tr.push(r); free = r.ex + 1; } return tr; };
const exits = []; for (const tp of [0.1, 0.2]) for (const sl of [0.05, 0.08, 0.12]) for (const hold of [10, 30, 90]) exits.push({ tp, sl, trail: 0, hold });
for (const t of [0.08, 0.12, 0.2]) for (const hold of [30, 90, 180]) exits.push({ tp: null, sl: t, trail: t, hold });
const fams = [["Dip -5% van 7d-top", (d) => S.dip(d, 0.05, false)], ["Dip -8% van 7d-top", (d) => S.dip(d, 0.08, false)], ["Dip -12% van 7d-top", (d) => S.dip(d, 0.12, false)],
  ["Dip -5% + boven 100d-gemiddelde", (d) => S.dip(d, 0.05, true)], ["Dip -8% + boven 100d-gemiddelde", (d) => S.dip(d, 0.08, true)],
  ["RSI(dag)<=30", (d) => S.rsi(d, 30, false)], ["RSI(dag)<=40 + trend", (d) => S.rsi(d, 40, true)],
  ["Doorbraak 20d-hoog (+trend)", (d) => S.brk(d, "m20", false)], ["Doorbraak 20d-hoog + volume", (d) => S.brk(d, "m20", true)], ["Doorbraak 55d-hoog (+trend)", (d) => S.brk(d, "m55", false)],
  ["Stijgende dag >=4%", (d) => S.rise(d, 0.04)], ["Stijgende dag >=6%", (d) => S.rise(d, 0.06)],
  ["Koers kruist boven 100d-gemiddelde", S.trend],
  ["Controle: elke dag boven 100d-gem.", S.up], ["Controle: elke dag (placebo)", S.all]];
const SPLIT = Date.UTC(2024, 0, 1), yr = (t) => new Date(t).getUTCFullYear();
const f = (t) => ({ n: t.length, avg: t.reduce((a, b) => a + b.net, 0) / (t.length || 1), eur: t.reduce((a, b) => a + b.net, 0) * SIZE });
const rows = [];
for (const [name, g] of fams) {
  const sig = Object.fromEntries(Object.keys(C).map((m) => [m, g(C[m])]));
  const cand = exits.map((ex) => { let all = []; for (const m of Object.keys(C)) all = all.concat(run(C[m].c, sig[m], ex)); return { ex, all, a: f(all), tr: f(all.filter((t) => t.t < SPLIT)), te: f(all.filter((t) => t.t >= SPLIT)) }; });
  const best = [...cand].sort((a, b) => b.a.avg - a.a.avg)[0], pick = cand.filter((x) => x.tr.n >= 25).sort((a, b) => b.tr.avg - a.tr.avg)[0];
  const years = {}; for (const t of best.all) (years[yr(t.t)] ??= []).push(t.net);
  rows.push({ family: name, positive: `${cand.filter((x) => x.a.eur > 0).length}/${cand.length}`, bestPct: +(100 * best.a.avg).toFixed(2), bestN: best.a.n, bestEur: Math.round(best.a.eur),
    bestExit: `tp${best.ex.tp ? best.ex.tp * 100 : "-"}/sl${best.ex.sl * 100}${best.ex.trail ? "t" : ""}/${best.ex.hold}d`,
    years: Object.entries(years).map(([y, v]) => `${String(y).slice(2)}:${(100 * v.reduce((a, b) => a + b, 0) / v.length).toFixed(0)}`).join(" "),
    pickTrain: pick ? +(100 * pick.tr.avg).toFixed(2) : null, pickTestPct: pick ? +(100 * pick.te.avg).toFixed(2) : null, testN: pick?.te.n, testEur: pick ? Math.round(pick.te.eur) : null });
}
console.table(rows);
for (const m of Object.keys(C)) { const d = C[m]; console.log(m, "now", d.cl.at(-1), "above 100d avg", d.cl.at(-1) > d.s100.at(-1), "RSI(14d)", d.rsi.at(-1).toFixed(0), "vs 20d high", (100 * (d.cl.at(-1) / d.m20.at(-1) - 1)).toFixed(1) + "%"); }
