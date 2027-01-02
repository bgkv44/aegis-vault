#!/usr/bin/env bash
# Aegis Vault production installer for a Linux server with Docker.
#
# Usage:
#   sudo bash install.sh
#   sudo bash install.sh --domain vault.example.com --email admin@example.com
#
# The installer asks for the public domain, generates all secrets, builds and
# starts the Docker stack, waits for health, and prints the one-time admin link.
set -Eeuo pipefail

umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

ORIGINAL_ARGS=("$@")

DOMAIN="${DOMAIN:-}"
ACME_EMAIL="${ACME_EMAIL:-}"
ADMIN_USERNAME="${ADMIN_USERNAME:-admin}"
CONFIGURE_ONLY=0
DRY_RUN=0
SKIP_DNS_CHECK=0
SKIP_DOCKER_INSTALL=0
RETRY_CERT=0
UPDATE=0
APPLY_UPDATE=0
HTTPS_READY=0
HTTPS_TIMEOUT_SECONDS="${HTTPS_TIMEOUT_SECONDS:-180}"
GITHUB_REPO="${AEGIS_UPDATE_REPO:-bgkv44/aegis-vault}"
UPDATES_DIR="$SCRIPT_DIR/updates"
UPDATE_TMP_DIR=""
UPDATE_ACTIVE=0
UPDATE_TARGET=""
UPDATE_TO_VERSION=""
UPDATE_FROM_VERSION=""
UPDATE_REQUEST_ID=""
UPDATE_BACKUP_DIR=""
UPDATE_FILES_REPLACED=0
UPDATE_ENTRIES=()
LATEST_TAG=""
OWNER="${SUDO_USER:-$(id -un 2>/dev/null || echo root)}"
ENV_TMP=""
DOCKER_INSTALL_TMP=""
ADMIN_LINK=""
ADMIN_EXISTS=0
CONFIG_ACTION="create"
KEY_FILE=""
KEY_FILE_ABS=""

log() { printf '[aegis] %s\n' "$*"; }
warn() { printf '[aegis] WARNING: %s\n' "$*" >&2; }
die() {
  if [ "${UPDATE_ACTIVE:-0}" -eq 1 ]; then
    update_abort "$*"
  fi
  printf '[aegis] ERROR: %s\n' "$*" >&2
  exit 1
}

cleanup() {
  if [ -n "$ENV_TMP" ] && [ -f "$ENV_TMP" ]; then rm -f "$ENV_TMP"; fi
  if [ -n "$DOCKER_INSTALL_TMP" ] && [ -f "$DOCKER_INSTALL_TMP" ]; then rm -f "$DOCKER_INSTALL_TMP"; fi
  if [ -n "$UPDATE_TMP_DIR" ] && [ -d "$UPDATE_TMP_DIR" ]; then rm -rf "$UPDATE_TMP_DIR"; fi
}
trap cleanup EXIT

on_error() {
  local code=$?
  local line="${1:-?}"
  if [ "${UPDATE_ACTIVE:-0}" -eq 1 ]; then
    update_abort "command failed (exit $code) at line $line"
  fi
  printf '[aegis] ERROR: command failed (exit %s) at line %s.\n' "$code" "$line" >&2
  exit "$code"
}
trap 'on_error "$LINENO"' ERR

usage() {
  cat <<'EOF'
Aegis Vault installer

Usage:
  sudo bash install.sh [options]

Options:
  --domain <name>          Public domain, for example vault.example.com
  --email <address>        Email for Let's Encrypt (default: admin@<domain>)
  --admin-username <name>  First administrator username (default: admin)
  --configure-only         Write .env and secrets, do not touch Docker
  --dry-run                Validate inputs and print the plan, change nothing
  --skip-dns-check         Skip the domain DNS preflight check
  --skip-docker-install    Do not install Docker automatically when missing
  --retry-cert             Retry the HTTPS certificate and finish the installation
  --update                 Download and install the latest release from GitHub
  --apply-update           Internal: process updates/request.json (admin panel helper)
  -h, --help               Show this help

Environment variables DOMAIN, ACME_EMAIL and ADMIN_USERNAME are also accepted.
All secrets are generated automatically. An existing production .env is kept.

Examples:
  sudo bash install.sh
  sudo bash install.sh --domain vault.example.com --email admin@example.com
  sudo DOMAIN=vault.example.com bash install.sh --configure-only
EOF
}

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --domain)
        [ $# -ge 2 ] || die "--domain requires a value"
        DOMAIN="$2"
        shift 2
        ;;
      --domain=*)
        DOMAIN="${1#*=}"
        shift
        ;;
      --email)
        [ $# -ge 2 ] || die "--email requires a value"
        ACME_EMAIL="$2"
        shift 2
        ;;
      --email=*)
        ACME_EMAIL="${1#*=}"
        shift
        ;;
      --admin-username)
        [ $# -ge 2 ] || die "--admin-username requires a value"
        ADMIN_USERNAME="$2"
        shift 2
        ;;
      --admin-username=*)
        ADMIN_USERNAME="${1#*=}"
        shift
        ;;
      --configure-only)
        CONFIGURE_ONLY=1
        shift
        ;;
      --dry-run)
        DRY_RUN=1
        shift
        ;;
      --skip-dns-check)
        SKIP_DNS_CHECK=1
        shift
        ;;
      --skip-docker-install)
        SKIP_DOCKER_INSTALL=1
        shift
        ;;
      --retry-cert)
        RETRY_CERT=1
        shift
        ;;
      --update)
        UPDATE=1
        shift
        ;;
      --apply-update)
        APPLY_UPDATE=1
        shift
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        die "Unknown option: $1. Use --help for usage."
        ;;
    esac
  done

  DOMAIN="$(normalize_domain "$DOMAIN")"
  ACME_EMAIL="$(printf '%s' "$ACME_EMAIL" | tr -d '[:space:]')"
  ADMIN_USERNAME="$(printf '%s' "$ADMIN_USERNAME" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
}

require_project_files() {
  local file
  for file in docker-compose.yml Dockerfile Caddyfile scripts/docker-entrypoint.sh scripts/bootstrap-admin-prod.mjs; do
    [ -f "$file" ] || die "Required file not found: $file. Run install.sh from the Aegis Vault project folder."
  done
}

normalize_domain() {
  local value
  value="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  value="${value#http://}"
  value="${value#https://}"
  value="${value%%/*}"
  value="${value%.}"
  printf '%s' "$value"
}

is_valid_domain() {
  local domain="$1"
  local tld
  [ -n "$domain" ] || return 1
  [ "${#domain}" -le 253 ] || return 1
  [[ "$domain" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$ ]] || return 1
  tld="${domain##*.}"
  [[ "$tld" =~ ^[a-z]{2,}$ ]] || return 1
  return 0
}

is_valid_email() {
  [[ "$1" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$ ]]
}

is_valid_admin_username() {
  [[ "$1" =~ ^[a-z0-9._-]{3,32}$ ]]
}

gen_hex() {
  local bytes="$1"
  local value=""
  if command -v openssl >/dev/null 2>&1; then
    value="$(openssl rand -hex "$bytes" 2>/dev/null || true)"
  fi
  if [ -z "$value" ] && [ -r /dev/urandom ]; then
    value="$(od -An -N "$bytes" -tx1 /dev/urandom 2>/dev/null | tr -d ' \n' || true)"
  fi
  [ "${#value}" -eq $((bytes * 2)) ] || die "Cannot generate random data. Install openssl and run the installer again."
  printf '%s' "$value"
}

env_get() {
  local key="$1"
  local file="${2:-.env}"
  [ -f "$file" ] || return 0
  sed -n "s/^${key}=//p" "$file" | tail -n 1 | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

env_set() {
  local key="$1" value="$2" file="${3:-.env}"
  [ -f "$file" ] || return 0
  local tmp="${file}.tmp.$$"
  awk -v k="$key" -v v="$value" '
    BEGIN { done = 0 }
    index($0, k "=") == 1 { if (!done) { print k "=" v; done = 1 } next }
    { print }
    END { if (!done) print k "=" v }
  ' "$file" > "$tmp" && mv -f "$tmp" "$file"
  chown "$OWNER" "$file" 2>/dev/null || true
  chmod 600 "$file" 2>/dev/null || true
}

is_local_env() {
  local env_domain env_app_url
  env_domain="$(env_get DOMAIN)"
  env_app_url="$(env_get APP_URL)"
  case "$env_domain" in
    ""|localhost|127.*) return 0 ;;
  esac
  case "$env_app_url" in
    *localhost*|*127.0.0.1*|"") return 0 ;;
  esac
  return 1
}

env_has_placeholders() {
  [ -f .env ] && grep -Eq 'replace-with|change_me' .env
}

validate_existing_env() {
  local missing=""
  local key value
  for key in \
    NODE_ENV APP_URL DOMAIN ACME_EMAIL BETTER_AUTH_SECRET BETTER_AUTH_URL \
    POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB POSTGRES_APP_USER POSTGRES_APP_PASSWORD \
    ADMIN_DATABASE_URL DATABASE_URL REDIS_PASSWORD REDIS_URL TRUSTED_PROXY_IPS \
    PROXY_SHARED_SECRET ADMIN_USERNAME BACKUP_ENCRYPTION_KEY_FILE; do
    value="$(env_get "$key")"
    case "$value" in
      ""|*replace-with*|*change_me*) missing="$missing $key" ;;
    esac
  done
  if [ -n "$missing" ]; then
    die "Existing .env has missing or placeholder values:$missing. Move .env away and run the installer again."
  fi
  DOMAIN="$(normalize_domain "$(env_get DOMAIN)")"
  ACME_EMAIL="$(env_get ACME_EMAIL)"
  ADMIN_USERNAME="$(printf '%s' "$(env_get ADMIN_USERNAME)" | tr '[:upper:]' '[:lower:]')"
  is_valid_domain "$DOMAIN" || die "Existing .env has an invalid DOMAIN. Edit .env or move it away and run the installer again."
  is_valid_email "$ACME_EMAIL" || die "Existing .env has an invalid ACME_EMAIL. Edit .env or move it away and run the installer again."
  is_valid_admin_username "$ADMIN_USERNAME" || die "Existing .env has an invalid ADMIN_USERNAME. Edit .env or move it away and run the installer again."
}

prompt_domain() {
  if [ ! -t 0 ]; then
    die "Domain is required. Pass --domain vault.example.com or set DOMAIN."
  fi
  local answer=""
  local attempts=0
  while [ "$attempts" -lt 5 ]; do
    printf 'Domain name (for example vault.example.com): '
    answer=""
    IFS= read -r answer || true
    answer="$(normalize_domain "$answer")"
    if is_valid_domain "$answer"; then
      DOMAIN="$answer"
      return 0
    fi
    if [ -n "$answer" ]; then
      printf 'Invalid domain: %s. Enter a public domain name, for example vault.example.com.\n' "$answer" >&2
    else
      printf 'Domain is required.\n' >&2
    fi
    attempts=$((attempts + 1))
  done
  die "Domain is required. Run with --domain vault.example.com or set DOMAIN."
}

prompt_email() {
  local default_email="admin@${DOMAIN}"
  if [ ! -t 0 ]; then
    ACME_EMAIL="$default_email"
    log "Using default Let's Encrypt email: $ACME_EMAIL"
    return 0
  fi
  local answer=""
  printf "Email for Let's Encrypt [%s]: " "$default_email"
  IFS= read -r answer || true
  answer="$(printf '%s' "$answer" | tr -d '[:space:]')"
  [ -n "$answer" ] || answer="$default_email"
  is_valid_email "$answer" || die "Invalid email for Let's Encrypt: $answer"
  ACME_EMAIL="$answer"
}

resolve_inputs() {
  if [ -z "$DOMAIN" ]; then
    prompt_domain
  else
    is_valid_domain "$DOMAIN" || die "Invalid domain: $DOMAIN. Use a public domain name, for example vault.example.com."
  fi
  if [ -n "$ACME_EMAIL" ]; then
    is_valid_email "$ACME_EMAIL" || die "Invalid email for Let's Encrypt: $ACME_EMAIL"
  else
    prompt_email
  fi
  is_valid_admin_username "$ADMIN_USERNAME" || die "Invalid administrator username: $ADMIN_USERNAME. Use 3-32 characters: letters, digits, dot, dash or underscore."
}

backup_local_env() {
  [ -f .env ] || return 0
  local backup=".env.local-backup-$(date +%Y%m%d-%H%M%S)"
  if [ -e "$backup" ]; then backup="${backup}-$$"; fi
  mv .env "$backup"
  warn "Existing .env was saved as $backup."
}

write_env() {
  local postgres_password app_password redis_password auth_secret proxy_secret
  postgres_password="$(gen_hex 24)"
  app_password="$(gen_hex 24)"
  redis_password="$(gen_hex 24)"
  auth_secret="$(gen_hex 48)"
  proxy_secret="$(gen_hex 32)"

  ENV_TMP=".env.tmp.$$"
  cat > "$ENV_TMP" <<EOF
# Generated by install.sh. Keep this file private (mode 600).
# Do not change POSTGRES_* or REDIS_PASSWORD after the first start.
NODE_ENV=production
APP_URL=https://${DOMAIN}
DOMAIN=${DOMAIN}
ACME_EMAIL=${ACME_EMAIL}
BETTER_AUTH_SECRET=${auth_secret}
BETTER_AUTH_URL=https://${DOMAIN}
SESSION_MAX_AGE_HOURS=12
SESSION_UPDATE_AGE_MINUTES=60
POSTGRES_USER=vault
POSTGRES_PASSWORD=${postgres_password}
POSTGRES_DB=vault
POSTGRES_APP_USER=vault_app
POSTGRES_APP_PASSWORD=${app_password}
ADMIN_DATABASE_URL=postgres://vault:${postgres_password}@postgres:5432/vault
DATABASE_URL=postgres://vault_app:${app_password}@postgres:5432/vault
REDIS_PASSWORD=${redis_password}
REDIS_URL=redis://:${redis_password}@redis:6379/0
TRUSTED_PROXY_IPS=172.28.0.2
PROXY_SHARED_SECRET=${proxy_secret}
ADMIN_USERNAME=${ADMIN_USERNAME}
BACKUP_ENCRYPTION_KEY_FILE=./secrets/backup_key
BACKUP_KEEP_DAYS=14
EOF
  chmod 600 "$ENV_TMP" 2>/dev/null || true
  mv -f "$ENV_TMP" .env
  ENV_TMP=""
  chown "$OWNER" .env 2>/dev/null || true
  chmod 600 .env 2>/dev/null || true
  log "Created .env with new random secrets."
}

ensure_backup_key() {
  local key_file="${1:-secrets/backup_key}"
  local key_dir
  local created_dir=0
  key_dir="$(dirname "$key_file")"
  if [ ! -d "$key_dir" ]; then
    mkdir -p "$key_dir"
    created_dir=1
  fi
  if [ ! -s "$key_file" ]; then
    gen_hex 48 > "$key_file"
    log "Generated backup encryption key: $key_file"
  fi
  chown "$OWNER" "$key_file" 2>/dev/null || true
  chgrp 1001 "$key_file" 2>/dev/null || true
  chmod 640 "$key_file" 2>/dev/null || true
  if [ "$created_dir" -eq 1 ] || [ "$key_dir" = "./secrets" ] || [ "$key_dir" = "secrets" ]; then
    chown "$OWNER" "$key_dir" 2>/dev/null || true
    chgrp 1001 "$key_dir" 2>/dev/null || true
    chmod 750 "$key_dir" 2>/dev/null || true
  fi
}

absolute_path() {
  local value="$1"
  case "$value" in
    /*) printf '%s' "$value" ;;
    *) printf '%s/%s' "$SCRIPT_DIR" "${value#./}" ;;
  esac
}

print_dry_run() {
  log "Dry run: no files or containers were changed."
  if [ "$CONFIG_ACTION" = "reuse" ]; then
    log "Existing production .env will be kept (domain: $DOMAIN)."
  else
    log "A new .env and backup key will be generated."
  fi
  printf '  URL: https://%s\n' "$DOMAIN"
  printf "  Let's Encrypt email: %s\n" "$ACME_EMAIL"
  printf '  Administrator: %s\n' "$ADMIN_USERNAME"
  printf '  Config file: %s/.env\n' "$SCRIPT_DIR"
  printf '  Backup key: %s\n' "$KEY_FILE_ABS"
  log "Next steps: check DNS, start Docker Compose, wait for health, create the administrator link."
}

print_config_summary() {
  printf '\n'
  log "Configuration is ready."
  printf '  Config file: %s/.env\n' "$SCRIPT_DIR"
  printf '  Backup key: %s\n' "$KEY_FILE_ABS"
  printf '  Domain: https://%s\n' "$DOMAIN"
  printf '  Keep a copy of the backup key in a safe place: without it server backups cannot be decrypted.\n'
  printf '  Start the application: sudo bash install.sh\n'
}

is_docker_ready() {
  command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1 && docker info >/dev/null 2>&1
}

ensure_root() {
  if [ "$(id -u)" -eq 0 ]; then return 0; fi
  if [ "$CONFIGURE_ONLY" -eq 1 ] || [ "$DRY_RUN" -eq 1 ]; then return 0; fi
  if ! command -v sudo >/dev/null 2>&1; then
    die "Administrator rights are required. Run: sudo bash install.sh"
  fi
  local -a rerun=(bash "$SCRIPT_DIR/install.sh")
  if [ -n "$DOMAIN" ]; then rerun+=(--domain "$DOMAIN"); fi
  if [ -n "$ACME_EMAIL" ]; then rerun+=(--email "$ACME_EMAIL"); fi
  rerun+=(--admin-username "$ADMIN_USERNAME")
  if [ "$SKIP_DNS_CHECK" -eq 1 ]; then rerun+=(--skip-dns-check); fi
  if [ "$SKIP_DOCKER_INSTALL" -eq 1 ]; then rerun+=(--skip-docker-install); fi
  if [ "$RETRY_CERT" -eq 1 ]; then rerun+=(--retry-cert); fi
  if [ "$UPDATE" -eq 1 ]; then rerun+=(--update); fi
  if [ "$APPLY_UPDATE" -eq 1 ]; then rerun+=(--apply-update); fi
  log "Administrator rights are required. Restarting with sudo..."
  exec sudo "${rerun[@]}"
}

ensure_curl() {
  command -v curl >/dev/null 2>&1 && return 0
  log "Installing curl..."
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -y >/dev/null 2>&1 || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates >/dev/null 2>&1 || true
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y curl >/dev/null 2>&1 || true
  elif command -v yum >/dev/null 2>&1; then
    yum install -y curl >/dev/null 2>&1 || true
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache curl >/dev/null 2>&1 || true
  fi
  command -v curl >/dev/null 2>&1 || die "curl is required. Install curl and run the installer again."
}

install_compose_plugin() {
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -y >/dev/null 2>&1 || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y docker-compose-plugin >/dev/null 2>&1 \
      || DEBIAN_FRONTEND=noninteractive apt-get install -y docker-compose-v2 >/dev/null 2>&1 \
      || true
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y docker-compose-plugin >/dev/null 2>&1 || true
  elif command -v yum >/dev/null 2>&1; then
    yum install -y docker-compose-plugin >/dev/null 2>&1 || true
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache docker-cli-compose >/dev/null 2>&1 || true
  fi
}

ensure_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    if [ "$SKIP_DOCKER_INSTALL" -eq 1 ]; then
      die "Docker is not installed. Install Docker Engine with the Compose plugin and run the installer again."
    fi
    ensure_curl
    log "Docker not found. Installing Docker Engine and the Compose plugin..."
    DOCKER_INSTALL_TMP="$(mktemp)"
    if ! curl -fsSL https://get.docker.com -o "$DOCKER_INSTALL_TMP"; then
      die "Could not download the Docker installation script from get.docker.com."
    fi
    if ! sh "$DOCKER_INSTALL_TMP"; then
      die "Docker installation failed. Install Docker Engine manually and run the installer again."
    fi
    rm -f "$DOCKER_INSTALL_TMP"
    DOCKER_INSTALL_TMP=""
  fi

  if ! docker compose version >/dev/null 2>&1; then
    if [ "$SKIP_DOCKER_INSTALL" -eq 0 ]; then
      log "Installing the Docker Compose plugin..."
      install_compose_plugin
    fi
    docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required (docker compose). Install the docker-compose-plugin package."
  fi

  if ! docker info >/dev/null 2>&1; then
    if command -v systemctl >/dev/null 2>&1; then
      log "Starting the Docker service..."
      systemctl enable --now docker >/dev/null 2>&1 || true
    fi
    docker info >/dev/null 2>&1 || die "The Docker daemon is not running. Start Docker and run the installer again."
  fi
  log "Docker is ready."
}

compose() {
  docker compose -f docker-compose.yml "$@"
}

ensure_swap() {
  if [ "${AEGIS_SKIP_SWAP:-0}" = "1" ]; then return 0; fi
  [ "$(uname -s)" = "Linux" ] || return 0
  [ -f /proc/meminfo ] || return 0
  if [ "$(id -u)" -ne 0 ]; then
    warn "Swap was not checked: root rights are required to add swap."
    return 0
  fi

  local mem_kb swap_kb total_kb avail_mb size_mb swapfile
  mem_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
  swap_kb="$(awk '/^SwapTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
  total_kb=$((mem_kb + swap_kb))
  # The Docker build needs about 2 GB of memory. Add swap when RAM plus
  # existing swap is below 4 GB, so the build does not get killed by OOM.
  if [ "$total_kb" -ge 4194304 ]; then return 0; fi

  swapfile="/swapfile"
  if swapon --show=NAME --noheadings 2>/dev/null | grep -qx "$swapfile"; then
    return 0
  fi

  avail_mb="$(df -Pm / 2>/dev/null | awk 'NR==2 {print $4}' || echo 0)"
  avail_mb="${avail_mb:-0}"
  size_mb=4096
  if [ "$avail_mb" -lt 6144 ]; then
    size_mb=2048
  fi
  if [ "$avail_mb" -lt $((size_mb + 1024)) ]; then
    size_mb=1024
  fi
  if [ "$avail_mb" -lt 2048 ]; then
    warn "Not enough free disk space to add swap (${avail_mb} MB free). The build can fail with out-of-memory on this server."
    return 0
  fi

  if [ -e "$swapfile" ]; then
    if swapon "$swapfile" 2>/dev/null; then
      log "Swap is enabled: $swapfile"
    else
      warn "Could not enable existing swap file $swapfile. Continuing without it."
    fi
    return 0
  fi

  log "Low memory detected. Adding ${size_mb} MB swap file for the Docker build..."
  if ! fallocate -l "${size_mb}M" "$swapfile" 2>/dev/null; then
    if ! dd if=/dev/zero of="$swapfile" bs=1M count="$size_mb" status=none 2>/dev/null; then
      rm -f "$swapfile"
      warn "Could not create swap file. Continuing without swap."
      return 0
    fi
  fi
  chmod 600 "$swapfile"
  if ! mkswap "$swapfile" >/dev/null 2>&1 || ! swapon "$swapfile"; then
    rm -f "$swapfile"
    warn "Could not enable swap. Continuing without swap."
    return 0
  fi
  if ! grep -qE "^[[:space:]]*$swapfile[[:space:]]" /etc/fstab 2>/dev/null; then
    printf '%s none swap sw 0 0\n' "$swapfile" >> /etc/fstab 2>/dev/null || true
  fi
  log "Swap is enabled: $swapfile"
}

check_dns() {
  if [ "$SKIP_DNS_CHECK" -eq 1 ]; then return 0; fi
  local ips=""
  local has_tool=0
  if command -v getent >/dev/null 2>&1; then
    has_tool=1
    ips="$(getent ahosts "$DOMAIN" 2>/dev/null | awk '{print $1}' | sort -u | head -n 3 || true)"
  elif command -v dig >/dev/null 2>&1; then
    has_tool=1
    ips="$( (dig +short A "$DOMAIN"; dig +short AAAA "$DOMAIN") 2>/dev/null | grep -E '^[0-9a-fA-F:.]+$' | head -n 3 || true)"
  elif command -v host >/dev/null 2>&1; then
    has_tool=1
    ips="$(host "$DOMAIN" 2>/dev/null | awk '/has address/ {print $4}' | head -n 3 || true)"
  elif command -v nslookup >/dev/null 2>&1; then
    has_tool=1
    ips="$(nslookup "$DOMAIN" 2>/dev/null | awk '/^Address: /{print $2}' | head -n 3 || true)"
  fi
  if [ "$has_tool" -eq 0 ]; then
    warn "Cannot check DNS: getent, dig, host and nslookup are not installed. Continuing."
    return 0
  fi
  if [ -z "$ips" ]; then
    die "Domain $DOMAIN does not resolve yet. Create an A/AAAA record for $DOMAIN that points to this server, wait for DNS, and run the installer again (or pass --skip-dns-check)."
  fi
  log "Domain $DOMAIN resolves to: $(printf '%s' "$ips" | tr '\n' ' ')"
}

check_ports() {
  command -v ss >/dev/null 2>&1 || return 0
  if compose ps -q caddy 2>/dev/null | grep -q .; then return 0; fi
  local busy
  busy="$(ss -ltnH '( sport = :80 or sport = :443 )' 2>/dev/null | awk '{print $4}' | head -n 5 || true)"
  if [ -n "$busy" ]; then
    die "Ports 80 or 443 are already in use ($(printf '%s' "$busy" | tr '\n' ' ')). Stop the service that uses them and run the installer again."
  fi
}

wait_app_healthy() {
  log "Waiting for the application to become healthy..."
  local deadline=$((SECONDS + 300))
  local container status
  while [ "$SECONDS" -lt "$deadline" ]; do
    container="$(compose ps -q app 2>/dev/null || true)"
    if [ -n "$container" ]; then
      status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container" 2>/dev/null || true)"
      case "$status" in
        healthy)
          log "Application is healthy."
          return 0
          ;;
        unhealthy)
          compose logs --tail=60 app || true
          die "The application container became unhealthy. Check the logs above."
          ;;
        exited|dead)
          compose logs --tail=60 app || true
          die "The application container stopped. Check the logs above."
          ;;
      esac
    fi
    sleep 3
  done
  compose logs --tail=60 app || true
  die "The application did not become healthy in time. Check logs: docker compose logs app"
}

print_retry_cert_command() {
  printf '  cd %q && sudo bash install.sh --retry-cert\n' "$SCRIPT_DIR"
}

print_tls_help() {
  printf '\n' >&2
  warn "HTTPS certificate for $DOMAIN is not ready yet."
  printf '[aegis] Possible reasons: the DNS A/AAAA record does not point to this server, ports 80/443 are closed, or a Let\x27s Encrypt limit was reached.\n' >&2
  printf '[aegis] The application is running, but HTTPS is not available until the certificate is issued.\n' >&2
  printf '[aegis] After fixing DNS or ports, run this command to request the certificate again and finish the installation:\n' >&2
  print_retry_cert_command >&2
  printf '[aegis] Caddy logs: docker compose logs caddy\n' >&2
  printf '\n' >&2
}

wait_https_ready() {
  if ! command -v curl >/dev/null 2>&1; then
    warn "curl not found; skipping the HTTPS check."
    return 0
  fi
  HTTPS_READY=0
  log "Waiting for HTTPS at https://$DOMAIN ..."
  local deadline=$((SECONDS + HTTPS_TIMEOUT_SECONDS))
  while [ "$SECONDS" -lt "$deadline" ]; do
    if curl -fsS --max-time 6 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health" >/dev/null 2>&1; then
      HTTPS_READY=1
      log "HTTPS is ready."
      return 0
    fi
    sleep 3
  done
  compose logs --tail=40 caddy 2>/dev/null || true
  return 1
}

start_stack() {
  log "Validating Docker Compose configuration..."
  compose config --quiet || die "Docker Compose rejected the configuration."

  local image_version
  image_version="$(current_app_version)"
  if use_prebuilt_app_image "$image_version"; then
    env_set AEGIS_APP_IMAGE "$AEGIS_APP_IMAGE"
    log "Starting containers from the prebuilt image..."
    if ! compose up -d --no-build; then
      compose logs --tail=50 app caddy 2>/dev/null || true
      die "Could not start Aegis Vault with Docker Compose."
    fi
  else
    export AEGIS_APP_IMAGE="aegis-vault-app:local"
    env_set AEGIS_APP_IMAGE "$AEGIS_APP_IMAGE"
    ensure_swap
    log "Building and starting containers (the first run can take several minutes)..."
    if ! compose up -d --build; then
      compose logs --tail=50 app caddy 2>/dev/null || true
      die "Could not start Aegis Vault with Docker Compose."
    fi
  fi

  wait_app_healthy
  if wait_https_ready; then
    HTTPS_READY=1
  else
    print_tls_help
  fi
}

secure_env_file() {
  [ -f .env ] || return 0
  chown "$OWNER" .env 2>/dev/null || true
  chmod 600 .env 2>/dev/null || true
}

retry_certificate() {
  if [ ! -f .env ]; then
    die "No .env found. Run the installer first: sudo bash install.sh"
  fi
  CONFIG_ACTION="reuse"
  validate_existing_env
  KEY_FILE="$(env_get BACKUP_ENCRYPTION_KEY_FILE)"
  KEY_FILE_ABS="$(absolute_path "$KEY_FILE")"
  secure_env_file
  ensure_backup_key "$KEY_FILE"
  log "Retrying the HTTPS certificate for $DOMAIN using the existing .env."
  ensure_docker
  ensure_curl
  check_dns
  check_ports
  if ! compose up -d; then
    die "Could not start Aegis Vault with Docker Compose."
  fi
  wait_app_healthy
  log "Restarting Caddy to request the certificate again..."
  if ! compose restart caddy >/dev/null 2>&1; then
    compose up -d caddy || die "Could not start Caddy."
  fi
  if ! wait_https_ready; then
    print_tls_help
    die "HTTPS is still not ready. Fix DNS or ports, then run the retry command again."
  fi
  HTTPS_READY=1
  bootstrap_admin
  print_summary
}

bootstrap_admin() {
  log "Creating the first administrator..."
  local output=""
  if ! output="$(compose exec -T app node /app/scripts/bootstrap-admin-prod.mjs "$ADMIN_USERNAME" 2>&1)"; then
    printf '%s\n' "$output" >&2
    die "Could not create the administrator account."
  fi
  printf '%s\n' "$output"
  ADMIN_LINK="$(printf '%s\n' "$output" | grep -oE 'https?://[^[:space:]]+/invite/[A-Za-z0-9_-]+' | head -n 1 || true)"
  if printf '%s\n' "$output" | grep -q "Administrator already exists"; then
    ADMIN_EXISTS=1
  fi
}

print_summary() {
  printf '\n'
  printf '============================================================\n'
  if [ "$HTTPS_READY" -eq 1 ]; then
    printf ' Aegis Vault is running\n'
  else
    printf ' Aegis Vault is started, but HTTPS is not ready yet\n'
  fi
  printf ' URL: https://%s\n' "$DOMAIN"
  if [ -n "$ADMIN_LINK" ]; then
    printf '\n One-time administrator link (set login and master passwords):\n'
    printf ' %s\n' "$ADMIN_LINK"
    printf ' The link works once and expires in 48 hours.\n'
    if [ "$HTTPS_READY" -ne 1 ]; then
      printf ' The link works after the HTTPS certificate is issued.\n'
    fi
  elif [ "$ADMIN_EXISTS" -eq 1 ]; then
    printf '\n Administrator already exists: %s. Issue a new activation link in the admin panel.\n' "$ADMIN_USERNAME"
  fi
  printf '\n Config: %s/.env (mode 600)\n' "$SCRIPT_DIR"
  printf ' Backup key: %s\n' "$KEY_FILE_ABS"
  printf ' Keep a copy of the backup key in a safe place: without it server backups cannot be decrypted.\n'
  if [ "$HTTPS_READY" -ne 1 ]; then
    printf '\n !!! HTTPS certificate is not issued yet.\n'
    printf ' !!! The application runs, but https://%s is not available yet.\n' "$DOMAIN"
    printf ' !!! After fixing DNS (A/AAAA to this server) and ports 80/443, run this command to finish:\n'
    print_retry_cert_command
    printf ' !!! The command requests the certificate again, waits for HTTPS and finishes the setup.\n'
  fi
  printf '\n Useful commands (run from %s):\n' "$SCRIPT_DIR"
  printf '   docker compose logs -f app\n'
  printf '   docker compose down\n'
  printf '   sudo bash install.sh    # rebuild and restart after updating files\n'
  printf '============================================================\n'
}

ensure_updates_dir() {
  mkdir -p "$UPDATES_DIR"
  chown "$OWNER" "$UPDATES_DIR" 2>/dev/null || true
  chgrp 1001 "$UPDATES_DIR" 2>/dev/null || true
  chmod 770 "$UPDATES_DIR" 2>/dev/null || true
}

write_helper_marker() {
  local installed="$1"
  ensure_updates_dir
  local tmp="$UPDATES_DIR/.helper.$$"
  printf '{"installed":%s}\n' "$installed" > "$tmp"
  chmod 644 "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$UPDATES_DIR/helper.json"
}

setup_update_helper() {
  ensure_updates_dir
  local unit_dir="/etc/systemd/system"
  if ! command -v systemctl >/dev/null 2>&1 || [ ! -d "$unit_dir" ]; then
    warn "systemd not found: update button in the admin panel is disabled. Use: sudo bash install.sh --update"
    write_helper_marker false
    return 0
  fi
  case "$SCRIPT_DIR" in
    *[[:space:]]*|*%*)
      warn "Project path contains spaces or %: update button in the admin panel is disabled. Use: sudo bash install.sh --update"
      write_helper_marker false
      return 0
      ;;
  esac
  if ! touch "$unit_dir/.aegis-write-test.$$" 2>/dev/null; then
    warn "Cannot write systemd units: update button in the admin panel is disabled. Use: sudo bash install.sh --update"
    write_helper_marker false
    return 0
  fi
  rm -f "$unit_dir/.aegis-write-test.$$" 2>/dev/null || true
  local service_file="$unit_dir/aegis-vault-update.service"
  local path_file="$unit_dir/aegis-vault-update.path"
  cat > "$service_file" <<EOF
[Unit]
Description=Aegis Vault update runner
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
WorkingDirectory=$SCRIPT_DIR
ExecStart=/bin/bash $SCRIPT_DIR/install.sh --apply-update
EOF
  cat > "$path_file" <<EOF
[Unit]
Description=Aegis Vault update request watcher

[Path]
PathExists=$UPDATES_DIR/request.json
Unit=aegis-vault-update.service

[Install]
WantedBy=multi-user.target
EOF
  chmod 644 "$service_file" "$path_file" 2>/dev/null || true
  if systemctl daemon-reload >/dev/null 2>&1 \
    && systemctl enable aegis-vault-update.path >/dev/null 2>&1 \
    && systemctl restart aegis-vault-update.path >/dev/null 2>&1; then
    write_helper_marker true
    log "Admin-panel updates are enabled."
  else
    warn "Could not enable the systemd update helper. Use: sudo bash install.sh --update"
    write_helper_marker false
  fi
}

ensure_unzip() {
  command -v unzip >/dev/null 2>&1 && return 0
  log "Installing unzip..."
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get update -y >/dev/null 2>&1 || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y unzip >/dev/null 2>&1 || true
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y unzip >/dev/null 2>&1 || true
  elif command -v yum >/dev/null 2>&1; then
    yum install -y unzip >/dev/null 2>&1 || true
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache unzip >/dev/null 2>&1 || true
  fi
  command -v unzip >/dev/null 2>&1 || die "unzip is required for updates. Install unzip and run the command again."
}

json_escape() {
  printf '%s' "$1" | tr '\n\r\t' '   ' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | cut -c1-800
}

current_app_version() {
  local value=""
  if [ -f "$SCRIPT_DIR/package.json" ]; then
    value="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$SCRIPT_DIR/package.json" 2>/dev/null | head -n 1 || true)"
  fi
  printf '%s' "${value:-unknown}"
}

update_log() {
  [ -n "$UPDATES_DIR" ] || return 0
  mkdir -p "$UPDATES_DIR" 2>/dev/null || return 0
  printf '%s %s\n' "$(date -u +%H:%M:%S)" "$1" >> "$UPDATES_DIR/update.log" 2>/dev/null || true
}

update_logs_json() {
  local file="$UPDATES_DIR/update.log"
  local out="[" first=1 line
  if [ -f "$file" ]; then
    while IFS= read -r line; do
      [ -n "$line" ] || continue
      if [ "$first" -eq 1 ]; then
        first=0
      else
        out="$out,"
      fi
      out="$out\"$(json_escape "$line")\""
    done < <(tail -n 120 "$file" 2>/dev/null || true)
  fi
  printf '%s]' "$out"
}

write_update_status() {
  local state="$1"
  local step="${2:-}"
  local error="${3:-}"
  [ -n "$UPDATES_DIR" ] || return 0
  mkdir -p "$UPDATES_DIR" 2>/dev/null || return 0
  local tmp="$UPDATES_DIR/.status.$$"
  local now esc_step esc_error logs_json
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  esc_step="$(json_escape "$step")"
  esc_error="$(json_escape "$error")"
  logs_json="$(update_logs_json)"
  {
    printf '{"id":"%s","state":"%s","target":"%s","fromVersion":"%s","toVersion":"%s","step":"%s","error":"%s","logs":%s,"updatedAt":"%s"}\n' \
      "$(json_escape "$UPDATE_REQUEST_ID")" "$state" "$UPDATE_TARGET" "$UPDATE_FROM_VERSION" "$UPDATE_TO_VERSION" "$esc_step" "$esc_error" "$logs_json" "$now"
  } > "$tmp" 2>/dev/null || return 0
  chmod 644 "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$UPDATES_DIR/status.json" 2>/dev/null || rm -f "$tmp" 2>/dev/null || true
}

wait_update_app_healthy() {
  log "Waiting for the updated application to become healthy..."
  local deadline=$((SECONDS + 300))
  local container status
  while [ "$SECONDS" -lt "$deadline" ]; do
    container="$(compose ps -q app 2>/dev/null || true)"
    if [ -n "$container" ]; then
      status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container" 2>/dev/null || true)"
      case "$status" in
        healthy)
          log "Application is healthy."
          return 0
          ;;
        unhealthy|exited|dead)
          compose logs --tail=60 app || true
          return 1
          ;;
      esac
    fi
    sleep 3
  done
  compose logs --tail=60 app || true
  return 1
}

# Tries to use the prebuilt application image attached to the GitHub release.
# Returns 0 and exports AEGIS_APP_IMAGE when the image is ready to run.
# Returns 1 when the image cannot be used and the server has to build locally.
use_prebuilt_app_image() {
  local version="$1"
  local target="v${version}"
  local asset="AegisVault-${version}-image.tar.gz"
  local base="https://github.com/${GITHUB_REPO}/releases/download/${target}"
  local tmp_dir expected actual image_ref
  tmp_dir="$(mktemp -d)"
  log "Downloading prebuilt application image ${asset}..."
  update_log "Скачивание готового образа приложения..."
  if ! curl -fsSL --max-time 600 -o "$tmp_dir/$asset" "${base}/${asset}"; then
    rm -rf "$tmp_dir"
    warn "Prebuilt image is not available for ${target}. The application will be built on this server."
    update_log "Готовый образ недоступен, сборка на сервере."
    return 1
  fi
  if ! curl -fsSL --max-time 30 -o "$tmp_dir/SHA256SUMS.txt" "${base}/SHA256SUMS.txt"; then
    rm -rf "$tmp_dir"
    warn "Could not download SHA256SUMS.txt for the prebuilt image. Building locally."
    update_log "Не удалось проверить готовый образ, сборка на сервере."
    return 1
  fi
  expected="$(awk -v name="$asset" '$2 == name { print $1; exit }' "$tmp_dir/SHA256SUMS.txt" 2>/dev/null || true)"
  if ! printf '%s' "$expected" | grep -Eq '^[0-9a-fA-F]{64}$'; then
    rm -rf "$tmp_dir"
    warn "No checksum for ${asset}. Building locally."
    update_log "Нет контрольной суммы готового образа, сборка на сервере."
    return 1
  fi
  actual="$(sha256sum "$tmp_dir/$asset" | awk '{print $1}')"
  expected="$(printf '%s' "$expected" | tr 'A-F' 'a-f')"
  actual="$(printf '%s' "$actual" | tr 'A-F' 'a-f')"
  if [ "$actual" != "$expected" ]; then
    rm -rf "$tmp_dir"
    warn "Checksum mismatch for ${asset}. Building locally."
    update_log "Контрольная сумма готового образа не совпала, сборка на сервере."
    return 1
  fi
  image_ref="aegis-vault-app:v${version}"
  log "Loading prebuilt application image..."
  update_log "Загрузка готового образа в Docker..."
  if ! gzip -dc "$tmp_dir/$asset" | docker load >/dev/null; then
    rm -rf "$tmp_dir"
    warn "Could not load the prebuilt image. Building locally."
    update_log "Не удалось загрузить готовый образ, сборка на сервере."
    return 1
  fi
  rm -rf "$tmp_dir"
  if ! docker image inspect "$image_ref" >/dev/null 2>&1; then
    warn "The prebuilt image has no expected tag ${image_ref}. Building locally."
    update_log "У готового образа нет нужной метки, сборка на сервере."
    return 1
  fi
  export AEGIS_APP_IMAGE="$image_ref"
  log "Prebuilt application image ${image_ref} is ready."
  update_log "Готовый образ ${image_ref} загружен."
  return 0
}

resolve_latest_tag() {
  LATEST_TAG=""
  local api="https://api.github.com/repos/${GITHUB_REPO}/releases/latest"
  local response tag
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    response="$(curl -fsSL --max-time 25 -H 'Accept: application/vnd.github+json' -H "Authorization: Bearer ${GITHUB_TOKEN}" "$api" 2>/dev/null || true)"
  else
    response="$(curl -fsSL --max-time 25 -H 'Accept: application/vnd.github+json' "$api" 2>/dev/null || true)"
  fi
  [ -n "$response" ] || return 1
  tag="$(printf '%s\n' "$response" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  if ! printf '%s' "$tag" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
    return 1
  fi
  LATEST_TAG="$tag"
  return 0
}

update_abort() {
  local message="${1:-Update failed}"
  UPDATE_ACTIVE=0
  set +e
  printf '[aegis] ERROR: %s\n' "$message" >&2
  update_log "Ошибка: $message"
  if [ "$UPDATE_FILES_REPLACED" -eq 1 ] && [ -n "$UPDATE_BACKUP_DIR" ] && [ -d "$UPDATE_BACKUP_DIR" ]; then
    log "Restoring previous files from backup..."
    if [ "${#UPDATE_ENTRIES[@]}" -gt 0 ]; then
      local entry
      for entry in "${UPDATE_ENTRIES[@]}"; do
        if [ -e "$UPDATE_BACKUP_DIR/$entry" ] || [ -L "$UPDATE_BACKUP_DIR/$entry" ]; then
          rm -rf "$SCRIPT_DIR/$entry"
          cp -a "$UPDATE_BACKUP_DIR/$entry" "$SCRIPT_DIR/$entry"
        else
          rm -rf "$SCRIPT_DIR/$entry"
        fi
      done
    fi
    if [ -n "${UPDATE_FROM_VERSION:-}" ] && [ "$UPDATE_FROM_VERSION" != "unknown" ] && use_prebuilt_app_image "$UPDATE_FROM_VERSION"; then
      env_set AEGIS_APP_IMAGE "$AEGIS_APP_IMAGE"
      compose up -d --no-build >/dev/null 2>&1 || true
    else
      export AEGIS_APP_IMAGE="aegis-vault-app:local"
      env_set AEGIS_APP_IMAGE "$AEGIS_APP_IMAGE"
      compose up -d --build >/dev/null 2>&1 || true
    fi
    log "Previous version restored. Check logs: docker compose logs app"
  fi
  if [ -n "$UPDATE_BACKUP_DIR" ] && [ -d "$UPDATE_BACKUP_DIR" ]; then
    rm -rf "$UPDATE_BACKUP_DIR"
  fi
  write_update_status failed "$2" "$message"
  if [ -n "$UPDATE_TMP_DIR" ] && [ -d "$UPDATE_TMP_DIR" ]; then
    rm -rf "$UPDATE_TMP_DIR"
    UPDATE_TMP_DIR=""
  fi
  exit 1
}

perform_release_update() {
  local target="$1"
  if ! printf '%s' "$target" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
    die "Invalid update target: $target"
  fi
  UPDATE_TARGET="$target"
  UPDATE_TO_VERSION="${target#v}"
  UPDATE_FROM_VERSION="$(current_app_version)"
  [ -n "$UPDATE_FROM_VERSION" ] || UPDATE_FROM_VERSION="unknown"
  UPDATE_ACTIVE=1
  ensure_updates_dir
  rm -f "$UPDATES_DIR/update.log" 2>/dev/null || true
  update_log "Запуск обновления: ${UPDATE_FROM_VERSION} -> ${UPDATE_TO_VERSION} (${target})"
  write_update_status running "checking"
  log "Updating Aegis Vault: ${UPDATE_FROM_VERSION} -> ${UPDATE_TO_VERSION} (${target})"
  update_log "Проверка окружения и инструментов..."
  if [ "$UPDATE_FROM_VERSION" = "$UPDATE_TO_VERSION" ]; then
    log "Version ${UPDATE_TO_VERSION} is already installed. Reinstalling the same release."
  fi
  ensure_curl
  ensure_unzip
  ensure_docker
  if [ ! -f "$SCRIPT_DIR/.env" ]; then
    die "No .env found. Run the installer first: sudo bash install.sh"
  fi
  CONFIG_ACTION="reuse"
  validate_existing_env
  KEY_FILE="$(env_get BACKUP_ENCRYPTION_KEY_FILE)"
  KEY_FILE_ABS="$(absolute_path "$KEY_FILE")"
  secure_env_file
  ensure_backup_key "$KEY_FILE"

  local asset="AegisVault-${UPDATE_TO_VERSION}.zip"
  local base="https://github.com/${GITHUB_REPO}/releases/download/${target}"
  UPDATE_TMP_DIR="$(mktemp -d)"
  update_log "Скачивание релиза ${asset} с GitHub..."
  write_update_status running "downloading"
  if ! curl -fsSL --max-time 180 -o "$UPDATE_TMP_DIR/$asset" "${base}/${asset}"; then
    update_abort "Could not download release asset ${asset}." "downloading"
  fi
  if ! curl -fsSL --max-time 30 -o "$UPDATE_TMP_DIR/SHA256SUMS.txt" "${base}/SHA256SUMS.txt"; then
    update_abort "Could not download SHA256SUMS.txt for ${target}." "downloading"
  fi
  local expected actual
  expected="$(awk -v name="$asset" '$2 == name { print $1; exit }' "$UPDATE_TMP_DIR/SHA256SUMS.txt" 2>/dev/null || true)"
  if ! printf '%s' "$expected" | grep -Eq '^[0-9a-fA-F]{64}$'; then
    update_abort "SHA256SUMS.txt does not contain a checksum for ${asset}." "downloading"
  fi
  actual="$(sha256sum "$UPDATE_TMP_DIR/$asset" | awk '{print $1}')"
  expected="$(printf '%s' "$expected" | tr 'A-F' 'a-f')"
  actual="$(printf '%s' "$actual" | tr 'A-F' 'a-f')"
  if [ "$actual" != "$expected" ]; then
    update_abort "Checksum mismatch for ${asset}. Update cancelled." "downloading"
  fi
  update_log "Архив скачан, контрольная сумма SHA256 совпала."
  if unzip -Z1 "$UPDATE_TMP_DIR/$asset" 2>/dev/null | grep -Eq '(^/|(^|/)\.\.(/|$))'; then
    update_abort "Release archive contains unsafe paths." "extracting"
  fi
  update_log "Распаковка архива ${asset}..."
  write_update_status running "extracting"
  mkdir -p "$UPDATE_TMP_DIR/extract"
  if ! unzip -q "$UPDATE_TMP_DIR/$asset" -d "$UPDATE_TMP_DIR/extract"; then
    update_abort "Could not extract ${asset}." "extracting"
  fi
  local new_root="$UPDATE_TMP_DIR/extract/AegisVault-${UPDATE_TO_VERSION}"
  if [ ! -f "$new_root/install.sh" ] || [ ! -f "$new_root/docker-compose.yml" ] || [ ! -f "$new_root/package.json" ]; then
    update_abort "Release archive structure is invalid." "extracting"
  fi
  local new_version
  new_version="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$new_root/package.json" | head -n 1)"
  if [ "$new_version" != "$UPDATE_TO_VERSION" ]; then
    update_abort "Release version mismatch: archive has ${new_version}, expected ${UPDATE_TO_VERSION}." "extracting"
  fi
  update_log "Архив проверен: версия ${UPDATE_TO_VERSION}."

  update_log "Сохранение резервной копии текущих файлов..."
  write_update_status running "backup"
  UPDATE_BACKUP_DIR="$SCRIPT_DIR/.update-backup-$(date +%Y%m%d-%H%M%S)-$$"
  mkdir -p "$UPDATE_BACKUP_DIR"
  UPDATE_ENTRIES=()
  local item name
  while IFS= read -r -d '' item; do
    name="$(basename "$item")"
    case "$name" in
      .env|.env.local-backup-*|secrets|backups|updates|release|node_modules|.next|.git|.update-backup-*) continue ;;
    esac
    UPDATE_ENTRIES+=("$name")
    if [ -e "$SCRIPT_DIR/$name" ] || [ -L "$SCRIPT_DIR/$name" ]; then
      cp -a "$SCRIPT_DIR/$name" "$UPDATE_BACKUP_DIR/$name"
    fi
  done < <(find "$new_root" -mindepth 1 -maxdepth 1 -print0)

  update_log "Установка новых файлов..."
  write_update_status running "installing"
  for item in "${UPDATE_ENTRIES[@]}"; do
    rm -rf "$SCRIPT_DIR/$item"
    cp -a "$new_root/$item" "$SCRIPT_DIR/$item"
  done
  UPDATE_FILES_REPLACED=1
  chmod +x "$SCRIPT_DIR/install.sh" 2>/dev/null || true
  local script_file
  for script_file in "$SCRIPT_DIR"/scripts/*.sh; do
    [ -f "$script_file" ] || continue
    chmod +x "$script_file" 2>/dev/null || true
  done
  ensure_updates_dir

  if ! compose config --quiet; then
    update_abort "Docker Compose rejected the new configuration." "installing"
  fi
  update_log "Конфигурация Docker Compose проверена."
  write_update_status running "starting"
  if use_prebuilt_app_image "$UPDATE_TO_VERSION"; then
    env_set AEGIS_APP_IMAGE "$AEGIS_APP_IMAGE"
    update_log "Запуск контейнеров из готового образа (без сборки)..."
    if ! compose up -d --no-build; then
      update_abort "Could not start containers from the prebuilt image." "starting"
    fi
  else
    export AEGIS_APP_IMAGE="aegis-vault-app:local"
    env_set AEGIS_APP_IMAGE "$AEGIS_APP_IMAGE"
    update_log "Подготовка памяти (swap) и сборка контейнеров..."
    ensure_swap
    update_log "Сборка и запуск контейнеров. Это может занять несколько минут..."
    if ! compose up -d --build; then
      update_abort "Could not build and start containers." "starting"
    fi
  fi
  write_update_status running "verifying"
  update_log "Контейнеры запущены. Ожидание готовности приложения..."
  if ! wait_update_app_healthy; then
    update_abort "The updated application did not become healthy." "verifying"
  fi
  update_log "Приложение готово к работе."
  write_update_status running "verifying_https"
  update_log "Проверка HTTPS..."
  if wait_https_ready; then
    HTTPS_READY=1
    update_log "HTTPS работает."
  else
    HTTPS_READY=0
    update_log "HTTPS пока не готов. Нужна команда: sudo bash install.sh --retry-cert"
    print_tls_help
    log "Update installed, but HTTPS is not ready yet. Run: sudo bash install.sh --retry-cert"
  fi
  if [ -n "$UPDATE_BACKUP_DIR" ] && [ -d "$UPDATE_BACKUP_DIR" ]; then
    rm -rf "$UPDATE_BACKUP_DIR"
  fi
  if [ -n "$UPDATE_TMP_DIR" ] && [ -d "$UPDATE_TMP_DIR" ]; then
    rm -rf "$UPDATE_TMP_DIR"
    UPDATE_TMP_DIR=""
  fi
  update_log "Обновление установлено: версия ${UPDATE_TO_VERSION}."
  write_update_status done "done"
  UPDATE_ACTIVE=0
  log "Aegis Vault updated to ${UPDATE_TO_VERSION}."
}

run_apply_update() {
  ensure_updates_dir
  local request_file="$UPDATES_DIR/request.json"
  if [ ! -f "$request_file" ]; then
    log "No update request found. Nothing to do."
    return 0
  fi
  local raw action target request_id
  raw="$(tr -d '\r\n' < "$request_file" 2>/dev/null || true)"
  action="$(printf '%s' "$raw" | sed -n 's/.*"action"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  target="$(printf '%s' "$raw" | sed -n 's/.*"target"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  request_id="$(printf '%s' "$raw" | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  UPDATE_REQUEST_ID="$request_id"
  UPDATE_TARGET="$target"
  UPDATE_TO_VERSION="${target#v}"
  UPDATE_FROM_VERSION="$(current_app_version)"
  [ -n "$UPDATE_FROM_VERSION" ] || UPDATE_FROM_VERSION="unknown"
  if [ "$action" != "update" ] || ! printf '%s' "$target" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
    rm -f "$request_file"
    write_update_status failed "" "Invalid update request."
    die "Invalid update request."
  fi
  write_update_status running "starting"
  rm -f "$request_file"
  log "Processing update request to ${target}..."
  perform_release_update "$target"
}

run_manual_update() {
  ensure_updates_dir
  UPDATE_REQUEST_ID=""
  ensure_curl
  if ! resolve_latest_tag; then
    die "Could not fetch the latest release from GitHub (${GITHUB_REPO}). Check network access or try again later."
  fi
  local current
  current="$(current_app_version)"
  if [ "$LATEST_TAG" = "v${current}" ]; then
    log "Aegis Vault ${current} is already the latest release (${LATEST_TAG})."
    return 0
  fi
  log "Latest release on GitHub: ${LATEST_TAG}"
  perform_release_update "$LATEST_TAG"
  print_summary
}

main() {
  parse_args "$@"
  ensure_root
  require_project_files

  if [ "$RETRY_CERT" -eq 1 ]; then
    if [ "$CONFIGURE_ONLY" -eq 1 ] || [ "$DRY_RUN" -eq 1 ]; then
      die "--retry-cert cannot be combined with --configure-only or --dry-run."
    fi
    retry_certificate
    exit 0
  fi

  if [ "$APPLY_UPDATE" -eq 1 ]; then
    if [ "$CONFIGURE_ONLY" -eq 1 ] || [ "$DRY_RUN" -eq 1 ]; then
      die "--apply-update cannot be combined with --configure-only or --dry-run."
    fi
    run_apply_update
    exit 0
  fi

  if [ "$UPDATE" -eq 1 ]; then
    if [ "$CONFIGURE_ONLY" -eq 1 ] || [ "$DRY_RUN" -eq 1 ]; then
      die "--update cannot be combined with --configure-only or --dry-run."
    fi
    run_manual_update
    exit 0
  fi

  local requested_domain="$DOMAIN"
  local had_local_env=0

  if [ -f .env ]; then
    if is_local_env || env_has_placeholders; then
      had_local_env=1
      local existing_domain existing_email
      existing_domain="$(normalize_domain "$(env_get DOMAIN)")"
      existing_email="$(env_get ACME_EMAIL)"
      if [ -z "$DOMAIN" ] && is_valid_domain "$existing_domain"; then
        DOMAIN="$existing_domain"
      fi
      if [ -z "$ACME_EMAIL" ] && is_valid_email "$existing_email" && [ "$existing_email" != "admin@example.com" ]; then
        ACME_EMAIL="$existing_email"
      fi
    else
      CONFIG_ACTION="reuse"
      validate_existing_env
      if [ -n "$requested_domain" ] && [ "$requested_domain" != "$DOMAIN" ]; then
        warn "Existing .env uses domain $DOMAIN; keeping it. Edit .env to change the domain."
      fi
      KEY_FILE="$(env_get BACKUP_ENCRYPTION_KEY_FILE)"
      KEY_FILE_ABS="$(absolute_path "$KEY_FILE")"
      if [ "$DRY_RUN" -eq 1 ]; then
        print_dry_run
        exit 0
      fi
      log "Using existing .env (domain: $DOMAIN). Secrets are kept."
      secure_env_file
      ensure_backup_key "$KEY_FILE"
      if [ "$CONFIGURE_ONLY" -eq 1 ]; then
        print_config_summary
        exit 0
      fi
    fi
  fi

  if [ "$CONFIG_ACTION" = "create" ]; then
    resolve_inputs
    KEY_FILE="./secrets/backup_key"
    KEY_FILE_ABS="$(absolute_path "$KEY_FILE")"
    if [ "$DRY_RUN" -eq 1 ]; then
      print_dry_run
      exit 0
    fi
    if [ "$had_local_env" -eq 1 ]; then
      backup_local_env
    fi
    write_env
    ensure_backup_key "$KEY_FILE"
    if [ "$CONFIGURE_ONLY" -eq 1 ]; then
      print_config_summary
      exit 0
    fi
  fi

  ensure_docker
  ensure_curl
  check_dns
  check_ports
  setup_update_helper
  start_stack
  bootstrap_admin
  print_summary
}

main "$@"
