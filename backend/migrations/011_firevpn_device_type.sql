-- =============================================================================
-- NewLauncher Fire VPN v1.0.0 — Migration 011: Tipo de Dispositivo (TV Box vs
-- Amazon Fire TV Stick Só VPN), Modo de Operação VPN (AUTO_ON_BLOCK / FIXED_24H)
-- e Código Downloader do Fire VPN (platform_monetization_settings).
-- REGRA P0: ZERO novas tabelas (mantém exatamente 39 tabelas e 32 com FORCE RLS).
-- 100% IDEMPOTENTE (seguro para bancos novos e produção PG16 existente).
-- =============================================================================

BEGIN;

-- 1. Colunas em devices: tipo de dispositivo e modo de operação da Smart VPN
ALTER TABLE devices
    ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT 'TV_BOX_LAUNCHER';

ALTER TABLE devices
    ADD COLUMN IF NOT EXISTS vpn_operation_mode TEXT NOT NULL DEFAULT 'AUTO_ON_BLOCK';

-- 2. Constraints CHECK nomeadas (adicionadas de forma idempotente apenas se ausentes)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_devices_device_type'
    ) THEN
        ALTER TABLE devices
            ADD CONSTRAINT chk_devices_device_type
            CHECK (device_type IN ('TV_BOX_LAUNCHER', 'FIRESTICK_VPN_ONLY'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_devices_vpn_operation_mode'
    ) THEN
        ALTER TABLE devices
            ADD CONSTRAINT chk_devices_vpn_operation_mode
            CHECK (vpn_operation_mode IN ('AUTO_ON_BLOCK', 'FIXED_24H'));
    END IF;
END $$;

-- 3. Índice composto liderado por tenant_id para filtro rápido por tipo de aparelho
CREATE INDEX IF NOT EXISTS idx_devices_tenant_device_type
    ON devices (tenant_id, device_type);

-- 4. Código numérico curto do Downloader exclusivo do Fire VPN na tabela singleton global
ALTER TABLE platform_monetization_settings
    ADD COLUMN IF NOT EXISTS firevpn_downloader_code TEXT;

COMMIT;
