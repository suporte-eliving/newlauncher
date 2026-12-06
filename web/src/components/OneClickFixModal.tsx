import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  MessageCircle,
  RefreshCw,
  Wrench,
  Zap,
} from 'lucide-react';
import type { DeviceItem, OneClickFixResponse } from '../types/api';
import { buildWhatsappShareUrl, copyTextToClipboard } from '../utils/format';
import { ErrorBanner, Modal, StatusBadge } from './ui';

export interface OneClickFixModalProps {
  open: boolean;
  device: DeviceItem | null;
  result: OneClickFixResponse | null;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
  onRetryWithUpdate?: () => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
}

export const OneClickFixModal: React.FC<OneClickFixModalProps> = ({
  open,
  device,
  result,
  loading = false,
  error = null,
  onClose,
  onRetryWithUpdate,
  onRetry,
}) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setCopied(false);
    }
  }, [open]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const deviceLabel =
    result?.device_alias || device?.alias || device?.model || 'TV Box do cliente';
  const customerLabel = result?.customer_name || device?.customer_name || null;
  const whatsappMessage = (result?.whatsapp_message || '').trim();
  const whatsappHref = whatsappMessage
    ? buildWhatsappShareUrl(result?.customer_phone, whatsappMessage)
    : '';

  const handleCopyMessage = async () => {
    if (!whatsappMessage) return;
    await copyTextToClipboard(whatsappMessage);
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
    }, 2400);
  };

  return (
    <Modal
      open={open}
      size="md"
      title={`Consertar TV — ${deviceLabel}`}
      subtitle={
        customerLabel
          ? `Reparo inteligente em 1 clique para ${customerLabel}.`
          : 'Reparo inteligente em 1 clique para deixar a TV Box rápida e estável.'
      }
      onClose={onClose}
    >
      <div
        data-testid="one-click-fix-modal"
        className="nl-v51-fix-wrap"
        aria-busy={loading}
      >
        {loading ? (
          <div
            className="nl-banner nl-banner-info"
            role="status"
            aria-live="polite"
            data-testid="one-click-fix-loading"
          >
            <RefreshCw size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Aplicando reparo automático na TV Box...</strong>
              <div className="nl-helper" style={{ marginTop: 4, color: '#dbeafe' }}>
                Verificando limpeza, proteção de conexão e diagnóstico ao vivo sem apagar o login do
                cliente.
              </div>
            </div>
          </div>
        ) : null}

        {error ? <ErrorBanner message={error} onRetry={onRetry ? () => void onRetry() : undefined} /> : null}

        {!loading && result ? (
          <>
            <div className="nl-banner nl-banner-success" role="status" aria-live="polite">
              <CheckCircle2 size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>Reparo enviado com sucesso para a TV Box!</strong>
                <div style={{ marginTop: 3, fontSize: 13 }}>
                  {result.fast_poll_active
                    ? 'A TV entrou em modo de resposta rápida para aplicar tudo em poucos segundos.'
                    : 'Os comandos foram enfileirados e serão aplicados automaticamente na TV.'}
                </div>
              </div>
            </div>

            {result.help_requests_moved_to_in_progress > 0 ? (
              <div className="nl-row" style={{ gap: 8 }}>
                <StatusBadge tone="primary">
                  <Wrench size={12} aria-hidden="true" />
                  {result.help_requests_moved_to_in_progress} pedido(s) de ajuda em atendimento
                </StatusBadge>
                {result.fast_poll_active ? (
                  <StatusBadge tone="success">
                    <Zap size={12} aria-hidden="true" /> Resposta rápida ativa
                  </StatusBadge>
                ) : null}
              </div>
            ) : null}

            {/* Checklist do que foi executado */}
            <section className="nl-v51-fix-section" aria-label="Resumo das correções enviadas">
              <h3 className="nl-v51-section-title">O que foi feito agora</h3>
              {result.actions_summary.length > 0 ? (
                <ul className="nl-v51-checklist" data-testid="one-click-fix-actions-list">
                  {result.actions_summary.map((item, idx) => (
                    <li key={`${idx}-${item}`} className="nl-v51-checklist-item">
                      <CheckCircle2
                        size={16}
                        aria-hidden="true"
                        style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }}
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="nl-helper" style={{ margin: 0 }}>
                  A TV Box já estava em ótimo estado e recebeu uma nova verificação completa.
                </p>
              )}

              {result.commands_issued.length > 0 ? (
                <div className="nl-v51-cmd-chips" data-testid="one-click-fix-commands-list">
                  {result.commands_issued.map((cmd) => (
                    <StatusBadge key={cmd.id || cmd.command_type} tone="neutral">
                      <Check size={11} aria-hidden="true" /> {cmd.label}
                    </StatusBadge>
                  ))}
                </div>
              ) : null}
            </section>

            {/* Alerta amigável quando o app da TV está desatualizado */}
            {result.device_version_outdated ? (
              <section
                className="nl-banner nl-banner-warning"
                role="region"
                aria-label="Atualização recomendada do NewLauncher TV"
                data-testid="one-click-fix-outdated-alert"
                style={{ flexDirection: 'column', gap: 10 }}
              >
                <div className="nl-row" style={{ gap: 8, alignItems: 'flex-start' }}>
                  <AlertTriangle
                    size={18}
                    aria-hidden="true"
                    style={{ flexShrink: 0, marginTop: 2 }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong>
                      Versão antiga detectada na TV ({result.current_version ? `v${result.current_version}` : 'anterior'} → v
                      {result.latest_version})
                    </strong>
                    <div style={{ marginTop: 3, fontSize: 13 }}>
                      Atualizar para a versão v{result.latest_version} deixa a TV Box ainda mais
                      estável e rápida. Você pode enviar a atualização agora em 1 clique.
                    </div>
                  </div>
                </div>
                {onRetryWithUpdate ? (
                  <div className="nl-row" style={{ justifyContent: 'flex-start' }}>
                    <button
                      type="button"
                      className="nl-btn nl-btn-sm nl-btn-warning"
                      data-testid="one-click-fix-update-launcher-btn"
                      onClick={() => void onRetryWithUpdate()}
                    >
                      <Download size={14} aria-hidden="true" />
                      Atualizar NewLauncher para v{result.latest_version} agora
                    </button>
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* Mensagem pronta para WhatsApp */}
            {whatsappMessage ? (
              <section className="nl-v51-fix-section" aria-label="Mensagem pronta para o cliente">
                <div className="nl-between" style={{ gap: 8 }}>
                  <h3 className="nl-v51-section-title">Mensagem pronta para o cliente</h3>
                  <button
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    data-testid="one-click-fix-copy-btn"
                    onClick={() => void handleCopyMessage()}
                  >
                    {copied ? (
                      <>
                        <Check size={14} aria-hidden="true" /> Mensagem Copiada!
                      </>
                    ) : (
                      <>
                        <Copy size={14} aria-hidden="true" /> Copiar Mensagem
                      </>
                    )}
                  </button>
                </div>

                <div
                  className="nl-v51-whatsapp-preview"
                  data-testid="one-click-fix-whatsapp-preview"
                >
                  {whatsappMessage}
                </div>

                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="nl-btn nl-btn-whatsapp"
                  data-testid="one-click-fix-whatsapp-btn"
                >
                  <MessageCircle size={19} aria-hidden="true" />
                  <span>Enviar no WhatsApp</span>
                </a>
              </section>
            ) : null}
          </>
        ) : null}

        <span className="sr-only" aria-live="polite">
          {copied ? 'Mensagem copiada para a área de transferência.' : ''}
        </span>

        <div
          className="nl-modal-actions"
          style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 12 }}
        >
          <button
            type="button"
            className="nl-btn nl-btn-secondary"
            data-testid="one-click-fix-close-btn"
            onClick={onClose}
          >
            Fechar
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default OneClickFixModal;
