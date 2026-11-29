import React, { useState } from 'react';
import {
  ArrowRight,
  Bank,
  Broom,
  ChatCircleText,
  CheckCircle,
  CurrencyCircleDollar,
  LockKey,
  PlusCircle,
  SlidersHorizontal,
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
            Planos simples e transparentes
          </span>
          <h2 id="preco-titulo" className="nl-site-h2">
            Plano fixo que cresce junto com a sua revenda
          </h2>
          <p className="nl-site-sub">
            Comece testando grátis por 2 horas sem cartão. Sem cobrar por aparelho, sem taxa no seu PIX e com tudo pronto para profissionalizar suas TV Boxes.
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
                      minHeight: 44,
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
                      style={{ accentColor: '#10b981', width: 18, height: 18, flexShrink: 0 }}
                    />
                    <span>
                      Incluir pacote mensal de Cadastros por IA opcional (<strong>+R$ 50/mês</strong>)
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
                      Economia estimada de <strong className="nl-site-mono" style={{ color: '#6ee7b7' }}>{formatBrl(monthlySavings)}/mês</strong> frente a plataformas que cobram R$ 5 por aparelho.
                    </>
                  ) : (
                    'Sem taxa sobre PIX: 100% do valor pago pelo cliente cai direto na sua conta.'
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 2 Cartões Principais */}
          <div className="nl-site-plans-pair">
            <article className="nl-site-plan-card" data-testid="plan-card-trial">
              <div>
                <span className="nl-site-kicker" style={{ marginBottom: 6 }}>
                  Sem cartão • Liberação na hora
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
                    <span>Até <strong>5 clientes</strong> ativos para testar tudo na prática sem cartão</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span><strong>Prévia 16:9 ao vivo</strong> da sua marca na TV antes de publicar</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span>Experimente <strong>Cadastros por IA</strong> por foto ou voz na hora</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span>Ative uma TV Box real com link curto e código de 6 números</span>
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
                  Mais escolhido • Tudo pronto para vender
                </span>
                <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.32rem', margin: '0 0 8px' }}>
                  Plano Revendedor
                </h3>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 14 }}>
                  <span className="nl-site-mono" style={{ fontSize: '2.1rem', fontWeight: 700, color: '#6ee7b7' }}>
                    R$ 100
                  </span>
                  <span style={{ fontSize: '0.85rem', color: 'var(--nls-text-muted)' }}>até 100 clientes</span>
                </div>

                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.86rem', color: '#e5e7eb' }}>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span>Até <strong>100 clientes ativos</strong> em plano fixo (zero cobrança por TV)</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span><strong>Montagem inicial completa inclusa:</strong> visual da sua marca, seu App de TV e PIX automático taxa R$ 0,00</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <Sparkle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span><strong>Cadastros por IA</strong> liberados na primeira semana para importar sua carteira por foto ou voz</span>
                  </li>
                  <li style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 2 }} />
                    <span><strong>Controle Total à distância incluso:</strong> Limpar TV, trocar app, enviar login na tela, avisos e trava remota</span>
                  </li>
                </ul>
              </div>

              <a href="#testar-gratis" className="nl-site-btn nl-site-btn-primary" style={{ width: '100%' }}>
                Testar 2h Grátis e Começar Agora
                <ArrowRight size={15} weight="bold" aria-hidden="true" />
              </a>
            </article>
          </div>
        </div>

        {/* Bloco Compacto & Elegante de Expansão e Recursos Sob Demanda */}
        <div className="nl-site-extras-strip" data-testid="landing-v4-pricing-addons">
          <p className="nl-site-extras-head">
            Precisa crescer acima de 100 clientes ou adicionar extras depois? Sem fidelidade:
          </p>

          <div className="nl-site-extras-grid">
            <div className="nl-site-extra-item">
              <div className="nl-site-extra-title">
                <TrendUp size={15} weight="bold" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                <span>Expandir carteira</span>
              </div>
              <div className="nl-site-extra-price">
                <strong className="nl-site-mono">+R$ 50</strong>
                <span>/ +100 clientes</span>
              </div>
              <p className="nl-site-extra-desc">
                200, 300, 400+ clientes direto no painel
              </p>
            </div>

            <div className="nl-site-extra-item">
              <div className="nl-site-extra-title">
                <Sparkle size={15} weight="bold" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                <span>Cadastros por IA contínuo (opcional)</span>
              </div>
              <div className="nl-site-extra-price">
                <strong className="nl-site-mono">R$ 50</strong>
                <span>/ mês via PIX</span>
              </div>
              <p className="nl-site-extra-desc">
                Ative só nos meses em que quiser importar novas listas por foto ou voz
              </p>
            </div>

            <div className="nl-site-extra-item">
              <div className="nl-site-extra-title">
                <Stack size={15} weight="bold" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                <span>Atualizações extras de marca ou APK</span>
              </div>
              <div className="nl-site-extra-price">
                <strong className="nl-site-mono">Sob demanda</strong>
              </div>
              <p className="nl-site-extra-desc">
                Prévia 16:9 sempre grátis · ao publicar nova versão: R$ 20 avulsa, 3 por R$ 50 ou 6 por R$ 90
              </p>
            </div>
          </div>
        </div>

        {/* Faixa de recursos sempre inclusos sem custo extra */}
        <div className="nl-site-base-included-bar" data-testid="landing-base-included">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#a7f3d0' }}>
            <PlusCircle size={17} weight="duotone" aria-hidden="true" />
            Sempre inclusos sem custo extra:
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 18px', color: '#e5e7eb', fontWeight: 600 }}>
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
              Limpar TV Turbo
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <SlidersHorizontal size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
              Controle à Distância
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Bank size={15} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
              PIX Taxa Zero
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};
