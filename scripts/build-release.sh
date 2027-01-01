#!/usr/bin/env bash
# Build the Aegis Vault release folder, zip archive and SHA256SUMS.txt.
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="$(node -e "process.stdout.write(JSON.parse(require('node:fs').readFileSync('package.json','utf8')).version)")"
if ! printf '%s' "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
  printf 'ERROR: package.json version must be X.Y.Z, got: %s\n' "$VERSION" >&2
  exit 1
fi
NAME="AegisVault-${VERSION}"
RELEASE_DIR="$ROOT_DIR/release"
STAGE="$RELEASE_DIR/$NAME"
ZIP_PATH="$RELEASE_DIR/$NAME.zip"

for file in install.sh docker-compose.yml docker-compose.local.yml Dockerfile Caddyfile .env.example .dockerignore start.bat RELEASE_README.md package.json package-lock.json; do
  [ -f "$ROOT_DIR/$file" ] || { printf 'ERROR: missing required file: %s\n' "$file" >&2; exit 1; }
done

rm -rf "$STAGE"
mkdir -p "$STAGE"

for dir in app components lib public scripts drizzle; do
  [ -d "$ROOT_DIR/$dir" ] || { printf 'ERROR: missing required directory: %s\n' "$dir" >&2; exit 1; }
  cp -a "$ROOT_DIR/$dir" "$STAGE/$dir"
done

for file in \
  .dockerignore .env.example Caddyfile DEPLOYMENT.md Dockerfile README.md \
  docker-compose.yml docker-compose.local.yml install.sh next-env.d.ts next.config.ts \
  package-lock.json package.json postcss.config.mjs proxy.ts tsconfig.json start.bat; do
  cp -a "$ROOT_DIR/$file" "$STAGE/$file"
done
cp -a "$ROOT_DIR/RELEASE_README.md" "$STAGE/release-README.md"
chmod +x "$STAGE/install.sh" 2>/dev/null || true

rm -f "$ZIP_PATH"
if command -v zip >/dev/null 2>&1; then
  (cd "$RELEASE_DIR" && zip -qr "$ZIP_PATH" "$NAME")
else
  PYTHON_BIN=""
  for candidate in python3 python; do
    if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c 'import sys' >/dev/null 2>&1; then
      PYTHON_BIN="$candidate"
      break
    fi
  done
  if [ -z "$PYTHON_BIN" ]; then
    printf 'ERROR: zip or python is required to build the archive\n' >&2
    exit 1
  fi
  "$PYTHON_BIN" - "$STAGE" "$ZIP_PATH" "$NAME" <<'PY'
import os
import stat
import sys
import zipfile

stage, output, root_name = sys.argv[1], sys.argv[2], sys.argv[3]

with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for base, dirs, files in os.walk(stage):
        dirs.sort()
        files.sort()
        rel_dir = os.path.relpath(base, stage).replace("\\", "/")
        if rel_dir != ".":
            info = zipfile.ZipInfo(f"{root_name}/{rel_dir}/")
            info.create_system = 3
            info.external_attr = (stat.S_IFDIR | 0o755) << 16 | 0x10
            zf.writestr(info, b"")
        for name in files:
            full = os.path.join(base, name)
            rel = os.path.relpath(full, stage).replace("\\", "/")
            info = zipfile.ZipInfo.from_file(full, f"{root_name}/{rel}")
            info.create_system = 3
            executable = bool(os.stat(full).st_mode & stat.S_IXUSR) or name.endswith(".sh")
            mode = 0o755 if executable else 0o644
            info.external_attr = (stat.S_IFREG | mode) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            with open(full, "rb") as handle:
                zf.writestr(info, handle.read())
PY
fi

HASH="$(sha256sum "$ZIP_PATH" | awk '{print toupper($1)}')"
printf '%s  %s\n' "$HASH" "$NAME.zip" > "$RELEASE_DIR/SHA256SUMS.txt"
printf 'Built release/%s\n  files: %s\n  archive: %s\n  sha256: %s\n' "$NAME" "$(find "$STAGE" -type f | wc -l)" "$NAME.zip" "$HASH"
