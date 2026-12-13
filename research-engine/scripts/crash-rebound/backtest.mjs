// Crash Rebound research on 5 years of hourly data (12 majors). No lookahead: signal at bar close, entry next open.
import fs from "node:fs";
// Usage: node backtest.mjs <dataDir> [--grid]   (dataDir as filled by fetch-data.mjs)
const DIR = (process.argv[2] || process.env.CR_DATA_DIR || "").replace(/\\/g, "/").replace(/\/?$/, "/");
if (DIR === "/") { console.error("Usage: node backtest.mjs <dataDir> [--grid]"); process.exit(1); }
const SYMS = ["BTC-EUR", "ETH-EUR", "SOL-EUR", "XRP-EUR", "ADA-EUR", "LINK-EUR", "DOGE-EUR", "LTC-EUR", "AVAX-EUR", "DOT-EUR", "BCH-EUR", "XLM-EUR"];
const book = JSON.parse(fs.readFileSync(DIR + "_book.json"));
const spreadOf = s => { const b = book.find(x => x.market === s); return b ? Math.min((b.ask - b.bid) / ((+b.ask + +b.bid) / 2), 0.02) : 0.005; };
const H = 3600e3, DAY = 86400e3;
const M = {};
for (const s of SYMS) {
  const raw = JSON.parse(fs.readFileSync(DIR + `${s}_1h.json`));
  M[s] = { s, t: raw.map(r => r[0]), o: raw.map(r => r[1]), h: raw.map(r => r[2]), l: raw.map(r => r[3]), c: raw.map(r => r[4]), v: raw.map(r => r[5]), spread: spreadOf(s) };
  M[s].idx = new Map(M[s].t.map((x, i) => [x, i]));
}
const B = M["BTC-EUR"];
const T_END = B.t.at(-1) + H;
export const LAST10_FROM = T_END - 10 * DAY;

function rollMaxHigh(m, i, n) { let x = -Infinity; for (let k = Math.max(0, i - n + 1); k <= i; k++) x = Math.max(x, m.h[k]); return x; }

export function run(p, from = B.t[0] + 30 * DAY, to = T_END, { capital = 2000, size = 200, feeSlip = 0.0035 } = {}) {
  let cash = capital; const open = new Map(); const trades = []; const episodes = [];
  let armed = null; let coolUntil = -Infinity; let peak = capital, maxDD = 0;
  const startI = B.idx.get(B.t.find(t => t >= from)); const endI = B.t.findIndex(t => t >= to); const lastI = endI < 0 ? B.t.length - 1 : endI - 1;
  const close = (s, px, T, why) => { const pos = open.get(s); const m = M[s]; const proceeds = pos.qty * px * (1 - feeSlip - m.spread / 2); cash += proceeds; trades.push({ s, entryT: pos.t, exitT: T, net: proceeds - size, why, ep: pos.ep }); open.delete(s); };
  for (let i = startI; i <= lastI; i++) {
    const T = B.t[i];
    // manage open positions on bar T
    for (const [s, pos] of [...open]) {
      const m = M[s]; const j = m.idx.get(T); if (j === undefined) continue;
      if (p.trailOnClose) {
        // bot mode: hard stop intrabar (exit policy), trailing + time stop judged on the closed hourly bar (strategy SELL)
        if (m.l[j] <= pos.stop) { close(s, Math.min(m.o[j], pos.stop), T, "stop"); continue; }
        if (m.h[j] > pos.hi) pos.hi = m.h[j];
        if (m.c[j] <= pos.hi * (1 - p.trail)) close(s, m.c[j], T, "trail");
        else if (T - pos.t >= p.hold * H) close(s, m.c[j], T, "time");
        continue;
      }
      const trailStop = pos.hi * (1 - p.trail); const stop = Math.max(pos.stop, trailStop);
      if (m.l[j] <= stop) close(s, Math.min(m.o[j], stop), T, stop === pos.stop ? "stop" : "trail");
      else { if (m.h[j] > pos.hi) pos.hi = m.h[j]; if (T - pos.t >= p.hold * H) close(s, m.c[j], T, "time"); }
    }
    if (open.size === 0 && T < coolUntil) continue;
    // market state on BTC (bar i closed)
    const dd = B.c[i] / rollMaxHigh(B, i, p.lb) - 1;
    if (!armed && open.size === 0 && T >= coolUntil && dd <= -p.dd) armed = { at: T, low: B.l[i] };
    if (armed) {
      armed.low = Math.min(armed.low, B.l[i]);
      if (T - armed.at > p.arm * H) armed = null;
      else if (B.c[i] >= armed.low * (1 + p.bounce) && B.c[i] > B.o[i]) {
        // trigger: choose basket
        const cand = [];
        for (const s of SYMS) { const m = M[s]; const j = m.idx.get(T); if (j === undefined || j + 1 >= m.c.length) continue;
          const low = Math.min(...m.l.slice(Math.max(0, j - p.lb), j + 1)); const hi = rollMaxHigh(m, j, p.lb);
          cand.push({ s, j, crash: m.c[j] / hi - 1, rebound: m.c[j] / low - 1 }); }
        if (p.pick === "beta") cand.sort((a, b) => a.crash - b.crash);
        else if (p.pick === "strength") cand.sort((a, b) => b.rebound - a.rebound);
        else cand.sort((a, b) => SYMS.indexOf(a.s) - SYMS.indexOf(b.s));
        const ep = episodes.length; episodes.push({ T, btcDd: dd, low: armed.low });
        for (const c of cand.slice(0, p.k)) {
          if (cash < size) break; const m = M[c.s]; const entry = m.o[c.j + 1];
          cash -= size; open.set(c.s, { t: m.t[c.j + 1], qty: size / (entry * (1 + feeSlip + m.spread / 2)), stop: entry * (1 - p.stop), hi: entry, ep });
        }
        armed = null; coolUntil = T + p.cool * H;
      }
    }
    let eq = cash; for (const [s, pos] of open) { const m = M[s]; const j = m.idx.get(T); eq += pos.qty * (j === undefined ? pos.hi : m.c[j]); }
    peak = Math.max(peak, eq); maxDD = Math.max(maxDD, (peak - eq) / peak);
  }
  for (const [s] of [...open]) { const m = M[s]; const j = m.idx.get(B.t[lastI]) ?? m.c.length - 1; close(s, m.c[j], B.t[lastI], "end"); }
  const epNet = episodes.map((e, k) => trades.filter(t => t.ep === k).reduce((a, t) => a + t.net, 0));
  const w = trades.filter(x => x.net > 0), l = trades.filter(x => x.net <= 0);
  const gp = w.reduce((a, x) => a + x.net, 0), gl = -l.reduce((a, x) => a + x.net, 0);
  return { net: cash - capital, n: trades.length, pf: gl ? gp / gl : 99, maxDD, episodes, epNet, trades };
}

const CHOSEN = { lb: 72, dd: 0.2, bounce: 0.03, arm: 72, pick: "strength", k: 5, trail: 0.12, stop: 0.1, hold: 72, cool: 72, trailOnClose: true };
if ((process.argv[1] || "").endsWith("backtest.mjs") && !process.argv.includes("--grid")) {
  const hist = run(CHOSEN, undefined, LAST10_FROM), last = run(CHOSEN, LAST10_FROM);
  hist.episodes.forEach((e, k) => console.log(new Date(e.T).toISOString().slice(0, 16), "BTC drawdown", (e.btcDd * 100).toFixed(1) + "%", "episode net €" + hist.epNet[k].toFixed(2)));
  console.log("history: net €" + hist.net.toFixed(2), "trades", hist.n, "pf", hist.pf.toFixed(2), "maxDD", (hist.maxDD * 100).toFixed(1) + "%");
  for (const t of last.trades) console.log("last10", t.s, new Date(t.entryT).toISOString().slice(0, 16), "->", new Date(t.exitT).toISOString().slice(0, 16), t.why, "€" + t.net.toFixed(2));
  console.log("last 10 days from", new Date(LAST10_FROM).toISOString(), "net €" + last.net.toFixed(2));
}
if ((process.argv[1] || "").endsWith("backtest.mjs") && process.argv.includes("--grid")) {
  const grid = (o) => Object.entries(o).reduce((acc, [k, vs]) => acc.flatMap(a => vs.map(v => ({ ...a, [k]: v }))), [{}]);
  const G = grid({ lb: [72, 168], dd: [0.10, 0.15, 0.20], bounce: [0.03, 0.05, 0.08], arm: [72, 168], pick: ["majors", "beta", "strength"], k: [5, 9], trail: [0.05, 0.08, 0.12], stop: [0.06, 0.10], hold: [72, 168], cool: [72] });
  const rows = G.map(p => {
    const all = run(p, B.t[0] + 30 * DAY, LAST10_FROM); // history only (5 years, excluding last 10 days)
    const last = run(p, LAST10_FROM, T_END);
    const epPos = all.epNet.filter(x => x > 0).length;
    return { p, hist: { net: +all.net.toFixed(0), eps: all.episodes.length, epPos, pf: +all.pf.toFixed(2), dd: +all.maxDD.toFixed(3) }, last: { net: +last.net.toFixed(2), n: last.n, eps: last.episodes.length } };
  });
    const f = r => `${JSON.stringify(r.p)}\n   HIST5y €${r.hist.net} episodes ${r.hist.eps} (+${r.hist.epPos}) pf${r.hist.pf} dd${r.hist.dd} | LAST10d €${r.last.net} n${r.last.n} eps${r.last.eps}`;
  console.log("configs", rows.length, "| last10 from", new Date(LAST10_FROM).toISOString());
  console.log("-- top 8 by 5-year HISTORY:"); for (const r of [...rows].sort((a, b) => b.hist.net - a.hist.net).slice(0, 8)) console.log(f(r));
  console.log(`-- hist>0: ${rows.filter(r => r.hist.net > 0).length}/${rows.length}; last10>=10: ${rows.filter(r => r.last.net >= 10).length}; both: ${rows.filter(r => r.hist.net > 0 && r.last.net >= 10).length}`);
  const both = rows.filter(r => r.hist.net > 0 && r.last.net >= 10).sort((a, b) => b.hist.pf - a.hist.pf);
  console.log("-- top 8 of BOTH by history PF:"); for (const r of both.slice(0, 8)) console.log(f(r));
}
