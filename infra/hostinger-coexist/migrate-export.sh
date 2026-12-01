#!/usr/bin/env bash
# ==============================================================================
# NewLauncher v2.1.1 — Exportacao Portatil para Migracao de VPS & Dominio
# Gera um tarball seguro contendo dump completo do PostgreSQL 16, storage de
# APKs/banners, downloads e copia das configuracoes (pronto para levar da
# Hostinger para qualquer nova VPS + novo dominio em 3 minutos).
# ==============================================================================
set -euo pipefail

OUT_DIR="${1:-/var/backups/newlauncher-migration}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
STAGE="${OUT_DIR}/stage-${STAMP}"
ARCHIVE="${OUT_DIR}/newlauncher-migration-${STAMP}.tar.gz"

mkdir -p "${STAGE}"
chmod 700 "${OUT_DIR}" "${STAGE}"

echo "[1/4] Exportando dump logico completo do PostgreSQL 16..."
docker exec newlauncher-postgres pg_dump -U newlauncher -d newlauncher --clean --if-exists --no-owner > "${STAGE}/newlauncher.sql"

echo "[2/4] Copiando storage de APKs, banners e downloads..."
cp -a /var/lib/newlauncher/storage "${STAGE}/storage"
cp -a /var/lib/newlauncher/downloads "${STAGE}/downloads"

echo "[3/4] Copiando template de ambiente (sem chaves WireGuard da VPS antiga)..."
cp /etc/newlauncher/newlauncher.env "${STAGE}/newlauncher.env"
chmod 600 "${STAGE}/newlauncher.env"

cat > "${STAGE}/COMO_MIGRAR_PARA_NOVA_VPS.txt" <<'EOF'
MIGRACAO RAPIDA DO NEWLAUNCHER PARA NOVA VPS + NOVO DOMINIO:
1. Na nova VPS, copie /opt/newlauncher e descompacte este backup.
2. Em /etc/newlauncher/newlauncher.env, troque apenas:
   - PUBLIC_API_BASE_URL=https://novo-dominio.com.br
   - CORS_ORIGINS=https://novo-dominio.com.br
3. Suba o stack (`docker compose up -d`), restaure o banco:
   cat newlauncher.sql | docker exec -i newlauncher-postgres psql -U newlauncher -d newlauncher
4. Atualize `endpoint_host` e `public_key` da nova VPS WireGuard no Painel Master > Infraestrutura VPN.
EOF

echo "[4/4] Compactando e gerando SHA-256..."
tar -czf "${ARCHIVE}" -C "${STAGE}" .
chmod 600 "${ARCHIVE}"
sha256sum "${ARCHIVE}" > "${ARCHIVE}.sha256"
rm -rf "${STAGE}"

echo "PACOTE DE MIGRACAO PRONTO: ${ARCHIVE}"
cat "${ARCHIVE}.sha256"
