import React, { memo, useState } from 'react';
import {
  ArrowRight,
  BellRinging,
  Broom,
  Camera,
  CheckCircle,
  FileZip,
  Lightning,
  LockKeyOpen,
  MagicWand,
  Microphone,
  QrCode,
  ShieldCheck,
  Sparkle,
  Television,
  UploadSimple,
  Users,
} from './icons';
import { NEVER_ROUTE_THROUGH_VPN_PACKAGES } from '../../security/protectedApps';
import '../../styles/landing-showcase.css';

type TourTab = 'customers' | 'ai' | 'pix' | 'apk' | 'gallery';

interface DemoCustomer {
  id: string;
  name: string;
  dueDay: string;
  pixAmount: string;
  status: 'ok' | 'due_today' | 'locked' | 'paid_now';
}

interface DemoDevice {
  id: string;
  name: string;
  status: 'online' | 'playing' | 'locked';
  cleaned: boolean;
  freedMb: number;
}

interface DemoAiDraft {
  id: string;
  name: string;
  phone: string;
  dueDay: string;
  price: string;
}

const INITIAL_CUSTOMERS: DemoCustomer[] = [
  { id: 'c1', name: 'Roberto Alves', dueDay: 'Dia 10', pixAmount: 'R$ 35,01', status: 'ok' },
  { id: 'c2', name: 'Cláudia Mendes', dueDay: 'Dia 15', pixAmount: 'R$ 35,02', status: 'due_today' },
  { id: 'c3', name: 'Marcos Teixeira', dueDay: 'Dia 05', pixAmount: 'R$ 35,03', status: 'locked' },
];

const INITIAL_DEVICES: DemoDevice[] = [
  { id: 'd1', name: 'Mi Box Sala', status: 'online', cleaned: false, freedMb: 192 },
  { id: 'd2', name: 'Fire TV Quarto', status: 'playing', cleaned: false, freedMb: 148 },
  { id: 'd3', name: 'TV Box MXQ Comércio', status: 'locked', cleaned: false, freedMb: 215 },
];

const AI_PHOTO_DRAFTS: DemoAiDraft[] = [
  { id: 'ai1', name: 'Ana Paula Ferreira', phone: '(11) 98421-3301', dueDay: 'Dia 10', price: 'R$ 35,00' },
  { id: 'ai2', name: 'Carlos Eduardo Lima', phone: '(21) 99104-8820', dueDay: 'Dia 15', price: 'R$ 40,00' },
  { id: 'ai3', name: 'Juliana Rocha Santos', phone: '(31) 98765-4412', dueDay: 'Dia 20', price: 'R$ 35,00' },
  { id: 'ai4', name: 'Paulo Henrique Costa', phone: '(41) 99612-7704', dueDay: 'Dia 05', price: 'R$ 35,00' },
  { id: 'ai5', name: 'Sônia Maria Oliveira', phone: '(51) 98211-0098', dueDay: 'Dia 25', price: 'R$ 45,00' },
];

const AI_VOICE_DRAFTS: DemoAiDraft[] = [
  { id: 'aiv1', name: 'Ricardo Nogueira', phone: '(11) 97744-5520', dueDay: 'Dia 12', price: 'R$ 35,00' },
];

const NAV_TABS = [
  { id: 'customers' as TourTab, label: 'Clientes & Mensalidades', icon: Users },
  { id: 'ai' as TourTab, label: 'Cadastros por IA', icon: Sparkle },
  { id: 'pix' as TourTab, label: 'PIX Grátis ao Vivo', icon: QrCode },
  { id: 'apk' as TourTab, label: 'Upload APK 1-Clique', icon: UploadSimple },
  { id: 'gallery' as TourTab, label: 'Galeria 16:9 de TVs', icon: Television },
] as const;

const TAB_VALUE_COPY: Record<TourTab, { title: string; bullets: string[] }> = {
  customers: {
    title: 'Gerencie até 100 clientes em um só lugar com praticidade',
    bullets: [
      'Cada cliente recebe um link curto pronto para mandar no WhatsApp e instalar sem computador.',
      'Valor PIX único com centavos exibido na TV para identificar o pagamento sem erro.',
      'Confirme o pagamento em 1 clique para renovar +1 mês e destravar a TV na hora.',
    ],
  },
  ai: {
    title: 'Cadastre 5 a 20 clientes por foto de caderno, WhatsApp, planilha ou falando no celular',
    bullets: [
      'Fotografe seu caderno, print do WhatsApp ou planilha e organize vários clientes de uma só vez.',
      'Dite pelo microfone do celular para preencher nome, WhatsApp, vencimento e mensalidade em segundos.',
      'Tabela 100% editável para você revisar e ajustar qualquer campo antes de salvar no painel.',
    ],
  },
  pix: {
    title: 'Receba direto no seu banco e deixe a TV destravar sozinha',
    bullets: [
      'Funciona com Nubank, Inter, Itaú, Caixa, PicPay, Mercado Pago e qualquer banco com taxa R$ 0,00.',
      'O cliente paga o valor exato exibido na TV e o sistema identifica quem pagou pelos centavos.',
      'Renovação automática de +1 mês com destravamento imediato da TV Box, sem conferir comprovante.',
    ],
  },
  apk: {
    title: 'Envie o arquivo .apk em 1 clique e o painel prepara tudo automaticamente para suas TVs',
    bullets: [
      'Suba o arquivo .apk do seu app de TV e o painel identifica o aplicativo e a versão automaticamente.',
      `Proteção inteligente mantém ${NEVER_ROUTE_THROUGH_VPN_PACKAGES.length} apps oficiais (YouTube, Netflix, Prime Video, Globoplay, Disney+, Max, bancos e lojas) sempre fora da VPN.`,
      'Deixe seu aplicativo pronto para instalação no link curto ou troca remota à distância pelo celular.',
    ],
  },
  gallery: {
    title: 'Limpar TV, trocar app, mandar usuário/senha na tela, avisos e destravar em 1 clique',
    bullets: [
      'Acompanhe em tempo real quais TVs estão Online, Assistindo TV ou aguardando pagamento.',
      'Dispare o Limpar TV Turbo à distância para remover travamentos e liberar espaço em qualquer TV Box, Stick ou Android TV.',
      'Troque o app de TV, envie usuário e senha direto para a tela, mande avisos e destrave em 1 clique.',
    ],
  },
};

function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export const InteractivePanelTour: React.FC = memo(() => {
  const [activeTab, setActiveTab] = useState<TourTab>('customers');
  const [customers, setCustomers] = useState<DemoCustomer[]>(INITIAL_CUSTOMERS);
  const [monthlyReceived, setMonthlyReceived] = useState<number>(1540.42);
  const [extraPixCount, setExtraPixCount] = useState<number>(0);
  const [apkExtracted, setApkExtracted] = useState<boolean>(false);
  const [devices, setDevices] = useState<DemoDevice[]>(INITIAL_DEVICES);

  const [aiInputMode, setAiInputMode] = useState<'photo' | 'voice'>('photo');
  const [aiDrafts, setAiDrafts] = useState<DemoAiDraft[]>([]);
  const [aiSavedCount, setAiSavedCount] = useState<number | null>(null);

  const handleConfirmCustomerPix = (id: string) => {
    setCustomers((prev) =>
      prev.map((c) => (c.id === id ? { ...c, status: 'paid_now' } : c)),
    );
  };

  const handleSimulateNewPix = () => {
    setMonthlyReceived((prev) => Math.round((prev + 35.01) * 100) / 100);
    setExtraPixCount((prev) => prev + 1);
  };

  const handleCleanDevice = (id: string) => {
    setDevices((prev) =>
      prev.map((d) => (d.id === id ? { ...d, cleaned: true } : d)),
    );
  };

  const handleUnlockDevice = (id: string) => {
    setDevices((prev) =>
      prev.map((d) => (d.id === id ? { ...d, status: 'online' } : d)),
    );
  };

  const handleRunAiExtract = () => {
    setAiSavedCount(null);
    setAiDrafts(
      aiInputMode === 'photo'
        ? AI_PHOTO_DRAFTS.map((item) => ({ ...item }))
        : AI_VOICE_DRAFTS.map((item) => ({ ...item })),
    );
  };

  const handleEditDraftName = (id: string, nextName: string) => {
    setAiDrafts((prev) =>
      prev.map((item) => (item.id === id ? { ...item, name: nextName } : item)),
    );
  };

  const handleConfirmAiSave = () => {
    setAiSavedCount(aiDrafts.length);
  };

  const rightCopy = TAB_VALUE_COPY[activeTab];
  const protectedCount = NEVER_ROUTE_THROUGH_VPN_PACKAGES.length;

  return (
    <section id="painel" className="nl-site-section" aria-labelledby="painel-titulo">
      <div className="nl-site-container">
        <div className="nl-site-section-head">
          <h2 id="painel-titulo" className="nl-site-h2">
            Veja o Painel do Revendedor por dentro antes de criar sua conta
          </h2>
          <p className="nl-site-sub">
            Navegue pela estação de trabalho interativa abaixo e teste gestão de clientes, Cadastros por IA (foto e voz), PIX automático, envio de APK e controle remoto de TVs.
          </p>
        </div>

        <div className="nl-cmd-shell" data-testid="landing-panel-tour">
          {/* Top Chrome Bar estilo macOS / Linear */}
          <div className="nl-cmd-topbar">
            <div className="nl-cmd-chrome-left">
              <span className="nl-cmd-window-dots" aria-hidden="true">
                <span className="nl-cmd-window-dot" />
                <span className="nl-cmd-window-dot" />
                <span className="nl-cmd-window-dot" />
              </span>
              <span className="nl-cmd-window-title">
                NewLauncher Partner v4.3 • Sua Conta Isolada
              </span>
            </div>

            <span className="nl-cmd-demo-badge">
              <span className="nl-sc-dot nl-sc-dot-emerald" aria-hidden="true" />
              Demo interativa
            </span>
          </div>

          {/* 3 Colunas: Sidebar Rail | Área Central Interativa | Contexto & Conversão */}
          <div className="nl-cmd-body">
            {/* 1. Rail Lateral Esquerda */}
            <aside className="nl-cmd-sidebar">
              <div
                className="nl-cmd-rail-list"
                role="tablist"
                aria-label="Telas do Painel do Revendedor"
              >
                {NAV_TABS.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === id}
                    className="nl-cmd-tab"
                    onClick={() => setActiveTab(id)}
                  >
                    <Icon size={16} weight="duotone" className="nl-cmd-tab-icon" aria-hidden={true} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <div className="nl-cmd-sidebar-foot">
                <ShieldCheck size={14} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                <span>Sync 2s · Taxa PIX R$ 0,00</span>
              </div>
            </aside>

            {/* 2. Área Central (role="tabpanel") */}
            <div className="nl-cmd-stage" role="tabpanel" aria-label={`Tela do painel: ${activeTab}`}>
              {activeTab === 'customers' ? (
                <>
                  <div className="nl-cmd-stage-head">
                    <strong className="nl-cmd-stage-title">
                      Clientes &amp; Mensalidades (3 ativos de 100)
                    </strong>
                    <span className="nl-cmd-stage-meta">Plano Fixo · Até 100 clientes</span>
                  </div>

                  <div className="nl-cmd-list">
                    {customers.map((customer) => {
                      const statusLabel =
                        customer.status === 'paid_now'
                          ? 'PAGO +1 mês • Destravada'
                          : customer.status === 'ok'
                            ? 'Em dia'
                            : customer.status === 'due_today'
                              ? 'Vence hoje'
                              : 'Travada';

                      const statusClass =
                        customer.status === 'paid_now' || customer.status === 'ok'
                          ? 'nl-cmd-status nl-cmd-status-ok'
                          : customer.status === 'due_today'
                            ? 'nl-cmd-status nl-cmd-status-warn'
                            : 'nl-cmd-status nl-cmd-status-danger';

                      const dotClass =
                        customer.status === 'paid_now' || customer.status === 'ok'
                          ? 'nl-sc-dot nl-sc-dot-emerald'
                          : customer.status === 'due_today'
                            ? 'nl-sc-dot nl-sc-dot-warn'
                            : 'nl-sc-dot nl-sc-dot-danger';

                      return (
                        <div
                          key={customer.id}
                          className={`nl-cmd-row${customer.status === 'paid_now' ? ' nl-cmd-row-highlight' : ''}`}
                          data-testid={`tour-customer-${customer.id}`}
                        >
                          <div className="nl-cmd-row-main">
                            <strong className="nl-cmd-row-name">{customer.name}</strong>
                            <span className="nl-cmd-row-sub">
                              {customer.dueDay} · PIX TV {customer.pixAmount}
                            </span>
                          </div>

                          <div className="nl-cmd-row-actions">
                            <span className={statusClass}>
                              <span className={dotClass} aria-hidden="true" />
                              {statusLabel}
                            </span>

                            {customer.status !== 'ok' && customer.status !== 'paid_now' ? (
                              <button
                                type="button"
                                className="nl-site-btn nl-site-btn-primary nl-cmd-btn-compact"
                                onClick={() => handleConfirmCustomerPix(customer.id)}
                                aria-label={`Confirmar PIX de ${customer.name}`}
                              >
                                <CheckCircle size={14} weight="bold" aria-hidden="true" />
                                Confirmar PIX
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : null}

              {activeTab === 'ai' ? (
                <div data-testid="tour-ai-panel" style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
                  <div className="nl-cmd-stage-head">
                    <strong className="nl-cmd-stage-title">
                      Cadastros por IA — Foto em Lote e Voz
                    </strong>
                    <span className="nl-cmd-stage-meta">Foto de 5–20 clientes ou Voz</span>
                  </div>

                  <div className="nl-cmd-pad">
                    <div className="nl-sc-segmented" role="group" aria-label="Origem dos Cadastros por IA">
                      <button
                        type="button"
                        className="nl-sc-seg-btn nl-sc-seg-btn-emerald"
                        aria-pressed={aiInputMode === 'photo'}
                        onClick={() => {
                          setAiInputMode('photo');
                          setAiDrafts([]);
                          setAiSavedCount(null);
                        }}
                      >
                        <Camera size={14} weight="bold" aria-hidden="true" />
                        Foto em Lote (Caderno / WhatsApp / Planilha)
                      </button>
                      <button
                        type="button"
                        className="nl-sc-seg-btn nl-sc-seg-btn-emerald"
                        aria-pressed={aiInputMode === 'voice'}
                        onClick={() => {
                          setAiInputMode('voice');
                          setAiDrafts([]);
                          setAiSavedCount(null);
                        }}
                      >
                        <Microphone size={14} weight="bold" aria-hidden="true" />
                        Cadastro por Voz
                      </button>
                    </div>

                    <div
                      className={`nl-cmd-dropzone${aiDrafts.length > 0 ? ' nl-cmd-dropzone-active' : ''}`}
                    >
                      <p className="nl-cmd-helper">
                        {aiInputMode === 'photo'
                          ? 'Envie foto de caderno, print do WhatsApp ou planilha (5 a 20 clientes em lote) e revise cada linha antes de salvar.'
                          : 'Dite falando normalmente: "Cadastrar Ricardo Nogueira, telefone 11 97744-5520, vence dia 12, plano 35 reais".'}
                      </p>

                      <button
                        type="button"
                        className="nl-site-btn nl-site-btn-primary"
                        style={{ alignSelf: 'flex-start' }}
                        onClick={handleRunAiExtract}
                      >
                        <MagicWand size={15} weight="bold" aria-hidden="true" />
                        {aiInputMode === 'photo'
                          ? 'Simular Leitura de Foto (5 clientes)'
                          : 'Simular Transcrição de Voz'}
                      </button>
                    </div>
                  </div>

                  {aiDrafts.length > 0 ? (
                    <div className="nl-cmd-ai-review" data-testid="tour-ai-review-list">
                      <div className="nl-cmd-ai-review-head">
                        Revisão editável antes de salvar ({aiDrafts.length}{' '}
                        {aiDrafts.length === 1 ? 'cliente' : 'clientes'}):
                      </div>

                      {aiDrafts.map((draft) => (
                        <div key={draft.id} className="nl-cmd-row">
                          <input
                            type="text"
                            aria-label={`Editar nome do cliente ${draft.id}`}
                            value={draft.name}
                            onChange={(e) => handleEditDraftName(draft.id, e.target.value)}
                            className="nl-site-input nl-cmd-inline-input"
                          />
                          <span className="nl-cmd-row-sub">
                            {draft.phone} · {draft.dueDay} · {draft.price}
                          </span>
                        </div>
                      ))}

                      <div className="nl-cmd-ai-savebar">
                        <button
                          type="button"
                          className="nl-site-btn nl-site-btn-primary"
                          onClick={handleConfirmAiSave}
                        >
                          <CheckCircle size={15} weight="bold" aria-hidden="true" />
                          Confirmar e Salvar no Painel
                        </button>

                        {aiSavedCount !== null ? (
                          <span
                            role="status"
                            data-testid="tour-ai-saved-status"
                            className="nl-cmd-saved-msg"
                          >
                            {aiSavedCount} {aiSavedCount === 1 ? 'cliente salvo' : 'clientes salvos'} com sucesso
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeTab === 'pix' ? (
                <>
                  <div className="nl-cmd-pix-kpi">
                    <div>
                      <div className="nl-cmd-pix-kpi-label">
                        Recebido no mês (direto no seu banco)
                      </div>
                      <strong className="nl-cmd-pix-kpi-val" data-testid="tour-pix-total">
                        {formatBrl(monthlyReceived)}
                      </strong>
                    </div>
                    <span className="nl-sc-tag nl-sc-tag-emerald">Taxa: R$ 0,00</span>
                  </div>

                  <div className="nl-cmd-list">
                    <div className="nl-cmd-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.86rem', fontWeight: 700, color: 'var(--nls-text, #f3f6fb)' }}>
                        <BellRinging size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                        <span>Nubank • R$ 35,02</span>
                      </div>
                      <div className="nl-cmd-pix-steps">
                        <span>1. Identificação automática pelos centavos (R$ 35,02)</span>
                        <span style={{ color: '#6ee7b7', fontWeight: 600 }}>
                          2. Cláudia Mendes renovada até o próximo mês • Taxa R$ 0,00
                        </span>
                      </div>
                    </div>

                    {extraPixCount > 0 ? (
                      <div
                        className="nl-cmd-row nl-cmd-row-highlight"
                        role="status"
                        data-testid="tour-pix-simulated-event"
                      >
                        <div className="nl-cmd-row-main">
                          <strong className="nl-cmd-row-name" style={{ color: '#6ee7b7' }}>
                            Banco Inter • R$ 35,01 confirmado ({extraPixCount}x)
                          </strong>
                          <span className="nl-cmd-row-sub nl-cmd-row-sub-ok">
                            Roberto Alves renovado +1 mês • TV Box liberada automaticamente
                          </span>
                        </div>
                        <Lightning size={16} weight="bold" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                      </div>
                    ) : null}

                    <div className="nl-cmd-pad">
                      <button
                        type="button"
                        className="nl-site-btn nl-site-btn-primary"
                        style={{ alignSelf: 'flex-start' }}
                        onClick={handleSimulateNewPix}
                      >
                        <Lightning size={15} weight="bold" aria-hidden="true" />
                        Simular Novo PIX (Inter R$ 35,01)
                      </button>
                    </div>
                  </div>
                </>
              ) : null}

              {activeTab === 'apk' ? (
                <>
                  <div className="nl-cmd-stage-head">
                    <strong className="nl-cmd-stage-title">Upload APK 1-Clique</strong>
                    <span className="nl-cmd-stage-meta">14,8 MB · Android 5 a 14</span>
                  </div>

                  <div className="nl-cmd-pad" style={{ flex: 1 }}>
                    <div
                      className={`nl-cmd-dropzone${apkExtracted ? ' nl-cmd-dropzone-active' : ''}`}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '0.88rem', color: 'var(--nls-text, #f3f6fb)' }}>
                          <FileZip size={18} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                          PlayTV_v4.2.apk
                        </span>
                        <span className={`nl-sc-tag${apkExtracted ? ' nl-sc-tag-emerald' : ''}`}>
                          {apkExtracted ? 'Validado' : 'Aguardando extração'}
                        </span>
                      </div>

                      {apkExtracted ? (
                        <div className="nl-cmd-apk-specs" data-testid="tour-apk-extracted">
                          <div className="nl-cmd-apk-spec">
                            <span className="nl-cmd-apk-k">Identificação do app</span>
                            <strong className="nl-cmd-apk-v">br.com.playtv.app</strong>
                          </div>
                          <div className="nl-cmd-apk-spec">
                            <span className="nl-cmd-apk-k">Versão encontrada</span>
                            <strong className="nl-cmd-apk-v">Versão 4.2 (420)</strong>
                          </div>
                          <div className="nl-cmd-apk-spec">
                            <span className="nl-cmd-apk-k">Status do arquivo</span>
                            <strong className="nl-cmd-apk-v">Validado e pronto</strong>
                          </div>
                        </div>
                      ) : (
                        <p className="nl-cmd-helper">
                          Envie o arquivo .apk em 1 clique e o painel prepara tudo automaticamente para suas TVs — identifica o aplicativo, a versão e deixa pronto para instalar.
                        </p>
                      )}

                      <button
                        type="button"
                        className="nl-site-btn nl-site-btn-primary"
                        style={{ alignSelf: 'flex-start' }}
                        onClick={() => setApkExtracted(true)}
                      >
                        <UploadSimple size={15} weight="bold" aria-hidden="true" />
                        {apkExtracted ? 'Aplicativo Pronto para suas TVs' : 'Simular Extração Automática'}
                      </button>
                    </div>
                  </div>

                  <div className="nl-cmd-apk-shield-note">
                    <ShieldCheck size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 1 }} />
                    <span>
                      Lista positiva ativa: <strong style={{ color: 'var(--nls-text, #f3f6fb)' }}>{protectedCount} apps oficiais</strong> (YouTube, Netflix, Prime Video, Globoplay, Disney+, Max, bancos e lojas) permanecem sempre fora da VPN.
                    </span>
                  </div>
                </>
              ) : null}

              {activeTab === 'gallery' ? (
                <>
                  <div className="nl-cmd-stage-head">
                    <strong className="nl-cmd-stage-title">
                      Controle Total de TVs (3 aparelhos)
                    </strong>
                    <span className="nl-cmd-stage-meta">Controle à distância em 1 clique</span>
                  </div>

                  <div className="nl-cmd-list">
                    {devices.map((device) => {
                      const statusText =
                        device.status === 'online'
                          ? 'Online'
                          : device.status === 'playing'
                            ? 'Assistindo TV'
                            : 'Travada';

                      const thumbClass =
                        device.status === 'online'
                          ? 'nl-cmd-tv-thumb nl-cmd-tv-thumb-online'
                          : device.status === 'playing'
                            ? 'nl-cmd-tv-thumb nl-cmd-tv-thumb-playing'
                            : 'nl-cmd-tv-thumb nl-cmd-tv-thumb-locked';

                      const dotClass =
                        device.status === 'online'
                          ? 'nl-sc-dot nl-sc-dot-emerald'
                          : device.status === 'playing'
                            ? 'nl-sc-dot nl-sc-dot-cyan'
                            : 'nl-sc-dot nl-sc-dot-danger';

                      return (
                        <div
                          key={device.id}
                          className="nl-cmd-row"
                          data-testid={`tour-device-${device.id}`}
                        >
                          <div className="nl-cmd-device-lead">
                            <span className={thumbClass} aria-hidden="true">
                              <span className={dotClass} />
                            </span>

                            <div className="nl-cmd-row-main">
                              <strong className="nl-cmd-row-name">
                                {device.name} • {statusText}
                              </strong>
                              <span className={`nl-cmd-row-sub${device.cleaned ? ' nl-cmd-row-sub-ok' : ''}`}>
                                {device.cleaned
                                  ? `TV Limpa • ${device.freedMb} MB liberados • Sem travamentos`
                                  : 'Sua marca na TV • Entra em 3s • Smart VPN pronta'}
                              </span>
                            </div>
                          </div>

                          <div className="nl-cmd-row-actions">
                            <button
                              type="button"
                              className="nl-site-btn nl-site-btn-secondary nl-cmd-btn-compact"
                              onClick={() => handleCleanDevice(device.id)}
                            >
                              <Broom size={13} weight="bold" aria-hidden="true" />
                              {device.cleaned ? 'Limpa' : 'Limpar TV'}
                            </button>

                            {device.status === 'locked' ? (
                              <button
                                type="button"
                                className="nl-site-btn nl-site-btn-primary nl-cmd-btn-compact"
                                onClick={() => handleUnlockDevice(device.id)}
                              >
                                <LockKeyOpen size={13} weight="bold" aria-hidden="true" />
                                Destravar
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : null}
            </div>

            {/* 3. Coluna Direita: Contexto & Conversão (ZERO eyebrow acima do h3!) */}
            <div className="nl-cmd-aside">
              <div className="nl-cmd-aside-content">
                <h3 className="nl-cmd-aside-title">{rightCopy.title}</h3>
                <ul className="nl-cmd-aside-bullets">
                  {rightCopy.bullets.map((bullet) => (
                    <li key={bullet} className="nl-cmd-aside-bullet">
                      <CheckCircle
                        size={16}
                        weight="duotone"
                        aria-hidden="true"
                        className="nl-cmd-aside-bullet-icon"
                      />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <a href="#testar-gratis" className="nl-site-btn nl-site-btn-primary nl-cmd-aside-cta">
                Testar esse painel grátis por 2h
                <ArrowRight size={15} weight="bold" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
});

InteractivePanelTour.displayName = 'InteractivePanelTour';
