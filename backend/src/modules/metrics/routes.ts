import { asBool, asNumber, parseJsonSafe, type SqlParam } from '../../db/types.js';
import type { AppContext } from '../../shared/context.js';
import { getLocalMonthKey, getMonthRange, isValidMonthKey } from '../../shared/date.js';
import { BadRequestError, UnauthorizedError } from '../../shared/errors.js';
import { sendJson, type MiniRouter } from '../../shared/http.js';
import { isRealPixKey, pickRealWhatsapp } from '../../shared/pix-brcode.js';
import { requireMaster, requirePartner } from '../auth/guard.js';
import { getPlatformMonetizationSettings } from '../commercial/monetization.js';
import {
  getTenantPlanSummary,
  parseTenantPixConfig,
  reconcileStaleDevicesOffline,
} from '../commercial/service.js';

function escapePromLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

interface TrafficPeriodFilter {
  scope: 'month' | 'all';
  month: string | null;
  startDate: string | null;
  endDateExclusive: string | null;
}

function resolveTrafficPeriodFilter(query: URLSearchParams): TrafficPeriodFilter {
  const rawPeriod = query.get('period')?.trim().toLowerCase() ?? '';
  if (rawPeriod === 'all') {
    return { scope: 'all', month: null, startDate: null, endDateExclusive: null };
  }
  const rawMonth = query.get('month')?.trim() ?? '';
  if (rawMonth) {
    if (!isValidMonthKey(rawMonth)) {
      throw new BadRequestError(
        "Parâmetro 'month' inválido. Use o formato YYYY-MM (ex.: '2026-04').",
        'VALIDATION_ERROR',
      );
    }
    const range = getMonthRange(rawMonth);
    return {
      scope: 'month',
      month: rawMonth,
      startDate: range.startDate,
      endDateExclusive: range.endDateExclusive,
    };
  }
  const currentMonth = getLocalMonthKey();
  const range = getMonthRange(currentMonth);
  return {
    scope: 'month',
    month: currentMonth,
    startDate: range.startDate,
    endDateExclusive: range.endDateExclusive,
  };
}

export function registerMetricRoutes(router: MiniRouter, app: AppContext): void {
  // GET /api/v1/master/overview (campos aninhados + campos planos na raiz para o frontend)
  router.get('/api/v1/master/overview', async (ctx) => {
    await requireMaster(app, ctx);
    await reconcileStaleDevicesOffline(app.db);
    const period = resolveTrafficPeriodFilter(ctx.query);

    const deviceCounts = await app.db.queryOne<Record<string, unknown>>(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN online_status = 'ONLINE' THEN 1 ELSE 0 END) AS online,
        SUM(CASE WHEN online_status = 'PLAYING' THEN 1 ELSE 0 END) AS playing,
        SUM(CASE WHEN online_status = 'OFFLINE' THEN 1 ELSE 0 END) AS offline,
        SUM(CASE WHEN online_status = 'PENDING' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN online_status = 'BLOCKED' THEN 1 ELSE 0 END) AS blocked,
        SUM(CASE WHEN vpn_status = 'ACTIVE' THEN 1 ELSE 0 END) AS vpn_active,
        SUM(CASE WHEN vpn_status != 'ACTIVE' AND online_status IN ('ONLINE','PLAYING') THEN 1 ELSE 0 END) AS direct_active
      FROM devices
    `);

    const trafficWhereSql =
      period.scope === 'month' ? 'WHERE period_bucket >= ? AND period_bucket < ?' : '';
    const trafficParams: SqlParam[] =
      period.scope === 'month' ? [period.startDate, period.endDateExclusive] : [];

    const traffic = await app.db.queryOne<Record<string, unknown>>(
      `SELECT
        COALESCE(SUM(measured_vpn_rx_bytes), 0) AS measured_vpn_rx_bytes,
        COALESCE(SUM(measured_vpn_tx_bytes), 0) AS measured_vpn_tx_bytes,
        COALESCE(SUM(direct_sessions_count), 0) AS direct_sessions_count,
        COALESCE(SUM(vpn_sessions_count), 0) AS vpn_sessions_count,
        COALESCE(SUM(estimated_saved_bytes), 0) AS estimated_saved_bytes
      FROM traffic_metrics
      ${trafficWhereSql}`,
      trafficParams,
    );

    // [B-09] Usa parâmetro booleano `enabled = ?` para 100% compatibilidade PostgreSQL 16 BOOLEAN + SQLite INTEGER
    // Capacidade e franquia somam apenas servidores habilitados (`enabled = true`) para não inflar com failovers desativados
    const capacity = await app.db.queryOne<Record<string, unknown>>(
      `SELECT
        COUNT(*) AS total_servers,
        SUM(CASE WHEN enabled = ? THEN 1 ELSE 0 END) AS enabled_servers,
        SUM(CASE WHEN health_status = 'HEALTHY' AND enabled = ? THEN 1 ELSE 0 END) AS healthy_servers,
        COALESCE(SUM(CASE WHEN enabled = ? THEN nominal_capacity_devices ELSE 0 END), 0) AS nominal_capacity_devices,
        COALESCE(SUM(CASE WHEN enabled = ? THEN active_devices_count ELSE 0 END), 0) AS active_vpn_devices,
        COALESCE(SUM(CASE WHEN enabled = ? THEN monthly_traffic_used_gb ELSE 0 END), 0) AS monthly_traffic_used_gb,
        COALESCE(SUM(CASE WHEN enabled = ? THEN monthly_traffic_limit_gb ELSE 0 END), 0) AS monthly_traffic_limit_gb
      FROM vpn_servers`,
      [true, true, true, true, true, true],
    );

    const resellers = await app.db.queryOne<{ total: number; active: number }>(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active
      FROM tenants
    `);

    const licenses = await app.db.queryOne<{ total: number; active: number }>(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active
      FROM licenses
    `);

    const revenue = await app.db.queryOne<{ purchased_credits: number; revenue_cents: number }>(`
      SELECT
        COALESCE(SUM(CASE WHEN ct.type = 'PURCHASE' THEN ct.amount ELSE 0 END), 0) AS purchased_credits,
        COALESCE(SUM(CASE WHEN ct.type = 'PURCHASE' THEN ct.amount * rp.unit_price_cents ELSE 0 END), 0) AS revenue_cents
      FROM credit_transactions ct
      JOIN reseller_profiles rp ON rp.tenant_id = ct.tenant_id
    `);

    const ops = await app.db.queryOne<{
      pending_updates: number;
      failed_installations: number;
      open_alerts: number;
      critical_alerts: number;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM update_jobs WHERE status IN ('PENDING', 'DOWNLOADING', 'DEFERRED')) AS pending_updates,
        (SELECT COUNT(*) FROM installation_jobs WHERE status = 'FAILED') AS failed_installations,
        (SELECT COUNT(*) FROM alerts WHERE status = 'OPEN') AS open_alerts,
        (SELECT COUNT(*) FROM alerts WHERE status = 'OPEN' AND severity = 'CRITICAL') AS critical_alerts
    `);

    const devicesTotal = asNumber(deviceCounts?.total, 0);
    const devicesOnline = asNumber(deviceCounts?.online, 0);
    const devicesPlaying = asNumber(deviceCounts?.playing, 0);
    const devicesOffline = asNumber(deviceCounts?.offline, 0);
    const devicesPending = asNumber(deviceCounts?.pending, 0);
    const devicesBlocked = asNumber(deviceCounts?.blocked, 0);
    const devicesDirect = asNumber(deviceCounts?.direct_active, 0);
    const devicesVpn = asNumber(deviceCounts?.vpn_active, 0);

    const measuredRx = asNumber(traffic?.measured_vpn_rx_bytes, 0);
    const measuredTx = asNumber(traffic?.measured_vpn_tx_bytes, 0);
    const measuredTotal = measuredRx + measuredTx;
    const estimatedSaved = asNumber(traffic?.estimated_saved_bytes, 0);

    const nominalCap = asNumber(capacity?.nominal_capacity_devices, 0);
    const usedCap = asNumber(capacity?.active_vpn_devices, 0);
    const availCap = Math.max(0, nominalCap - usedCap);
    const monthlyTrafficUsedGb = asNumber(capacity?.monthly_traffic_used_gb, 0);
    const monthlyTrafficLimitGb = asNumber(capacity?.monthly_traffic_limit_gb, 0);

    const resellersTotal = asNumber(resellers?.total, 0);
    const resellersActive = asNumber(resellers?.active, 0);
    const licensesTotal = asNumber(licenses?.total, 0);
    const licensesActive = asNumber(licenses?.active, 0);
    const revenueCents = asNumber(revenue?.revenue_cents, 0);
    const pendingUpdates = asNumber(ops?.pending_updates, 0);
    const failedInstalls = asNumber(ops?.failed_installations, 0);
    const openAlerts = asNumber(ops?.open_alerts, 0);
    const criticalAlerts = asNumber(ops?.critical_alerts, 0);
    const monetizationSettings = await getPlatformMonetizationSettings(app.db);
    const masterPixConfigured = isRealPixKey(monetizationSettings.master_pix_key);
    const aiApiKeyConfigured = Boolean(monetizationSettings.ai_api_key_enc);

    sendJson(ctx.res, 200, {
      // [B-04] Campos planos na raiz para consumo direto no frontend
      period_month: period.month,
      period_scope: period.scope,
      master_pix_configured: masterPixConfigured,
      ai_api_key_configured: aiApiKeyConfigured,
      devices_total: devicesTotal,
      devices_online: devicesOnline,
      devices_playing: devicesPlaying,
      devices_offline: devicesOffline,
      devices_pending: devicesPending,
      devices_blocked: devicesBlocked,
      devices_direct: devicesDirect,
      direct_connections_count: devicesDirect,
      devices_vpn: devicesVpn,
      vpn_active_count: devicesVpn,
      measured_vpn_rx_bytes: measuredRx,
      measured_vpn_tx_bytes: measuredTx,
      measured_vpn_total_bytes: measuredTotal,
      measured_vpn_bytes: measuredTotal,
      estimated_saved_bytes: estimatedSaved,
      is_estimate_saved: true,
      vpn_capacity_total_devices: nominalCap,
      vpn_capacity_used_devices: usedCap,
      vpn_capacity_available_devices: availCap,
      monthly_traffic_used_gb: monthlyTrafficUsedGb,
      monthly_traffic_limit_gb: monthlyTrafficLimitGb,
      resellers_total: resellersTotal,
      resellers_active: resellersActive,
      licenses_active: licensesActive,
      revenue_cents: revenueCents,
      updates_pending: pendingUpdates,
      installation_failures: failedInstalls,
      alerts_open: openAlerts,
      alerts_critical: criticalAlerts,
      // Estrutura aninhada preservada
      devices: {
        total: devicesTotal,
        online: devicesOnline,
        playing: devicesPlaying,
        offline: devicesOffline,
        pending: devicesPending,
        blocked: devicesBlocked,
        direct_active: devicesDirect,
        vpn_active: devicesVpn,
      },
      bandwidth: {
        period_month: period.month,
        period_scope: period.scope,
        measured_vpn_rx_bytes: measuredRx,
        measured_vpn_tx_bytes: measuredTx,
        measured_vpn_total_bytes: measuredTotal,
        estimated_saved_bytes: estimatedSaved,
        is_estimate_saved: true,
        estimated_saved_label: 'Estimativa de economia por tráfego direto fora da VPN',
        direct_sessions_count: asNumber(traffic?.direct_sessions_count, 0),
        vpn_sessions_count: asNumber(traffic?.vpn_sessions_count, 0),
      },
      vpn_capacity: {
        total_servers: asNumber(capacity?.total_servers, 0),
        enabled_servers: asNumber(capacity?.enabled_servers, 0),
        healthy_servers: asNumber(capacity?.healthy_servers, 0),
        nominal_capacity_devices: nominalCap,
        active_vpn_devices: usedCap,
        available_capacity_devices: availCap,
        monthly_traffic_used_gb: monthlyTrafficUsedGb,
        monthly_traffic_limit_gb: monthlyTrafficLimitGb,
      },
      business: {
        total_resellers: resellersTotal,
        active_resellers: resellersActive,
        total_licenses: licensesTotal,
        active_licenses: licensesActive,
        purchased_credits: asNumber(revenue?.purchased_credits, 0),
        estimated_revenue_cents: revenueCents,
      },
      operations: {
        pending_updates: pendingUpdates,
        failed_installations: failedInstalls,
        open_alerts: openAlerts,
        critical_alerts: criticalAlerts,
      },
    });
  });

  // GET /api/v1/master/metrics/bandwidth (totais na raiz + detalhamento; distingue medido vs estimativa)
  router.get('/api/v1/master/metrics/bandwidth', async (ctx) => {
    await requireMaster(app, ctx);
    const period = resolveTrafficPeriodFilter(ctx.query);
    const wherePeriodSql =
      period.scope === 'month' ? 'WHERE period_bucket >= ? AND period_bucket < ?' : '';
    const joinPeriodSql =
      period.scope === 'month' ? 'AND tm.period_bucket >= ? AND tm.period_bucket < ?' : '';
    const periodParams: SqlParam[] =
      period.scope === 'month' ? [period.startDate, period.endDateExclusive] : [];

    const totals = await app.db.queryOne<Record<string, unknown>>(
      `SELECT
        COALESCE(SUM(measured_vpn_rx_bytes), 0) AS measured_vpn_rx_bytes,
        COALESCE(SUM(measured_vpn_tx_bytes), 0) AS measured_vpn_tx_bytes,
        COALESCE(SUM(direct_sessions_count), 0) AS direct_sessions_count,
        COALESCE(SUM(vpn_sessions_count), 0) AS vpn_sessions_count,
        COALESCE(SUM(estimated_saved_bytes), 0) AS estimated_saved_bytes
      FROM traffic_metrics
      ${wherePeriodSql}`,
      periodParams,
    );

    const byServer = await app.db.query<Record<string, unknown>>(
      `SELECT
        vs.id AS vpn_server_id,
        vs.name AS server_name,
        vs.city,
        vs.health_status,
        vs.enabled,
        vs.monthly_traffic_used_gb,
        vs.monthly_traffic_limit_gb,
        vs.monthly_traffic_month,
        vs.operational_limit_percent,
        COALESCE(SUM(tm.measured_vpn_rx_bytes), 0) AS measured_vpn_rx_bytes,
        COALESCE(SUM(tm.measured_vpn_tx_bytes), 0) AS measured_vpn_tx_bytes,
        COALESCE(SUM(tm.vpn_sessions_count), 0) AS vpn_sessions_count,
        COALESCE(SUM(tm.estimated_saved_bytes), 0) AS estimated_saved_bytes
      FROM vpn_servers vs
      LEFT JOIN traffic_metrics tm ON tm.vpn_server_id = vs.id ${joinPeriodSql}
      GROUP BY
        vs.id, vs.name, vs.city, vs.health_status, vs.enabled,
        vs.monthly_traffic_used_gb, vs.monthly_traffic_limit_gb,
        vs.monthly_traffic_month, vs.operational_limit_percent`,
      periodParams,
    );

    const byTenant = await app.db.query<Record<string, unknown>>(
      `SELECT
        t.id AS tenant_id,
        t.name AS reseller_name,
        COALESCE(SUM(tm.measured_vpn_rx_bytes), 0) AS measured_vpn_rx_bytes,
        COALESCE(SUM(tm.measured_vpn_tx_bytes), 0) AS measured_vpn_tx_bytes,
        COALESCE(SUM(tm.direct_sessions_count), 0) AS direct_sessions_count,
        COALESCE(SUM(tm.vpn_sessions_count), 0) AS vpn_sessions_count,
        COALESCE(SUM(tm.estimated_saved_bytes), 0) AS estimated_saved_bytes
      FROM tenants t
      LEFT JOIN traffic_metrics tm ON tm.tenant_id = t.id ${joinPeriodSql}
      GROUP BY t.id, t.name`,
      periodParams,
    );

    const byDevice = await app.db.query<Record<string, unknown>>(
      `SELECT
        d.id AS device_id,
        d.tenant_id,
        d.alias,
        COALESCE(SUM(tm.measured_vpn_rx_bytes), 0) AS measured_vpn_rx_bytes,
        COALESCE(SUM(tm.measured_vpn_tx_bytes), 0) AS measured_vpn_tx_bytes,
        COALESCE(SUM(tm.direct_sessions_count), 0) AS direct_sessions_count,
        COALESCE(SUM(tm.vpn_sessions_count), 0) AS vpn_sessions_count,
        COALESCE(SUM(tm.estimated_saved_bytes), 0) AS estimated_saved_bytes
      FROM devices d
      LEFT JOIN traffic_metrics tm ON tm.device_id = d.id ${joinPeriodSql}
      GROUP BY d.id, d.tenant_id, d.alias
      ORDER BY (COALESCE(SUM(tm.measured_vpn_rx_bytes), 0) + COALESCE(SUM(tm.measured_vpn_tx_bytes), 0)) DESC
      LIMIT 100`,
      periodParams,
    );

    const rxTotal = asNumber(totals?.measured_vpn_rx_bytes, 0);
    const txTotal = asNumber(totals?.measured_vpn_tx_bytes, 0);
    const savedTotal = asNumber(totals?.estimated_saved_bytes, 0);
    const disclaimer =
      'measured_vpn_rx_bytes e measured_vpn_tx_bytes são bytes reais medidos no túnel WireGuard; estimated_saved_bytes é uma estimativa de economia por reprodução em internet direta.';

    sendJson(ctx.res, 200, {
      period_month: period.month,
      period_scope: period.scope,
      measured_vpn_rx_bytes: rxTotal,
      measured_vpn_tx_bytes: txTotal,
      measured_vpn_total_bytes: rxTotal + txTotal,
      measured_vpn_bytes: rxTotal + txTotal,
      estimated_saved_bytes: savedTotal,
      direct_sessions_count: asNumber(totals?.direct_sessions_count, 0),
      vpn_sessions_count: asNumber(totals?.vpn_sessions_count, 0),
      is_estimate_saved: true,
      estimation_disclaimer: disclaimer,
      note: disclaimer,
      by_server: byServer.map((r) => ({
        ...r,
        enabled: asBool(r.enabled),
        monthly_traffic_used_gb: asNumber(r.monthly_traffic_used_gb, 0),
        monthly_traffic_limit_gb: asNumber(r.monthly_traffic_limit_gb, 0),
        monthly_traffic_month: (r.monthly_traffic_month as string | null) ?? null,
        operational_limit_percent: asNumber(r.operational_limit_percent, 85),
        measured_vpn_rx_bytes: asNumber(r.measured_vpn_rx_bytes, 0),
        measured_vpn_tx_bytes: asNumber(r.measured_vpn_tx_bytes, 0),
        vpn_sessions_count: asNumber(r.vpn_sessions_count, 0),
        estimated_saved_bytes: asNumber(r.estimated_saved_bytes, 0),
        is_estimate_saved: true,
      })),
      by_reseller: byTenant.map((r) => ({
        ...r,
        measured_vpn_rx_bytes: asNumber(r.measured_vpn_rx_bytes, 0),
        measured_vpn_tx_bytes: asNumber(r.measured_vpn_tx_bytes, 0),
        direct_sessions_count: asNumber(r.direct_sessions_count, 0),
        vpn_sessions_count: asNumber(r.vpn_sessions_count, 0),
        estimated_saved_bytes: asNumber(r.estimated_saved_bytes, 0),
        is_estimate_saved: true,
      })),
      by_device: byDevice.map((r) => ({
        ...r,
        measured_vpn_rx_bytes: asNumber(r.measured_vpn_rx_bytes, 0),
        measured_vpn_tx_bytes: asNumber(r.measured_vpn_tx_bytes, 0),
        direct_sessions_count: asNumber(r.direct_sessions_count, 0),
        vpn_sessions_count: asNumber(r.vpn_sessions_count, 0),
        estimated_saved_bytes: asNumber(r.estimated_saved_bytes, 0),
        is_estimate_saved: true,
      })),
    });
  });

  // GET /api/v1/partner/overview (isolado no tenant_id do JWT; expõe aninhado + plano na raiz)
  router.get('/api/v1/partner/overview', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    await reconcileStaleDevicesOffline(app.db, undefined, partner.tenantId);
    const period = resolveTrafficPeriodFilter(ctx.query);

    const tenantRow = await app.db.queryOne<{
      slug: string;
      name: string;
      pix_config_json: string | null;
    }>(
      'SELECT slug, name, pix_config_json FROM tenants WHERE id = ?',
      [partner.tenantId],
    );
    const tenantSlug = tenantRow?.slug ?? '';
    const basePublicUrl = app.config.publicApiBaseUrl.replace(/\/+$/, '');
    const publicPageUrl = tenantSlug ? `${basePublicUrl}/${encodeURIComponent(tenantSlug)}` : null;

    const profile = await app.db.queryOne<{
      brand_name: string;
      support_whatsapp: string | null;
      credit_balance: number;
      unit_price_cents: number;
      default_offline_grace_hours: number;
    }>(
      'SELECT brand_name, support_whatsapp, credit_balance, unit_price_cents, default_offline_grace_hours FROM reseller_profiles WHERE tenant_id = ?',
      [partner.tenantId],
    );

    const devices = await app.db.queryOne<Record<string, unknown>>(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN online_status = 'ONLINE' THEN 1 ELSE 0 END) AS online,
        SUM(CASE WHEN online_status = 'PLAYING' THEN 1 ELSE 0 END) AS playing,
        SUM(CASE WHEN online_status = 'OFFLINE' THEN 1 ELSE 0 END) AS offline,
        SUM(CASE WHEN online_status = 'PENDING' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN online_status = 'BLOCKED' THEN 1 ELSE 0 END) AS blocked,
        SUM(CASE WHEN vpn_status = 'ACTIVE' THEN 1 ELSE 0 END) AS vpn_active,
        SUM(CASE WHEN vpn_status != 'ACTIVE' AND online_status IN ('ONLINE','PLAYING') THEN 1 ELSE 0 END) AS direct_active
      FROM devices WHERE tenant_id = ?`,
      [partner.tenantId],
    );

    const customers = await app.db.queryOne<{ total: number }>(
      'SELECT COUNT(*) AS total FROM customers WHERE tenant_id = ?',
      [partner.tenantId],
    );

    const licenses = await app.db.queryOne<{ total: number; active: number; suspended: number }>(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active,
        SUM(CASE WHEN status = 'SUSPENDED' THEN 1 ELSE 0 END) AS suspended
      FROM licenses WHERE tenant_id = ?`,
      [partner.tenantId],
    );

    const partnerTrafficPeriodSql =
      period.scope === 'month' ? 'AND period_bucket >= ? AND period_bucket < ?' : '';
    const partnerTrafficParams: SqlParam[] =
      period.scope === 'month'
        ? [partner.tenantId, period.startDate, period.endDateExclusive]
        : [partner.tenantId];

    const traffic = await app.db.queryOne<Record<string, unknown>>(
      `SELECT
        COALESCE(SUM(measured_vpn_rx_bytes), 0) AS measured_vpn_rx_bytes,
        COALESCE(SUM(measured_vpn_tx_bytes), 0) AS measured_vpn_tx_bytes,
        COALESCE(SUM(direct_sessions_count), 0) AS direct_sessions_count,
        COALESCE(SUM(vpn_sessions_count), 0) AS vpn_sessions_count,
        COALESCE(SUM(estimated_saved_bytes), 0) AS estimated_saved_bytes
      FROM traffic_metrics WHERE tenant_id = ? ${partnerTrafficPeriodSql}`,
      partnerTrafficParams,
    );

    const ops = await app.db.queryOne<{
      open_alerts: number;
      pending_updates: number;
      failed_installations: number;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM alerts WHERE tenant_id = ? AND status = 'OPEN') AS open_alerts,
        (SELECT COUNT(*) FROM update_jobs WHERE tenant_id = ? AND status IN ('PENDING', 'DOWNLOADING', 'DEFERRED')) AS pending_updates,
        (SELECT COUNT(*) FROM installation_jobs WHERE tenant_id = ? AND status = 'FAILED') AS failed_installations`,
      [partner.tenantId, partner.tenantId, partner.tenantId],
    );

    const devicesTotal = asNumber(devices?.total, 0);
    const devicesOnline = asNumber(devices?.online, 0);
    const devicesPlaying = asNumber(devices?.playing, 0);
    const devicesOffline = asNumber(devices?.offline, 0);
    const devicesPending = asNumber(devices?.pending, 0);
    const devicesBlocked = asNumber(devices?.blocked, 0);
    const devicesDirect = asNumber(devices?.direct_active, 0);
    const devicesVpn = asNumber(devices?.vpn_active, 0);

    const measuredRx = asNumber(traffic?.measured_vpn_rx_bytes, 0);
    const measuredTx = asNumber(traffic?.measured_vpn_tx_bytes, 0);
    const measuredTotal = measuredRx + measuredTx;
    const estimatedSaved = asNumber(traffic?.estimated_saved_bytes, 0);
    const licensesActive = asNumber(licenses?.active, 0);
    const licensesSuspended = asNumber(licenses?.suspended, 0);
    const openAlerts = asNumber(ops?.open_alerts, 0);
    const pendingUpdates = asNumber(ops?.pending_updates, 0);
    const failedInstalls = asNumber(ops?.failed_installations, 0);
    const planSummary = await getTenantPlanSummary(app.db, partner.tenantId);

    // Checklist "Comece em 3 Passos" calculado em tempo real (applications, pix_configs/launcher_profiles e customers)
    const tvAppCountRow = await app.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total
       FROM applications
       WHERE tenant_id = ? AND category = 'COMMERCIAL_TV' AND status = 'ACTIVE'`,
      [partner.tenantId],
    );
    const activeLauncherProfile = await app.db.queryOne<{
      theme_json: string | null;
      support_contact: string | null;
    }>(
      `SELECT theme_json, support_contact
       FROM launcher_profiles
       WHERE tenant_id = ? AND scope = 'TENANT_DEFAULT' AND is_active = ?
       ORDER BY version DESC LIMIT 1`,
      [partner.tenantId, true],
    );
    const activeTheme = parseJsonSafe<Record<string, unknown>>(activeLauncherProfile?.theme_json, {});
    const pixConfig = parseTenantPixConfig(tenantRow?.pix_config_json, {
      brandName: profile?.brand_name ?? tenantRow?.name,
      whatsapp: profile?.support_whatsapp,
    });
    const realWhatsapp = pickRealWhatsapp(
      activeTheme.support_whatsapp,
      pixConfig.support_whatsapp,
      profile?.support_whatsapp,
      activeLauncherProfile?.support_contact,
    );
    const hasTvApp = asNumber(tvAppCountRow?.total, 0) > 0;
    const hasRealWhatsappAndPix = Boolean(
      realWhatsapp && pixConfig.enabled && isRealPixKey(pixConfig.pix_key),
    );
    const customersTotal = asNumber(customers?.total, 0);
    const hasFirstCustomer = customersTotal > 0;
    const checklistCompletedCount =
      (hasTvApp ? 1 : 0) + (hasRealWhatsappAndPix ? 1 : 0) + (hasFirstCustomer ? 1 : 0);
    const onboardingChecklist = {
      has_tv_app: hasTvApp,
      has_real_whatsapp_and_pix: hasRealWhatsappAndPix,
      has_first_customer: hasFirstCustomer,
      completed_count: checklistCompletedCount,
      total_steps: 3,
      all_completed: checklistCompletedCount === 3,
    };

    sendJson(ctx.res, 200, {
      period_month: period.month,
      period_scope: period.scope,
      tenant_id: partner.tenantId,
      tenant_slug: tenantSlug,
      public_page_url: publicPageUrl,
      brand_name: profile?.brand_name ?? '',
      credit_balance: asNumber(profile?.credit_balance, 0),
      unit_price_cents: asNumber(profile?.unit_price_cents, 1500),
      customers_total: customersTotal,
      plan_summary: planSummary,
      onboarding_checklist: onboardingChecklist,
      // [B-04] Campos planos na raiz
      devices_total: devicesTotal,
      devices_online: devicesOnline,
      devices_playing: devicesPlaying,
      devices_offline: devicesOffline,
      devices_pending: devicesPending,
      devices_blocked: devicesBlocked,
      devices_direct: devicesDirect,
      direct_connections_count: devicesDirect,
      devices_vpn: devicesVpn,
      vpn_active_count: devicesVpn,
      licenses_active: licensesActive,
      licenses_suspended: licensesSuspended,
      measured_vpn_rx_bytes: measuredRx,
      measured_vpn_tx_bytes: measuredTx,
      measured_vpn_bytes: measuredTotal,
      estimated_saved_bytes: estimatedSaved,
      is_estimate_saved: true,
      updates_pending: pendingUpdates,
      installation_failures: failedInstalls,
      alerts_open: openAlerts,
      open_alerts: openAlerts,
      // Estrutura aninhada preservada
      devices: {
        total: devicesTotal,
        online: devicesOnline,
        playing: devicesPlaying,
        offline: devicesOffline,
        pending: devicesPending,
        blocked: devicesBlocked,
        direct_active: devicesDirect,
        vpn_active: devicesVpn,
      },
      licenses: {
        total: asNumber(licenses?.total, 0),
        active: licensesActive,
        suspended: licensesSuspended,
      },
      bandwidth: {
        period_month: period.month,
        period_scope: period.scope,
        measured_vpn_rx_bytes: measuredRx,
        measured_vpn_tx_bytes: measuredTx,
        measured_vpn_total_bytes: measuredTotal,
        estimated_saved_bytes: estimatedSaved,
        is_estimate_saved: true,
        direct_sessions_count: asNumber(traffic?.direct_sessions_count, 0),
        vpn_sessions_count: asNumber(traffic?.vpn_sessions_count, 0),
      },
    });
  });

  // [A-05] GET /api/v1/infra/metrics (Prometheus text format 0.0.4)
  router.get('/api/v1/infra/metrics', async (ctx) => {
    if (app.config.prometheusScrapeToken) {
      const auth = String(ctx.headers.authorization ?? '');
      const expected = `Bearer ${app.config.prometheusScrapeToken}`;
      if (auth !== expected) {
        throw new UnauthorizedError('Token de scrape Prometheus inválido ou ausente.');
      }
    }

    const secRows = await app.db.query<{ event_type: string; cnt: number }>(
      'SELECT event_type, COUNT(*) AS cnt FROM security_events GROUP BY event_type',
    );
    const devRow = await app.db.queryOne<{ total: number; vpn_active: number }>(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN vpn_status = 'ACTIVE' THEN 1 ELSE 0 END) AS vpn_active FROM devices`,
    );
    const vpsRow = await app.db.queryOne<{ total: number; healthy: number }>(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN health_status = 'HEALTHY' AND enabled = ? THEN 1 ELSE 0 END) AS healthy FROM vpn_servers`,
      [true],
    );

    const lines: string[] = [
      '# HELP http_requests_total Total de requisições HTTP processadas pelo backend NewLauncher',
      '# TYPE http_requests_total counter',
    ];

    for (const entry of app.httpMetrics.entries()) {
      const [key, count] = entry;
      const [method, route, status] = key.split('|');
      lines.push(
        `http_requests_total{method="${escapePromLabel(method ?? 'GET')}",route="${escapePromLabel(route ?? '/')}",status="${escapePromLabel(status ?? '200')}"} ${count}`,
      );
    }

    lines.push(
      '# HELP newlauncher_security_events_total Eventos de segurança registrados no backend por tipo',
      '# TYPE newlauncher_security_events_total counter',
    );
    let protectedViolationCount = 0;
    for (const r of secRows) {
      const count = asNumber(r.cnt, 0);
      if (r.event_type === 'PROTECTED_APP_VPN_VIOLATION') {
        protectedViolationCount = count;
      }
      lines.push(
        `newlauncher_security_events_total{event_type="${escapePromLabel(r.event_type)}"} ${count}`,
      );
    }
    // Expor explicitamente tanto PROTECTED_APP_VPN_VIOLATION quanto alias PROTECTED_APP_VPN_BLOCKED (alert-rules.yml:155)
    if (!secRows.some((r) => r.event_type === 'PROTECTED_APP_VPN_VIOLATION')) {
      lines.push(`newlauncher_security_events_total{event_type="PROTECTED_APP_VPN_VIOLATION"} 0`);
    }
    lines.push(
      `newlauncher_security_events_total{event_type="PROTECTED_APP_VPN_BLOCKED"} ${protectedViolationCount}`,
    );

    lines.push(
      '# HELP newlauncher_devices_total Total de dispositivos cadastrados',
      '# TYPE newlauncher_devices_total gauge',
      `newlauncher_devices_total ${asNumber(devRow?.total, 0)}`,
      '# HELP newlauncher_vpn_active_devices Dispositivos com sessão VPN ativa',
      '# TYPE newlauncher_vpn_active_devices gauge',
      `newlauncher_vpn_active_devices ${asNumber(devRow?.vpn_active, 0)}`,
      '# HELP newlauncher_vpn_servers_total Total de VPS VPN cadastradas',
      '# TYPE newlauncher_vpn_servers_total gauge',
      `newlauncher_vpn_servers_total ${asNumber(vpsRow?.total, 0)}`,
      '# HELP newlauncher_vpn_servers_healthy Total de VPS VPN saudáveis e habilitadas',
      '# TYPE newlauncher_vpn_servers_healthy gauge',
      `newlauncher_vpn_servers_healthy ${asNumber(vpsRow?.healthy, 0)}`,
    );

    const body = `${lines.join('\n')}\n`;
    ctx.res.statusCode = 200;
    ctx.res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    ctx.res.setHeader('Content-Length', Buffer.byteLength(body));
    ctx.res.end(body);
  });
}
