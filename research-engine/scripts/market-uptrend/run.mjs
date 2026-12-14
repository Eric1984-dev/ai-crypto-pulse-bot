// node run.mjs  -> screens candidates on y0 (2025) and y1 (2026), each strategy alone and next to TP.
import { load, simulate } from "./lib.mjs";
import * as C from "./cands.mjs";
// DATA_2025 / DATA_2026: folders with MARKET_15m.json files; BOOK: order-book snapshot (_book.json).
const BOOK = process.env.BOOK;
if (!process.env.DATA_2025 || !process.env.DATA_2026 || !BOOK) throw new Error("Set DATA_2025, DATA_2026 and BOOK");
const years = [
  ["2025", process.env.DATA_2025, Date.parse("2024-12-20T00:00:00Z"), Date.parse("2025-12-14T00:00:00Z")],
  ["2026", process.env.DATA_2026, Date.parse("2025-12-14T00:00:00Z"), Date.parse("2026-12-14T00:00:00Z")]
];
const specs = JSON.parse(process.env.SPECS || "null") || [
  ["TP", {}],
  ["RS", {}], ["RS", { breadth: 0.6 }], ["RS", { minRet: 10, trail: 6 }], ["RS", { lookback: 24, minRet: 3, trail: 4, maxHold: 48 }],
  ["MAJ", {}], ["MAJ", { trail: 6, minTo: 5_000_000 }],
  ["FLIP", {}], ["FLIP", { trail: 8, maxHold: 240 }],
  ["BRK", {}], ["BRK", { volX: 3, trail: 5, maxHold: 96 }],
  ["DIP", {}], ["DIP", { maxRsi: 30 }], ["DIP", { target: 2, trail: 0, hard: 4, maxHold: 24 }], ["DIP", { minTo: 2_000_000 }]
];
const withTp = process.env.WITH_TP === "1";
const res = {};
for (const [y, dir, from, to] of years) {
  const t = Date.now();
  const data = load(dir, BOOK);
  console.error("loaded", y, data.markets.length, ((Date.now() - t) / 1000).toFixed(1) + "s");
  for (const [k, p] of specs) {
    const st = C[k](p); st.bind?.(data);
    const strategies = withTp && k !== "TP" ? [C.TP(), st] : [st];
    const r = simulate(data, strategies, { from, to, ctxFn: C.marketCtx, budget: +(process.env.BUDGET || 1100) });
    const key = k + JSON.stringify(p);
    (res[key] ||= {})[y] = r;
  }
}
for (const [key, r] of Object.entries(res)) {
  const name = key.match(/^[A-Z]+/)[0];
  const fmt = (x) => x ? `${String(x.n).padStart(3)} (${x.perWeek}/wk) €${String(x.pnl).padStart(7)} PF ${String(x.pf).padEnd(4)} win ${x.win}% hold ${x.hold}h` : "-";
  console.log(key.padEnd(60));
  for (const y of ["2025", "2026"]) {
    const a = r[y];
    console.log(`   ${y} ${name}: ${fmt(a[name])}${withTp && name !== "TP" ? ` | ALL ${fmt(a.ALL)}` : ""} DD ${a.maxDD}%`);
  }
}
