#!/usr/bin/env bash
# Backup do PostgreSQL (formato custom, compactado). Agende diariamente (cron) e copie para armazenamento externo.
# Restaurar: pg_restore --clean --if-exists -d "$DATABASE_URL" arquivo.dump
set -euo pipefail
: "${DATABASE_URL:?Defina DATABASE_URL}"
DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
mkdir -p "$DIR"
FILE="$DIR/seu-elizes-$(date +%Y%m%d-%H%M%S).dump"
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$FILE"
chmod 600 "$FILE"
find "$DIR" -name 'seu-elizes-*.dump' -mtime +"$KEEP_DAYS" -delete
echo "Backup criado: $FILE"
