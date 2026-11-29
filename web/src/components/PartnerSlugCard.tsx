import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Edit3, ExternalLink, Globe, QrCode, X } from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client';
import { QrCodeSvg } from './QrCodeSvg';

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
  const [slug, setSlug] = useState(initialSlug ?? '');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initialSlug ?? '');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (initialSlug) {
      setSlug(initialSlug);
      if (!editing) setDraft(initialSlug);
      return;
    }
    let cancelled = false;
    apiClient
      .getPartnerSlug()
      .then((res) => {
        if (cancelled) return;
        setSlug(res.slug);
        setDraft(res.slug);
      })
      .catch(() => {
        // fallback silencioso
      });
    return () => {
      cancelled = true;
    };
  }, [initialSlug, editing]);

  if (!slug && !editing) return null;

  const displayOrigin =
    typeof window !== 'undefined' &&
    window.location.hostname &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
      ? window.location.origin
      : 'https://nossacidade.site';

  const fullUrl = `${displayOrigin.replace(/\/+$/, '')}/${slug}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      // ignora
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
        text: `Endereço exclusivo atualizado para ${displayOrigin.replace(/\/+$/, '')}/${updated.slug}`,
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

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="nl-btn nl-btn-secondary nl-btn-sm" onClick={() => void handleCopy()}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copied ? 'Link copiado' : 'Copiar link'}
          </button>
          <button
            type="button"
            className="nl-btn nl-btn-secondary nl-btn-sm"
            onClick={() => setShowQr((prev) => !prev)}
          >
            <QrCode size={14} aria-hidden="true" /> {showQr ? 'Ocultar QR' : 'QR Code'}
          </button>
          <Link
            to={`/${encodeURIComponent(slug)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="nl-btn nl-btn-primary nl-btn-sm"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={14} aria-hidden="true" /> Abrir página
          </Link>
          {!editing ? (
            <button
              type="button"
              className="nl-btn nl-btn-secondary nl-btn-sm"
              onClick={() => {
                setDraft(slug);
                setFeedback(null);
                setEditing(true);
              }}
            >
              <Edit3 size={14} aria-hidden="true" /> Personalizar link
              <span className="sr-only"> (Personalizar slug)</span>
            </button>
          ) : null}
        </div>
      </div>

      <div
        style={{
          marginTop: 12,
          padding: '10px 14px',
          borderRadius: 10,
          background: 'rgba(255,255,255,0.03)',
          border: '1px solid rgba(255,255,255,0.1)',
          fontFamily: 'var(--nl-font-mono, monospace)',
          fontSize: 13.5,
          wordBreak: 'break-all',
        }}
      >
        <span style={{ color: '#a1a1aa' }}>{displayOrigin.replace(/\/+$/, '')}/</span>
        <strong style={{ color: '#34d399' }}>{slug}</strong>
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 220 }}>
            <span style={{ fontSize: 13, color: '#a1a1aa', whiteSpace: 'nowrap' }}>
              nossacidade.site/
            </span>
            <input
              id="partner-custom-slug"
              type="text"
              className="nl-input nl-mono"
              value={draft}
              onChange={(e) => setDraft(normalizeSlugDraft(e.target.value))}
              placeholder="sua-revenda"
              maxLength={48}
              style={{ flex: 1 }}
            />
          </div>
          <button type="submit" className="nl-btn nl-btn-success nl-btn-sm" disabled={saving}>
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
          role={feedback.tone === 'err' ? 'alert' : 'status'}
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

      {showQr ? (
        <div
          style={{
            marginTop: 14,
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ background: '#ffffff', padding: 10, borderRadius: 12, display: 'inline-flex' }}>
            <QrCodeSvg value={fullUrl} size={120} />
          </div>
          <div style={{ fontSize: 13, color: '#a1a1aa', maxWidth: 360 }}>
            Imprima ou envie este QR Code no WhatsApp para seus clientes abrirem direto{' '}
            <strong style={{ color: '#f4f4f5' }}>{fullUrl}</strong> no celular.
          </div>
        </div>
      ) : null}
    </section>
  );
};
