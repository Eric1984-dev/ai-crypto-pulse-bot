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
function run(from, to, { selector, gate, trail, push = true }) {
  let cash = 2000; const open = []; const cool = new Map(); const lossCool = new Map(); const trades = [];
  let peak = 2000, maxDD = 0, dayStart = 2000, curDay = -1, lastV = 2000, blockedHours = 0;
  const net = (qty, px) => qty * px * (1 - SLIP) * (1 - FEE);
  const close = (p, px, t, why) => { const proceeds = net(p.qty, px); cash += proceeds; const pnl = proceeds - p.cost; trades.push({ pnl, why, sym: p.sym, hrs: (t - p.t) / H });
    cool.set(p.sym, t); if (pnl < 0) lossCool.set(p.sym, t); open.splice(open.indexOf(p), 1); };
  for (let t = Math.ceil(from / H) * H; t < to; t += H) {
    // manage open positions candle by candle through the hour that just started
    for (let s = t - H; s < t; s += Q) {
      for (const p of [...open]) {
        const m = M.get(p.sym), i = at(m, s); if (i === undefined || s < p.t) continue; const b = m.q[i];
        if (s >= p.t + 36 * H) { close(p, b.o, s, "TIME"); continue; }
        if (!p.armed) {
          if (b.l <= p.stop) { close(p, Math.min(b.o, p.stop), s, "STOP"); continue; }
          if (b.h >= p.tgt) { if (!trail) { close(p, p.tgt, s, "TARGET"); continue; } p.armed = true; p.hw = Math.max(p.tgt, b.h); p.tstop = Math.max(p.tgt * 0.97, p.hw * 0.97); }
        } else { if (b.l <= p.tstop) { close(p, Math.min(b.o, p.tstop), s, "TRAIL"); continue; } p.hw = Math.max(p.hw, b.h); p.tstop = Math.max(p.tstop, p.hw * 0.97); }
      }
    }
    // Risk Manager limits that exist in production: daily drawdown 5% and portfolio drawdown 15% block new entries
    const day = Math.floor(t / D); if (day !== curDay) { curDay = day; dayStart = lastV; }
    const limited = lastV <= dayStart * 0.95 || lastV <= peak * 0.85; if (limited) blockedHours++;
    // entry decision at the hourly close
    if (push && !limited && open.length < SLOTS && cash >= SIZE * (1 + FEE)) {
      const fb = feat(btc, t); const feats = [];
      for (const [sym, m] of M) { if (sym === "BTC-EUR" && false) continue; const f = feat(m, t); if (f) feats.push({ sym, m, ...f }); }
      const breadthDown = feats.filter((f) => f.r24 < 0).length / Math.max(1, feats.length);
      const paused = gate && fb && (fb.r24 <= -0.03 || breadthDown >= 0.65);
      if (!paused) {
        const liquid = feats.filter((f) => f.turn >= 300000 && !open.some((p) => p.sym === f.sym)
          && !(cool.get(f.sym) > t - H) && !(lossCool.get(f.sym) > t - D));
        const pick = selector(liquid);
        if (pick) { const px = openAt(pick.m, t); if (px) { const e = px * (1 + SLIP); cash -= SIZE * (1 + FEE);
          open.push({ sym: pick.sym, t, qty: SIZE / e, cost: SIZE * (1 + FEE), stop: e * 0.965, tgt: e * 1.06 }); } }
      }
    }
    let v = cash; for (const p of open) v += p.qty * (closeAt(M.get(p.sym), t) ?? p.cost / p.qty) * (1 - SLIP) * (1 - FEE);
    lastV = v; peak = Math.max(peak, v); maxDD = Math.max(maxDD, (peak - v) / peak);
  }
  for (const p of [...open]) close(p, closeAt(M.get(p.sym), to) ?? p.cost / p.qty, to, "END");
  const pnl = trades.reduce((s, x) => s + x.pnl, 0);
  return { n: trades.length, win: trades.filter((x) => x.pnl > 0).length / Math.max(1, trades.length), pnl, dd: maxDD,
    stops: trades.filter((x) => x.why === "STOP").length, blocked: blockedHours };
}
const selectors = {
  random: (list) => (list.length ? list[Math.floor(rnd() * list.length)] : null),
  // stand-in for "best moderate-conviction pick": active volume, not already extended
  sensible: (list) => list.filter((f) => f.r24 < 0.12 && f.r4 > -0.03 && f.volRatio > 1).sort((a, b) => b.volRatio - a.volRatio)[0] ?? null
};
// windows: 7-day periods ranked by BTC change
const t0 = btc.q[0].t + 3 * D, t1 = btc.q.at(-1).t - 1 * D;
const wins = [];
for (let s = Math.ceil(t0 / D) * D; s + 7 * D < t1; s += 7 * D) { const a = closeAt(btc, s), b = closeAt(btc, s + 7 * D); if (a && b) wins.push({ s, ret: b / a - 1 }); }
wins.sort((a, b) => a.ret - b.ret);
const pick = [...wins.slice(0, 10).map((w) => ({ ...w, kind: "FALL" })), ...wins.slice(Math.floor(wins.length / 2) - 1, Math.floor(wins.length / 2) + 1).map((w) => ({ ...w, kind: "SIDE" })), ...wins.slice(-6).map((w) => ({ ...w, kind: "RISE" }))];
const variants = { "push, plan": {}, "push, plan, trail": { trail: true }, "push + gate": { gate: true }, "gate + trail": { gate: true, trail: true }, "no push (nothing)": { push: false } };
console.log("markets", M.size, "windows", wins.length);
for (const [sel, fn] of Object.entries(selectors)) {
  console.log(`\n== selector: ${sel} (7-day windows, 150 EUR per position, 10 slots) ==`);
  console.log("window start  BTC7d | variant              n  win%   net EUR  maxDD% stops");
  const tot = {};
  for (const w of pick) {
    for (const [vn, v] of Object.entries(variants)) {
      if (vn.startsWith("no push")) continue;
      rngState = SEED; const r = run(w.s, w.s + 7 * D, { selector: fn, ...v });
      (tot[w.kind] ??= {}); (tot[w.kind][vn] ??= { pnl: 0, n: 0, w: 0, dd: 0 }); const a = tot[w.kind][vn]; a.pnl += r.pnl; a.n += r.n; a.w += r.win * r.n; a.dd = Math.max(a.dd, r.dd); a.weeks = (a.weeks || 0) + 1; a.blocked = (a.blocked || 0) + r.blocked;
      console.log(`${w.kind} ${new Date(w.s).toISOString().slice(0, 10)} ${(w.ret * 100).toFixed(1).padStart(6)}% | ${vn.padEnd(18)} ${String(r.n).padStart(3)} ${(r.win * 100).toFixed(0).padStart(4)}% ${r.pnl.toFixed(0).padStart(8)} ${(r.dd * 100).toFixed(1).padStart(7)} ${String(r.stops).padStart(4)}`);
    }
  }
  console.log("-- totals per kind of week --");
  for (const [kind, vs] of Object.entries(tot)) for (const [vn, a] of Object.entries(vs)) console.log(`${kind.padEnd(5)} ${vn.padEnd(18)} trades ${String(a.n).padStart(4)} win ${(a.w / Math.max(1, a.n) * 100).toFixed(0)}% net EUR ${a.pnl.toFixed(0).padStart(6)} per week ${(a.pnl / a.weeks).toFixed(0).padStart(5)} worst maxDD ${(a.dd * 100).toFixed(1)}% hours-blocked-by-limits ${a.blocked}/${a.weeks * 168}`);
}
