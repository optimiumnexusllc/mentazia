# Mentazia
# Targets: web (Nitro server), worker, migrate (drizzle-kit), tools (one-off
# scripts such as the Stripe bootstrap and the smoke tests).
#
# Base image. NODE_IMAGE tracks Node 24 (LTS) on Alpine. The release workflow
# (.github/workflows/release.yml) resolves this tag to its digest once per
# release and passes NODE_IMAGE=node:24-alpine@sha256:… so all four images of a
# release share one known base, recorded in their provenance and release notes.
# To pin a local or source build as well, replace the default with the digest
# printed by:
#   docker buildx imagetools inspect node:24-alpine --format '{{json .Manifest.Digest}}'
# and bump it on purpose (base image security fixes), never by accident.
ARG NODE_IMAGE=node:24-alpine

# ── Build toolchain ──────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS base
# corepack keeps pnpm where any user can read it, so the tools target can drop root.
ENV COREPACK_HOME=/usr/local/share/corepack \
	PNPM_HOME=/pnpm \
	npm_config_store_dir=/pnpm/store \
	CI=1
RUN corepack enable pnpm

# Dependencies stage
FROM base AS deps
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json ./apps/web/
COPY apps/worker/package.json ./apps/worker/
COPY packages/ui/package.json ./packages/ui/
COPY packages/config/package.json ./packages/config/
COPY packages/lib/package.json ./packages/lib/
COPY packages/deployment/package.json ./packages/deployment/
COPY packages/og/package.json ./packages/og/
COPY packages/api-spec/package.json ./packages/api-spec/
COPY packages/i18n/package.json ./packages/i18n/

# The lockfile is authoritative and pnpm-workspace.yaml (minimumReleaseAge,
# trustPolicy, blockExoticSubdeps, allowBuilds, overrides) applies as in CI.
# The store is a BuildKit cache mount: it speeds up rebuilds and never lands in a layer.
RUN --mount=type=cache,id=mentazia-pnpm-store,target=/pnpm/store \
	pnpm install --frozen-lockfile && chmod -R a+rX "$COREPACK_HOME"

# Builder stage
FROM base AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=deps /app/apps/worker/node_modules ./apps/worker/node_modules
COPY --from=deps /app/packages/ui/node_modules ./packages/ui/node_modules
COPY --from=deps /app/packages/config/node_modules ./packages/config/node_modules
COPY --from=deps /app/packages/lib/node_modules ./packages/lib/node_modules
COPY --from=deps /app/packages/deployment/node_modules ./packages/deployment/node_modules
COPY --from=deps /app/packages/og/node_modules ./packages/og/node_modules
COPY --from=deps /app/packages/i18n/node_modules ./packages/i18n/node_modules
COPY --from=deps /usr/local/share/corepack /usr/local/share/corepack

# Source code (.dockerignore keeps secrets, .env files, git and node_modules out).
COPY . .

# The web bundle and the two pruned deployments below read the same tree and
# write nothing the others read, so they are separate stages: BuildKit runs
# them concurrently instead of spending the bundle's minute before starting on
# the deploys.

FROM builder AS web-build
RUN pnpm --filter @workspace/web build

# Pruned standalone deployments (only each package's own deps)
# --legacy: allows deploy without inject-workspace-packages (which breaks Alpine Docker builds)
FROM builder AS worker-deploy
RUN --mount=type=cache,id=mentazia-pnpm-store,target=/pnpm/store \
	pnpm --filter @workspace/worker deploy --legacy /deploy/worker

FROM builder AS lib-deploy
RUN --mount=type=cache,id=mentazia-pnpm-store,target=/pnpm/store \
	pnpm --filter @workspace/lib deploy --legacy /deploy/lib

# ── Runtime base: Node and tini, nothing else ────────────────────────────────
# No package managers (npm, npx, corepack, yarn) and no curl: nothing in
# production installs or downloads code. tini is PID 1: it forwards SIGTERM so
# the worker drains its jobs, and reaps zombies.
FROM ${NODE_IMAGE} AS runtime
# hadolint ignore=DL3018
RUN apk add --no-cache tini \
	&& rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
		/usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
		/opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg \
		/root/.npm /tmp/*
ARG VERSION=source
ARG REVISION=unknown
ARG CREATED=unknown
ARG SOURCE=unknown
LABEL org.opencontainers.image.title="Mentazia" \
	org.opencontainers.image.description="Mentazia: AI visibility platform (GEO)" \
	org.opencontainers.image.vendor="OPTIMUM NEXUS, LLC" \
	org.opencontainers.image.licenses="MIT" \
	org.opencontainers.image.version="${VERSION}" \
	org.opencontainers.image.revision="${REVISION}" \
	org.opencontainers.image.created="${CREATED}" \
	org.opencontainers.image.source="${SOURCE}"
ENV NODE_ENV=production \
	MENTAZIA_VERSION=${VERSION}
WORKDIR /app
COPY docker/entrypoint.sh /entrypoint.sh
COPY docker/healthcheck.mjs /app/healthcheck.mjs
# Code is owned by root and read-only for the app user ("node", uid 1000).
RUN chmod 0755 /entrypoint.sh && chmod 0644 /app/healthcheck.mjs
ENTRYPOINT ["/sbin/tini", "--", "/entrypoint.sh"]

# Web application (Nitro)
FROM runtime AS web
COPY --from=web-build /app/apps/web/.output ./.output
USER node
EXPOSE 3000
ENV PORT=3000 \
	HOST=0.0.0.0
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
	CMD ["node", "/app/healthcheck.mjs", "web"]
CMD ["node", ".output/server/index.mjs"]

# Migrations: runs drizzle-kit migrate, then sets up the app's database role
# (docker/db-roles.mjs: no-op without MENTAZIA_DB_APP_PASSWORD), then exits
FROM runtime AS migrate
COPY --from=lib-deploy /deploy/lib ./
COPY docker/db-roles.mjs /app/db-roles.mjs
USER node
HEALTHCHECK NONE
CMD ["sh", "-c", "./node_modules/.bin/drizzle-kit migrate && node /app/db-roles.mjs"]

# Background worker
FROM runtime AS worker
COPY --from=worker-deploy /deploy/worker ./
USER node
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
	CMD ["node", "/app/healthcheck.mjs", "worker"]
CMD ["./node_modules/.bin/tsx", "--import", "./src/instrument.ts", "src/index.ts"]

# One-off maintenance scripts (Stripe catalog bootstrap, smoke tests…) run from
# the full workspace with pnpm. Never started by `up` (compose profile "tools").
FROM builder AS tools
# hadolint ignore=DL3018
RUN apk add --no-cache tini
ARG VERSION=source
ARG REVISION=unknown
ARG SOURCE=unknown
LABEL org.opencontainers.image.title="Mentazia tools" \
	org.opencontainers.image.vendor="OPTIMUM NEXUS, LLC" \
	org.opencontainers.image.licenses="MIT" \
	org.opencontainers.image.version="${VERSION}" \
	org.opencontainers.image.revision="${REVISION}" \
	org.opencontainers.image.source="${SOURCE}"
# Without it, Better Auth builds links (admin invitation) on http://localhost:3000 instead of APP_URL.
ENV NODE_ENV=production
USER node
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh"]
