# Architecture Decisions

Dit document bevat belangrijke architecturale beslissingen.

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

De operator meldt dat het paper-experiment op de Pi is uitgerold en Phase 8.20
is toegepast. De operator-gedeelde metricsquery bevatte alle drie v3.1-versies,
met op dat controlemoment nul gesloten posities per versie. Het exacte
runtime-build is niet onafhankelijk gefingerprint. Niet gebacktest; de
vierweken/30-gesloten-posities-evaluatie blijft een meetdoel, geen
gegarandeerde tradefrequentie of winstverwachting.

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