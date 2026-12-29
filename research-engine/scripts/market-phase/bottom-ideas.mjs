// Research only, nothing is traded (2026-12-29). Other ways into a broad weak market than buying the first bounce:
// retest of the low, breakout after the washout, two-step buying, and large coins over five years.
// Usage: node bottom-ideas.mjs
import fs from "node:fs";
const R = (process.env.ARCHIVE || "D:/GIT/Bots/_research-data/bitvavo-candles") + "/";
const WATCH = new Set(fs.readFileSync(new URL("../ai-trader-sim/watched-markets-2026-12-26.txt", import.meta.url), "utf8").trim().split(","));
const STABLE = new Set(["EURC-EUR", "USDC-EUR", "USDT-EUR", "EURS-EUR", "DAI-EUR"]);
const H = 3600e3, COST = 0.007;
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
const p = (x) => Number.isFinite(x) ? (100 * x).toFixed(2).padStart(6) + "%" : "     - ";

// Hourly bars per coin on a shared clock.
function load(dir, suffix, from, to, keep) {
  const START = Date.parse(from + "T00:00:00Z"), END = Date.parse(to + "T00:00:00Z"), n = Math.floor((END - START) / H), M = [];
  for (const file of fs.readdirSync(R + dir)) {
    if (!file.endsWith(suffix)) continue; const s = file.slice(0, -suffix.length); if (!keep(s)) continue;
    const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), eur = new Float64Array(n);
    for (const r of JSON.parse(fs.readFileSync(R + dir + file))) {
      const t = +r[0]; if (t < START || t >= END) continue; const i = Math.floor((t - START) / H);
      if (!o[i]) { o[i] = +r[1]; h[i] = +r[2]; l[i] = +r[3]; } else { h[i] = Math.max(h[i], +r[2]); l[i] = Math.min(l[i], +r[3]); }
      c[i] = +r[4]; eur[i] += +r[4] * +r[5];
    }
    let last = 0; for (let i = 0; i < n; i++) { if (c[i]) last = c[i]; else if (last) o[i] = h[i] = l[i] = c[i] = last; }
    M.push({ s, o, h, l, c, eur });
  }
  return { M, n, START };
}
function liquidDown({ M, n }, minTurn) {
  const turn = M.map((m) => { const t = new Float64Array(n); let s = 0; for (let i = 0; i < n; i++) { s += m.eur[i]; if (i >= 24) s -= m.eur[i - 24]; t[i] = s; } return t; });
  return Array.from({ length: n }, (_, i) => {
    if (i < 24) return { down: 0, L: [], med: 0 };
    const L = M.filter((m, k) => turn[k][i] >= minTurn && m.c[i - 24]);
    const r = L.map((m) => m.c[i] / m.c[i - 24] - 1).sort((a, b) => a - b);
    return { down: L.length >= 8 ? 100 * r.filter((x) => x < 0).length / L.length : 0, L, med: r[r.length >> 1] ?? 0 };
  });
}
// Entry at the open of hour i; stop checked before target (conservative).
function run(m, i, e, stop, target, hours, n) {
  let last = e;
  for (let k = i; k < Math.min(n, i + hours); k++) {
    if (m.l[k] <= stop) return Math.min(m.o[k], stop) / e - 1 - COST;
    if (target && m.h[k] >= target) return target / e - 1 - COST;
    last = m.c[k];
  }
  return last / e - 1 - COST;
}
function report(name, trades) {
  const byDay = new Map(); for (const [day, r] of trades) { const a = byDay.get(day) ?? []; a.push(r); byDay.set(day, a); }
  const d = [...byDay.values()].map(mean);
  console.log(name.padEnd(46), `n=${String(trades.length).padStart(5)} days=${String(d.length).padStart(3)} per trade ${p(mean(trades.map((x) => x[1])))} per day ${p(mean(d))} win ${Math.round(100 * trades.filter((x) => x[1] > 0).length / (trades.length || 1))}%`);
}

const EXITS = [["target +3 / stop -3, 24h", 0.03, 0.03, 24], ["target +5 / stop -3, 36h", 0.05, 0.03, 36], ["target +8 / stop -5, 72h", 0.08, 0.05, 72], ["no target, stop -6, 72h", 0, 0.06, 72]];
for (const [yn, dir, from, to] of [["year 1", "q2024-11_to_2025-12-20-15m-all-eur/", "2024-12-10", "2025-12-14"], ["year 2", "q2025-11_to_2026-12-15-15m-all-eur/", "2025-12-04", "2026-12-15"]]) {
  const D = load(dir, "_15m.json", from, to, (s) => WATCH.has(s) && !STABLE.has(s)), B = liquidDown(D, 300000);
  console.log(`\n######## ${yn}: washout = 85%+ of liquid coins down over 24h, watched markets`);
  const washes = []; for (let i = 24; i < D.n - 1; i++) if (B[i].down >= 85 && !washes.some((w) => i - w < 48)) washes.push(i);
  console.log(`washout episodes: ${washes.length}`);
  for (const [label, rr, risk] of [["retest, target 2x risk", 2, true], ["retest, target +3%", 0.03, false], ["retest, target +8%", 0.08, false]]) {
    const out = [], rrOut = [];
    for (const w of washes) for (const m of B[w].L) {
      let low = Infinity, bounced = false, pulled = false;
      for (let k = w - 5; k <= w; k++) low = Math.min(low, m.l[k]);
      for (let k = w + 1; k < Math.min(D.n - 73, w + 72); k++) {
        if (m.l[k] < low) { low = m.l[k]; bounced = pulled = false; continue; }
        if (m.c[k] >= low * 1.03) { bounced = true; pulled = false; }
        else if (bounced && m.c[k] <= low * 1.012) pulled = true;
        if (pulled && m.c[k] > m.c[k - 1]) {
          const e = m.o[k + 1], stop = low * 0.99, target = risk ? e + rr * (e - stop) : e * (1 + rr);
          out.push([Math.floor(k / 24), run(m, k + 1, e, stop, target, 72, D.n)]); break;
        }
      }
    }
    report(label, out);
  }
  for (const [name, tp, sl, hours] of EXITS) {
    const brk = [], two = [], one = [];
    for (const w of washes) for (const m of B[w].L) {
      for (let k = w + 1; k < Math.min(D.n - 73, w + 48); k++) {
        let top = 0; for (let j = k - 12; j < k; j++) top = Math.max(top, m.h[j]);
        if (m.c[k] > top) { const e = m.o[k + 1]; brk.push([Math.floor(k / 24), run(m, k + 1, e, e * (1 - sl), tp ? e * (1 + tp) : 0, hours, D.n)]); break; }
      }
      if (w + 1 + hours >= D.n) continue;
      const e = m.o[w + 1];
      one.push([Math.floor(w / 24), run(m, w + 1, e, e * (1 - sl), tp ? e * (1 + tp) : 0, hours, D.n)]);
      // Two-step: half now, half if price falls 4%; stop and target then follow the average price (same size in EUR total).
      let avg = e, filled = false, res = null, last = e;
      for (let k = w + 1; k < w + 1 + hours && res === null; k++) {
        if (!filled && m.l[k] <= e * 0.96) { filled = true; avg = 2 / (1 / e + 1 / (e * 0.96)); }
        const stop = avg * (1 - sl - (filled ? 0 : 0.02)), target = tp ? avg * (1 + tp) : 0;
        if (m.l[k] <= stop) res = (filled ? 1 : 0.5) * (stop / avg - 1 - COST);
        else if (target && m.h[k] >= target) res = (filled ? 1 : 0.5) * (tp - COST);
        last = m.c[k];
      }
      two.push([Math.floor(w / 24), res ?? (filled ? 1 : 0.5) * (last / avg - 1 - COST)]);
    }
    report(`at the washout, ${name}`, one);
    report(`two steps (-4%), ${name}`, two);
    report(`breakout after washout, ${name}`, brk);
  }
}

console.log("\n######## large coins (12), 2021-11 to 2026-12, hourly: buy when 10+ of 12 are down and the median is down X%");
const D = load("s628-long-12majors-1h-2021-11_to_2026-12/", "_1h.json", "2021-11-01", "2026-12-15", () => true), B = liquidDown(D, 0);
for (const depth of [0.04, 0.07, 0.1]) for (const [name, tp, sl, hours] of EXITS) {
  const perYear = new Map(); const all = []; let lastW = -1e9;
  for (let i = 24; i < D.n - 1 - hours; i++) {
    if (!(B[i].down >= 83 && B[i].med <= -depth) || i - lastW < 48) continue; lastW = i;
    for (const m of B[i].L) {
      const e = m.o[i + 1]; const r = run(m, i + 1, e, e * (1 - sl), tp ? e * (1 + tp) : 0, hours, D.n);
      const y = new Date(D.START + i * H).getUTCFullYear(); const a = perYear.get(y) ?? []; a.push(r); perYear.set(y, a); all.push([Math.floor(i / 24), r]);
    }
  }
  report(`median -${depth * 100}%, ${name}`, all);
  console.log("    per year:", [...perYear].map(([y, a]) => `${y} ${p(mean(a)).trim()} (${a.length})`).join(" | "));
}
