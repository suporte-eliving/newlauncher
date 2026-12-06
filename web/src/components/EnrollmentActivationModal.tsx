import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Hash,
  KeyRound,
  Laptop,
  Link2,
  MessageCircle,
  ShieldCheck,
  Tv,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type { CustomerItem, EnrollmentTokenResponse, InstallKitResponse } from '../types/api';
import { copyTextToClipboard, formatDateTime } from '../utils/format';
import { Modal, StatusBadge } from './ui';

export const DEFAULT_APK_DOWNLOAD_URL = 'https://nossacidade.site/tv';
export const DEFAULT_FIREVPN_PAGE_URL = 'https://nossacidade.site/firevpn';
export const DEFAULT_FIREVPN_APK_URL = 'https://nossacidade.site/firevpn-apk';

type InstallDeviceTab = 'tvbox' | 'firestick';

function buildFireStickWhatsappInstructions(params: {
  template?: string | null;
  downloaderCode?: string | null;
  primaryCode: string;
  apkUrl: string;
  pageUrl: string;
}): string {
  const { template, downloaderCode, primaryCode, apkUrl, pageUrl } = params;
  const cleanApk = apkUrl.replace(/^https?:\/\//i, '');
  const cleanPage = pageUrl.replace(/^https?:\/\//i, '');
  if (template && template.trim()) {
    return template.replace(/\[CODIGO_DO_CLIENTE\]/g, primaryCode);
  }
  if (downloaderCode) {
    return [
      'Ola! Para instalar o NewLauncher Fire VPN no seu Amazon Fire TV Stick (sem mudar a tela da Amazon):',
      '1. Abra o app Downloader no Fire TV Stick',
      `2. Digite o codigo ${downloaderCode} (ou o endereco ${cleanApk}) e aperte Go`,
      '3. Instale e abra o NewLauncher Fire VPN',
      `4. Digite seu codigo de ativacao: ${primaryCode}`,
      `Guia passo a passo: ${cleanPage}`,
    ].join('\n');
  }
  return [
    'Ola! Para instalar o NewLauncher Fire VPN no seu Amazon Fire TV Stick (sem mudar a tela da Amazon):',
    '1. Abra o app Downloader no Fire TV Stick',
    `2. Digite o endereco ${cleanApk} e aperte Go`,
    '3. Instale e abra o NewLauncher Fire VPN',
    `4. Digite seu codigo de ativacao: ${primaryCode}`,
    `Guia passo a passo: ${cleanPage}`,
  ].join('\n');
}

function buildEnrollmentWhatsappInstructions(params: {
  template?: string | null;
  downloaderCode?: string | null;
  primaryCode: string;
  shortUrl: string;
}): string {
  const { template, downloaderCode, primaryCode, shortUrl } = params;
  const cleanShort = shortUrl.replace(/^https?:\/\//i, '');
  if (template && template.trim()) {
    return template.replace(/\[CODIGO_DO_CLIENTE\]/g, primaryCode);
  }
  if (downloaderCode) {
    return [
      'Ola! Para instalar sua TV em 2 minutos:',
      '1. Abra o app Downloader na TV Box',
      `2. Digite o codigo ${downloaderCode} (ou o endereco ${cleanShort}) e aperte Go`,
      '3. Instale e abra o NewLauncher TV',
      `4. Digite seu codigo de ativacao: ${primaryCode}`,
    ].join('\n');
  }
  return [
    'Ola! Para instalar sua TV em 2 minutos:',
    '1. Abra o app Downloader na TV Box',
    `2. Digite o endereco ${cleanShort} e aperte Go`,
    '3. Instale e abra o NewLauncher TV',
    `4. Digite seu codigo de ativacao: ${primaryCode}`,
  ].join('\n');
}

interface EnrollmentTokenDetailsProps {
  tokenInfo: EnrollmentTokenResponse;
  customerName?: string | null;
  installKit?: InstallKitResponse | null;
}

export const EnrollmentTokenDetails: React.FC<EnrollmentTokenDetailsProps> = ({
  tokenInfo,
  customerName,
  installKit: externalInstallKit,
}) => {
  const [deviceTab, setDeviceTab] = useState<InstallDeviceTab>('tvbox');
  const [copiedKey, setCopiedKey] = useState<
    | 'code'
    | 'apk'
    | 'token'
    | 'quick_url'
    | 'downloader'
    | 'whatsapp'
    | 'firevpn_page'
    | 'firevpn_apk'
    | 'firevpn_downloader'
    | 'firevpn_whatsapp'
    | null
  >(null);
  const [loadedInstallKit, setLoadedInstallKit] = useState<InstallKitResponse | null>(
    externalInstallKit ?? null,
  );
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (externalInstallKit !== undefined) {
      setLoadedInstallKit(externalInstallKit);
      return;
    }
    let active = true;
    void apiClient
      .getInstallKit('partner')
      .then((kit) => {
        if (active) setLoadedInstallKit(kit);
      })
      .catch(() => {
        // fallback silencioso
      });
    return () => {
      active = false;
    };
  }, [externalInstallKit]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const primaryCode = (tokenInfo.short_code || '').trim() || tokenInfo.enrollment_token;
  const hasShortCode = Boolean((tokenInfo.short_code || '').trim());
  const apkUrl = (tokenInfo.download_apk_url || '').trim() || DEFAULT_APK_DOWNLOAD_URL;
  const quickInstallUrl = (tokenInfo.quick_install_url || '').trim();
  const quickInstallCode = (tokenInfo.quick_install_code || '').trim();
  const effectiveActivationCode = quickInstallCode || primaryCode;
  const downloaderShortCode = (loadedInstallKit?.downloader_short_code || '').trim() || null;
  const fireVpnDownloaderCode = (loadedInstallKit?.firevpn_downloader_code || '').trim() || null;
  const fireVpnPageUrl = (loadedInstallKit?.firevpn_page_url || '').trim() || DEFAULT_FIREVPN_PAGE_URL;
  const fireVpnApkUrl = (loadedInstallKit?.firevpn_apk_url || '').trim() || DEFAULT_FIREVPN_APK_URL;
  const fireVpnVersion = (loadedInstallKit?.firevpn_version || '').trim() || '1.0.0';

  const whatsappInstructions = buildEnrollmentWhatsappInstructions({
    template: loadedInstallKit?.whatsapp_template,
    downloaderCode: downloaderShortCode,
    primaryCode: effectiveActivationCode,
    shortUrl: loadedInstallKit?.short_url || DEFAULT_APK_DOWNLOAD_URL,
  });

  const fireStickWhatsappInstructions = buildFireStickWhatsappInstructions({
    template: loadedInstallKit?.firevpn_whatsapp_template,
    downloaderCode: fireVpnDownloaderCode,
    primaryCode: effectiveActivationCode,
    apkUrl: fireVpnApkUrl,
    pageUrl: fireVpnPageUrl,
  });

  const handleCopy = (
    value: string,
    key:
      | 'code'
      | 'apk'
      | 'token'
      | 'quick_url'
      | 'downloader'
      | 'whatsapp'
      | 'firevpn_page'
      | 'firevpn_apk'
      | 'firevpn_downloader'
      | 'firevpn_whatsapp',
  ) => {
    void copyTextToClipboard(value);
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2200);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="enrollment-activation-card">
      {/* Abas TV Box (Com Launcher) vs Fire TV Stick (Só VPN) */}
      <div
        role="tablist"
        aria-label="Tipo de aparelho para instalação"
        className="nl-row"
        style={{
          gap: 8,
          padding: 4,
          borderRadius: 12,
          background: 'rgba(255, 255, 255, 0.04)',
          border: '1px solid var(--nl-border)',
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={deviceTab === 'tvbox'}
          data-testid="install-tab-tvbox"
          className={`nl-btn nl-btn-sm ${deviceTab === 'tvbox' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
          style={{ flex: 1, minHeight: 44 }}
          onClick={() => setDeviceTab('tvbox')}
        >
          <Tv size={15} aria-hidden="true" /> TV Box (Com Launcher)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={deviceTab === 'firestick'}
          data-testid="install-tab-firestick"
          className={`nl-btn nl-btn-sm ${deviceTab === 'firestick' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
          style={{ flex: 1, minHeight: 44 }}
          onClick={() => setDeviceTab('firestick')}
        >
          <ShieldCheck size={15} aria-hidden="true" /> Fire TV Stick (Só VPN)
        </button>
      </div>

      {deviceTab === 'firestick' ? (
        <div
          role="tabpanel"
          aria-label="Instruções para Amazon Fire TV Stick"
          data-testid="enrollment-firestick-panel"
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 12,
              background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(14, 165, 233, 0.14))',
              border: '1px solid rgba(52, 211, 153, 0.42)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <div className="nl-row" style={{ gap: 8 }}>
                <ShieldCheck size={17} aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                <strong style={{ fontSize: 14.5, color: '#ecfdf5' }}>
                  NewLauncher Fire VPN v{fireVpnVersion} (Amazon Fire TV Stick)
                </strong>
              </div>
              <StatusBadge tone="success">Sem Launcher</StatusBadge>
            </div>
            <p className="nl-helper" style={{ margin: 0, color: '#d1fae5' }}>
              Mantém a tela original da Amazon intacta. Ativa a VPN Própria apenas para o App de TV
              usando o mesmo código de 6 dígitos deste cliente.
            </p>
          </div>

          {/* Código de 6 dígitos */}
          <div
            className="nl-subcard"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12.5, color: 'var(--nl-text-muted)', fontWeight: 600 }}>
                Código de Ativação do Cliente (6 dígitos)
              </span>
              <span
                data-testid="firestick-activation-code"
                className="nl-mono nl-tabular"
                style={{
                  fontSize: 'clamp(1.5rem, 6.5vw, 1.85rem)',
                  fontWeight: 800,
                  letterSpacing: '0.16em',
                  color: '#f8fafc',
                  userSelect: 'all',
                }}
              >
                {effectiveActivationCode}
              </span>
            </div>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-primary"
              onClick={() => handleCopy(effectiveActivationCode, 'code')}
            >
              {copiedKey === 'code' ? (
                <>
                  <Check size={14} aria-hidden="true" /> Código Copiado!
                </>
              ) : (
                <>
                  <Copy size={14} aria-hidden="true" /> Copiar Código
                </>
              )}
            </button>
          </div>

          {/* Código Downloader Fire VPN (quando configurado) */}
          {fireVpnDownloaderCode ? (
            <div className="nl-v51-downloader-card" data-testid="firestick-downloader-card">
              <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div className="nl-row" style={{ gap: 8 }}>
                  <Hash size={17} aria-hidden="true" style={{ color: '#38bdf8', flexShrink: 0 }} />
                  <strong style={{ fontSize: 14.5, color: '#f0f9ff' }}>
                    Código Numérico Downloader (Fire VPN)
                  </strong>
                </div>
                <StatusBadge tone="primary">Mais rápido no Fire Stick</StatusBadge>
              </div>
              <div className="nl-v51-downloader-code-row">
                <span
                  data-testid="firestick-downloader-code"
                  className="nl-mono nl-tabular nl-v51-downloader-code"
                >
                  {fireVpnDownloaderCode}
                </span>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-primary"
                  onClick={() => handleCopy(fireVpnDownloaderCode, 'firevpn_downloader')}
                >
                  {copiedKey === 'firevpn_downloader' ? (
                    <>
                      <Check size={14} aria-hidden="true" /> Número Copiado!
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" /> Copiar Número
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : null}

          {/* Links Fire VPN: página pública e download direto Downloader */}
          <div className="nl-subcard" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12.5, color: 'var(--nl-text-muted)', fontWeight: 600 }}>
                Download direto no Downloader (APK Fire VPN)
              </span>
              <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span
                  data-testid="firestick-apk-url"
                  className="nl-mono"
                  style={{ fontSize: 13.5, fontWeight: 700, color: '#7dd3fc', wordBreak: 'break-all' }}
                >
                  {fireVpnApkUrl.replace(/^https?:\/\//i, '')}
                </span>
                <div className="nl-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    onClick={() => handleCopy(fireVpnApkUrl, 'firevpn_apk')}
                  >
                    {copiedKey === 'firevpn_apk' ? (
                      <>
                        <Check size={13} aria-hidden="true" /> Copiado!
                      </>
                    ) : (
                      <>
                        <Copy size={13} aria-hidden="true" /> Copiar APK
                      </>
                    )}
                  </button>
                  <a
                    href={fireVpnApkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="nl-btn nl-btn-sm nl-btn-success"
                  >
                    <Download size={13} aria-hidden="true" /> Baixar APK
                  </a>
                </div>
              </div>
            </div>

            <div
              style={{
                borderTop: '1px solid var(--nl-border)',
                paddingTop: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <span style={{ fontSize: 12.5, color: 'var(--nl-text-muted)', fontWeight: 600 }}>
                Página oficial com guia passo a passo
              </span>
              <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span
                  data-testid="firestick-page-url"
                  className="nl-mono"
                  style={{ fontSize: 13.5, fontWeight: 600, color: '#6ee7b7', wordBreak: 'break-all' }}
                >
                  {fireVpnPageUrl.replace(/^https?:\/\//i, '')}
                </span>
                <div className="nl-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    onClick={() => handleCopy(fireVpnPageUrl, 'firevpn_page')}
                  >
                    {copiedKey === 'firevpn_page' ? (
                      <>
                        <Check size={13} aria-hidden="true" /> Copiado!
                      </>
                    ) : (
                      <>
                        <Copy size={13} aria-hidden="true" /> Copiar Página
                      </>
                    )}
                  </button>
                  <a
                    href={fireVpnPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                  >
                    <ExternalLink size={13} aria-hidden="true" /> Abrir
                  </a>
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="nl-btn nl-btn-whatsapp"
            data-testid="firestick-copy-whatsapp-btn"
            onClick={() => handleCopy(fireStickWhatsappInstructions, 'firevpn_whatsapp')}
          >
            {copiedKey === 'firevpn_whatsapp' ? (
              <>
                <Check size={18} aria-hidden="true" />
                <span>Instruções Fire Stick copiadas para o WhatsApp!</span>
              </>
            ) : (
              <>
                <MessageCircle size={18} aria-hidden="true" />
                <span>Copiar instruções Fire Stick pro WhatsApp</span>
              </>
            )}
          </button>

          <span className="sr-only" aria-live="polite">
            {copiedKey ? 'Copiado para a área de transferência.' : ''}
          </span>
        </div>
      ) : (
        <>
      {quickInstallUrl ? (
        <div
          data-testid="enrollment-quick-link-box"
          style={{
            padding: '14px 16px',
            borderRadius: 12,
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.20), rgba(6, 182, 212, 0.10))',
            border: '1px solid rgba(16, 185, 129, 0.50)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="nl-row" style={{ gap: 8 }}>
              <Link2 size={16} aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
              <strong style={{ fontSize: 14, color: '#ecfdf5' }}>
                Link Curto Pronto para o Cliente (mais fácil)
              </strong>
            </div>
            {quickInstallCode ? (
              <StatusBadge tone="success">Código: {quickInstallCode}</StatusBadge>
            ) : null}
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 10,
              background: 'rgba(9, 9, 11, 0.68)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
            }}
          >
            <span
              data-testid="enrollment-quick-link-url"
              className="nl-mono"
              style={{
                fontSize: 15,
                fontWeight: 700,
                color: '#6ee7b7',
                wordBreak: 'break-all',
                userSelect: 'all',
              }}
            >
              {quickInstallUrl}
            </span>
            <div className="nl-row" style={{ gap: 6 }}>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-success"
                onClick={() => handleCopy(quickInstallUrl, 'quick_url')}
              >
                {copiedKey === 'quick_url' ? (
                  <>
                    <Check size={13} aria-hidden="true" /> Link Copiado!
                  </>
                ) : (
                  <>
                    <Copy size={13} aria-hidden="true" /> Copiar Link
                  </>
                )}
              </button>
              <a
                href={quickInstallUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="nl-btn nl-btn-sm nl-btn-secondary"
              >
                <ExternalLink size={13} aria-hidden="true" /> Abrir
              </a>
            </div>
          </div>

          <div className="nl-helper" style={{ fontSize: 12.5, color: '#d1fae5' }}>
            Envie esse link no WhatsApp do cliente. Ele abre na TV Box, baixa o app e digita o código de 6 números sem precisar de computador.
          </div>
        </div>
      ) : null}

      {/* Bloco de Destaque Gigante — Código Curto Numérico de 6 dígitos */}
      <div
        style={{
          padding: '18px 20px',
          borderRadius: 12,
          background: 'linear-gradient(135deg, rgba(12, 92, 171, 0.24), rgba(16, 185, 129, 0.16))',
          border: '1px solid rgba(56, 189, 248, 0.42)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          alignItems: 'center',
          textAlign: 'center',
        }}
      >
        <div className="nl-row" style={{ gap: 8, justifyContent: 'center' }}>
          <StatusBadge tone="primary">Uso Único · Rotativo</StatusBadge>
          {customerName ? <StatusBadge tone="neutral">{customerName}</StatusBadge> : null}
          <span className="nl-helper" style={{ fontSize: 12 }}>
            Expira em {formatDateTime(tokenInfo.expires_at)}
          </span>
        </div>

        <div style={{ fontSize: 12.5, color: 'var(--nl-text-muted)', fontWeight: 500 }}>
          {hasShortCode ? 'Código de Ativação da TV (6 números · sem letras)' : 'Token de Ativação da TV'}
        </div>

        <div
          data-testid="enrollment-short-code"
          className="nl-mono nl-tabular"
          style={{
            fontSize: hasShortCode ? 'clamp(1.5rem, 7vw, 2.125rem)' : 18,
            fontWeight: 800,
            letterSpacing: hasShortCode ? '0.16em' : '0.02em',
            color: '#f8fafc',
            background: 'rgba(9, 9, 11, 0.72)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            borderRadius: 10,
            padding: hasShortCode ? '10px 22px' : '10px 14px',
            maxWidth: '100%',
            wordBreak: 'break-all',
            userSelect: 'all',
          }}
        >
          {primaryCode}
        </div>

        <button
          type="button"
          className="nl-btn nl-btn-primary"
          onClick={() => handleCopy(primaryCode, 'code')}
        >
          {copiedKey === 'code' ? (
            <>
              <Check size={15} aria-hidden="true" /> Código Copiado!
            </>
          ) : (
            <>
              <Copy size={15} aria-hidden="true" /> Copiar Código de Ativação
            </>
          )}
        </button>
      </div>

      {/* Card Destaque Gigante v5.1.0: Código Numérico do Downloader */}
      {downloaderShortCode ? (
        <div className="nl-v51-downloader-card" data-testid="enrollment-downloader-card">
          <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="nl-row" style={{ gap: 8 }}>
              <Hash size={17} aria-hidden="true" style={{ color: '#38bdf8', flexShrink: 0 }} />
              <strong style={{ fontSize: 14.5, color: '#f0f9ff' }}>
                Código Numérico do Downloader (instalação em 2 minutos)
              </strong>
            </div>
            <StatusBadge tone="primary">Mais rápido na TV</StatusBadge>
          </div>
          <div className="nl-v51-downloader-code-row">
            <div
              data-testid="enrollment-downloader-code"
              className="nl-mono nl-tabular nl-v51-downloader-code"
            >
              {downloaderShortCode}
            </div>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-primary"
              data-testid="enrollment-copy-downloader-btn"
              onClick={() => handleCopy(downloaderShortCode, 'downloader')}
            >
              {copiedKey === 'downloader' ? (
                <>
                  <Check size={14} aria-hidden="true" /> Número Copiado!
                </>
              ) : (
                <>
                  <Copy size={14} aria-hidden="true" /> Copiar Número
                </>
              )}
            </button>
          </div>
          <p className="nl-helper" style={{ margin: 0, color: '#bae6fd' }}>
            No app Downloader da TV Box, basta digitar <strong>{downloaderShortCode}</strong> e
            apertar Go para baixar o NewLauncher TV v{loadedInstallKit?.apk_version || '5.1.0'}.
          </p>
        </div>
      ) : null}

      {/* Botão 1-clique: Copiar instruções prontas pro WhatsApp */}
      <button
        type="button"
        className="nl-btn nl-btn-whatsapp"
        data-testid="enrollment-copy-whatsapp-btn"
        onClick={() => handleCopy(whatsappInstructions, 'whatsapp')}
      >
        {copiedKey === 'whatsapp' ? (
          <>
            <Check size={18} aria-hidden="true" />
            <span>Instruções copiadas para colar no WhatsApp!</span>
          </>
        ) : (
          <>
            <MessageCircle size={18} aria-hidden="true" />
            <span>Copiar instruções pro WhatsApp</span>
          </>
        )}
      </button>

      {/* Opção 1: Sem PC — direto na própria TV Box */}
      <div
        style={{
          padding: '14px 16px',
          borderRadius: 10,
          background: 'rgba(16, 185, 129, 0.08)',
          border: '1px solid rgba(16, 185, 129, 0.30)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div className="nl-row" style={{ gap: 8 }}>
          <Tv size={17} aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
          <strong style={{ fontSize: 14 }}>Sem PC (na própria TV Box) — Recomendado</strong>
        </div>

        <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13.5, lineHeight: 1.45 }}>
          <li>
            Instale o aplicativo oficial <strong>NewLauncher TV v5.1.0</strong> na TV Box ou Android TV usando o link abaixo
            {downloaderShortCode ? (
              <>
                {' '}ou digitando <strong className="nl-mono">{downloaderShortCode}</strong> no Downloader
              </>
            ) : null}
            .
          </li>
          <li>
            Abra o app na TV e digite apenas os 6 números <strong className="nl-mono">{primaryCode}</strong> — ela ativa e já começa a baixar o app de TV automaticamente!
          </li>
        </ol>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            padding: '8px 10px',
            borderRadius: 8,
            background: 'rgba(9, 9, 11, 0.55)',
            border: '1px solid rgba(255, 255, 255, 0.10)',
          }}
        >
          <a
            href={apkUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="enrollment-apk-link"
            className="nl-mono"
            style={{
              fontSize: 12,
              color: '#7dd3fc',
              flex: '1 1 220px',
              wordBreak: 'break-all',
              textDecoration: 'underline',
            }}
          >
            {apkUrl}
          </a>
          <div className="nl-row" style={{ gap: 6 }}>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-secondary"
              onClick={() => handleCopy(apkUrl, 'apk')}
            >
              {copiedKey === 'apk' ? (
                <>
                  <Check size={13} aria-hidden="true" /> Link Copiado!
                </>
              ) : (
                <>
                  <Copy size={13} aria-hidden="true" /> Copiar Link do APK
                </>
              )}
            </button>
            <a
              href={apkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="nl-btn nl-btn-sm nl-btn-success"
            >
              <Download size={13} aria-hidden="true" /> Baixar APK
            </a>
          </div>
        </div>
      </div>

      {/* Opção 2: Com PC Windows — NewLauncher Installer */}
      <div
        className="nl-subcard"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div className="nl-row" style={{ gap: 8 }}>
          <Laptop size={16} aria-hidden="true" style={{ color: '#93c5fd', flexShrink: 0 }} />
          <strong style={{ fontSize: 13.5 }}>Com PC Windows (NewLauncher Installer)</strong>
        </div>
        <div className="nl-helper" style={{ fontSize: 12.5 }}>
          Use o <strong>NewLauncher Installer</strong> no Windows informando o código acima ou o token completo abaixo:
        </div>
        <div className="nl-row" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <code
            className="nl-mono"
            style={{
              fontSize: 11.5,
              color: 'var(--nl-text-muted)',
              wordBreak: 'break-all',
              flex: '1 1 240px',
            }}
          >
            {tokenInfo.enrollment_token}
          </code>
          <button
            type="button"
            className="nl-btn nl-btn-sm nl-btn-secondary"
            onClick={() => handleCopy(tokenInfo.enrollment_token, 'token')}
          >
            {copiedKey === 'token' ? (
              <>
                <Check size={13} aria-hidden="true" /> Token Copiado!
              </>
            ) : (
              <>
                <Copy size={13} aria-hidden="true" /> Copiar Token
              </>
            )}
          </button>
        </div>
      </div>

      <span className="sr-only" aria-live="polite">
        {copiedKey ? 'Copiado para a área de transferência.' : ''}
      </span>
        </>
      )}
    </div>
  );
};

interface EnrollmentActivationModalProps {
  open: boolean;
  onClose: () => void;
  tokenInfo: EnrollmentTokenResponse | null;
  customerName?: string | null;
  // Modo opcional com seletor de cliente integrado (ex.: tela de Aparelhos)
  customers?: CustomerItem[];
  selectedCustomerId?: string;
  onSelectCustomerId?: (customerId: string) => void;
  onGenerate?: () => void;
  generating?: boolean;
  error?: string | null;
}

export const EnrollmentActivationModal: React.FC<EnrollmentActivationModalProps> = ({
  open,
  onClose,
  tokenInfo,
  customerName,
  customers,
  selectedCustomerId,
  onSelectCustomerId,
  onGenerate,
  generating,
  error,
}) => {
  const [installKit, setInstallKit] = useState<InstallKitResponse | null>(null);
  const [copiedBeforeToken, setCopiedBeforeToken] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void apiClient
      .getInstallKit('partner', selectedCustomerId || undefined)
      .then((kit) => {
        if (active) setInstallKit(kit);
      })
      .catch(() => {
        // fallback silencioso
      });
    return () => {
      active = false;
    };
  }, [open, selectedCustomerId]);

  const handleCopyBeforeToken = async () => {
    const code = installKit?.downloader_short_code;
    const text = buildEnrollmentWhatsappInstructions({
      template: installKit?.whatsapp_template,
      downloaderCode: code,
      primaryCode: '[CODIGO_DO_CLIENTE]',
      shortUrl: installKit?.short_url || DEFAULT_APK_DOWNLOAD_URL,
    });
    await copyTextToClipboard(text);
    setCopiedBeforeToken(true);
    window.setTimeout(() => setCopiedBeforeToken(false), 2200);
  };

  return (
    <Modal
      open={open}
      title="Vincular Nova TV Box"
      subtitle="Ative em segundos na própria TV Box (sem PC) ou pelo NewLauncher Installer Windows."
      onClose={onClose}
      size="lg"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {customers && onSelectCustomerId && onGenerate ? (
          <div className="nl-filter-bar" style={{ padding: 0 }}>
            <div className="nl-field" style={{ flex: '1 1 240px' }}>
              <label htmlFor="enroll-modal-customer" className="nl-label">
                Selecione o Cliente
              </label>
              <select
                id="enroll-modal-customer"
                className="nl-select"
                value={selectedCustomerId || ''}
                onChange={(e) => onSelectCustomerId(e.target.value)}
              >
                <option value="">Escolha um cliente...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="nl-btn nl-btn-primary"
              disabled={!selectedCustomerId || generating}
              aria-busy={generating}
              onClick={onGenerate}
            >
              <KeyRound size={15} aria-hidden="true" />
              {generating ? 'Gerando...' : tokenInfo ? 'Gerar Novo Código' : 'Gerar Código de Ativação'}
            </button>
          </div>
        ) : null}

        {error ? (
          <div className="nl-banner nl-banner-danger" role="alert">
            {error}
          </div>
        ) : null}

        {tokenInfo ? (
          <EnrollmentTokenDetails
            tokenInfo={tokenInfo}
            customerName={customerName}
            installKit={installKit}
          />
        ) : (
          <>
            {installKit?.downloader_short_code ? (
              <div className="nl-v51-downloader-card" data-testid="enrollment-downloader-card">
                <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <div className="nl-row" style={{ gap: 8 }}>
                    <Hash size={17} aria-hidden="true" style={{ color: '#38bdf8', flexShrink: 0 }} />
                    <strong style={{ fontSize: 14.5, color: '#f0f9ff' }}>
                      Código Numérico do Downloader
                    </strong>
                  </div>
                  <StatusBadge tone="primary">NewLauncher v{installKit.apk_version}</StatusBadge>
                </div>
                <div className="nl-v51-downloader-code-row">
                  <div
                    data-testid="enrollment-downloader-code"
                    className="nl-mono nl-tabular nl-v51-downloader-code"
                  >
                    {installKit.downloader_short_code}
                  </div>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-whatsapp"
                    style={{ width: 'auto', minHeight: 44 }}
                    data-testid="enrollment-copy-whatsapp-btn"
                    onClick={() => void handleCopyBeforeToken()}
                  >
                    {copiedBeforeToken ? (
                      <>
                        <Check size={15} aria-hidden="true" /> Copiado!
                      </>
                    ) : (
                      <>
                        <MessageCircle size={15} aria-hidden="true" /> Copiar instruções pro WhatsApp
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : null}
            <div className="nl-banner nl-banner-info">
              Selecione o cliente acima e clique em <strong>Gerar Código de Ativação</strong> para obter o código rápido de 6 números sem letras (ex.: <code className="nl-mono">482915</code>) e o link do APK v5.1.0.
            </div>
          </>
        )}

        <div className="nl-modal-actions">
          <button type="button" className="nl-btn nl-btn-secondary" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </Modal>
  );
};
