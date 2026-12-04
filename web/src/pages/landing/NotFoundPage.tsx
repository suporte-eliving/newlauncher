import React from 'react';
import { Link } from 'react-router-dom';
import { Compass, House, SignIn } from './icons';
import '../../styles/landing.css';

export const NotFoundPage: React.FC = () => (
  <div className="nl-site-notfound" data-testid="landing-not-found-page">
    <main className="nl-site-surface nl-site-notfound-card">
      <div className="nl-site-notfound-icon" aria-hidden="true">
        <Compass size={26} weight="duotone" />
      </div>

      <h1 className="nl-site-notfound-title">Página não encontrada</h1>

      <p className="nl-site-notfound-desc">
        O endereço acessado não existe ou foi movido (código 404). Volte para a página inicial do NewLauncher ou entre no seu painel de revendedor.
      </p>

      <div className="nl-site-notfound-actions">
        <Link to="/" className="nl-site-btn nl-site-btn-primary">
          <House size={16} weight="bold" aria-hidden="true" />
          Voltar para a Página Inicial
        </Link>
        <Link to="/login" className="nl-site-btn nl-site-btn-secondary">
          <SignIn size={16} weight="bold" aria-hidden="true" />
          Ir para o Login
        </Link>
      </div>
    </main>
  </div>
);

export default NotFoundPage;
