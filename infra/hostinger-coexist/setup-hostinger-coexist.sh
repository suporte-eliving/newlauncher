#!/usr/bin/env bash
# ==============================================================================
# NewLauncher v2.1.1 — Instalador Coexistente 100% Anti-Quebra (Hostinger KVM4)
#
# NUNCA mexe em: easypanel, easypanel-traefik, ids-app, helena-automation,
# eliving-homolog, tvguard-server, wg0, tvguard.nft ou traefik/config/main.yaml.
# ==============================================================================
set -euo pipefail

NL_ROOT="/opt/newlauncher"
COEXIST_DIR="${NL_ROOT}/infra/hostinger-coexist"
ENV_FILE="/etc/newlauncher/newlauncher.env"
PUBLIC_HOST="${NL_PUBLIC_HOST:-nossacidade.site}"
VPN_ENDPOINT_HOST="${NL_VPN_ENDPOINT_HOST:-vpn.nossacidade.site}"
WG1_PORT="51821"

echo "=== [1/8] Criando diretorios isolados com permissoes corretas ==="
mkdir -p /etc/newlauncher /var/lib/newlauncher/postgres /var/lib/newlauncher/storage/apks \
         /var/lib/newlauncher/storage/assets /var/lib/newlauncher/downloads \
         /var/lib/newlauncher/wg-agent /var/backups/newlauncher-migration
chmod 700 /etc/newlauncher /var/backups/newlauncher-migration
chown -R 1000:1000 /var/lib/newlauncher/storage
chmod 755 /var/lib/newlauncher /var/lib/newlauncher/downloads

echo "=== [2/8] Gerando /etc/newlauncher/newlauncher.env (somente se ausente) ==="
if [ ! -f "${ENV_FILE}" ]; then
  rand_hex() { openssl rand -hex 32; }
  rand_b32() { python3 -c "import os,base64; print(base64.b32encode(os.urandom(20)).decode('ascii').rstrip('='))"; }
  PG_PASS="$(rand_hex)"
  MASTER_PASS="NL@$(openssl rand -hex 8)!2026"
  MASTER_TOTP="$(rand_b32)"
  VPS1_KEY="$(rand_hex)"
  VPS2_KEY="$(rand_hex)"
  cat > "${ENV_FILE}" <<EOF
NODE_ENV=production
PORT=3333
HOST=0.0.0.0
POSTGRES_DB=newlauncher
POSTGRES_USER=newlauncher
POSTGRES_PASSWORD=${PG_PASS}
DATABASE_URL=postgres://newlauncher:${PG_PASS}@postgres:5432/newlauncher
JWT_SECRET=$(rand_hex)
JWT_REFRESH_SECRET=$(rand_hex)
PASSWORD_PEPPER=$(rand_hex)
POLICY_HMAC_SECRET=$(rand_hex)
COMMAND_HMAC_SECRET=$(rand_hex)
FILE_URL_SECRET=$(rand_hex)
FILE_TOKEN_TTL_SECONDS=900
MFA_ISSUER=NewLauncher
PUBLIC_API_BASE_URL=https://${PUBLIC_HOST}
CORS_ORIGINS=https://${PUBLIC_HOST}
STORAGE_DIR=/var/lib/newlauncher/storage
STORAGE_LOCAL_PATH=/var/lib/newlauncher/storage
# URLs publicas dos APKs de producao (Cloudflare R2)
LAUNCHER_APK_DOWNLOAD_URL=https://media.nossacidade.site/releases/newlauncher-tv-v5.1.0-release.apk
PIX_APP_APK_DOWNLOAD_URL=https://media.nossacidade.site/releases/newlauncher-pix-v1.0.1-release.apk
FIRE_VPN_APK_DOWNLOAD_URL=https://media.nossacidade.site/releases/newlauncher-firevpn-v1.0.0-release.apk
TRUST_PROXY_HOPS=1
PROMETHEUS_SCRAPE_TOKEN=$(rand_hex)
# Producao segura: sem seed automatico nem contas demo com senha padrao
SEED_ENABLED=false
SEED_DEMO_RESELLERS=false
SEED_MASTER_EMAIL=master@newlauncher.com.br
SEED_MASTER_PASSWORD=${MASTER_PASS}
SEED_MASTER_TOTP_SECRET=${MASTER_TOTP}
SEED_VPS_SP1_KEY=${VPS1_KEY}
SEED_VPS_SP2_KEY=${VPS2_KEY}
EOF
  chmod 600 "${ENV_FILE}"
  echo "Arquivo ${ENV_FILE} gerado com segredos criptograficos exclusivos (chmod 600)."
else
  echo "Preservando ${ENV_FILE} existente."
fi

echo "=== [3/8] Configurando interface WireGuard isolada wg1 (porta ${WG1_PORT}/UDP, wg0 intocada) ==="
if [ ! -f /etc/wireguard/wg1.conf ]; then
  umask 077
  WG1_PRIV="$(wg genkey)"
  WG1_PUB="$(printf '%s' "${WG1_PRIV}" | wg pubkey)"
  cat > /etc/wireguard/wg1.conf <<EOF
# Managed by NewLauncher v2.1.1 (coexistente com wg0 do TVGuard; peers gerenciados por newlauncher-wg-agent)
[Interface]
Address = 10.90.1.1/24, fd90:4e4c::1/64, fd90:4e4c:1::1/64
ListenPort = ${WG1_PORT}
MTU = 1280
PrivateKey = ${WG1_PRIV}
SaveConfig = false
EOF
  chmod 600 /etc/wireguard/wg1.conf
  echo "wg1.conf criado. Public key wg1: ${WG1_PUB}"
fi
systemctl enable wg-quick@wg1 >/dev/null 2>&1 || true
if ! ip link show wg1 >/dev/null 2>&1; then
  systemctl start wg-quick@wg1
fi
WG1_PUB="$(wg show wg1 public-key)"
echo "wg1 ativa | public_key=${WG1_PUB}"

# Shaping econômico opcional e não-destrutivo exclusivamente em wg1 (NUNCA mexe em wg0 ou eth0)
if command -v tc >/dev/null 2>&1; then
  if tc qdisc replace dev wg1 root cake bandwidth 180Mbit dual-dsthost nat 2>/dev/null; then
    echo "Shaping CAKE aplicado com sucesso em wg1 (180Mbit dual-dsthost nat)."
  elif tc qdisc replace dev wg1 root fq_codel 2>/dev/null; then
    echo "Aviso: sch_cake indisponível no kernel; fallback fq_codel aplicado em wg1."
  else
    echo "Aviso: não foi possível aplicar qdisc tc em wg1; prosseguindo sem shaping inicial."
  fi
else
  echo "Aviso: utilitário tc (iproute2) indisponível; shaping inicial em wg1 ignorado."
fi

echo "=== [4/8] Aplicando firewall isolado table inet newlauncher_wg + regras DOCKER-USER wg1 ==="
cp "${COEXIST_DIR}/newlauncher-wg.nft" /etc/newlauncher/newlauncher-wg.nft
chmod 600 /etc/newlauncher/newlauncher-wg.nft
nft -f /etc/newlauncher/newlauncher-wg.nft

cat > /etc/systemd/system/newlauncher-nft.service <<'EOF'
[Unit]
Description=NewLauncher Isolated nftables Table (table inet newlauncher_wg)
After=network-online.target wg-quick@wg1.service
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/sbin/nft -f /etc/newlauncher/newlauncher-wg.nft
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable newlauncher-nft.service >/dev/null 2>&1 || true

# Regras DOCKER-USER exclusivamente para wg1 (idempotentes, sem tocar em tvguard-docker-coexist)
add_docker_user_rule() {
  if ! iptables -C DOCKER-USER "$@" 2>/dev/null; then
    iptables -I DOCKER-USER 1 "$@"
  fi
}
add_docker_user_rule -i eth0 -o wg1 -m conntrack --ctstate RELATED,ESTABLISHED -m comment --comment newlauncher-docker-coexist -j ACCEPT
add_docker_user_rule -i wg1 -o eth0 -m comment --comment newlauncher-docker-coexist -j ACCEPT
add_docker_user_rule -i wg1 -o wg0 -m comment --comment newlauncher-docker-coexist -j DROP
add_docker_user_rule -i wg0 -o wg1 -m comment --comment newlauncher-docker-coexist -j DROP
add_docker_user_rule -i wg1 -o wg1 -m comment --comment newlauncher-docker-coexist -j DROP

echo "=== [5/8] Copiando APKs de release para /var/lib/newlauncher/downloads/ ==="
for apk_file in "${NL_ROOT}/releases"/newlauncher-tv-*-release.apk "${NL_ROOT}/releases"/newlauncher-pix-*-release.apk "${NL_ROOT}/releases"/newlauncher-firevpn-*-release.apk; do
  if [ -f "${apk_file}" ]; then
    cp "${apk_file}" "/var/lib/newlauncher/downloads/$(basename "${apk_file}")"
    chmod 644 "/var/lib/newlauncher/downloads/$(basename "${apk_file}")"
  fi
done
if [ -f "${NL_ROOT}/releases/SHA256SUMS.txt" ]; then
  cp "${NL_ROOT}/releases/SHA256SUMS.txt" /var/lib/newlauncher/downloads/SHA256SUMS.txt
  chmod 644 /var/lib/newlauncher/downloads/SHA256SUMS.txt
fi

echo "=== [6/8] Construindo e subindo containers Docker isolados do NewLauncher ==="
docker compose --env-file "${ENV_FILE}" -f "${COEXIST_DIR}/docker-compose.hostinger.yml" up -d --build

echo "Aguardando newlauncher-backend ficar healthy..."
for i in $(seq 1 40); do
  if curl -fsS http://127.0.0.1:3333/api/v1/health >/dev/null 2>&1; then
    echo "Backend healthy na tentativa ${i}!"
    break
  fi
  sleep 2
done
curl -fsS http://127.0.0.1:3333/api/v1/health
echo ""

echo "=== [7/8] Sincronizando vps-br-sp-01 no PostgreSQL 16 com a wg1 real ==="
docker exec -i newlauncher-postgres psql -U newlauncher -d newlauncher <<EOF
UPDATE vpn_servers
SET name = 'Hostinger KVM4 — Primária (wg1)',
    provider = 'Hostinger KVM4',
    endpoint_host = '${VPN_ENDPOINT_HOST}',
    wg_port = ${WG1_PORT},
    public_key = '${WG1_PUB}',
    subnet_cidr = '10.90.1.0/24',
    health_status = 'HEALTHY',
    enabled = true
WHERE id = 'vps-br-sp-01';

UPDATE vpn_servers
SET enabled = false,
    health_status = 'OFFLINE',
    name = 'BR-SP-02 Failover (Aguardando 2ª VPS)'
WHERE id = 'vps-br-sp-02';
EOF

# Reinicia wg-agent para sincronizar imediatamente apos o update do public_key
docker restart newlauncher-wg-agent >/dev/null

echo "=== [8/8] Publicando rota HTTPS dedicada no Traefik (hot-reload, sem tocar main.yaml/tvguard) ==="
cp "${COEXIST_DIR}/traefik-newlauncher.yaml" /etc/easypanel/traefik/config/newlauncher.yaml
chmod 644 /etc/easypanel/traefik/config/newlauncher.yaml
cp "${COEXIST_DIR}/migrate-export.sh" "${NL_ROOT}/migrate-export.sh"
chmod +x "${NL_ROOT}/migrate-export.sh"

echo "=== DEPLOY HOSTINGER CONCLUIDO ==="
