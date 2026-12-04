import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import '../../styles/landing-conversion.css';
import {
  CheckCircle,
  DeviceMobile,
  Eye,
  EyeClosed,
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
    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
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
        <div className="nl-conv-register">
          <div className="nl-conv-register-copy">
            <div>
              <h2 id="cadastro-titulo" className="nl-site-h2">
                Coloque sua marca no ar hoje com 2 horas grátis completas
              </h2>
              <p className="nl-conv-register-sub">
                Crie sua conta em 30 segundos, monte a prévia 16:9 da sua TV Box ao vivo e valide toda a operação antes de pagar qualquer valor.
              </p>

              <ul className="nl-conv-register-guarantees">
                <li className="nl-conv-register-guarantee">
                  <CheckCircle size={18} weight="duotone" aria-hidden="true" className="nl-conv-register-guarantee-icon" />
                  <span>Liberação imediata sem cartão de crédito e sem fidelidade</span>
                </li>
                <li className="nl-conv-register-guarantee">
                  <DeviceMobile size={18} weight="duotone" aria-hidden="true" className="nl-conv-register-guarantee-icon" />
                  <span>Até 5 clientes ativos com link curto pronto para instalar sem PC</span>
                </li>
                <li className="nl-conv-register-guarantee">
                  <Sparkle size={18} weight="duotone" aria-hidden="true" className="nl-conv-register-guarantee-icon" />
                  <span>Prévia 16:9 da sua marca + Cadastros por IA (foto ou voz) na hora</span>
                </li>
              </ul>
            </div>

            <Link to="/login" className="nl-conv-register-login-link">
              <SignIn size={16} weight="bold" aria-hidden="true" />
              Já tenho conta. Entrar no Painel
            </Link>
          </div>

          <form
            className="nl-conv-register-form"
            onSubmit={handleSubmit}
            noValidate
            data-testid="landing-trial-register-form"
          >
            <div className="nl-conv-field">
              <label htmlFor="site-reg-name" className="nl-conv-label">
                Nome da sua marca ou revenda
              </label>
              <input
                id="site-reg-name"
                type="text"
                required
                className="nl-conv-input"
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
                <span id="site-reg-name-err" className="nl-conv-field-error">
                  {fieldErrors.name}
                </span>
              ) : null}
            </div>

            <div className="nl-conv-field">
              <label htmlFor="site-reg-email" className="nl-conv-label">
                Seu e-mail de acesso
              </label>
              <input
                id="site-reg-email"
                type="email"
                autoComplete="email"
                required
                className="nl-conv-input"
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
                <span id="site-reg-email-err" className="nl-conv-field-error">
                  {fieldErrors.email}
                </span>
              ) : null}
            </div>

            <div className="nl-conv-field">
              <label htmlFor="site-reg-whatsapp" className="nl-conv-label">
                WhatsApp de atendimento (opcional)
              </label>
              <input
                id="site-reg-whatsapp"
                type="tel"
                className="nl-conv-input"
                placeholder="(11) 98765-4321"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
              />
            </div>

            <div className="nl-conv-field">
              <label htmlFor="site-reg-password" className="nl-conv-label">
                Crie sua senha (mínimo 8 caracteres)
              </label>
              <div className="nl-conv-password-wrap">
                <input
                  id="site-reg-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  className="nl-conv-input nl-conv-input-with-toggle"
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
                  className="nl-conv-password-toggle"
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? (
                    <EyeClosed size={18} weight="bold" aria-hidden="true" />
                  ) : (
                    <Eye size={18} weight="bold" aria-hidden="true" />
                  )}
                </button>
              </div>
              {fieldErrors.password ? (
                <span id="site-reg-password-err" className="nl-conv-field-error">
                  {fieldErrors.password}
                </span>
              ) : null}
            </div>

            {formError ? (
              <div role="alert" aria-live="assertive" className="nl-conv-form-alert">
                <WarningCircle size={17} weight="bold" aria-hidden="true" className="nl-conv-form-alert-icon" />
                <span>{formError}</span>
              </div>
            ) : null}

            <button
              type="submit"
              className="nl-site-btn nl-site-btn-primary nl-site-btn-lg nl-conv-submit"
              disabled={submitting}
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
