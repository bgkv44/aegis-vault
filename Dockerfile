# syntax=docker/dockerfile:1.7

# ---------- dependencies ----------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---------- build ----------
FROM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# Placeholder values only so module-level env validation succeeds during build.
# Real values are injected at runtime by docker compose (never baked into the image).
ENV NODE_ENV=production \
    APP_URL=http://127.0.0.1:3000 \
    BETTER_AUTH_URL=http://127.0.0.1:3000 \
    BETTER_AUTH_SECRET=build-time-placeholder-secret-not-used-at-runtime-0000 \
    DATABASE_URL=postgres://build:build@127.0.0.1:5432/build \
    REDIS_URL=redis://127.0.0.1:6379/0
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Build with webpack (lower memory than Turbopack) and a fixed heap size.
# Types are checked in CI, so the build skips the extra tsc pass.
# A small server also needs swap; install.sh adds it automatically.
ENV NODE_OPTIONS="--max-old-space-size=2048" \
    SKIP_TYPECHECK=1
RUN npm run build -- --webpack

# ---------- runtime ----------
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nextjs \
    && useradd --system --uid 1001 --gid nextjs --no-create-home --shell /usr/sbin/nologin nextjs

COPY --from=builder --chown=nextjs:nextjs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nextjs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nextjs /app/public ./public
COPY --from=builder --chown=nextjs:nextjs /app/drizzle ./drizzle
COPY --from=builder --chmod=755 /app/scripts/docker-entrypoint.sh /app/scripts/migrate-prod.mjs /app/scripts/bootstrap-admin-prod.mjs /app/scripts/

# Writable directory for server-side backups (named volume inherits this ownership on first use).
RUN mkdir -p /app/backups && chown nextjs:nextjs /app/backups && chmod 700 /app/backups

USER nextjs
EXPOSE 3000
ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
CMD ["node", "server.js"]
