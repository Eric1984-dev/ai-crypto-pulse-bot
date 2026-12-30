import fs from "node:fs";
const unl = {}; for (const y of [1,2]) unl[y] = JSON.parse(fs.readFileSync(`v2_y${y}.json`)).both_unl150.trades;
const sum = (a) => a.reduce((s,x)=>s+x,0);
const names = process.argv.slice(2);
for (const nm of names) { let tot = { n:0, p:0, dd:0, cr:0, missN:0, missP:0 }; const per = [];
  for (const y of [1,2]) { const f = `r_${nm}_y${y}.json`; if (!fs.existsSync(f)) { per.push(`y${y} pending`); continue; }
    const r = JSON.parse(fs.readFileSync(f))[nm]; const have = new Set(r.trades.map(t=>`${t.st}|${t.sym}|${t.entryT}`));
    const miss = unl[y].filter(u => !have.has(`${u.st}|${u.sym}|${u.entryT}`));
    const dd = sum(r.trades.filter(t=>t.st==="DD").map(t=>t.pnl)), cr = sum(r.trades.filter(t=>t.st==="CR").map(t=>t.pnl));
    // max drawdown of realized equity by exit time, in EUR
    let eq=0, pk=0, md=0; for (const t of [...r.trades].sort((a,b)=>a.exitT-b.exitT)) { eq+=t.pnl; pk=Math.max(pk,eq); md=Math.max(md,pk-eq); }
    const lim = r.signals.filter(s=>!s.taken && /dd$/.test(s.why||"")).length;
    per.push(`y${y}: ${r.trades.filter(t=>t.st==="DD").length} DD (${dd.toFixed(0)}) + ${r.trades.filter(t=>t.st==="CR").length} CR (${cr.toFixed(0)}) = ${(dd+cr).toFixed(0)}; missed ${miss.length} of ${unl[y].length} unconstrained trades (their 150-size pnl ${sum(miss.map(m=>m.pnl)).toFixed(0)}: ${miss.filter(m=>m.st==="CR").length} CR); dd-limit blocks ${lim}; maxDD(realized) ${md.toFixed(0)}`);
    if (process.env.V) for (const m of miss) per.push(`     miss ${new Date(m.entryT).toISOString().slice(0,13)} ${m.st}:${m.sym.replace("-EUR","")} ${m.pnl.toFixed(1)}`); }
  console.log(nm.padEnd(3), per.join("\n    ")); }
