# Trades die op winst stonden maar met verlies sloten (2026-12-21)

De lijst met mogelijke verbeteringen staat op één plek: [AI_TRADER_NEXT_STEPS_2026-12-20.md](AI_TRADER_NEXT_STEPS_2026-12-20.md). Dit rapport is het bewijs erachter. Besluit operator 2026-12-21: de blokkade bij 7% (C1) wachten we nog af tot de meting van 23 december.

Alleen-lezen onderzoek op de live database (SELECT, tunnel open), 42 gesloten AI Trader-trades van 16 tot 20 december 2026.
Er is niets gewijzigd, gedeployd of geschreven. Paper trading. Tijden Europe/Brussels.
Documenten gebruikt: `AI_TRADER_PRE_LIVE_REVIEW_2026-12-20.md`, `AI_TRADER_NEXT_STEPS_2026-12-20.md`, git log tot 2026-12-21 00:22.
"Piek" is de hoogste 15-minutenkoers tussen koop en verkoop. Een trade "stond op winst" als de piek boven de kosten uitkwam
(kosten heen en terug ongeveer 0,6%). Alle replay-cijfers zijn in-sample op 4 dagen en één marktomslag: bovengrens, niet bewijs.

## 1. Het korte antwoord

- Van 42 trades verloren er 21 (-76,5 EUR); de 21 winnaars brachten +125,2 EUR, saldo +48,7 EUR.
- **14 van de 21 verliezers stonden eerder op winst** (-46,2 EUR). Bij 10 ervan was dat minstens +1,5% (-24,5 EUR). Bij 4 was het +3% of meer, die eindigden op ongeveer nul (-0,7 EUR in totaal, alleen kosten).
- **7 verliezers (-30,3 EUR) stonden nooit op winst.** Dat is het grootste deel van het geld.
- **Geen enkele eenvoudige beschermingsregel helpt.** Elke regel die verliezers redt, snijdt evenveel winnaars af (sectie 4). Dat weerlegt het idee "verkoop eerder" met cijfers.
- **Het echte patroon is de markt en late instap**, niet het uitstapmoment (sectie 3).

## 2. Hoe de 21 verliezers eindigden

| Hoogste winst tijdens de trade | Trades | Verloren | Verlies EUR | Gem. resultaat alle trades in groep |
|---|---|---|---|---|
| Nooit boven +0,6% | 7 | 7 | -30,3 | -3,0% |
| +0,6% tot +1,5% | 4 | 4 | -21,7 | -3,5% |
| +1,5% tot +3% | 7 | 6 | -23,8 | -2,1% |
| +3% of meer | 24 | 4 | -0,7 | +3,6% |

Uitleg: wie ooit +3% haalde, eindigde bijna altijd goed. De pijn zit bij trades die nooit echt op gang kwamen.

| Uitstap | Trades | Verliezers | Totaal EUR | Gem. netto | Gem. duur |
|---|---|---|---|---|---|
| Target bereikt | 10 | 0 | +81,5 | +5,5% | 10 u |
| Stop geraakt | 16 | 8 | -13,3 | -0,3% | 14 u |
| AI-exit (Claude zegt verkopen) | 15 | 12 | -18,7 | -0,9% | 16 u |
| Tijdslimiet | 1 | 1 | -0,8 | -0,5% | 36 u |

Uitleg: alle verliezers komen uit stops en AI-exits. Van de 12 AI-exit-verliezers was de koers 4 uur na verkoop gemiddeld -0,4% (11 meetbaar): de exits waren dus niet duidelijk te vroeg. Een paar (STRK +20,7%, PEPE +8,1% in 24 uur) herstelden hard.

## 3. Patronen die wel uit de cijfers komen

| Patroon | Cijfers | Betekenis |
|---|---|---|
| **De markt viel tijdens de trade** | Markt (18 grote munten) >= +0,5%: 20 trades, 3 verliezers, +99,1 EUR. Markt <= -0,5%: 19 trades, 16 verliezers, -46,3 EUR | 16 van 21 verliezers vielen samen met een dalende markt. Winst en verlies zijn vooral de marktrichting |
| **Late instap** (24 uur stijging voor de koop) | Onder 2%: 19 trades, +70,3 EUR. 2-4%: 9 trades, +2,5. 4-7%: 9 trades, -8,3. 7% of meer: 5 trades, 4 verliezers, -15,8 | Wie na een stijging koopt, koopt de top. Bevestigt voorstel A van 20 december |
| **Snelle mislukkers** | 6 trades korter dan 4 uur: alle 6 verloren, -21,6 EUR, piek gemiddeld +0,7% | Vooral late instappers die meteen terugvielen |
| **Dode posities** | 6 trades langer dan 24 uur: alle 6 verloren, -12,6 EUR | Wat niet binnen een dag werkt, werkt meestal niet |
| **Beloofde reden zegt niets** | Alle 42 zijn "experiment picks", vertrouwen 60,2 (winnaars) tegen 60,7 (verliezers), zelfde target 6,5-6,8% en stop 3,4-3,5% | De tekst van Claude onderscheidt winnaars niet van verliezers. Claude's inschatting aan de instap heeft nu geen aantoonbare voorspelwaarde |
| **Markt voorspellen** | Na een marktstijging >1% in 6 uur: volgende 6 uur gemiddeld -1,0%; na daling: -0,3%. Overlappende uren, ongeveer 22 onafhankelijke metingen | Zwak omkeersignaal, niet bruikbaar als regel |

Kosten bij de 4 trades die op +3% piek en ongeveer nul eindigden: samen -0,7 EUR. Dat is alleen kosten, geen echt verlies.

## 4. Replay: werkt een regel? (42 trades, kosten 0,65% heen en terug meegerekend)

Alle cijfers: verschil in EUR ten opzichte van wat er werkelijk gebeurde (+48,7 EUR). Plus is beter.

| Regel | Geraakt | Verliezers gered | Winnaars afgesneden | Effect EUR |
|---|---|---|---|---|
| Na +1,5% stop op instap | 10 | 7 (+17,0) | 3 (-13,7) | **+3,2** |
| Na +2% stop op instap | 6 | 4 (+9,0) | 2 (-7,6) | +1,4 |
| Na +3% stop op +0,5% | 6 | 4 (-0,2) | 2 (-2,4) | -2,6 |
| Na +2% stop op +0,5% | 13 | 7 (+11,8) | 6 (-28,9) | -17,1 |
| Na +2,5% stop op +1% | 10 | 4 (+2,8) | 6 (-19,1) | -16,3 |
| Uit als 3 u lang nooit +0,5% | 15 | 10 | 5 | -22,6 |
| Uit als 2 u lang nooit +0,5% | 19 | 11 | 8 | -38,3 |
| Uit als 6 u lang nooit +1% | 11 | 7 | 4 | -29,5 |
| Uit als 12 u lang nooit +2% | 9 | 8 | 1 | +2,5 |
| Uit als markt 1% onder de instap en positie onder instap | 11 | 9 | 2 | -23,6 |
| Uit als markt 1,5% onder de instap | 8 | 7 | 1 | -18,8 |
| Maximale duur 24 u in plaats van 36 u | 6 | 6 | 0 | +2,2 |

Uitleg in mensentaal: elke regel die snel ingrijpt, verkoopt ook trades die later alsnog winnen. Dat kost meer dan het bespaart.
Alleen regels die heel laat of heel ruim ingrijpen zijn ongeveer neutraal (+0 tot +3 EUR, ruis). Een steunpunt voor een nieuwe uitstapregel is er niet.
Dit bevestigt de eerdere afwijzing van de -2%-exit en de break-even-stops.

## 5. Kansen, op volgorde van waarde

| # | Voorstel | Cijfers | Risico | Door wie |
|---|---|---|---|---|
| 1 | **Harde blokkade bij 24-uurs stijging van 7% of meer** (volgende kandidaat nemen). De tag LATE bij 4% blijft voor Claude | 5 trades, 4 verliezers, -15,8 EUR. Vervangen door een gemiddelde trade (+1,1) geeft ongeveer +21 EUR in 4 dagen | Klein: 5 trades, rally-periode | Regel in de validator, geen Claude nodig |
| 2 | **Effect van de LATE-tag meten** (live sinds 20 dec 14:44). Beslis rond 23 dec of ook 4-7% geblokkeerd wordt | 9 trades 4-7%: -8,3 EUR | Nog geen trades gesloten met de tag; nu geen cijfer | Meting, past bij de geplande meting van 23 dec |
| 3 | **Niet nieuw bijkopen in dalende markt**: de gate bestaat, maar loopt ongeveer 10 uur achter (zie rapport van 20 dec) | 16 van 21 verliezers in dalende markt. Instap-signaal is er niet: de 4-uurs-breedte scheidde niets | Voorspellen lukt niet, dus alleen snellere markt-meting testen | Onderzoek, daarna regel |
| 4 | Maximale duur 36 u naar 24 u | +2,2 EUR op 6 trades | Ruis, geen prioriteit | Instelling |
| 5 | Geen nieuwe uitstapregels bouwen | Sectie 4 | - | - |

## 6. Hoe Claude kan helpen, en hoe niet

- **Niet als timing-oordeel bij de instap:** de tekst en het vertrouwen van Claude scheiden winnaars en verliezers niet (sectie 3).
- **Wel als feitenlezer:** de LATE-tag, de marktregel, piek, terugval en eigen eerdere oordelen zitten sinds 20 december in de prompt (voorstellen A, B, C). Meten dus eerst.
- **Wel als wekelijkse nabeschouwer:** Claude leest elke week alle gesloten trades met de tabellen uit dit rapport en geeft de operator een lijst voorstellen met cijfers. Geen automatische regelwijziging; de operator beslist, in lijn met AGENTS.md sectie 28.
- **Wel als controle van de eigen stop en target:** de ADJUST-voorstellen van Claude werden 32 keer geweigerd omdat de stop niet strakker was (rapport 20 dec). De nieuwe prompt toont stop en target in procenten; check na 23 december of dat verdween.

## 7. Eerlijke grenzen

- 42 trades in 4 dagen met één marktomslag. De 16 van 21 in een dalende markt kan toeval van de periode zijn.
- De marktmand is 18 grote munten, geen officiële index.
- "Piek" komt uit 15-minutenkoersen en kan de werkelijke intra-candle top missen.
- De replay-kosten zijn een schatting (0,65%); echte stops vulden gemiddeld 0,2-0,5% onder het stopniveau.
- Gewijzigd sinds deze trades: LATE-tag, regime-aware prompt (20 dec 14:44). Geen enkele trade sloot er nog mee, dus effect onbekend.
