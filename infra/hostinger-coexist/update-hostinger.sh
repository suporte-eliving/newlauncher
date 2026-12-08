#!/usr/bin/env bash
# ==============================================================================
# NewLauncher — Atualização Idempotente em 1 Comando (Hostinger KVM4 Coexistente)
#
# O que faz com segurança:
#   1. Atualiza o repositório em /opt/newlauncher via git pull --ff-only
#      (pule definindo SKIP_GIT_PULL=1).
#   2. Copia todos os APKs de release (TV, PIX, Fire VPN) e SHA256SUMS.txt para
#      /var/lib/newlauncher/downloads/.
#   3. Opcional: se existirem newlauncher-tv-v5.1.1-release.apk ou
#      newlauncher-firevpn-v1.0.1-release.apk em /opt/newlauncher/releases/ E
#      /etc/newlauncher/newlauncher.env tiver credenciais R2 (R2_ACCESS_KEY_ID,
#      R2_SECRET_ACCESS_KEY e R2_BUCKET_NAME), envia ao Cloudflare R2, valida
#      HTTP 200 via curl -fsI na URL pública e SÓ ENTÃO atualiza o .env e os
#      redirects no nginx.hostinger.conf (zero 404).
#   4. Atualiza o stack Docker (backend, wg-agent e rebuild/force-recreate web).
#   5. Aguarda http://127.0.0.1:3333/api/v1/health responder HTTP 200, exibe a
#      resposta e reinicia newlauncher-wg-agent.
# ==============================================================================
set -euo pipefail

NL_ROOT="${NL_ROOT:-/opt/newlauncher}"
COEXIST_DIR="${NL_ROOT}/infra/hostinger-coexist"
ENV_FILE="${ENV_FILE:-/etc/newlauncher/newlauncher.env}"
COMPOSE_FILE="${COEXIST_DIR}/docker-compose.hostinger.yml"
NGINX_CONF="${COEXIST_DIR}/nginx.hostinger.conf"
RELEASES_DIR="${NL_ROOT}/releases"
DOWNLOADS_DIR="${DOWNLOADS_DIR:-/var/lib/newlauncher/downloads}"
R2_UPLOAD_HELPER="${NL_ROOT}/infra/backup/r2-upload.mjs"
R2_PUBLIC_BASE_URL="${R2_PUBLIC_BASE_URL:-https://media.nossacidade.site/releases}"
SKIP_GIT_PULL="${SKIP_GIT_PULL:-0}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3333/api/v1/health}"

# Lê uma variável de arquivo .env sem executar shell nem expor segredos no stdout.
read_env_var() {
  local key="$1"
  local file="$2"
  local line=""
  [ -f "${file}" ] || return 0
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "${file}" | tail -n 1 || true)"
  [ -n "${line}" ] || return 0
  local val="${line#*=}"
  val="${val%$'\r'}"
  val="${val#"${val%%[![:space:]]*}"}"
  val="${val%"${val##*[![:space:]]}"}"
  if [[ "${val}" == \"*\" && "${val}" == *\" ]]; then
    val="${val:1:${#val}-2}"
  elif [[ "${val}" == \'*\' && "${val}" == *\' ]]; then
    val="${val:1:${#val}-2}"
  fi
  printf '%s' "${val}"
}

# Atualiza ou insere uma chave no arquivo .env de forma atômica preservando chmod 600.
upsert_env_var() {
  local file="$1"
  local key="$2"
  local value="$3"
  local tmp_file
  tmp_file="$(mktemp "${file}.tmp.XXXXXX")"
  awk -v k="${key}" -v v="${value}" '
    BEGIN { updated = 0 }
    index($0, k "=") == 1 {
      if (!updated) {
        print k "=" v
        updated = 1
      }
      next
    }
    { print }
    END {
      if (!updated) {
        print k "=" v
      }
    }
  ' "${file}" > "${tmp_file}"
  chmod 600 "${tmp_file}"
  mv -f "${tmp_file}" "${file}"
}

# Atualiza os redirects 302 no nginx.hostinger.conf para o prefixo de APK informado.
update_nginx_apk_redirect() {
  local conf_file="$1"
  local apk_prefix="$2"
  local new_url="$3"
  [ -f "${conf_file}" ] || return 0
  local tmp_file
  tmp_file="$(mktemp "${conf_file}.tmp.XXXXXX")"
  sed -E "s|(return 302 )https?://[^[:space:];]+/${apk_prefix}-[^[:space:];]+-release\\.apk;|\\1${new_url};|g" "${conf_file}" > "${tmp_file}"
  chmod 644 "${tmp_file}"
  mv -f "${tmp_file}" "${conf_file}"
}

# Publica opcionalmente um APK novo no R2, confirma HTTP 200 e só então promove URLs/redirects.
maybe_publish_release_to_r2() {
  local apk_name="$1"
  local env_key="$2"
  local apk_prefix="$3"
  local apk_path="${RELEASES_DIR}/${apk_name}"

  if [ ! -f "${apk_path}" ]; then
    echo "APK ${apk_name} não encontrado em ${RELEASES_DIR} — pulando R2 (mantendo versão atual sem 404)."
    return 0
  fi

  if [ ! -f "${ENV_FILE}" ]; then
    echo "AVISO: ${ENV_FILE} não encontrado — pulando upload R2 de ${apk_name}."
    return 0
  fi

  local r2_access_key_id r2_secret_access_key r2_bucket_name r2_endpoint r2_account_id r2_region
  r2_access_key_id="$(read_env_var "R2_ACCESS_KEY_ID" "${ENV_FILE}")"
  r2_secret_access_key="$(read_env_var "R2_SECRET_ACCESS_KEY" "${ENV_FILE}")"
  r2_bucket_name="$(read_env_var "R2_BUCKET_NAME" "${ENV_FILE}")"
  r2_endpoint="$(read_env_var "R2_ENDPOINT" "${ENV_FILE}")"
  r2_account_id="$(read_env_var "R2_ACCOUNT_ID" "${ENV_FILE}")"
  r2_region="$(read_env_var "R2_REGION" "${ENV_FILE}")"

  if [ -z "${r2_access_key_id}" ] || [ -z "${r2_secret_access_key}" ] || [ -z "${r2_bucket_name}" ]; then
    echo "Credenciais R2 (R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY/R2_BUCKET_NAME) ausentes em ${ENV_FILE} — pulando upload de ${apk_name}."
    return 0
  fi

  if [ -z "${r2_endpoint}" ] && [ -z "${r2_account_id}" ]; then
    echo "AVISO: R2_ENDPOINT e R2_ACCOUNT_ID ausentes em ${ENV_FILE} — pulando upload de ${apk_name}."
    return 0
  fi

  if ! command -v node >/dev/null 2>&1 || [ ! -f "${R2_UPLOAD_HELPER}" ]; then
    echo "AVISO: Node.js ou ${R2_UPLOAD_HELPER} indisponível — pulando upload R2 de ${apk_name}."
    return 0
  fi

  local object_key="releases/${apk_name}"
  local public_url="${R2_PUBLIC_BASE_URL%/}/${apk_name}"

  echo "Enviando ${apk_name} para Cloudflare R2 (bucket=${r2_bucket_name}, key=${object_key})..."
  if ! R2_ACCOUNT_ID="${r2_account_id}" \
       R2_ENDPOINT="${r2_endpoint}" \
       R2_REGION="${r2_region:-auto}" \
       R2_ACCESS_KEY_ID="${r2_access_key_id}" \
       R2_SECRET_ACCESS_KEY="${r2_secret_access_key}" \
       R2_BUCKET_NAME="${r2_bucket_name}" \
       R2_BACKUP_BUCKET_NAME="${r2_bucket_name}" \
       node "${R2_UPLOAD_HELPER}" "${apk_path}" "${object_key}"; then
    echo "AVISO: Falha no upload de ${apk_name} para o R2 — mantendo .env e nginx.hostinger.conf inalterados."
    return 0
  fi

  echo "Validando disponibilidade pública (HTTP 200) em ${public_url}..."
  local http_code=""
  http_code="$(curl -fsI -o /dev/null -w '%{http_code}' "${public_url}" 2>/dev/null || true)"
  if [ "${http_code}" != "200" ]; then
    echo "AVISO: ${public_url} retornou HTTP ${http_code:-erro} (esperado 200) — mantendo .env e nginx.hostinger.conf inalterados."
    return 0
  fi

  upsert_env_var "${ENV_FILE}" "${env_key}" "${public_url}"
  update_nginx_apk_redirect "${NGINX_CONF}" "${apk_prefix}" "${public_url}"
  echo "OK: ${public_url} validado (HTTP 200); ${env_key} e ${NGINX_CONF} atualizados."
}

echo "=== [1/5] Atualizando código em ${NL_ROOT} ==="
if [ "${SKIP_GIT_PULL}" != "1" ]; then
  git -C "${NL_ROOT}" pull --ff-only
else
  echo "SKIP_GIT_PULL=1 definido — pulando git pull."
fi

echo "=== [2/5] Copiando APKs de release e SHA256SUMS.txt para ${DOWNLOADS_DIR}/ ==="
mkdir -p "${DOWNLOADS_DIR}"
chmod 755 "${DOWNLOADS_DIR}"
for apk_file in \
  "${RELEASES_DIR}"/newlauncher-tv-*-release.apk \
  "${RELEASES_DIR}"/newlauncher-pix-*-release.apk \
  "${RELEASES_DIR}"/newlauncher-firevpn-*-release.apk; do
  if [ -f "${apk_file}" ]; then
    cp "${apk_file}" "${DOWNLOADS_DIR}/$(basename "${apk_file}")"
    chmod 644 "${DOWNLOADS_DIR}/$(basename "${apk_file}")"
  fi
done
if [ -f "${RELEASES_DIR}/SHA256SUMS.txt" ]; then
  cp "${RELEASES_DIR}/SHA256SUMS.txt" "${DOWNLOADS_DIR}/SHA256SUMS.txt"
  chmod 644 "${DOWNLOADS_DIR}/SHA256SUMS.txt"
fi

echo "=== [3/5] Verificando publicação opcional de APKs novos no Cloudflare R2 ==="
maybe_publish_release_to_r2 "newlauncher-tv-v5.1.1-release.apk" "LAUNCHER_APK_DOWNLOAD_URL" "newlauncher-tv"
maybe_publish_release_to_r2 "newlauncher-firevpn-v1.0.1-release.apk" "FIRE_VPN_APK_DOWNLOAD_URL" "newlauncher-firevpn"

echo "=== [4/5] Reconstruindo e subindo containers Docker do NewLauncher ==="
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" up -d --build backend wg-agent
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" up -d --build --force-recreate web

echo "=== [5/5] Aguardando health 200 OK e reiniciando newlauncher-wg-agent ==="
health_ok="0"
for i in $(seq 1 40); do
  http_code="$(curl -fsS -o /dev/null -w '%{http_code}' "${HEALTH_URL}" 2>/dev/null || true)"
  if [ "${http_code}" = "200" ]; then
    echo "Backend healthy (HTTP 200) na tentativa ${i}!"
    health_ok="1"
    break
  fi
  sleep 2
done

if [ "${health_ok}" != "1" ]; then
  echo "ERRO: ${HEALTH_URL} não respondeu HTTP 200 após 40 tentativas." >&2
  exit 1
fi

curl -fsS "${HEALTH_URL}"
echo ""

docker restart newlauncher-wg-agent >/dev/null
echo "newlauncher-wg-agent reiniciado com sucesso."
echo "=== ATUALIZAÇÃO HOSTINGER CONCLUÍDA ==="
