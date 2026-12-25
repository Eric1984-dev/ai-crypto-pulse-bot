# Winst vastzetten: wat werkt, wat kost het? (2026-12-26)

Onderzocht in de nacht van 25 op 26 december. Tijdens het onderzoek is niets aan de bot veranderd. **Daarna, op 26 december, heeft de operator besloten het vangnet (advies 2) aan te zetten**; uitrol: zie `docs/OPERATIONS_LOG.md`.

## 1. Het antwoord in het kort

| Vraag | Antwoord |
|---|---|
| Klopt het gevoel dat we soms winst laten liggen of zelfs verlies maken? | **Deels.** Het gebeurt echt. Maar elke regel die dat vroeg voorkomt, kost meer dan hij redt. |
| Is er een "slot-logica" die duidelijk meer oplevert? | **Nee.** Ruim 300 varianten getest; niets wint overtuigend van de huidige regel. |
| Is er een slot dat in de test niets kost en toch zekerheid geeft? | **Ja, klein:** na +6% minstens +0,7%, en na +11% minstens +8%. |
| Is een aanpassing nodig? | **Niet nodig.** Het kleine slot mag, vooral voor gemoedsrust. |
| Claude laten meebeslissen over verkopen? | **Nee.** Zijn verkoopadvies zou tot nu toe geld hebben gekost. |

## 2. Je lopende trade (CC-EUR), stand 26 december 00:45 Nederlandse tijd

| | Koers | Winst t.o.v. aankoop |
|---|---|---|
| Aankoop (23 dec) | 0,07429 | 0% |
| Koers nu | 0,08197 | +10,3% |
| Hoogste punt (even aangetikt) | 0,08309 | +11,8% |
| Hoogste uurslot | 0,08230 | +10,8% |
| **Stop nu** | **0,08024** | **+8,0%** |

De stop is dus **al omhoog gegaan**, van ongeveer +6% naar +8%.

**Hoe de stop werkt:** er zijn geen vaste sloten bij 10% of 13%. De stop loopt mee onder het **hoogste uurslot** (de koers op het hele uur): 4% eronder, 3% eronder vanaf +6%, 2,5% eronder vanaf +10%.

| Als een uur sluit op | Dan staat de stop op |
|---|---|
| +10,8% (nu) | +8,0% |
| +12% | +9,2% |
| **+12,8%** | **+10,0%** |
| +13% | +10,2% |
| +15% | +12,1% |

De "13%" die je onthield is dus het punt waarop de stop vanzelf rond +10% komt.

### Ik moet iets rechtzetten

"Deze trade eindigt op minstens 6%" was **te stellig**. Een stop is een verkoopsignaal, geen gegarandeerde prijs:

- hij kijkt **alleen naar het uurslot**. Zakt de koers binnen een uur hard, dan grijpt deze regel pas op het hele uur in (tussendoor is er alleen de noodstop op −6% onder aankoop);
- daarna wordt verkocht op de koers van dat moment. In de test lag die meestal 0,4 tot 0,9 procentpunt onder de stoplijn, in 1 op 10 gevallen 1,5 punt of meer, en in het ergste geval 6,5 punt.

Verwachting als het vanaf nu daalt: verkoop rond **+7,5%** (ongeveer €7 netto op €100). Waarschijnlijk, niet zeker.

### Nu meteen op +10% zetten?

De koers staat op +10,3%. Een slot op +10% zit daar 0,3% onder en verkoopt bijna direct. Dat is in feite "nu verkopen". Dat mag, je hebt er een verkoopknop voor, maar het is geen regel die over veel trades geld oplevert.

## 3. Je gevoel getoetst

### 3.1 Onze echte trades sinds 16 december (alle gesloten trades)

| Strategie | Trades | Resultaat | Stonden ooit +3% of meer | Daarvan toch in verlies | Verlies uit trades die nooit boven +1,5% kwamen |
|---|---|---|---|---|---|
| AI Trader | 50 | +€56,6 | 26 | 2 (−€0,4) | 15 trades, −€65,6 |
| Trend Pullback | 16 | −€23,0 | 3 | 0 | 10 trades, −€41,5 |
| Deep Dip | 3 | +€15,3 | 3 | 1 (−€0,5) | 0 |

Van 32 trades die +3% haalden, eindigden er 3 in verlies, samen **ongeveer −€1**. Het echte verlies komt van trades die **nooit in de winst kwamen**. Daar helpt geen enkel winstslot tegen.

### 3.2 Twee jaar koersgeschiedenis (Trend Pullback, 157 trades)

Over twee jaar komt het wél vaker voor: 35 trades stonden op +3% of meer en eindigden in verlies (samen −€83). Jouw gevoel is dus niet verzonnen. Dit kost het om het te voorkomen:

| Regel | Trades "+3% en toch verlies" | Gered | Ingeleverd bij andere trades | Totaal 2 jaar |
|---|---|---|---|---|
| **Huidige regel** | 35 (−€83) | | | **€336** |
| Snel en hard slot (na +3% → +0,7%, +5% → +2%, +8% → +5%, +11% → +8%, +13% → +10%) | 2 (−€2) | +€133 | −€307 | €162 |
| Zelfde sloten, iets rustiger gecontroleerd | 22 (−€7) | +€120 | −€224 | €232 |
| Alles verkopen op +10% | 34 (−€80) | +€114 | −€199 | €251 |
| Helft verkopen op +5% | 20 (−€63) | +€102 | −€199 | €239 |

**Dit is het bewijs:** je kunt de "winst wordt verlies"-gevallen bijna helemaal wegkrijgen, maar je verliest dan de helft van de totale winst. De reden: een koers die stijgt, zakt bijna altijd eerst een stuk terug voor hij verder gaat.

## 4. Hoeveel mag een koers schommelen?

### 4.1 Hoe diep zakt een latere winnaar onderweg terug?

Gemeten vanaf het hoogste uurslot, vóórdat de trade zijn top haalde:

| Trades die uiteindelijk haalden | Aantal | Helft zakte hooguit | Driekwart zakte hooguit | 9 van de 10 zakten hooguit |
|---|---|---|---|---|
| +5% of meer | 95 | 3,9% | 5,9% | 8,1% |
| +10% of meer | 57 | 4,8% | 6,7% | 9,8% |
| +15% of meer | 39 | 5,9% | 8,1% | 11,1% |
| +20% of meer | 29 | 6,3% | 9,5% | 11,2% |

**Lees dit zo:** van de trades die uiteindelijk +10% of meer haalden, zakte de helft onderweg minstens 4,8% terug. Een stop van 2,5% had er maar 1 op de 8 helemaal tot de top laten komen. Grote winnaars zijn wild.

### 4.2 Wat gebeurt er nadat een trade +X% heeft gehaald?

| Heeft gehaald | Gaat eerst nog 3% verder | Zakt eerst 3% terug | Haalt ooit nog +5% erbovenop | Zakt later terug tot aankoop |
|---|---|---|---|---|
| +3% | 58% | 40% | 63% | 70% |
| +5% | 54% | 45% | 60% | 61% |
| +8% | 54% | 46% | 67% | 45% |
| **+11%** (CC nu) | **60%** | **40%** | **69%** | **33%** |
| +15% | 51% | 41% | 74% | 15% |
| +20% | 55% | 38% | 66% | 3% |

(Gemeten zonder meelopende stop, tot 144 uur. Algemene kans, geen voorspelling voor CC.)

## 5. Alle geteste percentages

Alle bedragen zijn het **verschil met de huidige regel over twee jaar**, bij €150 per trade. "Onze markten" = de coins die we volgen (157 trades); "alle markten" = alle euro-markten op Bitvavo (227 trades). Een verschil onder ongeveer €30 is niet te onderscheiden van toeval.

### 5.1 Slot: "na +X% winst niet meer onder +Y%"

| Na winst van | Slot | Onze markten | Alle markten | Oordeel |
|---|---|---|---|---|
| +2% | +0,7% | −€186 | −€179 | slecht |
| +3% | +0,7% | −€56 | −€73 | slecht |
| +3% | +2% | −€193 | −€186 | slecht |
| +4% | +2% | −€127 | −€138 | slecht |
| +5% | +2% | −€134 | −€118 | slecht |
| +5% | +4% | −€231 | −€220 | slecht |
| **+6%** | **+0,7%** | **+€7** | **+€6** | **kost niets** |
| +6% | +2% | −€29 | −€28 | kost iets |
| +6% | +4% | −€105 | −€110 | slecht |
| +8% | +3% | +€6 | +€8 | kost niets |
| +8% | +6% | −€24 | −€41 | kost iets |
| +10% | +6% | +€9 | €0 | neutraal |
| +10% | +8% | +€13 | +€18 | licht positief |
| **+11%** | **+8%** | **+€19** | **+€13** | **beste slot** |
| +11% | +10% | +€6 | +€8 | neutraal |
| +12% | +10% | −€18 | −€28 | kost iets |
| +13% | +10% | +€10 | −€3 | neutraal |
| +15% of +20% | alle | €0 tot −€9 | tot −€16 | doet niets of kost iets |

**De lijn:** een slot moet **ver onder** de bereikte winst liggen. Minder dan ongeveer 4 procentpunt ruimte kost geld; vroeg sloten (onder +6%) kost veel geld.

### 5.2 Meelopende stop (één percentage, altijd)

| Stop onder het hoogste uurslot | 1% | 1,5% | 2% | 2,5% | 3% | **4%** | 5% | 6% | 8% | 10% | 12% |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Onze markten | −357 | −297 | −237 | −250 | −182 | **+47** | −5 | −6 | −91 | −110 | −80 |

4% is duidelijk het beste punt. Strakker is heel duur.

### 5.3 Extra trede bovenin (zoals "bij 13% strakker")

| Vanaf winst | stop 1% | 1,5% | 2% | 3% | 4% (ruimer) |
|---|---|---|---|---|---|
| +10% (nu 2,5%) | −18 | −14 | +14 | +11 | +43 |
| +13% | −35 | −20 | +1 | +20 | +27 |
| +15% | −30 | −9 | 0 | +25 | +39 |
| +20% | −18 | −19 | −8 | −6 | +8 |

(Onze markten, in euro.) **Strakker zetten bij 13% levert niets op.** Bovenin juist iets ruimer scoort beter, maar dat verschil komt uit een paar uitschieters en alleen uit het tweede jaar. Geen reden om te veranderen.

### 5.4 Winst pakken op een vast percentage

| Verkoop op | +5% | +8% | +10% | +12% | +15% | +20% | +25% | +30% | +40% |
|---|---|---|---|---|---|---|---|---|---|
| Alles | −194 | −124 | −85 | −92 | −87 | −59 | −14 | +7 | +23 |
| Alleen de helft | −97 | −62 | −42 | | −43 | −29 | | | |

### 5.5 Andere soorten logica

| Idee | Resultaat (onze markten) | Oordeel |
|---|---|---|
| Stop op basis van hoe beweeglijk de coin is | −€36 tot −€285 | slecht |
| Vast 50 tot 80% van de winst houden, vanaf +3% | −€115 tot −€131 | slecht |
| 80% van de winst houden, pas vanaf +10% | +€13 (8 beter, 0 slechter) | klein pluspunt |
| 12 uur geen nieuwe top en winst boven +6% → stop 1,5% | +€12 | klein pluspunt |
| 24 uur geen nieuwe top en winst boven +3% → stop 2% | −€76 | slecht |
| Markt draait (80% van de coins daalt in 4 uur) en winst boven +6% → stop 2% | +€17 (9 beter, 0 slechter); alle markten +€13 | klein pluspunt, interessant |
| Markt draait en winst boven +3% → stop 1 à 2% | −€11 tot −€104 | slecht |
| Harde noodstop 2 / 3 / 4% (nu 6%) | −€290 / −€224 / −€146 | slecht |
| Harde noodstop 8 of 10% | +€10 tot +€12 | neutraal |
| Trade korter dan 144 uur aanhouden | −€18 tot −€58 | niet doen |

### 5.6 Controle met de echte engine

De kandidaten zijn nagerekend met de echte code van de bot (huidige regel: €343 over twee jaar):

| Variant | Jaar 1 | Jaar 2 | Totaal |
|---|---|---|---|
| Huidige regel | €138 | €205 | €343 |
| Slot +11% → +8% | €143 | €218 | €362 |
| Sloten +6% → +0,7% en +11% → +8% | €148 | €209 | €357 |
| Extra: 2% vanaf +10% | €145 | €209 | €355 |
| 80% winst houden vanaf +10% | €149 | €207 | €356 |
| Geen treden, altijd 4% | €153 | €240 | €393 |
| Ruimer: 4% vanaf +15% | €127 | €254 | €382 |

"Altijd 4%" levert in de test het meest op (+€50), maar dat hangt aan drie trades (zonder die drie is het negatief) en het geeft per trade meer terug. Daarom raad ik het niet aan.

## 6. Claude laten meebeslissen?

Claude kijkt sinds 21 december mee (hij adviseert alleen, hij verkoopt niet). Uitkomst als we zijn **eerste verkoopadvies** hadden gevolgd:

| Positie | Strategie | Claude volgen had gescheeld |
|---|---|---|
| LIGHTER | Trend Pullback | +€2,32 |
| ETH | Trend Pullback | +€1,45 |
| PEPE | Trend Pullback | +€1,05 |
| AERO | Trend Pullback | +€0,23 |
| ONDO | Deep Dip | −€1,49 |
| **CC (loopt nog)** | Trend Pullback | **−€12,21** |
| **Samen** | | **−€8,65** |

Bij CC zei Claude op 23 december om 17:33 UTC al "verkopen", op **−1,9%**. De trade staat nu boven +10%. Daarna adviseerde hij bij +3,5%, +5%, +8% en +11% opnieuw te verkopen; 74 van zijn 165 oordelen over CC waren "verkopen". Hij reageert op elke adempauze, en dat is precies wat deze strategie moet uitzitten.

**Advies: niet laten meebeslissen.** Blijven meekijken kan; het is nog maar een kleine steekproef (6 posities). Het nuttige deel van zijn redenering ("de hele markt draait") kan beter als vaste regel (5.5), die testbaar is.

## 7. Advies

1. **De meelopende stop niet strakker zetten.** Niet op 10%, niet bij 13%.
2. **Optioneel: het vangnet aanzetten** (na +6% minstens +0,7%; na +11% minstens +8%).
   - Voordeel: het kijkt naar de **actuele koers** (elke ±5 minuten) en niet alleen naar het uurslot, dus het beschermt ook bij een snelle val binnen een uur.
   - Nadeel: de winst ervan is klein en kan toeval zijn (+€14 in twee jaar).
   - De code bestaat al en staat uit; het zijn drie getallen. Voor CC zou de bodem nu +8% zijn: hetzelfde niveau als de huidige stop, maar dan direct bewaakt.
3. **Claude geen verkooprecht geven.**
4. **Later opnieuw meten:** de regel "markt draait → stop 2% vanaf +6%" is de interessantste kandidaat voor een schaduwtest.

## 8. Hoe betrouwbaar is dit?

- Replay van 20 december 2024 tot 15 december 2026, kosten 0,25% en slippage 0,10% per kant. Mijn snelle rekenmodel wijkt over twee jaar een paar euro af van de echte engine (€336 tegen €343).
- Ruim 300 varianten getest. Dan lijkt er altijd wel iets een beetje beter. Daarom telt een klein plusje weinig.
- De gevolgde coins zijn achteraf gekozen; dat maakt de cijfers eerder te mooi dan te somber.
- Deze replay gaat over **Trend Pullback**. Voor de AI Trader en Deep Dip geldt alleen de tabel met echte trades (3.1).
- De echte trades beslaan maar tien dagen.
- De tijdelijke rekenscripts staan niet in de repository.

Eerdere onderzoeken die hierbij passen: `PROFIT_PROTECTION_RESEARCH_2026-12-21.md`, `LOSS_AFTER_PROFIT_ANALYSIS_2026-12-21.md`, en de notitie "Tighter Trend Pullback trail (2% from +8%)" in `AI_TRADER_NEXT_STEPS_2026-12-20.md`.
