import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DeviceDiagnosticsModal } from '../components/DeviceDiagnosticsModal';
import { QrProvisioningModal } from '../components/QrProvisioningModal';
import { RemoteAssistModal } from '../components/RemoteAssistModal';
import { isProtectedFromQuarantine } from '../security/protectedApps';
import {
  REMOTE_COMMANDS_16,
  REMOTE_COMMANDS_19,
  REMOTE_COMMANDS_20,
  REMOTE_COMMANDS_21,
  REMOTE_COMMANDS_27,
  type CustomerItem,
  type DeviceItem,
} from '../types/api';

const EMOJI_REGEX =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;

function okJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_DEVICE: DeviceItem = {
  id: 'dev-v5-sala',
  tenant_id: 'tenant-topflix',
  customer_id: 'cust-ana',
  customer_name: 'Ana Paula',
  customer_tv_username: 'ana.tv',
  alias: 'TV Box Sala Ana',
  model: 'MXQ Pro 4K',
  android_version: '11',
  api_level: 30,
  launcher_version: '5.0.0',
  tv_app_package: 'com.global.unitviptv',
  tv_app_version: '4.25.0',
  online_status: 'ONLINE',
  vpn_status: 'OFF',
  direct_ok: true,
  device_owner_active: false,
  accessibility_enabled: true,
  usage_stats_enabled: true,
  quarantine_enabled: true,
  quarantined_packages: ['com.badbox.proxy'],
  quarantine_blocks_count: 7,
  dns_shield_enabled: false,
  tv_app_self_heal_events: 3,
};

const SAMPLE_CUSTOMER: CustomerItem = {
  id: 'cust-ana',
  tenant_id: 'tenant-topflix',
  name: 'Ana Paula',
  phone: '11999990000',
  status: 'ACTIVE',
  quick_install_code: '482915',
  tv_username: 'ana.tv',
  tv_password: 'SenhaSuperSecreta99',
};

describe('NewLauncher v5.0.0 — Acesso Remoto Visual, QR Bancada & Raio-X Blindado', () => {
  it('exporta REMOTE_COMMANDS_27 mantendo 21/20/19/16 retrocompatíveis e protege apps anti-brick na quarentena', () => {
    expect(REMOTE_COMMANDS_16).toHaveLength(16);
    expect(REMOTE_COMMANDS_19).toHaveLength(19);
    expect(REMOTE_COMMANDS_20).toHaveLength(20);
    expect(REMOTE_COMMANDS_21).toHaveLength(21);
    expect(REMOTE_COMMANDS_27).toHaveLength(27);

    expect(REMOTE_COMMANDS_27.slice(0, 21).map((c) => c.type)).toEqual(
      REMOTE_COMMANDS_21.map((c) => c.type),
    );
    expect(REMOTE_COMMANDS_27.slice(21).map((c) => c.type)).toEqual([
      'START_REMOTE_ASSIST',
      'STOP_REMOTE_ASSIST',
      'CLEAR_TV_APP_CACHE',
      'QUARANTINE_APPS',
      'SET_DNS_SHIELD',
      'OPEN_ACCESSIBILITY_GUIDE',
    ]);

    expect(isProtectedFromQuarantine('com.newlauncher.tv', 'com.global.unitviptv')).toBe(true);
    expect(isProtectedFromQuarantine('com.android.settings', 'com.global.unitviptv')).toBe(true);
    expect(isProtectedFromQuarantine('com.global.unitviptv', 'com.global.unitviptv')).toBe(true);
    expect(isProtectedFromQuarantine('com.badbox.proxy', 'com.global.unitviptv')).toBe(false);
  });

  it('RemoteAssistModal: exibe consentimento 90s, recebe frames com If-None-Match e revoga ObjectURL, envia TAP normalizado 0..1, D-Pad, INPUT_TEXT e encerra ao fechar', async () => {
    const user = userEvent.setup({ delay: null });

    let objectUrlSeq = 0;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURLSpy = vi.fn(() => `blob:mock-frame-${++objectUrlSeq}`);
    const revokeObjectURLSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURLSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURLSpy,
    });

    try {

    let statusChecks = 0;
    let frameFetches = 0;
    const sentInputs: Array<Record<string, unknown>> = [];
    const frameHeadersSeen: Array<{ ifNoneMatch: string | null; url: string }> = [];
    let stopCalled = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.endsWith('/api/v1/partner/devices/dev-v5-sala/remote-assist') && method === 'POST') {
        return okJson(
          {
            id: 'sess-500',
            session_id: 'sess-500',
            device_id: 'dev-v5-sala',
            status: 'PENDING_CONSENT',
            mode: 'VIEW_AND_CONTROL',
            control_capable: false,
            expires_at: new Date(Date.now() + 900_000).toISOString(),
          },
          201,
        );
      }

      if (url.endsWith('/remote-assist/sess-500') && method === 'GET') {
        statusChecks += 1;
        return okJson({
          id: 'sess-500',
          session_id: 'sess-500',
          device_id: 'dev-v5-sala',
          status: statusChecks >= 1 ? 'ACTIVE' : 'PENDING_CONSENT',
          mode: 'VIEW_AND_CONTROL',
          control_capable: true,
          has_frame: true,
          expires_at: new Date(Date.now() + 900_000).toISOString(),
        });
      }

      if (url.includes('/remote-assist/sess-500/frame') && method === 'GET') {
        frameFetches += 1;
        frameHeadersSeen.push({
          ifNoneMatch: headers['If-None-Match'] ?? null,
          url,
        });
        if (frameFetches <= 2) {
          const fakeJpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, frameFetches])], {
            type: 'image/jpeg',
          });
          return new Response(fakeJpeg, {
            status: 200,
            headers: {
              'Content-Type': 'image/jpeg',
              ETag: `"f-${frameFetches}"`,
              'X-Frame-Seq': String(frameFetches),
              'X-Frame-Width': '854',
              'X-Frame-Height': '480',
              'X-Session-Status': 'ACTIVE',
            },
          });
        }
        return new Response(null, {
          status: 304,
          headers: {
            ETag: '"f-2"',
            'X-Session-Status': 'ACTIVE',
          },
        });
      }

      if (url.endsWith('/remote-assist/sess-500/input') && method === 'POST') {
        sentInputs.push(JSON.parse(bodyStr) as Record<string, unknown>);
        return okJson({ queued: true, seq: sentInputs.length, queue_depth: 1 }, 202);
      }

      if (url.endsWith('/remote-assist/sess-500/stop') && method === 'POST') {
        stopCalled += 1;
        return okJson({ stopped: true });
      }

      return okJson({});
    });

    const onClose = vi.fn();
    const { container } = render(
      <RemoteAssistModal
        device={SAMPLE_DEVICE}
        scope="partner"
        customer={SAMPLE_CUSTOMER}
        onClose={onClose}
        statusPollIntervalMs={40}
        framePollIntervalMs={40}
      />,
    );

    // 1. Banner de consentimento aparece inicialmente
    expect(await screen.findByTestId('remote-assist-consent-banner')).toHaveTextContent(
      /Peça ao cliente para apertar OK em 'Permitir Suporte' na TV/i,
    );

    // 2. Transiciona para ACTIVE, renderiza frames e envia If-None-Match + after_seq + revoga ObjectURL antigo
    const liveImg = await screen.findByTestId('remote-assist-live-frame');
    expect(liveImg).toBeInTheDocument();
    expect(screen.getByTestId('remote-assist-mode-badge')).toHaveTextContent('Controle Total Ativo');

    await waitFor(() => {
      expect(frameFetches).toBeGreaterThanOrEqual(2);
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-frame-1');
    });
    expect(createObjectURLSpy).toHaveBeenCalled();
    expect(frameHeadersSeen[1].ifNoneMatch).toBe('"f-1"');
    expect(frameHeadersSeen[1].url).toContain('after_seq=1');
    expect(screen.getByTestId('remote-assist-res')).toHaveTextContent('854x480');

    // 3. Clique direto na tela 16:9 envia TAP(x, y) normalizado 0..1
    const stage = screen.getByTestId('remote-assist-screen-stage');
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 50,
      width: 400,
      height: 200,
      right: 500,
      bottom: 250,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });
    fireEvent.click(stage, { clientX: 200, clientY: 150 });
    await waitFor(() => {
      expect(sentInputs).toContainEqual({
        type: 'TAP',
        x: 0.25,
        y: 0.5,
        duration_ms: 60,
      });
    });

    // 4. Controle Remoto Virtual (D-Pad OK + Voltar)
    await user.click(screen.getByTestId('ra-key-DPAD_CENTER'));
    await user.click(screen.getByTestId('ra-key-BACK'));
    await waitFor(() => {
      expect(sentInputs).toContainEqual({ type: 'KEY', key: 'DPAD_CENTER' });
      expect(sentInputs).toContainEqual({ type: 'KEY', key: 'BACK' });
    });

    // 5. Caixa Enviar Texto / Login para a TV -> INPUT_TEXT com submit: true (e setas no input não disparam KEY!)
    const textInput = screen.getByTestId('remote-assist-text-input');
    await user.type(textInput, 'login.cliente');
    const beforeArrowCount = sentInputs.length;
    fireEvent.keyDown(textInput, { key: 'ArrowUp' });
    expect(sentInputs.length).toBe(beforeArrowCount);

    await user.click(screen.getByTestId('remote-assist-send-enter-btn'));
    await waitFor(() => {
      expect(sentInputs).toContainEqual({
        type: 'INPUT_TEXT',
        text: 'login.cliente',
        submit: true,
      });
    });

    // 6. Botão 1-clique com credenciais do cliente (senha mascarada / não exposta no botão)
    const sendPassBtn = screen.getByTestId('remote-assist-send-customer-pass');
    expect(sendPassBtn).not.toHaveTextContent('SenhaSuperSecreta99');
    await user.click(sendPassBtn);
    await waitFor(() => {
      expect(sentInputs).toContainEqual({
        type: 'INPUT_TEXT',
        text: 'SenhaSuperSecreta99',
        submit: true,
      });
    });

    // 7. Fechar modal dispara stopRemoteAssist automaticamente
    await user.click(screen.getByTestId('remote-assist-close-btn'));
    await waitFor(() => {
      expect(stopCalled).toBe(1);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: origCreateObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: origRevokeObjectURL,
      });
    }
  });

  it('RemoteAssistModal: exibe modo Somente Visualização com botão 1-clique OPEN_ACCESSIBILITY_GUIDE', async () => {
    const user = userEvent.setup({ delay: null });
    const sentCommands: Array<{ command_type: string; payload: Record<string, unknown> }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const bodyStr = typeof init?.body === 'string' ? init.body : '';

      if (url.endsWith('/remote-assist') && method === 'POST') {
        return okJson(
          {
            id: 'sess-viewonly',
            session_id: 'sess-viewonly',
            device_id: 'dev-v5-sala',
            status: 'ACTIVE',
            mode: 'VIEW_ONLY',
            control_capable: false,
            expires_at: new Date(Date.now() + 900_000).toISOString(),
          },
          201,
        );
      }
      if (url.includes('/frame')) {
        return new Response(null, { status: 204, headers: { 'X-Session-Status': 'ACTIVE' } });
      }
      if (url.endsWith('/commands') && method === 'POST') {
        sentCommands.push(JSON.parse(bodyStr) as { command_type: string; payload: Record<string, unknown> });
        return okJson({ id: 'cmd-a11y', nonce: 'n-1', status: 'PENDING' }, 201);
      }
      if (url.endsWith('/stop')) {
        return okJson({ stopped: true });
      }
      return okJson({});
    });

    const { unmount } = render(
      <RemoteAssistModal
        device={SAMPLE_DEVICE}
        scope="partner"
        onClose={vi.fn()}
        framePollIntervalMs={500}
      />,
    );

    const viewOnlyBanner = await screen.findByTestId('remote-assist-view-only-banner');
    expect(viewOnlyBanner).toHaveTextContent(
      /Somente Visualização \(ative o Assistente de Acessibilidade para controlar à distância\)/i,
    );
    expect(screen.getByTestId('ra-key-DPAD_CENTER')).toBeDisabled();

    await user.click(screen.getByTestId('remote-assist-open-a11y-btn'));
    await waitFor(() => {
      expect(sentCommands).toHaveLength(1);
      expect(sentCommands[0].command_type).toBe('OPEN_ACCESSIBILITY_GUIDE');
    });

    unmount();
  });

  it('QrProvisioningModal: mescla Wi-Fi 100% client-side com errorCorrectionLevel="L" sem NUNCA enviar SSID/senha ao backend', async () => {
    const user = userEvent.setup({ delay: null });
    const fetchedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      const hasCustomer = url.includes('customer_id=cust-ana');
      return okJson({
        apk_version: '5.0.0',
        apk_download_url: 'https://media.nossacidade.site/releases/newlauncher-tv-v5.0.0-release.apk',
        component_name: 'com.newlauncher.tv/.NewLauncherDeviceAdminReceiver',
        cert_sha256_hex: 'f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87',
        signature_checksum_b64url: '-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc',
        qr_payload: {
          'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME':
            'com.newlauncher.tv/.NewLauncherDeviceAdminReceiver',
          'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION':
            'https://media.nossacidade.site/releases/newlauncher-tv-v5.0.0-release.apk',
          'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM':
            '-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc',
          'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
          'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
          'android.app.extra.PROVISIONING_LOCALE': 'pt_BR',
          'android.app.extra.PROVISIONING_TIME_ZONE': 'America/Sao_Paulo',
          'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
            server_url: 'https://nossacidade.site',
            tenant_slug: 'topflix',
            ...(hasCustomer ? { activation_code: '482915' } : {}),
          },
        },
      });
    });

    const { container } = render(
      <QrProvisioningModal
        open
        scope="partner"
        customers={[SAMPLE_CUSTOMER]}
        onClose={vi.fn()}
      />,
    );

    const qrSvg = await screen.findByTestId('qr-provisioning-svg');
    expect(qrSvg).toHaveAttribute('data-qr-ec', 'L');
    expect(screen.getByTestId('qr-wifi-privacy-notice')).toHaveTextContent(
      /Fica só no seu navegador — nunca salvo no servidor/i,
    );

    // Digita SSID e senha Wi-Fi localmente
    const callsBeforeWifi = fetchedUrls.length;
    await user.type(screen.getByTestId('qr-wifi-ssid-input'), 'Bancada_5G_Lab');
    await user.type(screen.getByTestId('qr-wifi-password-input'), 'SenhaWifiUltrassecreta!1');

    // Nenhuma requisição extra deve ser feita ao digitar Wi-Fi
    expect(fetchedUrls.length).toBe(callsBeforeWifi);

    const updatedValue = qrSvg.getAttribute('data-qr-value') || '';
    const parsedQr = JSON.parse(updatedValue) as Record<string, unknown>;
    expect(parsedQr['android.app.extra.PROVISIONING_WIFI_SSID']).toBe('Bancada_5G_Lab');
    expect(parsedQr['android.app.extra.PROVISIONING_WIFI_PASSWORD']).toBe(
      'SenhaWifiUltrassecreta!1',
    );
    expect(parsedQr['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE']).toBe('WPA');

    // Seleciona cliente: busca com customer_id, mantendo Wi-Fi 100% fora da URL!
    await user.selectOptions(screen.getByTestId('qr-provisioning-customer-select'), 'cust-ana');
    await waitFor(() => {
      expect(fetchedUrls.some((u) => u.includes('customer_id=cust-ana'))).toBe(true);
    });
    for (const url of fetchedUrls) {
      expect(url).not.toContain('Bancada_5G_Lab');
      expect(url).not.toContain('SenhaWifiUltrassecreta');
      expect(url.toLowerCase()).not.toContain('wifi');
    }

    const withCustomerValue = screen.getByTestId('qr-provisioning-svg').getAttribute('data-qr-value') || '';
    expect(withCustomerValue).toContain('482915');
    expect(withCustomerValue).toContain('Bancada_5G_Lab');
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('DeviceDiagnosticsModal v5.0.0: exibe ISP Block Probe + Escudo DNS, Top 15 Storage + Limpar só Cache, Quarentena Ativa com proteção anti-brick e botão Ver Tela', async () => {
    const user = userEvent.setup({ delay: null });
    const shieldPatches: Array<Record<string, unknown>> = [];
    const sentCommands: Array<{ command_type: string; payload: Record<string, unknown> }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const bodyStr = typeof init?.body === 'string' ? init.body : '';

      if (url.endsWith('/diagnostics') && method === 'GET') {
        return okJson({
          device: SAMPLE_DEVICE,
          latest_launcher_version: '5.0.0',
          latest_launcher_version_code: 50000,
          latest_snapshot: {
            id: 'snap-500',
            created_at: new Date().toISOString(),
            payload: {
              network_type: 'WIFI',
              wifi_rssi: -58,
              dns_ok: true,
              internet_ok: true,
              accessibility_enabled: true,
              usage_stats_enabled: true,
              quarantine_enabled: true,
              quarantined_packages: ['com.badbox.proxy'],
              quarantine_blocks_count: 7,
              dns_shield_enabled: false,
              tv_app_self_heal_events: 3,
              isp_block_probe: {
                system_dns_ok: false,
                doh_dns_ok: true,
                dns_hijack_suspected: true,
                direct_tv_ok: false,
                control_plane_ok: true,
                blocked_endpoints: ['cdn.meutv.com'],
                details: 'DNS da operadora retornou NXDOMAIN enquanto DoH resolveu normalmente.',
              },
              storage_top_apps: [
                {
                  package_name: 'com.global.unitviptv',
                  label: 'UniTV VIP',
                  total_mb: 620,
                  app_mb: 80,
                  data_mb: 120,
                  cache_mb: 420,
                  is_tv_app: true,
                },
                {
                  package_name: 'com.badbox.proxy',
                  label: 'Proxy Parasita',
                  total_mb: 340,
                  app_mb: 40,
                  data_mb: 250,
                  cache_mb: 50,
                  is_risk: true,
                },
              ],
              third_party_apps: [
                { package_name: 'com.newlauncher.tv', label: 'NewLauncher TV', version_name: '5.0.0' },
                { package_name: 'com.global.unitviptv', label: 'UniTV VIP', version_name: '4.25.0' },
                { package_name: 'com.extra.spyware', label: 'Cleaner Falso', version_name: '1.0' },
              ],
              active_parasites: ['com.badbox.proxy'],
            },
          },
          recent_heartbeats: [],
          recent_commands: [],
          recent_connectivity_events: [],
          latest_clean_report: null,
          analysis: {
            health_score: 68,
            overall_status: 'WARNING',
            storage_spoofed: false,
            ram_spoofed: false,
            storage_drop_percent_7d: 0,
            whatsapp_summary_text: 'Resumo v5.0.0',
            issues: [
              {
                code: 'TV_APP_HIGH_CACHE_OR_CRASH',
                severity: 'WARNING',
                title: 'Cache alto no App de TV (420 MB)',
                description: 'O cache cresceu e pode causar travamentos.',
                action_type: 'CLEAR_TV_APP_CACHE',
                action_label: 'Limpar só Cache (mantém login)',
              },
            ],
          },
        });
      }

      if (url.endsWith('/shield') && method === 'PATCH') {
        const parsed = JSON.parse(bodyStr) as Record<string, unknown>;
        shieldPatches.push(parsed);
        return okJson({
          dns_shield_enabled: parsed.dns_shield_enabled ?? false,
          quarantine_enabled: parsed.quarantine_enabled ?? true,
        });
      }

      if (url.endsWith('/commands') && method === 'POST') {
        sentCommands.push(
          JSON.parse(bodyStr) as { command_type: string; payload: Record<string, unknown> },
        );
        return okJson({ id: 'cmd-500', nonce: 'n-500', status: 'PENDING' }, 201);
      }

      return okJson({});
    });

    const onOpenRemoteAssist = vi.fn();
    const onClose = vi.fn();

    const { container } = render(
      <DeviceDiagnosticsModal
        device={SAMPLE_DEVICE}
        scope="partner"
        onClose={onClose}
        onOpenRemoteAssist={onOpenRemoteAssist}
      />,
    );

    // 1. Botão Ver Tela / Controle Remoto presente no header
    expect(await screen.findByTestId('diag-open-remote-assist-btn')).toHaveTextContent(
      /Ver Tela \/ Controle Remoto/i,
    );

    // 2. Aba Internet: card ISP Block Probe (DNS vs DoH) + toggle Escudo DNS Anti-Vírus
    await user.click(screen.getByRole('tab', { name: /Internet & Velocidade/i }));
    const ispCard = await screen.findByTestId('diag-isp-block-card');
    expect(ispCard).toHaveTextContent(/Bloqueio \/ Desvio de DNS Detectado/i);
    expect(ispCard).toHaveTextContent(/cdn\.meutv\.com/i);

    const dnsSwitch = screen.getByTestId('diag-dns-shield-toggle');
    expect(dnsSwitch).toHaveAttribute('aria-checked', 'false');
    await user.click(dnsSwitch);
    await waitFor(() => {
      expect(shieldPatches).toContainEqual({ dns_shield_enabled: true, sync_now: true });
    });

    // 3. Aba Sistema: badges Acessibilidade/UsageStats/Auto-Cura + Top 15 Storage + Limpar só Cache
    await user.click(screen.getByRole('tab', { name: /Memória & Sistema/i }));
    expect(await screen.findByTestId('diag-accessibility-card')).toHaveTextContent(/Ativo/i);
    expect(screen.getByTestId('diag-usage-stats-card')).toHaveTextContent(/Liberada/i);
    expect(screen.getByTestId('diag-self-heal-card')).toHaveTextContent(/3 recuperações/i);

    const storageSection = screen.getByTestId('diag-storage-top-apps');
    expect(storageSection).toHaveTextContent('UniTV VIP');
    expect(storageSection).toHaveTextContent('420 MB');

    await user.click(screen.getByTestId('diag-storage-clear-tv-cache-row-btn'));
    await waitFor(() => {
      expect(sentCommands).toContainEqual({
        command_type: 'CLEAR_TV_APP_CACHE',
        payload: {
          package_name: 'com.global.unitviptv',
          reason: 'DIAGNOSTICS_TOP_STORAGE_CACHE_ONLY',
          relaunch_after: true,
        },
      });
    });

    // 4. Aba Apps & Segurança: Quarentena Ativa + proteção anti-brick
    await user.click(screen.getByRole('tab', { name: /Apps & Segurança/i }));
    expect(await screen.findByTestId('diag-quarantine-panel')).toBeInTheDocument();
    expect(screen.getByTestId('diag-quarantine-blocks-count')).toHaveTextContent(
      /7 bloqueio\(s\) em tempo real/i,
    );

    // Apps essenciais/anti-brick (com.newlauncher.tv e com.global.unitviptv) NUNCA têm botão de quarentena
    expect(screen.queryByTestId('diag-app-quarantine-com.newlauncher.tv')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('diag-app-quarantine-com.global.unitviptv'),
    ).not.toBeInTheDocument();

    // App extra suspeito pode ser colocado em quarentena via QUARANTINE_APPS
    await user.click(screen.getByTestId('diag-app-quarantine-com.extra.spyware'));
    await waitFor(() => {
      expect(sentCommands).toContainEqual({
        command_type: 'QUARANTINE_APPS',
        payload: {
          enabled: true,
          packages: ['com.extra.spyware'],
          mode: 'ADD',
          auto_block_known_risk: true,
        },
      });
    });

    // 5. Clicar em Ver Tela no header fecha Raio-X e abre Acesso Remoto
    await user.click(screen.getByTestId('diag-open-remote-assist-btn'));
    expect(onClose).toHaveBeenCalled();
    expect(onOpenRemoteAssist).toHaveBeenCalledWith(expect.objectContaining({ id: 'dev-v5-sala' }));
    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);
  });

  it('mantém padrões obrigatórios de Design Engineering e acessibilidade nos novos arquivos v5.0.0', () => {
    const cssPath = path.resolve(__dirname, '../styles/global.css');
    const raPath = path.resolve(__dirname, '../components/RemoteAssistModal.tsx');
    const qrPath = path.resolve(__dirname, '../components/QrProvisioningModal.tsx');
    const diagPath = path.resolve(__dirname, '../components/DeviceDiagnosticsModal.tsx');

    const css = fs.readFileSync(cssPath, 'utf8');
    expect(css).not.toMatch(/transition\s*:\s*all/i);
    expect(css).not.toMatch(/\b100vh\b|\b90vh\b/i);
    expect(css).not.toMatch(/scale\(0\)/i);

    for (const filePath of [raPath, qrPath, diagPath]) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(src).not.toMatch(/window\.(alert|confirm|prompt)\s*\(/);
      expect(EMOJI_REGEX.test(src)).toBe(false);
    }
  });
});
