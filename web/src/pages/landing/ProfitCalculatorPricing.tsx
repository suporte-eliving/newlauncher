import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle,
  CurrencyCircleDollar,
  Sparkle,
} from './icons';

function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export const ProfitCalculatorPricing: React.FC = () => {
  const [clients, setClients] = useState(45);
  const [monthlyPrice, setMonthlyPrice] = useState(35);

  const grossRevenue = clients * monthlyPrice;
  const fixedPlatformCost = 100;
  const netProfit = Math.max(0, grossRevenue - fixedPlatformCost);
  // Comparativo honesto frente a plataformas que cobram ~R$ 5/mês por crédito/aparelho
  const perDeviceCompetitorCost = clients * 5;
  const monthlySavings = Math.max(0, perDeviceCompetitorCost - fixedPlatformCost);

  return (
    <section id="preco" className="nl-site-section" aria-labelledby="preco-titulo">
      <div className="nl-site-container">
        <div className="nl-site-section-head">
          <span className="nl-site-kicker">
            <CurrencyCircleDollar size={14} weight="bold" aria-hidden="true" />
            Preço fixo transparente
          </span>
          <h2 id="preco-titulo" className="nl-site-h2">
            Simule quanto sobra no seu bolso pagando apenas R$ 100/mês fixo
          </h2>
          <p className="nl-site-sub">
            Sem crédito obrigatório por TV Box e sem comissão sobre seus recebimentos PIX. Seu faturamento cresce, seu custo na plataforma continua fixo.
          </p>
        </div>

        <div className="nl-site-pricing-layout">
          {/* Calculadora Interativa de Lucro */}
          <div className="nl-site-surface" data-testid="landing-profit-calculator">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20, height: '100%', justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.22rem', margin: '0 0 6px' }}>
                  Calculadora de Lucro do Revendedor
                </h3>
                <p style={{ fontSize: '0.88rem', color: 'var(--nls-text-muted)', margin: '0 0 20px' }}>
                  Arraste os controles para simular sua carteira real de clientes ativos.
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
                      max={100}
                      step={1}
                      className="nl-site-range"
                      value={clients}
                      onChange={(e) => setClients(Number(e.target.value))}
                    />
                    <div className="nl-site-mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--nls-text-subtle)', marginTop: 4 }}>
                      <span>5</span>
                      <span>50</span>
                      <span>100 clientes</span>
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
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem' }}>
                  <span style={{ color: 'var(--nls-text-muted)' }}>Custo fixo NewLauncher</span>
                  <strong className="nl-site-mono">{formatBrl(fixedPlatformCost)}/mês</strong>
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

          {/* 2 Planos Transparentes */}
          <div className="nl-site-plans-pair">
            <article className="nl-site-plan-card">
              <div>
                <span className="nl-site-kicker" style={{ marginBottom: 6 }}>
                  Sem compromisso
                </span>
                <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.35rem', margin: '0 0 8px' }}>
                  Teste Grátis (2 horas)
                </h3>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 14 }}>
                  <span className="nl-site-mono" style={{ fontSize: '2.1rem', fontWeight: 700 }}>
                    R$ 0
                  </span>
                  <span style={{ fontSize: '0.85rem', color: 'var(--nls-text-muted)' }}>/ 2 horas completas</span>
                </div>

                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.88rem', color: '#d1d5db' }}>
                  <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                    Até 5 clientes ativos para testar na prática
                  </li>
                  <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                    Acesso imediato após cadastro (sem cartão)
                  </li>
                  <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                    Todas as funções liberadas: White Label, PIX e Smart VPN
                  </li>
                  <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                    Ative uma TV Box real com código curto em 30 segundos
                  </li>
                </ul>
              </div>

              <a href="#testar-gratis" className="nl-site-btn nl-site-btn-secondary" style={{ width: '100%' }}>
                Começar Teste Grátis 2h
                <ArrowRight size={15} weight="bold" aria-hidden="true" />
              </a>
            </article>

            <article className="nl-site-plan-card nl-site-plan-card-featured">
              <div>
                <span className="nl-site-kicker" style={{ marginBottom: 6 }}>
                  <Sparkle size={13} weight="bold" aria-hidden="true" />
                  Mais escolhido
                </span>
                <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.35rem', margin: '0 0 8px' }}>
                  Plano Fixo Revendedor
                </h3>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 14 }}>
                  <span className="nl-site-mono" style={{ fontSize: '2.1rem', fontWeight: 700, color: '#6ee7b7' }}>
                    R$ 100
                  </span>
                  <span style={{ fontSize: '0.85rem', color: 'var(--nls-text-muted)' }}>/mês fixo</span>
                </div>

                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.88rem', color: '#e5e7eb' }}>
                  <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                    Até 100 clientes ativos no mesmo valor mensal
                  </li>
                  <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                    Zero taxa no PIX e zero crédito obrigatório por TV
                  </li>
                  <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                    Sua marca na TV + APK v3.0.1 + Instalador Windows
                  </li>
                  <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                    Smart VPN seletiva BR + 16 comandos + Limpar TV
                  </li>
                </ul>
              </div>

              <a href="#testar-gratis" className="nl-site-btn nl-site-btn-primary" style={{ width: '100%' }}>
                Testar 2h e Ativar Plano Fixo
                <ArrowRight size={15} weight="bold" aria-hidden="true" />
              </a>
            </article>
          </div>
        </div>
      </div>
    </section>
  );
};
