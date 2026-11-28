import type { DbExecutor } from '../db/types.js';
import { nowIso } from '../db/types.js';
import { randomId } from './crypto.js';

export interface AuditLogInput {
  actorUserId: string | null;
  actorRole: string;
  targetTenantId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  justification?: string | null;
  ipAddress?: string | null;
  before?: unknown;
  after?: unknown;
}

export async function recordAuditLog(db: DbExecutor, input: AuditLogInput): Promise<string> {
  const id = randomId();
  await db.execute(
    `INSERT INTO audit_logs (
      id, actor_user_id, actor_role, target_tenant_id, action, entity_type,
      entity_id, justification, ip_address, before_json, after_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.actorUserId,
      input.actorRole,
      input.targetTenantId ?? null,
      input.action,
      input.entityType,
      input.entityId ?? null,
      input.justification ?? null,
      input.ipAddress ?? null,
      input.before !== undefined ? JSON.stringify(input.before) : null,
      input.after !== undefined ? JSON.stringify(input.after) : null,
      nowIso(),
    ],
  );
  return id;
}

export interface SecurityEventInput {
  tenantId?: string | null;
  actorUserId?: string | null;
  deviceId?: string | null;
  eventType: string;
  severity?: 'INFO' | 'WARNING' | 'CRITICAL';
  ipAddress?: string | null;
  details?: Record<string, unknown>;
}

export async function recordSecurityEvent(db: DbExecutor, input: SecurityEventInput): Promise<string> {
  const id = randomId();
  await db.execute(
    `INSERT INTO security_events (
      id, tenant_id, actor_user_id, device_id, event_type, severity, ip_address, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.tenantId ?? null,
      input.actorUserId ?? null,
      input.deviceId ?? null,
      input.eventType,
      input.severity ?? 'WARNING',
      input.ipAddress ?? null,
      JSON.stringify(input.details ?? {}),
      nowIso(),
    ],
  );
  return id;
}

export interface AlertUpsertInput {
  tenantId?: string | null;
  deviceId?: string | null;
  vpnServerId?: string | null;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  category: string;
  fingerprint: string;
  title: string;
  message: string;
  webhookUrl?: string | null;
}

export async function upsertGroupedAlert(
  db: DbExecutor,
  input: AlertUpsertInput,
): Promise<{ id: string; occurrenceCount: number; created: boolean }> {
  const now = nowIso();
  const existing = await db.queryOne<{ id: string; occurrence_count: number; webhook_dispatched: unknown }>(
    input.tenantId
      ? `SELECT id, occurrence_count, webhook_dispatched FROM alerts
         WHERE tenant_id = ? AND fingerprint = ? AND status != 'RESOLVED'
         ORDER BY last_seen_at DESC LIMIT 1`
      : `SELECT id, occurrence_count, webhook_dispatched FROM alerts
         WHERE tenant_id IS NULL AND fingerprint = ? AND status != 'RESOLVED'
         ORDER BY last_seen_at DESC LIMIT 1`,
    input.tenantId ? [input.tenantId, input.fingerprint] : [input.fingerprint],
  );

  if (existing) {
    const nextCount = Number(existing.occurrence_count) + 1;
    await db.execute(
      `UPDATE alerts SET occurrence_count = ?, message = ?, severity = ?, last_seen_at = ? WHERE id = ?`,
      [nextCount, input.message, input.severity, now, existing.id],
    );
    return { id: existing.id, occurrenceCount: nextCount, created: false };
  }

  const id = randomId();
  let webhookDispatched = false;

  if (input.webhookUrl && input.severity === 'CRITICAL') {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const resp = await fetch(input.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alert_id: id,
          tenant_id: input.tenantId ?? null,
          severity: input.severity,
          category: input.category,
          fingerprint: input.fingerprint,
          title: input.title,
          message: input.message,
          occurred_at: now,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      webhookDispatched = resp.ok;
    } catch {
      webhookDispatched = false;
    }
  }

  await db.execute(
    `INSERT INTO alerts (
      id, tenant_id, device_id, vpn_server_id, severity, category, fingerprint,
      title, message, occurrence_count, status, webhook_dispatched, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'OPEN', ?, ?, ?)`,
    [
      id,
      input.tenantId ?? null,
      input.deviceId ?? null,
      input.vpnServerId ?? null,
      input.severity,
      input.category,
      input.fingerprint,
      input.title,
      input.message,
      webhookDispatched,
      now,
      now,
    ],
  );

  return { id, occurrenceCount: 1, created: true };
}
