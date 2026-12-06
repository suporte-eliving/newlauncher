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
  const [copiedField, setCopiedField] = useState<
    'url' | 'direct' | 'code' | 'downloader' | 'whatsapp' | null
  >(null);
  const [installKit, setInstallKit] = useState<InstallKitResponse | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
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

  const whatsappHref = buildWhatsappShareUrl(customerPhone, whatsappMessage);

  const handleCopy = (
    value: string,
    field: 'url' | 'direct' | 'code' | 'downloader' | 'whatsapp',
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
