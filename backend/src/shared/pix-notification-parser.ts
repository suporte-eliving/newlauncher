// =============================================================================
// NewLauncher v4.4.0 — Parser de Notificações Bancárias Brasileiras (NewLauncher PIX)
// Compatível com App Próprio NewLauncher PIX (Android), MacroDroid e Atalhos (iOS)
// para 40+ bancos, fintechs, carteiras digitais e alertas PIX por e-mail no Brasil.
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

export interface BrazilianPixBankCatalogEntry {
  id: string;
  name: string;
  displayName: string;
  category: 'BANK' | 'WALLET' | 'BUSINESS' | 'EMAIL_ALERT';
  packages: readonly string[];
  featured?: boolean;
}

export const BRAZILIAN_PIX_BANKS_CATALOG: readonly BrazilianPixBankCatalogEntry[] = [
  {
    id: 'nubank',
    name: 'Nubank',
    displayName: 'Nubank',
    category: 'BANK',
    packages: ['com.nu.production'],
    featured: true,
  },
  {
    id: 'inter',
    name: 'Banco Inter',
    displayName: 'Banco Inter',
    category: 'BANK',
    packages: ['br.com.intermedium'],
    featured: true,
  },
  {
    id: 'neon',
    name: 'Neon',
    displayName: 'Neon',
    category: 'BANK',
    packages: ['br.com.neon', 'br.com.neon.android', 'br.com.meineon'],
    featured: true,
  },
  {
    id: 'pagbank',
    name: 'PagBank',
    displayName: 'PagBank / PagSeguro',
    category: 'BANK',
    packages: ['com.uol.ps.myaccount', 'br.com.uol.ps.myaccount'],
    featured: true,
  },
  {
    id: 'mercadopago',
    name: 'Mercado Pago',
    displayName: 'Mercado Pago',
    category: 'WALLET',
    packages: ['com.mercadopago.wallet'],
    featured: true,
  },
  {
    id: 'picpay',
    name: 'PicPay',
    displayName: 'PicPay',
    category: 'WALLET',
    packages: ['com.picpay'],
    featured: true,
  },
  {
    id: 'itau',
    name: 'Itaú',
    displayName: 'Itaú',
    category: 'BANK',
    packages: ['com.itau', 'com.itau.empresas', 'com.itau.personnalite', 'com.itau.iti'],
    featured: true,
  },
  {
    id: 'bradesco',
    name: 'Bradesco',
    displayName: 'Bradesco',
    category: 'BANK',
    packages: ['com.bradesco', 'com.bradesco.next', 'com.bradesco.prime', 'com.bradesco.netempresa'],
    featured: true,
  },
  {
    id: 'santander',
    name: 'Santander',
    displayName: 'Santander',
    category: 'BANK',
    packages: ['com.santander.app', 'br.com.santander.way', 'br.com.santander.empresas'],
    featured: true,
  },
  {
    id: 'caixa',
    name: 'Caixa',
    displayName: 'Caixa',
    category: 'BANK',
    packages: ['br.com.gabba.Caixa', 'br.gov.caixa.tem'],
    featured: true,
  },
  {
    id: 'bb',
    name: 'Banco do Brasil',
    displayName: 'Banco do Brasil',
    category: 'BANK',
    packages: ['br.com.bb.android', 'com.bb.android'],
    featured: true,
  },
  {
    id: 'c6bank',
    name: 'C6 Bank',
    displayName: 'C6 Bank',
    category: 'BANK',
    packages: ['com.c6bank.app'],
    featured: true,
  },
  {
    id: 'sicredi',
    name: 'Sicredi',
    displayName: 'Sicredi',
    category: 'BANK',
    packages: ['br.com.sicredi.app.group', 'br.com.sicredi.mobile'],
    featured: true,
  },
  {
    id: 'sicoob',
    name: 'Sicoob',
    displayName: 'Sicoob',
    category: 'BANK',
    packages: ['br.com.sicoob.sisbr.mobile'],
    featured: true,
  },
  {
    id: 'bancopan',
    name: 'Banco Pan',
    displayName: 'Banco Pan',
    category: 'BANK',
    packages: ['br.com.bancopan.cartoes', 'br.com.bancopan.app'],
    featured: true,
  },
  {
    id: 'btg',
    name: 'BTG Pactual',
    displayName: 'BTG Pactual',
    category: 'BANK',
    packages: ['com.btg.pactual.banking', 'com.btg.pactual.empresas'],
    featured: true,
  },
  {
    id: 'cora',
    name: 'Cora',
    displayName: 'Cora',
    category: 'BUSINESS',
    packages: ['com.cora.android'],
    featured: true,
  },
  {
    id: 'asaas',
    name: 'Asaas',
    displayName: 'Asaas',
    category: 'BUSINESS',
    packages: ['com.asaas.app'],
  },
  {
    id: 'infinitepay',
    name: 'InfinitePay',
    displayName: 'InfinitePay',
    category: 'BUSINESS',
    packages: ['io.cloudwalk.infinitepay'],
    featured: true,
  },
  {
    id: 'stone',
    name: 'Stone / Ton',
    displayName: 'Stone / Ton',
    category: 'BUSINESS',
    packages: ['br.com.stone.banking', 'br.com.stone.ton'],
    featured: true,
  },
  {
    id: 'efi',
    name: 'Efí / Gerencianet',
    displayName: 'Efí / Gerencianet',
    category: 'BUSINESS',
    packages: ['br.com.gerencianet.gnc'],
    featured: true,
  },
  {
    id: 'willbank',
    name: 'Will Bank',
    displayName: 'Will Bank',
    category: 'BANK',
    packages: ['br.com.willbank'],
    featured: true,
  },
  {
    id: 'original',
    name: 'Banco Original',
    displayName: 'Banco Original',
    category: 'BANK',
    packages: ['br.com.original.bank'],
  },
  {
    id: 'agibank',
    name: 'Agibank',
    displayName: 'Agibank',
    category: 'BANK',
    packages: ['br.com.agibank'],
  },
  {
    id: 'banrisul',
    name: 'Banrisul',
    displayName: 'Banrisul',
    category: 'BANK',
    packages: ['br.com.banrisul'],
  },
  {
    id: 'bs2',
    name: 'BS2',
    displayName: 'BS2',
    category: 'BUSINESS',
    packages: ['br.com.bancobs2.digital'],
  },
  {
    id: 'xp',
    name: 'XP',
    displayName: 'XP',
    category: 'BANK',
    packages: ['br.com.xp.carteira'],
  },
  {
    id: 'rico',
    name: 'Rico',
    displayName: 'Rico',
    category: 'BANK',
    packages: ['br.com.rico.mobile'],
  },
  {
    id: 'sofisa',
    name: 'Sofisa',
    displayName: 'Sofisa Direto',
    category: 'BANK',
    packages: ['br.com.sofisadireto'],
  },
  {
    id: 'daycoval',
    name: 'Daycoval',
    displayName: 'Daycoval',
    category: 'BANK',
    packages: ['br.com.daycoval.mobile'],
  },
  {
    id: 'recargapay',
    name: 'RecargaPay',
    displayName: 'RecargaPay',
    category: 'WALLET',
    packages: ['com.recargapay'],
  },
  {
    id: '99pay',
    name: '99Pay',
    displayName: '99Pay',
    category: 'WALLET',
    packages: ['com.taxis99'],
  },
  {
    id: 'amedigital',
    name: 'Ame Digital',
    displayName: 'Ame Digital',
    category: 'WALLET',
    packages: ['com.b2w.amedigital'],
  },
  {
    id: 'sumup',
    name: 'SumUp Bank',
    displayName: 'SumUp Bank',
    category: 'BUSINESS',
    packages: ['com.sumup.bank'],
  },
  {
    id: 'bmg',
    name: 'Banco BMG',
    displayName: 'Banco BMG',
    category: 'BANK',
    packages: ['br.com.bmg.meu_bmg'],
  },
  {
    id: 'safra',
    name: 'Banco Safra',
    displayName: 'Banco Safra',
    category: 'BANK',
    packages: ['br.com.safra.mobile'],
  },
  {
    id: 'bv',
    name: 'Banco BV',
    displayName: 'Banco BV',
    category: 'BANK',
    packages: ['br.com.bv.mobile'],
  },
  {
    id: 'nomad',
    name: 'Nomad',
    displayName: 'Nomad',
    category: 'WALLET',
    packages: ['com.nomadglobal.app'],
  },
  {
    id: 'wise',
    name: 'Wise',
    displayName: 'Wise',
    category: 'WALLET',
    packages: ['com.transferwise.android'],
  },
  {
    id: 'digio',
    name: 'Digio',
    displayName: 'Digio',
    category: 'BANK',
    packages: ['br.com.digio.app'],
  },
  {
    id: 'unicred',
    name: 'Unicred',
    displayName: 'Unicred',
    category: 'BANK',
    packages: ['br.com.unicred.mobile'],
  },
  {
    id: 'bnb',
    name: 'Banco do Nordeste',
    displayName: 'Banco do Nordeste',
    category: 'BANK',
    packages: ['br.com.bnb.mobile'],
  },
  {
    id: 'brb',
    name: 'BRB',
    displayName: 'BRB',
    category: 'BANK',
    packages: ['br.com.brb.mobile'],
  },
  {
    id: 'banestes',
    name: 'Banestes',
    displayName: 'Banestes',
    category: 'BANK',
    packages: ['br.com.banestes.app'],
  },
  {
    id: 'gmail',
    name: 'Gmail (Alerta PIX)',
    displayName: 'Gmail (Alerta PIX)',
    category: 'EMAIL_ALERT',
    packages: ['com.google.android.gm'],
  },
  {
    id: 'outlook',
    name: 'Outlook (Alerta PIX)',
    displayName: 'Outlook (Alerta PIX)',
    category: 'EMAIL_ALERT',
    packages: ['com.microsoft.office.outlook'],
  },
] as const;

export const SUPPORTED_PIX_BANKS_COUNT: number = BRAZILIAN_PIX_BANKS_CATALOG.filter(
  (entry) => entry.category !== 'EMAIL_ALERT',
).length;

export const FEATURED_PIX_BANKS: readonly string[] = BRAZILIAN_PIX_BANKS_CATALOG.filter(
  (entry) => entry.featured,
).map((entry) => entry.displayName);

export const EMAIL_ALERT_PACKAGES: ReadonlySet<string> = new Set(
  BRAZILIAN_PIX_BANKS_CATALOG.filter((entry) => entry.category === 'EMAIL_ALERT').flatMap((entry) =>
    entry.packages.map((pkg) => pkg.toLowerCase()),
  ),
);

export const ANDROID_BANK_PACKAGES: Record<string, string> = Object.fromEntries(
  BRAZILIAN_PIX_BANKS_CATALOG.flatMap((entry) =>
    entry.packages.map((pkg) => [pkg.toLowerCase(), entry.name]),
  ),
);

export const BANK_NAME_KEYWORDS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /\bnubank\b|\bnu\s+pagamentos\b/i, name: 'Nubank' },
  { pattern: /\bbanco\s+inter\b|\binter\s+empresas\b|\binter\b/i, name: 'Banco Inter' },
  { pattern: /\bneon\s+pagamentos\b|\bbanco\s+neon\b|\bneon\b/i, name: 'Neon' },
  { pattern: /\bpagbank\b|\bpagseguro\b/i, name: 'PagBank' },
  { pattern: /\bmercado\s+pago\b|\bmercadopago\b/i, name: 'Mercado Pago' },
  { pattern: /\bpicpay\b/i, name: 'PicPay' },
  { pattern: /\bita[uú]\b|\biti\s+ita[uú]\b/i, name: 'Itaú' },
  { pattern: /\bbradesco\b|\bbanco\s+next\b|\bnext\s+bradesco\b/i, name: 'Bradesco' },
  { pattern: /\bsantander\b/i, name: 'Santander' },
  { pattern: /\bcaixa\s+tem\b|\bcaixa\s+econ[oô]mica\b|\bcaixa\b/i, name: 'Caixa' },
  { pattern: /\bbanco\s+do\s+brasil\b|\bbb\b/i, name: 'Banco do Brasil' },
  { pattern: /\bc6\s*bank\b|\bbanco\s+c6\b/i, name: 'C6 Bank' },
  { pattern: /\bsicredi\b/i, name: 'Sicredi' },
  { pattern: /\bsicoob\b/i, name: 'Sicoob' },
  { pattern: /\bbanco\s+pan\b/i, name: 'Banco Pan' },
  { pattern: /\bbtg\s+pactual\b|\bbtg\b/i, name: 'BTG Pactual' },
  { pattern: /\bcora\s+scd\b|\bbanco\s+cora\b|\bcora\b/i, name: 'Cora' },
  { pattern: /\basaas\b/i, name: 'Asaas' },
  { pattern: /\binfinitepay\b|\binfinite\s+pay\b|\bcloudwalk\b/i, name: 'InfinitePay' },
  { pattern: /\bstone\b|\bton\s+stone\b|\bconta\s+ton\b/i, name: 'Stone / Ton' },
  { pattern: /\bef[ií]\s+bank\b|\bef[ií]\s+pagamentos\b|\bgerencianet\b/i, name: 'Efí / Gerencianet' },
  { pattern: /\bwill\s*bank\b/i, name: 'Will Bank' },
  { pattern: /\bbanco\s+original\b/i, name: 'Banco Original' },
  { pattern: /\bagibank\b/i, name: 'Agibank' },
  { pattern: /\bbanrisul\b/i, name: 'Banrisul' },
  { pattern: /\bbanco\s+bs2\b|\bbs2\b/i, name: 'BS2' },
  { pattern: /\bxp\s+investimentos\b|\bbanco\s+xp\b|\bconta\s+xp\b/i, name: 'XP' },
  { pattern: /\brico\s+investimentos\b|\bconta\s+rico\b/i, name: 'Rico' },
  { pattern: /\bsofisa\s+direto\b|\bsofisa\b/i, name: 'Sofisa' },
  { pattern: /\bdaycoval\b/i, name: 'Daycoval' },
  { pattern: /\brecargapay\b|\brecarga\s+pay\b/i, name: 'RecargaPay' },
  { pattern: /\b99\s*pay\b/i, name: '99Pay' },
  { pattern: /\bame\s+digital\b/i, name: 'Ame Digital' },
  { pattern: /\bsumup\b/i, name: 'SumUp Bank' },
  { pattern: /\bbanco\s+bmg\b|\bmeu\s+bmg\b|\bbmg\b/i, name: 'Banco BMG' },
  { pattern: /\bbanco\s+safra\b|\bsafra\b/i, name: 'Banco Safra' },
  { pattern: /\bbanco\s+bv\b|\bbv\s+financeira\b/i, name: 'Banco BV' },
  { pattern: /\bnomad\b/i, name: 'Nomad' },
  { pattern: /\bwise\b|\btransferwise\b/i, name: 'Wise' },
  { pattern: /\bdigio\b/i, name: 'Digio' },
  { pattern: /\bunicred\b/i, name: 'Unicred' },
  { pattern: /\bbanco\s+do\s+nordeste\b|\bbnb\b/i, name: 'Banco do Nordeste' },
  { pattern: /\bbrb\b|\bbanco\s+de\s+bras[ií]lia\b/i, name: 'BRB' },
  { pattern: /\bbanestes\b/i, name: 'Banestes' },
];

function stripAccentsLower(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const OUTGOING_OR_NON_PIX_SIGNALS: Array<{ needle: string; reason: string }> = [
  { needle: 'transferencia enviada', reason: 'OUTGOING_TRANSFER' },
  { needle: 'transferencia realizada', reason: 'OUTGOING_TRANSFER' },
  { needle: 'pix enviado', reason: 'OUTGOING_PIX' },
  { needle: 'pix realizado', reason: 'OUTGOING_PIX' },
  { needle: 'estorno enviado', reason: 'OUTGOING_REFUND' },
  { needle: 'devolucao enviada', reason: 'OUTGOING_REFUND' },
  { needle: 'pagamento efetuado', reason: 'OUTGOING_PAYMENT' },
  { needle: 'pagamento realizado', reason: 'OUTGOING_PAYMENT' },
  { needle: 'boleto pago', reason: 'OUTGOING_PAYMENT' },
  { needle: 'saque realizado', reason: 'OUTGOING_WITHDRAWAL' },
  { needle: 'debito automatico', reason: 'OUTGOING_DEBIT' },
  { needle: 'compra aprovada', reason: 'CARD_PURCHASE' },
  { needle: 'compra no debito', reason: 'CARD_PURCHASE' },
  { needle: 'compra no credito', reason: 'CARD_PURCHASE' },
  { needle: 'fatura', reason: 'BILL_OR_INVOICE' },
  { needle: 'agendado', reason: 'SCHEDULED_PAYMENT' },
  { needle: 'agendada', reason: 'SCHEDULED_PAYMENT' },
  { needle: 'cancelado', reason: 'CANCELLED_PAYMENT' },
  { needle: 'cancelada', reason: 'CANCELLED_PAYMENT' },
  { needle: 'cashback', reason: 'CASHBACK_PROMO' },
  { needle: 'promocao', reason: 'PROMO_NOTIFICATION' },
  { needle: 'cupom', reason: 'PROMO_NOTIFICATION' },
  { needle: 'voce transferiu', reason: 'OUTGOING_TRANSFER' },
  { needle: 'voce fez um pix', reason: 'OUTGOING_PIX' },
  { needle: 'enviou', reason: 'OUTGOING_VERB_ENVIOU' },
  { needle: 'enviado', reason: 'OUTGOING_VERB_ENVIADO' },
  { needle: 'enviada', reason: 'OUTGOING_VERB_ENVIADA' },
  { needle: 'pagou', reason: 'OUTGOING_VERB_PAGOU' },
];

const INCOMING_SIGNALS: string[] = [
  'transferencia recebida',
  'pix recebido',
  'pagamento recebido',
  'deposito recebido',
  'credito pix',
  'pix creditado',
  'recebimento de pix',
  'recebimento pix',
  'valor creditado',
  'voce recebeu',
  'entrou na sua conta',
  'entrou em sua conta',
  'recebeu',
  'recebido',
  'recebida',
];

function detectBankName(input: BankPixNotificationInput, rawText: string): string {
  if (input.bankName && input.bankName.trim()) {
    return input.bankName.trim();
  }
  const pkgKey = input.appPackage?.trim().toLowerCase() ?? '';
  const isEmailPkg = pkgKey.length > 0 && EMAIL_ALERT_PACKAGES.has(pkgKey);

  if (pkgKey && !isEmailPkg) {
    const mapped = ANDROID_BANK_PACKAGES[pkgKey];
    if (mapped) return mapped;
  }

  for (const item of BANK_NAME_KEYWORDS) {
    if (item.pattern.test(rawText)) {
      return item.name;
    }
  }

  if (pkgKey && isEmailPkg) {
    const mapped = ANDROID_BANK_PACKAGES[pkgKey];
    if (mapped) return mapped;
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
  let cleaned = raw.split(/[\r\n.!?;()[\]|•–—]/)[0] ?? '';
  cleaned =
    cleaned.split(
      /\b(?:no\s+valor|via\s+pix|pelo\s+pix|entrou\s+na\s+sua\s+conta|entrou\s+em\s+sua\s+conta|em\s+sua\s+conta|na\s+sua\s+conta|para\s+sua\s+conta|foi\s+creditad[oa]|j[aá]\s+est[aá]\s+dispon[ií]vel|dispon[ií]vel\s+na|chaves?\s+pix|com\s+a\s+chave|saldo|ver\s+comprovante|toque\s+para|confira|acesse|clique)\b/i,
    )[0] ?? '';
  // Remove sufixo " - Banco" ou " - CPF"
  cleaned = cleaned.split(/\s+-\s+/)[0] ?? '';
  cleaned = cleaned.replace(/^[:\s,\-]+|[:\s,\-]+$/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 2) return null;
  // Evita capturar números de valor ou palavras genéricas como nome
  if (/^(?:r\$)?\s*\d+([.,]\d+)?/i.test(cleaned)) return null;
  if (
    /^(?:pix|transfer[eê]ncia|pagamento|dep[oó]sito|cr[eé]dito|conta|banco|valor|alerta|recebimento)\b/i.test(
      cleaned,
    )
  ) {
    return null;
  }
  return cleaned.slice(0, 80);
}

function extractPayerName(rawText: string): string | null {
  const patterns: RegExp[] = [
    /\bpagador\s*[:\-]\s*([^\r\n]+)/i,
    /\benviad[oa]\s+por\s+([^\r\n]+)/i,
    /\bpix\s+de\s+R\$\s*[\d.,]+\s+(?:(?:via|pelo)\s+pix\s+)?de\s+([^\r\n]+)/i,
    /\bvalor\s+de\s+R\$\s*[\d.,]+\s+(?:(?:via|pelo)\s+pix\s+)?(?:de|enviad[oa]\s+por|por)\s+([^\r\n]+)/i,
    /\bR\$\s*[\d.,]+\s+(?:(?:via|pelo)\s+pix\s+)?(?:de|enviad[oa]\s+por|por)\s+([^\r\n]+)/i,
    /\b(?:via|pelo)\s+pix\s+de\s+([^\r\n]+)/i,
    /\brecebid[oa]\s+de\s+(?!r\$|\d)([^\r\n]+)/i,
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

  // Evita duplicar se notificationText já contém title+text, mas preserva title se estiver fora
  const notifTrim = input.notificationText?.trim() ?? '';
  const titleTrim = input.title?.trim() ?? '';
  let rawText: string;
  if (notifTrim.length > 0) {
    if (
      titleTrim.length > 0 &&
      !stripAccentsLower(notifTrim).includes(stripAccentsLower(titleTrim))
    ) {
      rawText = `${titleTrim} ${notifTrim}`.trim();
    } else {
      rawText = notifTrim;
    }
  } else {
    rawText = pieces.join(' ').trim();
  }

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
  const pkgKey = input.appPackage?.trim().toLowerCase() ?? '';

  // 1) Bloqueio estrito contra falsos positivos (saídas, compras, faturas, promos)
  for (const sig of OUTGOING_OR_NON_PIX_SIGNALS) {
    // Exceção segura: "enviado por <Fulano>" / "enviada por <Fulano>" quando acompanhado de sinal de recebimento
    if (
      (sig.needle === 'enviado' || sig.needle === 'enviada' || sig.needle === 'enviou') &&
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

  // 1b) Apps de e-mail (Gmail/Outlook) só são aceitos quando o alerta menciona explicitamente PIX
  if (pkgKey && EMAIL_ALERT_PACKAGES.has(pkgKey) && !/\bpix\b/.test(normalized)) {
    return {
      isIncomingPix: false,
      ignoredReason: 'EMAIL_NON_PIX_ALERT',
      amountBrl: parseBrlAmount(rawText),
      payerName: extractPayerName(rawText),
      bankName,
      rawText,
    };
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
