#!/usr/bin/env bash
# ==============================================================================
# NewLauncher v2.0 — Verificação de Saúde Completa da Stack (Seção 26)
# Verifica:
#   1. PostgreSQL 16 (disponibilidade + contagem >= 31 tabelas)
#   2. Backend API (/api/v1/health)
#   3. Nginx Gateway TLS (endpoint de saúde + HSTS / headers de segurança)
#   4. Prometheus (/-/healthy e /-/ready)
#   5. Recência e integridade SHA-256 do último backup (< 26 horas)
#   6. Armazenamento privado / espaço em disco (< 85% alerta, >= 95% crítico)
#   7. MinIO opcional (se container estiver ativo)
# Códigos de saída: 0 = HEALTHY | 1 = DEGRADED | 2 = CRITICAL
# ==============================================================================

set -euo pipefail

BACKEND_URL="${BACKEND_URL:-http://127.0.0.1:3333}"
PUBLIC_HTTPS_URL="${PUBLIC_HTTPS_URL:-}"
PROMETHEUS_URL="${PROMETHEUS_URL:-http://127.0.0.1:9090}"
PG_CONTAINER="${PG_CONTAINER:-newlauncher-postgres}"
POSTGRES_DB="${POSTGRES_DB:-newlauncher}"
POSTGRES_USER="${POSTGRES_USER:-newlauncher_app}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/newlauncher/postgres}"
STORAGE_DIR="${STORAGE_DIR:-/var/lib/newlauncher/storage}"
MAX_BACKUP_AGE_HOURS="${MAX_BACKUP_AGE_HOURS:-26}"
MIN_TABLES="${MIN_TABLES:-31}"
OUTPUT_JSON="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --json)           OUTPUT_JSON="true"; shift ;;
    --backend-url)    BACKEND_URL="$2"; shift 2 ;;
    --https-url)      PUBLIC_HTTPS_URL="$2"; shift 2 ;;
    --prometheus-url) PROMETHEUS_URL="$2"; shift 2 ;;
    --backup-dir)     BACKUP_DIR="$2"; shift 2 ;;
    -h|--help)
      echo "Uso: ./healthcheck-stack.sh [--json] [--backend-url <url>] [--https-url <url>] [--backup-dir <dir>]"
      exit 0
      ;;
    *)
      echo "Opção desconhecida: $1" >&2
      exit 2
      ;;
  esac
done

OVERALL_CODE=0
declare -a CHECK_RESULTS=()

record_check() {
  local name="$1"
  local status="$2" # OK | WARN | FAIL | SKIP
  local detail="$3"

  CHECK_RESULTS+=("${name}|${status}|${detail}")

  case "$status" in
    FAIL) OVERALL_CODE=2 ;;
    WARN) (( OVERALL_CODE < 1 )) && OVERALL_CODE=1 ;;
  esac
}

check_postgres() {
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$PG_CONTAINER"; then
    if ! docker exec "$PG_CONTAINER" pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
      record_check "postgres" "FAIL" "Container ${PG_CONTAINER} não aceita conexões"
      return
    fi
    local tables
    tables="$(docker exec "$PG_CONTAINER" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc \
      "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';" 2>/dev/null | tr -d '[:space:]' || echo "0")"
    if [[ "$tables" =~ ^[0-9]+$ ]] && (( tables >= MIN_TABLES )); then
      record_check "postgres" "OK" "PostgreSQL 16 online (${tables} tabelas)"
    else
      record_check "postgres" "FAIL" "Contagem de tabelas abaixo do esperado: ${tables}/${MIN_TABLES}"
    fi
  elif [[ -n "${DATABASE_URL:-}" ]] && command -v psql >/dev/null 2>&1; then
    local tables
    tables="$(psql "$DATABASE_URL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';" 2>/dev/null | tr -d '[:space:]' || echo "0")"
    if [[ "$tables" =~ ^[0-9]+$ ]] && (( tables >= MIN_TABLES )); then
      record_check "postgres" "OK" "PostgreSQL direto online (${tables} tabelas)"
    else
      record_check "postgres" "FAIL" "Falha ou tabelas insuficientes (${tables}/${MIN_TABLES})"
    fi
  else
    record_check "postgres" "WARN" "Container ${PG_CONTAINER} e psql indisponíveis neste host"
  fi
}

check_backend() {
  local resp http_code
  resp="$(curl -sS --max-time 5 -w '\n%{http_code}' "${BACKEND_URL%/}/api/v1/health" 2>/dev/null || printf '\n000')"
  http_code="${resp##*$'\n'}"
  if [[ "$http_code" == "200" ]] && grep -q '"success"[[:space:]]*:[[:space:]]*true' <<< "$resp"; then
    record_check "backend_api" "OK" "HTTP 200 em ${BACKEND_URL%/}/api/v1/health"
  else
    record_check "backend_api" "FAIL" "Backend falhou (HTTP ${http_code}) em ${BACKEND_URL%/}/api/v1/health"
  fi
}

check_nginx_tls() {
  if [[ -z "$PUBLIC_HTTPS_URL" ]]; then
    if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "newlauncher-nginx"; then
      if docker exec newlauncher-nginx wget -qO- http://127.0.0.1:8081/nginx-health >/dev/null 2>&1; then
        record_check "nginx_gateway" "OK" "Container newlauncher-nginx saudável (interno)"
      else
        record_check "nginx_gateway" "FAIL" "Container newlauncher-nginx falhou no /nginx-health"
      fi
    else
      record_check "nginx_gateway" "SKIP" "PUBLIC_HTTPS_URL não informado e container nginx ausente"
    fi
    return
  fi

  local headers
  headers="$(curl -sSI --max-time 8 "${PUBLIC_HTTPS_URL%/}/api/v1/health" 2>/dev/null || true)"
  if [[ -z "$headers" ]]; then
    record_check "nginx_tls" "FAIL" "Sem resposta HTTPS em ${PUBLIC_HTTPS_URL}"
    return
  fi

  local missing=""
  grep -qi '^strict-transport-security:' <<< "$headers" || missing="${missing} HSTS"
  grep -qi '^x-content-type-options:.*nosniff' <<< "$headers" || missing="${missing} X-Content-Type-Options"
  grep -qi '^x-frame-options:' <<< "$headers" || missing="${missing} X-Frame-Options"

  if [[ -z "$missing" ]]; then
    record_check "nginx_tls" "OK" "HTTPS ativo com HSTS e headers de segurança em ${PUBLIC_HTTPS_URL}"
  else
    record_check "nginx_tls" "WARN" "HTTPS responde, mas faltam headers:${missing}"
  fi
}

check_prometheus() {
  local code
  code="$(curl -sS --max-time 4 -o /dev/null -w '%{http_code}' "${PROMETHEUS_URL%/}/-/ready" 2>/dev/null || echo "000")"
  if [[ "$code" == "200" ]]; then
    record_check "prometheus" "OK" "Prometheus pronto em ${PROMETHEUS_URL}"
  else
    record_check "prometheus" "WARN" "Prometheus indisponível (HTTP ${code}) em ${PROMETHEUS_URL}"
  fi
}

check_backup_freshness() {
  local daily_dir="${BACKUP_DIR}/daily"
  if [[ ! -d "$daily_dir" ]]; then
    record_check "backup_pg" "WARN" "Diretório de backup ausente: ${daily_dir}"
    return
  fi

  local latest
  latest="$(find "$daily_dir" -maxdepth 1 -type f \( -name '*.dump' -o -name '*.dump.age' -o -name '*.dump.gpg' \) -printf '%T@ %p\n' 2>/dev/null | sort -rn | head -n 1 | awk '{print $2}')"
  if [[ -z "$latest" ]]; then
    record_check "backup_pg" "FAIL" "Nenhum arquivo de backup encontrado em ${daily_dir}"
    return
  fi

  local now_ts file_ts age_hours
  now_ts="$(date -u '+%s')"
  file_ts="$(stat -c '%Y' "$latest" 2>/dev/null || echo 0)"
  age_hours=$(( (now_ts - file_ts) / 3600 ))

  if [[ -f "${latest}.sha256" ]]; then
    if ! ( cd "$daily_dir" && sha256sum -c "$(basename "${latest}.sha256")" >/dev/null 2>&1 ); then
      record_check "backup_pg" "FAIL" "Checksum SHA-256 corrompido no backup $(basename "$latest")"
      return
    fi
  else
    record_check "backup_pg" "WARN" "Backup $(basename "$latest") sem arquivo .sha256"
    return
  fi

  if (( age_hours > MAX_BACKUP_AGE_HOURS )); then
    record_check "backup_pg" "FAIL" "Último backup tem ${age_hours}h (limite ${MAX_BACKUP_AGE_HOURS}h)"
  else
    record_check "backup_pg" "OK" "Último backup íntegro (${age_hours}h atrás): $(basename "$latest")"
  fi
}

check_disk_space() {
  local target_dir="$STORAGE_DIR"
  [[ -d "$target_dir" ]] || target_dir="/"
  local usage_pct
  usage_pct="$(df -P "$target_dir" 2>/dev/null | awk 'NR==2 {gsub("%","",$5); print $5}' || echo "0")"
  if [[ "$usage_pct" =~ ^[0-9]+$ ]]; then
    if (( usage_pct >= 95 )); then
      record_check "disk_storage" "FAIL" "Uso de disco crítico em ${target_dir}: ${usage_pct}%"
    elif (( usage_pct >= 85 )); then
      record_check "disk_storage" "WARN" "Uso de disco elevado em ${target_dir}: ${usage_pct}%"
    else
      record_check "disk_storage" "OK" "Disco saudável em ${target_dir}: ${usage_pct}% usado"
    fi
  else
    record_check "disk_storage" "WARN" "Não foi possível medir uso de disco em ${target_dir}"
  fi
}

check_minio_optional() {
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "newlauncher-minio"; then
    if docker exec newlauncher-minio mc ready local >/dev/null 2>&1; then
      record_check "minio_storage" "OK" "MinIO privado operacional"
    else
      record_check "minio_storage" "FAIL" "MinIO privado falhou na verificação de prontidão"
    fi
  fi
}

print_report() {
  local overall_label="HEALTHY"
  (( OVERALL_CODE == 1 )) && overall_label="DEGRADED"
  (( OVERALL_CODE == 2 )) && overall_label="CRITICAL"

  if [[ "$OUTPUT_JSON" == "true" ]]; then
    printf '{"status":"%s","checked_at":"%s","checks":[' "$overall_label" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
    local first="true"
    for item in "${CHECK_RESULTS[@]}"; do
      IFS='|' read -r cname cstatus cdetail <<< "$item"
      cdetail="${cdetail//\"/\\\"}"
      [[ "$first" == "true" ]] || printf ','
      first="false"
      printf '{"component":"%s","status":"%s","detail":"%s"}' "$cname" "$cstatus" "$cdetail"
    done
    printf ']}\n'
  else
    printf '=== NewLauncher v2.0 — Healthcheck da Stack (%s) ===\n' "$overall_label"
    for item in "${CHECK_RESULTS[@]}"; do
      IFS='|' read -r cname cstatus cdetail <<< "$item"
      printf '  [%-4s] %-16s %s\n' "$cstatus" "$cname" "$cdetail"
    done
  fi
}

main() {
  check_postgres
  check_backend
  check_nginx_tls
  check_prometheus
  check_backup_freshness
  check_disk_space
  check_minio_optional
  print_report
  exit "$OVERALL_CODE"
}

main "$@"
