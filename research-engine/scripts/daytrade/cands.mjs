// Day-trade candidates. Hourly bars; fills next open; costs 0.25% + 0.10% per side.
const H = 3600e3, D = 86400e3;
const F = Float64Array;

// Extra per-market series: previous UTC day low/high/close, today's VWAP and open, 24h VWAP, ATR14 (1h).
export function prep(data) {
  if (data.__dt) return;
  data.__dt = true;
  const { t0, N } = data;
  for (const m of data.markets) {
    m.pdLow = new F(N).fill(NaN); m.pdHigh = new F(N).fill(NaN); m.pdClose = new F(N).fill(NaN);
    m.dOpen = new F(N).fill(NaN); m.dVwap = new F(N).fill(NaN); m.vwap24 = new F(N).fill(NaN); m.atr = new F(N).fill(NaN);
    m.hod = new Int8Array(N);
    let day = -1, lo = Infinity, hi = -Infinity, cl = NaN, pLo = NaN, pHi = NaN, pCl = NaN, dO = NaN, pv = 0, vv = 0;
    let atr = NaN, an = 0;
    const pvq = [], vq = []; let pvs = 0, vs = 0;
    for (let i = 0; i < N; i++) {
      const d = Math.floor((t0 + i * H) / D);
      m.hod[i] = (t0 + i * H) / H % 24;
      if (d !== day) { if (day >= 0 && lo < Infinity) { pLo = lo; pHi = hi; pCl = cl; } day = d; lo = Infinity; hi = -Infinity; dO = m.o[i]; pv = 0; vv = 0; }
      const c = m.c[i];
      if (!Number.isNaN(c)) {
        lo = Math.min(lo, m.l[i]); hi = Math.max(hi, m.h[i]); cl = c;
        const typ = (m.h[i] + m.l[i] + c) / 3, vol = m.v[i] / c; // v holds quote volume
        pv += typ * vol; vv += vol;
        pvs += typ * vol; vs += vol; pvq.push(typ * vol); vq.push(vol);
        if (pvq.length > 24) { pvs -= pvq.shift(); vs -= vq.shift(); }
        const prev = m.cf[i - 1];
        const tr = Math.max(m.h[i] - m.l[i], Math.abs(m.h[i] - prev) || 0, Math.abs(m.l[i] - prev) || 0);
        if (an < 14) { atr = Number.isNaN(atr) ? tr / 14 : atr + tr / 14; an++; } else atr = (atr * 13 + tr) / 14;
      }
      m.pdLow[i] = pLo; m.pdHigh[i] = pHi; m.pdClose[i] = pCl; m.dOpen[i] = dO;
      m.dVwap[i] = vv > 0 ? pv / vv : NaN; m.vwap24[i] = vs > 0 ? pvs / vs : NaN; m.atr[i] = an >= 14 ? atr : NaN;
    }
  }
}

// S1 liquidity sweep: bar i trades below yesterday's low by >= depth%, and closes back above it.
export const SWP = (p = {}) => {
  const o = { depth: 0.5, minTo: 1_000_000, volX: 1.5, target: 3, hard: 4, trail: 0, maxHold: 24, maxPos: 3, regime: true, ...p };
  return { name: "SWP", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold, target: o.target,
    bind: prep,
    entry(m, i, ctx) {
      if (o.regime && !ctx.btcUp) return null;
      if (m.to24[i] < o.minTo) return null;
      const L = m.pdLow[i];
      if (!(m.l[i] <= L * (1 - o.depth / 100) && m.c[i] > L)) return null;
      if (!(m.v[i] >= o.volX * m.vavg48[i])) return null;
      return m.c[i] / m.l[i];
    } };
};

// S2 VWAP stretch: close below 24h VWAP by >= k ATR, in a BTC-up regime; exit at VWAP (custom) or target.
export const VWS = (p = {}) => {
  const o = { k: 3, minTo: 2_000_000, hard: 4, trail: 0, maxHold: 12, maxPos: 3, target: 0, green: true, ...p };
  return { name: "VWS", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold, target: o.target,
    bind: prep,
    exit: (m, i) => (!o.target && m.c[i] >= m.vwap24[i]) ? "VWAP" : null,
    entry(m, i, ctx) {
      if (!ctx.btcUp || m.to24[i] < o.minTo) return null;
      const gap = (m.vwap24[i] - m.c[i]) / m.atr[i];
      if (!(gap >= o.k)) return null;
      if (o.green && !(m.c[i] > m.o[i])) return null;
      const room = m.vwap24[i] / m.c[i] - 1;
      if (room < 0.012) return null; // the move back to VWAP must at least cover costs
      return gap;
    } };
};

// S3 up-day pullback: coin is up >= rise% since today's UTC open with BTC up, dips back to the day VWAP
// and the hour closes green; out at end of day (hour 23) or target/stop.
export const UDP = (p = {}) => {
  const o = { rise: 6, minTo: 1_000_000, target: 3, hard: 3, trail: 0, maxHold: 20, maxPos: 3, near: 0.5, lastEntryHour: 18, ...p };
  return { name: "UDP", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold, target: o.target,
    bind: prep,
    exit: (m, i) => m.hod[i] === 23 ? "EOD" : null,
    entry(m, i, ctx) {
      if (!ctx.btcUp || m.to24[i] < o.minTo || m.hod[i] > o.lastEntryHour || m.hod[i] < 2) return null;
      const dayHigh = m.h[i]; // approximate: require the day rose
      const up = (m.c[i] / m.dOpen[i] - 1) * 100;
      if (!(up >= o.rise)) return null;
      const dist = (m.c[i] / m.dVwap[i] - 1) * 100;
      if (!(dist >= 0 && dist <= o.near)) return null;
      if (!(m.c[i] > m.o[i])) return null;
      return up;
    } };
};

// S4 Flush Rebound: BTC down >= btcDrop% over 24h, a liquid coin down >= drop% over 24h; buy, hold <= maxHold.
export const FLR = (p = {}) => {
  const o = { btcDrop: 5, drop: 10, minTo: 500_000, green: false, target: 0, hard: 8, trail: 0, maxHold: 24, maxPos: 4, ...p };
  return { name: "FLR", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold, target: o.target,
    bind: prep,
    entry(m, i, ctx) {
      if (!(ctx.btcRet24 <= -o.btcDrop / 100) || m.to24[i] < o.minTo) return null;
      const r24 = m.cf[i] / m.cf[i - 24] - 1;
      if (!(r24 <= -o.drop / 100)) return null;
      if (o.green && !(m.c[i] > m.o[i])) return null;
      return -r24;
    } };
};

// S5 Flush Rebound with Bitcoin turn confirmation.
export const FLT = (p = {}) => {
  const o = { btcDrop: 5, drop: 10, btcBounce: 1.5, minTo: 500_000, target: 0, hard: 8, trail: 0, maxHold: 24, maxPos: 4, ...p };
  let btc;
  return { name: "FLT", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold, target: o.target,
    bind(data) { prep(data); btc = data.bySym.get("BTC-EUR"); },
    entry(m, i, ctx) {
      if (m.to24[i] < o.minTo) return null;
      // Bitcoin fell >= btcDrop% from its 24h high, and now closes green >= btcBounce% above its 24h low.
      let hi = -Infinity, lo = Infinity;
      for (let j = i - 24; j <= i; j++) { if (btc.h[j] > hi) hi = btc.h[j]; if (btc.l[j] < lo) lo = btc.l[j]; }
      if (!(lo <= hi * (1 - o.btcDrop / 100))) return null;
      if (!(btc.c[i] > btc.o[i] && btc.c[i] >= lo * (1 + o.btcBounce / 100))) return null;
      if (!(btc.c[i - 1] < lo * (1 + o.btcBounce / 100))) return null; // first hour of the turn only
      let mhi = -Infinity; for (let j = i - 24; j <= i; j++) if (m.h[j] > mhi) mhi = m.h[j];
      const dd = 1 - m.c[i] / mhi;
      if (!(dd >= o.drop / 100)) return null;
      return dd;
    } };
};

// S6 Large-cap dip: a top-liquidity coin closes >= drop% below its close 12h ago; at most `breadth`
// liquid coins dropping that much at once (single-coin dips, not market crashes).
export const LCD = (p = {}) => {
  const o = { drop: 8, lookback: 12, minTo: 3_000_000, breadth: 3, target: 4, hard: 10, trail: 0, maxHold: 36, maxPos: 3, ...p };
  let cache = new Map();
  return { name: "LCD", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold, target: o.target,
    bind(data) { prep(data); cache = new Map(); this.data = data; },
    entry(m, i) {
      if (m.to24[i] < o.minTo) return null;
      const r = m.cf[i] / m.cf[i - o.lookback] - 1;
      if (!(r <= -o.drop / 100)) return null;
      let count = cache.get(i);
      if (count === undefined) {
        count = 0;
        for (const x of this.data.markets) if (x.to24[i] >= o.minTo && x.cf[i] / x.cf[i - o.lookback] - 1 <= -o.drop / 100) count++;
        cache.set(i, count);
      }
      if (count > o.breadth) return null;
      return -r;
    } };
};
