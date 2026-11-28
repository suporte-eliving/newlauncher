# ==============================================================================
# NewLauncher v2.0 — Backend API Dockerfile (Multi-Stage Node 26, Read-Only Ready)
# Compatível com infra/docker-compose.yml (read_only: true, cap_drop: ALL,
# STORAGE_LOCAL_PATH=/var/lib/newlauncher/storage)
# ==============================================================================

FROM node:26-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* tsconfig.json ./
RUN npm ci --no-audit --no-fund

COPY src ./src
COPY tests ./tests
COPY migrations ./migrations

RUN npm run build

FROM node:26-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3333 \
    HOST=0.0.0.0 \
    STORAGE_LOCAL_PATH=/var/lib/newlauncher/storage

# Cria diretório de storage gravável pelo usuário não-root `node`
RUN mkdir -p /var/lib/newlauncher/storage/apks /var/lib/newlauncher/storage/assets \
    && chown -R node:node /var/lib/newlauncher /app

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force

COPY --from=builder --chown=node:node /app/dist/src ./dist/src
COPY --from=builder --chown=node:node /app/migrations ./migrations

USER node
EXPOSE 3333

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=4 \
  CMD node -e "fetch('http://127.0.0.1:3333/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/src/server.js"]
