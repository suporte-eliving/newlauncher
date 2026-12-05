import type { AppContext } from '../../shared/context.js';
import { NotFoundError, UnauthorizedError } from '../../shared/errors.js';
import { sendJson, type MiniRouter } from '../../shared/http.js';

export function registerFileAndHealthRoutes(router: MiniRouter, app: AppContext): void {
  // HEAD /api/v1/health — usado pelo Android TV v4.4.0 (watchdog direto, validação pós-VPN e latência do Raio-X)
  router.add('HEAD', '/api/v1/health', async (ctx) => {
    ctx.res.statusCode = 200;
    ctx.res.setHeader('Content-Type', 'application/json; charset=utf-8');
    ctx.res.setHeader('Cache-Control', 'no-store');
    ctx.res.end();
  });

  // GET /api/v1/health
  router.get('/api/v1/health', async (ctx) => {
    const tables = await app.db.listTables();
    const protectedCount = await app.db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM protected_applications',
    );
    sendJson(ctx.res, 200, {
      status: 'ok',
      service: 'newlauncher-backend',
      version: '4.4.0',
      dialect: app.db.dialect,
      storage_driver: app.storage.driver,
      r2_bucket: app.storage.r2Bucket,
      tables_count: tables.length,
      protected_apps_count: Number(protectedCount?.cnt ?? 0),
      server_time: new Date().toISOString(),
    });
  });

  // GET /api/v1/files/:token (Download direto via URL temporária assinada — fora da VPN!)
  router.get('/api/v1/files/:token', async (ctx) => {
    app.rateLimiter.check(`files:${ctx.ip}`, 240, 60_000);
    const token = ctx.params.token ?? '';
    const verified = app.storage.verifySignedToken(token);
    if (!verified) {
      throw new UnauthorizedError(
        'Link temporário de download inválido ou expirado.',
        'INVALID_SIGNED_FILE_URL',
      );
    }

    // Quando Cloudflare R2 está ativo, descarrega 100% da banda direto da borda R2 (0 egress na VPS)
    const r2RedirectUrl = app.storage.resolveR2DownloadUrl(verified);
    if (r2RedirectUrl) {
      ctx.res.statusCode = 302;
      ctx.res.setHeader('Location', r2RedirectUrl);
      ctx.res.setHeader('Cache-Control', 'private, no-store');
      ctx.res.setHeader('X-Storage-Backend', 'cloudflare-r2');
      ctx.res.end();
      return;
    }

    const fileBuf = await app.storage.readFileAsync(verified.relPath);
    if (!fileBuf) {
      throw new NotFoundError('Arquivo solicitado não encontrado no armazenamento privado.');
    }

    ctx.res.statusCode = 200;
    ctx.res.setHeader('Content-Type', verified.mimeType);
    ctx.res.setHeader('Content-Length', fileBuf.length);
    const isSafeInlineImage = ['image/png', 'image/jpeg', 'image/webp'].includes(
      verified.mimeType.toLowerCase(),
    );
    ctx.res.setHeader(
      'Content-Disposition',
      `${isSafeInlineImage ? 'inline' : 'attachment'}; filename="${verified.filename}"`,
    );
    ctx.res.setHeader('Content-Security-Policy', 'sandbox');
    ctx.res.setHeader('X-Content-Type-Options', 'nosniff');
    ctx.res.setHeader('Cache-Control', 'private, max-age=300');
    ctx.res.end(fileBuf);
  });
}
