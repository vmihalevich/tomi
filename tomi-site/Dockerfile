# tomi-web — one container, two builds: the marketing site at "/" and the canvas
# app at "/app/".
#
# The build context is the PARENT folder (apps/tomi), not tomi-site/, because the
# image builds the app as well — see `context: .` in ../compose.stack.yaml. That is also
# why the ignore file next to this one is an allowlist: apps/tomi holds
# tomi-backend/.env with the provider keys, and a blocklist someone forgets to
# extend is the wrong default for a folder like that.
#
# Three stages, so node exists to BUILD and for nothing else. The layer facing the
# internet holds static files and a web server; node_modules and the TypeScript
# sources never reach it.
#
# node:24-alpine is the stack default (see ../../../_infra/README.md).

# ── The canvas app: Vite + vite-plugin-pwa, built with base '/app/' ───────────
FROM node:24-alpine AS app
WORKDIR /build

# Manifests first: an edit under src/ must not invalidate the install layer.
COPY tomi-app/package.json tomi-app/package-lock.json ./

# ci, not install: the lock is committed and CI already builds from it, and it is
# the only reason two builds of the same commit produce the same bundle.
RUN npm ci --no-audit --no-fund

COPY tomi-app/ ./

# `tsc --noEmit && vite build`. vite.config.ts sets base '/app/', so every emitted
# URL — assets, registerSW, the manifest's start_url and scope — is already
# written for the sub-path this image serves it from. A production build also
# flips import.meta.env.DEV to false, which is what points the client at the
# relative "/api" base (src/settings/store.ts).
RUN npm run build

# ── The site: plain Node, zero dependencies, no install step ──────────────────
# It reads nothing outside tomi-site/: the faces on it are committed recordings of
# the app (assets/demo/, made by scripts/capture-demo.mjs), not drawn at build time.
FROM node:24-alpine AS site
WORKDIR /build/tomi-site

# Named paths rather than `COPY tomi-site/ ./`, so a locally generated
# tomi-site/dist (gitignored, and regenerated here anyway) can never travel into
# the build and be mistaken for output, and the capture tool stays out.
COPY tomi-site/build.mjs tomi-site/demo.json ./
COPY tomi-site/templates/ templates/
COPY tomi-site/content/ content/
COPY tomi-site/assets/ assets/
COPY tomi-site/static/ static/

RUN node build.mjs

# ── What faces the internet ───────────────────────────────────────────────────
FROM caddy:2-alpine
COPY tomi-site/Caddyfile /etc/caddy/Caddyfile

# Order matters: the site owns the root, the app is a subtree inside it.
COPY --from=site /build/tomi-site/dist /srv
COPY --from=app /build/dist /srv/app

# The kill switch for the service worker the old deployment registered at scope
# "/". Read the comment in the file before removing it — the short version is
# that without it, everyone who ever opened Tomi keeps seeing the old canvas app
# at "/" out of their own disk cache, and this server never hears about it.
COPY tomi-site/legacy/sw.js /srv/sw.js

EXPOSE 80
