// Hour-of-day and weekday seasonality of hourly returns (equal-weight across liquid markets).
import { load } from "../market-uptrend/lib.mjs";
const env = (k) => { if (!process.env[k]) throw new Error(`Set ${k}`); return process.env[k]; };
const H = 3600e3;
const years = [["2025", env("DATA_2025"), Date.parse("2024-12-20T00:00:00Z"), Date.parse("2025-12-14T00:00:00Z")],
  ["2026", env("DATA_2026"), Date.parse("2025-12-14T00:00:00Z"), Date.parse("2026-12-14T00:00:00Z")]];
const HOLD = +(process.env.HOLD || 1);
for (const [y, dir, from, to] of years) {
  const d = load(dir, env("BOOK"));
  const i0 = Math.ceil((from - d.t0) / H), i1 = Math.floor((to - d.t0) / H) - HOLD - 1;
  const hr = Array.from({ length: 24 }, () => ({ s: 0, n: 0, btc: 0, bn: 0 }));
  const wd = Array.from({ length: 7 }, () => ({ s: 0, n: 0 }));
  for (const m of d.markets) {
    for (let i = i0; i < i1; i++) {
      if (m.to24[i] < 500000 || Number.isNaN(m.o[i]) || Number.isNaN(m.o[i + HOLD])) continue;
      const r = m.o[i + HOLD] / m.o[i] - 1;
      if (!Number.isFinite(r) || Math.abs(r) > 0.5) continue;
      const t = new Date(d.t0 + i * H);
      const h = t.getUTCHours();
      hr[h].s += r; hr[h].n++;
      if (m.sym === "BTC-EUR") { hr[h].btc += r; hr[h].bn++; }
      if (HOLD === 24 && h === 0) { wd[t.getUTCDay()].s += r; wd[t.getUTCDay()].n++; }
    }
  }
  console.log(`== ${y} hold ${HOLD}h: mean % return from open of UTC hour (alts eq-weight | BTC)`);
  console.log(hr.map((b, h) => `${String(h).padStart(2)}: ${(b.s / b.n * 100).toFixed(3).padStart(7)} | ${(b.btc / b.bn * 100).toFixed(3).padStart(7)}`).join("\n"));
  if (HOLD === 24) console.log("weekday (0=Sun) daily ret:", wd.map((b) => (b.s / b.n * 100).toFixed(2)).join(" "));
}
