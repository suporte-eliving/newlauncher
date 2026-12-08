-- =============================================================================
-- NewLauncher — Migration 012: Integração Bidirecional em Tempo Real com CRM
-- Adiciona configuração cifrada em `tenants` e metadados de vínculo/anti-loop
-- em `customers`, preservando a regra P0 de ZERO novas tabelas (39 tabelas).
-- 100% IDEMPOTENTE (seguro para bancos novos e produção PG16 existente).
-- =============================================================================

BEGIN;

-- 1. Configuração da integração CRM por tenant (JSON com segredo cifrado AES-256-GCM
--    e flag `allowed_by_master` padrão false)
ALTER TABLE tenants
    ADD COLUMN IF NOT EXISTS crm_sync_config_json TEXT NOT NULL DEFAULT '{}';

-- 2. Metadados de vínculo e hash anti-loop em customers
ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS crm_lead_id TEXT;

ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS crm_contact_id TEXT;

ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS crm_last_synced_at TIMESTAMPTZ;

ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS crm_last_sync_hash TEXT;

-- 3. Índices compostos liderados por tenant_id para lookup rápido no sync
CREATE INDEX IF NOT EXISTS idx_customers_tenant_crm_lead
    ON customers (tenant_id, crm_lead_id);

CREATE INDEX IF NOT EXISTS idx_customers_tenant_tv_username
    ON customers (tenant_id, tv_username);

COMMIT;
