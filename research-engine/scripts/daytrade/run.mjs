import { load, simulate } from "../market-uptrend/lib.mjs";
import { marketCtx } from "../market-uptrend/cands.mjs";
import * as C from "./cands.mjs";
const env = (k) => { if (!process.env[k]) throw new Error(`Set ${k}`); return process.env[k]; };
const years = [["2025", env("DATA_2025"), Date.parse("2024-12-20T00:00:00Z"), Date.parse("2025-12-14T00:00:00Z")],
  ["2026", env("DATA_2026"), Date.parse("2025-12-14T00:00:00Z"), Date.parse("2026-12-14T00:00:00Z")]];
const specs = JSON.parse(process.env.SPECS);
const res = {};
for (const [y, dir, from, to] of years) {
  const data = load(dir, env("BOOK"));
  for (const [k, p] of specs) {
    const st = C[k](p); st.bind?.(data);
    const r = simulate(data, [st], { from, to, ctxFn: marketCtx });
    (res[k + JSON.stringify(p)] ||= {})[y] = r[k] || { n: 0, pnl: 0, pf: 0, perWeek: 0, win: 0, hold: 0 };
  }
}
for (const [key, r] of Object.entries(res)) {
  const a = r["2025"], b = r["2026"];
  console.log(`${(a.pnl > 0 && b.pnl > 0) ? "++" : "  "} ${key.padEnd(70)} 2025 n${a.n} €${a.pnl} PF${a.pf} h${a.hold} | 2026 n${b.n} €${b.pnl} PF${b.pf} h${b.hold}`);
}
