import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client';
import type { PartnerQuotaSummary, ResellerUpgradeOrder, UpgradeItemCode } from '../types/api';
import { emitQuotasUpdated } from './PartnerQuotaBar';
import { QrCodeSvg } from './QrCodeSvg';
import { Modal, StatusBadge } from './ui';

export interface UpgradePixModalProps {
  open: boolean;
  onClose: () => void;
  quotas?: PartnerQuotaSummary | null;
  blockedFeature?: string;
  blockedReason?: string;
  defaultItemCode?: UpgradeItemCode;
  onOrderPaid?: (quotas?: PartnerQuotaSummary) => void;
}

interface PackageOption {
  code: UpgradeItemCode;
  title: string;
  priceBrl: number;
  subtitle: string;
  badge?: string;
  highlight?: boolean;
}

function formatBRL(val: number): string {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export const UpgradePixModal: React.FC<UpgradePixModalProps> = ({
  open,
  onClose,
  quotas,
  blockedFeature,
  blockedReason,
  defaultItemCode = 'CHANGE_CREDITS_3',
  onOrderPaid,
}) => {
  const [selectedCode, setSelectedCode] = useState<UpgradeItemCode>(defaultItemCode);
  const [activeOrder, setActiveOrder] = useState<ResellerUpgradeOrder | null>(null);
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [paidConfirmed, setPaidConfirmed] = useState(false);

  useEffect(() => {
    if (open) {
      setSelectedCode(defaultItemCode);
      setActiveOrder(null);
      setError(null);
      setCopied(false);
      setPaidConfirmed(false);
    }
  }, [open, defaultItemCode]);

  const packages = useMemo<PackageOption[]>(() => {
    const p = quotas?.prices;
    const basePlan = p?.base_plan_price_brl ?? 100;
    const single = p?.single_change_price_brl ?? 20;
    const pack3 = p?.pack_3_changes_price_brl ?? 50;
    const pack6 = p?.pack_6_changes_price_brl ?? 90;
    const ai30 = p?.ai_monthly_price_brl ?? 50;
    const extra100 = p?.extra_100_clients_price_brl ?? 50;
    const aiFreeDays = p?.ai_free_days ?? 7;

    const save3 = Math.max(0, single * 3 - pack3);
    const save6 = Math.max(0, single * 6 - pack6);

    return [
      {
        code: 'ACTIVATE_PLAN_100',
        title: 'Ativar Plano Revendedor (100 clientes)',
        priceBrl: basePlan,
        subtitle: `Pagamento único sem mensalidade • Montagem inicial completa + ${aiFreeDays} dias grátis de Cadastros por IA.`,
        badge: 'Pagamento Único',
        highlight: Boolean(quotas?.is_trial),
      },
      {
        code: 'CHANGE_CREDITS_1',
        title: '1 Alteração Avulsa',
        priceBrl: single,
        subtitle: '1 crédito para trocar imagem, aplicativo ou chave PIX quando precisar.',
      },
      {
        code: 'CHANGE_CREDITS_3',
        title: 'Pacote 3 Alterações',
        priceBrl: pack3,
        subtitle: 'Créditos cumulativos sem validade para trocas futuras.',
        badge: save3 > 0 ? `Economize R$ ${save3}` : 'Mais escolhido',
        highlight: !quotas?.is_trial,
      },
      {
        code: 'CHANGE_CREDITS_6',
        title: 'Pacote 6 Alterações',
        priceBrl: pack6,
        subtitle: 'Melhor custo por troca para revendas em crescimento.',
        badge: save6 > 0 ? `Economize R$ ${save6}` : 'Melhor valor',
      },
      {
        code: 'AI_30_DAYS',
        title: 'Cadastros por IA (+30 dias)',
        priceBrl: ai30,
        subtitle: 'Cadastro inteligente por foto em lote e voz liberado por 30 dias.',
        badge: 'Opcional Mensal',
      },
      {
        code: 'EXTRA_100_CLIENTS',
        title: '+100 Clientes Extras',
        priceBrl: extra100,
        subtitle: 'Pagamento único que expande o teto da sua carteira em mais 100 vagas ativas.',
        badge: 'Expansão',
      },
    ];
  }, [quotas]);

  const checkOrderStatus = useCallback(
    async (orderId: string, manual = false) => {
      if (manual) setChecking(true);
      try {
        const res = await apiClient.getPartnerUpgradeOrder(orderId);
        setActiveOrder(res.order);
        if (res.order.status === 'PAID') {
          setPaidConfirmed(true);
          emitQuotasUpdated();
          onOrderPaid?.(res.quotas);
        }
      } catch (err) {
        if (manual) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : 'Não foi possível verificar o pagamento agora.',
          );
        }
      } finally {
        if (manual) setChecking(false);
      }
    },
    [onOrderPaid],
  );

  // Polling automático a cada 4s enquanto o pedido estiver PENDING
  useEffect(() => {
    if (!open || !activeOrder || activeOrder.status !== 'PENDING') return;
    const timer = window.setInterval(() => {
      void checkOrderStatus(activeOrder.id, false);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [open, activeOrder, checkOrderStatus]);

  const handleGeneratePix = async () => {
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      const order = await apiClient.createPartnerUpgradeOrder({ item_code: selectedCode });
      setActiveOrder(order);
      if (order.status === 'PAID') {
        setPaidConfirmed(true);
        emitQuotasUpdated();
        onOrderPaid?.();
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao gerar QR Code PIX. Verifique se a Chave PIX Master está configurada.',
      );
    } finally {
      setCreating(false);
    }
  };

  const handleCopyBrcode = () => {
    const code = activeOrder?.brcode_payload;
    if (!code) return;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(code);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 3000);
  };

  return (
    <Modal
      open={open}
      size="lg"
      title={blockedFeature ? `Liberar Recurso — ${blockedFeature}` : 'Recarregar Créditos & Liberar Recursos via PIX'}
      subtitle="Pagamento PIX com liberação automática imediata assim que o banco confirmar o valor exato."
      onClose={onClose}
    >
      <div
        data-testid="upgrade-pix-modal"
        style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        {blockedReason ? (
          <div className="nl-banner nl-banner-warning" role="status">
            <Zap size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Ação necessária para concluir:</strong> {blockedReason}
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="nl-banner nl-banner-danger" role="alert">
            {error}
          </div>
        ) : null}

        {paidConfirmed && activeOrder ? (
          <div
            data-testid="upgrade-pix-paid-banner"
            className="nl-banner nl-banner-success"
            role="status"
            style={{ flexDirection: 'column', gap: 10 }}
          >
            <div className="nl-row" style={{ gap: 8 }}>
              <CheckCircle2 size={20} aria-hidden="true" />
              <strong>Pagamento PIX confirmado com sucesso!</strong>
            </div>
            <div>
              O pacote <strong>{activeOrder.item_label}</strong> ({formatBRL(activeOrder.amount_brl)}) foi
              liberado automaticamente na sua conta e suas cotas já foram atualizadas.
            </div>
            <div className="nl-row" style={{ justifyContent: 'flex-end', width: '100%' }}>
              <button type="button" className="nl-btn nl-btn-success" onClick={onClose}>
                Continuar agora
              </button>
            </div>
          </div>
        ) : activeOrder ? (
          <div
            data-testid="upgrade-pix-qrcode-panel"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: 18,
              alignItems: 'center',
              padding: 16,
              borderRadius: 14,
              background: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid rgba(16, 185, 129, 0.36)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
              <div className="nl-tv-qr-frame" style={{ padding: 12 }}>
                <QrCodeSvg
                  value={activeOrder.brcode_payload || activeOrder.pix_key}
                  size={188}
                  label={`QR Code PIX para ${activeOrder.item_label}`}
                />
              </div>
              <StatusBadge tone="warning">
                <Clock size={12} aria-hidden="true" /> Aguardando confirmação automática
              </StatusBadge>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
              <div>
                <div className="nl-helper">Pacote selecionado</div>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{activeOrder.item_label}</div>
              </div>

              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: 'rgba(16, 185, 129, 0.14)',
                  border: '1px solid rgba(16, 185, 129, 0.4)',
                }}
              >
                <div style={{ fontSize: 11.5, color: '#a7f3d0', fontWeight: 600 }}>
                  PAGUE O VALOR EXATO (CENTAVOS IDENTIFICADORES)
                </div>
                <div
                  data-testid="upgrade-pix-exact-amount"
                  style={{ fontSize: 24, fontWeight: 700, color: '#ffffff', fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatBRL(activeOrder.amount_brl)}
                </div>
                <div className="nl-helper" style={{ color: '#d1fae5' }}>
                  Código do pedido: <span className="nl-mono">{activeOrder.txid}</span>
                </div>
              </div>

              <div className="nl-row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="nl-btn nl-btn-primary"
                  style={{ flex: 1 }}
                  disabled={!activeOrder.brcode_payload}
                  onClick={handleCopyBrcode}
                >
                  <Copy size={15} aria-hidden="true" />
                  {copied ? 'Código PIX copiado!' : 'Copiar código PIX'}
                </button>
                <button
                  type="button"
                  className="nl-btn nl-btn-secondary"
                  disabled={checking}
                  onClick={() => void checkOrderStatus(activeOrder.id, true)}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {checking ? 'Verificando...' : 'Verificar agora'}
                </button>
              </div>

              <div className="nl-between">
                <span className="nl-helper">
                  Esta tela atualiza automaticamente assim que o PIX for confirmado.
                </span>
                <button
                  type="button"
                  className="nl-btn nl-btn-sm nl-btn-secondary"
                  onClick={() => setActiveOrder(null)}
                >
                  Trocar pacote
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="nl-package-grid" role="radiogroup" aria-label="Opções de pacote PIX">
              {packages.map((pkg) => {
                const isSelected = selectedCode === pkg.code;
                return (
                  <button
                    key={pkg.code}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    data-testid={`upgrade-pkg-${pkg.code}`}
                    className={`nl-package-card ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedCode(pkg.code)}
                  >
                    <div className="nl-between" style={{ width: '100%' }}>
                      <strong style={{ fontSize: 14 }}>{pkg.title}</strong>
                      {pkg.badge ? (
                        <StatusBadge tone={isSelected || pkg.highlight ? 'success' : 'primary'}>
                          {pkg.badge}
                        </StatusBadge>
                      ) : null}
                    </div>
                    <div
                      style={{
                        fontSize: 20,
                        fontWeight: 700,
                        color: isSelected ? '#6ee7b7' : '#ffffff',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {formatBRL(pkg.priceBrl)}
                    </div>
                    <div className="nl-helper" style={{ textAlign: 'left' }}>
                      {pkg.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="nl-banner nl-banner-info">
              <ShieldCheck size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                Mensagens na TV, Trava Remota e Limpar TV continuam incluídos sem custo
                adicional. Você pode testar alterações na prévia 16:9 quantas vezes quiser antes de
                publicar.
              </span>
            </div>

            <div className="nl-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="nl-btn nl-btn-secondary" onClick={onClose}>
                Cancelar
              </button>
              <button
                type="button"
                className="nl-btn nl-btn-primary"
                disabled={creating}
                onClick={() => void handleGeneratePix()}
              >
                <QrCode size={16} aria-hidden="true" />
                {creating ? 'Gerando QR Code PIX...' : 'Gerar QR Code PIX'}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};

export { Sparkles };
