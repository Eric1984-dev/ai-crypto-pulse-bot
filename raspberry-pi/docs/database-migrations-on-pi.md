# Database-migraties uitvoeren op de Raspberry Pi

Deze procedure geldt voor de bestaande PostgreSQL-database `ai_crypto_bot_store`.
Voer migraties handmatig uit als database-schema-owner. Runtime-start voert
nooit migraties uit. Gebruik deze instructies ook als basis voor latere
Pi-migraties: controleer altijd eerst de juiste versie, backup en volgorde en
voer ieder bestand afzonderlijk uit.

## Voorkeursworkflow vanaf Windows PowerShell

Start vanuit Windows PowerShell **één interactieve SSH-sessie met een TTY**:

```powershell
ssh -t eric@192.168.0.50
```

Voer daarna `sudo -v` uit in de Pi-Linux-shell en geef je sudo-wachtwoord
eenmaal in wanneer daarom wordt gevraagd. Voer alle migratiestappen met
`sudo` in diezelfde SSH-sessie uit; zo kan sudo de geldige authenticatie
hergebruiken. Gebruik hiervoor geen losse commando's zoals
`ssh eric@192.168.0.50 'sudo ...'`: die niet-interactieve SSH-opdracht heeft
geen TTY om het sudo-wachtwoord te vragen en geeft
`sudo: a terminal is required`. Als de sudo-cache verloopt, voer je `sudo -v`
opnieuw uit; je hoeft niet voor elk commando opnieuw te authenticeren.

De opdrachten na het openen van SSH zijn Linux-shellopdrachten, geen
PowerShell-syntaxis zoals `$Repo`, `Join-Path` of `Test-Path`.

De voorkeur is de migratie na de operator-beheerde `git pull` vanaf de
Pi-checkout uit te voeren. Daardoor zijn geen lokale Windows-`psql`-installatie,
databasewachtwoord of `scp`-kopie nodig. De SSH-gebruiker moet de
gedocumenteerde `sudo -u postgres`-toegang hebben. Publiceer de bijbehorende
runtimecode eerst via de normale Git-workflow. Werk de Pi-checkout nooit bij
terwijl de runtime actief is.

Controleer vanuit Windows PowerShell de Pi-checkout, commit en het migratiebestand:

```powershell
ssh eric@192.168.0.50 'cd ~/ai-crypto-pulse-bot && git status --short --branch && git log -1 --oneline && test -f raspberry-pi/migrations/phase-8.21-historical-analysis-context.sql && echo MIGRATION_FILE_OK'
```

Als het bestand of de gewenste commit ontbreekt, stop dan eerst de runtime,
controleer dat `git status --short` geen lokale wijzigingen toont en voer
vervolgens de Pi-update uit:

```powershell
ssh eric@192.168.0.50 'cd ~/ai-crypto-pulse-bot && git status --short'
ssh eric@192.168.0.50 'cd ~/ai-crypto-pulse-bot && git pull --ff-only && git log -1 --oneline && test -f raspberry-pi/migrations/phase-8.21-historical-analysis-context.sql && echo MIGRATION_FILE_OK'
```

Ga alleen door als de pull slaagt en `MIGRATION_FILE_OK` verschijnt. Voer
vervolgens in dezelfde interactieve Pi-shell uit; `sudo -v` is hierboven al
eenmaal uitgevoerd:

```bash
sudo systemctl stop cryptopulse-runtime.service
sudo systemctl show -p ActiveState --value cryptopulse-runtime.service
```

De status moet `inactive` zijn. Maak daarna in dezelfde sessie een beveiligde
databasebackup. Ga alleen verder als `BACKUP_OK` verschijnt:

```bash
umask 077
backup="$HOME/ai_crypto_bot_store-before-migration-$(date -u +%Y%m%dT%H%M%SZ).dump"
sudo -u postgres pg_dump -Fc --dbname=ai_crypto_bot_store > "$backup" \
  && test -s "$backup" \
  && pg_restore --list "$backup" >/dev/null \
  && echo "BACKUP_OK:$backup"
```

Voer vervolgens één migratiebestand per keer uit. `ON_ERROR_STOP` laat `psql`
falen zodra een SQL-statement een fout geeft. Gebruik deze algemene `--file`-
vorm alleen voor migraties zonder verplichte sessie-instellingen. Voer haar
uit vanuit dezelfde Pi-shell:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 \
  --dbname=ai_crypto_bot_store \
  --file=migrations/REPLACE_WITH_MIGRATION.sql
```

Gebruik deze vorm niet voor migraties die sessie-instellingen vereisen, zoals
Phase 8.21, Phase 8.26, Phase 8.28 en Phase 8.29; volg daarvoor hun specifieke
`psql`-stappen verderop.
Voer verificatiequery's bij voorkeur in een interactieve `psql`-sessie uit,
zodat PowerShell en SSH geen aanhalingstekens uit mixed-case PostgreSQL-
identifiers kunnen verwijderen. Open die met `ssh -t` als je nog geen
interactieve Pi-shell hebt:

```powershell
ssh -t eric@192.168.0.50
```

Voer daarna in diezelfde Pi-sessie uit:

```bash
sudo -u postgres psql -X --dbname=ai_crypto_bot_store
```

Plak SQL-query's bij de `ai_crypto_bot_store=#`-prompt en sluit `psql` af met
`\q`. De hoofdlettergevoelige projectobjecten moeten met dubbele
aanhalingstekens worden geschreven, bijvoorbeeld
`public."AI_Crypto_Bot_Strategy_Forward_Metrics"`.

Start de runtime pas na een geslaagde migratie en verificatie en wanneer de
bijbehorende runtimecode is geïnstalleerd. Voer dit in dezelfde interactieve
Pi-sessie uit:

```bash
sudo systemctl start cryptopulse-runtime.service
sudo systemctl show -p ActiveState --value cryptopulse-runtime.service
```

Verwacht `active`. Controleer daarna de runtime-status/logs volgens de
operatorprocedure. Een succesvolle migratie voert geen code-deployment uit.

## Voorbereiden

Wanneer je de interactieve Pi-shell gebruikt, voer commando's uit in de
**Linux-shell**. Als je in `psql` zit, sluit die sessie eerst met `\q`. Een
shellcommando zoals `psql --file=...` werkt niet als SQL-invoer in de
`psql`-prompt. De rol `postgres` wordt hieronder gebruikt als schema-owner;
gebruik de bestaande geautoriseerde schema-owner als die op de Pi anders heet.

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
git status --short
```

Controleer dat de benodigde migratiebestanden aanwezig zijn en dat je de
verwachte database en eigenaar gebruikt:

```bash
ls -l migrations/phase-8.13-portfolio-snapshot-order.sql \
  migrations/phase-8.14-position-aware-trailing-exits.sql \
  migrations/phase-8.15-paper-execution-audit.sql \
  migrations/phase-8.16-paper-execution-audit-conflict-key-select.sql \
  migrations/phase-8.17-paper-entry-alignment-and-loss-stop.sql \
  migrations/phase-8.18-shared-portfolio-strategy-experiment.sql \
  migrations/phase-8.19-partial-profit-taking.sql \
  migrations/phase-8.20-faster-paper-strategy-metrics.sql \
  migrations/phase-8.21-historical-analysis-context.sql \
  migrations/phase-8.22-analytics-decision-summary-index.sql \
  migrations/phase-8.23-candle-autovacuum-tuning.sql \
  migrations/phase-8.29-hourly-decision-summary.sql \
  migrations/phase-8.30-covering-candle-read-index.sql
sudo -u postgres psql --dbname=ai_crypto_bot_store \
  --command="SELECT current_database(), current_user;"
```

Stop de runtime tijdens schemawijzigingen en maak een backup:

```bash
sudo systemctl stop cryptopulse-runtime.service
sudo systemctl is-active cryptopulse-runtime.service
umask 077
sudo -u postgres pg_dump -Fc ai_crypto_bot_store \
  > "$HOME/ai_crypto_bot_store-before-migration-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

`is-active` hoort `inactive` te melden. Ga niet verder als de database,
gebruiker, bestanden of backup niet kloppen.

## Phase 8.13 en 8.14 toepassen

Voer de migraties één voor één uit en controleer de exitstatus en volledige
uitvoer na elke opdracht. `ON_ERROR_STOP` laat `psql` direct falen zodra een
SQL-statement een fout geeft.

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 \
  --dbname=ai_crypto_bot_store \
  --file=migrations/phase-8.13-portfolio-snapshot-order.sql
```

Ga alleen door als die opdracht zonder fouten eindigt. Phase 8.14 vereist de
**exacte rolnaam** die in de Pi-configuratie als `PAPER_DATABASE_USER` staat.
Het gaat om de PostgreSQL-gebruikersnaam, niet om het wachtwoord. Vervang de
voorbeeldrol hieronder indien nodig:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store <<'SQL'
SELECT pg_catalog.set_config(
  'cryptopulse.paper_database_user',
  'ai_crypto_bot_paper_writer',
  false
);
\i migrations/phase-8.14-position-aware-trailing-exits.sql
SQL
```

Voer dit hele blok uit in de Linux-shell. Plak de regels niet in een reeds
geopende `psql`-sessie. De migratie controleert dat de opgegeven
`PAPER_DATABASE_USER` een bestaande, beperkte loginrol is en krijgt alleen
`SELECT` op candlegegevens. Gebruik nooit die runtime-rol om schemawijzigingen
uit te voeren.

## Controleren

Controleer na beide geslaagde migraties dat de nieuwe kolommen bestaan:

```bash
sudo -u postgres psql --dbname=ai_crypto_bot_store --command="
SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'AI_Crypto_Bot_Portfolio_Snapshots'
      AND column_name = 'snapshot_order')
    OR (table_name = 'AI_Crypto_Bot_Positions'
      AND column_name IN ('high_water_price', 'trailing_stop_price'))
    OR (table_name = 'AI_Crypto_Bot_Trades'
      AND column_name = 'execution_reason')
  )
ORDER BY table_name, column_name;"
```

Verwacht vier kolommen: `snapshot_order`, `high_water_price`,
`trailing_stop_price` en `execution_reason`. Bevestig ook dat de paper-rol
overeenkomt met de lokale configuratie. Start de runtime pas als de Pi-code die
de nieuwe kolommen gebruikt is bijgewerkt en de post-migratiecontroles slagen.
Een Git-push of Vercel-deployment werkt de Pi-runtime niet automatisch bij.

## Phase 8.15 audit-tabel toepassen

Phase 8.15 is een aparte, additieve migratie voor per-evaluatie uitkomsten van
directionele paper BUY/SELL-beslissingen. Pas deze alleen toe na backup en als
database-schema-owner. De tabel biedt het runtime-paperaccount INSERT-toegang;
de bestaande dashboard-lezer krijgt SELECT-toegang. Controleer dat
`ai_crypto_bot_runtime_reader` bestaat en gebruik de exacte, beperkte
`PAPER_DATABASE_USER`-rol uit de lokale Pi-configuratie:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store <<'SQL'
SELECT pg_catalog.set_config(
  'cryptopulse.paper_database_user',
  'ai_crypto_bot_paper_writer',
  false
);
\i migrations/phase-8.15-paper-execution-audit.sql
SQL
```

Vervang de voorbeeldrol door de geconfigureerde PostgreSQL-rolnaam, niet het
wachtwoord. Voer dit blok alleen uit nadat de vorige migraties zijn beoordeeld;
het is geen runtime-startactie en is niet automatisch toegepast.

Controleer de tabel, kolommen en belangrijkste grants:

```bash
sudo -u postgres psql --dbname=ai_crypto_bot_store --command="
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'AI_Crypto_Bot_Paper_Execution_Audit'
ORDER BY ordinal_position;
SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name = 'AI_Crypto_Bot_Paper_Execution_Audit'
ORDER BY grantee, privilege_type;"
```

Verwacht auditkolommen voor evaluation-run/portfolio/decision IDs, symbol,
action, confidence, decision/evaluation timestamps, outcome, reason code en
nullable trade ID. De paper writer mag INSERT hebben maar geen UPDATE, DELETE
of TRUNCATE; de dashboard reader moet SELECT hebben. De paper writer heeft
tevens SELECT nodig op alleen de drie idempotency-kolommen voor de
`ON CONFLICT`-sleutel. Dit wordt toegepast in Phase 8.16 hieronder. Valideer
runtime-contracts met de geïnstalleerde code voordat de runtime opnieuw wordt
gestart.

## Phase 8.16 conflict-key privileges toepassen

Phase 8.16 formaliseert de beperkte kolomrechten die nodig zijn voor de
paper-audit `INSERT ... ON CONFLICT`. Het geeft de paper writer geen SELECT op
de volledige audit-tabel. Pas deze migratie toe als schema-owner nadat Phase
8.15 is toegepast. De eerdere handmatige GRANT is inhoudelijk gelijkwaardig;
de migratie kan daarna veilig worden toegepast om de procedure te formaliseren.

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store <<'SQL'
SELECT pg_catalog.set_config(
  'cryptopulse.paper_database_user',
  'ai_crypto_bot_paper_writer',
  false
);
\i migrations/phase-8.16-paper-execution-audit-conflict-key-select.sql
SQL
```

Vervang `ai_crypto_bot_paper_writer` alleen als dat niet de exacte
`PAPER_DATABASE_USER` in de Pi-configuratie is. Controleer daarna dat INSERT en
de drie kolomrechten aanwezig zijn, terwijl tabelbrede SELECT, UPDATE, DELETE
en TRUNCATE niet zijn verleend:

```bash
sudo -u postgres psql --dbname=ai_crypto_bot_store --command="
SELECT
  pg_catalog.has_table_privilege(
    'ai_crypto_bot_paper_writer',
    'public.\"AI_Crypto_Bot_Paper_Execution_Audit\"',
    'INSERT'
  ) AS writer_can_insert,
  pg_catalog.has_table_privilege(
    'ai_crypto_bot_paper_writer',
    'public.\"AI_Crypto_Bot_Paper_Execution_Audit\"',
    'SELECT'
  ) AS writer_can_select_table,
  pg_catalog.has_column_privilege(
    'ai_crypto_bot_paper_writer',
    'public.\"AI_Crypto_Bot_Paper_Execution_Audit\"',
    'evaluation_run_id',
    'SELECT'
  ) AS writer_can_select_run_id,
  pg_catalog.has_column_privilege(
    'ai_crypto_bot_paper_writer',
    'public.\"AI_Crypto_Bot_Paper_Execution_Audit\"',
    'portfolio_id',
    'SELECT'
  ) AS writer_can_select_portfolio_id,
  pg_catalog.has_column_privilege(
    'ai_crypto_bot_paper_writer',
    'public.\"AI_Crypto_Bot_Paper_Execution_Audit\"',
    'decision_id',
    'SELECT'
  ) AS writer_can_select_decision_id,
  pg_catalog.has_table_privilege(
    'ai_crypto_bot_paper_writer',
    'public.\"AI_Crypto_Bot_Paper_Execution_Audit\"',
    'UPDATE'
  ) AS writer_can_update,
  pg_catalog.has_table_privilege(
    'ai_crypto_bot_paper_writer',
    'public.\"AI_Crypto_Bot_Paper_Execution_Audit\"',
    'DELETE'
  ) AS writer_can_delete,
  pg_catalog.has_table_privilege(
    'ai_crypto_bot_paper_writer',
    'public.\"AI_Crypto_Bot_Paper_Execution_Audit\"',
    'TRUNCATE'
  ) AS writer_can_truncate;"
```

Expected: `writer_can_insert` and all three `writer_can_select_*` values are
true; `writer_can_select_table`, `writer_can_update`, `writer_can_delete` and
`writer_can_truncate` are false. Restart the runtime only after the updated
code is installed and its startup contract validation succeeds. Do not start a
deployment or apply the migration automatically.

## Phase 8.17 exit and alignment constraints

Phase 8.17 updates existing trade/audit check constraints to allow
`MAX_POSITION_LOSS_EXIT`, `TIMEFRAME_MISALIGNMENT`, and
`TIMEFRAME_ALIGNMENT_UNAVAILABLE`. It adds no tables or columns. Apply only
after Phases 8.14, 8.15, and 8.16 are installed, with the runtime stopped and a
fresh backup made. A currently open position already beyond the modeled 5%
loss threshold can be closed on its first evaluation after the updated runtime
starts.

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 \
  --dbname=ai_crypto_bot_store \
  --file=migrations/phase-8.17-paper-entry-alignment-and-loss-stop.sql
```

Inspect the resulting constraints before allowing the runtime to use the new
reason codes:

```bash
sudo -u postgres psql --dbname=ai_crypto_bot_store --command="
SELECT relation.relname AS table_name,
       constraint_row.conname,
       pg_catalog.pg_get_constraintdef(constraint_row.oid) AS definition
FROM pg_catalog.pg_constraint AS constraint_row
JOIN pg_catalog.pg_class AS relation
  ON relation.oid = constraint_row.conrelid
WHERE relation.relname IN (
  'AI_Crypto_Bot_Trades',
  'AI_Crypto_Bot_Paper_Execution_Audit'
)
  AND constraint_row.conname IN (
    'AI_Crypto_Bot_Trades_execution_reason_valid',
    'AI_Crypto_Bot_Trades_automatic_exit_source_valid',
    'AI_Crypto_Bot_Paper_Execution_Audit_reason_valid'
  )
ORDER BY relation.relname, constraint_row.conname;"
```

Confirm the definitions include the three new reason codes. Do not deploy or
restart the Pi runtime as part of this local code change; the operator must
review and apply the migration and separately manage runtime updates.

## Phase 8.19 partial profit-taking

Phase 8.19 is additive and depends on Phase 8.18. It allows the new
`PARTIAL_PROFIT_TAKE` trade reason, replaces the unique `(position_id, side)`
trade index with a non-unique lookup index, preserves at most one BUY per
position with a filtered unique index, and updates the strategy forward-metrics
view to aggregate multiple SELL legs into one closed-position result. It does
not reset or otherwise change the portfolio, positions, or trade rows. The
runtime must remain stopped and a fresh backup must be made before applying.
Record the portfolio's open-position and trade-row counts first, then compare
them after the migration.

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 \
  --dbname=ai_crypto_bot_store \
  --file=migrations/phase-8.19-partial-profit-taking.sql
```

Verify the trade reason constraint and both index invariants:

```bash
sudo -u postgres psql --dbname=ai_crypto_bot_store --command="
SELECT conname, pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint
WHERE conrelid = 'public.\"AI_Crypto_Bot_Trades\"'::regclass
  AND conname = 'AI_Crypto_Bot_Trades_execution_reason_valid';
SELECT indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
    'AI_Crypto_Bot_Trades_position_side_key',
    'AI_Crypto_Bot_Trades_one_buy_per_position_key'
  )
ORDER BY indexname;
SELECT strategy_version, closed_trades, net_pnl, net_expectancy,
       profit_factor, win_rate_pct
FROM public.\"AI_Crypto_Bot_Strategy_Forward_Metrics\"
ORDER BY strategy_version;
"
```

## Phase 8.20 faster-strategy metrics

Phase 8.20 updates only the forward-metrics view so it includes both the
historical v3.0 strategy versions and the faster v3.1 paper versions. It does
not alter trades, positions, balances, or risk controls. Apply it after Phase
8.19 and before starting runtime code that emits v3.1 decisions. Back up the
database and use the same operator-managed stop/apply/verify/start procedure.

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 \
  --dbname=ai_crypto_bot_store \
  --file=migrations/phase-8.20-faster-paper-strategy-metrics.sql
```

Verify that all six historical/current strategy rows are returned:

```bash
sudo -u postgres psql --dbname=ai_crypto_bot_store --command="
SELECT strategy_version, closed_trades, trades_per_day
FROM public.\"AI_Crypto_Bot_Strategy_Forward_Metrics\"
ORDER BY strategy_version;
"
```

Confirm the constraint contains `PARTIAL_PROFIT_TAKE`, the side lookup index is
non-unique, the BUY-per-position index is unique and filtered to BUY rows, and
the view returns all three strategy versions. Confirm the pre/post position and
trade counts match. Install the matching runtime code only after the migration
is verified; restart it through the operator-managed procedure and confirm a
healthy cycle. This repository change does not apply the migration, deploy
code, or restart the Pi.

## Phase 8.18 shared strategy attribution

Phase 8.18 is required before starting the local v3 runtime. It adds
`strategy_version` to positions and trades, a last-checked exit timestamp,
trade-to-position linkage, one-open-position-per-market enforcement, strategy
indexes, the `AI_Crypto_Bot_Strategy_Forward_Metrics` view, and the two new
strategy-cap/market-ownership audit reasons. It also grants the configured AI
role read access to portfolios/positions/trades and the dashboard role access
to the metrics view. The migration fails closed if any configured role is
missing or if the AI role has write access to positions or trades.

The migration's partial unique index rejects duplicate currently open
positions for a market within a portfolio. If starting a new v3 experiment,
stop the runtime, make the required backup, and run the documented full paper
reset before applying Phase 8.18; do not silently delete conflicting rows to
make the migration succeed. The reset retains the single system portfolio and
sets its three balance fields to €2,000. Do not create per-strategy
portfolios.

Set all three GUCs to the exact login role names already configured in
`PAPER_DATABASE_USER`, `AI_DATABASE_USER`, and `DATABASE_USER`; these are role
names, not passwords:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store <<'SQL'
SELECT pg_catalog.set_config(
  'cryptopulse.paper_database_user',
  'ai_crypto_bot_paper_writer',
  false
);
SELECT pg_catalog.set_config(
  'cryptopulse.ai_database_user',
  'ai_crypto_bot_ai_reader',
  false
);
SELECT pg_catalog.set_config(
  'cryptopulse.dashboard_database_user',
  'ai_crypto_bot_dashboard_reader',
  false
);
\i migrations/phase-8.18-shared-portfolio-strategy-experiment.sql
SQL
```

Replace the example roles with the exact existing configured values. Apply
only after Phases 8.14–8.17 and a successful full reset. Confirm that the
columns, unique index and view exist, that there is exactly one system
portfolio, and that the view reports the three expected strategy versions:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store --command="
SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('AI_Crypto_Bot_Positions', 'AI_Crypto_Bot_Trades')
  AND column_name IN (
    'strategy_version', 'last_exit_checked_at', 'position_id'
  )
ORDER BY table_name, column_name;
SELECT indexname
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'AI_Crypto_Bot_Positions_one_open_market_per_portfolio_key';
SELECT strategy_version, closed_trades, trades_per_day, net_pnl,
       net_expectancy, profit_factor, win_rate_pct,
       avg_gross_return_pct, avg_round_trip_cost_pct,
       max_portfolio_drawdown_pct
FROM public.\"AI_Crypto_Bot_Strategy_Forward_Metrics\"
ORDER BY strategy_version;
SELECT count(*) AS system_portfolios
FROM public.\"AI_Crypto_Bot_Portfolios\"
WHERE user_id = '00000000-0000-4000-8000-000000000100';
"
```

Expected view labels are exactly `3.0.0-ema-4h`,
`3.0.0-donchian-regime`, and `3.0.0-xsmom-slow`; there must be exactly one
system portfolio and zero open positions immediately after reset. Re-ingest
fresh market/candle data and verify the analysis has enough closed 4h/1d
history before starting the updated runtime. Confirm `ENABLE_LIVE_TRADING=false`.
Never treat a local migration test as evidence that the Pi migration or reset
has run.

## Phase 8.21 historical analysis context

Phase 8.21 adds analysis-run fingerprints and decision links, decision and
execution-time quote context, candle-gap tracking, and stored paper-exit
evaluations. It does not change trade rules or execute trades. Apply it after
the preceding Pi migrations, with the runtime stopped, a verified backup, and
the matching local runtime code ready to install.

The migration requires four distinct, existing, least-privilege login roles:
the dashboard/API `DATABASE_USER`, `INGESTION_DATABASE_USER`,
`AI_DATABASE_USER`, and `PAPER_DATABASE_USER`. Read the exact role names from
the operator-managed local `.env`; enter role names only, never passwords.
Do not substitute the same role for multiple identities. First open SSH from
Windows PowerShell:

```powershell
ssh eric@192.168.0.50
```

If the prompt already reads `eric@raspberrypi:~ $`, you are already in the Pi
Linux shell: do not run `ssh` again or wrap the following commands in another
SSH command. Run them directly at that prompt. This interactive session can
prompt for the Pi `sudo` password; enter it only in the terminal, never in
chat.

Before opening `psql`, inspect only the four role-name settings in the
operator-managed environment file:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
grep -E '^(DATABASE_USER|INGESTION_DATABASE_USER|AI_DATABASE_USER|PAPER_DATABASE_USER)=' .env
```

These are role names, not passwords. Do not paste the output into chat. Use the
actual configured values below; the `REPLACE_WITH_...` strings are examples
and must never be submitted literally. All four values must be distinct.

At the Pi Linux-shell prompt, move to the migration directory and open one
`psql` session:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store
```

At the `ai_crypto_bot_store=#` prompt, set all four exact role names from the
Pi `.env`. Enter role names only, never passwords. Then include the migration
in that same session:

```sql
SELECT pg_catalog.set_config('cryptopulse.dashboard_database_user', 'REPLACE_WITH_DATABASE_USER', false);
SELECT pg_catalog.set_config('cryptopulse.ingestion_database_user', 'REPLACE_WITH_INGESTION_DATABASE_USER', false);
SELECT pg_catalog.set_config('cryptopulse.ai_database_user', 'REPLACE_WITH_AI_DATABASE_USER', false);
SELECT pg_catalog.set_config('cryptopulse.paper_database_user', 'REPLACE_WITH_PAPER_DATABASE_USER', false);
\i migrations/phase-8.21-historical-analysis-context.sql
```

Each `set_config` result must show a real configured PostgreSQL role name. If
any result contains `REPLACE_WITH_`, do not include the migration. The
migration must finish without SQL errors and show `COMMIT`.

If the migration reports an error after `BEGIN`, it has not committed. At the
`psql` prompt, run `ROLLBACK;`; if the `psql` connection has already closed,
its uncommitted transaction is rolled back on disconnect. Before attempting
again, verify the migration objects are absent:

```sql
SELECT
  to_regclass('public."AI_Crypto_Bot_Analysis_Runs"') AS analysis_runs,
  to_regclass('public."AI_Crypto_Bot_Analysis_Run_Decisions"') AS run_decisions,
  to_regclass('public."AI_Crypto_Bot_Candle_Gaps"') AS candle_gaps,
  to_regclass('public."AI_Crypto_Bot_Paper_Exit_Evaluations"') AS exit_evaluations;
```

All four results should be `NULL` before retrying with the corrected role
names. If any object exists or the rollback state is unclear, stop and inspect
the database before proceeding; do not rerun the migration blindly.

Before starting the runtime, confirm the four new tables exist:

```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'AI_Crypto_Bot_Analysis_Runs',
    'AI_Crypto_Bot_Analysis_Run_Decisions',
    'AI_Crypto_Bot_Candle_Gaps',
    'AI_Crypto_Bot_Paper_Exit_Evaluations'
  )
ORDER BY table_name;
```

Expect exactly four rows. Inspect the new tables and modified context tables
and their constraints with:

```text
\d+ public."AI_Crypto_Bot_Analysis_Runs"
\d+ public."AI_Crypto_Bot_Analysis_Run_Decisions"
\d+ public."AI_Crypto_Bot_Candle_Gaps"
\d+ public."AI_Crypto_Bot_Paper_Exit_Evaluations"
\d+ public."AI_Crypto_Bot_Market_Data"
\d+ public."AI_Crypto_Bot_AI_Decisions"
\d+ public."AI_Crypto_Bot_Paper_Execution_Audit"
```

Confirm the effective grants using the configured role names in this query:

```sql
SELECT
  has_table_privilege('REPLACE_WITH_DATABASE_USER',
    'public."AI_Crypto_Bot_Analysis_Runs"', 'SELECT') AS dashboard_reads_runs,
  has_table_privilege('REPLACE_WITH_INGESTION_DATABASE_USER',
    'public."AI_Crypto_Bot_Candle_Gaps"', 'INSERT') AS ingestion_inserts_gaps,
  has_table_privilege('REPLACE_WITH_INGESTION_DATABASE_USER',
    'public."AI_Crypto_Bot_Candle_Gaps"', 'UPDATE') AS ingestion_updates_gaps,
  has_table_privilege('REPLACE_WITH_AI_DATABASE_USER',
    'public."AI_Crypto_Bot_Analysis_Runs"', 'INSERT') AS ai_inserts_runs,
  has_table_privilege('REPLACE_WITH_AI_DATABASE_USER',
    'public."AI_Crypto_Bot_Analysis_Run_Decisions"', 'INSERT') AS ai_links_decisions,
  has_table_privilege('REPLACE_WITH_PAPER_DATABASE_USER',
    'public."AI_Crypto_Bot_Paper_Exit_Evaluations"', 'INSERT') AS paper_inserts_exits,
  has_table_privilege('REPLACE_WITH_PAPER_DATABASE_USER',
    'public."AI_Crypto_Bot_Paper_Exit_Evaluations"', 'SELECT') AS paper_reads_exits;
```

The required write/read checks should be `true`; `paper_reads_exits` should be
`false` unless a pre-existing inherited grant provides broader access. If any
result differs, inspect the grants and resolve it before starting; do not
revoke unrelated existing privileges automatically.

Exit `psql` with `\q`. The documented `npm run validate` checks only the
read-only API identity; starting the matching runtime validates all four
runtime role contracts. Start the service only after the migration, schema,
grants, and runtime code are verified. Then confirm a healthy runtime cycle
using the operator procedure. The retention planner does not delete data; the
new provenance tables have no expiry cutoff. The one-minute candle and
AI-decision history retain their existing documented planning windows. Local
PGlite validation is not production evidence. The operator reports applying
this migration and starting the runtime on 2026-12-03; see the [implementation
report](../../docs/reports/PHASE_8_21_HISTORICAL_ANALYSIS_CONTEXT_REPORT.md)
for the reported checks and remaining verification.
The retention planner does not delete data; the new provenance tables have no
expiry cutoff. The one-minute candle and AI-decision history retain their
existing documented planning windows. These local changes do not mean the Pi
migration, code rollout, or production checks have occurred.

## Volgende migraties en fouten

- Controleer migratiebestanden en eventuele volgorde-afhankelijkheden in de
  projectdocumentatie voordat je een nieuw SQL-bestand toepast.
- Maak een verse backup vóór iedere schemawijziging.
- Voer elk SQL-bestand precies één keer uit met
  `--set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store --file=<bestand>`.
- Controleer na iedere migratie de uitvoer voordat je de volgende toepast.
- De scripts gebruiken transactionele DDL. Bij een fout: stop, bewaar de
  volledige foutmelding en inspecteer de databaseschema-objecten. Voer een
  migration niet blind opnieuw uit en wijzig een migration niet om een
  bestaande-objectfout te omzeilen.
- Pas geen migratie toe op Supabase; de Raspberry Pi PostgreSQL is de actieve
  database. Deze procedure wijzigt geen watched markets, saldo, tradehistorie
  of productiegegevens buiten de expliciet beschreven SQL-migratie.

De Phase 8.13- en 8.14-migraties zijn schemawijzigingen, geen
paper-trading-reset. Zie [de aparte resetprocedure](paper-trading-reset.md)
alleen als je bewust een nieuwe paper-tradingrun wilt starten.

## Phase 8.22 Analytics decision-summary index

The 2026-12-04 Analytics 503 investigation found that the decision-summary
query exceeded the Pi runtime's 5-second default query timeout. Phase 8.22 adds
one covering index; it changes no table data or privileges. The matching
runtime update replaces repeated materialized-result scans with one
`GROUPING SETS` aggregation. Pull the commit containing both files before
applying the migration, and do not deploy the runtime change until the index
has been verified.

After following the stop, backup, and checkout checks above, apply the
migration as the PostgreSQL schema owner in the existing interactive Pi shell:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 \
  --dbname=ai_crypto_bot_store \
  --file=migrations/phase-8.22-analytics-decision-summary-index.sql
```

Verify the index definition interactively to avoid PowerShell/SSH quote
rewriting. Expect exactly one row with the included summary columns:

```powershell
ssh -t eric@192.168.0.50
```

At the Pi shell, open `psql`:

```bash
sudo -u postgres psql -X --dbname=ai_crypto_bot_store
```

Run this query at the `psql` prompt:

```sql
SELECT indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'AI_Crypto_Bot_AI_Decisions'
  AND indexname = 'AI_Crypto_Bot_AI_Decisions_analytics_summary_idx';
```

Exit `psql` with `\q`, then exit the Pi shell with `exit`.

If the migration fails or the index already exists, stop and inspect the
catalog; do not retry blindly. Restart the runtime only after the index
verification succeeds and the matching runtime code is installed.

## Phase 8.23 Candle autovacuum thresholds

The candle table's estimated dead tuples exceeded the default regular-vacuum
trigger at the observed table size, and the table had no custom autovacuum
options. Phase 8.23 lowers the regular and insert-triggered vacuum thresholds
for `AI_Crypto_Bot_Candles` only. It changes no table data, schema, indexes,
grants, or runtime code. PostgreSQL schedules autovacuum asynchronously, so
applying the settings does not run a vacuum immediately and no runtime restart
is needed.

After the stop, backup, and checkout checks above, apply the migration as the
PostgreSQL schema owner in the existing interactive Pi shell:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 \
  --dbname=ai_crypto_bot_store \
  --file=migrations/phase-8.23-candle-autovacuum-tuning.sql
```

Verify the four table-specific options interactively:

```powershell
ssh -t eric@192.168.0.50
```

At the Pi shell, open `psql`:

```bash
sudo -u postgres psql -X --dbname=ai_crypto_bot_store
```

Run this query at the `psql` prompt; expect exactly the four configured
options:

```sql
SELECT option
FROM pg_catalog.pg_class AS relation
CROSS JOIN LATERAL unnest(relation.reloptions) AS option
WHERE relation.oid = 'public."AI_Crypto_Bot_Candles"'::regclass
ORDER BY option;
```

Exit `psql` with `\q`, then exit the Pi shell with `exit`. After a suitable
interval, check `n_dead_tup`, `last_autovacuum`, and `autovacuum_count` in
`pg_stat_user_tables` to confirm that maintenance is running. If the migration
fails or the options do not match, stop and inspect the catalog; do not retry
blindly.

### Operator-reported verification (2026-12-06)

The operator-shared Pi query output showed all four configured `reloptions`,
592,723 estimated live tuples, 8,818 estimated dead tuples,
`last_autovacuum=2026-12-06 20:47:24.609207+01`, and
`autovacuum_count=1` at approximately 20:51 +01. This confirms the settings
were present and an autovacuum run was recorded. The output was supplied by
the operator and was not independently queried from this workspace; it does
not establish that autovacuum alone caused or permanently resolves the prior
timeout.

## Phase 8.24 Mean-reversion exit reasons

Phase 8.24 extends the existing
`AI_Crypto_Bot_Trades_execution_reason_valid` check constraint to accept
`MEANREV_STOP_LOSS_EXIT` and `MEANREV_TRAILING_TP_EXIT`. It adds no tables,
columns, indexes, or data. Apply it only after the runtime is stopped, a
backup is available, and the reviewed migration file is present on the Pi:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 \
  --dbname=ai_crypto_bot_store \
  --file=migrations/phase-8.24-meanrev-exit-reasons.sql
```

Verify the updated constraint interactively before deploying the matching
runtime:

```powershell
ssh -t eric@192.168.0.50
```

At the Pi shell, start `psql` and run the query:

```bash
sudo -u postgres psql -X --dbname=ai_crypto_bot_store
```

```sql
SELECT pg_get_constraintdef(oid)
FROM pg_catalog.pg_constraint
WHERE conname = 'AI_Crypto_Bot_Trades_execution_reason_valid';
```

Confirm the definition includes both mean-reversion reasons. Exit `psql` with
`\q` and exit the Pi shell. If the migration fails or the expected constraint
is absent, stop and inspect the catalog; do not retry blindly. This migration
does not require a paper-portfolio reset.

## Phase 8.25 XSMOM forward metrics

Phase 8.25 adds `3.1.1-xsmom-daily` to the strategy versions reported by the
forward-metrics view. It must follow Phase 8.24 and changes no portfolio rows.
After the runtime stop, backup, checkout, and Phase 8.24 checks above, apply
the view migration as the PostgreSQL schema owner in the existing interactive
Pi shell:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 \
  --dbname=ai_crypto_bot_store \
  --file=migrations/phase-8.25-xsmom-overextension-metrics.sql
```

Verify that the view exposes the new strategy version:

```powershell
ssh -t eric@192.168.0.50
```

At the Pi shell, open `psql` and run:

```bash
sudo -u postgres psql -X --dbname=ai_crypto_bot_store
```

```sql
SELECT strategy_version
FROM public."AI_Crypto_Bot_Strategy_Forward_Metrics"
WHERE strategy_version = '3.1.1-xsmom-daily';
```

Expect exactly one row. If the migration fails or the version is absent, stop
and inspect the view; do not retry blindly. No portfolio reset is required.

## Phase 8.26 persistent XSMOM rebalance clock

> **Retired on 2026-12-14.** The XSMOM strategy and its rebalance clock were removed
> from the runtime. `XSMOM_REBALANCE_CLOCK_MODE` is ignored and can be removed from
> the Pi `.env`. The table stays in place but is no longer read or written. The steps
> below are history; do not activate persistent mode.

Phase 8.26 adds a persistent clock for `3.1.1-xsmom-daily`. It follows the
Phase 8.21 analysis-run/decision-link tables and does not change strategy
thresholds, stops, or cooldowns. The backfill accepts only the newest completed
run with a complete linked decision set and explicit `rebalanceDue=true` for
every eligible XSMOM decision. It does not infer a rebalance from BUY/SELL
trades. The production read-only check before preparing this migration found
79 completed Phase 8.21 XSMOM runs, with 6,763 eligible XSMOM decisions and
zero whose stored `rebalanceDue` was true; therefore no historical timestamp
was backfilled. If newer qualifying evidence exists
when you apply the migration, inspect its linked run before accepting the
result. An empty table is valid and means the first persistent-mode analysis
is due.

The runtime remains in `legacy` mode unless you explicitly set
`XSMOM_REBALANCE_CLOCK_MODE=persistent`. Keep it at the safe default while
installing and verifying the migration. The migration must be applied by the
schema owner while the runtime is stopped, after the checkout contains the
Phase 8.26 SQL and matching runtime code, with a verified backup. No portfolio
reset is required.

Open één interactieve SSH-sessie vanuit Windows PowerShell. Gebruik deze
sessie voor runtime-stop, backup, `psql`, verificatie en runtime-start; sluit
de SSH-sessie niet tussen de stappen:

```powershell
ssh -t eric@192.168.0.50
```

Voer bij de Pi-Linux-shellprompt eerst sudo-authenticatie uit. Dit vraagt
eenmaal om je sudo-wachtwoord en houdt de sudo-cache actief voor de volgende
commando's in deze sessie:

```bash
sudo -v
```

Stop de runtime en controleer de status:

```bash
sudo systemctl stop cryptopulse-runtime.service
sudo systemctl show -p ActiveState --value cryptopulse-runtime.service
```

De status moet `inactive` zijn. Maak en controleer vervolgens een backup
volgens de backupstap hierboven. Ga daarna verder vanuit dezelfde shell:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store
```

Voer bij de `psql`-prompt de exacte AI-runtimerolnaam uit de
operatorbeheerde `.env` in (alleen de rolnaam, nooit het wachtwoord) en laad
daarna de migratie in dezelfde sessie:

```sql
SELECT pg_catalog.set_config('cryptopulse.ai_database_user', 'REPLACE_WITH_AI_DATABASE_USER', false);
\i migrations/phase-8.26-xsmom-rebalance-clock.sql
```

Do not submit the placeholder literally. The setting must return the actual
configured AI role. The migration must finish with `COMMIT`; on any error,
stop, run `ROLLBACK;` if the session remains open, and inspect the schema
before retrying.

Verify the table, any evidence-backed state, and the AI role's narrowly scoped
privileges in `psql`:

```sql
SELECT to_regclass('public."AI_Crypto_Bot_Strategy_Rebalance_State"') AS state_table;
SELECT portfolio_id, strategy_version, last_rebalance_at, last_analysis_run_id
FROM public."AI_Crypto_Bot_Strategy_Rebalance_State";
SELECT
  has_table_privilege('REPLACE_WITH_AI_DATABASE_USER',
    'public."AI_Crypto_Bot_Strategy_Rebalance_State"', 'SELECT') AS can_select,
  has_table_privilege('REPLACE_WITH_AI_DATABASE_USER',
    'public."AI_Crypto_Bot_Strategy_Rebalance_State"', 'INSERT') AS can_insert,
  has_table_privilege('REPLACE_WITH_AI_DATABASE_USER',
    'public."AI_Crypto_Bot_Strategy_Rebalance_State"', 'UPDATE') AS can_update,
  has_table_privilege('REPLACE_WITH_AI_DATABASE_USER',
    'public."AI_Crypto_Bot_Strategy_Rebalance_State"', 'DELETE') AS can_delete;
```

Substitute the same actual role name in the privilege query. The table lookup
must return the quoted table name; SELECT/INSERT/UPDATE must be true and DELETE
must be false. An empty state query is expected if no complete due run existed
at migration time. If a row exists, verify its source run and completeness:

```sql
SELECT state.last_rebalance_at, run.analysis_run_id, run.status,
       run.analyzed_markets, count(decision.id) AS linked_xsmom_decisions,
       count(decision.id) FILTER (
         WHERE decision.indicators ->> 'universeEligible' = 'true'
       ) AS eligible_decisions,
       count(decision.id) FILTER (
         WHERE decision.indicators ->> 'universeEligible' = 'true'
           AND decision.indicators ->> 'rebalanceDue' = 'true'
       ) AS due_eligible_decisions
FROM public."AI_Crypto_Bot_Strategy_Rebalance_State" AS state
JOIN public."AI_Crypto_Bot_Analysis_Runs" AS run
  ON run.analysis_run_id = state.last_analysis_run_id
JOIN public."AI_Crypto_Bot_Analysis_Run_Decisions" AS link
  ON link.analysis_run_id = run.analysis_run_id
JOIN public."AI_Crypto_Bot_AI_Decisions" AS decision
  ON decision.id = link.decision_id
 AND decision.strategy_version = state.strategy_version
GROUP BY state.last_rebalance_at, run.analysis_run_id, run.status, run.analyzed_markets;
```

For each state row, `run.status` must be `COMPLETED`,
`linked_xsmom_decisions` must equal `run.analyzed_markets`,
`eligible_decisions` must be positive, and `due_eligible_decisions` must equal
`eligible_decisions`. Stop and investigate any mismatch. Do not manually seed
or repair the state from trade timestamps.

### Explicitly activating persistent mode

Only after migration and verification succeed, explicitly set this line in the
Pi runtime's operator-managed `raspberry-pi/.env`:

```dotenv
XSMOM_REBALANCE_CLOCK_MODE=persistent
```

Edit the file on the Pi, save it, and restart the service in the same SSH
session (zolang de sudo-cache actief is):

```bash
nano ~/ai-crypto-pulse-bot/raspberry-pi/.env
sudo systemctl restart cryptopulse-runtime.service
sudo systemctl show -p ActiveState --value cryptopulse-runtime.service
```

Proceed only when the service reports `active`. The first cycle can be due
when the state is empty; if it is due, the state advances only after the
complete successful decision set is persisted. A failed or partial run must
not advance it. Later SELLs, including stop/exit SELLs, must leave
`last_rebalance_at` unchanged.

Inspect structured events in the systemd journal:

```bash
sudo journalctl -u cryptopulse-runtime.service --since "15 minutes ago" --no-pager \
  | grep -E '"event":"ai_xsmom_rebalance_clock(_updated|_future_timestamp)?"'
```

For `ai_xsmom_rebalance_clock`, verify `mode` is `persistent`, inspect
`lastClockTimestamp` and `rebalanceDue`, and require `completeDecisionSet=true`.
`stateUpdateRequested=true` means a due complete decision set is being advanced.
After a successful run, `ai_xsmom_rebalance_clock_updated` should report the
same analysis run, strategy version, and new `lastRebalanceAt`. A
`ai_xsmom_rebalance_clock_future_timestamp` warning is unexpected and means the
clock failed closed; stop and inspect the stored timestamp and system clock.
For a non-due run, no update event is expected. Confirm any SELLs do not change
the state row with the read-only query above.

If runtime preflight or analysis fails, restore
`XSMOM_REBALANCE_CLOCK_MODE=legacy` and restart using the operator procedure;
do not delete the migration or infer a replacement timestamp. Persistent mode
can change rebalance frequency; performance impact is unknown and this change
does not establish profitability.

### Operator-reported verification (2026-12-09)

The operator reports that the strategy code is on the Pi and both Phase 8.24
and Phase 8.25 were applied. Shared `psql` output showed the execution-reason
constraint includes `MEANREV_STOP_LOSS_EXIT` and
`MEANREV_TRAILING_TP_EXIT`, and the forward-metrics query returned exactly
one `3.1.1-xsmom-daily` row. This is operator-provided output, not an
independent query from this workspace. The runtime's post-migration active
state and strategy behavior have not been independently verified.

## Phase 8.27 Inventory Scalper metadata and attribution

Phase 8.27 is an additive migration for the experimental, paper-only
`3.2.0-inventory-scalper` pilot. It adds immutable position target/stop/expiry
metadata, backfills and requires execution-audit strategy versions, extends
audit/trade reason constraints, and registers the version in the existing
forward-metrics view. It creates no tables and does not reset paper history.
Operator-shared output on 2026-12-10 confirms the migration checks passed on
the Pi, whose checkout was at `149b8bb`. The first runtime startup then failed
because the configured `PAPER_DATABASE_USER` lacked SELECT on the new audit
`strategy_version` column. The operator applied Phase 8.28; later output
showed `runtime_started` on port 3002, an unauthenticated local session
response of `401`, and restored dashboard access. Do not rerun Phase 8.27 or
8.28 on this Pi. The static Vercel dashboard update and scalper behavior
remain unverified.

For an environment where Phase 8.27 has not yet been applied, first review the
SQL and verify a backup. Keep the runtime stopped while applying and verifying
the migration. Use the single interactive SSH session and sudo-cache procedure
at the top of this runbook. Since Phase 8.27 has no session-scoped role
settings, apply it as the PostgreSQL owner:

```bash
sudo -u postgres psql \
  --dbname=ai_crypto_bot_store \
  --file=migrations/phase-8.27-inventory-scalper-metadata.sql
```

Require `COMMIT` and stop on any error; do not retry blindly or modify the
migration to use `IF NOT EXISTS`. In the same `psql` session, verify the
metadata columns, audit attribution, reason constraints, immutable trigger,
and forward-metrics registration:

```sql
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'AI_Crypto_Bot_Positions'
  AND column_name IN (
    'target_price', 'stop_price', 'expiry_timestamp', 'target_net_profit_pct'
  )
ORDER BY column_name;

SELECT count(*) AS missing_audit_strategy_versions
FROM public."AI_Crypto_Bot_Paper_Execution_Audit"
WHERE strategy_version IS NULL OR pg_catalog.btrim(strategy_version) = '';

SELECT count(*) AS scalper_positions_missing_metadata
FROM public."AI_Crypto_Bot_Positions"
WHERE strategy_version = '3.2.0-inventory-scalper'
  AND (target_price IS NULL OR stop_price IS NULL OR expiry_timestamp IS NULL
       OR target_net_profit_pct IS NULL);

SELECT strategy_version
FROM public."AI_Crypto_Bot_Strategy_Forward_Metrics"
WHERE strategy_version = '3.2.0-inventory-scalper';

SELECT trigger.tgname, trigger.tgenabled
FROM pg_catalog.pg_trigger AS trigger
WHERE trigger.tgrelid = 'public."AI_Crypto_Bot_Positions"'::regclass
  AND trigger.tgname =
    'AI_Crypto_Bot_Positions_inventory_scalper_metadata_immutable';
```

The audit and missing-metadata counts must be zero; the metrics query and
trigger lookup must each return one row. Confirm the trigger is enabled. For
an environment not yet deployed, install the matching Pi runtime and static
dashboard through the operator's normal process, keeping PAPER mode active
and `ENABLE_LIVE_TRADING=false`. For the current Pi, operator-shared output
confirms runtime/API startup and dashboard authentication after Phase 8.28.
Verify application-level strategy behavior before considering the pilot
active. Do not infer profitability from a successful migration or service
start.

## Phase 8.28 Inventory Scalper paper-role audit-column grant

Phase 8.28 fixes the runtime contract failure observed after Phase 8.27:
`PAPER_TRADING_CONTRACT_INVALID` with
`MISSING_PAPER_EXECUTION_AUDIT_SELECT_COLUMN_PRIVILEGE:strategy_version`.
It grants the configured `PAPER_DATABASE_USER` SELECT on only the
`strategy_version` column of `AI_Crypto_Bot_Paper_Execution_Audit`. It changes
no table data or schema and does not grant table-wide SELECT. Keep the runtime
stopped until the grant is applied and verified.

The operator reports applying this migration on the Pi on 2026-12-10. The
runtime subsequently logged `runtime_started`, the local unauthenticated
session endpoint returned `401`, and dashboard access was restored. Do not
reapply Phase 8.28 on that Pi.

Use the exact role name from the Pi-local `.env`; do not display or share the
password. After pulling the commit containing this migration and making a
verified backup, open `psql` as the schema owner:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
grep '^PAPER_DATABASE_USER=' .env
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store
```

At the `psql` prompt, set the GUC to the exact `PAPER_DATABASE_USER` role
shown by the first command, then apply the migration:

```sql
SELECT pg_catalog.set_config(
  'cryptopulse.paper_database_user',
  'REPLACE_WITH_PAPER_DATABASE_USER',
  false
);
\i migrations/phase-8.28-inventory-scalper-audit-select.sql
```

Do not submit the placeholder literally. Require `COMMIT`; stop on any error
and do not rerun blindly. Verify the four required audit-column privileges
while preserving the non-table-wide grant:

```sql
SELECT
  pg_catalog.has_column_privilege(
    'REPLACE_WITH_PAPER_DATABASE_USER',
    'public."AI_Crypto_Bot_Paper_Execution_Audit"',
    'evaluation_run_id', 'SELECT'
  ) AS can_select_evaluation_run_id,
  pg_catalog.has_column_privilege(
    'REPLACE_WITH_PAPER_DATABASE_USER',
    'public."AI_Crypto_Bot_Paper_Execution_Audit"',
    'portfolio_id', 'SELECT'
  ) AS can_select_portfolio_id,
  pg_catalog.has_column_privilege(
    'REPLACE_WITH_PAPER_DATABASE_USER',
    'public."AI_Crypto_Bot_Paper_Execution_Audit"',
    'decision_id', 'SELECT'
  ) AS can_select_decision_id,
  pg_catalog.has_column_privilege(
    'REPLACE_WITH_PAPER_DATABASE_USER',
    'public."AI_Crypto_Bot_Paper_Execution_Audit"',
    'strategy_version', 'SELECT'
  ) AS can_select_strategy_version,
  pg_catalog.has_table_privilege(
    'REPLACE_WITH_PAPER_DATABASE_USER',
    'public."AI_Crypto_Bot_Paper_Execution_Audit"',
    'SELECT'
  ) AS has_table_wide_select;
```

The four column results must be `true`; `has_table_wide_select` must remain
`false`. Exit with `\q`, then clear the stopped unit's failure state and start
the runtime:

```bash
sudo systemctl reset-failed cryptopulse-runtime.service
sudo systemctl start cryptopulse-runtime.service
sudo systemctl --no-pager --full status cryptopulse-runtime.service
curl -sS -o /dev/null -w 'HTTP %{http_code}\n' \
  http://127.0.0.1:3002/api/v1/auth/session
```

Require `active (running)` and `HTTP 401` for the unauthenticated local
session check. Inspect recent journal entries for successful startup and no
`PAPER_TRADING_CONTRACT_INVALID` before testing dashboard login. If startup
fails or the local API is still unavailable, stop the restart loop and
diagnose the new error before proceeding. The static Vercel dashboard rollout
is separate.

## Phase 8.29/8.30 Analytics and AI candle query performance

**Production status (2026-12-11):** The operator reports that runtime commit
`a3272af` was deployed on the Pi and Phases 8.29/8.30 were applied. A
read-only PostgreSQL verification confirms the summary table, 1,021,158
backfilled decisions matching the source count, dashboard SELECT privilege,
three enabled summary triggers, and the expected candle covering index
(observed size 88 MB). The running service/version and post-rollout latency
have not been independently measured. **Do not re-run these migrations on the
current database**; they create objects without `IF NOT EXISTS`.

These changes target two measured database paths without changing strategy
inputs:

- Phase 8.29 adds an hourly decision-summary table with insert, update, and
  delete maintenance. Analytics uses full interior hours from the summary and
  reads the original decision table for the exact first/last-hour edges.
  The migration backfills all decisions in one transaction and locks the
  decision table against writes during that backfill.
- Phase 8.30 adds a covering index for the existing bounded AI candle reads.
  It does not reduce the 150-candle strategy input. The index adds storage and
  candle-write cost; check free disk before applying it.

The deployment changes expected behavior, but does not guarantee every cold
read will be fast or eliminate Agent ERROR/Analytics 503. Phase 8.29 replaces
repeated Analytics aggregation over full interior hours with summary reads;
edge hours remain raw and exact. Phase 8.30 may avoid heap reads for the AI
candle query when PostgreSQL can use an index-only scan. It preserves all 150
candles and therefore should not itself change strategy decisions. The new
88 MB index adds disk use and write overhead; monitor free space, candle
upsert timings, Analytics duration, and new timeout/error events before
claiming a production improvement.

The apply sequence below records the operator procedure used for these phases;
it is retained for audit/reference and **must not be repeated on the current
Pi**. For any future fresh database, first pull the reviewed runtime commit,
stop the service, take a verified backup, and run migrations only once, in a
maintenance window. Phase 8.29 performs a full historical backfill and blocks
decision writes while it runs.

In the existing interactive Pi shell, confirm the dashboard database role
without showing any password, then connect as the schema owner:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
grep '^DATABASE_USER=' .env
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store
```

At the `psql` prompt, set the exact `DATABASE_USER` value from `.env` and
apply each migration once, in order:

```sql
SELECT pg_catalog.set_config(
  'cryptopulse.dashboard_database_user',
  'REPLACE_WITH_DATABASE_USER',
  false
);
\i migrations/phase-8.29-hourly-decision-summary.sql
\i migrations/phase-8.30-covering-candle-read-index.sql
```

Do not submit the placeholder literally. Require each migration to report
`COMMIT`. If Phase 8.29 commits but Phase 8.30 fails, keep the runtime stopped,
inspect the failure and schema, and do not rerun Phase 8.29. Stop on any
unexpected object collision; do not use `IF NOT EXISTS`.

Verify the historical total, dashboard SELECT privilege, enabled maintenance
triggers, and covering-index definition in the same `psql` session:

```sql
SELECT
  COALESCE(SUM(decision_count), 0)::text AS summarized_decisions,
  (SELECT COUNT(*)::text
   FROM public."AI_Crypto_Bot_AI_Decisions") AS source_decisions
FROM public."AI_Crypto_Bot_Decision_Summary_Hours"
WHERE dimension = 'total';

SELECT pg_catalog.has_table_privilege(
  'REPLACE_WITH_DATABASE_USER',
  'public."AI_Crypto_Bot_Decision_Summary_Hours"',
  'SELECT'
) AS dashboard_can_read_summary;

SELECT trigger.tgname, trigger.tgenabled
FROM pg_catalog.pg_trigger AS trigger
WHERE trigger.tgrelid =
  'public."AI_Crypto_Bot_AI_Decisions"'::regclass
  AND trigger.tgname IN (
    'AI_Crypto_Bot_AI_Decisions_hourly_summary_insert',
    'AI_Crypto_Bot_AI_Decisions_hourly_summary_update',
    'AI_Crypto_Bot_AI_Decisions_hourly_summary_delete'
  )
ORDER BY trigger.tgname;

SELECT indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'AI_Crypto_Bot_Candles'
  AND indexname = 'AI_Crypto_Bot_Candles_strategy_read_idx';
```

The two decision totals must match, the privilege must be `true`, all three
triggers must be enabled (`tgenabled = 'O'`), and the index query must return
one row with the OHLCV `INCLUDE` columns. These conditions have been
independently confirmed by a read-only PostgreSQL query on the current Pi. For
a future installation, stop if any check differs; only then start the runtime
and verify startup, Analytics access, and an AI cycle using the normal
operator procedure. Compare observed Analytics/candle query durations and
error logs before concluding that production latency improved.

## Phase 8.32 AI Trader

Phase 8.32 adds `AI_Crypto_Bot_AI_Trader_Runs` and `AI_Crypto_Bot_AI_Trader_Signals`, adds `ai-trader` to the strategy-switch key check and grants the paper role SELECT and INSERT on both tables. It changes no rows. The `postgres` user cannot read files under `/home/eric`, so pipe the file into `psql` instead of using `\i`:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
sudo systemctl stop cryptopulse-runtime.service
grep '^PAPER_DATABASE_USER=' .env
( echo "SELECT pg_catalog.set_config('cryptopulse.paper_database_user','ai_crypto_bot_paper_writer',false);"; cat migrations/phase-8.32-ai-trader.sql ) | sudo -u postgres psql -X --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store
sudo systemctl start cryptopulse-runtime.service
```

Use the exact `PAPER_DATABASE_USER` value in place of `ai_crypto_bot_paper_writer` if it differs. The output must end in `COMMIT`. Verify:

```sql
SELECT pg_catalog.has_table_privilege('ai_crypto_bot_paper_writer', 'public."AI_Crypto_Bot_AI_Trader_Runs"', 'SELECT, INSERT') AS runs,
       pg_catalog.has_table_privilege('ai_crypto_bot_paper_writer', 'public."AI_Crypto_Bot_AI_Trader_Signals"', 'SELECT, INSERT') AS signals;
```

Then enable the AI Trader in the Pi `.env` (see `.env.example`: `AI_TRADER_ENABLED=true`, `AI_TRADER_PROVIDER`, `ANTHROPIC_API_KEY` for the API provider) and restart the runtime. Skipping the migration is safe: the AI Trader then finds no tables and stays inert.

### AI Trader with the Claude CLI (Claude Pro subscription)

1. Install the CLI on the Pi as user `eric` (see the Claude Code installation page) and log in once: run `claude`, choose the subscription login and finish the browser/code step. Check with `claude -p "say ok"`.
2. Find the absolute path with `which claude` (often `/home/eric/.local/bin/claude`).
3. In `.env`: `AI_TRADER_ENABLED=true`, `AI_TRADER_PROVIDER=claude-cli`, `AI_TRADER_CLI_COMMAND=/home/eric/.local/bin/claude` (the service has a short PATH), no `ANTHROPIC_API_KEY`.
4. The systemd unit now lists the CLI's config folders as writable (`ReadWritePaths`). Copy it and reload: `sudo cp deploy/cryptopulse-runtime.service /etc/systemd/system/ && sudo systemctl daemon-reload`, then restart the runtime.
5. Each call costs about 10-15k tokens of fixed CLI overhead on top of the brief; the default daily cap for this provider is 1,500,000 tokens. Calls count against your Pro usage limits.

## Phase 8.31 strategy switches

Phase 8.31 adds `AI_Crypto_Bot_Strategy_Switches` (append-only, newest row per strategy wins), allows the audit reason `STRATEGY_DISABLED`, and grants the paper role SELECT and INSERT on the new table. It changes no rows. Apply it once, with the runtime stopped, after pulling the matching code:

```bash
cd ~/ai-crypto-pulse-bot/raspberry-pi
sudo systemctl stop cryptopulse-runtime.service
grep '^PAPER_DATABASE_USER=' .env
sudo -u postgres psql -X --set=ON_ERROR_STOP=1 --dbname=ai_crypto_bot_store
```

At the `psql` prompt (use the exact `PAPER_DATABASE_USER` value; do not submit the placeholder):

```sql
SELECT pg_catalog.set_config('cryptopulse.paper_database_user', 'REPLACE_WITH_PAPER_DATABASE_USER', false);
\i migrations/phase-8.31-strategy-switches.sql
```

The migration must report `COMMIT`. Verify, then restart the runtime:

```sql
SELECT pg_catalog.has_table_privilege('REPLACE_WITH_PAPER_DATABASE_USER',
  'public."AI_Crypto_Bot_Strategy_Switches"', 'SELECT, INSERT') AS paper_can_use_switches;
SELECT pg_get_constraintdef(oid) LIKE '%STRATEGY_DISABLED%' AS audit_allows_reason
FROM pg_constraint WHERE conname = 'AI_Crypto_Bot_Paper_Execution_Audit_reason_valid';
```

```bash
sudo systemctl start cryptopulse-runtime.service
```

If the migration is skipped the bot keeps running with every strategy enabled, but a switch cannot be saved (the Settings page reports an error).

## Phase 8.35 live trading preparation

Creates the trading-mode table, the live order log and the live profile/portfolio. Same procedure as 8.31 (stop the runtime, `set_config('cryptopulse.paper_database_user', ...)`, then `\i migrations/phase-8.35-live-trading-preparation.sql`, expect `COMMIT`). Verify with `has_table_privilege` on `AI_Crypto_Bot_Trading_Mode` (SELECT, INSERT) and `AI_Crypto_Bot_Live_Orders` (SELECT, INSERT, UPDATE) for the paper role, then start the runtime. Without it the app stays in PAPER and the Settings card reports live as unavailable. Not yet applied.
