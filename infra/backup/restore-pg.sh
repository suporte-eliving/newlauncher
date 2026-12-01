#!/usr/bin/env bash
# ==============================================================================
# NewLauncher v2.0 — Restauração Segura PostgreSQL 16 (Seção 26)
# Recursos:
#   - Exige confirmação explícita (--confirm-restore) para prevenir acidentes
#   - Validação obrigatória de integridade SHA-256 ANTES de tocar no banco
#   - Suporte automático a artefatos criptografados (.age e .gpg)
#   - Inspeção estrutural via pg_restore --list antes da restauração
#   - Restauração atômica (--single-transaction --clean --if-exists)
#   - Verificação pós-restauração da contagem real de tabelas (>= 31 entidades)
#     e validação de tabelas críticas (tenants, users, protected_applications, vpn_servers)
# ==============================================================================

set -euo pipefail
umask 077

BACKUP_FILE=""
CHECKSUM_FILE=""
CONFIRM_RESTORE="false"
PG_CONTAINER="${PG_CONTAINER:-newlauncher-postgres}"
POSTGRES_DB="${POSTGRES_DB:-newlauncher}"
POSTGRES_USER="${POSTGRES_USER:-newlauncher_app}"
USE_DOCKER="${USE_DOCKER:-auto}" # auto | true | false
MIN_EXPECTED_TABLES="${MIN_EXPECTED_TABLES:-31}"
AGE_IDENTITY="${BACKUP_AGE_IDENTITY:-}"

log()  { printf '[%s] [RESTORE] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"; }
err()  { printf '[%s] [ERRO] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Uso: ./restore-pg.sh --file <arquivo.dump[.age|.gpg]> --confirm-restore [opções]

Opções obrigatórias:
  --file <caminho>           Arquivo de backup (.dump, .dump.age ou .dump.gpg)
  --confirm-restore          Confirma explicitamente que deseja restaurar o banco alvo

Opções adicionais:
  --checksum-file <caminho>  Arquivo .sha256 (padrão: <arquivo>.sha256)
  --db <nome>                Banco de destino (padrão: newlauncher)
  --min-tables <n>           Contagem mínima de tabelas esperada (padrão: 31)
  --age-identity <chave>     Chave privada age para descriptografia (.age)
  --direct                   Usa pg_restore/psql local em vez de docker exec
  -h, --help                 Exibe esta ajuda
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --file)            BACKUP_FILE="$2"; shift 2 ;;
    --checksum-file)   CHECKSUM_FILE="$2"; shift 2 ;;
    --confirm-restore) CONFIRM_RESTORE="true"; shift ;;
    --db)              POSTGRES_DB="$2"; shift 2 ;;
    --min-tables)      MIN_EXPECTED_TABLES="$2"; shift 2 ;;
    --age-identity)    AGE_IDENTITY="$2"; shift 2 ;;
    --direct)          USE_DOCKER="false"; shift ;;
    -h|--help)         usage; exit 0 ;;
    *)                 err "Opção desconhecida: $1" ;;
  esac
done

[[ -n "$BACKUP_FILE" ]] || err "Informe --file <caminho_do_backup>."
[[ -f "$BACKUP_FILE" ]] || err "Arquivo de backup não encontrado: ${BACKUP_FILE}"
[[ "$CONFIRM_RESTORE" == "true" ]] || err "Restauração abortada por segurança: passe --confirm-restore para prosseguir."

CHECKSUM_FILE="${CHECKSUM_FILE:-${BACKUP_FILE}.sha256}"
[[ -f "$CHECKSUM_FILE" ]] || err "Arquivo de checksum SHA-256 obrigatório não encontrado: ${CHECKSUM_FILE}"

WORK_DIR="$(mktemp -d "/tmp/nl-pg-restore-XXXXXX")"
chmod 0700 "$WORK_DIR"
cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

verify_checksum() {
  log "Validando integridade SHA-256 de $(basename "$BACKUP_FILE")..."
  local dir_name
  dir_name="$(dirname "$BACKUP_FILE")"
  (
    cd "$dir_name"
    sha256sum -c "$(basename "$CHECKSUM_FILE")"
  ) || err "FALHA CRÍTICA DE INTEGRIDADE: checksum SHA-256 não confere! Restauração abortada."
  log "Checksum SHA-256 validado com sucesso."
}

prepare_plain_dump() {
  local src="$1"
  local out="${WORK_DIR}/decrypted.dump"

  if [[ "$src" == *.age ]]; then
    command -v age >/dev/null 2>&1 || err "Binário 'age' não instalado para descriptografar ${src}."
    [[ -n "$AGE_IDENTITY" && -f "$AGE_IDENTITY" ]] || err "Informe --age-identity <arquivo_chave_age>."
    log "Descriptografando backup com age..."
    age --decrypt -i "$AGE_IDENTITY" -o "$out" "$src"
    printf '%s\n' "$out"
  elif [[ "$src" == *.gpg ]]; then
    command -v gpg >/dev/null 2>&1 || err "Binário 'gpg' não instalado para descriptografar ${src}."
    log "Descriptografando backup com GPG..."
    gpg --batch --yes --decrypt --output "$out" "$src"
    printf '%s\n' "$out"
  else
    printf '%s\n' "$src"
  fi
}

use_docker_mode() {
  if [[ "$USE_DOCKER" == "true" ]]; then
    return 0
  fi
  if [[ "$USE_DOCKER" == "auto" ]] && command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$PG_CONTAINER"; then
    return 0
  fi
  return 1
}

run_restore_and_verify() {
  local dump_file="$1"
  local table_count=""
  local missing_critical=""

  if use_docker_mode; then
    log "Validando índice interno do dump (pg_restore --list) via container '${PG_CONTAINER}'..."
    docker exec -i "$PG_CONTAINER" pg_restore --list < "$dump_file" >/dev/null \
      || err "Dump corrompido ou formato inválido para pg_restore."

    log "Restaurando banco '${POSTGRES_DB}' em transação única..."
    docker exec -i "$PG_CONTAINER" pg_restore \
      -U "$POSTGRES_USER" \
      -d "$POSTGRES_DB" \
      --clean \
      --if-exists \
      --no-owner \
      --no-privileges \
      --single-transaction \
      < "$dump_file"

    log "Verificando contagem de tabelas após restauração..."
    table_count="$(docker exec "$PG_CONTAINER" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc \
      "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';")"

    missing_critical="$(docker exec "$PG_CONTAINER" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc \
      "WITH req(name) AS (VALUES ('tenants'),('users'),('devices'),('licenses'),('protected_applications'),('vpn_servers'),('vpn_peers'),('audit_logs'))
       SELECT coalesce(string_agg(name, ','), '') FROM req
       WHERE NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=req.name);")"
  else
    command -v pg_restore >/dev/null 2>&1 || err "Binário 'pg_restore' não encontrado."
    command -v psql >/dev/null 2>&1 || err "Binário 'psql' não encontrado."

    log "Validando índice interno do dump (pg_restore --list)..."
    pg_restore --list "$dump_file" >/dev/null || err "Dump corrompido ou formato inválido."

    log "Restaurando banco '${POSTGRES_DB}' em transação única..."
    if [[ -n "${DATABASE_URL:-}" ]]; then
      pg_restore -d "$DATABASE_URL" --clean --if-exists --no-owner --no-privileges --single-transaction "$dump_file"
      table_count="$(psql "$DATABASE_URL" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';")"
      missing_critical="$(psql "$DATABASE_URL" -tAc "WITH req(name) AS (VALUES ('tenants'),('users'),('devices'),('licenses'),('protected_applications'),('vpn_servers'),('vpn_peers'),('audit_logs')) SELECT coalesce(string_agg(name, ','), '') FROM req WHERE NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=req.name);")"
    else
      pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-privileges --single-transaction "$dump_file"
      table_count="$(psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';")"
      missing_critical="$(psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "WITH req(name) AS (VALUES ('tenants'),('users'),('devices'),('licenses'),('protected_applications'),('vpn_servers'),('vpn_peers'),('audit_logs')) SELECT coalesce(string_agg(name, ','), '') FROM req WHERE NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=req.name);")"
    fi
  fi

  table_count="$(printf '%s' "$table_count" | tr -d '[:space:]')"
  [[ "$table_count" =~ ^[0-9]+$ ]] || err "Não foi possível obter a contagem de tabelas restauradas."

  if (( table_count < MIN_EXPECTED_TABLES )); then
    err "Verificação pós-restauração FALHOU: encontradas ${table_count} tabelas (mínimo esperado: ${MIN_EXPECTED_TABLES})."
  fi

  if [[ -n "${missing_critical// /}" ]]; then
    err "Verificação pós-restauração FALHOU: tabelas críticas ausentes: ${missing_critical}."
  fi

  log "Verificação pós-restauração APROVADA: ${table_count} tabelas presentes (mínimo ${MIN_EXPECTED_TABLES}) e todas as tabelas críticas íntegras."
}

main() {
  verify_checksum
  local plain_dump
  plain_dump="$(prepare_plain_dump "$BACKUP_FILE")"
  run_restore_and_verify "$plain_dump"
  log "Restauração concluída com 100% de integridade!"
}

main "$@"
