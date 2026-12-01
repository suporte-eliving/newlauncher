import { asBool, asNumber, nowIso } from '../../db/types.js';
import type { AppContext } from '../../shared/context.js';
import { decryptSensitive, randomId, toIsoStringSafe } from '../../shared/crypto.js';
import { BadRequestError, ServiceUnavailableError, UnprocessableError } from '../../shared/errors.js';
import {
  assertAiAccessAllowed,
  getPartnerQuotaSummary,
  getPlatformMonetizationSettings,
  type AiProviderType,
  type PartnerQuotaSummary,
  type PlatformMonetizationSettings,
} from '../commercial/monetization.js';

export interface AiParsedCustomer {
  full_name: string;
  phone: string | null;
  due_day: number | null;
  monthly_fee_cents: number | null;
  monthly_price_brl: number | null;
  app_username: string | null;
  app_password: string | null;
  notes: string | null;
  confidence: number;
}

export interface AiCallUsage {
  provider: AiProviderType;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_brl: number;
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const ALLOWED_AI_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function getFetchImpl(app: AppContext): typeof fetch {
  return app.aiFetch ?? globalThis.fetch;
}

function getChatEndpoint(provider: AiProviderType): string {
  return provider === 'openrouter'
    ? 'https://openrouter.ai/api/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
}

export function usesReasoningOrNextGenOpenAiParams(model: string): boolean {
  const m = model.trim().toLowerCase();
  const bare = m.includes('/') ? m.slice(m.lastIndexOf('/') + 1) : m;
  return /^(gpt-[56]|o[134])($|[.-])/i.test(bare);
}

export function buildAiChatPayload(params: {
  model: string;
  messages: unknown[];
  responseFormatJson?: boolean;
  maxTokens?: number;
  temperature?: number;
}): Record<string, unknown> {
  const nextGen = usesReasoningOrNextGenOpenAiParams(params.model);
  const payload: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
  };
  if (params.responseFormatJson) {
    payload.response_format = { type: 'json_object' };
  }
  if (typeof params.maxTokens === 'number' && params.maxTokens > 0) {
    if (nextGen) {
      payload.max_completion_tokens = Math.max(32, params.maxTokens);
    } else {
      payload.max_tokens = params.maxTokens;
    }
  }
  if (!nextGen && typeof params.temperature === 'number') {
    payload.temperature = params.temperature;
  }
  return payload;
}

function buildProviderHeaders(
  provider: AiProviderType,
  apiKey: string,
  publicBaseUrl: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = publicBaseUrl;
    headers['X-Title'] = 'NewLauncher v4.0';
  }
  return headers;
}

function computeEstimatedCostBrl(totalTokens: number, brlPer1kTokens: number): number {
  if (!Number.isFinite(totalTokens) || totalTokens <= 0) return 0;
  return Math.round(((totalTokens / 1000) * Math.max(0, brlPer1kTokens)) * 10000) / 10000;
}

async function logAiUsage(
  app: AppContext,
  input: {
    tenantId: string | null;
    actorUserId: string | null;
    provider: AiProviderType;
    model: string;
    inputMode: 'PHOTO' | 'VOICE_TEXT' | 'AUDIO_TRANSCRIBE' | 'TEST_CONNECTION';
    extractedCount: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostBrl: number;
    success: boolean;
    errorMessage?: string | null;
  },
): Promise<void> {
  await app.db.execute(
    `INSERT INTO ai_usage_logs (
      id, tenant_id, actor_user_id, provider, model, input_mode,
      extracted_count, prompt_tokens, completion_tokens, total_tokens,
      estimated_cost_brl, success, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomId(),
      input.tenantId,
      input.actorUserId,
      input.provider,
      input.model,
      input.inputMode,
      Math.max(0, Math.floor(input.extractedCount)),
      Math.max(0, Math.floor(input.promptTokens)),
      Math.max(0, Math.floor(input.completionTokens)),
      Math.max(0, Math.floor(input.totalTokens)),
      Math.max(0, input.estimatedCostBrl),
      input.success,
      input.errorMessage ? input.errorMessage.slice(0, 500) : null,
      nowIso(),
    ],
  );
}

const AI_NOT_CONFIGURED_PARTNER_MESSAGE =
  'A IA GPT-6 Luna ainda está sendo ativada pelo administrador. Enquanto isso, você pode cadastrar seus clientes manualmente em 1 clique.';

function resolveDecryptedApiKey(
  app: AppContext,
  settings: PlatformMonetizationSettings,
  audience: 'partner' | 'master' = 'partner',
): string {
  const plain = decryptSensitive(settings.ai_api_key_enc, app.config.passwordPepper);
  if (!plain || !plain.trim()) {
    throw new ServiceUnavailableError(
      audience === 'master'
        ? 'A chave de API da IA GPT-6 Luna ainda não está configurada. Informe a chave no Painel Master em Monetização & IA.'
        : AI_NOT_CONFIGURED_PARTNER_MESSAGE,
      'AI_NOT_CONFIGURED',
    );
  }
  return plain.trim();
}

function extractJsonTextFromContent(rawContent: string): string {
  const trimmed = rawContent.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

function sanitizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().slice(0, 32);
  return cleaned || null;
}

function sanitizeDueDay(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1 || n > 31) return null;
  return n;
}

function sanitizeMonthlyFeeCents(item: Record<string, unknown>): {
  monthly_fee_cents: number | null;
  monthly_price_brl: number | null;
} {
  if (item.monthly_fee_cents !== undefined && item.monthly_fee_cents !== null && item.monthly_fee_cents !== '') {
    const cents = Math.round(Number(item.monthly_fee_cents));
    if (Number.isFinite(cents) && cents >= 0 && cents <= 100_000_00) {
      return {
        monthly_fee_cents: cents,
        monthly_price_brl: Math.round(cents) / 100,
      };
    }
  }
  const brlCandidate = item.monthly_price_brl ?? item.price_brl ?? item.valor;
  if (brlCandidate !== undefined && brlCandidate !== null && brlCandidate !== '') {
    const parsed =
      typeof brlCandidate === 'string'
        ? Number(brlCandidate.replace(/[^\d.,]/g, '').replace(',', '.'))
        : Number(brlCandidate);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100_000) {
      const cents = Math.round(parsed * 100);
      return {
        monthly_fee_cents: cents,
        monthly_price_brl: Math.round(cents) / 100,
      };
    }
  }
  return { monthly_fee_cents: null, monthly_price_brl: null };
}

export function sanitizeExtractedCustomersPayload(rawContent: string): AiParsedCustomer[] {
  const cleaned = extractJsonTextFromContent(rawContent);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const arrayStart = cleaned.indexOf('[');
    const arrayEnd = cleaned.lastIndexOf(']');
    if (arrayStart !== -1 && arrayEnd > arrayStart) {
      parsed = JSON.parse(cleaned.slice(arrayStart, arrayEnd + 1));
    } else {
      throw new UnprocessableError(
        'A resposta da IA GPT-6 Luna não retornou um JSON estruturado válido. Tente novamente com uma foto mais nítida ou texto mais claro.',
        'AI_INVALID_JSON_RESPONSE',
      );
    }
  }

  let items: unknown[] = [];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.customers)) {
      items = obj.customers;
    } else if (Array.isArray(obj.clientes)) {
      items = obj.clientes;
    } else if (typeof obj.full_name === 'string' || typeof obj.name === 'string') {
      items = [obj];
    }
  }

  const sanitized: AiParsedCustomer[] = [];
  for (const entry of items.slice(0, 100)) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const fullName = String(item.full_name ?? item.name ?? item.nome ?? '').trim().slice(0, 120);
    if (!fullName) continue;

    const fee = sanitizeMonthlyFeeCents(item);
    const dueDay = sanitizeDueDay(item.due_day ?? item.billing_due_day ?? item.dia_vencimento);
    const rawConf = Number(item.confidence ?? 0.85);
    const confidence = Number.isFinite(rawConf)
      ? Math.round(Math.max(0, Math.min(1, rawConf)) * 100) / 100
      : 0.85;

    const appUser = String(item.app_username ?? item.tv_username ?? item.usuario ?? '').trim().slice(0, 80);
    const appPass = String(item.app_password ?? item.tv_password ?? item.senha ?? '').trim().slice(0, 80);
    const notes = String(item.notes ?? item.observacoes ?? '').trim().slice(0, 400);

    sanitized.push({
      full_name: fullName,
      phone: sanitizePhone(item.phone ?? item.whatsapp ?? item.telefone),
      due_day: dueDay,
      monthly_fee_cents: fee.monthly_fee_cents,
      monthly_price_brl: fee.monthly_price_brl,
      app_username: appUser || null,
      app_password: appPass || null,
      notes: notes || null,
      confidence,
    });
  }

  return sanitized;
}

const CUSTOMER_EXTRACTION_SYSTEM_PROMPT = `Você é o motor de extração de clientes do sistema NewLauncher (revendedores de TV Box / IPTV no Brasil).
Extraia 1 ou múltiplos clientes de uma imagem (foto de caderno, print do WhatsApp, planilha ou lista escrita) ou de uma transcrição de voz em Português do Brasil.
Responda EXCLUSIVAMENTE em JSON válido, sem texto fora do JSON, no formato:
{
  "customers": [
    {
      "full_name": "Nome Completo do Cliente",
      "phone": "5511999998888 ou null",
      "due_day": 10,
      "monthly_fee_cents": 3500,
      "app_username": "usuario_ou_null",
      "app_password": "senha_ou_null",
      "notes": "observações extras ou null",
      "confidence": 0.95
    }
  ]
}
Regras estritas:
- Retorne TODOS os clientes encontrados na foto/lista/fala (suporta lotes de 1 a 50+ clientes).
- monthly_fee_cents deve estar em CENTAVOS inteiros (ex.: R$ 35,00 -> 3500; R$ 40 -> 4000; se não informado -> null).
- due_day deve ser inteiro de 1 a 31 (ou null se não informado).
- confidence deve ser um número entre 0 e 1 indicando a clareza da leitura.
- Nunca invente dados que não existem na entrada; use null para campos ausentes.`;

export async function parseCustomersWithAi(
  app: AppContext,
  params: {
    tenantId: string;
    actorUserId: string;
    mode: 'PHOTO' | 'VOICE_TEXT';
    imageBase64?: string | null;
    imageMime?: string | null;
    transcriptText?: string | null;
    promptHint?: string | null;
  },
): Promise<{
  customers: AiParsedCustomer[];
  extracted_count: number;
  usage: AiCallUsage;
  ai_quota: PartnerQuotaSummary['ai'];
  quotas: PartnerQuotaSummary;
}> {
  const { settings } = await assertAiAccessAllowed(app.db, params.tenantId, {
    isParseCall: true,
  });

  const apiKey = resolveDecryptedApiKey(app, settings);
  const fetchFn = getFetchImpl(app);

  let userContent: unknown;
  if (params.mode === 'PHOTO') {
    const rawB64 = (params.imageBase64 ?? '').trim();
    if (!rawB64) {
      throw new BadRequestError('Envie image_base64 para extração de clientes por foto.');
    }

    let mime = (params.imageMime ?? 'image/jpeg').trim().toLowerCase();
    let pureBase64 = rawB64;
    if (rawB64.startsWith('data:')) {
      const m = /^data:([^;]+);base64,(.+)$/i.exec(rawB64);
      if (m?.[1] && m[2]) {
        mime = m[1].toLowerCase();
        pureBase64 = m[2];
      }
    }
    if (!ALLOWED_AI_IMAGE_MIMES.has(mime)) {
      throw new BadRequestError(
        `Formato de imagem '${mime}' não suportado pela IA. Use JPEG, PNG ou WEBP.`,
        'UNSUPPORTED_AI_IMAGE_MIME',
      );
    }
    const decodedBytes = Buffer.from(pureBase64, 'base64').length;
    if (decodedBytes <= 0 || decodedBytes > MAX_IMAGE_BYTES) {
      throw new BadRequestError(
        'A imagem enviada é inválida ou excede o limite máximo de 10 MB.',
        'INVALID_IMAGE_SIZE',
      );
    }
    const dataUrl = `data:${mime === 'image/jpg' ? 'image/jpeg' : mime};base64,${pureBase64}`;
    const instruction = params.promptHint?.trim()
      ? `Extraia todos os clientes desta imagem em JSON estrito. Dica do revendedor: ${params.promptHint.trim()}`
      : 'Extraia todos os clientes visíveis nesta imagem (caderno, WhatsApp ou planilha) em JSON estrito.';

    userContent = [
      { type: 'text', text: instruction },
      { type: 'image_url', image_url: { url: dataUrl } },
    ];
  } else {
    const transcript = (params.transcriptText ?? '').trim();
    if (!transcript) {
      throw new BadRequestError('Informe transcript_text com o texto falado ou colado para a IA extrair.');
    }
    if (transcript.length > 20_000) {
      throw new BadRequestError('O texto enviado excede o limite de 20.000 caracteres.');
    }
    userContent = params.promptHint?.trim()
      ? `Dica adicional: ${params.promptHint.trim()}\n\nTexto/transcrição para extrair clientes:\n${transcript}`
      : `Texto/transcrição para extrair clientes:\n${transcript}`;
  }

  const endpoint = getChatEndpoint(settings.ai_provider);
  const headers = buildProviderHeaders(settings.ai_provider, apiKey, app.config.publicApiBaseUrl);

  const reqPayload = buildAiChatPayload({
    model: settings.ai_model,
    temperature: 0.1,
    responseFormatJson: true,
    messages: [
      { role: 'system', content: CUSTOMER_EXTRACTION_SYSTEM_PROMPT },
      { role: 'user', content: userContent },
    ],
  });

  let resp: Response;
  try {
    resp = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(reqPayload),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Falha de rede ao conectar à IA.';
    await logAiUsage(app, {
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      provider: settings.ai_provider,
      model: settings.ai_model,
      inputMode: params.mode,
      extractedCount: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostBrl: 0,
      success: false,
      errorMessage: msg,
    });
    throw new UnprocessableError(
      'Não foi possível se comunicar com o provedor de IA GPT-6 Luna no momento. Tente novamente em instantes.',
      'AI_PROVIDER_UNREACHABLE',
    );
  }

  if (!resp.ok) {
    const errText = (await resp.text().catch(() => '')).slice(0, 300);
    await logAiUsage(app, {
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      provider: settings.ai_provider,
      model: settings.ai_model,
      inputMode: params.mode,
      extractedCount: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostBrl: 0,
      success: false,
      errorMessage: `HTTP ${resp.status}: ${errText}`,
    });
    throw new UnprocessableError(
      `O provedor de IA (${settings.ai_provider}) retornou erro HTTP ${resp.status}. Verifique a chave API e o modelo '${settings.ai_model}' no Painel Master.`,
      'AI_PROVIDER_ERROR',
      { provider_status: resp.status },
    );
  }

  let json: {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  try {
    json = (await resp.json()) as typeof json;
  } catch {
    throw new UnprocessableError(
      'A resposta do provedor de IA GPT-6 Luna veio em formato inválido. Tente novamente em instantes.',
      'AI_INVALID_JSON_RESPONSE',
    );
  }

  const rawMsgContent = json.choices?.[0]?.message?.content;
  const contentStr =
    typeof rawMsgContent === 'string'
      ? rawMsgContent
      : Array.isArray(rawMsgContent)
        ? rawMsgContent.map((p) => p.text ?? '').join('\n')
        : '';

  const promptTokens = Math.max(0, Math.floor(asNumber(json.usage?.prompt_tokens, 0)));
  const completionTokens = Math.max(0, Math.floor(asNumber(json.usage?.completion_tokens, 0)));
  const totalTokens = Math.max(
    promptTokens + completionTokens,
    Math.floor(asNumber(json.usage?.total_tokens, 0)),
  );
  const estimatedCostBrl = computeEstimatedCostBrl(
    totalTokens,
    settings.ai_estimated_brl_per_1k_tokens,
  );

  let customers: AiParsedCustomer[];
  try {
    customers = sanitizeExtractedCustomersPayload(contentStr);
  } catch (err) {
    await logAiUsage(app, {
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      provider: settings.ai_provider,
      model: settings.ai_model,
      inputMode: params.mode,
      extractedCount: 0,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostBrl,
      success: false,
      errorMessage: err instanceof Error ? err.message : 'JSON inválido',
    });
    throw err;
  }

  await logAiUsage(app, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    provider: settings.ai_provider,
    model: settings.ai_model,
    inputMode: params.mode,
    extractedCount: customers.length,
    promptTokens,
    completionTokens,
    totalTokens,
    estimatedCostBrl,
    success: true,
  });

  const updatedQuotas = await getPartnerQuotaSummary(app.db, params.tenantId, { settings });
  return {
    customers,
    extracted_count: customers.length,
    usage: {
      provider: settings.ai_provider,
      model: settings.ai_model,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens,
      estimated_cost_brl: estimatedCostBrl,
    },
    ai_quota: updatedQuotas.ai,
    quotas: updatedQuotas,
  };
}

export async function transcribeAudioWithAi(
  app: AppContext,
  params: {
    tenantId: string;
    actorUserId: string;
    buffer: Buffer;
    filename: string;
    mimeType: string;
  },
): Promise<{
  text: string;
  transcript_text: string;
  provider: AiProviderType;
  model: string;
  ai_quota: PartnerQuotaSummary['ai'];
}> {
  const { settings } = await assertAiAccessAllowed(app.db, params.tenantId);

  if (params.buffer.length === 0 || params.buffer.length > MAX_AUDIO_BYTES) {
    throw new BadRequestError('Arquivo de áudio vazio ou acima do limite máximo de 25 MB.');
  }

  const apiKey = resolveDecryptedApiKey(app, settings, 'partner');

  if (settings.ai_provider === 'openrouter') {
    throw new UnprocessableError(
      'O provedor OpenRouter não possui endpoint nativo de transcrição de arquivos de áudio. Utilize o microfone ao vivo gratuito do navegador (Web Speech API) ou configure o provedor OpenAI no Painel Master para transcrever áudios do WhatsApp.',
      'OPENROUTER_AUDIO_UNSUPPORTED',
    );
  }
  const fetchFn = getFetchImpl(app);
  const modelsToTry = ['gpt-4o-mini-transcribe', 'whisper-1'] as const;

  let lastStatus = 500;
  let lastErrorText = '';

  for (const modelName of modelsToTry) {
    const form = new FormData();
    const audioBytes = new Uint8Array(params.buffer);
    form.append('file', new Blob([audioBytes], { type: params.mimeType || 'audio/webm' }), params.filename);
    form.append('model', modelName);
    form.append('language', 'pt');

    let resp: Response;
    try {
      resp = await fetchFn('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha de rede na transcrição';
      await logAiUsage(app, {
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        provider: 'openai',
        model: modelName,
        inputMode: 'AUDIO_TRANSCRIBE',
        extractedCount: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostBrl: 0,
        success: false,
        errorMessage: msg,
      });
      throw new UnprocessableError(
        'Falha ao conectar ao serviço de transcrição OpenAI. Tente usar o microfone ao vivo.',
        'AI_TRANSCRIBE_UNREACHABLE',
      );
    }

    if (resp.ok) {
      const data = (await resp.json()) as { text?: string };
      const text = String(data.text ?? '').trim();
      const approxTokens = Math.max(10, Math.ceil(text.length / 4));
      const estimatedCostBrl = computeEstimatedCostBrl(
        approxTokens,
        settings.ai_estimated_brl_per_1k_tokens,
      );

      await logAiUsage(app, {
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        provider: 'openai',
        model: modelName,
        inputMode: 'AUDIO_TRANSCRIBE',
        extractedCount: text ? 1 : 0,
        promptTokens: approxTokens,
        completionTokens: 0,
        totalTokens: approxTokens,
        estimatedCostBrl,
        success: true,
      });

      const updatedQuotas = await getPartnerQuotaSummary(app.db, params.tenantId, { settings });
      return {
        text,
        transcript_text: text,
        provider: 'openai',
        model: modelName,
        ai_quota: updatedQuotas.ai,
      };
    }

    lastStatus = resp.status;
    lastErrorText = (await resp.text().catch(() => '')).slice(0, 300);
    // Só faz fallback para whisper-1 se o erro for de modelo (400 ou 404)
    if (modelName === 'gpt-4o-mini-transcribe' && (resp.status === 400 || resp.status === 404)) {
      continue;
    }
    break;
  }

  await logAiUsage(app, {
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    provider: 'openai',
    model: 'whisper-1',
    inputMode: 'AUDIO_TRANSCRIBE',
    extractedCount: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    estimatedCostBrl: 0,
    success: false,
    errorMessage: `HTTP ${lastStatus}: ${lastErrorText}`,
  });

  throw new UnprocessableError(
    `Não foi possível transcrever o áudio (HTTP ${lastStatus}). Verifique a chave da API OpenAI ou use o microfone ao vivo.`,
    'AI_TRANSCRIBE_ERROR',
    { provider_status: lastStatus },
  );
}

export async function testAiConnection(
  app: AppContext,
  params: {
    actorUserId: string;
    overrideProvider?: AiProviderType | null;
    overrideModel?: string | null;
    overrideApiKey?: string | null;
  },
): Promise<Record<string, unknown>> {
  const settings = await getPlatformMonetizationSettings(app.db);
  const provider = params.overrideProvider ?? settings.ai_provider;
  const model = (params.overrideModel ?? settings.ai_model).trim();
  const apiKey =
    params.overrideApiKey && params.overrideApiKey.trim()
      ? params.overrideApiKey.trim()
      : resolveDecryptedApiKey(app, settings, 'master');

  const fetchFn = getFetchImpl(app);
  const endpoint = getChatEndpoint(provider);
  const headers = buildProviderHeaders(provider, apiKey, app.config.publicApiBaseUrl);

  const startedAt = Date.now();
  let resp: Response;
  try {
    resp = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(
        buildAiChatPayload({
          model,
          maxTokens: 16,
          temperature: 0,
          messages: [
            {
              role: 'user',
              content: 'Responda apenas OK para confirmar conectividade do NewLauncher v4.0.',
            },
          ],
        }),
      ),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Falha de rede';
    await logAiUsage(app, {
      tenantId: null,
      actorUserId: params.actorUserId,
      provider,
      model,
      inputMode: 'TEST_CONNECTION',
      extractedCount: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostBrl: 0,
      success: false,
      errorMessage: msg,
    });
    throw new UnprocessableError(
      `Falha ao conectar ao endpoint ${provider} (${msg}).`,
      'AI_CONNECTION_FAILED',
    );
  }

  const latencyMs = Date.now() - startedAt;
  if (!resp.ok) {
    const errText = (await resp.text().catch(() => '')).slice(0, 300);
    await logAiUsage(app, {
      tenantId: null,
      actorUserId: params.actorUserId,
      provider,
      model,
      inputMode: 'TEST_CONNECTION',
      extractedCount: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostBrl: 0,
      success: false,
      errorMessage: `HTTP ${resp.status}: ${errText}`,
    });
    throw new UnprocessableError(
      `Conexão recusada pelo provedor ${provider} (HTTP ${resp.status}). Confira a chave API e o nome do modelo '${model}'.`,
      'AI_CONNECTION_FAILED',
      { provider_status: resp.status, latency_ms: latencyMs },
    );
  }

  const json = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  const reply = String(json.choices?.[0]?.message?.content ?? 'OK').trim().slice(0, 120);
  const promptTokens = Math.max(0, Math.floor(asNumber(json.usage?.prompt_tokens, 0)));
  const completionTokens = Math.max(0, Math.floor(asNumber(json.usage?.completion_tokens, 0)));
  const totalTokens = Math.max(
    promptTokens + completionTokens,
    Math.floor(asNumber(json.usage?.total_tokens, 0)),
  );
  const estimatedCostBrl = computeEstimatedCostBrl(
    totalTokens,
    settings.ai_estimated_brl_per_1k_tokens,
  );

  await logAiUsage(app, {
    tenantId: null,
    actorUserId: params.actorUserId,
    provider,
    model,
    inputMode: 'TEST_CONNECTION',
    extractedCount: 0,
    promptTokens,
    completionTokens,
    totalTokens,
    estimatedCostBrl,
    success: true,
  });

  return {
    ok: true,
    provider,
    model,
    latency_ms: latencyMs,
    reply_preview: reply,
    message: `Conexão validada com sucesso em ${latencyMs}ms (${provider} · ${model}).`,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens,
      estimated_cost_brl: estimatedCostBrl,
    },
  };
}

export async function getMasterAiMetrics(app: AppContext): Promise<Record<string, unknown>> {
  const settings = await getPlatformMonetizationSettings(app.db);

  const totals = await app.db.queryOne<Record<string, unknown>>(
    `SELECT
      COUNT(*) AS total_calls,
      SUM(CASE WHEN success = ? THEN 1 ELSE 0 END) AS successful_calls,
      SUM(CASE WHEN success = ? THEN 1 ELSE 0 END) AS failed_calls,
      COALESCE(SUM(extracted_count), 0) AS total_extracted_customers,
      COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens,
      COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens,
      COALESCE(SUM(total_tokens), 0) AS total_tokens,
      COALESCE(SUM(estimated_cost_brl), 0) AS total_estimated_cost_brl
     FROM ai_usage_logs`,
    [true, false],
  );

  const regTotals = await app.db.queryOne<{ total_ai_registrations: number }>(
    `SELECT COALESCE(SUM(ai_total_registrations), 0) AS total_ai_registrations FROM tenants`,
  );

  const byMode = await app.db.query<Record<string, unknown>>(
    `SELECT
      input_mode,
      COUNT(*) AS calls_count,
      COALESCE(SUM(extracted_count), 0) AS extracted_count,
      COALESCE(SUM(total_tokens), 0) AS total_tokens,
      COALESCE(SUM(estimated_cost_brl), 0) AS estimated_cost_brl
     FROM ai_usage_logs
     GROUP BY input_mode`,
  );

  const byTenant = await app.db.query<Record<string, unknown>>(
    `SELECT
      t.id AS tenant_id,
      t.name AS tenant_name,
      t.billing_mode,
      t.ai_total_registrations,
      t.ai_cycle_registrations_used,
      t.ai_demo_used,
      COUNT(l.id) AS calls_count,
      COALESCE(SUM(l.total_tokens), 0) AS total_tokens,
      COALESCE(SUM(l.estimated_cost_brl), 0) AS estimated_cost_brl
     FROM tenants t
     LEFT JOIN ai_usage_logs l ON l.tenant_id = t.id
     GROUP BY t.id, t.name, t.billing_mode, t.ai_total_registrations, t.ai_cycle_registrations_used, t.ai_demo_used
     ORDER BY t.ai_total_registrations DESC, total_tokens DESC
     LIMIT 50`,
  );

  const recentLogs = await app.db.query<Record<string, unknown>>(
    `SELECT l.*, t.name AS tenant_name
     FROM ai_usage_logs l
     LEFT JOIN tenants t ON t.id = l.tenant_id
     ORDER BY l.created_at DESC
     LIMIT 50`,
  );

  return {
    provider: settings.ai_provider,
    model: settings.ai_model,
    ai_api_key_configured: Boolean(settings.ai_api_key_enc),
    ai_api_key_mask: settings.ai_api_key_mask,
    total_calls: Math.floor(asNumber(totals?.total_calls, 0)),
    successful_calls: Math.floor(asNumber(totals?.successful_calls, 0)),
    failed_calls: Math.floor(asNumber(totals?.failed_calls, 0)),
    total_extracted_customers: Math.floor(asNumber(totals?.total_extracted_customers, 0)),
    total_ai_registrations: Math.floor(asNumber(regTotals?.total_ai_registrations, 0)),
    total_prompt_tokens: Math.floor(asNumber(totals?.total_prompt_tokens, 0)),
    total_completion_tokens: Math.floor(asNumber(totals?.total_completion_tokens, 0)),
    total_tokens: Math.floor(asNumber(totals?.total_tokens, 0)),
    total_estimated_cost_brl:
      Math.round(asNumber(totals?.total_estimated_cost_brl, 0) * 10000) / 10000,
    by_mode: byMode.map((r) => ({
      input_mode: r.input_mode,
      calls_count: Math.floor(asNumber(r.calls_count, 0)),
      extracted_count: Math.floor(asNumber(r.extracted_count, 0)),
      total_tokens: Math.floor(asNumber(r.total_tokens, 0)),
      estimated_cost_brl: Math.round(asNumber(r.estimated_cost_brl, 0) * 10000) / 10000,
    })),
    by_tenant: byTenant.map((r) => ({
      tenant_id: r.tenant_id,
      tenant_name: r.tenant_name,
      billing_mode: r.billing_mode,
      ai_total_registrations: Math.floor(asNumber(r.ai_total_registrations, 0)),
      ai_cycle_registrations_used: Math.floor(asNumber(r.ai_cycle_registrations_used, 0)),
      ai_demo_used: Math.floor(asNumber(r.ai_demo_used, 0)),
      calls_count: Math.floor(asNumber(r.calls_count, 0)),
      total_tokens: Math.floor(asNumber(r.total_tokens, 0)),
      estimated_cost_brl: Math.round(asNumber(r.estimated_cost_brl, 0) * 10000) / 10000,
    })),
    recent_logs: recentLogs.map((r) => ({
      ...r,
      success: asBool(r.success),
      estimated_cost_brl: Math.round(asNumber(r.estimated_cost_brl, 0) * 10000) / 10000,
      created_at: toIsoStringSafe(r.created_at),
    })),
  };
}
