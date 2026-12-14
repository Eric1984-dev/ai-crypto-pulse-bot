// Research model: hourly bars from 15m candles, indicators per market on a global hourly timeline.
import fs from "node:fs";
const H = 3600e3, D = 86400e3;
const STABLE = new Set(["EURC-EUR", "USDC-EUR", "USDT-EUR", "EURS-EUR", "DAI-EUR"]);

export function load(dir, bookPath) {
  const book = JSON.parse(fs.readFileSync(bookPath));
  const spreadOf = new Map(book.filter((b) => b.bid && b.ask).map((b) => [b.market, (b.ask - b.bid) / ((+b.ask + +b.bid) / 2)]));
  const raw = new Map();
  let t0 = Infinity, t1 = -Infinity;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith("_15m.json"))) {
    const sym = f.replace("_15m.json", "");
    if (STABLE.has(sym) || !spreadOf.has(sym)) continue;
    const q = JSON.parse(fs.readFileSync(dir + "/" + f));
    if (q.length < 2000) continue;
    raw.set(sym, q);
    t0 = Math.min(t0, Math.floor(+q[0][0] / H) * H); t1 = Math.max(t1, Math.floor(+q.at(-1)[0] / H) * H);
  }
  const N = (t1 - t0) / H + 1;
  const markets = [];
  for (const [sym, q] of raw) {
    const o = new Float64Array(N).fill(NaN), h = new Float64Array(N).fill(NaN), l = new Float64Array(N).fill(NaN),
      c = new Float64Array(N).fill(NaN), v = new Float64Array(N).fill(0);
    for (const r of q) {
      const i = (Math.floor(+r[0] / H) * H - t0) / H;
      const ro = +r[1], rh = +r[2], rl = +r[3], rc = +r[4], rv = +r[5];
      if (Number.isNaN(o[i])) { o[i] = ro; h[i] = rh; l[i] = rl; }
      else { h[i] = Math.max(h[i], rh); l[i] = Math.min(l[i], rl); }
      c[i] = rc; v[i] += rv * rc;
    }
    // forward fill closes for indicator continuity (no trade on missing bars)
    const cf = new Float64Array(N); let last = NaN;
    for (let i = 0; i < N; i++) { if (!Number.isNaN(c[i])) last = c[i]; cf[i] = last; }
    markets.push({ sym, o, h, l, c, cf, v, spread: spreadOf.get(sym) });
  }
  for (const m of markets) indicators(m, N, t0);
  return { t0, N, markets, bySym: new Map(markets.map((m) => [m.sym, m])) };
}

function indicators(m, N, t0) {
  const { cf, v } = m;
  // turnover over 24 previous hours (excluding current)
  m.to24 = new Float64Array(N);
  let s = 0;
  for (let i = 0; i < N; i++) { m.to24[i] = s; s += v[i]; if (i >= 24) s -= v[i - 24]; }
  // Correct: to24[i] = sum v[i-24..i-1]
  // Wilder RSI14 on hourly closes
  m.rsi = new Float64Array(N).fill(NaN);
  let ag = 0, al = 0, n = 0;
  for (let i = 1; i < N; i++) {
    const d = cf[i] - cf[i - 1]; if (Number.isNaN(d)) continue;
    const g = Math.max(d, 0), lo = Math.max(-d, 0);
    if (n < 14) { ag += g / 14; al += lo / 14; n++; if (n === 14) m.rsi[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); }
    else { ag = (ag * 13 + g) / 14; al = (al * 13 + lo) / 14; m.rsi[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); }
  }
  const ema = (p) => { const k = 2 / (p + 1); const out = new Float64Array(N).fill(NaN); let e = NaN, cnt = 0;
    for (let i = 0; i < N; i++) { const x = cf[i]; if (Number.isNaN(x)) continue; cnt++; e = Number.isNaN(e) ? x : e + k * (x - e); if (cnt >= p) out[i] = e; } return out; };
  m.ema20 = ema(20); m.ema50 = ema(50); m.ema100 = ema(100);
  // daily closes (UTC day), EMA20 daily of closed days, value usable at hour i = from days before current day
  const dayOf = (i) => Math.floor((t0 + i * H) / D);
  m.dEma20 = new Float64Array(N).fill(NaN); m.dClose7 = new Float64Array(N).fill(NaN); m.dClose3 = new Float64Array(N).fill(NaN);
  const closes = []; let curDay = dayOf(0); let lastClose = NaN; let e = NaN, cnt = 0; const k = 2 / 21;
  for (let i = 0; i < N; i++) {
    const d = dayOf(i);
    if (d !== curDay) { if (!Number.isNaN(lastClose)) { closes.push(lastClose); cnt++; e = Number.isNaN(e) ? lastClose : e + k * (lastClose - e); } curDay = d; }
    if (!Number.isNaN(cf[i])) lastClose = cf[i];
    if (cnt >= 20) m.dEma20[i] = e;
    // the engine uses the hourly close of the bar that closes at i+1 vs daily.at(-7): closes[len-7] when decision is made after bar i
    if (closes.length >= 7) m.dClose7[i] = closes[closes.length - 7];
    if (closes.length >= 3) m.dClose3[i] = closes[closes.length - 3];
  }
  // SMA144 hourly
  m.sma144 = new Float64Array(N).fill(NaN); let ss = 0;
  for (let i = 0; i < N; i++) { ss += cf[i] || 0; if (i >= 144) ss -= cf[i - 144] || 0; if (i >= 143) m.sma144[i] = ss / 144; }
  m.hi48 = new Float64Array(N).fill(NaN);
  for (let i = 48; i < N; i++) { let mx = -Infinity; for (let j = i - 48; j < i; j++) if (cf[j] > mx) mx = cf[j]; m.hi48[i] = mx; }
  m.vavg48 = new Float64Array(N).fill(NaN);
  let vs = 0; for (let i = 0; i < N; i++) { if (i >= 48) m.vavg48[i] = vs / 48; vs += v[i]; if (i >= 48) vs -= v[i - 48]; }
}

// Portfolio simulation. strategies: [{ name, maxPos, entry(m,i,ctx)->score|null, trail, hard, maxHold, exit?(m,i,p,ctx)->reason|null }]
export function simulate(data, strategies, { from, to, budget = 1100, maxTotal = 7, start = 2000, fee = 0.0025, slip = 0.001, maxSpread = 0.0025, ctxFn } = {}) {
  const { t0, N, markets } = data;
  const i0 = Math.max(200, Math.ceil((from - t0) / H)), i1 = Math.min(N - 1, Math.floor((to - t0) / H));
  let cash = start; const open = []; const trades = []; const lastT = new Map(), lastLoss = new Map();
  let peak = start, maxDD = 0;
  const value = (i) => open.reduce((s, p) => s + p.qty * (Number.isNaN(p.m.cf[i]) ? p.entry : p.m.cf[i]), cash);
  const close = (p, px, i, why) => {
    const proceeds = p.qty * px * (1 - slip) * (1 - fee); cash += proceeds;
    const pnl = proceeds - p.cost;
    trades.push({ s: p.st.name, sym: p.m.sym, ei: p.i, xi: i, pnl, ret: pnl / p.cost, why });
    open.splice(open.indexOf(p), 1); lastT.set(p.m.sym, i); if (pnl < 0) lastLoss.set(p.m.sym, i);
  };
  for (let i = i0; i < i1; i++) {
    // bar i is the hour [t, t+1h). Stops inside bar i for positions entered before it.
    for (const p of [...open]) {
      if (p.i >= i) continue;
      const m = p.m; if (Number.isNaN(m.l[i])) continue;
      const stopPx = p.entry * (1 - p.st.hard / 100);
      if (m.l[i] <= stopPx) { close(p, Math.min(m.o[i], stopPx), i, "HARD"); continue; }
    }
    // decision after close of bar i, fills at open of bar i+1
    const ctx = ctxFn ? ctxFn(data, i) : {};
    for (const p of [...open]) {
      const m = p.m, c = m.cf[i];
      p.hw = Math.max(p.hw, c);
      let why = null;
      if (p.st.trail && c <= p.hw * (1 - p.st.trail / 100)) why = "TRAIL";
      else if ((i + 1 - p.i) >= p.st.maxHold) why = "TIME";
      else if (p.st.target && c >= p.entry * (1 + p.st.target / 100)) why = "TARGET";
      else if (p.st.exit) why = p.st.exit(m, i, p, ctx);
      if (why) { const px = m.o[i + 1]; close(p, Number.isNaN(px) ? c : px, i + 1, why); }
    }
    const pv = value(i);
    for (const st of strategies) {
      const cands = [];
      for (const m of markets) {
        if (Number.isNaN(m.c[i]) || Number.isNaN(m.o[i + 1]) || m.spread > maxSpread) continue;
        const sc = st.entry(m, i, ctx); if (sc !== null && sc !== undefined) cands.push([sc, m]);
      }
      cands.sort((a, b) => b[0] - a[0]);
      for (const [, m] of cands) {
        if (open.some((p) => p.m === m)) continue;
        if (open.filter((p) => p.st === st).length >= st.maxPos || open.length >= maxTotal) break;
        const lt = lastT.get(m.sym), ll = lastLoss.get(m.sym);
        if ((lt !== undefined && i + 1 - lt < 1) || (ll !== undefined && i + 1 - ll < 24)) continue;
        const invested = open.reduce((s, p) => s + p.notional, 0);
        const notional = Math.min(pv * 0.10, budget - invested);
        if (notional < 20 || cash < notional * (1 + fee)) break;
        const fill = m.o[i + 1] * (1 + slip);
        cash -= notional * (1 + fee);
        open.push({ st, m, i: i + 1, entry: fill, hw: fill, qty: notional / fill, cost: notional * (1 + fee), notional });
      }
    }
    const v = value(i); peak = Math.max(peak, v); maxDD = Math.max(maxDD, (peak - v) / peak);
  }
  for (const p of [...open]) close(p, p.m.cf[i1], i1, "END");
  return summarize(trades, maxDD, (i1 - i0) / 24);
}

export function summarize(trades, maxDD, days) {
  const by = {};
  const add = (k, t) => { const b = by[k] ||= { n: 0, pnl: 0, gp: 0, gl: 0, w: 0, hold: 0 }; b.n++; b.pnl += t.pnl; b.hold += t.xi - t.ei; if (t.pnl > 0) { b.w++; b.gp += t.pnl; } else b.gl -= t.pnl; };
  for (const t of trades) { add("ALL", t); add(t.s, t); }
  const out = {};
  for (const [k, b] of Object.entries(by)) out[k] = { n: b.n, perWeek: +(b.n / days * 7).toFixed(2), pnl: +b.pnl.toFixed(1), pf: +(b.gp / Math.max(b.gl, 1e-9)).toFixed(2), win: +(b.w / b.n * 100).toFixed(0), hold: +(b.hold / b.n).toFixed(1) };
  out.maxDD = +(maxDD * 100).toFixed(1);
  out.trades = trades;
  return out;
}
