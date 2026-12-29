// Usage on the Pi, from a temp directory: node --env-file=<raspberry-pi/.env> push-why-replay.mjs  (uses the Claude plan)
// Research only (2026-12-29): why does the model never propose a BUY without the push? Stored moments where entries
// were allowed and the push was not active are asked again with one thing changed per variant. Read-only; nothing stored.
import fs from "node:fs";
import { createRequire } from "node:module";
const app = "/home/eric/ai-crypto-pulse-bot/raspberry-pi/", svc = app + "src/services/";
const pg = createRequire(app + "package.json")("pg");
const { buildBrief, buildSystemPrompt } = await import(svc + "ai-trader-brief.mjs");
const { createClaudeCliProvider } = await import(svc + "ai-trader-providers.mjs");
const { readAiTraderConfig } = await import(svc + "ai-trader-service.mjs");
const config = readAiTraderConfig(process.env);
const provider = createClaudeCliProvider({ command: config.cliCommand, model: config.model, timeoutMs: 180000 });
const E = process.env;
const db = new pg.Client({ host: E.DATABASE_HOST, port: Number(E.DATABASE_PORT || 5432), database: E.DATABASE_NAME, user: E.PAPER_DATABASE_USER, password: E.PAPER_DATABASE_PASSWORD });
await db.connect(); await db.query("set default_transaction_read_only = on");
const all = (await db.query(`select started_at, review_context rc, market_view, actions from "AI_Crypto_Bot_AI_Trader_Runs" where status='COMPLETED' order by started_at`)).rows;
await db.end();
const free = all.map((r, i) => [r, all[i - 1]]).filter(([r]) => r.rc && r.rc.entriesAllowed === true && r.rc.push && !r.rc.push.active && !r.rc.push.paused && !r.rc.push.phaseOff && r.rc.slotsFree > 0);
const moments = Array.from({ length: Math.min(16, free.length) }, (_, k) => free[Math.floor(k * free.length / Math.min(16, free.length))]);
const CAUTION = [/Doing nothing is a good answer\. .*?do not chase moves that already happened\./, / Be honest and early: calling LATE while the rally still looks fine costs little; calling OK too long costs real money\./];
const BEST = '\nAlso add the key "best_candidate":{"symbol":"XXX-EUR","confidence":0-100}: the single best long right now and your honest confidence in it, even if you do not buy it.';
const VARIANTS = ["asIs", "noVolume", "noCaution", "noMemory", "bestConfidence", "push"];
console.log(JSON.stringify({ model: config.model, free: free.length, moments: moments.length, minConfidence: config.minConfidence }));
let fails = 0;
outer: for (const [r, prev] of moments) {
  const c = r.rc, s = c.marketSituation, btcC = c.shortlist.find((x) => x.symbol === "BTC-EUR") ?? null;
  const acts = Array.isArray(prev?.actions) ? prev.actions : [];
  const previousRun = prev ? { at: prev.started_at, marketView: prev.market_view, watchlist: acts.filter((a) => a.type === "WATCH").slice(0, 3), analysis: acts.find((a) => a.type === "ANALYSIS")?.detail ?? null } : null;
  const breadth = { markets: s.markets, h4: { downPercent: s.down4hPercent, median: s.median6hPercent ?? 0 }, h24: { downPercent: s.downPercent, median: 0 } };
  for (const v of VARIANTS) {
    let brief = buildBrief({ now: r.started_at, btc: btcC, candidates: c.shortlist, positions: [], plans: new Map(), entriesAllowed: true, slotsFree: c.slotsFree, budgetRemainingEur: c.budgetRemainingEur,
      previousRun: v === "noMemory" ? null : previousRun, breadth, pulse: c.pulse, situation: { label: s.label, downPercent: s.downPercent, weakFrom: 55 }, tradeDrive: v === "push" ? { scans: 3, minConfidence: config.minConfidence ?? 60 } : null });
    brief = brief.replace(/Market breadth \((\d+) liquid markets\): [^\n]*/, `Market breadth ($1 liquid markets): ${s.down4hPercent}% are down over 4h (6h median ${Number(s.median6hPercent ?? 0).toFixed(1)}%), ${s.downPercent}% are down over 24h.`);
    let system = buildSystemPrompt({ minConfidence: config.minConfidence ?? 60 });
    if (v === "noVolume") brief = brief.replace(/ volRatio=[^ \n]+/g, "");
    if (v === "noCaution") for (const re of CAUTION) { if (!re.test(system)) throw new Error("caution text not found"); system = system.replace(re, ""); }
    if (v === "bestConfidence") system += BEST;
    try {
      const reply = await provider.complete({ system, user: brief });
      const j = JSON.parse(reply.text.slice(reply.text.indexOf("{"), reply.text.lastIndexOf("}") + 1));
      const u = reply.planUsage;
      console.log(JSON.stringify({ t: r.started_at, v, phase: j.market_phase, buys: (j.actions || []).filter((a) => a.type === "BUY").map((a) => ({ s: a.symbol, c: a.confidence, tp: a.target_pct, sl: a.stop_pct, h: a.max_hold_hours })), best: j.best_candidate, volumeWords: /volume|volRatio/i.test(j.analysis || ""), u5: u?.fiveHour?.utilization, u7: u?.sevenDay?.utilization }));
      fails = 0;
      if ((u?.fiveHour?.utilization ?? 0) >= 0.7 || (u?.sevenDay?.utilization ?? 0) >= 0.85) { console.log("STOP plan usage"); break outer; }
    } catch (e) { console.log(JSON.stringify({ t: r.started_at, v, error: e.code || e.message })); if (++fails >= 2) { console.log("STOP errors"); break outer; } }
    await new Promise((ok) => setTimeout(ok, 3000));
  }
}
console.log("END");
