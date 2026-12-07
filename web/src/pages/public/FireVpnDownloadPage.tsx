import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Home,
  KeyRound,
  LogIn,
  MonitorSmartphone,
  Shield,
  ShieldCheck,
  Tv,
  XCircle,
  Zap,
} from 'lucide-react';
import { apiClient } from '../../api/client';
import type { PublicFireVpnCompatibleModel, PublicFireVpnInfo } from '../../types/api';
import { copyTextToClipboard } from '../../utils/format';
import '../../styles/firevpn.css';

const DEFAULT_COMPATIBLE_MODELS: readonly PublicFireVpnCompatibleModel[] = [
  { name: 'Amazon Fire TV Stick Lite', fire_os: 'Fire OS 7', compatible: true },
  { name: 'Amazon Fire TV Stick (3ª Geração)', fire_os: 'Fire OS 7', compatible: true },
  { name: 'Amazon Fire TV Stick 4K (1ª e 2ª Gen)', fire_os: 'Fire OS 6 / 8', compatible: true },
  { name: 'Amazon Fire TV Stick 4K Max', fire_os: 'Fire OS 7 / 8', compatible: true },
  { name: 'Amazon Fire TV Cube (2ª e 3ª Gen)', fire_os: 'Fire OS 7', compatible: true },
  {
    name: 'Fire TV Stick 1ª / 2ª Geração (2016)',
    fire_os: 'Fire OS 5 (Android 5.1)',
    compatible: false,
    notes: 'Sem suporte ao motor moderno de proteção seletiva.',
  },
  {
    name: 'Novos modelos com Amazon Vega OS',
    fire_os: 'Vega OS (Linux)',
    compatible: false,
    notes: 'Sistema fechado sem suporte a instalação de arquivos APK.',
  },
];

const FALLBACK_FIREVPN_INFO: PublicFireVpnInfo = {
  app_name: 'NewLauncher Fire VPN',
  version: '1.0.0',
  version_code: 10000,
  package_name: 'com.newlauncher.firevpn',
  apk_download_url: '/firevpn-apk',
  page_url: 'https://nossacidade.site/firevpn',
  downloader_short_code: null,
  downloader_short_code_source: 'NONE',
  requires_activation_code: true,
  protected_apps_count: 127,
  never_route_prefixes_count: 8,
  default_operation_mode: 'AUTO_ON_BLOCK',
  compatible_models: [...DEFAULT_COMPATIBLE_MODELS],
};

export const FireVpnDownloadPage: React.FC = () => {
  const [info, setInfo] = useState<PublicFireVpnInfo>(FALLBACK_FIREVPN_INFO);
  const [copiedField, setCopiedField] = useState<'url' | 'code' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'NewLauncher Fire VPN — Proteção Inteligente para Amazon Fire TV Stick';
    return () => {
      document.title = previousTitle;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void apiClient
      .getPublicFireVpnInfo()
      .then((remote) => {
        if (!active) return;
        setInfo((prev) => ({
          ...prev,
          ...remote,
          apk_download_url: remote.apk_download_url || '/firevpn-apk',
          protected_apps_count: remote.protected_apps_count || 127,
          compatible_models:
            remote.compatible_models.length > 0
              ? remote.compatible_models
              : [...DEFAULT_COMPATIBLE_MODELS],
        }));
      })
      .catch(() => {
        // mantém fallback estático instantâneo sem interromper o visitante
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const handleCopy = (value: string, field: 'url' | 'code') => {
    void copyTextToClipboard(value);
    setCopiedField(field);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedField((prev) => (prev === field ? null : prev));
    }, 2400);
  };

  const appName = info.app_name || 'NewLauncher Fire VPN';
  const brandPrefix = appName.startsWith('NewLauncher ') ? 'NewLauncher ' : '';
  const brandMain = brandPrefix ? appName.slice(brandPrefix.length) : appName;
  const versionLabel = info.version || '1.0.0';
  const downloadHref = info.apk_download_url || '/firevpn-apk';
  const shortDownloaderUrl = 'nossacidade.site/firevpn-apk';
  const protectedCount = info.protected_apps_count || 127;
  const downloaderCode = (info.downloader_short_code || '').trim() || null;

  const compatibleList = info.compatible_models.filter((item) => item.compatible);
  const incompatibleRaw = info.compatible_models.filter((item) => !item.compatible);
  const incompatibleList =
    incompatibleRaw.length > 0
      ? incompatibleRaw
      : DEFAULT_COMPATIBLE_MODELS.filter((item) => !item.compatible);

  const downloaderSteps = [
    {
      num: '1',
      title: 'Abra o app Downloader no Fire TV Stick',
      desc: 'No menu inicial da Amazon, procure e abra o aplicativo Downloader (gratuito na Amazon Appstore).',
      icon: Tv,
    },
    {
      num: '2',
      title: downloaderCode
        ? `Digite o código ${downloaderCode} ou ${shortDownloaderUrl}`
        : `Digite ${shortDownloaderUrl} e aperte Go`,
      desc: downloaderCode
        ? `No campo de endereço do Downloader, digite o código numérico ${downloaderCode} (ou ${shortDownloaderUrl}) e pressione Go no controle remoto.`
        : `No campo de endereço do Downloader, digite exatamente ${shortDownloaderUrl} e pressione Go no controle remoto.`,
      icon: Download,
    },
    {
      num: '3',
      title: 'Instale o NewLauncher Fire VPN',
      desc: 'Quando o download terminar, selecione Instalar. Se o Fire TV solicitar, libere a opção Instalar apps desconhecidos para o Downloader.',
      icon: ShieldCheck,
    },
    {
      num: '4',
      title: 'Digite seu código de ativação de 6 dígitos',
      desc: 'Abra o NewLauncher Fire VPN, informe o código numérico de 6 dígitos enviado pelo seu revendedor ou suporte e pronto: a guarda automática entra em ação.',
      icon: KeyRound,
    },
  ] as const;

  return (
    <div className="nl-fv-root" data-testid="firevpn-download-page">
      <a href="#firevpn-conteudo" className="nl-fv-skip">
        Pular para o conteúdo principal
      </a>

      {/* Header sticky */}
      <header className="nl-fv-header" data-testid="firevpn-header">
        <div className="nl-fv-container nl-fv-header-inner">
          <div className="nl-fv-brand">
            <div className="nl-fv-brand-icon" aria-hidden="true">
              <Shield size={19} aria-hidden="true" />
            </div>
            <div className="nl-fv-brand-text">
              <div className="nl-fv-brand-title-row">
                <div className="nl-fv-brand-title">
                  {brandPrefix ? (
                    <>
                      <span className="nl-fv-brand-prefix">{brandPrefix}</span>
                      {brandMain}
                    </>
                  ) : (
                    appName
                  )}
                </div>
                <span className="nl-fv-version-pill">
                  v{versionLabel}
                  <span className="nl-fv-version-suffix"> · FIRE TV</span>
                </span>
              </div>
              <div className="nl-fv-brand-sub">nossacidade.site/firevpn</div>
            </div>
          </div>

          <nav className="nl-fv-header-actions" aria-label="Atalhos da página Fire VPN">
            <Link to="/" className="nl-fv-nav-btn">
              <Home size={15} aria-hidden="true" />
              <span>
                Site<span className="nl-fv-nav-extra"> Oficial</span>
              </span>
            </Link>
            <Link to="/login" className="nl-fv-nav-btn">
              <LogIn size={15} aria-hidden="true" />
              <span>
                <span className="nl-fv-nav-extra">Acessar </span>Painel
              </span>
            </Link>
          </nav>
        </div>
      </header>

      <main id="firevpn-conteudo" tabIndex={-1} className="nl-fv-container nl-fv-main">
        {/* Hero */}
        <section className="nl-fv-hero" aria-labelledby="firevpn-hero-title">
          <h1 id="firevpn-hero-title" className="nl-fv-h1">
            NewLauncher Fire VPN — Proteção Inteligente para Amazon Fire TV Stick (Sem Launcher)
          </h1>

          <p className="nl-fv-lead">
            Criado sob medida para quem usa Amazon Fire TV Stick e quer manter a tela original da
            Amazon intacta, com proteção seletiva apenas para o App de TV.
          </p>

          <div className="nl-fv-cta-block">
            <a
              href={downloadHref}
              data-testid="firevpn-download-cta"
              className="nl-fv-cta-primary"
            >
              <Download size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>Baixar APK Fire VPN v{versionLabel}</span>
            </a>

            <div className="nl-fv-activation-notice" data-testid="firevpn-activation-notice">
              <KeyRound
                size={18}
                aria-hidden="true"
                style={{ color: '#fbbf24', flexShrink: 0, marginTop: 2 }}
              />
              <span>
                <strong>Ativação obrigatória:</strong> Requer código de ativação de 6 dígitos
                fornecido pelo seu revendedor/suporte.
              </span>
            </div>

            <div className="nl-fv-meta-line">
              <span>Versão oficial: v{versionLabel}</span>
              <span>Link direto Downloader: {shortDownloaderUrl}</span>
              <span>{protectedCount} apps oficiais preservados fora da VPN</span>
            </div>
          </div>
        </section>

        {/* 3 Pilares Visuais Diretos */}
        <section
          className="nl-fv-section"
          aria-labelledby="firevpn-pillars-heading"
          data-testid="firevpn-pillars"
        >
          <div>
            <h2 id="firevpn-pillars-heading" className="nl-fv-h2">
              Feito para o Fire TV Stick funcionar leve e sem travamentos
            </h2>
            <p className="nl-fv-section-sub">
              Três garantias práticas que mantêm o seu controle remoto simples e seus streamings
              oficiais na velocidade máxima da sua internet.
            </p>
          </div>

          <div className="nl-fv-pillars-grid">
            <article className="nl-fv-pillar">
              <div className="nl-fv-pillar-icon" aria-hidden="true">
                <MonitorSmartphone size={19} aria-hidden="true" />
              </div>
              <h3 className="nl-fv-h3">Sem mexer na tela da Amazon</h3>
              <p className="nl-fv-body-text">
                Não é launcher e não altera o botão Home do Fire TV Stick. A tela inicial original
                da Amazon continua exatamente como veio de fábrica.
              </p>
            </article>

            <article className="nl-fv-pillar">
              <div className="nl-fv-pillar-icon nl-fv-pillar-icon-cyan" aria-hidden="true">
                <Zap size={19} aria-hidden="true" />
              </div>
              <h3 className="nl-fv-h3">
                Ativa sempre de guarda — liga a VPN só quando a operadora bloqueia
              </h3>
              <p className="nl-fv-body-text">
                Fica de prontidão em segundo plano e ativa a proteção automaticamente apenas quando
                identifica bloqueio da operadora, com opção de Modo Fixa 24h quando desejar.
              </p>
            </article>

            <article className="nl-fv-pillar">
              <div className="nl-fv-pillar-icon" aria-hidden="true">
                <ShieldCheck size={19} aria-hidden="true" />
              </div>
              <h3 className="nl-fv-h3">Só no App de TV</h3>
              <p className="nl-fv-body-text">
                YouTube, Netflix, Prime Video e {protectedCount} apps ficam 100% fora da VPN,
                rodando em conexão direta sem perda de qualidade 4K nem bloqueios regionais.
              </p>
            </article>
          </div>
        </section>

        {/* Guia Visual pelo app Downloader (1-2-3-4) */}
        <section
          className="nl-fv-section"
          aria-labelledby="firevpn-downloader-heading"
          data-testid="firevpn-downloader-guide"
        >
          <div>
            <h2 id="firevpn-downloader-heading" className="nl-fv-h2">
              Como instalar pelo app Downloader em 4 passos
            </h2>
            <p className="nl-fv-section-sub">
              Leva cerca de 2 minutos direto pelo controle remoto do Fire TV Stick, sem precisar de
              computador nem cabos.
            </p>
          </div>

          <div className="nl-fv-downloader-bar">
            <div className="nl-fv-copy-box">
              <span className="nl-fv-copy-label">Endereço direto no Downloader</span>
              <div className="nl-fv-copy-row">
                <span className="nl-fv-copy-value" data-testid="firevpn-downloader-url">
                  {shortDownloaderUrl}
                </span>
                <button
                  type="button"
                  className="nl-fv-copy-btn"
                  data-testid="firevpn-copy-url-btn"
                  onClick={() => handleCopy(`https://${shortDownloaderUrl}`, 'url')}
                >
                  {copiedField === 'url' ? (
                    <>
                      <Check size={15} aria-hidden="true" /> Endereço copiado
                    </>
                  ) : (
                    <>
                      <Copy size={15} aria-hidden="true" /> Copiar endereço
                    </>
                  )}
                </button>
              </div>
            </div>

            {downloaderCode ? (
              <div className="nl-fv-copy-box nl-fv-copy-box-emerald">
                <span className="nl-fv-copy-label">Código numérico rápido no Downloader</span>
                <div className="nl-fv-copy-row">
                  <span
                    className="nl-fv-copy-value nl-fv-copy-value-code"
                    data-testid="firevpn-downloader-code"
                  >
                    {downloaderCode}
                  </span>
                  <button
                    type="button"
                    className="nl-fv-copy-btn"
                    data-testid="firevpn-copy-code-btn"
                    onClick={() => handleCopy(downloaderCode, 'code')}
                  >
                    {copiedField === 'code' ? (
                      <>
                        <Check size={15} aria-hidden="true" /> Código copiado
                      </>
                    ) : (
                      <>
                        <Copy size={15} aria-hidden="true" /> Copiar código
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <ol className="nl-fv-steps-grid">
            {downloaderSteps.map((step) => {
              const Icon = step.icon;
              return (
                <li key={step.num} className="nl-fv-step-card">
                  <div className="nl-fv-step-head">
                    <span className="nl-fv-step-num">{step.num}</span>
                    <Icon size={18} aria-hidden="true" style={{ color: '#94a3b8' }} />
                  </div>
                  <h3 className="nl-fv-h3">{step.title}</h3>
                  <p className="nl-fv-body-text">{step.desc}</p>
                </li>
              );
            })}
          </ol>

          <span className="sr-only" role="status" aria-live="polite">
            {copiedField === 'url'
              ? 'Endereço do APK Fire VPN copiado.'
              : copiedField === 'code'
                ? 'Código numérico do Downloader copiado.'
                : ''}
          </span>
        </section>

        {/* Bloco de Compatibilidade Transparente */}
        <section
          className="nl-fv-section"
          aria-labelledby="firevpn-compat-heading"
          data-testid="firevpn-compatibility"
        >
          <div>
            <h2 id="firevpn-compat-heading" className="nl-fv-h2">
              Compatibilidade transparente por modelo Amazon Fire TV
            </h2>
            <p className="nl-fv-section-sub">
              Antes de instalar, confira se o seu aparelho roda Fire OS 6, 7 ou 8 (base Android).
            </p>
          </div>

          <div className="nl-fv-compat-grid">
            <div className="nl-fv-compat-col nl-fv-compat-col-ok">
              <div className="nl-fv-compat-head">
                <CheckCircle2 size={19} aria-hidden="true" style={{ color: '#34d399' }} />
                <h3 className="nl-fv-h3">Modelos compatíveis (Fire OS 6, 7 e 8)</h3>
              </div>
              <ul className="nl-fv-compat-list">
                {compatibleList.map((model) => (
                  <li key={model.name} className="nl-fv-compat-item">
                    <span className="nl-fv-compat-model">{model.name}</span>
                    <span className="nl-fv-compat-os">{model.fire_os}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="nl-fv-compat-col nl-fv-compat-col-no">
              <div className="nl-fv-compat-head">
                <XCircle size={19} aria-hidden="true" style={{ color: '#f87171' }} />
                <h3 className="nl-fv-h3">Não compatíveis</h3>
              </div>
              <ul className="nl-fv-compat-list">
                {incompatibleList.map((model) => (
                  <li key={model.name} className="nl-fv-compat-item">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span className="nl-fv-compat-model">{model.name}</span>
                      {model.notes ? (
                        <span style={{ fontSize: '0.8125rem', color: '#94a3b8' }}>
                          {model.notes}
                        </span>
                      ) : null}
                    </div>
                    <span className="nl-fv-compat-os">{model.fire_os}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer className="nl-fv-footer">
        <div className="nl-fv-container nl-fv-footer-inner">
          <span>
            NewLauncher Fire VPN v{versionLabel} · Download oficial em nossacidade.site/firevpn
          </span>
          <div className="nl-fv-footer-links">
            <Link to="/" className="nl-fv-footer-link">
              Site Oficial
            </Link>
            <Link to="/pix" className="nl-fv-footer-link">
              App NewLauncher PIX
            </Link>
            <Link to="/login" className="nl-fv-footer-link">
              Acessar Painel
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default FireVpnDownloadPage;
