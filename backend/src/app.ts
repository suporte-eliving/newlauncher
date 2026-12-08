import http from 'node:http';
import { loadConfig, type AppConfig } from './config/env.js';
import { loadSecurityPolicy } from './config/security-policy.js';
import { createDbAdapter, runWithRlsContext } from './db/adapter.js';
import { runInitialSeed, type SeedSummary } from './db/seed.js';
import type { DbAdapter } from './db/types.js';
import { registerAiRoutes } from './modules/ai/routes.js';
import { registerAlertRoutes } from './modules/alerts/routes.js';
import { registerApplicationRoutes } from './modules/applications/routes.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerCleanerRoutes } from './modules/cleaner/routes.js';
import { registerCommandRoutes } from './modules/commands/routes.js';
import { registerCommercialRoutes } from './modules/commercial/routes.js';
import { registerCrmSyncRoutes } from './modules/crm-sync/routes.js';
import { registerDiagnosticsRoutes } from './modules/diagnostics/routes.js';
import { registerEnrollmentAndDeviceRoutes } from './modules/enrollment/routes.js';
import { registerFileAndHealthRoutes } from './modules/files/routes.js';
import { registerLicensingRoutes } from './modules/licensing/routes.js';
import { registerMasterRoutes } from './modules/master/routes.js';
import { registerMetricRoutes } from './modules/metrics/routes.js';
import { registerPartnerRoutes } from './modules/partner/routes.js';
import { registerPublicPortalRoutes } from './modules/public-portal/routes.js';
import { RemoteAssistHub } from './modules/remote-assist/hub.js';
import {
  registerRemoteAssistRoutes,
  sweepExpiredRemoteAssistSessions,
} from './modules/remote-assist/routes.js';
import { attachRemoteAssistWebSocketServer } from './modules/remote-assist/ws-server.js';
import { registerSupportRoutes } from './modules/support/routes.js';
import { registerVpnRoutes } from './modules/vpn/routes.js';
import { registerDeviceVisualOverrideRoutes } from './modules/whitelabel/override.js';
import { registerWhiteLabelRoutes } from './modules/whitelabel/routes.js';
import type { AppContext } from './shared/context.js';
import { AppError, NotFoundError } from './shared/errors.js';
import {
  extractClientIp,
  MiniRouter,
  parseBodyAndFiles,
  RateLimiter,
  sendError,
  setSecurityHeaders,
} from './shared/http.js';
import { logStructured } from './shared/logger.js';
import { PrivateFileStorage } from './shared/storage.js';

export interface NewLauncherAppInstance {
  server: http.Server;
  db: DbAdapter;
  config: AppConfig;
  router: MiniRouter;
  seedSummary: SeedSummary;
  setAiFetch: (fn: typeof fetch | null) => void;
  setCrmSyncFetch: (fn: typeof fetch | null) => void;
  listen: (port?: number, host?: string) => Promise<{ port: number; baseUrl: string }>;
  close: () => Promise<void>;
}

export async function createNewLauncherApp(
  overrides: Partial<AppConfig> & {
    aiFetch?: typeof fetch;
    r2Fetch?: typeof fetch;
    crmSyncFetch?: typeof fetch;
  } = {},
): Promise<NewLauncherAppInstance> {
  const { aiFetch, r2Fetch, crmSyncFetch, ...configOverrides } = overrides;
  const config = loadConfig(configOverrides);
  const policy = loadSecurityPolicy(config.contractsDir);
  const db = createDbAdapter(config.databaseUrl, config.migrationsDir);
  await db.init();

  const seedSummary = await runInitialSeed(db, config, policy);
  const r2Config =
    config.storageDriver === 'r2' &&
    config.r2Endpoint &&
    config.r2BucketName &&
    config.r2AccessKeyId &&
    config.r2SecretAccessKey
      ? {
          endpoint: config.r2Endpoint,
          bucket: config.r2BucketName,
          accessKeyId: config.r2AccessKeyId,
          secretAccessKey: config.r2SecretAccessKey,
          publicBaseUrl: config.r2PublicBaseUrl,
          fetchImpl: r2Fetch,
        }
      : null;

  const storage = new PrivateFileStorage(
    config.storageDir,
    config.fileUrlSecret,
    config.publicApiBaseUrl,
    {
      driver: r2Config ? 'r2' : 'local',
      r2: r2Config,
      r2RedirectDownloads: config.r2RedirectDownloads,
    },
  );
  const rateLimiter = new RateLimiter();
  const httpMetrics = new Map<string, number>();
  const remoteAssistHub = new RemoteAssistHub();

  const appCtx: AppContext = {
    db,
    config,
    policy,
    storage,
    rateLimiter,
    httpMetrics,
    remoteAssistHub,
    aiFetch,
    crmSyncFetch,
  };
  const router = new MiniRouter();

  registerFileAndHealthRoutes(router, appCtx);
  registerAuthRoutes(router, appCtx);
  registerVpnRoutes(router, appCtx);
  registerLicensingRoutes(router, appCtx);
  registerEnrollmentAndDeviceRoutes(router, appCtx);
  registerApplicationRoutes(router, appCtx);
  registerWhiteLabelRoutes(router, appCtx);
  registerDeviceVisualOverrideRoutes(router, appCtx);
  registerCommandRoutes(router, appCtx);
  registerCleanerRoutes(router, appCtx);
  registerDiagnosticsRoutes(router, appCtx);
  registerRemoteAssistRoutes(router, appCtx);
  registerSupportRoutes(router, appCtx);
  registerCommercialRoutes(router, appCtx);
  registerCrmSyncRoutes(router, appCtx);
  registerAiRoutes(router, appCtx);
  registerAlertRoutes(router, appCtx);
  registerMetricRoutes(router, appCtx);
  registerMasterRoutes(router, appCtx);
  registerPartnerRoutes(router, appCtx);
  registerPublicPortalRoutes(router, appCtx);

  remoteAssistHub.startSweeper(async () => {
    await sweepExpiredRemoteAssistSessions(appCtx);
  });

  const server = http.createServer(async (req, res) => {
    setSecurityHeaders(req, res, config.corsOrigins);

    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    let metricRoute = 'unmatched';
    const startedAtMs = Date.now();
    const recordHttpMetric = () => {
      const key = `${method}|${metricRoute}|${res.statusCode || 200}`;
      httpMetrics.set(key, (httpMetrics.get(key) ?? 0) + 1);
    };

    await runWithRlsContext({ role: 'system', tenantId: null }, async () => {
      let clientIp = 'unknown';
      try {
        clientIp = extractClientIp(req, config.trustProxyHops);
        const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
        metricRoute = url.pathname;
        if (url.pathname.includes('/remote-assist')) {
          rateLimiter.check(`ip-ra:${clientIp}`, 1800, 60_000);
        } else {
          rateLimiter.check(`ip:${clientIp}`, 600, 60_000);
        }
        const matched = router.match(method, url.pathname);
        if (!matched) {
          throw new NotFoundError(`Rota ${method} ${url.pathname} não encontrada.`);
        }

        const { body, rawBody, files } = await parseBodyAndFiles(req);
        await matched.handler({
          req,
          res,
          method,
          path: url.pathname,
          params: matched.params,
          query: url.searchParams,
          headers: req.headers,
          ip: clientIp,
          body,
          rawBody,
          files,
        });
      } catch (err) {
        sendError(res, err);
        const status = res.statusCode || 500;
        if (status >= 400) {
          const errCode = err instanceof AppError ? err.code : 'INTERNAL_SERVER_ERROR';
          const errMsg = err instanceof Error ? err.message : 'Erro desconhecido';
          logStructured(status >= 500 ? 'ERROR' : 'WARN', 'HTTP_REQUEST_ERROR', {
            method,
            path: metricRoute,
            status,
            code: errCode,
            message: errMsg,
            duration_ms: Date.now() - startedAtMs,
            ip: clientIp,
          });
        }
      } finally {
        recordHttpMetric();
      }
    });
  });

  const wsServer = attachRemoteAssistWebSocketServer(server, appCtx);

  const listen = async (port = config.port, host = config.host): Promise<{ port: number; baseUrl: string }> => {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : port;
        const baseUrl = `http://127.0.0.1:${actualPort}`;
        if (config.publicApiBaseUrl.endsWith(':0')) {
          config.publicApiBaseUrl = baseUrl;
          storage.setPublicBaseUrl(baseUrl);
        }
        resolve({ port: actualPort, baseUrl });
      });
    });
  };

  const close = async (): Promise<void> => {
    wsServer.close();
    remoteAssistHub.stop();
    await new Promise<void>((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
    await db.close();
  };

  const setAiFetch = (fn: typeof fetch | null): void => {
    appCtx.aiFetch = fn ?? undefined;
  };

  const setCrmSyncFetch = (fn: typeof fetch | null): void => {
    appCtx.crmSyncFetch = fn ?? undefined;
  };

  return { server, db, config, router, seedSummary, setAiFetch, setCrmSyncFetch, listen, close };
}
