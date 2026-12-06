-- =============================================================================
-- NewLauncher v5.1.0 — Migration 010: Pedidos de Ajuda (SOS na TV Box) +
-- Codigo Numerico Curto do Downloader (platform_monetization_settings)
-- com PostgreSQL 16 FORCE ROW LEVEL SECURITY.
-- REGRA P0: Todas as PKs e FKs sao TEXT (JAMAIS usar tipo nativo UUID).
-- 100% IDEMPOTENTE (seguro para bancos novos e producao PG16 existente).
-- =============================================================================

BEGIN;

-- 1. Coluna de codigo numerico curto do Downloader na tabela singleton global
ALTER TABLE platform_monetization_settings
    ADD COLUMN IF NOT EXISTS downloader_short_code TEXT;

-- 2. Nova tabela device_help_requests (39a tabela, 32a com FORCE RLS)
CREATE TABLE IF NOT EXISTS device_help_requests (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id               TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    customer_id             TEXT REFERENCES customers(id) ON DELETE SET NULL,
    status                  TEXT NOT NULL DEFAULT 'OPEN'
                            CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED')),
    reason                  TEXT,
    auto_repair_attempted   BOOLEAN NOT NULL DEFAULT FALSE,
    auto_repair_resolved    BOOLEAN NOT NULL DEFAULT FALSE,
    auto_repair_steps_json  TEXT NOT NULL DEFAULT '[]',
    diagnostics_snapshot_id TEXT REFERENCES device_diagnostic_snapshots(id) ON DELETE SET NULL,
    resolved_by_user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
    resolved_note           TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at             TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_device_help_requests_tenant_status
    ON device_help_requests (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_device_help_requests_tenant_device
    ON device_help_requests (tenant_id, device_id, created_at DESC);

-- 3. Ativacao obrigatoria de Row-Level Security (ENABLE + FORCE)
ALTER TABLE device_help_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_help_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_device_help_requests ON device_help_requests;
CREATE POLICY rls_tenant_isolation_device_help_requests ON device_help_requests
    USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

COMMIT;
