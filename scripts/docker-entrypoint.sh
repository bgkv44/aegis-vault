#!/bin/sh
set -eu

echo "[entrypoint] applying database migrations..."
node /app/scripts/migrate-prod.mjs

echo "[entrypoint] starting Aegis Vault..."
exec "$@"
