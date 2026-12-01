import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { getCurrentRlsContext } from '../src/db/adapter.js';
import { generateTotpCode } from '../src/shared/crypto.js';
import {
  ANDROID_BANK_PACKAGES,
  BRAZILIAN_PIX_BANKS_CATALOG,
  FEATURED_PIX_BANKS,
  parseBrazilianBankPixNotification,
  SUPPORTED_PIX_BANKS_COUNT,
} from '../src/shared/pix-notification-parser.js';
import { isReservedTenantSlug, RESERVED_TENANT_SLUGS } from '../src/shared/slug.js';

interface ApiEnvelope<T = Record<string, unknown>> {
  success: boolean;
  data?: T;
  meta?: Record<string, unknown>;
  error?: { code: string; message: string; details?: Record<string, unknown> };
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  pathname: string,
  opts: {
    token?: string;
    body?: Record<string, unknown>;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; json: ApiEnvelope<T>; rawText: string }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  let bodyStr: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(opts.body);
  }
  const resp = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: bodyStr,
  });
  const rawText = await resp.text();
  const json = JSON.parse(rawText) as ApiEnvelope<T>;
  return { status: resp.status, json, rawText };
}

describe('NewLauncher PIX v1.0 — Catálogo 40+ Bancos BR & Parser de Notificações', () => {
  it('1) Catálogo cobre 40+ bancos/carteiras BR, mantém os 15 pacotes legados e default de env/slug', () => {
    assert.ok(
      SUPPORTED_PIX_BANKS_COUNT >= 40,
      `Esperado >= 40 bancos suportados, obtido ${SUPPORTED_PIX_BANKS_COUNT}`,
    );
    assert.ok(
      BRAZILIAN_PIX_BANKS_CATALOG.length >= 42,
      'Catálogo completo deve incluir 40+ bancos e alertas de e-mail',
    );
    assert.ok(FEATURED_PIX_BANKS.length >= 15, 'Lista de bancos em destaque deve estar populada');

    // Retrocompatibilidade 100% com os 15 pacotes legados
    const legacyPackages: Record<string, string> = {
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
    for (const [pkg, expectedBank] of Object.entries(legacyPackages)) {
      assert.equal(ANDROID_BANK_PACKAGES[pkg], expectedBank, `Regressão no pacote legado ${pkg}`);
    }

    // Novos pacotes essenciais de bancos/carteiras brasileiras
    const requiredNewPackages: Array<[string, string]> = [
      ['br.com.neon', 'Neon'],
      ['br.com.neon.android', 'Neon'],
      ['br.com.meineon', 'Neon'],
      ['br.com.uol.ps.myaccount', 'PagBank'],
      ['com.itau.personnalite', 'Itaú'],
      ['com.itau.iti', 'Itaú'],
      ['com.bradesco.next', 'Bradesco'],
      ['com.bradesco.prime', 'Bradesco'],
      ['com.bradesco.netempresa', 'Bradesco'],
      ['br.com.santander.way', 'Santander'],
      ['br.com.santander.empresas', 'Santander'],
      ['br.com.bb.android', 'Banco do Brasil'],
      ['br.com.sicredi.mobile', 'Sicredi'],
      ['br.com.bancopan.cartoes', 'Banco Pan'],
      ['br.com.bancopan.app', 'Banco Pan'],
      ['com.btg.pactual.banking', 'BTG Pactual'],
      ['com.btg.pactual.empresas', 'BTG Pactual'],
      ['com.cora.android', 'Cora'],
      ['com.asaas.app', 'Asaas'],
      ['io.cloudwalk.infinitepay', 'InfinitePay'],
      ['br.com.stone.banking', 'Stone / Ton'],
      ['br.com.stone.ton', 'Stone / Ton'],
      ['br.com.gerencianet.gnc', 'Efí / Gerencianet'],
      ['br.com.willbank', 'Will Bank'],
      ['br.com.original.bank', 'Banco Original'],
      ['br.com.agibank', 'Agibank'],
      ['br.com.banrisul', 'Banrisul'],
      ['br.com.bancobs2.digital', 'BS2'],
      ['br.com.xp.carteira', 'XP'],
      ['br.com.rico.mobile', 'Rico'],
      ['br.com.sofisadireto', 'Sofisa'],
      ['br.com.daycoval.mobile', 'Daycoval'],
      ['com.recargapay', 'RecargaPay'],
      ['com.taxis99', '99Pay'],
      ['com.b2w.amedigital', 'Ame Digital'],
      ['com.sumup.bank', 'SumUp Bank'],
      ['br.com.bmg.meu_bmg', 'Banco BMG'],
      ['br.com.safra.mobile', 'Banco Safra'],
      ['br.com.bv.mobile', 'Banco BV'],
      ['com.nomadglobal.app', 'Nomad'],
      ['com.transferwise.android', 'Wise'],
      ['com.google.android.gm', 'Gmail (Alerta PIX)'],
      ['com.microsoft.office.outlook', 'Outlook (Alerta PIX)'],
    ];
    for (const [pkg, expectedBank] of requiredNewPackages) {
      assert.equal(ANDROID_BANK_PACKAGES[pkg], expectedBank, `Pacote ausente/divergente: ${pkg}`);
    }

    // Slug reservado 'pix' + config default
    assert.equal(RESERVED_TENANT_SLUGS.has('pix'), true);
    assert.equal(isReservedTenantSlug('pix'), true);
    assert.equal(isReservedTenantSlug('PIX'), true);

    const prevEnvUrl = process.env.PIX_APP_APK_DOWNLOAD_URL;
    delete process.env.PIX_APP_APK_DOWNLOAD_URL;
    try {
      const cfg = loadConfig();
      assert.equal(
        cfg.pixAppApkDownloadUrl,
        'https://media.nossacidade.site/releases/newlauncher-pix-v1.0.1-release.apk',
      );
    } finally {
      if (prevEnvUrl !== undefined) process.env.PIX_APP_APK_DOWNLOAD_URL = prevEnvUrl;
    }
  });

  it('2) Reconhece formatos reais de PIX recebido de todos os principais bancos BR e alertas de e-mail', () => {
    const cases: Array<{
      desc: string;
      input: Parameters<typeof parseBrazilianBankPixNotification>[0];
      expectedBank: string;
      expectedAmount: number;
      expectedPayer: string | null;
    }> = [
      {
        desc: 'Banco Inter — formato curto',
        input: {
          notificationText: 'Pix recebido! R$ 35,03 de Pedro Henrique',
          appPackage: 'br.com.intermedium',
        },
        expectedBank: 'Banco Inter',
        expectedAmount: 35.03,
        expectedPayer: 'Pedro Henrique',
      },
      {
        desc: 'Banco Inter — entrou na conta',
        input: {
          title: 'Pix recebido!',
          text: 'R$ 100,00 de FERNANDA LIMA entrou na sua conta',
          appPackage: 'br.com.intermedium',
        },
        expectedBank: 'Banco Inter',
        expectedAmount: 100,
        expectedPayer: 'FERNANDA LIMA',
      },
      {
        desc: 'Neon — pacote br.com.neon',
        input: {
          notificationText: 'Você recebeu um Pix de R$ 35,01 de Marcos Oliveira',
          appPackage: 'br.com.neon',
        },
        expectedBank: 'Neon',
        expectedAmount: 35.01,
        expectedPayer: 'Marcos Oliveira',
      },
      {
        desc: 'Neon — pacote br.com.meineon sem pagador',
        input: {
          notificationText: 'Você recebeu um Pix de R$ 99,90',
          appPackage: 'br.com.meineon',
        },
        expectedBank: 'Neon',
        expectedAmount: 99.9,
        expectedPayer: null,
      },
      {
        desc: 'Nubank — transferência recebida',
        input: {
          title: 'Transferência recebida',
          text: 'Você recebeu uma transferência de R$ 35,04 de LUCAS ALMEIDA.',
          appPackage: 'com.nu.production',
        },
        expectedBank: 'Nubank',
        expectedAmount: 35.04,
        expectedPayer: 'LUCAS ALMEIDA',
      },
      {
        desc: 'PagBank / PagSeguro — pacote com.uol.ps.myaccount',
        input: {
          notificationText: 'Pix recebido de José Santos no valor de R$ 35,02',
          appPackage: 'com.uol.ps.myaccount',
        },
        expectedBank: 'PagBank',
        expectedAmount: 35.02,
        expectedPayer: 'José Santos',
      },
      {
        desc: 'PagBank / PagSeguro — pacote br.com.uol.ps.myaccount',
        input: {
          title: 'PagBank',
          text: 'Pix recebido de Carla Mendes no valor de R$ 150,00',
          appPackage: 'br.com.uol.ps.myaccount',
        },
        expectedBank: 'PagBank',
        expectedAmount: 150,
        expectedPayer: 'Carla Mendes',
      },
      {
        desc: 'Cora — PJ',
        input: {
          title: 'Pix recebido',
          text: 'Você recebeu um Pix de R$ 250,00 de Distribuidora Alpha Ltda',
          appPackage: 'com.cora.android',
        },
        expectedBank: 'Cora',
        expectedAmount: 250,
        expectedPayer: 'Distribuidora Alpha Ltda',
      },
      {
        desc: 'InfinitePay — via Pix',
        input: {
          title: 'Pix recebido',
          text: 'Você recebeu R$ 100,05 via Pix de Carlos Alberto',
          appPackage: 'io.cloudwalk.infinitepay',
        },
        expectedBank: 'InfinitePay',
        expectedAmount: 100.05,
        expectedPayer: 'Carlos Alberto',
      },
      {
        desc: 'Stone — banking',
        input: {
          title: 'Pix recebido',
          text: 'Você recebeu um Pix de R$ 50,02 de Mercado Central',
          appPackage: 'br.com.stone.banking',
        },
        expectedBank: 'Stone / Ton',
        expectedAmount: 50.02,
        expectedPayer: 'Mercado Central',
      },
      {
        desc: 'Ton — conta PJ',
        input: {
          notificationText: 'Pix recebido no valor de R$ 89,90 de Thiago Souza',
          appPackage: 'br.com.stone.ton',
        },
        expectedBank: 'Stone / Ton',
        expectedAmount: 89.9,
        expectedPayer: 'Thiago Souza',
      },
      {
        desc: 'Efí / Gerencianet',
        input: {
          title: 'Efí Bank',
          text: 'Pix recebido: R$ 100,00 enviado por Beatriz Rocha',
          appPackage: 'br.com.gerencianet.gnc',
        },
        expectedBank: 'Efí / Gerencianet',
        expectedAmount: 100,
        expectedPayer: 'Beatriz Rocha',
      },
      {
        desc: 'Will Bank',
        input: {
          notificationText: 'Você recebeu um Pix de R$ 40,00 de Bruno Lima',
          appPackage: 'br.com.willbank',
        },
        expectedBank: 'Will Bank',
        expectedAmount: 40,
        expectedPayer: 'Bruno Lima',
      },
      {
        desc: 'BTG Pactual',
        input: {
          title: 'BTG Pactual',
          text: 'Transferência Pix recebida: R$ 1.500,00 de Renato Alves',
          appPackage: 'com.btg.pactual.banking',
        },
        expectedBank: 'BTG Pactual',
        expectedAmount: 1500,
        expectedPayer: 'Renato Alves',
      },
      {
        desc: 'Banco Pan',
        input: {
          notificationText: 'Você recebeu um Pix de R$ 35,08 de Patrícia Gomes',
          appPackage: 'br.com.bancopan.app',
        },
        expectedBank: 'Banco Pan',
        expectedAmount: 35.08,
        expectedPayer: 'Patrícia Gomes',
      },
      {
        desc: 'C6 Bank',
        input: {
          title: 'Pix recebido',
          text: 'Você recebeu R$ 65,00 de Ricardo Dias',
          appPackage: 'com.c6bank.app',
        },
        expectedBank: 'C6 Bank',
        expectedAmount: 65,
        expectedPayer: 'Ricardo Dias',
      },
      {
        desc: 'Caixa — pacote com C maiúsculo br.com.gabba.Caixa',
        input: {
          title: 'CAIXA',
          text: 'Crédito Pix recebido no valor de R$ 40,05. Pagador: Roberto Lima',
          appPackage: 'br.com.gabba.Caixa',
        },
        expectedBank: 'Caixa',
        expectedAmount: 40.05,
        expectedPayer: 'Roberto Lima',
      },
      {
        desc: 'Itaú Personnalité',
        input: {
          notificationText: 'Itaú: Você recebeu um Pix de R$ 35,11 de Rafael Costa',
          appPackage: 'com.itau.personnalite',
        },
        expectedBank: 'Itaú',
        expectedAmount: 35.11,
        expectedPayer: 'Rafael Costa',
      },
      {
        desc: 'Bradesco — formato "recebida de R$ ... de <Pagador>"',
        input: {
          notificationText: 'Bradesco: Transferência Pix recebida de R$ 100,00 de Paula Mendes',
          appPackage: 'com.bradesco.prime',
        },
        expectedBank: 'Bradesco',
        expectedAmount: 100,
        expectedPayer: 'Paula Mendes',
      },
      {
        desc: 'Santander Empresas',
        input: {
          notificationText: 'Você recebeu um Pix de R$ 75,00 de Lucas Ferreira',
          appPackage: 'br.com.santander.empresas',
        },
        expectedBank: 'Santander',
        expectedAmount: 75,
        expectedPayer: 'Lucas Ferreira',
      },
      {
        desc: 'Banco do Brasil — br.com.bb.android com "Recebimento de Pix"',
        input: {
          title: 'Banco do Brasil',
          text: 'Recebimento de Pix no valor de R$ 100,01 de Juliana Costa',
          appPackage: 'br.com.bb.android',
        },
        expectedBank: 'Banco do Brasil',
        expectedAmount: 100.01,
        expectedPayer: 'Juliana Costa',
      },
      {
        desc: 'Mercado Pago',
        input: {
          notificationText: 'Você recebeu R$ 35,03 via Pix de Fernanda Costa',
          appPackage: 'com.mercadopago.wallet',
        },
        expectedBank: 'Mercado Pago',
        expectedAmount: 35.03,
        expectedPayer: 'Fernanda Costa',
      },
      {
        desc: 'PicPay',
        input: {
          notificationText: 'Você recebeu um pagamento de R$ 35,09 de Ana Paula',
          appPackage: 'com.picpay',
        },
        expectedBank: 'PicPay',
        expectedAmount: 35.09,
        expectedPayer: 'Ana Paula',
      },
      {
        desc: 'Gmail — alerta PIX por e-mail identificando banco no texto',
        input: {
          title: 'Nubank: Você recebeu um Pix',
          text: 'Você recebeu um Pix de R$ 100,07 de Camila Martins.',
          appPackage: 'com.google.android.gm',
        },
        expectedBank: 'Nubank',
        expectedAmount: 100.07,
        expectedPayer: 'Camila Martins',
      },
      {
        desc: 'Outlook — alerta PIX genérico por e-mail sem nome de banco',
        input: {
          title: 'Comprovante de Pix recebido',
          text: 'Pix recebido no valor de R$ 55,00 de Eduardo Silva',
          appPackage: 'com.microsoft.office.outlook',
        },
        expectedBank: 'Outlook (Alerta PIX)',
        expectedAmount: 55,
        expectedPayer: 'Eduardo Silva',
      },
    ];

    for (const tc of cases) {
      const parsed = parseBrazilianBankPixNotification(tc.input);
      assert.equal(
        parsed.isIncomingPix,
        true,
        `Falhou ao reconhecer PIX recebido [${tc.desc}]: ignoredReason=${parsed.ignoredReason}`,
      );
      assert.equal(parsed.bankName, tc.expectedBank, `Banco incorreto em [${tc.desc}]`);
      assert.equal(parsed.amountBrl, tc.expectedAmount, `Valor incorreto em [${tc.desc}]`);
      assert.equal(parsed.payerName, tc.expectedPayer, `Pagador incorreto em [${tc.desc}]`);
    }
  });

  it('3) Anti-falso-positivo estrito: bloqueia PIX enviado, pagamento realizado, compras, faturas, promos e e-mails sem PIX', () => {
    const blockedSamples: Array<{
      desc: string;
      input: Parameters<typeof parseBrazilianBankPixNotification>[0];
    }> = [
      {
        desc: 'Você enviou um Pix',
        input: {
          notificationText: 'Você enviou um Pix de R$ 35,01 para João Silva',
          appPackage: 'com.nu.production',
        },
      },
      {
        desc: 'Pix enviado',
        input: {
          notificationText: 'Pix enviado no valor de R$ 100,00 para Maria Souza',
          appPackage: 'br.com.intermedium',
        },
      },
      {
        desc: 'Pagamento realizado',
        input: {
          notificationText: 'Pagamento realizado com sucesso no valor de R$ 35,00',
          appPackage: 'br.com.neon',
        },
      },
      {
        desc: 'Pagamento realizado com palavra recebido no texto',
        input: {
          notificationText: 'Pagamento realizado para boleto recebido de R$ 80,00',
          appPackage: 'com.itau',
        },
      },
      {
        desc: 'Compra aprovada no cartão',
        input: {
          notificationText: 'Compra aprovada no crédito no valor de R$ 35,02 em Mercado X',
          appPackage: 'com.itau',
        },
      },
      {
        desc: 'Compra no débito',
        input: {
          notificationText: 'Compra no débito de R$ 22,50 aprovada',
          appPackage: 'com.bradesco',
        },
      },
      {
        desc: 'Fatura de cartão',
        input: {
          notificationText: 'Sua fatura de R$ 450,00 foi recebida e vence dia 10',
          appPackage: 'com.c6bank.app',
        },
      },
      {
        desc: 'Promoção / cashback',
        input: {
          notificationText: 'Promoção: você recebeu R$ 20,00 de cashback no seu cartão',
          appPackage: 'com.picpay',
        },
      },
      {
        desc: 'Pix agendado',
        input: {
          notificationText: 'Pix agendado de R$ 100,00 para amanhã',
          appPackage: 'com.santander.app',
        },
      },
      {
        desc: 'Pix cancelado',
        input: {
          notificationText: 'Transferência Pix cancelada no valor de R$ 50,00',
          appPackage: 'br.com.bb.android',
        },
      },
      {
        desc: 'Transferência realizada (saída)',
        input: {
          notificationText: 'Transferência realizada de R$ 120,00 para Carlos',
          appPackage: 'com.uol.ps.myaccount',
        },
      },
      {
        desc: 'Você fez um Pix',
        input: {
          notificationText: 'Você fez um Pix de R$ 45,00',
          appPackage: 'com.mercadopago.wallet',
        },
      },
      {
        desc: 'Gmail não-PIX (cupom / orçamento)',
        input: {
          title: 'Loja Exemplo',
          text: 'Você recebeu uma proposta no valor de R$ 150,00',
          appPackage: 'com.google.android.gm',
        },
      },
      {
        desc: 'Outlook não-PIX',
        input: {
          title: 'Novo pedido',
          text: 'Você recebeu um vale-presente de R$ 50,00',
          appPackage: 'com.microsoft.office.outlook',
        },
      },
    ];

    for (const sample of blockedSamples) {
      const parsed = parseBrazilianBankPixNotification(sample.input);
      assert.equal(
        parsed.isIncomingPix,
        false,
        `FALSO POSITIVO detectado em [${sample.desc}]! rawText=${parsed.rawText}`,
      );
      assert.ok(parsed.ignoredReason, `Esperava ignoredReason em [${sample.desc}]`);
    }
  });
});

describe('NewLauncher PIX v1.0 — Integração HTTP (Ping, Bootstrap, Download /pix & Meta)', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let masterToken: string;
  let partnerToken: string;
  let partnerSlug: string;
  let partnerTenantId: string;
  const customApkUrl = 'https://media.nossacidade.site/releases/newlauncher-pix-v1.0.1-release.apk';

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-pix-app-v1-'));
    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      pixAppApkDownloadUrl: customApkUrl,
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    // Login Master
    const mLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: {
        email: app.config.seedMasterEmail,
        password: app.config.seedMasterPassword,
        totp_code: generateTotpCode(app.config.seedMasterTotpSecret),
      },
    });
    assert.equal(mLogin.status, 200);
    masterToken = mLogin.json.data!.access_token;

    // Configura chave PIX Master real para validar retorno no bootstrap
    const mSet = await reqJson(baseUrl, 'PUT', '/api/v1/master/monetization/settings', {
      token: masterToken,
      body: {
        master_pix_key: '11988887777',
        master_pix_key_type: 'PHONE',
        master_pix_merchant_name: 'NEWLAUNCHER MASTER',
      },
    });
    assert.equal(mSet.status, 200);

    // Cria revendedor dedicado sem webhook_token pré-configurado
    const createdPartner = await reqJson<{ id: string; slug: string }>(
      baseUrl,
      'POST',
      '/api/v1/master/resellers',
      {
        token: masterToken,
        body: {
          name: 'Revenda Pix App',
          brand_name: 'PixApp TV 4K',
          slug: 'pixapp-tv',
          owner_email: 'owner@pixapptv.local',
          owner_password: 'PixApp@User2026!',
          billing_mode: 'FIXED_PLAN',
        },
      },
    );
    assert.equal(createdPartner.status, 201);
    partnerTenantId = createdPartner.json.data!.id;
    partnerSlug = createdPartner.json.data!.slug;

    const pLogin = await reqJson<{ access_token: string }>(baseUrl, 'POST', '/api/v1/auth/login', {
      body: { email: 'owner@pixapptv.local', password: 'PixApp@User2026!' },
    });
    assert.equal(pLogin.status, 200);
    partnerToken = pLogin.json.data!.access_token;
  });

  after(async () => {
    await app.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('4) GET /api/v1/pix-app/bootstrap exige auth (401) e retorna payload completo para Master e Partner', async () => {
    // Sem token -> 401
    const unauth = await reqJson(baseUrl, 'GET', '/api/v1/pix-app/bootstrap');
    assert.equal(unauth.status, 401);

    // Token inválido -> 401
    const badAuth = await reqJson(baseUrl, 'GET', '/api/v1/pix-app/bootstrap', {
      token: 'invalid.jwt.token',
    });
    assert.equal(badAuth.status, 401);

    // Master -> 200
    const masterBoot = await reqJson<{
      role: string;
      label: string;
      webhook_url: string;
      webhook_token: string;
      pix_key: string;
      banks_count: number;
    }>(baseUrl, 'GET', '/api/v1/pix-app/bootstrap', { token: masterToken });
    assert.equal(masterBoot.status, 200);
    assert.equal(masterBoot.json.success, true);
    assert.equal(masterBoot.json.data?.role, 'MASTER');
    assert.equal(masterBoot.json.data?.label, 'NEWLAUNCHER MASTER');
    assert.equal(masterBoot.json.data?.webhook_url, `${baseUrl}/api/v1/webhooks/pix-master`);
    assert.ok(masterBoot.json.data?.webhook_token.startsWith('pixmwh_'));
    assert.equal(masterBoot.json.data?.pix_key, '11988887777');
    assert.equal(masterBoot.json.data?.banks_count, SUPPORTED_PIX_BANKS_COUNT);

    // Partner -> 200 (gera e persiste webhook_token se ausente)
    const partnerBoot = await reqJson<{
      role: string;
      label: string;
      tenant_slug: string;
      webhook_url: string;
      webhook_token: string;
      pix_key: string;
      banks_count: number;
    }>(baseUrl, 'GET', '/api/v1/pix-app/bootstrap', { token: partnerToken });
    assert.equal(partnerBoot.status, 200);
    assert.equal(partnerBoot.json.success, true);
    assert.equal(partnerBoot.json.data?.role, 'PARTNER');
    assert.equal(partnerBoot.json.data?.label, 'PixApp TV 4K');
    assert.equal(partnerBoot.json.data?.tenant_slug, partnerSlug);
    assert.equal(
      partnerBoot.json.data?.webhook_url,
      `${baseUrl}/api/v1/webhooks/pix/${partnerSlug}`,
    );
    assert.ok(partnerBoot.json.data?.webhook_token.startsWith('pixwh_'));
    assert.equal(partnerBoot.json.data?.pix_key, '');
    assert.equal(partnerBoot.json.data?.banks_count, SUPPORTED_PIX_BANKS_COUNT);

    // 2ª chamada retorna exatamente o mesmo webhook_token persistido
    const partnerBoot2 = await reqJson<{ webhook_token: string }>(
      baseUrl,
      'GET',
      '/api/v1/pix-app/bootstrap',
      { token: partnerToken },
    );
    assert.equal(partnerBoot2.status, 200);
    assert.equal(partnerBoot2.json.data?.webhook_token, partnerBoot.json.data?.webhook_token);
  });

  it('5) Webhooks Master e Partner respondem { ping: true } com pong: true sem criar registros e rejeitam token inválido (401)', async () => {
    const masterBoot = await reqJson<{ webhook_token: string }>(
      baseUrl,
      'GET',
      '/api/v1/pix-app/bootstrap',
      { token: masterToken },
    );
    const masterWebhookToken = masterBoot.json.data!.webhook_token;

    const partnerBoot = await reqJson<{ webhook_token: string }>(
      baseUrl,
      'GET',
      '/api/v1/pix-app/bootstrap',
      { token: partnerToken },
    );
    const partnerWebhookToken = partnerBoot.json.data!.webhook_token;

    // Master ping sem token -> 401
    const masterNoTok = await reqJson(baseUrl, 'POST', '/api/v1/webhooks/pix-master', {
      body: { ping: true },
    });
    assert.equal(masterNoTok.status, 401);

    // Master ping com token inválido -> 401
    const masterBadTok = await reqJson(baseUrl, 'POST', '/api/v1/webhooks/pix-master', {
      headers: { 'X-Pix-Webhook-Token': 'token-invalido-master' },
      body: { ping: true },
    });
    assert.equal(masterBadTok.status, 401);

    // Contagem de pedidos antes do ping Master
    const ordersBefore = await app.db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM reseller_upgrade_orders',
    );

    // Master ping com token válido -> 200 pong: true
    const masterPing = await reqJson<{
      webhook_accepted: boolean;
      pong: boolean;
      scope: string;
      label: string;
      server_time: string;
      banks_count: number;
    }>(baseUrl, 'POST', '/api/v1/webhooks/pix-master', {
      headers: { 'X-Pix-Webhook-Token': masterWebhookToken },
      body: { ping: true },
    });
    assert.equal(masterPing.status, 200);
    assert.equal(masterPing.json.data?.webhook_accepted, true);
    assert.equal(masterPing.json.data?.pong, true);
    assert.equal(masterPing.json.data?.scope, 'MASTER');
    assert.equal(masterPing.json.data?.label, 'NEWLAUNCHER MASTER');
    assert.ok(Date.parse(masterPing.json.data?.server_time ?? '') > 0);
    assert.equal(masterPing.json.data?.banks_count, SUPPORTED_PIX_BANKS_COUNT);

    const ordersAfter = await app.db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM reseller_upgrade_orders',
    );
    assert.equal(ordersAfter?.cnt, ordersBefore?.cnt, 'Ping Master nunca deve tocar em pedidos');

    // Partner ping sem token -> 401
    const partnerNoTok = await reqJson(baseUrl, 'POST', `/api/v1/webhooks/pix/${partnerSlug}`, {
      body: { ping: true },
    });
    assert.equal(partnerNoTok.status, 401);

    // Partner ping com token inválido -> 401
    const partnerBadTok = await reqJson(baseUrl, 'POST', `/api/v1/webhooks/pix/${partnerSlug}`, {
      headers: { 'X-Pix-Webhook-Token': 'token-invalido-partner' },
      body: { ping: true },
    });
    assert.equal(partnerBadTok.status, 401);

    // Contagem de pagamentos antes do ping Partner
    const paysBefore = await app.db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM pix_payments WHERE tenant_id = ?',
      [partnerTenantId],
    );

    // Partner ping com token válido -> 200 pong: true
    const partnerPing = await reqJson<{
      webhook_accepted: boolean;
      pong: boolean;
      scope: string;
      label: string;
      tenant_slug: string;
      server_time: string;
      banks_count: number;
    }>(baseUrl, 'POST', `/api/v1/webhooks/pix/${partnerSlug}`, {
      headers: { 'X-Pix-Webhook-Token': partnerWebhookToken },
      body: { ping: true },
    });
    assert.equal(partnerPing.status, 200);
    assert.equal(partnerPing.json.data?.webhook_accepted, true);
    assert.equal(partnerPing.json.data?.pong, true);
    assert.equal(partnerPing.json.data?.scope, 'PARTNER');
    assert.equal(partnerPing.json.data?.label, 'Revenda Pix App');
    assert.equal(partnerPing.json.data?.tenant_slug, partnerSlug);
    assert.ok(Date.parse(partnerPing.json.data?.server_time ?? '') > 0);
    assert.equal(partnerPing.json.data?.banks_count, SUPPORTED_PIX_BANKS_COUNT);

    const paysAfter = await app.db.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM pix_payments WHERE tenant_id = ?',
      [partnerTenantId],
    );
    assert.equal(
      paysAfter?.cnt,
      paysBefore?.cnt,
      'Ping Partner nunca deve inserir registros em pix_payments',
    );
  });

  it('6) GET/HEAD /pix, GET/HEAD /api/v1/public/pix-app/download (302), GET /api/v1/public/pix-app/meta e slug "pix" reservado', async () => {
    for (const method of ['GET', 'HEAD'] as const) {
      for (const pathUrl of ['/pix', '/api/v1/public/pix-app/download']) {
        const res = await fetch(`${baseUrl}${pathUrl}`, {
          method,
          redirect: 'manual',
        });
        assert.equal(res.status, 302, `${method} ${pathUrl} deve retornar 302`);
        assert.equal(res.headers.get('location'), customApkUrl);
        assert.equal(res.headers.get('cache-control'), 'no-store');
      }
    }

    const metaRes = await reqJson<{
      app_name: string;
      version: string;
      package_name: string;
      download_url: string;
      short_url: string;
      banks_count: number;
      featured_banks: string[];
    }>(baseUrl, 'GET', '/api/v1/public/pix-app/meta');
    assert.equal(metaRes.status, 200);
    assert.equal(metaRes.json.data?.app_name, 'NewLauncher PIX');
    assert.equal(metaRes.json.data?.version, '1.0.1');
    assert.equal(metaRes.json.data?.package_name, 'com.newlauncher.pix');
    assert.equal(metaRes.json.data?.download_url, customApkUrl);
    assert.equal(metaRes.json.data?.short_url, `${baseUrl}/pix`);
    assert.equal(metaRes.json.data?.banks_count, SUPPORTED_PIX_BANKS_COUNT);
    assert.ok(Array.isArray(metaRes.json.data?.featured_banks));
    assert.ok(metaRes.json.data!.featured_banks.includes('Nubank'));
    assert.ok(metaRes.json.data!.featured_banks.includes('Banco Inter'));
    assert.ok(metaRes.json.data!.featured_banks.includes('Neon'));
    assert.ok(metaRes.json.data!.featured_banks.includes('PagBank / PagSeguro'));

    // Slug 'pix' bloqueado na verificação pública e na edição do revendedor
    const slugAvail = await reqJson<{ available: boolean; reason: string }>(
      baseUrl,
      'GET',
      '/api/v1/public/slug-availability/pix',
    );
    assert.equal(slugAvail.status, 200);
    assert.equal(slugAvail.json.data?.available, false);
    assert.equal(slugAvail.json.data?.reason, 'RESERVED_SLUG');

    const slugPatch = await reqJson(baseUrl, 'PATCH', '/api/v1/partner/slug', {
      token: partnerToken,
      body: { slug: 'pix' },
    });
    assert.equal(slugPatch.status, 400);
  });

  it('7) Regressão PG16 FORCE RLS: /vpn/session/start sem VPS saudável retorna 422 + alerta INFRA_VPN_CAPACITY sob super_admin e /enrollment/tokens verifica colisão global sob super_admin', async () => {
    // 1. Cria cliente + app TV elegível para VPN
    const custRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: partnerToken,
      body: { name: 'Cliente RLS Capacity Teste' },
    });
    assert.equal(custRes.status, 201, custRes.rawText);
    const customerId = custRes.json.data!.id;

    const appRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/applications', {
      token: partnerToken,
      body: {
        name: 'TV App RLS Teste',
        package_name: 'com.pixapptv.rlsplayer',
        category: 'COMMERCIAL_TV',
        default_vpn_eligible: true,
      },
    });
    assert.equal(appRes.status, 201, appRes.rawText);
    const tvAppId = appRes.json.data!.id;

    // 2. Valida que reciclagem e verificação anti-colisão global em POST /api/v1/enrollment/tokens
    //    rodam sob RLS super_admin (PG16 FORCE RLS!)
    const origQueryOne = app.db.queryOne.bind(app.db);
    const origExecute = app.db.execute.bind(app.db);
    let sawGlobalTokenRecycleSuperAdmin = false;
    let sawGlobalTokenCollisionSuperAdmin = false;
    let sawGlobalCustomerCollisionSuperAdmin = false;
    let sawGlobalCapacityAlertSuperAdmin = false;

    app.db.queryOne = (async <T = Record<string, unknown>>(
      sql: string,
      params?: Parameters<typeof origQueryOne>[1],
    ): Promise<T | null> => {
      const rlsCtx = getCurrentRlsContext();
      if (sql.includes('FROM enrollment_tokens WHERE short_code_hash = ?')) {
        if (rlsCtx?.role !== 'super_admin') {
          throw new Error('PG16_FORCE_RLS_VIOLATION: enrollment_tokens collision check without super_admin');
        }
        sawGlobalTokenCollisionSuperAdmin = true;
      }
      if (sql.includes('FROM customers WHERE quick_install_code = ?')) {
        if (rlsCtx?.role !== 'super_admin') {
          throw new Error('PG16_FORCE_RLS_VIOLATION: customers quick_install_code collision check without super_admin');
        }
        sawGlobalCustomerCollisionSuperAdmin = true;
      }
      if (sql.includes('FROM alerts') && sql.includes('tenant_id IS NULL')) {
        if (rlsCtx?.role !== 'super_admin') {
          throw new Error('PG16_FORCE_RLS_42501: alerts tenant_id IS NULL query without super_admin');
        }
      }
      return origQueryOne<T>(sql, params);
    }) as typeof app.db.queryOne;

    app.db.execute = async (
      sql: string,
      params?: Parameters<typeof origExecute>[1],
    ) => {
      const rlsCtx = getCurrentRlsContext();
      if (sql.includes('UPDATE enrollment_tokens') && sql.includes('SET short_code_hash = NULL')) {
        if (rlsCtx?.role !== 'super_admin') {
          throw new Error('PG16_FORCE_RLS_VIOLATION: enrollment_tokens recycle without super_admin');
        }
        sawGlobalTokenRecycleSuperAdmin = true;
      }
      if (sql.includes('INSERT INTO alerts') && Array.isArray(params) && params[1] === null) {
        if (rlsCtx?.role !== 'super_admin') {
          throw new Error('PG16_FORCE_RLS_42501: INSERT INTO alerts (tenant_id=NULL) blocked by FORCE RLS');
        }
        sawGlobalCapacityAlertSuperAdmin = true;
      }
      return origExecute(sql, params);
    };

    try {
      const tokRes = await reqJson<{ enrollment_token: string }>(
        baseUrl,
        'POST',
        '/api/v1/enrollment/tokens',
        {
          token: partnerToken,
          body: {
            customer_id: customerId,
            tv_app_id: tvAppId,
            plan_type: 'MONTHLY',
          },
        },
      );
      assert.equal(tokRes.status, 201, tokRes.rawText);
      assert.equal(
        sawGlobalTokenRecycleSuperAdmin,
        true,
        'Reciclagem de short_code_hash deve rodar sob RLS super_admin',
      );
      assert.equal(
        sawGlobalTokenCollisionSuperAdmin,
        true,
        'Checagem anti-colisão em enrollment_tokens deve rodar sob RLS super_admin',
      );
      assert.equal(
        sawGlobalCustomerCollisionSuperAdmin,
        true,
        'Checagem anti-colisão em customers.quick_install_code deve rodar sob RLS super_admin',
      );

      const enrRes = await reqJson<{ device_id: string; device_token: string; vpn_policy: unknown }>(
        baseUrl,
        'POST',
        '/api/v1/device/enroll',
        {
          body: {
            enrollment_token: tokRes.json.data!.enrollment_token,
            device_public_key: 'ed25519_rls_capacity_test_000001',
            wg_public_key: 'wg_rls_capacity_test_000000000000001=',
          },
        },
      );
      assert.equal(enrRes.status, 201, enrRes.rawText);
      assert.ok(enrRes.json.data!.vpn_policy, 'Dispositivo deve receber vpn_policy assinada');

      // 3. Marca todas as VPS como OFFLINE e tenta iniciar sessão VPN -> deve retornar 422 (nunca 500!)
      await origExecute(`UPDATE vpn_servers SET health_status = 'OFFLINE'`);

      const startRes = await reqJson(baseUrl, 'POST', '/api/v1/device/vpn/session/start', {
        token: enrRes.json.data!.device_token,
        body: { package_name: 'com.pixapptv.rlsplayer', trigger_reason: 'ROUTE_FAILURE_SUSPECTED' },
      });
      assert.equal(
        startRes.status,
        422,
        `Esperado 422 NO_HEALTHY_VPN_SERVER (nunca 500), obtido ${startRes.status}: ${startRes.rawText}`,
      );
      assert.equal(startRes.json.error?.code, 'NO_HEALTHY_VPN_SERVER');
      assert.equal(
        sawGlobalCapacityAlertSuperAdmin,
        true,
        'Alerta global INFRA_VPN_CAPACITY (tenant_id=NULL) deve ser gravado sob RLS super_admin',
      );

      const alertRow = await origQueryOne<{
        tenant_id: string | null;
        device_id: string | null;
        severity: string;
        category: string;
        fingerprint: string;
      }>(
        `SELECT tenant_id, device_id, severity, category, fingerprint
         FROM alerts
         WHERE category = 'INFRA_VPN_CAPACITY' AND fingerprint = 'no_eligible_vpn_servers'
         ORDER BY last_seen_at DESC LIMIT 1`,
      );
      assert.ok(alertRow, 'Alerta INFRA_VPN_CAPACITY deve ter sido persistido em alerts');
      assert.equal(alertRow.tenant_id, null);
      assert.equal(alertRow.device_id, enrRes.json.data!.device_id);
      assert.equal(alertRow.severity, 'CRITICAL');
    } finally {
      app.db.queryOne = origQueryOne;
      app.db.execute = origExecute;
      await origExecute(`UPDATE vpn_servers SET health_status = 'HEALTHY'`);
    }
  });

  it('8) Audit log persiste notes em mark-paid, notes/reason em confirm/cancel upgrade order e effectiveTrialMaxClients no autocadastro', async () => {
    // 8a) mark-paid com campo `notes`
    const custRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: partnerToken,
      body: { name: 'Cliente Audit Notes PIX', monthly_price_brl: 40 },
    });
    assert.equal(custRes.status, 201, custRes.rawText);
    const customerId = custRes.json.data!.id;

    const markPaidRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/partner/customers/${customerId}/mark-paid`,
      {
        token: partnerToken,
        body: {
          amount_brl: 40,
          payer_name: 'Cliente Audit Notes PIX',
          notes: 'Comprovante PIX conferido no WhatsApp',
        },
      },
    );
    assert.equal(markPaidRes.status, 200, markPaidRes.rawText);

    const markPaidAudit = await app.db.queryOne<{ justification: string | null; action: string }>(
      `SELECT action, justification
       FROM audit_logs
       WHERE action = 'PARTNER_MARK_CUSTOMER_PAID' AND entity_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [customerId],
    );
    assert.ok(markPaidAudit, 'Audit log PARTNER_MARK_CUSTOMER_PAID deve ser gravado');
    assert.equal(markPaidAudit.justification, 'Comprovante PIX conferido no WhatsApp');

    // 8b) confirm upgrade order com `notes` e cancel upgrade order com `reason`
    const ord1Res = await reqJson<{ order: { id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/partner/upgrade-orders',
      {
        token: partnerToken,
        body: { item_code: 'CHANGE_CREDITS_1' },
      },
    );
    assert.equal(ord1Res.status, 201, ord1Res.rawText);
    const order1Id = ord1Res.json.data!.order.id;

    const confirmRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/master/upgrade-orders/${order1Id}/confirm`,
      {
        token: masterToken,
        body: {
          payer_name: 'Revenda Pix App',
          notes: 'PIX conferido no extrato Master',
        },
      },
    );
    assert.equal(confirmRes.status, 200, confirmRes.rawText);

    const confirmAudit = await app.db.queryOne<{ justification: string | null }>(
      `SELECT justification
       FROM audit_logs
       WHERE action = 'MASTER_CONFIRM_UPGRADE_ORDER' AND entity_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [order1Id],
    );
    assert.ok(confirmAudit, 'Audit log MASTER_CONFIRM_UPGRADE_ORDER deve ser gravado');
    assert.equal(confirmAudit.justification, 'PIX conferido no extrato Master');

    const ord2Res = await reqJson<{ order: { id: string } }>(
      baseUrl,
      'POST',
      '/api/v1/partner/upgrade-orders',
      {
        token: partnerToken,
        body: { item_code: 'CHANGE_CREDITS_3' },
      },
    );
    assert.equal(ord2Res.status, 201, ord2Res.rawText);
    const order2Id = ord2Res.json.data!.order.id;

    const cancelRes = await reqJson(
      baseUrl,
      'POST',
      `/api/v1/master/upgrade-orders/${order2Id}/cancel`,
      {
        token: masterToken,
        body: {
          reason: 'Revendedor optou por outro pacote',
        },
      },
    );
    assert.equal(cancelRes.status, 200, cancelRes.rawText);

    const cancelAudit = await app.db.queryOne<{ justification: string | null }>(
      `SELECT justification
       FROM audit_logs
       WHERE action = 'MASTER_CANCEL_UPGRADE_ORDER' AND entity_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      [order2Id],
    );
    assert.ok(cancelAudit, 'Audit log MASTER_CANCEL_UPGRADE_ORDER deve ser gravado');
    assert.equal(cancelAudit.justification, 'Revendedor optou por outro pacote');

    // 8c) Autocadastro registra effectiveTrialMaxClients dinâmico no audit_logs
    const setTrialRes = await reqJson(baseUrl, 'PUT', '/api/v1/master/monetization/settings', {
      token: masterToken,
      body: { trial_max_clients: 8 },
    });
    assert.equal(setTrialRes.status, 200, setTrialRes.rawText);
    try {
      const regRes = await reqJson<{ tenant: { id: string; max_clients: number } }>(
        baseUrl,
        'POST',
        '/api/v1/auth/register',
        {
          body: {
            name: 'Revenda Trial Dinamica',
            brand_name: 'Trial Dinamica TV',
            email: 'trial-dinamica@pixapptv.local',
            password: 'Trial@Password2026!',
          },
        },
      );
      assert.equal(regRes.status, 201, regRes.rawText);
      assert.equal(regRes.json.data!.tenant.max_clients, 8);

      const regAudit = await app.db.queryOne<{ after_json: string | null }>(
        `SELECT after_json
         FROM audit_logs
         WHERE action = 'SELF_REGISTER_TRIAL_PARTNER' AND entity_id = ?
         ORDER BY created_at DESC LIMIT 1`,
        [regRes.json.data!.tenant.id],
      );
      assert.ok(regAudit?.after_json, 'Audit log SELF_REGISTER_TRIAL_PARTNER deve existir');
      const afterObj = JSON.parse(regAudit.after_json) as { max_clients: number };
      assert.equal(afterObj.max_clients, 8);
    } finally {
      await reqJson(baseUrl, 'PUT', '/api/v1/master/monetization/settings', {
        token: masterToken,
        body: { trial_max_clients: 5 },
      });
    }
  });
});
