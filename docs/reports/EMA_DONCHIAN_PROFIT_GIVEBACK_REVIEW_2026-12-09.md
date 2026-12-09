# EMA/Donchian Profit Giveback Review

## Status and scope

This review combines the previously completed read-only PostgreSQL checks with
local exit-policy analysis. No database rows or schema objects were changed.
The local code change is a paper-only exit-policy experiment; no Pi deployment,
runtime restart, migration, or production verification was performed.

The change is intentionally limited to active `3.1.0-ema-1h` and
`3.1.0-donchian-1h` positions. It does not claim that either strategy is
profitable, and it does not change entry selection.

## Evidence from open positions

The read-only position check around 2026-12-09 11:24 CET showed:

| Position | Strategy | Entry cost basis | Mark at check | Recorded high-water | Observation |
|---|---|---:|---:|---:|---|
| ELSA-EUR | `3.1.0-ema-1h` | €0.09890621 | €0.095533 | €0.100000 | About -€6.64 unrealized. The peak was about +1.11% gross, but below the existing +1.0% modeled-net partial-sale threshold. |
| ZIG-EUR | `3.1.0-xsmom-daily` | €0.02698519 | €0.026000 | €0.027112 | About -€7.20 unrealized. The peak was about +0.47% gross, below XSMOM's +0.5% modeled-net activation. |

The ELSA record had 34 stored 1m candles since entry versus about 176 expected
minutes; ZIG had 86 versus about 1,144. The ELSA stop/high-water records show
the configured stop did not guarantee a timely fill at the earlier peak.
Missing candles and delayed evaluations can still cause a worse exit than the
modeled stop.

The open-position evidence helps distinguish two issues: EMA lacked an
automatic minimum-net-profit floor, while ZIG had not reached the existing
XSMOM activation threshold and also had a severe 1m data gap. This change
addresses the former; it does not alter XSMOM thresholds or repair missing
historical data.

## Evidence from closed positions

- DODO-EUR (`3.1.0-ema-1h`) reached about +3.81% gross and had a partial sale,
  but the remaining quantity later closed at a loss; the combined position
  result was about -€1.96.
- ICNT-EUR (`3.1.0-ema-1h`) reached about +1.11% gross but ultimately closed
  at about -€9.80.
- Two closed EMA losses reached an estimated +0.5% net peak; together they
  finished around -€11.76.
- Three closed XSMOM losses also reached the estimated activation level, but
  together finished around -€0.93. Their outcomes include candle freshness and
  exit-latency concerns, and do not by themselves justify changing XSMOM.
- The reviewed closed sample had no completed Donchian position, so it cannot
  establish that Donchian itself has the same observed outcome pattern.

These are small, retrospective observations. High-water marks and modeled
net peaks are estimates from stored candles/marks, not proof of executable
prices or causal evidence that an entry signal was poor.

## Local change

The local `POSITION_EXIT_POLICY_V3_3_1` adds profit protection for
`3.1.0-ema-1h` and `3.1.0-donchian-1h`:

| Rule | Parameter |
|---|---:|
| Activate protection | +0.50% estimated net profit |
| Minimum protected result | +0.25% estimated net profit |
| Existing EMA/Donchian trail | 2.5 × valid closed 4h ATR |
| Existing generic partial take | Sell 50% at +1.0% estimated net profit |
| Existing hard loss stop | 5% modeled net loss |

The stop is ratcheted to whichever is higher: the +0.25% net floor or the
existing ATR candidate. The same fee/slippage model used by the current exit
policy is used to calculate the net-price thresholds. The +1.0% partial take,
hard stop, and ATR multiple are unchanged.

Activation rules prevent rollout from treating an old peak as a new signal:

- A new closed 1m candle can activate the floor when its high reaches the
  activation threshold.
- A fresh market mark can activate it when that mark reaches the threshold.
- A persisted high-water value by itself cannot newly arm the floor. A
  persisted stop already at or above the floor remains armed.
- A stale fallback mark cannot activate or fire this profit floor. If
  protection has armed, a stale fallback mark is not used as its exit fill.
  Delayed candle handling still follows the existing service rules.

`3.0.0-*` positions and all XSMOM behavior remain unchanged. The service passes
its existing market-freshness result to the exit policy; no additional data
source, scheduler, database object, or dependency was added.

### Expected effect on the cited open positions

The existing ELSA high-water mark is above the new threshold, but the code will
not arm protection retroactively from that stored value. At the observed
€0.095533 mark it was below activation, so the new floor would not cause an
immediate sale. A future fresh mark or newly processed candle must reach the
threshold to arm it. ZIG is XSMOM and remains under its existing policy.

## Changed files

- `raspberry-pi/src/services/position-exit-policy.mjs` — versioned policy,
  strategy-scoped activation/floor, and stale-mark guard.
- `raspberry-pi/src/services/paper-trading-service.mjs` — passes market
  freshness into exit assessment.
- `raspberry-pi/tests/position-exit-policy.test.mjs` — activation, no
  retroactive high-water activation, and stale-mark regression coverage.
- `docs/RISK_MANAGEMENT.md` — current exit behavior and deployment caveat.
- `docs/STRATEGY_CHANGELOG.md` — change and evidence summary.
- `docs/DECISIONS.md` — decision record and status.
- `docs/reports/EMA_DONCHIAN_PROFIT_GIVEBACK_REVIEW_2026-12-09.md` — this
  analysis and implementation report.

## Validation and limitations

The focused command
`node --test .\tests\position-exit-policy.test.mjs .\tests\paper-trading-service.test.mjs`
passed all 68 tests. `git diff --check` passed.

This remains a PAPER-only, un-deployed local change. No forward outcome is
available yet. A +0.25% modeled floor is not a guaranteed realized return:
gaps, stale data, fee assumptions, market movement between checks, and
simulated fills can all reduce or erase the modeled result. Tighter protection
can also close positions that would otherwise recover and continue upward.
