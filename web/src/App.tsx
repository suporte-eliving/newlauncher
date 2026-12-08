import React, { Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { LoginPage } from './pages/LoginPage';
import {
  MasterApplicationsPage,
  MasterProtectedAppsPage,
} from './pages/master/MasterAppsAndProtectedPage';
import { MasterDevicesPage } from './pages/master/MasterDevicesPage';
import {
  MasterAlertsPage,
  MasterAuditPage,
  MasterSecurityPage,
  MasterSettingsPage,
} from './pages/master/MasterGovernancePages';
import { MasterLayout } from './pages/master/MasterLayout';
import { MasterMonetizationAiPage } from './pages/master/MasterMonetizationAiPage';
import {
  MasterBandwidthPage,
  MasterCreditsPage,
  MasterCustomersPage,
  MasterFinancePage,
  MasterInstallationsPage,
  MasterLicensesPage,
  MasterThemesPage,
  MasterUpdatesPage,
} from './pages/master/MasterOperationsPages';
import { MasterOverviewPage } from './pages/master/MasterOverviewPage';
import { MasterResellersPage } from './pages/master/MasterResellersPage';
import { MasterVpnServersPage } from './pages/master/MasterVpnServersPage';
import {
  PartnerAlertsPage,
  PartnerAppsPage,
  PartnerInstallationsPage,
  PartnerSupportPage,
} from './pages/partner/PartnerAppsAndOpsPages';
import { PartnerCustomersPage } from './pages/partner/PartnerCustomersPage';
import { PartnerCrmSyncPage } from './pages/partner/PartnerCrmSyncPage';
import { PartnerDevicesPage } from './pages/partner/PartnerDevicesPage';
import { PartnerDownloadsPage } from './pages/partner/PartnerDownloadsPage';
import { PartnerLayout } from './pages/partner/PartnerLayout';
import { PartnerLicensesPage } from './pages/partner/PartnerLicensesPage';
import {
  PartnerCreditsPage,
  PartnerOverviewPage,
} from './pages/partner/PartnerOverviewAndCreditsPage';
import { PartnerPixPage } from './pages/partner/PartnerPixPage';
import { PartnerWhiteLabelPage } from './pages/partner/PartnerWhiteLabelPage';
import { PixAppDownloadPage } from './pages/PixAppDownloadPage';
import { FireVpnDownloadPage } from './pages/public/FireVpnDownloadPage';
import { ProtectedRoute } from './routes/ProtectedRoute';

const LandingPage = React.lazy(() => import('./pages/landing/LandingPage'));
const NotFoundPage = React.lazy(() => import('./pages/landing/NotFoundPage'));
const ResellerPublicPage = React.lazy(() => import('./pages/ResellerPublicPage'));

const LandingRoute: React.FC = () => (
  <Suspense fallback={null}>
    <LandingPage />
  </Suspense>
);

const ResellerPublicRoute: React.FC = () => (
  <Suspense fallback={null}>
    <ResellerPublicPage />
  </Suspense>
);

const NotFoundRoute: React.FC = () => (
  <Suspense fallback={null}>
    <NotFoundPage />
  </Suspense>
);

export const AppRoutes: React.FC = () => (
  <Routes>
    <Route path="/" element={<LandingRoute />} />
    <Route path="/site" element={<LandingRoute />} />
    <Route path="/login" element={<LoginPage />} />
    <Route path="/cadastro" element={<Navigate to="/login?tab=register" replace />} />

    {/* Painel Master — 19 Módulos exclusivos super_admin */}
    <Route
      path="/master"
      element={
        <ProtectedRoute allowedRoles={['super_admin']}>
          <MasterLayout />
        </ProtectedRoute>
      }
    >
      <Route index element={<MasterOverviewPage />} />
      <Route path="resellers" element={<MasterResellersPage />} />
      <Route path="monetization" element={<MasterMonetizationAiPage />} />
      <Route path="customers" element={<MasterCustomersPage />} />
      <Route path="devices" element={<MasterDevicesPage />} />
      <Route path="licenses" element={<MasterLicensesPage />} />
      <Route path="credits" element={<MasterCreditsPage />} />
      <Route path="applications" element={<MasterApplicationsPage />} />
      <Route path="protected-apps" element={<MasterProtectedAppsPage />} />
      <Route path="themes" element={<MasterThemesPage />} />
      <Route path="vpn-servers" element={<MasterVpnServersPage />} />
      <Route path="bandwidth" element={<MasterBandwidthPage />} />
      <Route path="installations" element={<MasterInstallationsPage />} />
      <Route path="updates" element={<MasterUpdatesPage />} />
      <Route path="alerts" element={<MasterAlertsPage />} />
      <Route path="finance" element={<MasterFinancePage />} />
      <Route path="security" element={<MasterSecurityPage />} />
      <Route path="audit" element={<MasterAuditPage />} />
      <Route path="settings" element={<MasterSettingsPage />} />
    </Route>

    {/* Painel Partner — Isolamento estrito no tenant_id do JWT (ou home_tenant_id do Master) */}
    <Route
      path="/partner"
      element={
        <ProtectedRoute allowedRoles={['reseller_owner', 'reseller_tech']} allowMasterWithTenant>
          <PartnerLayout />
        </ProtectedRoute>
      }
    >
      <Route index element={<PartnerOverviewPage />} />
      <Route path="credits" element={<PartnerCreditsPage />} />
      <Route path="customers" element={<PartnerCustomersPage />} />
      <Route path="pix" element={<PartnerPixPage />} />
      <Route path="devices" element={<PartnerDevicesPage />} />
      <Route path="whitelabel" element={<PartnerWhiteLabelPage />} />
      <Route path="licenses" element={<PartnerLicensesPage />} />
      <Route path="apps" element={<PartnerAppsPage />} />
      <Route path="downloads" element={<PartnerDownloadsPage />} />
      <Route path="installations" element={<PartnerInstallationsPage />} />
      <Route path="alerts" element={<PartnerAlertsPage />} />
      <Route path="support" element={<PartnerSupportPage />} />
      <Route path="crm-sync" element={<PartnerCrmSyncPage />} />
    </Route>

    <Route path="/pix" element={<PixAppDownloadPage />} />
    <Route path="/firevpn" element={<FireVpnDownloadPage />} />
    <Route path="/:slug" element={<ResellerPublicRoute />} />
    <Route path="*" element={<NotFoundRoute />} />
  </Routes>
);
