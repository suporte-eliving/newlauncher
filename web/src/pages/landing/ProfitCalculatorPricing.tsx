import React, { useState } from 'react';
import {
  ArrowRight,
  Broom,
  ChatCircleText,
  CheckCircle,
  CurrencyCircleDollar,
  Image,
  LockKey,
  PlusCircle,
  Sparkle,
  Stack,
  TrendUp,
} from './icons';

function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export const ProfitCalculatorPricing: React.FC = () => {
  const [clients, setClients] = useState(45);
  const [monthlyPrice, setMonthlyPrice] = useState(35);
  const [includeAiMonthly, setIncludeAiMonthly] = useState(false);

  const extraPacks = Math.max(0, Math.ceil((clients - 100) / 100));
  const basePlatformCost = 100 + extraPacks * 50;
  const aiMonthlyCost = includeAiMonthly ? 50 : 0;
  const totalPlatformCost = basePlatformCost + aiMonthlyCost;

  const grossRevenue = clients * monthlyPrice;
  const netProfit = Math.max(0, grossRevenue - totalPlatformCost);
  // Comparativo honesto frente a plataformas que cobram ~R$ 5/mês por crédito/aparelho
  const perDeviceCompetitorCost = clients * 5;
  const monthlySavings = Math.max(0, perDeviceCompetitorCost - totalPlatformCost);

  return (
    <section id="preco" className="nl-site-section" aria-labelledby="preco-titulo">
      <div className="nl-site-container">
        <div className="nl-site-section-head">
          <span className="nl-site-kicker">
            <CurrencyCircleDollar size={14} weight="bold" aria-hidden="true" />
            Proposta Comercial Oficial v4.3
          </span>
          <h2 id="preco-titulo" className="nl-site-h2">
            Entrada fixa de R$ 100 para até 100 clientes com 1ª montagem completa grátis
          </h2>
          <p className="nl-site-sub">
            Comece no Teste Grátis de 2 horas sem cartão. Ao ativar, você ganha imagem, app/APK, PIX na tela e 7 dias grátis de IA GPT-6 Luna — e só paga trocas futuras quando publicar mudanças.
          </p>
        </div>

        <div className="nl-site-pricing-layout">
          {/* Calculadora Interativa de Lucro v4.3 */}
          <div className="nl-site-surface" data-testid="landing-profit-calculator">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20, height: '100%', justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.22rem', margin: '0 0 6px' }}>
                  Calculadora de Lucro do Revendedor
                </h3>
                <p style={{ fontSize: '0.88rem', color: 'var(--nls-text-muted)', margin: '0 0 20px' }}>
                  Simule sua carteira até 400 clientes (+R$ 50 a cada +100 clientes) e veja quanto sobra no bolso.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                      <label htmlFor="calc-clients" className="nl-site-label">
                        Clientes ativos na sua revenda
                      </label>
                      <span className="nl-site-mono" data-testid="calc-clients-value" style={{ fontSize: '1.05rem', fontWeight: 700, color: '#6ee7b7' }}>
                        {clients} clientes
                      </span>
                    </div>
                    <input
                      id="calc-clients"
                      type="range"
                      min={5}
                      max={400}
                      step={1}
                      className="nl-site-range"
                      value={clients}
                      onChange={(e) => setClients(Number(e.target.value))}
                    />
                    <div className="nl-site-mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--nls-text-subtle)', marginTop: 4 }}>
                      <span>5</span>
                      <span>100 (R$ 100)</span>
                      <span>200 (R$ 150)</span>
                      <span>400 (R$ 250)</span>
                    </div>
                  </div>

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                      <label htmlFor="calc-price" className="nl-site-label">
                        Mensalidade cobrada por cliente
                      </label>
                      <span className="nl-site-mono" data-testid="calc-price-value" style={{ fontSize: '1.05rem', fontWeight: 700, color: '#f4f5f7' }}>
                        {formatBrl(monthlyPrice)}
                      </span>
                    </div>
                    <input
                      id="calc-price"
                      type="range"
                      min={20}
                      max={80}
                      step={1}
                      className="nl-site-range"
                      value={monthlyPrice}
                      onChange={(e) => setMonthlyPrice(Number(e.target.value))}
                    />
                    <div className="nl-site-mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--nls-text-subtle)', marginTop: 4 }}>
                      <span>R$ 20</span>
                      <span>R$ 35</span>
                      <span>R$ 80</span>
                    </div>
                  </div>

                  <label
                    htmlFor="calc-include-ai"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: includeAiMonthly ? 'rgba(16, 185, 129, 0.12)' : 'rgba(255, 255, 255, 0.03)',
                      border: includeAiMonthly ? '1px solid rgba(16, 185, 129, 0.42)' : '1px solid var(--nls-border)',
                      cursor: 'pointer',
                      fontSize: '0.82rem',
                      color: '#e5e7eb',
                    }}
                  >
                    <input
                      id="calc-include-ai"
                      type="checkbox"
                      checked={includeAiMonthly}
                      onChange={(e) => setIncludeAiMonthly(e.target.checked)}
                      style={{ accentColor: '#10b981', width: 16, height: 16, flexShrink: 0 }}
                    />
                    <span>
                      Incluir Cadastro por IA GPT-6 Luna opcional (<strong>+R$ 50/mês</strong> após 7 dias grátis)
                    </span>
                  </label>
                </div>
              </div>

              <div
                style={{
                  borderRadius: 14,
                  background: 'rgba(9, 9, 11, 0.78)',
                  border: '1px solid var(--nls-border)',
                  padding: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem' }}>
                  <span style={{ color: 'var(--nls-text-muted)' }}>Faturamento mensal bruto</span>
                  <strong className="nl-site-mono" data-testid="calc-gross-revenue">
                    {formatBrl(grossRevenue)}
                  </strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem', gap: 10 }}>
                  <span style={{ color: 'var(--nls-text-muted)' }}>
                    Plataforma NewLauncher
                    {extraPacks > 0 ? ` (+${extraPacks * 100} clientes)` : ' (até 100 clientes)'}
                    {includeAiMonthly ? ' + IA' : ''}
                  </span>
                  <strong className="nl-site-mono" data-testid="calc-platform-cost">
                    {formatBrl(totalPlatformCost)}/mês
                  </strong>
                </div>
                <div
                  style={{
                    borderTop: '1px solid var(--nls-border)',
                    paddingTop: 10,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                  }}
                >
                  <span style={{ fontWeight: 700, fontSize: '0.94rem' }}>Lucro líquido retido</span>
                  <strong
                    className="nl-site-mono"
                    data-testid="calc-net-profit"
                    style={{ fontSize: '1.45rem', color: '#34d399' }}
                  >
                    {formatBrl(netProfit)}
                  </strong>
                </div>
                <div style={{ fontSize: '0.78rem', color: '#9ca3af' }}>
                  {monthlySavings > 0 ? (
                    <>
                      Economia estimada de <strong className="nl-site-mono" style={{ color: '#6ee7b7' }}>{formatBrl(monthlySavings)}/mês</strong> frente a plataformas que cobram R$ 5 por crédito/aparelho.
                    </>
                  ) : (
                    'Sem taxa sobre PIX: 100% do valor pago pelo cliente cai direto na sua conta.'
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 2 Planos Principais v4.3 */}
          <div className="nl-site-plans-pair">
            <article className="nl-site-plan-card" data-testid="plan-card-trial">
              <div>
                <span className="nl-site-kicker" style={{ marginBottom: 6 }}>
                  Sem cartão • Modo demonstração
                </span>
                <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.32rem', margin: '0 0 8px' }}>
                  Teste Grátis (2 horas)
                </h3>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 14 }}>
                  <span className="nl-site-mono" style={{ fontSize: '2.1rem', fontWeight: 700 }}>
                    R$ 0
                  </span>
                  <span style={{ fontSize: '0.85rem', color: 'var(--nls-text-muted)' }}>/ 2 horas · até 5 clientes</span>
                </div>

                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.86rem', color: '#d1d5db' }}>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span>Até <strong>5 clientes</strong> ativos para validar na prática sem cadastrar cartão</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span>Modo demonstração com <strong>prévia 16:9 Cinema 4K ao vivo</strong></span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span>Até <strong>3 cadastros degustação na IA GPT-6 Luna</strong> (foto ou voz)</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span>Ative uma TV Box real com código curto em 30 segundos</span>
                  </li>
                </ul>
              </div>

              <a href="#testar-gratis" className="nl-site-btn nl-site-btn-secondary" style={{ width: '100%' }}>
                Começar Teste Grátis 2h
                <ArrowRight size={15} weight="bold" aria-hidden="true" />
              </a>
            </article>

            <article className="nl-site-plan-card nl-site-plan-card-featured" data-testid="plan-card-fixed">
              <div>
                <span className="nl-site-kicker" style={{ marginBottom: 6 }}>
                  <Sparkle size={13} weight="bold" aria-hidden="true" />
                  1ª Montagem Completa Grátis
                </span>
                <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.32rem', margin: '0 0 8px' }}>
                  Entrada Fixa Revendedor
                </h3>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 14 }}>
                  <span className="nl-site-mono" style={{ fontSize: '2.1rem', fontWeight: 700, color: '#6ee7b7' }}>
                    R$ 100
                  </span>
                  <span style={{ fontSize: '0.85rem', color: 'var(--nls-text-muted)' }}>até 100 clientes</span>
                </div>

                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 9, fontSize: '0.85rem', color: '#e5e7eb' }}>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <Image size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span><strong>1 imagem gratuita</strong> no dashboard / tela da TV (logo, banner, fundo ou carrossel)</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span><strong>1 configuração/upload gratuito de App/APK</strong> (app principal, APK direto ou atalhos da frente)</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span><strong>1ª configuração gratuita de PIX na tela</strong> e baixa automática (taxa R$ 0,00)</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <Sparkle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span><strong>7 dias grátis de Cadastro por IA (GPT-6 Luna — Foto em lote e Fala)</strong> 100% liberado</span>
                  </li>
                </ul>
              </div>

              <a href="#testar-gratis" className="nl-site-btn nl-site-btn-primary" style={{ width: '100%' }}>
                Testar 2h e Ativar Entrada Fixa
                <ArrowRight size={15} weight="bold" aria-hidden="true" />
              </a>
            </article>
          </div>
        </div>

        {/* Tabela Transparente v4.3: Trocas Sob Demanda + IA Mensal Opcional + Expansão +100 Clientes */}
        <div className="nl-site-pricing-addons" data-testid="landing-v4-pricing-addons">
          <article className="nl-site-surface">
            <span className="nl-site-kicker">
              <Stack size={14} weight="bold" aria-hidden="true" />
              Trocas futuras sob demanda
            </span>
            <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.15rem', margin: '0 0 8px' }}>
              Teste ilimitado na prévia 16:9 — pague só ao publicar
            </h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--nls-text-muted)', margin: '0 0 14px', lineHeight: 1.5 }}>
              Após usar sua 1ª montagem grátis, só consome crédito quando publicar nova imagem, app/APK ou alteração de PIX em produção:
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="nl-site-pack-row">
                <span>1 alteração avulsa</span>
                <strong className="nl-site-mono" style={{ color: '#f4f5f7' }}>R$ 20</strong>
              </div>
              <div className="nl-site-pack-row nl-site-pack-row-highlight">
                <span>
                  Pacote 3 alterações{' '}
                  <small style={{ color: '#6ee7b7', fontWeight: 600 }}>(economize R$ 10)</small>
                </span>
                <strong className="nl-site-mono" style={{ color: '#6ee7b7' }}>R$ 50</strong>
              </div>
              <div className="nl-site-pack-row nl-site-pack-row-highlight">
                <span>
                  Pacote 6 alterações{' '}
                  <small style={{ color: '#6ee7b7', fontWeight: 600 }}>(economize R$ 30)</small>
                </span>
                <strong className="nl-site-mono" style={{ color: '#6ee7b7' }}>R$ 90</strong>
              </div>
            </div>
          </article>

          <article className="nl-site-surface">
            <span className="nl-site-kicker">
              <Sparkle size={14} weight="bold" aria-hidden="true" />
              IA GPT-6 Luna mensal opcional
            </span>
            <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.15rem', margin: '0 0 8px' }}>
              Continue usando foto em lote e voz após os 7 dias grátis
            </h3>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, margin: '10px 0 12px' }}>
              <span className="nl-site-mono" style={{ fontSize: '1.85rem', fontWeight: 700, color: '#6ee7b7' }}>
                R$ 50
              </span>
              <span style={{ fontSize: '0.84rem', color: 'var(--nls-text-muted)' }}>/mês via PIX (opcional)</span>
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--nls-text-muted)', margin: 0, lineHeight: 1.55 }}>
              Sem fidelidade: renove apenas nos meses em que quiser cadastrar clientes por foto de caderno/WhatsApp/planilha (5–20 em lote) ou comando de voz.
            </p>
          </article>

          <article className="nl-site-surface">
            <span className="nl-site-kicker">
              <TrendUp size={14} weight="bold" aria-hidden="true" />
              Expansão de carteira
            </span>
            <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.15rem', margin: '0 0 8px' }}>
              Escale sua base sem trocar de plataforma
            </h3>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, margin: '10px 0 12px' }}>
              <span className="nl-site-mono" style={{ fontSize: '1.85rem', fontWeight: 700, color: '#6ee7b7' }}>
                +R$ 50
              </span>
              <span style={{ fontSize: '0.84rem', color: 'var(--nls-text-muted)' }}>por +100 clientes</span>
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--nls-text-muted)', margin: 0, lineHeight: 1.55 }}>
              Pacotes adicionais de <strong>+100 clientes</strong> (200, 300, 400...) liberados direto via PIX no painel — sem crédito por TV e sem taxa de recebimento.
            </p>
          </article>
        </div>

        {/* Faixa de recursos sempre inclusos na base sem custo extra */}
        <div className="nl-site-base-included-bar" data-testid="landing-base-included">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#a7f3d0' }}>
            <PlusCircle size={17} weight="duotone" aria-hidden="true" />
            Incluídos na base sem custo extra:
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, color: '#e5e7eb', fontWeight: 600 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ChatCircleText size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
              Mensagens na TV
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <LockKey size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
              Trava Remota
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Broom size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
              Limpador On-Device
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};
