// Real-engine replay of ALL paper strategies together (Crash Rebound, Deep Dip, Trend Pullback,
// optionally Flash Dip) with the Risk Manager limits of paper-trading-service.mjs.
// One engine cycle five minutes after every 15m close; fills at the next 15m open; hard stops per
// strategy on 15m lows. Usage: ENGINE=<engine.mjs> DATA_DIR=<dir> BOOK=<book> FROM TO [ACTIVE=v1,v2] node replay.mjs
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const eng = await import(pathToFileURL(process.env.ENGINE).href);
const ACTIVE = process.env.ACTIVE ? process.env.ACTIVE.split(",") : [...eng.ACTIVE_PAPER_STRATEGY_VERSIONS];
const PRIORITY = new Map(eng.PAPER_STRATEGIES.map((s) => [s.version, s.priority]));
const HARD = { "3.3.0-crash-rebound": 10, "3.4.0-deep-dip": 15, "3.5.1-trend-pullback": 6, "3.6.0-flash-dip": eng.FLASH_DIP_RULES?.hardStopPct ?? 12 };
const CAP = { "3.3.0-crash-rebound": eng.CRASH_REBOUND_RULES.basketSize, "3.4.0-deep-dip": eng.DEEP_DIP_RULES.maxOpenPositions,
  "3.5.1-trend-pullback": eng.TREND_PULLBACK_RULES.maxOpenPositions, "3.6.0-flash-dip": eng.FLASH_DIP_RULES?.maxOpenPositions ?? 3 };
const CR = "3.3.0-crash-rebound";
const DIR = process.env.DATA_DIR + "/";
const FROM = Date.parse(process.env.FROM), TO = Date.parse(process.env.TO);
const Q = 900e3, H = 3600e3, D = 86400e3, FEE = 0.0025, SLIP = 0.001, START = 2000, BUDGET = 1100;
const STABLE = new Set(["EURC-EUR", "USDC-EUR", "USDT-EUR", "EURS-EUR", "DAI-EUR"]);
const book = JSON.parse(fs.readFileSync(process.env.BOOK));
const spreadOf = new Map(book.filter((b) => b.bid && b.ask).map((b) => [b.market, (b.ask - b.bid) / ((+b.ask + +b.bid) / 2)]));
const agg = (q, step) => { const out = []; let c = null; for (const r of q) { const t = Math.floor(r.t / step) * step;
  if (!c || c.t !== t) { if (c) out.push(c); c = { t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v }; } else { c.h = Math.max(c.h, r.h); c.l = Math.min(c.l, r.l); c.c = r.c; c.v += r.v; } }
  if (c) out.push(c); return out; };
const M = new Map();
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith("_15m.json"))) {
  const sym = f.replace("_15m.json", "");
  if (STABLE.has(sym) || !spreadOf.has(sym)) continue;
  const q = JSON.parse(fs.readFileSync(DIR + f)).map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
  if (q.length < 2000) continue;
  const m = { q, h1: agg(q, H), d1: agg(q, D), spread: spreadOf.get(sym) };
  m.idx = new Map(q.map((b, i) => [b.t, i])); m.h1idx = new Map(m.h1.map((b, i) => [b.t, i])); m.d1idx = new Map(m.d1.map((b, i) => [b.t, i]));
  M.set(sym, m);
}
const row = (sym, interval, b) => ({ symbol: sym, interval, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v, timestamp: new Date(b.t).toISOString() });
function before(arr, idx, step, now, n) {
  let t = Math.floor(now / step) * step - step, i = idx.get(t);
  for (let k = 0; i === undefined && k < 3; k++) { t -= step; i = idx.get(t); }
  return i === undefined ? [] : arr.slice(Math.max(0, i - n + 1), i + 1);
}
const candlesFor = (sym, now) => { const m = M.get(sym); return [
  ...before(m.q, m.idx, Q, now, 110).map((b) => row(sym, "15m", b)),
  ...before(m.h1, m.h1idx, H, now, 150).map((b) => row(sym, "1h", b)),
  ...before(m.d1, m.d1idx, D, now, 100).map((b) => row(sym, "1d", b))]; };
const closeOf = (sym, t) => { const m = M.get(sym); const i = m.idx.get(t - Q); return i === undefined ? null : m.q[i].c; };
const openAt = (sym, t) => { const m = M.get(sym); const i = m.idx.get(t); return i === undefined ? null : m.q[i].o; };
const dropOver = (m, t, bars) => { const i = m.idx.get(t - Q); if (i === undefined || i < bars) return 0; return 1 - m.q[i].c / m.q[i - bars].c; };
const CRM = new Set(eng.CRASH_REBOUND_RULES.markets);
const TPR = eng.TREND_PULLBACK_RULES;
function rising(m, hourStart) {
  const hi = m.h1idx.get(hourStart); if (hi === undefined) return false;
  const day = Math.floor((hourStart + H) / D) * D;
  const ref = m.d1idx.get(day - TPR.riseLookbackDays * D); if (ref === undefined) return false;
  return m.h1[hi].c / m.d1[ref].c - 1 >= TPR.minRisePct / 100 - 1e-9;
}
let cash = START; const open = new Map(); const trades = []; const lastT = new Map(), lastLoss = new Map();
let peak = START, maxDD = 0, dayStart = START, curDay = -1; const skipped = {};
const value = (t) => { let v = cash; for (const [s, p] of open) v += p.qty * (closeOf(s, t) ?? p.entry); return v; };
function closePos(sym, px, t, why) {
  const p = open.get(sym); const proceeds = p.qty * px * (1 - SLIP) * (1 - FEE); cash += proceeds;
  const pnl = proceeds - p.cost; trades.push({ v: p.v, sym, entryT: p.t, exitT: t, pnl, why });
  open.delete(sym); lastT.set(sym, t); if (pnl < 0) lastLoss.set(sym, t);
}
const skip = (k) => { skipped[k] = (skipped[k] || 0) + 1; };
for (let closeT = Math.floor(FROM / Q) * Q + Q; closeT < TO; closeT += Q) {
  const barT = closeT - Q;
  for (const [sym, p] of [...open]) { // hard stop in the bar that just closed
    if (barT < p.t) continue;
    const m = M.get(sym), i = m.idx.get(barT); if (i === undefined) continue;
    const b = m.q[i], stopPx = p.cost * (1 - HARD[p.v] / 100) / (p.qty * (1 - SLIP) * (1 - FEE));
    if (b.l <= stopPx) closePos(sym, Math.min(b.o, stopPx), closeT, "HARD_STOP");
  }
  const d = Math.floor(closeT / D); if (d !== curDay) { curDay = d; dayStart = value(closeT); }
  const hourly = closeT % H === 0, now = closeT + 5 * 60e3;
  const syms = new Set(["BTC-EUR", ...open.keys()]);
  for (const [sym, m] of M) {
    if (dropOver(m, closeT, 48) >= 0.12 || dropOver(m, closeT, 24) >= 0.09) syms.add(sym);
    if (hourly && (CRM.has(sym) || rising(m, closeT - H))) syms.add(sym);
  }
  const markets = [...syms].map((symbol) => ({ symbol, enabled: true, priority: 1 }));
  const candlesBySymbol = new Map(markets.map(({ symbol }) => [symbol, candlesFor(symbol, now)]));
  const snapshotsBySymbol = new Map(markets.map(({ symbol }) => { const c = closeOf(symbol, closeT); const s = M.get(symbol).spread;
    return [symbol, c ? { symbol, price: c, volume: 1e9, bid: c * (1 - s / 2), ask: c * (1 + s / 2), captured_at: new Date(now - 30_000) } : null]; }));
  const openPositions = [...open].map(([symbol, p]) => ({ symbol, strategy_version: p.v, created_at: new Date(p.t).toISOString(), entry_price: p.entry }));
  const res = eng.analyzePaperStrategies({ markets, candlesBySymbol, snapshotsBySymbol, openPositions, activeStrategyVersions: ACTIVE, now: new Date(now) });
  if (res.strategyErrors.length) throw new Error(JSON.stringify(res.strategyErrors));
  for (const x of res.decisions.filter((x) => x.decision === "SELL" && open.get(x.symbol)?.v === x.strategy_version)) {
    const px = openAt(x.symbol, closeT); if (px) closePos(x.symbol, px, closeT, x.reason.split(":")[0]);
  }
  const pv = value(closeT);
  const buys = res.decisions.filter((x) => x.decision === "BUY" && ACTIVE.includes(x.strategy_version)
    && ((x.strategy_version !== "3.5.1-trend-pullback" && !(process.env.FD_HOURLY && x.strategy_version === "3.6.0-flash-dip")) || hourly))
    .sort((a, b) => PRIORITY.get(a.strategy_version) - PRIORITY.get(b.strategy_version) || (a.indicators.rank ?? 99) - (b.indicators.rank ?? 99));
  for (const x of buys) {
    const sym = x.symbol, v = x.strategy_version;
    if (open.has(sym)) { skip("OCCUPIED"); continue; }
    if (open.size >= 9) { skip("MAX_OPEN"); continue; }
    if ([...open.values()].filter((p) => p.v === v).length >= CAP[v]) { skip("STRATEGY_LIMIT"); continue; }
    if (open.size >= 7) { skip("REGULAR_LIMIT"); continue; }
    const invested = [...open.values()].reduce((s, p) => s + p.cost, 0);
    if (BUDGET - invested <= 0) { skip("BUDGET"); continue; }
    const lt = lastT.get(sym), ll = lastLoss.get(sym);
    if ((lt !== undefined && closeT - lt < H) || (v !== CR && ll !== undefined && closeT - ll < D)) { skip("COOLDOWN"); continue; }
    if (pv <= dayStart * 0.95 || pv <= peak * 0.85) { skip("DRAWDOWN"); continue; }
    const notional = Math.min(pv * 0.10, (BUDGET - invested) / (1 + FEE));
    const px = openAt(sym, closeT); if (!px || notional < 1 || cash < notional * (1 + FEE)) { skip("FUNDS"); continue; }
    const fill = px * (1 + SLIP); cash -= notional * (1 + FEE);
    open.set(sym, { v, t: closeT, entry: fill, qty: notional / fill, cost: notional * (1 + FEE) });
  }
  const val = value(closeT); peak = Math.max(peak, val); maxDD = Math.max(maxDD, (peak - val) / peak);
}
for (const [sym, p] of [...open]) closePos(sym, closeOf(sym, TO) ?? p.entry, TO, "END");
const sum = (ts) => { const w = ts.filter((t) => t.pnl > 0), l = ts.filter((t) => t.pnl <= 0); const gp = w.reduce((s, t) => s + t.pnl, 0), gl = -l.reduce((s, t) => s + t.pnl, 0);
  const hold = ts.reduce((s, t) => s + t.exitT - t.entryT, 0) / Math.max(1, ts.length) / H;
  return `n${ts.length} €${(gp - gl).toFixed(2)} PF ${(gp / Math.max(gl, 1e-9)).toFixed(2)} win ${(w.length / Math.max(1, ts.length) * 100).toFixed(0)}% hold ${hold.toFixed(1)}h`; };
console.log(`RESULT ${process.env.LABEL || ""} ALL ${sum(trades)} maxDD ${(maxDD * 100).toFixed(1)}% end €${cash.toFixed(2)}`);
for (const v of ACTIVE) console.log(`  ${v.padEnd(22)} ${sum(trades.filter((t) => t.v === v))}`);
console.log("  skipped", JSON.stringify(skipped));
if (process.env.TRADES_OUT) fs.writeFileSync(process.env.TRADES_OUT, JSON.stringify(trades));
