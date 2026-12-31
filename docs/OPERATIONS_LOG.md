# Operations Log

Belangrijke operationele gebeurtenissen worden hier geregistreerd.

---

### Date

2026-12-29

### Event Type

Deployment (pull and runtime restart on the Raspberry Pi): Trend Pullback phase pause from 70% of markets down over 24 h

### Summary

Operator-approved, commit `70da40a`, no migration. The Pi was pulled from `6d08675` to `70da40a` (`git pull --ff-only`); there `node --check` on the three changed files and 175 focused tests passed. `cryptopulse-runtime` was restarted at 00:11:12 UTC (01:11 CET), right after the cycle of slot 00:10 had completed, so the 4-hour and daily candles of 00:00 were already in. The service is active (PID 139375, NRestarts 0); the first cycle (slot 00:15) completed at about 00:17:50 with analysis, trading and exits COMPLETED and no warning or error lines. Ingestion status `partial`, as in the cycles before the restart. Last AI review before the restart (00:01 UTC): RISK_OFF, 71% down over 24 h, so Trend Pullback was still paused.

---

### Date

2026-12-28

### Event Type

Deployment: drawdown peak follows realized profit only (migration 8.40, pull and runtime restart on the Raspberry Pi), dashboard start date changed

### Summary

Operator decision. Commit `6d08675`; the other commits pulled with it (`bd3af8b` to `c829672`) hold only research scripts and reports. Migration 8.40 added `AI_Crypto_Bot_Portfolios.peak_reset_at`. Then on the system portfolio: `peak_reset_at` = 20:12:37 UTC (keeps the evening's peak reset) and `created_at` from 2026-11-11 to 2026-12-16 21:03:46 UTC, the first trade, so the dashboard reads "Started with €1,000.00 on 16 Dec 2026". Peak 1,051.81, entry block 894.04, emergency stop 841.45. Tests: 207 local, 128 on the Pi (Node 20.19.2), all passed. Runtime restarted at 20:17:55 UTC right after a completed cycle (NRestarts 0, database connected, contracts valid). First cycle (slot 20:20) completed at about 20:23 UTC: trading and position exits completed, no open positions, no trades (2 AI Trader BUY signals skipped as STALE_DECISION).

---

### Date

2026-12-28

### Event Type

Production data change: paper budget from EUR 2,000 to EUR 1,000 (operator request; no migration, no restart)

### Summary

Applied at 20:00:29 UTC in one transaction on the system portfolio, with 0 open positions. Starting balance 2,000.00 to 1,000.00, available balance and portfolio value 2,051.81 to 1,051.81; realized profit of 51.81 is kept and stays locked. All 17,274 portfolio snapshots were lowered by EUR 1,000 too, so profit and drawdown keep the same euro amounts and the drawdown guard does not see a false 51% fall. Historical cash below EUR 1,000 (3,128 snapshots) was floored at 0. Peak is now 1,149.76, so current drawdown is 8.5% (was 4.6% on the old base): the 15% entry block is at 977.29 and the 20% emergency stop at 919.81. Trades, positions and decisions are unchanged; percentages before and after this time use a different base. Backup of the old rows on the Pi: `~/cryptopulse-backups/Portfolios-before-budget-1000-2026-12-28.csv` and `Portfolio_Snapshots-before-budget-1000-2026-12-28.csv`.

Follow-up the same evening (operator decision): the drawdown peak was reset to the current value. 8,000 snapshots above EUR 1,051.81 were capped at that value, so the current drawdown is 0%, the entry block is at 894.04 and the emergency stop at 841.45. The earlier peak (1,149.76 on the new base) is no longer in the database; the backup files above contain it (subtract 1,000).

---

### Date

2026-12-26

### Event Type

Deployment: faster candle runs, Bitvavo pace 180 to 450 requests per minute (pull and runtime restart on the Raspberry Pi, no migration)

### Summary

Operator request (research and, if tested, deploy). Cause: the client paced public requests at 180 per minute (one per 0.33 s) while a request takes about 0.16 s from the Pi and Bitvavo allows 1,000 weight points per minute per IP (15-minute block when exceeded without a key). Test from the Pi before deployment, new client, no database, bot running: 292 candle requests in 39.7 s, no errors, lowest remaining budget 656. Commit `d4868d6` pulled on the Pi, 104 tests passed there, runtime restarted at 00:41:58 UTC right after a completed cycle (NRestarts 0).

Candle ingestion duration, before (median 12-24/12-25) and after (measured 00:45 to 01:15 UTC): ordinary cycle 105 to 110 s, now 46 to 63 s (4 runs); quarter hour 165 to 170 s, now 102 s (1 run); full hour 235 to 249 s, now 160 s (1 run, ingestion partial after one Bitvavo timeout; Bitvavo answered slowly in the first two minutes of the hour); first cycle after a restart about 320 s, now 149 s. No RATE_LIMITED. Timeouts before: 122 in 552 cycles.

Load, 15 min before against 17 min after (the second window includes a full hour): CPU busy 3.8 against 3.7 percent (peak 5 s 36 against 35), Node CPU 82 against 89 s, SSD writes 0.072 against 0.065 MB/s, SD card 0.016 against 0.016 MB/s, 37 C both, throttled 0x0. Rollback: set MAX_PUBLIC_RATE_LIMIT_POINTS_PER_MINUTE back to 180 and restart.

---

### Date

2026-12-26

### Event Type

Deployment: Trend Pullback profit floor switched on (pull and runtime restart on the Raspberry Pi, no migration)

### Summary

Operator decision after docs/reports/PROFIT_LOCK_RESEARCH_2026-12-26.md. Commit `cbecce6` was pulled on the Pi (`e0149db` to `cbecce6`, `git pull --ff-only`); there `node --check` and 91 tests (trend-pullback-strategy, strategy-watch, ai-trader) passed on Node 20.19.2. The runtime was restarted at 00:07:00 UTC (01:07 CET), right after a completed cycle and with no Claude process running (old pid 1054, new 9487, NRestarts 0, database connected, contracts valid). The first cycle (slot 00:10 UTC) completed at 00:15:26 UTC after 318 s of candle ingestion (the known slow first cycle), ingestion status partial (the 1m summary showed one market missing, none failed), trading completed. CC-EUR, open, got its floor at once: the 00:15 UTC decision is HOLD with profitFloorPrice 0.0802 (peak +11.8%), trailing stop 0.081, price 0.0829. Trend Pullback trades before and after are separated by this restart time (the version string is unchanged).

---

### Date

2026-12-25

### Event Type

Raspberry Pi: reboot test with the database on the SSD (no application change, no migration)

### Summary

Commit `d819acf` (SSD tile in Infrastructure) was pulled on the Pi and the runtime restarted at 20:04 CET right after a completed cycle (before that, `system.dataDisk` read correctly on the Pi: SSD 1.5 of 245 GB). At 21:32:54 CET, with the operator's approval, the Pi was rebooted (`systemctl reboot`) right after a completed cycle and with no Claude process running; the state before: SSD mounted on `/dev/sda1`, data directory on the SSD, CC-EUR the only open position. It was back in about 50 seconds (booted 21:33:11, SSH 21:34:01). `mnt-cryptopulse-ssd.mount` was active at 21:33:08 and `postgresql@17-main` at 21:33:23, so the database started after the mount; `data_directory` was the SSD path and the cluster not in recovery; `cryptopulse-runtime` started with `database: connected` and `contracts: valid`; the first cycle (slot 20:35 UTC) completed after 304 s (the known slow first cycle) with no warnings or errors; CC-EUR stayed open (+8.35 EUR) and the exit checks ran without exit; `get_throttled` `0x0`, nothing in `dmesg` about ext4, the SSD or under-voltage. Gap in the data: about 3 minutes around 21:33. Side notes: `sudo` on the Pi asked for a password between 20:35 and 21:28 (a first wait script for the reboot failed for that reason and was stopped, nothing changed) and again right after the reboot, until the operator re-enabled it; the old data directory `/var/lib/postgresql/17/main.sd-old-2026-12-25` (1.3 GB) was left in place by decision of the operator; speed SD card against SSD was measured the same evening (small synchronous writes 10.8 ms against 2.9 ms, see docs/POSTGRES_SSD_MIGRATION.md). The push gate clock (`belowSince` 18:48:04 UTC) was still correct after the 20:04 restart; after the reboot it was checked too: the first AI review after the reboot (about 21:50 CET) logged `ai_trader_push_gate_restored` with `paused: true` and `belowSince: 2026-12-25T18:48:04Z`, so a restart or reboot does not reset the 3-hour clock (the pause can end at the first review at or after 21:48 UTC, about 22:52 CET). The documents that now state that the database is on the SSD: README.md, AGENTS.md (development environment), docs/ARCHITECTURE.md, docs/DEPLOYMENT.md, docs/DATABASE.md, docs/API.md, docs/KNOWN_ISSUES.md, docs/TESTING.MD, raspberry-pi/README.md.

---

### Date

2026-12-25

### Event Type

Raspberry Pi: planned shutdown for an SD card image and an SSD connection (no application change, no migration)

### Summary

At the operator's request the Pi was shut down to make a full image of the SD card and to attach an SSD. The shutdown ran right after a completed cycle and exit check (16:07 UTC): `cryptopulse-runtime`, `cloudflared` and `postgresql@17-main` were stopped in that order (all `inactive`), then `shutdown -h now`. One paper position, CC-EUR (Trend Pullback, entry 0.07429), stayed open by decision of the operator; no exit rules ran while the Pi was off (trailing stop 0.0701, price about 0.0787). The SD card image was made on the operator's PC (read-only, raw, `pi-sdcard-2026-12-25.img`, 32,010,928,128 bytes) and verified with SHA-256 (image and card identical, `2D39B3E2B4E6749B1F7DD9DBCAA88F25A76C7A9BFC838AD04ED5BA24A2C44341`); the image holds the database state of 16:07 UTC and can be written to another SD card as a spare (never run two Pis with the same card, they share the Cloudflare Tunnel). The Pi was started again at about 18:17 UTC (about 2 h 10 min downtime): the three services were `active`, the first cycle was running and CC-EUR was still open (price 0.0803, unrealized +8.13 EUR, exit check 18:18 UTC without exit). The SSD (PHILIPS SSD 250GB, exFAT) was detected and auto-mounted at `/media/eric/PHILIPS SSD`; it was empty (512 KB). Later the same evening, with the operator's approval, it was formatted to ext4 (`/dev/sda1`, label `cryptopulse-ssd`, UUID `932c30aa-bbc3-417e-8d40-3a15871693a3`) and mounted at `/mnt/cryptopulse-ssd` through `/etc/fstab` (`nofail`; backup `/etc/fstab.bak-2026-12-25`); target directories were created and tested (29 MB/s write, 35 MB/s read, USB 2 on a Pi 3B+, no throttling). Later that evening (19:41 to 19:45 CET) PostgreSQL was moved to the SSD with the operator's approval: backup first (`pg_dump`, 149 MB), runtime and PostgreSQL stopped right after a completed cycle (about 3 minutes down), `rsync` of the cluster to `/mnt/cryptopulse-ssd/postgresql/17/main`, `data_directory` changed (old file `postgresql.conf.bak-2026-12-25`), `RequiresMountsFor` drop-in added, old directory kept as `main.sd-old-2026-12-25`, runtime started again (first cycle after the restart finished at the 18:50 UTC slot). Verified: `diff -r` identical, positions, trades and portfolios counts unchanged, CC-EUR still open, three services active, `get_throttled` `0x0`, no I/O errors. SD card writes fell from 2.30 MB/s to 0.01 MB/s in a normal cycle; the SD card still holds 11.4 GB until the old directory (1.3 GB) is deleted. Details and rollback: docs/POSTGRES_SSD_MIGRATION.md. Side effect on the AI Trader push: the push pause (24 h breadth at or above 55% down) started at 14:51 UTC (58% down, then 86 to 88% down), and the first review after the downtime (18:18 UTC) had no breadth data (UNKNOWN, which also pauses by design). The first review below the limit was 18:48 UTC (30% down, market phase OK); the pause ends only after 3 hours below the limit, so not before about 21:48 UTC, and the review after a RISK_OFF review also keeps the push off for one more review (`phasePushOff`). Expect a gap of about 2 h 10 min in candles, decisions and cycle data on 2026-12-25 (16:07 to about 18:17 UTC).

---


### Date

2026-12-23

### Event Type

Raspberry Pi: persistent journal (7 days) instead of a 9-hour RAM journal (no application change, no restart of the runtime)

### Summary

The journal of the Pi was volatile: `/var/log/journal` was empty, so journald logged to `/run` (tmpfs, RAM) and kept only about 9 hours (17 MB; the oldest runtime line was 12-23 03:20 local), which made restart, gap and failure analysis of earlier days impossible. With the operator's approval (condition: no extra load on the Pi) `/etc/systemd/journald.conf.d/cryptopulse.conf` was added: `Storage=persistent`, `SystemMaxUse=300M`, `SystemKeepFree=2G`, `MaxRetentionSec=7day`; then `systemd-tmpfiles --create --prefix /var/log/journal`, `systemctl restart systemd-journald` and `journalctl --flush` (11:53 UTC). The runtime service kept logging without a restart (39 lines in the next two minutes, `cryptopulse-runtime` active). Load: the journal grows about 43 MB a day, 0.15% of the roughly 30 GB a day the SD card already writes (541 GB since boot, mostly PostgreSQL); CPU load average unchanged (0.2 to 0.4), `/run` RAM use fell from 19 MB to 1 MB, available memory 409 to 473 MB. The 17 MB held in RAM was copied to disk (24 MB total). Rollback: delete the conf file and `sudo systemctl restart systemd-journald`. The journal stays on the SD card also after the PostgreSQL storage moves to an SSD (it would need its own move). Not yet checked: the size after a full week (expected about 300 MB, the limit).

---


### Date

2026-12-23

### Event Type

Deployment: market phase audit order and push pause restore (pull and runtime restart on the Raspberry Pi, no migration)

### Summary

Commit `76e5b55`. The Pi was pulled from `cd72851` to `76e5b55` (`git pull --ff-only`, clean working tree, `node --check` on the four changed files; 167 focused tests passed on the development machine: ai-trader and paper-trading-service). The runtime was restarted at 11:18:07 UTC (12:18 CET), right after the cycle of slot 11:15 UTC had completed, with no Claude process running, using `sudo -n systemctl restart cryptopulse-runtime.service` over SSH. The service came back active (pid 230416 to 255680, NRestarts 0, `runtime_started` with database connected and contracts valid). The first cycle (slot 11:20) completed after 335.9 s (the known slow first cycle); no warnings, errors or RUNTIME_ACTIVITY_INTERRUPTED lines. The first AI review after the restart (11:27 UTC) logged `ai_trader_push_gate_restored` with `paused:false, belowSince:null`, which matches the last stored review (push not paused), so the restore path ran; a restore with a running pause could not be observed because no pause was active. Use 11:18:07 UTC to separate audit rows: from then on `MARKET_PHASE_RISK_OFF` is only written for signals that no cooldown or limit refuses. Content: docs/CHANGELOG.md (2026-12-23) and docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md (market phase review of 2026-12-23).

---


### Date

2026-12-22

### Event Type

Watched markets: two added, 27 removal candidates waiting for operator confirmation (data change, no migration, no restart)

### Summary

Research on the market universe (Bitvavo public API, 62 daily candles per candidate, three order-book samples; own candles for the watched markets). Criteria for adding: at least 20 closed daily candles, median daily turnover (close x volume, last 20 days, same definition as `medianDailyTurnover` in `paper-strategy-engine.mjs`, floor EUR 100,000) of at least EUR 100,000, 60-day median of at least EUR 60,000 (not only a recent surge), spread at most 0.25% in three samples. Of 264 unwatched trading EUR markets only CC-EUR, CFG-EUR and RECALL-EUR passed; RECALL-EUR failed the final fresh spread check (0.27-0.28%). Not added but to re-check in about two weeks: SAPIEN-EUR, C-EUR, MOG-EUR, MANTRA-EUR (median above 100k but the 60-day median is below 60k, a recent surge), BIRB-EUR (spread right at 0.25%), GEN-EUR and STRN-EUR (listed less than 20 days ago). One-day pumps such as HOME-EUR and GTC-EUR (85% and 57% of 20-day turnover in one day, median 17k and 6k) correctly fail.

With the operator's authorisation to add markets, `CC-EUR` (priority 161) and `CFG-EUR` (priority 162) were inserted into `AI_Crypto_Bot_Watched_Markets` as `enabled` in one transaction (`sudo -u postgres psql`, database `ai_crypto_bot_store`, `WHERE NOT EXISTS` guard). Enabled markets went from 153 to 155. No restart was needed: the runtime reads the enabled markets every cycle and bootstraps up to 150 candles per interval for a new market; until enough closed candles exist the strategies exclude it (`INSUFFICIENT_CLOSED_CANDLES`), which is the safe state. Rollback: `UPDATE ... SET enabled = false WHERE symbol IN ('CC-EUR','CFG-EUR')` (no position can exist yet).

Verification (2026-12-22, 11:05 UTC, nine cycles after the changes): CC-EUR and CFG-EUR have 1m, 5m, 15m and 1h candles (149-157 each); 4h arrives at 12:00 UTC and 1d at 00:00 UTC, so they have no AI decisions yet (the engine needs closed daily candles first). The nine disabled markets received no new 1m candles. Candle ingestion duration per cycle type (journal `runtime_cycle_completed`, `candleIngestionDurationMs`, completed cycles only): plain 5-minute cycles 110 s average with 153 markets (n=59) against 106 s with 146 (n=3); quarter-hour cycles 173 s (n=21) against 163 s (n=1); hourly cycles 237 s (n=6) against 227 s (n=1). That is about 4-6% shorter, in line with 7 markets fewer (146 against 153, minus 4.6%); the samples after the change are small. Nine of the cycles in the previous nine hours were `partial` (Bitvavo timeouts, for example AKT-EUR 1h and XTZ-EUR 4h); none since 10:24 UTC. Still to check: 4h/1d candles of CC-EUR and CFG-EUR after midnight UTC and their first decisions.

Applied after the operator's confirmation (2026-12-22): the nine markets with 0% admission in the archive (MASK, AUDIO, BNT, CTC, RON, STRAX, ENSO, WIN, FUN, all `-EUR`) were set to `enabled = false` in one transaction (`sudo -u postgres psql`, `UPDATE ... WHERE NOT EXISTS` an OPEN position; 9 rows, no restart, rows and candle history kept). Enabled markets: 155 to 146. Rollback: `UPDATE ... SET enabled = true WHERE symbol IN (...)`. The other 18 candidates below stay enabled and are re-checked later.

Removal candidates (the nine above are done; the other 18 stay enabled): 27 enabled markets that did not reach EUR 200,000 turnover on any single day in the last 60 days (so no gate of Squeeze Breakout 200k, AI Trader brief 300k, Deep Dip 500k or the engine median floor 100k can be met), with zero trades, zero AI signals, zero BUY/SELL decisions and zero open positions ever: XYO, LMWR, MASK, AUDIO, BNT, CHR, 1INCH, PIXEL, CTC, RON, STRAX, SNX, ENSO, GRT, LRC, MAGIC, CRO, ATOM, WIN, ALICE, FUN, OGN, XDC, ENJ, MLN, JTO and HNT (all `-EUR`; highest single day EUR 193,693). This is a statement about the last 60 days only. Zero trades and zero decisions cover just the live paper history (trades and AI runs since 2026-12-16, decisions since 2026-12-13): the engine writes no decision at all for a market that fails its turnover filter, so 103 of the 155 enabled markets have never had one. The two-year 15m archive (`_research-data`, 2024-09 to 2026-12-14) shows these 27 were not always dead: the 20-day median would have passed the EUR 100k floor on 0-22% of days (JTO 22%, SNX 17%, ATOM 12%, PIXEL 11%, MAGIC 10%, ENJ 10%, ALICE 8%, CHR 7%, MLN 7%, HNT 6%, CRO 5%, LRC 4%, XYO 3%, LMWR 3%, 1INCH 3%, GRT 3%, OGN 3%, XDC 2%, and 0% for MASK, AUDIO, BNT, CTC, RON, STRAX, ENSO, WIN, FUN), with single days up to several million EUR (MLN 12.1M, MAGIC 5.1M, ALICE 5.0M, OGN 4.4M, ENJ 4.0M, JTO 3.4M). Whether the strategies would have traded them profitably was not replayed. Safest subset to remove first: the nine with 0% (MASK, AUDIO, BNT, CTC, RON, STRAX, ENSO, WIN, FUN). Re-enabling later is possible but the market then restarts with a bootstrap of 150 candles per interval and the strategies skip it until enough closed candles exist.

Another 48 enabled markets have a 20-day median below 100k but did reach 200k on some day; they are kept because LISTA-EUR (median 37k) earned +28.68 on a spike day. Rules when removing: set `enabled = false` (never delete, history stays), only for symbols without an OPEN position (checked inside the same statement), because price reads for the brief and the exit refresh filter on `enabled`; the only open position at the time of research was ONDO-EUR (Deep Dip), which stays. Removal lowers ingestion load and the tracked-markets count and shifts research baselines (replays run on the watched markets).

---

### Date

2026-12-21

### Event Type

Pi monitoring enabled (operator request)

### Summary

Memory history on the Raspberry Pi was missing, so the memory peak of 2026-12-21 could not be attributed. Enabled: sysstat collection (`ENABLED="true"` in `/etc/default/sysstat`, `/etc/cron.d/sysstat` sampling every minute instead of every 10, data in `/var/log/sysstat`, read with `sar -r`) and `/etc/cron.d/cryptopulse-memtop`, which appends the six biggest processes by RSS to `/var/log/memtop.log` once a minute (daily logrotate, 7 days). No application change, no restart, no database write. Do not run test suites on the Pi while the runtime is active (904 MB RAM).

---

### Date

2026-12-21

### Event Type

Deployment (migration 8.39, pull and two runtime restarts on the Raspberry Pi): market phase, trade history strategy filter

### Summary

With the operator's authorisation (migrations may be applied by Claude) `phase-8.39-market-phase-audit-reason.sql` was applied as the schema owner (`sudo -u postgres psql`, one transaction: BEGIN, ALTER TABLE, COMMIT) and verified with `pg_get_constraintdef` (the reason constraint holds `MARKET_PHASE_RISK_OFF` and still holds the old codes; 11,599 audit rows untouched). The Pi was pulled to `f471848` (market phase) and restarted at 21:37:51 UTC (sec 171 into the slot, 0 child processes, right after the cycle of slot 21:35); the first cycle (slot 21:40) completed after 340.5 s (the known slow first cycle) and the first AI review after the restart (21:40:14) completed normally. Then the Pi was pulled to `11418ea` (trade history strategy filter, runtime route and SQL) and restarted at 21:53:08 UTC (sec 188, 0 child processes); the first cycle (slot 21:55) completed after 326.1 s, the service is active (pid 191661, NRestarts 0), no warnings, errors or RUNTIME_ACTIVITY_INTERRUPTED. The prompt version changed to `2026-12-21-phase`: use 21:37:51 UTC to separate reviews before and after the market phase field existed (the first review with a phase is the one of 21:40 UTC).

### Result

Success

### Notes

Memory: the operator saw the Pi (904 MB RAM, 903 MB swap) briefly near its memory limit. No OOM kill was logged; swap held about 320 MB afterwards, so there was real pressure. There is no memory history (sysstat collection is off), so the cause is inferred: (1) I ran the test files on the Pi itself between 21:30 and 21:37 UTC (four large files, about 6 minutes, and the 21:30 cycle took 186 s instead of about 115 s); (2) after each restart the first slow cycle (340 s and 326 s) loads all candles while an AI review can start the Claude CLI as a child process. Lesson: do not run test suites on the Pi while the runtime is active (test locally, only a small syntax check and at most the focused AI Trader tests on the Pi), and keep restarts to the minimum. Open idea, not done: switch on sysstat collection on the Pi so that the next peak can be measured.

---

### Date

2026-12-21

### Event Type

Deployment (pull and runtime restart on the Raspberry Pi): profit protection, Claude observing other strategies, AI Trader weak-market entry block

### Summary

The Pi was pulled from `decef82` to `a65440d` (`git pull --ff-only`, clean working tree, no migration; the new env settings `AI_TRADER_WEAK_BLOCK_DOWN_PERCENT` and `AI_TRADER_WEAK_BLOCK_RESUME_HOURS` were not added to the Pi `.env`, so the defaults 70 and 0 apply). Before the restart: `node --check` on the changed files and 91 focused tests (ai-trader, trend-pullback-strategy, strategy-watch, observed-exit-report) passed on the Pi with Node 20.19.2. The runtime was restarted at 16:48:31 UTC (17:48 CET), 211 s into the 5-minute slot and 14 s after the cycle of slot 16:45 UTC had completed, with no child process (no AI review) running, using `sudo -n systemctl restart cryptopulse-runtime.service` over SSH. The service came back active (pid 177129 to 185501, NRestarts 0). The first cycle (slot 16:50 UTC) completed with ingestion status completed after 342.2 s (the known slow first cycle); no warnings, no errors and no RUNTIME_ACTIVITY_INTERRUPTED lines appeared in the journal, and the minute exit checks of 16:54 and 16:55 UTC completed. Live from this moment (use 16:48:31 UTC to separate trades before and after): the Trend Pullback tiered trailing stop (the profit floor is switched off), the AI Trader prompt version `2026-12-21-observe` with OBSERVE verdicts on other strategies' positions, and the AI Trader weak-market entry block with the market state stored in each review.

### Result

Success

### Notes

Not yet verified: the first AI Trader review after the restart (`weakBlock` in the AI Trader status and in `review_context`, first OBSERVE items; run `npm run report:observed-exits` once a few reviews exist). The prompt-measurement window `2026-12-20-abcd` ended with this deployment. Measure the Trend Pullback trail tiers and the entry block on trades opened after 16:48:31 UTC; re-test the entry block on 80-100 AI trades (docs/KNOWN_ISSUES.md).

---

### Date

2026-12-21

### Event Type

Code change, not yet deployed

### Summary

Profit protection for Trend Pullback and Claude observation of the other strategies' positions were built (docs/reports/PROFIT_PROTECTION_RESEARCH_2026-12-21.md). Engine: a tiered trailing stop and a profit floor (`paper-strategy-engine.mjs`); AI Trader: `OBSERVE` verdicts on positions of other strategies, prompt version `2026-12-21-observe`; new read-only report `npm run report:observed-exits`. No migration, no database write, no deployment and no tunnel write action: the changes are in the working tree and must be committed, pulled on the Pi and the runtime restarted right after a completed cycle (first cycle after a restart is slow, docs/KNOWN_ISSUES.md). The deployment time must be added to this log: it is the boundary for comparing Trend Pullback trades before and after (the strategy version stays `3.5.1-trend-pullback`) and for the 2026-12-23 EXIT/ADJUST measurement (prompt version `2026-12-20-abcd` ends there).

### Result

Partial Success

### Notes

Later the same day the operator switched the Trend Pullback profit floor off (code kept, from-gains 999; only the tiered trail is active). Then the AI Trader weak-market entry block was added to the same working tree (docs/AI_TRADER_FLOW.md; new env `AI_TRADER_WEAK_BLOCK_DOWN_PERCENT=70`, `AI_TRADER_WEAK_BLOCK_RESUME_HOURS=0`, optional: the defaults apply without editing `.env` on the Pi). Tests: 199 in `raspberry-pi/` and 91 in the repository root passed (the focused sets listed in docs/TESTING.MD). The replay of the real engine reproduced the old results exactly with the new rules off. Not verified: behaviour on the Raspberry Pi, the report script against live OBSERVE data, and the effect of checking the profit floor every engine cycle instead of every 15 minutes as in the replay.

---

### Date

2026-12-21

### Event Type

Deployment (pull and runtime restart on the Raspberry Pi): exit checks between ingestion batch waves

### Summary

The Pi was pulled from `82555c0` to `decef82` (`git pull --ff-only`, no migration). The runtime was restarted at 07:37:14 UTC (08:37 CET), right after the cycle of slot 07:35 UTC had completed and well before slot 07:40, with `sudo systemctl restart cryptopulse-runtime.service` (the operator opened sudo by typing the password; the restart itself was done from this workspace). The service came back active (new process 177129), the first cycle (slot 07:40) completed at 07:46:22 UTC with ingestion status completed after 371.8 s (the known slow first cycle), and no error entries appeared in the journal. Before the restart a minute check deferred at 07:35:00 UTC was served at 07:36:53 UTC (113 s later). After it, during the slow first cycle, each deferred minute check was served about 9 s after its slot (07:40:00 to 07:40:09 UTC, and the same for 07:41 to 07:44). Not yet measured: the gaps between exit evaluations over a full day; compare with the baseline of 2026-12-21 (median 58 s, 95% within 219 s, 43 gaps over 5 minutes in 3.5 days) after a day of running. Change and tests: docs/CHANGELOG.md and docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md (C5).

---

### Date

2026-12-21

### Event Type

Deployment (pull and runtime restart on the Raspberry Pi)

### Summary

`git pull --ff-only` on the Pi took it from `84c05f2` to `82555c0` (working tree was clean; in `raspberry-pi/` only `data-routes.mjs`, `strategy-watch.mjs` and `ai-decisions-repository.mjs` changed, syntax checked with `node --check`). The pull happened while the 23:20 UTC cycle was running; the restart was issued by a wait loop on the Pi right after `runtime_cycle_completed` for 23:20 (23:22:12 UTC), so no cycle was interrupted. `cryptopulse-runtime.service` is active with `NRestarts=0` and logged `runtime_started` (database connected, contracts valid). No migration, no database write. Content: buy-watch status drops from BUYING to CLOSE with `blockedBuys` when the executor skipped every BUY signal (see docs/CHANGELOG.md, 2026-12-21). The first cycle after the restart is slow (about 5.5 minutes, docs/KNOWN_ISSUES.md), so exits in that window can be decided later than usual. Not yet verified end to end: `blockedBuys` in a live `dashboard-data` response.

---

### Date

2026-12-20

### Event Type

Migration applied (read grant) and restart

### Description

`phase-8.37-audit-dedupe-select.sql` was applied on the Pi as postgres under the standing read-grant exception (`GRANT SELECT (outcome, reason_code)` on the execution audit to ai_crypto_bot_paper_writer), verified with has_column_privilege (both true) and by selecting both columns as that role. The audit dedupe is active again. The restart for it at 15:20 hit a running cycle (candle ingestion was taking about 5 minutes): the shutdown waited its 120 s limit, systemd then killed the process and the next start reported RUNTIME_ACTIVITY_INTERRUPTED with a notification. This was a restart effect, not a fault: the interrupted cycle was simply repeated. Lesson: restart right after a cycle has completed. Separately, the MMT Trend Pullback sale of 2026-12-20 (14:15 UTC) was delayed about nine minutes by the 42501 failure and the restarts (decision at 14:06, executed at 14:15); price was slightly higher at execution, so it cost nothing.

---


### Date

2026-12-20

### Event Type

Deployment (paper mode unchanged)

### Description

Commit `84c05f2` (ADJUST audit fields, no behaviour or schema change) was pulled on the Pi and `cryptopulse-runtime` was restarted at 21:28:46 CET, right after a completed cycle (21:27:13). Agent status was ACTIVE afterwards and no errors were seen in the first minutes.

---


### Date

2026-12-20

### Event Type

Deployment and incident (paper mode unchanged)

### Description

AI Trader changes A to D and the Dutch Strategies page were pulled on the Pi and the runtime was restarted (commit D at 14:57 UTC+1 restart sequence). At 15:06 one paper-trading cycle failed with SQLSTATE 42501: change D read outcome and reason_code from the execution audit table, and the paper writer role only has column-level SELECT there. The dedupe was reverted, the runtime restarted again at 15:09 and the next cycles were checked. Details and the optional GRANT SELECT follow-up: docs/reports/AI_TRADER_NEXT_STEPS_2026-12-20.md.

---


### Date

2026-12-19

### Event Type

Migration applied / deployment (paper mode unchanged)

### Description

At the operator's request `phase-8.35-live-trading-preparation.sql` was applied on the Pi as `postgres` with the runtime stopped (COMMIT; tables, live profile, empty live portfolio and grants verified). The first start crash-looped for about 40 seconds with `PAPER_TRADING_DATABASE_ROLE_UNSAFE_UPDATE_PRIVILEGE:AI_Crypto_Bot_Live_Orders` because the database contract did not yet allow the order-log update; fixed in commit `6b39ffa`, pulled and restarted, runtime healthy and still PAPER. No Bitvavo keys are saved and live is off. The public Bitvavo API was checked (BTC-EUR trading, minimum order EUR 5).

---

### Date

2026-12-19

### Event Type

Code Change / live trading preparation (not deployed)

### Description

At the operator's request the code was prepared for a switch from paper to live trading (Settings card, mode, live portfolio, Bitvavo client, order log, red LIVE indicators). Nothing was committed, deployed or applied: migration 8.35 is unapplied and the Pi still runs paper. `ETH-Grid-Bot/` was used only as reference and is git-ignored. See `docs/LIVE_TRADING_RUNBOOK.md`.

---

### Date

2026-12-18

### Event Type

Configuration Change / daily AI request limit 100 to 150 (migration 8.34)

### Description

At the operator's explicit request (production migration and Pi changes authorised by the operator) the daily AI Trader request limit was raised from 100 to 150. The old CHECK constraint capped the setting at 100, so `raspberry-pi/migrations/phase-8.34-ai-trader-call-limit.sql` was applied at 21:5x CET as the schema owner (`sudo -u postgres psql`, one transaction): `AI_Crypto_Bot_AI_Trader_Settings_values_valid` now allows `max_calls_per_day` 1 to 200, verified with `pg_get_constraintdef`; no data touched. The Pi was pulled to `938d91e` and `cryptopulse-runtime.service` restarted at 21:53 (between two reviews, 0 errors). A new settings row was then appended (150 calls, 30 min scan, 15 min review, `changed_by` operator-request); the other two values are unchanged. The review at 21:58 completed normally. Token check: one request costs about 16k tokens, so 150 requests are about 2.4M tokens a day, below the Pi's `AI_TRADER_MAX_TOKENS_PER_DAY` of 3,000,000 (not changed); the 90% plan-usage pause is unchanged. The limit only prevents gaps: the review rhythm (every 15 minutes with an open position) is unchanged. Rollback: append a settings row with 100 calls; the constraint can stay.

---

### Date

2026-12-18

### Event Type

Deployment / AI Trader panel plan facts (Pi status read-only extension)

### Description

The Pi runtime was updated to `9994f27` (fast-forward pull, 43/43 AI Trader tests passing on the Pi) and `cryptopulse-runtime.service` was restarted at 17:58 CET, after the 17:45 AI review and about three minutes before the next one. The service came back active (`runtime_started`, database connected, contracts valid, 0 error lines in the first 30 s). The change only adds `positionPlans` (the engine's own stop, target and time limit per open AI position, rebuilt read-only) to the AI Trader status; no trading logic, no schema change, no migration. The dashboard rows were not checked in a logged-in browser. Rollback: `git checkout f77d7e8` on the Pi and restart.

---

### Date

2026-12-18

### Event Type

Deployment / AI Trader panel verdict rows (Pi status read-only extension)

### Description

The Pi runtime was updated to `f77d7e8` (fast-forward pull, 42/42 AI Trader tests passing on the Pi) and `cryptopulse-runtime.service` was restarted at 17:37 CET, between two AI reviews (last 17:29, next about 17:45) and just after an analysis cycle. The service came back active (`runtime_started`, database connected, contracts valid, 0 error lines in the first 30 s). The change only adds `positionVerdicts` to the AI Trader status (display) and removes the dollar cost display from the dashboard; no trading logic, no schema change, no migration. The dashboard rows were not checked in a logged-in browser. Rollback: `git checkout 14bd738` on the Pi and restart.

---

### Date

2026-12-14

### Event Type

Configuration Change / 15% positions and a €1,500 shared entry budget

### Description

At the operator's request, the Risk Manager's maximum position size was raised from 10% to 15% of portfolio value (`maxPositionSizeFraction`), and the shared entry budget from €1,100 to €1,500 (`regularPortfolioReserve`).

- Commit 1d5a347 was pushed and pulled on the Pi.
- `cryptopulse-runtime.service` was restarted at 23:12:03 CET, after the 22:10Z cycle had completed.
- There was no database change.
- Rollback: revert the two constants and restart the runtime.

Evidence: `docs/reports/DAILY_FOURTH_STRATEGY_RESEARCH_2026-12-14.md`, section "Position size and budget".

---

### Date

2026-12-14

### Event Type

Production Write / Delisted markets disabled; ingestion retry fix

### Description

From 14:06 CET Bitvavo answered every candle request for HEI-EUR, MOVR-EUR and GLMR-EUR with HTTP 400, errorCode 205 ("market parameter is invalid"): the markets are delisted. Each failure queued its interval for a retry, so every cycle from then on ingested all six intervals (about 320 s of candle ingestion instead of 110–170 s). Each cycle overran the next five-minute slot, which was skipped, so analysis ran only every 10 minutes (journal `runtime_cycle_completed.candleIngestionDurationMs`, `AI_Crypto_Bot_Analysis_Runs`). None of the three markets had a position.

With operator authorization, at 18:32 CET the three rows in `AI_Crypto_Bot_Watched_Markets` were set to `enabled = false` (one transaction, `sudo -u postgres psql` on the Pi); 153 of 160 markets remain enabled. Rollback: set `enabled = true` for those symbols. The symbols are also removed from `config/markets.js` (seed list only). Code change: the Bitvavo client maps HTTP 400 with errorCode 205 to `MARKET_NOT_FOUND`, ingestion counts such failures as `marketNotFound`, and the scheduler no longer retries an interval whose only failures are unlisted markets.

---

### Date

2026-12-14

### Event Type

Code Change / Retired strategy code removed (local, not committed or deployed)

### Description

The analyzer, Risk Manager and exit code of the retired paper strategies (EMA, Donchian, XSMOM, Mean Reversion, Inventory Scalper, `3.5.0-trend-pullback`) was removed. Crash Rebound 1h, Deep Dip 15m and Trend Pullback 1h are unchanged; an engine replay before and after gave byte-identical decisions. The exit policy is now `POSITION_EXIT_POLICY_V4_0_0` (hard stops only); the new version string only affects idempotency keys of new exit evaluations, and no positions of retired versions were open. No migration, schema, route or production write. `XSMOM_REBALANCE_CLOCK_MODE` is now ignored and can be removed from the Pi `.env`. To deploy: commit, pull on the Pi, and the operator restarts `cryptopulse-runtime.service`. Rollback: revert the commit and restart. See docs/reports/RETIRED_STRATEGY_CODE_CLEANUP_2026-12-14.md and docs/STRATEGY_RESEARCH_REGISTER.md.

---

### Date

2026-12-13

### Event Type

Code Change / Strategy Gates and Plain-Language Dashboard (local, not deployed)

### Description

Following the operator-approved improvement plan, local code now (1) disables new Mean Reversion entries and sets its reserve to 0, (2) applies the Donchian BTC/ETH daily-EMA50 regime to new XSMOM entries, and (3) blocks a new BUY in a market for 24 hours after a losing exit, reusing `COOLDOWN_ACTIVE`. The dashboard shows an "At a glance" summary, lists Mean Reversion as switched off, and uses plain English for reason and exit codes; `/api/v1/dashboard-data` gained additive `weeklyPnl`, `latestRejectedTrade` and `tradingRegime`. No migration, schema, index, route, environment or production write; no deployment was performed or verified. Rollback: revert the commit, or set `MEANREV_ENTRIES_ENABLED`/`meanRevPortfolioReserve`/`lossCooldownMs` back and remove the XSMOM regime branch. Open positions at deployment time keep their existing exit policy. See docs/reports/STRATEGY_GATES_AND_DASHBOARD_PLAIN_LANGUAGE_2026-12-13.md.

---

### Date

2026-12-13

### Event Type

Configuration Change / PostgreSQL I/O and WAL timing observation (Raspberry Pi)

### Description

On the Pi (PostgreSQL 17, cluster `main`), `track_io_timing` and `track_wal_io_timing` were switched from `off` (default) to `on` with `ALTER SYSTEM` (written to `/var/lib/postgresql/17/main/postgresql.auto.conf`) followed by `pg_reload_conf()` at about 20:48 CET. Both parameters have context `superuser`; a reload sufficed and PostgreSQL was **not** restarted (postmaster start time unchanged, 2026-12-05 21:06 CET). Purpose: make the WAL/storage latency behind the recent `POSTGRES_QUERY_TIMEOUT` events measurable. Pre-check: `pg_test_timing` 77.7 ns per clock read, 99.98% under 2 microseconds. Baseline before the change: `pg_stat_database.blk_read_time/blk_write_time` 0, `pg_stat_wal.wal_write` 4,165,377, `wal_sync` 4,119,197, both timing columns 0. Rollback without a restart: `ALTER SYSTEM RESET track_io_timing; ALTER SYSTEM RESET track_wal_io_timing; SELECT pg_reload_conf();`. No schema, index, data, query or application change. Persistent journald and the fsync probe were deliberately not applied. Scaling topics (`AI_Decisions`, `Analysis_Run_Decisions`, `COUNT(*)`/`ai-history`, gap-table size, retention) are recorded as "re-evaluate before or shortly after the planned SSD migration". See docs/reports/PI_DATABASE_TIMEOUT_VALIDATION_2026-12-13.md.

---

### Date

2026-12-13

### Event Type

Investigation / Database Timeout Validation (read-only)

### Description

Read-only measurements on the Pi (journald, `/proc`, `dmesg`, PostgreSQL statistics, a 10-minute synchronous-write probe and a 5-minute `pg_stat_activity` sample) tested whether database findings cause `POSTGRES_READ_FAILED`, `AI_DECISION_WRITE_FAILED`, `POSTGRES_QUERY_TIMEOUT` and `RUNTIME_CYCLE_FAILED`. Proven: SD-card write and WAL latency spikes (probe 8.5% >= 100 ms, max 3.6 s; WAL waits in 9 of 23 active samples) that coincide with slow database operations, and a gap-retry backfill that slowed upserts in the morning. Not evidenced: lock contention, slow checkpoints, autovacuum lag, memory or power problems, and the `COUNT(*)` being executed. Journald is volatile (about 14 hours retained). No configuration, schema or data was changed; the temporary probe files in `/var/tmp` were removed. Proposed (not applied): persistent journald, `track_io_timing`/`track_wal_io_timing` by reload, and a priority list until the SSD migration. See docs/reports/PI_DATABASE_TIMEOUT_VALIDATION_2026-12-13.md.

---

### Date

2026-12-13

### Event Type

Code Change / Error Visibility and Gap-Resolution Bound

### Description

Read-only evidence showed the XSMOM rebalance clock advancing on an all-stale run, a 1h ingestion silence of about 17 hours on 12-12/12-13 that ended after the candle-recovery fixes reached the Pi, and `resolve_candle_gaps` discarding 99.9% of scanned index entries. Local changes: XSMOM clock advances only with eligible markets; gap resolution is bounded to 500 intervals; analysis `failure_code` is composite (`<OUTER>__<CAUSE>`); failure logs carry operation, cause and timing. No stored-code equality filters exist in the repository. No migration, index, deployment or production write; Pi rollout and effect are unverified. The consumed XSMOM window (last rebalance 2026-12-12 21:23 UTC) is not restored. See docs/reports/AGENT_ERROR_VISIBILITY_AND_GAP_RESOLUTION_BOUND_2026-12-13.md.

---

### Date

2026-12-13 15:44 CET

### Event Type

Runtime Follow-up / Low Trade Conversion and Error Visibility

### Description

Read-only Pi, PostgreSQL, and journal checks found the runtime active. Since
the current process started at 11:42:26 CET, 40 cycles completed and 5 failed:
three during market-snapshot refresh, one during AI PostgreSQL reads, and one
while writing AI decisions. A fresh 36-hour database sample contained 155,220
HOLD/WAIT decisions and no BUY/SELL signals. Principal reasons included
Inventory Scalper `SPREAD_TOO_WIDE` (26,402), Mean Reversion
`STALE_MARKET_DATA` (19,656), and stale 1h candles (15,373 each for EMA,
Donchian, and XSMOM). Current snapshots were fresh for all 156 enabled
markets, but 112 1m, 43 5m, and 21 15m candle series were stale. Only 21/156
markets met the scalper's 0.05% spread limit; the median spread was 0.1715%.

The paper trade ledger showed 0 BUY and 3 SELL trades (+€8.09 realized) in
36 hours, and 4 BUY and 6 SELL trades (+€6.15 realized) in 48 hours. The Pi
sample was 58°C with `get_throttled=0x80000`, which indicates a historical
throttle flag, not active soft-temperature throttling. Its PostgreSQL data
directory remains on `/dev/mmcblk0p2`; past client query timeouts occurred
after pool acquisition, but server-side I/O versus CPU/lock attribution is
unavailable.

Local changes reduce market-snapshot database batches from 5 to 50 rows and
AI-decision batches from 50 to 250 rows. Runtime monitoring now retains the
latest sanitized failure after recovery, and the dashboard displays it.
Focused tests pass (81/81 Pi tests and 29/29 dashboard tests).

### Result

The no-entry interval is explained by the absence of directional AI signals,
with strategy eligibility filters and intermittently stale short-interval
candles contributing; no executor-rejected BUY was found. Local database
batching and dashboard error-retention fixes are validated but await
operator-managed rollout.

### Notes

No production data/schema writes, migration, Pi restart, or deployment were
performed. The 58°C sample had no active soft-temperature throttle, and the
database-side cause of earlier timeouts remains unproven. No strategy or risk
threshold was changed. See the [runtime health-check report](reports/PI_RUNTIME_HEALTH_CHECK_2026-12-13.md).

---

### Date

2026-12-13 15:21 CET

### Event Type

Production Runtime Health Check / AI Decision Write Timeout

### Description

Read-only PostgreSQL, SSH journal, systemd, checkout, and Pi telemetry checks
confirmed the runtime is active on clean Pi commit `2fb089b`, started at
11:42:26 CET. At the 15:21 CET sample, status was `ACTIVE`, and the latest
analysis had completed for 156 markets with 780 decisions stored. During the
preceding six hours, 54 analysis runs completed and 9 failed.

The latest OneSignal backend-error notification was sent at 14:52:57 CET for
`AI_DECISION_WRITE_FAILED` during `ai-analysis`. The journal identifies an
`ai_decision_batch` PostgreSQL query timeout after 24,380 ms with 0 ms pool
acquisition. The next scheduled cycle completed at 14:55 CET. Other sampled
journal events show candle-upsert, gap-resolution, snapshot-upsert, and AI
candle-read timeouts.

The latest candle freshness sample found 111/156 stale 1m markets, 47/156
stale 5m markets, and 21/156 stale 15m markets; 1h, 4h, and 1d coverage was
mostly or fully fresh. The sampled Pi temperature was 60.1°C with
`get_throttled=0x80008`; root filesystem use was 43%.

Across 42,120 decisions in the preceding six hours, there were no BUY or SELL
signals. The latest trade was a LISTA-EUR SELL at 12:29 CET with €3.71
realized P&L, and no positions were open at the sample. Current strategy
filters, rather than a recorded executor rejection, explain the lack of new
entries.

### Result

Partial recovery; runtime and latest analysis are active/successful, but
recurring database timeouts, thermal throttling, and stale short-interval
candles remain open.

### Notes

The dashboard's agent-status endpoint exposes only current status, not
`error_message` or incident history; the next successful cycle clears the
transient error. PostgreSQL slow-statement logging and I/O timing are disabled
and `pg_stat_statements` is absent, so the exact server-side wait cause is
unproven. No production writes, migrations, runtime changes, or deployments
were performed. See the [health-check report](reports/PI_RUNTIME_HEALTH_CHECK_2026-12-13.md).

---

### Date

2026-12-12 12:35 CET

### Event Type

Incident Investigation / Candle UPSERT Timeout Recovery

### Description

Read-only SSH verified Pi commit `5582760` and captured the 12:29:32 CET
failure: 1m `upsert_candles`, market batch 30/32, five symbols, historical
candle range 2026-12-05 through 2026-12-12, 15,003 ms operation timeout and
1 ms pool acquisition. The runtime cycle failed during `market-ingestion`.
Concurrent dashboard/monitoring API reads also timed out acquiring their
separate API pool. At 12:35 CET, the Pi reported 61.2°C and
`vcgencmd get_throttled=0x80008`; Raspberry Pi documentation defines bit 3 as
an active soft-temperature limit.

### Result

Local repository code now makes one bounded retry of a timed-out candle
upsert as two smaller idempotent writes. Focused repository, ingestion, and
runtime-cycle tests pass (61/61).

### Notes

The client timeout and active thermal limit are directly observed, but the
PostgreSQL wait cause at 12:29 is not proven. The database has slow-statement
logging disabled, `track_io_timing` is off, and `pg_stat_statements` is absent;
a later `pg_stat_activity` sample had no lock waiters and cannot reconstruct
the earlier query. The code change is local and not deployed; no production
writes, migrations, hardware changes, or restart were performed. Operator
rollout, cooling remediation, and multiple clean cycles remain necessary
before recovery can be confirmed. See the
[incident report](reports/AGENT_ERROR_CANDLE_UPSERT_TIMEOUT_RECOVERY_2026-12-12.md).

---

### Date

2026-12-12 11:53 CET

### Event Type

Incident Investigation / Ingestion Timeout Follow-up

### Description

Read-only SSH confirmed the Pi service active on commit `897284c`. The journal
showed repeated 8-second `POSTGRES_QUERY_TIMEOUT`s in `resolve_candle_gaps`,
`record_candle_gaps`, and `upsert_candles` during `COMMIT`. The previous
15-second override covered only the upsert SQL statement. Read-only PostgreSQL
checks found 291,415 unresolved candle gaps (289,933 repeatedly observed),
34,873 estimated dead tuples, and 77,988,888 lifetime gap-table updates; the
database statistics reset time is unavailable.

### Result

The timeout-scope mismatch and repeated no-op gap-row updates are addressed in
local code. Focused ingestion/repository/runtime tests pass (60/60).

### Notes

The local follow-up applies the 15-second minimum to all candle write
statements and transaction boundaries, coalesces unchanged gap observations
to at most hourly, and preserves specific failure codes for fatal database
errors. No production data, schema, runtime configuration, or hardware state
was changed. Pi rollout and post-rollout recovery remain unverified. See the
[investigation report](reports/AGENT_STATUS_INGESTION_WRITE_TIMEOUT_INVESTIGATION_2026-12-12.md).

---

### Date

2026-12-12

### Event Type

Incident Investigation / Runtime Follow-up

### Description

Read-only Pi journal and PostgreSQL checks verified that runtime commit
`cad7d15` was active after a 00:18:54 CET restart. Despite the previous
gap-query and timeout-cleanup fix, the runtime logged an `upsert_candles`
timeout on 1m at 00:31 and a `resolve_candle_gaps` timeout on 5m at 00:39;
both lasted about eight seconds during SQL execution with zero pool wait.

A read-only comparison of the failing 5m batch's 12-day time span found 1,575
unresolved gaps selected by the resolver's broad min/max bounds, but only 14
gaps containing any stored candle in the range. Pi telemetry sampled 60.1°C
with the soft-temperature limit active (`get_throttled=0x80008`); a later
sample showed the active flag clear and historical flag set. Root filesystem
usage was 42%.

### Result

Additional code-level cause identified; local resolver refinement tested.
Production issue remains open.

### Notes

The local resolver now checks only contiguous timestamp runs in newly received
candles before applying the existing full-gap completeness count. The
operator-managed Pi still needs this refinement. The independent 1m upsert
timeout and thermal evidence require hardware cooling/storage remediation and
post-change monitoring. No production writes, migrations, runtime changes, or
deployments were performed. See the
[investigation report](reports/AGENT_STATUS_INGESTION_WRITE_TIMEOUT_INVESTIGATION_2026-12-12.md).

---

### Date

2026-12-11

### Event Type

Database Migration / Runtime Rollout

### Description

The operator reports deploying runtime commit `a3272af` to the Raspberry Pi
and applying Phases 8.29 and 8.30 to PostgreSQL. A read-only catalog/data
verification confirms the hourly decision summary exists, all three
maintenance triggers are enabled, the configured dashboard role has SELECT,
and the summary total (1,021,158 across 222 hourly total rows) matches the
source decision count. The AI candle covering index exists with its expected
OHLCV included columns and is 88 MB.

### Result

Database migration successful (read-only verification passed); runtime
deployment is operator-reported.

### Notes

No post-rollout performance measurement or current runtime-process/version
fingerprint was supplied. The optimization is expected to reduce repeated
decision-history aggregation for Analytics and may avoid candle heap reads
when PostgreSQL can use an index-only scan. It does not shorten strategy
candle history, alter trading rules, or guarantee that cold-read timeouts or
Analytics 503s are eliminated. Monitor Analytics/candle query duration,
Agent ERROR recurrence, database write timings, and free disk before
quantifying benefit. See the [query performance investigation](reports/QUERY_PERFORMANCE_AND_AGENT_ERROR_INVESTIGATION_2026-12-11.md)
and [Pi migration runbook](../raspberry-pi/docs/database-migrations-on-pi.md).

---

### Date

2026-12-09 14:12 CET

### Event Type

Incident

### Description

A read-only PostgreSQL investigation found a STRK-EUR mean-reversion BUY at
14:08:44 CET based on a 14:00:00 market snapshot. The saved 1m candles show
STRK-EUR had already fallen to €0.038081 by 14:08 CET; a fresh exit-monitor
snapshot at 14:09:00 triggered the configured stop, and the automatic SELL
closed the position 20 seconds after entry for -€9.6685 net.

### Result

Cause identified; local safeguard implemented, Pi rollout pending.

### Notes

The 15-minute market-data freshness limit allowed the mean-reversion BUY to use
a stale quote despite its 0.6% stop. Local analysis and paper execution now
require mean-reversion market data no older than one minute. No production
rows or schema were changed, and no deployment or runtime restart was
performed. See the [incident report](reports/STRK_EUR_STALE_ENTRY_INVESTIGATION_2026-12-09.md).

---

### AI Trader improvements, emergency control, strategies and live preparation — 2026-12-19

Date: 2026-12-19. Event type: Deployment and maintenance. Commits `1024faa` to `160f54e` pushed to git; the Pi was pulled to `6bbe637` and the runtime restarted (16:33 and 16:53 CET); the dashboard files were deployed by Vercel from git. One line was added to the Pi `.env` at the operator's request (`AI_TRADER_PUSH_PAUSE_DOWN_PERCENT=55`). No database migration or production data write was made by the assistant; all database queries were read-only. Content: cooldown list and reward/risk tolerance for the AI Trader, weak-market gate for the push, trailing-stop shadow report, market/push badges in the header, capital share per market, emergency control (stop, resume, sell all), Strategies and Live Guide pages, clean live view, REAL MONEY footer badge. The Bitvavo connection test returned "Connected" (EUR 16.10 available); live trading was not started. Verification: the focused test sets listed in docs/TESTING.MD passed; the pages were not checked in a browser by the assistant.

---

## Template

### Date

YYYY-MM-DD HH:mm

### Event Type

Deployment
Database Migration
Strategy Change
Incident
Maintenance

### Description

Omschrijving van wat gebeurde.

### Result

Success
Failure
Partial Success

### Notes

Extra informatie.

### Date

2026-12-03 22:16 CET

### Event Type

Market Universe Update

### Description

The operator reports adding 58 EUR markets that passed a 20-day median-turnover
screen of at least €100,000 to `AI_Crypto_Bot_Watched_Markets` and disabling
the unavailable IQ-EUR, ADX-EUR, and IKA-EUR entries. The operator's
post-change verification query returned 156 enabled markets, zero of those
three invalid markets enabled, and all three disabled.

### Result

Success (operator-reported database update and verification)

### Notes

This was a watched-market data update, not a schema migration. The turnover
screen is a liquidity filter, not evidence of token quality or profitability.
The verification query did not establish that the newly added markets have
been ingested or have sufficient candle history for strategy eligibility. No
post-update runtime cycle was supplied.

### Date

2026-12-02 21:08 CET

### Event Type

V3.1 Strategy Rollout / Phase 8.20 Migration

### Description

The operator reports that the v3.1 runtime is now deployed on the Pi and
Phase 8.20 has been applied. Shared terminal output showed the metrics-view
migration complete (`CREATE VIEW`, `COMMIT`); a subsequent query returned the
six v3.0/v3.1 strategy versions.

### Result

Success (operator-reported runtime rollout; migration output and metrics query
shared by the operator; runtime build not independently fingerprinted)

### Notes

At the shared metrics-query check, all three v3.1 versions had zero closed
positions; the v3.0 XSMOM row had two. The displayed 11.79 trades/day from
those two closures is not a reliable frequency estimate. The operator reports
that V2.1 produced almost no trades in the preceding week; v3.1 is intended
to address opportunity frequency, but no comparable v3.1 rate or profitability
result is established. Paper trading only. No deployment, database write, or
runtime restart was performed by this workspace.

### Date

2026-12-02 20:20 CET

### Event Type

Deployment / Database Migration

### Description

The operator confirms that the v3 exit follow-ups, Phase 8.19 runtime and
migration, rank-order correction, and Open Position AI Status dashboard update
have been rolled out.

Read-only production checks confirmed the Phase 8.19 execution-reason
constraint includes `PARTIAL_PROFIT_TAKE`, the trade indexes allow multiple
SELL legs while retaining one BUY per position, and
`AI_Crypto_Bot_Strategy_Forward_Metrics` aggregates all SELL legs per closed
position. No `PARTIAL_PROFIT_TAKE` rows had been recorded at the check time.
The same initial forward-paper window contained three XSMOM BUYs and one
`ATR_TRAILING_EXIT` SELL for BILL-EUR with -€0.43 realized net P&L; ALGO-EUR
and BCH-EUR remained open.

### Result

Success (operator-reported rollout; database schema verified)

### Notes

The production runtime build was not independently fingerprinted, and the
partial-profit trigger has not yet been observed in a production trade. These
results are too early to establish daily trade frequency or profitability.
No deployment or database write was performed by this workspace.

### Date

2026-11-02

### Event Type

Incident Investigation

### Description

Investigation into unexpectedly low Paper Trading activity.

Live Supabase analysis showed:

- 156 BUY decisions with confidence >= 70
- 1 executed BUY trade
- 1 active BEAM-EUR position

BEAM-EUR generated 142 qualified BUY decisions. Most subsequent BEAM-EUR BUY signals are likely explained by the one-position-per-symbol rule while the original position remains open.

WIN-EUR generated 14 qualified BUY decisions with confidence >= 70 but produced no executed trade.

The platform supports multiple simultaneous positions and currently has available balance, no active cooldown, no emergency stop, and only 1 of 5 position slots in use.

### Result

Partial Success

### Notes

BEAM-EUR behavior is currently consistent with the implemented Paper Trading rules.

WIN-EUR remains unexplained.

At least one WIN-EUR trade would reasonably have been expected if the Paper Trading executor ran during a valid execution window.

Current leading hypotheses:

- Scheduler timing issue
- Decision superseded before execution
- Runtime execution gate not currently observable

The database does not retain per-decision execution outcomes or rejection reasons.

Future roadmap items created:

- Future Enhancement - Paper Trading Execution Audit
- Future Enhancement - Position Management & Exit Strategy

Status:

Monitoring. Further investigation may require execution-level audit data or scheduler history.

### Date

2026-12-02

### Event Type

Strategy Change

### Description

Prepared a local-only v3 paper-strategy experiment with three versioned
signal sources sharing the existing single system portfolio. Added strategy
attribution, per-strategy execution caps, market uniqueness, 1m candle-low
stop simulation, and a forward-metrics view in Phase 8.18. Updated the
operator migration/reset runbooks and predeclared evaluation criteria.

### Result

Local implementation and test validation completed; production rollout is
blocked pending Pi access and operator-run migration/reset procedures.

### Notes

No production database query, reset, migration, or deployment was performed.
The public-data screen did not establish an edge; the v3 strategies are
experiments, not profitable-strategy claims. `ENABLE_LIVE_TRADING=false`
remains required. Full Pi test suite: 278 passed, 0 failed, 0 skipped.
Root database migration test: 27 passed, 0 failed, 2 skipped (legacy V2 SQL
analysis tests).

### Date

2026-11-02

### Event Type

Strategy Experiment

### Description

Approved Paper Trading experiment to lower the BUY-entry confidence threshold from 70 to 67. The implementation is in migration `20261102140000_paper_trading_confidence_experiment.sql`; it changes only the server-side paper-trading gate.

Reason:

Analysis showed:

- BUY 65-70: 625
- BUY 70-75: 156

Approximately 80% of BUY signals were being filtered out by the existing entry threshold.

The change is intended to increase paper-trading activity and collect more Analytics data.

### Result

Pending Evaluation. The migration and local validation are recorded in the experiment report. Production migration and deployment have not been verified.

### Notes

Paper Trading only.

No Live Trading impact.

Review at 25 closed trades and, if continued, make the final evaluation at 50 closed trades.

Metrics:

- Win Rate
- Profit Factor
- Drawdown
- Portfolio Growth
- Trade Count

---

### Date

2026-11-20

### Event Type

Strategy Documentation / Runtime Status Reconciliation

### Description

The V2.1.0 paper-only BUY filter is reported by the operator as deployed to the
Raspberry Pi. Production AI decision rows tagged `strategy_version = '2.1.0'`
were observed during read-only analysis. This confirms that version-tagged
decisions were persisted; it does not independently identify the running Pi
binary/build.

The active Raspberry Pi code has an AI directional-signal confidence floor of
65 and a separate paper executor BUY confidence gate of 70. The 67 value in the
2026-11-02 entry above records the earlier SQL-executor experiment and is not
the current Pi executor setting. AI BUY generation uses the signed Market
Strength threshold and confidence floor; daily/hourly alignment affects score
and confidence, while the executor separately requires alignment before
opening a position. V2.1.0 additionally filters AI BUY candidates on positive
1d momentum and hourly volume score >= 0.25.

### Result

No code, configuration, database, deployment, or strategy changes were made by
this documentation reconciliation. The recorded analysis remains descriptive;
V2.1.0 performance is not established by the small closed-trade sample.

---

### Date

2026-12-02

### Event Type

V3 Paper Strategy Rollout

### Description

The operator reported a verified pre-reset database backup, committed paper
reset to €2,000, successful Phase 8.18 migration, v3 code pulled to the Pi,
and systemd runtime start. Initial 1d ingestion refreshed 99/101 markets and
persisted 14,685 candles; IQ-EUR and IKA-EUR lacked market data, with an HTTP
400 reported for IKA-EUR. A one-shot AI analysis passed preflight and stored
303 decisions, including four XSMOM BUY signals.

### Result

Partial Success

### Notes

The reset deleted the pre-reset paper and market-data history after the backup
was verified. A later read-only query through `CRYPTOPULSE_PG_URL` confirmed
that the 15:31 CET cycle generated four XSMOM BUYs: BILL-EUR, BCH-EUR, and
ALGO-EUR executed; XPL-EUR was skipped with `STRATEGY_POSITION_LIMIT`.
Notably, XPL ranked 2 and ALGO ranked 4, but same-strategy execution is
alphabetical by symbol rather than momentum rank. Review this ordering before
interpreting XSMOM performance. No profitability result or live-trading
environment-value check has been confirmed.

The local paper-decision query has since been corrected to order XSMOM BUY
decisions by ascending rank before the three-position strategy cap is applied.
Its focused repository regression passes. This code change is local only; it
has not been deployed to or verified on the Raspberry Pi, so the first-cycle
production evidence above remains an accurate record of the old behavior.

### Local XSMOM profit-protection follow-up — 2026-12-02

A read-only query through the configured PostgreSQL connection (database
`ai_crypto_bot_store`, role `copilot_ro`, transaction read-only) showed the
three XSMOM positions open with stored mark P&L of about +€2.97 before modeled
exit costs. Estimated net P&L at the 16:00 CET stored market marks was about
+€0.86 if sold then; the latest strategy decisions were HOLD and the rebalance
was not due. The existing XSMOM stop was still the approximately 5% modeled
net-loss stop, not a profit-locking trail.

The local exit policy now activates XSMOM protection at +0.5% estimated net
profit relative to entry cost, raises the stop to net break-even, and ratchets
at 1.5 × closed 4h ATR. Existing positions are included using their persisted
high-water/stop values. Focused policy tests pass. At the time of this entry no
database write, migration, or runtime deployment was performed. A later
read-only Pi query recorded an automatic XSMOM ATR exit, but did not identify
the exact runtime build or establish overall profitability.

---

### Date

2026-12-16

### Event Type

Code change committed and pushed, not yet deployed

### Summary

Squeeze Breakout 1d (`3.6.0-squeeze-breakout`) was added as a fourth paper strategy
after a research round on the Raspberry Pi data and the downloaded candle archive. It
has its own €650 reserve, 6% positions and five slots. No database migration is needed.
The change is in git only: the operator must pull it on the Raspberry Pi and restart the
runtime. No deployment, production write or tunnel action was performed. The research,
including the rejected ideas, is in docs/reports/SQUEEZE_BREAKOUT_STRATEGY_RESEARCH_2026-12-16.md.


Date: 2026-12-22. Event type: Deployment. At the operator's request the Pi was pulled from `f839287` to `cd72851` (`git pull --ff-only`, clean working tree, syntax check passed, no migration) and `cryptopulse-runtime` was restarted at 22:08:15 CET, right after the completed cycle of slot 21:05Z (22:07:01) and before the 21:10Z slot. Reason: the dashboard now shows the last 10 recent trades (`recentTradeLimit` default 5 to 10). No database write was made.

## 2026-12-29: router DNS outage; Pi DNS servers changed (operator)

From about 10:00 local the router (192.168.0.1) stopped answering DNS (seen from the Pi and the PC). The Pi listed it first, so every other lookup took 5 s: about 60 BITVAVO_TIMEOUT per minute, cycles of about 9 minutes, stale decisions, one AI review with unknown breadth (entries blocked, fail safe; no open positions). Fixed about 10:30 by the operator with nmcli: eth0 ipv4.dns '1.1.1.1 9.9.9.9'; wlan0 the same with ipv4.ignore-auto-dns yes; both reapplied, no restart. No timeouts after 10:30. Why the router failed is unknown; a test of Claude calls ran on the Pi when it began.


---

### Date

2026-12-30

### Event Type

Deployment and watched-market change

### Description

Deployment: the Pi was pulled from `70da40a` to `521fde4` (`git pull --ff-only`, clean tree, no migration, no database write: AI Trader push "proof first", `AI_TRADER_PUSH_MAX_UNPROVEN`, default 3). `node --check` and the AI Trader tests on the Pi passed (82/82). `cryptopulse-runtime` was restarted at 20:11:06 UTC, 12 s after a completed cycle; PID 223930, `NRestarts` 0, no warnings since the restart. The first cycle after a restart is slow (about 5.5 minutes, see KNOWN_ISSUES).

Watched markets: with the operator's approval `MLN-EUR` was set to `enabled = false` in `AI_Crypto_Bot_Watched_Markets` (one UPDATE with `sudo -u postgres psql`, no open position). Reason: Bitvavo returns HTTP 400 `MARKET_NOT_FOUND` for it (probably delisted), which made every cycle `partial` for at least 26 hours. Rollback: `UPDATE ... SET enabled = true WHERE symbol = 'MLN-EUR'`.

USDC research (no change made): Bitvavo fees confirmed by the operator from the fee page: EUR markets 0.15% maker / 0.25% taker; USDC markets 0.05% / 0.05%; the conversion EUR/USDC (stablecoin pair) costs 0.10% at the lowest tier. Only BTC, ETH, SOL, XRP, ADA have a USDC market that is liquid enough; they were about EUR 1,250 of EUR 21,500 traded 16-30 Dec, so the saving is about EUR 2-4 per 15 days before the conversion cost. Not worth building.


---

### Date

2026-12-30

### Event Type

Deployment

### Description

AI Trader news log: the Pi was pulled from `521fde4` to `9549ea0` (`git pull --ff-only`, no migration, no database write; `review_context` is an existing jsonb column). Syntax checks and 86 tests passed on the Pi (Node 20); the three RSS feeds answered from the Pi (15, 30 and 33 items). `cryptopulse-runtime` was restarted at 21:03:23 UTC, right after the completed 21:00 cycle; PID 226524, `NRestarts` 0, `runtime_started` logged with database connected and contracts valid. `AI_TRADER_NEWS_LOG` is not set in the Pi `.env`, so the default (on) applies. Rollback: set `AI_TRADER_NEWS_LOG=false` and restart, or check out `521fde4`.


---

### Date

2026-12-30

### Event Type

Deployment

### Description

AI Trader news experiment: the Pi was pulled from `2caaaac` to `df4f516` (`git pull --ff-only`, no migration, no database write). Syntax checks and 92 tests passed on the Pi. `cryptopulse-runtime` was restarted at 21:21:01 UTC, right after the completed 21:20 cycle; PID 227872, `NRestarts` 0, `runtime_started` with database connected and contracts valid. From the first review on, a random half of the reviews shows news headlines to the model (`AI_TRADER_NEWS_SHOW` is not set in the Pi `.env`, default `alternate`); prompt version `2026-12-30-phase-news-ab`. Rollback: `AI_TRADER_NEWS_SHOW=never` (headlines stored but not shown) or `AI_TRADER_NEWS_LOG=false`, then restart; or check out `521fde4`.


---

### Date

2026-12-30

### Event Type

Deployment

### Description

AI Trader push size: the Pi was pulled from `df4f516` to `1379648` (`git pull --ff-only`, clean tree, no migration, no database write). Syntax checks and 127 tests (`live-trading`, `paper-trading-service`, Node 20) passed on the Pi. `cryptopulse-runtime` was restarted at 22:17:33 UTC, 37 s after the completed 22:15 cycle; PID 229506, `NRestarts` 0, `runtime_started` with database connected and contracts valid. Push-buy positions are EUR 50 by default (Settings, Trade size, "AI Trader experiment push"); the operator set EUR 75 at 22:18:23 UTC (stored in `~/.cryptopulse/trade-size.json`). Rollback: set the push size to the normal size in Settings, or check out `df4f516` and restart.


---

### Date

2026-12-31

### Event Type

Deployment

### Description

Push return time on the badge: the Pi was pulled from `1379648` to `895e9ab` (`git pull --ff-only`, clean tree, no migration, no database write; display only). Syntax check and 76 AI Trader tests passed on the Pi (Node 20). `cryptopulse-runtime` was restarted at 00:47:30 UTC, right after the completed 00:45 cycle and before the 00:50 slot, with no Claude process running; PID 233594, `NRestarts` 0, `runtime_started` with database connected and contracts valid. `pushGate.resumeAt` is null until the first AI review after the restart. The first cycle after a restart is slow (about 5.5 minutes, see KNOWN_ISSUES). The dashboard files are deployed by Vercel from git. Rollback: check out `1379648` and restart.
