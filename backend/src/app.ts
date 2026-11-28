import http from 'node:http';
import { loadConfig, type AppConfig } from './config/env.js';
import { loadSecurityPolicy } from './config/security-policy.js';
import { createDbAdapter, runWithRlsContext } from './db/adapter.js';
import { runInitialSeed, type SeedSummary } from './db/seed.js';
import type { DbAdapter } from './db/types.js';
import { registerAlertRoutes } from './modules/alerts/routes.js';
import { registerApplicationRoutes } from './modules/applications/routes.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerCleanerRoutes } from './modules/cleaner/routes.js';
import { registerCommandRoutes } from './modules/commands/routes.js';
import { registerCommercialRoutes } from './modules/commercial/routes.js';
import { registerEnrollmentAndDeviceRoutes } from './modules/enrollment/routes.js';
import { registerFileAndHealthRoutes } from './modules/files/routes.js';
import { registerLicensingRoutes } from './modules/licensing/routes.js';
import { registerMasterRoutes } from './modules/master/routes.js';
import { registerMetricRoutes } from './modules/metrics/routes.js';
import { registerPartnerRoutes } from './modules/partner/routes.js';
import { registerVpnRoutes } from './modules/vpn/routes.js';
import { registerWhiteLabelRoutes } from './modules/whitelabel/routes.js';
import type { AppContext } from './shared/context.js';
import { NotFoundError } from './shared/errors.js';
import {
  extractClientIp,
  MiniRouter,
  parseBodyAndFiles,
  RateLimiter,
  sendError,
  setSecurityHeaders,
} from './shared/http.js';
import { PrivateFileStorage } from './shared/storage.js';

export interface NewLauncherAppInstance {
  server: http.Server;
  db: DbAdapter;
  config: AppConfig;
  router: MiniRouter;
  seedSummary: SeedSummary;
  listen: (port?: number, host?: string) => Promise<{ port: number; baseUrl: string }>;
  close: () => Promise<void>;
}

export async function createNewLauncherApp(
  overrides: Partial<AppConfig> = {},
): Promise<NewLauncherAppInstance> {
  const config = loadConfig(overrides);
  const policy = loadSecurityPolicy(config.contractsDir);
  const db = createDbAdapter(config.databaseUrl, config.migrationsDir);
  await db.init();

  const seedSummary = await runInitialSeed(db, config, policy);
  const storage = new PrivateFileStorage(
    config.storageDir,
    config.fileUrlSecret,
    config.publicApiBaseUrl,
  );
  const rateLimiter = new RateLimiter();
  const httpMetrics = new Map<string, number>();

  const appCtx: AppContext = { db, config, policy, storage, rateLimiter, httpMetrics };
  const router = new MiniRouter();

  registerFileAndHealthRoutes(router, appCtx);
  registerAuthRoutes(router, appCtx);
  registerVpnRoutes(router, appCtx);
  registerLicensingRoutes(router, appCtx);
  registerEnrollmentAndDeviceRoutes(router, appCtx);
  registerApplicationRoutes(router, appCtx);
  registerWhiteLabelRoutes(router, appCtx);
  registerCommandRoutes(router, appCtx);
  registerCleanerRoutes(router, appCtx);
  registerCommercialRoutes(router, appCtx);
  registerAlertRoutes(router, appCtx);
  registerMetricRoutes(router, appCtx);
  registerMasterRoutes(router, appCtx);
  registerPartnerRoutes(router, appCtx);

  const server = http.createServer(async (req, res) => {
    setSecurityHeaders(req, res, config.corsOrigins);

    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    let metricRoute = 'unmatched';
    const recordHttpMetric = () => {
      const key = `${method}|${metricRoute}|${res.statusCode || 200}`;
      httpMetrics.set(key, (httpMetrics.get(key) ?? 0) + 1);
    };

    await runWithRlsContext({ role: 'system', tenantId: null }, async () => {
      try {
        const ip = extractClientIp(req, config.trustProxyHops);
        rateLimiter.check(`ip:${ip}`, 600, 60_000);

        const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
        metricRoute = url.pathname;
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
          ip,
          body,
          rawBody,
          files,
        });
      } catch (err) {
        sendError(res, err);
      } finally {
        recordHttpMetric();
      }
    });
  });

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
    await new Promise<void>((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
    await db.close();
  };

  return { server, db, config, router, seedSummary, listen, close };
}
