-- =============================================================================
-- NewLauncher v3.0 — Migration 004: Plataforma Comercial Completa (PostgreSQL 16)
-- 100% IDEMPOTENTE para bancos PG16 existentes (Hostinger) e bancos novos.
-- Adiciona: Plano Fixo do Revendedor, Clientes Completos com Vencimento Recorrente
-- e Dados Protegidos (AES-256-GCM), Trava da TV, Mensagem Direta e Tabela pix_payments
-- com FORCE ROW LEVEL SECURITY multi-tenant.
-- =============================================================================

BEGIN;

-- 1. Plano Fixo e Configuração PIX em tenants
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_mode TEXT NOT NULL DEFAULT 'FIXED_PLAN';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan_name TEXT NOT NULL DEFAULT 'Plano Fixo 100 Clientes';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan_price_brl DOUBLE PRECISION NOT NULL DEFAULT 100;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS max_clients INTEGER NOT NULL DEFAULT 100;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan_expires_at TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pix_config_json TEXT NOT NULL DEFAULT '{}';

-- 2. Vencimento Recorrente, Dados Protegidos (AES-256-GCM) e Auto-Trava em customers
ALTER TABLE customers ADD COLUMN IF NOT EXISTS billing_due_day INTEGER;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS next_due_date TIMESTAMPTZ;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS monthly_price_brl DOUBLE PRECISION NOT NULL DEFAULT 35;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS show_due_date_on_tv BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS tv_username TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS tv_password_enc TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS protected_doc_enc TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS auto_lock_on_overdue BOOLEAN NOT NULL DEFAULT FALSE;

-- 3. Trava da Launcher e Mensagem Direta em devices
ALTER TABLE devices ADD COLUMN IF NOT EXISTS launcher_locked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS lock_message TEXT;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS direct_message_json TEXT NOT NULL DEFAULT '{}';

-- 4. Nova Tabela pix_payments (Multi-Tenant com FORCE ROW LEVEL SECURITY)
CREATE TABLE IF NOT EXISTS pix_payments (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    customer_id     TEXT REFERENCES customers(id) ON DELETE SET NULL,
    device_id       TEXT REFERENCES devices(id) ON DELETE SET NULL,
    txid            TEXT NOT NULL,
    amount_brl      DOUBLE PRECISION NOT NULL CHECK (amount_brl >= 0),
    pix_key         TEXT NOT NULL,
    brcode_payload  TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'PAID', 'CANCELLED')),
    source          TEXT NOT NULL DEFAULT 'DIRECT_KEY'
                    CHECK (source IN ('DIRECT_KEY', 'WEBHOOK', 'MANUAL_CONFIRM')),
    payer_name      TEXT,
    paid_at         TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pix_payments_tenant_status ON pix_payments (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pix_payments_tenant_txid ON pix_payments (tenant_id, txid);
CREATE INDEX IF NOT EXISTS idx_pix_payments_tenant_customer ON pix_payments (tenant_id, customer_id, created_at DESC);

-- RLS obrigatório na nova tabela pix_payments
ALTER TABLE pix_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE pix_payments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_isolation_pix_payments ON pix_payments;
CREATE POLICY rls_tenant_isolation_pix_payments ON pix_payments
    USING (nl_is_super_admin() OR tenant_id = nl_current_tenant_id())
    WITH CHECK (nl_is_super_admin() OR tenant_id = nl_current_tenant_id());

-- 5. Código Curto Amigável (XXXX-XXXX) em enrollment_tokens (v3.0.1)
ALTER TABLE enrollment_tokens ADD COLUMN IF NOT EXISTS short_code_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollment_tokens_short_code_hash
    ON enrollment_tokens (short_code_hash) WHERE short_code_hash IS NOT NULL;

-- 6. Centavos Identificadores Automáticos em customers (v3.2.0)
ALTER TABLE customers ADD COLUMN IF NOT EXISTS pix_cent_code INTEGER;

COMMIT;
