import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, ShieldCheck, Upload, Zap } from 'lucide-react';
import { apiClient, ApiClientError, isUpgradeRequiredError } from '../api/client';
import { validatePackageForVpn } from '../security/protectedApps';
import { emitQuotasUpdated } from './PartnerQuotaBar';
import { Modal } from './ui';

interface QuickApkUploadModalProps {
  open: boolean;
  scope: 'partner' | 'master';
  onClose: () => void;
  onSuccess: (message: string) => void;
  onUpgradeRequired?: (err: ApiClientError) => void;
}

const ADVANCED_PRESETS = [
  { label: 'UniTV (Padrão)', name: 'UniTV', package_name: 'com.global.unitviptv' },
  { label: 'App Comercial Personalizado', name: 'Meu App TV', package_name: '' },
];

function inferAppNameFromFilename(filename: string): string {
  const withoutExt = filename.replace(/\.apk$/i, '');
  const cleaned = withoutExt
    .replace(/[-_]+/g, ' ')
    .replace(/\bv?\d+(\.\d+)*\b/gi, '')
    .replace(/\b(release|signed|unsigned|debug|universal|arm64|armeabi|v7a)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Meu App TV';
  return cleaned
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\bTv\b/g, 'TV')
    .replace(/\bIptv\b/g, 'IPTV')
    .replace(/\bUnitv\b/g, 'UniTV');
}

function parseDiagnosticEndpointsInput(raw: string): string[] {
  const seen = new Set<string>();
  const endpoints: string[] = [];
  for (const part of raw.split(/[\r\n,]+/)) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    endpoints.push(clean);
    if (endpoints.length >= 5) break;
  }
  return endpoints;
}

export const QuickApkUploadModal: React.FC<QuickApkUploadModalProps> = ({
  open,
  scope,
  onClose,
  onSuccess,
  onUpgradeRequired,
}) => {
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [friendlyName, setFriendlyName] = useState('');
  const [vpnEligible, setVpnEligible] = useState(true);
  const [diagnosticEndpointsInput, setDiagnosticEndpointsInput] = useState('');
  const [setAsDefaultTv, setSetAsDefaultTv] = useState(true);
  const [changelog, setChangelog] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Modo avançado opcional (cadastrar só pelo pacote sem enviar APK)
  const [advName, setAdvName] = useState('');
  const [advPackage, setAdvPackage] = useState('');
  const [advVpn, setAdvVpn] = useState(true);
  const [advDiagnosticEndpointsInput, setAdvDiagnosticEndpointsInput] = useState('');

  const advVpnValidation = advVpn && advPackage.trim() ? validatePackageForVpn(advPackage) : null;

  const handleSelectFile = (file: File | null) => {
    setApkFile(file);
    setError(null);
    if (file && !friendlyName.trim()) {
      setFriendlyName(inferAppNameFromFilename(file.name));
    }
  };

  const resetForm = () => {
    setApkFile(null);
    setFriendlyName('');
    setVpnEligible(true);
    setDiagnosticEndpointsInput('');
    setSetAsDefaultTv(true);
    setChangelog('');
    setAdvName('');
    setAdvPackage('');
    setAdvVpn(true);
    setAdvDiagnosticEndpointsInput('');
    setError(null);
  };

  const handleQuickUpload = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!apkFile) {
      setError('Selecione ou arraste um arquivo .apk para enviar.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const diagnosticEndpoints = vpnEligible
        ? parseDiagnosticEndpointsInput(diagnosticEndpointsInput)
        : [];
      const payload = {
        file: apkFile,
        name: friendlyName.trim() || inferAppNameFromFilename(apkFile.name),
        vpn_eligible: vpnEligible,
        changelog: changelog.trim() || undefined,
        set_as_default_tv: setAsDefaultTv,
        ...(diagnosticEndpoints.length > 0 ? { diagnostic_endpoints: diagnosticEndpoints } : {}),
      };
      const res =
        scope === 'master'
          ? await apiClient.quickUploadMasterApplication(payload)
          : await apiClient.quickUploadPartnerApplication(payload);

      const pkg = res.application?.package_name || 'extraído automaticamente';
      const ver = res.version?.version_name || '1.0';
      resetForm();
      if (scope === 'partner') emitQuotasUpdated();
      onSuccess(
        `Aplicativo "${res.application?.name || payload.name}" (${pkg} • v${ver}) enviado direto e liberado automaticamente para suas TVs!`,
      );
      onClose();
    } catch (err) {
      if (scope === 'partner' && onUpgradeRequired && isUpgradeRequiredError(err)) {
        onClose();
        onUpgradeRequired(err);
        return;
      }
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao enviar o arquivo .apk. Verifique se é um APK Android válido.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleAdvancedCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (advVpnValidation && !advVpnValidation.allowed) {
      setError(advVpnValidation.reason || 'Pacote protegido não pode usar VPN.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const diagnosticEndpoints = advVpn
        ? parseDiagnosticEndpointsInput(advDiagnosticEndpointsInput)
        : [];
      await apiClient.createPartnerApplication({
        name: advName.trim(),
        package_name: advPackage.trim(),
        category: 'COMMERCIAL_TV',
        is_commercial: true,
        requires_extra_license: false,
        default_vpn_eligible: advVpn,
        ...(diagnosticEndpoints.length > 0 ? { diagnostic_endpoints: diagnosticEndpoints } : {}),
      });
      const label = advName.trim();
      resetForm();
      onSuccess(`Aplicativo "${label}" cadastrado no catálogo avançado.`);
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao cadastrar aplicativo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Adicionar Aplicativo (APK Direto)"
      subtitle="Escolha o arquivo do seu App de TV (.apk) e dê um nome simples — versão e dados técnicos são identificados automaticamente."
      onClose={onClose}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="nl-banner nl-banner-success" role="note">
          <CheckCircle2 size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>APK comercial enviado direto — liberado automaticamente para suas TVs.</strong>{' '}
            O download nas TV Boxes ocorre direto fora da VPN com verificação SHA-256.
          </div>
        </div>

        {error ? (
          <div className="nl-banner nl-banner-danger" role="alert">
            {error}
          </div>
        ) : null}

        <form onSubmit={handleQuickUpload} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const dropped = e.dataTransfer.files?.[0] ?? null;
              if (dropped) handleSelectFile(dropped);
            }}
            style={{
              padding: '20px 16px',
              borderRadius: 12,
              border: dragOver
                ? '2px dashed var(--nl-success)'
                : '2px dashed var(--nl-border-strong)',
              background: dragOver ? 'rgba(16, 185, 129, 0.1)' : 'rgba(255, 255, 255, 0.025)',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <Upload size={26} color="var(--nl-info)" aria-hidden="true" />
            <div>
              <strong>
                {apkFile ? `APK selecionado: ${apkFile.name}` : 'Arraste o arquivo .apk aqui ou clique para escolher'}
              </strong>
              <div className="nl-helper">
                {apkFile
                  ? `${(apkFile.size / (1024 * 1024)).toFixed(2)} MB • App de TV e versão identificados automaticamente`
                  : 'Aceita qualquer App de TV (.apk) até 100 MB'}
              </div>
            </div>
            <label className="nl-btn nl-btn-secondary nl-btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={14} aria-hidden="true" /> {apkFile ? 'Trocar arquivo .apk' : 'Escolher arquivo .apk'}
              <input
                aria-label="Selecionar arquivo APK direto"
                type="file"
                accept=".apk,application/vnd.android.package-archive"
                style={{ display: 'none' }}
                onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          <div className="nl-field">
            <label htmlFor="quick-apk-name" className="nl-label">
              Nome simples do aplicativo
            </label>
            <input
              id="quick-apk-name"
              className="nl-input"
              placeholder='Ex.: "Meu App TV" (preenchido automaticamente ao escolher o APK)'
              value={friendlyName}
              onChange={(e) => setFriendlyName(e.target.value)}
            />
          </div>

          <div className="nl-field">
            <label htmlFor="quick-apk-notes" className="nl-label">
              Novidades da versão (opcional)
            </label>
            <input
              id="quick-apk-notes"
              className="nl-input"
              placeholder="Ex.: Versão atualizada com canais mais rápidos"
              value={changelog}
              onChange={(e) => setChangelog(e.target.value)}
            />
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={setAsDefaultTv}
              onChange={(e) => setSetAsDefaultTv(e.target.checked)}
            />
            Definir como App Principal da TV (botão &quot;Assistir TV&quot;)
          </label>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: 10,
              border: '1px solid rgba(52, 211, 153, 0.4)',
              background: 'rgba(4, 120, 87, 0.12)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <label
              htmlFor="quick-apk-vpn-eligible"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
                cursor: 'pointer',
                minHeight: 44,
              }}
            >
              <input
                id="quick-apk-vpn-eligible"
                type="checkbox"
                checked={vpnEligible}
                onChange={(e) => setVpnEligible(e.target.checked)}
                style={{ marginTop: 3, width: 18, height: 18, flexShrink: 0 }}
              />
              <span>
                <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Zap size={14} aria-hidden="true" />
                  Liberar Modo Turbo (VPN Seletiva) para este App de TV
                </strong>
                <span className="nl-helper" style={{ display: 'block', marginTop: 4 }}>
                  Recomendado: evita travamentos causados por operadoras (Claro, Vivo, Oi) somente
                  no App de TV. YouTube, Netflix e sistema nunca entram na VPN.
                </span>
              </span>
            </label>

            {vpnEligible ? (
              <details
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid var(--nl-border)',
                  background: 'rgba(9, 9, 11, 0.45)',
                }}
              >
                <summary
                  style={{
                    cursor: 'pointer',
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: 'var(--nl-text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    minHeight: 36,
                    listStyle: 'none',
                  }}
                >
                  <ChevronDown size={14} aria-hidden="true" />
                  Opcional: URL do servidor de TV para detecção automática (não obrigatória)
                </summary>
                <div className="nl-field" style={{ marginTop: 10 }}>
                  <label htmlFor="quick-apk-diagnostic-endpoints" className="nl-label">
                    URL ou domínio do servidor de TV para detectar bloqueio (opcional)
                  </label>
                  <input
                    id="quick-apk-diagnostic-endpoints"
                    type="text"
                    className="nl-input nl-mono"
                    placeholder="Ex.: https://painel.seuservidor.com (opcional)"
                    value={diagnosticEndpointsInput}
                    onChange={(e) => setDiagnosticEndpointsInput(e.target.value)}
                  />
                  <div className="nl-helper">
                    O botão &quot;Ativar VPN na TV&quot; já funciona em 1 clique sem precisar
                    preencher URL. Preencha apenas se quiser monitoramento leve automático (sem
                    vídeo) para ligar a VPN sozinha em bloqueios.
                  </div>
                </div>
              </details>
            ) : null}
          </div>

          <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="nl-btn nl-btn-secondary" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="nl-btn nl-btn-primary" disabled={saving || !apkFile}>
              <ShieldCheck size={16} aria-hidden="true" />
              {saving ? 'Enviando e analisando APK...' : 'Enviar APK em 1 Clique'}
            </button>
          </div>
        </form>

        {scope === 'partner' ? (
          <details
            style={{
              borderTop: '1px solid var(--nl-border)',
              paddingTop: 12,
            }}
          >
            <summary
              style={{
                cursor: 'pointer',
                color: 'var(--nl-text-muted)',
                fontSize: 13,
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                listStyle: 'none',
              }}
            >
              <ChevronDown size={15} aria-hidden="true" /> Avançado: cadastrar App de TV manualmente sem enviar arquivo
            </summary>

            <form
              onSubmit={handleAdvancedCreate}
              style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}
            >
              <div className="nl-row" style={{ gap: 6 }}>
                {ADVANCED_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="nl-btn nl-btn-sm nl-btn-secondary"
                    onClick={() => {
                      setAdvName(preset.name);
                      setAdvPackage(preset.package_name);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <div className="nl-grid-2">
                <div className="nl-field">
                  <label htmlFor="adv-app-name" className="nl-label">Nome exibido do App de TV</label>
                  <input id="adv-app-name" required className="nl-input" value={advName} onChange={(e) => setAdvName(e.target.value)} />
                </div>
                <div className="nl-field">
                  <label htmlFor="adv-app-pkg" className="nl-label">Identificador técnico do App de TV</label>
                  <input id="adv-app-pkg" required className="nl-input nl-mono" placeholder="com.global.unitviptv" value={advPackage} onChange={(e) => setAdvPackage(e.target.value)} />
                </div>
              </div>
              <label htmlFor="adv-app-vpn" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  id="adv-app-vpn"
                  type="checkbox"
                  checked={advVpn}
                  onChange={(e) => setAdvVpn(e.target.checked)}
                />
                Liberar Modo Turbo (VPN Seletiva) — bloqueado para YouTube, Netflix e apps protegidos
              </label>
              {advVpnValidation && !advVpnValidation.allowed ? (
                <div className="nl-banner nl-banner-danger" role="alert">
                  {advVpnValidation.reason}
                </div>
              ) : null}
              {advVpn && (!advVpnValidation || advVpnValidation.allowed) ? (
                <div className="nl-field">
                  <label htmlFor="adv-diagnostic-endpoints" className="nl-label">
                    Endereço do servidor de TV para monitoramento avançado (opcional)
                  </label>
                  <input
                    id="adv-diagnostic-endpoints"
                    type="text"
                    className="nl-input nl-mono"
                    placeholder="Ex.: https://painel.seuservidor.com (opcional)"
                    value={advDiagnosticEndpointsInput}
                    onChange={(e) => setAdvDiagnosticEndpointsInput(e.target.value)}
                  />
                  <div className="nl-helper">
                    Opcional: o botão &quot;Ativar VPN na TV&quot; já funciona sem preencher URL.
                  </div>
                </div>
              ) : null}
              <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="submit"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  disabled={saving || Boolean(advVpnValidation && !advVpnValidation.allowed)}
                >
                  Cadastrar App de TV
                </button>
              </div>
            </form>
          </details>
        ) : null}
      </div>
    </Modal>
  );
};
