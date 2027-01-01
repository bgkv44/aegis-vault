$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot

function New-Hex([int]$Bytes) {
    $buffer = New-Object byte[] $Bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
    -join ($buffer | ForEach-Object { $_.ToString("x2") })
}

$postgresPassword = New-Hex 24
$appDbPassword = New-Hex 24
$redisPassword = New-Hex 24
$authSecret = New-Hex 48
$backupKey = New-Hex 48
$proxySecret = New-Hex 32

$envPath = Join-Path $root ".env"
$content = @"
NODE_ENV=production
APP_URL=http://localhost:3000
DOMAIN=localhost
ACME_EMAIL=admin@example.com
BETTER_AUTH_SECRET=$authSecret
BETTER_AUTH_URL=http://localhost:3000
SESSION_MAX_AGE_HOURS=12
SESSION_UPDATE_AGE_MINUTES=60
POSTGRES_USER=vault
POSTGRES_PASSWORD=$postgresPassword
POSTGRES_DB=vault
POSTGRES_APP_USER=vault_app
POSTGRES_APP_PASSWORD=$appDbPassword
ADMIN_DATABASE_URL=postgres://vault:$postgresPassword@postgres:5432/vault
DATABASE_URL=postgres://vault_app:$appDbPassword@postgres:5432/vault
REDIS_PASSWORD=$redisPassword
REDIS_URL=redis://:$redisPassword@redis:6379/0
TRUSTED_PROXY_IPS=172.28.0.2
PROXY_SHARED_SECRET=$proxySecret
ADMIN_USERNAME=admin
BACKUP_ENCRYPTION_KEY_FILE=./secrets/backup_key
BACKUP_KEEP_DAYS=14
"@

Set-Content -LiteralPath $envPath -Value $content -Encoding ASCII

$secretsDir = Join-Path $root "secrets"
New-Item -ItemType Directory -Path $secretsDir -Force | Out-Null
$backupKeyPath = Join-Path $secretsDir "backup_key"
if (-not (Test-Path -LiteralPath $backupKeyPath)) {
    Set-Content -LiteralPath $backupKeyPath -Value $backupKey -NoNewline -Encoding ASCII
}

$updatesDir = Join-Path $root "updates"
New-Item -ItemType Directory -Path $updatesDir -Force | Out-Null

Write-Host "Created .env with random local secrets."
