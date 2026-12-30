// Read-only summary of the news experiment: did the AI Trader do better with news than without?
//
// Two comparisons, both on realized results of AI Trader buys that were made in reviews that had the news log (arm not null):
//   1. "used":  buys where the model said a headline was part of its reason (thesis starts with "[news]") against all other buys.
//   2. "arm":   buys from reviews that showed the headlines (NEWS) against buys from reviews that did not (CONTROL). Reviews are
//               assigned at random, so this is the cleaner test; the first one can be biased by the model's own choice.
// A verdict is only given with at least MIN_PER_GROUP closed trades on both sides and a clear difference (about 2 standard errors).

export const NEWS_EXPERIMENT_START = new Date("2026-12-30T21:00:00Z");
export const MIN_PER_GROUP = 10;

const NEWS_TAG = /^(\[experiment pick\] )?\[news\]/;
const round = (value, digits = 2) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);

function describeGroup(rows) {
  const closed = rows.filter((row) => row.pct !== null);
  const pcts = closed.map((row) => row.pct);
  const mean = pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null;
  const variance = pcts.length > 1 ? pcts.reduce((a, b) => a + (b - mean) ** 2, 0) / (pcts.length - 1) : null;
  return {
    trades: rows.length, closed: closed.length, open: rows.length - closed.length,
    wins: closed.filter((row) => row.pct > 0).length,
    avgPct: round(mean), sumEur: round(closed.reduce((a, row) => a + row.pnl, 0)),
    _mean: mean, _variance: variance
  };
}

function compare(a, b) {
  if (a.closed < MIN_PER_GROUP || b.closed < MIN_PER_GROUP) {
    return { verdict: "TOO_FEW", differencePct: a.closed && b.closed ? round(a._mean - b._mean) : null, needed: MIN_PER_GROUP };
  }
  const difference = a._mean - b._mean;
  const error = Math.sqrt((a._variance ?? 0) / a.closed + (b._variance ?? 0) / b.closed);
  const z = error > 0 ? difference / error : 0;
  return { verdict: z >= 2 ? "BETTER" : z <= -2 ? "WORSE" : "NO_DIFFERENCE", differencePct: round(difference), needed: MIN_PER_GROUP };
}

const strip = (group) => Object.fromEntries(Object.entries(group).filter(([key]) => !key.startsWith("_")));

export function summarizeNewsExperiment(rows) {
  const items = (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row.arm === "string" && row.arm !== "")
    .map((row) => {
      const eur = Number(row.eur);
      const pnl = row.pnl === null || row.pnl === undefined ? null : Number(row.pnl);
      return {
        symbol: row.symbol, boughtAt: row.bought_at, arm: row.arm, shown: Number(row.shown) || 0,
        usedNews: NEWS_TAG.test(String(row.thesis ?? "")), thesis: String(row.thesis ?? "").replace(/^(\[experiment pick\] )?(\[news\] )?/, "").slice(0, 160),
        pnl, pct: pnl !== null && eur > 0 ? (pnl / eur) * 100 : null
      };
    });
  const used = describeGroup(items.filter((row) => row.usedNews));
  const notUsed = describeGroup(items.filter((row) => !row.usedNews));
  const shown = describeGroup(items.filter((row) => row.arm === "NEWS" && row.shown > 0));
  const hidden = describeGroup(items.filter((row) => row.arm === "CONTROL" || (row.arm === "NEWS" && row.shown === 0)));
  return {
    since: NEWS_EXPERIMENT_START.toISOString(), minPerGroup: MIN_PER_GROUP,
    used: strip(used), notUsed: strip(notUsed), shown: strip(shown), hidden: strip(hidden),
    usedVersusNot: compare(used, notUsed), shownVersusHidden: compare(shown, hidden),
    recent: items.filter((row) => row.usedNews).slice(0, 8)
      .map(({ symbol, boughtAt, pct, thesis }) => ({ symbol, boughtAt: new Date(boughtAt).toISOString(), pct: round(pct), open: pct === null, thesis }))
  };
}
