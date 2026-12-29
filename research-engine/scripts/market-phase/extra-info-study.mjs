// Research only, nothing is traded (2026-12-29). Is there information the AI brief does not carry that marks
// profitable entry moments (so that giving it to the model could pay)? Two years of 15m history; every hour is
// described by extra features and scored with the same mechanical AI-like entry (not late, turning up,
// target +5%, stop -3%, 36 h, 0.7% costs). Usage: node extra-info-study.mjs
// Results: docs/reports/MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md
import fs from "node:fs";
const R = (process.env.ARCHIVE || "D:/GIT/Bots/_research-data/bitvavo-candles") + "/";
const WATCH = new Set(fs.readFileSync(new URL("../ai-trader-sim/watched-markets-2026-12-26.txt", import.meta.url), "utf8").trim().split(","));
const STABLE = new Set(["EURC-EUR", "USDC-EUR", "USDT-EUR", "EURS-EUR", "DAI-EUR"]);
const Q = 900e3, H = 3600e3, COST = 0.007;
const YEARS = [["y1", "q2024-11_to_2025-12-20-15m-all-eur/", "2024-12-20", "2025-12-14"], ["y2", "q2025-11_to_2026-12-15-15m-all-eur/", "2025-12-14", "2026-12-15"]];
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const out = {};
for (const [yn, dir, from, to] of YEARS) {
  const FROM = Date.parse(from + "T00:00:00Z"), TO = Date.parse(to + "T00:00:00Z"), START = FROM - 9 * 24 * H, n = Math.floor((TO - START) / H);
  const M = [];
  for (const f of fs.readdirSync(R + dir)) {
    if (!f.endsWith("_15m.json")) continue;
    const s = f.slice(0, -9); if (!WATCH.has(s) || STABLE.has(s)) continue;
    const c = new Float64Array(n), hi = new Float64Array(n), lo = new Float64Array(n), eur = new Float64Array(n), bars = new Map();
    for (const r of JSON.parse(fs.readFileSync(R + dir + f))) {
      const t = +r[0]; if (t < START || t >= TO) continue; const i = Math.floor((t - START) / H);
      c[i] = +r[4]; hi[i] = Math.max(hi[i], +r[2]); lo[i] = lo[i] ? Math.min(lo[i], +r[3]) : +r[3]; eur[i] += +r[4] * +r[5]; bars.set(t, [+r[1], +r[2], +r[3], +r[4]]);
    }
    let last = 0; for (let i = 0; i < n; i++) { if (c[i]) last = c[i]; else { c[i] = last; hi[i] = last; lo[i] = last; } }
    const turn = new Float64Array(n); let sum = 0; for (let i = 0; i < n; i++) { sum += eur[i]; if (i >= 24) sum -= eur[i - 24]; turn[i] = sum; }
    M.push({ s, c, hi, lo, eur, turn, bars });
  }
  const btc = M.find((m) => m.s === "BTC-EUR");
  const d4 = new Float64Array(n), d24 = new Float64Array(n), m6 = new Float64Array(n);
  const rows = [];
  for (let i = 8 * 24; i < n - 37; i++) {
    const L = M.filter((m) => m.turn[i] >= 300000 && m.c[i - 24]); if (L.length < 15) continue;
    d4[i] = 100 * mean(L.map((m) => +(m.c[i] < m.c[i - 4]))); d24[i] = 100 * mean(L.map((m) => +(m.c[i] < m.c[i - 24]))); m6[i] = med(L.map((m) => m.c[i] / m.c[i - 6] - 1));
    if (START + i * H < FROM || (i % 2)) continue;
    // Extra information the brief does not carry today.
    const volAt = (j, hours) => { let v = 0; for (const m of L) for (let k = 0; k < hours; k++) v += m.eur[j - k]; return v; };
    const sameHour = volAt(i, 4) / mean([1, 2, 3, 4, 5, 6, 7].map((d) => volAt(i - d * 24, 4)));
    let up = 0, newHigh = 0; const fromLow = [];
    for (const m of L) { let h24 = 0, l24 = Infinity; for (let k = i - 23; k <= i - 1; k++) { h24 = Math.max(h24, m.hi[k]); l24 = Math.min(l24, m.lo[k]); } if (m.c[i] > h24) newHigh++; fromLow.push(m.c[i] / l24 - 1); if (m.c[i] > m.c[i - 1]) up++; }
    const f = { d4: d4[i], d24: d24[i], m6: m6[i], d24drop: d24[i - 3] - d24[i], sameHour, newHigh: 100 * newHigh / L.length, fromLow: med(fromLow), up1: 100 * up / L.length, btc4: btc.c[i] / btc.c[i - 4] - 1, med4: med(L.map((m) => m.c[i] / m.c[i - 4] - 1)) };
    // Outcome of the AI-like entry at the next 15m open.
    const t0 = START + (i + 1) * H, res = [];
    for (const m of L) {
      if (m.c[i] / m.c[i - 24] - 1 >= 0.07 || m.c[i] <= m.c[i - 1]) continue;
      const b0 = m.bars.get(t0); if (!b0) continue; const e = b0[0]; let r = null, lastC = e;
      for (let t = t0; t < t0 + 36 * H; t += Q) { const b = m.bars.get(t); if (!b) continue; lastC = b[3]; if (b[2] <= e * 0.97) { r = Math.min(b[0], e * 0.97) / e - 1; break; } if (b[1] >= e * 1.05) { r = 0.05; break; } }
      res.push((r ?? lastC / e - 1) - COST);
    }
    if (res.length) rows.push({ i, day: Math.floor(t0 / 86400e3), f, r: mean(res) });
  }
  out[yn] = rows;
}
const rec = (f) => f.d4 <= 30 && f.m6 > 0;
const TESTS = {
  "all hours (baseline)": () => true,
  "weak over 24h (>=55% down)": (f) => f.d24 >= 55,
  "weak 24h, 4h recovering": (f) => f.d24 >= 55 && rec(f),
  "24h-down share fell 25+ points in 3h": (f) => f.d24drop >= 25,
  "same, and volume >1.3x the same hours": (f) => f.d24drop >= 25 && f.sameHour >= 1.3,
  "recovering with volume >1.3x same hours": (f) => rec(f) && f.sameHour >= 1.3,
  "recovering with volume >2x same hours": (f) => rec(f) && f.sameHour >= 2,
  "recovering with thin volume <0.8x": (f) => rec(f) && f.sameHour < 0.8,
  "10%+ of markets at a new 24h high": (f) => f.newHigh >= 10,
  "25%+ of markets at a new 24h high": (f) => f.newHigh >= 25,
  "median market 3%+ above its 24h low": (f) => f.fromLow >= 0.03,
  "80%+ of markets up in the last hour": (f) => f.up1 >= 80,
  "BTC +1.5% in 4h": (f) => f.btc4 >= 0.015,
  "market +2% in 4h with volume >1.3x": (f) => f.med4 >= 0.02 && f.sameHour >= 1.3,
  "washout: market -3% in 4h": (f) => f.med4 <= -0.03,
  "washout: 90%+ down over 24h": (f) => f.d24 >= 90
};
console.log("condition".padEnd(42), "| year 1: hours days avg  vs-base | year 2: hours days avg  vs-base");
const base = { y1: mean(out.y1.map((x) => x.r)), y2: mean(out.y2.map((x) => x.r)) };
for (const [name, fn] of Object.entries(TESTS)) {
  console.log(name.padEnd(42), ["y1", "y2"].map((y) => { const a = out[y].filter((x) => fn(x.f)); const v = mean(a.map((x) => x.r)); return `| ${String(a.length).padStart(5)} ${String(new Set(a.map((x) => x.day)).size).padStart(4)} ${(100 * v).toFixed(2).padStart(6)}% ${(100 * (v - base[y])).toFixed(2).padStart(6)}`; }).join(" "));
}
