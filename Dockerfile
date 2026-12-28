# syntax=docker/dockerfile:1

# Node 26 slim (Debian trixie), pinned by digest. Update the tag and the digest together.
ARG NODE_IMAGE=node:26.14.0-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389

# ── deps: every package, for the build ─────────────────────────────────────
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Workspace packages the build imports need their manifests here, so that npm links them.
COPY packages/plugin-sdk/package.json packages/plugin-sdk/
COPY src/plugins/builtin/mail/package.json src/plugins/builtin/mail/
COPY src/plugins/builtin/calendar/package.json src/plugins/builtin/calendar/
COPY src/plugins/builtin/people/package.json src/plugins/builtin/people/
RUN npm ci --ignore-scripts

# ── build: the app, the server entry and the command-line entries ─────────
FROM deps AS build
COPY . .
RUN npm run build

# ── builder: the build stage plus git and tingbok-build (plugins from git or npm) ──
# Published with every release as <version>-builder. Its /app/build replaces the release's build in
# the operator's runtime image. Git is needed here only; the runtime stages do not contain it.
# NODE_USE_ENV_PROXY: the programs of plugins are fetched through the proxy of the build, as git and npm do.
FROM build AS builder
RUN apt-get update \
	&& apt-get install -y --no-install-recommends git ca-certificates \
	&& rm -rf /var/lib/apt/lists/*
RUN printf '#!/bin/sh\nexec env NODE_USE_ENV_PROXY=1 node /app/scripts/tingbok-build.ts "$@"\n' > /usr/local/bin/tingbok-build \
	&& chmod 0755 /usr/local/bin/tingbok-build

# ── slim: the runtime without PDF support (no Chromium) ───────────────────
FROM ${NODE_IMAGE} AS slim
ARG APP_VERSION=""
ARG REVISION=""
ARG CREATED=""
ARG SOURCE="https://github.com/aarondoet/tingbok"
LABEL org.opencontainers.image.title="Tingbok" \
	org.opencontainers.image.description="Meeting protocols, written together" \
	org.opencontainers.image.version="${APP_VERSION}" \
	org.opencontainers.image.revision="${REVISION}" \
	org.opencontainers.image.created="${CREATED}" \
	org.opencontainers.image.source="${SOURCE}"
# Security updates of the base image's packages, then the time zone data and CA certificates.
RUN apt-get update \
	&& apt-get upgrade -y \
	&& apt-get install -y --no-install-recommends tzdata ca-certificates \
	&& rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
	PORT=3000 \
	HOST=0.0.0.0 \
	APP_VERSION="${APP_VERSION}"
WORKDIR /app
# Only packages that cannot be bundled are runtime dependencies (docs/dependencies.md).
COPY package.json package-lock.json ./
# npm is needed only for this install; removing it keeps its own bundled packages (and their
# vulnerabilities) out of the runtime image. Run the command-line entries with node directly.
RUN npm ci --omit=dev --ignore-scripts \
	&& npm cache clean --force \
	&& rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /root/.npm
COPY --from=build /app/build ./build
# The core migrations, applied by every instance at startup (and by `node build/migrate.js`).
COPY --from=build /app/drizzle ./drizzle
# The default location of stored files (STORAGE_LOCAL_DIR in the compose files): a named volume
# copies this directory's owner when it is first mounted, so the app user can write to it.
RUN mkdir -p /var/lib/tingbok/storage && chown node:node /var/lib/tingbok/storage
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
	CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "build/server.js"]

# ── default: the runtime with Chromium and fonts for PDF export ───────────
FROM slim AS default
USER root
RUN apt-get update \
	&& apt-get upgrade -y \
	&& apt-get install -y --no-install-recommends chromium fonts-dejavu-core fonts-liberation \
	&& rm -rf /var/lib/apt/lists/*
ENV CHROMIUM_PATH=/usr/bin/chromium \
	PDF_NO_SANDBOX=1
USER node
