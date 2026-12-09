import { asBool, asNumber, nowIso } from '../../db/types.js';
import { recordAuditLog, recordSecurityEvent, upsertGroupedAlert } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { randomId, randomToken, sha256Hex } from '../../shared/crypto.js';
import { getLocalDateBucket, getLocalMonthKey, isValidMonthKey } from '../../shared/date.js';
import { BadRequestError, NotFoundError, UnauthorizedError } from '../../shared/errors.js';
import {
  optionalBoolean,
  optionalNumber,
  optionalString,
  requireString,
  sendJson,
  type MiniRouter,
} from '../../shared/http.js';
import { requireMaster } from '../auth/guard.js';
import { listEligibleVpnServers, revokeDeviceVpnAccess, type VpnServerRow } from './policy.js';

const VALID_VPN_HEALTH_STATUSES = ['HEALTHY', 'DEGRADED', 'OVERLOADED', 'OFFLINE'] as const;
const VPN_ENDPOINT_HOST_REGEX = /^[a-zA-Z0-9.:_-]{2,253}$/;
const VPN_SUBNET_CIDR_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/;

function isValidIpv4Cidr(cidr: string): boolean {
  const m = VPN_SUBNET_CIDR_REGEX.exec(cidr);
  if (!m) return false;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  const prefix = Number(m[5]);
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return false;
  return Number.isInteger(prefix) && prefix >= 8 && prefix <= 30;
}

function nonNegativeInt(value: unknown): number {
  const n = asNumber(value, 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

function sanitizeServerForApi(row: VpnServerRow): Record<string, unknown> {
  const { agent_key_hash: _hidden, ...rest } = row;
  return {
    ...rest,
    enabled: asBool(row.enabled),
  };
}

export function registerVpnRoutes(router: MiniRouter, app: AppContext): void {
  // Baseline em memória (por instância de app) para fallback seguro de wg-agents legados sem rx_delta_bytes/tx_delta_bytes
  const legacyPeerCounters = new Map<string, { rx: number; tx: number }>();
  // GET /api/v1/master/vpn-servers
  router.get('/api/v1/master/vpn-servers', async (ctx) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query<VpnServerRow>(
      'SELECT * FROM vpn_servers ORDER BY priority ASC, latency_ms ASC, created_at ASC',
    );
    const eligible = await listEligibleVpnServers(app.db);
    const eligibleIds = new Set(eligible.map((s) => s.id));

    sendJson(
      ctx.res,
      200,
      rows.map((r) => ({
        ...sanitizeServerForApi(r),
        eligible_for_new_sessions: eligibleIds.has(r.id),
      })),
      { total: rows.length, eligible_count: eligible.length },
    );
  });

  // POST /api/v1/master/vpn-servers
  router.post('/api/v1/master/vpn-servers', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const name = requireString(ctx.body, 'name', 'nome da VPS');
    const provider = requireString(ctx.body, 'provider', 'provedor');
    const endpointHost = requireString(ctx.body, 'endpoint_host', 'endpoint_host');
    const publicKey = requireString(ctx.body, 'public_key', 'public_key');
    const region = optionalString(ctx.body, 'region') ?? 'BR-SP';
    const city = optionalString(ctx.body, 'city') ?? 'São Paulo';
    const wgPort = Math.round(optionalNumber(ctx.body, 'wg_port') ?? 51820);
    const subnetCidr = optionalString(ctx.body, 'subnet_cidr') ?? '10.90.10.0/24';
    const nominalCap = Math.round(optionalNumber(ctx.body, 'nominal_capacity_devices') ?? 100);
    const measuredMbps = Math.round(optionalNumber(ctx.body, 'measured_capacity_mbps') ?? 250);
    const monthlyLimitGb = Math.round(optionalNumber(ctx.body, 'monthly_traffic_limit_gb') ?? 2000);
    const opLimitPct = Math.round(optionalNumber(ctx.body, 'operational_limit_percent') ?? 85);
    const latencyMs = Math.round(optionalNumber(ctx.body, 'latency_ms') ?? 15);
    const priority = Math.round(optionalNumber(ctx.body, 'priority') ?? 50);
    const healthStatus = optionalString(ctx.body, 'health_status') ?? 'HEALTHY';
    const enabled = optionalBoolean(ctx.body, 'enabled') ?? true;
    const providedAgentKey = optionalString(ctx.body, 'agent_key');
    const rawAgentKey = providedAgentKey ?? `nl_vps_${randomToken(24)}`;
    const agentKeyHash = sha256Hex(rawAgentKey);
    const justification =
      optionalString(ctx.body, 'justification') ??
      String(ctx.headers['x-audit-justification'] ?? 'Provisionamento de nova VPS WireGuard');

    const id = randomId();
    const now = nowIso();

    await app.db.execute(
      `INSERT INTO vpn_servers (
        id, name, provider, region, city, endpoint_host, wg_port, public_key, subnet_cidr,
        nominal_capacity_devices, measured_capacity_mbps, monthly_traffic_limit_gb,
        operational_limit_percent, active_devices_count, current_bandwidth_mbps,
        monthly_traffic_used_gb, latency_ms, health_status, access_policy_json,
        agent_key_hash, priority, enabled, last_check_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        name,
        provider,
        region,
        city,
        endpointHost,
        wgPort,
        publicKey,
        subnetCidr,
        nominalCap,
        measuredMbps,
        monthlyLimitGb,
        opLimitPct,
        latencyMs,
        healthStatus,
        JSON.stringify(ctx.body.access_policy ?? { allow_p2p: false, anti_proxy: true }),
        agentKeyHash,
        priority,
        enabled,
        now,
        now,
      ],
    );

    const created = await app.db.queryOne<VpnServerRow>('SELECT * FROM vpn_servers WHERE id = ?', [id]);
    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      action: 'CREATE_VPN_SERVER',
      entityType: 'vpn_server',
      entityId: id,
      justification,
      ipAddress: ctx.ip,
      after: created ? sanitizeServerForApi(created) : null,
    });

    sendJson(ctx.res, 201, {
      ...(created ? sanitizeServerForApi(created) : { id }),
      agent_key: rawAgentKey,
    });
  });

  // PATCH /api/v1/master/vpn-servers/:id
  router.patch('/api/v1/master/vpn-servers/:id', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const id = ctx.params.id!;
    const existing = await app.db.queryOne<VpnServerRow>('SELECT * FROM vpn_servers WHERE id = ?', [id]);
    if (!existing) {
      throw new NotFoundError('Servidor VPN não encontrado.');
    }

    const updates: string[] = [];
    const values: (string | number | boolean | null)[] = [];

    const strFields = ['name', 'provider', 'region', 'city', 'endpoint_host', 'public_key', 'subnet_cidr', 'health_status'] as const;
    for (const f of strFields) {
      if (!Object.prototype.hasOwnProperty.call(ctx.body, f) || ctx.body[f] === undefined) {
        continue;
      }
      const v = optionalString(ctx.body, f);
      if (v === null) {
        throw new BadRequestError(`O campo '${f}' não pode ser vazio.`, 'VALIDATION_ERROR');
      }
      if (f === 'endpoint_host') {
        if (!VPN_ENDPOINT_HOST_REGEX.test(v) || v.includes('://')) {
          throw new BadRequestError(
            "endpoint_host inválido. Informe um IP ou domínio válido sem protocolo (ex.: 'sp1.vpn.seudominio.com').",
            'VALIDATION_ERROR',
          );
        }
      } else if (f === 'public_key') {
        if (/\s/.test(v) || v.length < 16 || v.length > 128) {
          throw new BadRequestError(
            'public_key WireGuard inválida. Informe uma chave pública válida sem espaços.',
            'VALIDATION_ERROR',
          );
        }
      } else if (f === 'subnet_cidr') {
        if (!isValidIpv4Cidr(v)) {
          throw new BadRequestError(
            "subnet_cidr inválido. Use formato CIDR IPv4 válido (ex.: '10.90.10.0/24').",
            'VALIDATION_ERROR',
          );
        }
      } else if (f === 'health_status') {
        const upperHealth = v.toUpperCase();
        if (
          !VALID_VPN_HEALTH_STATUSES.includes(
            upperHealth as (typeof VALID_VPN_HEALTH_STATUSES)[number],
          )
        ) {
          throw new BadRequestError(
            `health_status inválido. Use: ${VALID_VPN_HEALTH_STATUSES.join(', ')}.`,
            'VALIDATION_ERROR',
          );
        }
        updates.push(`${f} = ?`);
        values.push(upperHealth);
        continue;
      }
      updates.push(`${f} = ?`);
      values.push(v);
    }

    const intFields = new Set<string>([
      'wg_port',
      'nominal_capacity_devices',
      'measured_capacity_mbps',
      'monthly_traffic_limit_gb',
      'operational_limit_percent',
      'active_devices_count',
      'latency_ms',
      'priority',
    ]);
    const numFields = [
      'wg_port',
      'nominal_capacity_devices',
      'measured_capacity_mbps',
      'monthly_traffic_limit_gb',
      'operational_limit_percent',
      'active_devices_count',
      'current_bandwidth_mbps',
      'monthly_traffic_used_gb',
      'latency_ms',
      'priority',
    ] as const;
    for (const f of numFields) {
      if (!Object.prototype.hasOwnProperty.call(ctx.body, f) || ctx.body[f] === undefined) {
        continue;
      }
      const v = optionalNumber(ctx.body, f);
      if (v === null) {
        throw new BadRequestError(`O campo '${f}' deve ser um número válido.`, 'VALIDATION_ERROR');
      }
      const finalVal = intFields.has(f) ? Math.round(v) : v;
      if (f === 'wg_port' && (finalVal < 1 || finalVal > 65535)) {
        throw new BadRequestError(
          'wg_port inválido. Informe uma porta UDP entre 1 e 65535.',
          'VALIDATION_ERROR',
        );
      }
      if (f === 'nominal_capacity_devices' && finalVal < 1) {
        throw new BadRequestError(
          'nominal_capacity_devices deve ser maior ou igual a 1.',
          'VALIDATION_ERROR',
        );
      }
      if (f === 'operational_limit_percent' && (finalVal < 10 || finalVal > 100)) {
        throw new BadRequestError(
          'operational_limit_percent deve estar entre 10 e 100.',
          'VALIDATION_ERROR',
        );
      }
      if (
        (f === 'active_devices_count' ||
          f === 'latency_ms' ||
          f === 'measured_capacity_mbps' ||
          f === 'monthly_traffic_limit_gb' ||
          f === 'current_bandwidth_mbps' ||
          f === 'monthly_traffic_used_gb') &&
        finalVal < 0
      ) {
        throw new BadRequestError(`O campo '${f}' não pode ser negativo.`, 'VALIDATION_ERROR');
      }
      updates.push(`${f} = ?`);
      values.push(finalVal);
    }

    const en = optionalBoolean(ctx.body, 'enabled');
    if (en !== null) {
      updates.push('enabled = ?');
      values.push(en);
    }

    if (updates.length === 0) {
      throw new BadRequestError('Nenhum campo válido enviado para atualização do servidor VPN.');
    }

    updates.push('last_check_at = ?');
    values.push(nowIso());
    values.push(id);

    await app.db.execute(`UPDATE vpn_servers SET ${updates.join(', ')} WHERE id = ?`, values);
    const updated = await app.db.queryOne<VpnServerRow>('SELECT * FROM vpn_servers WHERE id = ?', [id]);

    if (updated) {
      const updatedEnabled = asBool(updated.enabled);
      if (!updatedEnabled || updated.health_status === 'HEALTHY') {
        await app.db.execute(
          `UPDATE alerts
           SET status = 'RESOLVED', last_seen_at = ?
           WHERE vpn_server_id = ? AND category = 'INFRA_VPN' AND status IN ('OPEN', 'ACKNOWLEDGED')`,
          [nowIso(), id],
        );
      } else if (updated.health_status === 'OVERLOADED' || updated.health_status === 'OFFLINE') {
        await upsertGroupedAlert(app.db, {
          tenantId: null,
          vpnServerId: id,
          severity: 'CRITICAL',
          category: 'INFRA_VPN',
          fingerprint: `vpn_server_health:${id}:${updated.health_status}`,
          title: `VPS VPN ${updated.name} em estado ${updated.health_status}`,
          message: `Failover automático acionado para evitar novas sessões em ${updated.name} (${updated.city}).`,
          webhookUrl: app.config.alertWebhookUrl,
        });
      }
    }

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      action: 'UPDATE_VPN_SERVER',
      entityType: 'vpn_server',
      entityId: id,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(ctx.headers['x-audit-justification'] ?? 'Atualização de servidor VPN'),
      ipAddress: ctx.ip,
      before: sanitizeServerForApi(existing),
      after: updated ? sanitizeServerForApi(updated) : null,
    });

    sendJson(ctx.res, 200, updated ? sanitizeServerForApi(updated) : null);
  });

  // POST /api/v1/master/vpn-servers/:id/rotate-key
  router.post('/api/v1/master/vpn-servers/:id/rotate-key', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const id = ctx.params.id!;
    const existing = await app.db.queryOne<VpnServerRow>('SELECT * FROM vpn_servers WHERE id = ?', [id]);
    if (!existing) {
      throw new NotFoundError('Servidor VPN não encontrado.');
    }

    const agentKey = `nl_vps_${randomToken(24)}`;
    const agentKeyHash = sha256Hex(agentKey);
    const now = nowIso();

    await app.db.execute(
      'UPDATE vpn_servers SET agent_key_hash = ?, last_check_at = ? WHERE id = ?',
      [agentKeyHash, now, id],
    );

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      action: 'ROTATE_VPN_SERVER_KEY',
      entityType: 'vpn_server',
      entityId: id,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(
          ctx.headers['x-audit-justification'] ??
            'Rotação da chave X-VPN-Server-Key do wg-agent',
        ),
      ipAddress: ctx.ip,
      before: { id: existing.id, name: existing.name, rotated: false },
      after: { id: existing.id, name: existing.name, rotated: true, rotated_at: now },
    });

    sendJson(ctx.res, 200, {
      id: existing.id,
      name: existing.name,
      agent_key: agentKey,
    });
  });

  // GET /api/v1/master/protected-apps
  router.get('/api/v1/master/protected-apps', async (ctx) => {
    await requireMaster(app, ctx);
    const rows = await app.db.query(
      'SELECT * FROM protected_applications ORDER BY category ASC, package_name ASC',
    );
    sendJson(
      ctx.res,
      200,
      rows.map((r) => ({ ...r, immutable: asBool(r.immutable) })),
      {
        total: rows.length,
        never_route_prefixes: app.policy.never_route_prefixes,
      },
    );
  });

  // POST /api/v1/master/protected-apps (permite adicionar novos pacotes à lista imutável; nunca remover!)
  router.post('/api/v1/master/protected-apps', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const packageName = requireString(ctx.body, 'package_name', 'package_name').toLowerCase();
    const displayName = requireString(ctx.body, 'display_name', 'display_name');
    const category = optionalString(ctx.body, 'category') ?? 'CUSTOM_PROTECTED';
    const reason =
      optionalString(ctx.body, 'reason') ?? 'Adicionado pelo Master como aplicativo protegido fora da VPN';

    const id = randomId();
    const now = nowIso();
    await app.db.execute(
      `INSERT INTO protected_applications (id, package_name, display_name, category, reason, immutable, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, packageName, displayName, category, reason, true, now],
    );

    // Desabilita imediatamente qualquer política VPN, entitlement, sessão e peer preexistentes para este pacote!
    const affectedDevices = await app.db.query<{ tenant_id: string; device_id: string }>(
      'SELECT DISTINCT tenant_id, device_id FROM vpn_app_policies WHERE LOWER(package_name) = ? AND enabled = ?',
      [packageName, true],
    );
    await app.db.execute(
      'UPDATE vpn_app_policies SET enabled = ?, updated_at = ? WHERE LOWER(package_name) = ?',
      [false, now, packageName],
    );
    await app.db.execute(
      `UPDATE license_entitlements SET vpn_authorized = ?, status = 'REVOKED'
       WHERE application_id IN (SELECT id FROM applications WHERE LOWER(package_name) = ?)`,
      [false, packageName],
    );
    await app.db.execute(
      `UPDATE applications SET default_vpn_eligible = ?, updated_at = ? WHERE LOWER(package_name) = ?`,
      [false, now, packageName],
    );
    for (const dev of affectedDevices) {
      await revokeDeviceVpnAccess(app.db, dev.tenant_id, dev.device_id, 'APP_ADDED_TO_PROTECTED_LIST');
    }

    await recordAuditLog(app.db, {
      actorUserId: master.id,
      actorRole: master.role,
      action: 'ADD_PROTECTED_APP',
      entityType: 'protected_application',
      entityId: id,
      justification:
        optionalString(ctx.body, 'justification') ??
        String(ctx.headers['x-audit-justification'] ?? 'Inclusão na lista de apps protegidos fora da VPN'),
      ipAddress: ctx.ip,
      after: { id, package_name: packageName, display_name: displayName, category, reason },
    });

    sendJson(ctx.res, 201, {
      id,
      package_name: packageName,
      display_name: displayName,
      category,
      reason,
      immutable: true,
      created_at: now,
    });
  });

  // POST /api/v1/infra/wg-agent/heartbeat (autenticado via X-VPN-Server-Key)
  router.post('/api/v1/infra/wg-agent/heartbeat', async (ctx) => {
    app.rateLimiter.check(`wg-agent:${ctx.ip}`, 120, 60_000);
    const serverKey = String(ctx.headers['x-vpn-server-key'] ?? '').trim();
    if (!serverKey) {
      throw new UnauthorizedError('Cabeçalho X-VPN-Server-Key obrigatório para o wg-agent.');
    }

    const keyHash = sha256Hex(serverKey);
    const server = await app.db.queryOne<VpnServerRow>(
      'SELECT * FROM vpn_servers WHERE agent_key_hash = ?',
      [keyHash],
    );
    if (!server) {
      await recordSecurityEvent(app.db, {
        eventType: 'WG_AGENT_INVALID_KEY',
        severity: 'CRITICAL',
        ipAddress: ctx.ip,
        details: { path: ctx.path },
      });
      throw new UnauthorizedError('Chave X-VPN-Server-Key não reconhecida.');
    }

    const nowDate = new Date();
    const now = nowDate.toISOString();

    const activeDevices = Math.max(
      0,
      Math.round(optionalNumber(ctx.body, 'active_devices_count') ?? asNumber(server.active_devices_count, 0)),
    );
    const currentBw = Math.max(
      0,
      optionalNumber(ctx.body, 'current_bandwidth_mbps') ?? asNumber(server.current_bandwidth_mbps, 0),
    );
    const rawMonthKey = optionalString(ctx.body, 'month_key');
    const currentMonth = isValidMonthKey(rawMonthKey) ? rawMonthKey.trim() : getLocalMonthKey(nowDate);
    const storedMonth =
      typeof server.monthly_traffic_month === 'string' && server.monthly_traffic_month.trim()
        ? server.monthly_traffic_month.trim()
        : null;
    const storedUsedGb = Math.max(0, asNumber(server.monthly_traffic_used_gb, 0));
    const incomingRawGb = optionalNumber(ctx.body, 'monthly_traffic_used_gb');
    const incomingUsedGb =
      incomingRawGb !== null
        ? Math.max(0, incomingRawGb)
        : storedMonth === currentMonth || storedMonth === null
          ? storedUsedGb
          : 0;
    // Proteção contra reset acidental dentro do mesmo mês (ex.: perda/corrupção de traffic-state.json)
    const effectiveUsedGb =
      storedMonth === currentMonth ? Math.max(storedUsedGb, incomingUsedGb) : incomingUsedGb;

    const latencyMs = Math.max(
      0,
      Math.round(optionalNumber(ctx.body, 'latency_ms') ?? asNumber(server.latency_ms, 15)),
    );
    const reportedHealth = optionalString(ctx.body, 'health_status') as VpnServerRow['health_status'] | null;

    // Recalcula saúde caso carga de devices, banda ou franquia mensal exceda os limiares unificados
    const nominal = Math.max(1, asNumber(server.nominal_capacity_devices, 100));
    const limitPct = asNumber(server.operational_limit_percent, 85);
    const limitGb = asNumber(server.monthly_traffic_limit_gb, 2000);
    const trafficPercent = limitGb > 0 ? (effectiveUsedGb / limitGb) * 100 : 0;
    const warnThreshold = limitPct;
    const trafficCritical = trafficPercent >= 95;
    const trafficWarning = !trafficCritical && trafficPercent >= warnThreshold;

    const computedOverloaded =
      activeDevices >= nominal ||
      (activeDevices / nominal) * 100 >= limitPct ||
      (asNumber(server.measured_capacity_mbps, 250) > 0 &&
        (currentBw / asNumber(server.measured_capacity_mbps, 250)) * 100 >= limitPct) ||
      trafficCritical;

    const validReportedHealth =
      reportedHealth && ['HEALTHY', 'DEGRADED', 'OVERLOADED', 'OFFLINE'].includes(reportedHealth)
        ? reportedHealth
        : null;

    const finalHealth: VpnServerRow['health_status'] =
      validReportedHealth === 'OFFLINE'
        ? 'OFFLINE'
        : computedOverloaded
          ? 'OVERLOADED'
          : validReportedHealth === 'OVERLOADED'
            ? 'OVERLOADED'
            : trafficWarning
              ? 'DEGRADED'
              : validReportedHealth ?? 'HEALTHY';

    await app.db.execute(
      `UPDATE vpn_servers
       SET active_devices_count = ?, current_bandwidth_mbps = ?, monthly_traffic_used_gb = ?,
           monthly_traffic_month = ?, latency_ms = ?, health_status = ?, last_check_at = ?
       WHERE id = ?`,
      [activeDevices, currentBw, effectiveUsedGb, currentMonth, latencyMs, finalHealth, now, server.id],
    );

    const serverEnabled = asBool(server.enabled);
    if (!serverEnabled) {
      await app.db.execute(
        `UPDATE alerts
         SET status = 'RESOLVED', last_seen_at = ?
         WHERE vpn_server_id = ? AND category = 'INFRA_VPN' AND status IN ('OPEN', 'ACKNOWLEDGED')`,
        [now, server.id],
      );
    } else if (finalHealth === 'OVERLOADED' || finalHealth === 'OFFLINE' || trafficCritical) {
      await upsertGroupedAlert(app.db, {
        tenantId: null,
        vpnServerId: server.id,
        severity: 'CRITICAL',
        category: 'INFRA_VPN',
        fingerprint: `wg_agent_health:${server.id}:${finalHealth}`,
        title: `Servidor WireGuard ${server.name} reportou ${finalHealth}`,
        message: `Ativos: ${activeDevices}/${nominal}, Banda: ${currentBw} Mbps, Consumo mês: ${effectiveUsedGb} GB/${limitGb} GB (${trafficPercent.toFixed(1)}%).`,
        webhookUrl: app.config.alertWebhookUrl,
      });
    } else if (trafficWarning) {
      await app.db.execute(
        `UPDATE alerts
         SET status = 'RESOLVED', last_seen_at = ?
         WHERE vpn_server_id = ? AND category = 'INFRA_VPN' AND severity = 'CRITICAL' AND status IN ('OPEN', 'ACKNOWLEDGED')`,
        [now, server.id],
      );
      await upsertGroupedAlert(app.db, {
        tenantId: null,
        vpnServerId: server.id,
        severity: 'WARNING',
        category: 'INFRA_VPN',
        fingerprint: `vpn_traffic_warn:${server.id}:${currentMonth}`,
        title: `Franquia mensal da VPS ${server.name} em ${trafficPercent.toFixed(1)}% (${currentMonth})`,
        message: `Consumo mensal atingiu ${effectiveUsedGb} GB de ${limitGb} GB (limiar operacional: ${warnThreshold}%).`,
        webhookUrl: app.config.alertWebhookUrl,
      });
    } else if (finalHealth === 'HEALTHY') {
      await app.db.execute(
        `UPDATE alerts
         SET status = 'RESOLVED', last_seen_at = ?
         WHERE vpn_server_id = ? AND category = 'INFRA_VPN' AND status IN ('OPEN', 'ACKNOWLEDGED')`,
        [now, server.id],
      );
    }

    // Fonte única de verdade por deltas de peers (suporta `client_public_key` e `public_key`):
    // - Ignora peers ociosos (rx_delta_bytes=0 && tx_delta_bytes=0) -> zero inflação em dias ociosos e zero N+1.
    // - Resolve peers em 1 única query e acumula traffic_metrics no fuso America/Sao_Paulo em 1 única transação.
    const peerTelemetry = Array.isArray(ctx.body.peers)
      ? (ctx.body.peers as Array<{
          client_public_key?: string;
          public_key?: string;
          rx_bytes?: number;
          tx_bytes?: number;
          rx_delta_bytes?: number;
          tx_delta_bytes?: number;
        }>)
      : [];

    const deltaByPubKey = new Map<string, { rx: number; tx: number }>();
    const pendingLegacyBootstrap = new Map<string, { rawRx: number; rawTx: number }>();

    for (const pt of peerTelemetry) {
      const peerPubKey = (pt.client_public_key ?? pt.public_key ?? '').trim();
      if (!peerPubKey) continue;

      const hasExplicitDelta =
        pt.rx_delta_bytes !== undefined || pt.tx_delta_bytes !== undefined;

      if (hasExplicitDelta) {
        const rxDelta = nonNegativeInt(pt.rx_delta_bytes);
        const txDelta = nonNegativeInt(pt.tx_delta_bytes);
        if (rxDelta === 0 && txDelta === 0) continue;
        const acc = deltaByPubKey.get(peerPubKey);
        if (acc) {
          acc.rx += rxDelta;
          acc.tx += txDelta;
        } else {
          deltaByPubKey.set(peerPubKey, { rx: rxDelta, tx: txDelta });
        }
        continue;
      }

      // Fallback seguro para wg-agent muito antigo sem rx_delta_bytes/tx_delta_bytes:
      // deriva delta contra o último contador visto em memória sem inflar dia a dia.
      const rawRx = nonNegativeInt(pt.rx_bytes);
      const rawTx = nonNegativeInt(pt.tx_bytes);
      if (rawRx === 0 && rawTx === 0) continue;

      const cacheKey = `${server.id}:${peerPubKey}`;
      const prev = legacyPeerCounters.get(cacheKey);
      if (prev) {
        const rxDelta = rawRx >= prev.rx ? rawRx - prev.rx : rawRx;
        const txDelta = rawTx >= prev.tx ? rawTx - prev.tx : rawTx;
        legacyPeerCounters.set(cacheKey, { rx: rawRx, tx: rawTx });
        if (rxDelta === 0 && txDelta === 0) continue;
        const acc = deltaByPubKey.get(peerPubKey);
        if (acc) {
          acc.rx += rxDelta;
          acc.tx += txDelta;
        } else {
          deltaByPubKey.set(peerPubKey, { rx: rxDelta, tx: txDelta });
        }
      } else {
        pendingLegacyBootstrap.set(peerPubKey, { rawRx, rawTx });
      }
    }

    const candidateKeys = Array.from(
      new Set([...deltaByPubKey.keys(), ...pendingLegacyBootstrap.keys()]),
    );

    if (candidateKeys.length > 0) {
      const placeholders = candidateKeys.map(() => '?').join(', ');
      const peerRows = await app.db.query<{
        id: string;
        tenant_id: string;
        device_id: string;
        client_public_key: string;
        status: string;
      }>(
        `SELECT id, tenant_id, device_id, client_public_key, status
         FROM vpn_peers
         WHERE vpn_server_id = ? AND client_public_key IN (${placeholders})
         ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END, created_at DESC`,
        [server.id, ...candidateKeys],
      );

      const peerByPubKey = new Map<string, { id: string; tenant_id: string; device_id: string }>();
      for (const row of peerRows) {
        if (!peerByPubKey.has(row.client_public_key)) {
          peerByPubKey.set(row.client_public_key, row);
        }
      }

      if (pendingLegacyBootstrap.size > 0) {
        const legacyDeviceIds = Array.from(
          new Set(
            Array.from(pendingLegacyBootstrap.keys())
              .map((k) => peerByPubKey.get(k)?.device_id)
              .filter((id): id is string => Boolean(id)),
          ),
        );
        const devicesWithPriorMetrics = new Set<string>();
        if (legacyDeviceIds.length > 0) {
          const devPlaceholders = legacyDeviceIds.map(() => '?').join(', ');
          const priorRows = await app.db.query<{ device_id: string }>(
            `SELECT DISTINCT device_id
             FROM traffic_metrics
             WHERE vpn_server_id = ? AND device_id IN (${devPlaceholders})`,
            [server.id, ...legacyDeviceIds],
          );
          for (const r of priorRows) {
            devicesWithPriorMetrics.add(r.device_id);
          }
        }

        for (const [pubKey, counters] of pendingLegacyBootstrap.entries()) {
          const cacheKey = `${server.id}:${pubKey}`;
          legacyPeerCounters.set(cacheKey, { rx: counters.rawRx, tx: counters.rawTx });
          const peer = peerByPubKey.get(pubKey);
          if (!peer) continue;
          if (devicesWithPriorMetrics.has(peer.device_id)) {
            continue;
          }
          const acc = deltaByPubKey.get(pubKey);
          if (acc) {
            acc.rx += counters.rawRx;
            acc.tx += counters.rawTx;
          } else {
            deltaByPubKey.set(pubKey, { rx: counters.rawRx, tx: counters.rawTx });
          }
        }
      }

      const deviceDeltas = new Map<
        string,
        { tenantId: string; deviceId: string; rx: number; tx: number }
      >();
      for (const [pubKey, delta] of deltaByPubKey.entries()) {
        if (delta.rx === 0 && delta.tx === 0) continue;
        const peer = peerByPubKey.get(pubKey);
        if (!peer) continue;
        const composite = `${peer.tenant_id}:${peer.device_id}`;
        const existing = deviceDeltas.get(composite);
        if (existing) {
          existing.rx += delta.rx;
          existing.tx += delta.tx;
        } else {
          deviceDeltas.set(composite, {
            tenantId: peer.tenant_id,
            deviceId: peer.device_id,
            rx: delta.rx,
            tx: delta.tx,
          });
        }
      }

      if (deviceDeltas.size > 0) {
        const periodBucket = getLocalDateBucket(nowDate);
        await app.db.transaction(
          async (tx) => {
            for (const entry of deviceDeltas.values()) {
              await tx.execute(
                `INSERT INTO traffic_metrics (
                  id, tenant_id, vpn_server_id, device_id, period_bucket,
                  measured_vpn_rx_bytes, measured_vpn_tx_bytes, direct_sessions_count,
                  vpn_sessions_count, estimated_saved_bytes, is_estimate_saved, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)
                ON CONFLICT (tenant_id, vpn_server_id, device_id, period_bucket)
                WHERE vpn_server_id IS NOT NULL
                DO UPDATE SET
                  measured_vpn_rx_bytes = traffic_metrics.measured_vpn_rx_bytes + EXCLUDED.measured_vpn_rx_bytes,
                  measured_vpn_tx_bytes = traffic_metrics.measured_vpn_tx_bytes + EXCLUDED.measured_vpn_tx_bytes,
                  updated_at = EXCLUDED.updated_at`,
                [
                  randomId(),
                  entry.tenantId,
                  server.id,
                  entry.deviceId,
                  periodBucket,
                  entry.rx,
                  entry.tx,
                  true,
                  now,
                ],
              );
            }
          },
          { role: 'super_admin', tenantId: null },
        );
      }
    }

    // Retorna lista sincronizada de peers autorizados e revogados para o wg-agent aplicar na interface wg0
    const activePeers = await app.db.query<{
      id: string;
      device_id: string;
      client_public_key: string;
      assigned_ip_v4: string;
      assigned_ip_v6: string;
    }>(
      `SELECT id, device_id, client_public_key, assigned_ip_v4, assigned_ip_v6
       FROM vpn_peers WHERE vpn_server_id = ? AND status = 'ACTIVE'`,
      [server.id],
    );

    const revokedPeers = await app.db.query<{
      id: string;
      device_id: string;
      client_public_key: string;
      revoked_at: string | null;
    }>(
      `SELECT id, device_id, client_public_key, revoked_at
       FROM vpn_peers WHERE vpn_server_id = ? AND status = 'REVOKED'
       ORDER BY revoked_at DESC LIMIT 200`,
      [server.id],
    );

    const activeKeySet = new Set(activePeers.map((p) => p.client_public_key));
    const filteredRevokedPeers = revokedPeers.filter((r) => !activeKeySet.has(r.client_public_key));

    sendJson(ctx.res, 200, {
      server_id: server.id,
      health_status: finalHealth,
      synced_at: now,
      server_limits: {
        nominal_capacity_devices: asNumber(server.nominal_capacity_devices, 100),
        measured_capacity_mbps: asNumber(server.measured_capacity_mbps, 250),
        monthly_traffic_limit_gb: asNumber(server.monthly_traffic_limit_gb, 2000),
        operational_limit_percent: asNumber(server.operational_limit_percent, 85),
        monthly_traffic_used_gb: effectiveUsedGb,
        monthly_traffic_month: currentMonth,
      },
      authorized_peers: activePeers,
      revoked_peers: filteredRevokedPeers,
    });
  });
}
