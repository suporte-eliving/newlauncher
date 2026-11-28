import type { AppContext } from '../../shared/context.js';
import { BadRequestError } from '../../shared/errors.js';
import { optionalString, sendJson, type MiniRouter } from '../../shared/http.js';
import { requireMaster, requirePartner } from '../auth/guard.js';
import type { AiProviderType } from '../commercial/monetization.js';
import {
  getMasterAiMetrics,
  parseCustomersWithAi,
  testAiConnection,
  transcribeAudioWithAi,
} from './service.js';

export function registerAiRoutes(router: MiniRouter, app: AppContext): void {
  // POST /api/v1/partner/ai/parse-customers (Foto em lote ou Voz/Texto via GPT-6 Luna)
  router.post('/api/v1/partner/ai/parse-customers', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    app.rateLimiter.check(`ai-parse:${partner.tenantId}`, 30, 60_000);

    const modeRaw = (optionalString(ctx.body, 'mode') ?? 'VOICE_TEXT').toUpperCase();
    if (modeRaw !== 'PHOTO' && modeRaw !== 'VOICE_TEXT') {
      throw new BadRequestError("Campo 'mode' inválido. Use 'PHOTO' ou 'VOICE_TEXT'.");
    }

    let imageBase64 = optionalString(ctx.body, 'image_base64');
    let imageMime = optionalString(ctx.body, 'image_mime');
    if (modeRaw === 'PHOTO' && !imageBase64 && ctx.files.length > 0 && ctx.files[0]!.buffer.length > 0) {
      imageBase64 = ctx.files[0]!.buffer.toString('base64');
      imageMime = ctx.files[0]!.mimeType;
    }

    const result = await parseCustomersWithAi(app, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      mode: modeRaw,
      imageBase64,
      imageMime,
      transcriptText:
        optionalString(ctx.body, 'transcript_text') ?? optionalString(ctx.body, 'text'),
      promptHint: optionalString(ctx.body, 'prompt_hint'),
    });

    sendJson(ctx.res, 200, result);
  });

  // POST /api/v1/partner/ai/transcribe (Fallback de transcrição de áudio / WhatsApp)
  router.post('/api/v1/partner/ai/transcribe', async (ctx) => {
    const partner = await requirePartner(app, ctx);
    app.rateLimiter.check(`ai-transcribe:${partner.tenantId}`, 20, 60_000);

    let buffer: Buffer;
    let filename: string;
    let mimeType: string;

    if (ctx.files.length > 0 && ctx.files[0]!.buffer.length > 0) {
      buffer = ctx.files[0]!.buffer;
      filename = ctx.files[0]!.filename || 'audio.webm';
      mimeType = ctx.files[0]!.mimeType || 'audio/webm';
    } else {
      const b64 = optionalString(ctx.body, 'audio_base64');
      if (!b64) {
        throw new BadRequestError(
          'Envie o arquivo de áudio via multipart/form-data ou JSON (audio_base64).',
          'AUDIO_FILE_REQUIRED',
        );
      }
      const clean = b64.includes(',') ? b64.split(',')[1]! : b64;
      buffer = Buffer.from(clean, 'base64');
      filename = optionalString(ctx.body, 'filename') ?? 'audio.webm';
      mimeType = optionalString(ctx.body, 'mime_type') ?? 'audio/webm';
    }

    const result = await transcribeAudioWithAi(app, {
      tenantId: partner.tenantId,
      actorUserId: partner.id,
      buffer,
      filename,
      mimeType,
    });

    sendJson(ctx.res, 200, result);
  });

  // POST /api/v1/master/ai/test-connection (Testa chave/modelo GPT-6 Luna sem expor segredo)
  router.post('/api/v1/master/ai/test-connection', async (ctx) => {
    const master = await requireMaster(app, ctx);
    const providerRaw = optionalString(ctx.body, 'ai_provider')?.toLowerCase() ?? null;
    if (providerRaw && providerRaw !== 'openai' && providerRaw !== 'openrouter') {
      throw new BadRequestError("ai_provider inválido. Use 'openai' ou 'openrouter'.");
    }

    const result = await testAiConnection(app, {
      actorUserId: master.id,
      overrideProvider: (providerRaw as AiProviderType | null) ?? null,
      overrideModel: optionalString(ctx.body, 'ai_model'),
      overrideApiKey: optionalString(ctx.body, 'ai_api_key'),
    });

    sendJson(ctx.res, 200, result);
  });

  // GET /api/v1/master/ai/metrics (Métricas de uso, tokens e custo estimado da IA)
  router.get('/api/v1/master/ai/metrics', async (ctx) => {
    await requireMaster(app, ctx);
    const metrics = await getMasterAiMetrics(app);
    sendJson(ctx.res, 200, metrics);
  });
}
