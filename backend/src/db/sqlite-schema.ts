// Schema SQLite 100% espelhado da Migration PostgreSQL 16 (exatamente as 31 entidades obrigatórias)
// Mantém PRAGMA foreign_keys = ON, constraints CHECK e índices compostos liderados por tenant_id

export const SQLITE_INIT_SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tenants (
    id          TEXT PRIMARY KEY,
    slug        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('PENDING', 'ACTIVE', 'SUSPENDED', 'ARCHIVED')),
    plan_type   TEXT NOT NULL DEFAULT 'STANDARD',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id                TEXT PRIMARY KEY,
    tenant_id         TEXT REFERENCES tenants(id) ON DELETE RESTRICT,
    home_tenant_id    TEXT REFERENCES tenants(id) ON DELETE SET NULL,
    email             TEXT NOT NULL UNIQUE,
    password_hash     TEXT NOT NULL,
    role              TEXT NOT NULL
                      CHECK (role IN ('super_admin', 'reseller_owner', 'reseller_tech')),
    mfa_secret        TEXT,
    mfa_enabled       INTEGER NOT NULL DEFAULT 0,
    failed_attempts   INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until      TEXT,
    status            TEXT NOT NULL DEFAULT 'ACTIVE'
                      CHECK (status IN ('ACTIVE', 'LOCKED', 'SUSPENDED', 'DISABLED')),
    token_state_json  TEXT NOT NULL DEFAULT '{"active_jtis":[],"revoked_jtis":[]}',
    created_at        TEXT NOT NULL,
    CHECK (
        (role = 'super_admin' AND tenant_id IS NULL) OR
        (role IN ('reseller_owner', 'reseller_tech') AND tenant_id IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS reseller_profiles (
    id                          TEXT PRIMARY KEY,
    tenant_id                   TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE RESTRICT,
    brand_name                  TEXT NOT NULL,
    support_whatsapp            TEXT,
    support_email               TEXT,
    credit_balance              INTEGER NOT NULL DEFAULT 0 CHECK (credit_balance >= 0),
    unit_price_cents            INTEGER NOT NULL DEFAULT 1500 CHECK (unit_price_cents >= 0),
    default_offline_grace_hours INTEGER NOT NULL DEFAULT 72 CHECK (default_offline_grace_hours >= 0),
    created_at                  TEXT NOT NULL,
    updated_at                  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
    id                 TEXT PRIMARY KEY,
    tenant_id          TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    name               TEXT NOT NULL,
    phone              TEXT,
    email              TEXT,
    notes              TEXT,
    quick_install_code TEXT,
    last_download_ip   TEXT,
    last_download_at   TEXT,
    status             TEXT NOT NULL DEFAULT 'ACTIVE'
                       CHECK (status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED')),
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);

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
    public_ip           TEXT,
    current_launcher    TEXT,
    launcher_version    TEXT,
    tv_app_package      TEXT,
    tv_app_version      TEXT,
    online_status       TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (online_status IN ('ONLINE', 'PLAYING', 'OFFLINE', 'PENDING', 'BLOCKED')),
    vpn_status          TEXT NOT NULL DEFAULT 'OFF'
                        CHECK (vpn_status IN ('OFF', 'CONNECTING', 'ACTIVE', 'FAILED', 'RESTRICTED', 'UNSUPPORTED')),
    direct_ok           INTEGER NOT NULL DEFAULT 1,
    last_seen_at        TEXT,
    visual_override     TEXT NOT NULL DEFAULT '{}',
    visual_override_updated_at TEXT,
    last_config_sync_at TEXT,
    tv_app_cert_sha256  TEXT,
    is_default_home     INTEGER,
    install_non_market_apps INTEGER,
    accessibility_enabled INTEGER NOT NULL DEFAULT 0,
    usage_stats_enabled INTEGER NOT NULL DEFAULT 0,
    quarantine_enabled  INTEGER NOT NULL DEFAULT 0,
    quarantined_packages_json TEXT NOT NULL DEFAULT '[]',
    quarantine_blocks_count INTEGER NOT NULL DEFAULT 0,
    dns_shield_enabled  INTEGER NOT NULL DEFAULT 0,
    storage_top_apps_json TEXT NOT NULL DEFAULT '[]',
    device_type         TEXT NOT NULL DEFAULT 'TV_BOX_LAUNCHER'
                        CHECK (device_type IN ('TV_BOX_LAUNCHER', 'FIRESTICK_VPN_ONLY')),
    vpn_operation_mode  TEXT NOT NULL DEFAULT 'AUTO_ON_BLOCK'
                        CHECK (vpn_operation_mode IN ('AUTO_ON_BLOCK', 'FIXED_24H')),
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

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
    expires_at          TEXT,
    created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_capabilities (
    id                      TEXT PRIMARY KEY,
    device_id               TEXT NOT NULL UNIQUE REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    has_vpn_service         INTEGER NOT NULL DEFAULT 0,
    supports_per_app_vpn    INTEGER NOT NULL DEFAULT 0,
    shared_uid_risk         INTEGER NOT NULL DEFAULT 0,
    has_gms                 INTEGER NOT NULL DEFAULT 0,
    is_device_owner         INTEGER NOT NULL DEFAULT 0,
    adb_wifi_supported      INTEGER NOT NULL DEFAULT 0,
    ethernet_available      INTEGER NOT NULL DEFAULT 0,
    firmware_notes          TEXT,
    updated_at              TEXT NOT NULL
);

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
    measured_capacity_mbps      REAL NOT NULL DEFAULT 250,
    monthly_traffic_limit_gb    REAL NOT NULL DEFAULT 2000,
    operational_limit_percent   INTEGER NOT NULL DEFAULT 85 CHECK (operational_limit_percent BETWEEN 10 AND 100),
    active_devices_count        INTEGER NOT NULL DEFAULT 0 CHECK (active_devices_count >= 0),
    current_bandwidth_mbps      REAL NOT NULL DEFAULT 0,
    monthly_traffic_used_gb     REAL NOT NULL DEFAULT 0,
    monthly_traffic_month       TEXT,
    latency_ms                  INTEGER NOT NULL DEFAULT 15 CHECK (latency_ms >= 0),
    health_status               TEXT NOT NULL DEFAULT 'HEALTHY'
                                CHECK (health_status IN ('HEALTHY', 'DEGRADED', 'OVERLOADED', 'OFFLINE')),
    access_policy_json          TEXT NOT NULL DEFAULT '{}',
    agent_key_hash              TEXT,
    priority                    INTEGER NOT NULL DEFAULT 100,
    enabled                     INTEGER NOT NULL DEFAULT 1,
    last_check_at               TEXT,
    created_at                  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_heartbeats (
    id              TEXT PRIMARY KEY,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    state           TEXT NOT NULL,
    is_playing      INTEGER NOT NULL DEFAULT 0,
    network_type    TEXT NOT NULL DEFAULT 'UNKNOWN',
    wifi_rssi       INTEGER,
    vpn_active      INTEGER NOT NULL DEFAULT 0,
    vpn_server_id   TEXT REFERENCES vpn_servers(id) ON DELETE SET NULL,
    ram_free_mb     INTEGER,
    storage_free_mb INTEGER,
    rx_bytes        INTEGER NOT NULL DEFAULT 0 CHECK (rx_bytes >= 0),
    tx_bytes        INTEGER NOT NULL DEFAULT 0 CHECK (tx_bytes >= 0),
    reported_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS branding_assets (
    id            TEXT PRIMARY KEY,
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    kind          TEXT NOT NULL CHECK (kind IN ('LOGO', 'BANNER', 'BACKGROUND', 'ICON')),
    filename      TEXT NOT NULL,
    mime_type     TEXT NOT NULL,
    size_bytes    INTEGER NOT NULL CHECK (size_bytes >= 0),
    sha256        TEXT NOT NULL,
    storage_path  TEXT NOT NULL,
    created_at    TEXT NOT NULL
);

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
    show_common_apps_section  INTEGER NOT NULL DEFAULT 1,
    common_apps_json          TEXT NOT NULL DEFAULT '[]',
    theme_json                TEXT NOT NULL DEFAULT '{}',
    layout_json               TEXT NOT NULL DEFAULT '{}',
    banner_title              TEXT,
    banner_subtitle           TEXT,
    banner_image_asset_id     TEXT REFERENCES branding_assets(id) ON DELETE SET NULL,
    logo_asset_id             TEXT REFERENCES branding_assets(id) ON DELETE SET NULL,
    background_asset_id       TEXT REFERENCES branding_assets(id) ON DELETE SET NULL,
    support_contact           TEXT,
    is_active                 INTEGER NOT NULL DEFAULT 1,
    created_at                TEXT NOT NULL,
    updated_at                TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT REFERENCES tenants(id) ON DELETE RESTRICT,
    name                    TEXT NOT NULL,
    package_name            TEXT NOT NULL,
    category                TEXT NOT NULL CHECK (category IN ('COMMERCIAL_TV', 'LAUNCHER', 'UTILITY')),
    is_commercial           INTEGER NOT NULL DEFAULT 1,
    requires_extra_license  INTEGER NOT NULL DEFAULT 0,
    default_vpn_eligible    INTEGER NOT NULL DEFAULT 0,
    technical_profile_json  TEXT NOT NULL DEFAULT '{}',
    icon_asset_id           TEXT REFERENCES branding_assets(id) ON DELETE SET NULL,
    status                  TEXT NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('ACTIVE', 'DISABLED', 'ARCHIVED')),
    created_at              TEXT NOT NULL,
    updated_at              TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS application_versions (
    id                  TEXT PRIMARY KEY,
    application_id      TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    version_code        INTEGER NOT NULL CHECK (version_code >= 0),
    version_name        TEXT NOT NULL,
    cert_sha256         TEXT NOT NULL,
    file_sha256         TEXT NOT NULL,
    size_bytes          INTEGER NOT NULL CHECK (size_bytes >= 0),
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
    created_at          TEXT NOT NULL
);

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
    expires_at          TEXT NOT NULL,
    created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS licenses (
    id                  TEXT PRIMARY KEY,
    tenant_id           TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id           TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    customer_id         TEXT REFERENCES customers(id) ON DELETE SET NULL,
    plan_type           TEXT NOT NULL CHECK (plan_type IN ('MONTHLY', 'ANNUAL', 'LIFETIME', 'TRIAL')),
    status              TEXT NOT NULL DEFAULT 'ACTIVE'
                        CHECK (status IN ('ACTIVE', 'SUSPENDED', 'EXPIRED', 'REVOKED')),
    starts_at           TEXT NOT NULL,
    expires_at          TEXT,
    offline_grace_hours INTEGER NOT NULL DEFAULT 72 CHECK (offline_grace_hours >= 0),
    credits_charged     INTEGER NOT NULL DEFAULT 1 CHECK (credits_charged >= 0),
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS license_entitlements (
    id              TEXT PRIMARY KEY,
    license_id      TEXT NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    application_id  TEXT NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
    is_primary_tv   INTEGER NOT NULL DEFAULT 0,
    vpn_authorized  INTEGER NOT NULL DEFAULT 0,
    status          TEXT NOT NULL DEFAULT 'ACTIVE'
                    CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),
    created_at      TEXT NOT NULL
);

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
    created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS application_assignments (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id               TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    application_id          TEXT NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
    application_version_id  TEXT REFERENCES application_versions(id) ON DELETE SET NULL,
    role                    TEXT NOT NULL CHECK (role IN ('PRIMARY_TV', 'SECONDARY_COMMERCIAL', 'LAUNCHER')),
    status                  TEXT NOT NULL DEFAULT 'ASSIGNED'
                            CHECK (status IN ('ASSIGNED', 'INSTALLED', 'REPLACED', 'REMOVED')),
    assigned_at             TEXT NOT NULL,
    updated_at              TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS protected_applications (
    id            TEXT PRIMARY KEY,
    package_name  TEXT NOT NULL UNIQUE,
    display_name  TEXT NOT NULL,
    category      TEXT NOT NULL,
    reason        TEXT NOT NULL,
    immutable     INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL
);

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
    enabled                 INTEGER NOT NULL DEFAULT 1,
    valid_until             TEXT NOT NULL,
    updated_at              TEXT NOT NULL
);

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
    created_at         TEXT NOT NULL,
    revoked_at         TEXT
);

CREATE TABLE IF NOT EXISTS vpn_sessions (
    id                          TEXT PRIMARY KEY,
    device_id                   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id                   TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    vpn_server_id               TEXT NOT NULL REFERENCES vpn_servers(id) ON DELETE RESTRICT,
    vpn_peer_id                 TEXT NOT NULL REFERENCES vpn_peers(id) ON DELETE RESTRICT,
    trigger_reason              TEXT NOT NULL,
    started_at                  TEXT NOT NULL,
    ended_at                    TEXT,
    end_reason                  TEXT,
    rx_bytes                    INTEGER NOT NULL DEFAULT 0 CHECK (rx_bytes >= 0),
    tx_bytes                    INTEGER NOT NULL DEFAULT 0 CHECK (tx_bytes >= 0),
    recovery_confirmed          INTEGER NOT NULL DEFAULT 0,
    unnecessary_activation_flag INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS connectivity_events (
    id              TEXT PRIMARY KEY,
    device_id       TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    previous_state  TEXT NOT NULL,
    new_state       TEXT NOT NULL,
    reason_code     TEXT NOT NULL,
    direct_ok       INTEGER NOT NULL DEFAULT 1,
    vpn_active      INTEGER NOT NULL DEFAULT 0,
    details_json    TEXT NOT NULL DEFAULT '{}',
    occurred_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS network_diagnostics (
    id                TEXT PRIMARY KEY,
    device_id         TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    network_type      TEXT NOT NULL,
    dns_ok            INTEGER NOT NULL DEFAULT 0,
    internet_ok       INTEGER NOT NULL DEFAULT 0,
    tv_endpoint_ok    INTEGER NOT NULL DEFAULT 0,
    direct_latency_ms INTEGER,
    vpn_latency_ms    INTEGER,
    diagnosis_code    TEXT NOT NULL,
    created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS traffic_metrics (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    vpn_server_id           TEXT REFERENCES vpn_servers(id) ON DELETE SET NULL,
    device_id               TEXT REFERENCES devices(id) ON DELETE CASCADE,
    period_bucket           TEXT NOT NULL,
    measured_vpn_rx_bytes   INTEGER NOT NULL DEFAULT 0 CHECK (measured_vpn_rx_bytes >= 0),
    measured_vpn_tx_bytes   INTEGER NOT NULL DEFAULT 0 CHECK (measured_vpn_tx_bytes >= 0),
    direct_sessions_count   INTEGER NOT NULL DEFAULT 0 CHECK (direct_sessions_count >= 0),
    vpn_sessions_count      INTEGER NOT NULL DEFAULT 0 CHECK (vpn_sessions_count >= 0),
    estimated_saved_bytes   INTEGER NOT NULL DEFAULT 0 CHECK (estimated_saved_bytes >= 0),
    is_estimate_saved       INTEGER NOT NULL DEFAULT 1 CHECK (is_estimate_saved = 1),
    updated_at              TEXT NOT NULL
);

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
    started_at          TEXT NOT NULL,
    finished_at         TEXT
);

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
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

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
    expires_at          TEXT NOT NULL,
    created_at          TEXT NOT NULL,
    executed_at         TEXT
);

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
    webhook_dispatched  INTEGER NOT NULL DEFAULT 0,
    first_seen_at       TEXT NOT NULL,
    last_seen_at        TEXT NOT NULL
);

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
    created_at        TEXT NOT NULL
);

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
    created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_diagnostic_snapshots (
    id            TEXT PRIMARY KEY,
    tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id     TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    triggered_by  TEXT NOT NULL DEFAULT 'REMOTE_COMMAND',
    payload_json  TEXT NOT NULL DEFAULT '{}',
    summary_json  TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT NOT NULL
);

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
    control_capable         INTEGER NOT NULL DEFAULT 0,
    expires_at              TEXT NOT NULL,
    last_device_ping_at     TEXT,
    last_operator_ping_at   TEXT,
    started_at              TEXT,
    ended_at                TEXT,
    end_reason              TEXT,
    created_at              TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_help_requests (
    id                      TEXT PRIMARY KEY,
    tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    device_id               TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    customer_id             TEXT REFERENCES customers(id) ON DELETE SET NULL,
    status                  TEXT NOT NULL DEFAULT 'OPEN'
                            CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED')),
    reason                  TEXT,
    auto_repair_attempted   INTEGER NOT NULL DEFAULT 0,
    auto_repair_resolved    INTEGER NOT NULL DEFAULT 0,
    auto_repair_steps_json  TEXT NOT NULL DEFAULT '[]',
    diagnostics_snapshot_id TEXT REFERENCES device_diagnostic_snapshots(id) ON DELETE SET NULL,
    resolved_by_user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
    resolved_note           TEXT,
    created_at              TEXT NOT NULL,
    updated_at              TEXT NOT NULL,
    resolved_at             TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_tenant_role ON users (tenant_id, role);
CREATE INDEX IF NOT EXISTS idx_users_home_tenant_id ON users (home_tenant_id) WHERE home_tenant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_tenant_status ON customers (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_devices_tenant_status ON devices (tenant_id, online_status, vpn_status);
CREATE INDEX IF NOT EXISTS idx_devices_tenant_customer ON devices (tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_device_credentials_tenant_device ON device_credentials (tenant_id, device_id, status);
CREATE INDEX IF NOT EXISTS idx_device_heartbeats_tenant_device ON device_heartbeats (tenant_id, device_id, reported_at DESC);
CREATE INDEX IF NOT EXISTS idx_enrollment_tokens_tenant_status ON enrollment_tokens (tenant_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_licenses_tenant_device ON licenses (tenant_id, device_id, status);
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
CREATE INDEX IF NOT EXISTS idx_vpn_sessions_tenant_device ON vpn_sessions (tenant_id, device_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_connectivity_events_tenant_device ON connectivity_events (tenant_id, device_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_network_diagnostics_tenant_device ON network_diagnostics (tenant_id, device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_traffic_metrics_tenant_bucket ON traffic_metrics (tenant_id, period_bucket, vpn_server_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_traffic_metrics_vpn_bucket ON traffic_metrics (tenant_id, vpn_server_id, device_id, period_bucket) WHERE vpn_server_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_traffic_metrics_direct_bucket ON traffic_metrics (tenant_id, device_id, period_bucket) WHERE vpn_server_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_installation_jobs_tenant_status ON installation_jobs (tenant_id, status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_update_jobs_tenant_device ON update_jobs (tenant_id, device_id, status);
CREATE INDEX IF NOT EXISTS idx_remote_commands_tenant_device ON remote_commands (tenant_id, device_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_alerts_tenant_fingerprint ON alerts (tenant_id, fingerprint, status);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target_tenant ON audit_logs (target_tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_tenant_type ON security_events (tenant_id, event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_devices_tenant_visual_override ON devices (tenant_id, visual_override_updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_diagnostic_snapshots_tenant_device ON device_diagnostic_snapshots (tenant_id, device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_remote_assist_sessions_tenant_device ON remote_assist_sessions (tenant_id, device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_remote_assist_sessions_status_expires ON remote_assist_sessions (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_device_help_requests_tenant_status ON device_help_requests (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_help_requests_tenant_device ON device_help_requests (tenant_id, device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_devices_tenant_device_type ON devices (tenant_id, device_type);
`;
