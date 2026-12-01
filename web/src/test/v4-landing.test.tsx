import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext';
import { InteractiveTvSimulator } from '../pages/landing/InteractiveTvSimulator';
import { LandingPage } from '../pages/landing/LandingPage';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

const LANDING_DIR = path.resolve(__dirname, '../pages/landing');
const INDEX_HTML_PATH = path.resolve(__dirname, '../../index.html');

describe('NewLauncher v4.3 — Site Comercial (Landing Page) e Simulador Cinema 4K', () => {
  it('renderiza a LandingPage com copy positiva (sem GPT-6 Luna), planos claros, calculadora, FAQ acordeão e olho de senha', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider initialUser={null}>
          <LandingPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    const root = screen.getByTestId('landing-page-root');
    expect(root).toBeInTheDocument();

    // 0. Zero menções a "GPT-6" ou "Luna", "R$ 100/mês", "Smart VPN" ou "fora da VPN" no site comercial
    const fullText = container.textContent || '';
    expect(fullText).not.toMatch(/GPT-6|\bLuna\b/i);
    expect(fullText).not.toMatch(/R\$\s*100\s*\/\s*m[eê]s/i);
    expect(fullText).not.toMatch(/Smart VPN/i);
    expect(fullText).not.toMatch(/fora da VPN/i);
    expect(fullText).toMatch(/VPN Própria/i);
    expect(fullText).toMatch(/pagamento único/i);
    expect(fullText).toMatch(/Cadastros por IA/i);
    expect(fullText).toMatch(/nossacidade\.site\/482915/i);

    // 1. Teste Grátis 2h (5 clientes, prévia 16:9 ao vivo e Cadastros por IA)
    const trialCard = screen.getByTestId('plan-card-trial');
    expect(trialCard).toHaveTextContent(/Teste Grátis \(2 horas\)/i);
    expect(trialCard).toHaveTextContent(/5 clientes/i);
    expect(trialCard).toHaveTextContent(/Prévia 16:9 ao vivo/i);
    expect(trialCard).toHaveTextContent(/Cadastros por IA/i);

    // 2. Plano Revendedor R$ 100 (até 100 clientes) com copy positiva
    const fixedCard = screen.getByTestId('plan-card-fixed');
    expect(fixedCard).toHaveTextContent(/Plano Revendedor/i);
    expect(fixedCard).toHaveTextContent(/R\$ 100/);
    expect(fixedCard).toHaveTextContent(/até 100 clientes/i);
    expect(fixedCard).toHaveTextContent(/Montagem inicial completa inclusa/i);
    expect(fixedCard).toHaveTextContent(/Cadastros por IA/i);
    expect(fixedCard).toHaveTextContent(/Controle Total à distância/i);

    // 3. Bloco compacto de expansão (+R$ 50 / +100 clientes), IA mensal opcional e atualizações sob demanda
    const addons = screen.getByTestId('landing-v4-pricing-addons');
    expect(addons).toHaveTextContent(/\+R\$ 50/);
    expect(addons).toHaveTextContent(/\+100 clientes/i);
    expect(addons).toHaveTextContent(/R\$ 50/);
    expect(addons).toHaveTextContent(/R\$ 20/);
    expect(addons).toHaveTextContent(/R\$ 90/);

    // 4. Sempre inclusos sem custo extra
    const baseIncluded = screen.getByTestId('landing-base-included');
    expect(baseIncluded).toHaveTextContent(/Mensagens na TV/i);
    expect(baseIncluded).toHaveTextContent(/Trava Remota/i);
    expect(baseIncluded).toHaveTextContent(/Limpar TV Turbo/i);
    expect(baseIncluded).toHaveTextContent(/Controle à Distância/i);

    // 5. Calculadora dinâmica (escopada com within para evitar varredura global do DOM)
    const calculator = screen.getByTestId('landing-profit-calculator');
    const calcScope = within(calculator);
    const clientsSlider = calcScope.getByLabelText(/Clientes ativos na sua revenda/i);
    fireEvent.change(clientsSlider, { target: { value: '200' } });
    expect(calcScope.getByTestId('calc-clients-value')).toHaveTextContent('200 clientes');
    expect(calcScope.getByTestId('calc-platform-cost')).toHaveTextContent(/150,00/);

    fireEvent.click(calcScope.getByLabelText(/Incluir pacote mensal de Cadastros por IA opcional/i));
    expect(calcScope.getByTestId('calc-platform-cost')).toHaveTextContent(/200,00/);

    // 6. Destaque Cadastros por IA no Bento (escopado com within)
    const bentoAi = screen.getByTestId('bento-ai-cadastros');
    const bentoScope = within(bentoAi);
    expect(bentoAi).toHaveTextContent(/Cadastros por IA/i);
    expect(bentoAi).toHaveTextContent(/5 a 20 clientes/i);
    expect(bentoAi).not.toHaveTextContent(/GPT-6|\bLuna\b/i);
    fireEvent.click(bentoScope.getByRole('button', { name: /Cadastro por voz/i }));
    expect(bentoScope.getByTestId('bento-ai-voice-preview')).toHaveTextContent(/Roberto Alves/i);

    // 7. Aba Cadastros por IA no Tour do Painel (escopado com within)
    const tourShell = screen.getByTestId('landing-panel-tour');
    const tourScope = within(tourShell);
    fireEvent.click(tourScope.getByRole('tab', { name: /Cadastros por IA/i }));
    fireEvent.click(tourScope.getByRole('button', { name: /Simular Leitura de Foto \(5 clientes\)/i }));
    expect(tourScope.getByTestId('tour-ai-review-list')).toHaveTextContent(
      /Revisão editável antes de salvar \(5 clientes\)/i,
    );
    const firstDraftInput = tourScope.getByLabelText(/Editar nome do cliente ai1/i);
    fireEvent.change(firstDraftInput, { target: { value: 'Ana Paula Editada' } });
    expect(firstDraftInput).toHaveValue('Ana Paula Editada');
    fireEvent.click(tourScope.getByRole('button', { name: /Confirmar e Salvar no Painel/i }));
    expect(tourScope.getByTestId('tour-ai-saved-status')).toHaveTextContent(
      /5 clientes salvos com sucesso/i,
    );

    // 8. FAQ Acordeão interativo
    const faqAccordion = screen.getByTestId('landing-faq-accordion');
    const faqButtons = within(faqAccordion).getAllByRole('button');
    expect(faqButtons.length).toBe(6);
    expect(faqButtons[0]).toHaveAttribute('aria-expanded', 'true');
    expect(faqButtons[1]).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(faqButtons[1]);
    expect(faqButtons[1]).toHaveAttribute('aria-expanded', 'true');

    // 9. Botão Mostrar/Ocultar senha no formulário de cadastro rápido
    const regForm = screen.getByTestId('landing-trial-register-form');
    const pwdInput = within(regForm).getByLabelText(/Crie sua senha/i);
    expect(pwdInput).toHaveAttribute('type', 'password');
    fireEvent.click(within(regForm).getByRole('button', { name: /Mostrar senha/i }));
    expect(pwdInput).toHaveAttribute('type', 'text');
  }, 45_000);

  it('renderiza o Simulador Cinema 4K alternando estados normal / VPN / vencimento / trava PIX, zona branca QR e micro-etiquetas', () => {
    render(<InteractiveTvSimulator />);

    const sim = within(screen.getByTestId('landing-tv-simulator'));

    // Top HUD flutuante Cinema 4K (logo/marca + pílula vencimento + VPN + relógio)
    expect(sim.getByTestId('sim-tv-top-hud')).toBeInTheDocument();
    expect(sim.getByTestId('sim-tv-brand-display')).toHaveTextContent('SUA TV PRO');
    expect(sim.getByTestId('sim-tv-due-pill')).toHaveTextContent(/Em dia · Dia 15/i);
    expect(sim.getByTestId('sim-tv-vpn-pill')).toHaveTextContent(/Conexão Direta/i);
    expect(sim.getByTestId('sim-tv-clock')).toHaveTextContent('20:45');

    // Hero AO VIVO · HD + botão Assistir TV em pílula + moldura branca QR Code legível a 3m
    const stage = sim.getByTestId('sim-tv-cinema-stage');
    expect(stage).toHaveTextContent(/AO VIVO · HD/i);
    expect(within(stage).getByRole('button', { name: /Assistir TV/i })).toBeInTheDocument();
    const qrFrame = within(stage).getByTestId('sim-tv-qr-frame');
    expect(qrFrame).toHaveClass('nl-site-tv-qr-frame');
    expect(qrFrame.querySelector('[data-testid="nl-qrcode-svg"]')).not.toBeNull();

    // Dock inferior flutuante com micro-etiquetas limpas
    const dock = sim.getByTestId('sim-tv-glass-dock');
    expect(dock).toHaveTextContent(/Acesso rápido/i);
    expect(dock).toHaveTextContent(/Protegida/i);
    expect(dock).toHaveTextContent(/Seus apps/i);

    // Alternar para VPN Própria Ativa
    fireEvent.click(sim.getByRole('button', { name: /VPN Própria Ativa/i }));
    expect(sim.getByTestId('sim-tv-vpn-pill')).toHaveTextContent(/VPN Própria · 9 ms/i);

    // Alternar para Aviso Vencimento
    fireEvent.click(sim.getByRole('button', { name: /Aviso Vencimento/i }));
    expect(sim.getByTestId('sim-tv-due-pill')).toHaveTextContent(/Vence em 2 dias · Dia 15/i);

    // Alternar para Tela Trava PIX Premium + moldura branca generosa do QR Code
    fireEvent.click(sim.getByRole('button', { name: /Tela Trava PIX/i }));
    const lockScreen = sim.getByTestId('sim-tv-lock-screen');
    expect(lockScreen).toHaveTextContent(/Trava PIX Premium/i);
    const lockQrFrame = within(lockScreen).getByTestId('sim-lock-qr-frame');
    expect(lockQrFrame).toHaveClass('nl-site-tv-qr-frame');
    expect(lockQrFrame.querySelector('[data-testid="nl-qrcode-svg"]')).not.toBeNull();

    // Simular PIX recebido retorna para estado Normal destravado
    fireEvent.click(within(lockScreen).getByRole('button', { name: /Simular PIX Recebido \(R\$ 35,02\)/i }));
    expect(sim.getByTestId('sim-tv-unlocked-toast')).toHaveTextContent(/\+1 mês renovado/i);
    expect(sim.getByTestId('sim-tv-due-pill')).toHaveTextContent(/Em dia · Dia 15/i);
  }, 30_000);

  it('executa interações reais dentro da TV OLED 4K v4.3: Assistir TV -> Conexão Direta -> Simular bloqueio -> VPN Própria -> Voltar ao Menu, Streaming, Limpar TV, Carrossel e Modo Fácil', async () => {
    render(<InteractiveTvSimulator />);

    const sim = within(screen.getByTestId('landing-tv-simulator'));

    // 1. Badge interativa "Modo Fácil: entra na TV em 3s"
    const easyBadge = sim.getByTestId('sim-tv-easy-mode-badge');
    expect(easyBadge).toHaveTextContent(/Modo Fácil: entra na TV em 3s/i);
    fireEvent.click(easyBadge);
    expect(sim.getByTestId('sim-tv-easy-mode-card')).toHaveTextContent(/idosos e leigos/i);

    // 2. Clicar no Card Lateral gira entre PIX Automático e WhatsApp do Revendedor
    const sideCard = sim.getByTestId('sim-tv-side-carousel');
    expect(sideCard).toHaveTextContent(/PIX Automático/i);
    expect(sideCard).toHaveTextContent(/R\$ 35,02/);
    fireEvent.click(within(sideCard).getByRole('button', { name: /Ver cartão de WhatsApp do revendedor na TV/i }));
    expect(sideCard).toHaveTextContent(/WhatsApp do Revendedor/i);

    // 3. Clicar em "Streaming" no dock exibe aviso limpo dentro da TV
    const dock = sim.getByTestId('sim-tv-glass-dock');
    fireEvent.click(within(dock).getByRole('button', { name: /Streaming/i }));
    expect(sim.getByTestId('sim-tv-streaming-toast')).toHaveTextContent(
      /Streaming aberto em 1 clique direto pela tela inicial da TV/i,
    );

    // 4. Clicar em "Assistir TV" abre Canal Ao Vivo Full HD em Conexão Direta (VPN Própria pronta)
    const stage = sim.getByTestId('sim-tv-cinema-stage');
    fireEvent.click(within(stage).getByRole('button', { name: /Assistir TV/i }));

    const livePlayer = sim.getByTestId('sim-tv-live-player');
    expect(livePlayer).toHaveTextContent(/Canal Ao Vivo Full HD/i);
    expect(within(livePlayer).getByTestId('sim-live-status-pill')).toHaveTextContent(
      /Conexão estável/i,
    );
    expect(within(livePlayer).getByTestId('sim-live-network-card')).toHaveTextContent(
      /Conexão Direta Ativa · VPN Própria pronta/i,
    );

    // 5. Clicar em "Simular bloqueio da operadora" ativa VPN Própria dedicada (9 ms)
    fireEvent.click(within(livePlayer).getByTestId('sim-btn-simulate-block'));
    expect(await sim.findByTestId('sim-btn-back-menu-vpn')).toHaveTextContent(
      /Voltar ao Menu/i,
    );
    expect(sim.getByTestId('sim-live-status-pill')).toHaveTextContent(/VPN Própria Ativa · 9 ms/i);
    expect(sim.getByTestId('sim-live-network-card')).toHaveTextContent(
      /Bloqueio contornado · VPN Própria ativa \(9 ms\)/i,
    );

    // 6. Clicar em "Voltar ao Menu" volta ao menu em Conexão Direta
    fireEvent.click(sim.getByTestId('sim-btn-back-menu-vpn'));
    expect(sim.getByTestId('sim-tv-vpn-pill')).toHaveTextContent(/Conexão Direta/i);
    expect(sim.getByTestId('sim-tv-vpnoff-toast')).toHaveTextContent(/VPN Própria/i);

    // 7. Clicar em "Limpar TV" no dock abre e roda o Radar de Limpeza Turbo exibindo +180 MB livres
    fireEvent.click(within(sim.getByTestId('sim-tv-glass-dock')).getByRole('button', { name: /Limpar TV/i }));
    expect(await sim.findByTestId('sim-clean-result')).toHaveTextContent(/TV Limpa/i);
    expect(sim.getByTestId('sim-clean-radar')).toHaveTextContent(/TV Protegida · \+180 MB livres/i);
  }, 30_000);

  it('garante ZERO emojis nos componentes renderizados, nos arquivos da landing e no index.html com JSON-LD v4.0 válido', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider initialUser={null}>
          <LandingPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(EMOJI_REGEX.test(container.textContent || '')).toBe(false);

    // Varre todos os arquivos .ts/.tsx em web/src/pages/landing/
    const landingFiles = fs.readdirSync(LANDING_DIR).filter((name) => /\.(ts|tsx)$/.test(name));
    expect(landingFiles.length).toBeGreaterThanOrEqual(8);
    for (const fileName of landingFiles) {
      const content = fs.readFileSync(path.join(LANDING_DIR, fileName), 'utf8');
      expect(EMOJI_REGEX.test(content), `Emoji encontrado em ${fileName}`).toBe(false);
    }

    // Valida index.html sem emojis e JSON-LD com ofertas v4.3 exatas
    const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
    expect(EMOJI_REGEX.test(html)).toBe(false);

    const jsonLdMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(jsonLdMatch).not.toBeNull();
    const parsed = JSON.parse(jsonLdMatch![1]);
    const appNode = parsed['@graph'].find((n: { '@type': string }) => n['@type'] === 'SoftwareApplication');
    expect(appNode.softwareVersion).toBe('4.3.2');

    const prices = appNode.offers.map((o: { price: string }) => o.price);
    expect(prices).toEqual(expect.arrayContaining(['0', '100', '20', '50', '90']));
    expect(html).not.toMatch(/GPT-6|\bLuna\b/i);
    expect(JSON.stringify(appNode.offers)).toContain('Cadastros por IA');
    expect(JSON.stringify(appNode.offers)).toContain('+100 clientes');
  });
});
