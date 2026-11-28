-- =============================================================================
-- NewLauncher v4.1 — Migration 007: IP Público por Instalação + Rastreamento
-- de Download do Link Curto do Cliente (`nossacidade.site/b/CODIGO`).
-- 100% IDEMPOTENTE para PG16 em produção e bancos novos.
-- =============================================================================

BEGIN;

ALTER TABLE devices ADD COLUMN IF NOT EXISTS public_ip TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS last_download_ip TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS last_download_at TIMESTAMPTZ;

COMMIT;
