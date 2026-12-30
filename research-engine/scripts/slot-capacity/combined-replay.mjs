// Combined replay of the REAL engine: Crash Rebound + Deep Dip with capital model, background load, limits.
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const ENGINE = "D:/GIT/Bots/AI-Crypto-Pulse-Bot/raspberry-pi/src/services/paper-strategy-engine.mjs";
const E = await import(pathToFileURL(ENGINE).href);
const { analyzePaperStrategies, DEEP_DIP_RULES, DEEP_DIP_STRATEGY_VERSION: DD, CRASH_REBOUND_RULES, CRASH_REBOUND_STRATEGY_VERSION: CR } = E;
const DIR = process.env.DATA_DIR + "/";
const FROM = Date.parse(process.env.FROM), TO = Date.parse(process.env.TO);
const Q = 900e3, H = 3600e3, D = 86400e3, FEE = 0.0025, SLIP = 0.001;
const WATCH = new Set(fs.readFileSync("D:/GIT/Bots/AI-Crypto-Pulse-Bot/research-engine/scripts/ai-trader-sim/watched-markets-2026-12-26.txt", "utf8").trim().split(","));
for (const s of CRASH_REBOUND_RULES.markets) WATCH.add(s); // basket must exist
const STABLE = new Set(["EURC-EUR","USDC-EUR","USDT-EUR","EURS-EUR","DAI-EUR"]);
const book = JSON.parse(fs.readFileSync(process.env.BOOK));
const spreadOf = new Map(book.filter((b) => b.bid && b.ask).map((b) => [b.market, (b.ask - b.bid) / ((+b.ask + +b.bid) / 2)]));
function aggregate(rows, step) { const out = []; let cur = null;
  for (const r of rows) { const t = Math.floor(r[0] / step) * step;
    if (!cur || cur.t !== t) { if (cur) out.push(cur); cur = { t, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }; }
    else { cur.h = Math.max(cur.h, r[2]); cur.l = Math.min(cur.l, r[3]); cur.c = r[4]; cur.v += r[5]; } }
  if (cur) out.push(cur); return out; }
const M = new Map();
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith("_15m.json"))) {
  const sym = f.replace("_15m.json", "");
  if (STABLE.has(sym) || !WATCH.has(sym) || !spreadOf.has(sym)) continue;
  const raw = JSON.parse(fs.readFileSync(DIR + f)).map((r) => r.map(Number));
  if (raw.length < 2000) continue;
  const q = raw.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
  M.set(sym, { q, idx: new Map(q.map((b, i) => [b.t, i])), h1: aggregate(raw, H), d1: aggregate(raw, D), spread: spreadOf.get(sym) });
}
for (const m of M.values()) { m.h1idx = new Map(m.h1.map((b, i) => [b.t, i])); m.d1idx = new Map(m.d1.map((b, i) => [b.t, i])); }
console.error("markets", M.size, "CR basket present", CRASH_REBOUND_RULES.markets.filter((s) => M.has(s)).length);
const toRow = (s, iv, b) => ({ symbol: s, interval: iv, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v, timestamp: new Date(b.t).toISOString() });
function wb(arr, idxMap, step, now, n) { let t = Math.floor(now / step) * step - step; let i = idxMap.get(t);
  for (let k = 0; i === undefined && k < 3; k++) { t -= step; i = idxMap.get(t); }
  return i === undefined ? [] : arr.slice(Math.max(0, i - n + 1), i + 1); }
const candlesFor = (s, now) => { const m = M.get(s); return [...wb(m.q, m.idx, Q, now, 150).map((b) => toRow(s, "15m", b)), ...wb(m.h1, m.h1idx, H, now, 150).map((b) => toRow(s, "1h", b)), ...wb(m.d1, m.d1idx, D, now, 150).map((b) => toRow(s, "1d", b))]; };
const snap = (s, now, p) => { const sp = M.get(s).spread; return { symbol: s, price: p, volume: 1e9, bid: p * (1 - sp / 2), ask: p * (1 + sp / 2), captured_at: new Date(now - 30000) }; };
const turn96 = (m, i) => { let to = 0; for (let k = i - 96; k < i; k++) to += m.q[k].c * m.q[k].v; return to; };
function nearTrigger(m, i) { if (i < 97) return false;
  if (!(1 - m.q[i].c / m.q[i - 48].c >= DEEP_DIP_RULES.watchDropPct / 100 - 1e-9)) return false;
  return turn96(m, i) >= DEEP_DIP_RULES.minTurnover24hEur; }
const STOP = { [DD]: DEEP_DIP_RULES.hardStopPct, [CR]: CRASH_REBOUND_RULES.hardStopPct };
const NAME = { [DD]: "DD", [CR]: "CR" };

function sim({ budget, size, bg = 0, limits = false, strategies = ["DD", "CR"], ddOrder = "rank" }) {
  const act = strategies.map((s) => (s === "DD" ? DD : CR));
  const open = new Map(); const trades = []; const signals = []; const lastTrade = new Map(), lastLoss = new Map();
  let realized = 0, peakReal = 0, dayStart = null, dayKey = null; const blocked = {};
  const bump = (k) => (blocked[k] = (blocked[k] || 0) + 1);
  const closePos = (sym, px, t, why) => { const p = open.get(sym); const pr = p.qty * px * (1 - SLIP) * (1 - FEE); const pnl = pr - p.cost;
    realized += pnl; peakReal = Math.max(peakReal, realized);
    trades.push({ sym, st: NAME[p.st], entryT: p.t, exitT: t, pnl, why, notional: p.notional, sigId: p.sigId });
    open.delete(sym); lastTrade.set(sym, t); if (pnl < 0 && p.st !== CR) lastLoss.set(sym, t); };
  const pvAt = (t) => { let v = budget + realized; for (const [sym, p] of open) { const m = M.get(sym); const i = m.idx.get(Math.floor(t / Q) * Q - Q); const px = i !== undefined ? m.q[i].c : p.entry; v += p.qty * px * (1 - SLIP) * (1 - FEE) - p.cost; } return v; };
  for (let bs = Math.floor(FROM / Q) * Q; bs < TO; bs += Q) {
    const closeT = bs + Q;
    { const dk = Math.floor(closeT / D); if (dk !== dayKey) { dayKey = dk; dayStart = pvAt(bs); } }
    for (const [sym, p] of [...open]) { const m = M.get(sym); const i = m.idx.get(bs); if (i === undefined) continue; const b = m.q[i]; if (b.t + Q <= p.t) continue;
      const stopPx = p.cost * (1 - STOP[p.st] / 100) / (p.qty * (1 - SLIP) * (1 - FEE));
      if (b.l <= stopPx) closePos(sym, Math.min(b.o, stopPx), b.t, "stop"); }
    const now = closeT + 5 * 60e3;
    const syms = new Set(open.keys());
    if (act.includes(CR) && closeT % H === 0) { syms.add("BTC-EUR"); for (const s of CRASH_REBOUND_RULES.markets) if (M.has(s)) syms.add(s); }
    if (act.includes(CR) && [...open.values()].some((p) => p.st === CR)) syms.add("BTC-EUR");
    if (act.includes(DD)) for (const [sym, m] of M) { const i = m.idx.get(bs); if (i !== undefined && nearTrigger(m, i)) syms.add(sym); }
    if (syms.size === 0) continue;
    const markets = [...syms].filter((s) => M.has(s)).map((symbol) => ({ symbol, enabled: true, priority: 1 }));
    const np = (s) => { const m = M.get(s); const i = m.idx.get(closeT); return i === undefined ? null : m.q[i].o; };
    const lc = (s) => { const m = M.get(s); const i = m.idx.get(bs); return i === undefined ? null : m.q[i].c; };
    const res = analyzePaperStrategies({ markets, candlesBySymbol: new Map(markets.map(({ symbol }) => [symbol, candlesFor(symbol, now)])),
      snapshotsBySymbol: new Map(markets.map(({ symbol }) => [symbol, lc(symbol) ? snap(symbol, now, lc(symbol)) : null])),
      openPositions: [...open].map(([symbol, p]) => ({ symbol, strategy_version: p.st, created_at: new Date(p.t).toISOString(), entry_price: p.entry })),
      activeStrategyVersions: act, now: new Date(now) });
    if (res.strategyErrors.length) throw new Error(JSON.stringify(res.strategyErrors));
    for (const d of res.decisions.filter((d) => d.decision === "SELL" && open.has(d.symbol) && d.strategy_version === open.get(d.symbol).st)) { const px = np(d.symbol); if (px) closePos(d.symbol, px, closeT, d.reason.split(":")[0]); }
    const buys = res.decisions.filter((d) => d.decision === "BUY" && act.includes(d.strategy_version));
    if (!buys.length) continue;
    const feat = (d) => { const m = M.get(d.symbol); const i = m.idx.get(bs); return { drop: 1 - m.q[i].c / m.q[i - 48].c, turn: turn96(m, i) }; };
    const order = [...buys.filter((d) => d.strategy_version === CR).sort((a, b) => a.indicators.rank - b.indicators.rank),
      ...buys.filter((d) => d.strategy_version === DD).sort((a, b) => {
        if (ddOrder === "turnover") return feat(b).turn - feat(a).turn;
        if (ddOrder === "shallow") return feat(a).drop - feat(b).drop;
        return a.indicators.rank - b.indicators.rank; })];
    for (const d of order) {
      const f = d.strategy_version === DD ? feat(d) : {};
      const sig = { id: signals.length, t: closeT, sym: d.symbol, st: NAME[d.strategy_version], rank: d.indicators.rank, ...f, nSimul: buys.filter((x) => x.strategy_version === d.strategy_version).length, taken: false, why: null };
      signals.push(sig);
      if (open.has(d.symbol)) { sig.why = "occupied"; continue; }
      const lt = lastTrade.get(d.symbol), ll = lastLoss.get(d.symbol);
      if ((lt !== undefined && now - lt < H) || (ll !== undefined && now - ll < D)) { sig.why = "cooldown"; continue; }
      const px = np(d.symbol); if (!px) { sig.why = "noprice"; continue; }
      if (limits) { const pv = pvAt(closeT); if (pv <= dayStart * 0.95) { sig.why = "daily-dd"; continue; } if (pv <= (budget + peakReal) * 0.85) { sig.why = "port-dd"; continue; } }
      const invested = [...open.values()].reduce((s, p) => s + p.cost, 0) + bg;
      const usable = budget - invested;
      const notional = Math.min(size, usable / (1 + FEE));
      if (notional < Math.max(10, size / 3)) { sig.why = "capital"; continue; }
      const fill = px * (1 + SLIP); const qty = notional / fill; const cost = notional * (1 + FEE);
      sig.taken = true; open.set(d.symbol, { t: closeT, entry: fill, qty, cost, notional, st: d.strategy_version, sigId: sig.id });
    }
  }
  for (const [sym] of [...open]) { const m = M.get(sym); const i = m.idx.get(Math.floor(TO / Q) * Q - Q); closePos(sym, m.q[i]?.c ?? open.get(sym).entry, TO, "end"); }
  return { trades, signals };
}
const scen = JSON.parse(process.env.SCEN);
const out = {};
for (const [name, p] of Object.entries(scen)) { const t0 = Date.now(); out[name] = { p, ...sim(p) }; const tr = out[name].trades;
  console.error(name, "trades", tr.length, "pnl", tr.reduce((s, t) => s + t.pnl, 0).toFixed(1), "sec", ((Date.now() - t0) / 1000).toFixed(0)); }
fs.writeFileSync(process.env.OUT, JSON.stringify(out));
