import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveBackendRoot(startDir: string): string {
  let cursor = path.resolve(startDir);
  for (let depth = 0; depth < 6; depth++) {
    if (
      fs.existsSync(path.join(cursor, 'package.json')) &&
      fs.existsSync(path.join(cursor, 'migrations'))
    ) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return path.resolve(startDir, '..', '..');
}

const backendRoot = resolveBackendRoot(__dirname);

export const DEV_DEFAULT_SECRETS = {
  jwtSecret: 'nl2_dev_jwt_secret_trocar_em_producao_minimo_64_caracteres_seguros_0001',
  passwordPepper: 'nl2_dev_pepper_trocar_em_producao_minimo_64_caracteres_seguros_0002',
  policyHmacSecret: 'nl2_dev_policy_hmac_secret_trocar_em_producao_64_caracteres_0003',
  commandHmacSecret: 'nl2_dev_command_hmac_secret_trocar_em_producao_64_caracteres_0004',
  fileUrlSecret: 'nl2_dev_file_url_secret_trocar_em_producao_64_caracteres_0005',
} as const;

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  databaseUrl: string;
  jwtSecret: string;
  jwtRefreshSecret: string;
  passwordPepper: string;
  policyHmacSecret: string;
  commandHmacSecret: string;
  fileUrlSecret: string;
  fileTokenTtlSeconds: number;
  mfaIssuer: string;
  storageDriver: 'local' | 'r2';
  storageDir: string;
  r2AccountId: string | null;
  r2Endpoint: string | null;
  r2BucketName: string | null;
  r2BackupBucketName: string | null;
  r2AccessKeyId: string | null;
  r2SecretAccessKey: string | null;
  r2PublicBaseUrl: string | null;
  r2RedirectDownloads: boolean;
  launcherApkDownloadUrl: string | null;
  pixAppApkDownloadUrl: string;
  fireVpnApkDownloadUrl: string;
  downloaderShortCode: string | null;
  fireVpnDownloaderCode: string | null;
  dnsShieldEnabled: boolean;
  dnsShieldServerIpv4: string;
  launcherSigningCertSha256: string;
  publicApiBaseUrl: string;
  corsOrigins: string[];
  trustProxyHops: number;
  prometheusScrapeToken: string | null;
  alertWebhookUrl: string | null;
  seedEnabled: boolean;
  seedMasterEmail: string;
  seedMasterPassword: string;
  seedMasterTotpSecret: string;
  seedDemoResellers: boolean;
  seedVpsSp1Key: string;
  seedVpsSp2Key: string;
  contractsDir: string;
  migrationsDir: string;
}

export function validateProductionConfig(cfg: AppConfig): void {
  if (cfg.nodeEnv !== 'production') return;

  const checks: Array<{ name: string; value: string; devDefault: string }> = [
    { name: 'JWT_SECRET / JWT_ACCESS_SECRET', value: cfg.jwtSecret, devDefault: DEV_DEFAULT_SECRETS.jwtSecret },
    { name: 'JWT_REFRESH_SECRET', value: cfg.jwtRefreshSecret, devDefault: DEV_DEFAULT_SECRETS.jwtSecret },
    { name: 'PASSWORD_PEPPER', value: cfg.passwordPepper, devDefault: DEV_DEFAULT_SECRETS.passwordPepper },
    { name: 'POLICY_HMAC_SECRET', value: cfg.policyHmacSecret, devDefault: DEV_DEFAULT_SECRETS.policyHmacSecret },
    { name: 'COMMAND_HMAC_SECRET / COMMAND_SIGNING_SECRET', value: cfg.commandHmacSecret, devDefault: DEV_DEFAULT_SECRETS.commandHmacSecret },
    { name: 'FILE_URL_SECRET / FILE_TOKEN_SECRET', value: cfg.fileUrlSecret, devDefault: DEV_DEFAULT_SECRETS.fileUrlSecret },
  ];

  const violations: string[] = [];
  for (const c of checks) {
    if (!c.value || c.value === c.devDefault || c.value.startsWith('nl2_dev_') || c.value.length < 32) {
      violations.push(c.name);
    }
  }

  if (violations.length > 0) {
    throw new Error(
      `FAIL-FAST DE SEGURANÇA (NODE_ENV=production): segredos ausentes, curtos (<32 chars) ou com valor padrão de desenvolvimento: ${violations.join(', ')}.`,
    );
  }

  if (cfg.storageDriver === 'r2') {
    const r2Missing: string[] = [];
    if (!cfg.r2Endpoint) r2Missing.push('R2_ENDPOINT / R2_ACCOUNT_ID');
    if (!cfg.r2BucketName) r2Missing.push('R2_BUCKET_NAME');
    if (!cfg.r2AccessKeyId) r2Missing.push('R2_ACCESS_KEY_ID');
    if (!cfg.r2SecretAccessKey) r2Missing.push('R2_SECRET_ACCESS_KEY');
    if (r2Missing.length > 0) {
      throw new Error(
        `FAIL-FAST DE STORAGE (STORAGE_DRIVER=r2): variáveis Cloudflare R2 ausentes: ${r2Missing.join(', ')}.`,
      );
    }
  }
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const env = process.env;
  const nodeEnv = overrides.nodeEnv ?? env.NODE_ENV ?? 'development';
  const isProd = nodeEnv === 'production';

  const defaultStorage = path.resolve(backendRoot, 'storage');
  const defaultDbFile = path.resolve(backendRoot, 'data', 'newlauncher.sqlite');

  const rawOrigins =
    env.CORS_ORIGINS ??
    env.CORS_ALLOWED_ORIGINS ??
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000';
  const corsOrigins = rawOrigins
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const storageRaw = env.STORAGE_DIR ?? env.STORAGE_LOCAL_PATH;
  const storageDir = storageRaw ? path.resolve(backendRoot, storageRaw) : defaultStorage;

  const rawStorageDriver = (env.STORAGE_DRIVER ?? 'local').trim().toLowerCase();
  const storageDriver: 'local' | 'r2' = rawStorageDriver === 'r2' ? 'r2' : 'local';
  const r2AccountId = env.R2_ACCOUNT_ID?.trim() || null;
  const r2Endpoint =
    (
      env.R2_ENDPOINT?.trim() ||
      (r2AccountId ? `https://${r2AccountId}.r2.cloudflarestorage.com` : '')
    ).replace(/\/+$/, '') || null;
  const r2BucketName = (env.R2_BUCKET_NAME ?? env.S3_BUCKET_MEDIA)?.trim() || null;
  const r2BackupBucketName = env.R2_BACKUP_BUCKET_NAME?.trim() || null;
  const r2AccessKeyId = (env.R2_ACCESS_KEY_ID ?? env.S3_ACCESS_KEY)?.trim() || null;
  const r2SecretAccessKey = (env.R2_SECRET_ACCESS_KEY ?? env.S3_SECRET_KEY)?.trim() || null;
  const r2PublicBaseUrl = env.R2_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') || null;
  const r2RedirectDownloads =
    env.R2_REDIRECT_DOWNLOADS !== undefined
      ? env.R2_REDIRECT_DOWNLOADS.toLowerCase() !== 'false'
      : true;
  const launcherApkDownloadUrl = env.LAUNCHER_APK_DOWNLOAD_URL?.trim() || null;
  const pixAppApkDownloadUrl =
    env.PIX_APP_APK_DOWNLOAD_URL?.trim() ||
    'https://media.nossacidade.site/releases/newlauncher-pix-v1.0.1-release.apk';
  const fireVpnApkDownloadUrl =
    env.FIRE_VPN_APK_DOWNLOAD_URL?.trim() ||
    'https://media.nossacidade.site/releases/newlauncher-firevpn-v1.0.0-release.apk';
  const downloaderShortCode = env.DOWNLOADER_SHORT_CODE?.trim() || null;
  const fireVpnDownloaderCode = env.FIRE_VPN_DOWNLOADER_CODE?.trim() || null;
  const dnsShieldEnabled = env.DNS_SHIELD_ENABLED?.trim().toLowerCase() === 'true';
  const dnsShieldServerIpv4 = env.DNS_SHIELD_SERVER_IPV4?.trim() || '10.90.1.1';
  const launcherSigningCertSha256 =
    env.LAUNCHER_SIGNING_CERT_SHA256?.trim().replace(/[:\-\s]/g, '').toLowerCase() ||
    'f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87';

  const jwtSecret = env.JWT_SECRET ?? env.JWT_ACCESS_SECRET ?? DEV_DEFAULT_SECRETS.jwtSecret;
  const jwtRefreshSecret = env.JWT_REFRESH_SECRET ?? jwtSecret;
  const commandHmacSecret =
    env.COMMAND_HMAC_SECRET ?? env.COMMAND_SIGNING_SECRET ?? DEV_DEFAULT_SECRETS.commandHmacSecret;
  const fileUrlSecret =
    env.FILE_URL_SECRET ?? env.FILE_TOKEN_SECRET ?? DEV_DEFAULT_SECRETS.fileUrlSecret;
  const publicApiBaseUrl = (
    env.PUBLIC_API_BASE_URL ??
    env.FILES_PUBLIC_BASE_URL ??
    env.PUBLIC_API_URL ??
    'http://localhost:3333'
  ).replace(/\/+$/, '');

  // Em produção, SEED_ENABLED é FALSE por padrão (só ativa se explicitamente 'true')
  const seedEnabledDefault = isProd ? false : true;
  const seedEnabled =
    env.SEED_ENABLED !== undefined
      ? env.SEED_ENABLED.toLowerCase() === 'true'
      : seedEnabledDefault;
  const seedDemoResellers =
    env.SEED_DEMO_RESELLERS !== undefined
      ? env.SEED_DEMO_RESELLERS.toLowerCase() === 'true'
      : !isProd;

  const cfg: AppConfig = {
    port: Number(env.PORT ?? 3333),
    host: env.HOST ?? '0.0.0.0',
    nodeEnv,
    databaseUrl: env.DATABASE_URL ?? `sqlite:${defaultDbFile}`,
    jwtSecret,
    jwtRefreshSecret,
    passwordPepper: env.PASSWORD_PEPPER ?? DEV_DEFAULT_SECRETS.passwordPepper,
    policyHmacSecret: env.POLICY_HMAC_SECRET ?? DEV_DEFAULT_SECRETS.policyHmacSecret,
    commandHmacSecret,
    fileUrlSecret,
    fileTokenTtlSeconds: Math.max(60, Number(env.FILE_TOKEN_TTL_SECONDS ?? 900)),
    mfaIssuer: env.MFA_ISSUER ?? 'NewLauncher',
    storageDriver,
    storageDir,
    r2AccountId,
    r2Endpoint,
    r2BucketName,
    r2BackupBucketName,
    r2AccessKeyId,
    r2SecretAccessKey,
    r2PublicBaseUrl,
    r2RedirectDownloads,
    launcherApkDownloadUrl,
    pixAppApkDownloadUrl,
    fireVpnApkDownloadUrl,
    downloaderShortCode,
    fireVpnDownloaderCode,
    dnsShieldEnabled,
    dnsShieldServerIpv4,
    launcherSigningCertSha256,
    publicApiBaseUrl,
    corsOrigins,
    trustProxyHops: Math.max(0, Number(env.TRUST_PROXY_HOPS ?? 0)),
    prometheusScrapeToken: env.PROMETHEUS_SCRAPE_TOKEN?.trim() || null,
    alertWebhookUrl: env.ALERT_WEBHOOK_URL?.trim() || null,
    seedEnabled,
    seedMasterEmail: env.SEED_MASTER_EMAIL ?? 'master@newlauncher.local',
    seedMasterPassword: env.SEED_MASTER_PASSWORD ?? 'Master@NewLauncher2026!',
    seedMasterTotpSecret: env.SEED_MASTER_TOTP_SECRET ?? 'JBSWY3DPEHPK3PXP',
    seedDemoResellers,
    seedVpsSp1Key: env.SEED_VPS_SP1_KEY ?? 'nl_vps_sp1_dev_key_2026',
    seedVpsSp2Key: env.SEED_VPS_SP2_KEY ?? 'nl_vps_sp2_dev_key_2026',
    contractsDir: path.resolve(backendRoot, '..', 'contracts'),
    migrationsDir: path.resolve(backendRoot, 'migrations'),
    ...overrides,
  };

  validateProductionConfig(cfg);
  return cfg;
}
