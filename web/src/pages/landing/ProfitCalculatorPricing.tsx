import React, { useState } from 'react';
import '../../styles/landing-conversion.css';
import {
  ArrowRight,
  Bank,
  Broom,
  ChatCircleText,
  CheckCircle,
  LockKey,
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
  const retentionPercent =
    grossRevenue > 0
      ? Math.min(100, Math.max(0, Math.round((netProfit / grossRevenue) * 100)))
      : 0;

  const clientsPct = `${((clients - 5) / (400 - 5)) * 100}%`;
  const pricePct = `${((monthlyPrice - 20) / (80 - 20)) * 100}%`;

  return (
    <section id="preco" className="nl-site-section" aria-labelledby="preco-titulo">
      <div className="nl-site-container">
        <div className="nl-site-section-head">
          <h2 id="preco-titulo" className="nl-site-h2">
            Pagamento único que cresce junto com a sua revenda
          </h2>
          <p className="nl-site-sub">
            Teste grátis por 2 horas sem cartão. Pague uma única vez para ativar sua marca, sem mensalidade por aparelho e sem taxa no seu PIX.
          </p>
        </div>

        <div className="nl-conv-pricing-stack">
          {/* Faixa 1 — Comparacao Direta de Planos (2 colunas generosas) */}
          <div className="nl-conv-plans-grid">
            <article className="nl-conv-plan nl-conv-plan-obsidian" data-testid="plan-card-trial">
              <div className="nl-conv-plan-body">
                <div className="nl-conv-plan-top">
                  <div className="nl-conv-plan-head">
                    <h3 className="nl-conv-plan-name">Teste Grátis (2 horas)</h3>
                  </div>

                  <div className="nl-conv-plan-price-row">
                    <span className="nl-conv-plan-price">R$ 0</span>
                    <span className="nl-conv-plan-period">/ 2 horas · até 5 clientes</span>
                  </div>
                  <p className="nl-conv-plan-sub">Sem cartão de crédito • Liberação na hora</p>
                </div>

                <ul className="nl-conv-plan-list">
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="duotone" aria-hidden="true" className="nl-conv-plan-check-obsidian" />
                    <span>
                      Até <strong>5 clientes</strong> ativos para validar sua operação sem compromisso
                    </span>
                  </li>
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="duotone" aria-hidden="true" className="nl-conv-plan-check-obsidian" />
                    <span>
                      <strong>Prévia 16:9 ao vivo</strong> da sua marca na TV antes de publicar
                    </span>
                  </li>
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="duotone" aria-hidden="true" className="nl-conv-plan-check-obsidian" />
                    <span>
                      Experimente <strong>Cadastros por IA</strong> por foto ou voz na hora
                    </span>
                  </li>
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="duotone" aria-hidden="true" className="nl-conv-plan-check-obsidian" />
                    <span>Link curto pronto para instalar sem PC e controle remoto completo</span>
                  </li>
                </ul>
              </div>

              <a href="#testar-gratis" className="nl-site-btn nl-site-btn-secondary nl-site-btn-lg nl-conv-plan-cta">
                Começar Teste Grátis 2h
                <ArrowRight size={16} weight="bold" aria-hidden="true" />
              </a>
            </article>

            <article className="nl-conv-plan nl-conv-plan-titanium" data-testid="plan-card-fixed">
              <div className="nl-conv-plan-body">
                <div className="nl-conv-plan-top">
                  <div className="nl-conv-plan-head">
                    <h3 className="nl-conv-plan-name">Plano Revendedor</h3>
                    <span className="nl-conv-plan-label">Mais escolhido</span>
                  </div>

                  <div className="nl-conv-plan-price-row">
                    <span className="nl-conv-plan-price">R$ 100</span>
                    <span className="nl-conv-plan-period">pagamento único · até 100 clientes</span>
                  </div>
                  <p className="nl-conv-plan-sub">Pague uma única vez • Sem mensalidade • Sem fidelidade</p>
                </div>

                <ul className="nl-conv-plan-list">
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="fill" aria-hidden="true" className="nl-conv-plan-check-titanium" />
                    <span>
                      Carteira com <strong>até 100 clientes</strong> ativos em pagamento único (sem mensalidade)
                    </span>
                  </li>
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="fill" aria-hidden="true" className="nl-conv-plan-check-titanium" />
                    <span>
                      <strong>Montagem inicial completa inclusa:</strong> visual da sua marca e seu App de TV
                    </span>
                  </li>
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="fill" aria-hidden="true" className="nl-conv-plan-check-titanium" />
                    <span>
                      <strong>Cadastros por IA</strong> liberados na primeira semana para importar sua base
                    </span>
                  </li>
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="fill" aria-hidden="true" className="nl-conv-plan-check-titanium" />
                    <span>
                      <strong>Controle Total à distância:</strong> limpar TV, trocar app, login na tela e trava
                    </span>
                  </li>
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="fill" aria-hidden="true" className="nl-conv-plan-check-titanium" />
                    <span>
                      <strong>PIX automático taxa zero</strong> caindo direto na sua conta bancária
                    </span>
                  </li>
                  <li className="nl-conv-plan-item">
                    <CheckCircle size={18} weight="fill" aria-hidden="true" className="nl-conv-plan-check-titanium" />
                    <span>
                      <strong>VPN Própria integrada</strong> deixando seu app livre de bloqueio de qualquer operadora
                    </span>
                  </li>
                </ul>
              </div>

              <a href="#testar-gratis" className="nl-site-btn nl-site-btn-dark nl-site-btn-lg nl-conv-plan-cta">
                Ativar Plano Revendedor
                <ArrowRight size={16} weight="bold" aria-hidden="true" />
              </a>
            </article>
          </div>

          {/* Faixa 2 — Calculadora Interativa de Lucro (Largura total, 2 colunas) */}
          <div className="nl-conv-calc" data-testid="landing-profit-calculator">
            <div className="nl-conv-calc-controls">
              <div>
                <h3 className="nl-conv-calc-title">Simule o retorno da sua revenda</h3>
                <p className="nl-conv-calc-sub">
                  Ajuste sua carteira até 400 clientes (+R$ 50 pagamento único a cada +100 clientes) e veja seu retorno já no 1º mês.
                </p>
              </div>

              <div className="nl-conv-slider-group">
                <div className="nl-conv-slider-head">
                  <label htmlFor="calc-clients" className="nl-conv-slider-label">
                    Clientes ativos na sua revenda
                  </label>
                  <span className="nl-conv-slider-value nl-conv-slider-value-accent" data-testid="calc-clients-value">
                    {clients} clientes
                  </span>
                </div>
                <input
                  id="calc-clients"
                  type="range"
                  min={5}
                  max={400}
                  step={1}
                  className="nl-conv-range"
                  style={{ '--nl-range-pct': clientsPct } as React.CSSProperties}
                  value={clients}
                  onChange={(e) => setClients(Number(e.target.value))}
                />
                <div className="nl-conv-range-ticks">
                  <span>5</span>
                  <span>100 (R$ 100)</span>
                  <span>200 (R$ 150)</span>
                  <span>400 (R$ 250)</span>
                </div>
              </div>

              <div className="nl-conv-slider-group">
                <div className="nl-conv-slider-head">
                  <label htmlFor="calc-price" className="nl-conv-slider-label">
                    Mensalidade média por cliente
                  </label>
                  <span className="nl-conv-slider-value" data-testid="calc-price-value">
                    {formatBrl(monthlyPrice)}
                  </span>
                </div>
                <input
                  id="calc-price"
                  type="range"
                  min={20}
                  max={80}
                  step={1}
                  className="nl-conv-range"
                  style={{ '--nl-range-pct': pricePct } as React.CSSProperties}
                  value={monthlyPrice}
                  onChange={(e) => setMonthlyPrice(Number(e.target.value))}
                />
                <div className="nl-conv-range-ticks">
                  <span>R$ 20</span>
                  <span>R$ 35</span>
                  <span>R$ 80</span>
                </div>
              </div>

              <label htmlFor="calc-include-ai" className="nl-conv-ai-toggle">
                <input
                  id="calc-include-ai"
                  type="checkbox"
                  className="nl-conv-ai-checkbox"
                  checked={includeAiMonthly}
                  onChange={(e) => setIncludeAiMonthly(e.target.checked)}
                />
                <span>
                  Incluir pacote mensal de Cadastros por IA opcional{' '}
                  <span className="nl-conv-ai-price">(+R$ 50/mês)</span>
                </span>
              </label>
            </div>

            <div className="nl-conv-calc-results">
              <div className="nl-conv-calc-pair">
                <div className="nl-conv-calc-metric">
                  <span className="nl-conv-calc-metric-label">Faturamento mensal bruto</span>
                  <strong className="nl-conv-calc-metric-value" data-testid="calc-gross-revenue">
                    {formatBrl(grossRevenue)}
                  </strong>
                  <span className="nl-conv-calc-metric-meta">
                    {clients} × {formatBrl(monthlyPrice)}
                  </span>
                </div>

                <div className="nl-conv-calc-metric">
                  <span className="nl-conv-calc-metric-label">Investimento único da plataforma</span>
                  <strong className="nl-conv-calc-metric-value" data-testid="calc-platform-cost">
                    {formatBrl(totalPlatformCost)}
                  </strong>
                  <span className="nl-conv-calc-metric-meta">
                    {extraPacks > 0 ? `Pagamento único · Base + ${extraPacks * 100} clientes` : 'Pagamento único · Até 100 clientes'}
                    {includeAiMonthly ? ' + IA opcional' : ''}
                  </span>
                </div>
              </div>

              <div className="nl-conv-calc-hero-result">
                <span className="nl-conv-calc-net-label">Lucro líquido já no 1º mês</span>
                <strong className="nl-conv-calc-net-value" data-testid="calc-net-profit">
                  {formatBrl(netProfit)}
                </strong>

                <div className="nl-conv-margin-block">
                  <div
                    className="nl-conv-margin-track"
                    role="progressbar"
                    aria-label="Percentual do faturamento retido"
                    aria-valuenow={retentionPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="nl-conv-margin-fill"
                      style={{ transform: `scaleX(${retentionPercent / 100})` }}
                    />
                  </div>
                  <p className="nl-conv-margin-caption">
                    <strong>{retentionPercent}%</strong> do faturamento livre já no 1º mês
                  </p>
                </div>
              </div>

              <div className="nl-conv-calc-footnote">
                A partir do 2º mês seu custo de plataforma é <strong>R$ 0,00</strong>: 100% da mensalidade dos clientes fica livre no seu bolso.
              </div>
            </div>
          </div>

          {/* Faixa 3: Expansao e Itens Sempre Inclusos (hairlines limpas, sem cards aninhados) */}
          <div className="nl-conv-addons-band" data-testid="landing-v4-pricing-addons">
            <p className="nl-conv-addons-caption">
              Expansão transparente quando sua revenda crescer, sem fidelidade:
            </p>

            <div className="nl-conv-addons-grid">
              <div className="nl-conv-addon-col">
                <div className="nl-conv-addon-title">
                  <TrendUp size={16} weight="bold" aria-hidden="true" className="nl-conv-addon-icon" />
                  <span>Expansão de carteira</span>
                </div>
                <div className="nl-conv-addon-price">
                  <strong>+R$ 50</strong>
                  <span>pagamento único por +100 clientes</span>
                </div>
                <p className="nl-conv-addon-desc">
                  Escale para 200, 300, 400+ clientes sem mensalidade, pagando uma única vez por lote.
                </p>
              </div>

              <div className="nl-conv-addon-col">
                <div className="nl-conv-addon-title">
                  <Sparkle size={16} weight="bold" aria-hidden="true" className="nl-conv-addon-icon" />
                  <span>Cadastros por IA (opcional após 1ª semana)</span>
                </div>
                <div className="nl-conv-addon-price">
                  <strong>R$ 50</strong>
                  <span>/mês</span>
                </div>
                <p className="nl-conv-addon-desc">
                  Ative somente nos meses em que quiser importar novas listas por foto ou voz.
                </p>
              </div>

              <div className="nl-conv-addon-col">
                <div className="nl-conv-addon-title">
                  <Stack size={16} weight="bold" aria-hidden="true" className="nl-conv-addon-icon" />
                  <span>Atualizações extras sob demanda</span>
                </div>
                <div className="nl-conv-addon-price">
                  <strong>R$ 20</strong>
                  <span>avulsa · 3 por R$ 50 · 6 por R$ 90</span>
                </div>
                <p className="nl-conv-addon-desc">
                  Prévia 16:9 sempre grátis para testar novas artes ou APK antes de publicar.
                </p>
              </div>
            </div>
          </div>

          <div className="nl-conv-included-strip" data-testid="landing-base-included">
            <span className="nl-conv-included-title">Sempre inclusos sem custo extra:</span>
            <div className="nl-conv-included-list">
              <span className="nl-conv-included-item">
                <ChatCircleText size={16} weight="duotone" aria-hidden="true" className="nl-conv-included-icon" />
                Mensagens na TV
              </span>
              <span className="nl-conv-included-item">
                <LockKey size={16} weight="duotone" aria-hidden="true" className="nl-conv-included-icon" />
                Trava Remota
              </span>
              <span className="nl-conv-included-item">
                <Broom size={16} weight="duotone" aria-hidden="true" className="nl-conv-included-icon" />
                Limpar TV Turbo
              </span>
              <span className="nl-conv-included-item">
                <SlidersHorizontal size={16} weight="duotone" aria-hidden="true" className="nl-conv-included-icon" />
                Controle à Distância
              </span>
              <span className="nl-conv-included-item">
                <Bank size={16} weight="duotone" aria-hidden="true" className="nl-conv-included-icon" />
                PIX Taxa Zero
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
