// Research only (2026-12-29): scores the answers of blind-picks-run.mjs after costs against all coins of the moment.
import fs from "node:fs";
const M=new Map(JSON.parse(fs.readFileSync("moments.json")).map(m=>[m.id,m]));
const A=fs.readFileSync("answers.jsonl","utf8").trim().split("\n").map(JSON.parse);
const COST=0.007, mean=a=>a.reduce((s,x)=>s+x,0)/a.length, se=a=>{const m=mean(a);return Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1)/a.length)};
const pc=x=>(x>=0?"+":"")+(100*x).toFixed(2)+"%";
function exit(c,tp,sl,n){const e=c.bars[0][0];let last=e;for(let j=0;j<n;j++){const b=c.bars[j];if(!b)continue;last=b[3];if(sl&&b[2]<=e*(1-sl))return{r:Math.min(b[0],e*(1-sl))/e-1-COST,w:"stop"};if(tp&&b[1]>=e*(1+tp))return{r:tp-COST,w:"doel"};}return{r:last/e-1-COST,w:"tijd"};}
const MODES={"PRIMAIR eigen doel/stop, 8u":p=>[p.targetPercent/100,p.stopPercent/100,32],"8u aanhouden":()=>[0,0,32],"36u +5/-3":()=>[0.05,0.03,144]};
let bad=0;const tg=[],sg=[];
for(const [name,fn] of Object.entries(MODES)){
  console.log("\n== "+name);
  for(const year of [1,2,0]){
    const net=[],mk=[],ex=[];const how={};let wins=0,n=0,all3=0,two=0,pos=0;
    for(const a of A){const m=M.get(a.id);if(year&&m.year!==year)continue;
      const rs=[],bs=[];
      for(const p of a.picks||[]){const c=m.coins.find(c=>c.id===p.coin);if(!c||!c.bars[0]){bad++;continue}
        const [tp,sl,len]=fn(p);const o=exit(c,tp,sl,len);rs.push(o.r);how[o.w]=(how[o.w]||0)+1;n++;if(o.r>0)wins++;
        bs.push(mean(m.coins.filter(x=>x.bars[0]).map(x=>exit(x,tp,sl,len).r)));
        if(name.startsWith("PRIM")&&!year){tg.push(p.targetPercent);sg.push(p.stopPercent)}}
      if(!rs.length)continue;net.push(mean(rs));mk.push(mean(bs));ex.push(mean(rs)-mean(bs));
      const w=rs.filter(x=>x>0).length;if(w===3)all3++;if(w>=2)two++;if(mean(rs)>0)pos++;}
    console.log(year?"jaar "+year:"samen ","momenten",net.length,"netto/trade",pc(mean(net)),"alle munten",pc(mean(mk)),"verschil",pc(mean(ex)),"(±"+(200*se(ex)).toFixed(2)+")","winnende trades",Math.round(100*wins/n)+"%","2+ van 3 winst",two,"winstmomenten",pos,JSON.stringify(how));
  }
}
console.log("\nongeldige keuzes",bad,"mediaan doel",tg.sort((a,b)=>a-b)[tg.length>>1],"stop",sg.sort((a,b)=>a-b)[sg.length>>1]);
