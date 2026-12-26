import fs from "node:fs";
import {run,S,last,universe,DAY} from "./trend.mjs";
const from=Math.floor(Date.UTC(2020,0,1)/DAY),yrs=[2020,2021,2022,2023,2024,2025,2026];
const f=(x)=>x.toFixed(0);
const line=(n,r)=>console.log([n.padEnd(28),r.cagr.toFixed(1),f(r.dd),r.sharpe.toFixed(2),...yrs.map(y=>r.years[y]?f((r.years[y]-1)*100):"-")].join("\t"));
console.log("--- SMA neighbours BTC+ETH (full money)");
for(const n of [20,30,40,45,50,55,60,75,150])line("SMA"+n,run({from,kind:"sma",n,fixed:["BTC-EUR","ETH-EUR"],volT:0}));
line("SMA50 cost 0.6%",run({from,kind:"sma",n:50,fixed:["BTC-EUR","ETH-EUR"],volT:0,cost:0.006}));
for(const n of [30,50,100]){line("SMA"+n+" BTC only",run({from,kind:"sma",n,fixed:["BTC-EUR"],volT:0}));line("SMA"+n+" ETH only",run({from,kind:"sma",n,fixed:["ETH-EUR"],volT:0}));}
console.log("--- weekly momentum: other weekday / cost, top5 of 20");
function xm({N=20,k=5,L=14,wd=0,cost=0.0035,filt=100,sinceDay=from}){let w={};const out=[];const B=S["BTC-EUR"];for(let d=sinceDay;d<last-1;d++){let c=0;if(new Date(d*DAY).getUTCDay()===wd){const tgt={};const bi=B.idx.get(d);let s=0;for(let j=bi-filt+1;j<=bi;j++)s+=B.c[j];if(B.c[bi]>s/filt){const cand=[];for(const sy of universe(d,N)){const x=S[sy],i=x.idx.get(d);if(i===undefined||i<Math.max(L,90))continue;const r=x.c[i]/x.c[i-L]-1;if(r<=0)continue;const lr=[];for(let j=i-89;j<=i;j++)lr.push(Math.log(x.c[j]/x.c[j-1]));const m=lr.reduce((a,b)=>a+b,0)/90,vl=Math.sqrt(lr.reduce((a,b)=>a+(b-m)**2,0)/89*365);cand.push([sy,r,Math.min(1,0.5/vl)/k]);}cand.sort((a,b)=>b[1]-a[1]);for(const [sy,,z] of cand.slice(0,k))tgt[sy]=z;}
for(const sy of new Set([...Object.keys(w),...Object.keys(tgt)]))c+=Math.abs((tgt[sy]||0)-(w[sy]||0));w=tgt;}
let r=0;const nw={};for(const sy in w){const x=S[sy],i=x.idx.get(d+1),j=x.idx.get(d+2);let q=0;if(i!==undefined)q=(j!==undefined?x.o[j]:x.c[i])/x.o[i]-1;r+=w[sy]*q;nw[sy]=w[sy]*(1+q);}for(const sy in nw)nw[sy]/=1+r;w=nw;out.push([d+1,r-c*cost]);}
let v=1,p=1,dd=0,a=0,b=0;const years={};for(const [d,r] of out){v*=1+r;p=Math.max(p,v);dd=Math.max(dd,1-v/p);a+=r;b+=r*r;const Y=new Date(d*DAY).getUTCFullYear();years[Y]=(years[Y]??1)*(1+r);}const n=out.length,m=a/n;return {cagr:(v**(365/n)-1)*100,dd:dd*100,sharpe:m/Math.sqrt(b/n-m*m)*Math.sqrt(365),years,out};}
for(let wd=0;wd<7;wd++)line("mom 14d rebalance day "+wd,xm({wd}));
for(const L of [7,10,14,21])line("mom "+L+"d cost0.6",xm({L,cost:0.006}));
for(const filt of [50,200])line("mom 14d BTCfilter"+filt,xm({filt}));
// monthly series of the sleeves for the combination test
const monthly=(days,rets)=>{const o={};days.forEach((d,i)=>{const k=new Date(d*DAY).toISOString().slice(0,7);o[k]=(o[k]??1)*(1+rets[i]);});return o;};
const t=run({from,kind:"donch",uni:10,volT:0.5});const t2=run({from,kind:"donch",fixed:["BTC-EUR","ETH-EUR"],volT:0.5});
const mm=xm({});
fs.writeFileSync("monthly.json",JSON.stringify({don:monthly(t.days,t.rets),donBE:monthly(t2.days,t2.rets),mom:monthly(mm.out.map(a=>a[0]),mm.out.map(a=>a[1]))}));
// the two years of the strategy replays and the last 90 days
const cut=(days,rets,a,b)=>{let v=1,p=1,dd=0;days.forEach((d,i)=>{if(d<a||d>b)return;v*=1+rets[i];p=Math.max(p,v);dd=Math.max(dd,1-v/p);});return `${((v-1)*100).toFixed(1)}% dd ${(dd*100).toFixed(0)}`;};
const D=s=>Math.floor(Date.parse(s)/DAY);
for(const [n,x] of [["donch10",[t.days,t.rets]],["donchBE",[t2.days,t2.rets]],["mom",[mm.out.map(a=>a[0]),mm.out.map(a=>a[1])]]])console.log(n,"Y1",cut(...x,D("2024-12-20"),D("2025-12-14")),"| Y2",cut(...x,D("2025-12-14"),D("2026-12-15")),"| last90d",cut(...x,last-90,last),"| last30d",cut(...x,last-30,last));
