// Research only (2026-12-26). Writes blk/<condition>_s<shiftDays>-<year>.json (hours in which entries are blocked; create blk/ first)
// for the Trend Pullback replay: BLOCK=<file> node ../trend-pullback/replay-exits.mjs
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
const ETH=JSON.parse(fs.readFileSync(BIN+"ETHUSDT_spot5m.json"));
const lower=(a,t)=>{let lo=0,hi=a.length;while(lo<hi){const x=(lo+hi)>>1;if(a[x][0]<=t)lo=x+1;else hi=x}return lo-1};
const cvd=(t,bars)=>{const j=lower(ETH,t-300000);if(j<bars||t-ETH[j][0]>1800000)return null;let net=0,v=0;for(let q=j;q>j-bars;q--){net+=2*ETH[q][3]-ETH[q][2];v+=ETH[q][2]}return v>0?net/v:null};
const TH={};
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
  // feature values at every hour boundary T (information up to T only)
  const feat=(T)=>{const j=(T-FROM)/Q-1; let alts=null;
    if(j>=96){const a=M.filter(m=>m!==btc&&m.turn[j]>=300000&&m.cf[j-16]&&m.cf[j]).map(m=>m.cf[j]/m.cf[j-16]-1).sort((x,y)=>x-y); if(a.length>=15){const b=btc.cf[j]/btc.cf[j-16]-1; if(Math.abs(b)<0.01) alts=a[a.length>>1]-b;}}
    return {eth1:cvd(T,12),eth4:cvd(T,48),alts}};
  const hours=[]; for(let T=FROM+86400e3;T<TO;T+=3600e3)hours.push(T);
  if(yn==="y1"){ const q=(k,p)=>{const v=hours.map(T=>feat(T)).map(f=>f[k]).filter(x=>x!==null).sort((a,b)=>a-b);return v[Math.floor(p*(v.length-1))]};
    TH.eth1_3=q("eth1",0.03); TH.eth4_10=q("eth4",0.1); TH.eth4_3=q("eth4",0.03);
    // "alts run, BTC flat" = median altcoin minus BTC while BTC is within 1%: bottom 10% = altcoins falling
    TH.alts_10=q("alts",0.1); console.log("thresholds",JSON.stringify(TH)); }
  const C={eth1_3:f=>f.eth1!==null&&f.eth1<=TH.eth1_3, eth4_10:f=>f.eth4!==null&&f.eth4<=TH.eth4_10, eth4_3:f=>f.eth4!==null&&f.eth4<=TH.eth4_3, alts_10:f=>f.alts!==null&&f.alts<=TH.alts_10};
  C.both=f=>C.eth4_10(f)||C.alts_10(f);
  for(const [name,on] of Object.entries(C)) for(const shift of [0,3,11,25]){ const list=hours.filter(T=>on(feat(T-shift*86400e3))); fs.writeFileSync("blk/"+name+"_s"+shift+"-"+yn+".json",JSON.stringify(list)); if(!shift)console.log(yn,name,"blocked hours",(100*list.length/hours.length).toFixed(1)+"%"); }
}
