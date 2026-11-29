import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createNewLauncherApp, type NewLauncherAppInstance } from '../src/app.js';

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
  } = {},
): Promise<{ status: number; json: ApiEnvelope<T> }> {
  const headers: Record<string, string> = {};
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
  const json = (await resp.json()) as ApiEnvelope<T>;
  return { status: resp.status, json };
}

describe('Abertura Direta na TV v4.3.0 — auto_open_tv_on_start e auto_open_tv_delay_sec', () => {
  let app: NewLauncherAppInstance;
  let baseUrl: string;
  let tempDir: string;
  let betaToken: string;
  let deviceToken: string;
  let activeProfileId: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-auto-open-v43-'));
    app = await createNewLauncherApp({
      databaseUrl: 'sqlite::memory:',
      storageDir: path.join(tempDir, 'storage'),
      publicApiBaseUrl: 'http://127.0.0.1:0',
      seedEnabled: true,
      seedDemoResellers: true,
    });
    const started = await app.listen(0, '127.0.0.1');
    baseUrl = started.baseUrl;

    const betaLogin = await reqJson<{ access_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/auth/login',
      {
        body: { email: 'dono@betastream.local', password: 'Beta@User2026!' },
      },
    );
    assert.equal(betaLogin.status, 200);
    betaToken = betaLogin.json.data!.access_token;

    // Provisiona um aparelho para validar GET /api/v1/device/config
    const custRes = await reqJson<{ id: string }>(baseUrl, 'POST', '/api/v1/partner/customers', {
      token: betaToken,
      body: { name: 'Cliente Abertura Direta', phone: '+5511977770000' },
    });
    assert.equal(custRes.status, 201);

    const tokenRes = await reqJson<{ enrollment_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/enrollment/tokens',
      {
        token: betaToken,
        body: {
          customer_id: custRes.json.data!.id,
          plan_type: 'MONTHLY',
        },
      },
    );
    assert.equal(tokenRes.status, 201);

    const enrollRes = await reqJson<{ device_token: string }>(
      baseUrl,
      'POST',
      '/api/v1/device/enroll',
      {
        body: {
          enrollment_token: tokenRes.json.data!.enrollment_token,
          device_public_key: 'ed25519_auto_open_v43_pub_key_123456',
          wg_public_key: 'wg_auto_open_v43_pub_key_123456',
          hardware: { manufacturer: 'Rockchip', model: 'MXQ Pro 4K', android_version: '11', api_level: 30 },
        },
      },
    );
    assert.equal(enrollRes.status, 201);
    deviceToken = enrollRes.json.data!.device_token;
  });

  after(async () => {
    if (app) await app.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1) Devolve defaults seguros (true e 3) para perfis antigos em /partner/profiles, /partner/white-label e /device/config', async () => {
    const profilesRes = await reqJson<
      Array<{
        id: string;
        auto_open_tv_on_start: boolean;
        auto_open_tv_delay_sec: number;
        theme: Record<string, unknown>;
        layout: Record<string, unknown>;
      }>
    >(baseUrl, 'GET', '/api/v1/partner/profiles', { token: betaToken });
    assert.equal(profilesRes.status, 200);
    const active = profilesRes.json.data![0]!;
    activeProfileId = active.id;

    assert.equal(active.auto_open_tv_on_start, true);
    assert.equal(active.auto_open_tv_delay_sec, 3);
    assert.equal(active.theme.auto_open_tv_on_start, true);
    assert.equal(active.theme.auto_open_tv_delay_sec, 3);
    assert.equal(active.layout.auto_open_tv_on_start, true);
    assert.equal(active.layout.auto_open_tv_delay_sec, 3);

    const wlRes = await reqJson<{
      auto_open_tv_on_start: boolean;
      auto_open_tv_delay_sec: number;
      theme: Record<string, unknown>;
      layout: Record<string, unknown>;
    }>(baseUrl, 'GET', '/api/v1/partner/white-label', { token: betaToken });
    assert.equal(wlRes.status, 200);
    assert.equal(wlRes.json.data?.auto_open_tv_on_start, true);
    assert.equal(wlRes.json.data?.auto_open_tv_delay_sec, 3);

    const devCfgRes = await reqJson<{
      launcher_profile: {
        auto_open_tv_on_start: boolean;
        auto_open_tv_delay_sec: number;
        theme: Record<string, unknown>;
        layout: Record<string, unknown>;
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: deviceToken });
    assert.equal(devCfgRes.status, 200);
    assert.equal(devCfgRes.json.data?.launcher_profile.auto_open_tv_on_start, true);
    assert.equal(devCfgRes.json.data?.launcher_profile.auto_open_tv_delay_sec, 3);
    assert.equal(devCfgRes.json.data?.launcher_profile.theme.auto_open_tv_on_start, true);
    assert.equal(devCfgRes.json.data?.launcher_profile.theme.auto_open_tv_delay_sec, 3);
    assert.equal(devCfgRes.json.data?.launcher_profile.layout.auto_open_tv_on_start, true);
    assert.equal(devCfgRes.json.data?.launcher_profile.layout.auto_open_tv_delay_sec, 3);
  });

  it('2) Persiste auto_open_tv_on_start e auto_open_tv_delay_sec (com clamp 0..10) sem consumir cotas e reflete em /device/config', async () => {
    // Atualiza via PATCH /api/v1/partner/profiles/:id com delay fora do limite (99 -> clamp 10) e flag false
    const patchRes = await reqJson<{
      id: string;
      auto_open_tv_on_start: boolean;
      auto_open_tv_delay_sec: number;
      theme: Record<string, unknown>;
      layout: Record<string, unknown>;
      quota_consumption: {
        free_image_consumed: number;
        free_app_consumed: number;
        credits_consumed: number;
      };
    }>(baseUrl, 'PATCH', `/api/v1/partner/profiles/${activeProfileId}`, {
      token: betaToken,
      body: {
        theme: { auto_open_tv_on_start: false, auto_open_tv_delay_sec: 99 },
        layout: { auto_open_tv_on_start: false, auto_open_tv_delay_sec: 99 },
      },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.data?.auto_open_tv_on_start, false);
    assert.equal(patchRes.json.data?.auto_open_tv_delay_sec, 10);
    assert.equal(patchRes.json.data?.theme.auto_open_tv_on_start, false);
    assert.equal(patchRes.json.data?.theme.auto_open_tv_delay_sec, 10);
    assert.equal(patchRes.json.data?.layout.auto_open_tv_on_start, false);
    assert.equal(patchRes.json.data?.layout.auto_open_tv_delay_sec, 10);
    assert.equal(patchRes.json.data?.quota_consumption.free_image_consumed, 0);
    assert.equal(patchRes.json.data?.quota_consumption.free_app_consumed, 0);
    assert.equal(patchRes.json.data?.quota_consumption.credits_consumed, 0);

    const cfgAfterPatch = await reqJson<{
      launcher_profile: {
        auto_open_tv_on_start: boolean;
        auto_open_tv_delay_sec: number;
        theme: Record<string, unknown>;
        layout: Record<string, unknown>;
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: deviceToken });
    assert.equal(cfgAfterPatch.status, 200);
    assert.equal(cfgAfterPatch.json.data?.launcher_profile.auto_open_tv_on_start, false);
    assert.equal(cfgAfterPatch.json.data?.launcher_profile.auto_open_tv_delay_sec, 10);
    assert.equal(cfgAfterPatch.json.data?.launcher_profile.theme.auto_open_tv_on_start, false);
    assert.equal(cfgAfterPatch.json.data?.launcher_profile.layout.auto_open_tv_delay_sec, 10);

    // Atualiza apenas via layout em PUT /api/v1/partner/white-label (delay -4 -> clamp 0, on_start true)
    const putRes = await reqJson<{
      auto_open_tv_on_start: boolean;
      auto_open_tv_delay_sec: number;
      theme: Record<string, unknown>;
      layout: Record<string, unknown>;
    }>(baseUrl, 'PUT', '/api/v1/partner/white-label', {
      token: betaToken,
      body: {
        layout: { auto_open_tv_on_start: true, auto_open_tv_delay_sec: -4 },
      },
    });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.json.data?.auto_open_tv_on_start, true);
    assert.equal(putRes.json.data?.auto_open_tv_delay_sec, 0);
    assert.equal(putRes.json.data?.theme.auto_open_tv_on_start, true);
    assert.equal(putRes.json.data?.theme.auto_open_tv_delay_sec, 0);

    const cfgAfterPut = await reqJson<{
      launcher_profile: {
        auto_open_tv_on_start: boolean;
        auto_open_tv_delay_sec: number;
        theme: Record<string, unknown>;
        layout: Record<string, unknown>;
      };
    }>(baseUrl, 'GET', '/api/v1/device/config', { token: deviceToken });
    assert.equal(cfgAfterPut.status, 200);
    assert.equal(cfgAfterPut.json.data?.launcher_profile.auto_open_tv_on_start, true);
    assert.equal(cfgAfterPut.json.data?.launcher_profile.auto_open_tv_delay_sec, 0);
    assert.equal(cfgAfterPut.json.data?.launcher_profile.theme.auto_open_tv_delay_sec, 0);
    assert.equal(cfgAfterPut.json.data?.launcher_profile.layout.auto_open_tv_on_start, true);
  });
});
