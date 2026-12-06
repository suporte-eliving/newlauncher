import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Hash,
  Laptop,
  Link2,
  MessageCircle,
  ShieldCheck,
  Tv,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type { InstallKitResponse } from '../types/api';
import { buildWhatsappShareUrl, copyTextToClipboard } from '../utils/format';
import { Modal, StatusBadge } from './ui';

export interface CustomerQuickLinkModalProps {
  open: boolean;
  onClose: () => void;
  customerId?: string | null;
  customerName: string;
  customerPhone?: string | null;
  quickInstallCode: string;
  quickInstallUrl: string;
  directApkUrl?: string | null;
  shortApkUrl?: string | null;
  isNewlyCreated?: boolean;
  onOpenAdvancedToken?: () => void;
}

export const CustomerQuickLinkModal: React.FC<CustomerQuickLinkModalProps> = ({
  open,
  onClose,
  customerId,
  customerName,
  customerPhone,
  quickInstallCode,
  quickInstallUrl,
  directApkUrl,
  shortApkUrl,
  isNewlyCreated = false,
  onOpenAdvancedToken,
}) => {
  const [deviceTab, setDeviceTab] = useState<'tvbox' | 'firestick'>('tvbox');
  const [copiedField, setCopiedField] = useState<
    | 'url'
    | 'direct'
    | 'code'
    | 'downloader'
    | 'whatsapp'
    | 'firevpn_page'
    | 'firevpn_apk'
    | 'firevpn_downloader'
    | 'firevpn_whatsapp'
    | null
  >(null);
  const [installKit, setInstallKit] = useState<InstallKitResponse | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setDeviceTab('tvbox');
      return;
    }
    let active = true;
    void apiClient
      .getInstallKit('partner', customerId || undefined)
      .then((kit) => {
        if (active) setInstallKit(kit);
      })
      .catch(() => {
        // fallback silencioso
      });
    return () => {
      active = false;
    };
  }, [open, customerId]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const firstName = customerName.trim().split(/\s+/)[0] || 'cliente';
  const resolvedDirectApkUrl =
    (directApkUrl || '').trim() ||
    (quickInstallCode ? `https://nossacidade.site/b/${quickInstallCode}` : 'https://nossacidade.site/tv');
  const resolvedPendriveApkUrl = (shortApkUrl || '').trim() || 'https://nossacidade.site/tv';
  const displayShortDirect = resolvedDirectApkUrl.replace(/^https?:\/\//i, '');
  const downloaderShortCode = (installKit?.downloader_short_code || '').trim() || null;
  const fireVpnDownloaderCode = (installKit?.firevpn_downloader_code || '').trim() || null;
  const fireVpnPageUrl =
    (installKit?.firevpn_page_url || '').trim() || 'https://nossacidade.site/firevpn';
  const fireVpnApkUrl =
    (installKit?.firevpn_apk_url || '').trim() || 'https://nossacidade.site/firevpn-apk';
  const fireVpnVersion = (installKit?.firevpn_version || '').trim() || '1.0.0';

  const whatsappMessage = [
    `Olá, ${firstName}! Sua TV já está pronta para instalar.`,
    '',
    'Siga estes 3 passos simples na sua TV Box:',
    downloaderShortCode
      ? `1. Abra o app Downloader na TV Box e digite o código ${downloaderShortCode} (ou acesse: ${quickInstallUrl})`
      : `1. Abra o Google na TV Box e digite: ${quickInstallUrl} (ou no Downloader: ${displayShortDirect})`,
    '2. Baixe e instale o NewLauncher.',
    `3. Abra o NewLauncher e digite seu código: ${quickInstallCode}`,
    '',
    'Depois é só clicar em TV para baixar e abrir seus canais sozinho, ou em Limpar TV para deixar a TV Box rápida.',
  ].join('\n');

  const fireStickWhatsappMessage =
    installKit?.firevpn_whatsapp_template && installKit.firevpn_whatsapp_template.trim()
      ? installKit.firevpn_whatsapp_template.replace(/\[CODIGO_DO_CLIENTE\]/g, quickInstallCode)
      : [
          `Olá, ${firstName}! Para instalar o NewLauncher Fire VPN no seu Amazon Fire TV Stick (sem mudar a tela da Amazon):`,
          '',
          '1. Abra o app Downloader no Fire TV Stick',
          fireVpnDownloaderCode
            ? `2. Digite o código ${fireVpnDownloaderCode} (ou o endereço ${fireVpnApkUrl.replace(/^https?:\/\//i, '')}) e aperte Go`
            : `2. Digite o endereço ${fireVpnApkUrl.replace(/^https?:\/\//i, '')} e aperte Go`,
          '3. Instale e abra o NewLauncher Fire VPN',
          `4. Digite seu código de ativação: ${quickInstallCode}`,
          '',
          `Guia completo: ${fireVpnPageUrl}`,
        ].join('\n');

  const whatsappHref = buildWhatsappShareUrl(customerPhone, whatsappMessage);
  const fireStickWhatsappHref = buildWhatsappShareUrl(customerPhone, fireStickWhatsappMessage);

  const handleCopy = (
    value: string,
    field:
      | 'url'
      | 'direct'
      | 'code'
      | 'downloader'
      | 'whatsapp'
      | 'firevpn_page'
      | 'firevpn_apk'
      | 'firevpn_downloader'
      | 'firevpn_whatsapp',
  ) => {
    void copyTextToClipboard(value);
    setCopiedField(field);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedField((prev) => (prev === field ? null : prev));
    }, 2400);
  };

  return (
    <Modal
      open={open}
      title={
        isNewlyCreated
          ? 'Cliente cadastrado! Mande este link para ele'
          : 'Link de Instalação do Cliente'
      }
      subtitle={
        customerName
          ? `Envie para ${customerName} instalar na TV Box em 3 passos, sem computador.`
          : 'Envie para o cliente instalar na TV Box em 3 passos, sem computador.'
      }
      size="md"
      onClose={onClose}
    >
      <div
        data-testid="customer-quick-link-modal"
        style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
      >
        {/* Abas TV Box (Com Launcher) vs Fire TV Stick (Só VPN) */}
        <div
          role="tablist"
          aria-label="Escolha o tipo de aparelho do cliente"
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
            aria-label="Instruções rápidas para Amazon Fire TV Stick"
            data-testid="customer-firestick-panel"
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 12,
                background:
                  'linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(14, 165, 233, 0.16))',
                border: '1px solid rgba(52, 211, 153, 0.42)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 14, color: '#ecfdf5' }}>
                  NewLauncher Fire VPN v{fireVpnVersion} (Fire TV Stick)
                </strong>
                <StatusBadge tone="success">Sem Launcher</StatusBadge>
              </div>
              <span style={{ fontSize: 12.5, lineHeight: 1.5, color: '#d1fae5' }}>
                Mantém a tela original da Amazon intacta e ativa a VPN Própria somente para o App
                de TV, mantendo YouTube, Netflix e Prime Video em conexão direta.
              </span>
            </div>

            {fireVpnDownloaderCode ? (
              <div className="nl-v51-downloader-card" data-testid="firestick-downloader-card">
                <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <div className="nl-row" style={{ gap: 6 }}>
                    <Hash size={15} aria-hidden="true" style={{ color: '#38bdf8' }} />
                    <strong style={{ fontSize: 13.5, color: '#f0f9ff' }}>
                      Código Numérico Downloader (Fire VPN)
                    </strong>
                  </div>
                  <StatusBadge tone="primary">Mais fácil no Fire Stick</StatusBadge>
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
                    {copiedField === 'firevpn_downloader' ? (
                      <>
                        <Check size={13} aria-hidden="true" /> Número Copiado!
                      </>
                    ) : (
                      <>
                        <Copy size={13} aria-hidden="true" /> Copiar Número
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : null}

            <div className="nl-subcard" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 12, color: 'var(--nl-text-muted)' }}>
                    Endereço direto no Downloader (APK)
                  </span>
                  <strong
                    data-testid="firestick-apk-url"
                    className="nl-mono"
                    style={{ fontSize: 14, color: '#7dd3fc', wordBreak: 'break-all' }}
                  >
                    {fireVpnApkUrl.replace(/^https?:\/\//i, '')}
                  </strong>
                </div>
                <div className="nl-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    onClick={() => handleCopy(fireVpnApkUrl, 'firevpn_apk')}
                  >
                    {copiedField === 'firevpn_apk' ? (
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
                    <Download size={13} aria-hidden="true" /> Baixar
                  </a>
                </div>
              </div>

              <div
                className="nl-between"
                style={{
                  gap: 8,
                  flexWrap: 'wrap',
                  paddingTop: 10,
                  borderTop: '1px solid var(--nl-border)',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 12, color: 'var(--nl-text-muted)' }}>
                    Página oficial Fire VPN
                  </span>
                  <strong
                    data-testid="firestick-page-url"
                    className="nl-mono"
                    style={{ fontSize: 13.5, color: '#6ee7b7', wordBreak: 'break-all' }}
                  >
                    {fireVpnPageUrl.replace(/^https?:\/\//i, '')}
                  </strong>
                </div>
                <div className="nl-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    onClick={() => handleCopy(fireVpnPageUrl, 'firevpn_page')}
                  >
                    {copiedField === 'firevpn_page' ? (
                      <>
                        <Check size={13} aria-hidden="true" /> Copiado!
                      </>
                    ) : (
                      <>
                        <Copy size={13} aria-hidden="true" /> Copiar Link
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
                    fontSize: 'clamp(1.5rem, 6.5vw, 1.75rem)',
                    fontWeight: 800,
                    letterSpacing: '0.16em',
                    color: 'var(--nl-text)',
                    userSelect: 'all',
                  }}
                >
                  {quickInstallCode}
                </span>
              </div>
              <button
                type="button"
                className="nl-btn nl-btn-secondary nl-btn-sm"
                onClick={() => handleCopy(quickInstallCode, 'code')}
              >
                {copiedField === 'code' ? (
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

            <a
              href={fireStickWhatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="firestick-whatsapp-link-btn"
              className="nl-btn nl-btn-whatsapp"
            >
              <MessageCircle size={19} aria-hidden="true" />
              <span>Enviar Fire Stick no WhatsApp do Cliente</span>
            </a>

            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              style={{ width: '100%' }}
              data-testid="firestick-copy-whatsapp-btn"
              onClick={() => handleCopy(fireStickWhatsappMessage, 'firevpn_whatsapp')}
            >
              {copiedField === 'firevpn_whatsapp' ? (
                <>
                  <Check size={15} aria-hidden="true" /> Instruções Fire Stick copiadas!
                </>
              ) : (
                <>
                  <Copy size={15} aria-hidden="true" /> Copiar instruções Fire Stick pro WhatsApp
                </>
              )}
            </button>

            <span className="sr-only" aria-live="polite">
              {copiedField ? 'Copiado para a área de transferência.' : ''}
            </span>
          </div>
        ) : (
          <>
        {/* Guia visual compacto */}
        <div
          style={{
            borderRadius: 12,
            overflow: 'hidden',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            background: '#09090b',
          }}
        >
          <img
            src="/guides/guide-step2-customer-link.jpg"
            alt="Envie o link curto para seu cliente pelo WhatsApp"
            style={{
              width: '100%',
              maxHeight: 170,
              objectFit: 'cover',
              display: 'block',
            }}
          />
        </div>

        {/* Card Gigante v5.1.0: Código Numérico do Downloader */}
        {downloaderShortCode ? (
          <div className="nl-v51-downloader-card" data-testid="customer-downloader-card">
            <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <div className="nl-row" style={{ gap: 6 }}>
                <Hash size={15} aria-hidden="true" style={{ color: '#38bdf8' }} />
                <strong style={{ fontSize: 13.5, color: '#f0f9ff' }}>
                  Código Numérico do Downloader
                </strong>
              </div>
              <StatusBadge tone="primary">Mais fácil no controle</StatusBadge>
            </div>
            <div className="nl-v51-downloader-code-row">
              <span
                data-testid="enrollment-downloader-code"
                className="nl-mono nl-tabular nl-v51-downloader-code"
              >
                {downloaderShortCode}
              </span>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-primary"
                onClick={() => handleCopy(downloaderShortCode, 'downloader')}
              >
                {copiedField === 'downloader' ? (
                  <>
                    <Check size={13} aria-hidden="true" /> Número Copiado!
                  </>
                ) : (
                  <>
                    <Copy size={13} aria-hidden="true" /> Copiar Número
                  </>
                )}
              </button>
            </div>
            <span className="nl-helper" style={{ fontSize: 12, color: '#bae6fd' }}>
              Peça para abrir o Downloader na TV, digitar <strong>{downloaderShortCode}</strong> e
              apertar Go.
            </span>
          </div>
        ) : null}

        {/* Link Curto em Destaque */}
        <div
          style={{
            padding: '14px 16px',
            borderRadius: 12,
            background:
              'linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(12, 92, 171, 0.18))',
            border: '1px solid rgba(52, 211, 153, 0.42)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12.5,
              fontWeight: 700,
              color: '#a7f3d0',
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
            }}
          >
            <Link2 size={14} aria-hidden="true" />
            Link pronto para o cliente
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(9, 9, 11, 0.78)',
              border: '1px solid rgba(255, 255, 255, 0.16)',
            }}
          >
            <span
              data-testid="customer-quick-link-url"
              className="nl-mono"
              style={{
                fontSize: 16,
                fontWeight: 700,
                color: '#ffffff',
                userSelect: 'all',
                wordBreak: 'break-all',
              }}
            >
              {quickInstallUrl}
            </span>

            <button
              type="button"
              className="nl-btn nl-btn-primary nl-btn-sm"
              onClick={() => handleCopy(quickInstallUrl, 'url')}
            >
              {copiedField === 'url' ? (
                <>
                  <Check size={14} aria-hidden="true" /> Link Copiado!
                </>
              ) : (
                <>
                  <Copy size={14} aria-hidden="true" /> Copiar Link
                </>
              )}
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
              fontSize: 12.5,
              color: '#d1fae5',
            }}
          >
            <span>
              Download direto p/ Downloader:{' '}
              <strong data-testid="customer-direct-apk-url" className="nl-mono" style={{ color: '#ffffff' }}>
                {displayShortDirect}
              </strong>
            </span>
            <button
              type="button"
              className="nl-btn nl-btn-secondary nl-btn-sm"
              onClick={() => handleCopy(resolvedDirectApkUrl, 'direct')}
            >
              {copiedField === 'direct' ? (
                <>
                  <Check size={12} aria-hidden="true" /> Copiado!
                </>
              ) : (
                <>
                  <Copy size={12} aria-hidden="true" /> Copiar Downloader
                </>
              )}
            </button>
          </div>
        </div>

        {/* Opção 2: Baixar APK para Pendrive + Explicação de ID único e IP */}
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 12,
            background: 'rgba(12, 92, 171, 0.14)',
            border: '1px solid rgba(56, 189, 248, 0.32)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <strong style={{ fontSize: 13.5, color: '#f4f4f5' }}>
                Prefere instalar usando Pendrive?
              </strong>
              <span style={{ fontSize: 12.5, color: '#cbd5e1' }}>
                Link curto universal: <strong className="nl-mono">nossacidade.site/tv</strong>
              </span>
            </div>
            <a
              href={resolvedPendriveApkUrl}
              download
              data-testid="customer-pendrive-apk-btn"
              className="nl-btn nl-btn-primary nl-btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <Download size={14} aria-hidden="true" /> Baixar APK p/ Pendrive
            </a>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              fontSize: 12,
              lineHeight: 1.45,
              color: '#bae6fd',
            }}
          >
            <ShieldCheck size={15} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              Mesmo usando o mesmo APK do pendrive em vários clientes, ao digitar o código{' '}
              <strong className="nl-mono">{quickInstallCode}</strong> cada TV Box recebe seu próprio{' '}
              <strong>ID único</strong> e envia o <strong>IP real</strong> para o seu painel.
            </span>
          </div>
        </div>

        {/* Código de 6 dígitos em Destaque */}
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
              Código de Ativação na TV
            </span>
            <span
              data-testid="customer-quick-link-code"
              className="nl-mono nl-tabular"
              style={{
                fontSize: 'clamp(1.5rem, 6.5vw, 1.75rem)',
                fontWeight: 800,
                letterSpacing: '0.16em',
                color: 'var(--nl-text)',
                userSelect: 'all',
              }}
            >
              {quickInstallCode}
            </span>
          </div>

          <button
            type="button"
            className="nl-btn nl-btn-secondary nl-btn-sm"
            onClick={() => handleCopy(quickInstallCode, 'code')}
          >
            {copiedField === 'code' ? (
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

        <span className="sr-only" aria-live="polite">
          {copiedField === 'url'
            ? 'Link do cliente copiado.'
            : copiedField === 'direct'
              ? 'Link direto do Downloader copiado.'
              : copiedField === 'code'
                ? 'Código de ativação copiado.'
                : copiedField === 'downloader'
                  ? 'Código numérico do Downloader copiado.'
                  : copiedField === 'whatsapp'
                    ? 'Instruções para o WhatsApp copiadas.'
                    : ''}
        </span>

        {/* CTA Gigante do WhatsApp + Copiar instruções prontas */}
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="customer-quick-link-whatsapp-btn"
          className="nl-btn nl-btn-whatsapp"
        >
          <MessageCircle size={19} aria-hidden="true" />
          <span>Enviar no WhatsApp do Cliente</span>
        </a>

        <button
          type="button"
          className="nl-btn nl-btn-secondary"
          style={{ width: '100%' }}
          data-testid="enrollment-copy-whatsapp-btn"
          onClick={() => handleCopy(whatsappMessage, 'whatsapp')}
        >
          {copiedField === 'whatsapp' ? (
            <>
              <Check size={15} aria-hidden="true" /> Instruções copiadas para o WhatsApp!
            </>
          ) : (
            <>
              <Copy size={15} aria-hidden="true" /> Copiar instruções pro WhatsApp
            </>
          )}
        </button>
          </>
        )}

        {/* Ações secundárias */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            paddingTop: 8,
            borderTop: '1px solid var(--nl-border)',
          }}
        >
          <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <a
              href={quickInstallUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="nl-btn nl-btn-secondary nl-btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={14} aria-hidden="true" />
              Ver página do cliente
            </a>

            {onOpenAdvancedToken ? (
              <button
                type="button"
                className="nl-btn-link"
                onClick={onOpenAdvancedToken}
              >
                <Laptop size={13} aria-hidden="true" />
                Precisa do código técnico para PC?
              </button>
            ) : null}
          </div>

          <button type="button" className="nl-btn nl-btn-secondary nl-btn-sm" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default CustomerQuickLinkModal;
