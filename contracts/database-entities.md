# NewLauncher — Arquitetura de Banco de Dados (39 Entidades · PostgreSQL 16 + `FORCE RLS`)

> **Auditado contra `backend/migrations/001`..`010` e `backend/src/db/{sqlite-schema,migrate,adapter}.ts` (release `v5.1.0`).**

SGBD de produção: **PostgreSQL 16** (migrations idempotentes `001_init_schema.sql` até `010_v510_help_requests_and_downloader.sql` em `backend/migrations/`).  
Execução local/testes sem Docker: adaptador dual `SqliteAdapter` (`node:sqlite`, Node `>= 22`) mantendo exatamente as mesmas **39 tabelas**, chaves estrangeiras (`TEXT`), índices compostos liderados por `tenant_id` e transações atômicas.

---

## Regra Multi-Tenant (Inviolável)
- Toda tabela de negócio de revendedor possui `tenant_id TEXT NOT NULL REFERENCES tenants(id)` (ou `nullable` em tabelas híbridas controladas por política explícita).
- No PostgreSQL 16, **32 das 39 tabelas** possuem **`ENABLE ROW LEVEL SECURITY`** e **`FORCE ROW LEVEL SECURITY`** (impedindo bypass inclusive pelo owner do schema), usando `nl_is_super_admin()` e `nl_current_tenant_id()` propagados por `AsyncLocalStorage` no `PostgresAdapter`.
- Toda consulta de revendedor filtra `WHERE tenant_id = ?` extraído **exclusivamente do JWT validado** (nunca do body/query/header).
- Acesso cross-tenant de revendedor retorna **HTTP `404`** (`findTenantResourceOr404`, nunca `403`) e registra `CROSS_TENANT_ACCESS_ATTEMPT` em `security_events`.
- Acesso cross-tenant de `super_admin` é permitido somente em rotas `/api/v1/master/*` e sempre gera `audit_logs`.

---

## Migrations Oficiais (`backend/migrations/`)
1. `001_init_schema.sql` — 31 tabelas base, constraints e FKs.
2. `002_rls_and_indexes.sql` — índices compostos liderados por `tenant_id`, funções `nl_is_super_admin()` / `nl_current_tenant_id()` e `ENABLE + FORCE ROW LEVEL SECURITY` em 22 tabelas multi-tenant + 3 híbridas (`applications`, `alerts`, `security_events`).
3. `003_seed_protected_apps.sql` — seed imutável dos **127 aplicativos protegidos** fora da VPN (`schema_version 2.3.0`).
4. `004_commercial_v3.sql` — colunas de Plano Fixo / PIX em `tenants`, vencimento/AES-256-GCM/`pix_cent_code` em `customers`, trava/mensagem direta em `devices`, `short_code_hash` em `enrollment_tokens` e **32ª tabela `pix_payments`** (`FORCE RLS`).
5. `005_monetization_ai_v4.sql` — colunas de cotas da 1ª montagem, `change_credits` e IA GPT-6 Luna em `tenants`, mais **4 tabelas**: `platform_monetization_settings` (singleton), `reseller_upgrade_orders` (`FORCE RLS`), `reseller_quota_ledger` (`FORCE RLS`) e `ai_usage_logs` (`FORCE RLS`).
6. `006_customer_quick_link_v41.sql` — coluna `customers.quick_install_code` + índice único parcial para link rápido `nossacidade.site/CODIGO`.
7. `007_device_ip_and_download_tracking_v41.sql` — `devices.public_ip`, `customers.last_download_ip` e `customers.last_download_at` para rastreamento de downloads `/b/:codigo`.
8. `008_device_visual_override_and_diagnostics.sql` — adiciona 6 colunas em `devices` (`visual_override JSONB NOT NULL DEFAULT '{}'::jsonb`, `visual_override_updated_at`, `last_config_sync_at`, `tv_app_cert_sha256`, `is_default_home`, `install_non_market_apps`), índice parcial `idx_devices_tenant_visual_override` e a **37ª tabela `device_diagnostic_snapshots`** com **`ENABLE + FORCE ROW LEVEL SECURITY`**.
9. `009_v500_shield_and_remote_assist.sql` — adiciona 7 colunas de blindagem/armazenamento em `devices` (`accessibility_enabled`, `usage_stats_enabled`, `quarantine_enabled`, `quarantined_packages_json`, `quarantine_blocks_count`, `dns_shield_enabled`, `storage_top_apps_json`) e a **38ª tabela `remote_assist_sessions`** (todas PKs/FKs `TEXT`) com **`ENABLE + FORCE ROW LEVEL SECURITY`**.
10. `010_v510_help_requests_and_downloader.sql` — adiciona coluna `downloader_short_code TEXT` em `platform_monetization_settings` (tabela singleton global) e cria a **39ª tabela `device_help_requests`** (todas PKs/FKs `TEXT`, ZERO `UUID`) com índices liderados por `tenant_id` e **`ENABLE + FORCE ROW LEVEL SECURITY`** (**32ª tabela com `FORCE RLS`**).

---

## Lista Completa das 39 Tabelas

### Bloco Base (`001_init_schema.sql` — 31 tabelas)
1. `tenants` *(Global)* — id, slug, name, status (`PENDING|ACTIVE|SUSPENDED|ARCHIVED`), plan_type, billing_mode (`TRIAL|FIXED_PLAN|CREDITS`), plan_name, plan_price_brl, max_clients, plan_activated_at, plan_expires_at, pix_config_json, change_credits, cotas `free_{image,app,pix}_quota_{total,used}`, campos `ai_*`, created_at, updated_at
2. `users` *(Global / `tenant_id` nullable)* — id, tenant_id, email (unique), password_hash, role (`super_admin|reseller_owner|reseller_tech`), mfa_secret, mfa_enabled, failed_attempts, locked_until, status, token_state_json, created_at
3. `reseller_profiles` *(`FORCE RLS`)* — id, tenant_id (unique FK), brand_name, support_whatsapp, support_email, credit_balance, unit_price_cents, default_offline_grace_hours, created_at, updated_at
4. `customers` *(`FORCE RLS`)* — id, tenant_id, name, phone, email, notes, status, billing_due_day, next_due_date, monthly_price_brl, show_due_date_on_tv, tv_username, tv_password_enc (AES-256-GCM), protected_doc_enc (AES-256-GCM), auto_lock_on_overdue, pix_cent_code (`1..99`), quick_install_code, last_download_ip, last_download_at, created_at, updated_at
5. `devices` *(`FORCE RLS`)* — id (UUID), tenant_id, customer_id, alias, model, manufacturer, android_version, api_level, firmware_build, abi, cpu_info, ram_mb, storage_total_mb, storage_free_mb, resolution, local_ip, public_ip, current_launcher, launcher_version, tv_app_package, tv_app_version, tv_app_cert_sha256, is_default_home, install_non_market_apps, online_status (`ONLINE|PLAYING|OFFLINE|PENDING|BLOCKED`), vpn_status (`OFF|CONNECTING|ACTIVE|FAILED|RESTRICTED|UNSUPPORTED`), direct_ok, launcher_locked, lock_message, locked_at, direct_message_json, visual_override (JSONB), visual_override_updated_at, last_config_sync_at, last_seen_at, created_at, updated_at
6. `device_credentials` *(`FORCE RLS`)* — id, device_id (FK), tenant_id, public_key_ed25519, wg_public_key, token_hash, token_jti, version, status (`ACTIVE|ROTATED|REVOKED`), expires_at, created_at
7. `device_capabilities` *(`FORCE RLS`)* — id, device_id (unique FK), tenant_id, has_vpn_service, supports_per_app_vpn, shared_uid_risk, has_gms, is_device_owner, adb_wifi_supported, ethernet_available, firmware_notes, updated_at
8. `device_heartbeats` *(`FORCE RLS`)* — id, device_id, tenant_id, state, is_playing, network_type, wifi_rssi, vpn_active, vpn_server_id, ram_free_mb, storage_free_mb, rx_bytes, tx_bytes, reported_at
9. `enrollment_tokens` *(`FORCE RLS`)* — id, tenant_id, customer_id, created_by_user_id, token_hash (unique), short_code_hash (unique parcial), profile_id, tv_app_id, status (`PENDING|USED|EXPIRED|REVOKED`), used_by_device_id, expires_at, created_at
10. `licenses` *(`FORCE RLS`)* — id, tenant_id, device_id, customer_id, plan_type (`MONTHLY|ANNUAL|LIFETIME|TRIAL`), status (`ACTIVE|SUSPENDED|EXPIRED|REVOKED`), starts_at, expires_at, offline_grace_hours, credits_charged, created_at, updated_at
11. `license_entitlements` *(`FORCE RLS`)* — id, license_id, tenant_id, application_id, is_primary_tv, vpn_authorized (`DEFAULT false`), status, created_at
12. `credit_transactions` *(`FORCE RLS`)* — id, tenant_id, actor_user_id, idempotency_key (unique), type (`PURCHASE|GRANT|CONSUME_LICENSE|CONSUME_EXTRA_APP|REFUND|ADJUST`), amount, balance_before, balance_after, reference_type, reference_id, notes, created_at
13. `launcher_profiles` *(`FORCE RLS`)* — id, tenant_id, scope (`TENANT_DEFAULT|GROUP|DEVICE`), target_id, name, version, parent_profile_id, display_brand, primary_button_label, tv_app_package, show_common_apps_section, common_apps_json, theme_json, layout_json, banner_title, banner_subtitle, banner_image_asset_id, logo_asset_id, background_asset_id, support_contact, is_active, created_at, updated_at
14. `branding_assets` *(`FORCE RLS`)* — id, tenant_id, kind (`LOGO|BANNER|BACKGROUND|ICON`), filename, mime_type, size_bytes, sha256, storage_path, created_at
15. `applications` *(`FORCE RLS` híbrida — `tenant_id` nullable)* — id, tenant_id, name, package_name, category (`COMMERCIAL_TV|LAUNCHER|UTILITY`), is_commercial, requires_extra_license, default_vpn_eligible, technical_profile_json, icon_asset_id, status, created_at, updated_at
16. `application_versions` *(Vinculada a `applications`)* — id, application_id, version_code, version_name, cert_sha256, file_sha256, size_bytes, min_sdk, supported_abis_json, permissions_json, channel (`TEST|PRODUCTION`), rollout_percent, storage_path, risk_report_json, status, created_at
17. `application_assignments` *(`FORCE RLS`)* — id, tenant_id, device_id, application_id, application_version_id, role (`PRIMARY_TV|SECONDARY_COMMERCIAL|LAUNCHER`), status (`ASSIGNED|INSTALLED|REPLACED|REMOVED`), assigned_at, updated_at
18. `protected_applications` *(Global Imutável)* — id, package_name (unique), display_name, category, reason, immutable (`true`), created_at (**127 pacotes** de `003_seed_protected_apps.sql`)
19. `vpn_app_policies` *(`FORCE RLS`)* — id, tenant_id, device_id, application_id, package_name, cert_sha256, mode (`STRICT_ALLOWLIST_ON_DEMAND`), allowed_endpoints_json, diagnostic_profile_json, policy_version, policy_signature, enabled, valid_until, updated_at
20. `vpn_servers` *(Global Master)* — id, name, provider, region, city, endpoint_host, wg_port, public_key, subnet_cidr, nominal_capacity_devices, measured_capacity_mbps, monthly_traffic_limit_gb, operational_limit_percent, active_devices_count, current_bandwidth_mbps, monthly_traffic_used_gb, latency_ms, health_status (`HEALTHY|DEGRADED|OVERLOADED|OFFLINE`), access_policy_json, agent_key_hash, priority, enabled, last_check_at, created_at
21. `vpn_peers` *(`FORCE RLS`)* — id, device_id, tenant_id, vpn_server_id, client_public_key, assigned_ip_v4, assigned_ip_v6, status (`ACTIVE|REVOKED`), created_at, revoked_at
22. `vpn_sessions` *(`FORCE RLS`)* — id, device_id, tenant_id, vpn_server_id, vpn_peer_id, trigger_reason, started_at, ended_at, end_reason, rx_bytes, tx_bytes, recovery_confirmed, unnecessary_activation_flag
23. `connectivity_events` *(`FORCE RLS`)* — id, device_id, tenant_id, previous_state, new_state, reason_code, direct_ok, vpn_active, details_json, occurred_at
24. `network_diagnostics` *(`FORCE RLS`)* — id, device_id, tenant_id, network_type, dns_ok, internet_ok, tv_endpoint_ok, direct_latency_ms, vpn_latency_ms, diagnosis_code, created_at
25. `traffic_metrics` *(`FORCE RLS`)* — id, tenant_id, vpn_server_id, device_id, period_bucket, measured_vpn_rx_bytes, measured_vpn_tx_bytes, direct_sessions_count, vpn_sessions_count, estimated_saved_bytes, is_estimate_saved (`true`), updated_at
26. `installation_jobs` *(`FORCE RLS`)* — id, tenant_id, customer_id, device_id, technician_user_id, target_ip, clean_mode (`NONE|FAST|DEEP|FACTORY_RESET`), status (`QUEUED|RUNNING|COMPLETED|FAILED|RESUMED`), progress_percent, current_step, before_metrics_json, after_metrics_json, report_json, started_at, finished_at
27. `update_jobs` *(`FORCE RLS`)* — id, tenant_id, device_id, application_id, target_version_id, channel, status (`PENDING|DOWNLOADING|VERIFIED|INSTALLED|FAILED|DEFERRED`), error_message, created_at, updated_at
28. `remote_commands` *(`FORCE RLS`)* — id, tenant_id, device_id, issued_by_user_id, command_type (catálogo fechado de **27 comandos**, incluindo #22..#27 da v5.0.0), payload_json, nonce (unique), signature, status (`PENDING|DELIVERED|EXECUTED|EXPIRED|REJECTED|FAILED`), result_json, expires_at, created_at, executed_at
29. `alerts` *(`FORCE RLS` híbrida)* — id, tenant_id (nullable), device_id, vpn_server_id, severity (`INFO|WARNING|CRITICAL`), category, fingerprint, title, message, occurrence_count, status (`OPEN|ACKNOWLEDGED|RESOLVED`), webhook_dispatched, first_seen_at, last_seen_at
30. `audit_logs` *(Global Master)* — id, actor_user_id, actor_role, target_tenant_id, action, entity_type, entity_id, justification, ip_address, before_json, after_json, created_at
31. `security_events` *(`FORCE RLS` híbrida)* — id, tenant_id, actor_user_id, device_id, event_type, severity, ip_address, details_json, created_at

### Bloco Comercial v3 (`004_commercial_v3.sql` — +1 tabela)
32. `pix_payments` *(`FORCE RLS`)* — id, tenant_id, customer_id, device_id, txid, amount_brl, pix_key, brcode_payload, status (`PENDING|PAID|CANCELLED`), source (`DIRECT_KEY|WEBHOOK|MANUAL_CONFIRM`), payer_name, paid_at, created_at

### Bloco Monetização Sob Demanda & IA GPT-6 Luna v4 (`005_monetization_ai_v4.sql` — +4 tabelas)
33. `platform_monetization_settings` *(Global Master — singleton `id = 'default'`)* — parâmetros de trial, preços de plano/créditos/expansão, chave PIX Master + webhook token, provedor/modelo IA (`openai`/`openrouter`, default `gpt-6-luna`), `ai_api_key_enc` (AES-256-GCM), `ai_api_key_mask` e `downloader_short_code` (`TEXT` — v5.1.0, fallback `env.DOWNLOADER_SHORT_CODE`)
34. `reseller_upgrade_orders` *(`FORCE RLS`)* — id, tenant_id, created_by_user_id, item_code (`ACTIVATE_PLAN_100|CHANGE_CREDITS_1|CHANGE_CREDITS_3|CHANGE_CREDITS_6|AI_30_DAYS|EXTRA_100_CLIENTS`), item_label, base_amount_brl, unique_cents (`1..99`), amount_brl, txid (unique), pix_key, brcode_payload, status (`PENDING|PAID|EXPIRED|CANCELLED`), payment_source (`WEBHOOK|MANUAL_MASTER`), payer_name, confirmed_by_user_id, expires_at, paid_at, created_at, updated_at
35. `reseller_quota_ledger` *(`FORCE RLS`)* — id, tenant_id, actor_user_id, event_type, resource_type, delta_credits, credits_after, reference_order_id, notes, metadata_json, created_at
36. `ai_usage_logs` *(`FORCE RLS`)* — id, tenant_id, actor_user_id, provider, model, input_mode (`PHOTO|VOICE_TEXT|AUDIO_TRANSCRIBE|TEST_CONNECTION`), extracted_count, prompt_tokens, completion_tokens, total_tokens, estimated_cost_brl, success, error_message, created_at

### Bloco Personalização Individual & Raio-X Remoto v4.4.0 (`008_device_visual_override_and_diagnostics.sql` — +1 tabela)
37. `device_diagnostic_snapshots` *(`FORCE RLS`)* — id (UUID), tenant_id (FK `tenants`), device_id (FK `devices`, `ON DELETE CASCADE`), triggered_by (`REMOTE_COMMAND|...`), payload_json (JSONB com telemetria completa do Raio-X Remoto: rede, velocidade, RAM/disco reais/spoofed, apps de terceiros, parasitas, `firmware_compromise_signals` e ring buffer `recent_events`), summary_json (JSONB com `health_score`, `overall_status`, `whatsapp_summary_text` e `issues[]`), created_at (retenção de até 20 snapshots por dispositivo; índice `(tenant_id, device_id, created_at DESC)`)

### Bloco Blindagem v5.0.0 & Acesso Remoto Visual (`009_v500_shield_and_remote_assist.sql` — +1 tabela)
38. `remote_assist_sessions` *(`FORCE RLS`)* — id (`TEXT`), tenant_id (`TEXT` FK `tenants`), device_id (`TEXT` FK `devices`, `ON DELETE CASCADE`), created_by_user_id (`TEXT` FK `users`), session_token_hash (`TEXT`, SHA-256 hex), status (`PENDING_CONSENT|ACTIVE|ENDED|EXPIRED|DENIED`), mode (`VIEW_AND_CONTROL|VIEW_ONLY`), control_capable (`BOOLEAN`), expires_at, last_device_ping_at, last_operator_ping_at, started_at, ended_at, end_reason, created_at (índices `(tenant_id, device_id, created_at DESC)` e `(status, expires_at)` — frames JPEG trafegam 100% em RAM via WebSocket RFC 6455 ou fallback HTTPS, zero escrita em DB/disco)

### Bloco Facilidade Máxima v5.1.0 (`010_v510_help_requests_and_downloader.sql` — +1 tabela)
39. `device_help_requests` *(`FORCE RLS`)* — id (`TEXT`), tenant_id (`TEXT` FK `tenants` `ON DELETE RESTRICT`), device_id (`TEXT` FK `devices` `ON DELETE CASCADE`), customer_id (`TEXT` FK `customers` `ON DELETE SET NULL`), status (`OPEN|IN_PROGRESS|RESOLVED`), reason (`TEXT`), auto_repair_attempted (`BOOLEAN`), auto_repair_resolved (`BOOLEAN`), auto_repair_steps_json (`TEXT`), diagnostics_snapshot_id (`TEXT` FK `device_diagnostic_snapshots` `ON DELETE SET NULL`), resolved_by_user_id (`TEXT` FK `users` `ON DELETE SET NULL`), resolved_note (`TEXT`), created_at, updated_at, resolved_at (índices `(tenant_id, status, created_at DESC)` e `(tenant_id, device_id, created_at DESC)`)
