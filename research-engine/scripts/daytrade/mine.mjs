// Conditional forward returns (net of 0.7% round trip) per state bucket, both years.
import { load } from "../market-uptrend/lib.mjs";
import { prep } from "./cands.mjs";
const env = (k) => { if (!process.env[k]) throw new Error(`Set ${k}`); return process.env[k]; };
const H = 3600e3, COST = 0.007;
const years = [["2025", env("DATA_2025"), Date.parse("2024-12-20T00:00:00Z"), Date.parse("2025-12-14T00:00:00Z")],
  ["2026", env("DATA_2026"), Date.parse("2025-12-14T00:00:00Z"), Date.parse("2026-12-14T00:00:00Z")]];
const FWD = +(process.env.FWD || 12);
const bucket = (x, edges) => { let k = 0; while (k < edges.length && x >= edges[k]) k++; return k; };
const R24 = [-15, -10, -6, -3, 0, 3, 6, 10, 15];
const R4 = [-6, -3, -1.5, 0, 1.5, 3, 6];
const BTC = [-5, -2, 0, 2, 5];
const tables = {};
for (const [y, dir, from, to] of years) {
  const d = load(dir, env("BOOK")); prep(d);
  const btc = d.bySym.get("BTC-EUR");
  const i0 = Math.max(200, Math.ceil((from - d.t0) / H)), i1 = Math.floor((to - d.t0) / H) - FWD - 2;
  for (const m of d.markets) {
    if (m.spread > 0.0025) continue;
    for (let i = i0; i < i1; i++) {
      if (m.to24[i] < 200000 || Number.isNaN(m.c[i]) || Number.isNaN(m.o[i + 1])) continue;
      const exitPx = m.cf[i + FWD];
      const fwd = exitPx / m.o[i + 1] - 1 - COST;
      if (!Number.isFinite(fwd)) continue;
      const r24 = (m.cf[i] / m.cf[i - 24] - 1) * 100, r4 = (m.cf[i] / m.cf[i - 4] - 1) * 100;
      const b24 = (btc.cf[i] / btc.cf[i - 24] - 1) * 100;
      const vx = m.v[i] / m.vavg48[i];
      const keys = [
        `r24=${bucket(r24, R24)}|r4=${bucket(r4, R4)}`,
        `r24=${bucket(r24, R24)}|btc24=${bucket(b24, BTC)}`,
        `r4=${bucket(r4, R4)}|btc24=${bucket(b24, BTC)}`,
        `r4=${bucket(r4, R4)}|vol=${bucket(vx, [1, 2, 4])}`,
        `r24=${bucket(r24, R24)}|btcUp=${btc.cf[i] > btc.sma144[i] ? 1 : 0}`,
      ];
      for (const k of keys) { const t = ((tables[k] ||= {})[y] ||= { s: 0, n: 0, w: 0 }); t.s += fwd; t.n++; if (fwd > 0) t.w++; }
    }
  }
}
const rows = Object.entries(tables).map(([k, v]) => ({ k, a: v["2025"], b: v["2026"] }))
  .filter((r) => r.a && r.b && r.a.n >= 150 && r.b.n >= 150)
  .map((r) => ({ ...r, ma: r.a.s / r.a.n * 100, mb: r.b.s / r.b.n * 100 }))
  .filter((r) => r.ma > 0 && r.mb > 0)
  .sort((x, y) => Math.min(y.ma, y.mb) - Math.min(x.ma, x.mb));
console.log(`fwd ${FWD}h; buckets positive net in both years (min n 150):`);
for (const r of rows.slice(0, 25)) console.log(`${r.k.padEnd(22)} 2025 ${r.ma.toFixed(2)}% n${r.a.n} win${(r.a.w / r.a.n * 100).toFixed(0)} | 2026 ${r.mb.toFixed(2)}% n${r.b.n} win${(r.b.w / r.b.n * 100).toFixed(0)}`);
