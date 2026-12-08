import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  Hash,
  LifeBuoy,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tv,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import {
  DEFAULT_APK_DOWNLOAD_URL,
  DEFAULT_FIREVPN_APK_URL,
} from '../../components/EnrollmentActivationModal';
import { PartnerSlugCard } from '../../components/PartnerSlugCard';
import { QrProvisioningModal } from '../../components/QrProvisioningModal';
import { ErrorBanner, PageHeader, StatusBadge } from '../../components/ui';
import type { CustomerItem, InstallKitResponse } from '../../types/api';
import { copyTextToClipboard } from '../../utils/format';

const PIX_APP_DOWNLOAD_URL = '/api/v1/public/pix-app/download';

const SafeLink: React.FC<{
  to: string;
  className?: string;
  style?: React.CSSProperties;
  target?: string;
  rel?: string;
  children: React.ReactNode;
}> = ({ to, className, style, target, rel, children }) => {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <Link to={to} className={className} style={style} target={target} rel={rel}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} className={className} style={style} target={target} rel={rel}>
      {children}
    </a>
  );
};

type CopiedKey =
  | 'tvbox_code'
  | 'tvbox_url'
  | 'firevpn_code'
  | 'firevpn_url'
  | 'pix_url'
  | null;

export const PartnerDownloadsPage: React.FC = () => {
  const { user } = useAuth();
  const [installKit, setInstallKit] = useState<InstallKitResponse | null>(null);
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<CopiedKey>(null);
  const copyTimerRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [kitRes, customersRes] = await Promise.all([
        apiClient.getInstallKit('partner').catch(() => null),
        apiClient.getPartnerCustomers().catch(() => []),
      ]);
      if (kitRes) setInstallKit(kitRes);
      setCustomers(customersRes);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível atualizar os dados de download agora.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const handleCopy = async (value: string, key: Exclude<CopiedKey, null>) => {
    const ok = await copyTextToClipboard(value);
    if (!ok) return;
    setCopiedKey(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2400);
  };

  const tvBoxVersion = (installKit?.apk_version || '').trim() || '5.1.0';
  const tvBoxShortUrl = (installKit?.short_url || '').trim() || DEFAULT_APK_DOWNLOAD_URL;
  const tvBoxApkDownloadUrl =
    (installKit?.apk_download_url || '').trim() || tvBoxShortUrl || DEFAULT_APK_DOWNLOAD_URL;
  const tvBoxDownloaderCode = (installKit?.downloader_short_code || '').trim() || null;

  const fireVpnVersion = (installKit?.firevpn_version || '').trim() || '1.0.0';
  const fireVpnApkUrl = (installKit?.firevpn_apk_url || '').trim() || DEFAULT_FIREVPN_APK_URL;
  const fireVpnDownloaderCode = (installKit?.firevpn_downloader_code || '').trim() || null;

  const pixPublicPageUrl =
    typeof window !== 'undefined' &&
    window.location?.origin &&
    /^https?:\/\//i.test(window.location.origin)
      ? `${window.location.origin.replace(/\/+$/, '')}/pix`
      : '/pix';

  const stripProtocol = (url: string) => url.replace(/^https?:\/\//i, '');

  return (
    <div
      data-testid="partner-downloads-page"
      style={{ display: 'flex', flexDirection: 'column', gap: 20 }}
    >
      <PageHeader
        title="Downloads"
        subtitle="Baixe os aplicativos oficiais da sua operação, copie os códigos do Downloader e acesse o QR Code de bancada em um só lugar."
        actions={
          <>
            <SafeLink to="/partner/support" className="nl-btn nl-btn-sm nl-btn-ghost">
              <LifeBuoy size={15} aria-hidden="true" /> Precisa de ajuda para instalar?
            </SafeLink>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-secondary"
              disabled={loading}
              onClick={() => void load()}
            >
              <RefreshCw size={14} aria-hidden="true" /> Atualizar
            </button>
          </>
        }
      />

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

      <section aria-label="Aplicativos e ferramentas oficiais para download" className="nl-download-grid">
        {/* 1. NewLauncher TV (TV Box / Android TV) */}
        <article className="nl-card nl-download-card">
          <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="nl-row" style={{ gap: 8 }}>
              <Tv size={18} aria-hidden="true" style={{ color: '#38bdf8', flexShrink: 0 }} />
              <h2 style={{ margin: 0, fontSize: 16 }}>NewLauncher TV</h2>
            </div>
            <StatusBadge tone="primary">TV Box / Android TV · v{tvBoxVersion}</StatusBadge>
          </div>

          <p className="nl-page-subtitle" style={{ margin: 0 }}>
            Instale direto por pendrive ou pelo app Downloader na TV Box e Android TV.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {tvBoxDownloaderCode ? (
              <div className="nl-link-pill">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <Hash size={14} aria-hidden="true" style={{ color: '#38bdf8', flexShrink: 0 }} />
                  <span style={{ fontSize: 12.5, color: 'var(--nl-text-muted)' }}>Downloader:</span>
                  <strong
                    className="nl-mono nl-tabular"
                    data-testid="downloads-tvbox-downloader-code"
                    style={{ fontSize: 15, letterSpacing: '0.08em', color: 'var(--nl-text)' }}
                  >
                    {tvBoxDownloaderCode}
                  </strong>
                </div>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  onClick={() => void handleCopy(tvBoxDownloaderCode, 'tvbox_code')}
                >
                  {copiedKey === 'tvbox_code' ? (
                    <>
                      <Check size={13} aria-hidden="true" /> Copiado
                    </>
                  ) : (
                    <>
                      <Copy size={13} aria-hidden="true" /> Copiar código
                    </>
                  )}
                </button>
              </div>
            ) : null}

            <div className="nl-link-pill">
              <span
                className="nl-mono"
                style={{ fontSize: 12.5, color: 'var(--nl-text-muted)', wordBreak: 'break-all' }}
              >
                {stripProtocol(tvBoxShortUrl)}
              </span>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-ghost"
                onClick={() => void handleCopy(tvBoxShortUrl, 'tvbox_url')}
              >
                {copiedKey === 'tvbox_url' ? (
                  <>
                    <Check size={13} aria-hidden="true" /> Copiado
                  </>
                ) : (
                  <>
                    <Copy size={13} aria-hidden="true" /> Copiar link
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
            <a
              href={tvBoxApkDownloadUrl}
              download
              data-testid="downloads-tvbox-apk-btn"
              className="nl-btn nl-btn-primary"
            >
              <Download size={15} aria-hidden="true" /> Baixar APK p/ Pendrive
            </a>
            <SafeLink to="/partner/installations" className="nl-btn nl-btn-secondary">
              Instalar na TV Box <ArrowRight size={14} aria-hidden="true" />
            </SafeLink>
          </div>
        </article>

        {/* 2. Fire TV Stick (Fire VPN — Só VPN) */}
        <article className="nl-card nl-download-card">
          <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="nl-row" style={{ gap: 8 }}>
              <ShieldCheck size={18} aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
              <h2 style={{ margin: 0, fontSize: 16 }}>Fire TV Stick (Fire VPN)</h2>
            </div>
            <StatusBadge tone="success">Só VPN · v{fireVpnVersion}</StatusBadge>
          </div>

          <p className="nl-page-subtitle" style={{ margin: 0 }}>
            Mantém a tela original da Amazon intacta e protege apenas o App de TV.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {fireVpnDownloaderCode ? (
              <div className="nl-link-pill">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <Hash size={14} aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                  <span style={{ fontSize: 12.5, color: 'var(--nl-text-muted)' }}>Downloader:</span>
                  <strong
                    className="nl-mono nl-tabular"
                    data-testid="downloads-firevpn-downloader-code"
                    style={{ fontSize: 15, letterSpacing: '0.08em', color: 'var(--nl-text)' }}
                  >
                    {fireVpnDownloaderCode}
                  </strong>
                </div>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  onClick={() => void handleCopy(fireVpnDownloaderCode, 'firevpn_code')}
                >
                  {copiedKey === 'firevpn_code' ? (
                    <>
                      <Check size={13} aria-hidden="true" /> Copiado
                    </>
                  ) : (
                    <>
                      <Copy size={13} aria-hidden="true" /> Copiar código
                    </>
                  )}
                </button>
              </div>
            ) : null}

            <div className="nl-link-pill">
              <span
                className="nl-mono"
                style={{ fontSize: 12.5, color: 'var(--nl-text-muted)', wordBreak: 'break-all' }}
              >
                {stripProtocol(fireVpnApkUrl)}
              </span>
              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-ghost"
                onClick={() => void handleCopy(fireVpnApkUrl, 'firevpn_url')}
              >
                {copiedKey === 'firevpn_url' ? (
                  <>
                    <Check size={13} aria-hidden="true" /> Copiado
                  </>
                ) : (
                  <>
                    <Copy size={13} aria-hidden="true" /> Copiar link
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
            <a
              href={fireVpnApkUrl}
              download
              data-testid="downloads-firevpn-apk-btn"
              className="nl-btn nl-btn-primary"
            >
              <Download size={15} aria-hidden="true" /> Baixar APK Fire VPN
            </a>
            <SafeLink
              to="/firevpn"
              target="_blank"
              rel="noopener noreferrer"
              className="nl-btn nl-btn-secondary"
            >
              <ExternalLink size={14} aria-hidden="true" /> Abrir página Fire VPN
            </SafeLink>
          </div>
        </article>

        {/* 3. QR Code de Bancada (Instalação Rápida em Lote) */}
        <article className="nl-card nl-download-card">
          <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="nl-row" style={{ gap: 8 }}>
              <QrCode size={18} aria-hidden="true" style={{ color: '#a78bfa', flexShrink: 0 }} />
              <h2 style={{ margin: 0, fontSize: 16 }}>QR Code de Bancada</h2>
            </div>
            <StatusBadge tone="neutral">Instalação em Lote</StatusBadge>
          </div>

          <p className="nl-page-subtitle" style={{ margin: 0 }}>
            Prepare várias TV Boxes na bancada lendo um único QR Code na câmera/setup.
          </p>

          <p className="nl-helper" style={{ margin: 0 }}>
            Você pode pré-vincular um cliente específico e incluir o Wi-Fi da bancada direto no QR Code.
          </p>

          <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
            <button
              type="button"
              className="nl-btn nl-btn-primary"
              data-testid="downloads-open-qr-provisioning-btn"
              onClick={() => setQrModalOpen(true)}
            >
              <QrCode size={15} aria-hidden="true" /> Abrir QR de Bancada
            </button>
          </div>
        </article>

        {/* 4. App NL PIX (Baixa Automática no Celular) */}
        <article className="nl-card nl-download-card">
          <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="nl-row" style={{ gap: 8 }}>
              <Smartphone size={18} aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
              <h2 style={{ margin: 0, fontSize: 16 }}>App NL PIX</h2>
            </div>
            <StatusBadge tone="success">Baixa Automática · Taxa R$ 0,00</StatusBadge>
          </div>

          <p className="nl-page-subtitle" style={{ margin: 0 }}>
            Receba notificações do banco no celular Android para renovar e liberar a TV sozinho.
          </p>

          <div className="nl-link-pill">
            <span
              className="nl-mono"
              style={{ fontSize: 12.5, color: 'var(--nl-text-muted)', wordBreak: 'break-all' }}
            >
              {stripProtocol(pixPublicPageUrl)}
            </span>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-ghost"
              onClick={() => void handleCopy(pixPublicPageUrl, 'pix_url')}
            >
              {copiedKey === 'pix_url' ? (
                <>
                  <Check size={13} aria-hidden="true" /> Copiado
                </>
              ) : (
                <>
                  <Copy size={13} aria-hidden="true" /> Copiar link
                </>
              )}
            </button>
          </div>

          <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
            <a
              href={PIX_APP_DOWNLOAD_URL}
              download
              data-testid="downloads-pix-app-btn"
              className="nl-btn nl-btn-primary"
            >
              <Download size={15} aria-hidden="true" /> Baixar App NL PIX (.APK)
            </a>
            <SafeLink
              to="/pix"
              target="_blank"
              rel="noreferrer"
              className="nl-btn nl-btn-secondary"
            >
              <ExternalLink size={14} aria-hidden="true" /> Abrir página /pix
            </SafeLink>
            <SafeLink to="/partner/pix" className="nl-btn nl-btn-ghost">
              Configurar no PIX <ArrowRight size={14} aria-hidden="true" />
            </SafeLink>
          </div>
        </article>
      </section>

      {/* 5. Sua Página de Instalação do Cliente (nossacidade.site/{slug}) */}
      <PartnerSlugCard brandName={user?.brand_name} />

      <span className="sr-only" role="status" aria-live="polite">
        {copiedKey ? 'Copiado para a área de transferência.' : ''}
      </span>

      <QrProvisioningModal
        open={qrModalOpen}
        scope="partner"
        customers={customers}
        onClose={() => setQrModalOpen(false)}
      />
    </div>
  );
};
