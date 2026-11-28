// =============================================================================
// NewLauncher v3.2.0 — Parser de Notificações Bancárias Brasileiras (PIX Grátis)
// Compatível com MacroDroid (Android) e Atalhos (iOS) para qualquer banco BR.
// Regras estritas contra falsos positivos (nunca dá baixa em PIX enviado/compra).
// =============================================================================

export interface BankPixNotificationInput {
  notificationText?: string | null;
  title?: string | null;
  text?: string | null;
  body?: string | null;
  appPackage?: string | null;
  bankName?: string | null;
}

export interface ParsedBankPixNotification {
  isIncomingPix: boolean;
  ignoredReason: string | null;
  amountBrl: number | null;
  payerName: string | null;
  bankName: string;
  rawText: string;
}

export const ANDROID_BANK_PACKAGES: Record<string, string> = {
  'com.nu.production': 'Nubank',
  'br.com.intermedium': 'Banco Inter',
  'com.mercadopago.wallet': 'Mercado Pago',
  'com.picpay': 'PicPay',
  'com.itau': 'Itaú',
  'com.itau.empresas': 'Itaú',
  'com.bradesco': 'Bradesco',
  'com.santander.app': 'Santander',
  'br.com.gabba.caixa': 'Caixa',
  'br.gov.caixa.tem': 'Caixa',
  'com.bb.android': 'Banco do Brasil',
  'com.c6bank.app': 'C6 Bank',
  'com.uol.ps.myaccount': 'PagBank',
  'br.com.sicredi.app.group': 'Sicredi',
  'br.com.sicoob.sisbr.mobile': 'Sicoob',
};

const BANK_NAME_KEYWORDS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /\bnubank\b|\bnu\s+pagamentos\b/i, name: 'Nubank' },
  { pattern: /\bbanco\s+inter\b|\binter\b/i, name: 'Banco Inter' },
  { pattern: /\bmercado\s+pago\b|\bmercadopago\b/i, name: 'Mercado Pago' },
  { pattern: /\bpicpay\b/i, name: 'PicPay' },
  { pattern: /\bita[uú]\b/i, name: 'Itaú' },
  { pattern: /\bbradesco\b/i, name: 'Bradesco' },
  { pattern: /\bsantander\b/i, name: 'Santander' },
  { pattern: /\bcaixa\s+tem\b|\bcaixa\b/i, name: 'Caixa' },
  { pattern: /\bbanco\s+do\s+brasil\b|\bbb\b/i, name: 'Banco do Brasil' },
  { pattern: /\bc6\s*bank\b/i, name: 'C6 Bank' },
  { pattern: /\bpagbank\b|\bpagseguro\b/i, name: 'PagBank' },
  { pattern: /\bsicredi\b/i, name: 'Sicredi' },
  { pattern: /\bsicoob\b/i, name: 'Sicoob' },
];

function stripAccentsLower(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const OUTGOING_OR_NON_PIX_SIGNALS: Array<{ needle: string; reason: string }> = [
  { needle: 'transferencia enviada', reason: 'OUTGOING_TRANSFER' },
  { needle: 'pix enviado', reason: 'OUTGOING_PIX' },
  { needle: 'estorno enviado', reason: 'OUTGOING_REFUND' },
  { needle: 'pagamento efetuado', reason: 'OUTGOING_PAYMENT' },
  { needle: 'compra aprovada', reason: 'CARD_PURCHASE' },
  { needle: 'fatura', reason: 'BILL_OR_INVOICE' },
  { needle: 'agendado', reason: 'SCHEDULED_PAYMENT' },
  { needle: 'cancelado', reason: 'CANCELLED_PAYMENT' },
  { needle: 'cashback', reason: 'CASHBACK_PROMO' },
  { needle: 'promocao', reason: 'PROMO_NOTIFICATION' },
  { needle: 'enviou', reason: 'OUTGOING_VERB_ENVIOU' },
  { needle: 'enviado', reason: 'OUTGOING_VERB_ENVIADO' },
  { needle: 'pagou', reason: 'OUTGOING_VERB_PAGOU' },
];

const INCOMING_SIGNALS: string[] = [
  'transferencia recebida',
  'pix recebido',
  'pagamento recebido',
  'deposito recebido',
  'credito pix',
  'voce recebeu',
  'entrou na sua conta',
  'recebeu',
  'recebido',
  'recebida',
];

function detectBankName(input: BankPixNotificationInput, rawText: string): string {
  if (input.bankName && input.bankName.trim()) {
    return input.bankName.trim();
  }
  if (input.appPackage && input.appPackage.trim()) {
    const pkgKey = input.appPackage.trim().toLowerCase();
    const mapped = ANDROID_BANK_PACKAGES[pkgKey];
    if (mapped) return mapped;
  }
  for (const item of BANK_NAME_KEYWORDS) {
    if (item.pattern.test(rawText)) {
      return item.name;
    }
  }
  return 'Banco';
}

function parseBrlAmount(rawText: string): number | null {
  // 1) Preferência por valores explícitos com "R$" (ex.: R$ 1.250,50 | R$ 35,01 | R$35.01 | R$ 35)
  const brWithSymbol =
    /R\$\s*(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2}|\d+\.\d{2}|\d{1,6})(?!\d)/i.exec(rawText);
  if (brWithSymbol?.[1]) {
    const parsed = convertNumericString(brWithSymbol[1]);
    if (parsed !== null && parsed > 0) return parsed;
  }

  // 2) Fallback sem R$: busca formato brasileiro com vírgula (ex.: 1.250,50 ou 35,01) ou decimal com ponto (35.01)
  const brDecimal = /\b(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})\b/.exec(rawText);
  if (brDecimal?.[1]) {
    const parsed = convertNumericString(brDecimal[1]);
    if (parsed !== null && parsed > 0) return parsed;
  }

  const dotDecimal = /\b(\d+\.\d{2})\b/.exec(rawText);
  if (dotDecimal?.[1]) {
    const parsed = convertNumericString(dotDecimal[1]);
    if (parsed !== null && parsed > 0) return parsed;
  }

  return null;
}

function convertNumericString(raw: string): number | null {
  const trimmed = raw.trim();
  let normalized = trimmed;
  if (trimmed.includes(',')) {
    // Formato brasileiro: pontos são separadores de milhar e vírgula é decimal
    normalized = trimmed.replace(/\./g, '').replace(',', '.');
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100) / 100;
}

function cleanPayerName(raw: string): string | null {
  // Corta em pontuação forte, quebra de linha ou cláusulas bancárias comuns
  let cleaned = raw
    .split(/[\r\n.!?;()[\]|•–—]/)[0] ?? '';
  cleaned = cleaned
    .split(/\b(?:no\s+valor|via\s+pix|pelo\s+pix|em\s+sua\s+conta|na\s+sua\s+conta|para\s+sua\s+conta|chaves?\s+pix|com\s+a\s+chave|saldo|ver\s+comprovante|toque\s+para)\b/i)[0] ?? '';
  // Remove sufixo " - Banco" ou " - CPF"
  cleaned = cleaned.split(/\s+-\s+/)[0] ?? '';
  cleaned = cleaned.replace(/^[:\s,\-]+|[:\s,\-]+$/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 2) return null;
  // Evita capturar números de valor ou palavras genéricas como nome
  if (/^(?:r\$)?\s*\d+([.,]\d+)?$/i.test(cleaned)) return null;
  if (/^(?:pix|transferencia|transferência|pagamento|conta|banco|valor)$/i.test(cleaned)) {
    return null;
  }
  return cleaned.slice(0, 80);
}

function extractPayerName(rawText: string): string | null {
  const patterns: RegExp[] = [
    /\bpagador\s*[:\-]\s*([^\r\n]+)/i,
    /\benviad[oa]\s+por\s+([^\r\n]+)/i,
    /\brecebid[oa]\s+de\s+([^\r\n]+)/i,
    /\bpix\s+de\s+R\$\s*[\d.,]+\s+de\s+([^\r\n]+)/i,
    /\bR\$\s*[\d.,]+\s+de\s+([^\r\n]+)/i,
    /\bvalor\s+de\s+R\$\s*[\d.,]+\s+(?:de|enviad[oa]\s+por|por)\s+([^\r\n]+)/i,
    /\bpor\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÀ-ÿ\s'.-]{2,})/i,
    /\bde\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][A-Za-zÀ-ÿ\s'.-]{2,})/,
  ];

  for (const re of patterns) {
    const m = re.exec(rawText);
    if (m?.[1]) {
      const candidate = cleanPayerName(m[1]);
      if (candidate) return candidate;
    }
  }
  return null;
}

export function parseBrazilianBankPixNotification(
  input: BankPixNotificationInput,
): ParsedBankPixNotification {
  const pieces = [input.notificationText, input.title, input.text, input.body]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());

  // Evita duplicar se notificationText já contém title+text
  const rawText =
    input.notificationText && input.notificationText.trim().length > 0
      ? input.notificationText.trim()
      : pieces.join(' ').trim();

  const bankName = detectBankName(input, rawText);

  if (!rawText) {
    return {
      isIncomingPix: false,
      ignoredReason: 'EMPTY_NOTIFICATION',
      amountBrl: null,
      payerName: null,
      bankName,
      rawText: '',
    };
  }

  const normalized = stripAccentsLower(rawText);

  // 1) Bloqueio estrito contra falsos positivos (saídas, compras, faturas, promos)
  for (const sig of OUTGOING_OR_NON_PIX_SIGNALS) {
    // Exceção segura: "enviado por <Fulano>" quando acompanhado de sinal de recebimento ("recebeu"/"recebido")
    if (
      (sig.needle === 'enviado' || sig.needle === 'enviou') &&
      /\benviad[oa]\s+por\b/.test(normalized) &&
      INCOMING_SIGNALS.some((inc) => normalized.includes(inc))
    ) {
      continue;
    }
    if (normalized.includes(sig.needle)) {
      return {
        isIncomingPix: false,
        ignoredReason: sig.reason,
        amountBrl: parseBrlAmount(rawText),
        payerName: extractPayerName(rawText),
        bankName,
        rawText,
      };
    }
  }

  // 2) Exige sinal claro de recebimento
  const hasIncomingSignal = INCOMING_SIGNALS.some((sig) => normalized.includes(sig));
  if (!hasIncomingSignal) {
    return {
      isIncomingPix: false,
      ignoredReason: 'NO_INCOMING_SIGNAL',
      amountBrl: parseBrlAmount(rawText),
      payerName: extractPayerName(rawText),
      bankName,
      rawText,
    };
  }

  // 3) Extrai valor > 0 obrigatório
  const amountBrl = parseBrlAmount(rawText);
  if (amountBrl === null || amountBrl <= 0) {
    return {
      isIncomingPix: false,
      ignoredReason: 'AMOUNT_NOT_FOUND',
      amountBrl: null,
      payerName: extractPayerName(rawText),
      bankName,
      rawText,
    };
  }

  const payerName = extractPayerName(rawText);
  return {
    isIncomingPix: true,
    ignoredReason: null,
    amountBrl,
    payerName,
    bankName,
    rawText,
  };
}
