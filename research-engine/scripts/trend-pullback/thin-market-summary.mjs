import fs from "node:fs";
const D = new URL(".", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const sum = (a) => a.reduce((s, x) => s + x.pnl, 0);
const load = (st, y, T, s) => { const f = `${D}${st}-y${y}-T${T}-s${s}.json`; return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : null; };
const key = (t) => `${t.sym}@${t.entryT}`;
for (const st of ["tp", "dd"]) {
  console.log(`\n=== ${st === "tp" ? "Trend Pullback" : "Deep Dip"} ===`);
  for (const s of ["0.001", "0.003"]) {
    for (const T of ["200000", "100000", "50000", "0"]) {
      let n = 0, p = 0, worst = 0, extraN = 0, extraP = 0, extraLoss = 0, extraW = 0, syms = new Set(), miss = false;
      for (const y of [1, 2]) {
        const t = load(st, y, T, s), b = load(st, y, "200000", s);
        if (!t || !b) { miss = true; continue; }
        const bk = new Set(b.map(key));
        n += t.length; p += sum(t);
        for (const x of t) { worst = Math.min(worst, x.pnl); if (!bk.has(key(x))) { extraN++; extraP += x.pnl; syms.add(x.sym); if (x.pnl < 0) extraLoss += x.pnl; else extraW += x.pnl; } }
      }
      console.log(`slip ${s} T ${T}${miss ? " (incomplete)" : ""}: trades ${n}, net €${p.toFixed(0)}, worst trade €${worst.toFixed(1)} | trades not in baseline: ${extraN}, €${extraP.toFixed(0)} (wins +${extraW.toFixed(0)}, losses ${extraLoss.toFixed(0)}), ${syms.size} markets`);
    }
  }
}
