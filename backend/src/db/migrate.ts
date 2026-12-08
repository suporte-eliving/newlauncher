import fs from 'node:fs';
import path from 'node:path';
import type pg from 'pg';

export interface SqliteRawDb {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: unknown[]): Record<string, unknown>[];
  };
}

const PG_MIGRATION_FILES = [
  '001_init_schema.sql',
  '002_rls_and_indexes.sql',
  '003_seed_protected_apps.sql',
  '004_commercial_v3.sql',
  '005_monetization_ai_v4.sql',
  '006_customer_quick_link_v41.sql',
  '007_device_ip_and_download_tracking_v41.sql',
  '008_device_visual_override_and_diagnostics.sql',
  '009_v500_shield_and_remote_assist.sql',
  '010_v510_help_requests_and_downloader.sql',
  '011_firevpn_device_type.sql',
  '012_crm_sync_integration.sql',
  '013_super_admin_own_tenant.sql',
  '014_traffic_metrics_accuracy.sql',
] as const;

/**
 * Executa todas as migrations oficiais PostgreSQL 16 (001..014) de forma 100% idempotente,
 * garantindo compatibilidade tanto com bancos novos quanto com bancos PG16 já em produção.
 */
export async function runPostgresMigrations(
  client: pg.PoolClient,
  migrationsDir: string,
): Promise<void> {
  for (const file of PG_MIGRATION_FILES) {
    const fullPath = path.join(migrationsDir, file);
    if (fs.existsSync(fullPath)) {
      const sql = fs.readFileSync(fullPath, 'utf8');
      await client.query(sql);
    }
  }
}

function addSqliteColumnIfMissing(
  db: SqliteRawDb,
  table: string,
  column: string,
  definition: string,
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  const exists = cols.some((c) => String(c.name).toLowerCase() === column.toLowerCase());
  if (!exists) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Aplica a Migration 004 (Commercial v3.0) de forma 100% idempotente em bancos SQLite
 * novos ou já existentes usando inspeção `PRAGMA table_info`.
 */
export function runSqliteCommercialV3Migration(db: SqliteRawDb): void {
  // 1. tenants
  addSqliteColumnIfMissing(db, 'tenants', 'billing_mode', "TEXT NOT NULL DEFAULT 'FIXED_PLAN'");
  addSqliteColumnIfMissing(
    db,
    'tenants',
    'plan_name',
    "TEXT NOT NULL DEFAULT 'Plano Fixo 100 Clientes'",
  );
  addSqliteColumnIfMissing(db, 'tenants', 'plan_price_brl', 'REAL NOT NULL DEFAULT 100');
  addSqliteColumnIfMissing(db, 'tenants', 'max_clients', 'INTEGER NOT NULL DEFAULT 100');
  addSqliteColumnIfMissing(db, 'tenants', 'plan_expires_at', 'TEXT');
  addSqliteColumnIfMissing(db, 'tenants', 'pix_config_json', "TEXT NOT NULL DEFAULT '{}'");

  // 2. customers
  addSqliteColumnIfMissing(db, 'customers', 'billing_due_day', 'INTEGER');
  addSqliteColumnIfMissing(db, 'customers', 'next_due_date', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'monthly_price_brl', 'REAL NOT NULL DEFAULT 35');
  addSqliteColumnIfMissing(db, 'customers', 'show_due_date_on_tv', 'INTEGER NOT NULL DEFAULT 1');
  addSqliteColumnIfMissing(db, 'customers', 'tv_username', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'tv_password_enc', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'protected_doc_enc', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'auto_lock_on_overdue', 'INTEGER NOT NULL DEFAULT 0');

  // 3. devices
  addSqliteColumnIfMissing(db, 'devices', 'launcher_locked', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'devices', 'lock_message', 'TEXT');
  addSqliteColumnIfMissing(db, 'devices', 'locked_at', 'TEXT');
  addSqliteColumnIfMissing(db, 'devices', 'direct_message_json', "TEXT NOT NULL DEFAULT '{}'");

  // 4. Tabela pix_payments + índices compostos liderados por tenant_id
  db.exec(`
    CREATE TABLE IF NOT EXISTS pix_payments (
      id              TEXT PRIMARY KEY,
      tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
      customer_id     TEXT REFERENCES customers(id) ON DELETE SET NULL,
      device_id       TEXT REFERENCES devices(id) ON DELETE SET NULL,
      txid            TEXT NOT NULL,
      amount_brl      REAL NOT NULL CHECK (amount_brl >= 0),
      pix_key         TEXT NOT NULL,
      brcode_payload  TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'PENDING'
                      CHECK (status IN ('PENDING', 'PAID', 'CANCELLED')),
      source          TEXT NOT NULL DEFAULT 'DIRECT_KEY'
                      CHECK (source IN ('DIRECT_KEY', 'WEBHOOK', 'MANUAL_CONFIRM')),
      payer_name      TEXT,
      paid_at         TEXT,
      created_at      TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pix_payments_tenant_status ON pix_payments (tenant_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pix_payments_tenant_txid ON pix_payments (tenant_id, txid);
    CREATE INDEX IF NOT EXISTS idx_pix_payments_tenant_customer ON pix_payments (tenant_id, customer_id, created_at DESC);
  `);

  // 5. Código Curto Amigável (XXXX-XXXX) em enrollment_tokens (v3.0.1)
  addSqliteColumnIfMissing(db, 'enrollment_tokens', 'short_code_hash', 'TEXT');
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollment_tokens_short_code_hash
    ON enrollment_tokens (short_code_hash) WHERE short_code_hash IS NOT NULL;
  `);

  // 6. Centavos Identificadores Automáticos em customers (v3.2.0)
  addSqliteColumnIfMissing(db, 'customers', 'pix_cent_code', 'INTEGER');
}

/**
 * Aplica a Migration 005 (Monetização Sob Demanda + IA GPT-6 Luna v4.0) de forma
 * 100% idempotente em bancos SQLite novos ou já existentes, espelhando 1:1 PG16.
 */
export function runSqliteMonetizationV4Migration(db: SqliteRawDb): void {
  // 1. Novas colunas em tenants
  addSqliteColumnIfMissing(db, 'tenants', 'plan_activated_at', 'TEXT');
  addSqliteColumnIfMissing(db, 'tenants', 'change_credits', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'tenants', 'free_image_quota_total', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'tenants', 'free_image_quota_used', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'tenants', 'free_app_quota_total', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'tenants', 'free_app_quota_used', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'tenants', 'free_pix_quota_total', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'tenants', 'free_pix_quota_used', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'tenants', 'ai_free_until', 'TEXT');
  addSqliteColumnIfMissing(db, 'tenants', 'ai_paid_until', 'TEXT');
  addSqliteColumnIfMissing(db, 'tenants', 'ai_demo_used', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'tenants', 'ai_cycle_started_at', 'TEXT');
  addSqliteColumnIfMissing(
    db,
    'tenants',
    'ai_cycle_registrations_used',
    'INTEGER NOT NULL DEFAULT 0',
  );
  addSqliteColumnIfMissing(db, 'tenants', 'ai_total_registrations', 'INTEGER NOT NULL DEFAULT 0');

  const nowIso = new Date().toISOString();
  const sevenDaysIso = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();

  // Backfill idempotente: apenas FIXED_PLAN existentes sem plan_activated_at
  db.exec(`
    UPDATE tenants
    SET plan_activated_at = '${nowIso}',
        free_image_quota_total = CASE WHEN free_image_quota_total < 1 THEN 1 ELSE free_image_quota_total END,
        free_app_quota_total = CASE WHEN free_app_quota_total < 1 THEN 1 ELSE free_app_quota_total END,
        free_pix_quota_total = CASE WHEN free_pix_quota_total < 1 THEN 1 ELSE free_pix_quota_total END,
        ai_free_until = COALESCE(ai_free_until, '${sevenDaysIso}'),
        ai_cycle_started_at = COALESCE(ai_cycle_started_at, '${nowIso}')
    WHERE billing_mode = 'FIXED_PLAN'
      AND plan_activated_at IS NULL;
  `);

  // 2. Tabela singleton platform_monetization_settings
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_monetization_settings (
      id                             TEXT PRIMARY KEY,
      trial_duration_hours           REAL NOT NULL DEFAULT 2 CHECK (trial_duration_hours > 0),
      trial_max_clients              INTEGER NOT NULL DEFAULT 5 CHECK (trial_max_clients >= 1),
      trial_ai_demo_limit            INTEGER NOT NULL DEFAULT 3 CHECK (trial_ai_demo_limit >= 0),
      base_plan_price_brl            REAL NOT NULL DEFAULT 100 CHECK (base_plan_price_brl >= 0),
      base_plan_max_clients          INTEGER NOT NULL DEFAULT 100 CHECK (base_plan_max_clients >= 1),
      extra_100_clients_price_brl    REAL NOT NULL DEFAULT 50 CHECK (extra_100_clients_price_brl >= 0),
      single_change_price_brl        REAL NOT NULL DEFAULT 20 CHECK (single_change_price_brl >= 0),
      pack_3_changes_price_brl       REAL NOT NULL DEFAULT 50 CHECK (pack_3_changes_price_brl >= 0),
      pack_6_changes_price_brl       REAL NOT NULL DEFAULT 90 CHECK (pack_6_changes_price_brl >= 0),
      ai_free_days                   INTEGER NOT NULL DEFAULT 7 CHECK (ai_free_days >= 0),
      ai_monthly_price_brl           REAL NOT NULL DEFAULT 50 CHECK (ai_monthly_price_brl >= 0),
      ai_free_period_cap             INTEGER NOT NULL DEFAULT 150 CHECK (ai_free_period_cap >= 1),
      ai_monthly_cap                 INTEGER NOT NULL DEFAULT 300 CHECK (ai_monthly_cap >= 1),
      charge_first_pix_activation    INTEGER NOT NULL DEFAULT 0,
      free_tv_messages_enabled       INTEGER NOT NULL DEFAULT 1,
      free_remote_lock_enabled       INTEGER NOT NULL DEFAULT 1,
      free_cleaner_enabled           INTEGER NOT NULL DEFAULT 1,
      master_pix_key                 TEXT NOT NULL DEFAULT '',
      master_pix_key_type            TEXT NOT NULL DEFAULT 'PHONE'
                                     CHECK (master_pix_key_type IN ('PHONE', 'CPF', 'CNPJ', 'EMAIL', 'RANDOM')),
      master_pix_merchant_name       TEXT NOT NULL DEFAULT 'NEWLAUNCHER MASTER',
      master_pix_merchant_city       TEXT NOT NULL DEFAULT 'SAO PAULO',
      master_pix_webhook_token       TEXT NOT NULL DEFAULT '',
      ai_provider                    TEXT NOT NULL DEFAULT 'openai'
                                     CHECK (ai_provider IN ('openai', 'openrouter')),
      ai_model                       TEXT NOT NULL DEFAULT 'gpt-6-luna',
      ai_api_key_enc                 TEXT,
      ai_api_key_mask                TEXT,
      ai_estimated_brl_per_1k_tokens REAL NOT NULL DEFAULT 0.02 CHECK (ai_estimated_brl_per_1k_tokens >= 0),
      created_at                     TEXT NOT NULL,
      updated_at                     TEXT NOT NULL
    );

    INSERT OR IGNORE INTO platform_monetization_settings (id, created_at, updated_at)
    VALUES ('default', '${nowIso}', '${nowIso}');
  `);

  // 3. Tabela reseller_upgrade_orders
  db.exec(`
    CREATE TABLE IF NOT EXISTS reseller_upgrade_orders (
      id                   TEXT PRIMARY KEY,
      tenant_id            TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
      created_by_user_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
      item_code            TEXT NOT NULL
                           CHECK (item_code IN (
                             'ACTIVATE_PLAN_100',
                             'CHANGE_CREDITS_1',
                             'CHANGE_CREDITS_3',
                             'CHANGE_CREDITS_6',
                             'AI_30_DAYS',
                             'EXTRA_100_CLIENTS'
                           )),
      item_label           TEXT NOT NULL,
      base_amount_brl      REAL NOT NULL CHECK (base_amount_brl >= 0),
      unique_cents         INTEGER NOT NULL CHECK (unique_cents BETWEEN 1 AND 99),
      amount_brl           REAL NOT NULL CHECK (amount_brl >= 0),
      txid                 TEXT NOT NULL UNIQUE,
      pix_key              TEXT NOT NULL,
      brcode_payload       TEXT NOT NULL,
      status               TEXT NOT NULL DEFAULT 'PENDING'
                           CHECK (status IN ('PENDING', 'PAID', 'EXPIRED', 'CANCELLED')),
      payment_source       TEXT
                           CHECK (payment_source IS NULL OR payment_source IN ('WEBHOOK', 'MANUAL_MASTER')),
      payer_name           TEXT,
      confirmed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      expires_at           TEXT NOT NULL,
      paid_at              TEXT,
      created_at           TEXT NOT NULL,
      updated_at           TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reseller_upgrade_orders_tenant_status
      ON reseller_upgrade_orders (tenant_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reseller_upgrade_orders_status_amount
      ON reseller_upgrade_orders (status, amount_brl, expires_at);
    CREATE INDEX IF NOT EXISTS idx_reseller_upgrade_orders_txid
      ON reseller_upgrade_orders (txid);
  `);

  // 4. Tabela reseller_quota_ledger
  db.exec(`
    CREATE TABLE IF NOT EXISTS reseller_quota_ledger (
      id                 TEXT PRIMARY KEY,
      tenant_id          TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
      actor_user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
      event_type         TEXT NOT NULL,
      resource_type      TEXT NOT NULL,
      delta_credits      INTEGER NOT NULL DEFAULT 0,
      credits_after      INTEGER NOT NULL DEFAULT 0 CHECK (credits_after >= 0),
      reference_order_id TEXT REFERENCES reseller_upgrade_orders(id) ON DELETE SET NULL,
      notes              TEXT,
      metadata_json      TEXT NOT NULL DEFAULT '{}',
      created_at         TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reseller_quota_ledger_tenant_created
      ON reseller_quota_ledger (tenant_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reseller_quota_ledger_tenant_event
      ON reseller_quota_ledger (tenant_id, event_type, created_at DESC);
  `);

  // 5. Tabela ai_usage_logs
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id                 TEXT PRIMARY KEY,
      tenant_id          TEXT REFERENCES tenants(id) ON DELETE SET NULL,
      actor_user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
      provider           TEXT NOT NULL,
      model              TEXT NOT NULL,
      input_mode         TEXT NOT NULL
                         CHECK (input_mode IN ('PHOTO', 'VOICE_TEXT', 'AUDIO_TRANSCRIBE', 'TEST_CONNECTION')),
      extracted_count    INTEGER NOT NULL DEFAULT 0 CHECK (extracted_count >= 0),
      prompt_tokens      INTEGER NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
      completion_tokens  INTEGER NOT NULL DEFAULT 0 CHECK (completion_tokens >= 0),
      total_tokens       INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
      estimated_cost_brl REAL NOT NULL DEFAULT 0 CHECK (estimated_cost_brl >= 0),
      success            INTEGER NOT NULL DEFAULT 1,
      error_message      TEXT,
      created_at         TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_tenant_created
      ON ai_usage_logs (tenant_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_mode_created
      ON ai_usage_logs (input_mode, created_at DESC);
  `);
}

/**
 * Aplica a Migration 006 (Link Rápido do Cliente v4.1) de forma 100% idempotente
 * em bancos SQLite novos ou já existentes, espelhando 1:1 PG16.
 */
export function runSqliteQuickLinkV41Migration(db: SqliteRawDb): void {
  addSqliteColumnIfMissing(db, 'customers', 'quick_install_code', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'last_download_ip', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'last_download_at', 'TEXT');
  addSqliteColumnIfMissing(db, 'devices', 'public_ip', 'TEXT');
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_quick_install_code
      ON customers (quick_install_code) WHERE quick_install_code IS NOT NULL;
  `);
}

/**
 * Aplica a Migration 008 (Personalização Visual Individual + Raio-X Remoto v4.4.0)
 * de forma 100% idempotente em bancos SQLite novos ou já existentes, espelhando 1:1 PG16.
 */
export function runSqliteVisualOverrideAndDiagnosticsV44Migration(db: SqliteRawDb): void {
  addSqliteColumnIfMissing(db, 'devices', 'visual_override', "TEXT NOT NULL DEFAULT '{}'");
  addSqliteColumnIfMissing(db, 'devices', 'visual_override_updated_at', 'TEXT');
  addSqliteColumnIfMissing(db, 'devices', 'last_config_sync_at', 'TEXT');
  addSqliteColumnIfMissing(db, 'devices', 'tv_app_cert_sha256', 'TEXT');
  addSqliteColumnIfMissing(db, 'devices', 'is_default_home', 'INTEGER');
  addSqliteColumnIfMissing(db, 'devices', 'install_non_market_apps', 'INTEGER');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_devices_tenant_visual_override
      ON devices (tenant_id, visual_override_updated_at DESC);

    CREATE TABLE IF NOT EXISTS device_diagnostic_snapshots (
      id            TEXT PRIMARY KEY,
      tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
      device_id     TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      triggered_by  TEXT NOT NULL DEFAULT 'REMOTE_COMMAND',
      payload_json  TEXT NOT NULL DEFAULT '{}',
      summary_json  TEXT NOT NULL DEFAULT '{}',
      created_at    TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_device_diagnostic_snapshots_tenant_device
      ON device_diagnostic_snapshots (tenant_id, device_id, created_at DESC);
  `);
}

/**
 * Aplica a Migration 009 (Blindagem v5.0.0 + Acesso Remoto Visual) de forma
 * 100% idempotente em bancos SQLite novos ou já existentes, espelhando 1:1 PG16.
 */
export function runSqliteV500ShieldAndRemoteAssistMigration(db: SqliteRawDb): void {
  addSqliteColumnIfMissing(db, 'devices', 'accessibility_enabled', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'devices', 'usage_stats_enabled', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'devices', 'quarantine_enabled', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'devices', 'quarantined_packages_json', "TEXT NOT NULL DEFAULT '[]'");
  addSqliteColumnIfMissing(db, 'devices', 'quarantine_blocks_count', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'devices', 'dns_shield_enabled', 'INTEGER NOT NULL DEFAULT 0');
  addSqliteColumnIfMissing(db, 'devices', 'storage_top_apps_json', "TEXT NOT NULL DEFAULT '[]'");

  db.exec(`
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

    CREATE INDEX IF NOT EXISTS idx_remote_assist_sessions_tenant_device
      ON remote_assist_sessions (tenant_id, device_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_remote_assist_sessions_status_expires
      ON remote_assist_sessions (status, expires_at);
  `);
}

/**
 * Aplica a Migration 010 (Pedidos de Ajuda SOS na TV + Código Curto do Downloader v5.1.0)
 * de forma 100% idempotente em bancos SQLite novos ou já existentes, espelhando 1:1 PG16.
 */
export function runSqliteV510HelpRequestsAndDownloaderMigration(db: SqliteRawDb): void {
  addSqliteColumnIfMissing(db, 'platform_monetization_settings', 'downloader_short_code', 'TEXT');

  db.exec(`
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

    CREATE INDEX IF NOT EXISTS idx_device_help_requests_tenant_status
      ON device_help_requests (tenant_id, status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_device_help_requests_tenant_device
      ON device_help_requests (tenant_id, device_id, created_at DESC);
  `);
}

/**
 * Aplica a Migration 011 (NewLauncher Fire VPN v1.0.0 — device_type, vpn_operation_mode e
 * firevpn_downloader_code) de forma 100% idempotente em bancos SQLite novos ou existentes,
 * espelhando 1:1 PG16 sem criar novas tabelas (mantém exatamente 39 tabelas).
 */
export function runSqliteFireVpnV1Migration(db: SqliteRawDb): void {
  addSqliteColumnIfMissing(
    db,
    'devices',
    'device_type',
    "TEXT NOT NULL DEFAULT 'TV_BOX_LAUNCHER'",
  );
  addSqliteColumnIfMissing(
    db,
    'devices',
    'vpn_operation_mode',
    "TEXT NOT NULL DEFAULT 'AUTO_ON_BLOCK'",
  );
  addSqliteColumnIfMissing(
    db,
    'platform_monetization_settings',
    'firevpn_downloader_code',
    'TEXT',
  );

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_devices_tenant_device_type
      ON devices (tenant_id, device_type);
  `);
}

/**
 * Aplica a Migration 012 (Integração Bidirecional CRM Sync) de forma 100% idempotente
 * em bancos SQLite novos ou existentes, espelhando 1:1 PG16 sem criar novas tabelas
 * (mantém exatamente 39 tabelas).
 */
export function runSqliteCrmSyncMigration(db: SqliteRawDb): void {
  addSqliteColumnIfMissing(
    db,
    'tenants',
    'crm_sync_config_json',
    "TEXT NOT NULL DEFAULT '{}'",
  );
  addSqliteColumnIfMissing(db, 'customers', 'crm_lead_id', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'crm_contact_id', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'crm_last_synced_at', 'TEXT');
  addSqliteColumnIfMissing(db, 'customers', 'crm_last_sync_hash', 'TEXT');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_customers_tenant_crm_lead
      ON customers (tenant_id, crm_lead_id);
    CREATE INDEX IF NOT EXISTS idx_customers_tenant_tv_username
      ON customers (tenant_id, tv_username);
  `);
}

/**
 * Aplica a Migration 013 (Unificação Painel Master + Revenda Própria — `users.home_tenant_id`)
 * de forma 100% idempotente em bancos SQLite novos ou existentes, espelhando 1:1 PG16
 * sem criar novas tabelas (mantém exatamente 39 tabelas).
 */
export function runSqliteSuperAdminOwnTenantMigration(db: SqliteRawDb): void {
  addSqliteColumnIfMissing(
    db,
    'users',
    'home_tenant_id',
    'TEXT REFERENCES tenants(id) ON DELETE SET NULL',
  );

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_users_home_tenant_id
      ON users (home_tenant_id) WHERE home_tenant_id IS NOT NULL;
  `);
}

/**
 * Aplica a Migration 014 (Precisão de Tráfego Mensal — `vpn_servers.monthly_traffic_month`,
 * consolidação de duplicatas e índices únicos parciais em `traffic_metrics`) de forma 100%
 * idempotente em bancos SQLite novos ou existentes, espelhando 1:1 PG16 sem criar novas tabelas
 * (mantém exatamente 39 tabelas).
 */
export function runSqliteTrafficMetricsAccuracyMigration(db: SqliteRawDb): void {
  const existingTables = new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => String(r.name).toLowerCase()),
  );

  if (existingTables.has('vpn_servers')) {
    addSqliteColumnIfMissing(db, 'vpn_servers', 'monthly_traffic_month', 'TEXT');
  }

  if (existingTables.has('traffic_metrics')) {
    db.exec(`
      UPDATE traffic_metrics
      SET
        measured_vpn_rx_bytes = agg.sum_rx,
        measured_vpn_tx_bytes = agg.sum_tx,
        direct_sessions_count = agg.sum_direct,
        vpn_sessions_count    = agg.sum_vpn,
        estimated_saved_bytes = agg.sum_saved,
        updated_at            = agg.max_updated_at
      FROM (
        SELECT
          MIN(id)                    AS keep_id,
          SUM(measured_vpn_rx_bytes) AS sum_rx,
          SUM(measured_vpn_tx_bytes) AS sum_tx,
          SUM(direct_sessions_count) AS sum_direct,
          SUM(vpn_sessions_count)    AS sum_vpn,
          SUM(estimated_saved_bytes) AS sum_saved,
          MAX(updated_at)            AS max_updated_at
        FROM traffic_metrics
        WHERE vpn_server_id IS NOT NULL
        GROUP BY tenant_id, vpn_server_id, device_id, period_bucket
        HAVING COUNT(*) > 1
      ) AS agg
      WHERE traffic_metrics.id = agg.keep_id;

      DELETE FROM traffic_metrics
      WHERE vpn_server_id IS NOT NULL
        AND id NOT IN (
          SELECT MIN(id)
          FROM traffic_metrics
          WHERE vpn_server_id IS NOT NULL
          GROUP BY tenant_id, vpn_server_id, device_id, period_bucket
        );

      UPDATE traffic_metrics
      SET
        measured_vpn_rx_bytes = agg.sum_rx,
        measured_vpn_tx_bytes = agg.sum_tx,
        direct_sessions_count = agg.sum_direct,
        vpn_sessions_count    = agg.sum_vpn,
        estimated_saved_bytes = agg.sum_saved,
        updated_at            = agg.max_updated_at
      FROM (
        SELECT
          MIN(id)                    AS keep_id,
          SUM(measured_vpn_rx_bytes) AS sum_rx,
          SUM(measured_vpn_tx_bytes) AS sum_tx,
          SUM(direct_sessions_count) AS sum_direct,
          SUM(vpn_sessions_count)    AS sum_vpn,
          SUM(estimated_saved_bytes) AS sum_saved,
          MAX(updated_at)            AS max_updated_at
        FROM traffic_metrics
        WHERE vpn_server_id IS NULL
        GROUP BY tenant_id, device_id, period_bucket
        HAVING COUNT(*) > 1
      ) AS agg
      WHERE traffic_metrics.id = agg.keep_id;

      DELETE FROM traffic_metrics
      WHERE vpn_server_id IS NULL
        AND id NOT IN (
          SELECT MIN(id)
          FROM traffic_metrics
          WHERE vpn_server_id IS NULL
          GROUP BY tenant_id, device_id, period_bucket
        );

      CREATE UNIQUE INDEX IF NOT EXISTS ux_traffic_metrics_vpn_bucket
        ON traffic_metrics (tenant_id, vpn_server_id, device_id, period_bucket)
        WHERE vpn_server_id IS NOT NULL;

      CREATE UNIQUE INDEX IF NOT EXISTS ux_traffic_metrics_direct_bucket
        ON traffic_metrics (tenant_id, device_id, period_bucket)
        WHERE vpn_server_id IS NULL;
    `);
  }
}
