# Winst beschermen en terugval beperken (2026-12-21)

Aanleiding: de portefeuille stond op 19 december om 11:53 UTC op €2.150 (+€150) en op 21 december op ongeveer €2.050 (+€49). LISTA stond op +12% (hoogste uurclose) en werd rond +1,2% verkocht.
Dit rapport is het bewijs achter de wijzigingen van 21 december. De lijst met open ideeën blijft [AI_TRADER_NEXT_STEPS_2026-12-20.md](AI_TRADER_NEXT_STEPS_2026-12-20.md).
Alleen-lezen onderzoek op de live database (tunnel open) en replays van de echte engine op de candle-archieven; de codewijzigingen staan in git, niet gedeployd. Paper trading. Tijden UTC tenzij anders vermeld.
Documenten gebruikt: `LOSS_AFTER_PROFIT_ANALYSIS_2026-12-21.md`, `AI_TRADER_NEXT_STEPS_2026-12-20.md`, `TREND_PULLBACK_STRATEGY_RESEARCH_2026-12-14.md`, `MARKET_UPTREND_STRATEGY_RESEARCH_2026-12-14.md`, `STRATEGY_RESEARCH_REGISTER.md`, git log tot 2026-12-21 08:46.

## 1. Wat er gebeurde

- Piek €2.150 = €90 gerealiseerde winst plus ongeveer €60 meedrijvende winst op open posities. Tegelijk draaide de markt: de mediaan van de 24-uursverandering van 141 coins ging in 48 uur van +6% naar −4,4%. Een traag weglekken, geen crash.
- Gesloten trades sinds de piek: AI Trader −€43,6 (19 trades, 15 verliezers), Trend Pullback +€9,3 (8 trades, incl. LISTA +€27,7), Deep Dip +€15,7. Samen −€18,5. De open Trend Pullback-posities stonden op ongeveer −€22.
- De €60 meedrijvende winst is nooit vastgelegd: die posities sloten later met verlies of rond nul.
- Echte teruggave na een piek is klein: van 43 AI-trades haalden er 15 een piek boven +5% en geen enkele eindigde onder +2%; vier trades met een piek van 3–4% eindigden onder +1% (samen ongeveer €0). De grote gevallen zijn twee LISTA-trades van Trend Pullback (piek +6% naar +0,7%, en +15,7% naar +1,2%).
- Kopen in een dalende markt kostte meer: 11 trades gekocht terwijl de markt 24 uur onder −2% stond, 10 verliezers, −€29 (4 dagen, één omslag, alleen een aanwijzing).

## 2. Replay van de echte Trend Pullback-engine

Opzet: `research-engine/scripts/trend-pullback/replay-exits.mjs` (de bestaande replay met extra uitstapregels). 153 bewaakte markten (huidige lijst), twee jaar (2024-12-20 tot 2025-12-14 en 2025-12-14 tot 2026-12-15), €150 per positie, 60 posities, 0,25% fee en 0,10% slippage per kant, harde stop 6% op 15-minutenlows. De basislijn komt overeen met het rapport van 14 december: +€150 en +€240, PF 1,68 en 2,15, maximale terugval ongeveer €100 per jaar.

| Variant (benaderd, vloer en trail op 15 minuten) | Winst 2 jaar | Winstpercentage | Max. terugval per jaar |
|---|---|---|---|
| Huidige regels | +€390 | 42 / 47% | €99 / €101 |
| Stop op instap +0,7% na piek +3% | +€337 | 62 / 69% | €98 / €102 |
| Stop op +2% na piek +5% (met +3% → +0,7%) | +€294 | 63 / 70% | €96 / €95 |
| Trail 3% na +6%, 2,5% na +10% | +€330 | 42 / 48% | niet gemeten |
| Max. 5 posities (was 60) | +€228 | 39 / 43% | €81 / €90 |
| Max. 3 posities | +€96 | 37 / 39% | €61 / €86 |

Geen enkele uitstapregel verkleint de terugval van ongeveer €100 per jaar: die komt uit veel gecorreleerde posities die samen verliezen. Alleen minder of kleinere posities verlagen hem, tegen evenveel winst.

Gevalideerd met de echte engine-code (gebouwd op 21 december, replay met elke 15 minuten een engine-cyclus voor de open posities, uitstap tegen de volgende 15-minutenopen):

| Variant | Winst 2 jaar (jaar 1 / jaar 2) | Winstpercentage | Max. terugval per jaar |
|---|---|---|---|
| Alles uit (oud gedrag, reproduceert €150 / €240 exact) | +€390 (150 / 240) | 42 / 47% | €99 / €101 |
| Alleen getrapte trail (3% na +6%, 2,5% na +10%) | +€343 (138 / 205) | 42 / 47% | €97 / €83 |
| Trail plus break-even (+0,7% na +3%) | +€286 (135 / 151) | 41 / 53% | €94 / €77 |
| Trail plus vloer (+2% na +5%) | +€206 (74 / 132) | 53 / 56% | €102 / €84 |
| Alleen vloer (beide stappen) | +€279 (97 / 181) | 49 / 60% | €93 / €100 |
| **Trail plus vloer (beide stappen), nu gebouwd** | **+€241 (87 / 154)** | 49 / 60% | €91 / €74 |

De uitkomsten zijn niet monotoon (de vloer met één stap scoort slechter dan met twee): de volgorde van trades, cooldowns en posities speelt mee. Lees ze als richting, niet als precieze prijs. De volledige regelset geeft ongeveer 38% minder winst af voor een hoger winstpercentage en een iets lagere terugval in jaar 2.

## 3. Wat is gebouwd

1. **Getrapte trail (Trend Pullback).** De 4% meelopende stop op uurcloses wordt 3% zodra de beste uurclose sinds de instap 6% boven de instap ligt en 2,5% vanaf 10%. LISTA van vandaag was dan op +9,6% verkocht in plaats van +1,2%.
2. **Winstvloer (Trend Pullback).** Een SELL-beslissing van de engine op de live bid en de opgeslagen hoogste prijs (`high_water_price`, bijgehouden door de exitmonitor op 1-minutencandles): na een piek van +3% verkoopt hij bij instap +0,7%, na +5% bij instap +2%. Hij wordt elke engine-cyclus (ongeveer elke 5 minuten) gecontroleerd, niet elke minuut, en werkt niet op een verouderde koers. Reden `TREND_PULLBACK_PROFIT_FLOOR` (uitvoering als `AI_DECISION`, dus geen migratie).
3. **Claude kijkt mee (alleen schaduw).** Dezelfde modelaanroep van de AI Trader krijgt de open posities van de andere strategieën (met de eigen regels van die strategie) en geeft per positie HOLD of EXIT. Dat wordt als actie `OBSERVE` in `AI_Crypto_Bot_AI_Trader_Runs.actions` bewaard (geen migratie, geen extra aanroep, geen extra tokens van betekenis) en leidt nooit tot een signaal. Promptversie `2026-12-21-observe`. Meting: `npm run report:observed-exits` (alleen-lezen).

Alle stappen zijn per stap uit te zetten: zet in `TREND_PULLBACK_RULES` de `...FromGainPct` van die stap op 999. De versie van de strategie blijft `3.5.1-trend-pullback`; de wijziging is te herkennen aan de implementatietijd in `docs/OPERATIONS_LOG.md`.

## 4. Waarom Claude de andere strategieën nu niet echt laat verkopen

- Er is geen bewijs, en Claude's oordeel is niet terug te rekenen op oude data. De eerste 15 AI-exits kostten −€18,7; de meting van EXIT en ADJUST staat voor 2026-12-23.
- Aan de instap onderscheidde zijn vertrouwen winnaars niet van verliezers (60,2 tegen 60,7).
- Hij ziet alleen koersen. Een dalende markt ziet hij op dezelfde cijfers als de strategie; een extra "nee" verkoopt waarschijnlijk dezelfde bodems.
- Alle eerder geteste vroege exits verloren geld (zie de afgewezen regels hieronder).

Daarom schaduw: elk oordeel wordt vastgelegd, met koers en strategie. Beslisregel: na minstens 15 EXIT-oordelen op gesloten posities, of twee weken, vergelijkt `report:observed-exits` de uitkomst van het EXIT-oordeel met wat de strategie zelf deed. Alleen bij een duidelijk positief totaal na kosten en een redelijk aantal oordelen komt er een live uitstap, en dan als aparte, begrensde stap met eigen limieten.

## 5. Was de instap van 20 december 23:04 UTC gerechtvaardigd?

Ja volgens de regels. Alle zes gekochte coins (ENA, PUMP, RAY, PEPE, UNI, ARB) hadden een stijging van 9–23% in 7 dagen, uur-RSI 32–38 en daalden; Bitcoin stond op 43.067 tegen een 144-uursgemiddelde van 42.519 (+1,3%). Er waren negen signalen (rank 1–9, ook TAO en LINK) in één uur, omdat 18 coins in een stijgende week tegelijk een dip hadden; zes werden gekocht (TAO stond in de 24-uurs verlieskoeldown na een verliesverkoop van de AI Trader die middag, LINK was bezet door een open AI Trader-positie; dat is afgeleid uit de handelsgegevens, niet uit de uitvoeringslog gecontroleerd). LIGHTER, ETH en AERO volgden later (02:03 en 03:04 UTC) en ALGO om 08:05 UTC.

Historisch (zelfde replay, twee jaar): clusters van 3 of meer gelijktijdige instappen waren juist de beste trades. Jaar 1: 5 gebeurtenissen met 16 trades, +€78 (gemiddeld +€4,89 per trade). Jaar 2: 9 gebeurtenissen met 40 trades, +€218 (twee clusters van 5 of meer: gemiddeld +€10,70). Eén cluster van 4 verloor €26. Het huidige cluster (6 gekochte coins in één uur) past tussen de bestaande clusters (jaar 1 maximaal 4, jaar 2 maximaal 6 en 11).

Gevonden, nog niet gebouwd: de marge van Bitcoin boven zijn 144-uursgemiddelde bij de instap hangt sterk samen met de uitkomst.

| BTC-marge bij instap | Trades jaar 1 | Winst | Trades jaar 2 | Winst |
|---|---|---|---|---|
| onder 1% | 20 | −€4 | 17 | −€56 |
| 1–2% | 28 | +€23 | 13 | +€35 |
| 2–4% | 14 | +€42 | 41 | +€213 |
| 4% of meer | 14 | +€88 | 10 | +€49 |

Instappen met een marge van minder dan 2% leveren over twee jaar −€2 op 78 trades; vanaf 2% +€392 op 79 trades (dus de hele winst met de helft van de trades, zonder de dunne marges zoals vandaag). Het patroon is in beide jaren gelijk, maar de grens is achteraf gekozen: eerst toetsen met de echte engine voordat dit een regel wordt. Staat als C6 in de lijst met open ideeën.

## 6. Verworpen met cijfers (2 jaar, Trend Pullback, niet opnieuw voorstellen)

| Idee | Winst 2 jaar (basis +€390) |
|---|---|
| Harde stop 4% (nu 6%) / 3% | +€195 / +€114 |
| Alle posities dichtdoen als de markt 6u −2% (alles / alleen onder instap) | −€82 / +€8 |
| Idem 12u −3% / 24u −4% (alles) | +€34 / −€112 |
| Niet kopen bij marktdaling (6u −2%, 24u −3%, 12u −2%) | +€263 / +€236 / +€150 |
| Uit na 12 uur zonder +1% / 24 uur | +€204 / +€388 (neutraal) |
| Uit bij BTC onder gemiddelde (posities onder instap / onder +1%) | +€390 / +€324 |
| Deel-winst: helft verkopen bij +4% / +6% | +€255 / +€267 |
| Drawdownpauze op de portefeuille (€40, €80, €120 onder de piek) | ongeldige test: de pauze liep vast zonder herstel |

## 7. Beperkingen

- Alleen Trend Pullback is gereplayd; AI Trader, Deep Dip, Crash Rebound en Squeeze Breakout niet. Voor de AI Trader zijn er alleen de 43 echte trades (vier dagen, één omslag).
- De replay controleert de vloer elke 15 minuten en vult tegen de volgende open; productie controleert elke ongeveer 5 minuten. Dat verschil is niet gemeten. De uitkomsten tussen de twee jaren verschillen sterk.
- De replay-sizing (€150, 60 posities) volgt het kapitaalmodel van 19 december, niet de beperkingen van de Risk Manager tijdens de test (de dagelijkse en portefeuille-drawdown-limieten zijn niet nagebootst).
- Een EXIT-oordeel van Claude wordt pas na enkele dagen zinvol meetbaar: de zes open Trend Pullback-posities leveren de eerste oordelen zodra de wijziging op de Pi staat.

## 8. Terugdraaien

De engine-regels: zet in `paper-strategy-engine.mjs` (`TREND_PULLBACK_RULES`) de vier `...FromGainPct`-waarden van de trail en de vloer op 999, of draai de commit terug. Het schaduwoordeel: terugdraaien van de commit; er is geen databasewijziging.
