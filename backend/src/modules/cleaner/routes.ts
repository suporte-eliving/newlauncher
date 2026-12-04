import { nowIso } from '../../db/types.js';
import { recordAuditLog, upsertGroupedAlert } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId } from '../../shared/crypto.js';
import { BadRequestError, NotFoundError } from '../../shared/errors.js';
import { optionalNumber, requireString, sendJson, type MiniRouter } from '../../shared/http.js';
import {
  authenticateDevice,
  findTenantResourceOr404,
  requireMaster,
  requirePartner,
} from '../auth/guard.js';
import {
  CLEAN_ALERT_CODE,
  CLEAN_REPORT_EVENT_TYPE,
  computeCleanHealthStatus,
  getDeviceCleanHistory,
  type CleanExecutionMode,
  type CleanReportRecord,
  type CleanTriggerSource,
} from './service.js';

const VALID_MODES: readonly CleanExecutionMode[] = [
  'DEVICE_OWNER_SILENT',
  'GUIDED_USER_UNINSTALL',
  'CACHE_AND_PROCESS_ONLY',
] as const;

const VALID_TRIGGERS: readonly CleanTriggerSource[] = ['USER_CLICK', 'REMOTE_COMMAND'] as const;

function readPackageArray(body: Record<string, unknown>, key: string): string[] {
  const raw = body[key];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestError(`O campo '${key}' deve ser uma lista (array) de pacotes.`, 'VALIDATION_ERROR');
  }
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new BadRequestError(`Todos os itens de '${key}' devem ser strings.`, 'VALIDATION_ERROR');
    }
    const clean = item.trim();
    if (clean) seen.add(clean);
  }
  return Array.from(seen);
}

function readNonNegativeMetric(
  body: Record<string, unknown>,
  key: string,
  fallback = 0,
): number {
  const n = optionalNumber(body, key);
  if (n === null) return fallback;
  if (n < 0) {
    throw new BadRequestError(`O campo '${key}' não pode ser negativo.`, 'VALIDATION_ERROR');
  }
  return n;
}

export function registerCleanerRoutes(router: MiniRouter, app: AppContext): void {
  // POST /api/v1/device/clean-report (autenticado por device_token)
  router.post('/api/v1/device/clean-report', async (ctx) => {
    const dev = await authenticateDevice(app, ctx);
    const modeRaw = requireString(ctx.body, 'mode', 'mode').toUpperCase() as CleanExecutionMode;
    const triggeredByRaw = requireString(
      ctx.body,
      'triggered_by',
      'triggered_by',
    ).toUpperCase() as CleanTriggerSource;

    if (!VALID_MODES.includes(modeRaw)) {
      throw new BadRequestError(
        `mode inválido '${modeRaw}'. Use: ${VALID_MODES.join(', ')}.`,
        'VALIDATION_ERROR',
      );
    }
    if (!VALID_TRIGGERS.includes(triggeredByRaw)) {
      throw new BadRequestError(
        `triggered_by inválido '${triggeredByRaw}'. Use: ${VALID_TRIGGERS.join(', ')}.`,
        'VALIDATION_ERROR',
      );
    }

    const removedPackages = readPackageArray(ctx.body, 'removed_packages');
    const remainingRiskPackages = readPackageArray(ctx.body, 'remaining_risk_packages');
    const systemDropperPackages = readPackageArray(ctx.body, 'system_dropper_packages');
    const preservedSafePackages = readPackageArray(ctx.body, 'preserved_safe_packages');
    const firmwareCompromiseSignals = readPackageArray(ctx.body, 'firmware_compromise_signals');

    const totalAppsScanned = Math.floor(readNonNegativeMetric(ctx.body, 'total_apps_scanned', 0));
    const safeAppsPreserved = Math.floor(
      readNonNegativeMetric(ctx.body, 'safe_apps_preserved', preservedSafePackages.length),
    );
    const threatsDetected = Math.floor(readNonNegativeMetric(ctx.body, 'threats_detected', 0));
    const threatsRemoved = Math.floor(
      readNonNegativeMetric(ctx.body, 'threats_removed', removedPackages.length),
    );
    const systemDroppersDetected = Math.floor(
      readNonNegativeMetric(ctx.body, 'system_droppers_detected', systemDropperPackages.length),
    );
    const backgroundProcessesKilled = Math.floor(
      readNonNegativeMetric(ctx.body, 'background_processes_killed', 0),
    );
    const freedCacheMb = Math.round(readNonNegativeMetric(ctx.body, 'freed_cache_mb', 0) * 100) / 100;
    const ramBeforeMb = Math.floor(readNonNegativeMetric(ctx.body, 'ram_before_mb', 0));
    const ramAfterMb = Math.floor(readNonNegativeMetric(ctx.body, 'ram_after_mb', 0));
    const durationMs = Math.floor(readNonNegativeMetric(ctx.body, 'duration_ms', 0));

    const healthStatus = computeCleanHealthStatus({
      remainingRiskPackages,
      systemDropperPackages,
      systemDroppersDetected,
      firmwareCompromiseSignals,
    });

    const reportId = randomId();
    const now = nowIso();
    const record: CleanReportRecord = {
      report_id: reportId,
      event_type: CLEAN_REPORT_EVENT_TYPE,
      device_id: dev.deviceId,
      tenant_id: dev.tenantId,
      mode: modeRaw,
      triggered_by: triggeredByRaw,
      health_status: healthStatus,
      total_apps_scanned: totalAppsScanned,
      safe_apps_preserved: safeAppsPreserved,
      threats_detected: threatsDetected,
      threats_removed: threatsRemoved,
      system_droppers_detected: systemDroppersDetected,
      background_processes_killed: backgroundProcessesKilled,
      freed_cache_mb: freedCacheMb,
      ram_before_mb: ramBeforeMb,
      ram_after_mb: ramAfterMb,
      duration_ms: durationMs,
      removed_packages: removedPackages,
      remaining_risk_packages: remainingRiskPackages,
      system_dropper_packages: systemDropperPackages,
      preserved_safe_packages: preservedSafePackages,
      firmware_compromise_signals: firmwareCompromiseSignals,
      recorded_at: now,
    };

    const hasDropper =
      systemDropperPackages.length > 0 ||
      systemDroppersDetected > 0 ||
      firmwareCompromiseSignals.length > 0;
    const hasRemainingRisk = remainingRiskPackages.length > 0 || hasDropper;
    const remainingRiskCount =
      remainingRiskPackages.length +
      Math.max(systemDropperPackages.length, systemDroppersDetected) +
      firmwareCompromiseSignals.length;

    let alertAction: 'CREATED_OR_UPDATED' | 'RESOLVED' | 'NONE' = 'NONE';
    let alertId: string | null = null;

    await app.db.transaction(async (tx) => {
      // 1. Persiste telemetria estruturada do relatório na tabela oficial RLS-protected (`connectivity_events`)
      await tx.execute(
        `INSERT INTO connectivity_events (
          id, device_id, tenant_id, previous_state, new_state, reason_code,
          direct_ok, vpn_active, details_json, occurred_at
        ) VALUES (?, ?, ?, 'CLEAN_SCAN', ?, ?, ?, ?, ?, ?)`,
        [
          reportId,
          dev.deviceId,
          dev.tenantId,
          healthStatus,
          CLEAN_REPORT_EVENT_TYPE,
          true,
          false,
          JSON.stringify(record),
          now,
        ],
      );

      // 2. Persiste trilha de auditoria oficial (`audit_logs`)
      await recordAuditLog(tx, {
        actorUserId: null,
        actorRole: 'device',
        targetTenantId: dev.tenantId,
        action: 'DEVICE_CLEAN_EXECUTED',
        entityType: 'device',
        entityId: dev.deviceId,
        justification: `Limpeza On-Device executada (${modeRaw} / ${triggeredByRaw}) — resultado: ${healthStatus}`,
        ipAddress: ctx.ip,
        after: record,
      });

      // 3. Alertas automáticos inteligentes
      if (hasRemainingRisk) {
        const severity = hasDropper ? 'CRITICAL' : 'WARNING';
        const parts: string[] = [];
        if (systemDropperPackages.length > 0 || systemDroppersDetected > 0) {
          parts.push(
            systemDropperPackages.length > 0
              ? `Droppers de firmware detectados (somente leitura /system): ${systemDropperPackages.join(', ')}`
              : `${systemDroppersDetected} dropper(s) de firmware detectado(s) em /system (somente leitura)`,
          );
        }
        if (firmwareCompromiseSignals.length > 0) {
          parts.push(`Sinais de firmware comprometido: ${firmwareCompromiseSignals.join(', ')}`);
        }
        if (remainingRiskPackages.length > 0) {
          parts.push(`Apps terceiros de risco pendentes de remoção: ${remainingRiskPackages.join(', ')}`);
        }
        const upserted = await upsertGroupedAlert(tx, {
          tenantId: dev.tenantId,
          deviceId: dev.deviceId,
          severity,
          category: CLEAN_ALERT_CODE,
          fingerprint: `${CLEAN_ALERT_CODE}:${dev.deviceId}`,
          title: hasDropper
            ? 'Risco de firmware (dropper em /system) detectado na TV Box'
            : 'Aplicativos de risco ainda presentes após limpeza',
          message: parts.join(' | '),
          webhookUrl: app.config.alertWebhookUrl,
        });
        alertAction = 'CREATED_OR_UPDATED';
        alertId = upserted.id;
      } else {
        const resolved = await tx.execute(
          `UPDATE alerts
           SET status = 'RESOLVED', last_seen_at = ?
           WHERE tenant_id = ? AND device_id = ? AND category = ? AND status != 'RESOLVED'`,
          [now, dev.tenantId, dev.deviceId, CLEAN_ALERT_CODE],
        );
        alertAction = resolved.changes > 0 ? 'RESOLVED' : 'NONE';
      }
    });

    sendJson(ctx.res, 201, {
      report_id: reportId,
      device_id: dev.deviceId,
      health_status: healthStatus,
      alert_action: alertAction,
      alert_id: alertId,
      remaining_risk_count: remainingRiskCount,
      recorded_at: now,
    });
  });

  // GET /api/v1/partner/devices/:id/clean-history (Multi-Tenant Zero-Trust -> 404 cross-tenant!)
  router.get('/api/v1/partner/devices/:id/clean-history', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const deviceId = ctx.params.id!;
    await findTenantResourceOr404(
      app.db,
      'devices',
      deviceId,
      partner,
      ctx.ip,
      'Dispositivo não encontrado.',
    );

    const summary = await getDeviceCleanHistory(app.db, deviceId, partner.tenantId);
    sendJson(ctx.res, 200, summary, { total: summary.total_cleans });
  });

  // GET /api/v1/master/devices/:id/clean-history (super_admin + auditoria obrigatória)
  router.get('/api/v1/master/devices/:id/clean-history', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const deviceId = ctx.params.id!;
    const devRow = await app.db.queryOne<{ id: string; tenant_id: string }>(
      'SELECT id, tenant_id FROM devices WHERE id = ?',
      [deviceId],
    );
    if (!devRow) {
      throw new NotFoundError('Dispositivo não encontrado.');
    }

    const summary = await getDeviceCleanHistory(app.db, deviceId);

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: devRow.tenant_id,
      action: 'MASTER_VIEW_DEVICE_CLEAN_HISTORY',
      entityType: 'device',
      entityId: deviceId,
      justification: String(
        ctx.headers['x-audit-justification'] ?? 'Consulta de histórico de limpeza On-Device no Painel Master',
      ),
      ipAddress: ctx.ip,
    });

    sendJson(ctx.res, 200, summary, { total: summary.total_cleans });
  });
}
