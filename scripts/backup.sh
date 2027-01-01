#!/usr/bin/env bash
# Encrypted PostgreSQL backup with checksum and rotation.
# Usage: bash scripts/backup.sh   (or: npm run backup)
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
KEEP_DAYS="${BACKUP_KEEP_DAYS:-$(env_value BACKUP_KEEP_DAYS)}"
KEEP_DAYS="${KEEP_DAYS:-14}"

if ! command -v gpg >/dev/null 2>&1; then
  echo "ERROR: gpg (GnuPG) is required on the host to encrypt backups." >&2
  exit 1
fi
if ! command -v docker >/dev/null 2>&1; then
  echo "ERROR: docker is required." >&2
  exit 1
fi
if [ ! -s "$KEY_FILE" ]; then
  echo "ERROR: backup encryption key not found or empty: $KEY_FILE" >&2
  echo "Create it with: openssl rand -base64 48 > secrets/backup_key && chmod 600 secrets/backup_key" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

TMP="$(mktemp "${TMPDIR:-/tmp}/aegis-backup.XXXXXX")"
cleanup() { rm -f "$TMP"; }
trap cleanup EXIT

echo "[backup] dumping PostgreSQL..."
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges' > "$TMP"
if [ ! -s "$TMP" ]; then
  echo "ERROR: pg_dump produced an empty archive" >&2
  exit 1
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="aegis-vault-${STAMP}.dump.gpg"
OUT="$BACKUP_DIR/$NAME"

echo "[backup] encrypting with GPG symmetric AES-256..."
gpg --batch --yes --quiet --pinentry-mode loopback \
  --passphrase-file "$KEY_FILE" \
  --symmetric --cipher-algo AES256 \
  --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 \
  --compress-algo none \
  --output "$OUT" "$TMP"

( cd "$BACKUP_DIR" && sha256sum "$NAME" > "${NAME}.sha256" )
chmod 600 "$OUT" "$OUT.sha256"

echo "[backup] rotating backups older than ${KEEP_DAYS} days..."
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'aegis-vault-*.dump.gpg' -mtime +"$KEEP_DAYS" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'aegis-vault-*.dump.gpg.sha256' -mtime +"$KEEP_DAYS" -print -delete

SIZE="$(wc -c < "$OUT" | tr -d ' ')"
echo "[backup] OK: $OUT (${SIZE} bytes)"
echo "[backup] Keep the encryption key ($KEY_FILE) OUTSIDE the backup directory."
