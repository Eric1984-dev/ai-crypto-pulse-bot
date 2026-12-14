const L=require("fs").readFileSync(process.argv[2],"utf8").trim().split("\n");const rows=[];
const p=(s)=>{const m=s.match(/(\d+) \(([\d.]+)\/wk\) €\s*(-?[\d.]+) PF (\S+)\s+win (\d+)% .* DD ([\d.]+)%/);return m?{n:+m[1],wk:+m[2],pnl:+m[3],pf:m[4],dd:+m[6]}:{n:0,wk:0,pnl:0,pf:"-",dd:0}};
for(let k=0;k+2<L.length;k+=3)rows.push({k:L[k].trim(),a:p(L[k+1]),b:p(L[k+2])});
const by=process.argv[3]||"min";
rows.sort((x,y)=>by==="sum"?(y.a.pnl+y.b.pnl)-(x.a.pnl+x.b.pnl):Math.min(y.a.pnl,y.b.pnl)-Math.min(x.a.pnl,x.b.pnl));
for(const r of rows.slice(0,+(process.argv[4]||25)))console.log(r.k.padEnd(58),"25:",String(r.a.n).padStart(3),(r.a.wk+"/wk").padEnd(8),("€"+r.a.pnl).padEnd(8),"PF",r.a.pf.padEnd(5),"DD",r.a.dd,"| 26:",String(r.b.n).padStart(3),(r.b.wk+"/wk").padEnd(8),("€"+r.b.pnl).padEnd(8),"PF",r.b.pf.padEnd(5),"DD",r.b.dd);
