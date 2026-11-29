import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import {
  CheckCircle,
  Clock,
  DeviceMobile,
  SignIn,
  Sparkle,
  UserPlus,
  WarningCircle,
} from './icons';
import { ApiClientError } from '../../api/client';
import { getHomePathForRole, useAuth } from '../../auth/AuthContext';

export const QuickTrialRegisterSection: React.FC = () => {
  const { registerPartner } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    name?: string;
    email?: string;
    password?: string;
  }>({});

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const nextErrors: { name?: string; email?: string; password?: string } = {};
    if (!name.trim()) {
      nextErrors.name = 'Informe o nome da sua marca ou revenda.';
    }
    if (!email.trim() || !email.includes('@') || !email.includes('.')) {
      nextErrors.email = 'Informe um e-mail válido para acessar seu painel.';
    }
    if (password.length < 8) {
      nextErrors.password = 'Crie uma senha com pelo menos 8 caracteres.';
    }

    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    try {
      const response = await registerPartner({
        name: name.trim(),
        brand_name: name.trim(),
        email: email.trim(),
        password,
        whatsapp: whatsapp.trim() || undefined,
      });
      const dest = response.user ? getHomePathForRole(response.user.role) : '/partner';
      navigate(dest, { replace: true });
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível criar sua conta agora. Tente novamente em instantes.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section id="testar-gratis" className="nl-site-section" aria-labelledby="cadastro-titulo">
      <div className="nl-site-container">
        <div className="nl-site-register-wrap">
          <div>
            <span className="nl-site-kicker">
              <Clock size={14} weight="bold" aria-hidden="true" />
              Liberação instantânea • Sem cartão
            </span>
            <h2 id="cadastro-titulo" className="nl-site-h2">
              Crie sua conta grátis agora e teste por 2 horas completas
            </h2>
            <p className="nl-site-sub" style={{ marginBottom: 22 }}>
              Teste na prática por 2 horas com até 5 clientes, prévia da sua marca na TV ao vivo e Cadastros por IA por foto ou voz — sem precisar de cartão.
            </p>

            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 22px', display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.9rem', color: '#d1d5db' }}>
              <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle size={17} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                Painel próprio com a sua marca pronto em segundos
              </li>
              <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Sparkle size={17} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                Teste Cadastros por IA (foto ou voz) e prévia 16:9 da TV
              </li>
              <li style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <DeviceMobile size={17} weight="duotone" aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
                Link curto para seus clientes instalarem sem computador
              </li>
            </ul>

            <Link to="/login" className="nl-site-btn nl-site-btn-secondary">
              <SignIn size={16} weight="bold" aria-hidden="true" />
              Já tenho conta — Entrar no Painel
            </Link>
          </div>

          <form
            className="nl-site-form"
            onSubmit={handleSubmit}
            noValidate
            data-testid="landing-trial-register-form"
          >
            <div className="nl-site-field">
              <label htmlFor="site-reg-name" className="nl-site-label">
                Nome da sua marca ou revenda
              </label>
              <input
                id="site-reg-name"
                type="text"
                required
                className="nl-site-input"
                placeholder="Ex.: Nova TV Brasil"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (fieldErrors.name) setFieldErrors((p) => ({ ...p, name: undefined }));
                }}
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? 'site-reg-name-err' : undefined}
              />
              {fieldErrors.name ? (
                <span id="site-reg-name-err" className="nl-site-field-error">
                  {fieldErrors.name}
                </span>
              ) : null}
            </div>

            <div className="nl-site-field">
              <label htmlFor="site-reg-email" className="nl-site-label">
                Seu e-mail de acesso
              </label>
              <input
                id="site-reg-email"
                type="email"
                autoComplete="email"
                required
                className="nl-site-input"
                placeholder="voce@suarevenda.com.br"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined }));
                }}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'site-reg-email-err' : undefined}
              />
              {fieldErrors.email ? (
                <span id="site-reg-email-err" className="nl-site-field-error">
                  {fieldErrors.email}
                </span>
              ) : null}
            </div>

            <div className="nl-site-field">
              <label htmlFor="site-reg-whatsapp" className="nl-site-label">
                WhatsApp de atendimento (opcional)
              </label>
              <input
                id="site-reg-whatsapp"
                type="tel"
                className="nl-site-input"
                placeholder="(11) 98765-4321"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
              />
            </div>

            <div className="nl-site-field">
              <label htmlFor="site-reg-password" className="nl-site-label">
                Crie sua senha (mínimo 8 caracteres)
              </label>
              <div className="nl-site-password-wrap">
                <input
                  id="site-reg-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  className="nl-site-input nl-site-input-with-toggle"
                  placeholder="Mínimo 8 caracteres"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
                  }}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? 'site-reg-password-err' : undefined}
                />
                <button
                  type="button"
                  className="nl-site-password-toggle"
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? (
                    <EyeOff size={18} aria-hidden="true" />
                  ) : (
                    <Eye size={18} aria-hidden="true" />
                  )}
                </button>
              </div>
              {fieldErrors.password ? (
                <span id="site-reg-password-err" className="nl-site-field-error">
                  {fieldErrors.password}
                </span>
              ) : null}
            </div>

            {formError ? (
              <div
                role="alert"
                aria-live="assertive"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--nls-danger-soft)',
                  border: '1px solid rgba(239, 68, 68, 0.45)',
                  color: '#fecaca',
                  fontSize: '0.84rem',
                }}
              >
                <WarningCircle size={17} weight="bold" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{formError}</span>
              </div>
            ) : null}

            <button
              type="submit"
              className="nl-site-btn nl-site-btn-primary nl-site-btn-lg"
              disabled={submitting}
              style={{ width: '100%', marginTop: 4 }}
            >
              <UserPlus size={17} weight="bold" aria-hidden="true" />
              {submitting ? 'Criando seu painel...' : 'Criar Conta Grátis e Entrar Agora'}
            </button>
          </form>
        </div>
      </div>
    </section>
  );
};
