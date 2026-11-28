# ==============================================================================
# NewLauncher v2.0 — Painel Web (Master + Partner White Label)
# Multi-stage build 100% alinhado com infra/docker-compose.yml e nginx.conf:
#   - Porta interna 80 (rede privada newlauncher-edge, atrás do Nginx TLS)
#   - Compatível com read_only: true + tmpfs (/tmp, /var/cache/nginx, /var/run)
#   - Workers executam sem privilégios (user nginx)
# ==============================================================================

FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

ARG VITE_API_URL=""
ENV VITE_API_URL=${VITE_API_URL}
ENV NODE_OPTIONS="--max-old-space-size=1024"

RUN npm run build

# ------------------------------------------------------------------------------
# Runtime estático Nginx endurecido servindo dist/ na porta 80
# ------------------------------------------------------------------------------
FROM nginx:1.27.3-alpine AS runtime

RUN rm -f /etc/nginx/conf.d/default.conf

COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:80/ >/dev/null 2>&1 || exit 1

CMD ["nginx", "-g", "daemon off;"]
