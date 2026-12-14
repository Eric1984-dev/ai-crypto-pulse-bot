# Volledige paper-data reset en starten met €2.000

Dit is een destructieve, operatorgestarte reset voor een nieuwe paper-tradingrun.
Het SQL-script is nooit automatisch onderdeel van de runtime en wordt niet
uitgevoerd tijdens installatie of deployment. Maak eerst een databasebackup en
voer het alleen uit wanneer je de beschreven historie bewust wilt wissen.

Voor de lokale v3-strategie-experimenten blijft er exact één system
paper-portefeuille. De reset is bedoeld om die bestaande portefeuille op €2.000
te zetten; maak geen strategie-specifieke portefeuilles of cash-ledgers.
Runtimecode die `strategy_version` op posities/trades en 1m-exitcursors
verwacht, mag pas starten nadat Phase 8.18 is toegepast en de reset is
geverifieerd. Volg voor productie de migratievolgorde in
[database-migrations-on-pi.md](database-migrations-on-pi.md); dit lokale werk
heeft geen Pi-reset uitgevoerd.

## Wat wordt verwijderd en behouden

`sql/reset-system-paper-data.sql` wist in één transactie:

- paper execution-audit (eerst, vanwege de foreign key naar trades);
- paper-exit-evaluaties;
- trades, posities, portfolio-snapshots en AI-beslissingen;
- analysis-run/decision-links en analysis-runs;
- shadow-exit events/scenario's en analytics-runs, indien geïnstalleerd;
- marktprijs-snapshots, alle candlehistorie en geregistreerde candlegaps;
- scanner-events;
- strategie-wijzigingen, strategieprestaties en backtests;
- het afgeleide uurlijkse beslissingen-overzicht en de XSMOM-rebalanceklok.

Sinds 2026-12-14 leegt het script de trade- en beslissingengroep met één
`TRUNCATE` in plaats van rij-voor-rij `DELETE`. Met 1,26 miljoen beslissingen
duurde de oude versie op de SD-kaart van de Pi vele uren. Bovendien faalde ze aan
het einde op de XSMOM-rebalanceklok, die nog naar een analysis-run verwees. Nu
duurt de reset seconden. De telling in de NOTICE wordt vóór de `TRUNCATE`
gemaakt. Verwijst een andere, onbekende tabel nog naar deze groep, dan faalt de
reset zonder iets te wijzigen (geen `CASCADE`).

De XSMOM-strategie is op 2026-12-14 uit de code verwijderd. De tabel van de
rebalanceklok bestaat nog en wordt daarom nog steeds geleegd.

De Phase 8.21 analysis-run-, run/decision-, gap- en exit-evaluatiehistorie
wordt door deze expliciete reset eveneens verwijderd. De bestaande
profielrijen, de watched-marketslijst, het systeemportfolio en de
strategie-definities blijven bestaan. Het systeemportfolio wordt in hetzelfde
script op `starting_balance`, `available_balance` en `portfolio_value` van
`2000` gezet, met één nieuwe basissnapshot en nul open posities. Agentstatus en
alle emergency-state-rijen blijven bewust behouden: een bestaande
`EMERGENCY_STOP` of `PAUSED` wordt nooit gewist of omzeild. Controleer de meest
recente status voordat je de runtime opnieuw start.

Het script weigert te starten bij een ontbrekende vereiste tabel, een
inconsistente set shadow-exittabellen, meer dan één systeemportfolio of enig
niet-systeemportfolio. Zo worden gedeelde trades, audit- of portfoliohistorie
niet per ongeluk verwijderd. Herstel dan eerst de database-situatie; forceer
de reset niet.

Er worden geen tabellen, constraints of andere schema-objecten aangepast en er
wordt geen `TRUNCATE` gebruikt. De watched markets blijven ongewijzigd. Omdat
marketdata en candles wel worden gewist, moeten die opnieuw worden opgehaald;
de eerste candle-bootstrap is begrensd op 150 gesloten candles per markt en
interval. De paper-engine kan pas analyseren/handelen als voldoende verse data
beschikbaar is.

## Uitvoeren via PowerShell/SSH

Open in Windows PowerShell een SSH-sessie naar de Pi:

```powershell
ssh eric@raspberrypi
```

De commando's hieronder voer je daarna uit in de Linux-shell op de Pi (waar de
prompt bijvoorbeeld `eric@raspberrypi:~$` toont), niet binnen `psql`. Als de
Pi-repository nog niet is bijgewerkt:

```bash
cd ~/ai-crypto-pulse-bot
git pull --ff-only origin main
cd raspberry-pi
```

Stop de runtime en controleer dat deze niet meer draait. Sluit eventuele open
`psql`-sessies met `\q` en zorg dat er geen handmatige AI-, ingestie- of
paper-tradingcommando's lopen:

```bash
sudo systemctl stop cryptopulse-runtime.service
sudo systemctl is-active cryptopulse-runtime.service
```

De tweede opdracht hoort `inactive` te tonen. Maak daarna een backup en
controleer dat het dumpbestand bestaat en niet leeg is:

```bash
umask 077
backup="$HOME/ai_crypto_bot_store-before-full-reset-$(date -u +%Y%m%dT%H%M%SZ).dump"
sudo -u postgres pg_dump -Fc ai_crypto_bot_store > "$backup"
test -s "$backup" && ls -lh "$backup"
```

Voer de reset uit met de expliciete bevestigingsoptie. De transactie wordt
afgebroken bij een SQL-fout:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 \
  --set=confirm_paper_reset=on \
  --dbname=ai_crypto_bot_store \
  --file=sql/reset-system-paper-data.sql
```

### Schone start en marktdata behouden (aanbevolen voor Crash Rebound)

Met `--set=keep_market_data=on` wist de reset alle handelshistorie, maar
behoudt hij marktsnapshots, candles en candle-gaps. Crash Rebound heeft
minstens 73 verse 1h-candles nodig. Met behouden candles kan de strategie dus
meteen verder, in plaats van eerst dagen historie op te bouwen:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 \
  --set=confirm_paper_reset=on \
  --set=keep_market_data=on \
  --dbname=ai_crypto_bot_store \
  --file=sql/reset-system-paper-data.sql
```

De NOTICE eindigt dan met `Market data kept: t`. De verwachte tellingen
hieronder blijven gelden, behalve dat `market_data`, `candles` en
`candle_gaps` niet `0` zijn.

Controleer de nieuwe portefeuille en basissnapshot:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store --command="
SELECT portfolio.id, portfolio.starting_balance, portfolio.available_balance,
       portfolio.portfolio_value, snapshot.open_positions,
       snapshot.captured_at
FROM public.\"AI_Crypto_Bot_Portfolios\" AS portfolio
JOIN public.\"AI_Crypto_Bot_Profiles\" AS profile
  ON profile.id = portfolio.user_id
JOIN public.\"AI_Crypto_Bot_Portfolio_Snapshots\" AS snapshot
  ON snapshot.portfolio_id = portfolio.id
WHERE profile.id = '00000000-0000-4000-8000-000000000100'
ORDER BY snapshot.captured_at DESC, snapshot.snapshot_order DESC
LIMIT 1;"
```

Verwacht: alle drie balansvelden zijn `2000` en `open_positions` is `0`.
Controleer de lege geschiedenis en de behouden gegevens:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store --command="
SELECT
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Trades\") AS trades,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Positions\") AS positions,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_AI_Decisions\") AS decisions,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Paper_Execution_Audit\") AS execution_audit,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Market_Data\") AS market_data,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Candles\") AS candles,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Scanner_Events\") AS scanner_events,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Watched_Markets\") AS watched_markets,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Profiles\") AS profiles,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Strategies\") AS strategy_definitions,
  (SELECT status FROM public.\"AI_Crypto_Bot_Emergency_State\"
   ORDER BY created_at DESC, id DESC LIMIT 1) AS emergency_state,
  (SELECT status FROM public.\"AI_Crypto_Bot_Status\"
   ORDER BY updated_at DESC, id DESC LIMIT 1) AS agent_status;"
```

Trades, positions, decisions, execution audit, market data, candles en scanner
events horen `0` te zijn; de watched-market-, profile- en strategy-definition-rijen
horen behouden te zijn. Als Phase 8.21 is geïnstalleerd, horen ook de analysis
runs, run/decision-links, candle gaps en exit evaluations `0` te zijn.
Controleer dat de meest recente emergency-state
en agentstatus kloppen en dat `ENABLE_LIVE_TRADING=false`. Start de runtime pas
opnieuw wanneer de reset en deze controles succesvol zijn, Phase 8.18 is
toegepast en de strategie-metrics-view exact drie v3-labels toont.
Candlehistorie moet opnieuw worden opgebouwd voordat AI-analyse weer voldoende
verse intervallen heeft. Voer bij een SQL-fout geen volgende stap uit.

Als Phase 8.21 is geïnstalleerd, controleer de aanvullende context-tabellen
apart:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store --command="
SELECT
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Analysis_Runs\") AS analysis_runs,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Analysis_Run_Decisions\") AS run_decision_links,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Candle_Gaps\") AS candle_gaps,
  (SELECT count(*) FROM public.\"AI_Crypto_Bot_Paper_Exit_Evaluations\") AS exit_evaluations;"
```

Alle vier waarden horen `0` te zijn na de expliciete volledige reset.

## Verwachte positiegrootte

Ja: bij een portfoliowaarde van €2.000 is de maximale BUY-notional ongeveer
**€200**, omdat de executor maximaal 10% van de actuele `portfolio_value`
gebruikt. De code beperkt die waarde ook tot wat het beschikbare saldo na
kosten toelaat. De fee van 0,25% komt boven op de notional (ongeveer €0,50
bij €200); 0,10% slippage is verwerkt in de gesimuleerde uitvoeringsprijs.
Afronding kan de notional iets onder €200 brengen. Het is een maximum, geen
vaste ordergrootte, en de limiet verandert mee met de actuele portfoliowaarde.

Bij SQL-fouten: stop, voer geen volgende stap uit en start de runtime niet.
Inspecteer de fout en de database voordat je verdergaat. Zie ook
[de migratieprocedure](database-migrations-on-pi.md); migraties worden hiermee
niet toegepast.
