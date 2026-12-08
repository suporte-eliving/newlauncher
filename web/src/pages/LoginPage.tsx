import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChevronDown, Eye, EyeOff, KeyRound, Lock, Mail, Sparkles, UserPlus } from 'lucide-react';
import { ApiClientError } from '../api/client';
import { getHomePathForRole, hasOwnPartnerTenant, useAuth } from '../auth/AuthContext';
import { StatusBadge } from '../components/ui';
import type { AuthUser } from '../types/api';
import { isValidEmail } from '../utils/format';

function resolvePostLoginPath(user: AuthUser, from: unknown): string {
  const home = getHomePathForRole(user.role);
  if (typeof from !== 'string' || !from.startsWith('/')) return home;
  if (user.role === 'super_admin') {
    if (from.startsWith('/master')) return from;
    if (from.startsWith('/partner') && hasOwnPartnerTenant(user)) return from;
    return home;
  }
  if ((user.role === 'reseller_owner' || user.role === 'reseller_tech') && from.startsWith('/partner')) {
    return from;
  }
  return home;
}

export const LoginPage: React.FC = () => {
  const { user, loading: authLoading, login, registerPartner } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const fromPath = (location.state as { from?: string } | null)?.from;
  const tabParam = searchParams.get('tab') || searchParams.get('mode');
  const initialTab = tabParam === 'register' ? 'register' : 'login';
  const [mode, setMode] = useState<'login' | 'register'>(initialTab);

  useEffect(() => {
    if (tabParam === 'register') {
      setMode('register');
    } else if (tabParam === 'login') {
      setMode('login');
    }
  }, [tabParam]);

  useEffect(() => {
    if (!authLoading && user) {
      navigate(resolvePostLoginPath(user, fromPath), { replace: true });
    }
  }, [authLoading, user, fromPath, navigate]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title =
      mode === 'register'
        ? 'Testar Grátis 2h — NewLauncher'
        : 'Entrar no Painel — NewLauncher';
    return () => {
      document.title = previousTitle;
    };
  }, [mode]);

  // Campos de Login
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [mfaStepRequired, setMfaStepRequired] = useState(false);

  // Campos de Auto-Cadastro Trial 2h
  const [regName, setRegName] = useState('');
  const [regSlug, setRegSlug] = useState('');
  const [regSlugTouched, setRegSlugTouched] = useState(false);
  const [regEmail, setRegEmail] = useState('');
  const [regWhatsapp, setRegWhatsapp] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);

  const contextSlug = searchParams.get('slug')?.trim().toLowerCase() || '';

  const formatSlugPreview = (raw: string) =>
    raw
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+/, '')
      .slice(0, 48);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setErrorMessage(null);
  };

  const handleLoginSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);

    if (!email.trim() || !password) {
      setErrorMessage('Informe e-mail e senha para autenticar.');
      return;
    }

    if (!isValidEmail(email)) {
      setErrorMessage('Informe um endereço de e-mail válido.');
      return;
    }

    if (mfaStepRequired && !/^\d{6}$/.test(totpCode.trim())) {
      setErrorMessage('Informe o código MFA TOTP de 6 dígitos do seu aplicativo autenticador.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await login(email, password, totpCode || undefined);

      if (response.mfa_required) {
        setMfaStepRequired(true);
        setErrorMessage(null);
        return;
      }

      if (response.user) {
        navigate(resolvePostLoginPath(response.user, fromPath), { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'MFA_REQUIRED' || err.code === 'TOTP_REQUIRED') {
          setMfaStepRequired(true);
          setErrorMessage('Autenticação MFA TOTP obrigatória para esta conta Master.');
        } else {
          setErrorMessage(err.message);
        }
      } else {
        setErrorMessage('Erro inesperado ao realizar login.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);

    if (!regName.trim() || !regEmail.trim() || !regPassword) {
      setErrorMessage('Preencha o nome da sua revenda, seu e-mail e sua senha.');
      return;
    }

    if (!isValidEmail(regEmail)) {
      setErrorMessage('Informe um endereço de e-mail válido para criar sua conta.');
      return;
    }

    const cleanedSlug = regSlug.trim().replace(/-+$/, '');
    if (regSlugTouched && cleanedSlug.length > 0 && cleanedSlug.length < 3) {
      setErrorMessage(
        'O endereço exclusivo precisa ter pelo menos 3 caracteres (ou deixe em branco para gerar automaticamente).',
      );
      return;
    }

    if (regPassword.length < 8) {
      setErrorMessage('Crie uma senha com pelo menos 8 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await registerPartner({
        name: regName.trim(),
        brand_name: regName.trim(),
        slug: cleanedSlug.length >= 3 ? cleanedSlug : undefined,
        email: regEmail.trim(),
        password: regPassword,
        whatsapp: regWhatsapp.trim() || undefined,
      });

      const targetPath = response.user ? getHomePathForRole(response.user.role) : '/partner';
      navigate(targetPath, { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Erro inesperado ao criar sua conta de teste grátis.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="nl-login-page">
      <main className="nl-card nl-login-card">
        <div style={{ marginBottom: 8 }}>
          <Link
            to="/"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              minHeight: 44,
              fontSize: 13.5,
              color: 'var(--nl-text-muted)',
              textDecoration: 'none',
            }}
          >
            <ArrowLeft size={14} aria-hidden="true" /> Conhecer a plataforma
          </Link>
        </div>

        <div className="nl-row" style={{ marginBottom: 16 }}>
          <div className="nl-brand-mark" aria-hidden="true">
            NL
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: 22 }}>NewLauncher</h1>
            <p className="nl-page-subtitle" style={{ marginTop: 2 }}>
              Acesso unificado Master & Revendedores
            </p>
          </div>
        </div>

        {/* Abas limpas: Entrar | Testar Grátis (2h) */}
        <div
          role="tablist"
          aria-label="Modo de acesso"
          className="nl-segmented"
          style={{ marginBottom: 16 }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`nl-segmented-btn ${mode === 'login' ? 'active' : ''}`}
            onClick={() => switchMode('login')}
          >
            <Mail size={14} aria-hidden="true" /> Entrar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={`nl-segmented-btn ${mode === 'register' ? 'active' : ''}`}
            onClick={() => switchMode('register')}
          >
            <Sparkles size={14} aria-hidden="true" /> Testar Grátis (2h)
          </button>
        </div>

        {mode === 'login' ? (
          <>
            {contextSlug ? (
              <div className="nl-row" style={{ marginBottom: 14 }}>
                <StatusBadge tone="primary">Portal: nossacidade.site/{contextSlug}</StatusBadge>
              </div>
            ) : null}

            <form
              onSubmit={handleLoginSubmit}
              noValidate
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="nl-field">
                <label htmlFor="login-email" className="nl-label">
                  E-mail corporativo
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    required
                    className="nl-input"
                    placeholder="admin@suaempresa.com.br"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-invalid={Boolean(errorMessage && (!email.trim() || !isValidEmail(email)))}
                    aria-describedby="login-email-help"
                  />
                </div>
                <span id="login-email-help" className="nl-helper">
                  Você entra automaticamente no seu painel de controle conforme o seu perfil.
                </span>
              </div>

              <div className="nl-field">
                <label htmlFor="login-password" className="nl-label">
                  Senha
                </label>
                <div className="nl-password-wrap">
                  <input
                    id="login-password"
                    type={showLoginPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    className="nl-input nl-input-with-toggle"
                    placeholder="Digite sua senha"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-invalid={Boolean(errorMessage && !password)}
                  />
                  <button
                    type="button"
                    className="nl-password-toggle"
                    aria-label={showLoginPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    aria-pressed={showLoginPassword}
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                  >
                    {showLoginPassword ? (
                      <EyeOff size={16} aria-hidden="true" />
                    ) : (
                      <Eye size={16} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {mfaStepRequired ? (
                <div className="nl-field">
                  <label htmlFor="login-totp" className="nl-label">
                    Código MFA TOTP (Obrigatório)
                  </label>
                  <input
                    id="login-totp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={6}
                    className="nl-input nl-mono"
                    placeholder="000000"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    aria-required="true"
                    aria-invalid={Boolean(errorMessage && !/^\d{6}$/.test(totpCode.trim()))}
                    aria-describedby="login-totp-help"
                  />
                  <span id="login-totp-help" className="nl-helper">
                    Sua conta exige autenticação em duas etapas. Digite os 6 dígitos do autenticador.
                  </span>
                </div>
              ) : (
                <details className="nl-login-mfa-details">
                  <summary className="nl-details-summary nl-login-mfa-summary">
                    <ChevronDown size={15} className="nl-details-chevron" aria-hidden="true" />
                    <span>Conta Master com código MFA? Informar agora (opcional)</span>
                  </summary>
                  <div className="nl-field" style={{ marginTop: 10 }}>
                    <label htmlFor="login-totp" className="nl-label">
                      Código MFA TOTP (Opcional — Master)
                    </label>
                    <input
                      id="login-totp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      className="nl-input nl-mono"
                      placeholder="000000"
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      aria-invalid={Boolean(errorMessage && totpCode.trim().length > 0 && !/^\d{6}$/.test(totpCode.trim()))}
                      aria-describedby="login-totp-help"
                    />
                    <span id="login-totp-help" className="nl-helper">
                      Se sua conta Master estiver com MFA ativo, informe os 6 dígitos agora ou após validar a senha.
                    </span>
                  </div>
                </details>
              )}

              {errorMessage ? (
                <div className="nl-banner nl-banner-danger" role="alert" aria-live="assertive">
                  <Lock size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{errorMessage}</span>
                </div>
              ) : null}

              <button
                type="submit"
                className="nl-btn nl-btn-primary"
                disabled={submitting}
                style={{ width: '100%', marginTop: 4 }}
              >
                {submitting ? (
                  'Autenticando...'
                ) : mfaStepRequired ? (
                  <>
                    <KeyRound size={16} aria-hidden="true" /> Validar Código MFA e Entrar
                  </>
                ) : (
                  <>
                    <Mail size={16} aria-hidden="true" /> Entrar na Plataforma
                  </>
                )}
              </button>
            </form>
          </>
        ) : (
          <>
            <div className="nl-banner nl-banner-success" style={{ marginBottom: 14 }}>
              <Sparkles size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                <strong>Teste grátis por 2 horas · até 5 clientes · comece agora sem cartão</strong>
              </span>
            </div>

            <form
              onSubmit={handleRegisterSubmit}
              noValidate
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="nl-field">
                <label htmlFor="reg-brand" className="nl-label">
                  Nome da sua marca / revenda
                </label>
                <input
                  id="reg-brand"
                  type="text"
                  required
                  className="nl-input"
                  placeholder="Ex.: Minha TV Brasil"
                  value={regName}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setRegName(nextVal);
                    if (!regSlugTouched) {
                      setRegSlug(formatSlugPreview(nextVal));
                    }
                  }}
                  aria-invalid={Boolean(errorMessage && !regName.trim())}
                />
              </div>

              <div className="nl-field">
                <label htmlFor="reg-slug" className="nl-label">
                  Seu endereço exclusivo (opcional)
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12.5, color: 'var(--nl-text-muted)', whiteSpace: 'nowrap' }}>
                    nossacidade.site/
                  </span>
                  <input
                    id="reg-slug"
                    type="text"
                    className="nl-input nl-mono"
                    style={{ flex: '1 1 160px', minWidth: 0 }}
                    placeholder="minha-tv-brasil"
                    value={regSlug}
                    onChange={(e) => {
                      setRegSlugTouched(true);
                      setRegSlug(formatSlugPreview(e.target.value));
                    }}
                    aria-invalid={Boolean(
                      errorMessage &&
                        regSlugTouched &&
                        regSlug.trim().replace(/-+$/, '').length > 0 &&
                        regSlug.trim().replace(/-+$/, '').length < 3,
                    )}
                  />
                </div>
                <span className="nl-helper">
                  Cada revendedor recebe uma página própria para atendimento, download do APK e PIX.
                </span>
              </div>

              <div className="nl-field">
                <label htmlFor="reg-email" className="nl-label">
                  Seu e-mail
                </label>
                <input
                  id="reg-email"
                  type="email"
                  autoComplete="email"
                  required
                  className="nl-input"
                  placeholder="voce@suarevenda.com.br"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  aria-invalid={Boolean(errorMessage && (!regEmail.trim() || !isValidEmail(regEmail)))}
                />
              </div>

              <div className="nl-field">
                <label htmlFor="reg-whatsapp" className="nl-label">
                  WhatsApp (opcional)
                </label>
                <input
                  id="reg-whatsapp"
                  type="tel"
                  className="nl-input"
                  placeholder="(11) 98765-4321"
                  value={regWhatsapp}
                  onChange={(e) => setRegWhatsapp(e.target.value)}
                />
              </div>

              <div className="nl-field">
                <label htmlFor="reg-password" className="nl-label">
                  Crie sua senha (mín. 8 caracteres)
                </label>
                <div className="nl-password-wrap">
                  <input
                    id="reg-password"
                    type={showRegPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    className="nl-input nl-input-with-toggle"
                    placeholder="Mínimo 8 caracteres"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    aria-invalid={Boolean(errorMessage && regPassword.length < 8)}
                  />
                  <button
                    type="button"
                    className="nl-password-toggle"
                    aria-label={showRegPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    aria-pressed={showRegPassword}
                    onClick={() => setShowRegPassword((prev) => !prev)}
                  >
                    {showRegPassword ? (
                      <EyeOff size={16} aria-hidden="true" />
                    ) : (
                      <Eye size={16} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {errorMessage ? (
                <div className="nl-banner nl-banner-danger" role="alert" aria-live="assertive">
                  <Lock size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{errorMessage}</span>
                </div>
              ) : null}

              <button
                type="submit"
                className="nl-btn nl-btn-primary"
                disabled={submitting}
                style={{ width: '100%', marginTop: 4 }}
              >
                <UserPlus size={16} aria-hidden="true" />
                {submitting ? 'Criando seu painel...' : 'Começar Teste Grátis de 2 Horas'}
              </button>
            </form>

            <p className="nl-helper" style={{ marginTop: 14, textAlign: 'center' }}>
              Depois do teste, ative o <strong>Plano Revendedor (R$ 100 pagamento único · até 100 clientes)</strong> direto no painel via PIX.
            </p>
          </>
        )}
      </main>
    </div>
  );
};
