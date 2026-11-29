import React from 'react';
import { Link } from 'react-router-dom';
import { Compass, Home, LogIn } from 'lucide-react';
import '../../styles/landing.css';

export const NotFoundPage: React.FC = () => (
  <div className="nl-site-notfound" data-testid="landing-not-found-page">
    <main className="nl-site-surface" style={{ maxWidth: 480, width: '100%', textAlign: 'center' }}>
      <div
        style={{
          width: 52,
          height: 52,
          borderRadius: 14,
          background: 'var(--nls-accent-soft)',
          border: '1px solid var(--nls-accent-border)',
          display: 'grid',
          placeItems: 'center',
          color: '#34d399',
          marginInline: 'auto',
          marginBottom: 16,
        }}
      >
        <Compass size={26} aria-hidden="true" />
      </div>

      <div className="nl-site-mono" style={{ fontSize: '0.84rem', color: '#6ee7b7', fontWeight: 700, marginBottom: 6 }}>
        ERRO 404
      </div>

      <h1
        style={{
          fontFamily: 'var(--nls-font-display)',
          fontSize: '1.65rem',
          lineHeight: 1.15,
          margin: '0 0 10px',
        }}
      >
        Página não encontrada
      </h1>

      <p style={{ fontSize: '0.92rem', color: 'var(--nls-text-muted)', margin: '0 0 24px', lineHeight: 1.6 }}>
        O endereço acessado não existe ou foi movido. Volte para a página inicial do NewLauncher ou acesse seu painel de revendedor.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
        <Link to="/" className="nl-site-btn nl-site-btn-primary">
          <Home size={16} aria-hidden="true" />
          Voltar para a Página Inicial
        </Link>
        <Link to="/login" className="nl-site-btn nl-site-btn-secondary">
          <LogIn size={16} aria-hidden="true" />
          Ir para o Login
        </Link>
      </div>
    </main>
  </div>
);

export default NotFoundPage;
