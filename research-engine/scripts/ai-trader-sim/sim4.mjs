// Falling-market stress test of the AI Trader's MECHANICS (not of the language model's judgement).
// The model cannot be replayed, so entries are picked by a stand-in selector; what is measured is
// what the rules around the pick do in a falling market: the push (one entry per hour while a slot is free),
// the plan the AI uses (target 6%, stop 3.5%, 36 h), the 150 EUR size, 10 slots, the cooldowns and costs.
// Usage: DATA_DIR=<folder with MARKET_15m.json> node sim.mjs
import fs from "node:fs";
const DIR = (process.env.DATA_DIR || "data") + "/";
const Q = 900e3, H = 3600e3, D = 86400e3, FEE = 0.0025, SLIP = 0.001, SIZE = 150, SLOTS = 10;
const SEED = +(process.env.SEED || 1);
let rngState = SEED; const rnd = () => (rngState = (rngState * 1664525 + 1013904223) % 4294967296) / 4294967296;
const M = new Map();
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith("_15m.json"))) {
  const sym = f.replace("_15m.json", "");
  const q = JSON.parse(fs.readFileSync(DIR + f)).map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
  if (q.length < 3000 || /^(EURC|USDC|USDT|EURS|DAI)-/.test(sym)) continue;
  M.set(sym, { q, idx: new Map(q.map((b, i) => [b.t, i])) });
}
const btc = M.get("BTC-EUR");
const maCache = new Map();
function btcMA(t) { // average of the last 144 hourly closes (hourly closes taken every 4th 15m candle end)
  let sum = 0, n = 0; for (let k = 0; k < 144; k++) { const c = closeAt(btc, t - k * H); if (c) { sum += c; n++; } } return n > 100 ? sum / n : null; }
const at = (m, t) => m.idx.get(t);
const closeAt = (m, t) => { const i = at(m, t - Q); return i === undefined ? null : m.q[i].c; };       // close of the candle ending at t
const openAt = (m, t) => { const i = at(m, t); return i === undefined ? null : m.q[i].o; };
function feat(m, t) {                                                                                 // features known at time t (candles ending <= t)
  const c0 = closeAt(m, t), c4 = closeAt(m, t - 4 * H), c24 = closeAt(m, t - 24 * H);
  if (!c0 || !c4 || !c24) return null;
  let turn = 0, vol1 = 0, n = 0;
  for (let k = 1; k <= 96; k++) { const i = at(m, t - k * Q); if (i !== undefined) { turn += m.q[i].v * m.q[i].c; if (k <= 4) vol1 += m.q[i].v; n++; } }
  let volPrev = 0; for (let k = 5; k <= 96; k++) { const i = at(m, t - k * Q); if (i !== undefined) volPrev += m.q[i].v; }
  if (n < 80) return null;
  return { r4: c0 / c4 - 1, r24: c0 / c24 - 1, turn, volRatio: (vol1 / 4) / Math.max(1e-12, volPrev / 92) };
}
function run(from, to, { defend = null, softSize = 0.5, softSlots = 4, selector, gate, trail, push = true, stopPct = 3.5, tgtPct = 6, holdH = 36 }) {
  let cash = 2000; const open = []; const cool = new Map(); const lossCool = new Map(); const trades = [];
  let pausedHours = 0, peak = 2000, maxDD = 0, dayStart = 2000, curDay = -1, lastV = 2000, blockedHours = 0;
  const net = (qty, px) => qty * px * (1 - SLIP) * (1 - FEE);
  const stopsAt = []; const close = (p, px, t, why) => { if (why === "STOP") stopsAt.push(t); const proceeds = net(p.qty, px); cash += proceeds; const pnl = proceeds - p.cost; trades.push({ pnl, why, sym: p.sym, hrs: (t - p.t) / H });
    cool.set(p.sym, t); if (pnl < 0) lossCool.set(p.sym, t); open.splice(open.indexOf(p), 1); };
  for (let t = Math.ceil(from / H) * H; t < to; t += H) {
    // manage open positions candle by candle through the hour that just started
    for (let s = t - H; s < t; s += Q) {
      for (const p of [...open]) {
        const m = M.get(p.sym), i = at(m, s); if (i === undefined || s < p.t) continue; const b = m.q[i];
        if (s >= p.t + holdH * H) { close(p, b.o, s, "TIME"); continue; }
        if (!p.armed) {
          if (b.l <= p.stop) { close(p, Math.min(b.o, p.stop), s, "STOP"); continue; }
          if (b.h >= p.tgt) { if (!trail) { close(p, p.tgt, s, "TARGET"); continue; } p.armed = true; p.hw = Math.max(p.tgt, b.h); p.tstop = Math.max(p.tgt * 0.97, p.hw * 0.97); }
        } else { if (b.l <= p.tstop) { close(p, Math.min(b.o, p.tstop), s, "TRAIL"); continue; } p.hw = Math.max(p.hw, b.h); p.tstop = Math.max(p.tstop, p.hw * 0.97); }
      }
    }
    if (defend && open.length) {
      let dn = 0, nn = 0; for (const [sym, m] of M) { const f = feat(m, t); if (f) { nn++; if (f.r24 < 0) dn++; } }
      if (nn > 20 && dn / nn >= defend.thr) {
        for (const p of [...open]) {
          const m = M.get(p.sym); const last = closeAt(m, t);
          if (defend.mode === "sellAll") { const px = openAt(m, t); if (px) close(p, px, t, "DEFENSE"); }
          else if (defend.mode === "tighten" && last) { p.stop = Math.max(p.stop, last * (1 - defend.tight / 100)); }
          else if (defend.mode === "sellLosers" && last && last < p.cost / p.qty / (1 + FEE)) { const px = openAt(m, t); if (px) close(p, px, t, "DEFENSE"); }
        }
      }
    }
    // Risk Manager limits that exist in production: daily drawdown 5% and portfolio drawdown 15% block new entries
    const day = Math.floor(t / D); if (day !== curDay) { curDay = day; dayStart = lastV; }
    const limited = lastV <= dayStart * 0.95 || lastV <= peak * 0.85; if (limited) blockedHours++;
    // entry decision at the hourly close
    if (push && !limited && open.length < SLOTS && cash >= SIZE * (1 + FEE)) {
      let sz = SIZE; let continue_ = false;
      const fb = feat(btc, t); const feats = [];
      for (const [sym, m] of M) { const f = feat(m, t); if (f) feats.push({ sym, m, ...f }); }
      const down24 = feats.filter((f) => f.r24 < 0).length / Math.max(1, feats.length);
      const down4 = feats.filter((f) => f.r4 < 0).length / Math.max(1, feats.length);
      const ma = btcMA(t);
      const g = { btc24: fb ? fb.r24 : 0, down24, down4, belowMA: ma ? btc.q[at(btc, t - Q)] && closeAt(btc, t) < ma : false, stops6h: stopsAt.filter((x) => x > t - 6 * H).length, open: open.length };
      const wasPaused = run.paused; const gv = gate ? gate(g, wasPaused, t) : false; const soft = gv === "soft"; const paused = gv === true; run.paused = paused; if (paused) pausedHours++; if (soft) { sz = SIZE * softSize; if (open.length >= softSlots) { continue_ = true; } }
      if (!paused && !continue_) {
        const liquid = feats.filter((f) => f.turn >= 300000 && !open.some((p) => p.sym === f.sym)
          && !(cool.get(f.sym) > t - H) && !(lossCool.get(f.sym) > t - D));
        const pick = selector(liquid);
        if (pick) { const px = openAt(pick.m, t); if (px) { const e = px * (1 + SLIP); cash -= sz * (1 + FEE);
          open.push({ sym: pick.sym, t, qty: sz / e, cost: sz * (1 + FEE), stop: e * (1 - stopPct / 100), tgt: e * (1 + tgtPct / 100) }); } }
      }
    }
    let v = cash; for (const p of open) v += p.qty * (closeAt(M.get(p.sym), t) ?? p.cost / p.qty) * (1 - SLIP) * (1 - FEE);
    lastV = v; peak = Math.max(peak, v); maxDD = Math.max(maxDD, (peak - v) / peak);
  }
  for (const p of [...open]) close(p, closeAt(M.get(p.sym), to) ?? p.cost / p.qty, to, "END");
  const pnl = trades.reduce((s, x) => s + x.pnl, 0);
  return { n: trades.length, win: trades.filter((x) => x.pnl > 0).length / Math.max(1, trades.length), pnl, dd: maxDD,
    stops: trades.filter((x) => x.why === "STOP").length, blocked: blockedHours, pausedHours };
}

const D_ = D;
const sticky = (cond, clearHours = 3) => { let okSince = null; return (g, was, t) => { const bad = cond(g); if (bad) { okSince = null; return true; } if (!was) return false; if (okSince === null) okSince = t; return t - okSince < clearHours * H; }; };
const stickyV = (fn, clear = 3) => { let okSince = null; return (g, was, t) => { const v = fn(g); if (v === true) { okSince = null; return true; } if (was) { if (okSince === null) okSince = t; if (t - okSince < clear * H) return true; } return v; }; };
const gates = { "B55 gate": (g) => g.down24 >= 0.55 };
const selectors = {
  random: (list) => (list.length ? list[Math.floor(rnd() * list.length)] : null),
  sensible: (list) => list.filter((f) => f.r24 < 0.12 && f.r4 > -0.03 && f.volRatio > 1).sort((a, b) => b.volRatio - a.volRatio)[0] ?? null
};
const t0 = btc.q[0].t + 8 * D, t1 = btc.q.at(-1).t - 1 * D;
const wins = []; for (let s = Math.ceil(t0 / D) * D; s + 7 * D < t1; s += 7 * D) { const a = closeAt(btc, s), b = closeAt(btc, s + 7 * D); if (a && b) wins.push({ s, ret: b / a - 1 }); }
const kind = (w) => (w.ret <= -0.03 ? "FALL" : w.ret >= 0.03 ? "RISE" : "SIDE");
console.log("markets", M.size, "weeks", wins.length, "FALL", wins.filter((w) => kind(w) === "FALL").length, "SIDE", wins.filter((w) => kind(w) === "SIDE").length, "RISE", wins.filter((w) => kind(w) === "RISE").length);
const out = {};
const defs = { "no defense": null, "tighten stop to -2% when 70% down": { thr: 0.70, mode: "tighten", tight: 2 }, "tighten to -1% when 70% down": { thr: 0.70, mode: "tighten", tight: 1 }, "tighten to -2% when 80% down": { thr: 0.80, mode: "tighten", tight: 2 }, "sell losers when 70% down": { thr: 0.70, mode: "sellLosers" }, "sell all when 70% down": { thr: 0.70, mode: "sellAll" }, "sell all when 80% down": { thr: 0.80, mode: "sellAll" }, "sell all when 60% down": { thr: 0.60, mode: "sellAll" } };
for (const [sel, fn] of Object.entries(selectors)) for (const [gn, gate0] of Object.entries(gates)) for (const [dn, defend] of Object.entries(defs)) {
  const a = out[sel + "|" + dn] ??= { FALL: { p: 0, w: 0, n: 0, h: 0 }, SIDE: { p: 0, w: 0, n: 0, h: 0 }, RISE: { p: 0, w: 0, n: 0, h: 0 }, ddw: 0 };
  for (const w of wins) { rngState = SEED + w.s % 1000; run.paused = false; const gate = gate0 && stickyV(gate0); const r = run(w.s, w.s + 7 * D, { selector: fn, gate, defend });
    const k = a[kind(w)]; k.p += r.pnl; k.n += r.n; k.w += 1; k.h += r.pausedHours; a.ddw = Math.max(a.ddw, r.dd); }
}
console.log(process.env.LABEL || "set");
for (const [k, a] of Object.entries(out)) { const f = (x) => (x.w ? (x.p / x.w).toFixed(0).padStart(5) : "  n/a"); const tw = a.FALL.w + a.SIDE.w + a.RISE.w; const tp = a.FALL.p + a.SIDE.p + a.RISE.p; const tn = a.FALL.n + a.SIDE.n + a.RISE.n;
  console.log(k.padEnd(52), "FALL", f(a.FALL), "SIDE", f(a.SIDE), "RISE", f(a.RISE), "| all/wk", (tp / tw).toFixed(0).padStart(5), "trades/wk", (tn / tw).toFixed(0).padStart(3), "paused%", ((a.FALL.h + a.SIDE.h + a.RISE.h) / (tw * 168) * 100).toFixed(0).padStart(3), "worstDD", (a.ddw * 100).toFixed(0) + "%"); }
