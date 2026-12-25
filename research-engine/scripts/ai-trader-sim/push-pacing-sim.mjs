// Push pacing and 4 h breadth rule on the real AI Trader push buys (research only, nothing is traded).
// Written 2026-12-23. Usage: node push-pacing-sim.mjs [rows.json] [--cut=2026-12-21]
//
// Input rows.json: [{ "opened": "2026-12-23T07:56:00Z", "pnl": 0.15, "down4h": 62 }, ...]
//   opened: position open time (UTC); pnl: realized EUR of the position, or the unrealized value while still open;
//   down4h: percentage of liquid markets (turnover >= EUR 300k, no stablecoins) that were down over 4 h at the review.
// Regenerate the rows with push-pacing-sim.sql (read-only queries against the Pi database, tunnel needed).
//
// Method: rules are applied in time order. A blocked buy is simply removed (no replacement buy is simulated), so
// the savings are an upper bound and a "pacing" delay would in reality still buy later. Capital, slots, cooldowns
// and the daily/portfolio limits are ignored. Costs are already in the realized pnl.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--")) ?? join(dir, "push-pacing-rows-2026-12-23.json");
const cutArg = args.find((a) => a.startsWith("--cut="));
const cut = cutArg ? new Date(cutArg.slice(6)).getTime() : null;
const H = 3_600_000;

const rows = JSON.parse(readFileSync(file, "utf8"))
  .map((r) => ({ t: new Date(r.opened).getTime(), p: Number(r.pnl), b: Number(r.down4h) }))
  .sort((a, b) => a.t - b.t);

function run({ use4h = false, limit = 50, paceHours = 0 } = {}) {
  const kept = [];
  let last = null;
  for (const r of rows) {
    if (use4h && r.b >= limit) continue;
    if (paceHours && last !== null && r.t - last < paceHours * H) continue;
    kept.push(r);
    last = r.t;
  }
  return kept;
}

const periods = cut === null ? [["all", () => true]] : [["all", () => true], ["before cut", (t) => t < cut], ["from cut", (t) => t >= cut]];
const scenarios = [
  ["no rule (actual)", rows],
  ["4h breadth >= 50% down", run({ use4h: true })],
  ["pace 1 per 2 h", run({ paceHours: 2 })],
  ["both", run({ use4h: true, paceHours: 2 })],
  ["4h >= 60% + pace 2 h", run({ use4h: true, limit: 60, paceHours: 2 })]
];
for (const [name, sub] of periods) {
  console.log(`== ${name}`);
  const all = rows.filter((r) => sub(r.t));
  const total = all.reduce((a, r) => a + r.p, 0);
  for (const [label, kept] of scenarios) {
    const k = kept.filter((r) => sub(r.t));
    const s = k.reduce((a, r) => a + r.p, 0);
    console.log(`${label.padEnd(24)} n=${String(k.length).padStart(2)}/${all.length} wins=${k.filter((r) => r.p > 0).length} pnl=${s.toFixed(2).padStart(7)} diff=${(s - total >= 0 ? "+" : "") + (s - total).toFixed(2)}`);
  }
}
const blocked = rows.filter((r) => r.b >= 50);
console.log(`4h >= 50% blocks ${blocked.length} buys worth ${blocked.reduce((a, r) => a + r.p, 0).toFixed(2)} EUR (${blocked.filter((r) => r.p > 0).length} winners)`);
