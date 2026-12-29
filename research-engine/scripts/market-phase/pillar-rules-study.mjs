// Research only, nothing is traded (2026-12-29). Fixed coin rules (stronger than the market, above 1h EMA50 and
// 1d EMA20, RSI, volume) on two years of 15m data, against all coins in the same hour. Usage: node pillar-rules-study.mjs
import fs from "node:fs";
const R=(process.env.ARCHIVE||"D:/GIT/Bots/_research-data/bitvavo-candles")+"/";
const WATCH=new Set(fs.readFileSync(new URL("../ai-trader-sim/watched-markets-2026-12-26.txt",import.meta.url),"utf8").trim().split(","));
const STABLE=new Set(["EURC-EUR","USDC-EUR","USDT-EUR","EURS-EUR","DAI-EUR"]);
const Q=900e3,H=3600e3,COST=0.007;
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:NaN;
const pc=x=>Number.isFinite(x)?((x>=0?"+":"")+(100*x).toFixed(2)+"%").padStart(7):"    -  ";
const EXITS={"8h +3/-2.5":{tp:.03,sl:.025,h:8},"8h hold":{tp:9,sl:9,h:8},"36h +5/-3":{tp:.05,sl:.03,h:36},"72h +8/-5":{tp:.08,sl:.05,h:72}};
function exit(b,t0,e,x){let last=e;for(let t=t0;t<t0+x.h*H;t+=Q){const k=b.get(t);if(!k)continue;last=k[3];if(k[2]<=e*(1-x.sl))return Math.min(k[0],e*(1-x.sl))/e-1-COST;if(k[1]>=e*(1+x.tp))return x.tp-COST;}return last/e-1-COST;}
for(const [yn,dir,from,to] of [["jaar 1","q2024-11_to_2025-12-20-15m-all-eur/","2024-12-20","2025-12-14"],["jaar 2","q2025-11_to_2026-12-15-15m-all-eur/","2025-12-14","2026-12-15"]]){
 const FROM=Date.parse(from+"T00:00:00Z"),TO=Date.parse(to+"T00:00:00Z"),START=FROM-45*24*H,n=Math.floor((TO-START)/H),M=[];
 for(const f of fs.readdirSync(R+dir)){ if(!f.endsWith("_15m.json"))continue; const s=f.slice(0,-9); if(!WATCH.has(s)||STABLE.has(s))continue;
  const c=new Float64Array(n),eur=new Float64Array(n),v=new Float64Array(n),bars=new Map();
  for(const r of JSON.parse(fs.readFileSync(R+dir+f))){const t=+r[0];if(t<START||t>=TO)continue;const i=Math.floor((t-START)/H);c[i]=+r[4];eur[i]+=+r[4]*+r[5];v[i]+=+r[5];bars.set(t,[+r[1],+r[2],+r[3],+r[4]]);}
  const e50=new Float64Array(n),ed=new Float64Array(n),rsi=new Float64Array(n),turn=new Float64Array(n),vr=new Float64Array(n),have=new Int32Array(n);
  let last=0,e=0,d=0,g=0,l=0,cnt=0,sum=0;
  for(let i=0;i<n;i++){ if(c[i])last=c[i];else c[i]=last; sum+=eur[i];if(i>=24)sum-=eur[i-24];turn[i]=sum; if(!c[i])continue; have[i]=++cnt;
   e=e?c[i]*2/51+e*49/51:c[i]; e50[i]=e;
   const day=(START+(i+1)*H)%(24*H)===0; if(!d)d=c[i]; ed[i]=c[i]*2/21+d*19/21; if(day)d=ed[i];
   if(i&&c[i-1]){const x=c[i]-c[i-1];g=(g*13+Math.max(x,0))/14;l=(l*13+Math.max(-x,0))/14;} rsi[i]=100-100/(1+g/(l||1e-12));
   if(i>=150){let a=0,b=0;for(let k=i-5;k<=i;k++)a+=v[k];for(let k=i-149;k<i-5;k++)b+=v[k];vr[i]=b?(a/6)/(b/144):0;} }
  M.push({s,c,e50,ed,rsi,turn,vr,bars,have});
 }
 const rows=[];
 for(let i=Math.floor((FROM-START)/H);i<n-73;i++){
  const L=M.filter(m=>m.turn[i]>=150000&&m.have[i]>500&&m.c[i-168]); if(L.length<8)continue;
  const down=100*mean(L.map(m=>+(m.c[i]<m.c[i-24]))), a24=mean(L.map(m=>m.c[i]/m.c[i-24]-1)), a7=mean(L.map(m=>m.c[i]/m.c[i-168]-1));
  const t=START+(i+1)*H;
  for(const m of L){const b=m.bars.get(t);if(!b)continue;rows.push({m,s:m.s,t,i,down,e:b[0],day:Math.floor(t/(24*H)),
    rs:m.c[i]/m.c[i-24]-1>a24&&m.c[i]/m.c[i-168]-1>a7, trend:m.c[i]>m.e50[i]&&m.c[i]>m.ed[i], rsi:m.rsi[i], vr:m.vr[i]});}
 }
 const RULES={"alle munten (vergelijking)":r=>true,"1 sterker dan markt":r=>r.rs,"2 boven EMA50 1u + EMA20 dag":r=>r.trend,"1+2+3 (RSI 50-65)":r=>r.rs&&r.trend&&r.rsi>=50&&r.rsi<=65,"1+2+3 (RSI 57-60)":r=>r.rs&&r.trend&&r.rsi>=57&&r.rsi<=60,"1+2+3 + volume >=2x":r=>r.rs&&r.trend&&r.rsi>=50&&r.rsi<=65&&r.vr>=2};
 const cache=new Map();const out=(r,k)=>{let c=cache.get(r);if(!c)cache.set(r,c={});return c[k]??=exit(r.m.bars,r.t,r.e,EXITS[k]);};
 for(const [mn,mf] of [["brede zwakke markt (>=70% lager over 24u)",r=>r.down>=70],["alle uren",r=>true]]){
  console.log(`\n=== ${yn}, ${mn}`);
  const base=rows.filter(mf);
  for(const k of Object.keys(EXITS)){
   const byHour=new Map();for(const r of base){const a=byHour.get(r.t)??[0,0];a[0]+=out(r,k);a[1]++;byHour.set(r.t,a);}
   for(const [name,f] of Object.entries(RULES)){
    const last=new Map(),days=new Map();let N=0,S=0,W=0;
    for(const r of base){if(!f(r)||r.t-(last.get(r.s)??0)<24*H)continue;last.set(r.s,r.t);const v=out(r,k),h=byHour.get(r.t);N++;S+=v;if(v>0)W++;const d=days.get(r.day)??[0,0,0];d[0]+=v;d[1]+=v-h[0]/h[1];d[2]++;days.set(r.day,d);}
    const D=[...days.values()],ex=D.map(d=>d[1]/d[2]),mx=mean(ex),se=Math.sqrt(mean(ex.map(x=>(x-mx)**2))/ex.length);
    console.log(k.padEnd(11),name.padEnd(30),`n=${String(N).padStart(6)} dagen=${String(D.length).padStart(3)} netto/trade ${pc(N?S/N:NaN)} per dag ${pc(mean(D.map(d=>d[0]/d[2])))} t.o.v. alle munten zelfde uur ${pc(mx)} (±${(200*se).toFixed(2)}) winst ${Math.round(100*W/(N||1))}%`);
   }
  }
 }
}
