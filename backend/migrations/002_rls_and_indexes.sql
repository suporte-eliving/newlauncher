-- =============================================================================
-- NewLauncher v2.0 — Migration 002: Índices Compostos Liderados por tenant_id
-- e Políticas Row-Level Security (RLS) PostgreSQL 16 para Isolamento Multi-Tenant
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. Índices compostos SEMPRE liderados por tenant_id
-- =============================================================================
CREATE INDEX IF NOT EXISTS idx_users_tenant_role ON users (tenant_id, role);
CREATE INDEX IF NOT EXISTS idx_customers_tenant_status ON customers (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_customers_tenant_name ON customers (tenant_id, name);
CREATE INDEX IF NOT EXISTS idx_devices_tenant_status ON devices (tenant_id, online_status, vpn_status);
CREATE INDEX IF NOT EXISTS idx_devices_tenant_customer ON devices (tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_devices_tenant_last_seen ON devices (tenant_id, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_credentials_tenant_device ON device_credentials (tenant_id, device_id, status);
CREATE INDEX IF NOT EXISTS idx_device_capabilities_tenant_device ON device_capabilities (tenant_id, device_id);
CREATE INDEX IF NOT EXISTS idx_device_heartbeats_tenant_device ON device_heartbeats (tenant_id, device_id, reported_at DESC);
CREATE INDEX IF NOT EXISTS idx_enrollment_tokens_tenant_status ON enrollment_tokens (tenant_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_licenses_tenant_device ON licenses (tenant_id, device_id, status);
CREATE INDEX IF NOT EXISTS idx_licenses_tenant_status ON licenses (tenant_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_license_entitlements_tenant_license ON license_entitlements (tenant_id, license_id, status);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_tenant_created ON credit_transactions (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_launcher_profiles_tenant_scope ON launcher_profiles (tenant_id, scope, target_id, is_active);
CREATE INDEX IF NOT EXISTS idx_branding_assets_tenant_kind ON branding_assets (tenant_id, kind);
CREATE INDEX IF NOT EXISTS idx_applications_tenant_package ON applications (tenant_id, package_name);
CREATE INDEX IF NOT EXISTS idx_app_versions_app_channel ON application_versions (application_id, channel, version_code DESC);
CREATE INDEX IF NOT EXISTS idx_app_assignments_tenant_device ON application_assignments (tenant_id, device_id, status);
CREATE INDEX IF NOT EXISTS idx_vpn_policies_tenant_device ON vpn_app_policies (tenant_id, device_id, enabled);
CREATE INDEX IF NOT EXISTS idx_vpn_servers_health_priority ON vpn_servers (enabled, health_status, priority ASC, latency_ms ASC);
CREATE INDEX IF NOT EXISTS idx_vpn_peers_tenant_device ON vpn_peers (tenant_id, device_id, status);
CREATE INDEX IF NOT EXISTS idx_vpn_peers_server_status ON vpn_peers (vpn_server_id, status);
CREATE INDEX IF NOT EXISTS idx_vpn_sessions_tenant_device ON vpn_sessions (tenant_id, device_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_connectivity_events_tenant_device ON connectivity_events (tenant_id, device_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_network_diagnostics_tenant_device ON network_diagnostics (tenant_id, device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_traffic_metrics_tenant_bucket ON traffic_metrics (tenant_id, period_bucket, vpn_server_id);
CREATE INDEX IF NOT EXISTS idx_installation_jobs_tenant_status ON installation_jobs (tenant_id, status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_update_jobs_tenant_device ON update_jobs (tenant_id, device_id, status);
CREATE INDEX IF NOT EXISTS idx_remote_commands_tenant_device ON remote_commands (tenant_id, device_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_alerts_tenant_fingerprint ON alerts (tenant_id, fingerprint, status);
CREATE INDEX IF NOT EXISTS idx_alerts_status_severity ON alerts (status, severity, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target_tenant ON audit_logs (target_tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_tenant_type ON security_events (tenant_id, event_type, created_at DESC);

-- =============================================================================
-- 2. Função auxiliar de contexto de sessão para RLS PostgreSQL
-- Em cada conexão/transação, o backend define:
--   SET LOCAL app.current_role = 'reseller_owner' | 'super_admin';
--   SET LOCAL app.current_tenant_id = '<tenant_uuid>';
-- =============================================================================
CREATE OR REPLACE FUNCTION nl_is_super_admin() RETURNS BOOLEAN AS $$
BEGIN
    RETURN current_setting('app.current_role', TRUE) = 'super_admin';
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION nl_current_tenant_id() RETURNS TEXT AS $$
BEGIN
    RETURN NULLIF(current_setting('app.current_tenant_id', TRUE), '');
END;
$$ LANGUAGE plpgsql STABLE;

-- =============================================================================
-- 3. Ativação de Row-Level Security (RLS) em todas as tabelas de negócio multi-tenant
-- =============================================================================
DO $$
DECLARE
    tbl TEXT;
    tenant_tables TEXT[] := ARRAY[
        'reseller_profiles',
        'customers',
        'devices',
        'device_credentials',
        'device_capabilities',
        'device_heartbeats',
        'enrollment_tokens',
        'licenses',
        'license_entitlements',
        'credit_transactions',
        'launcher_profiles',
        'branding_assets',
        'application_assignments',
        'vpn_app_policies',
        'vpn_peers',
        'vpn_sessions',
        'connectivity_events',
        'network_diagnostics',
        'traffic_metrics',
        'installation_jobs',
        'update_jobs',
        'remote_commands'
    ];
BEGIN
    FOREACH tbl IN ARRAY tenant_tables LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_tenant_isolation_' || tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I ON %I USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id()) WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())',
            'rls_tenant_isolation_' || tbl,
            tbl
        );
    END LOOP;
END $$;

-- Políticas RLS para tabelas híbridas (global + tenant_id nullable)
ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE applications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_applications ON applications;
CREATE POLICY rls_tenant_isolation_applications ON applications
    USING (nl_is_super_admin() OR tenant_id IS NULL OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_alerts ON alerts;
CREATE POLICY rls_tenant_isolation_alerts ON alerts
    USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

ALTER TABLE security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_security_events ON security_events;
CREATE POLICY rls_tenant_isolation_security_events ON security_events
    USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

COMMIT;
