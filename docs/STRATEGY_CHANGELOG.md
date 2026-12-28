# Strategy Changelog

Alle wijzigingen aan strategieën moeten hier worden geregistreerd.

---

### Trend Pullback: marktfase pauzeert pas bij 70% dalers (2026-12-29)

Paper trading; versie blijft `3.5.1-trend-pullback`, geen migratie. Besluit van de operator na [MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md](reports/MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md). Uitroltijd: zie docs/OPERATIONS_LOG.md.

- Was: bij AI-fase `RISK_OFF` koopt Trend Pullback niets. Nu: alleen als ook minstens 70% van de liquide markten over 24 uur daalt. Onbekend percentage: de pauze blijft.
- Replay met de echte engine, twee jaar, EUR 150: rem vanaf 55% (ongeveer het oude gedrag) +€118, vanaf 70% +€321. Het verschil komt van 17 trades, vooral twee dagen in september 2026.
- Squeeze Breakout, AI Trader, Deep Dip en Crash Rebound: ongewijzigd.
- Terugdraaien: verwijder `PHASE_MIN_DOWN_24H_PERCENT` voor Trend Pullback in `ai-trader-market-phase.mjs`.

---

### Trend Pullback: vangnet (winstvloer) aan met ruime niveaus (2026-12-26)

Paper trading; versie blijft `3.5.1-trend-pullback`, geen migratie. Besluit van de operator na [PROFIT_LOCK_RESEARCH_2026-12-26.md](reports/PROFIT_LOCK_RESEARCH_2026-12-26.md). Uitroltijd: zie docs/OPERATIONS_LOG.md.

- Na een piek van +6% verkoopt de engine bij instap +0,7%; na +11% bij instap +8% (`floorBreakEvenFromGainPct` 6, `floorProfitFromGainPct` 11, `floorProfitPct` 8). Live bid, elke engine-cyclus (ongeveer 5 minuten). Reden `TREND_PULLBACK_PROFIT_FLOOR`.
- Replay met de echte engine, twee jaar: €343 zonder en €357 met. Klein en mogelijk toeval.
- Geldt ook voor posities die al open stonden.
- Terugdraaien: zet beide `...FromGainPct`-waarden op 999.

---

### Trend Pullback: winst beschermen met een getrapte trail en een winstvloer (2026-12-21)

Paper trading; versie blijft `3.5.1-trend-pullback`, geen migratie. Zie het [rapport](reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md).

- **Aanleiding:** LISTA stond op +12% (uurclose) en werd rond +1,2% verkocht; de portefeuille ging in twee dagen van +€150 naar +€49.
- **Getrapte trail:** de 4% meelopende stop op uurcloses wordt 3% zodra de beste uurclose 6% boven de instap ligt, en 2,5% vanaf 10%.
- **Winstvloer UIT (besluit van de operator, 2026-12-21):** de vloer is gebouwd maar staat standaard uit (`floorBreakEvenFromGainPct` en `floorProfitFromGainPct` zijn 999). Reden: in de replay kostte hij ongeveer €100 winst over twee jaar voor weinig bescherming; alleen de getrapte trail blijft actief (+€343 tegen +€393). De regel hieronder beschrijft hoe hij werkt als hij aan staat.
- **Winstvloer (staat uit):** na een piek van +3% verkoopt de engine bij instap +0,7% en na +5% bij instap +2%. De check gebruikt de live bid en de opgeslagen hoogste prijs en loopt elke engine-cyclus (ongeveer 5 minuten). Reden `TREND_PULLBACK_PROFIT_FLOOR`.
- **Replay met de echte engine (twee jaar):** +€390 vóór, +€241 na (alleen trail +€343, alleen vloer +€279). Winstpercentage 42/47% naar 49/60%. De maximale terugval blijft ongeveer €100 per jaar (€91 / €74 na). De bescherming kost dus ongeveer 38% van de replay-winst en lost de portefeuilleterugval niet op.
- **Terugdraaien:** zet de `...FromGainPct`-waarden van de trail en de vloer op 999, of draai de commit terug. De databank is niet gewijzigd.

---

### Daytrade-onderzoek: geen nieuwe strategie (2026-12-14)

Paper trading; geen strategiewijziging. Zie het
[rapport](reports/DAYTRADE_STRATEGY_RESEARCH_2026-12-14.md).

- **Getest:** seizoenspatronen per uur en per weekdag, liquidity sweep, VWAP-stretch,
  pullback op een stijgende dag, flush rebound (600 instellingen) en Flash Dip (een
  liquide coin −12% in 6 uur, doel +3%, harde stop 12%).
- **Resultaat:** geen enkel idee is na kosten winstgevend in beide jaren in de echte
  engine. Flash Dip verloor in 2025 in elke variant (15m −€66,67, 1h −€43,72, met
  BTC-filter −€14,82 tot −€57,05).
- **Actief blijft:** Crash Rebound, Deep Dip en Trend Pullback, samen +€295,90 (2025)
  en +€424,13 (2026) in dezelfde replay.
- De ideeën staan in het [onderzoeksregister](STRATEGY_RESEARCH_REGISTER.md).

### Code van gestopte strategieën verwijderd; onderzoeksregister (2026-12-14)

Paper trading; geen nieuwe strategieversie en geen migratie. Zie het
[rapport](reports/RETIRED_STRATEGY_CODE_CLEANUP_2026-12-14.md) en het
[onderzoeksregister](STRATEGY_RESEARCH_REGISTER.md).

- **Actief:** Crash Rebound 1h (`3.3.0-crash-rebound`), Deep Dip 15m
  (`3.4.0-deep-dip`) en Trend Pullback 1h (`3.5.1-trend-pullback`). Hun regels
  zijn niet gewijzigd.
- **Verwijderd:** de code van EMA, Donchian, XSMOM (met de rebalanceklok), Mean
  Reversion, Inventory Scalper en `3.5.0-trend-pullback`, plus de ATR-trail, de
  XSMOM-winstvloer, de gedeeltelijke winstneming en de Mean Reversion- en
  scalper-exits. De versienamen blijven bekend, zodat oude beslissingen en trades
  leesbaar blijven.
- **Exitbeleid:** `POSITION_EXIT_POLICY_V4_0_0` heeft alleen nog een harde stop
  per strategie: 10% Crash Rebound, 15% Deep Dip, 6% Trend Pullback, anders 5%.
  Een positie van een gestopte versie krijgt geen strategiebeslissing meer,
  alleen de 5%-stop. Na de reset stond zo'n positie niet open.
- **Controle:** een replay van de engine voor en na de opschoning gaf exact
  dezelfde beslissingen (2.784 cycli, 31.054 beslissingen). 20.000 willekeurige
  exitgevallen gaven 0 verschillen met het oude beleid.
- **Register:** `docs/STRATEGY_RESEARCH_REGISTER.md` noemt de criteria waaraan een
  nieuwe strategie moet voldoen, en elke gestopte of afgewezen strategie met de
  cijfers die haar uitsloten. Lees het vóór nieuw strategieonderzoek.
- **Terugdraaien:** de commit terugdraaien. De database is niet gewijzigd.

---

### Trend Pullback 3.5.1: 8% stijging en 5 posities (2026-12-14)

Paper trading; nieuwe versie `3.5.1-trend-pullback` vervangt `3.5.0-trend-pullback`.
Geen migratie. Zie het [rapport](reports/MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md).

- **Wijziging:** `minRisePct` 10 → 8 en `maxOpenPositions` 4 → 5. RSI 38, de
  4% trailing stop, de 6% harde stop, 144 uur en het BTC-regime blijven gelijk.
- **Waarom:** meer trades zonder winst in te leveren. Replay met de echte engine:
  - 2025: 66 trades, +€133, PF 1,48 (was 52 trades, +€182);
  - 2026: 63 trades, +€176, PF 1,73 (was 44 trades, +€136);
  - samen 129 trades en +€310, tegen 96 trades en +€318.
- **Robuust:** 7%, 9% en 6 posities zijn in beide jaren ook positief. RSI 40 of
  een 5% trailing stop maken de winst grotendeels ongedaan; die blijven ongewijzigd.
- **Onderzocht maar niet toegevoegd:** strategieën die kopen omdat de markt stijgt
  (relatieve sterkte, majors-trend, regime-flip, breakouts, dagtrend). Ze
  verliezen in minstens één jaar.
- **Overgang:** `3.5.0` draaide ongeveer twee uur zonder positie te openen en blijft
  als legacy-versie geregistreerd, zodat zijn beslissingen leesbaar blijven.
- **Terugdraaien:** beide regels en de versie terugzetten.

---

### Trend Pullback 1h toegevoegd, actief naast Crash Rebound en Deep Dip (2026-12-14)

Paper trading; nieuwe versie `3.5.0-trend-pullback`. Geen migratie. Zie het
[rapport](reports/TREND_PULLBACK_STRATEGY_RESEARCH_2026-12-14.md).

- **Signaal:** een munt staat minstens 10% boven de dagclose van 7 dagen terug,
  sluit boven de EMA20 van de dagcandles, en de uur-RSI14 daalt naar 38 of lager.
  De sterkste stijger wordt eerst gekocht.
- **Regime:** alleen kopen als BTC-EUR boven zijn 144-uursgemiddelde staat.
- **Liquiditeit:** minstens €200.000 omzet in de vorige 24 uurcandles en een
  live spread van hoogstens 0,25%. Deze strategie vervangt het gedeelde filter
  op de mediane dagomzet over 20 dagen, zodat ook kleinere munten die wakker
  worden meedoen. Stablecoins, nieuwe listings en verouderde data blijven
  uitgesloten.
- **Exits:** 4% trailing stop op uurcloses (vanaf de instapprijs), 144 uur
  tijdslimiet, of 6% harde stop (op 1m-candles).
- **Limieten:** maximaal 4 posities. De 24-uurs verlies-cooldown blijft gelden.
  Een BUY geldt alleen tot de volgende uurcandle sluit; daarna wordt hij
  overgeslagen als `STALE_DECISION`.
- **Logging:** beslissingen alleen voor munten die vastgehouden worden, of die
  stijgen, in trend zijn en een RSI van hoogstens 45 hebben.
- **Replay met de echte engine:**
  - 2026: 44 trades, +€136,10, PF 1,83;
  - laatste 30 dagen: 3 trades, −€27,04;
  - 2025: 52 trades, +€182,18, PF 1,86.
- **Kenmerk:** trendstrategie. De meeste trades verliezen een beetje; de winst
  komt van munten die blijven doorlopen.
- **Terugdraaien:** zet `active: false` voor `3.5.0-trend-pullback` in
  `PAPER_STRATEGIES`.

### Deep Dip 15m toegevoegd, actief naast Crash Rebound (2026-12-15)

Paper trading; nieuwe versie `3.4.0-deep-dip`. Geen migratie. Zie het
[rapport](reports/DEEP_DIP_STRATEGY_RESEARCH_2026-12-15.md).

- **Signaal:** een liquide munt sluit op een 15m-candle minstens 18% onder de
  close van 12 uur eerder. De munt moet minstens €200.000 omzet hebben in de
  vorige 24 uur, en de live spread mag hoogstens 0,25% zijn. De diepste daling
  wordt eerst gekocht.
- **Breedtefilter:** gaan meer dan 4 munten tegelijk over de drempel, dan is het
  een marktbrede crash. Deep Dip koopt dan niet; dat is het domein van Crash
  Rebound.
- **Exits:** een 15m-close 6% boven de instap, 48 uur tijdslimiet, of 15% harde
  stop (op 1m-candles).
- **Limieten:** maximaal 4 posities. De 24-uurs verlies-cooldown blijft gelden.
- **Logging:** beslissingen worden alleen opgeslagen voor munten die
  vastgehouden worden, minstens 12% gedaald zijn, of triggeren. Zo groeit de
  beslissingentabel niet elke 5 minuten met een rij per markt.
- **Replay met de echte engine:**
  - 2026: 13 trades, +€123,53, PF 8,8;
  - laatste 30 dagen: +€97,40;
  - 2025: 27 trades, +€146,24, PF 2,0.
- **Terugdraaien:** zet `active: false` voor `3.4.0-deep-dip` in
  `PAPER_STRATEGIES`.

### Crash Rebound 1h toegevoegd, enige actieve strategie (2026-12-14)

Paper trading; nieuwe versie `3.3.0-crash-rebound`. Zie het
[rapport](reports/CRASH_REBOUND_STRATEGY_RESEARCH_2026-12-14.md).

- **Signaal:** BTC-EUR sluit minstens 20% onder de 72-uurs high. Daarna wordt
  binnen 72 uur gewacht op een groene uurclose die minstens 3% boven de low ligt.
  Dan worden de 5 sterkste herstellers gekocht uit 12 grote munten.
- **Exits:** 12% trailing stop op uurcloses, 72 uur tijdslimiet, of 10%
  harde stop (op 1m-candles).
- **Afwijkingen:** het maximum staat op 5 posities (in plaats van 3), en de
  24-uurs verlies-cooldown geldt niet voor deze strategie.
- **Alleen deze strategie is actief.** EMA 1h, Donchian 1h, XSMOM daily, Mean
  Reversion 15m en Inventory Scalper 5m hebben `active: false`. Ze maken geen
  nieuwe beslissingen meer en beheren alleen nog posities die ze nog open
  hebben. Terugdraaien: zet `active: true` in `PAPER_STRATEGIES`.

### Mean Reversion uit, XSMOM-regimepoort, verlies-cooldown (2026-12-13)

Paper trading; geen versiebump (de versies `3.1.0-meanrev-15m` en
`3.1.1-xsmom-daily` blijven). Terugdraaien kan per onderdeel (zie het
[rapport](reports/STRATEGY_GATES_AND_DASHBOARD_PLAIN_LANGUAGE_2026-12-13.md)).

- **Mean Reversion 15m:** nieuwe entries uitgeschakeld via
  `MEANREV_ENTRIES_ENABLED = false`; de strategie geeft HOLD met reden
  `MEANREV_ENTRIES_DISABLED` zodat ze in de decision-log zichtbaar blijft.
  Bestaande posities behouden hun stop-loss en trailing exit. De reserve
  `meanRevPortfolioReserve` staat op 0.
- **XSMOM daily:** een BUY vereist nu dezelfde regime-eis als Donchian (BTC én
  ETH boven de dagelijkse EMA50). Regime uit: HOLD `BTC_ETH_REGIME_OFF`;
  ontbrekende data: HOLD `BTC_ETH_REGIME_DATA_UNAVAILABLE`. Exits en reeds
  open posities zijn ongewijzigd.
- **Alle strategieën:** 24 uur cooldown per markt na een verliesgevende
  SELL-leg (`lossCooldownMs`), met de bestaande reden `COOLDOWN_ACTIVE`; de
  gewone cooldown blijft bestaan. Geen migratie of nieuwe databasecode.
- Onderbouwing: realized paper-resultaten van 2-13 december 2026 (45 verkopen,
  netto -130,51) en replays over één regimecyclus. Dit toont geen
  winstgevendheid aan. De wijziging is lokaal getest en niet uitgerold.
- `AI_Crypto_Bot_Strategy_Changes` is niet beschreven: de runtime schrijft die
  tabel niet, en productieschrijfacties zijn niet geautoriseerd.

---

### Mean-Reversion entry- en uitvoeringsbeveiliging (2026-12-11)

De bestaande `3.1.0-meanrev-15m` blijft dezelfde strategy en versie; dit is
paper trading en er wordt geen parallelle variant toegevoegd.

- Een BUY vereist nu naast RSI(14) onder 30 en bovengemiddeld volume ook een
  stijgende RSI en een gesloten 15m-candle die boven de high van de vorige
  gesloten candle sluit. De extra bevestiging voorkomt dat alleen oversold
  RSI plus verkoopvolume een BUY vormt.
- Marktdata moet bij signaalvorming en uitvoering maximaal 15 seconden oud
  zijn. De runtime ververst alle watched-market snapshots opnieuw na AI-analyse
  en direct voor paper execution; uitvoeringscontrole blijft fail-closed.
- Omdat paper fills direct worden uitgevoerd, gebruikt Mean Reversion nu de
  bestaande 0,25% taker fee in plaats van een niet-gemodelde maker fee. Het
  exitbeleid haalt de feitelijke entry-fee uit de BUY-ledgerregel, zodat reeds
  open posities met de historische 0,15% aanname hun bestaande stopberekening
  behouden.
- Geen stop-, slippage-, risicobudget- of exitmonitorregels zijn verruimd.
  Ontbrekende 1m-bars blijven expliciet als gaps zichtbaar; vertraagde
  stopverwerking kan nog steeds een slechtere gesimuleerde fill geven.
- De gerichte lokale tests voor strategie, uitvoering, exitbeleid, runtime en
  repository zijn geslaagd (130/130). Pi-rollout en productievalidatie blijven
  operator-beheerd; dit resultaat toont geen winstgevendheid aan.

De code en tests zijn lokaal aangepast; Pi-rollout en live verificatie zijn
niet uitgevoerd. De wijziging bewijst geen winstgevendheid.

---

### Confidencebeleid afgestemd op de projectregel (2026-12-11)

- De paper executor handhaaft nu de projectregel van minimaal 70 confidence
  voor BUY. Ontbrekende, ongeldige of buiten 0-100 vallende waarden worden
  fail-closed als `LOW_CONFIDENCE` geaudit. SELL blijft beschikbaar om posities
  te sluiten.
- Het historische voorstel om de drempel naar 67 te verlagen is geen actief
  Raspberry Pi-experiment. Er is geen wijziging aan AI-confidenceberekening
  of aan bestaande strategie-signalen gedaan.
- De huidige v3-strategiecode kent directionele signalen confidence 100 toe.
  De gate handhaaft daarmee de regel, maar rangschikt de signalen niet en
  levert op zichzelf geen kwaliteitsfilter op.
- Bestaande resultaten ondersteunen geen lagere drempel of nieuwe
  confidenceformule. Zie
  [confidence-, filter- en exitbewijs](./reports/CONFIDENCE_FILTER_EXIT_EVIDENCE_REVIEW_2026-12-11.md).

Dit is een lokale codewijziging. Pi-rollout en productievalidatie zijn niet
uitgevoerd.

---

### Historische analysecontext en reproduceerbaarheid (Phase 8.21)

**Status:** lokaal geïmplementeerd; Pi-migratie en runtime-rollout zijn niet
uitgevoerd.

Deze wijziging past geen entry-, exit-, sizing-, fee-, slippage- of
risicoregels aan. Ze registreert per analyse-run een unieke ID, de actieve
strategieversies en een SHA-256-fingerprint van de strategie- en
uitvoeringsbronnen. Beslissingen en BUY/SELL-uitvoeringspogingen leggen hun
marktprijs, snapshot-tijd en bid/ask vast indien beschikbaar; ook afgewezen
pogingen worden geaudit. De koppeltabel behoudt meerdere identieke
deterministische beslissingen over runs heen. 1m- en andere intervalgaps
worden als expliciete tijdsbereiken met bekende oorzaak of `NULL` geregistreerd
en opnieuw opgehaald; exit-evaluaties bewaren ook `NO_ACTION` en `SKIPPED`.

Deze context kan latere vergelijking van de drie strategieën ondersteunen,
maar levert geen tickdata, geen exacte prijsvolgorde binnen een candle en geen
bewijs van een strategie-edge. Zie de [Phase 8.21-implementatierapportage](./reports/PHASE_8_21_HISTORICAL_ANALYSIS_CONTEXT_REPORT.md).

---

### Experiment: Mean-Reversion 15m (v3.1.0)

### Strategy / Version

- `3.1.0-meanrev-15m`

### Rules

- Read enabled markets from `AI_Crypto_Bot_Watched_Markets`; do not apply the
  shared 20-day turnover, stablecoin, or long-term trend filters.
- Require fresh snapshot turnover `price × volume > €500,000`, midpoint spread
  below 0.15%, and 21 or more contiguous closed 15m candles.
- Enter when Wilder RSI(14) is below 30, the latest candle volume is strictly
  above the previous 20-candle average, RSI is rising, and the latest closed
  candle closes above the previous closed candle's high.
- Market snapshots must be no older than 15 seconds at signal creation or
  paper execution; the runtime refreshes snapshots after analysis immediately
  before execution.
- The existing 1m exit monitor uses a -0.6% hard price stop and arms a
  high-water trailing stop at +0.7%, trailing by 0.25%. No 4h ATR or generic
  partial-profit exit applies.
- Use a separate €900 allocation, two open positions, €450 maximum entry
  notional per position, and a 30-minute per-coin mean-reversion cooldown.
  Other strategies retain seven combined slots and €1,100 allocation; one
  position per market and the nine-position system cap remain.
- Use the existing 0.25% taker fee for immediate simulated entry and exit fills,
  plus existing 0.10% adverse slippage per side. No limit-order lifecycle or
  queue modeling is used.
- Preserve the EMA, Donchian, and XSMOM rules.

### Status and Limitations

The operator reports the strategy code is on the Pi and Phase 8.24 was
applied; shared `psql` output verified both exit reasons in the constraint.
The runtime's active state and post-update behavior are not independently
confirmed. A one-time historical screen was negative and is not a robust
backtest: current market eligibility is used historically, historical spread
data is unavailable, minute candles do not reveal intra-candle order, and
entries without a modeled exit in the finite window are omitted. See the
[one-time report](reports/REPORT_3.1.0_MEANREV.md).

### Experiment: Faster Shared-Portfolio Strategies (v3.1)

### Strategy / Versions

- `3.1.0-ema-1h`
- `3.1.0-donchian-1h`
- `3.1.0-xsmom-daily`

### Change Date

2026-12-02

### Changes

- Move EMA(12/26) and Donchian-55 entries/exits to closed 1h candles while
  retaining volume and daily BTC/ETH regime filters.
- Rebalance cross-sectional momentum at least 24 hours after an executed XSMOM
  trade using 3d/7d returns; enter the top five, hold ranks 1-8, and exit at
  rank 9 or worse.
- Keep all position, portfolio, cooldown, fee/slippage, drawdown, emergency,
  and exit controls unchanged. Count legacy v3.0 positions against the same
  three-position strategy-family limit.
- Preserve existing v3.0 positions for automatic risk exits only; no new v3.0
  AI decisions are generated.
- Add Phase 8.20 to expose both v3.0 and v3.1 versions through the
  multi-SELL-aggregating forward-metrics view.

### XSMOM overextension paper trial (v3.1.1)

**Change date:** 2026-12-09

- Replace new XSMOM entries with `3.1.1-xsmom-daily`; retain
  `3.1.0-xsmom-daily` for existing positions and their original exit policy.
- Block only new top-five entries when the positive 3-day return is strictly
  above 40%. The original 30% cap would have blocked a known +32.28% winner,
  so it was raised before any `3.1.1` decisions were recorded.
  Ranking, daily rebalance, top-eight holds, exits, fees, sizing, and other
  strategies are unchanged.
- In the read-only historical sample, the >40%-return cohort contained one
  hard-stop loss (-€10.0225), while the <=40% cohort contained ten positions,
  four winners, and net -€28.7775. The 40% threshold was selected after
  inspecting this small sample; preserving its observed winners is not
  evidence of future winner preservation or profitability. This remains an
  exploratory paper trial, not a backtest result.
- Phase 8.25 registers the new strategy version in the forward-metrics view.
  The operator reports that the code is on the Pi and Phase 8.25 was applied;
  shared `psql` output verified the metrics row. Active runtime state and
  prospective results are not independently confirmed.

### Runtime data sources

The active v3.1 strategy definitions are code-defined in
`raspberry-pi/src/services/paper-strategy-engine.mjs`; the signal engine does
not load them from `AI_Crypto_Bot_Strategies`.

- `AI_Crypto_Bot_Watched_Markets` supplies the enabled market universe.
- `AI_Crypto_Bot_Market_Data` supplies the fresh market snapshot required for
  eligibility.
- `AI_Crypto_Bot_Candles` supplies closed candles. The original three strategy
  versions require fresh 1h and 1d history: EMA and Donchian signals use 1h
  candles; EMA also checks the daily EMA50, Donchian uses BTC/ETH daily EMA50
  regimes, and XSMOM ranks 1d close returns over 3d and 7d. Local
  `3.1.0-meanrev-15m` uses fresh contiguous 15m candles and does not inherit
  these long-history eligibility filters.
- `AI_Crypto_Bot_Portfolios` and `AI_Crypto_Bot_Positions` provide the shared
  paper portfolio and open-position context. `AI_Crypto_Bot_Trades` provides
  the last XSMOM trade time for its daily rebalance and stores executions.
- `AI_Crypto_Bot_AI_Decisions` stores strategy signals and versions.
  `AI_Crypto_Bot_Paper_Execution_Audit` stores evaluated execution outcomes.
  The paper executor also reads and updates the portfolio, positions, and
  trades.
- Exit monitoring is separate from signal generation: it reads 1m candles
  for all positions and 4h candles for ATR-based stops on the original
  strategies from `AI_Crypto_Bot_Candles`.

### Reason and Hypothesis

The original 4h/daily signals and three-day XSMOM rebalance cadence were too
slow to reasonably expect 30 closed positions per strategy in four weeks.
Shorter signal intervals and daily cross-sectional rebalance should create
more opportunities without relaxing risk gates. Higher frequency is only a
hypothesis; additional turnover can lose to fees, slippage, and spread.

### Monitoring and Success Criteria

Keep the existing four-week review and 30-closed-position-per-strategy target.
Measure signal count, executed entries, reason-coded blocks, closed-position
count, trades/day, net expectancy and profit factor after costs, drawdown, and
average holding time. Do not count individual partial SELL ledger rows as
separate closed-position observations.

The Analytics page now presents these funnel stages by strategy version using
the existing decision and execution-audit history. BUY decisions are stored
signals, not unique opportunities; attempts and decisions use their respective
event timestamps. Closed positions are deduplicated by position ID using SELL
trade time, and open positions show the current count. Global/per-strategy
position-cap blocks are separated from one-position-per-market blocks. Global
skips before decision-level evaluation are not available in the audit funnel.
The code change is local and is not yet a production measurement.

### Results

The operator reports v3.1 deployed on the Pi and Phase 8.20 applied. The
operator-shared `AI_Crypto_Bot_Strategy_Forward_Metrics` query returned all
three v3.1 versions, each with zero closed positions at that check; the
v3.0 XSMOM row had two. The displayed 11.79 trades/day for those two v3.0
closures is based on too little history to represent a stable rate. The
operator reports V2.1 generated almost no trades in the preceding week, which
motivated this frequency experiment; no comparable v3.1 rate has yet been
measured. No backtest or profitability claim is made, and the exact running
Pi build has not been independently fingerprinted.

---

### Experiment: Shared-Portfolio Strategy Search (v3)

### Strategy / Versions

- `3.0.0-ema-4h`
- `3.0.0-donchian-regime`
- `3.0.0-xsmom-slow`

### Change Date

2026-12-02

### Changes

- Generate 4h EMA(12/26), BTC/ETH-regime-filtered Donchian-55, and slow 7d/14d
  cross-sectional momentum decisions independently for the same enabled
  watched-market universe.
- Exclude stablecoin bases, stale/incomplete data, and markets whose median
  20-day daily turnover is below €100,000.
- Execute in EMA → Donchian → XSMOM order using the existing single portfolio;
  limit to nine total positions, three per strategy, one per market, and a
  one-hour market cooldown.
- Remove the V2.1 confidence and daily/hourly-alignment execution gates while
  retaining position sizing, drawdown and emergency controls.
- Use a 5% modeled net-loss stop, 1m closed-candle-low evaluation during the
  existing cycle, and 2.5 × closed 4h ATR trailing exits for EMA/Donchian.
- Persist strategy version on decisions, positions and trades; expose shared
  portfolio drawdown and per-strategy trade metrics through the Phase 8.18
  view.

### Reason and Hypothesis

The prior public-data screen did not show a robust edge: the expanded
cross-sectional test result was negative, Donchian lost across the tested
segments, and EMA's positive nominal test segment had only three trades.
These candidates are therefore experiments for prospective shared-portfolio
paper observation, not validated or expected profitable strategies. The
frequency objective is a measured outcome, not a reason to weaken risk limits.

### Monitoring and Success Criteria

First review after four weeks and at least 30 closed trades per strategy. Below
30 trades is “too little frequency,” not success/failure. Each strategy must
show net expectancy > 0 and PF > 1.2; the shared portfolio must remain below
15% maximum drawdown. Record costs, gross return versus modeled 0.70%
round-trip costs, trades/day, market/time-block distribution, and trade count.
Bear-market cash is valid behavior. Shared cash, slots and drawdown controls
make strategy attribution imperfect. If a candidate fails, replace its
hypothesis rather than tuning it on the same observations.

### Results

Not validated. The operator reports pulling the v3 code to the Pi, verifying
the pre-reset backup, resetting the paper history, applying Phase 8.18, and
starting the runtime. The 1d ingestion pass was partial (99/101 markets
refreshed; 14,685 candles persisted; IQ-EUR and IKA-EUR lacked market data).
A read-only query through the tunnel confirmed the first runtime cycle: four
XSMOM BUY decisions, three executed and one XPL-EUR BUY skipped with
`STRATEGY_POSITION_LIMIT`. XPL ranked 2 and ALGO ranked 4, but ALGO executed
because same-priority decisions are ordered alphabetically rather than by
momentum rank. The local latest-decision query has since been corrected to
order XSMOM BUYs by ascending rank before the per-strategy position cap, and a
focused regression test passes. The operator later reported this correction
deployed; its production allocation effect has not been independently
measured. The three first-cycle trades establish runtime execution only, not
profitability; see the [first-cycle report](reports/new_strategy_2026-12-02.md).

### XSMOM profit-protection follow-up

A local paper-exit update keeps the existing 5% modeled net-loss stop until
estimated net profit reaches 0.5% of entry cost. It then locks at least 0.25%
estimated net profit and ratchets with the high-water price at 1.5 × closed 4h
ATR. It checks valid 1m candles across missing bars and uses a fresh current
mark instead of a historical candle fill when an exit trigger is more than one
runtime cycle late. If the mark is stale, it defers and retains the exit
cursor. Persisted high-water and stop values include existing open XSMOM
positions. A later read-only Pi query recorded an automatic XSMOM ATR exit,
but did not identify its exact runtime build. The operator later reported this
exit follow-up deployed; the exact running build remains unverified, and the
policy does not guarantee profitability through gaps.

See the [implementation report](reports/new_strategy_2026-12-02.md) and
[limited public-data screen](reports/strategy_search_2026-12-02.md).

### EMA/Donchian profit-giveback follow-up (exit policy V3_3_1)

**Change date:** 2026-12-09

- For active `3.1.0-ema-1h` and `3.1.0-donchian-1h` positions, activate
  profit protection at +0.5% estimated net profit and protect at least +0.25%
  estimated net profit. Keep their existing 2.5 × closed 4h ATR trail and use
  whichever stop is higher.
- Activate only from a newly processed 1m candle or a fresh market mark. Do
  not use an old persisted high-water value by itself to arm the new rule.
  Ignore stale fallback marks for activating or triggering this profit floor;
  an already persisted stop at or above the floor remains active.
- Preserve the 5% modeled net-loss stop, the +1% partial-profit take, legacy
  `3.0.0-*` behavior, and existing XSMOM +0.5%/+0.25%/1.5 × ATR behavior.
- No schema, migration, scheduler, or database changes. The implementation is
  local only; Pi deployment and production outcomes have not been verified.

The read-only loss review found EMA winners-giveback cases, including ELSA-EUR
and ICNT-EUR, while available XSMOM records showed a distinct activation and
1m-candle freshness problem. The change addresses the missing EMA/Donchian
minimum-net floor without imposing the XSMOM policy on all strategies. Small
samples, missed candles, fees, and fill delay mean this is a reversible paper
experiment, not evidence of improved profitability. Details and data
limitations are in the [profit-giveback review](reports/EMA_DONCHIAN_PROFIT_GIVEBACK_REVIEW_2026-12-09.md).

### Eenmalige gedeeltelijke winstneming (uitgerold volgens operator)

De paper executor is uitgebreid voor alle drie de v3-strategieën: eenmaal 50%
van de resterende hoeveelheid verkopen bij +1,0% geschatte netto-opbrengst na
gemodelleerde exitkosten. Binnen hetzelfde candlepad krijgen stop-exits
voorrang; een vertraagde trigger wordt alleen uitgevoerd bij een verse huidige
marktprijs die de target nog haalt. De overige hoeveelheid blijft open onder
de bestaande strategie-exits. Phase 8.19 maakt meerdere SELL-legs per positie
mogelijk en telt die samen als één gesloten positie in de forward-metrics-view.
De operator meldt runtime en migration uitgerold; een read-only productiecheck
bevestigt de databaseconstraint, indexen en metrics-view. Er is nog geen
`PARTIAL_PROFIT_TAKE`-trade waargenomen, dus de trigger is nog niet gevalideerd
op productie-uitvoering of marktresultaten. De bestaande vijfminutencyclus
blijft ongewijzigd.

---

### Experiment: Volume + Positive Momentum Entry Filter

### Strategy / Version

Deterministic Technical Analysis V2 — `2.1.0` (paper-only entry-selection experiment)

### Change Date

2026-11-19

### Changes

- Keep every existing BUY condition and require 1d momentum > 0.
- Require the existing 1h volume confirmation score `clamp(hourlyVolumeRatio - 0.5, 0, 1)` to be >= 0.25.
- Convert an otherwise qualifying BUY to HOLD when either filter fails and store `LOW_DAILY_MOMENTUM` and/or `LOW_VOLUME_SCORE` in the AI decision reason for later measurement.
- Do not change confidence scoring or threshold, EMA/trend/alignment/RSI calculations, the paper executor, risk controls, exits, scheduler, or database schema.
- Clarification: daily/hourly alignment is not a hard condition for generating the AI BUY decision; it contributes to Market Strength and confidence. The paper executor separately requires explicit alignment before it opens a position.

### Reason and Hypothesis

The analysis of 14 closed trades found 7 winners and 7 losers, a 50.0% winrate, +€4.15 average win, -€10.06 average loss, and -€2.95 expectancy. All four executed trades with 1d momentum <= 0 were losses. Higher hourly volume-score groups performed better descriptively. Applying both fixed filters to the same in-sample trades retained 6 closed trades (5 wins, 1 loss), with 83.3% winrate, +€2.07 expectancy and +€12.43 total net P&L. The experiment tests whether these signals generalize; the six-trade subset is small and is not validation evidence.

### Monitoring and Success Criteria

Track executed BUYs, each filter's rejected candidate count, winrate, expectancy, profit factor, average winner, average loser, and max drawdown. Compare new prospective paper results with the historical 50.0% winrate and -€2.95 expectancy; success also requires higher profit factor and no material drawdown deterioration.

### Results

Prospective performance remains unproven. The operator reports deploying V2.1.0 to the Pi, and production decision rows tagged `2.1.0` were observed in the database. The running binary/build identity has not been independently verified in this documentation update.

Implementation and validation details: [Volume + Positive Momentum Entry Filter Experiment](reports/VOLUME_POSITIVE_MOMENTUM_ENTRY_FILTER_EXPERIMENT.md). Broader findings and limitations are in the [November 2026 strategy architecture findings](reports/STRATEGY_ARCHITECTURE_FINDINGS_2026-11.md).

---

### Strategy

V2 Daily-EMA-led paper strategy — misalignment and volatility research adjustment

### Version

Engine identifier remains `2.0.0`; this is a paper-only research adjustment.

### Change Date

2026-11-16

### Changes

- Subtract 20 points from Market Strength and confidence when the 1h and 1d trends do not establish the same non-sideways direction.
- Preserve the existing ATR-based volatility classification and average calculation, capped at five confidence points.
- Keep the AI signal floor at 65, paper executor BUY threshold at 70, and all execution/risk rules unchanged.

### Reason

The preceding signal analysis found frequent timeframe-disagreement noise and a volatility penalty that could disproportionately suppress some markets. A user-provided ~24-hour stateful replay indicated more paper trades and traded markets with lower realized loss and drawdown under the proposed settings. That replay is limited historical evidence, not a profitability claim.

### Expected Impact

- Reduce the directional strength and confidence of misaligned signals.
- Limit the maximum average volatility deduction to five points while retaining ATR-based classification.
- Keep the executor's explicit alignment gate and all position, cooldown, sizing, drawdown, emergency, and exit protections. This execution-time alignment check is separate from AI BUY generation, where alignment affects score/confidence but is not a hard gate.

### Results

The reported replay comparison was 2 BUY / 1 SELL across one market (CAP-EUR), realized P&L -€10.48 and max drawdown 1.017% for the prior configuration, versus 5 BUY / 3 SELL across two markets (CAP-EUR and MEGA-EUR), realized P&L -€2.65 and max drawdown 0.887% for the proposed configuration. These user-provided figures have not been independently reproduced against this implementation. Re-evaluate with a fresh stateful replay; track executed trades, unique markets, realized P&L, maximum drawdown, rejected-signal reasons, and volatility/misalignment distributions.

---

## Template

### Strategy

Naam strategie

### Version

v1.0

### Change Date

YYYY-MM-DD

### Changes

- wijziging 1
- wijziging 2

### Reason

Waarom werd de wijziging gedaan.

### Expected Impact

Verwachte verbetering.

### Results

Wordt na evaluatie ingevuld.
