#!/bin/sh
# Nightly dump of Tomi's database.
#
# This is the only failure in the project that cannot be undone. The container holds every
# account, every balance and the credit ledger they are reconciled against; a dead disk, a
# lost VPS or one `docker volume rm` takes all of it with no way back. Everything else in
# the stack can be rebuilt from source in minutes.
#
# Two ways to run it, and they write the same files:
#
#   * As the `tomi-backup` sidecar in compose.stack.yaml — this is the default, and the
#     reason the schedule is no longer something a human has to remember to install. PGHOST
#     is set there, so pg_dump talks to tomi-db over the network instead of through docker.
#
#   * From the host, with PGHOST unset, where the dump goes through `docker exec`:
#       cp deploy/backup.sh /usr/local/bin/tomi-backup && chmod +x /usr/local/bin/tomi-backup
#       crontab -e
#       17 3 * * * /usr/local/bin/tomi-backup >> /var/log/tomi-backup.log 2>&1
#     Worth doing on top of the sidecar only for the off-host copy: TOMI_BACKUP_REMOTE needs
#     rclone, which the database image does not carry.
#
# `tomi-backup check` dumps nothing. It answers one question — is there a dump young enough
# and large enough to restore from — and that is what the sidecar healthcheck runs, so a
# backup that quietly stopped working shows up as an unhealthy container instead of as a
# directory nobody opens until the day it matters.
#
# Then verify a restore ONCE, by hand, before trusting any of it; the steps are in
# README.md, "Как восстановиться". A backup nobody has restored is a file, not a backup.

set -eu

DIR="${TOMI_BACKUP_DIR:-/var/backups/tomi}"
KEEP_DAILY="${TOMI_KEEP_DAILY:-7}"
KEEP_WEEKLY="${TOMI_KEEP_WEEKLY:-4}"
# A daily schedule plus slack for a slow dump and for a stack restart landing near the hour.
MAX_AGE_HOURS="${TOMI_MAX_AGE_HOURS:-26}"
# A dump can be fresh, present and still worthless: pg_dump writes the header, the connection
# dies, and what is left is a few hundred bytes that pg_restore will not read.
MIN_DUMP_KB="${TOMI_MIN_DUMP_KB:-8}"
STAMP="$(date +%F)"
OUT="$DIR/tomi-$STAMP.dump"

mkdir -p "$DIR"

# One find, no sorting: the question is not "which dump is newest" but "is there a usable
# one at all", and that has the same answer either way.
check_fresh() {
  fresh_hit="$(find "$DIR" -name 'tomi-*.dump' -mmin "-$((MAX_AGE_HOURS * 60))" \
    -size "+${MIN_DUMP_KB}k" -print 2>/dev/null | head -n 1)"
  if [ -n "$fresh_hit" ]; then
    return 0
  fi
  printf 'TOMI BACKUP STALE: no dump in %s newer than %sh and larger than %sKB\n' \
    "$DIR" "$MAX_AGE_HOURS" "$MIN_DUMP_KB" >&2
  return 1
}

if [ "${1:-}" = 'check' ]; then
  if check_fresh; then exit 0; else exit 1; fi
fi

# Every step returns explicitly: `set -e` is suspended inside a function whose result is
# tested, so a failed pg_dump would otherwise fall through to `mv` and publish a stub.
dump() {
  # -Fc (custom format): compressed, and pg_restore can pull a single table out of it, which
  # is what you actually want at 3am when one table is wrong rather than all of them.
  if [ -n "${PGHOST:-}" ]; then
    pg_dump -U tomi -Fc tomi > "$OUT.part" || return 1
  else
    docker exec tomi-db pg_dump -U tomi -Fc tomi > "$OUT.part" || return 1
  fi
  mv "$OUT.part" "$OUT" || return 1

  # Weekly copies on Sundays, so a corruption discovered late still has a clean ancestor.
  if [ "$(date +%u)" = "7" ]; then
    cp "$OUT" "$DIR/weekly-$STAMP.dump"
  fi

  find "$DIR" -name 'tomi-*.dump' -mtime "+$KEEP_DAILY" -delete
  find "$DIR" -name 'weekly-*.dump' -mtime "+$((KEEP_WEEKLY * 7))" -delete

  # Off-host copy. A backup that lives on the machine it protects covers exactly one failure
  # mode — the one where the machine survives.
  if [ -n "${TOMI_BACKUP_REMOTE:-}" ]; then
    if command -v rclone > /dev/null 2>&1; then
      rclone copy "$OUT" "$TOMI_BACKUP_REMOTE" --quiet
    else
      printf 'TOMI BACKUP: TOMI_BACKUP_REMOTE is set but rclone is not installed here\n' >&2
    fi
  fi

  printf '%s  %s  %s bytes\n' "$(date -Iseconds)" "$OUT" "$(wc -c < "$OUT")"
}

# The freshness check runs whether or not this attempt worked, because the failure that
# actually loses data is the silent one: the schedule keeps firing, every run keeps failing,
# and the newest file quietly ages out of any useful recovery point.
rc=0
dump || rc=$?
if [ "$rc" -ne 0 ]; then
  printf 'TOMI BACKUP FAILED: dump exited %s\n' "$rc" >&2
  rm -f "$OUT.part"
fi

check_fresh || rc=1
exit "$rc"
