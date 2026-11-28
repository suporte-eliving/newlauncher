import type { AppContext } from '../../shared/context.js';
import { NotFoundError, UnauthorizedError } from '../../shared/errors.js';
import { sendJson, type MiniRouter } from '../../shared/http.js';

export function registerFileAndHealthRoutes(router: MiniRouter, app: AppContext): void {
  // GET /api/v1/health
  router.get('/api/v1/health', async (ctx) => {
    const tables = await app.db.listTables();
    const protectedCount = await app.db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM protected_applications',
    );
    sendJson(ctx.res, 200, {
      status: 'ok',
      service: 'newlauncher-backend',
      version: '2.0.0',
      dialect: app.db.dialect,
      tables_count: tables.length,
      protected_apps_count: Number(protectedCount?.cnt ?? 0),
      server_time: new Date().toISOString(),
    });
  });

  // GET /api/v1/files/:token (Download direto via URL temporária assinada — fora da VPN!)
  router.get('/api/v1/files/:token', async (ctx) => {
    const token = ctx.params.token ?? '';
    const verified = app.storage.verifySignedToken(token);
    if (!verified) {
      throw new UnauthorizedError(
        'Link temporário de download inválido ou expirado.',
        'INVALID_SIGNED_FILE_URL',
      );
    }

    const fileBuf = app.storage.readFile(verified.relPath);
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
