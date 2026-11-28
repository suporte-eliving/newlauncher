-- =============================================================================
-- NewLauncher v4.1 — Migration 006: Link Rápido do Cliente (nossacidade.site/CODIGO)
-- 100% IDEMPOTENTE para bancos PostgreSQL 16 existentes e bancos novos.
-- =============================================================================

BEGIN;

ALTER TABLE customers ADD COLUMN IF NOT EXISTS quick_install_code TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_quick_install_code
    ON customers (quick_install_code)
    WHERE quick_install_code IS NOT NULL;

COMMIT;
