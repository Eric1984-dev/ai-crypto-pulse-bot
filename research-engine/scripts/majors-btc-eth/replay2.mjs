// BTC/ETH-only replay. 1h candles 2021-11 -> 2026-12-31. Long-only spot, costs 0.25% fee + 0.10% slippage per side.
import fs from "node:fs";
const ARCH = "D:/GIT/Bots/_research-data/bitvavo-candles/s628-long-12majors-1h-2021-11_to_2026-12";
const HERE = new URL("./data", import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const FEE = 0.0025, SLIP = 0.001, SIZE = 150;

function load(m) {
  const a = JSON.parse(fs.readFileSync(`${ARCH}/${m}_1h.json`, "utf8"));
  const t = JSON.parse(fs.readFileSync(`${HERE}/${m}_1h_tail.json`, "utf8")).slice(0, -1); // drop the running candle
  const map = new Map(); for (const r of a) map.set(r[0], r); for (const r of t) map.set(r[0], r);
  return [...map.values()].sort((x, y) => x[0] - y[0]);
}

function indicators(c) {
  const n = c.length, close = c.map((x) => x[4]), high = c.map((x) => x[2]), vol = c.map((x) => x[5]);
  const sma = (len) => { const out = new Array(n).fill(null); let s = 0; for (let i = 0; i < n; i++) { s += close[i]; if (i >= len) s -= close[i - len]; if (i >= len - 1) out[i] = s / len; } return out; };
  const rsi = new Array(n).fill(null); { let g = 0, l = 0; for (let i = 1; i < n; i++) { const d = close[i] - close[i - 1]; const up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= 14) { g += up; l += dn; if (i === 14) { g /= 14; l /= 14; rsi[i] = 100 - 100 / (1 + g / (l || 1e-9)); } } else { g = (g * 13 + up) / 14; l = (l * 13 + dn) / 14; rsi[i] = 100 - 100 / (1 + g / (l || 1e-9)); } } }
  const rollMax = (arr, len) => arr.map((_, i) => { if (i < len) return null; let m = -Infinity; for (let k = i - len; k < i; k++) m = Math.max(m, arr[k]); return m; }); // prior len candles, excluding i
  const volAvg = (len) => vol.map((_, i) => { if (i < len) return null; let s = 0; for (let k = i - len; k < i; k++) s += vol[k]; return s / len; });
  const sd20 = new Array(n).fill(null), s20 = sma(20); for (let i = 19; i < n; i++) { let q = 0; for (let k = i - 19; k <= i; k++) q += (close[k] - s20[i]) ** 2; sd20[i] = Math.sqrt(q / 20); }
  return { close, high, vol, sma20: s20, sd20, sma480: sma(480), sma1200: sma(1200), rsi, max24: rollMax(high, 24), max48: rollMax(high, 48), max168: rollMax(high, 168),
    max72: rollMax(high, 72), volAvg24: volAvg(24) };
}

function simulate(c, e, { tp, sl, trail, hold }) {
  const o = c[e][1], entry = o * (1 + SLIP);
  let stop = sl === null ? null : o * (1 - sl), peak = o, exit = null, last = Math.min(e + hold - 1, c.length - 1), ex = last;
  const tpP = tp === null ? null : o * (1 + tp);
  for (let k = e; k <= last; k++) {
    if (stop !== null && c[k][3] <= stop) { exit = Math.min(stop, c[k][1]) * (1 - SLIP); ex = k; break; }
    if (tpP !== null && c[k][2] >= tpP) { exit = tpP * (1 - SLIP); ex = k; break; }
    if (trail) { peak = Math.max(peak, c[k][2]); stop = Math.max(stop ?? 0, peak * (1 - trail)); }
  }
  if (exit === null) exit = c[last][4] * (1 - SLIP);
  return { net: exit / entry - 1 - 2 * FEE, ex, t: c[e][0] };
}

function run(c, signals, exitCfg) {
  const trades = []; let free = 0;
  for (const i of signals) { const e = i + 1; if (e >= c.length - 1 || e < free) continue; const r = simulate(c, e, exitCfg); trades.push(r); free = r.ex + 1; }
  return trades;
}
const yearOf = (t) => new Date(t).getUTCFullYear();
function summarize(trades) {
  const by = {}; let sum = 0, win = 0;
  for (const t of trades) { sum += t.net; win += t.net > 0; const y = yearOf(t.t); (by[y] ??= { n: 0, s: 0 }); by[y].n++; by[y].s += t.net; }
  return { n: trades.length, win: trades.length ? win / trades.length : 0, avg: trades.length ? sum / trades.length : 0, sumPct: sum, eur: sum * SIZE, by };
}

// ---------- signal generators (index i = candle whose close triggers the signal; entry is next open) ----------
const gens = {};
const C = {};
for (const m of ["BTC-EUR", "ETH-EUR"]) { const c = load(m); C[m] = { c, ind: indicators(c) }; console.log(m, c.length, new Date(c[0][0]).toISOString().slice(0, 10), new Date(c.at(-1)[0]).toISOString().slice(0, 16)); }

const sigDip = ({ c, ind }, D, up) => { const s = []; for (let i = 1200; i < c.length; i++) { if (ind.max24[i] && ind.close[i] / ind.max24[i] - 1 <= -D && ind.close[i - 1] / ind.max24[i - 1] - 1 > -D && (!up || ind.close[i] > ind.sma1200[i])) s.push(i); } return s; };
const sigRsi = ({ c, ind }, R, up) => { const s = []; for (let i = 1200; i < c.length; i++) { if (ind.rsi[i] <= R && ind.rsi[i - 1] > R && (!up || ind.close[i] > ind.sma480[i])) s.push(i); } return s; };
const sigBreak = ({ c, ind }, key) => { const s = []; for (let i = 1200; i < c.length; i++) { if (ind[key][i] && ind.close[i] > ind[key][i] && ind.vol[i] >= 1.5 * ind.volAvg24[i] && ind.close[i] > ind.sma1200[i]) s.push(i); } return s; };
const sigBB = ({ c, ind }) => { const s = []; for (let i = 1200; i < c.length; i++) { const lo = ind.sma20[i] - 2 * ind.sd20[i]; if (ind.close[i] < lo && ind.close[i - 1] >= ind.sma20[i - 1] - 2 * ind.sd20[i - 1]) s.push(i); } return s; };
const sigRise = ({ c, ind }, X) => { const s = []; for (let i = 1200; i < c.length; i++) { if (c[i][4] / c[i][1] - 1 >= X) s.push(i); } return s; };
const sigAll = ({ c }) => { const s = []; for (let i = 1200; i < c.length; i++) s.push(i); return s; };
const sigTrend = ({ c, ind }) => { const s = []; for (let i = 1200; i < c.length; i++) { if (ind.max168[i] && ind.close[i] > ind.max168[i] && ind.sma480[i] > ind.sma1200[i]) s.push(i); } return s; };

const fixedExits = []; for (const tp of [0.02, 0.03, 0.05]) for (const sl of [0.02, 0.03, 0.05]) for (const hold of [24, 72]) fixedExits.push({ tp, sl, trail: 0, hold });
const trailExits = []; for (const trail of [0.03, 0.05, 0.08]) for (const hold of [72, 240]) trailExits.push({ tp: null, sl: trail, trail, hold });

const families = [
  { name: "Dip -2% van 24h-top", sigs: (d) => sigDip(d, 0.02, false), exits: fixedExits },
  { name: "Dip -3% van 24h-top", sigs: (d) => sigDip(d, 0.03, false), exits: fixedExits },
  { name: "Dip -4% van 24h-top", sigs: (d) => sigDip(d, 0.04, false), exits: fixedExits },
  { name: "Dip -6% van 24h-top", sigs: (d) => sigDip(d, 0.06, false), exits: fixedExits },
  { name: "Dip -3% + opwaartse trend", sigs: (d) => sigDip(d, 0.03, true), exits: fixedExits },
  { name: "Dip -4% + opwaartse trend", sigs: (d) => sigDip(d, 0.04, true), exits: fixedExits },
  { name: "RSI<=30 (1h)", sigs: (d) => sigRsi(d, 30, false), exits: fixedExits },
  { name: "RSI<=35 + opwaartse trend", sigs: (d) => sigRsi(d, 35, true), exits: fixedExits },
  { name: "RSI<=40 + opwaartse trend", sigs: (d) => sigRsi(d, 40, true), exits: fixedExits },
  { name: "Onderste Bollinger-band (1h)", sigs: sigBB, exits: fixedExits },
  { name: "Doorbraak 24h-hoog + volume", sigs: (d) => sigBreak(d, "max24"), exits: fixedExits },
  { name: "Doorbraak 72h-hoog + volume", sigs: (d) => sigBreak(d, "max72"), exits: fixedExits },
  { name: "Stijgend uur >=1%", sigs: (d) => sigRise(d, 0.01), exits: fixedExits },
  { name: "Stijgend uur >=1,5%", sigs: (d) => sigRise(d, 0.015), exits: fixedExits },
  { name: "Controle: instap elk uur (placebo)", sigs: sigAll, exits: fixedExits },
  { name: "Trend: doorbraak 7d-hoog, trailing stop", sigs: sigTrend, exits: trailExits },
  { name: "Controle trend: instap elk uur, trailing stop", sigs: sigAll, exits: trailExits }
];

// ---- part 2: wide exits, cost sensitivity, per-year ----
const wide = []; for (const tp of [0.05, 0.08, 0.12]) for (const sl of [0.04, 0.06, 0.08]) for (const hold of [120, 240]) wide.push({ tp, sl, trail: 0, hold });
const fam2 = [
  ["Dip -3% + opwaartse trend", (d) => sigDip(d, 0.03, true)], ["Dip -4% + opwaartse trend", (d) => sigDip(d, 0.04, true)],
  ["Dip -6% (geen trendfilter)", (d) => sigDip(d, 0.06, false)], ["RSI<=40 + opwaartse trend", (d) => sigRsi(d, 40, true)],
  ["Doorbraak 72h-hoog + volume", (d) => sigBreak(d, "max72")], ["Doorbraak 7d-hoog + volume", (d) => sigBreak(d, "max168")],
  ["Controle: elk uur", sigAll]
];
const out = [];
for (const [name, g] of fam2) for (const ex of wide) {
  let all = []; const per = {};
  for (const m of Object.keys(C)) { const tr = run(C[m].c, g(C[m]), ex); all = all.concat(tr); per[m] = summarize(tr); }
  const s = summarize(all); out.push({ name, ex, s, per });
}
console.log("WIDE EXITS (tp/sl/hold): per family best avg %, positive configs, and best config details");
const tab = [];
for (const [name] of fam2) {
  const r = out.filter((x) => x.name === name).sort((a, b) => b.s.avg - a.s.avg), b = r[0];
  tab.push({ family: name, configs: r.length, positive: r.filter((x) => x.s.sumPct > 0).length, bestAvgPct: +(100 * b.s.avg).toFixed(2), n: b.s.n, win: +(100 * b.s.win).toFixed(0), eur: Math.round(b.s.eur),
    exit: `tp${b.ex.tp * 100}/sl${b.ex.sl * 100}/${b.ex.hold}h`, years: Object.entries(b.s.by).map(([y, v]) => `${y}:${(100 * v.s / v.n).toFixed(1)}`).join(" ") });
}
console.table(tab);

// cost sensitivity for the fixed-grid best families: re-run with lower costs by shifting net (net + 0.007 - cost)
console.log("COST SENSITIVITY (best config of each family over the first grid, avg % per trade at round-trip cost)");
const base = JSON.parse(fs.readFileSync(`${HERE}/replay-results.json`, "utf8"));
const ct = [];
for (const fam of [...new Set(base.map((x) => x.family))]) {
  const r = base.filter((x) => x.family === fam).sort((a, b) => b.avg - a.avg)[0];
  const row = { family: fam, trades: r.n };
  for (const rt of [0.007, 0.005, 0.004, 0.003, 0.002]) row[`${(rt * 100).toFixed(1)}%`] = +(100 * (r.avg + 0.007 - rt)).toFixed(2);
  ct.push(row);
}
console.table(ct);
fs.writeFileSync(`${HERE}/replay2-results.json`, JSON.stringify({ out, ct, tab }));
