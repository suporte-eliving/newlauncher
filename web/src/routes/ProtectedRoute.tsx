import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { getHomePathForRole, hasOwnPartnerTenant, useAuth } from '../auth/AuthContext';
import type { UserRole } from '../types/api';

interface ProtectedRouteProps {
  allowedRoles: readonly UserRole[];
  allowMasterWithTenant?: boolean;
  children: React.ReactNode;
}

/**
 * Isolamento estrito de painéis no frontend:
 * - Master (`super_admin`) acessa `/master/*` e, quando possui revenda própria (`home_tenant_id`/`tenant_id`),
 *   também pode acessar `/partner/*` quando `allowMasterWithTenant` estiver habilitado
 * - Revendedores (`reseller_owner` / `reseller_tech`) acessam exclusivamente `/partner/*`
 * - Usuários não autenticados são redirecionados para `/login`
 */
export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  allowedRoles,
  allowMasterWithTenant = false,
  children,
}) => {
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

  const allowedByRole = allowedRoles.includes(user.role);
  const allowedAsMasterOwnTenant = allowMasterWithTenant && hasOwnPartnerTenant(user);

  if (!allowedByRole && !allowedAsMasterOwnTenant) {
    return <Navigate to={getHomePathForRole(user.role)} replace />;
  }

  return <>{children}</>;
};
