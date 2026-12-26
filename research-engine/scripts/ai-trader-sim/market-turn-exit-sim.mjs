// Research only, nothing is traded (2026-12-26). Exit rules at a market turn on simulated +5%/-3%/36h entries, with placebo (time-shifted) triggers. Usage: node market-turn-exit-sim.mjs
// Results: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md, section "Market turn". Candle archive: ARCHIVE env.
import fs from "node:fs";
const R=(process.env.ARCHIVE||"D:/GIT/Bots/_research-data/bitvavo-candles")+"/";
const WATCH=new Set(fs.readFileSync(new URL("./watched-markets-2026-12-26.txt",import.meta.url),"utf8").trim().split(",")); WATCH.add("BTC-EUR");
const STABLE=new Set(["EURC-EUR","USDC-EUR","USDT-EUR","EURS-EUR","DAI-EUR"]);
const Q=900e3,H=3600e3,D=86400e3;
const COST=0.007; // fee 0.25% and slippage 0.10% per side
const YEARS=[["y1",R+"q2024-11_to_2025-12-20-15m-all-eur/","2024-12-20","2025-12-14"],["y2",R+"q2025-11_to_2026-12-15-15m-all-eur/","2025-12-14","2026-12-15"]];
const ACTIONS=["sellAll","sellLosers","stop1BelowNow","sellYoung12","sellOld12"];
const BASE=["br70","br90","btc15_05","fast1h85","fast1h90","btc30_07+br1h80","br90+btc4h_1"];
const TRIGGERS=[...BASE,...BASE.map(k=>"PLACEBO3d "+k),...BASE.map(k=>"PLACEBO11d "+k)];
const out={};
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
  const T=Object.fromEntries(BASE.map(k=>[k,new Uint8Array(n)]));
  let br={d:0,med:0};
  for(let i=96;i<n;i++){
    if(i%4===3){ let cnt=0,down=0; const six=[]; for(const m of M){ if(m.turn[i]<300000||!m.cf[i-16]||!m.cf[i-24])continue; cnt++; if(m.cf[i]<m.cf[i-16])down++; six.push(m.cf[i]/m.cf[i-24]-1);} six.sort((a,b)=>a-b); br={d:cnt>=15?100*down/cnt:0,med:six.length?six[six.length>>1]:0}; }
    const neg=br.med<0;
    let c1=0,d1=0; const one=[]; for(const m of M){ if(m.turn[i]<300000||!m.cf[i-4])continue; c1++; if(m.cf[i]<m.cf[i-4])d1++; one.push(m.cf[i]/m.cf[i-4]-1);} one.sort((a,b)=>a-b); const f1=c1>=15?100*d1/c1:0, m1=one.length?one[one.length>>1]:0;
    T.fast1h85[i]=f1>=85&&m1<=-0.005; T.fast1h90[i]=f1>=90&&m1<=-0.007; T["btc30_07+br1h80"][i]=btc.cf[i]/btc.cf[i-2]-1<=-0.007&&f1>=80;
    T.br70[i]=neg&&br.d>=70; T.br90[i]=neg&&br.d>=90;
    const b15=btc.cf[i]/btc.cf[i-1]-1, b4=btc.cf[i]/btc.cf[i-16]-1;
    T.btc15_05[i]=b15<=-0.005; T["br90+btc4h_1"][i]=neg&&br.d>=90&&b4<=-0.01;
  }
  for(const k of BASE) for(const sh of [3,11]){ const a=new Uint8Array(n); for(let i=0;i<n;i++)a[(i+sh*96+17)%n]=T[k][i]; T["PLACEBO"+sh+"d "+k]=a; }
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
        if(act==="sellYoung12"&&i-e<48)return got+size*px;
        if(act==="sellOld12"&&i-e>=48)return got+size*px;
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
  const base=entries.map(([m,e])=>sim(m,e,null,null));
  const day=entries.map(([,e])=>Math.floor((FROM+e*Q)/D));
  const byDay=new Map(); base.forEach((p,k)=>byDay.set(day[k],(byDay.get(day[k])||0)+p));
  const sorted=[...byDay].sort((a,b)=>a[1]-b[1]); const worst=new Set(sorted.slice(0,Math.ceil(sorted.length*0.1)).map(x=>x[0]));
  const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
  const baseBad=mean(base.filter((_,k)=>worst.has(day[k])));
  console.log(yn,"markets",M.length,"entries",entries.length,"base per trade %",(mean(base)*100).toFixed(3),"on worst 10% days",(baseBad*100).toFixed(2));
  for(const t of TRIGGERS){ let ep=0,lastOn=-999; for(let i=0;i<n;i++) if(T[t][i]){ if(i-lastOn>16)ep++; lastOn=i; }
    for(const a of ACTIONS){ let all=0,bad=0,nb=0,good=0,ng=0; entries.forEach(([m,e],k)=>{const d=sim(m,e,T[t],a)-base[k]; all+=d; if(worst.has(day[k])){bad+=d;nb++}else{good+=d;ng++}});
      (out[t+" "+a]??={})[yn]={all:100*all/entries.length,bad:100*bad/nb,rest:100*good/ng,ep}; } }
}
const f=x=>(x>=0?"+":"")+x.toFixed(3);
console.log("rule | real y1 y2 | placebo avg y1 y2 | EXCESS over placebo y1 y2 | worst-day excess y1 y2 | episodes");
const rows=BASE.flatMap(t=>ACTIONS.map(a=>{const r=out[t+" "+a],p=out["PLACEBO3d "+t+" "+a],q=out["PLACEBO11d "+t+" "+a];const x=(y,k)=>r[y][k]-(p[y][k]+q[y][k])/2;return{k:t+" "+a,r1:r.y1.all,r2:r.y2.all,p1:(p.y1.all+q.y1.all)/2,p2:(p.y2.all+q.y2.all)/2,x1:x("y1","all"),x2:x("y2","all"),b1:x("y1","bad"),b2:x("y2","bad"),e:r.y1.ep+" "+r.y2.ep}})).sort((a,b)=>Math.min(b.x1,b.x2)-Math.min(a.x1,a.x2));
for(const r of rows) console.log(r.k.padEnd(30),f(r.r1),f(r.r2),"|",f(r.p1),f(r.p2),"|",f(r.x1),f(r.x2),"|",f(r.b1),f(r.b2),"|",r.e);
