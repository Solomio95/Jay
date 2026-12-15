#!/bin/bash
# Backs up the ERP database to a compressed dump file and deletes old ones.
#
#   scripts/backup-db.sh
#
# Settings (environment variables, all optional):
#   BACKUP_DIR    where dumps go                (default: ~/bentop-backups)
#   KEEP_DAYS     delete dumps older than this  (default: 14)
#   DB_CONTAINER  Docker container running Postgres (default: bentop-erp-db-1)
#   DB_USER / DB_NAME  used with DB_CONTAINER   (default: bentop / bentop_erp)
#   DATABASE_URL  if the container is not running, dump this URL with local pg_dump
#
# Restore (into an EMPTY database):
#   pg_restore --no-owner -d "<database url>" <file>.dump
# or on the Mac mini:
#   docker exec -i bentop-erp-db-1 pg_restore --no-owner -U bentop -d <empty_db> < <file>.dump
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-$HOME/bentop-backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
DB_CONTAINER="${DB_CONTAINER:-bentop-erp-db-1}"
DB_USER="${DB_USER:-bentop}"
DB_NAME="${DB_NAME:-bentop_erp}"

mkdir -p "$BACKUP_DIR"
stamp="$(date +%Y%m%d-%H%M%S)"
final="$BACKUP_DIR/bentop_erp-$stamp.dump"
partial="$final.partial"
trap 'rm -f "$partial"' EXIT

if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$DB_CONTAINER"; then
  source="container $DB_CONTAINER"
  docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom >"$partial"
  check() { docker exec -i "$DB_CONTAINER" pg_restore --list >/dev/null <"$1"; }
elif [ -n "${DATABASE_URL:-}" ]; then
  source="DATABASE_URL"
  # Prisma's ?schema= parameter is not understood by pg_dump.
  url="${DATABASE_URL%%\?*}"
  pg_dump --dbname="$url" --format=custom --file="$partial"
  check() { pg_restore --list "$1" >/dev/null; }
else
  echo "backup-db: container '$DB_CONTAINER' is not running and DATABASE_URL is not set" >&2
  exit 1
fi

# Only keep the file if it is a readable dump, so a failed run never looks like a backup.
check "$partial"
mv "$partial" "$final"
trap - EXIT

find "$BACKUP_DIR" -maxdepth 1 -name 'bentop_erp-*.dump' -type f -mtime +"$KEEP_DAYS" -print -delete |
  sed 's/^/backup-db: removed old /'

echo "backup-db: saved $final ($(du -h "$final" | cut -f1)) from $source"
