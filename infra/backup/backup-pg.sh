#!/usr/bin/env bash
# ==============================================================================
# NewLauncher v2.0 — Backup Automatizado PostgreSQL 16 (Seção 26)
# Recursos:
#   - pg_dump comprimido (--format=custom --compress=9)
#   - Checksum SHA-256 obrigatório (.sha256)
#   - Criptografia opcional em repouso com age ou GPG
#   - Política de retenção GFS: 7 diários (7d), 4 semanais (4w), 12 mensais (12m)
#   - Exportação atômica de métrica Prometheus para alerta NewLauncherBackupStale
# ==============================================================================

set -euo pipefail
umask 077

BACKUP_DIR="${BACKUP_DIR:-/var/backups/newlauncher/postgres}"
PG_CONTAINER="${PG_CONTAINER:-newlauncher-postgres}"
POSTGRES_DB="${POSTGRES_DB:-newlauncher}"
POSTGRES_USER="${POSTGRES_USER:-newlauncher_app}"
USE_DOCKER="${USE_DOCKER:-auto}" # auto | true | false

RETENTION_DAILY="${BACKUP_RETENTION_DAILY:-7}"
RETENTION_WEEKLY="${BACKUP_RETENTION_WEEKLY:-4}"
RETENTION_MONTHLY="${BACKUP_RETENTION_MONTHLY:-12}"

ENCRYPTION_METHOD="${BACKUP_ENCRYPTION_METHOD:-none}" # none | age | gpg
AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
GPG_RECIPIENT="${BACKUP_GPG_RECIPIENT:-}"
PROM_TEXTFILE_DIR="${BACKUP_PROMETHEUS_TEXTFILE_DIR:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
R2_UPLOAD_HELPER="${SCRIPT_DIR}/r2-upload.mjs"
R2_BACKUP_BUCKET_NAME="${R2_BACKUP_BUCKET_NAME:-}"
R2_BACKUP_PREFIX="${R2_BACKUP_PREFIX:-postgres}"

TIMESTAMP="$(date -u '+%Y%m%dT%H%M%SZ')"
DAY_OF_WEEK="$(date -u '+%u')" # 7 = Domingo
DAY_OF_MONTH="$(date -u '+%d')" # 01 = Dia 1

log()  { printf '[%s] [BACKUP] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >&2; }
err()  { printf '[%s] [ERRO] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Uso: ./backup-pg.sh [--backup-dir <dir>] [--encrypt none|age|gpg] [--direct]

Variáveis suportadas:
  BACKUP_DIR, PG_CONTAINER, POSTGRES_DB, POSTGRES_USER, DATABASE_URL,
  BACKUP_RETENTION_DAILY (7), BACKUP_RETENTION_WEEKLY (4), BACKUP_RETENTION_MONTHLY (12),
  BACKUP_ENCRYPTION_METHOD (none|age|gpg), BACKUP_AGE_RECIPIENT, BACKUP_GPG_RECIPIENT
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup-dir) BACKUP_DIR="$2"; shift 2 ;;
    --encrypt)    ENCRYPTION_METHOD="$2"; shift 2 ;;
    --direct)     USE_DOCKER="false"; shift ;;
    -h|--help)    usage; exit 0 ;;
    *)            err "Opção desconhecida: $1" ;;
  esac
done

mkdir -p "${BACKUP_DIR}/daily" "${BACKUP_DIR}/weekly" "${BACKUP_DIR}/monthly"

WORK_DIR="$(mktemp -d "${BACKUP_DIR}/.tmp-backup-${TIMESTAMP}-XXXXXX")"
cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

run_pg_dump() {
  local target_file="$1"

  if [[ "$USE_DOCKER" == "true" ]] || { [[ "$USE_DOCKER" == "auto" ]] && command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$PG_CONTAINER"; }; then
    log "Executando pg_dump via container '${PG_CONTAINER}' (banco: ${POSTGRES_DB})..."
    docker exec -i "$PG_CONTAINER" pg_dump \
      -U "$POSTGRES_USER" \
      -d "$POSTGRES_DB" \
      --format=custom \
      --compress=9 \
      --no-owner \
      --no-privileges \
      > "$target_file"
  elif command -v pg_dump >/dev/null 2>&1; then
    log "Executando pg_dump direto (banco: ${POSTGRES_DB})..."
    if [[ -n "${DATABASE_URL:-}" ]]; then
      pg_dump "$DATABASE_URL" --format=custom --compress=9 --no-owner --no-privileges --file="$target_file"
    else
      pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=9 --no-owner --no-privileges --file="$target_file"
    fi
  else
    err "Nem container Docker '${PG_CONTAINER}' nem binário local 'pg_dump' estão disponíveis."
  fi
}

encrypt_artifact() {
  local plain_file="$1"
  local out_file="$plain_file"

  case "$ENCRYPTION_METHOD" in
    none)
      log "Criptografia opcional desativada (BACKUP_ENCRYPTION_METHOD=none)."
      ;;
    age)
      command -v age >/dev/null 2>&1 || err "Binário 'age' não instalado."
      [[ -n "$AGE_RECIPIENT" ]] || err "Defina BACKUP_AGE_RECIPIENT para criptografia age."
      out_file="${plain_file}.age"
      log "Criptografando dump com age..."
      age -r "$AGE_RECIPIENT" -o "$out_file" "$plain_file"
      rm -f "$plain_file"
      ;;
    gpg)
      command -v gpg >/dev/null 2>&1 || err "Binário 'gpg' não instalado."
      [[ -n "$GPG_RECIPIENT" ]] || err "Defina BACKUP_GPG_RECIPIENT para criptografia GPG."
      out_file="${plain_file}.gpg"
      log "Criptografando dump com GPG..."
      gpg --batch --yes --trust-model always --encrypt --recipient "$GPG_RECIPIENT" --output "$out_file" "$plain_file"
      rm -f "$plain_file"
      ;;
    *)
      err "Método de criptografia inválido: ${ENCRYPTION_METHOD} (use none, age ou gpg)."
      ;;
  esac

  printf '%s\n' "$out_file"
}

write_sha256() {
  local file_path="$1"
  local dir_name base_name
  dir_name="$(dirname "$file_path")"
  base_name="$(basename "$file_path")"
  (
    cd "$dir_name"
    sha256sum "$base_name" > "${base_name}.sha256"
  )
}

upload_tier_to_r2() {
  local tier="$1"
  local file_path="$2"
  [[ -n "${R2_BACKUP_BUCKET_NAME}" ]] || return 0
  [[ -n "${R2_ACCESS_KEY_ID:-}" && -n "${R2_SECRET_ACCESS_KEY:-}" ]] || return 0
  if ! command -v node >/dev/null 2>&1 || [[ ! -f "${R2_UPLOAD_HELPER}" ]]; then
    log "AVISO: Node ou r2-upload.mjs indisponível — upload off-site para R2 ignorado."
    return 0
  fi

  local base_name
  base_name="$(basename "$file_path")"
  log "Enviando backup (${tier}) para Cloudflare R2 (s3://${R2_BACKUP_BUCKET_NAME}/${R2_BACKUP_PREFIX}/${tier}/${base_name})..."
  node "${R2_UPLOAD_HELPER}" "$file_path" "${R2_BACKUP_PREFIX}/${tier}/${base_name}"
  if [[ -f "${file_path}.sha256" ]]; then
    node "${R2_UPLOAD_HELPER}" "${file_path}.sha256" "${R2_BACKUP_PREFIX}/${tier}/${base_name}.sha256"
  fi
}

prune_tier() {
  local tier_dir="$1"
  local keep_count="$2"
  local tier_name="$3"

  [[ "$keep_count" =~ ^[0-9]+$ ]] || err "Retenção inválida para ${tier_name}: ${keep_count}"

  # Lista arquivos de backup ordenados do mais recente ao mais antigo (ignora .sha256)
  mapfile -t files < <(find "$tier_dir" -maxdepth 1 -type f \( -name '*.dump' -o -name '*.dump.age' -o -name '*.dump.gpg' \) -printf '%T@ %p\n' 2>/dev/null | sort -rn | awk '{print $2}')

  local total="${#files[@]}"
  if (( total > keep_count )); then
    local idx
    for (( idx = keep_count; idx < total; idx++ )); do
      log "Retenção (${tier_name}, manter ${keep_count}): removendo backup expirado $(basename "${files[$idx]}")"
      rm -f "${files[$idx]}" "${files[$idx]}.sha256"
    done
  fi
}

publish_prometheus_metric() {
  local size_bytes="$1"
  local status_ok="$2"
  local now_epoch
  now_epoch="$(date -u '+%s')"

  local metric_target=""
  if [[ -n "$PROM_TEXTFILE_DIR" && -d "$PROM_TEXTFILE_DIR" ]]; then
    metric_target="${PROM_TEXTFILE_DIR}/newlauncher_pg_backup.prom"
  else
    metric_target="${BACKUP_DIR}/last_backup_metrics.prom"
  fi

  local tmp_prom="${metric_target}.tmp.$$"
  cat > "$tmp_prom" <<EOF
# HELP newlauncher_pg_backup_last_success_timestamp_seconds Timestamp Unix do último backup PostgreSQL bem-sucedido
# TYPE newlauncher_pg_backup_last_success_timestamp_seconds gauge
newlauncher_pg_backup_last_success_timestamp_seconds ${now_epoch}
# HELP newlauncher_pg_backup_last_size_bytes Tamanho em bytes do último artefato de backup PostgreSQL
# TYPE newlauncher_pg_backup_last_size_bytes gauge
newlauncher_pg_backup_last_size_bytes ${size_bytes}
# HELP newlauncher_pg_backup_last_status Status do último backup PostgreSQL (1=OK, 0=FALHA)
# TYPE newlauncher_pg_backup_last_status gauge
newlauncher_pg_backup_last_status ${status_ok}
EOF
  mv -f "$tmp_prom" "$metric_target"
}

main() {
  local base_name="newlauncher_${POSTGRES_DB}_${TIMESTAMP}.dump"
  local raw_dump="${WORK_DIR}/${base_name}"

  run_pg_dump "$raw_dump"
  [[ -s "$raw_dump" ]] || err "Arquivo de dump gerado está vazio!"

  local processed_file
  processed_file="$(encrypt_artifact "$raw_dump")"
  local final_name
  final_name="$(basename "$processed_file")"

  # Salva no tier diário (7d)
  local daily_path="${BACKUP_DIR}/daily/${final_name}"
  mv -f "$processed_file" "$daily_path"
  write_sha256 "$daily_path"
  upload_tier_to_r2 "daily" "$daily_path"

  # Promove para semanal (4w) aos domingos (ou se ainda não existir nenhum semanal)
  if [[ "$DAY_OF_WEEK" == "7" ]] || [[ -z "$(find "${BACKUP_DIR}/weekly" -maxdepth 1 -type f -name '*.dump*' 2>/dev/null | head -n 1)" ]]; then
    local weekly_path="${BACKUP_DIR}/weekly/${final_name}"
    cp -p "$daily_path" "$weekly_path"
    write_sha256 "$weekly_path"
    upload_tier_to_r2 "weekly" "$weekly_path"
    log "Backup promovido para retenção semanal: ${weekly_path}"
  fi

  # Promove para mensal (12m) no dia 01 (ou se ainda não existir nenhum mensal)
  if [[ "$DAY_OF_MONTH" == "01" ]] || [[ -z "$(find "${BACKUP_DIR}/monthly" -maxdepth 1 -type f -name '*.dump*' 2>/dev/null | head -n 1)" ]]; then
    local monthly_path="${BACKUP_DIR}/monthly/${final_name}"
    cp -p "$daily_path" "$monthly_path"
    write_sha256 "$monthly_path"
    upload_tier_to_r2 "monthly" "$monthly_path"
    log "Backup promovido para retenção mensal: ${monthly_path}"
  fi

  # Aplica política de retenção 7d / 4w / 12m
  prune_tier "${BACKUP_DIR}/daily" "$RETENTION_DAILY" "daily-7d"
  prune_tier "${BACKUP_DIR}/weekly" "$RETENTION_WEEKLY" "weekly-4w"
  prune_tier "${BACKUP_DIR}/monthly" "$RETENTION_MONTHLY" "monthly-12m"

  local size_bytes
  size_bytes="$(wc -c < "$daily_path" | tr -d ' ')"
  publish_prometheus_metric "$size_bytes" 1

  log "Backup concluído com sucesso!"
  log "Artefato : ${daily_path} (${size_bytes} bytes)"
  log "SHA-256  : $(cat "${daily_path}.sha256")"
}

main "$@"
