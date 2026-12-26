import fs from "node:fs";
import {run,S,last,DAY} from "./trend.mjs";
const from=Math.floor(Date.UTC(2020,0,1)/DAY),D=s=>Math.floor(Date.parse(s)/DAY),BE=["BTC-EUR","ETH-EUR"];
const sl=run({from,kind:"sma",n:50,fixed:BE,volT:0});
for(const s of BE){const x=S[s],i=x.idx.get(last);const m=x.c.slice(i-49,i+1).reduce((a,b)=>a+b,0)/50;console.log(s,"close",x.c[i],"sma50",m.toFixed(0),((x.c[i]/m-1)*100).toFixed(1)+"%");}
for(const [y,a,b] of [["y1","2024-12-20","2025-12-14"],["y2","2025-12-14","2026-12-15"]]){
 const bot={};for(const f of ["tp","dd"])for(const t of JSON.parse(fs.readFileSync(`${f}-${y}.json`))){const d=new Date(t.exitT).toISOString().slice(0,7);bot[d]=(bot[d]||0)+t.pnl;}
 // sleeve: EUR 500, not compounded; daily P&L
 const day=[];sl.days.forEach((d,i)=>{if(d>=D(a)&&d<=D(b))day.push([d,500*sl.rets[i]]);});
 const slm={};for(const [d,p] of day){const k=new Date(d*DAY).toISOString().slice(0,7);slm[k]=(slm[k]||0)+p;}
 const keys=Object.keys(slm).sort(),X=keys.map(k=>bot[k]||0),Y=keys.map(k=>slm[k]);const mx=X.reduce((p,q)=>p+q,0)/X.length,my=Y.reduce((p,q)=>p+q,0)/Y.length;
 let n=0,dx=0,dy=0;keys.forEach((_,i)=>{n+=(X[i]-mx)*(Y[i]-my);dx+=(X[i]-mx)**2;dy+=(Y[i]-my)**2;});
 const dd=a=>{let v=0,p=0,m=0;for(const x of a){v+=x;p=Math.max(p,v);m=Math.max(m,p-v);}return m.toFixed(0);};
 const sum=a=>a.reduce((p,q)=>p+q,0).toFixed(0);
 console.log(y,"bot",sum(X),"sleeve500",sum(Y),"total",sum(keys.map((_,i)=>X[i]+Y[i])),"| monthly dd bot",dd(X),"sleeve",dd(Y),"both",dd(keys.map((_,i)=>X[i]+Y[i])),"| corr",(n/Math.sqrt(dx*dy)).toFixed(2),"| daily dd sleeve",dd(day.map(a=>a[1])),"| losing months bot",X.filter(v=>v<0).length,"both",keys.filter((_,i)=>X[i]+Y[i]<0).length,"/",keys.length);
}
const y22=sl.days.reduce((a,d,i)=>{if(new Date(d*DAY).getUTCFullYear()===2022){a.v*=1+sl.rets[i];a.p=Math.max(a.p,a.v);a.d=Math.max(a.d,1-a.v/a.p);}return a;},{v:1,p:1,d:0});console.log("2022 sleeve",((y22.v-1)*100).toFixed(0),"dd",(y22.d*100).toFixed(0));
