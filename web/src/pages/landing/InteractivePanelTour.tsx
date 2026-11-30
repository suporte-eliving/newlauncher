import React, { memo, useState } from 'react';
import {
  ArrowRight,
  BellRinging,
  Broom,
  Camera,
  CheckCircle,
  Desktop,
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

const TAB_VALUE_COPY: Record<
  TourTab,
  { kicker: string; title: string; bullets: string[] }
> = {
  customers: {
    kicker: 'Gestão simplificada',
    title: 'Gerencie até 100 clientes em um só lugar com praticidade',
    bullets: [
      'Cada cliente recebe um link curto pronto para mandar no WhatsApp e instalar sem computador.',
      'Valor PIX único com centavos exibido na TV para identificar o pagamento sem erro.',
      'Confirme o pagamento em 1 clique para renovar +1 mês e destravar a TV na hora.',
    ],
  },
  ai: {
    kicker: 'Cadastros por IA • Foto e Voz',
    title: 'Cadastre 5 a 20 clientes por foto de caderno, WhatsApp, planilha ou falando no celular',
    bullets: [
      'Fotografe seu caderno, print do WhatsApp ou planilha e organize vários clientes de uma só vez.',
      'Dite pelo microfone do celular para preencher nome, WhatsApp, vencimento e mensalidade em segundos.',
      'Tabela 100% editável para você revisar e ajustar qualquer campo antes de salvar no painel.',
    ],
  },
  pix: {
    kicker: 'PIX automático taxa zero',
    title: 'Receba direto no seu banco e deixe a TV destravar sozinha',
    bullets: [
      'Funciona com Nubank, Inter, Itaú, Caixa, PicPay, Mercado Pago e qualquer banco com taxa R$ 0,00.',
      'O cliente paga o valor exato exibido na TV e o sistema identifica quem pagou pelos centavos.',
      'Renovação automática de +1 mês com destravamento imediato da TV Box, sem conferir comprovante.',
    ],
  },
  apk: {
    kicker: 'Envio de APK em 1 clique',
    title: 'Envie o arquivo .apk em 1 clique e o painel prepara tudo automaticamente para suas TVs',
    bullets: [
      'Suba o arquivo .apk do seu app de TV e o painel identifica o aplicativo e a versão automaticamente.',
      `Proteção inteligente mantém ${NEVER_ROUTE_THROUGH_VPN_PACKAGES.length} apps oficiais (YouTube, Netflix, Prime Video, Globoplay, Disney+, Max, bancos e lojas) sempre fora da VPN.`,
      'Deixe seu aplicativo pronto para instalação no link curto ou troca remota à distância pelo celular.',
    ],
  },
  gallery: {
    kicker: 'Controle Total à distância',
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

  // Estado interativo da aba Cadastros por IA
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
    setAiDrafts(aiInputMode === 'photo' ? AI_PHOTO_DRAFTS.map((item) => ({ ...item })) : AI_VOICE_DRAFTS.map((item) => ({ ...item })));
  };

  const handleEditDraftName = (id: string, nextName: string) => {
    setAiDrafts((prev) => prev.map((item) => (item.id === id ? { ...item, name: nextName } : item)));
  };

  const handleConfirmAiSave = () => {
    setAiSavedCount(aiDrafts.length);
  };

  const rightCopy = TAB_VALUE_COPY[activeTab];

  return (
    <section id="painel" className="nl-site-section" aria-labelledby="painel-titulo">
      <div className="nl-site-container">
        <div className="nl-site-section-head">
          <span className="nl-site-kicker">
            <Desktop size={14} weight="bold" aria-hidden="true" />
            Tour interativo ao vivo
          </span>
          <h2 id="painel-titulo" className="nl-site-h2">
            Veja o Painel do Revendedor por dentro antes de criar sua conta
          </h2>
          <p className="nl-site-sub">
            Clique nas abas abaixo e teste a gestão de clientes, Cadastros por IA (foto e voz), PIX automático, envio de APK e controle remoto de TVs.
          </p>
        </div>

        <div className="nl-site-tour-shell" data-testid="landing-panel-tour">
          <div className="nl-site-tour-topbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span className="nl-site-tour-dots" aria-hidden="true">
                <span className="nl-site-tour-dot" />
                <span className="nl-site-tour-dot" />
                <span className="nl-site-tour-dot" />
              </span>
              <span className="nl-site-mono" style={{ fontSize: '0.76rem', color: 'var(--nls-text-muted)' }}>
                NewLauncher Partner v4.3 • Sua Conta Isolada
              </span>
            </div>

            <div className="nl-site-tour-tabs" role="tablist" aria-label="Telas do Painel do Revendedor">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'customers'}
                className="nl-site-sim-tab"
                onClick={() => setActiveTab('customers')}
              >
                <Users size={14} weight="bold" aria-hidden="true" />
                Clientes &amp; Mensalidades
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'ai'}
                className="nl-site-sim-tab"
                onClick={() => setActiveTab('ai')}
              >
                <Sparkle size={14} weight="bold" aria-hidden="true" />
                Cadastros por IA
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'pix'}
                className="nl-site-sim-tab"
                onClick={() => setActiveTab('pix')}
              >
                <QrCode size={14} weight="bold" aria-hidden="true" />
                PIX Grátis ao Vivo
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'apk'}
                className="nl-site-sim-tab"
                onClick={() => setActiveTab('apk')}
              >
                <UploadSimple size={14} weight="bold" aria-hidden="true" />
                Upload APK 1-Clique
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'gallery'}
                className="nl-site-sim-tab"
                onClick={() => setActiveTab('gallery')}
              >
                <Television size={14} weight="bold" aria-hidden="true" />
                Galeria 16:9 de TVs
              </button>
            </div>
          </div>

          <div className="nl-site-tour-body">
            {/* Coluna esquerda: Mockup interativo clicável */}
            <div className="nl-site-tour-mockup" role="tabpanel" aria-label={`Tela do painel: ${activeTab}`}>
              {activeTab === 'customers' ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <strong style={{ fontFamily: 'var(--nls-font-display)', fontSize: '0.96rem' }}>
                      Clientes &amp; Mensalidades (3 ativos de 100)
                    </strong>
                    <span className="nl-site-mono" style={{ fontSize: '0.72rem', color: '#6ee7b7' }}>
                      Plano Fixo • Até 100 clientes
                    </span>
                  </div>

                  {customers.map((customer) => {
                    const statusLabel =
                      customer.status === 'paid_now'
                        ? 'PAGO +1 mês • Destravada'
                        : customer.status === 'ok'
                          ? 'Em dia'
                          : customer.status === 'due_today'
                            ? 'Vence hoje'
                            : 'Travada';

                    const badgeStyle =
                      customer.status === 'paid_now' || customer.status === 'ok'
                        ? {
                            background: 'rgba(16, 185, 129, 0.16)',
                            border: '1px solid rgba(16, 185, 129, 0.42)',
                            color: '#6ee7b7',
                          }
                        : customer.status === 'due_today'
                          ? {
                              background: 'rgba(245, 158, 11, 0.16)',
                              border: '1px solid rgba(245, 158, 11, 0.42)',
                              color: '#fcd34d',
                            }
                          : {
                              background: 'rgba(239, 68, 68, 0.16)',
                              border: '1px solid rgba(239, 68, 68, 0.45)',
                              color: '#fca5a5',
                            };

                    return (
                      <div
                        key={customer.id}
                        className="nl-site-tour-row"
                        data-testid={`tour-customer-${customer.id}`}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                          <strong style={{ fontSize: '0.88rem' }}>{customer.name}</strong>
                          <span className="nl-site-mono" style={{ fontSize: '0.74rem', color: 'var(--nls-text-muted)' }}>
                            {customer.dueDay} · PIX TV {customer.pixAmount}
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span
                            style={{
                              ...badgeStyle,
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              padding: '3px 9px',
                              borderRadius: 999,
                            }}
                          >
                            {statusLabel}
                          </span>

                          {customer.status !== 'ok' && customer.status !== 'paid_now' ? (
                            <button
                              type="button"
                              className="nl-site-btn nl-site-btn-primary"
                              style={{ minHeight: 34, padding: '0 12px', fontSize: '0.76rem', borderRadius: 9 }}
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
                </>
              ) : null}

              {activeTab === 'ai' ? (
                <div data-testid="tour-ai-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <strong style={{ fontFamily: 'var(--nls-font-display)', fontSize: '0.96rem' }}>
                      Cadastros por IA — Foto em Lote e Voz
                    </strong>
                    <span className="nl-site-mono" style={{ fontSize: '0.72rem', color: '#6ee7b7' }}>
                      Foto de 5–20 clientes ou Voz
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button
                      type="button"
                      className="nl-site-sim-state-btn"
                      aria-pressed={aiInputMode === 'photo'}
                      onClick={() => {
                        setAiInputMode('photo');
                        setAiDrafts([]);
                        setAiSavedCount(null);
                      }}
                    >
                      <Camera size={13} weight="bold" aria-hidden="true" />
                      Foto em Lote (Caderno / WhatsApp / Planilha)
                    </button>
                    <button
                      type="button"
                      className="nl-site-sim-state-btn"
                      aria-pressed={aiInputMode === 'voice'}
                      onClick={() => {
                        setAiInputMode('voice');
                        setAiDrafts([]);
                        setAiSavedCount(null);
                      }}
                    >
                      <Microphone size={13} weight="bold" aria-hidden="true" />
                      Cadastro por Voz
                    </button>
                  </div>

                  <div
                    className="nl-site-tour-row"
                    style={{
                      flexDirection: 'column',
                      alignItems: 'stretch',
                      gap: 10,
                      borderStyle: 'dashed',
                      borderColor: aiDrafts.length > 0 ? 'rgba(16, 185, 129, 0.55)' : 'rgba(255, 255, 255, 0.18)',
                    }}
                  >
                    <div style={{ fontSize: '0.8rem', color: '#d1d5db' }}>
                      {aiInputMode === 'photo'
                        ? 'Envie foto de caderno, print do WhatsApp ou planilha (5 a 20 clientes em lote) e revise cada linha antes de salvar.'
                        : 'Dite falando normalmente: "Cadastrar Ricardo Nogueira, telefone 11 97744-5520, vence dia 12, plano 35 reais".'}
                    </div>

                    <button
                      type="button"
                      className="nl-site-btn nl-site-btn-primary"
                      style={{ alignSelf: 'flex-start', minHeight: 44, padding: '0 16px', fontSize: '0.84rem' }}
                      onClick={handleRunAiExtract}
                    >
                      <MagicWand size={15} weight="bold" aria-hidden="true" />
                      {aiInputMode === 'photo'
                        ? 'Simular Leitura de Foto (5 clientes)'
                        : 'Simular Transcrição de Voz'}
                    </button>
                  </div>

                  {aiDrafts.length > 0 ? (
                    <div data-testid="tour-ai-review-list" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#6ee7b7' }}>
                        Revisão editável antes de salvar ({aiDrafts.length} {aiDrafts.length === 1 ? 'cliente' : 'clientes'}):
                      </div>
                      {aiDrafts.map((draft) => (
                        <div key={draft.id} className="nl-site-tour-row" style={{ gap: 8 }}>
                          <input
                            type="text"
                            aria-label={`Editar nome do cliente ${draft.id}`}
                            value={draft.name}
                            onChange={(e) => handleEditDraftName(draft.id, e.target.value)}
                            className="nl-site-input"
                            style={{ minHeight: 34, padding: '0 10px', fontSize: '0.8rem', flex: '1 1 160px' }}
                          />
                          <span className="nl-site-mono" style={{ fontSize: '0.73rem', color: '#d1d5db' }}>
                            {draft.phone} · {draft.dueDay} · {draft.price}
                          </span>
                        </div>
                      ))}

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        <button
                          type="button"
                          className="nl-site-btn nl-site-btn-primary"
                          style={{ minHeight: 44, padding: '0 14px', fontSize: '0.8rem' }}
                          onClick={handleConfirmAiSave}
                        >
                          <CheckCircle size={14} weight="bold" aria-hidden="true" />
                          Confirmar e Salvar no Painel
                        </button>

                        {aiSavedCount !== null ? (
                          <span
                            role="status"
                            data-testid="tour-ai-saved-status"
                            style={{ fontSize: '0.76rem', fontWeight: 700, color: '#6ee7b7' }}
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
                  <div
                    className="nl-site-tour-row"
                    style={{ background: 'rgba(16, 185, 129, 0.1)', borderColor: 'rgba(16, 185, 129, 0.35)' }}
                  >
                    <div>
                      <div style={{ fontSize: '0.74rem', color: '#a7f3d0', fontWeight: 600 }}>
                        Recebido no mês (direto no seu banco)
                      </div>
                      <strong
                        className="nl-site-mono"
                        data-testid="tour-pix-total"
                        style={{ fontSize: '1.35rem', color: '#f4f5f7' }}
                      >
                        {formatBrl(monthlyReceived)}
                      </strong>
                    </div>
                    <span className="nl-site-mono" style={{ fontSize: '0.75rem', color: '#6ee7b7', fontWeight: 700 }}>
                      Taxa: R$ 0,00
                    </span>
                  </div>

                  <div className="nl-site-tour-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', fontWeight: 700 }}>
                      <BellRinging size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                      <span>Nubank • R$ 35,02</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem', color: '#d1d5db' }}>
                      <span>1. Identificação automática pelos centavos (R$ 35,02)</span>
                      <span style={{ color: '#6ee7b7', fontWeight: 600 }}>
                        2. Cláudia Mendes renovada até o próximo mês • Taxa R$ 0,00
                      </span>
                    </div>
                  </div>

                  {extraPixCount > 0 ? (
                    <div
                      className="nl-site-tour-row"
                      role="status"
                      data-testid="tour-pix-simulated-event"
                      style={{ borderColor: 'rgba(16, 185, 129, 0.45)', background: 'rgba(16, 185, 129, 0.08)' }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <strong style={{ fontSize: '0.82rem', color: '#6ee7b7' }}>
                          Banco Inter • R$ 35,01 confirmado ({extraPixCount}x)
                        </strong>
                        <span style={{ fontSize: '0.74rem', color: '#d1fae5' }}>
                          Roberto Alves renovado +1 mês • TV Box liberada automaticamente
                        </span>
                      </div>
                      <Lightning size={16} weight="bold" aria-hidden="true" style={{ color: '#34d399' }} />
                    </div>
                  ) : null}

                  <button
                    type="button"
                    className="nl-site-btn nl-site-btn-primary"
                    style={{ alignSelf: 'flex-start', minHeight: 44, padding: '0 16px', fontSize: '0.84rem' }}
                    onClick={handleSimulateNewPix}
                  >
                    <Lightning size={15} weight="bold" aria-hidden="true" />
                    Simular Novo PIX (Inter R$ 35,01)
                  </button>
                </>
              ) : null}

              {activeTab === 'apk' ? (
                <>
                  <div
                    className="nl-site-tour-row"
                    style={{
                      flexDirection: 'column',
                      alignItems: 'stretch',
                      gap: 10,
                      borderStyle: 'dashed',
                      borderColor: apkExtracted ? 'rgba(16, 185, 129, 0.55)' : 'rgba(255, 255, 255, 0.18)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '0.88rem' }}>
                        <FileZip size={18} weight="duotone" aria-hidden="true" style={{ color: '#34d399' }} />
                        PlayTV_v4.2.apk
                      </span>
                      <span className="nl-site-mono" style={{ fontSize: '0.74rem', color: 'var(--nls-text-muted)' }}>
                        14,8 MB • Android 5 a 14
                      </span>
                    </div>

                    {apkExtracted ? (
                      <div
                        data-testid="tour-apk-extracted"
                        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}
                      >
                        <div style={{ padding: '8px 10px', borderRadius: 9, background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.35)' }}>
                          <div style={{ fontSize: '0.68rem', color: '#a7f3d0' }}>Identificação do app</div>
                          <div className="nl-site-mono" style={{ fontSize: '0.76rem', fontWeight: 700 }}>br.com.playtv.app</div>
                        </div>
                        <div style={{ padding: '8px 10px', borderRadius: 9, background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.35)' }}>
                          <div style={{ fontSize: '0.68rem', color: '#a7f3d0' }}>Versão encontrada</div>
                          <div className="nl-site-mono" style={{ fontSize: '0.76rem', fontWeight: 700 }}>Versão 4.2 (420)</div>
                        </div>
                        <div style={{ padding: '8px 10px', borderRadius: 9, background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.35)' }}>
                          <div style={{ fontSize: '0.68rem', color: '#a7f3d0' }}>Status do arquivo</div>
                          <div className="nl-site-mono" style={{ fontSize: '0.76rem', fontWeight: 700 }}>Validado e pronto</div>
                        </div>
                      </div>
                    ) : (
                      <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--nls-text-muted)' }}>
                        Envie o arquivo .apk em 1 clique e o painel prepara tudo automaticamente para suas TVs — identifica o aplicativo, a versão e deixa pronto para instalar.
                      </p>
                    )}

                    <button
                      type="button"
                      className="nl-site-btn nl-site-btn-primary"
                      style={{ alignSelf: 'flex-start', minHeight: 44, padding: '0 16px', fontSize: '0.84rem' }}
                      onClick={() => setApkExtracted(true)}
                    >
                      <UploadSimple size={15} weight="bold" aria-hidden="true" />
                      {apkExtracted ? 'Aplicativo Pronto para suas TVs' : 'Simular Extração Automática'}
                    </button>
                  </div>
                </>
              ) : null}

              {activeTab === 'gallery' ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <strong style={{ fontFamily: 'var(--nls-font-display)', fontSize: '0.96rem' }}>
                      Controle Total de TVs (3 aparelhos)
                    </strong>
                    <span className="nl-site-mono" style={{ fontSize: '0.72rem', color: '#6ee7b7' }}>
                      Controle à distância em 1 clique
                    </span>
                  </div>

                  {devices.map((device) => {
                    const statusText =
                      device.status === 'online'
                        ? 'Online'
                        : device.status === 'playing'
                          ? 'Assistindo TV'
                          : 'Travada';

                    return (
                      <div key={device.id} className="nl-site-tour-row" data-testid={`tour-device-${device.id}`}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <strong style={{ fontSize: '0.86rem' }}>
                            {device.name} • {statusText}
                          </strong>
                          <span className="nl-site-mono" style={{ fontSize: '0.72rem', color: device.cleaned ? '#6ee7b7' : 'var(--nls-text-muted)' }}>
                            {device.cleaned
                              ? `TV Limpa • ${device.freedMb} MB liberados • Sem travamentos`
                              : 'Sua marca na TV • Entra em 3s • Smart VPN pronta'}
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="nl-site-btn nl-site-btn-secondary"
                            style={{ minHeight: 34, padding: '0 10px', fontSize: '0.74rem', borderRadius: 9 }}
                            onClick={() => handleCleanDevice(device.id)}
                          >
                            <Broom size={13} weight="bold" aria-hidden="true" />
                            {device.cleaned ? 'Limpa' : 'Limpar TV'}
                          </button>

                          {device.status === 'locked' ? (
                            <button
                              type="button"
                              className="nl-site-btn nl-site-btn-primary"
                              style={{ minHeight: 34, padding: '0 10px', fontSize: '0.74rem', borderRadius: 9 }}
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
                </>
              ) : null}
            </div>

            {/* Coluna direita: Explicação objetiva + CTA de conversão */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <span className="nl-site-kicker" style={{ marginBottom: 6 }}>
                  <ShieldCheck size={13} weight="bold" aria-hidden="true" />
                  {rightCopy.kicker}
                </span>
                <h3 style={{ fontFamily: 'var(--nls-font-display)', fontSize: '1.25rem', lineHeight: 1.2, margin: '0 0 12px' }}>
                  {rightCopy.title}
                </h3>
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.88rem', color: '#d1d5db' }}>
                  {rightCopy.bullets.map((bullet) => (
                    <li key={bullet} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                      <CheckCircle size={16} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0, marginTop: 3 }} />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <a href="#testar-gratis" className="nl-site-btn nl-site-btn-primary" style={{ alignSelf: 'flex-start' }}>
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
