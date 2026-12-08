-- =============================================================================
-- NewLauncher — Migration 013: Unificação Painel Master + Revenda Própria
-- Adiciona coluna dedicada `users.home_tenant_id` (FK opcional para tenants.id
-- com ON DELETE SET NULL), mantendo `users.tenant_id IS NULL` para `super_admin`
-- (respeita `chk_users_tenant_role` e impede lockout do Master) e preservando
-- a regra P0 de ZERO novas tabelas (exatamente 39 tabelas canônicas).
-- 100% IDEMPOTENTE (seguro para bancos novos e produção PostgreSQL 16).
-- =============================================================================

BEGIN;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS home_tenant_id TEXT REFERENCES tenants(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_users_home_tenant_id
    ON users (home_tenant_id) WHERE home_tenant_id IS NOT NULL;

COMMIT;
