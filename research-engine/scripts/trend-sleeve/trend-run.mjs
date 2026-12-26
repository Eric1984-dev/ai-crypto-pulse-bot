import {run,first,last,DAY,universe} from "./trend.mjs";
const from=Math.floor(Date.UTC(2020,0,1)/DAY);
console.log("data",new Date(first*DAY).toISOString().slice(0,10),new Date(last*DAY).toISOString().slice(0,10));
console.log("top10 now",universe(last,10).join(" "));
const yrs=[2020,2021,2022,2023,2024,2025,2026];
console.log(["variant","cagr","maxDD","sharpe","exp%","turn/y",...yrs].join("\t"));
const P=(name,o)=>{const r=run({from,...o});console.log([name.padEnd(30),r.cagr.toFixed(1),r.dd.toFixed(0),r.sharpe.toFixed(2),r.exp.toFixed(0),r.turn.toFixed(1),...yrs.map(y=>r.years[y]?((r.years[y]-1)*100).toFixed(0):"-")].join("\t"));};
const BE=["BTC-EUR","ETH-EUR"];
P("hold BTC",{kind:"hold",fixed:["BTC-EUR"],volT:0});
P("hold BTC+ETH",{kind:"hold",fixed:BE,volT:0});
for(const n of [50,100,200]){P("SMA"+n+" BTC+ETH",{kind:"sma",n,fixed:BE,volT:0});}
P("donch BTC+ETH v25",{kind:"donch",fixed:BE});
P("donch BTC+ETH v50",{kind:"donch",fixed:BE,volT:0.5});
for(const u of [5,10,20]){P("donch top"+u+" v25",{kind:"donch",uni:u});P("donch top"+u+" v50",{kind:"donch",uni:u,volT:0.5});P("SMA100 top"+u+" v50",{kind:"sma",n:100,uni:u,volT:0.5});P("hold top"+u,{kind:"hold",uni:u,volT:0});}
P("donch top10 v50 cost0.6",{kind:"donch",uni:10,volT:0.5,cost:0.006});
P("donch top10 v50 slow(20-360)",{kind:"donch",n:[20,30,60,90,150,250,360],uni:10,volT:0.5});
P("donch top10 v50 fast(5-30)",{kind:"donch",n:[5,10,20,30],uni:10,volT:0.5});
