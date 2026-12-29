// Research only, nothing is traded (2026-12-29). Can single coins be picked inside a broad weak market (the bottom
// hours the brakes block today) so that buying them pays after costs? Features per coin, several exits and a limit
// entry; a rule is chosen on one year and scored on the other, then on the last two weeks.
// Usage: node bottom-study.mjs [recent-15m.csv]   (csv: symbol,openTimeMs,open,high,low,close,volume)
import fs from "node:fs";
const R = (process.env.ARCHIVE || "D:/GIT/Bots/_research-data/bitvavo-candles") + "/";
const WATCH = new Set(fs.readFileSync(new URL("../ai-trader-sim/watched-markets-2026-12-26.txt", import.meta.url), "utf8").trim().split(","));
const STABLE = new Set(["EURC-EUR", "USDC-EUR", "USDT-EUR", "EURS-EUR", "DAI-EUR"]);
const Q = 900e3, H = 3600e3, COST = 0.007;
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const day = (t) => Math.floor(t / 86400e3);

export const EXITS = {
  "+5/-3 36h": { tp: 0.05, sl: 0.03, h: 36 },
  "+1.5/-3 12h": { tp: 0.015, sl: 0.03, h: 12 },
  "+1.5/-1.5 6h": { tp: 0.015, sl: 0.015, h: 6 },
  "+2/-2 12h": { tp: 0.02, sl: 0.02, h: 12 },
  "+1.5/-6 24h": { tp: 0.015, sl: 0.06, h: 24 },
  "+3/-3 12h": { tp: 0.03, sl: 0.03, h: 12 },
  "+2/-4 24h": { tp: 0.02, sl: 0.04, h: 24 },
  "+8/-5 48h": { tp: 0.08, sl: 0.05, h: 48 },
  "trail 3% 48h": { trail: 0.03, sl: 0.03, h: 48 },
  "trail 6% 72h": { trail: 0.06, sl: 0.06, h: 72 }
};
function exit(bars, t0, e, x) {
  let last = e, peak = e;
  for (let t = t0; t < t0 + x.h * H; t += Q) {
    const b = bars.get(t); if (!b) continue; last = b[3];
    const stop = x.trail ? Math.max(e * (1 - x.sl), peak * (1 - x.trail)) : e * (1 - x.sl);
    if (b[2] <= stop) return Math.min(b[0], stop) / e - 1 - COST;
    if (x.tp && b[1] >= e * (1 + x.tp)) return x.tp - COST;
    peak = Math.max(peak, b[3]);
  }
  return last / e - 1 - COST;
}

function load(files, from, to) {
  const START = from - 9 * 24 * H, n = Math.floor((to - START) / H), M = [];
  for (const [s, raw] of files) {
    const c = new Float64Array(n), hi = new Float64Array(n), lo = new Float64Array(n), eur = new Float64Array(n), bars = new Map();
    for (const r of raw) {
      const t = +r[0]; if (t < START || t >= to) continue; const i = Math.floor((t - START) / H);
      c[i] = +r[4]; hi[i] = Math.max(hi[i], +r[2]); lo[i] = lo[i] ? Math.min(lo[i], +r[3]) : +r[3]; eur[i] += +r[4] * +r[5]; bars.set(t, [+r[1], +r[2], +r[3], +r[4]]);
    }
    let last = 0; for (let i = 0; i < n; i++) { if (c[i]) last = c[i]; else { c[i] = last; hi[i] = last; lo[i] = last; } }
    const turn = new Float64Array(n); let sum = 0; for (let i = 0; i < n; i++) { sum += eur[i]; if (i >= 24) sum -= eur[i - 24]; turn[i] = sum; }
    M.push({ s, c, hi, lo, eur, turn, bars });
  }
  return { M, START, n, from };
}

// One row per coin per hour in which at least minDown% of the liquid coins are down over 24h.
function events({ M, START, n, from }, minDown) {
  const rows = [];
  for (let i = 8 * 24; i < n - 1; i++) {
    const t0 = START + (i + 1) * H; if (START + i * H < from) continue;
    const L = M.filter((m) => m.turn[i] >= 300000 && m.c[i - 168]); if (L.length < 15) continue;
    const down = 100 * mean(L.map((m) => +(m.c[i] < m.c[i - 24]))); if (down < minDown) continue;
    const ret = (m, h) => m.c[i] / m.c[i - h] - 1;
    const m1 = med(L.map((m) => ret(m, 1))), m4 = med(L.map((m) => ret(m, 4))), m24 = med(L.map((m) => ret(m, 24))), m7 = med(L.map((m) => ret(m, 168)));
    for (const m of L) {
      const b0 = m.bars.get(t0); if (!b0) continue;
      let h24 = 0, l24 = Infinity, lowAt = i, h7 = 0, sq = 0;
      for (let k = i - 23; k <= i; k++) { h24 = Math.max(h24, m.hi[k]); if (m.lo[k] < l24) { l24 = m.lo[k]; lowAt = k; } }
      for (let k = i - 167; k <= i; k++) { h7 = Math.max(h7, m.hi[k]); const r = m.c[k] / m.c[k - 1] - 1; sq += r * r; }
      const vol = (j) => m.eur[j] + m.eur[j - 1] + m.eur[j - 2] + m.eur[j - 3];
      const usual = mean([1, 2, 3, 4, 5, 6, 7].map((d) => vol(i - d * 24)));
      const f = {
        rs1: ret(m, 1) - m1, rs4: ret(m, 4) - m4, rs24: ret(m, 24) - m24, rs7d: ret(m, 168) - m7,
        ret1: ret(m, 1), ret4: ret(m, 4), ret24: ret(m, 24), ret7d: ret(m, 168),
        fromLow: m.c[i] / l24 - 1, lowAge: i - lowAt, fromHigh24: m.c[i] / h24 - 1, fromHigh7d: m.c[i] / h7 - 1,
        vol: usual ? vol(i) / usual : 1, volatility: Math.sqrt(sq / 168), turnover: m.turn[i], down,
        mkt4: m4, mkt1: m1
      };
      rows.push({ s: m.s, t: t0, day: day(t0), f, m, e: b0[0] });
    }
  }
  return rows;
}
const outcome = (r, name, limit) => {
  let t0 = r.t, e = r.e;
  if (limit) {
    const want = r.e * (1 - limit); let found = null;
    for (let t = r.t; t < r.t + 4 * H; t += Q) { const b = r.m.bars.get(t); if (b && b[2] <= want) { found = [t, Math.min(b[0], want)]; break; } }
    if (!found) return null;
    [t0, e] = found; t0 += Q; // conservative: exits start on the next candle
  }
  return exit(r.m.bars, t0, e, EXITS[name]);
};
// First qualifying hour per coin per 24h, so one bottom does not count many times.
const firstPerDay = (rows) => { const last = new Map(); return rows.filter((r) => { if (r.t - (last.get(r.s) ?? 0) < 24 * H) return false; last.set(r.s, r.t); return true; }); };
function score(rows, name, limit) {
  const byDay = new Map(); let n = 0, sum = 0, wins = 0;
  for (const r of firstPerDay(rows)) {
    const v = outcome(r, name, limit); if (v === null) continue;
    n++; sum += v; if (v > 0) wins++; const d = byDay.get(r.day) ?? [0, 0]; d[0] += v; d[1]++; byDay.set(r.day, d);
  }
  const days = [...byDay.values()].map((d) => d[0] / d[1]);
  return { n, avg: n ? sum / n : NaN, win: n ? wins / n : NaN, days: days.length, dayAvg: mean(days), worstDay: days.length ? Math.min(...days) : NaN };
}
const p = (x) => Number.isFinite(x) ? (100 * x).toFixed(2).padStart(6) + "%" : "     - ";
const line = (s) => `n=${String(s.n).padStart(5)} days=${String(s.days).padStart(3)} avg ${p(s.avg)} per day ${p(s.dayAvg)} win ${Math.round(100 * s.win)}%`;

const YEARS = { y1: ["q2024-11_to_2025-12-20-15m-all-eur/", "2024-12-20", "2025-12-14"], y2: ["q2025-11_to_2026-12-15-15m-all-eur/", "2025-12-14", "2026-12-15"] };
const DATA = {};
for (const [y, [dir, a, b]] of Object.entries(YEARS)) {
  const files = fs.readdirSync(R + dir).filter((f) => f.endsWith("_15m.json") && WATCH.has(f.slice(0, -9)) && !STABLE.has(f.slice(0, -9))).map((f) => [f.slice(0, -9), JSON.parse(fs.readFileSync(R + dir + f))]);
  DATA[y] = load(files, Date.parse(a + "T00:00:00Z"), Date.parse(b + "T00:00:00Z"));
}
if (process.argv[2]) {
  const by = new Map(); let end = 0;
  for (const l of fs.readFileSync(process.argv[2], "utf8").trim().split("\n")) { const [s, ...r] = l.split(","); if (STABLE.has(s)) continue; if (!by.has(s)) by.set(s, []); by.get(s).push(r); end = Math.max(end, +r[0]); }
  DATA.recent = load([...by], Date.parse("2026-12-17T00:00:00Z"), end + Q);
}

for (const minDown of [70, 85]) {
  const ev = Object.fromEntries(Object.entries(DATA).map(([y, d]) => [y, events(d, minDown)]));
  console.log(`\n######## weak hours: ${minDown}%+ of liquid coins down over 24h`);
  console.log("\n== buy every liquid coin (no selection)");
  for (const name of Object.keys(EXITS)) for (const lim of [0, 0.02]) console.log(`${name.padEnd(13)} ${lim ? "limit -2%" : "market   "}`, Object.keys(ev).map((y) => `| ${y} ${line(score(ev[y], name, lim))}`).join(" "));

  // Rules: one or two feature tails (top or bottom fifth), thresholds taken from the training year.
  const keys = Object.keys(ev.y1[0].f);
  for (const [train, test] of [["y1", "y2"], ["y2", "y1"]]) {
    const conds = [];
    for (const k of keys) {
      const s = ev[train].map((r) => r.f[k]).sort((a, b) => a - b);
      const lo = s[Math.floor(s.length * 0.2)], hi = s[Math.floor(s.length * 0.8)], top = s[Math.floor(s.length * 0.95)];
      conds.push({ label: `${k}<=${+lo.toFixed(4)}`, k, fn: (f) => f[k] <= lo }, { label: `${k}>=${+hi.toFixed(4)}`, k, fn: (f) => f[k] >= hi }, { label: `${k}>=${+top.toFixed(4)}`, k, fn: (f) => f[k] >= top });
    }
    const rules = [...conds];
    for (let a = 0; a < conds.length; a++) for (let b = a + 1; b < conds.length; b++) if (conds[a].k !== conds[b].k) rules.push({ label: `${conds[a].label} & ${conds[b].label}`, fn: (f) => conds[a].fn(f) && conds[b].fn(f) });
    // Pre-score every row once per exit, then only filter per rule.
    const cache = new Map();
    const fast = (y, rule, name, lim) => {
      const last = new Map(), byDay = new Map(); let n = 0, sum = 0;
      for (const r of ev[y]) {
        if (!rule.fn(r.f) || r.t - (last.get(r.s) ?? 0) < 24 * H) continue; last.set(r.s, r.t);
        let c = cache.get(r); if (!c) cache.set(r, c = {});
        const key = name + lim; if (c[key] === undefined) c[key] = outcome(r, name, lim);
        if (c[key] === null) continue;
        n++; sum += c[key]; const d = byDay.get(r.day) ?? [0, 0]; d[0] += c[key]; d[1]++; byDay.set(r.day, d);
      }
      return { n, avg: sum / n, days: byDay.size, dayAvg: mean([...byDay.values()].map((d) => d[0] / d[1])) };
    };
    const found = []; let tried = 0;
    for (const name of Object.keys(EXITS)) for (const lim of [0, 0.02]) for (const rule of rules) {
      const s = fast(train, rule, name, lim); tried++;
      if (s.n >= 100 && s.days >= 25 && s.avg > 0 && s.dayAvg > 0) found.push({ rule, name, lim, s });
    }
    found.sort((a, b) => b.s.dayAvg - a.s.dayAvg);
    const res = found.map((x) => ({ ...x, o: fast(test, x.rule, x.name, x.lim) })).filter((x) => x.o.n >= 30);
    const pos = (a) => a.filter((x) => x.o.avg > 0 && x.o.dayAvg > 0).length;
    console.log(`\n== chosen on ${train}, scored on ${test}: ${tried} rule/exit combinations, ${found.length} profitable on ${train}; on ${test} ${pos(res)} of ${res.length} still profitable; best 50: ${pos(res.slice(0, 50))} of 50, their ${test} average ${p(mean(res.slice(0, 50).map((x) => x.o.dayAvg)))} per day`);
    for (const x of res.slice(0, 12)) console.log(`${(x.name + (x.lim ? " lim" : "")).padEnd(17)} ${x.rule.label.padEnd(44)} ${train} ${p(x.s.dayAvg)} -> ${test} ${p(x.o.dayAvg)} (n=${x.o.n})${DATA.recent ? ` -> recent ${line(score(ev.recent.filter((r) => x.rule.fn(r.f)), x.name, x.lim))}` : ""}`);
    const both = res.filter((x) => x.o.avg > 0 && x.o.dayAvg > 0).sort((a, b) => Math.min(b.s.dayAvg, b.o.dayAvg) - Math.min(a.s.dayAvg, a.o.dayAvg));
    console.log(`-- best in both years (picked with hindsight, for reference):`);
    for (const x of both.slice(0, 6)) console.log(`${(x.name + (x.lim ? " lim" : "")).padEnd(17)} ${x.rule.label.padEnd(44)} ${train} ${p(x.s.dayAvg)} n=${x.s.n} | ${test} ${p(x.o.dayAvg)} n=${x.o.n}${DATA.recent ? ` | recent ${line(score(ev.recent.filter((r) => x.rule.fn(r.f)), x.name, x.lim))}` : ""}`);
  }

  console.log("\n== do the same coins bounce well in both years? (+5/-3 36h)");
  const per = (y) => { const m = new Map(); for (const r of firstPerDay(ev[y])) { const a = m.get(r.s) ?? []; a.push(outcome(r, "+5/-3 36h", 0)); m.set(r.s, a); } return m; };
  const a = per("y1"), b = per("y2"), shared = [...a.keys()].filter((s) => b.has(s) && a.get(s).length >= 15 && b.get(s).length >= 15);
  const rank = (m) => new Map([...shared].sort((x, y) => mean(m.get(x)) - mean(m.get(y))).map((s, i) => [s, i]));
  const ra = rank(a), rb = rank(b), k = shared.length;
  const rho = 1 - 6 * shared.reduce((s, c) => s + (ra.get(c) - rb.get(c)) ** 2, 0) / (k * (k * k - 1));
  const best = [...shared].sort((x, y) => mean(a.get(y)) - mean(a.get(x))).slice(0, 10);
  console.log(`coins=${k} rank correlation ${rho.toFixed(2)}; y1 best ten: y1 ${p(mean(best.map((s) => mean(a.get(s)))))} -> y2 ${p(mean(best.map((s) => mean(b.get(s)))))} (all coins y2 ${p(mean(shared.map((s) => mean(b.get(s)))))})`);
}
