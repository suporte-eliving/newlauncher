-- =============================================================================
-- NewLauncher v2.0 — Migration 001: Schema Inicial Oficial (PostgreSQL 16)
-- Contém TODAS as 31 entidades obrigatórias de contracts/database-entities.md
-- Regra Multi-Tenant Inviolável: toda tabela de negócio possui tenant_id NOT NULL
-- =============================================================================

BEGIN;

-- 1. tenants
CREATE TABLE IF NOT EXISTS tenants (
    id          TEXT PRIMARY KEY,
    slug        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('PENDING', 'ACTIVE', 'SUSPENDED', 'ARCHIVED')),
    plan_type   TEXT NOT NULL DEFAULT 'STANDARD',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. users (tenant_id nullable APENAS para super_admin)
CREATE TABLE IF NOT EXISTS users (
    id                TEXT PRIMARY KEY,
    tenant_id         TEXT REFERENCES tenants(id) ON DELETE RESTRICT,
    email             TEXT NOT NULL UNIQUE,
    password_hash     TEXT NOT NULL,
    role              TEXT NOT NULL
                      CHECK (role IN ('super_admin', 'reseller_owner', 'reseller_tech')),
    mfa_secret        TEXT,
    mfa_enabled       BOOLEAN NOT NULL DEFAULT FALSE,
    failed_attempts   INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until      TIMESTAMPTZ,
    status            TEXT NOT NULL DEFAULT 'ACTIVE'
                      CHECK (status IN ('ACTIVE', 'LOCKED', 'SUSPENDED', 'DISABLED')),
    token_state_json  TEXT NOT NULL DEFAULT '{"active_jtis":[],"revoked_jtis":[]}',
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_users_tenant_role CHECK (
        (role = 'super_admin' AND tenant_id IS NULL) OR
        (role IN ('reseller_owner', 'reseller_tech') AND tenant_id IS NOT NULL)
    )
);

-- 3. reseller_profiles
CREATE TABLE IF NOT EXISTS reseller_profiles (
    id                          TEXT PRIMARY KEY,
    tenant_id                   TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE RESTRICT,
    brand_name                  TEXT NOT NULL,
    support_whatsapp            TEXT,
    support_email               TEXT,
    credit_balance              INTEGER NOT NULL DEFAULT 0 CHECK (credit_balance >= 0),
    unit_price_cents            INTEGER NOT NULL DEFAULT 1500 CHECK (unit_price_cents >= 0),
    default_offline_grace_hours INTEGER NOT NULL DEFAULT 72 CHECK (default_offline_grace_hours >= 0),
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. customers
CREATE TABLE IF NOT EXISTS customers (
    id          TEXT PRIMARY KEY,
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    name        TEXT NOT NULL,
    phone       TEXT,
    email       TEXT,
    notes       TEXT,
    status      TEXT NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. devices (NewLauncher Device ID UUID)
CREATE TABLE IF NOT EXISTS devices (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    customer_id         TEXT REFERENCES customers(id) ON DELETE SET NULL,
    alias               TEXT NOT NULL DEFAULT 'TV Box',
    model               TEXT,
    manufacturer        TEXT,
    android_version     TEXT,
    api_level           INTEGER,
    firmware_build      TEXT,
    abi                 TEXT,
    cpu_info            TEXT,
    ram_mb              INTEGER,
    storage_total_mb    INTEGER,
    storage_free_mb     INTEGER,
    resolution          TEXT,
    local_ip            TEXT,
    current_launcher    TEXT,
    launcher_version    TEXT,
    tv_app_package      TEXT,
    tv_app_version      TEXT,
    online_status       TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (online_status IN ('ONLINE', 'PLAYING', 'OFFLINE', 'PENDING', 'BLOCKED')),
    vpn_status          TEXT NOT NULL DEFAULT 'OFF'
                        CHECK (vpn_status IN ('OFF', 'CONNECTING', 'ACTIVE', 'FAILED', 'RESTRICTED', 'UNSUPPORTED')),
    direct_ok           BOOLEAN NOT NULL DEFAULT TRUE,
    last_seen_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. device_credentials
CREATE TABLE IF NOT EXISTS device_credentials (
    id                  TEXT PRIMARY KEY,
    device_id           TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    public_key_ed25519  TEXT NOT NULL,
    wg_public_key       TEXT NOT NULL,
    token_hash          TEXT NOT NULL,
    token_jti           TEXT NOT NULL UNIQUE,
    version             INTEGER NOT NULL DEFAULT 1,
    status              TEXT NOT NULL DEFAULT 'ACTIVE'
                        CHECK (status IN ('ACTIVE', 'ROTATED', 'REVOKED')),
    expires_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. device_capabilities
CREATE TABLE IF NOT EXISTS device_capabilities (
    id                      TEXT PRIMARY KEY,
    device_id               TEXT NOT NULL UNIQUE REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    has_vpn_service         BOOLEAN NOT NULL DEFAULT FALSE,
    supports_per_app_vpn    BOOLEAN NOT NULL DEFAULT FALSE,
    shared_uid_risk         BOOLEAN NOT NULL DEFAULT FALSE,
    has_gms                 BOOLEAN NOT NULL DEFAULT FALSE,
    is_device_owner         BOOLEAN NOT NULL DEFAULT FALSE,
    adb_wifi_supported      BOOLEAN NOT NULL DEFAULT FALSE,
    ethernet_available      BOOLEAN NOT NULL DEFAULT FALSE,
    firmware_notes          TEXT,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 20 (declarado antes por FK de device_heartbeats/vpn_peers/vpn_sessions/traffic_metrics/alerts): vpn_servers
CREATE TABLE IF NOT EXISTS vpn_servers (
    id                          TEXT PRIMARY KEY,
    name                        TEXT NOT NULL,
    provider                    TEXT NOT NULL,
    region                      TEXT NOT NULL DEFAULT 'BR-SP',
    city                        TEXT NOT NULL DEFAULT 'São Paulo',
    endpoint_host               TEXT NOT NULL,
    wg_port                     INTEGER NOT NULL DEFAULT 51820 CHECK (wg_port BETWEEN 1 AND 65535),
    public_key                  TEXT NOT NULL,
    subnet_cidr                 TEXT NOT NULL DEFAULT '10.90.1.0/24',
    nominal_capacity_devices    INTEGER NOT NULL DEFAULT 100 CHECK (nominal_capacity_devices > 0),
    measured_capacity_mbps      DOUBLE PRECISION NOT NULL DEFAULT 250,
    monthly_traffic_limit_gb    DOUBLE PRECISION NOT NULL DEFAULT 2000,
    operational_limit_percent   INTEGER NOT NULL DEFAULT 85 CHECK (operational_limit_percent BETWEEN 10 AND 100),
    active_devices_count        INTEGER NOT NULL DEFAULT 0 CHECK (active_devices_count >= 0),
    current_bandwidth_mbps      DOUBLE PRECISION NOT NULL DEFAULT 0,
    monthly_traffic_used_gb     DOUBLE PRECISION NOT NULL DEFAULT 0,
    latency_ms                  INTEGER NOT NULL DEFAULT 15 CHECK (latency_ms >= 0),
    health_status               TEXT NOT NULL DEFAULT 'HEALTHY'
                                CHECK (health_status IN ('HEALTHY', 'DEGRADED', 'OVERLOADED', 'OFFLINE')),
    access_policy_json          TEXT NOT NULL DEFAULT '{}',
    agent_key_hash              TEXT,
    priority                    INTEGER NOT NULL DEFAULT 100,
    enabled                     BOOLEAN NOT NULL DEFAULT TRUE,
    last_check_at               TIMESTAMPTZ,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. device_heartbeats
CREATE TABLE IF NOT EXISTS device_heartbeats (
    id              TEXT PRIMARY KEY,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    state           TEXT NOT NULL,
    is_playing      BOOLEAN NOT NULL DEFAULT FALSE,
    network_type    TEXT NOT NULL DEFAULT 'UNKNOWN',
    wifi_rssi       INTEGER,
    vpn_active      BOOLEAN NOT NULL DEFAULT FALSE,
    vpn_server_id   TEXT REFERENCES vpn_servers(id) ON DELETE SET NULL,
    ram_free_mb     INTEGER,
    storage_free_mb INTEGER,
    rx_bytes        BIGINT NOT NULL DEFAULT 0 CHECK (rx_bytes >= 0),
    tx_bytes        BIGINT NOT NULL DEFAULT 0 CHECK (tx_bytes >= 0),
    reported_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14 (declarado antes por FK de launcher_profiles/applications): branding_assets
CREATE TABLE IF NOT EXISTS branding_assets (
    id            TEXT PRIMARY KEY,
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    kind          TEXT NOT NULL CHECK (kind IN ('LOGO', 'BANNER', 'BACKGROUND', 'ICON')),
    filename      TEXT NOT NULL,
    mime_type     TEXT NOT NULL,
    size_bytes    BIGINT NOT NULL CHECK (size_bytes >= 0),
    sha256        TEXT NOT NULL,
    storage_path  TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. launcher_profiles
CREATE TABLE IF NOT EXISTS launcher_profiles (
    id                        TEXT PRIMARY KEY,
    tenant_id                 TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    scope                     TEXT NOT NULL DEFAULT 'TENANT_DEFAULT'
                              CHECK (scope IN ('TENANT_DEFAULT', 'GROUP', 'DEVICE')),
    target_id                 TEXT,
    name                      TEXT NOT NULL,
    version                   INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    parent_profile_id         TEXT REFERENCES launcher_profiles(id) ON DELETE SET NULL,
    display_brand             TEXT NOT NULL,
    primary_button_label      TEXT NOT NULL DEFAULT 'Assistir TV',
    tv_app_package            TEXT,
    show_common_apps_section  BOOLEAN NOT NULL DEFAULT TRUE,
    common_apps_json          TEXT NOT NULL DEFAULT '[]',
    theme_json                TEXT NOT NULL DEFAULT '{}',
    layout_json               TEXT NOT NULL DEFAULT '{}',
    banner_title              TEXT,
    banner_subtitle           TEXT,
    banner_image_asset_id     TEXT REFERENCES branding_assets(id) ON DELETE SET NULL,
    logo_asset_id             TEXT REFERENCES branding_assets(id) ON DELETE SET NULL,
    background_asset_id       TEXT REFERENCES branding_assets(id) ON DELETE SET NULL,
    support_contact           TEXT,
    is_active                 BOOLEAN NOT NULL DEFAULT TRUE,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. applications (tenant_id nullable para catálogo global master)
CREATE TABLE IF NOT EXISTS applications (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT REFERENCES tenants(id) ON DELETE RESTRICT,
    name                    TEXT NOT NULL,
    package_name            TEXT NOT NULL,
    category                TEXT NOT NULL CHECK (category IN ('COMMERCIAL_TV', 'LAUNCHER', 'UTILITY')),
    is_commercial           BOOLEAN NOT NULL DEFAULT TRUE,
    requires_extra_license  BOOLEAN NOT NULL DEFAULT FALSE,
    default_vpn_eligible    BOOLEAN NOT NULL DEFAULT FALSE,
    technical_profile_json  TEXT NOT NULL DEFAULT '{}',
    icon_asset_id           TEXT REFERENCES branding_assets(id) ON DELETE SET NULL,
    status                  TEXT NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('ACTIVE', 'DISABLED', 'ARCHIVED')),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. application_versions
CREATE TABLE IF NOT EXISTS application_versions (
    id                  TEXT PRIMARY KEY,
    application_id      TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    version_code        INTEGER NOT NULL CHECK (version_code >= 0),
    version_name        TEXT NOT NULL,
    cert_sha256         TEXT NOT NULL,
    file_sha256         TEXT NOT NULL,
    size_bytes          BIGINT NOT NULL CHECK (size_bytes >= 0),
    min_sdk             INTEGER NOT NULL DEFAULT 21,
    supported_abis_json TEXT NOT NULL DEFAULT '[]',
    permissions_json    TEXT NOT NULL DEFAULT '[]',
    channel             TEXT NOT NULL DEFAULT 'PRODUCTION'
                        CHECK (channel IN ('TEST', 'PRODUCTION')),
    rollout_percent     INTEGER NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 0 AND 100),
    storage_path        TEXT NOT NULL,
    risk_report_json    TEXT NOT NULL DEFAULT '{}',
    status              TEXT NOT NULL DEFAULT 'ACTIVE'
                        CHECK (status IN ('ACTIVE', 'DEPRECATED', 'BLOCKED')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. enrollment_tokens
CREATE TABLE IF NOT EXISTS enrollment_tokens (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    customer_id         TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    created_by_user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    token_hash          TEXT NOT NULL UNIQUE,
    profile_id          TEXT REFERENCES launcher_profiles(id) ON DELETE SET NULL,
    tv_app_id           TEXT REFERENCES applications(id) ON DELETE SET NULL,
    plan_type           TEXT NOT NULL DEFAULT 'MONTHLY'
                        CHECK (plan_type IN ('MONTHLY', 'ANNUAL', 'LIFETIME', 'TRIAL')),
    status              TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'USED', 'EXPIRED', 'REVOKED')),
    used_by_device_id   TEXT REFERENCES devices(id) ON DELETE SET NULL,
    expires_at          TIMESTAMPTZ NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. licenses
CREATE TABLE IF NOT EXISTS licenses (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id           TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    customer_id         TEXT REFERENCES customers(id) ON DELETE SET NULL,
    plan_type           TEXT NOT NULL CHECK (plan_type IN ('MONTHLY', 'ANNUAL', 'LIFETIME', 'TRIAL')),
    status              TEXT NOT NULL DEFAULT 'ACTIVE'
                        CHECK (status IN ('ACTIVE', 'SUSPENDED', 'EXPIRED', 'REVOKED')),
    starts_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at          TIMESTAMPTZ,
    offline_grace_hours INTEGER NOT NULL DEFAULT 72 CHECK (offline_grace_hours >= 0),
    credits_charged     INTEGER NOT NULL DEFAULT 1 CHECK (credits_charged >= 0),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. license_entitlements (vpn_authorized DEFAULT false)
CREATE TABLE IF NOT EXISTS license_entitlements (
    id              TEXT PRIMARY KEY,
    license_id      TEXT NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    application_id  TEXT NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
    is_primary_tv   BOOLEAN NOT NULL DEFAULT FALSE,
    vpn_authorized  BOOLEAN NOT NULL DEFAULT FALSE,
    status          TEXT NOT NULL DEFAULT 'ACTIVE'
                    CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. credit_transactions
CREATE TABLE IF NOT EXISTS credit_transactions (
    id               TEXT PRIMARY KEY,
    tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    actor_user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    idempotency_key  TEXT NOT NULL UNIQUE,
    type             TEXT NOT NULL
                     CHECK (type IN ('PURCHASE', 'GRANT', 'CONSUME_LICENSE', 'CONSUME_EXTRA_APP', 'REFUND', 'ADJUST')),
    amount           INTEGER NOT NULL,
    balance_before   INTEGER NOT NULL CHECK (balance_before >= 0),
    balance_after    INTEGER NOT NULL CHECK (balance_after >= 0),
    reference_type   TEXT,
    reference_id     TEXT,
    notes            TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. application_assignments
CREATE TABLE IF NOT EXISTS application_assignments (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id               TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    application_id          TEXT NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
    application_version_id  TEXT REFERENCES application_versions(id) ON DELETE SET NULL,
    role                    TEXT NOT NULL CHECK (role IN ('PRIMARY_TV', 'SECONDARY_COMMERCIAL', 'LAUNCHER')),
    status                  TEXT NOT NULL DEFAULT 'ASSIGNED'
                            CHECK (status IN ('ASSIGNED', 'INSTALLED', 'REPLACED', 'REMOVED')),
    assigned_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. protected_applications (lista imutável fora da VPN)
CREATE TABLE IF NOT EXISTS protected_applications (
    id            TEXT PRIMARY KEY,
    package_name  TEXT NOT NULL UNIQUE,
    display_name  TEXT NOT NULL,
    category      TEXT NOT NULL,
    reason        TEXT NOT NULL,
    immutable     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 19. vpn_app_policies
CREATE TABLE IF NOT EXISTS vpn_app_policies (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id               TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    application_id          TEXT NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
    package_name            TEXT NOT NULL,
    cert_sha256             TEXT NOT NULL,
    mode                    TEXT NOT NULL DEFAULT 'STRICT_ALLOWLIST_ON_DEMAND'
                            CHECK (mode = 'STRICT_ALLOWLIST_ON_DEMAND'),
    allowed_endpoints_json  TEXT NOT NULL DEFAULT '[]',
    diagnostic_profile_json TEXT NOT NULL DEFAULT '{}',
    policy_version          INTEGER NOT NULL DEFAULT 1 CHECK (policy_version >= 1),
    policy_signature        TEXT NOT NULL,
    enabled                 BOOLEAN NOT NULL DEFAULT TRUE,
    valid_until             TIMESTAMPTZ NOT NULL,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 21. vpn_peers
CREATE TABLE IF NOT EXISTS vpn_peers (
    id                 TEXT PRIMARY KEY,
    device_id          TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id          TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    vpn_server_id      TEXT NOT NULL REFERENCES vpn_servers(id) ON DELETE RESTRICT,
    client_public_key  TEXT NOT NULL,
    assigned_ip_v4     TEXT NOT NULL,
    assigned_ip_v6     TEXT NOT NULL,
    status             TEXT NOT NULL DEFAULT 'ACTIVE'
                       CHECK (status IN ('ACTIVE', 'REVOKED')),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at         TIMESTAMPTZ
);

-- 22. vpn_sessions
CREATE TABLE IF NOT EXISTS vpn_sessions (
    id                          TEXT PRIMARY KEY,
    device_id                   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id                   TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    vpn_server_id               TEXT NOT NULL REFERENCES vpn_servers(id) ON DELETE RESTRICT,
    vpn_peer_id                 TEXT NOT NULL REFERENCES vpn_peers(id) ON DELETE RESTRICT,
    trigger_reason              TEXT NOT NULL,
    started_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at                    TIMESTAMPTZ,
    end_reason                  TEXT,
    rx_bytes                    BIGINT NOT NULL DEFAULT 0 CHECK (rx_bytes >= 0),
    tx_bytes                    BIGINT NOT NULL DEFAULT 0 CHECK (tx_bytes >= 0),
    recovery_confirmed          BOOLEAN NOT NULL DEFAULT FALSE,
    unnecessary_activation_flag BOOLEAN NOT NULL DEFAULT FALSE
);

-- 23. connectivity_events
CREATE TABLE IF NOT EXISTS connectivity_events (
    id              TEXT PRIMARY KEY,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    previous_state  TEXT NOT NULL,
    new_state       TEXT NOT NULL,
    reason_code     TEXT NOT NULL,
    direct_ok       BOOLEAN NOT NULL DEFAULT TRUE,
    vpn_active      BOOLEAN NOT NULL DEFAULT FALSE,
    details_json    TEXT NOT NULL DEFAULT '{}',
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 24. network_diagnostics
CREATE TABLE IF NOT EXISTS network_diagnostics (
    id                TEXT PRIMARY KEY,
    device_id         TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    network_type      TEXT NOT NULL,
    dns_ok            BOOLEAN NOT NULL DEFAULT FALSE,
    internet_ok       BOOLEAN NOT NULL DEFAULT FALSE,
    tv_endpoint_ok    BOOLEAN NOT NULL DEFAULT FALSE,
    direct_latency_ms INTEGER,
    vpn_latency_ms    INTEGER,
    diagnosis_code    TEXT NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 25. traffic_metrics (distingue estritamente medido vs economia estimada)
CREATE TABLE IF NOT EXISTS traffic_metrics (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    vpn_server_id           TEXT REFERENCES vpn_servers(id) ON DELETE SET NULL,
    device_id               TEXT REFERENCES devices(id) ON DELETE CASCADE,
    period_bucket           TEXT NOT NULL,
    measured_vpn_rx_bytes   BIGINT NOT NULL DEFAULT 0 CHECK (measured_vpn_rx_bytes >= 0),
    measured_vpn_tx_bytes   BIGINT NOT NULL DEFAULT 0 CHECK (measured_vpn_tx_bytes >= 0),
    direct_sessions_count   INTEGER NOT NULL DEFAULT 0 CHECK (direct_sessions_count >= 0),
    vpn_sessions_count      INTEGER NOT NULL DEFAULT 0 CHECK (vpn_sessions_count >= 0),
    estimated_saved_bytes   BIGINT NOT NULL DEFAULT 0 CHECK (estimated_saved_bytes >= 0),
    is_estimate_saved       BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_estimate_saved = TRUE),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 26. installation_jobs
CREATE TABLE IF NOT EXISTS installation_jobs (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    customer_id         TEXT REFERENCES customers(id) ON DELETE SET NULL,
    device_id           TEXT REFERENCES devices(id) ON DELETE SET NULL,
    technician_user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    target_ip           TEXT NOT NULL,
    clean_mode          TEXT NOT NULL DEFAULT 'NONE'
                        CHECK (clean_mode IN ('NONE', 'FAST', 'DEEP', 'FACTORY_RESET')),
    status              TEXT NOT NULL DEFAULT 'QUEUED'
                        CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'RESUMED')),
    progress_percent    INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
    current_step        TEXT NOT NULL DEFAULT 'INIT',
    before_metrics_json TEXT NOT NULL DEFAULT '{}',
    after_metrics_json  TEXT NOT NULL DEFAULT '{}',
    report_json         TEXT NOT NULL DEFAULT '{}',
    started_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at         TIMESTAMPTZ
);

-- 27. update_jobs
CREATE TABLE IF NOT EXISTS update_jobs (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id           TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    application_id      TEXT NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
    target_version_id   TEXT NOT NULL REFERENCES application_versions(id) ON DELETE RESTRICT,
    channel             TEXT NOT NULL DEFAULT 'PRODUCTION'
                        CHECK (channel IN ('TEST', 'PRODUCTION')),
    status              TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'DOWNLOADING', 'VERIFIED', 'INSTALLED', 'FAILED', 'DEFERRED')),
    error_message       TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 28. remote_commands
CREATE TABLE IF NOT EXISTS remote_commands (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id           TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    issued_by_user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    command_type        TEXT NOT NULL,
    payload_json        TEXT NOT NULL DEFAULT '{}',
    nonce               TEXT NOT NULL UNIQUE,
    signature           TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'DELIVERED', 'EXECUTED', 'EXPIRED', 'REJECTED', 'FAILED')),
    result_json         TEXT,
    expires_at          TIMESTAMPTZ NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    executed_at         TIMESTAMPTZ
);

-- 29. alerts (tenant_id nullable para alertas de infra global)
CREATE TABLE IF NOT EXISTS alerts (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id           TEXT REFERENCES devices(id) ON DELETE SET NULL,
    vpn_server_id       TEXT REFERENCES vpn_servers(id) ON DELETE SET NULL,
    severity            TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    category            TEXT NOT NULL,
    fingerprint         TEXT NOT NULL,
    title               TEXT NOT NULL,
    message             TEXT NOT NULL,
    occurrence_count    INTEGER NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
    status              TEXT NOT NULL DEFAULT 'OPEN'
                        CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
    webhook_dispatched  BOOLEAN NOT NULL DEFAULT FALSE,
    first_seen_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 30. audit_logs
CREATE TABLE IF NOT EXISTS audit_logs (
    id                TEXT PRIMARY KEY,
    actor_user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
    actor_role        TEXT NOT NULL,
    target_tenant_id  TEXT REFERENCES tenants(id) ON DELETE SET NULL,
    action            TEXT NOT NULL,
    entity_type       TEXT NOT NULL,
    entity_id         TEXT,
    justification     TEXT,
    ip_address        TEXT,
    before_json       TEXT,
    after_json        TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 31. security_events
CREATE TABLE IF NOT EXISTS security_events (
    id             TEXT PRIMARY KEY,
    tenant_id      TEXT REFERENCES tenants(id) ON DELETE SET NULL,
    actor_user_id  TEXT REFERENCES users(id) ON DELETE SET NULL,
    device_id      TEXT REFERENCES devices(id) ON DELETE SET NULL,
    event_type     TEXT NOT NULL,
    severity       TEXT NOT NULL DEFAULT 'WARNING'
                   CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    ip_address     TEXT,
    details_json   TEXT NOT NULL DEFAULT '{}',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;
