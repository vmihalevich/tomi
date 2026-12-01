# Tomi admin panel — build the Vite bundle, then serve it with Caddy and proxy /api to the
# backend on the internal network.
#
# Same-origin on purpose: the panel then needs no VITE_API baked in at build time and no
# CORS origin on the backend, and the admin token never travels cross-site.
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
EXPOSE 80
