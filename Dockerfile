# ---------- Build ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
# Build-Tools nur als Fallback, falls für better-sqlite3 kein vorkompiliertes Binary geladen werden kann
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Für „Konto → Über Unser Jahr“ (setzt release.yml; lokal leer)
ARG GIT_SHA=
ARG REPO_URL=
RUN GIT_SHA=$GIT_SHA REPO_URL=$REPO_URL npm run build && npm prune --omit=dev

# ---------- Runtime ----------
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    MIGRATIONS_DIR=/app/drizzle \
    BODY_SIZE_LIMIT=250M \
    TZ=Europe/Berlin
WORKDIR /app

COPY --from=build --chown=node:node /app/build ./build
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/drizzle ./drizzle
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/package.json ./package.json

RUN mkdir -p /data/db /data/photos && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "build"]
