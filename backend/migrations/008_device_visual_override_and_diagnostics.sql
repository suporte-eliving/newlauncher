-- =============================================================================
-- NewLauncher v4.4.0 — Migration 008: Personalização Visual Individual por TV Box
-- + Raio-X Remoto (device_diagnostic_snapshots) com PG16 FORCE ROW LEVEL SECURITY.
-- 100% IDEMPOTENTE para PG16 em produção e bancos novos.
-- =============================================================================

BEGIN;

-- 1. Novas colunas em devices (override visual individual + saúde/sincronismo v4.4.0)
ALTER TABLE devices ADD COLUMN IF NOT EXISTS visual_override JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS visual_override_updated_at TIMESTAMPTZ;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_config_sync_at TIMESTAMPTZ;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS tv_app_cert_sha256 TEXT;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS is_default_home BOOLEAN;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS install_non_market_apps INTEGER;

CREATE INDEX IF NOT EXISTS idx_devices_tenant_visual_override
    ON devices (tenant_id, visual_override_updated_at DESC)
    WHERE visual_override <> '{}'::jsonb;

-- 2. Nova tabela de snapshots de Raio-X Remoto por dispositivo (isolada por tenant_id)
CREATE TABLE IF NOT EXISTS device_diagnostic_snapshots (
    id            TEXT PRIMARY KEY,
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id     TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    triggered_by  TEXT NOT NULL DEFAULT 'REMOTE_COMMAND',
    payload_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
    summary_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_diagnostic_snapshots_tenant_device
    ON device_diagnostic_snapshots (tenant_id, device_id, created_at DESC);

-- 3. Ativação obrigatória de Row-Level Security (ENABLE + FORCE) espelhando Migration 002
ALTER TABLE device_diagnostic_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_diagnostic_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_device_diagnostic_snapshots ON device_diagnostic_snapshots;
CREATE POLICY rls_tenant_isolation_device_diagnostic_snapshots ON device_diagnostic_snapshots
    USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

COMMIT;
