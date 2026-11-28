# NewLauncher v2.0 — Arquitetura de Banco de Dados (31 Entidades Obrigatórias)

SGBD alvo de produção: **PostgreSQL 16** (migrations oficiais em `backend/migrations/`).
Execução local/testes sem Docker: adapter SQL compatível com `node:sqlite` (Node 26 nativo) mantendo exatamente as 31 tabelas, chaves estrangeiras, índices compostos liderados por `tenant_id` e transações atômicas.

## Regra Multi-Tenant (Inviolável)
- Toda tabela de negócio de revendedor possui `tenant_id TEXT NOT NULL REFERENCES tenants(id)`.
- Toda consulta de revendedor filtra `WHERE tenant_id = ?` extraído **exclusivamente do JWT validado** (nunca do body/query/header).
- Acesso cross-tenant de revendedor retorna **HTTP 404** (nunca 403) e registra `security_events`.
- Acesso cross-tenant de `super_admin` é permitido somente em rotas `/api/v1/master/*` e sempre gera `audit_logs`.

## Lista Completa das 31 Tabelas
1. `tenants` — id, slug, name, status (PENDING|ACTIVE|SUSPENDED|ARCHIVED), plan_type, created_at, updated_at
2. `users` — id, tenant_id (nullable apenas para super_admin), email (unique), password_hash, role (super_admin|reseller_owner|reseller_tech), mfa_secret, mfa_enabled, failed_attempts, locked_until, status, created_at
3. `reseller_profiles` — id, tenant_id (unique FK), brand_name, support_whatsapp, support_email, credit_balance, unit_price_cents, default_offline_grace_hours, created_at, updated_at
4. `customers` — id, tenant_id, name, phone, email, notes, status, created_at, updated_at
5. `devices` — id (NewLauncher Device ID UUID), tenant_id, customer_id, alias, model, manufacturer, android_version, api_level, firmware_build, abi, cpu_info, ram_mb, storage_total_mb, storage_free_mb, resolution, local_ip, current_launcher, launcher_version, tv_app_package, tv_app_version, online_status (ONLINE|PLAYING|OFFLINE|PENDING|BLOCKED), vpn_status (OFF|CONNECTING|ACTIVE|FAILED|RESTRICTED|UNSUPPORTED), direct_ok, last_seen_at, created_at, updated_at
6. `device_credentials` — id, device_id (FK), tenant_id, public_key_ed25519, wg_public_key, token_hash, token_jti, version, status (ACTIVE|ROTATED|REVOKED), expires_at, created_at
7. `device_capabilities` — id, device_id (unique FK), tenant_id, has_vpn_service, supports_per_app_vpn, shared_uid_risk, has_gms, is_device_owner, adb_wifi_supported, ethernet_available, firmware_notes, updated_at
8. `device_heartbeats` — id, device_id, tenant_id, state, is_playing, network_type, wifi_rssi, vpn_active, vpn_server_id, ram_free_mb, storage_free_mb, rx_bytes, tx_bytes, reported_at
9. `enrollment_tokens` — id, tenant_id, customer_id, created_by_user_id, token_hash (unique), profile_id, tv_app_id, status (PENDING|USED|EXPIRED|REVOKED), used_by_device_id, expires_at, created_at
10. `licenses` — id, tenant_id, device_id, customer_id, plan_type (MONTHLY|ANNUAL|LIFETIME|TRIAL), status (ACTIVE|SUSPENDED|EXPIRED|REVOKED), starts_at, expires_at, offline_grace_hours, credits_charged, created_at, updated_at
11. `license_entitlements` — id, license_id, tenant_id, application_id, is_primary_tv, vpn_authorized (DEFAULT false — só true com autorização explícita e app permitido!), status, created_at
12. `credit_transactions` — id, tenant_id, actor_user_id, idempotency_key (unique), type (PURCHASE|GRANT|CONSUME_LICENSE|CONSUME_EXTRA_APP|REFUND|ADJUST), amount, balance_before, balance_after, reference_type, reference_id, notes, created_at
13. `launcher_profiles` — id, tenant_id, scope (TENANT_DEFAULT|GROUP|DEVICE), target_id, name, version, display_brand, primary_button_label, tv_app_package, show_common_apps_section, common_apps_json, theme_json, layout_json, banner_title, banner_subtitle, banner_image_asset_id, logo_asset_id, background_asset_id, support_contact, is_active, created_at, updated_at
14. `branding_assets` — id, tenant_id, kind (LOGO|BANNER|BACKGROUND|ICON), filename, mime_type, size_bytes, sha256, storage_path, created_at
15. `applications` — id, tenant_id (nullable para catálogo global master), name, package_name, category (COMMERCIAL_TV|LAUNCHER|UTILITY), is_commercial, requires_extra_license, default_vpn_eligible, technical_profile_json, icon_asset_id, status, created_at, updated_at
16. `application_versions` — id, application_id, version_code, version_name, cert_sha256, file_sha256, size_bytes, min_sdk, supported_abis_json, permissions_json, channel (TEST|PRODUCTION), rollout_percent, storage_path, risk_report_json, status, created_at
17. `application_assignments` — id, tenant_id, device_id, application_id, application_version_id, role (PRIMARY_TV|SECONDARY_COMMERCIAL|LAUNCHER), status (ASSIGNED|INSTALLED|REPLACED|REMOVED), assigned_at, updated_at
18. `protected_applications` — id, package_name (unique), display_name, category, reason, immutable (true), created_at
19. `vpn_app_policies` — id, tenant_id, device_id, application_id, package_name, cert_sha256, mode (STRICT_ALLOWLIST_ON_DEMAND), allowed_endpoints_json, diagnostic_profile_json, policy_version, policy_signature, enabled, valid_until, updated_at
20. `vpn_servers` — id, name, provider, region, city, endpoint_host, wg_port, public_key, subnet_cidr, nominal_capacity_devices, measured_capacity_mbps, monthly_traffic_limit_gb, operational_limit_percent, active_devices_count, current_bandwidth_mbps, monthly_traffic_used_gb, latency_ms, health_status (HEALTHY|DEGRADED|OVERLOADED|OFFLINE), access_policy_json, priority, enabled, last_check_at, created_at
21. `vpn_peers` — id, device_id, tenant_id, vpn_server_id, client_public_key, assigned_ip_v4, assigned_ip_v6, status (ACTIVE|REVOKED), created_at, revoked_at
22. `vpn_sessions` — id, device_id, tenant_id, vpn_server_id, vpn_peer_id, trigger_reason, started_at, ended_at, end_reason, rx_bytes, tx_bytes, recovery_confirmed, unnecessary_activation_flag
23. `connectivity_events` — id, device_id, tenant_id, previous_state, new_state, reason_code, direct_ok, vpn_active, details_json, occurred_at
24. `network_diagnostics` — id, device_id, tenant_id, network_type, dns_ok, internet_ok, tv_endpoint_ok, direct_latency_ms, vpn_latency_ms, diagnosis_code, created_at
25. `traffic_metrics` — id, tenant_id, vpn_server_id, device_id, period_bucket, measured_vpn_rx_bytes, measured_vpn_tx_bytes, direct_sessions_count, vpn_sessions_count, estimated_saved_bytes, is_estimate_saved (true), updated_at
26. `installation_jobs` — id, tenant_id, customer_id, device_id, technician_user_id, target_ip, clean_mode (NONE|FAST|DEEP|FACTORY_RESET), status (QUEUED|RUNNING|COMPLETED|FAILED|RESUMED), progress_percent, current_step, before_metrics_json, after_metrics_json, report_json, started_at, finished_at
27. `update_jobs` — id, tenant_id, device_id, application_id, target_version_id, channel, status (PENDING|DOWNLOADING|VERIFIED|INSTALLED|FAILED|DEFERRED), error_message, created_at, updated_at
28. `remote_commands` — id, tenant_id, device_id, issued_by_user_id, command_type, payload_json, nonce (unique), signature, status (PENDING|DELIVERED|EXECUTED|EXPIRED|REJECTED|FAILED), result_json, expires_at, created_at, executed_at
29. `alerts` — id, tenant_id (nullable para infra global), device_id, vpn_server_id, severity (INFO|WARNING|CRITICAL), category, fingerprint, title, message, occurrence_count, status (OPEN|ACKNOWLEDGED|RESOLVED), webhook_dispatched, first_seen_at, last_seen_at
30. `audit_logs` — id, actor_user_id, actor_role, target_tenant_id, action, entity_type, entity_id, justification, ip_address, before_json, after_json, created_at
31. `security_events` — id, tenant_id, actor_user_id, device_id, event_type, severity, ip_address, details_json, created_at
