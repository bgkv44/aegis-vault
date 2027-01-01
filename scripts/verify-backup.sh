#!/usr/bin/env bash
# Verify integrity and readability of an encrypted backup without restoring it.
# Usage: bash scripts/verify-backup.sh [backups/file.dump.gpg | latest]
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
FILE="${1:-latest}"

if [ "$FILE" = "latest" ] || [ -z "$FILE" ]; then
  FILE="$(ls -1t "$BACKUP_DIR"/aegis-vault-*.dump.gpg 2>/dev/null | head -n 1 || true)"
fi
if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then
  echo "ERROR: backup file not found." >&2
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
  echo "[verify] checking SHA-256 checksum..."
  ( cd "$DIR" && sha256sum -c "${BASE}.sha256" )
else
  echo "[verify] WARNING: no .sha256 file next to the backup; skipping checksum." >&2
fi

if [ -z "$(docker compose ps -q postgres 2>/dev/null || true)" ]; then
  echo "ERROR: postgres container is not running; start the stack before verifying." >&2
  exit 1
fi

TMP="$(mktemp "${TMPDIR:-/tmp}/aegis-verify.XXXXXX")"
cleanup() { rm -f "$TMP"; }
trap cleanup EXIT

echo "[verify] decrypting and authenticating with GPG..."
gpg --batch --yes --quiet --pinentry-mode loopback \
  --passphrase-file "$KEY_FILE" \
  --decrypt "$FILE" > "$TMP"

echo "[verify] checking pg_restore table of contents..."
TOC="$(docker compose exec -T postgres sh -c 'pg_restore --list' < "$TMP")"
COUNT="$(printf '%s\n' "$TOC" | grep -c 'TABLE DATA' || true)"
if [ "$COUNT" -lt 1 ]; then
  echo "ERROR: backup archive contains no table data." >&2
  exit 1
fi
echo "[verify] OK: $FILE is authentic and readable ($COUNT table data sections)."
