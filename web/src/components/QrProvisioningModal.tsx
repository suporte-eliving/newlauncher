import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Printer,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client';
import type {
  CustomerItem,
  DeviceScope,
  ProvisioningQrPayload,
  ProvisioningQrResponse,
} from '../types/api';
import { copyTextToClipboard } from '../utils/format';
import { QrCodeSvg } from './QrCodeSvg';
import { ErrorBanner, LoadingBlock, Modal, StatusBadge } from './ui';

export interface QrProvisioningModalProps {
  open: boolean;
  scope: DeviceScope;
  onClose: () => void;
  customers?: CustomerItem[];
  initialCustomerId?: string;
  tenantId?: string;
}

type WifiSecurityType = 'WPA' | 'WEP' | 'NONE';

/**
 * Mescla credenciais de Wi-Fi da bancada 100% client-side no JSON Android Enterprise.
 * NUNCA envia SSID ou senha Wi-Fi para o backend.
 */
export function buildClientSideProvisioningPayload(
  basePayload: ProvisioningQrPayload,
  wifi: {
    ssid: string;
    password: string;
    securityType: WifiSecurityType;
  },
): ProvisioningQrPayload {
  const merged: ProvisioningQrPayload = {
    ...basePayload,
    'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
      ...basePayload['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'],
    },
  };

  delete merged['android.app.extra.PROVISIONING_WIFI_SSID'];
  delete merged['android.app.extra.PROVISIONING_WIFI_PASSWORD'];
  delete merged['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'];

  const cleanSsid = wifi.ssid.trim();
  if (cleanSsid) {
    merged['android.app.extra.PROVISIONING_WIFI_SSID'] = cleanSsid;
    merged['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] = wifi.securityType;
    if (wifi.securityType !== 'NONE' && wifi.password) {
      merged['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = wifi.password;
    }
  }

  return merged;
}

export const QrProvisioningModal: React.FC<QrProvisioningModalProps> = ({
  open,
  scope,
  onClose,
  customers = [],
  initialCustomerId = '',
  tenantId,
}) => {
  const idPrefix = useId().replace(/:/g, '');
  const [selectedCustomerId, setSelectedCustomerId] = useState(initialCustomerId);
  const [qrData, setQrData] = useState<ProvisioningQrResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Wi-Fi da bancada — 100% local no navegador (nunca trafega para o servidor!)
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [wifiSecurity, setWifiSecurity] = useState<WifiSecurityType>('WPA');
  const [showWifiPassword, setShowWifiPassword] = useState(false);

  const [copiedJson, setCopiedJson] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedCustomerId(initialCustomerId || '');
      setCopiedJson(false);
      setCopyError(null);
    }
  }, [open, initialCustomerId]);

  const fetchQr = useCallback(
    async (customerId: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiClient.getProvisioningQr(scope, {
          customer_id: customerId || undefined,
          tenant_id: scope === 'master' ? tenantId : undefined,
        });
        setQrData(res);
      } catch (err) {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Não foi possível gerar o QR Code de bancada agora.',
        );
      } finally {
        setLoading(false);
      }
    },
    [scope, tenantId],
  );

  useEffect(() => {
    if (!open) return;
    void fetchQr(selectedCustomerId);
  }, [open, selectedCustomerId, fetchQr]);

  const mergedPayload = useMemo(() => {
    if (!qrData?.qr_payload) return null;
    return buildClientSideProvisioningPayload(qrData.qr_payload, {
      ssid: wifiSsid,
      password: wifiPassword,
      securityType: wifiSecurity,
    });
  }, [qrData, wifiSsid, wifiPassword, wifiSecurity]);

  const qrJsonString = useMemo(
    () => (mergedPayload ? JSON.stringify(mergedPayload) : ''),
    [mergedPayload],
  );

  const prettyJsonString = useMemo(
    () => (mergedPayload ? JSON.stringify(mergedPayload, null, 2) : ''),
    [mergedPayload],
  );

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId],
  );

  const activationCode =
    mergedPayload?.['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE']?.activation_code || null;

  const handleCopyJson = async () => {
    if (!prettyJsonString) return;
    const ok = await copyTextToClipboard(prettyJsonString);
    if (ok) {
      setCopiedJson(true);
      setCopyError(null);
      window.setTimeout(() => setCopiedJson(false), 2600);
    } else {
      setCopyError('Não foi possível copiar o JSON automaticamente.');
    }
  };

  const handlePrintSheet = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <Modal
      open={open}
      size="lg"
      title="QR Code de Bancada (Android Enterprise)"
      subtitle="Configure TV Boxes recém-formatadas em segundos com Modo Automático (Device Owner) já ativo — sem PC e sem cabo USB."
      onClose={onClose}
    >
      <div
        data-testid="qr-provisioning-modal"
        className="nl-qr-prov-wrap"
        aria-busy={loading}
      >
        {error ? (
          <ErrorBanner message={error} onRetry={() => void fetchQr(selectedCustomerId)} />
        ) : null}

        {copyError ? (
          <div className="nl-banner nl-banner-danger" role="alert">
            {copyError}
          </div>
        ) : null}

        <div className="nl-qr-prov-grid">
          {/* Coluna Esquerda: Folha do QR Code + Ações */}
          <section className="nl-qr-print-sheet" aria-label="QR Code de provisionamento Android Enterprise">
            <div className="nl-between" style={{ gap: 8 }}>
              <div className="nl-row" style={{ gap: 8 }}>
                <QrCode size={17} aria-hidden="true" style={{ color: '#7dd3fc' }} />
                <strong style={{ fontSize: 14.5 }}>QR Code Oficial de Fábrica</strong>
              </div>
              <StatusBadge tone="success">
                <ShieldCheck size={11} aria-hidden="true" /> NewLauncher v{qrData?.apk_version || '5.1.0'}
              </StatusBadge>
            </div>

            {loading && !qrJsonString ? (
              <LoadingBlock label="Gerando QR Code assinado..." />
            ) : (
              <div className="nl-qr-stage">
                <div className="nl-qr-paper-frame">
                  <QrCodeSvg
                    value={qrJsonString}
                    size={248}
                    errorCorrectionLevel="L"
                    label="QR Code Android Enterprise para provisionar TV Box de fábrica"
                    testId="qr-provisioning-svg"
                  />
                </div>

                <div className="nl-row" style={{ justifyContent: 'center', gap: 6 }}>
                  {selectedCustomer ? (
                    <StatusBadge tone="primary">
                      Cliente: {selectedCustomer.name}
                    </StatusBadge>
                  ) : (
                    <StatusBadge tone="neutral">QR Geral da Revenda</StatusBadge>
                  )}
                  {activationCode ? (
                    <StatusBadge tone="success">
                      Código embutido: {activationCode}
                    </StatusBadge>
                  ) : null}
                  {wifiSsid.trim() ? (
                    <StatusBadge tone="primary">
                      <Wifi size={11} aria-hidden="true" /> Wi-Fi incluído localmente
                    </StatusBadge>
                  ) : null}
                </div>
              </div>
            )}

            <div className="nl-row nl-qr-actions-row">
              <button
                type="button"
                className="nl-btn nl-btn-primary"
                disabled={!prettyJsonString || loading}
                data-testid="qr-provisioning-copy-json-btn"
                onClick={() => void handleCopyJson()}
              >
                {copiedJson ? (
                  <>
                    <Check size={15} aria-hidden="true" /> JSON Copiado
                  </>
                ) : (
                  <>
                    <Copy size={15} aria-hidden="true" /> Copiar JSON
                  </>
                )}
              </button>

              <button
                type="button"
                className="nl-btn nl-btn-secondary"
                disabled={!qrJsonString || loading}
                data-testid="qr-provisioning-print-btn"
                onClick={handlePrintSheet}
              >
                <Printer size={15} aria-hidden="true" /> Imprimir Folha QR
              </button>

              <button
                type="button"
                className="nl-btn nl-btn-secondary"
                disabled={loading}
                onClick={() => void fetchQr(selectedCustomerId)}
              >
                <RefreshCw size={15} aria-hidden="true" /> Atualizar
              </button>
            </div>

            <span className="sr-only" aria-live="polite">
              {copiedJson ? 'JSON de provisionamento copiado para a área de transferência.' : ''}
            </span>
          </section>

          {/* Coluna Direita: Cliente + Wi-Fi Local + Guia 3 Etapas */}
          <div className="nl-qr-controls-col">
            {customers.length > 0 ? (
              <section className="nl-v44-section-card" aria-label="Vincular cliente ao QR Code">
                <div className="nl-field">
                  <label htmlFor={`${idPrefix}-customer`} className="nl-label">
                    Pré-vincular a um cliente (opcional)
                  </label>
                  <select
                    id={`${idPrefix}-customer`}
                    className="nl-select"
                    data-testid="qr-provisioning-customer-select"
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                  >
                    <option value="">Sem cliente fixo (QR geral da bancada)</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.quick_install_code ? ` — Código ${c.quick_install_code}` : ''}
                      </option>
                    ))}
                  </select>
                  <span className="nl-helper">
                    Se escolher um cliente, o código rápido de 6 dígitos já vai dentro do QR Code e a
                    TV Box entra vinculada automaticamente.
                  </span>
                </div>
              </section>
            ) : null}

            {/* Bloco Wi-Fi 100% client-side */}
            <section className="nl-v44-section-card" aria-label="Wi-Fi local da bancada">
              <div className="nl-between" style={{ gap: 8 }}>
                <div className="nl-row" style={{ gap: 8 }}>
                  <Wifi size={16} aria-hidden="true" style={{ color: '#38bdf8' }} />
                  <strong style={{ fontSize: 14 }}>Wi-Fi da Bancada (Opcional)</strong>
                </div>
                <StatusBadge tone="success">
                  <Lock size={11} aria-hidden="true" /> 100% Local
                </StatusBadge>
              </div>

              <div
                className="nl-banner nl-banner-info"
                role="note"
                data-testid="qr-wifi-privacy-notice"
                style={{ padding: '9px 12px', fontSize: 12.5 }}
              >
                <Lock size={15} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  <strong>Fica só no seu navegador — nunca salvo no servidor.</strong> Os dados de
                  Wi-Fi são adicionados diretamente no desenho do QR Code na sua tela.
                </span>
              </div>

              <div className="nl-field">
                <label htmlFor={`${idPrefix}-wifi-ssid`} className="nl-label">
                  Nome da rede Wi-Fi (SSID)
                </label>
                <input
                  id={`${idPrefix}-wifi-ssid`}
                  className="nl-input"
                  data-testid="qr-wifi-ssid-input"
                  autoComplete="off"
                  placeholder="Ex.: Bancada_5G"
                  value={wifiSsid}
                  onChange={(e) => setWifiSsid(e.target.value)}
                />
              </div>

              <div className="nl-grid-2">
                <div className="nl-field">
                  <label htmlFor={`${idPrefix}-wifi-sec`} className="nl-label">
                    Segurança
                  </label>
                  <select
                    id={`${idPrefix}-wifi-sec`}
                    className="nl-select"
                    data-testid="qr-wifi-security-select"
                    value={wifiSecurity}
                    onChange={(e) => setWifiSecurity(e.target.value as WifiSecurityType)}
                  >
                    <option value="WPA">WPA / WPA2 (Padrão)</option>
                    <option value="WEP">WEP</option>
                    <option value="NONE">Rede Aberta (Sem senha)</option>
                  </select>
                </div>

                <div className="nl-field">
                  <label htmlFor={`${idPrefix}-wifi-pass`} className="nl-label">
                    Senha do Wi-Fi
                  </label>
                  <div className="nl-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <input
                      id={`${idPrefix}-wifi-pass`}
                      type={showWifiPassword ? 'text' : 'password'}
                      className="nl-input"
                      data-testid="qr-wifi-password-input"
                      autoComplete="off"
                      disabled={wifiSecurity === 'NONE'}
                      placeholder={wifiSecurity === 'NONE' ? 'Sem senha' : 'Senha local'}
                      value={wifiPassword}
                      onChange={(e) => setWifiPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="nl-btn nl-btn-secondary"
                      style={{ minWidth: 44, padding: '0 10px' }}
                      disabled={wifiSecurity === 'NONE'}
                      aria-label={showWifiPassword ? 'Ocultar senha do Wi-Fi' : 'Mostrar senha do Wi-Fi'}
                      aria-pressed={showWifiPassword}
                      onClick={() => setShowWifiPassword((prev) => !prev)}
                    >
                      {showWifiPassword ? (
                        <EyeOff size={15} aria-hidden="true" />
                      ) : (
                        <Eye size={15} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Passo a passo simples em 3 etapas */}
            <section className="nl-v44-section-card" aria-label="Como usar o QR Code na TV Box formatada">
              <strong style={{ fontSize: 14 }}>Como usar em 3 passos na TV Box formatada</strong>
              <ol className="nl-qr-steps-list">
                <li>
                  <strong>Tela de boas-vindas do Android:</strong> após resetar a TV Box de fábrica,
                  clique 6 vezes no mesmo ponto da tela inicial (ou abra o leitor QR de fábrica).
                </li>
                <li>
                  <strong>Leia este QR Code:</strong> aponte a câmera ou leitor compatível para o QR
                  ao lado. Se informou o Wi-Fi da bancada, ela conecta sozinha.
                </li>
                <li>
                  <strong>Ativação automática blindada:</strong> o Android baixa o NewLauncher TV v
                  {qrData?.apk_version || '5.1.0'} oficial e ativa o Modo Automático (Device Owner)
                  pronto para controle à distância.
                </li>
              </ol>
            </section>
          </div>
        </div>

        {/* Detalhes técnicos recolhidos */}
        {qrData && prettyJsonString ? (
          <details className="nl-qr-tech-details">
            <summary className="nl-details-summary">
              <ChevronDown size={15} className="nl-details-chevron" aria-hidden="true" />
              Detalhes técnicos do payload Android Enterprise (SHA-256 e JSON)
            </summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
              <div className="nl-helper nl-mono">
                Checksum Base64URL: <strong>{qrData.signature_checksum_b64url}</strong>
              </div>
              <div className="nl-helper nl-mono">
                APK: {qrData.apk_download_url}
              </div>
              <pre className="nl-qr-json-pre" data-testid="qr-provisioning-json-preview">
                {prettyJsonString}
              </pre>
            </div>
          </details>
        ) : null}

        <div className="nl-modal-actions" style={{ borderTop: '1px solid var(--nl-border)', paddingTop: 12 }}>
          <button type="button" className="nl-btn nl-btn-secondary" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </Modal>
  );
};
