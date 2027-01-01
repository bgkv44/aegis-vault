#!/usr/bin/env bash
# Restore an encrypted PostgreSQL backup.
# Usage: bash scripts/restore.sh backups/aegis-vault-YYYYMMDDTHHMMSSZ.dump.gpg [--yes]
#        bash scripts/restore.sh latest --yes
set -Eeuo pipefail
cd "$(dirname "$0")/.."
umask 077

env_value() {
  local key="$1"
  [ -f .env ] || return 0
  sed -n "s/^${key}=//p" .env | tail -n 1 | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

BACKUP_DIR="${BACKUP_DIR:-$(env_value BACKUP_DIR)}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEY_FILE="${BACKUP_ENCRYPTION_KEY_FILE:-$(env_value BACKUP_ENCRYPTION_KEY_FILE)}"
KEY_FILE="${KEY_FILE:-./secrets/backup_key}"
YES=0
FILE=""
for arg in "$@"; do
  case "$arg" in
    --yes|-y) YES=1 ;;
    *) FILE="$arg" ;;
  esac
done

if [ -z "$FILE" ] || [ "$FILE" = "latest" ]; then
  FILE="$(ls -1t "$BACKUP_DIR"/aegis-vault-*.dump.gpg 2>/dev/null | head -n 1 || true)"
fi
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then
  echo "ERROR: backup file not found. Pass a path or 'latest'." >&2
  exit 1
fi
if [ ! -s "$KEY_FILE" ]; then
  echo "ERROR: backup encryption key not found or empty: $KEY_FILE" >&2
  exit 1
fi
if ! command -v gpg >/dev/null 2>&1; then
  echo "ERROR: gpg (GnuPG) is required on the host." >&2
  exit 1
fi

DIR="$(cd "$(dirname "$FILE")" && pwd)"
BASE="$(basename "$FILE")"
if [ -f "$DIR/${BASE}.sha256" ]; then
  echo "[restore] verifying SHA-256 checksum..."
  ( cd "$DIR" && sha256sum -c "${BASE}.sha256" )
fi

if [ "$YES" -ne 1 ]; then
  printf "This will REPLACE the production database with %s. Type 'restore' to continue: " "$FILE"
  read -r answer
  if [ "$answer" != "restore" ]; then
    echo "Aborted."
    exit 1
  fi
fi

TMP="$(mktemp "${TMPDIR:-/tmp}/aegis-restore.XXXXXX")"
APP_STOPPED=0
cleanup() {
  rm -f "$TMP"
  if [ "$APP_STOPPED" -eq 1 ]; then
    echo "[restore] starting application again..."
    docker compose up -d app >/dev/null || true
  fi
}
trap cleanup EXIT

echo "[restore] decrypting backup..."
gpg --batch --yes --quiet --pinentry-mode loopback \
  --passphrase-file "$KEY_FILE" \
  --decrypt "$FILE" > "$TMP"

echo "[restore] validating archive..."
docker compose exec -T postgres sh -c 'pg_restore --list' < "$TMP" > /dev/null

echo "[restore] stopping application to prevent writes..."
docker compose stop app >/dev/null
APP_STOPPED=1

echo "[restore] restoring database..."
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-privileges --single-transaction' < "$TMP"

echo "[restore] restore finished; waiting for application health..."
docker compose up -d app >/dev/null
APP_STOPPED=0
for _ in $(seq 1 30); do
  STATUS="$(docker compose ps --format json app 2>/dev/null | grep -o '"Health":"[^"]*"' | head -n 1 || true)"
  if echo "$STATUS" | grep -q 'healthy'; then
    echo "[restore] OK: application is healthy."
    exit 0
  fi
  sleep 2
done
echo "[restore] WARNING: application did not report healthy within 60s. Check: docker compose logs app" >&2
exit 1
