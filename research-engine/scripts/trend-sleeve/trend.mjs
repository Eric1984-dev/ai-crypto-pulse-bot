import fs from "node:fs";
const D="D:/GIT/Bots/_research-data/bitvavo-candles/daily-all-eur/";
const DAY=86400000, STABLE=/^(USDC|USDT|EURC|DAI|TUSD|PYUSD|USDE|FDUSD|RLUSD|EURQ|EUROC|USDQ|USDG|USD1|PAXG|XAUT|WBTC|STETH|WSTETH|CBBTC)-/;
const M={};for(const f of fs.readdirSync(D)){const s=f.replace("_1d.json","");if(STABLE.test(s))continue;const c=JSON.parse(fs.readFileSync(D+f));if(c.length<60)continue;M[s]=new Map(c.map(x=>[Math.floor(x[0]/DAY),x]));}
const last=Math.max(...[...M["BTC-EUR"].keys()])-1, first=Math.min(...M["BTC-EUR"].keys());
const S={};for(const s in M){const ks=[...M[s].keys()].sort((a,b)=>a-b);S[s]={ks,idx:new Map(ks.map((k,i)=>[k,i])),c:ks.map(k=>M[s].get(k)[4]),o:ks.map(k=>M[s].get(k)[1]),e:ks.map(k=>M[s].get(k)[4]*M[s].get(k)[5])};}
const LB=[5,10,20,30,60,90,150,250,360];
// per coin per day signal (0..1), decided on the close of day i
function sig(s,kind,n){const x=S[s],N=x.c.length,out=new Array(N).fill(0);
 if(kind==="donch"){for(const L of (n||LB)){let on=false,stop=0;for(let i=L;i<N;i++){let hi=-1e18,lo=1e18;for(let j=i-L+1;j<=i;j++){hi=Math.max(hi,x.c[j]);lo=Math.min(lo,x.c[j]);}const mid=(hi+lo)/2;
   if(!on&&x.c[i]>=hi){on=true;stop=mid;}else if(on){if(x.c[i]<stop)on=false;else stop=Math.max(stop,mid);}if(on)out[i]+=1/(n||LB).length;}}}
 else if(kind==="sma"){let sum=0;for(let i=0;i<N;i++){sum+=x.c[i];if(i>=n)sum-=x.c[i-n];if(i>=n-1)out[i]=x.c[i]>sum/n?1:0;}}
 else out.fill(1);
 return out;}
function vol(x,i){if(i<30)return null;const a=Math.max(1,i-89);let r=[];for(let j=a;j<=i;j++)r.push(Math.log(x.c[j]/x.c[j-1]));const m=r.reduce((p,q)=>p+q,0)/r.length;return Math.sqrt(r.reduce((p,q)=>p+(q-m)**2,0)/(r.length-1)*365);}
const uniCache=new Map();
function universe(day,N){const month=new Date(day*DAY).toISOString().slice(0,7)+N;if(uniCache.has(month))return uniCache.get(month);
 const r=[];for(const s in S){const x=S[s],i=x.idx.get(day);if(i===undefined||i<90)continue;const w=x.e.slice(i-29,i+1).sort((a,b)=>a-b);r.push([s,w[15]]);}
 const u=r.sort((a,b)=>b[1]-a[1]).slice(0,N).map(a=>a[0]);uniCache.set(month,u);return u;}
const sigCache=new Map();
export function run({kind,n,uni,fixed,volT=0.25,cost=0.0035,band=0.2,from,to=last,lag=0}){
 const key=s=>{const k=s+kind+JSON.stringify(n);if(!sigCache.has(k))sigCache.set(k,sig(s,kind,n));return sigCache.get(k);};
 let eq=1,w={},rets=[],days=[],turn=0,exp=0,trades=0;
 for(let d=from;d<to;d++){
  const u=fixed||universe(d,uni),N=fixed?fixed.length:uni,tgt={};
  for(const s of u){const x=S[s],i=x.idx.get(d);if(i===undefined)continue;const g=key(s)[i-lag];if(!g)continue;let size=1;if(volT){const v=vol(x,i);if(!v)continue;size=Math.min(1,volT/v);}tgt[s]=g*size/N;}
  // trade at next day's open (= start of d+1), band to limit churn
  let c=0;for(const s of new Set([...Object.keys(w),...Object.keys(tgt)])){const a=w[s]||0,b=tgt[s]||0;if(a&&b&&Math.abs(b-a)<band*b)continue;if(a===b)continue;c+=Math.abs(b-a);trades++;if(b)w[s]=b;else delete w[s];}
  turn+=c;
  // hold from open d+1 to open d+2
  let r=0;const nw={};for(const s in w){const x=S[s],i=x.idx.get(d+1),j=x.idx.get(d+2);let q=0;if(i!==undefined)q=(j!==undefined?x.o[j]:x.c[i])/x.o[i]-1;r+=w[s]*q;nw[s]=w[s]*(1+q);}
  for(const s in nw)w[s]=nw[s]/(1+r);
  const net=r-c*cost;eq*=1+net;rets.push(net);days.push(d+1);exp+=Object.values(w).reduce((p,q)=>p+q,0);
 }
 let peak=1,v=1,dd=0;const years={};for(let k=0;k<rets.length;k++){v*=1+rets[k];peak=Math.max(peak,v);dd=Math.max(dd,1-v/peak);const y=new Date(days[k]*DAY).getUTCFullYear();years[y]=(years[y]??1)*(1+rets[k]);}
 const m=rets.reduce((p,q)=>p+q,0)/rets.length,sd=Math.sqrt(rets.reduce((p,q)=>p+(q-m)**2,0)/rets.length),Y=rets.length/365;
 return {cagr:(eq**(1/Y)-1)*100,dd:dd*100,sharpe:m/sd*Math.sqrt(365),exp:exp/rets.length*100,turn:turn/Y,trades:trades/Y,years,rets,days,eq};}
export {S,first,last,universe,DAY};
