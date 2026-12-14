const assert = require("node:assert/strict");
const test = require("node:test");
const plainLanguage = require("../js/plain-language.js");

test("market trend and Trend Pullback hold note show Bitcoin's price and its 6-day average", () => {
  const regime = { regimeAvailable: true, regimeBullish: false, btcClose: 80000, btcAverage: 82000.5 };
  assert.equal(plainLanguage.describeMarketTrend(regime),
    "Negative (Bitcoin is below its 6-day average: €80,000 vs. average €82,001)");
  assert.equal(plainLanguage.describeMarketTrend({ ...regime, regimeBullish: true }),
    "Positive (Bitcoin is above its 6-day average: €80,000 vs. average €82,001)");
  assert.equal(plainLanguage.describeMarketTrend({ ...regime, btcClose: null }),
    "Negative (Bitcoin is below its 6-day average of €82,001)");
  assert.equal(plainLanguage.describeMarketTrend({ regimeAvailable: true, regimeBullish: false }),
    "Negative (Bitcoin is below its 6-day average)");
  const [pullback] = plainLanguage.describeTradingStrategies({ agentStatus: "ACTIVE", emergencyStatus: "NORMAL", regime });
  assert.equal(pullback.note, "On hold now: Bitcoin is below its 6-day average: €80,000 vs. average €82,001.");
});
