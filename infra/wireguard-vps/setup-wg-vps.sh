#!/usr/bin/env bash
# ==============================================================================
# NewLauncher v2.0 — Provisionamento Idempotente de VPS WireGuard Brasil (SP)
# Alvo: Ubuntu 22.04 LTS / 24.04 LTS (VPS compacta 1-2 vCPU / 1-2 GB RAM)
#
# O que este script configura de forma 100% idempotente:
#   1. Pacotes mínimos (wireguard-tools, nftables, iproute2, curl, jq, ca-certificates)
#   2. Par de chaves WireGuard em /etc/wireguard/ (sem sobrescrever se já existir)
#   3. Interface wg0: MTU 1280, IPv4 10.90.<X>.1/24 + IPv6 ULA fd90:4e4c::1/64 (4e4c="NL" hex)
#   4. Sysctl otimizado para baixo consumo de RAM/CPU com BBR e hardening de rede
#   5. Firewall nftables anti-proxy-público (validado com nft -c -f antes de aplicar)
#   6. Usuário restrito nl-wg-agent + /etc/newlauncher/wg-agent.env + unit systemd
#      com capabilities mínimas (CAP_NET_ADMIN)
# ==============================================================================

set -euo pipefail
umask 027

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Valores padrão (podem ser sobrescritos via flags CLI ou variáveis de ambiente)
NODE_INDEX="${NODE_INDEX:-1}"
WG_IFACE="${WG_IFACE:-wg0}"
WG_PORT="${WG_PORT:-51820}"
WG_MTU="${WG_MTU:-1280}"
WAN_IFACE="${WAN_IFACE:-}"
SSH_PORT="${SSH_PORT:-22}"
SERVER_ID="${SERVER_ID:-}"
API_BASE_URL="${API_BASE_URL:-https://api.newlauncher.example.com}"
VPN_SERVER_KEY="${VPN_SERVER_KEY:-CHANGE_ME_INDIVIDUAL_VPS_KEY}"
NOMINAL_CAPACITY_DEVICES="${NOMINAL_CAPACITY_DEVICES:-120}"
MEASURED_CAPACITY_MBPS="${MEASURED_CAPACITY_MBPS:-250}"
MONTHLY_TRAFFIC_LIMIT_GB="${MONTHLY_TRAFFIC_LIMIT_GB:-1000}"
OPERATIONAL_LIMIT_PERCENT="${OPERATIONAL_LIMIT_PERCENT:-80}"
AGENT_INSTALL_DIR="${AGENT_INSTALL_DIR:-/opt/newlauncher/wg-agent}"
DRY_RUN="false"

log()  { printf '[%s] [INFO] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
warn() { printf '[%s] [WARN] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2; }
err()  { printf '[%s] [ERRO] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Uso: sudo ./setup-wg-vps.sh [opções]

Opções:
  --node-index <1..254>       Índice da VPS (define sub-rede 10.90.<X>.1/24; padrão: 1)
  --wg-port <porta>           Porta UDP do WireGuard (padrão: 51820)
  --wan-iface <iface>         Interface pública WAN (autodetectada se omitida)
  --ssh-port <porta>          Porta SSH liberada no nftables (padrão: 22)
  --server-id <id>            Identificador da VPS no backend (padrão: vps-sp-0<X>)
  --api-url <url>             URL base HTTPS do backend NewLauncher
  --server-key <chave>        Chave individual X-VPN-Server-Key da VPS
  --capacity-devices <n>      Capacidade nominal de dispositivos (padrão: 120)
  --capacity-mbps <n>         Capacidade medida em Mbps (padrão: 250)
  --monthly-limit-gb <n>      Franquia mensal em GB (padrão: 1000)
  --dry-run                   Apenas exibe plano e valida pré-requisitos sem alterar o sistema
  -h, --help                  Exibe esta ajuda
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --node-index)       NODE_INDEX="$2"; shift 2 ;;
    --wg-port)          WG_PORT="$2"; shift 2 ;;
    --wan-iface)        WAN_IFACE="$2"; shift 2 ;;
    --ssh-port)         SSH_PORT="$2"; shift 2 ;;
    --server-id)        SERVER_ID="$2"; shift 2 ;;
    --api-url)          API_BASE_URL="$2"; shift 2 ;;
    --server-key)       VPN_SERVER_KEY="$2"; shift 2 ;;
    --capacity-devices) NOMINAL_CAPACITY_DEVICES="$2"; shift 2 ;;
    --capacity-mbps)    MEASURED_CAPACITY_MBPS="$2"; shift 2 ;;
    --monthly-limit-gb) MONTHLY_TRAFFIC_LIMIT_GB="$2"; shift 2 ;;
    --dry-run)          DRY_RUN="true"; shift ;;
    -h|--help)          usage; exit 0 ;;
    *)                  err "Opção desconhecida: $1" ;;
  esac
done

# Validações de parâmetros
[[ "$NODE_INDEX" =~ ^[0-9]+$ ]] && (( NODE_INDEX >= 1 && NODE_INDEX <= 254 )) \
  || err "--node-index deve ser um inteiro entre 1 e 254."
[[ "$WG_PORT" =~ ^[0-9]+$ ]] && (( WG_PORT >= 1024 && WG_PORT <= 65535 )) \
  || err "--wg-port deve estar entre 1024 e 65535."
[[ "$SSH_PORT" =~ ^[0-9]+$ ]] && (( SSH_PORT >= 1 && SSH_PORT <= 65535 )) \
  || err "--ssh-port deve estar entre 1 e 65535."

if [[ -z "$SERVER_ID" ]]; then
  SERVER_ID="$(printf 'vps-sp-%02d' "$NODE_INDEX")"
fi

# Sub-redes determinísticas por nó (ULA IPv6 RFC 4193 válido: 4e4c = "NL" em hex)
WG_V4_ADDR="10.90.${NODE_INDEX}.1/24"
WG_V4_NET="10.90.${NODE_INDEX}.0/24"
if (( NODE_INDEX == 1 )); then
  WG_V6_ADDR="fd90:4e4c::1/64"
  WG_V6_NET="fd90:4e4c::/64"
else
  NODE_HEX="$(printf '%x' "$NODE_INDEX")"
  WG_V6_ADDR="fd90:4e4c:${NODE_HEX}::1/64"
  WG_V6_NET="fd90:4e4c:${NODE_HEX}::/64"
fi

check_prerequisites() {
  if [[ "$DRY_RUN" != "true" ]] && [[ "$(id -u)" -ne 0 ]]; then
    err "Execute este script como root (sudo)."
  fi

  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    source /etc/os-release
    if [[ "${ID:-}" != "ubuntu" ]] || [[ "${VERSION_ID:-}" != "22.04" && "${VERSION_ID:-}" != "24.04" ]]; then
      warn "Sistema detectado: ${PRETTY_NAME:-desconhecido}. Alvo homologado: Ubuntu 22.04/24.04 LTS."
    else
      log "Sistema homologado detectado: ${PRETTY_NAME}"
    fi
  fi

  if [[ -z "$WAN_IFACE" ]]; then
    WAN_IFACE="$(ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}' || true)"
    WAN_IFACE="${WAN_IFACE:-eth0}"
  fi
  log "Configuração planejada: SERVER_ID=${SERVER_ID}, WAN=${WAN_IFACE}, WG=${WG_IFACE}, IPv4=${WG_V4_ADDR}, IPv6=${WG_V6_ADDR}, MTU=${WG_MTU}, Porta=${WG_PORT}/udp"
}

install_packages() {
  log "Instalando pacotes mínimos de infraestrutura WireGuard + nftables..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends \
    wireguard-tools \
    nftables \
    iproute2 \
    curl \
    ca-certificates \
    jq \
    unattended-upgrades

  # Garante Node.js >= 22/26 apenas se ausente (o agente roda em Node 26 nativo)
  if ! command -v node >/dev/null 2>&1; then
    warn "Node.js não encontrado no PATH. Instale Node.js 26 LTS antes de iniciar newlauncher-wg-agent.service."
  else
    log "Node.js detectado: $(node -v)"
  fi
}

configure_sysctl() {
  local sysctl_file="/etc/sysctl.d/99-newlauncher-wg.conf"
  log "Aplicando tuning sysctl otimizado para VPS compacta (1-2 vCPU / 1-2 GB RAM)..."
  cat > "$sysctl_file" <<'EOF'
# NewLauncher v2.0 — Tuning de Kernel para VPS WireGuard Compacta (1-2 vCPU / 1-2 GB RAM)
# Encaminhamento IPv4 e IPv6 para túnel WireGuard
net.ipv4.ip_forward = 1
net.ipv6.conf.all.forwarding = 1

# Controle de congestionamento BBR + Fair Queueing (estabilidade de streaming de TV)
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr

# Buffers calibrados para evitar OOM em VPS com 1 GB de RAM
net.core.rmem_default = 262144
net.core.wmem_default = 262144
net.core.rmem_max = 8388608
net.core.wmem_max = 8388608
net.ipv4.tcp_rmem = 4096 131072 4194304
net.ipv4.tcp_wmem = 4096 65536 4194304
net.core.netdev_max_backlog = 2048

# Conntrack dimensionado com limpeza rápida de conexões ociosas
net.netfilter.nf_conntrack_max = 65536
net.netfilter.nf_conntrack_tcp_timeout_established = 1800
net.netfilter.nf_conntrack_udp_timeout = 30
net.netfilter.nf_conntrack_udp_timeout_stream = 120

# Hardening de rede anti-spoofing / anti-redirect / anti-SYN-flood
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv6.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv6.conf.all.accept_source_route = 0
net.ipv4.tcp_syncookies = 1
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.icmp_ignore_bogus_error_responses = 1

# Baixo uso de swap
vm.swappiness = 10
EOF

  modprobe nf_conntrack 2>/dev/null || true
  modprobe tcp_bbr 2>/dev/null || true
  sysctl --system >/dev/null
}

configure_wireguard() {
  log "Configurando chaves e interface WireGuard (${WG_IFACE})..."
  install -d -m 0700 -o root -g root /etc/wireguard

  local priv_key_file="/etc/wireguard/${WG_IFACE}.private.key"
  local pub_key_file="/etc/wireguard/${WG_IFACE}.public.key"
  local wg_conf_file="/etc/wireguard/${WG_IFACE}.conf"

  if [[ ! -f "$priv_key_file" ]]; then
    log "Gerando novo par de chaves WireGuard (idempotente — nunca sobrescreve existentes)..."
    (
      umask 077
      wg genkey | tee "$priv_key_file" | wg pubkey > "$pub_key_file"
    )
    chmod 0600 "$priv_key_file"
    chmod 0644 "$pub_key_file"
  else
    log "Chave privada WireGuard já existente preservada em ${priv_key_file}."
    if [[ ! -f "$pub_key_file" ]]; then
      wg pubkey < "$priv_key_file" > "$pub_key_file"
      chmod 0644 "$pub_key_file"
    fi
  fi

  local private_key
  private_key="$(tr -d '\r\n' < "$priv_key_file")"

  # SaveConfig = false: peers são reconciliados exclusivamente pelo newlauncher-wg-agent
  cat > "$wg_conf_file" <<EOF
# Gerenciado por NewLauncher v2.0 (setup-wg-vps.sh)
# Peers são aplicados dinamicamente pelo newlauncher-wg-agent via backend.
[Interface]
Address = ${WG_V4_ADDR}, ${WG_V6_ADDR}
ListenPort = ${WG_PORT}
MTU = ${WG_MTU}
PrivateKey = ${private_key}
SaveConfig = false
EOF
  chmod 0600 "$wg_conf_file"

  systemctl enable "wg-quick@${WG_IFACE}" >/dev/null
  if systemctl is-active --quiet "wg-quick@${WG_IFACE}"; then
    log "Interface ${WG_IFACE} já está ativa; aplicando sincronização sem derrubar peers..."
    wg syncconf "$WG_IFACE" <(wg-quick strip "$WG_IFACE") || systemctl restart "wg-quick@${WG_IFACE}"
  else
    systemctl start "wg-quick@${WG_IFACE}"
  fi
}

configure_nftables() {
  local src_nft="${SCRIPT_DIR}/nftables-wg-hardening.conf"
  local dst_nft="/etc/nftables.conf"
  local tmp_nft
  tmp_nft="$(mktemp)"

  [[ -f "$src_nft" ]] || err "Arquivo nftables não encontrado em ${src_nft}"

  log "Preparando firewall nftables anti-proxy-público..."
  sed \
    -e "s|^define WAN_IFACE = .*|define WAN_IFACE = \"${WAN_IFACE}\"|" \
    -e "s|^define WG_IFACE  = .*|define WG_IFACE  = \"${WG_IFACE}\"|" \
    -e "s|^define WG_PORT   = .*|define WG_PORT   = ${WG_PORT}|" \
    -e "s|^define SSH_PORT  = .*|define SSH_PORT  = ${SSH_PORT}|" \
    -e "s|^define WG_NET_V4 = .*|define WG_NET_V4 = ${WG_V4_NET}|" \
    -e "s|^define WG_NET_V6 = .*|define WG_NET_V6 = ${WG_V6_NET}|" \
    "$src_nft" > "$tmp_nft"

  # Validação sintática obrigatória antes de aplicar na VPS!
  nft -c -f "$tmp_nft" || { rm -f "$tmp_nft"; err "Falha na validação sintática do nftables!"; }

  install -m 0640 -o root -g root "$tmp_nft" "$dst_nft"
  rm -f "$tmp_nft"

  systemctl enable nftables >/dev/null
  nft -f "$dst_nft"
  log "Firewall nftables anti-proxy-público validado e aplicado com sucesso."
}

configure_wg_agent_service() {
  log "Configurando usuário restrito nl-wg-agent e serviço systemd..."

  if ! id -u nl-wg-agent >/dev/null 2>&1; then
    useradd --system --no-create-home --shell /usr/sbin/nologin nl-wg-agent
  fi

  install -d -m 0750 -o root -g nl-wg-agent /etc/newlauncher
  install -d -m 0750 -o nl-wg-agent -g nl-wg-agent /var/lib/newlauncher-wg-agent
  install -d -m 0755 -o root -g root "$AGENT_INSTALL_DIR"

  # Copia código do agente se presente ao lado do script
  if [[ -d "${SCRIPT_DIR}/wg-agent" ]]; then
    cp -a "${SCRIPT_DIR}/wg-agent/." "${AGENT_INSTALL_DIR}/"
    chown -R root:nl-wg-agent "${AGENT_INSTALL_DIR}"
    chmod -R a-w,g+rX "${AGENT_INSTALL_DIR}"
  fi

  # Cria arquivo de ambiente apenas se ainda não existir (preserva segredos configurados!)
  local env_file="/etc/newlauncher/wg-agent.env"
  if [[ ! -f "$env_file" ]]; then
    cat > "$env_file" <<EOF
NODE_ENV=production
NODE_OPTIONS=--max-old-space-size=192
NL_API_BASE_URL=${API_BASE_URL}
NL_VPN_SERVER_ID=${SERVER_ID}
NL_VPN_SERVER_KEY=${VPN_SERVER_KEY}
NL_WG_INTERFACE=${WG_IFACE}
NL_WG_SUBNET_V4=${WG_V4_NET}
NL_WG_SUBNET_V6=${WG_V6_NET}
NL_SYNC_INTERVAL_SECONDS=30
NL_HANDSHAKE_ACTIVE_SECONDS=180
NL_NOMINAL_CAPACITY_DEVICES=${NOMINAL_CAPACITY_DEVICES}
NL_MEASURED_CAPACITY_MBPS=${MEASURED_CAPACITY_MBPS}
NL_MONTHLY_TRAFFIC_LIMIT_GB=${MONTHLY_TRAFFIC_LIMIT_GB}
NL_OPERATIONAL_LIMIT_PERCENT=${OPERATIONAL_LIMIT_PERCENT}
NL_STATE_FILE=/var/lib/newlauncher-wg-agent/traffic-state.json
NL_SYNC_NFTABLES=true
NL_METRICS_HOST=127.0.0.1
NL_METRICS_PORT=9108
EOF
    chown root:nl-wg-agent "$env_file"
    chmod 0640 "$env_file"
    log "Arquivo de ambiente criado em ${env_file} (0640 root:nl-wg-agent)."
  else
    log "Arquivo ${env_file} já existe e foi preservado."
  fi

  local src_unit="${SCRIPT_DIR}/newlauncher-wg-agent.service"
  [[ -f "$src_unit" ]] || err "Unit systemd não encontrada em ${src_unit}"
  install -m 0644 -o root -g root "$src_unit" /etc/systemd/system/newlauncher-wg-agent.service

  systemctl daemon-reload
  systemctl enable newlauncher-wg-agent.service >/dev/null
  if command -v node >/dev/null 2>&1 && [[ -f "${AGENT_INSTALL_DIR}/src/index.ts" ]]; then
    systemctl restart newlauncher-wg-agent.service
    log "Serviço newlauncher-wg-agent.service iniciado."
  else
    warn "Agente ainda não foi iniciado: garanta Node 26 e ${AGENT_INSTALL_DIR}/src/index.ts instalados e rode 'systemctl start newlauncher-wg-agent'."
  fi
}

main() {
  check_prerequisites

  if [[ "$DRY_RUN" == "true" ]]; then
    log "Modo --dry-run finalizado sem alterações no sistema."
    exit 0
  fi

  install_packages
  configure_sysctl
  configure_wireguard
  configure_nftables
  configure_wg_agent_service

  local pub_key
  pub_key="$(tr -d '\r\n' < "/etc/wireguard/${WG_IFACE}.public.key")"

  cat <<EOF

================================================================================
NewLauncher v2.0 — VPS WireGuard Provisionada com Sucesso!
================================================================================
  Server ID        : ${SERVER_ID}
  Interface / MTU  : ${WG_IFACE} (MTU ${WG_MTU})
  IPv4 / IPv6      : ${WG_V4_ADDR} | ${WG_V6_ADDR}
  Porta UDP        : ${WG_PORT}
  Chave Pública WG : ${pub_key}
  Ambiente Agente  : /etc/newlauncher/wg-agent.env

Próximo passo no Painel Master (/api/v1/master/vpn-servers):
  1. Cadastre esta VPS (Cidade: São Paulo, Região: br-sp) com a Chave Pública acima.
  2. Configure NL_VPN_SERVER_KEY em /etc/newlauncher/wg-agent.env com a chave gerada.
  3. Reinicie o agente: systemctl restart newlauncher-wg-agent
================================================================================
EOF
}

main "$@"
