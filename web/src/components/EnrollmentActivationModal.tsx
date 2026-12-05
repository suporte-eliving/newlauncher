import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, ExternalLink, KeyRound, Laptop, Link2, Tv } from 'lucide-react';
import type { CustomerItem, EnrollmentTokenResponse } from '../types/api';
import { copyTextToClipboard, formatDateTime } from '../utils/format';
import { Modal, StatusBadge } from './ui';

export const DEFAULT_APK_DOWNLOAD_URL = 'https://nossacidade.site/tv';

interface EnrollmentTokenDetailsProps {
  tokenInfo: EnrollmentTokenResponse;
  customerName?: string | null;
}

export const EnrollmentTokenDetails: React.FC<EnrollmentTokenDetailsProps> = ({
  tokenInfo,
  customerName,
}) => {
  const [copiedKey, setCopiedKey] = useState<'code' | 'apk' | 'token' | 'quick_url' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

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

  const handleCopy = (value: string, key: 'code' | 'apk' | 'token' | 'quick_url') => {
    void copyTextToClipboard(value);
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2200);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="enrollment-activation-card">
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
            Instale o aplicativo oficial <strong>NewLauncher TV v5.0.0</strong> na TV Box ou Android TV usando o link abaixo.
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
          <EnrollmentTokenDetails tokenInfo={tokenInfo} customerName={customerName} />
        ) : (
          <div className="nl-banner nl-banner-info">
            Selecione o cliente acima e clique em <strong>Gerar Código de Ativação</strong> para obter o código rápido de 6 números sem letras (ex.: <code className="nl-mono">482915</code>) e o link do APK v5.0.0.
          </div>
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
