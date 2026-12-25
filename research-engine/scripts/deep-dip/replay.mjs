// Replay of the REAL engine code (analyzePaperStrategies, Deep Dip only) over 15m history.
// Usage: DATA_DIR=<folder with MARKET_15m.json files> BOOK=<_book.json> FROM=iso TO=iso node replay.mjs
// Optional RULES='{"dropTriggerPct":16}' replays a copy of the engine with other Deep Dip rules.
import fs from "node:fs";
import os from "node:os";
import { pathToFileURL } from "node:url";
const REPO = new URL("../../../raspberry-pi/src/services/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
let enginePath = REPO + "paper-strategy-engine.mjs";
if (process.env.RULES || process.env.SHARED_TURNOVER) {
  const o = JSON.parse(process.env.RULES || "{}");
  let src = fs.readFileSync(enginePath, "utf8");
  // SHARED_TURNOVER=<eur> also replaces the shared 20-day median daily turnover filter (MIN_DAILY_TURNOVER_EUR).
  if (process.env.SHARED_TURNOVER) src = src.replace(/export const MIN_DAILY_TURNOVER_EUR = [0-9_]+/, "export const MIN_DAILY_TURNOVER_EUR = " + process.env.SHARED_TURNOVER);
  for (const [k, v] of Object.entries(o)) {
    const re = new RegExp("(export const DEEP_DIP_RULES = Object\\.freeze\\(\\{[\\s\\S]*?\\n\\s*" + k + ": )[^,\\r\\n]+");
    if (!re.test(src)) throw new Error("rule not found " + k);
    src = src.replace(re, "$1" + v);
  }
  enginePath = (process.env.TMP_DIR || os.tmpdir()) + "/deep-dip-engine-" + Buffer.from((process.env.RULES || "") + (process.env.SHARED_TURNOVER || "")).toString("hex").slice(0, 40) + "_" + process.pid + ".mjs";
  fs.writeFileSync(enginePath, src);
}
const { analyzePaperStrategies, DEEP_DIP_RULES, DEEP_DIP_STRATEGY_VERSION: DD } =
  await import(pathToFileURL(enginePath).href);
console.log("rules", JSON.stringify(DEEP_DIP_RULES));
const DIR = (process.env.DATA_DIR || "data") + "/";
const FROM = Date.parse(process.env.FROM || "2025-12-14T00:00:00Z");
const TO = Date.parse(process.env.TO || "2026-12-14T00:00:00Z");
const Q = 900e3, H = 3600e3, D = 86400e3;
const FEE = 0.0025, SLIP = +(process.env.SLIP || 0.001), START = +(process.env.START || 2000);
// NOTIONAL=150 gives the live sizing (EUR 150 per position, no shared budget); default keeps the 2026-12-15 research setup.
const NOTIONAL = process.env.NOTIONAL ? +process.env.NOTIONAL : null;
const WATCH = process.env.WATCH ? new Set(fs.readFileSync(process.env.WATCH, "utf8").trim().split(",")) : null;
const STABLE = new Set(["EURC-EUR", "USDC-EUR", "USDT-EUR", "EURS-EUR", "DAI-EUR"]);

const book = JSON.parse(fs.readFileSync(process.env.BOOK || DIR + "_book.json"));
const spreadOf = new Map(book.filter((b) => b.bid && b.ask).map((b) => [b.market, (b.ask - b.bid) / ((+b.ask + +b.bid) / 2)]));

function aggregate(rows, step) {
  const out = []; let cur = null;
  for (const r of rows) {
    const t = Math.floor(r[0] / step) * step;
    if (!cur || cur.t !== t) { if (cur) out.push(cur); cur = { t, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5], k: 1 }; }
    else { cur.h = Math.max(cur.h, r[2]); cur.l = Math.min(cur.l, r[3]); cur.c = r[4]; cur.v += r[5]; cur.k++; }
  }
  if (cur) out.push(cur);
  const need = step / Q;
  return out; // partial periods exist on the exchange too; the current period is excluded by close time
}
const M = new Map();
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith("_15m.json"))) {
  const sym = f.replace("_15m.json", "");
  if (STABLE.has(sym) || (WATCH && !WATCH.has(sym)) || !spreadOf.has(sym) || !(spreadOf.get(sym) * 100 <= Number(process.env.UNIVERSE_SPREAD ?? 99))) continue;
  const raw = JSON.parse(fs.readFileSync(DIR + f)).map((r) => r.map(Number));
  if (raw.length < 2000) continue;
  const q = raw.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
  const idx = new Map(q.map((b, i) => [b.t, i]));
  M.set(sym, { q, idx, h1: aggregate(raw, H), d1: aggregate(raw, D), spread: spreadOf.get(sym) });
}
for (const m of M.values()) { m.h1idx = new Map(m.h1.map((b, i) => [b.t, i])); m.d1idx = new Map(m.d1.map((b, i) => [b.t, i])); }
console.log("markets", M.size, "window", new Date(FROM).toISOString(), "→", new Date(TO).toISOString());

const toRow = (sym, interval, b) => ({ symbol: sym, interval, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v, timestamp: new Date(b.t).toISOString() });
function windowBefore(arr, idxMap, step, now, n) {
  // last bar whose close <= now
  let t = Math.floor(now / step) * step - step;
  let i = idxMap.get(t);
  for (let k = 0; i === undefined && k < 3; k++) { t -= step; i = idxMap.get(t); }
  if (i === undefined) return [];
  return arr.slice(Math.max(0, i - n + 1), i + 1);
}
function candlesFor(sym, now) {
  const m = M.get(sym);
  return [
    ...windowBefore(m.q, m.idx, Q, now, 150).map((b) => toRow(sym, "15m", b)),
    ...windowBefore(m.h1, m.h1idx, H, now, 150).map((b) => toRow(sym, "1h", b)),
    ...windowBefore(m.d1, m.d1idx, D, now, 150).map((b) => toRow(sym, "1d", b))
  ];
}
function snapshot(sym, now, price) {
  const s = M.get(sym).spread;
  return { symbol: sym, price, volume: 1e9, bid: price * (1 - s / 2), ask: price * (1 + s / 2), captured_at: new Date(now - 30_000) };
}
// Cheap prefilter mirroring the engine's own "record only near the trigger" rule.
function nearTrigger(m, i) {
  if (i < 97) return false;
  if (!(1 - m.q[i].c / m.q[i - DEEP_DIP_RULES.dropLookbackCandles].c >= DEEP_DIP_RULES.watchDropPct / 100 - 1e-9)) return false;
  let to = 0; for (let k = i - 96; k < i; k++) to += m.q[k].c * m.q[k].v;
  return to >= DEEP_DIP_RULES.minTurnover24hEur;
}

let cash = START; const open = new Map(); const trades = []; const lastTrade = new Map(); const lastLoss = new Map();
let peak = START, maxDD = 0, buys = 0, skipped = { budget: 0, limit: 0, cooldown: 0 };
const btc = M.get("BTC-EUR");
function value(now) {
  let v = cash;
  for (const [sym, p] of open) { const m = M.get(sym); const i = m.idx.get(Math.floor(now / Q) * Q - Q); v += p.qty * (i !== undefined ? m.q[i].c : p.entry); }
  return v;
}
function closePos(sym, px, t, why) {
  const p = open.get(sym);
  const proceeds = p.qty * px * (1 - SLIP) * (1 - FEE);
  cash += proceeds;
  const pnl = proceeds - p.cost;
  trades.push({ sym, entryT: p.t, exitT: t, pnl, why });
  open.delete(sym); lastTrade.set(sym, t); if (pnl < 0) lastLoss.set(sym, t);
}
for (let barStart = Math.floor(FROM / Q) * Q; barStart < TO; barStart += Q) {
  const closeT = barStart + Q;
  // 1) hard stop on this bar (exit policy runs every minute on 1m candles)
  for (const [sym, p] of [...open]) {
    const m = M.get(sym); const i = m.idx.get(barStart); if (i === undefined) continue;
    const b = m.q[i];
    if (b.t + Q <= p.t) continue;
    // stop price such that net proceeds = cost * (1 - 15%)
    const stopPx = p.cost * (1 - DEEP_DIP_RULES.hardStopPct / 100) / (p.qty * (1 - SLIP) * (1 - FEE));
    if (b.l <= stopPx) closePos(sym, Math.min(b.o, stopPx), b.t, "stop");
  }
  // 2) engine cycle five minutes after the bar close
  const now = closeT + 5 * 60e3;
  const syms = new Set(["BTC-EUR", ...open.keys()]);
  for (const [sym, m] of M) { const i = m.idx.get(barStart); if (i !== undefined && nearTrigger(m, i)) syms.add(sym); }
  if (syms.size === 1 && open.size === 0) continue;
  const markets = [...syms].filter((s) => M.has(s)).map((symbol) => ({ symbol, enabled: true, priority: 1 }));
  const nextPrice = (sym) => { const m = M.get(sym); const i = m.idx.get(closeT); return i === undefined ? null : m.q[i].o; };
  const lastClose = (sym) => { const m = M.get(sym); const i = m.idx.get(barStart); return i === undefined ? null : m.q[i].c; };
  const candlesBySymbol = new Map(markets.map(({ symbol }) => [symbol, candlesFor(symbol, now)]));
  const snapshotsBySymbol = new Map(markets.map(({ symbol }) => [symbol, lastClose(symbol) ? snapshot(symbol, now, lastClose(symbol)) : null]));
  const openPositions = [...open].map(([symbol, p]) => ({ symbol, strategy_version: DD, created_at: new Date(p.t).toISOString(), entry_price: p.entry }));
  const res = analyzePaperStrategies({ markets, candlesBySymbol, snapshotsBySymbol, openPositions, activeStrategyVersions: [DD], now: new Date(now) });
  if (res.strategyErrors.length) throw new Error(JSON.stringify(res.strategyErrors));
  const ds = res.decisions.filter((d) => d.strategy_version === DD);
  for (const d of ds.filter((d) => d.decision === "SELL" && open.has(d.symbol))) {
    const px = nextPrice(d.symbol); if (px) closePos(d.symbol, px, closeT, d.reason.split(":")[0]);
  }
  const pv = value(closeT + Q);
  for (const d of ds.filter((d) => d.decision === "BUY").sort((a, b) => a.indicators.rank - b.indicators.rank)) {
    if (open.has(d.symbol)) continue;
    if (open.size >= DEEP_DIP_RULES.maxOpenPositions) { skipped.limit++; continue; }
    const lt = lastTrade.get(d.symbol), ll = lastLoss.get(d.symbol);
    if ((lt !== undefined && now - lt < H) || (ll !== undefined && now - ll < D)) { skipped.cooldown++; continue; }
    const invested = [...open.values()].reduce((s, p) => s + p.notional, 0);
    const notional = NOTIONAL ?? Math.min(pv * 0.10, (1100 - invested) / (1 + FEE));
    if (notional <= 1 || cash < notional * (1 + FEE)) { skipped.budget++; continue; }
    const px = nextPrice(d.symbol); if (!px) continue;
    const fill = px * (1 + SLIP);
    const qty = notional / fill;
    const cost = notional * (1 + FEE);
    cash -= cost; buys++;
    open.set(d.symbol, { t: closeT, entry: fill, qty, cost, notional });
  }
  const v = value(closeT + Q); peak = Math.max(peak, v); maxDD = Math.max(maxDD, (peak - v) / peak);
}
for (const [sym] of [...open]) { const c = M.get(sym); const i = c.idx.get(Math.floor(TO / Q) * Q - Q); closePos(sym, c.q[i]?.c ?? open.get(sym).entry, TO, "end"); }
const pnl = trades.reduce((s, t) => s + t.pnl, 0);
const wins = trades.filter((t) => t.pnl > 0), loss = trades.filter((t) => t.pnl <= 0);
const gp = wins.reduce((s, t) => s + t.pnl, 0), gl = -loss.reduce((s, t) => s + t.pnl, 0);
const byWhy = {}; for (const t of trades) { const w = byWhy[t.why] ||= { n: 0, pnl: 0 }; w.n++; w.pnl += t.pnl; }
const byMonth = {}; for (const t of trades) { const k = new Date(t.exitT).toISOString().slice(0, 7); byMonth[k] = (byMonth[k] || 0) + t.pnl; }
const last30 = trades.filter((t) => t.exitT >= TO - 30 * D).reduce((s, t) => s + t.pnl, 0);
console.log(`RESULT trades ${trades.length} pnl €${pnl.toFixed(2)} winRate ${(wins.length / trades.length * 100).toFixed(1)}% PF ${(gp / gl).toFixed(2)} maxDD ${(maxDD * 100).toFixed(1)}% last30 €${last30.toFixed(2)} skipped ${JSON.stringify(skipped)}`);
console.log("exits", Object.entries(byWhy).map(([k, v]) => `${k} n${v.n} €${v.pnl.toFixed(0)}`).join(" | "));
console.log("months", Object.entries(byMonth).map(([k, v]) => `${k.slice(2)} ${v.toFixed(0)}`).join(", "));
if (process.env.TRADES_OUT) fs.writeFileSync(process.env.TRADES_OUT, JSON.stringify(trades));
