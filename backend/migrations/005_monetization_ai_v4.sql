-- =============================================================================
-- NewLauncher v4.0 — Migration 005: Monetização Sob Demanda, Pacotes PIX Master,
-- Cotas da 1ª Montagem Grátis e Cadastro Inteligente por IA (GPT-6 Luna)
-- 100% IDEMPOTENTE para bancos PostgreSQL 16 existentes e bancos novos.
-- Mantém FORCE ROW LEVEL SECURITY multi-tenant em todas as tabelas com tenant_id.
-- =============================================================================

BEGIN;

-- 1. Novas colunas de cotas, créditos de alteração e IA em tenants
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan_activated_at TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS change_credits INTEGER NOT NULL DEFAULT 0 CHECK (change_credits >= 0);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS free_image_quota_total INTEGER NOT NULL DEFAULT 0 CHECK (free_image_quota_total >= 0);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS free_image_quota_used INTEGER NOT NULL DEFAULT 0 CHECK (free_image_quota_used >= 0);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS free_app_quota_total INTEGER NOT NULL DEFAULT 0 CHECK (free_app_quota_total >= 0);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS free_app_quota_used INTEGER NOT NULL DEFAULT 0 CHECK (free_app_quota_used >= 0);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS free_pix_quota_total INTEGER NOT NULL DEFAULT 0 CHECK (free_pix_quota_total >= 0);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS free_pix_quota_used INTEGER NOT NULL DEFAULT 0 CHECK (free_pix_quota_used >= 0);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_free_until TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_paid_until TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_demo_used INTEGER NOT NULL DEFAULT 0 CHECK (ai_demo_used >= 0);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_cycle_started_at TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_cycle_registrations_used INTEGER NOT NULL DEFAULT 0 CHECK (ai_cycle_registrations_used >= 0);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS ai_total_registrations INTEGER NOT NULL DEFAULT 0 CHECK (ai_total_registrations >= 0);

-- Backfill idempotente: tenants já existentes em FIXED_PLAN sem plan_activated_at recebem
-- a 1ª Montagem Completa Grátis (1 imagem, 1 app, 1 PIX) + 7 dias grátis de IA GPT-6 Luna.
-- Tenants em TRIAL NÃO recebem cotas de produção nem 7 dias de IA (Blindagem #1).
UPDATE tenants
SET plan_activated_at = NOW(),
    free_image_quota_total = GREATEST(free_image_quota_total, 1),
    free_app_quota_total = GREATEST(free_app_quota_total, 1),
    free_pix_quota_total = GREATEST(free_pix_quota_total, 1),
    ai_free_until = COALESCE(ai_free_until, NOW() + INTERVAL '7 days'),
    ai_cycle_started_at = COALESCE(ai_cycle_started_at, NOW())
WHERE billing_mode = 'FIXED_PLAN'
  AND plan_activated_at IS NULL;

-- 2. Configurações Globais de Monetização, PIX Master e IA (singleton id = 'default')
CREATE TABLE IF NOT EXISTS platform_monetization_settings (
    id                           TEXT PRIMARY KEY,
    trial_duration_hours         DOUBLE PRECISION NOT NULL DEFAULT 2 CHECK (trial_duration_hours > 0),
    trial_max_clients            INTEGER NOT NULL DEFAULT 5 CHECK (trial_max_clients >= 1),
    trial_ai_demo_limit          INTEGER NOT NULL DEFAULT 3 CHECK (trial_ai_demo_limit >= 0),
    base_plan_price_brl          DOUBLE PRECISION NOT NULL DEFAULT 100 CHECK (base_plan_price_brl >= 0),
    base_plan_max_clients        INTEGER NOT NULL DEFAULT 100 CHECK (base_plan_max_clients >= 1),
    extra_100_clients_price_brl  DOUBLE PRECISION NOT NULL DEFAULT 50 CHECK (extra_100_clients_price_brl >= 0),
    single_change_price_brl      DOUBLE PRECISION NOT NULL DEFAULT 20 CHECK (single_change_price_brl >= 0),
    pack_3_changes_price_brl     DOUBLE PRECISION NOT NULL DEFAULT 50 CHECK (pack_3_changes_price_brl >= 0),
    pack_6_changes_price_brl     DOUBLE PRECISION NOT NULL DEFAULT 90 CHECK (pack_6_changes_price_brl >= 0),
    ai_free_days                 INTEGER NOT NULL DEFAULT 7 CHECK (ai_free_days >= 0),
    ai_monthly_price_brl         DOUBLE PRECISION NOT NULL DEFAULT 50 CHECK (ai_monthly_price_brl >= 0),
    ai_free_period_cap           INTEGER NOT NULL DEFAULT 150 CHECK (ai_free_period_cap >= 1),
    ai_monthly_cap               INTEGER NOT NULL DEFAULT 300 CHECK (ai_monthly_cap >= 1),
    charge_first_pix_activation  BOOLEAN NOT NULL DEFAULT FALSE,
    free_tv_messages_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
    free_remote_lock_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
    free_cleaner_enabled         BOOLEAN NOT NULL DEFAULT TRUE,
    master_pix_key               TEXT NOT NULL DEFAULT '',
    master_pix_key_type          TEXT NOT NULL DEFAULT 'PHONE'
                                 CHECK (master_pix_key_type IN ('PHONE', 'CPF', 'CNPJ', 'EMAIL', 'RANDOM')),
    master_pix_merchant_name     TEXT NOT NULL DEFAULT 'NEWLAUNCHER MASTER',
    master_pix_merchant_city     TEXT NOT NULL DEFAULT 'SAO PAULO',
    master_pix_webhook_token     TEXT NOT NULL DEFAULT '',
    ai_provider                  TEXT NOT NULL DEFAULT 'openai'
                                 CHECK (ai_provider IN ('openai', 'openrouter')),
    ai_model                     TEXT NOT NULL DEFAULT 'gpt-6-luna',
    ai_api_key_enc               TEXT,
    ai_api_key_mask              TEXT,
    ai_estimated_brl_per_1k_tokens DOUBLE PRECISION NOT NULL DEFAULT 0.02 CHECK (ai_estimated_brl_per_1k_tokens >= 0),
    created_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_monetization_settings (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

-- 3. Pedidos PIX Master de Upgrade / Recarga do Revendedor (Multi-Tenant + FORCE RLS)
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
    base_amount_brl      DOUBLE PRECISION NOT NULL CHECK (base_amount_brl >= 0),
    unique_cents         INTEGER NOT NULL CHECK (unique_cents BETWEEN 1 AND 99),
    amount_brl           DOUBLE PRECISION NOT NULL CHECK (amount_brl >= 0),
    txid                 TEXT NOT NULL UNIQUE,
    pix_key              TEXT NOT NULL,
    brcode_payload       TEXT NOT NULL,
    status               TEXT NOT NULL DEFAULT 'PENDING'
                         CHECK (status IN ('PENDING', 'PAID', 'EXPIRED', 'CANCELLED')),
    payment_source       TEXT
                         CHECK (payment_source IS NULL OR payment_source IN ('WEBHOOK', 'MANUAL_MASTER')),
    payer_name           TEXT,
    confirmed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    expires_at           TIMESTAMPTZ NOT NULL,
    paid_at              TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reseller_upgrade_orders_tenant_status
    ON reseller_upgrade_orders (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reseller_upgrade_orders_status_amount
    ON reseller_upgrade_orders (status, amount_brl, expires_at);
CREATE INDEX IF NOT EXISTS idx_reseller_upgrade_orders_txid
    ON reseller_upgrade_orders (txid);

ALTER TABLE reseller_upgrade_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE reseller_upgrade_orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_reseller_upgrade_orders ON reseller_upgrade_orders;
CREATE POLICY rls_tenant_isolation_reseller_upgrade_orders ON reseller_upgrade_orders
    USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

-- 4. Razão Imutável de Cotas e Créditos de Alteração (Multi-Tenant + FORCE RLS)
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
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reseller_quota_ledger_tenant_created
    ON reseller_quota_ledger (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reseller_quota_ledger_tenant_event
    ON reseller_quota_ledger (tenant_id, event_type, created_at DESC);

ALTER TABLE reseller_quota_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE reseller_quota_ledger FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_reseller_quota_ledger ON reseller_quota_ledger;
CREATE POLICY rls_tenant_isolation_reseller_quota_ledger ON reseller_quota_ledger
    USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

-- 5. Logs de Uso e Custo Estimado da IA GPT-6 Luna (Multi-Tenant + FORCE RLS)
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
    estimated_cost_brl DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (estimated_cost_brl >= 0),
    success            BOOLEAN NOT NULL DEFAULT TRUE,
    error_message      TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_tenant_created
    ON ai_usage_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_mode_created
    ON ai_usage_logs (input_mode, created_at DESC);

ALTER TABLE ai_usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_ai_usage_logs ON ai_usage_logs;
CREATE POLICY rls_tenant_isolation_ai_usage_logs ON ai_usage_logs
    USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

COMMIT;
