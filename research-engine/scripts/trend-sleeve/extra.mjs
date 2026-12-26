// out-of-the-box candidates on the same daily data: calendar effects on BTC and vol-scaled weekly momentum
import {S,last,universe,DAY} from "./trend.mjs";
const from=Math.floor(Date.UTC(2020,0,1)/DAY),yrs=[2020,2021,2022,2023,2024,2025,2026];
function report(name,daily){let v=1,p=1,dd=0,n=0,s=0,s2=0;const y={};for(const [d,r] of daily){v*=1+r;p=Math.max(p,v);dd=Math.max(dd,1-v/p);s+=r;s2+=r*r;n++;const Y=new Date(d*DAY).getUTCFullYear();y[Y]=(y[Y]??1)*(1+r);}
 const m=s/n,sd=Math.sqrt(s2/n-m*m);console.log([name.padEnd(30),((v**(365/n)-1)*100).toFixed(1),(dd*100).toFixed(0),(m/sd*Math.sqrt(365)).toFixed(2),...yrs.map(Y=>y[Y]?((y[Y]-1)*100).toFixed(0):"-")].join("\t"));}
console.log(["variant","cagr","maxDD","sharpe",...yrs].join("\t"));
const B=S["BTC-EUR"];
function cal(name,inWin,cost=0.0035){let prev=false;const out=[];for(let d=from;d<last;d++){const i=B.idx.get(d),j=B.idx.get(d+1);if(i===undefined||j===undefined)continue;const on=inWin(d);out.push([d,(on?B.o[j]/B.o[i]-1:0)-(on!==prev?cost:0)]);prev=on;}report(name,out);}
const dom=d=>new Date(d*DAY).getUTCDate(),dow=d=>new Date(d*DAY).getUTCDay();
const trend=n=>d=>{const i=B.idx.get(d);if(i<n)return false;let s=0;for(let k=i-n;k<i;k++)s+=B.c[k];return B.c[i-1]>s/n;};
cal("BTC turn of month (-2..+3)",d=>dom(d)<=3||dom(d+2)<=2);
cal("BTC weekend only",d=>dow(d)===6||dow(d)===0);
cal("BTC monday only",d=>dow(d)===1);
// vol-scaled weekly momentum: top k of top N by L-day return, only while BTC above SMA100
function xmom(name,N,k,L,cost=0.0035){let w={};const out=[];const up=trend(100);for(let d=from;d<last-1;d++){let c=0;if(dow(d)===0){const tgt={};if(up(d)){const cand=[];for(const s of universe(d,N)){const x=S[s],i=x.idx.get(d);if(i===undefined||i<Math.max(L,90))continue;const r=x.c[i]/x.c[i-L]-1;if(r<=0)continue;const lr=[];for(let j=i-89;j<=i;j++)lr.push(Math.log(x.c[j]/x.c[j-1]));const m=lr.reduce((a,b)=>a+b,0)/90,vl=Math.sqrt(lr.reduce((a,b)=>a+(b-m)**2,0)/89*365);cand.push([s,r,Math.min(1,0.5/vl)/k]);}cand.sort((a,b)=>b[1]-a[1]);for(const [s,,z] of cand.slice(0,k))tgt[s]=z;}
   for(const s of new Set([...Object.keys(w),...Object.keys(tgt)]))c+=Math.abs((tgt[s]||0)-(w[s]||0));w=tgt;}
  let r=0;const nw={};for(const s in w){const x=S[s],i=x.idx.get(d+1),j=x.idx.get(d+2);let q=0;if(i!==undefined)q=(j!==undefined?x.o[j]:x.c[i])/x.o[i]-1;r+=w[s]*q;nw[s]=w[s]*(1+q);}for(const s in nw)nw[s]/=1+r;w=nw;out.push([d+1,r-c*cost]);}report(name,out);}
for(const [N,k,L] of [[20,3,14],[20,5,14],[20,5,30],[20,5,60],[50,5,30],[10,3,30]])xmom(`mom top${k}/${N} ${L}d`,N,k,L);
