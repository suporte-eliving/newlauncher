import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createNewLauncherApp } from '../src/app.js';

test('Portal Público nossacidade.site/:slug — vitrine White-Label, slug reservado bloqueado, edição de slug e zero vazamento', async () => {
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-slug-test-'));
  const app = await createNewLauncherApp({
    port: 0,
    publicApiBaseUrl: 'http://127.0.0.1:0',
    databaseUrl: 'sqlite::memory:',
    storageDir: tmpStorage,
  });

  const { baseUrl } = await app.listen(0);
  try {
    // 1. Login como revendedor seed Alpha TV (slug inicial: alpha-tv)
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'dono@alphatv.local',
        password: 'Alpha@User2026!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { data: { access_token: string } };
    const partnerToken = loginJson.data.access_token;

    // 2. /auth/me e /partner/overview expõem tenant_slug e public_page_url
    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${partnerToken}` },
    });
    const meJson = (await meRes.json()) as {
      data: { tenant_slug: string; public_page_url: string };
    };
    assert.equal(meJson.data.tenant_slug, 'alpha-tv');
    assert.equal(meJson.data.public_page_url, `${baseUrl}/alpha-tv`);

    const ovRes = await fetch(`${baseUrl}/api/v1/partner/overview`, {
      headers: { Authorization: `Bearer ${partnerToken}` },
    });
    const ovJson = (await ovRes.json()) as {
      data: { tenant_slug: string; public_page_url: string };
    };
    assert.equal(ovJson.data.tenant_slug, 'alpha-tv');
    assert.equal(ovJson.data.public_page_url, `${baseUrl}/alpha-tv`);

    // 3. Configura PIX do revendedor (gera webhook_token secreto internamente)
    const pixRes = await fetch(`${baseUrl}/api/v1/partner/pix-config`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${partnerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        enabled: true,
        pix_key: '11999990001',
        pix_key_type: 'PHONE',
        merchant_name: 'ALPHA TV SMART',
        merchant_city: 'SAO PAULO',
        default_amount_brl: 39.9,
      }),
    });
    assert.equal(pixRes.status, 200);

    // 4. Endpoint público /api/v1/public/resellers/alpha-tv retorna vitrine completa SEM expor webhook_token/senhas
    const portalRes = await fetch(`${baseUrl}/api/v1/public/resellers/alpha-tv`);
    assert.equal(portalRes.status, 200);
    const portalText = await portalRes.text();
    assert.equal(portalText.includes('pixwh_'), false, 'Nunca pode expor webhook_token na rota pública');
    assert.equal(portalText.includes('dono@alphatv.local'), false, 'Nunca pode expor e-mail interno');
    const portalJson = JSON.parse(portalText) as {
      data: {
        slug: string;
        display_brand: string;
        whatsapp_url: string | null;
        download_apk_url: string;
        pix: { enabled: boolean; default_amount_brl: number; brcode_payload: string | null };
      };
    };
    assert.equal(portalJson.data.slug, 'alpha-tv');
    assert.equal(portalJson.data.display_brand, 'Alpha TV Smart');
    assert.match(portalJson.data.whatsapp_url ?? '', /^https:\/\/wa\.me\/5511999990001$/);
    assert.equal(portalJson.data.pix.enabled, true);
    assert.equal(portalJson.data.pix.default_amount_brl, 39.9);
    assert.ok(portalJson.data.pix.brcode_payload?.startsWith('000201'));

    // 5. Slug reservado ou inexistente -> 404 na vitrine pública
    const notFoundRes = await fetch(`${baseUrl}/api/v1/public/resellers/pagina-inexistente`);
    assert.equal(notFoundRes.status, 404);
    const reservedPublicRes = await fetch(`${baseUrl}/api/v1/public/resellers/master`);
    assert.equal(reservedPublicRes.status, 404);

    // 6. Bloqueia edição para slug reservado ('login', 'master', 'partner') e para slug já usado ('beta-stream')
    const badReserved = await fetch(`${baseUrl}/api/v1/partner/slug`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${partnerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ slug: 'master' }),
    });
    assert.equal(badReserved.status, 400);

    const dupSlug = await fetch(`${baseUrl}/api/v1/partner/slug`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${partnerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ slug: 'beta-stream' }),
    });
    assert.equal(dupSlug.status, 409);

    // 7. Verifica disponibilidade e altera slug próprio para 'alpha-cinema'
    const availRes = await fetch(`${baseUrl}/api/v1/public/slug-availability/alpha-cinema`);
    const availJson = (await availRes.json()) as { data: { available: boolean; normalized: string } };
    assert.equal(availJson.data.available, true);
    assert.equal(availJson.data.normalized, 'alpha-cinema');

    const patchRes = await fetch(`${baseUrl}/api/v1/partner/slug`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${partnerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ slug: 'Alpha Cinema!' }),
    });
    assert.equal(patchRes.status, 200);
    const patchJson = (await patchRes.json()) as {
      data: { slug: string; previous_slug: string; changed: boolean; public_url: string };
    };
    assert.equal(patchJson.data.slug, 'alpha-cinema');
    assert.equal(patchJson.data.previous_slug, 'alpha-tv');
    assert.equal(patchJson.data.changed, true);

    // 8. Novo slug responde 200 e antigo retorna 404
    const newPortalRes = await fetch(`${baseUrl}/api/v1/public/resellers/alpha-cinema`);
    assert.equal(newPortalRes.status, 200);
    const oldPortalRes = await fetch(`${baseUrl}/api/v1/public/resellers/alpha-tv`);
    assert.equal(oldPortalRes.status, 404);

    // 9. Autocadastro com nome reservado ('Master') gera slug seguro ('master-tv') sem conflitar com /master
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Master',
        email: 'novo-slug@revenda.local',
        password: 'SenhaSegura@2026',
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as { data: { tenant: { slug: string } } };
    assert.notEqual(regJson.data.tenant.slug, 'master');
    assert.equal(regJson.data.tenant.slug, 'master-tv');
  } finally {
    await app.close();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});
