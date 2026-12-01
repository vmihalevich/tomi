# Tomi backend — build (tsc → dist) then run the compiled server.
# The `build` stage is reused by the one-shot migrate service: it keeps tsx + src,
# so `npm run migrate` (tsx src/db/migrate.ts) works there.
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
# ci, not install: install is free to resolve a newer version than the lockfile pins, so the
# image could differ from what CI tested for reasons nothing records
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
# migrate.ts resolves ../../migrations from src/db/, and the one-shot tomi-migrate
# service runs `npm run migrate` in this stage — without the .sql files it throws
# ENOENT and the backend never starts.
COPY migrations ./migrations
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
# The image ships a `node` user; running as root buys nothing here and means a remote code
# execution owns the container rather than one unprivileged account inside it.
RUN chown -R node:node /app
USER node
ENV PORT=3580
EXPOSE 3580
CMD ["node", "dist/server.js"]
