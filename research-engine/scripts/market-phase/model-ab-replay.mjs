// Research only (2026-12-29): asks the model again with reconstructed briefs (A as-is, B extra market facts, C extra facts
// plus clearer phase definitions). Run on the Pi from raspberry-pi/: node --env-file=.env --input-type=module - < this file,
// inputs in /tmp/ab-inputs.json built from stored review_context. Nothing is stored or traded; it uses the Claude plan.
import fs from "node:fs";
const root = process.cwd() + "/src/services/";
const { buildBrief, buildSystemPrompt } = await import(root + "ai-trader-brief.mjs");
const { createClaudeCliProvider } = await import(root + "ai-trader-providers.mjs");
const { readAiTraderConfig } = await import(root + "ai-trader-service.mjs");
const config = readAiTraderConfig(process.env);
const provider = createClaudeCliProvider({ command: config.cliCommand, model: config.model, timeoutMs: 120000 });
const inputs = JSON.parse(fs.readFileSync("/tmp/ab-inputs.json", "utf8"));
const CLEARER = "\nClarification of market_phase: OK also covers an early or quiet recovery: most markets have turned up over the last hours and the market is well above its low, even if volume is modest or the 24h picture still looks weak. LATE is only for a rally that has already run far and is rolling over. RISK_OFF only while most markets are still falling now. Judge the direction of the latest hours, not the 24h figure.";
console.log(JSON.stringify({ model: config.model }));
for (const x of inputs) {
  const s = x.ctx.marketSituation, sh = x.ctx.shortlist;
  const candidates = sh.map((c) => ({ ...c, spreadPercent: c.spreadPercent, turnoverEur: c.turnoverEur, fromLow7d: null }));
  const [b1, b4, b24] = x.btcClose, p = x.btcPrice;
  const btc = { symbol: "BTC-EUR", price: p, spreadPercent: 0.01, turnoverEur: 5e7, r1h: (p / b1 - 1) * 100, r4h: (p / b4 - 1) * 100, r24h: (p / b24 - 1) * 100, r3d: null, r7d: null, fromHigh7d: null, fromLow7d: null, rsi1h: null, volumeRatio: null };
  const breadth = { markets: s.markets, h4: { downPercent: s.down4hPercent, median: s.median6hPercent }, h24: { downPercent: s.downPercent, median: 0 } };
  const prev = x.prev ? { at: new Date(x.prev.at), marketView: x.prev.marketView, watchlist: (x.prev.actions || []).filter((a) => a.type === "WATCH").slice(0, 3), analysis: (x.prev.actions || []).find((a) => a.type === "ANALYSIS")?.detail ?? null } : null;
  let brief = buildBrief({ now: new Date(x.t), btc, candidates, positions: [], plans: new Map(), entriesAllowed: x.ctx.entriesAllowed, slotsFree: x.ctx.slotsFree, budgetRemainingEur: x.ctx.budgetRemainingEur, previousRun: prev, breadth, pulse: x.ctx.pulse, situation: { label: s.label, downPercent: s.downPercent, weakFrom: 55 } });
  brief = brief.replace(/Market breadth \((\d+) liquid markets\): [^\n]*/, `Market breadth ($1 liquid markets): ${s.down4hPercent}% are down over 4h (6h median ${Number(s.median6hPercent).toFixed(1)}%), ${s.downPercent}% are down over 24h.`);
  for (const variant of ["A", "B", "C"]) {
    const user = variant === "A" ? brief : brief.replace("\nYour open positions:", "\n" + x.extra + "\n\nYour open positions:");
    const system = buildSystemPrompt({ minConfidence: config.minConfidence ?? 60 }) + (variant === "C" ? CLEARER : "");
    try {
      const reply = await provider.complete({ system, user });
      const j = JSON.parse(reply.text.slice(reply.text.indexOf("{"), reply.text.lastIndexOf("}") + 1));
      console.log(JSON.stringify({ set: x.set, t: x.t, was: x.was, variant, phase: j.market_phase, view: j.market_view, buys: (j.actions || []).filter((a) => a.type === "BUY").map((a) => ({ s: a.symbol, c: a.confidence })) }));
    } catch (e) { console.log(JSON.stringify({ set: x.set, t: x.t, variant, error: e.code || e.message })); }
  }
}
