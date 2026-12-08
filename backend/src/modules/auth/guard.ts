import { runWithRlsContext, setCurrentRlsContext } from '../../db/adapter.js';
import { asBool, parseJsonSafe, type DbExecutor } from '../../db/types.js';
import { recordSecurityEvent } from '../../shared/audit.js';
import type { AppContext } from '../../shared/context.js';
import { sha256Hex, verifyJwt } from '../../shared/crypto.js';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../../shared/errors.js';
import type { HttpRequestContext } from '../../shared/http.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: 'super_admin' | 'reseller_owner' | 'reseller_tech';
  tenantId: string | null;
  homeTenantId: string | null;
  jti: string;
  mfaEnabled: boolean;
}

export interface AuthenticatedPartner extends AuthenticatedUser {
  role: 'super_admin' | 'reseller_owner' | 'reseller_tech';
  tenantId: string;
}

export interface AuthenticatedDevice {
  deviceId: string;
  tenantId: string;
  credentialId: string;
  tokenJti: string;
  wgPublicKey: string;
}

export interface UserTokenState {
  active_jtis: string[];
  revoked_jtis: string[];
}

export function extractBearerToken(ctx: HttpRequestContext): string {
  const auth = ctx.headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) {
    throw new UnauthorizedError('Token Bearer ausente no cabeçalho Authorization.');
  }
  const token = auth.slice('Bearer '.length).trim();
  if (!token) {
    throw new UnauthorizedError('Token Bearer vazio.');
  }
  return token;
}

export async function authenticateUser(
  app: AppContext,
  ctx: HttpRequestContext,
): Promise<AuthenticatedUser> {
  const token = extractBearerToken(ctx);
  const payload = verifyJwt(token, app.config.jwtSecret);
  if (!payload || payload.typ !== 'access' || !payload.sub) {
    throw new UnauthorizedError('Token de acesso inválido ou expirado.', 'INVALID_ACCESS_TOKEN');
  }

  const userRow = await app.db.queryOne<{
    id: string;
    tenant_id: string | null;
    home_tenant_id: string | null;
    email: string;
    role: 'super_admin' | 'reseller_owner' | 'reseller_tech';
    mfa_enabled: unknown;
    status: string;
    token_state_json: string;
  }>(
    'SELECT id, tenant_id, home_tenant_id, email, role, mfa_enabled, status, token_state_json FROM users WHERE id = ?',
    [payload.sub],
  );

  if (!userRow || userRow.status !== 'ACTIVE') {
    throw new UnauthorizedError('Usuário inativo, bloqueado ou inexistente.', 'USER_INACTIVE');
  }

  const tokenState = parseJsonSafe<UserTokenState>(userRow.token_state_json, {
    active_jtis: [],
    revoked_jtis: [],
  });
  if (tokenState.revoked_jtis.includes(payload.jti)) {
    throw new UnauthorizedError('Sessão encerrada (token revogado). Faça login novamente.', 'TOKEN_REVOKED');
  }

  const isRemoteAssistRoute = ctx.path.includes('/remote-assist');
  if (userRow.tenant_id) {
    const tenant = await app.db.queryOne<{ status: string }>(
      'SELECT status FROM tenants WHERE id = ?',
      [userRow.tenant_id],
    );
    if (!tenant || tenant.status !== 'ACTIVE') {
      throw new ForbiddenError('Conta de revendedor suspensa ou inativa.', 'TENANT_INACTIVE');
    }
    if (isRemoteAssistRoute) {
      app.rateLimiter.check(`tenant-ra:${userRow.tenant_id}`, 3000, 60_000);
    } else {
      app.rateLimiter.check(`tenant:${userRow.tenant_id}`, 1000, 60_000);
    }
  }

  if (isRemoteAssistRoute) {
    app.rateLimiter.check(`user-ra:${userRow.id}`, 1800, 60_000);
  } else {
    app.rateLimiter.check(`user:${userRow.id}`, 300, 60_000);
  }

  setCurrentRlsContext({
    role: userRow.role,
    tenantId: userRow.tenant_id,
  });

  return {
    id: userRow.id,
    email: userRow.email,
    role: userRow.role,
    tenantId: userRow.tenant_id,
    homeTenantId: userRow.home_tenant_id ?? null,
    jti: payload.jti,
    mfaEnabled: asBool(userRow.mfa_enabled),
  };
}

export async function requireMaster(
  app: AppContext,
  ctx: HttpRequestContext,
): Promise<AuthenticatedUser> {
  const user = await authenticateUser(app, ctx);
  if (user.role !== 'super_admin') {
    await recordSecurityEvent(app.db, {
      tenantId: user.tenantId,
      actorUserId: user.id,
      eventType: 'MASTER_PANEL_PRIVILEGE_ESCALATION_ATTEMPT',
      severity: 'CRITICAL',
      ipAddress: ctx.ip,
      details: { path: ctx.path, method: ctx.method, role: user.role },
    });
    throw new ForbiddenError('Acesso restrito ao Painel Master (super_admin).');
  }
  return user;
}

export async function requirePartner(
  app: AppContext,
  ctx: HttpRequestContext,
): Promise<AuthenticatedPartner> {
  const user = await authenticateUser(app, ctx);

  if (user.role === 'reseller_owner' || user.role === 'reseller_tech') {
    if (!user.tenantId) {
      throw new ForbiddenError('Conta de revendedor sem tenant_id válido no token.');
    }
    return {
      ...user,
      role: user.role,
      tenantId: user.tenantId,
    };
  }

  if (user.role === 'super_admin') {
    if (!user.homeTenantId) {
      throw new ForbiddenError('Rota exclusiva para contas de revendedor.');
    }

    const effectiveTenantId = user.homeTenantId;
    const homeTenant = await app.db.queryOne<{ status: string }>(
      'SELECT status FROM tenants WHERE id = ?',
      [effectiveTenantId],
    );
    if (!homeTenant || homeTenant.status !== 'ACTIVE') {
      throw new ForbiddenError('Conta de revendedor suspensa ou inativa.', 'TENANT_INACTIVE');
    }

    const isRemoteAssistRoute = ctx.path.includes('/remote-assist');
    if (isRemoteAssistRoute) {
      app.rateLimiter.check(`tenant-ra:${effectiveTenantId}`, 3000, 60_000);
    } else {
      app.rateLimiter.check(`tenant:${effectiveTenantId}`, 1000, 60_000);
    }

    // CRÍTICO (RLS PostgreSQL 16): rebaixa explicitamente o contexto RLS da requisição
    // para `reseller_owner` restrito ao `effectiveTenantId`, garantindo que nem o super_admin
    // consiga consultar ou alterar registros de outro tenant nas rotas `/api/v1/partner/*`.
    setCurrentRlsContext({
      role: 'reseller_owner',
      tenantId: effectiveTenantId,
    });

    return {
      ...user,
      role: 'super_admin',
      tenantId: effectiveTenantId,
    };
  }

  throw new ForbiddenError('Rota exclusiva para contas de revendedor.');
}

/**
 * Restringe operações sensíveis (financeiro/créditos, gestão de licenças, White Label,
 * gestão/upload de APKs e troca de app de TV) exclusivamente ao dono da revenda
 * (`reseller_owner` ou `super_admin` operando sua revenda própria via `home_tenant_id`),
 * impedindo que técnicos (`reseller_tech`) façam gastos ou alterações comerciais indevidas.
 */
export async function requirePartnerOwner(
  app: AppContext,
  ctx: HttpRequestContext,
): Promise<AuthenticatedPartner> {
  const partner = await requirePartner(app, ctx);
  if (partner.role !== 'reseller_owner' && partner.role !== 'super_admin') {
    await recordSecurityEvent(app.db, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      eventType: 'PARTNER_OWNER_PRIVILEGE_REQUIRED',
      severity: 'WARNING',
      ipAddress: ctx.ip,
      details: { path: ctx.path, method: ctx.method, role: partner.role },
    });
    throw new ForbiddenError(
      'Esta operação comercial/financeira exige permissão de proprietário da revenda (reseller_owner).',
      'PARTNER_OWNER_REQUIRED',
    );
  }
  return partner;
}

/**
 * Resolve o usuário ator canônico de um tenant (para webhooks PIX, CRM Sync,
 * quick-install e enqueueSyncConfigForDevices), cobrindo também o modelo
 * unificado em que o `super_admin` opera sua revenda própria via `home_tenant_id`
 * quando o eventual `reseller_owner` legado está `DISABLED`.
 */
export async function resolveTenantActorUserId(
  db: DbExecutor,
  tenantId: string,
): Promise<string | null> {
  const activeScoped = await db.queryOne<{ id: string }>(
    `SELECT id FROM users
     WHERE status = 'ACTIVE'
       AND (
         tenant_id = ?
         OR (home_tenant_id = ? AND role = 'super_admin')
       )
     ORDER BY
       CASE
         WHEN role = 'reseller_owner' AND tenant_id = ? THEN 0
         WHEN role = 'super_admin' AND home_tenant_id = ? THEN 1
         ELSE 2
       END,
       created_at ASC
     LIMIT 1`,
    [tenantId, tenantId, tenantId, tenantId],
  );
  if (activeScoped?.id) return activeScoped.id;

  const fallbackAdmin = await db.queryOne<{ id: string }>(
    `SELECT id FROM users
     WHERE role = 'super_admin' AND status = 'ACTIVE'
     ORDER BY created_at ASC
     LIMIT 1`,
  );
  if (fallbackAdmin?.id) return fallbackAdmin.id;

  const anyTenantUser = await db.queryOne<{ id: string }>(
    `SELECT id FROM users WHERE tenant_id = ? ORDER BY created_at ASC LIMIT 1`,
    [tenantId],
  );
  return anyTenantUser?.id ?? null;
}

/**
 * Isolamento Multi-Tenant Zero-Trust:
 * Busca registro por ID filtrando pelo tenant_id do JWT.
 * Se não pertencer ao tenant do revendedor, verifica se existe em outro tenant;
 * se existir, grava security_events (CROSS_TENANT_ACCESS_ATTEMPT) e SEMPRE retorna HTTP 404 (nunca 403!).
 */
export async function findTenantResourceOr404<T extends Record<string, unknown>>(
  db: DbExecutor,
  table:
    | 'customers'
    | 'devices'
    | 'licenses'
    | 'launcher_profiles'
    | 'branding_assets'
    | 'applications'
    | 'installation_jobs'
    | 'update_jobs'
    | 'remote_commands'
    | 'alerts'
    | 'pix_payments'
    | 'reseller_upgrade_orders'
    | 'remote_assist_sessions'
    | 'device_help_requests',
  resourceId: string,
  partner: AuthenticatedPartner,
  ipAddress: string,
  notFoundMessage = 'Recurso não encontrado.',
): Promise<T> {
  const own = await db.queryOne<T>(
    `SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`,
    [resourceId, partner.tenantId],
  );
  if (own) return own;

  // [B-09] Consulta secundária exclusivamente para auditoria CROSS_TENANT_ACCESS_ATTEMPT
  // Executa sob contexto RLS `super_admin` para funcionar mesmo em PostgreSQL 16 com FORCE ROW LEVEL SECURITY,
  // sem jamais expor qualquer dado do outro tenant (retorna SEMPRE HTTP 404!).
  const foreign = await runWithRlsContext({ role: 'super_admin', tenantId: null }, () =>
    db.queryOne<{ tenant_id: string | null }>(
      `SELECT tenant_id FROM ${table} WHERE id = ?`,
      [resourceId],
    ),
  );
  if (foreign && foreign.tenant_id !== partner.tenantId) {
    await recordSecurityEvent(db, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      eventType: 'CROSS_TENANT_ACCESS_ATTEMPT',
      severity: 'CRITICAL',
      ipAddress,
      details: {
        table,
        requested_resource_id: resourceId,
        actor_tenant_id: partner.tenantId,
        target_tenant_id: foreign.tenant_id,
      },
    });
  }

  throw new NotFoundError(notFoundMessage);
}

export async function authenticateDeviceToken(
  app: AppContext,
  token: string,
): Promise<AuthenticatedDevice> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new UnauthorizedError('Token Bearer vazio.', 'INVALID_DEVICE_TOKEN');
  }
  const payload = verifyJwt(cleanToken, app.config.jwtSecret);
  if (!payload || payload.typ !== 'device' || !payload.device_id || !payload.tenant_id) {
    throw new UnauthorizedError('Token de dispositivo inválido ou expirado.', 'INVALID_DEVICE_TOKEN');
  }

  const tokenHash = sha256Hex(cleanToken);
  const cred = await app.db.queryOne<{
    id: string;
    device_id: string;
    tenant_id: string;
    wg_public_key: string;
    token_jti: string;
    status: string;
    expires_at: string | null;
  }>(
    `SELECT id, device_id, tenant_id, wg_public_key, token_jti, status, expires_at
     FROM device_credentials
     WHERE device_id = ? AND tenant_id = ? AND token_hash = ? AND token_jti = ?`,
    [payload.device_id, payload.tenant_id, tokenHash, payload.jti],
  );

  if (!cred || cred.status !== 'ACTIVE') {
    throw new UnauthorizedError('Credencial de dispositivo revogada ou inválida.', 'DEVICE_CREDENTIAL_REVOKED');
  }
  if (cred.expires_at && new Date(cred.expires_at).getTime() <= Date.now()) {
    throw new UnauthorizedError('Credencial do dispositivo expirada.', 'DEVICE_CREDENTIAL_EXPIRED');
  }

  setCurrentRlsContext({
    role: 'device',
    tenantId: cred.tenant_id,
  });

  return {
    deviceId: cred.device_id,
    tenantId: cred.tenant_id,
    credentialId: cred.id,
    tokenJti: cred.token_jti,
    wgPublicKey: cred.wg_public_key,
  };
}

export async function authenticateDevice(
  app: AppContext,
  ctx: HttpRequestContext,
): Promise<AuthenticatedDevice> {
  const token = extractBearerToken(ctx);
  return authenticateDeviceToken(app, token);
}
