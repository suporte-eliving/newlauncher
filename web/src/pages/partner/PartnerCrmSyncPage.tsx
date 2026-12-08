import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  PlugZap,
  RefreshCw,
  Save,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../../api/client';
import {
  EmptyState,
  ErrorBanner,
  KpiCard,
  LoadingBlock,
  PageHeader,
  StatusBadge,
} from '../../components/ui';
import type { CrmSyncConfig, CrmSyncNowResponse, CrmSyncTestResponse } from '../../types/api';
import { copyTextToClipboard, formatDateTime } from '../../utils/format';

function generateStrongHexSecret(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const PartnerCrmSyncPage: React.FC = () => {
  const [config, setConfig] = useState<CrmSyncConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [notAvailable, setNotAvailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<CrmSyncTestResponse | null>(null);
  const [syncNowResult, setSyncNowResult] = useState<CrmSyncNowResponse | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [crmWebhookUrl, setCrmWebhookUrl] = useState('');
  const [sharedSecret, setSharedSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [syncOutbound, setSyncOutbound] = useState(true);
  const [syncInbound, setSyncInbound] = useState(true);
  const [autoUnlockOnPaid, setAutoUnlockOnPaid] = useState(true);
  const [autoLockOnCancel, setAutoLockOnCancel] = useState(false);

  const applyConfigToForm = useCallback((cfg: CrmSyncConfig) => {
    setConfig(cfg);
    setEnabled(cfg.enabled);
    setCrmWebhookUrl(cfg.crm_webhook_url || '');
    setSyncOutbound(cfg.sync_outbound);
    setSyncInbound(cfg.sync_inbound);
    setAutoUnlockOnPaid(cfg.auto_unlock_on_crm_paid);
    setAutoLockOnCancel(cfg.auto_lock_on_crm_cancel);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotAvailable(false);
    try {
      const cfg = await apiClient.getPartnerCrmSyncConfig();
      applyConfigToForm(cfg);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) {
        setNotAvailable(true);
        setConfig(null);
      } else {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Erro ao carregar configurações da integração CRM.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [applyConfigToForm]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleGenerateSecret = () => {
    const generated = generateStrongHexSecret(32);
    setSharedSecret(generated);
    setShowSecret(true);
    setFeedback(
      'Novo segredo compartilhado gerado. Copie-o agora para colar no CRM e clique em Salvar.',
    );
  };

  const handleCopy = async (value: string, label: string) => {
    const copied = await copyTextToClipboard(value);
    if (copied) {
      setFeedback(`${label} copiado para a área de transferência.`);
    } else {
      setError(`Não foi possível copiar ${label.toLowerCase()} automaticamente.`);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await apiClient.updatePartnerCrmSyncConfig({
        enabled,
        crm_webhook_url: crmWebhookUrl.trim(),
        ...(sharedSecret.trim() ? { shared_secret: sharedSecret.trim() } : {}),
        sync_outbound: syncOutbound,
        sync_inbound: syncInbound,
        auto_unlock_on_crm_paid: autoUnlockOnPaid,
        auto_lock_on_crm_cancel: autoLockOnCancel,
      });
      applyConfigToForm(updated);
      setSharedSecret('');
      setShowSecret(false);
      setFeedback('Configurações da integração CRM salvas com sucesso.');
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao salvar configurações da integração CRM.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      const res = await apiClient.testPartnerCrmSync();
      setTestResult(res);
      if (res.ok) {
        setFeedback(res.message);
      } else {
        setError(res.error || res.message);
      }
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Erro ao testar conexão com o CRM.',
      );
    } finally {
      setTesting(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncingNow(true);
    setError(null);
    setSyncNowResult(null);
    try {
      const res = await apiClient.triggerPartnerCrmSyncNow();
      setSyncNowResult(res);
      setFeedback(
        `Sincronização concluída: ${res.synced}/${res.total} cliente(s) enviados ao CRM${res.failed > 0 ? ` (${res.failed} com erro)` : ''}.`,
      );
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao sincronizar clientes com o CRM.',
      );
    } finally {
      setSyncingNow(false);
    }
  };

  if (notAvailable) {
    return (
      <>
        <PageHeader
          title="Recurso indisponível"
          subtitle="Esta página não está habilitada para a sua conta."
        />
        <EmptyState
          title="Módulo não habilitado"
          description="Este módulo não faz parte dos recursos ativos da sua conta de revenda."
        />
      </>
    );
  }

  const lastStatusLabel =
    config?.last_sync_status === 'ok'
      ? 'Sincronizado'
      : config?.last_sync_status === 'error'
        ? 'Erro na última tentativa'
        : 'Aguardando primeiro envio';
  const lastDirectionLabel =
    config?.last_sync_direction === 'outbound'
      ? 'Painel TV -> CRM'
      : config?.last_sync_direction === 'inbound'
        ? 'CRM -> Painel TV'
        : 'Sem registro';

  return (
    <>
      <PageHeader
        title="Integração CRM (Tempo Real)"
        subtitle="Sincronize seus clientes e pagamentos nos dois sentidos entre o painel da TV e o seu CRM."
        actions={
          <button
            type="button"
            className="nl-btn nl-btn-secondary"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={15} aria-hidden="true" /> Atualizar
          </button>
        }
      />

      {feedback ? (
        <div className="nl-banner nl-banner-success" role="status" aria-live="polite" data-testid="crm-sync-feedback">
          <CheckCircle2 size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span>{feedback}</span>
        </div>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !config ? <LoadingBlock label="Carregando integração CRM..." /> : null}

      {config ? (
        <>
          <div className="nl-kpi-grid">
            <KpiCard
              label="Estado da Integração"
              value={config.enabled ? 'Ativa' : 'Desativada'}
              hint={config.has_shared_secret ? 'Chave de segurança configurada' : 'Chave ainda não salva'}
              tone={config.enabled ? 'success' : 'default'}
            />
            <KpiCard
              label="Eventos Sincronizados"
              value={config.synced_count}
              hint={`Direção recente: ${lastDirectionLabel}`}
              tone="primary"
            />
            <KpiCard
              label="Última Sincronização"
              value={formatDateTime(config.last_sync_at)}
              hint={config.last_sync_error || `${lastStatusLabel} · proteção contra duplicação`}
              tone={config.last_sync_status === 'error' ? 'danger' : config.last_sync_status === 'ok' ? 'success' : 'default'}
            />
          </div>

          <section className="nl-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="nl-row" style={{ gap: 8 }}>
              <Link2 size={18} aria-hidden="true" style={{ color: '#38bdf8' }} />
              <div>
                <h2 style={{ margin: 0, fontSize: 16 }}>URL do Receptor no Painel</h2>
                <p className="nl-page-subtitle" style={{ marginTop: 2 }}>
                  Copie este endereço e cole na configuração do seu CRM para enviar atualizações em tempo real para cá.
                </p>
              </div>
            </div>

            <div className="nl-field">
              <label htmlFor="crm-incoming-webhook-url" className="nl-label">
                URL do Receptor (somente leitura)
              </label>
              <div className="nl-row" style={{ flexWrap: 'nowrap', gap: 8 }}>
                <input
                  id="crm-incoming-webhook-url"
                  data-testid="crm-incoming-webhook-url"
                  readOnly
                  className="nl-input nl-mono"
                  value={config.incoming_webhook_url}
                />
                <button
                  type="button"
                  data-testid="copy-incoming-webhook-btn"
                  className="nl-btn nl-btn-secondary"
                  style={{ minHeight: 44, flexShrink: 0 }}
                  onClick={() => void handleCopy(config.incoming_webhook_url, 'URL do Receptor')}
                >
                  <Copy size={15} aria-hidden="true" /> Copiar URL
                </button>
              </div>
            </div>
          </section>

          <form
            onSubmit={handleSave}
            className="nl-card"
            style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
            data-testid="crm-sync-form"
          >
            <div className="nl-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="nl-row" style={{ gap: 8 }}>
                <ArrowLeftRight size={18} aria-hidden="true" style={{ color: '#34d399' }} />
                <div>
                  <h2 style={{ margin: 0, fontSize: 16 }}>Configuração da Conexão com o CRM</h2>
                  <p className="nl-page-subtitle" style={{ marginTop: 2 }}>
                    Toda comunicação entre o painel da TV e o CRM é autenticada com sua chave secreta compartilhada.
                  </p>
                </div>
              </div>
              <StatusBadge tone={enabled ? 'success' : 'neutral'}>
                {enabled ? 'Integração ativa' : 'Integração desativada'}
              </StatusBadge>
            </div>

            <div className="nl-field">
              <label htmlFor="crm-webhook-url" className="nl-label">
                URL do Webhook do CRM
              </label>
              <input
                id="crm-webhook-url"
                data-testid="crm-webhook-url-input"
                type="url"
                className="nl-input nl-mono"
                placeholder="https://seu-crm.com.br/api/v1/webhooks/newlauncher/..."
                value={crmWebhookUrl}
                onChange={(e) => setCrmWebhookUrl(e.target.value)}
              />
              <span className="nl-helper">
                Informe o endereço HTTPS de destino fornecido pelo seu CRM.
              </span>
            </div>

            <div className="nl-field">
              <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <label htmlFor="crm-shared-secret" className="nl-label" style={{ margin: 0 }}>
                  Chave Secreta Compartilhada
                </label>
                <span className="nl-helper" style={{ margin: 0 }}>
                  {config.has_shared_secret
                    ? `Chave salva (${config.shared_secret_masked})`
                    : 'Nenhuma chave salva ainda'}
                </span>
              </div>
              <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <input
                  id="crm-shared-secret"
                  data-testid="crm-shared-secret-input"
                  type={showSecret ? 'text' : 'password'}
                  autoComplete="new-password"
                  className="nl-input nl-mono"
                  style={{ flex: '1 1 260px' }}
                  placeholder={
                    config.has_shared_secret
                      ? 'Deixe em branco para manter a chave atual ou gere uma nova'
                      : 'Cole a mesma chave configurada no CRM ou clique em Gerar segredo'
                  }
                  value={sharedSecret}
                  onChange={(e) => setSharedSecret(e.target.value)}
                />
                <button
                  type="button"
                  className="nl-btn nl-btn-secondary"
                  style={{ minHeight: 44 }}
                  aria-label={showSecret ? 'Ocultar segredo' : 'Mostrar segredo'}
                  onClick={() => setShowSecret((prev) => !prev)}
                >
                  {showSecret ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  data-testid="generate-secret-btn"
                  className="nl-btn nl-btn-secondary"
                  style={{ minHeight: 44 }}
                  onClick={handleGenerateSecret}
                >
                  <KeyRound size={15} aria-hidden="true" /> Gerar segredo
                </button>
                {sharedSecret.trim() ? (
                  <button
                    type="button"
                    data-testid="copy-generated-secret-btn"
                    className="nl-btn nl-btn-secondary"
                    style={{ minHeight: 44 }}
                    onClick={() => void handleCopy(sharedSecret.trim(), 'Chave secreta')}
                  >
                    <Copy size={15} aria-hidden="true" /> Copiar chave
                  </button>
                ) : null}
              </div>
              <span className="nl-helper">
                A chave fica protegida no servidor e não volta a ser exibida por completo depois de salva.
              </span>
            </div>

            <div
              style={{
                borderRadius: 10,
                border: '1px solid var(--nl-border)',
                background: 'rgba(255, 255, 255, 0.015)',
                overflow: 'hidden',
              }}
            >
              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  padding: '12px 14px',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  data-testid="crm-sync-enabled-toggle"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <div>
                  <strong>Ativar integração com o CRM</strong>
                  <div className="nl-helper">
                    Mantém clientes e pagamentos sincronizados em tempo real sem duplicação.
                  </div>
                </div>
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  padding: '12px 14px',
                  borderTop: '1px solid var(--nl-border-subtle)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  data-testid="crm-sync-outbound-toggle"
                  checked={syncOutbound}
                  onChange={(e) => setSyncOutbound(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <div>
                  <strong>Enviar alterações para o CRM</strong>
                  <div className="nl-helper">
                    Avisa o CRM ao cadastrar, editar, confirmar PIX, travar/destravar TV ou abrir pedido de ajuda.
                  </div>
                </div>
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  padding: '12px 14px',
                  borderTop: '1px solid var(--nl-border-subtle)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  data-testid="crm-sync-inbound-toggle"
                  checked={syncInbound}
                  onChange={(e) => setSyncInbound(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <div>
                  <strong>Aceitar alterações do CRM</strong>
                  <div className="nl-helper">
                    Atualiza nome, telefone, vencimento e dados de TV recebidos do CRM sem duplicar cadastros.
                  </div>
                </div>
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  padding: '12px 14px',
                  borderTop: '1px solid var(--nl-border-subtle)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  data-testid="crm-auto-unlock-toggle"
                  checked={autoUnlockOnPaid}
                  onChange={(e) => setAutoUnlockOnPaid(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <div>
                  <strong>Destravar TV quando pago no CRM</strong>
                  <div className="nl-helper">
                    Ao confirmar pagamento no CRM, renova o vencimento e destrava automaticamente as TVs vinculadas.
                  </div>
                </div>
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  padding: '12px 14px',
                  borderTop: '1px solid var(--nl-border-subtle)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  data-testid="crm-auto-lock-toggle"
                  checked={autoLockOnCancel}
                  onChange={(e) => setAutoLockOnCancel(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <div>
                  <strong>Travar TV quando cancelado no CRM (opcional)</strong>
                  <div className="nl-helper">
                    Desativado por padrão: só trava a TV se esta opção estiver ligada e o CRM pedir o bloqueio.
                  </div>
                </div>
              </label>
            </div>

            <div className="nl-row" style={{ gap: 10, flexWrap: 'wrap' }}>
              <button
                type="submit"
                data-testid="crm-sync-save-btn"
                className="nl-btn nl-btn-primary"
                style={{ minHeight: 44 }}
                disabled={saving}
              >
                <Save size={15} aria-hidden="true" />
                {saving ? 'Salvando...' : 'Salvar configurações'}
              </button>

              <button
                type="button"
                data-testid="crm-sync-test-btn"
                className="nl-btn nl-btn-secondary"
                style={{ minHeight: 44 }}
                disabled={testing || !config.has_shared_secret || !config.crm_webhook_url}
                onClick={() => void handleTestConnection()}
              >
                <PlugZap size={15} aria-hidden="true" />
                {testing ? 'Testando...' : 'Testar Conexão'}
              </button>

              <button
                type="button"
                data-testid="crm-sync-now-btn"
                className="nl-btn nl-btn-secondary"
                style={{ minHeight: 44 }}
                disabled={syncingNow || !config.has_shared_secret || !config.crm_webhook_url}
                onClick={() => void handleSyncNow()}
              >
                <RefreshCw size={15} aria-hidden="true" />
                {syncingNow ? 'Sincronizando...' : 'Sincronizar Todos'}
              </button>
            </div>
          </form>

          {testResult ? (
            <section className="nl-card" data-testid="crm-sync-test-result">
              <div className="nl-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <strong>Resultado do Teste de Conexão</strong>
                <StatusBadge tone={testResult.ok ? 'success' : 'danger'}>
                  {testResult.ok ? `HTTP ${testResult.http_status ?? 200} · ${testResult.latency_ms}ms` : 'Falha na conexão'}
                </StatusBadge>
              </div>
              <p className="nl-helper" style={{ marginTop: 8, marginBottom: 0 }}>
                {testResult.message}
              </p>
            </section>
          ) : null}

          {syncNowResult ? (
            <section className="nl-card" data-testid="crm-sync-now-result">
              <div className="nl-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <strong>Resumo da Sincronização Manual em Lote</strong>
                <StatusBadge tone={syncNowResult.failed === 0 ? 'success' : 'warning'}>
                  {syncNowResult.synced}/{syncNowResult.total} sincronizados
                </StatusBadge>
              </div>
              {syncNowResult.errors.length > 0 ? (
                <ul style={{ margin: '8px 0 0', paddingLeft: 18, color: '#fca5a5', fontSize: 13 }}>
                  {syncNowResult.errors.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}
    </>
  );
};
