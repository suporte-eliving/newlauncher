import React, { useState } from 'react';
import { Check, Copy, ExternalLink, Laptop, Link2, MessageCircle } from 'lucide-react';
import { Modal } from './ui';

export interface CustomerQuickLinkModalProps {
  open: boolean;
  onClose: () => void;
  customerName: string;
  customerPhone?: string | null;
  quickInstallCode: string;
  quickInstallUrl: string;
  isNewlyCreated?: boolean;
  onOpenAdvancedToken?: () => void;
}

function normalizeWhatsappDigits(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length >= 10 && digits.length <= 11 && !digits.startsWith('55')) {
    return `55${digits}`;
  }
  return digits;
}

function copyTextSafe(text: string): void {
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {
      // ignora em contextos sem permissão de clipboard
    });
    return;
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
  } catch {
    // ignora
  }
}

export const CustomerQuickLinkModal: React.FC<CustomerQuickLinkModalProps> = ({
  open,
  onClose,
  customerName,
  customerPhone,
  quickInstallCode,
  quickInstallUrl,
  isNewlyCreated = false,
  onOpenAdvancedToken,
}) => {
  const [copiedField, setCopiedField] = useState<'url' | 'code' | null>(null);

  const firstName = customerName.trim().split(/\s+/)[0] || 'cliente';
  const cleanPhone = normalizeWhatsappDigits(customerPhone);

  const whatsappMessage = [
    `Olá, ${firstName}! Sua TV já está pronta para instalar.`,
    '',
    'Siga estes 3 passos simples na sua TV Box:',
    `1. Abra o Google ou Downloader na TV Box e digite: ${quickInstallUrl}`,
    '2. Clique no botão verde para baixar e instalar o NewLauncher.',
    `3. Abra o NewLauncher e digite seu código: ${quickInstallCode}`,
    '',
    'Depois é só clicar em TV para baixar e abrir seus canais sozinho, ou em Limpar TV para deixar a TV Box rápida.',
  ].join('\n');

  const whatsappHref = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(whatsappMessage)}`
    : `https://wa.me/?text=${encodeURIComponent(whatsappMessage)}`;

  const handleCopy = (value: string, field: 'url' | 'code') => {
    copyTextSafe(value);
    setCopiedField(field);
    window.setTimeout(() => {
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
        </div>

        {/* Código de 6 dígitos em Destaque */}
        <div
          style={{
            padding: '14px 16px',
            borderRadius: 12,
            background: 'rgba(255, 255, 255, 0.03)',
            border: '1px solid rgba(255, 255, 255, 0.11)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12.5, color: '#a1a1aa', fontWeight: 600 }}>
              Código de Ativação na TV
            </span>
            <span
              data-testid="customer-quick-link-code"
              className="nl-mono"
              style={{
                fontSize: 28,
                fontWeight: 800,
                letterSpacing: '0.16em',
                color: '#fafafa',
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

        {/* CTA Gigante do WhatsApp */}
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="customer-quick-link-whatsapp-btn"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            width: '100%',
            minHeight: 54,
            padding: '12px 20px',
            borderRadius: 12,
            background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
            border: '1.5px solid #6ee7b7',
            color: '#ffffff',
            fontSize: 15.5,
            fontWeight: 800,
            textDecoration: 'none',
            boxShadow: '0 10px 26px rgba(16, 185, 129, 0.3)',
          }}
        >
          <MessageCircle size={19} aria-hidden="true" />
          <span>Enviar no WhatsApp do Cliente</span>
        </a>

        {/* Ações secundárias */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            paddingTop: 6,
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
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
                onClick={onOpenAdvancedToken}
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: '6px 8px',
                  color: '#93c5fd',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  textDecoration: 'underline',
                }}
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
