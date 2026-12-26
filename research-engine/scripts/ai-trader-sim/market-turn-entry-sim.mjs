// Research only, nothing is traded (2026-12-26). Entry conditions on the same simulated entries. Usage: node market-turn-entry-sim.mjs
// Results: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md, section "Market turn". Candle archive: ARCHIVE env.
import fs from "node:fs";
const R=(process.env.ARCHIVE||"D:/GIT/Bots/_research-data/bitvavo-candles")+"/";
const WATCH=new Set(fs.readFileSync(new URL("./watched-markets-2026-12-26.txt",import.meta.url),"utf8").trim().split(",")); WATCH.add("BTC-EUR");
const STABLE=new Set(["EURC-EUR","USDC-EUR","USDT-EUR","EURS-EUR","DAI-EUR"]);
const Q=900e3,H=3600e3,D=86400e3;
const COST=0.007; // fee 0.25% and slippage 0.10% per side
const YEARS=[["y1",R+"q2024-11_to_2025-12-20-15m-all-eur/","2024-12-20","2025-12-14"],["y2",R+"q2025-11_to_2026-12-15-15m-all-eur/","2025-12-14","2026-12-15"]];
const ACTIONS=["sellAll","sellLosers","sellDeep1","sellNeverUp","sellWinners","sellHalf","stop1BelowNow","stopTo2","lockBE"];
const TRIGGERS=["br70","br80","br90","btc15_05","btc15_10","btc4h_15","br70+btc4h_1"];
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
    M.push({s,o,h,l,c,cf,turn,v});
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
  const btcI=(j)=>{let hi=0,v1=0,v7=0;for(let k=j-671;k<=j;k++){if(k<0)return null;if(btc.h[k]>hi)hi=btc.h[k];v7+=btc.v[k];if(k>j-96)v1+=btc.v[k];}return{off:btc.cf[j]/hi-1,vol:v1/(v7/7),r4:btc.cf[j]/btc.cf[j-16]-1,r24:btc.cf[j]/btc.cf[j-96]-1}};
  const cache=new Map(); const feat=(j)=>{if(cache.has(j))return cache.get(j); const b=btcI(j); let c=0,d4=0,d24=0; for(const m of M){if(m.turn[j]<300000||!m.cf[j-96])continue;c++;if(m.cf[j]<m.cf[j-16])d4++;if(m.cf[j]<m.cf[j-96])d24++;} const r=b?{...b,d4:100*d4/c,d24:100*d24/c}:null; cache.set(j,r); return r};
  const rules={"tonight: BTC <2% under 7d high and volume <0.7x":f=>f.off>-0.02&&f.vol<0.7,"BTC volume <0.7x":f=>f.vol<0.7,"BTC volume >1.3x":f=>f.vol>1.3,"BTC <1% under 7d high":f=>f.off>-0.01,"BTC >5% under 7d high":f=>f.off<-0.05,"BTC 4h down >0.5%":f=>f.r4<-0.005,"BTC 24h down >1%":f=>f.r24<-0.01,"4h breadth >=50% down":f=>f.d4>=50,"24h breadth >=60% down":f=>f.d24>=60,"night 22-07 CET":(f,h)=>h>=21||h<6};
  const rows=[];for(const [m,e] of entries){const f=feat(e-1); if(!f)continue; const p=sim(m,e,null,null); rows.push([f,p,Math.floor((FROM+e*Q)/H)%24])}
  const mean=a=>a.length?100*a.reduce((s,x)=>s+x[1],0)/a.length:0;
  console.log(yn,"n",rows.length,"all",mean(rows).toFixed(3));
  for(const [k,fn] of Object.entries(rules)){const a=rows.filter(r=>fn(r[0],r[2]));const b=rows.filter(r=>!fn(r[0],r[2]));console.log("  ",k.padEnd(48),"share",(100*a.length/rows.length).toFixed(0)+"%","inside",mean(a).toFixed(2),"outside",mean(b).toFixed(2))}
}
