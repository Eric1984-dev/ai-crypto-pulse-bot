// Research only, nothing is traded (2026-12-26). Downloads public Binance futures open interest, long/short ratios and funding (no key). Usage: node download.mjs
// Results: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md, "Derivatives data as a turn signal".
import fs from "node:fs"; import zlib from "node:zlib";
const OUT="D:/GIT/Bots/_research-data/binance-derivatives/";
const unzip=(b)=>{ // single-file zip: use the central directory for the size
  if(b.readUInt32LE(0)!==0x04034b50) throw new Error("no zip");
  let e=b.length-22; while(e>0&&b.readUInt32LE(e)!==0x06054b50) e--; const cd=b.readUInt32LE(e+16);
  const method=b.readUInt16LE(cd+10), size=b.readUInt32LE(cd+20), off=b.readUInt32LE(cd+42);
  const start=off+30+b.readUInt16LE(off+26)+b.readUInt16LE(off+28); const d=b.subarray(start,start+size);
  return (method===8?zlib.inflateRawSync(d,{maxOutputLength:5e6}):d).toString("utf8"); };
const get=async(u)=>{const r=await fetch(u,{signal:AbortSignal.timeout(30000)}); if(r.status===404) return null; if(!r.ok) throw new Error(r.status+" "+u); return Buffer.from(await r.arrayBuffer());};
const days=[]; for(let t=Date.parse("2024-12-10");t<=Date.parse("2026-12-25");t+=86400e3) days.push(new Date(t).toISOString().slice(0,10));
const months=[...new Set(days.map(d=>d.slice(0,7)))];
for(const s of ["BTCUSDT","ETHUSDT"]){
  const rows=new Map(); let next=0, miss=0;
  await Promise.all(Array.from({length:6},async()=>{ while(next<days.length){ const d=days[next++]; let b; for(let k=0;;k++){ try{ b=await get(`https://data.binance.vision/data/futures/um/daily/metrics/${s}/${s}-metrics-${d}.zip`); break;}catch(e){ if(k>2) throw e; await new Promise(r=>setTimeout(r,2000)); } } if(!b){miss++;continue;}
    const lines=unzip(b).trim().split(/\r?\n/); const h=lines[0].split(",");
    for(const l of lines.slice(1)){const c=l.split(","); const o=Object.fromEntries(h.map((k,i)=>[k,c[i]])); const t=Date.parse(o.create_time.replace(" ","T")+"Z"); rows.set(t,[t,+o.sum_open_interest,+o.count_toptrader_long_short_ratio,+o.sum_toptrader_long_short_ratio,+o.count_long_short_ratio,+o.sum_taker_long_short_vol_ratio]);} } }));
  // the last day(s) from the public API
  const api=async(p)=>JSON.parse((await get(`https://fapi.binance.com/futures/data/${p}?symbol=${s}&period=5m&limit=500`)).toString());
  const [oi,top,topPos,glob,taker]=await Promise.all(["openInterestHist","topLongShortAccountRatio","topLongShortPositionRatio","globalLongShortAccountRatio","takerlongshortRatio"].map(api));
  const by=(a)=>new Map(a.map(x=>[+x.timestamp,x])); const T=by(top),P=by(topPos),G=by(glob),K=by(taker);
  for(const x of oi){const t=+x.timestamp; if(!rows.has(t)) rows.set(t,[t,+x.sumOpenInterest,+(T.get(t)?.longShortRatio??NaN),+(P.get(t)?.longShortRatio??NaN),+(G.get(t)?.longShortRatio??NaN),+(K.get(t)?.buySellRatio??NaN)]);}
  fs.writeFileSync(OUT+s+"_metrics_5m.json",JSON.stringify([...rows.values()].sort((a,b)=>a[0]-b[0])));
  const fund=new Map();
  for(const m of months){const b=await get(`https://data.binance.vision/data/futures/um/monthly/fundingRate/${s}/${s}-fundingRate-${m}.zip`); if(!b) continue; for(const l of unzip(b).trim().split(/\r?\n/).slice(1)){const c=l.split(","); fund.set(Math.round(+c[0]/1000)*1000,+c[2]);}}
  for(const x of JSON.parse((await get(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${s}&limit=200`)).toString())) fund.set(Math.round(x.fundingTime/1000)*1000,+x.fundingRate);
  fs.writeFileSync(OUT+s+"_funding.json",JSON.stringify([...fund].sort((a,b)=>a[0]-b[0])));
  const r=[...rows.keys()].sort((a,b)=>a-b);
  console.log(s,"metrics rows",r.length,"missing days",miss,new Date(r[0]).toISOString(),"->",new Date(r.at(-1)).toISOString(),"funding",fund.size,new Date(Math.max(...fund.keys())).toISOString());
}
fs.writeFileSync(OUT+"README.md","# Binance USD-M futures public data (no credentials), downloaded 2026-12-26\n_metrics_5m.json: [timeMs, openInterest, topAccountsLongShort, topPositionsLongShort, allAccountsLongShort, takerBuySellVolRatio]\n_funding.json: [timeMs, fundingRate]\nSource: data.binance.vision daily metrics and monthly fundingRate, last day from fapi.binance.com.\n");
