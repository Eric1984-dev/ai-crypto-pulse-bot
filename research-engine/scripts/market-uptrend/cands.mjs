// Candidate strategies for "buy when the market trends up". Each entry returns a score or null.
const MIN_TO = 200_000;
const liquid = (m, i) => m.to24[i] >= MIN_TO;

export function marketCtx(data, i) {
  const btc = data.bySym.get("BTC-EUR");
  const btcUp = btc.cf[i] > btc.sma144[i];
  // breadth: share of liquid markets above their daily EMA20
  let up = 0, n = 0;
  for (const m of data.markets) {
    if (!liquid(m, i) || Number.isNaN(m.dEma20[i]) || Number.isNaN(m.c[i])) continue;
    n++; if (m.cf[i] > m.dEma20[i]) up++;
  }
  const breadth = n ? up / n : 0;
  // BTC fast trend: 1h EMA20 > EMA50 and 24h return
  const btcFast = btc.ema20[i] > btc.ema50[i];
  const btcRet24 = btc.cf[i] / btc.cf[i - 24] - 1;
  const btcRet72 = btc.cf[i] / btc.cf[i - 72] - 1;
  const btcEma100 = btc.cf[i] > btc.ema100[i];
  return { btcUp, breadth, btcFast, btcRet24, btcRet72, btcEma100, btc };
}

export const TP = (p = {}) => {
  const o = { minRise: 10, maxRsi: 38, trail: 4, hard: 6, maxHold: 144, maxPos: 4, ...p };
  return { name: "TP", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold,
    entry(m, i, ctx) {
      if (!ctx.btcUp || m.to24[i] < MIN_TO) return null;
      const rise = (m.cf[i] / m.dClose7[i] - 1) * 100;
      if (!(rise >= o.minRise) || !(m.cf[i] > m.dEma20[i])) return null;
      if (!(m.rsi[i] <= o.maxRsi && m.rsi[i] < m.rsi[i - 1])) return null;
      return rise;
    } };
};

// A: relative-strength leaders while the market is up (breadth + BTC regime), pullback-free entry
export const RS = (p = {}) => {
  const o = { breadth: 0.5, lookback: 72, minRet: 5, maxRsi: 70, trail: 5, hard: 7, maxHold: 96, maxPos: 3, exitBreadth: 0.35, ...p };
  return { name: "RS", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold,
    exit: (m, i, pos, ctx) => (ctx.breadth < o.exitBreadth || !ctx.btcUp) ? "MARKET_OFF" : null,
    entry(m, i, ctx) {
      if (!ctx.btcUp || ctx.breadth < o.breadth || !liquid(m, i)) return null;
      const r = (m.cf[i] / m.cf[i - o.lookback] - 1) * 100;
      if (!(r >= o.minRet) || !(m.cf[i] > m.ema20[i] && m.ema20[i] > m.ema50[i]) || m.rsi[i] > o.maxRsi) return null;
      return r;
    } };
};

// B: majors trend ride: large caps, 1h EMA20>EMA50 cross while BTC above SMA144
export const MAJ = (p = {}) => {
  const o = { minTo: 2_000_000, trail: 4, hard: 6, maxHold: 168, maxPos: 3, ...p };
  return { name: "MAJ", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold,
    exit: (m, i) => m.ema20[i] < m.ema50[i] ? "CROSS_DOWN" : null,
    entry(m, i, ctx) {
      if (!ctx.btcUp || m.to24[i] < o.minTo) return null;
      if (!(m.ema20[i] > m.ema50[i] && m.ema20[i - 1] <= m.ema50[i - 1])) return null;
      if (!(m.cf[i] > m.sma144[i])) return null;
      return m.to24[i];
    } };
};

// C: regime flip: BTC crosses back above its SMA144 -> buy the strongest liquid coins
export const FLIP = (p = {}) => {
  const o = { trail: 5, hard: 7, maxHold: 120, maxPos: 3, within: 6, ...p };
  return { name: "FLIP", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold,
    exit: (m, i, pos, ctx) => !ctx.btcUp ? "MARKET_OFF" : null,
    entry(m, i, ctx) {
      if (!ctx.btcUp || !liquid(m, i)) return null;
      const b = ctx.btc; let flipped = false;
      for (let k = 1; k <= o.within; k++) if (b.cf[i - k] <= b.sma144[i - k]) { flipped = true; break; }
      if (!flipped) return null;
      if (!(m.cf[i] > m.ema50[i])) return null;
      return m.cf[i] / m.cf[i - 72];
    } };
};

// D: momentum continuation: new 48h high on 2x volume while market up
export const BRK = (p = {}) => {
  const o = { volX: 2, trail: 3, hard: 5, maxHold: 48, maxPos: 3, breadth: 0.5, ...p };
  return { name: "BRK", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold,
    entry(m, i, ctx) {
      if (!ctx.btcUp || ctx.breadth < o.breadth || !liquid(m, i)) return null;
      if (!(m.cf[i] > m.hi48[i]) || !(m.v[i] >= o.volX * m.vavg48[i])) return null;
      if (!(m.cf[i] > m.dEma20[i])) return null;
      return m.v[i] / m.vavg48[i];
    } };
};

// E: shallow dip in uptrend for majors-ish (more frequent cousin of TP): coin above daily EMA20 and 1h EMA50,
// RSI14 dips below X while BTC up and breadth healthy; take-profit target + trail
export const DIP = (p = {}) => {
  const o = { maxRsi: 35, breadth: 0.5, target: 0, trail: 3, hard: 5, maxHold: 48, maxPos: 3, minTo: MIN_TO, ...p };
  return { name: "DIP", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold, target: o.target || undefined,
    entry(m, i, ctx) {
      if (!ctx.btcUp || ctx.breadth < o.breadth || m.to24[i] < o.minTo) return null;
      if (!(m.cf[i] > m.dEma20[i])) return null;
      if (!(m.rsi[i] <= o.maxRsi && m.rsi[i] < m.rsi[i - 1])) return null;
      return -m.rsi[i];
    } };
};

// F: daily trend following. Decisions only at the daily close (23:00 UTC bar).
const isDayClose = (data, i) => ((data.t0 + i * 3600e3) % 86400e3) === 23 * 3600e3;
export const DTF = (p = {}) => {
  const o = { hiDays: 20, trail: 12, hard: 12, maxHold: 24 * 30, maxPos: 4, btcDaily: 50, exitDays: 10, minTo: MIN_TO, ...p };
  let dataRef = null;
  return { name: "DTF", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold,
    bind(d) { dataRef = d; },
    exit(m, i) {
      if (!isDayClose(dataRef, i) || !o.exitDays) return null;
      let lo = Infinity; for (let k = 1; k <= o.exitDays; k++) lo = Math.min(lo, m.cf[i - 24 * k]);
      return m.cf[i] < lo ? "DAILY_LOW" : null;
    },
    entry(m, i, ctx) {
      if (!isDayClose(dataRef, i) || m.to24[i] < o.minTo) return null;
      const b = ctx.btc; let s = 0; for (let k = 0; k < o.btcDaily; k++) s += b.cf[i - 24 * k];
      if (!(b.cf[i] > s / o.btcDaily)) return null;
      let hi = -Infinity; for (let k = 1; k <= o.hiDays; k++) hi = Math.max(hi, m.cf[i - 24 * k]);
      if (!(m.cf[i] > hi)) return null;
      return m.cf[i] / m.cf[i - 24 * 7];
    } };
};

// TPX: generalised Trend Pullback (rise over k daily closes, RSI dip), for activity/profit grids.
export const TPX = (p = {}) => {
  const o = { days: 7, minRise: 10, maxRsi: 38, trail: 4, hard: 6, maxHold: 144, maxPos: 4, breadth: 0, minTo: MIN_TO, name: "TPX", ...p };
  let dataRef = null;
  return { name: o.name, maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold, target: o.target,
    bind(d) { dataRef = d; },
    entry(m, i, ctx) {
      if (!ctx.btcUp || ctx.breadth < o.breadth || m.to24[i] < o.minTo) return null;
      const hourOfDay = ((dataRef.t0 + i * 3600e3) % 86400e3) / 3600e3;
      const prevDayEnd = i - hourOfDay - 1;
      const ref = m.cf[prevDayEnd - 24 * (o.days - 1)];
      const rise = (m.cf[i] / ref - 1) * 100;
      if (!(rise >= o.minRise) || !(m.cf[i] > m.dEma20[i])) return null;
      if (!(m.rsi[i] <= o.maxRsi && m.rsi[i] < m.rsi[i - 1])) return null;
      return rise;
    } };
};

// OS: deep 1h oversold in an uptrending coin, quick exit when RSI recovers.
export const OS = (p = {}) => {
  const o = { maxRsi: 25, rsiExit: 55, trail: 0, hard: 5, maxHold: 24, maxPos: 3, btc: true, trend: "dEma20", minTo: MIN_TO, minRise: -Infinity, ...p };
  let dataRef = null;
  return { name: "OS", maxPos: o.maxPos, trail: o.trail, hard: o.hard, maxHold: o.maxHold, target: o.target,
    bind(d) { dataRef = d; },
    exit: (m, i) => o.rsiExit && m.rsi[i] >= o.rsiExit ? "RSI_EXIT" : null,
    entry(m, i, ctx) {
      if ((o.btc && !ctx.btcUp) || m.to24[i] < o.minTo) return null;
      if (o.trend && !(m.cf[i] > m[o.trend][i])) return null;
      if (!(m.rsi[i] <= o.maxRsi)) return null;
      if (o.minRise > -Infinity) { const r = (m.cf[i] / m.cf[i - 168] - 1) * 100; if (!(r >= o.minRise)) return null; }
      return -m.rsi[i];
    } };
};
// TPN: Trend Pullback without BTC regime, optional RSI exit
export const TPN = (p = {}) => { const s = TPX({ name: "TPN", ...p }); const e = s.entry; s.entry = (m, i, ctx) => e(m, i, { ...ctx, btcUp: true }); if (p.rsiExit) s.exit = (m, i) => m.rsi[i] >= p.rsiExit ? "RSI_EXIT" : null; return s; };
export const TPR = (p = {}) => { const s = TPX({ name: "TPR", ...p }); s.exit = (m, i) => m.rsi[i] >= p.rsiExit ? "RSI_EXIT" : null; return s; };
