#!/bin/sh
# Daily database backup (ТЗ 4.2.3-01): pg_dump into /backups, the 7 newest files are kept.
# The docker compose service "backup" runs this. Connection: the PG* variables.
#   (no argument)  every hour, make a backup if the newest one is older than 24 hours (so restarts add none)
#   once           make a backup now and exit
set -eu

DIR=/backups
KEEP=7

backup() {
  name="$DIR/mataink-$(date -u +%Y%m%d-%H%M%S).dump"
  # Written under another name first, so that a failed or interrupted dump never counts as a backup.
  if pg_dump --format=custom --file="$name.partial" && mv "$name.partial" "$name"; then
    echo "backup written: $name"
  else
    rm -f "$name.partial"
    echo "backup failed" >&2
    return 1
  fi
  # The names carry the UTC time, so name order is age order.
  find "$DIR" -name 'mataink-*.dump' | sort -r | tail -n +$((KEEP + 1)) | while read -r old; do
    rm -f "$old"
    echo "removed old backup: $old"
  done
}

if [ "${1:-}" = once ]; then
  backup
  exit
fi

trap 'exit 0' TERM INT
while true; do
  if [ -z "$(find "$DIR" -name 'mataink-*.dump' -mmin -1440)" ]; then
    backup || true
  fi
  sleep 3600 &
  wait $!
done
