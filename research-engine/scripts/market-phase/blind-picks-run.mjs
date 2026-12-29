// Research only (2026-12-29): asks the model the blind picks on the Pi through the Claude CLI (uses the Claude plan;
// stops at 70% of the 5-hour or 85% of the 7-day window). Nothing is stored in the database. See blind-picks-build.mjs.
import fs from "node:fs";
const APP="/home/eric/ai-crypto-pulse-bot/raspberry-pi/src/services/";
const {createClaudeCliProvider}=await import(APP+"ai-trader-providers.mjs");
const {readAiTraderConfig}=await import(APP+"ai-trader-service.mjs");
const config=readAiTraderConfig(process.env);
const model=process.argv[2], limit=+process.argv[3]||1e9;
const provider=createClaudeCliProvider({command:config.cliCommand,model,timeoutMs:180000});
const system="You are a careful short-term crypto trader. Use only the data given. Reply with the requested JSON and nothing else.";
const done=new Set(fs.existsSync("answers.jsonl")?fs.readFileSync("answers.jsonl","utf8").trim().split("\n").filter(Boolean).map(l=>JSON.parse(l).id):[]);
let n=0,fail=0;
for(const x of JSON.parse(fs.readFileSync("prompts.json"))){
  if(done.has(x.id))continue; if(n>=limit)break;
  try{
    const r=await provider.complete({system,user:x.user});
    const j=JSON.parse(r.text.slice(r.text.indexOf("{"),r.text.lastIndexOf("}")+1));
    fs.appendFileSync("answers.jsonl",JSON.stringify({id:x.id,picks:j.picks})+"\n");
    const u=r.planUsage; n++; fail=0;
    console.log(n,x.id,"5h",u?.fiveHour?.utilization??"?","7d",u?.sevenDay?.utilization??"?");
    if((u?.fiveHour?.utilization??0)>=0.7||(u?.sevenDay?.utilization??0)>=0.85){console.log("STOP plan usage");break}
  }catch(e){console.log("ERR",x.id,e.code||e.name); if(++fail>=2){console.log("STOP errors");break}}
  await new Promise(r=>setTimeout(r,4000));
}
console.log("END",n);
