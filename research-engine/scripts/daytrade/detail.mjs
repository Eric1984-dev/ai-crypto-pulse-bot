import { load, simulate } from "../market-uptrend/lib.mjs";
import { marketCtx } from "../market-uptrend/cands.mjs";
import * as C from "./cands.mjs";
const env = (k) => { if (!process.env[k]) throw new Error(`Set ${k}`); return process.env[k]; };
const H = 3600e3;
const years = [["2025", env("DATA_2025"), Date.parse("2024-12-20T00:00:00Z"), Date.parse("2025-12-14T00:00:00Z")],
  ["2026", env("DATA_2026"), Date.parse("2025-12-14T00:00:00Z"), Date.parse("2026-12-14T00:00:00Z")]];
const p = JSON.parse(process.env.P);
for (const [y, dir, from, to] of years) {
  const data = load(dir, env("BOOK"));
  const st = C.LCD(p); st.bind(data);
  const r = simulate(data, [st], { from, to, ctxFn: marketCtx });
  const t = r.trades.sort((a, b) => b.pnl - a.pnl);
  const tot = t.reduce((s, x) => s + x.pnl, 0);
  // overlap with Deep Dip trigger: same coin down >=18% vs 12h earlier within the 12h around entry
  let dd = 0;
  for (const x of t) {
    const m = data.bySym.get(x.sym);
    for (let j = x.ei - 6; j <= x.ei + 6; j++) if (m.cf[j] / m.cf[j - 12] - 1 <= -0.18) { dd++; break; }
  }
  const months = {};
  for (const x of t) { const k = new Date(data.t0 + x.ei * H).toISOString().slice(0, 7); months[k] = (months[k] || 0) + x.pnl; }
  console.log(`${y}: n${t.length} €${tot.toFixed(1)} | without top3 €${(tot - t.slice(0, 3).reduce((s, x) => s + x.pnl, 0)).toFixed(1)} | median €${t[Math.floor(t.length / 2)].pnl.toFixed(2)} | DeepDip overlap ${dd} | maxDD ${r.maxDD}%`);
  console.log("  why:", JSON.stringify(t.reduce((a, x) => (a[x.why] = (a[x.why] || 0) + 1, a), {})), "syms:", [...new Set(t.map((x) => x.sym))].join(","));
  console.log("  months:", Object.entries(months).sort().map(([k, v]) => `${k.slice(2)} ${v.toFixed(0)}`).join(" "));
}
