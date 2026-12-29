// Research only, nothing is traded (2026-12-29). Claude picks 3 of anonymised coins at 100 historical moments.
// 1) node blind-picks-build.mjs (writes moments.json and prompts.json in the current directory)
// 2) on the Pi, in a temp directory with prompts.json: node --env-file=<raspberry-pi/.env> blind-picks-run.mjs <model>
// 3) node blind-picks-eval.mjs (next to moments.json and answers.jsonl)
// PRE-REGISTERED (before any model answer):
// moments: broad weak market (>=70% of liquid coins down over 24h) while recovering (<=30% down over 4h, 6h median > 0),
// first such hour, at least 36h apart, 50 per year, evenly spread. Model picks 3 with target and stop.
// PRIMARY: exit at its target/stop (stop first), else close after 8h, 0.7% costs. PASS = mean net > 0 AND above the
// average of all liquid coins with the same exit at the same moment, in BOTH years.
// SECONDARY (information only): 8h hold, 36h +5/-3.
import fs from "node:fs";
const R=(process.env.ARCHIVE||"D:/GIT/Bots/_research-data/bitvavo-candles")+"/";
const WATCH=new Set(fs.readFileSync(new URL("../ai-trader-sim/watched-markets-2026-12-26.txt",import.meta.url),"utf8").trim().split(","));
const STABLE=new Set(["EURC-EUR","USDC-EUR","USDT-EUR","EURS-EUR","DAI-EUR"]);
const Q=900e3,H=3600e3,D=24*H;
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length, med=a=>[...a].sort((x,y)=>x-y)[a.length>>1];
const ema=(a,n)=>{let k=2/(n+1),e=a[0];for(const v of a)e=v*k+e*(1-k);return e};
const rsi=(c,n=14)=>{let g=0,l=0;for(let i=1;i<=n;i++){const d=c[i]-c[i-1];d>0?g+=d:l-=d}g/=n;l/=n;for(let i=n+1;i<c.length;i++){const d=c[i]-c[i-1];g=(g*(n-1)+Math.max(d,0))/n;l=(l*(n-1)+Math.max(-d,0))/n}return 100-100/(1+g/(l||1e-12))};
let seed=20261229;const rnd=()=>((seed=(seed*48271)%2147483647)/2147483647);
const f=(x,d=2)=>+x.toFixed(d), pc=(a,b)=>f((a/b-1)*100);
const out=[];
for(const [year,dir,from,to] of [[1,"q2024-11_to_2025-12-20-15m-all-eur/","2024-12-20","2025-12-14"],[2,"q2025-11_to_2026-12-15-15m-all-eur/","2025-12-14","2026-12-15"]]){
 const FROM=Date.parse(from+"T00:00:00Z"),TO=Date.parse(to+"T00:00:00Z"),START=FROM-42*D,n=Math.floor((TO-START)/H),M=[];
 for(const file of fs.readdirSync(R+dir)){if(!file.endsWith("_15m.json"))continue;const s=file.slice(0,-9);if(!WATCH.has(s)||STABLE.has(s))continue;
  const c=new Float64Array(n),h=new Float64Array(n),l=new Float64Array(n),v=new Float64Array(n),eur=new Float64Array(n),bars=new Map();
  for(const r of JSON.parse(fs.readFileSync(R+dir+file))){const t=+r[0];if(t<START||t>=TO)continue;const i=Math.floor((t-START)/H);c[i]=+r[4];h[i]=Math.max(h[i],+r[2]);l[i]=l[i]?Math.min(l[i],+r[3]):+r[3];v[i]+=+r[5];eur[i]+=+r[4]*+r[5];bars.set(t,[+r[1],+r[2],+r[3],+r[4]]);}
  let last=0,sum=0;const turn=new Float64Array(n),first=c.findIndex(x=>x>0);
  for(let i=0;i<n;i++){if(c[i])last=c[i];else{c[i]=last;h[i]=last;l[i]=last}sum+=eur[i];if(i>=24)sum-=eur[i-24];turn[i]=sum}
  M.push({s,c,h,l,v,turn,bars,first});
 }
 const cand=[];let prev=-1e9;
 for(let i=Math.floor((FROM-START)/H);i<n-37;i++){
  const L=M.filter(m=>m.turn[i]>=150000&&m.first>=0&&i-m.first>=31*24);if(L.length<10)continue;
  const down24=100*mean(L.map(m=>+(m.c[i]<m.c[i-24])));if(down24<70)continue;
  const down4=100*mean(L.map(m=>+(m.c[i]<m.c[i-4])));if(down4>30||med(L.map(m=>m.c[i]/m.c[i-6]-1))<=0||i-prev<36)continue;
  const t=START+(i+1)*H;const E=L.filter(m=>m.bars.get(t));if(E.length<10)continue;cand.push({i,t,L:E,down24,down4});prev=i;
 }
 const take=Math.min(50,cand.length),sel=Array.from({length:take},(_,k)=>cand[Math.floor(k*cand.length/take)]);
 console.error("year",year,"candidates",cand.length,"taken",take);
 for(const {i,t,L,down24,down4} of sel){
  const shuffled=L.map(m=>[rnd(),m]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
  const coins=shuffled.map((m,k)=>{
   const hc=Array.from(m.c.slice(i-199,i+1)),p=hc.at(-1);
   const dc=[];for(let j=i;j>=0&&dc.length<40;j-=24)if(m.c[j])dc.unshift(m.c[j]);
   const q=[];for(let tt=t-100*Q;tt<t;tt+=Q){const b=m.bars.get(tt);q.push(b?b[3]:(q.at(-1)??p))}
   let atr=0,hi24=0,hi7=0,lo7=1e18,va=0,vb=0;
   for(let j=i-23;j<=i;j++){atr+=(m.h[j]-m.l[j])/m.c[j]/24;hi24=Math.max(hi24,m.h[j])}
   for(let j=i-167;j<=i;j++){hi7=Math.max(hi7,m.h[j]);lo7=Math.min(lo7,m.l[j])}
   for(let j=i-5;j<=i;j++)va+=m.v[j]/6;for(let j=i-149;j<i-5;j++)vb+=m.v[j]/144;
   return {id:m.s==="BTC-EUR"?"BTC":"C"+String(k+1).padStart(2,"0"),sym:m.s,t,
    row:[m.s==="BTC-EUR"?"BTC":"C"+String(k+1).padStart(2,"0"),Math.round(m.turn[i]/1000),pc(p,m.c[i-4]),pc(p,m.c[i-24]),pc(p,m.c[i-168]),pc(p,m.c[i-720]),Math.round(rsi(hc)),Math.round(rsi(q)),pc(p,ema(hc,20)),pc(p,ema(hc,50)),pc(ema(hc,20),ema(hc,50)),pc(p,ema(dc,20)),f(vb?va/vb:1),f(atr*100),pc(p,hi24),Math.round((p-lo7)/((hi7-lo7)||1)*100)],
    bars:Array.from({length:144},(_,j)=>m.bars.get(t+j*Q)??null)};
  });
  out.push({id:year*1000+out.length,year,down24:Math.round(down24),down4:Math.round(down4),coins});
 }
}
fs.writeFileSync("moments.json",JSON.stringify(out));
const cols="coin,turnover24h_kEUR,ret4h%,ret24h%,ret7d%,ret30d%,rsi1h,rsi15m,vsEMA20_1h%,vsEMA50_1h%,EMA20vsEMA50_1h%,vsEMA20_1d%,volumeRatio_6h_vs_6d,avgHourRange%,fromHigh24h%,positionIn7dRange0to100";
fs.writeFileSync("prompts.json",JSON.stringify(out.map(m=>({id:m.id,user:`You are independent of any trading bot. These are crypto coins on a EUR spot exchange at one moment in time (names hidden). Market: ${m.down24}% of liquid coins are down over 24h, ${m.down4}% down over 4h.
Which 3 coins would you buy now? Purely theoretical; the result is judged after 8 hours. A round trip costs 0.7%. For each give a profit target and a stop, in percent from the entry price.
${cols}
${m.coins.map(c=>c.row.join(",")).join("\n")}
Answer with JSON only: {"picks":[{"coin":"C01","targetPercent":3,"stopPercent":2.5}, ... exactly 3]}`}))));
console.error("moments",out.length,"coins/moment",f(mean(out.map(m=>m.coins.length)),1));
