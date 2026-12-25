# PostgreSQL data directory: move from SD card to SSD

Status (2026-12-25): **executed on 2026-12-25 between 19:41 and 19:45 CET** (the procedure below was followed; the backup `/mnt/cryptopulse-ssd/backups/ai_crypto_bot_store-2026-12-25-1928.dump`, 149 MB, was made first). PostgreSQL now runs from `/mnt/cryptopulse-ssd/postgresql/17/main`; the old copy is kept as `/var/lib/postgresql/17/main.sd-old-2026-12-25` (1.3 GB) and is deleted only with the operator's approval, after which the SD card frees 1.3 GB. Result: the runtime stopped 19:41:56 and was running again 19:44:55 (about 3 minutes); `diff -r` of old and new directory identical; positions 70, trades 139 and portfolios 2 unchanged (decisions and candles higher only by the rows written between the first count and the stop). SD card write load in a normal 5-minute cycle fell from 275 MB per 120 s (2.30 MB/s) to 0.7 MB per 120 s (0.01 MB/s). **Reboot test (2026-12-25 21:33 CET): passed.** The Pi was back in about 50 seconds, the SSD mounted by itself (`mnt-cryptopulse-ssd.mount` active 21:33:08) and `postgresql@17-main` started after it (21:33:23), `data_directory` was the SSD path, not in recovery, the runtime started with `database: connected` and `contracts: valid`, the first cycle (slot 20:35 UTC) completed after 304 s with no warnings or errors, CC-EUR stayed open, `get_throttled` `0x0`, no ext4, SSD or under-voltage messages in `dmesg`. Not tested: a boot with the SSD unplugged and a power loss.

## Measured speed (2026-12-25, database already on the SSD, SD card quiet)

| | SD card | SSD |
|---|---|---|
| Sequential write (150 MB, direct I/O) | 13.3 MB/s | 31.8 MB/s |
| Sequential read | 23.1 MB/s | 31.7 MB/s |
| Small synchronous writes (4 kB, like commits) | 10.8 ms each | 2.9 ms each |
| Random reads (4 kB, direct I/O) | 2,104 per second | 3,195 per second |

The SSD is limited by USB 2 (about 32 MB/s). Small synchronous writes, which matter most to PostgreSQL, are 3.7 times faster, and the SD card now receives almost no database writes.

## Prepared on 2026-12-25

- SSD `PHILIPS SSD 250GB` (USB, `/dev/sda1`) formatted to ext4, label `cryptopulse-ssd`, UUID `932c30aa-bbc3-417e-8d40-3a15871693a3`, 1% reserved blocks.
- Mounted at `/mnt/cryptopulse-ssd` through `/etc/fstab` (`defaults,noatime,nofail,x-systemd.device-timeout=10`). `nofail` lets the Pi boot without the SSD. Backup of the old file: `/etc/fstab.bak-2026-12-25`.
- Directories: `/mnt/cryptopulse-ssd/postgresql` (`postgres:postgres`, mode 700, empty target) and `/mnt/cryptopulse-ssd/backups` (`eric`).
- Measured with `dd` (direct I/O): write 29 MB/s, read 35 MB/s. The Pi 3B+ has USB 2 only, shared with the network chip, so the SSD will not be fast. The gain is mainly durability and random I/O compared with the SD card.
- Database before the move (now at `/mnt/cryptopulse-ssd/postgresql/17/main`): cluster `17/main` in `/var/lib/postgresql/17/main`, database `ai_crypto_bot_store` 1188 MB, `/var/lib/postgresql` 1.3 GB, only the default tablespaces.

## Risks to decide on

1. **Single point of failure moves, it does not go away.** A bus-powered SSD on a Pi 3B+ can fail with under-voltage. `vcgencmd get_throttled` was `0x0` under load; check it again after the move.
2. **If the SSD is missing at boot**, PostgreSQL cannot start (fail safe: no new positions, section 34). The drop-in below stops it from starting before the mount is there.
3. **The SD card keeps a stale copy** of the database after the move. Never point PostgreSQL back to it without checking the gap (rollback is only safe right after the move).
4. The SD card image on the operator's PC (`pi-sdcard-2026-12-25.img`) is a spare of the state of 16:07 UTC on 2026-12-25 only.

## Procedure (downtime about 5 to 10 minutes)

Do it right after a completed cycle (docs/KNOWN_ISSUES.md: the first cycle after a restart takes about 5.5 minutes) and with no Claude process running. Open positions stay open; their exits do not run during the downtime.

```bash
# 0. Check the SSD and the free space
findmnt /mnt/cryptopulse-ssd && df -h /mnt/cryptopulse-ssd

# 1. Logical backup first (read-only for the database), onto the SSD
sudo -u postgres pg_dump -Fc ai_crypto_bot_store > /mnt/cryptopulse-ssd/backups/ai_crypto_bot_store-$(date +%F-%H%M).dump
sudo -u postgres pg_restore --list /mnt/cryptopulse-ssd/backups/ai_crypto_bot_store-*.dump | head   # sanity check

# 2. Stop in order (runtime first so no write is in flight)
sudo systemctl stop cryptopulse-runtime
sudo systemctl stop postgresql@17-main

# 3. Copy the cluster, same permissions, same layout
sudo rsync -aHAX --info=progress2 /var/lib/postgresql/17/main/ /mnt/cryptopulse-ssd/postgresql/17/main/
sudo rsync -aHAX --delete /var/lib/postgresql/17/main/ /mnt/cryptopulse-ssd/postgresql/17/main/   # second pass, must be empty

# 4. Point PostgreSQL at the SSD and make it wait for the mount
sudo cp /etc/postgresql/17/main/postgresql.conf /etc/postgresql/17/main/postgresql.conf.bak-2026-12-25
sudo sed -i "s|^data_directory = .*|data_directory = '/mnt/cryptopulse-ssd/postgresql/17/main'|" /etc/postgresql/17/main/postgresql.conf
sudo mkdir -p /etc/systemd/system/postgresql@17-main.service.d
printf '[Unit]\nRequiresMountsFor=/mnt/cryptopulse-ssd\n' | sudo tee /etc/systemd/system/postgresql@17-main.service.d/ssd.conf
sudo systemctl daemon-reload

# 5. Keep the old directory (do not delete), start and verify
sudo mv /var/lib/postgresql/17/main /var/lib/postgresql/17/main.sd-old-2026-12-25
sudo systemctl start postgresql@17-main
pg_lsclusters                                  # data directory must show the SSD path
sudo -u postgres psql -Atc "show data_directory"
sudo -u postgres psql -d ai_crypto_bot_store -Atc "select count(*) from \"AI_Crypto_Bot_Positions\""

# 6. Start the runtime and watch the first cycle (about 5.5 minutes)
sudo systemctl start cryptopulse-runtime
journalctl -u cryptopulse-runtime -f -o cat | cut -c1-200
```

## Verification after the move

- `pg_lsclusters` shows `/mnt/cryptopulse-ssd/postgresql/17/main`, status online.
- Row counts of the main tables equal the numbers from before the stop.
- The first cycle completes without errors; open positions are unchanged.
- `vcgencmd get_throttled` stays `0x0`; `dmesg` shows no USB resets.
- Reboot test (only with the operator's go): after `sudo reboot` the SSD mounts and all three services come up on their own.

## Rollback (only right after the move, before new data is written, or accept the gap)

```bash
sudo systemctl stop cryptopulse-runtime postgresql@17-main
sudo cp /etc/postgresql/17/main/postgresql.conf.bak-2026-12-25 /etc/postgresql/17/main/postgresql.conf
sudo rm /etc/systemd/system/postgresql@17-main.service.d/ssd.conf && sudo systemctl daemon-reload
sudo mv /var/lib/postgresql/17/main.sd-old-2026-12-25 /var/lib/postgresql/17/main
sudo systemctl start postgresql@17-main && sudo systemctl start cryptopulse-runtime
```

After a successful week the old directory `main.sd-old-2026-12-25` (1.3 GB) can be deleted with the operator's approval. The persistent journal stays on the SD card (docs/OPERATIONS_LOG.md, 2026-12-23).
