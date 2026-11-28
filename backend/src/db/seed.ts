import type { AppConfig } from '../config/env.js';
import {
  buildProtectedAppSeedList,
  type SecurityPolicyDocument,
} from '../config/security-policy.js';
import { hashPassword, sha256Hex } from '../shared/crypto.js';
import { nowIso, type DbAdapter } from './types.js';

export interface SeedSummary {
  protectedAppsSeeded: number;
  superAdminEmail: string;
  demoResellersSeeded: boolean;
  vpnServersSeeded: number;
}

export async function runInitialSeed(
  db: DbAdapter,
  config: AppConfig,
  policy: SecurityPolicyDocument,
): Promise<SeedSummary> {
  const now = nowIso();

  // 1. SEMPRE popula a lista imutável de aplicativos protegidos (independente de SEED_ENABLED)
  const protectedEntries = buildProtectedAppSeedList(policy);
  let protectedInserted = 0;
  for (const item of protectedEntries) {
    const exists = await db.queryOne<{ id: string }>(
      'SELECT id FROM protected_applications WHERE package_name = ?',
      [item.package_name],
    );
    if (!exists) {
      await db.execute(
        `INSERT INTO protected_applications (id, package_name, display_name, category, reason, immutable, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [item.id, item.package_name, item.display_name, item.category, item.reason, true, now],
      );
      protectedInserted++;
    }
  }

  if (!config.seedEnabled) {
    return {
      protectedAppsSeeded: protectedInserted,
      superAdminEmail: config.seedMasterEmail,
      demoResellersSeeded: false,
      vpnServersSeeded: 0,
    };
  }

  // 2. Super Admin com MFA TOTP RFC 6238 pronto
  const existingMaster = await db.queryOne<{ id: string }>(
    'SELECT id FROM users WHERE email = ?',
    [config.seedMasterEmail.toLowerCase()],
  );
  if (!existingMaster) {
    await db.execute(
      `INSERT INTO users (id, tenant_id, email, password_hash, role, mfa_secret, mfa_enabled, failed_attempts, locked_until, status, token_state_json, created_at)
       VALUES (?, NULL, ?, ?, 'super_admin', ?, ?, 0, NULL, 'ACTIVE', '{"active_jtis":[],"revoked_jtis":[]}', ?)`,
      [
        'user-master-001',
        config.seedMasterEmail.toLowerCase(),
        hashPassword(config.seedMasterPassword, config.passwordPepper),
        config.seedMasterTotpSecret,
        true,
        now,
      ],
    );
  }

  // 3. 2 VPS WireGuard Brasil - São Paulo configuráveis para balanceamento e failover
  const vpsList = [
    {
      id: 'vps-br-sp-01',
      name: 'BR-SP-01 Primária (São Paulo)',
      provider: 'Oracle/Hetzner-BR',
      region: 'BR-SP',
      city: 'São Paulo',
      endpoint_host: 'sp1.vpn.newlauncher.local',
      wg_port: 51820,
      public_key: 'NL2SP1PubKeyWireGuard00000000000000000000001=',
      subnet_cidr: '10.90.1.0/24',
      nominal_capacity_devices: 150,
      measured_capacity_mbps: 500,
      monthly_traffic_limit_gb: 4000,
      operational_limit_percent: 85,
      latency_ms: 12,
      priority: 10,
      agent_key_hash: sha256Hex(config.seedVpsSp1Key),
    },
    {
      id: 'vps-br-sp-02',
      name: 'BR-SP-02 Failover (São Paulo)',
      provider: 'Vultr/DO-BR',
      region: 'BR-SP',
      city: 'São Paulo',
      endpoint_host: 'sp2.vpn.newlauncher.local',
      wg_port: 51820,
      public_key: 'NL2SP2PubKeyWireGuard00000000000000000000002=',
      subnet_cidr: '10.90.2.0/24',
      nominal_capacity_devices: 150,
      measured_capacity_mbps: 500,
      monthly_traffic_limit_gb: 4000,
      operational_limit_percent: 85,
      latency_ms: 18,
      priority: 20,
      agent_key_hash: sha256Hex(config.seedVpsSp2Key),
    },
  ];

  let vpnServersSeeded = 0;
  for (const s of vpsList) {
    const exists = await db.queryOne<{ id: string }>('SELECT id FROM vpn_servers WHERE id = ?', [
      s.id,
    ]);
    if (!exists) {
      await db.execute(
        `INSERT INTO vpn_servers (
          id, name, provider, region, city, endpoint_host, wg_port, public_key, subnet_cidr,
          nominal_capacity_devices, measured_capacity_mbps, monthly_traffic_limit_gb,
          operational_limit_percent, active_devices_count, current_bandwidth_mbps,
          monthly_traffic_used_gb, latency_ms, health_status, access_policy_json,
          agent_key_hash, priority, enabled, last_check_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, 'HEALTHY', '{"allow_p2p":false,"anti_proxy":true}', ?, ?, ?, ?, ?)`,
        [
          s.id,
          s.name,
          s.provider,
          s.region,
          s.city,
          s.endpoint_host,
          s.wg_port,
          s.public_key,
          s.subnet_cidr,
          s.nominal_capacity_devices,
          s.measured_capacity_mbps,
          s.monthly_traffic_limit_gb,
          s.operational_limit_percent,
          s.latency_ms,
          s.agent_key_hash,
          s.priority,
          true,
          now,
          now,
        ],
      );
      vpnServersSeeded++;
    }
  }

  // 4. Dois revendedores multi-tenant de demonstração para testes reais de isolamento
  let demoResellersSeeded = false;
  if (config.seedDemoResellers) {
    const demoTenants = [
      {
        tenantId: 'tenant-alpha-001',
        slug: 'alpha-tv',
        name: 'Alpha TV Telecom',
        brandName: 'Alpha TV Smart',
        email: 'dono@alphatv.local',
        password: 'Alpha@User2026!',
        userId: 'user-alpha-owner-001',
        profileId: 'resprof-alpha-001',
        launcherProfileId: 'lprof-alpha-default',
        creditBalance: 25,
        changeCredits: 5,
        whatsapp: '+5511999990001',
      },
      {
        tenantId: 'tenant-beta-002',
        slug: 'beta-stream',
        name: 'Beta Stream Brasil',
        brandName: 'Beta TV Pro',
        email: 'dono@betastream.local',
        password: 'Beta@User2026!',
        userId: 'user-beta-owner-002',
        profileId: 'resprof-beta-002',
        launcherProfileId: 'lprof-beta-default',
        creditBalance: 10,
        changeCredits: 2,
        whatsapp: '+5511999990002',
      },
    ];

    const sevenDaysIso = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();

    for (const dt of demoTenants) {
      const tExists = await db.queryOne<{ id: string }>('SELECT id FROM tenants WHERE id = ?', [
        dt.tenantId,
      ]);
      if (!tExists) {
        await db.execute(
          `INSERT INTO tenants (
            id, slug, name, status, plan_type,
            plan_activated_at, change_credits,
            free_image_quota_total, free_image_quota_used,
            free_app_quota_total, free_app_quota_used,
            free_pix_quota_total, free_pix_quota_used,
            ai_free_until, ai_cycle_started_at,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'ACTIVE', 'PRO', ?, ?, 1, 0, 1, 0, 1, 0, ?, ?, ?, ?)`,
          [dt.tenantId, dt.slug, dt.name, now, dt.changeCredits, sevenDaysIso, now, now, now],
        );

        await db.execute(
          `INSERT INTO reseller_profiles (
            id, tenant_id, brand_name, support_whatsapp, support_email,
            credit_balance, unit_price_cents, default_offline_grace_hours, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1500, 72, ?, ?)`,
          [dt.profileId, dt.tenantId, dt.brandName, dt.whatsapp, dt.email, dt.creditBalance, now, now],
        );

        await db.execute(
          `INSERT INTO users (id, tenant_id, email, password_hash, role, mfa_secret, mfa_enabled, failed_attempts, locked_until, status, token_state_json, created_at)
           VALUES (?, ?, ?, ?, 'reseller_owner', NULL, ?, 0, NULL, 'ACTIVE', '{"active_jtis":[],"revoked_jtis":[]}', ?)`,
          [
            dt.userId,
            dt.tenantId,
            dt.email,
            hashPassword(dt.password, config.passwordPepper),
            false,
            now,
          ],
        );

        await db.execute(
          `INSERT INTO launcher_profiles (
            id, tenant_id, scope, target_id, name, version, parent_profile_id,
            display_brand, primary_button_label, tv_app_package, show_common_apps_section,
            common_apps_json, theme_json, layout_json, banner_title, banner_subtitle,
            support_contact, is_active, created_at, updated_at
          ) VALUES (?, ?, 'TENANT_DEFAULT', NULL, 'Perfil Padrão', 1, NULL, ?, 'Assistir TV', NULL, ?, '["com.google.android.youtube.tv","com.netflix.ninja"]', '{"primary":"#0C5CAB","primaryColor":"#0C5CAB","background":"#09090b","backgroundColor":"#09090b","accent":"#10b981","accentColor":"#10b981"}', '{"heroRatio":"16:9","columns":4,"mode":"hero-cards"}', ?, 'Atendimento rápido pelo WhatsApp', ?, ?, ?, ?)`,
          [
            dt.launcherProfileId,
            dt.tenantId,
            dt.brandName,
            true,
            `Bem-vindo à ${dt.brandName}`,
            dt.whatsapp,
            true,
            now,
            now,
          ],
        );
        demoResellersSeeded = true;
      }
    }
  }

  return {
    protectedAppsSeeded: protectedInserted,
    superAdminEmail: config.seedMasterEmail,
    demoResellersSeeded,
    vpnServersSeeded,
  };
}
