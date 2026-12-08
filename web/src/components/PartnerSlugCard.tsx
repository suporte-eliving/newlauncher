import React, { useEffect, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { Check, Copy, Edit3, ExternalLink, Globe, QrCode, X } from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client';
import { copyTextToClipboard } from '../utils/format';
import { QrCodeSvg } from './QrCodeSvg';
import { ActionMenu } from './ui';

interface PartnerSlugCardProps {
  initialSlug?: string | null;
  brandName?: string;
}

function normalizeSlugDraft(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, 48);
}

export const PartnerSlugCard: React.FC<PartnerSlugCardProps> = ({ initialSlug, brandName }) => {
  const inRouter = useInRouterContext();
  const [slug, setSlug] = useState(initialSlug ?? '');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initialSlug ?? '');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (initialSlug) {
      setSlug(initialSlug);
      return;
    }
    let cancelled = false;
    apiClient
      .getPartnerSlug()
      .then((res) => {
        if (cancelled) return;
        setSlug(res.slug);
        setDraft((prev) => (prev ? prev : res.slug));
      })
      .catch(() => {
        // fallback silencioso
      });
    return () => {
      cancelled = true;
    };
  }, [initialSlug]);

  useEffect(() => {
    if (!editing && slug) {
      setDraft(slug);
    }
  }, [slug, editing]);

  if (!slug && !editing) return null;

  const displayOrigin =
    typeof window !== 'undefined' &&
    window.location.hostname &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
      ? window.location.origin
      : 'https://nossacidade.site';

  const displayHost = displayOrigin.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const fullUrl = `${displayOrigin.replace(/\/+$/, '')}/${slug}`;

  const handleCopy = async () => {
    const copiedOk = await copyTextToClipboard(fullUrl);
    if (copiedOk) {
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2400);
    }
  };

  const handleSaveSlug = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const cleaned = normalizeSlugDraft(draft).replace(/-+$/, '');
    if (cleaned.length < 3) {
      setFeedback({
        tone: 'err',
        text: 'Informe pelo menos 3 caracteres (letras minúsculas, números e hífen).',
      });
      return;
    }

    setSaving(true);
    try {
      const updated = await apiClient.updatePartnerSlug(cleaned);
      setSlug(updated.slug);
      setDraft(updated.slug);
      setEditing(false);
      setFeedback({
        tone: 'ok',
        text: 'Endereço exclusivo atualizado com sucesso.',
      });
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof ApiClientError ? err.message : 'Não foi possível salvar o link da sua loja.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="nl-card"
      data-testid="partner-slug-card"
      aria-label="Página exclusiva do revendedor"
    >
      <div className="nl-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <Globe size={16} aria-hidden="true" />
            <h2 style={{ margin: 0, fontSize: 15 }}>
              Link da sua Loja{brandName ? ` — ${brandName}` : ''}
            </h2>
          </div>
          <p className="nl-page-subtitle" style={{ margin: 0 }}>
            Envie este link para seus clientes baixarem o app da TV, verem sua marca e renovarem pelo PIX:
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <button type="button" className="nl-btn nl-btn-secondary nl-btn-sm" onClick={() => void handleCopy()}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copied ? 'Copiado' : 'Copiar link'}
          </button>
          {inRouter ? (
            <Link
              to={`/${encodeURIComponent(slug)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="nl-btn nl-btn-primary nl-btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={14} aria-hidden="true" /> Abrir
            </Link>
          ) : (
            <a
              href={`/${encodeURIComponent(slug)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="nl-btn nl-btn-primary nl-btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={14} aria-hidden="true" /> Abrir
            </a>
          )}
          <ActionMenu
            label="Mais"
            ariaLabel="Mais opções do link da loja"
            testId="partner-slug-more-menu"
            items={[
              {
                key: 'qr',
                label: showQr ? 'Ocultar QR Code' : 'QR Code',
                icon: <QrCode size={14} />,
                onClick: () => setShowQr((prev) => !prev),
              },
              {
                key: 'edit-slug',
                label: 'Personalizar slug',
                icon: <Edit3 size={14} />,
                disabled: editing,
                onClick: () => {
                  setDraft(slug);
                  setFeedback(null);
                  setEditing(true);
                },
              },
            ]}
          />
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <button
          type="button"
          className="nl-link-pill"
          title="Clique para copiar o link da sua loja"
          onClick={() => void handleCopy()}
          style={{
            whiteSpace: 'normal',
            overflowWrap: 'anywhere',
            textAlign: 'left',
            padding: '8px 14px',
            borderRadius: 10,
            fontFamily: 'var(--nl-font-mono, monospace)',
            fontSize: 13.5,
          }}
        >
          <span style={{ color: 'var(--nl-text-muted)', fontWeight: 500 }}>
            {displayOrigin.replace(/\/+$/, '')}/
          </span>
          <strong style={{ color: '#34d399' }}>{slug}</strong>
        </button>
      </div>

      {editing ? (
        <form
          onSubmit={handleSaveSlug}
          style={{
            marginTop: 12,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
          }}
        >
          <label htmlFor="partner-custom-slug" className="sr-only">
            Link da sua Loja (Novo slug da página)
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 200px', minWidth: 0 }}>
            <span style={{ fontSize: 13, color: 'var(--nl-text-muted)', whiteSpace: 'nowrap' }}>
              {displayHost}/
            </span>
            <input
              id="partner-custom-slug"
              type="text"
              className="nl-input nl-mono"
              value={draft}
              onChange={(e) => setDraft(normalizeSlugDraft(e.target.value))}
              placeholder="sua-revenda"
              maxLength={48}
              aria-invalid={feedback?.tone === 'err'}
              aria-describedby={feedback ? 'partner-slug-feedback' : undefined}
              style={{ flex: 1, minWidth: 0 }}
            />
          </div>
          <button
            type="submit"
            className="nl-btn nl-btn-success nl-btn-sm"
            disabled={saving}
            aria-busy={saving}
          >
            {saving ? 'Salvando...' : (
              <>
                Salvar link<span className="sr-only"> (Salvar slug)</span>
              </>
            )}
          </button>
          <button
            type="button"
            className="nl-btn nl-btn-secondary nl-btn-sm"
            onClick={() => {
              setEditing(false);
              setDraft(slug);
              setFeedback(null);
            }}
          >
            <X size={14} aria-hidden="true" /> Cancelar
          </button>
        </form>
      ) : null}

      {feedback ? (
        <p
          id="partner-slug-feedback"
          role={feedback.tone === 'err' ? 'alert' : 'status'}
          aria-live={feedback.tone === 'err' ? 'assertive' : 'polite'}
          style={{
            marginTop: 10,
            marginBottom: 0,
            fontSize: 13,
            color: feedback.tone === 'ok' ? '#34d399' : '#fca5a5',
          }}
        >
          {feedback.text}
        </p>
      ) : null}

      <span className="sr-only" aria-live="polite">
        {copied ? 'Link da loja copiado para a área de transferência.' : ''}
      </span>

      {showQr ? (
        <div
          id="partner-slug-qr-panel"
          style={{
            marginTop: 14,
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ background: '#ffffff', padding: 10, borderRadius: 12, display: 'inline-flex' }}>
            <QrCodeSvg value={fullUrl} size={120} label={`QR Code da loja ${brandName || slug}`} />
          </div>
          <div style={{ fontSize: 13, color: 'var(--nl-text-muted)', maxWidth: 360 }}>
            Imprima ou envie este QR Code no WhatsApp para seus clientes abrirem direto{' '}
            <strong style={{ color: 'var(--nl-text)' }}>{fullUrl}</strong> no celular.
          </div>
        </div>
      ) : null}
    </section>
  );
};
