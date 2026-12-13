# Pi Database Timeout Validation and Observability Plan

**Date:** 2026-12-13
**Mode:** Read-only measurements on the Raspberry Pi (journald, `/proc`, `dmesg`,
PostgreSQL statistics). No configuration, schema or data was changed.
**Scope:** Do the database findings from the performance review actually
contribute to `POSTGRES_READ_FAILED`, `AI_DECISION_WRITE_FAILED`,
`POSTGRES_QUERY_TIMEOUT` and `RUNTIME_CYCLE_FAILED`?

Each hypothesis is classified as **PROVEN**, **NO EVIDENCE FOUND** or
**REFUTED**. Nothing below is assumed; where a measurement was not possible
the limitation is stated.

## Evidence window and its limits

- The runtime journal is **volatile** (`/var/log/journal` does not exist,
  15.8 MB in `/run`). It held about 14 hours (first entry 2026-12-13 05:14 CET)
  and rotates continuously. Entries seen earlier the same day (01:59-04:14)
  had already rotated out by 19:03. Statements about "24 hours" or "8 days"
  therefore cover roughly the last 14 hours only.
- The PostgreSQL instance has `track_io_timing = off` and no
  `pg_stat_statements`. Per-query I/O time and a per-query ranking are not
  available.
- `databaseTimings` per ingestion batch are only present in the retained
  journal window (hours 05-18); earlier hours cannot be judged.

## Measurements

### Timeouts in the retained journal (22 events)

| Operation | Timeouts | Limit |
|---|---|---|
| AI candle reads (`ai_analysis_candles_*`) | 7 | read timeout |
| `ai_decision_batch` insert | 5 | 15 s step |
| `upsert_snapshots` (phase `commit`) | 5 | 8 s |
| `resolve_candle_gaps` | 4 | 15 s |
| `upsert_candles` (phase `commit`) | 1 | 15 s |

All events are client-side `POSTGRES_QUERY_TIMEOUT`. `poolAcquireMs` was 0-1 ms
on every one, so the connection pool is not involved. 17 of 125 runtime cycles
(13.6%) failed in the window; 86% succeeded with the same queries.

### Latency distribution of ordinary operations (`operationMs`)

| Operation | n | p50 | p95 | p99 | max | > 5 s |
|---|---|---|---|---|---|---|
| `candle_upsert_batch` | 10,580 | 83 ms | 5,478 ms | 10,963 ms | 41,278 ms | 654 |
| `candle_gap_record` | 9,205 | 51 ms | 1,369 ms | 3,961 ms | 14,854 ms | 61 |
| `candle_checkpoint` | 10,580 | 8 ms | 17 ms | 133 ms | 7,276 ms | 2 |

Even a trivial primary-key lookup (`candle_checkpoint`) reaches 7.3 s.

Upserts that ran in the same batch as `candle_gap_retry`: 621 of 1,547 were
slower than 5 s (40%). Upserts without a retry: 33 of about 9,000 (0.4%). The
retry batches disappear after about 09:30 CET (the retry set emptied). The
backfill therefore explains slow upserts in the morning, not the failures that
continued after 10:00 (14 of the 22 timeouts).

### Storage

- `pg_test_fsync` (idle): `fdatasync` 1.56 ms per 8 kB flush (about 640/s).
- Independent probe, 600 synchronous 8 kB writes (1 per second, about 10
  minutes, two scheduler cycles): **51 probes (8.5%) took >= 100 ms, maximum
  3,565 ms**, six above 1 s. Slow probes clustered.
- Probe stalls coincided to the second with ingestion batches that reported a
  database operation >= 1,000 ms (18:50:15, 18:50:17, 18:50:20, 18:55:25,
  18:55:41, 18:56:29). In the 18:50 cycle the snapshot refresh took 5,133 ms
  (normal about 450 ms) during the heaviest probe stalls. The snapshot write
  has an 8 s timeout.
- `/proc/diskstats` (150 s window): average write latency 108 ms, read latency
  54.5 ms, device busy 20.5%, about 125 KB/s written. Since boot: average
  write latency 59 ms.
- `pg_stat_activity` sampled every 2 s for 5 minutes (150 samples, 23 with an
  active session): 9 of 23 observations were waiting on the WAL path
  (`IO/WalWrite` 3, `IO/WalSync` 4, `LWLock/WALWrite` 2). An autovacuum
  `ANALYZE` of a 6 MB table waited **11 s** on `IO/WalWrite`. There were no
  heavyweight lock waits.
- `dmesg`: no `I/O error`, `blk_update_request` or EXT4 errors on `mmcblk0`.
  The `mmc1: Controller never released inhibit bit(s)` messages belong to the
  SDIO Wi-Fi chip, not to the SD card holding the database.
- `vcgencmd get_throttled = 0x80008`: no undervoltage; the soft temperature
  limit is active (60.1 C). CPU was 72-99% idle in all samples.
- Memory: 904 MB total, 560 MB buff/cache; swap is `zram` with no swap
  activity.

### PostgreSQL

- Checkpoints are time-driven (every 5 min), small (1-4,500 buffers), `sync`
  0.04-1.4 s. One exception: 16:56, `sync=17.1 s` (longest file 15.3 s); no
  timeout was logged for it.
- Settings: `fsync = on`, `synchronous_commit = on`, `wal_sync_method =
  fdatasync`, `full_page_writes = on`, `shared_buffers = 128 MB`,
  `effective_cache_size = 768 MB`, `track_io_timing = off`,
  `log_autovacuum_min_duration = 10 min`.
- Autovacuum is not behind: dead tuples 0.6-9% on the five reviewed tables, all
  vacuumed or analysed within the last day (`AI_Decisions` at 17:59).
- Steady-state I/O per 5-minute cycle is small: about 2,400 blocks read
  (about 19 MB). Per table: `Decision_Summary_Hours` 929, `Analysis_Run_Decisions`
  646, `AI_Decisions` 338, `Candles` 243, `Candle_Gaps` 130 blocks.
- `pg_stat_database`: 0 deadlocks, 1,556 rollbacks in 4.3 M commits, 192 temp
  files (size not measured).
- API requests in the retained window (118): all status 200, longest 4,763 ms.

## Verdict per hypothesis

| Hypothesis | Verdict | Evidence |
|---|---|---|
| Storage/WAL latency spikes exist | **PROVEN** | Probe, `pg_stat_activity` WAL waits, 11 s ANALYZE wait, coincidence with slow DB operations |
| Those spikes cause the 22 timeouts | **Strongly indicated, not directly proven** | Timeouts hit operations that wait on a flush or a disk read; no stall of >= 8 s was captured live (largest probe 3.6 s) |
| `COUNT(*)` on `AI_Decisions` executed in production | **NO EVIDENCE FOUND** | No request > 5 s or non-200 in about 14 h; journal is volatile and paths carry no query string |
| `AI_Decisions` is a current bottleneck | **NO EVIDENCE FOUND** | 338 blocks and 780 tuples per cycle; autovacuum current |
| `Analysis_Run_Decisions` is a current bottleneck | **NO EVIDENCE FOUND** | 646 blocks and 780 tuples per cycle |
| Gap table is a current bottleneck | **NO EVIDENCE FOUND as direct cause** | 130 blocks per cycle; 4 of 22 timeouts in `resolve_candle_gaps` (before the bound was live); gap retries were a proven contributor to slow upserts in the morning only |
| Autovacuum behind | **NO EVIDENCE FOUND** | Dead tuples 0.6-9%, recent runs |
| Lock problems | **NO EVIDENCE FOUND** | 0 lock waits in 150 samples, 0 deadlocks |
| Slow checkpoints | **NO EVIDENCE FOUND** | `sync` 0.04-1.4 s; single 17 s outlier without a timeout |
| Storage throughput saturation | **REFUTED** | About 64 KB/s read and 125 KB/s write; the problem is latency spikes |
| Memory / swap / power / filesystem | **NO EVIDENCE FOUND** | zram idle, no undervoltage, no I/O errors |

Not established: which share of the WAL stalls is caused by the runtime's own
write pattern and which by the SD card itself (stalls at 18:57:33 and 18:57:38
occurred after the cycle had finished). The earlier performance review remains
valid as a scaling review, but its findings were not shown to cause the current
failures.

## Observability plan (proposal, not executed)

Goal: keep the evidence and make the next timeout attributable. Two changes.

### 1. Persistent journald

**Pre-check (read-only):** `df -h /` (free space on the 29.8 GB card), and
`journalctl --disk-usage`. Measured volume: 15.8 MB for about 14 hours, about
27 MB per day.

**Change:** create `/etc/systemd/journald.conf.d/50-cryptopulse.conf`:

```ini
[Journal]
Storage=persistent
SystemMaxUse=300M
SystemKeepFree=2G
MaxRetentionSec=14day
```

Apply:

```bash
sudo mkdir -p /etc/systemd/journald.conf.d
sudo tee /etc/systemd/journald.conf.d/50-cryptopulse.conf >/dev/null <<'EOF'
[Journal]
Storage=persistent
SystemMaxUse=300M
SystemKeepFree=2G
MaxRetentionSec=14day
EOF
sudo systemctl restart systemd-journald
sudo journalctl --flush        # moves the current volatile journal to /var/log/journal
journalctl --disk-usage
```

**Impact:** retention grows from about 14 hours to about 11 days (300 MB at
27 MB/day) and survives reboots. No change to the application or PostgreSQL.

**Risks:**
- Additional SD-card writes of about 27 MB per day, plus small periodic syncs.
  This is a small fraction of the current write volume but it is not zero on a
  device that already shows write-latency spikes. The cap and
  `SystemKeepFree` bound it.
- Restarting `systemd-journald` can drop a few lines emitted during the
  restart. The runtime service is not restarted (its stdout stream is kept by
  systemd).
- If the card fills, `SystemKeepFree=2G` makes journald vacuum first.

**PostgreSQL restart:** not applicable.

**Rollback:** remove the drop-in file, `sudo systemctl restart
systemd-journald`; optionally `sudo journalctl --vacuum-size=16M` or remove
`/var/log/journal`.

### 2. `track_io_timing = on` (with `track_wal_io_timing = on`)

**Pre-check (read-only):**

```bash
/usr/lib/postgresql/17/bin/pg_test_timing -d 3
sudo -u postgres psql -d ai_crypto_bot_store -Atc "select name, setting, context from pg_settings where name in ('track_io_timing','track_wal_io_timing')"
```

Proceed only if the timing overhead is low (PostgreSQL documentation asks for
a clock read cost well below 1 microsecond). Both parameters are documented as
`superuser` context, which the pre-check confirms.

**Change:**

```bash
sudo -u postgres psql -d ai_crypto_bot_store -c "ALTER SYSTEM SET track_io_timing = on;" -c "ALTER SYSTEM SET track_wal_io_timing = on;" -c "select pg_reload_conf();"
```

`track_wal_io_timing` is an addition beyond the requested parameter and is
included deliberately: the observed waits are on the WAL path
(`WalWrite`, `WalSync`), and only this setting records `wal_write_time` and
`wal_sync_time`. Drop it if you want the minimal change.

**PostgreSQL restart:** **not required.** A configuration reload applies both
settings. Existing connections pick them up for new statements, so the
runtime service does not need to restart. (A restart would only be needed for
`pg_stat_statements`, which is *not* part of this plan.)

**Impact:**
- `pg_stat_database.blk_read_time/blk_write_time`,
  `pg_stat_io.read_time/write_time/fsync_time` and `pg_stat_wal.wal_write_time/
  wal_sync_time` start accumulating. They are not retroactive; record a snapshot
  at the moment of the change and compare deltas.
- `EXPLAIN (ANALYZE, BUFFERS)` additionally prints I/O timings.
- Lets the next timeout be answered with "I/O time X s of Y s" instead of
  inference.

**Risks:**
- Per-I/O clock reads add CPU overhead; this is the reason for the
  `pg_test_timing` pre-check. On the Pi the CPU is 72-99% idle.
- `ALTER SYSTEM` writes `postgresql.auto.conf` in the data directory; the
  change must be recorded in `OPERATIONS_LOG.md` (environment/config change).

**Rollback (no restart):**

```bash
sudo -u postgres psql -d ai_crypto_bot_store -c "ALTER SYSTEM RESET track_io_timing;" -c "ALTER SYSTEM RESET track_wal_io_timing;" -c "select pg_reload_conf();"
```

### How the new data would be read (after both changes)

Read-only queries to run after a timeout or after a day of data:

```sql
select blk_read_time, blk_write_time from pg_stat_database where datname = current_database();
select backend_type, object, context, reads, read_time, writes, write_time, fsyncs, fsync_time from pg_stat_io where reads > 0 or writes > 0;
select wal_write, wal_sync, wal_write_time, wal_sync_time from pg_stat_wal;
```

and `journalctl --since <timeout time> --until <timeout time + 2 min>` for the
matching runtime events, now retained across the full window.

## Not included in this plan

- `log_min_duration_statement`, a lower `log_autovacuum_min_duration` and
  `pg_stat_statements` (restart required) were considered and deliberately left
  out to keep the change small.
- A long-running fsync probe, WAL/database relocation to an SSD, retention
  activation, gap handling and index changes are separate decisions.

## Summary

### Proven causes and contributors

1. **Storage and WAL latency spikes on the SD card.** Seconds-long stalls occur
   on small synchronous writes (probe: 8.5% of probes >= 100 ms, max 3.6 s,
   against 1.56 ms idle) and on the WAL path (39% of active-session samples
   waited on `WalWrite`/`WalSync`/`WALWrite`; an autovacuum `ANALYZE` waited
   11 s). Stalls coincided to the second with slow database operations and
   with a 5.1 s snapshot refresh (normal 0.45 s) against an 8 s timeout.
2. **Candle-gap retry backfill** (morning of 12-13) made upserts slow: 40% of
   batches with `candle_gap_retry` exceeded 5 s against 0.4% without. It ended
   when the retry set emptied (about 09:30 CET) and does not explain the
   failures after 10:00.
3. **Thin margin between normal and limit.** Normal operations take 10-100 ms;
   limits are 8-15 s. A stall of a few seconds is survivable, but the tail seen
   in `candle_upsert_batch` (p99 11 s, max 41 s) exceeds the limits.

### Refuted or not evidenced

- **Refuted:** throughput saturation of the SD card (about 64 KB/s read and
  125 KB/s write in steady state).
- **No evidence found:** a defective SD card or filesystem errors, undervoltage,
  swap or memory pressure, slow checkpoints (one 17 s sync outlier without a
  timeout), lock contention (0 lock waits, 0 deadlocks), autovacuum lag, and a
  `COUNT(*)` on `AI_Decisions` being executed in production (limited by the
  14-hour journal).
- **No evidence found as current bottlenecks:** `AI_Decisions`,
  `Analysis_Run_Decisions` and `Candle_Gaps`. They remain growth risks
  (about 2 GB, no cleanup), but were not shown to cause the present timeouts.
- The 112.9 M historical no-op `Candles` updates are no longer occurring.

### Open questions

1. Do the 8-34 s timeouts coincide with stalls of the same size? The largest
   stall captured live was 3.6 s. This needs persistent logs plus I/O timing.
2. How much of the WAL stalling is caused by the runtime's own write pattern
   and how much by the SD card (stalls at 18:57:33/38 happened after the cycle
   ended)?
3. Does the deployed gap lower bound remove the `resolve_candle_gaps` timeouts?
   Log fields introduced by commit `9ac274a` were visible from 18:12 CET, which
   indicates the code is running, but the commit on the Pi was not verified and
   one hour of data is too little.
4. Was `COUNT(*)` / `view=ai-history` ever called before the retained window?
5. Does the soft temperature limit (60.1 C) reduce CPU during bursts? CPU was
   idle in every sample; effect unmeasured.
6. The XSMOM rebalance state row (last rebalance 2026-12-12 21:23 UTC, consumed
   by an all-stale run) is not restored. Restoring it is a production write
   and needs explicit authorization.

## Priorities until the SSD migration (two weeks)

Selection rule: low risk, high impact, no architectural change. Nothing below
has been executed; items marked (approval) change the Pi.

| # | Item | Risk | Impact | Effort |
|---|---|---|---|---|
| 1 | Persistent journald (approval), see above | Low | Evidence survives reboot and covers about 11 days | 10 min |
| 2 | `track_io_timing` and `track_wal_io_timing` via reload (approval), after `pg_test_timing` | Low | Turns inference into measurement for every later timeout; no restart | 15 min |
| 3 | Time-boxed fsync probe: one 8 kB synchronous write per minute, log to `/var/tmp` for 48-72 h (approval) | Low (about 8 kB/min) | Direct proof or refutation of "stall >= timeout" for open question 1 | 20 min |
| 4 | Record the baseline: failed cycles 17 of 125 (13.6%), 22 timeouts in about 14 h, probe 8.5% >= 100 ms, `candle_upsert_batch` p99 11 s. Re-measure the same numbers weekly | None | Gives the SSD migration an objective success criterion | 30 min |
| 5 | Verify the deployed commit on the Pi (`git rev-parse HEAD`, read-only) and watch `resolve_candle_gaps` timeouts for 7 days | None | Answers open question 3 | 10 min |
| 6 | Prepare the migration: check free space, take and test-restore a verified `pg_dump`, confirm the Pi model and USB bus (determines SSD throughput), plan WAL and data on the SSD | Low (read-only until cutover) | Largest expected effect; shortens the cutover | 1-2 days |
| 7 | Dry-run the retention plan (the service is plan-only) to size what could be removed before copying 2 GB; do not delete | None | Smaller dump and faster migration | 1 h |
| 8 | Improve cooling (heatsink or fan) so the CPU leaves the soft limit | Low (physical) | Unproven; removes a possible burst slowdown | 30 min |

Deliberately postponed: raising query timeouts (hides stalls and would not
reduce them), gap-handling redesign, index or table changes, link-table
removal, `pg_stat_statements` (needs a restart), retention deletion, and any
cleanup that writes to production. They are scaling work with no measured
link to the present failures; re-evaluate after the SSD migration with the
new timing data.

Success criterion after migration: probe >= 100 ms below 1% of samples, no
stall above 1 s, `candle_upsert_batch` p99 below 1 s, and zero
`POSTGRES_QUERY_TIMEOUT` over seven days.

## Status

No change from this plan has been applied. Both observability items require
operator approval before execution; application should be documented in
`docs/OPERATIONS_LOG.md` with before/after measurements.
