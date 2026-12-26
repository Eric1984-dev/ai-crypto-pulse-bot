// Research only, nothing is traded (2026-12-26). Capital rotation (ETH/BTC, BTC against altcoins) against sharp falls and simulated entries.
// Results: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md, "Capital rotation".
import fs from "node:fs";
const R=(process.env.ARCHIVE||"D:/GIT/Bots/_research-data/bitvavo-candles")+"/";
const WATCH=new Set(fs.readFileSync(new URL("../ai-trader-sim/watched-markets-2026-12-26.txt",import.meta.url),"utf8").trim().split(",")); WATCH.add("BTC-EUR");
const STABLE=new Set(["EURC-EUR","USDC-EUR","USDT-EUR","EURS-EUR","DAI-EUR"]);
const Q=900e3,H=3600e3,D=86400e3;
const COST=0.007; // fee 0.25% and slippage 0.10% per side
const YEARS=[["y1",R+"q2024-11_to_2025-12-20-15m-all-eur/","2024-12-20","2025-12-14"],["y2",R+"q2025-11_to_2026-12-15-15m-all-eur/","2025-12-14","2026-12-15"]];
const ACTIONS=["sellAll","sellLosers","sellDeep1","sellNeverUp","sellWinners","sellHalf","stop1BelowNow","stopTo2","lockBE"];
const TRIGGERS=["br70","br80","br90","btc15_05","btc15_10","btc4h_15","br70+btc4h_1"];
const out={}; const STORE=[];
for(const [yn,dir,from,to] of YEARS){
  const FROM=Date.parse(from+"T00:00:00Z"),TO=Date.parse(to+"T00:00:00Z");
  const n=Math.floor((TO-FROM)/Q);
  const M=[];
  for(const f of fs.readdirSync(dir)){ if(!f.endsWith("_15m.json"))continue; const s=f.slice(0,-9); if(!WATCH.has(s)||STABLE.has(s))continue;
    const o=new Float64Array(n),h=new Float64Array(n),l=new Float64Array(n),c=new Float64Array(n),v=new Float64Array(n);
    for(const r of JSON.parse(fs.readFileSync(dir+f))){const i=(+r[0]-FROM)/Q; if(i>=0&&i<n&&Number.isInteger(i)){o[i]=+r[1];h[i]=+r[2];l[i]=+r[3];c[i]=+r[4];v[i]=+r[4]*+r[5];}}
    const turn=new Float64Array(n); let sum=0; for(let i=0;i<n;i++){sum+=v[i]; if(i>=96)sum-=v[i-96]; turn[i]=sum;}
    // fill gaps with the previous close
    let last=0; const cf=new Float64Array(n); for(let i=0;i<n;i++){ if(c[i])last=c[i]; cf[i]=last; }
    M.push({s,o,h,l,c,cf,turn});
  }
  const btc=M.find(m=>m.s==="BTC-EUR");
  // triggers, known at the close of bar i
  const T=Object.fromEntries(TRIGGERS.map(k=>[k,new Uint8Array(n)]));
  let br={d:0,med:0};
  for(let i=96;i<n;i++){
    if(i%4===3){ let cnt=0,down=0; const six=[]; for(const m of M){ if(m.turn[i]<300000||!m.cf[i-16]||!m.cf[i-24])continue; cnt++; if(m.cf[i]<m.cf[i-16])down++; six.push(m.cf[i]/m.cf[i-24]-1);} six.sort((a,b)=>a-b); br={d:cnt>=15?100*down/cnt:0,med:six.length?six[six.length>>1]:0}; }
    const neg=br.med<0;
    T.br70[i]=neg&&br.d>=70; T.br80[i]=neg&&br.d>=80; T.br90[i]=neg&&br.d>=90;
    const b15=btc.cf[i]/btc.cf[i-1]-1, b4=btc.cf[i]/btc.cf[i-16]-1;
    T.btc15_05[i]=b15<=-0.005; T.btc15_10[i]=b15<=-0.01; T.btc4h_15[i]=b4<=-0.015; T["br70+btc4h_1"][i]=neg&&br.d>=70&&b4<=-0.01;
  }
  // entries: every 4 hours, liquid markets, not late, turning up, no weak market at that moment
  const entries=[];
  for(let i=96;i<n-145;i+=16){ if(T.br70[i+3]||T.br70[i-1])continue; const j=i+3;
    for(const m of M){ if(m.turn[j]<200000||!m.c[j]||!m.cf[j-96]||!m.cf[j-4]||!m.o[j+1])continue; const r24=m.cf[j]/m.cf[j-96]-1; if(r24>=0.07||m.cf[j]<=m.cf[j-4])continue; entries.push([m,j+1]); } }
  const sim=(m,e,trig,act)=>{
    const entry=m.o[e]; let stop=entry*0.97; const target=entry*1.05; let size=1,got=0,peak=entry,done=false;
    const end=Math.min(e+144,n-1);
    for(let i=e;i<end;i++){
      if(!m.c[i])continue;
      if(m.l[i]<=stop) return got+size*(Math.min(m.o[i],stop)/entry-1-COST);
      if(m.h[i]>=target) return got+size*(target/entry-1-COST);
      if(m.h[i]>peak)peak=m.h[i];
      if(!done&&trig&&trig[i]&&i+1<end){
        const cur=m.c[i]/entry-1, px=(m.o[i+1]||m.c[i])/entry-1-COST;
        if(act==="sellAll"){return got+size*px}
        if(act==="sellLosers"&&cur<0)return got+size*px;
        if(act==="sellDeep1"&&cur<-0.01)return got+size*px;
        if(act==="sellNeverUp"&&cur<0&&peak<entry*1.01)return got+size*px;
        if(act==="sellWinners"&&cur>0.007)return got+size*px;
        if(act==="sellHalf"){got+=0.5*px;size=0.5;done=true}
        if(act==="stop1BelowNow"){stop=Math.max(stop,m.c[i]*0.99);done=true}
        if(act==="stopTo2"){stop=Math.max(stop,entry*0.98);done=true}
        if(act==="lockBE"&&cur>0.012){stop=Math.max(stop,entry*1.007);done=true}
      }
    }
    return got+size*(m.cf[end]/entry-1-COST);
  };
  const eth=M.find(m=>m.s==="ETH-EUR");
  const altRet=(j,k)=>{const a=M.filter(m=>m!==btc&&m.turn[j]>=300000&&m.cf[j-k]&&m.cf[j]).map(m=>m.cf[j]/m.cf[j-k]-1).sort((x,y)=>x-y);return a.length>=15?a[a.length>>1]:null};
  const feat=(j)=>{const o={};for(const [lab,k] of [["4h",16],["24h",96],["7d",672]]){const a=altRet(j,k); if(a===null)return null; const b=btc.cf[j]/btc.cf[j-k]-1;
      o["ETH/BTC "+lab]=(eth.cf[j]/btc.cf[j])/(eth.cf[j-k]/btc.cf[j-k])-1; o["BTC minus alts "+lab]=b-a; o["BTC up while alts lag "+lab]=b>0?b-a:null; o["alts run, BTC flat "+lab]=Math.abs(b)<0.01?a-b:null;}return o};
  const rows=[]; const cache=new Map(); const F=(j)=>{if(!cache.has(j))cache.set(j,j>=700&&j<n?feat(j):null);return cache.get(j)};
  for(let i=96*8;i<n-100;i+=4){const j=i+3; const ft=F(j); if(!ft)continue; const liq=M.filter(m=>m.turn[j]>=300000&&m.cf[j]&&m.cf[j-4]); if(liq.length<15)continue;
    const med=(k)=>{const a=liq.map(m=>m.cf[j+k]/m.cf[j]-1).sort((x,y)=>x-y);return a[a.length>>1]}; let lo=0,hi=0; for(let k=1;k<=8;k++){const v=med(k); if(v<lo)lo=v; if(v>hi)hi=v;} rows.push({j,fall:lo<=-0.01,rise:hi>=0.01});}
  const sims=entries.map(([m,e])=>[e-1,sim(m,e,null,null)]).filter(([j])=>F(j));
  STORE.push({yn,rows,sims,F,n});
}
const mean=(a)=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0; const [A,B]=STORE;
const names=Object.keys(A.F(A.rows[0].j)); const res=[];
const stat=(Y,on,shift)=>{const g=(j)=>{const k=j+shift*96; const ft=Y.F(k); const v=ft?on(ft):null; return v}; const a=Y.rows.filter(r=>g(r.j)===true); const i=Y.sims.filter(x=>g(x[0])===true),o=Y.sims.filter(x=>g(x[0])===false);
  return {n:a.length,share:a.length/Y.rows.length,lift:100*(mean(a.map(r=>+r.fall))-mean(Y.rows.map(r=>+r.fall))),ent:100*(mean(i.map(x=>x[1]))-mean(o.map(x=>x[1])))}};
for(const nm of names){const v=A.rows.map(r=>A.F(r.j)[nm]).filter(x=>x!==null).sort((a,b)=>a-b); for(const [lab,p,d] of [["top 10%",0.9,1],["top 3%",0.97,1],["bottom 10%",0.1,-1],["bottom 3%",0.03,-1]]){const th=v[Math.floor(p*(v.length-1))]; const on=(ft)=>ft[nm]===null?false:(d>0?ft[nm]>=th:ft[nm]<=th);
  const r={k:nm+" "+lab}; for(const Y of [A,B]){const real=stat(Y,on,0), pl=[-25,-11,-3].map(s=>stat(Y,on,s)); r[Y.yn]={real,plift:Math.max(...pl.map(x=>x.lift)),pent:Math.min(...pl.map(x=>x.ent))};} res.push(r);}}
const f=(x)=>(x>=0?"+":"")+x.toFixed(1), g=(x)=>(x>=0?"+":"")+x.toFixed(2);
const show=(r)=>console.log(r.k.padEnd(36),["y1","y2"].map(y=>"share "+(100*r[y].real.share).toFixed(0)+"% lift "+f(r[y].real.lift)+" (pl max "+f(r[y].plift)+") entries "+g(r[y].real.ent)+" (pl worst "+g(r[y].pent)+")").join(" ; "));
console.log("tested",res.length);
console.log("== more sharp falls than every placebo, both years"); res.filter(r=>["y1","y2"].every(y=>r[y].real.n>=50&&r[y].real.lift>Math.max(3,r[y].plift))).forEach(show);
console.log("== entries worse than every placebo, both years"); res.filter(r=>["y1","y2"].every(y=>r[y].real.n>=50&&r[y].real.ent<Math.min(-0.2,r[y].pent))).forEach(show);
