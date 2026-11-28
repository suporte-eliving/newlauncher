import { asBool } from '../../db/types.js';
import { recordAuditLog } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { BadRequestError, NotFoundError } from '../../shared/errors.js';
import { optionalString, requireString, sendJson, type MiniRouter } from '../../shared/http.js';
import { findTenantResourceOr404, requireMaster, requirePartner } from '../auth/guard.js';

const VALID_ALERT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const;

export function registerAlertRoutes(router: MiniRouter, app: AppContext): void {
  // GET /api/v1/master/alerts
  router.get('/api/v1/master/alerts', async (ctx) => {
    await requireMaster(app, ctx);
    const status = ctx.query.get('status');
    const severity = ctx.query.get('severity');
    const clauses: string[] = [];
    const params: string[] = [];
    if (status) {
      clauses.push('status = ?');
      params.push(status);
    }
    if (severity) {
      clauses.push('severity = ?');
      params.push(severity);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await app.db.query<Record<string, unknown>>(
      `SELECT * FROM alerts ${where} ORDER BY last_seen_at DESC LIMIT 200`,
      params,
    );
    sendJson(
      ctx.res,
      200,
      rows.map((r) => ({ ...r, webhook_dispatched: asBool(r.webhook_dispatched) })),
      { total: rows.length },
    );
  });

  // PATCH /api/v1/master/alerts/:id
  router.patch('/api/v1/master/alerts/:id', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const id = ctx.params.id!;
    const status = requireString(ctx.body, 'status', 'status').toUpperCase();
    if (!VALID_ALERT_STATUSES.includes(status as (typeof VALID_ALERT_STATUSES)[number])) {
      throw new BadRequestError(`status deve ser: ${VALID_ALERT_STATUSES.join(', ')}.`);
    }

    const existing = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM alerts WHERE id = ?',
      [id],
    );
    if (!existing) throw new NotFoundError('Alerta não encontrado.');

    await app.db.execute('UPDATE alerts SET status = ? WHERE id = ?', [status, id]);
    const updated = await app.db.queryOne<Record<string, unknown>>('SELECT * FROM alerts WHERE id = ?', [id]);

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      targetTenantId: (existing.tenant_id as string | null) ?? null,
      action: 'UPDATE_ALERT_STATUS',
      entityType: 'alert',
      entityId: id,
      justification: optionalString(ctx.body, 'justification') ?? `Alteração de status de alerta para ${status}`,
      ipAddress: ctx.ip,
      before: { status: existing.status },
      after: { status },
    });

    sendJson(ctx.res, 200, updated ? { ...updated, webhook_dispatched: asBool(updated.webhook_dispatched) } : null);
  });

  // GET /api/v1/partner/alerts
  router.get('/api/v1/partner/alerts', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const status = ctx.query.get('status');
    const rows = await app.db.query<Record<string, unknown>>(
      status
        ? 'SELECT * FROM alerts WHERE tenant_id = ? AND status = ? ORDER BY last_seen_at DESC LIMIT 200'
        : 'SELECT * FROM alerts WHERE tenant_id = ? ORDER BY last_seen_at DESC LIMIT 200',
      status ? [partner.tenantId, status] : [partner.tenantId],
    );
    sendJson(
      ctx.res,
      200,
      rows.map((r) => ({ ...r, webhook_dispatched: asBool(r.webhook_dispatched) })),
      { total: rows.length },
    );
  });

  // PATCH /api/v1/partner/alerts/:id
  router.patch('/api/v1/partner/alerts/:id', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    const id = ctx.params.id!;
    const status = requireString(ctx.body, 'status', 'status').toUpperCase();
    if (!VALID_ALERT_STATUSES.includes(status as (typeof VALID_ALERT_STATUSES)[number])) {
      throw new BadRequestError(`status deve ser: ${VALID_ALERT_STATUSES.join(', ')}.`);
    }

    await findTenantResourceOr404(app.db, 'alerts', id, partner, ctx.ip, 'Alerta não encontrado.');
    await app.db.execute('UPDATE alerts SET status = ? WHERE id = ? AND tenant_id = ?', [
      status,
      id,
      partner.tenantId,
    ]);
    const updated = await app.db.queryOne<Record<string, unknown>>(
      'SELECT * FROM alerts WHERE id = ? AND tenant_id = ?',
      [id, partner.tenantId],
    );
    sendJson(ctx.res, 200, updated ? { ...updated, webhook_dispatched: asBool(updated.webhook_dispatched) } : null);
  });
}
