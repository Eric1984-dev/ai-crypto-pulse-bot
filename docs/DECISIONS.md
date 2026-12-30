# Architecture Decisions

Dit document bevat belangrijke architecturale beslissingen.

---

## 2026-12-14

### Code van gestopte strategieën verwijderen, database behouden

Besluit:

Verwijder de analyzers, Risk Manager-regels en exits van alle gestopte paper-
strategieën. Alleen Crash Rebound 1h, Deep Dip 15m en Trend Pullback 1h blijven.
Het exitbeleid wordt `POSITION_EXIT_POLICY_V4_0_0` met alleen een harde stop per
strategie. De versienamen blijven in `LEGACY_PAPER_STRATEGIES`; een positie van
een gestopte versie krijgt alleen de 5%-stop.

Behoud de databaseobjecten (rebalance-tabel, scalperkolommen, oude exitredenen,
metrics-rijen) en de dashboardlabels voor oude redencodes. Afgewezen en gestopte
strategieën staan met hun cijfers in `docs/STRATEGY_RESEARCH_REGISTER.md`.

Reden:

De oude code liep niet meer, maar maakte de Risk Manager en het exitbeleid
moeilijk te lezen en te testen. Het verwijderen van tabellen of constraints vraagt
een migratie en kan historische exports breken; dat levert nu niets op. Het
register voorkomt dat afgewezen ideeën opnieuw onderzocht worden.

Status:

Lokaal geïmplementeerd. Een replay voor en na gaf identieke beslissingen; de
backendsuite slaagt op één al bestaande fout na. Niet gecommit of gedeployed.

---

## 2026-12-09

### Winstvloer voor snelle EMA- en Donchian-posities

Besluit:

Breid lokaal het bestaande paper-exitbeleid uit voor `3.1.0-ema-1h` en
`3.1.0-donchian-1h`: activeer winstbescherming bij +0,5% geschatte netto-
winst en bescherm minimaal +0,25% geschatte netto-winst. Behoud de 2,5 ×
gesloten 4h-ATR-trail en kies de hoogste stop. XSMOM, legacyversies, de
eenmalige +1%-deelwinst, entryregels en database blijven ongewijzigd.

De nieuwe vloer mag alleen activeren op een nieuw verwerkte 1m-candle of een
verse marktmark. Een oude high-waterwaarde alleen activeert hem niet; een
bestaande opgeslagen stop die de vloer al bereikt blijft actief. Een stale
fallback-mark mag de vloer niet activeren of uitvoeren.

Reden:

De read-only analyse vond EMA-posities die eerst winst lieten zien en later
met verlies sloten. De bestaande EMA/Donchian-exits hadden geen minimale
netto-winstvloer, terwijl XSMOM die al wel heeft. De beperkte wijziging richt
zich daarom op de ontbrekende bescherming in deze twee 3.1-strategieën; de
kleine steekproef bewijst geen winstgevendheid.

Status:

Beleid V3_3_1 is lokaal geïmplementeerd en gericht getest. Er zijn geen
databasewrites, migraties of deployments uitgevoerd; Pi-runtime en
prospectieve resultaten zijn niet bevestigd. Zie het
[profit-givebackrapport](./reports/EMA_DONCHIAN_PROFIT_GIVEBACK_REVIEW_2026-12-09.md).

---

## 2026-12-02

### Eén gedeelde portefeuille voor drie v3 paper-experimenten

Besluit:

Vervang lokaal de V2.1-signaalgenerator door drie afzonderlijk gelabelde
signaalbronnen die één en dezelfde paper-portefeuille gebruiken:

- `3.0.0-ema-4h`: 4h EMA(12/26)-cross omhoog, volumeconfirmatie en daily close
  boven EMA50; exit bij cross omlaag, 2,5 × 4h ATR-trail of 5%-nettoverliesstop.
- `3.0.0-donchian-regime`: 4h Donchian-55-breakout alleen als BTC-EUR en
  ETH-EUR boven hun daily EMA50 staan; exit bij regime-uitval, close onder
  voorafgaande 20-bar-low, ATR-trail of verlieslimiet.
- `3.0.0-xsmom-slow`: positieve 7d/14d cross-sectionele momentumranking,
  top vijf voor entries, top tien voor hysterese-exits, met minimaal drie
  dagen tussen uitgevoerde herwegingen.

Gedeelde cash en risicoregels:

- Eén portfolio van €2.000 na de handmatige reset; geen aparte cash-ledgers.
- Maximaal negen open posities totaal, drie per strategie en één per markt.
- Eén uur markt-cooldown; uitvoering in de vaste volgorde EMA, Donchian,
  XSMOM.
- Sluit stablecoins uit; vereis mediane 20-daagse turnover van minstens
  €100.000 en verse, gesloten 4h/1d-candles.
- Behoud 10%-positiegrootte, daily/portfolio drawdown-rem,
  emergency-controls, 0,25% fee en 0,10% slippage per kant.
- Verwijder de V2.1 confidence- en timeframe-alignment-entrygates. Confidence
  blijft alleen een opgeslagen informatieve waarde en is geen gekalibreerde
  winstkans.
- Gebruik voor exits 1m-candle high/low-controle binnen de bestaande
  vijfminutencyclus, de fee/slippage-gemodelleerde 5%-nettoverliesstop, de
  strategie-specifieke regels hierboven en één 50%-partial sale bij +1,0%
  geschatte netto-winst per strategie. De resterende helft blijft onder de
  bestaande exits; dit is geen volledige vaste take-profit.

Evaluatie vooraf vastgelegd:

- Eerste oordeel na minimaal vier weken én 30 gesloten trades per strategie.
  Onder 30 trades betekent “te weinig frequentie”, niet succes of falen.
- Per strategie: netto expectancy > 0 en profit factor > 1,2.
- Gehele gedeelde portefeuille: maximale drawdown < 15%.
- Cash blijven tijdens een bearish regime is een geldig resultaat, geen bug.
- Attributie per strategie blijft onzuiver door gedeelde cash, positieslots en
  portfolio drawdown-rem. Bij falen wordt een nieuwe hypothese getest; geen
  parameter-tuning op dezelfde observaties.

Status:

De operator rapporteert dat de code naar de Pi is gehaald, de pre-reset-backup
is gecontroleerd, de paperhistorie is gereset, Phase 8.18 is toegepast en de
runtime is gestart. De gedeelde uitvoer toont een initiële analyse met 303
opgeslagen beslissingen; een read-only tunnelquery bevestigde vervolgens dat
vier XSMOM BUY-signalen drie uitgevoerde paper buys en één
`STRATEGY_POSITION_LIMIT`-skip opleverden. De strategiecap werd bereikt voordat
de sterkste ranking was uitgevoerd: rank 2 XPL-EUR werd overgeslagen en rank 4
ALGO-EUR geopend, doordat de executor alfabetisch op symbool ordende. De
operator meldt de latere rank-order-correctie uitgerold; de productie-impact
is nog niet onafhankelijk gemeten. De actuele waarde van
`ENABLE_LIVE_TRADING=false` is niet bevestigd. Geen hypothese heeft bewezen
positieve netto-expectancy.

### V3.1 hogere signaalfrequentie in paper

Besluit:

Vervang lokaal de nieuwe v3.0 entries door drie sneller reagerende,
afzonderlijk versiebeheerbare paperstrategieën:

- `3.1.0-ema-1h`: EMA(12/26)-cross op gesloten 1h-candles met volume- en
  daily-EMA50-confirmatie.
- `3.1.0-donchian-1h`: Donchian-55 op 1h-candles, met BTC/ETH daily-EMA50-
  regimefilter.
- `3.1.0-xsmom-daily`: cross-sectionele ranking op positieve 3d/7d returns,
  top vijf voor entries, exit onder rank acht en dagelijks herwegen.

**2026-12-09 — XSMOM overextension paper trial**

Voeg `3.1.1-xsmom-daily` toe als opvolgende, omkeerbare paper-versie.
Blokkeer alleen nieuwe entries waarvan het positieve 3-daagse rendement
strikt boven 40% ligt; behoud ranking, exits, positiegrootte en alle overige
strategieën. De oorspronkelijke 30%-grens zou een bekende winnaar met 32,28%
3-daags rendement hebben geblokkeerd.
Behoud `3.1.0-xsmom-daily` als herkenbare legacy-versie voor open posities.
De read-only steekproef van 11 gesloten XSMOM-posities bevatte één >40%-trade,
een verlieslatende hard stop (-€10,0225), en tien <=40%-trades met vier
winnaars maar samen -€28,7775. Omdat de grens achteraf op deze kleine sample
is afgestemd, is dit een exploratieve paperhypothese, geen bewezen verbetering
of garantie dat toekomstige winnaars behouden blijven.

Behoud de bestaande 10%-positiegrootte, maximaal negen open posities, maximaal
drie posities per strategie-familie (ook over oude/nieuwe versies), één positie
per markt, markt-cooldown, drawdown-remmen, emergency-stop, kostenmodel en
vijfminutencyclus. Nieuwe strategieversies gebruiken hetzelfde 4h-ATR-
gebaseerde uitstapbeleid; de code maakt de strategie niet kunstmatig actiever
door risico- of datacontroles te versoepelen.

Open v3.0-posities blijven geldig en tellen mee voor de familielimiet, maar
krijgen geen nieuwe v3.0 AI-besluiten. Ze blijven onder de bestaande
automatische verliesstop, ATR-trail en gedeeltelijke winstneming; de oude
signaalgestuurde EMA/Donchian/XSMOM-uitstappen worden niet meer gegenereerd.
Dit voorkomt een portfolio-reset of herschrijven van historische trades.

Status:

De operator rapporteert dat de Pi-checkout de nieuwe XSMOM-code bevat en dat
Phase 8.24 en 8.25 zijn toegepast. Gedeelde `psql`-uitvoer bevestigde beide
mean-reversion exit-redenen in de trade constraint en één
`3.1.1-xsmom-daily`-rij in de metrics-view. De actieve runtime-status en de
eerste post-update analyse zijn niet onafhankelijk bevestigd. Een latere
read-only controle vond geen `3.1.1`-beslissingen; de laatste opgeslagen
analyse-run gebruikte nog `3.1.0-xsmom-daily`. De gecorrigeerde 40%-grens
behoudt alle vier winnaars in de historische sample, maar de overige tien
trades blijven samen negatief; dit bewijst geen edge. De vierweken/
30-gesloten-posities-evaluatie blijft een meetdoel, geen gegarandeerde
tradefrequentie of winstverwachting.

### `3.1.0-meanrev-15m` paperstrategie

Besluit:

Voeg naast EMA, Donchian en XSMOM een vierde, afzonderlijk versiebeheerbare
paperstrategie toe. Gebruik alle ingeschakelde watched markets zonder 50-daagse
trend- of stablecoinfilter, maar eis actuele 24u-turnover boven €500.000,
spread onder 0,15%, ten minste 21 aaneengesloten gesloten 15m-candles,
Wilder RSI(14) < 30 en huidig volume boven het gemiddelde van de vorige
20 candles.

Reserveer binnen de bestaande €2.000-paperportfolio €900 en twee posities van
maximaal €450 voor mean reversion. De overige strategieën delen maximaal
€1.100 en zeven posities; de negen totale positieslimiet, één positie per
markt, drawdown-remmen en emergency controls blijven gelden. Mean reversion
heeft een eigen 30-minuten cooldown per coin; de reguliere strategieën houden
hun bestaande cooldown. Een bestaande positie in dezelfde markt blijft
blokkerend. Mean-reversion entries blijven directe paper fills met een
0,15%-makerfee-aanname, niet persistente limit orders.

Gebruik het bestaande 1m-exitmonitorpad: hard stop -0,6% vanaf de gesimuleerde
entry fill; trailing take profit activeert op +0,7% en ratchet 0,25% onder de
hoogste prijs. Exits houden de bestaande 0,25%-takerfee en 0,10%-slippage
aanname. Pas geen regels van EMA, Donchian of XSMOM aan. Bouw geen
backtestmodule, aanbevelingshistorie of dashboardkoppeling.

Status:

De operator rapporteert dat de strategiecode op de Pi staat en Phase 8.24 is
toegepast. Gedeelde `psql`-uitvoer bevestigde beide nieuwe exit-reasons in de
constraint. De runtime-service-status en forward-resultaten zijn niet
onafhankelijk bevestigd. De eenmalige historische screen was negatief en heeft
duidelijke selectie- en 1m-candlebeperkingen; zie het
[mean-reversionrapport](./reports/REPORT_3.1.0_MEANREV.md).

### Eenmalige gedeeltelijke winstneming

Besluit:

Voor elk van de drie v3-strategieën verkoopt de paper executor eenmaal 50% van
de resterende positie wanneer de geschatte netto-opbrengst, na gemodelleerde
fee en slippage, minstens 1,0% boven de resterende kostbasis ligt. De andere
helft blijft open en behoudt de bestaande stop- en strategie-exits.

Reden:

Dit is een begrensde paper-experimentregel om een deel van een open winst te
realiseren zonder de gehele positie voortijdig te sluiten. Het beschermt niet
tegen koersgaps, de vijfminutencyclus of fills die slechter zijn dan het model.

Randvoorwaarden:

- De partial sale krijgt een eigen SELL-ledgerregel en vermindert de open
  positiehoeveelheid; een latere volledige sluiting maakt een tweede SELL aan.
- Phase 8.19 is volgens de operator uitgerold. De read-only productiecontrole
  bevestigt de nieuwe execution-reason constraint, indexen en forward-metrics
  view; er is nog geen `PARTIAL_PROFIT_TAKE`-trade waargenomen.
- De runtime blijft vijfminutencycli gebruiken. Er is geen aparte exit-scheduler
  of bewijs van Pi-headroom voor een volledige cyclus per minuut.

Status:

De operator meldt dat runtime en migration zijn uitgerold. De database-schema-
contracten zijn read-only bevestigd; er is nog geen partial-profit-trigger
waargenomen en de regel is niet op prestaties gevalideerd.

---

## 2026-10-31

### Phase 02 Authentication

Besluit:

Gebruik Supabase Auth JS session persistence voor accountstromen en een server-geverifieerde HttpOnly cookie met Vercel rewrites voor beschermde HTML-pagina's.

Reden:

- Browser sessies blijven bestaan tussen pagina's en refreshes
- Vercel levert beschermde pagina-inhoud niet aan zonder geldige Supabase sessie
- De public anon key is de enige Supabase sleutel die naar de browser wordt gestuurd

Status:

Accepted

---

## 2026-10-31

### Phase 01 Project Setup

Besluit:

Gebruik statische HTML, CSS en JavaScript met Node.js' ingebouwde `node:test` en projectvalidatie; voeg geen frontendframework of runtime dependency toe.

Reden:

- Past bij de afgesproken technologie-stack
- Houdt de Vercel-deployment zonder frontend-buildtool eenvoudig
- Maakt projectchecks uitvoerbaar zonder package-installatie

Status:

Accepted

---

## 2026-10-31

### Frontend

Besluit:

Gebruik HTML, CSS en JavaScript.

Reden:

- Eenvoudige Vercel deployment
- Geen buildproces
- Minder complexiteit

Status:

Accepted

---

## 2026-10-31

### Backend

Besluit:

Gebruik Supabase.

Reden:

- Authentication
- PostgreSQL
- Realtime
- Eenvoudige beheerbaarheid

Status:

Accepted

---

## 2026-10-31

### Trading Mode

Besluit:

Start als Paper Trading platform.

Reden:

- Veiligheid
- Testbaarheid
- Strategievalidatie

Status:

Accepted

---

## 2026-10-31

### Agent Brain

Besluit:

Gebruik Three.js.

Reden:

- Visuele feedback
- Duidelijke agent status
- Premium dashboard uitstraling

Status:

Accepted

---

## 2026-12-19

### Emergency control, capital share and clean live view

Besluit:

- Stop all trading blocks new positions for every strategy (paper and live) but lets data collection and the exits of open positions continue; Sell all stops first and then sells, with a confirmation popup (LIVE also needs the typed phrase SELL ALL).
- The AI Trader may hold 75% / 65% / 55% of the capital in a strong / mixed / weak market so the other strategies keep room; the percentages are fixed in code, not a setting; the position size stays the operator's Trade size setting.
- In live mode the lists that are not tied to a portfolio start at the moment of going live.

Reden:

- The operator wants no new trades at all during a stop, room for the other strategies in their own market, and no paper data in the live view.

Status:

Accepted

---

## 2026-12-29

### Trend Pullback pauses on the market phase only in broad weakness

Besluit:

Trend Pullback opens nothing only while the AI phase is RISK_OFF and at least 70% of the liquid markets are down over 24 h. No earlier phase switch for the AI Trader.

Reden:

Two-year replay +321 EUR against +118 for a pause from 55% (about the old behaviour), with 3 instead of 14 buys on the losing weekend of 2026-12-20. Evidence that it earns more rests on one episode. See docs/reports/MARKET_PHASE_TIMING_RESEARCH_2026-12-29.md.

Status:

Accepted

## AI Trader push size (2026-12-30)

- The experiment push keeps running (no filter improved its trades, see docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md of 2026-12-30), but its buys carry less risk: a separate size in Settings (`PUSH`, default EUR 50). The operator set it to EUR 75 on 2026-12-30 22:18 UTC and raises it when the market is clearly healthy.
- Only buys with the `[experiment pick]` thesis use it; the AI's own buys and the other strategies keep the normal size. In live trading it never exceeds the live trade size (the largest single order). The Risk Manager, the AI capital share and the minimum position size use the same size for these buys.
- Compare results across 2026-12-30 in percent or per euro: earlier push positions were EUR 150 (or the then-set size).

Status:

Accepted
