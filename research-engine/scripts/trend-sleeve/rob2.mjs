import fs from "node:fs";
import {run,DAY} from "./trend.mjs";
const from=Math.floor(Date.UTC(2020,0,1)/DAY),BE=["BTC-EUR","ETH-EUR"];
const q=(a,p)=>a[Math.floor(p*(a.length-1))];
for(const n of [40,50,60]){const real=run({from,kind:"sma",n,fixed:BE,volT:0});const sh=[];for(let lag=60;lag<=420;lag+=4)sh.push(run({from,kind:"sma",n,fixed:BE,volT:0,lag}));
 const c=sh.map(r=>r.cagr).sort((a,b)=>a-b),d=sh.map(r=>r.dd).sort((a,b)=>a-b);console.log("SMA"+n,"real cagr",real.cagr.toFixed(1),"dd",real.dd.toFixed(0),"| lagged (random timing) n",sh.length,"median",q(c,.5).toFixed(1),"95%",q(c,.95).toFixed(1),"max",q(c,1).toFixed(1),"| dd median",q(d,.5).toFixed(0));}
console.log("--- same rule on other single coins (cagr / maxDD): SMA50 vs hold");
for(const s of ["XRP","ADA","SOL","LTC","LINK","DOGE","BCH","DOT","AVAX","XLM","HBAR","BNB"]){const f=[s+"-EUR"];try{const a=run({from,kind:"sma",n:50,fixed:f,volT:0}),h=run({from,kind:"hold",fixed:f,volT:0});console.log(s.padEnd(5),"SMA",a.cagr.toFixed(0),"/",a.dd.toFixed(0)," hold",h.cagr.toFixed(0),"/",h.dd.toFixed(0));}catch(e){console.log(s,"-")}}
// other decision hour of the day, hourly data 2021-11..
const H="D:/GIT/Bots/_research-data/bitvavo-candles/s628-long-12majors-1h-2021-11_to_2026-12/";
console.log("--- SMA50 decided at another hour (2022-2026, BTC+ETH half each)");
for(const hour of [0,4,8,12,16,20]){const series=["BTC-EUR","ETH-EUR"].map(s=>{const c=JSON.parse(fs.readFileSync(H+s+"_1h.json"));const m=new Map();for(const x of c){m.set(Math.floor((x[0]-hour*3600000)/DAY),x[4]);}return m;});
 const days=[...series[0].keys()].filter(d=>series[1].has(d)).sort((a,b)=>a-b);let v=1,p=1,dd=0,prev=[0,0];const y={};
 for(let i=50;i<days.length-1;i++){let r=0;series.forEach((m,k)=>{let s=0;for(let j=i-49;j<=i;j++)s+=m.get(days[j]);const on=m.get(days[i])>s/50?1:0;r+=0.5*(on?m.get(days[i+1])/m.get(days[i])-1:0)-0.5*0.0035*Math.abs(on-prev[k]);prev[k]=on;});v*=1+r;p=Math.max(p,v);dd=Math.max(dd,1-v/p);const Y=new Date(days[i]*DAY).getUTCFullYear();y[Y]=(y[Y]??1)*(1+r);}
 console.log("hour",hour,"cagr",((v**(365/(days.length-51))-1)*100).toFixed(1),"dd",(dd*100).toFixed(0),Object.entries(y).map(([k,x])=>k+":"+((x-1)*100).toFixed(0)).join(" "));}
