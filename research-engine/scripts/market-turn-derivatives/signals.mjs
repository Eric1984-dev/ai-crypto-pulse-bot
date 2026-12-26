// Research only, nothing is traded (2026-12-26). Derivative signals against sharp market falls, two years. Writes deriv-res.json in the current folder. Usage: node signals.mjs
// Results: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md, "Derivatives data as a turn signal".
import fs from "node:fs";
const R=(process.env.ARCHIVE||"D:/GIT/Bots/_research-data/bitvavo-candles")+"/";
const WATCH=new Set(fs.readFileSync(new URL("../ai-trader-sim/watched-markets-2026-12-26.txt",import.meta.url),"utf8").trim().split(",")); WATCH.add("BTC-EUR");
const STABLE=new Set(["EURC-EUR","USDC-EUR","USDT-EUR","EURS-EUR","DAI-EUR"]);
const Q=900e3,H=3600e3,D=86400e3;
const COST=0.007; // fee 0.25% and slippage 0.10% per side
const YEARS=[["y1",R+"q2024-11_to_2025-12-20-15m-all-eur/","2024-12-20","2025-12-14"],["y2",R+"q2025-11_to_2026-12-15-15m-all-eur/","2025-12-14","2026-12-15"]];
const ACTIONS=["sellAll","sellLosers","sellDeep1","sellNeverUp","sellWinners","sellHalf","stop1BelowNow","stopTo2","lockBE"];
const TRIGGERS=["br70","br80","br90","btc15_05","btc15_10","btc4h_15","br70+btc4h_1"];
const out={}; const BIN="D:/GIT/Bots/_research-data/binance-derivatives/";
const J=(f)=>JSON.parse(fs.readFileSync(BIN+f));
const SRC=Object.fromEntries(["BTC","ETH"].map(k=>[k,{m:J(k+"USDT_metrics_5m.json"),f:J(k+"USDT_funding.json")}]));
const lower=(a,t)=>{let lo=0,hi=a.length;while(lo<hi){const x=(lo+hi)>>1;if(a[x][0]<=t)lo=x+1;else hi=x}return lo-1};
const FEAT=(t)=>{const o={};for(const k of ["BTC","ETH"]){const {m,f}=SRC[k];const j=lower(m,t-300000);if(j<2100||t-m[j][0]>1800000)return null;const at=(min)=>{const q=lower(m,m[j][0]-min*60000);return q<0?null:m[q]};const oi=m[j][1];const chg=(min)=>{const p=at(min);return p&&p[1]>0?oi/p[1]-1:null};let w=0,n=0;for(let q=j;q>j-2016;q-=12){if(m[q][1]>0){w+=m[q][1];n++}}let tk=0,tn=0;for(let q=j;q>j-12;q--){if(Number.isFinite(m[q][5])){tk+=m[q][5];tn++}}const fi=lower(f,t);let f3=0;for(let q=fi;q>fi-9&&q>=0;q--)f3+=f[q][1];const day=at(1440);o[k+" oi 1h"]=chg(60);o[k+" oi 4h"]=chg(240);o[k+" oi 24h"]=chg(1440);o[k+" oi vs 7d avg"]=oi/(w/n)-1;o[k+" funding now"]=f[fi][1];o[k+" funding 3d"]=f3/9;o[k+" long/short all"]=m[j][4]||null;o[k+" long/short all 24h chg"]=day&&day[4]?m[j][4]/day[4]-1:null;o[k+" long/short top pos"]=m[j][3]||null;o[k+" taker buy/sell 1h"]=tn?tk/tn:null;}return o};
const STORE=[];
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
  const rows=[];
  for(let i=96*7;i<n-100;i+=4){ const j=i+3; const t=FROM+(j+1)*Q; const ft=FEAT(t); if(!ft)continue;
    const liq=M.filter(m=>m.turn[j]>=300000&&m.cf[j]&&m.cf[j-4]); if(liq.length<15)continue;
    const med=(k)=>{const a=liq.map(m=>m.cf[j+k]/m.cf[j]-1).sort((x,y)=>x-y);return a[a.length>>1]};
    let lo=0,hi=0; for(let k=1;k<=8;k++){const v=med(k); if(v<lo)lo=v; if(v>hi)hi=v;}
    ft["PRICE btc 1h"]=btc.cf[j]/btc.cf[j-4]-1; ft["PRICE btc 24h"]=btc.cf[j]/btc.cf[j-96]-1;
    let vol=0; for(let k=j-95;k<=j;k++)vol+=Math.abs(btc.cf[k]/btc.cf[k-1]-1); ft["PRICE btc volatility 24h"]=vol;
    rows.push({t,j,ft,fall:lo<=-0.01,rise:hi>=0.01,f2:med(8),f24:med(96)}); }
  const byBar=new Map(rows.map(r=>[r.j,r.ft]));
  const ent=[]; for(const [m,e] of entries){const ft=byBar.get(e-1); if(ft)ent.push([ft,sim(m,e,null,null)]);}
  STORE.push({yn,rows,ent});
}
const mean=(a)=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0;
const [A,B]=STORE; const names=Object.keys(A.rows[0].ft);
const stat=(Y,on)=>{const a=Y.rows.filter(r=>on(r.ft)); const e=Y.ent.filter(x=>on(x[0])), o=Y.ent.filter(x=>!on(x[0]));
  let ep=0,last=0; for(const r of a){if(r.t-last>4*3600e3)ep++; last=r.t;}
  return {share:a.length/Y.rows.length,ep,fall:mean(a.map(r=>+r.fall)),rise:mean(a.map(r=>+r.rise)),f2:100*mean(a.map(r=>r.f2)),f24:100*mean(a.map(r=>r.f24)),ein:100*mean(e.map(x=>x[1])),eout:100*mean(o.map(x=>x[1]))};};
const res=[];
for(const nm of names){ const v=A.rows.map(r=>r.ft[nm]).filter(x=>x!==null&&Number.isFinite(x)).sort((a,b)=>a-b); const q=(p)=>v[Math.floor(p*(v.length-1))];
  for(const [lab,p,dir] of [["top 10%",0.9,1],["top 3%",0.97,1],["bottom 10%",0.1,-1],["bottom 3%",0.03,-1]]){ const th=q(p); const on=(f)=>f[nm]!==null&&(dir>0?f[nm]>=th:f[nm]<=th); res.push({k:nm+" "+lab,th,nm,dir,y1:stat(A,on),y2:stat(B,on)}); } }
const base1=stat(A,()=>true), base2=stat(B,()=>true);
const pc=(x)=>(100*x).toFixed(0).padStart(3)+"%"; const f=(x)=>(x>=0?"+":"")+x.toFixed(2);
const line=(r)=>r.k.padEnd(40)+" | share "+pc(r.y1.share)+pc(r.y2.share)+" | fall "+pc(r.y1.fall)+pc(r.y2.fall)+" | rise "+pc(r.y1.rise)+pc(r.y2.rise)+" | fwd2h "+f(r.y1.f2)+" "+f(r.y2.f2)+" | fwd24h "+f(r.y1.f24)+" "+f(r.y2.f24)+" | entries in-out "+f(r.y1.ein-r.y1.eout)+" "+f(r.y2.ein-r.y2.eout)+" | ep "+r.y1.ep+" "+r.y2.ep;
console.log("hours",A.rows.length,B.rows.length,"BASE fall",pc(base1.fall),pc(base2.fall),"rise",pc(base1.rise),pc(base2.rise),"fwd2h",f(base1.f2),f(base2.f2),"fwd24h",f(base1.f24),f(base2.f24));
const good=res.filter(r=>r.y1.ep>=10&&r.y2.ep>=10);
console.log("== best at predicting a FALL (ranked on year 1 only; year 2 is the check)"); good.slice().sort((a,b)=>b.y1.fall-b.y1.rise*0-a.y1.fall).filter(r=>!r.nm.startsWith("PRICE")).slice(0,12).forEach(r=>console.log(line(r)));
console.log("== price only, for comparison"); good.filter(r=>r.nm.startsWith("PRICE")).sort((a,b)=>b.y1.fall-a.y1.fall).slice(0,4).forEach(r=>console.log(line(r)));
console.log("== DIRECTION: fall minus rise, both years positive"); good.filter(r=>r.y1.fall>r.y1.rise&&r.y2.fall>r.y2.rise).sort((a,b)=>Math.min(b.y1.fall-b.y1.rise,b.y2.fall-b.y2.rise)-Math.min(a.y1.fall-a.y1.rise,a.y2.fall-a.y2.rise)).slice(0,10).forEach(r=>console.log(line(r)));
console.log("== entries do worse while active, both years"); good.filter(r=>r.y1.ein<r.y1.eout&&r.y2.ein<r.y2.eout&&!r.nm.startsWith("PRICE")).sort((a,b)=>Math.max(a.y1.ein-a.y1.eout,a.y2.ein-a.y2.eout)-Math.max(b.y1.ein-b.y1.eout,b.y2.ein-b.y2.eout)).slice(0,8).forEach(r=>console.log(line(r)));
fs.writeFileSync("deriv-res.json",JSON.stringify(res.map(r=>({k:r.k,nm:r.nm,th:r.th,dir:r.dir}))));
