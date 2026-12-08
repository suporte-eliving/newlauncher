-- =============================================================================
-- NewLauncher — Migration 014: Precisão de Tráfego Mensal e Deduplicação
-- - Adiciona `vpn_servers.monthly_traffic_month` (TEXT) para blindar o consumo
--   mensal contra resets acidentais dentro do mesmo mês (ex.: perda do arquivo
--   traffic-state.json do wg-agent).
-- - Consolida de forma segura eventuais linhas duplicadas em `traffic_metrics`
--   (somando métricas no menor ID do grupo e removendo excedentes) tanto para
--   tráfego VPN (`vpn_server_id IS NOT NULL`) quanto direto (`IS NULL`).
-- - Cria índices únicos parciais `ux_traffic_metrics_vpn_bucket` e
--   `ux_traffic_metrics_direct_bucket` para garantir upsert atômico sem duplicatas.
-- - ZERO novas tabelas (mantém exatamente 39 tabelas canônicas) e 100% IDEMPOTENTE.
-- =============================================================================

BEGIN;

-- Garante visibilidade de todos os tenants durante a deduplicação sob FORCE RLS
SELECT set_config('app.current_role', 'super_admin', TRUE);

-- 1. Controle de competência mensal em vpn_servers
ALTER TABLE vpn_servers
    ADD COLUMN IF NOT EXISTS monthly_traffic_month TEXT;

-- 2. Consolidação segura de duplicatas em traffic_metrics (tráfego VPN: vpn_server_id IS NOT NULL)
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

-- 3. Consolidação segura de duplicatas em traffic_metrics (tráfego direto: vpn_server_id IS NULL)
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

-- 4. Índices únicos parciais definitivos em traffic_metrics
CREATE UNIQUE INDEX IF NOT EXISTS ux_traffic_metrics_vpn_bucket
    ON traffic_metrics (tenant_id, vpn_server_id, device_id, period_bucket)
    WHERE vpn_server_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_traffic_metrics_direct_bucket
    ON traffic_metrics (tenant_id, device_id, period_bucket)
    WHERE vpn_server_id IS NULL;

COMMIT;
