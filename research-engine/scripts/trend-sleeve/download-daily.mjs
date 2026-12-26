import fs from "node:fs";
const OUT="D:/GIT/Bots/_research-data/bitvavo-candles/daily-all-eur/";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function get(u){for(let i=0;i<5;i++){const r=await fetch(u);if(r.ok)return r.json();if(r.status===429||r.status===403){console.log("limit",r.status);await sleep(90000);continue;}return null;}return null;}
const mk=(await get("https://api.bitvavo.com/v2/markets")).filter(m=>m.quote==="EUR");
console.log(mk.length,"markets");let n=0;
for(const m of mk){const f=OUT+m.market+"_1d.json";if(fs.existsSync(f)){n++;continue;}
 let all=[],end=null;for(let k=0;k<4;k++){await sleep(400);const j=await get(`https://api.bitvavo.com/v2/${m.market}/candles?interval=1d&limit=1440`+(end?`&end=${end}`:""));if(!j||!j.length)break;all.push(...j);end=j[j.length-1][0]-1;if(j.length<1440)break;}
 all=all.map(c=>c.map(Number)).sort((a,b)=>a[0]-b[0]);fs.writeFileSync(f,JSON.stringify(all));if(++n%50===0)console.log(n);}
console.log("done",n);
