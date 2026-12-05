-- =============================================================================
-- NewLauncher v5.0.0 — Migration 009: Blindagem (Acessibilidade, Quarentena,
-- DNS Shield, Top Storage) + Acesso Remoto Visual (remote_assist_sessions)
-- com PostgreSQL 16 FORCE ROW LEVEL SECURITY.
-- REGRA P0: Todas as PKs e FKs são TEXT (JAMAIS UUID). 100% IDEMPOTENTE.
-- =============================================================================

BEGIN;

-- 1. Novas colunas de blindagem e telemetria v5.0.0 em devices
ALTER TABLE devices ADD COLUMN IF NOT EXISTS accessibility_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS usage_stats_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS quarantine_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS quarantined_packages_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE devices ADD COLUMN IF NOT EXISTS quarantine_blocks_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS dns_shield_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS storage_top_apps_json TEXT NOT NULL DEFAULT '[]';

-- 2. Nova tabela de sessões de Acesso Remoto Visual consentido (metadados apenas; frames ficam 100% em RAM)
CREATE TABLE IF NOT EXISTS remote_assist_sessions (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id               TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    created_by_user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    session_token_hash      TEXT NOT NULL,
    status                  TEXT NOT NULL DEFAULT 'PENDING_CONSENT'
                            CHECK (status IN ('PENDING_CONSENT', 'ACTIVE', 'ENDED', 'EXPIRED', 'DENIED')),
    mode                    TEXT NOT NULL DEFAULT 'VIEW_AND_CONTROL'
                            CHECK (mode IN ('VIEW_AND_CONTROL', 'VIEW_ONLY')),
    control_capable         BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at              TIMESTAMPTZ NOT NULL,
    last_device_ping_at     TIMESTAMPTZ,
    last_operator_ping_at   TIMESTAMPTZ,
    started_at              TIMESTAMPTZ,
    ended_at                TIMESTAMPTZ,
    end_reason              TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_remote_assist_sessions_tenant_device
    ON remote_assist_sessions (tenant_id, device_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_remote_assist_sessions_status_expires
    ON remote_assist_sessions (status, expires_at);

-- 3. Ativação obrigatória de Row-Level Security (ENABLE + FORCE)
ALTER TABLE remote_assist_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE remote_assist_sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_remote_assist_sessions ON remote_assist_sessions;
CREATE POLICY rls_tenant_isolation_remote_assist_sessions ON remote_assist_sessions
    USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

COMMIT;
