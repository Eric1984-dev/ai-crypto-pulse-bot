// Research only, nothing is traded (2026-12-29). Does a late "risk-off is over" switch miss part of a rebound?
// Compares, over two years of 15m history, the moment a short-term recovery is visible (4h breadth) with the
// moment the 24h picture has turned (what the AI's market phase followed in the live data). Usage:
//   node recovery-study.mjs            (ARCHIVE env = candle archive, BLOCK_DIR env = write Trend Pullback BLOCK files)
// Results: docs/reports/MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md
import fs from "node:fs";
const R = (process.env.ARCHIVE || "D:/GIT/Bots/_research-data/bitvavo-candles") + "/";
const WATCH = new Set(fs.readFileSync(new URL("../ai-trader-sim/watched-markets-2026-12-26.txt", import.meta.url), "utf8").trim().split(","));
const STABLE = new Set(["EURC-EUR", "USDC-EUR", "USDT-EUR", "EURS-EUR", "DAI-EUR"]);
const Q = 900e3, H = 3600e3, COST = 0.007;
const YEARS = [["y1", "q2024-11_to_2025-12-20-15m-all-eur/", "2024-12-20", "2025-12-14"], ["y2", "q2025-11_to_2026-12-15-15m-all-eur/", "2025-12-14", "2026-12-15"]];
const HORIZONS = [4, 12, 24, 72];
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const pct = (x) => Number.isFinite(x) ? (100 * x).toFixed(2) : "  - ";

const all = {};
for (const [yn, dir, from, to] of YEARS) {
  const FROM = Date.parse(from + "T00:00:00Z"), TO = Date.parse(to + "T00:00:00Z");
  const START = FROM - 8 * 24 * H, n = Math.floor((TO - START) / H);
  const M = [];
  for (const f of fs.readdirSync(R + dir)) {
    if (!f.endsWith("_15m.json")) continue;
    const s = f.slice(0, -9); if (!WATCH.has(s) || STABLE.has(s)) continue;
    const q = JSON.parse(fs.readFileSync(R + dir + f));
    const c = new Float64Array(n), eur = new Float64Array(n);
    const bars = new Map();
    for (const r of q) {
      const t = +r[0]; if (t < START || t >= TO) continue;
      const i = Math.floor((t - START) / H);
      c[i] = +r[4]; eur[i] += +r[4] * +r[5]; bars.set(t, [+r[1], +r[2], +r[3], +r[4]]);
    }
    let last = 0; for (let i = 0; i < n; i++) { if (c[i]) last = c[i]; else c[i] = last; }
    const turn = new Float64Array(n); let sum = 0;
    for (let i = 0; i < n; i++) { sum += eur[i]; if (i >= 24) sum -= eur[i - 24]; turn[i] = sum; }
    M.push({ s, c, turn, bars });
  }
  // Hourly breadth, known at the close of hour i (liquid: 24h turnover >= EUR 300k, as the AI brief).
  const d4 = new Float64Array(n), d24 = new Float64Array(n), m6 = new Float64Array(n), ok = new Uint8Array(n);
  for (let i = 24; i < n; i++) {
    let k = 0, a = 0, b = 0; const six = [];
    for (const m of M) {
      if (m.turn[i] < 300000 || !m.c[i - 24]) continue;
      k++; if (m.c[i] < m.c[i - 4]) a++; if (m.c[i] < m.c[i - 24]) b++; six.push(m.c[i] / m.c[i - 6] - 1);
    }
    if (k < 15) continue;
    ok[i] = 1; d4[i] = 100 * a / k; d24[i] = 100 * b / k; m6[i] = med(six);
  }
  const first = Math.ceil((FROM - START) / H);
  const basket = (i, h) => {
    if (i + h >= n) return NaN;
    const r = []; for (const m of M) if (m.turn[i] >= 300000 && m.c[i]) r.push(m.c[i + h] / m.c[i] - 1);
    return r.length >= 15 ? mean(r) : NaN;
  };
  // AI-like entry: not late (24h < +7%), turning up, target +5%, stop -3%, 36h, 0.7% costs, 15m bars.
  const trade = (i) => {
    const t0 = START + (i + 1) * H, out = [];
    for (const m of M) {
      if (m.turn[i] < 300000 || !m.c[i - 24] || m.c[i] / m.c[i - 24] - 1 >= 0.07 || m.c[i] <= m.c[i - 1]) continue;
      const b0 = m.bars.get(t0); if (!b0) continue;
      const e = b0[0]; let res = null, lastC = e;
      for (let t = t0; t < t0 + 36 * H; t += Q) {
        const b = m.bars.get(t); if (!b) continue; lastC = b[3];
        if (b[2] <= e * 0.97) { res = Math.min(b[0], e * 0.97) / e - 1; break; }
        if (b[1] >= e * 1.05) { res = 0.05; break; }
      }
      out.push((res ?? lastC / e - 1) - COST);
    }
    return out.length ? mean(out) : NaN;
  };
  // Episodes: start when 24h breadth >= 70% down, end when it is below 55% again.
  const episodes = [];
  for (let i = first; i < n; i++) {
    if (!ok[i] || d24[i] < 70) continue;
    const ep = { start: i }; let run = 0, j = i;
    for (; j < n && !(ok[j] && d24[j] < 55); j++) {
      if (!ok[j]) continue;
      if (d4[j] <= 30 && m6[j] > 0) run++; else run = 0;
      if (run >= 1 && ep.e1 === undefined) ep.e1 = j;
      if (run >= 3 && ep.e3 === undefined) ep.e3 = j;
    }
    if (j >= n) break;
    ep.end = j; episodes.push(ep); i = j;
  }
  all[yn] = { M, n, first, d4, d24, m6, ok, basket, trade, episodes, START };

  // Trend Pullback gates: which hours would be RISK_OFF under each proxy.
  if (process.env.BLOCK_DIR) {
    const gates = { now24: [], fast1: [], fast3: [] };
    const state = { fast1: false, fast3: false };
    const runs = { fast1: 0, fast3: 0 };
    let off = false;
    for (let i = 24; i < n; i++) {
      if (!ok[i]) continue;
      const t = START + (i + 1) * H;
      // What the AI did live: RISK_OFF at >= 55% down over 24h, out again below 55%.
      off = d24[i] >= 55; if (off) gates.now24.push(t);
      for (const [k, need] of [["fast1", 1], ["fast3", 3]]) {
        const recovering = d4[i] <= 30 && m6[i] > 0;
        runs[k] = recovering ? runs[k] + 1 : 0;
        if (d24[i] < 55) state[k] = false;
        else if (runs[k] >= need) state[k] = false;
        else if (!state[k] && d4[i] >= 70 && m6[i] < 0) state[k] = true;
        else if (!state[k] && i > 24 && d24[i - 1] < 55) state[k] = true;
        if (state[k]) gates[k].push(t);
      }
    }
    // Other candidate gates for the same strategy (no memory).
    const other = { now70: (i) => d24[i] >= 70, falling4: (i) => d4[i] >= 70 && m6[i] < 0, both55: (i) => d24[i] >= 55 && d4[i] >= 50 };
    for (const [k, fn] of Object.entries(other)) { gates[k] = []; for (let i = 24; i < n; i++) if (ok[i] && fn(i)) gates[k].push(START + (i + 1) * H); }
    // Hourly breadth as [close time, 4h down %, 24h down %, 6h median] for tp-gates.mjs.
    const rows = []; for (let i = 24; i < n; i++) if (ok[i]) rows.push([START + (i + 1) * H, d4[i], d24[i], m6[i]]);
    fs.writeFileSync(`${process.env.BLOCK_DIR}/breadth-${yn}.json`, JSON.stringify(rows));
    for (const [k, v] of Object.entries(gates)) fs.writeFileSync(`${process.env.BLOCK_DIR}/block-${k}-${yn}.json`, JSON.stringify(v));
  }
}

const groups = {};
for (const [yn, y] of Object.entries(all)) {
  const { episodes, basket, trade, first, n, ok, d4, d24, m6 } = y;
  const signals = {
    "E1: first hour of 4h recovery": episodes.filter((e) => e.e1 !== undefined).map((e) => e.e1),
    "E3: recovery holds 3 hours": episodes.filter((e) => e.e3 !== undefined).map((e) => e.e3),
    "LATE: 24h breadth back under 55%": episodes.map((e) => e.end),
    "placebo: every 7th hour": Array.from({ length: Math.floor((n - first - 80) / 7) }, (_, k) => first + 7 * k).filter((i) => ok[i])
  };
  groups[yn] = signals;
  console.log(`\n== ${yn}: ${episodes.length} weak episodes; median length ${med(episodes.map((e) => e.end - e.start))} h; with early signal ${signals["E1: first hour of 4h recovery"].length}`);
  console.log("signal".padEnd(36), "n", HORIZONS.map((h) => `fwd${h}h  win`).join("  "), " AI-like trade");
  for (const [name, list] of Object.entries(signals)) {
    const cells = HORIZONS.map((h) => { const v = list.map((i) => basket(i, h)).filter(Number.isFinite); return `${pct(mean(v))} ${Math.round(100 * v.filter((x) => x > COST).length / v.length)}%`; });
    const tr = list.map(trade).filter(Number.isFinite);
    console.log(name.padEnd(36), list.length, cells.join("  "), "  ", pct(mean(tr)));
  }
  // Stronger recovery signals inside the same weak episodes (first hour that matches).
  const firstIn = (fn) => episodes.map((e) => { for (let j = e.start; j < e.end; j++) if (ok[j] && fn(j)) return j; }).filter((j) => j !== undefined);
  const btcC = y.M.find((m) => m.s === "BTC-EUR").c;
  const btcAbove = (j) => { if (j < 144) return false; let s = 0; for (let k = j - 143; k <= j; k++) s += btcC[k]; return btcC[j] > s / 144; };
  for (const [name, fn] of [["T1: 4h<=10% down, basket +1.5% in 4h", (j) => d4[j] <= 10 && basket(j - 4, 4) >= 0.015],
    ["T2: 4h<=15% down, median 6h >= +1%", (j) => d4[j] <= 15 && m6[j] >= 1],
    ["T3: early signal and BTC above 144h average", (j) => d4[j] <= 30 && m6[j] > 0 && btcAbove(j)]]) {
    const list = firstIn(fn);
    const cells = HORIZONS.map((h) => { const v = list.map((i) => basket(i, h)).filter(Number.isFinite); return `${pct(mean(v))} ${Math.round(100 * v.filter((x) => x > COST).length / v.length)}%`; });
    console.log(name.padEnd(44), list.length, cells.join("  "), "  ", pct(mean(list.map(trade).filter(Number.isFinite))));
  }
  // Spread of the move that a late switch skips.
  const skipped = episodes.filter((e) => e.e1 !== undefined).map((e) => basket(e.e1, e.end - e.e1)).filter(Number.isFinite);
  console.log("skipped move E1->LATE: above +3%:", skipped.filter((x) => x > 0.03).length, " +1..+3%:", skipped.filter((x) => x > 0.01 && x <= 0.03).length, " -1..+1%:", skipped.filter((x) => x >= -0.01 && x <= 0.01).length, " below -1%:", skipped.filter((x) => x < -0.01).length, " of", skipped.length);
  // What lies between the early signal and the late one, and how often the early signal is a false dawn.
  for (const key of ["e1", "e3"]) {
    const eps = episodes.filter((e) => e[key] !== undefined);
    const gap = eps.map((e) => basket(e[key], e.end - e[key])).filter(Number.isFinite);
    const hours = eps.map((e) => e.end - e[key]);
    let falseDawn = 0;
    for (const e of eps) { let low = 0; for (let h = 1; h <= e.end - e[key]; h++) { const v = basket(e[key], h); if (v < low) low = v; } if (low <= -0.02) falseDawn++; }
    console.log(`${key}: hours earlier than LATE median ${med(hours)}; basket move in between mean ${pct(mean(gap))}% median ${pct(med(gap))}%; gain above costs in ${gap.filter((x) => x > COST).length}/${gap.length}; fell >=2% below the early price first: ${falseDawn}/${eps.length}`);
  }
}
