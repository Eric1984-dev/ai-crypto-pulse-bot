// EXIT-VARIANT replay (research 2026-12-21): replay.mjs plus optional extra exits (EXITS env) and live-like sizing.
// Replay of the REAL engine code (analyzePaperStrategies, Trend Pullback only) over history
// built from 15m candles (1h and 1d are aggregated from them, as the exchange does).
// Usage: DATA_DIR=<folder with MARKET_15m.json files> BOOK=<_book.json> FROM=iso TO=iso node replay.mjs
// Optional RULES='{"maxRsi":38}' replays a copy of the engine with other Trend Pullback rules.
// One engine cycle runs five minutes after every hourly close; the 6% hard stop (exit policy,
// 1m candles in production) is checked against the low of every 15m candle.
import fs from "node:fs";
import os from "node:os";
import { pathToFileURL } from "node:url";
const REPO = new URL("../../../raspberry-pi/src/services/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
let enginePath = REPO + "paper-strategy-engine.mjs";
if (process.env.RULES) {
  const o = JSON.parse(process.env.RULES);
  let src = fs.readFileSync(enginePath, "utf8");
  for (const [k, v] of Object.entries(o)) {
    const re = new RegExp("(export const TREND_PULLBACK_RULES = Object\\.freeze\\(\\{[\\s\\S]*?\\n\\s*" + k + ": )[^,\\r\\n]+");
    if (!re.test(src)) throw new Error("rule not found " + k);
    src = src.replace(re, "$1" + v);
  }
  enginePath = (process.env.TMP_DIR || os.tmpdir()) + "/trend-pullback-engine-" + Buffer.from(process.env.RULES).toString("hex").slice(0, 40) + "_" + process.pid + ".mjs";
  fs.writeFileSync(enginePath, src);
}
const { analyzePaperStrategies, TREND_PULLBACK_RULES: R, TREND_PULLBACK_STRATEGY_VERSION: TP } =
  await import(pathToFileURL(enginePath).href);
if (process.env.RULES) fs.unlinkSync(enginePath);
console.log("rules", JSON.stringify(R));
const DIR = (process.env.DATA_DIR || "data") + "/";
const FROM = Date.parse(process.env.FROM || "2025-12-14T00:00:00Z");
const TO = Date.parse(process.env.TO || "2026-12-14T00:00:00Z");
const Q = 900e3, H = 3600e3, D = 86400e3;
const FEE = 0.0025, SLIP = +(process.env.SLIP || 0.001), START = +(process.env.START || 100000);
const EX = JSON.parse(process.env.EXITS || "{}");
const NOTIONAL = +(process.env.NOTIONAL || 150), MAXPOS = +(process.env.MAXPOS || 60);
// PAPER_TRADING_RULES.regularPortfolioReserve: the most all regular strategies may have invested together.
const REGULAR_BUDGET = +(process.env.REGULAR_BUDGET || 1100);
const STABLE = new Set(["EURC-EUR", "USDC-EUR", "USDT-EUR", "EURS-EUR", "DAI-EUR"]);

const WATCH = process.env.WATCH ? new Set(fs.readFileSync(process.env.WATCH, "utf8").trim().split(",")) : null;
const book = JSON.parse(fs.readFileSync(process.env.BOOK || DIR + "_book.json"));
const spreadOf = new Map(book.filter((b) => b.bid && b.ask).map((b) => [b.market, (b.ask - b.bid) / ((+b.ask + +b.bid) / 2)]));

function aggregate(q, step) {
  const out = []; let cur = null;
  for (const r of q) {
    const t = Math.floor(r.t / step) * step;
    if (!cur || cur.t !== t) { if (cur) out.push(cur); cur = { t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v }; }
    else { cur.h = Math.max(cur.h, r.h); cur.l = Math.min(cur.l, r.l); cur.c = r.c; cur.v += r.v; }
  }
  if (cur) out.push(cur);
  return out;
}
const M = new Map();
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith("_15m.json"))) {
  const sym = f.replace("_15m.json", "");
  if (STABLE.has(sym) || !spreadOf.has(sym)) continue;
  if (WATCH && !WATCH.has(sym)) continue;
  const q = JSON.parse(fs.readFileSync(DIR + f)).map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
  if (q.length < 2000) continue;
  const m = { q, h1: aggregate(q, H), d1: aggregate(q, D), spread: spreadOf.get(sym) };
  m.idx = new Map(q.map((b, i) => [b.t, i]));
  m.h1idx = new Map(m.h1.map((b, i) => [b.t, i]));
  m.d1idx = new Map(m.d1.map((b, i) => [b.t, i]));
  M.set(sym, m);
}
console.log("markets", M.size, "window", new Date(FROM).toISOString(), "→", new Date(TO).toISOString());

const toRow = (sym, interval, b) => ({ symbol: sym, interval, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v, timestamp: new Date(b.t).toISOString() });
function windowBefore(arr, idxMap, step, now, n) {
  let t = Math.floor(now / step) * step - step;
  let i = idxMap.get(t);
  for (let k = 0; i === undefined && k < 3; k++) { t -= step; i = idxMap.get(t); }
  if (i === undefined) return [];
  return arr.slice(Math.max(0, i - n + 1), i + 1);
}
const candlesFor = (sym, now) => {
  const m = M.get(sym);
  return [
    ...windowBefore(m.h1, m.h1idx, H, now, 150).map((b) => toRow(sym, "1h", b)),
    ...windowBefore(m.d1, m.d1idx, D, now, 150).map((b) => toRow(sym, "1d", b))
  ];
};
const snapshot = (sym, now, price) => {
  const s = M.get(sym).spread;
  return { symbol: sym, price, volume: 1e9, bid: price * (1 - s / 2), ask: price * (1 + s / 2), captured_at: new Date(now - 30_000) };
};
// Cheap prefilter mirroring the engine's "record only rising markets" rule: the latest hourly
// close against the daily close seven closed days back.
function rising(m, hourStart) {
  const hi = m.h1idx.get(hourStart); if (hi === undefined) return false;
  const day = Math.floor((hourStart + H) / D) * D;
  const ref = m.d1idx.get(day - R.riseLookbackDays * D); if (ref === undefined) return false;
  return m.h1[hi].c / m.d1[ref].c - 1 >= R.minRisePct / 100 - 1e-9;
}

function barExits(sym, p, b, t) {
  const e = p.entry;
  if (p.exitNext) { closePos(sym, b.o, t, p.exitNext); return; }
  if (EX.lock && p.lockStop && b.l <= p.lockStop) { closePos(sym, Math.min(b.o, p.lockStop), t, "LOCK_STOP"); return; }
  p.pkHigh = Math.max(p.pkHigh ?? -99, (b.h / e - 1) * 100);
  p.pkClose = Math.max(p.pkClose ?? -99, (b.c / e - 1) * 100);
  if (EX.lock) for (const [pk, st] of EX.lock) if (p.pkHigh >= pk) p.lockStop = Math.max(p.lockStop || 0, e * (1 + st / 100));
  if (EX.partial && !p.partialDone && p.pkHigh >= EX.partial[0]) partialClose(sym, Math.max(b.o, e * (1 + EX.partial[0] / 100)), t, EX.partial[1], "PARTIAL");
  let trail = EX.trail15 ?? null;
  if (EX.tight) for (const [pk, tr] of EX.tight) if (p.pkClose >= pk && (trail === null || tr < trail)) trail = tr;
  if (trail !== null && open.has(sym) && b.c <= e * (1 + p.pkClose / 100) * (1 - trail / 100)) p.exitNext = "TRAIL15";
}
const idxCache = new Map();
function marketMove(hourStart, hours) {
  const key = hourStart + ":" + hours; if (idxCache.has(key)) return idxCache.get(key);
  const r = [];
  for (const m of M.values()) {
    const a = m.h1idx.get(hourStart), b = m.h1idx.get(hourStart - hours * H);
    if (a !== undefined && b !== undefined) r.push(m.h1[a].c / m.h1[b].c - 1);
  }
  r.sort((x, y) => x - y);
  const v = r.length >= 30 ? r[r.length >> 1] * 100 : 0;
  idxCache.set(key, v); return v;
}
const MID = process.env.MID !== "0";
const heldRows = () => [...open].map(([symbol, p]) => ({ symbol, strategy_version: TP, created_at: new Date(p.t).toISOString(), entry_price: p.entry,
  high_water_price: p.entry * (1 + Math.max(0, p.pkHigh ?? 0) / 100) }));
function midCycle(tc) {
  const markets = [R.regimeSymbol, ...open.keys()].filter((x, i, a) => M.has(x) && a.indexOf(x) === i).map((symbol) => ({ symbol, enabled: true, priority: 1 }));
  const candlesBySymbol = new Map(markets.map(({ symbol }) => [symbol, candlesFor(symbol, tc)]));
  const snapshotsBySymbol = new Map(markets.map(({ symbol }) => { const c = closeAt(symbol, tc); return [symbol, c ? snapshot(symbol, tc, c) : null]; }));
  const res = analyzePaperStrategies({ markets, candlesBySymbol, snapshotsBySymbol, openPositions: heldRows(), activeStrategyVersions: [TP], now: new Date(tc) });
  if (res.strategyErrors.length) throw new Error(JSON.stringify(res.strategyErrors));
  for (const d of res.decisions.filter((x) => x.strategy_version === TP && x.decision === "SELL" && open.has(x.symbol))) {
    const px = priceAt(d.symbol, tc); if (px) closePos(d.symbol, px, tc, d.reason.split(":")[0]);
  }
}
function btcMargin(hourStart) {
  const bm = M.get(R.regimeSymbol); const bi = bm.h1idx.get(hourStart);
  if (bi === undefined || bi < 144) return null;
  let sm = 0; for (let k = bi - 143; k <= bi; k++) sm += bm.h1[k].c;
  return (bm.h1[bi].c / (sm / 144) - 1) * 100;
}
const bCache = new Map();
function breadthDown(hourStart, hours) {
  const key = hourStart + ':' + hours; if (bCache.has(key)) return bCache.get(key);
  let n = 0, d = 0;
  for (const m of M.values()) { const a = m.h1idx.get(hourStart), b = m.h1idx.get(hourStart - hours * H); if (a !== undefined && b !== undefined) { n++; if (m.h1[a].c < m.h1[b].c) d++; } }
  const v = n >= 30 ? d / n * 100 : null; bCache.set(key, v); return v;
}
// BLOCK: optional JSON file with hour timestamps (ms) in which no new position is opened (entry-condition research).
const BLOCKED = new Set(process.env.BLOCK ? JSON.parse(fs.readFileSync(process.env.BLOCK)) : []);
const entryTimes = [];
let cash = START; const open = new Map(); const trades = []; const lastTrade = new Map(); const lastLoss = new Map();
let maxDDeur = 0; let peak = START, maxDD = 0, skipped = { budget: 0, limit: 0, cooldown: 0 };
const priceAt = (sym, t) => { const m = M.get(sym); const i = m.idx.get(t); return i === undefined ? null : m.q[i].o; };
const closeAt = (sym, t) => { const m = M.get(sym); const i = m.idx.get(t - Q); return i === undefined ? null : m.q[i].c; };
function value(t) {
  let v = cash;
  for (const [sym, p] of open) v += p.qty * (closeAt(sym, t) ?? p.entry);
  return v;
}
function partialClose(sym, px, t, frac, why) {
  const p = open.get(sym);
  const q = p.qty * frac, c = p.cost * frac;
  const proceeds = q * px * (1 - SLIP) * (1 - FEE);
  cash += proceeds;
  trades.push({ sym, entryT: p.t, exitT: t, pnl: proceeds - c, ret: (proceeds - c) / c, cost: c, why, peak: p.pkHigh });
  p.qty -= q; p.cost -= c; p.partialDone = true;
}
function closePos(sym, px, t, why) {
  const p = open.get(sym);
  const proceeds = p.qty * px * (1 - SLIP) * (1 - FEE);
  cash += proceeds;
  const pnl = proceeds - p.cost;
  trades.push({ sym, entryT: p.t, exitT: t, pnl, ret: pnl / p.cost, cost: p.cost, why, peak: p.pkHigh });
  open.delete(sym); lastTrade.set(sym, t); if (pnl < 0) lastLoss.set(sym, t);
}
for (let hourStart = Math.floor(FROM / H) * H; hourStart < TO; hourStart += H) {
  const closeT = hourStart + H;
  // 1) per 15m bar: hard stop and extra exits; engine cycles (open positions only) between the hourly cycles
  for (let t = hourStart; t < closeT; t += Q) {
    for (const [sym, p] of [...open]) {
      const m = M.get(sym);
      const i = m.idx.get(t); if (i === undefined || t + Q <= p.t) continue;
      const b = m.q[i];
      const stopPx = p.cost * (1 - R.hardStopPct / 100) / (p.qty * (1 - SLIP) * (1 - FEE));
      if (b.l <= stopPx) { closePos(sym, Math.min(b.o, stopPx), t, "HARD_STOP"); continue; }
      barExits(sym, p, b, t);
    }
    if (MID && t + Q < closeT && open.size) midCycle(t + Q);
    // EXITS btcDrop (percent): a closed 15m BTC candle that fell this much sells everything at the next open; btcKeep: only positions above entry+btcKeep%.
    if (EX.btcDrop && open.size) { const bm = M.get("BTC-EUR"); const j = bm.idx.get(t); if (j > 0 && (bm.q[j].c / bm.q[j - 1].c - 1) * 100 <= -EX.btcDrop) for (const [sym, p] of [...open]) { if (p.t > t) continue; if (EX.btcKeep !== undefined && closeAt(sym, t + Q) < p.entry * (1 + EX.btcKeep / 100)) continue; const px = priceAt(sym, t + Q); if (px) closePos(sym, px, t + Q, "BTC_DROP"); } }
  }
  // 2) engine cycle five minutes after the hourly close; fills at the next 15m open
  const now = closeT + 5 * 60e3;
  const syms = new Set([R.regimeSymbol, ...open.keys()]);
  for (const [sym, m] of M) if (rising(m, hourStart)) syms.add(sym);
  const markets = [...syms].filter((s) => M.has(s)).map((symbol) => ({ symbol, enabled: true, priority: 1 }));
  const candlesBySymbol = new Map(markets.map(({ symbol }) => [symbol, candlesFor(symbol, now)]));
  const snapshotsBySymbol = new Map(markets.map(({ symbol }) => {
    const c = closeAt(symbol, closeT); return [symbol, c ? snapshot(symbol, now, c) : null];
  }));
  if (EX.marketOff) {
    const [hrs, drop, keep] = EX.marketOff;
    if (marketMove(hourStart, hrs) <= -drop) for (const [sym, p] of [...open]) {
      const px = priceAt(sym, closeT), cl = closeAt(sym, closeT); if (!px || !cl) continue;
      if (cl < p.entry * (1 + keep / 100)) closePos(sym, px, closeT, "MARKET_OFF");
    }
  }
  if (EX.noProg || EX.btcOff) {
    const bm = M.get(R.regimeSymbol); const bi = bm.h1idx.get(hourStart);
    let regimeOn = true;
    if (bi !== undefined && bi >= 144) { let sm = 0; for (let k = bi - 143; k <= bi; k++) sm += bm.h1[k].c; regimeOn = bm.h1[bi].c > sm / 144; }
    for (const [sym, p] of [...open]) {
      const px = priceAt(sym, closeT), cl = closeAt(sym, closeT); if (!px || !cl) continue;
      const held = (closeT - p.t) / H;
      if (EX.noProg && held >= EX.noProg[0] && (p.pkHigh ?? 0) < EX.noProg[1] && cl < p.entry) closePos(sym, px, closeT, "NO_PROGRESS");
      else if (EX.btcOff && !regimeOn && cl < p.entry * (1 + EX.btcOff / 100)) closePos(sym, px, closeT, "BTC_OFF");
    }
  }
  const openPositions = heldRows();
  const res = analyzePaperStrategies({ markets, candlesBySymbol, snapshotsBySymbol, openPositions, activeStrategyVersions: [TP], now: new Date(now) });
  if (res.strategyErrors.length) throw new Error(JSON.stringify(res.strategyErrors));
  const ds = res.decisions.filter((d) => d.strategy_version === TP);
  if (process.env.DEBUG_SYMS) {
    const watch = new Set(process.env.DEBUG_SYMS.split(","));
    for (const sym of watch) {
      if (!syms.has(sym)) { console.log(new Date(now).toISOString(), sym, "not rising (prefilter)"); continue; }
      const d = ds.find((x) => x.symbol === sym);
      const ex = res.excludedMarkets.find((x) => x.symbol === sym);
      const i = d?.indicators;
      console.log(new Date(now).toISOString(), sym, d ? `${d.decision} ${d.reason.split(":")[0]} rise ${i.risePct} rsi ${i.rsi}/${i.previousRsi} ema ${i.dailyEma20} close ${i.latestClose} to ${i.turnover24hEur} regime ${i.regimeOn}` : `no decision${ex ? " excluded " + ex.reason : ""}`);
    }
  }
  for (const d of ds.filter((d) => d.decision === "SELL" && open.has(d.symbol))) {
    const px = priceAt(d.symbol, closeT); if (px) closePos(d.symbol, px, closeT, d.reason.split(":")[0]);
  }
  const pv = value(closeT);
  for (const d of ds.filter((d) => d.decision === "BUY").sort((a, b) => a.indicators.rank - b.indicators.rank)) {
    if (open.has(d.symbol)) continue;
    if (BLOCKED.has(closeT)) { skipped.block = (skipped.block || 0) + 1; continue; }
    if (EX.ddPause && peak - pv >= EX.ddPause) { skipped.ddPause = (skipped.ddPause || 0) + 1; continue; }
    if (EX.btcMargin !== undefined) { const mg = btcMargin(hourStart); if (mg === null || mg < EX.btcMargin) { skipped.btcMargin = (skipped.btcMargin || 0) + 1; continue; } }
    if (EX.breadth) { const [bh, bp, bh2, bp2] = EX.breadth; const b1 = breadthDown(hourStart, bh); const b2 = bh2 ? breadthDown(hourStart, bh2) : null; if (b1 !== null && b1 >= bp && (!bh2 || (b2 !== null && b2 >= bp2))) { skipped.breadth = (skipped.breadth || 0) + 1; continue; } }
    if (EX.rollCap) { const [n, hrs] = EX.rollCap; if (entryTimes.filter((x) => closeT - x < hrs * H).length >= n) { skipped.rollCap = (skipped.rollCap || 0) + 1; continue; } }
    if (EX.blockBuy && marketMove(hourStart, EX.blockBuy[0]) <= -EX.blockBuy[1]) { skipped.blocked = (skipped.blocked || 0) + 1; continue; }
    if (open.size >= MAXPOS) { skipped.limit++; continue; }
    const lt = lastTrade.get(d.symbol), ll = lastLoss.get(d.symbol);
    if ((lt !== undefined && now - lt < H) || (ll !== undefined && now - ll < D)) { skipped.cooldown++; continue; }
    const invested = [...open.values()].reduce((s, p) => s + p.notional, 0);
    const notional = NOTIONAL;
    if (notional <= 1 || cash < notional * (1 + FEE)) { skipped.budget++; continue; }
    const px = priceAt(d.symbol, closeT); if (!px) continue;
    const fill = px * (1 + SLIP);
    cash -= notional * (1 + FEE);
    entryTimes.push(closeT);
    open.set(d.symbol, { t: closeT, entry: fill, qty: notional / fill, cost: notional * (1 + FEE), notional });
  }
  const v = value(closeT); peak = Math.max(peak, v); maxDD = Math.max(maxDD, (peak - v) / peak); maxDDeur = Math.max(maxDDeur, peak - v);
}
for (const [sym, p] of [...open]) closePos(sym, closeAt(sym, TO) ?? p.entry, TO, "END");
const pnl = trades.reduce((s, t) => s + t.pnl, 0);
const wins = trades.filter((t) => t.pnl > 0), loss = trades.filter((t) => t.pnl <= 0);
const gp = wins.reduce((s, t) => s + t.pnl, 0), gl = -loss.reduce((s, t) => s + t.pnl, 0);
const byWhy = {}; for (const t of trades) { const w = byWhy[t.why] ||= { n: 0, pnl: 0 }; w.n++; w.pnl += t.pnl; }
const byMonth = {}; for (const t of trades) { const k = new Date(t.exitT).toISOString().slice(0, 7); byMonth[k] = (byMonth[k] || 0) + t.pnl; }
const last30 = trades.filter((t) => t.exitT >= TO - 30 * D);
const avgHold = trades.reduce((s, t) => s + (t.exitT - t.entryT), 0) / Math.max(1, trades.length) / H;
console.log(`RESULT trades ${trades.length} ddEUR ${maxDDeur.toFixed(0)} pnl €${pnl.toFixed(2)} winRate ${(wins.length / Math.max(1, trades.length) * 100).toFixed(1)}% PF ${(gp / gl).toFixed(2)} maxDD ${(maxDD * 100).toFixed(1)}% avgHold ${avgHold.toFixed(1)}h avgWin €${(gp / Math.max(1, wins.length)).toFixed(2)} avgLoss €${(-gl / Math.max(1, loss.length)).toFixed(2)} last30 n${last30.length} €${last30.reduce((s, t) => s + t.pnl, 0).toFixed(2)} skipped ${JSON.stringify(skipped)}`);
console.log("exits", Object.entries(byWhy).map(([k, v]) => `${k} n${v.n} €${v.pnl.toFixed(0)}`).join(" | "));
console.log("months", Object.entries(byMonth).map(([k, v]) => `${k.slice(2)} ${v.toFixed(0)}`).join(", "));
if (process.env.TRADES_OUT) fs.writeFileSync(process.env.TRADES_OUT, JSON.stringify(trades));
