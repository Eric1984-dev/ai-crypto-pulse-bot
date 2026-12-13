import fs from "node:fs";
// Usage: node fetch-data.mjs <dataDir>   Downloads public Bitvavo hourly candles (no credentials).
const out=(process.argv[2]||"").replace(/\\/g,"/").replace(/\/?$/,"/");
if(out==="/"){console.error("Usage: node fetch-data.mjs <dataDir>");process.exit(1);}
fs.mkdirSync(out,{recursive:true});
{const r=await fetch("https://api.bitvavo.com/v2/ticker/book");fs.writeFileSync(out+"_book.json",JSON.stringify(await r.json()));}
const syms=["BTC-EUR","ETH-EUR","SOL-EUR","XRP-EUR","ADA-EUR","LINK-EUR","DOGE-EUR","LTC-EUR","AVAX-EUR","DOT-EUR","BCH-EUR","XLM-EUR"];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
for(const s of syms){
  let end=Date.now(); const stop=end-5*365*86400e3; const rows=new Map();
  while(end>stop){
    const r=await fetch(`https://api.bitvavo.com/v2/${s}/candles?interval=1h&limit=1440&end=${end}`);
    if(r.status===429){await sleep(5000);continue;} if(!r.ok)break;
    const j=await r.json(); if(!Array.isArray(j)||!j.length)break;
    for(const c of j) rows.set(c[0],c.slice(0,6).map(Number));
    end=Math.min(...j.map(c=>c[0]))-1; await sleep(80);
  }
  const arr=[...rows.values()].sort((a,b)=>a[0]-b[0]);
  fs.writeFileSync(out+`${s}_1h.json`,JSON.stringify(arr));
  console.log(s,arr.length,new Date(arr[0][0]).toISOString().slice(0,10));
}
