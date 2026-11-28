import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { getHomePathForRole, useAuth } from '../auth/AuthContext';
import type { UserRole } from '../types/api';

interface ProtectedRouteProps {
  allowedRoles: readonly UserRole[];
  children: React.ReactNode;
}

/**
 * Isolamento estrito de painéis no frontend:
 * - Master (`super_admin`) acessa exclusivamente `/master/*`
 * - Revendedores (`reseller_owner` / `reseller_tech`) acessam exclusivamente `/partner/*`
 * - Usuários não autenticados são redirecionados para `/login`
 */
export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ allowedRoles, children }) => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="nl-login-page" role="status" aria-live="polite" aria-busy="true">
        <div className="nl-card" style={{ textAlign: 'center', minWidth: 300 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>Validando sessão segura...</p>
          <p className="nl-helper" style={{ marginTop: 6 }}>
            Verificando permissões e isolamento de ambiente.
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={getHomePathForRole(user.role)} replace />;
  }

  return <>{children}</>;
};
