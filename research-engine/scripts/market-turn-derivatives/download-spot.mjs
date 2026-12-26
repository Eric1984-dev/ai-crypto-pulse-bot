// Research only, nothing is traded (2026-12-26). Downloads public Binance spot 5m candles with taker buy volume.
// Results: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md, "Order flow (CVD)". Note: the variant labelled
// "price and CVD both down ... bottom" is in fact price falling while aggressive BUYERS dominate.
import fs from "node:fs"; import zlib from "node:zlib";
const OUT="D:/GIT/Bots/_research-data/binance-derivatives/";
const unzip=(b)=>{let e=b.length-22; while(e>0&&b.readUInt32LE(e)!==0x06054b50) e--; const cd=b.readUInt32LE(e+16); const method=b.readUInt16LE(cd+10), size=b.readUInt32LE(cd+20), off=b.readUInt32LE(cd+42); const s=off+30+b.readUInt16LE(off+26)+b.readUInt16LE(off+28); const d=b.subarray(s,s+size); return (method===8?zlib.inflateRawSync(d,{maxOutputLength:5e7}):d).toString("utf8");};
const get=async(u)=>{const r=await fetch(u,{signal:AbortSignal.timeout(60000)}); if(r.status===404) return null; if(!r.ok) throw new Error(r.status+" "+u); return Buffer.from(await r.arrayBuffer());};
for(const s of ["BTCUSDT","ETHUSDT"]){ const rows=new Map();
  const add=(c)=>{let t=+c[0]; if(!(t>0))return; if(t>1e14)t=Math.round(t/1000); rows.set(t,[t,+c[4],+c[5],+c[9]]);}; // open time, close, volume, taker buy volume
  const months=[]; for(let y=2024,m=12;!(y===2026&&m===12);m++){if(m>12){m=1;y++; if(y===2026&&m===12)break;} months.push(y+"-"+String(m).padStart(2,"0"));}
  const urls=months.map(m=>`https://data.binance.vision/data/spot/monthly/klines/${s}/5m/${s}-5m-${m}.zip`);
  for(let d=1;d<=25;d++){const x="2026-12-"+String(d).padStart(2,"0"); urls.push(`https://data.binance.vision/data/spot/daily/klines/${s}/5m/${s}-5m-${x}.zip`);}
  for(const u of urls){const b=await get(u); if(b) for(const l of unzip(b).trim().split(/\r?\n/)) add(l.split(","));}
  for(const k of JSON.parse((await get(`https://api.binance.com/api/v3/klines?symbol=${s}&interval=5m&limit=600`)).toString())) add(k);
  const r=[...rows.values()].sort((a,b)=>a[0]-b[0]); fs.writeFileSync(OUT+s+"_spot5m.json",JSON.stringify(r));
  console.log(s,r.length,new Date(r[0][0]).toISOString(),new Date(r.at(-1)[0]).toISOString());
}
