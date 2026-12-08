import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Monitor,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  UserCheck,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { apiClient, ApiClientError } from '../api/client';
import type {
  ApplicationItem,
  CustomerItem,
  DeviceItem,
  DeviceScope,
  RemoteActionResponse,
  VpnOperationMode,
} from '../types/api';
import { StatusBadge } from './ui';

export type RemoteControlAction = 'purge' | 'install' | 'credentials';

export interface DeviceRemoteControlPanelProps {
  device: DeviceItem;
  customers: CustomerItem[];
  apps: ApplicationItem[];
  scope?: DeviceScope;
  initialAction?: RemoteControlAction | null;
  activeAction?: RemoteControlAction | null;
  onActiveActionChange?: (action: RemoteControlAction | null) => void;
  showLinkCustomer?: boolean;
  onOpenRemoteAssist?: (device: DeviceItem) => void;
  onDeviceUpdated?: (updatedDevice?: DeviceItem) => void | Promise<void>;
  onCommandSent?: (info: {
    commandType: string;
    feedback: string;
    response?: RemoteActionResponse;
  }) => void | Promise<void>;
}

export const DeviceRemoteControlPanel: React.FC<DeviceRemoteControlPanelProps> = ({
  device,
  customers,
  apps,
  scope = 'partner',
  initialAction = null,
  activeAction: controlledAction,
  onActiveActionChange,
  showLinkCustomer = true,
  onOpenRemoteAssist,
  onDeviceUpdated,
  onCommandSent,
}) => {
  const [internalAction, setInternalAction] = useState<RemoteControlAction | null>(initialAction);
  const currentAction = controlledAction !== undefined ? controlledAction : internalAction;
  const isFireStick = device.device_type === 'FIRESTICK_VPN_ONLY';
  const canLinkCustomer = showLinkCustomer && scope === 'partner';
  const deviceLabel = isFireStick ? 'Fire TV Stick' : 'TV Box';

  const setAction = (next: RemoteControlAction | null) => {
    if (onActiveActionChange) {
      onActiveActionChange(next);
    } else {
      setInternalAction(next);
    }
    setPanelError(null);
  };

  useEffect(() => {
    if (controlledAction === undefined) {
      setInternalAction(initialAction);
    }
  }, [device.id, initialAction, controlledAction]);

  // Vínculo rápido de cliente (1 clique)
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(device.customer_id || '');
  const [linkingCustomer, setLinkingCustomer] = useState(false);

  // Feedback local do bloco
  const [panelSuccess, setPanelSuccess] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);

  // Modo Turbo VPN (Somente App de TV — 1 clique)
  const [vpnBusy, setVpnBusy] = useState<'enable' | 'disable' | null>(null);
  const [vpnModeBusy, setVpnModeBusy] = useState<VpnOperationMode | null>(null);
  const [localVpnMode, setLocalVpnMode] = useState<VpnOperationMode>(
    device.vpn_operation_mode === 'FIXED_24H' ? 'FIXED_24H' : 'AUTO_ON_BLOCK',
  );
  // Blindagem v5.0.0 (Escudo DNS, Quarentena, Cache só do App TV, Acessibilidade)
  const [shieldBusy, setShieldBusy] = useState<string | null>(null);

  // 1. Excluir Todos os Apps
  const [keepYoutube, setKeepYoutube] = useState(true);
  const [purgeReason, setPurgeReason] = useState('');
  const [purging, setPurging] = useState(false);

  // 2. Instalar Novo App / APK
  const [installMode, setInstallMode] = useState<'catalog' | 'url'>(
    apps.length > 0 ? 'catalog' : 'url',
  );
  const [selectedAppId, setSelectedAppId] = useState<string>(apps[0]?.id || '');
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [customApkUrl, setCustomApkUrl] = useState('');
  const [customAppName, setCustomAppName] = useState('');
  const [customPackageName, setCustomPackageName] = useState('');
  const [setAsPrimary, setSetAsPrimary] = useState(true);
  const [autoOpenInstall, setAutoOpenInstall] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [updatingSelf, setUpdatingSelf] = useState(false);

  // 3. Enviar Usuário e Senha
  const linkedCustomer = useMemo(
    () =>
      customers.find((c) => c.id === (selectedCustomerId || device.customer_id || '')) ?? null,
    [customers, selectedCustomerId, device.customer_id],
  );
  const [credUsername, setCredUsername] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [showCredPassword, setShowCredPassword] = useState(false);
  const [credAppName, setCredAppName] = useState('');
  const [credNotes, setCredNotes] = useState('');
  const [saveToCustomer, setSaveToCustomer] = useState(true);
  const [credAutoOpen, setCredAutoOpen] = useState(true);
  const [sendingCreds, setSendingCreds] = useState(false);

  // Sincroniza quando troca de aparelho
  useEffect(() => {
    setSelectedCustomerId(device.customer_id || '');
    setLocalVpnMode(device.vpn_operation_mode === 'FIXED_24H' ? 'FIXED_24H' : 'AUTO_ON_BLOCK');
    setPanelSuccess(null);
    setPanelError(null);
    setKeepYoutube(true);
    setPurgeReason('');
    setSetAsPrimary(true);
    setAutoOpenInstall(true);
    setSaveToCustomer(true);
    setCredAutoOpen(true);
    setShowCredPassword(false);
    setCredNotes('');
  }, [device.id, device.customer_id, device.vpn_operation_mode]);

  // Atualiza modo e seleção padrão de app quando lista `apps` carrega
  useEffect(() => {
    if (apps.length > 0 && !selectedAppId) {
      setSelectedAppId(apps[0].id);
      setInstallMode('catalog');
    } else if (apps.length === 0) {
      setInstallMode('url');
    }
  }, [apps, selectedAppId]);

  // Pré-preenche Usuário, Senha e Nome do App a partir do cliente vinculado / dispositivo
  useEffect(() => {
    const matchedApp = apps.find((a) => a.package_name === device.tv_app_package);
    setCredUsername(linkedCustomer?.tv_username || device.customer_tv_username || '');
    setCredPassword(linkedCustomer?.tv_password || '');
    setCredAppName(matchedApp?.name || '');
  }, [device.id, device.customer_tv_username, device.tv_app_package, linkedCustomer, apps]);

  const selectedCatalogApp = useMemo(
    () => apps.find((a) => a.id === selectedAppId) ?? null,
    [apps, selectedAppId],
  );

  const handleLinkCustomer = async () => {
    if (scope === 'master') return;
    setLinkingCustomer(true);
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const updated = await apiClient.updatePartnerDevice(device.id, {
        customer_id: selectedCustomerId || null,
      });
      const chosenName = customers.find((c) => c.id === selectedCustomerId)?.name;
      const msg = chosenName
        ? `${deviceLabel} vinculada ao cliente "${chosenName}" com sucesso!`
        : `Vínculo de cliente removido deste aparelho.`;
      setPanelSuccess(msg);
      await onDeviceUpdated?.(updated);
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : `Não foi possível vincular o cliente ao aparelho.`,
      );
    } finally {
      setLinkingCustomer(false);
    }
  };

  const handleConfirmPurge = async (event: React.FormEvent) => {
    event.preventDefault();
    setPurging(true);
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res: RemoteActionResponse =
        scope === 'master'
          ? await apiClient.sendMasterDeviceCommand(device.id, {
              command_type: 'UNINSTALL_ALL_THIRD_PARTY_APPS',
              payload: {
                keep_youtube: keepYoutube,
                keep_packages: [],
                reason:
                  purgeReason.trim() ||
                  'Remoção remota de aplicativos de terceiros solicitada pelo Painel Master',
              },
            })
          : await apiClient.purgeDeviceApps(device.id, {
              keep_youtube: keepYoutube,
              reason: purgeReason.trim() || undefined,
            });
      const refCode = res.nonce || res.command_id || res.id;
      const feedback =
        res.message ||
        `Comando "Excluir Todos os Apps" enviado para a TV Box${
          keepYoutube ? ' (YouTube mantido instalado)' : ' (incluindo YouTube)'
        }.${refCode ? ` Protocolo: ${refCode}.` : ''}`;
      setPanelSuccess(feedback);
      setAction(null);
      await onCommandSent?.({
        commandType: 'UNINSTALL_ALL_THIRD_PARTY_APPS',
        feedback,
        response: res,
      });
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao enviar o comando para excluir aplicativos.',
      );
    } finally {
      setPurging(false);
    }
  };

  const handleEnableTvVpn = async () => {
    setVpnBusy('enable');
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res: RemoteActionResponse =
        scope === 'master'
          ? await apiClient.sendMasterDeviceCommand(device.id, {
              command_type: 'ENABLE_TV_VPN',
              payload: {
                package_name: device.tv_app_package || undefined,
                trigger_source: 'MASTER_PANEL_1CLICK',
              },
            })
          : await apiClient.sendPartnerDeviceCommand(device.id, 'ENABLE_TV_VPN', {
              package_name: device.tv_app_package || undefined,
              trigger_source: 'PARTNER_PANEL_1CLICK',
            });
      const refCode = res.nonce || res.command_id || res.id;
      const feedback =
        res.message ||
        `VPN Própria (Modo Turbo) enviada para ${isFireStick ? 'o Fire TV Stick' : 'a TV Box'}! Seu App de TV fica livre de bloqueio de qualquer operadora.${
          refCode ? ` Protocolo: ${refCode}.` : ''
        }`;
      setPanelSuccess(feedback);
      await onCommandSent?.({
        commandType: 'ENABLE_TV_VPN',
        feedback,
        response: res,
      });
      await onDeviceUpdated?.();
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : `Erro ao enviar o comando para ativar a VPN ${isFireStick ? 'no Fire TV Stick' : 'na TV Box'}.`,
      );
    } finally {
      setVpnBusy(null);
    }
  };

  const handleDisableTvVpn = async () => {
    setVpnBusy('disable');
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res: RemoteActionResponse =
        scope === 'master'
          ? await apiClient.sendMasterDeviceCommand(device.id, {
              command_type: 'DISCONNECT_VPN',
              payload: {},
            })
          : await apiClient.sendPartnerDeviceCommand(device.id, 'DISCONNECT_VPN', {});
      const refCode = res.nonce || res.command_id || res.id;
      const feedback =
        res.message ||
        `Comando para desligar a VPN enviado para ${isFireStick ? 'o Fire TV Stick' : 'a TV Box'}! O aparelho voltará para a Conexão Direta.${
          refCode ? ` Protocolo: ${refCode}.` : ''
        }`;
      setPanelSuccess(feedback);
      await onCommandSent?.({
        commandType: 'DISCONNECT_VPN',
        feedback,
        response: res,
      });
      await onDeviceUpdated?.();
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : `Erro ao enviar o comando para desligar a VPN ${isFireStick ? 'no Fire TV Stick' : 'na TV Box'}.`,
      );
    } finally {
      setVpnBusy(null);
    }
  };

  const handleSelectVpnMode = async (mode: VpnOperationMode) => {
    setVpnModeBusy(mode);
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res = await apiClient.updateDeviceShield(scope, device.id, {
        vpn_operation_mode: mode,
        sync_now: true,
      });
      const resolvedMode: VpnOperationMode = res.vpn_operation_mode ?? mode;
      setLocalVpnMode(resolvedMode);
      const feedback =
        res.message ||
        (resolvedMode === 'FIXED_24H'
          ? 'Modo Fixa 24h aplicado! A VPN Própria ficará conectada continuamente apenas para o App de TV.'
          : 'Modo Automática (Só no Bloqueio) aplicado! A VPN Própria liga apenas quando a operadora bloquear.');
      setPanelSuccess(feedback);
      await onCommandSent?.({
        commandType: 'SYNC_CONFIG',
        feedback,
      });
      await onDeviceUpdated?.(res.device ?? { ...device, vpn_operation_mode: resolvedMode });
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao alterar o modo de operação da VPN Própria.',
      );
    } finally {
      setVpnModeBusy(null);
    }
  };

  const handleToggleDnsShield = async () => {
    const nextEnabled = !Boolean(device.dns_shield_enabled);
    setShieldBusy('dns');
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res = await apiClient.updateDeviceShield(scope, device.id, {
        dns_shield_enabled: nextEnabled,
        sync_now: true,
      });
      const feedback =
        res.message ||
        (nextEnabled
          ? 'Escudo DNS Anti-Vírus (10.90.1.1) ativado para esta TV Box!'
          : 'Escudo DNS Anti-Vírus desativado para esta TV Box.');
      setPanelSuccess(feedback);
      await onCommandSent?.({
        commandType: 'SET_DNS_SHIELD',
        feedback,
      });
      await onDeviceUpdated?.(res.device ?? { ...device, dns_shield_enabled: nextEnabled });
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao atualizar o Escudo DNS Anti-Vírus.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleToggleQuarantine = async () => {
    const nextEnabled = !Boolean(device.quarantine_enabled);
    setShieldBusy('quarantine');
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res = await apiClient.updateDeviceShield(scope, device.id, {
        quarantine_enabled: nextEnabled,
        quarantined_packages: device.quarantined_packages ?? [],
        sync_now: true,
      });
      const feedback =
        res.message ||
        (nextEnabled
          ? 'Quarentena Ativa habilitada na TV Box! Apps parasitas ficam bloqueados em tempo real.'
          : 'Quarentena Ativa pausada nesta TV Box.');
      setPanelSuccess(feedback);
      await onCommandSent?.({
        commandType: 'QUARANTINE_APPS',
        feedback,
      });
      await onDeviceUpdated?.(res.device ?? { ...device, quarantine_enabled: nextEnabled });
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError ? err.message : 'Erro ao atualizar a Quarentena Ativa.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleClearTvAppCache = async () => {
    setShieldBusy('cache');
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res = await apiClient.sendRemoteCommand(scope, device.id, 'CLEAR_TV_APP_CACHE', {
        package_name: device.tv_app_package || undefined,
        reason: 'REMOTE_PANEL_CACHE_ONLY',
        relaunch_after: true,
      });
      const refCode = res.nonce || res.command_id || res.id;
      const feedback =
        res.message ||
        `Limpeza exclusiva de cache do App de TV enviada (mantém login e senha)!${
          refCode ? ` Protocolo: ${refCode}.` : ''
        }`;
      setPanelSuccess(feedback);
      await onCommandSent?.({
        commandType: 'CLEAR_TV_APP_CACHE',
        feedback,
        response: res,
      });
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao enviar limpeza exclusiva de cache do App de TV.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleOpenAccessibilityGuide = async () => {
    setShieldBusy('a11y');
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res = await apiClient.sendRemoteCommand(
        scope,
        device.id,
        'OPEN_ACCESSIBILITY_GUIDE',
        {
          reason: 'OPERATOR_GUIDED_SETUP',
          highlight_features: ['AUTO_CLEAN', 'QUARANTINE', 'REMOTE_ASSIST_CONTROL'],
        },
      );
      const refCode = res.nonce || res.command_id || res.id;
      const feedback =
        res.message ||
        `Guia do Assistente de Acessibilidade enviado para a TV Box!${
          refCode ? ` Protocolo: ${refCode}.` : ''
        }`;
      setPanelSuccess(feedback);
      await onCommandSent?.({
        commandType: 'OPEN_ACCESSIBILITY_GUIDE',
        feedback,
        response: res,
      });
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao abrir o guia de acessibilidade na TV Box.',
      );
    } finally {
      setShieldBusy(null);
    }
  };

  const handleUpdateLauncherSelf = async () => {
    setUpdatingSelf(true);
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const res: RemoteActionResponse =
        scope === 'master'
          ? await apiClient.sendMasterDeviceCommand(device.id, {
              command_type: 'INSTALL_APK_REMOTE',
              payload: {
                update_launcher_self: true,
                auto_open: true,
              },
            })
          : await apiClient.installDeviceApkRemote(device.id, {
              update_launcher_self: true,
              auto_open: true,
            });
      const refCode = res.nonce || res.command_id || res.id;
      const feedback =
        res.message ||
        `Atualização do NewLauncher TV (v5.1.0) enviada para a TV Box com sucesso!${
          refCode ? ` Protocolo: ${refCode}.` : ''
        }`;
      setPanelSuccess(feedback);
      setAction(null);
      await onCommandSent?.({
        commandType: 'INSTALL_APK_REMOTE',
        feedback,
        response: res,
      });
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao disparar atualização remota do NewLauncher TV.',
      );
    } finally {
      setUpdatingSelf(false);
    }
  };

  const handleInstallApk = async (event: React.FormEvent) => {
    event.preventDefault();
    if (installMode === 'catalog' && !selectedAppId) {
      setPanelError('Escolha um aplicativo da lista ou cole o link direto do APK.');
      return;
    }
    if (installMode === 'url' && !customApkUrl.trim()) {
      setPanelError('Informe o link direto (URL) do arquivo APK para instalar na TV Box.');
      return;
    }

    setInstalling(true);
    setPanelError(null);
    setPanelSuccess(null);
    try {
      let res: RemoteActionResponse;
      if (scope === 'master') {
        let masterApkUrl = customApkUrl.trim();
        let masterPackageName = customPackageName.trim() || undefined;
        let masterAppName = customAppName.trim() || undefined;
        if (installMode === 'catalog') {
          const selectedVer =
            selectedCatalogApp?.versions?.find((v) => v.id === selectedVersionId) ??
            selectedCatalogApp?.versions?.[0];
          const resolvedUrl =
            selectedVer?.signed_download_url || selectedVer?.download_url || '';
          if (!resolvedUrl) {
            setPanelError(
              'No Painel Master, informe o link direto do APK (URL) na aba "Colar link direto do APK".',
            );
            setInstalling(false);
            return;
          }
          masterApkUrl = resolvedUrl;
          masterPackageName = selectedCatalogApp?.package_name;
          masterAppName = selectedCatalogApp?.name;
        }
        res = await apiClient.sendMasterDeviceCommand(device.id, {
          command_type: 'INSTALL_APK_REMOTE',
          payload: {
            apk_url: masterApkUrl,
            app_name: masterAppName,
            package_name: masterPackageName,
            set_as_primary: setAsPrimary,
            auto_open: autoOpenInstall,
          },
        });
      } else {
        const payload =
          installMode === 'catalog'
            ? {
                application_id: selectedAppId,
                version_id: selectedVersionId || undefined,
                package_name: selectedCatalogApp?.package_name,
                app_name: selectedCatalogApp?.name,
                set_as_primary: setAsPrimary,
                auto_open: autoOpenInstall,
              }
            : {
                apk_url: customApkUrl.trim(),
                app_name: customAppName.trim() || undefined,
                package_name: customPackageName.trim() || undefined,
                set_as_primary: setAsPrimary,
                auto_open: autoOpenInstall,
              };

        res = await apiClient.installDeviceApkRemote(device.id, payload);
      }

      const targetName =
        installMode === 'catalog'
          ? selectedCatalogApp?.name || 'App selecionado'
          : customAppName.trim() || 'APK informado';
      const refCode = res.nonce || res.command_id || res.id;
      const feedback =
        res.message ||
        `Instalação remota de "${targetName}" enviada para a TV Box!${
          setAsPrimary ? ' Será definido como App Principal (Assistir TV).' : ''
        }${refCode ? ` Protocolo: ${refCode}.` : ''}`;
      setPanelSuccess(feedback);
      setAction(null);
      await onCommandSent?.({
        commandType: 'INSTALL_APK_REMOTE',
        feedback,
        response: res,
      });
      await onDeviceUpdated?.();
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao enviar instalação remota do aplicativo.',
      );
    } finally {
      setInstalling(false);
    }
  };

  const handleSendCredentials = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!credUsername.trim() || !credPassword.trim()) {
      setPanelError('Preencha o Usuário e a Senha antes de enviar para a TV Box.');
      return;
    }

    setSendingCreds(true);
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const effectiveCustomerId = selectedCustomerId || device.customer_id || undefined;
      const res: RemoteActionResponse =
        scope === 'master'
          ? await apiClient.sendMasterDeviceCommand(device.id, {
              command_type: 'DELIVER_APP_CREDENTIALS',
              payload: {
                username: credUsername.trim(),
                password: credPassword.trim(),
                app_name: credAppName.trim() || undefined,
                package_name: device.tv_app_package || undefined,
                notes: credNotes.trim() || undefined,
                auto_open_app: credAutoOpen,
                show_overlay: true,
              },
            })
          : await apiClient.sendDeviceCredentials(device.id, {
              username: credUsername.trim(),
              password: credPassword.trim(),
              app_name: credAppName.trim() || undefined,
              package_name: device.tv_app_package || undefined,
              notes: credNotes.trim() || undefined,
              auto_open_app: credAutoOpen,
              customer_id: saveToCustomer && effectiveCustomerId ? effectiveCustomerId : undefined,
            });
      const refCode = res.nonce || res.command_id || res.id;
      const feedback =
        res.message ||
        `Usuário "${credUsername.trim()}" e senha enviados direto para a tela da TV Box${
          scope === 'partner' && saveToCustomer && effectiveCustomerId
            ? ' e salvos com segurança no cadastro do cliente'
            : ''
        }!${refCode ? ` Protocolo: ${refCode}.` : ''}`;
      setPanelSuccess(feedback);
      setAction(null);
      await onCommandSent?.({
        commandType: 'DELIVER_APP_CREDENTIALS',
        feedback,
        response: res,
      });
      await onDeviceUpdated?.();
    } catch (err) {
      setPanelError(
        err instanceof ApiClientError
          ? err.message
          : 'Erro ao enviar usuário e senha para a TV Box.',
      );
    } finally {
      setSendingCreds(false);
    }
  };

  const idPrefix = `nl-rc-${device.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <section
      className="nl-remote-hero-box"
      aria-label="Controle Total à Distância (Sem Mexer na TV)"
      data-testid="remote-total-control-panel"
    >
      {/* Cabeçalho + Badge de Modo */}
      <div className="nl-between" style={{ alignItems: 'flex-start' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
            Controle Total à Distância (Sem Mexer na TV)
          </h3>
          <p className="nl-helper" style={{ margin: '4px 0 0' }}>
            {isFireStick
              ? 'Gerencie a VPN Própria, o modo de operação e o Escudo DNS deste Amazon Fire TV Stick.'
              : 'Limpe aplicativos, instale novos APKs e envie o login do cliente direto daqui.'}
          </p>
        </div>
        {isFireStick ? (
          <StatusBadge
            tone="primary"
            title="Amazon Fire TV Stick opera em modo Fire VPN (somente VPN seletiva, mantendo a tela original da Amazon)."
          >
            <ShieldCheck size={12} aria-hidden="true" />
            Fire Stick (Só VPN)
          </StatusBadge>
        ) : (
          <StatusBadge
            tone={device.device_owner_active ? 'success' : 'warning'}
            title={
              device.device_owner_active
                ? 'Esta TV Box executa exclusões e instalações silenciosamente sem precisar clicar na tela.'
                : 'Na TV Box aparecerá um botão simples de confirmação para o cliente apertar OK.'
            }
          >
            <ShieldCheck size={12} aria-hidden="true" />
            {device.device_owner_active
              ? 'Modo Automático Total (Sem Clique na TV)'
              : 'Modo Padrão (confirmação na tela)'}
          </StatusBadge>
        )}
      </div>

      {/* Feedbacks claros de sucesso / erro */}
      {panelSuccess ? (
        <div
          className="nl-banner nl-banner-success"
          role="status"
          aria-live="polite"
          data-testid="remote-control-success"
        >
          <CheckCircle2 size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{panelSuccess}</span>
        </div>
      ) : null}

      {panelError ? (
        <div
          className="nl-banner nl-banner-danger"
          role="alert"
          aria-live="assertive"
          data-testid="remote-control-error"
        >
          <AlertTriangle size={17} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{panelError}</span>
        </div>
      ) : null}

      {/* Seletor rápido de Cliente Vinculado (1 clique) */}
      {canLinkCustomer ? (
        <div className="nl-remote-link-row" data-testid="remote-customer-link-box">
          <div className="nl-field" style={{ flex: '1 1 220px', minWidth: 0 }}>
            <label htmlFor={`${idPrefix}-customer-select`} className="nl-label">
              {isFireStick ? 'Cliente Vinculado a este Fire Stick' : 'Cliente Vinculado a esta TV Box'}
            </label>
            <select
              id={`${idPrefix}-customer-select`}
              className="nl-select"
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
            >
              <option value="">Sem cliente vinculado</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.phone ? ` — ${c.phone}` : ''}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="nl-btn nl-btn-primary"
            disabled={linkingCustomer}
            data-testid="remote-link-customer-btn"
            onClick={() => void handleLinkCustomer()}
          >
            <UserCheck size={16} aria-hidden="true" />
            {linkingCustomer ? 'Vinculando...' : 'Vincular Cliente'}
          </button>
          {!device.customer_id ? (
            <div className="nl-helper" style={{ width: '100%', marginTop: 2 }}>
              TV Box ativada antes de cadastrar o cliente? Escolha o cliente acima e clique em{' '}
              <strong>Vincular Cliente</strong>.
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Bloco Dedicado v4.3.2: VPN Própria (Modo Turbo — 1 Clique) */}
      <div className="nl-remote-vpn-box" data-testid="remote-smart-vpn-box">
        <div className="nl-between" style={{ gap: 8 }}>
          <div className="nl-row" style={{ gap: 8 }}>
            <Zap size={16} aria-hidden="true" style={{ color: '#34d399', flexShrink: 0 }} />
            <strong style={{ fontSize: 14, color: '#ecfdf5' }}>
              VPN Própria (Modo Turbo)
            </strong>
            {device.device_type === 'FIRESTICK_VPN_ONLY' ? (
              <StatusBadge tone="primary">Fire Stick (Só VPN)</StatusBadge>
            ) : null}
          </div>
          {device.vpn_status === 'ACTIVE' ? (
            <StatusBadge tone="success">
              <ShieldCheck size={12} aria-hidden="true" /> VPN Própria Ativa (Modo Turbo)
            </StatusBadge>
          ) : (
            <StatusBadge tone="neutral">
              <Wifi size={12} aria-hidden="true" /> Conexão Direta (VPN Desligada)
            </StatusBadge>
          )}
        </div>

        <p className="nl-helper" style={{ margin: 0, color: '#d1fae5' }}>
          Deixa seu App de TV livre de bloqueio de qualquer operadora com nossa VPN Própria dedicada.
        </p>

        {/* Seletor rápido de modo VPN (Fire VPN / VPN Própria) */}
        <div
          data-testid="firevpn-mode-selector"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: '10px 12px',
            borderRadius: 10,
            background: 'rgba(9, 9, 11, 0.48)',
            border: '1px solid rgba(52, 211, 153, 0.28)',
          }}
        >
          <div className="nl-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#ecfdf5' }}>
              Modo de Operação da VPN Própria
            </span>
            <StatusBadge tone={localVpnMode === 'FIXED_24H' ? 'warning' : 'success'}>
              {localVpnMode === 'FIXED_24H' ? 'Fixa 24h' : 'Auto no Bloqueio'}
            </StatusBadge>
          </div>
          <div className="nl-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`nl-btn nl-btn-sm ${localVpnMode === 'AUTO_ON_BLOCK' ? 'nl-btn-primary' : 'nl-btn-secondary'}`}
              aria-pressed={localVpnMode === 'AUTO_ON_BLOCK'}
              disabled={vpnModeBusy !== null}
              aria-busy={vpnModeBusy === 'AUTO_ON_BLOCK'}
              data-testid="vpn-mode-auto-btn"
              onClick={() => void handleSelectVpnMode('AUTO_ON_BLOCK')}
            >
              {vpnModeBusy === 'AUTO_ON_BLOCK'
                ? 'Aplicando...'
                : 'Automática (Só no Bloqueio)'}
            </button>
            <button
              type="button"
              className={`nl-btn nl-btn-sm ${localVpnMode === 'FIXED_24H' ? 'nl-btn-warning' : 'nl-btn-secondary'}`}
              aria-pressed={localVpnMode === 'FIXED_24H'}
              disabled={vpnModeBusy !== null}
              aria-busy={vpnModeBusy === 'FIXED_24H'}
              data-testid="vpn-mode-fixed-btn"
              onClick={() => void handleSelectVpnMode('FIXED_24H')}
            >
              {vpnModeBusy === 'FIXED_24H' ? 'Aplicando...' : 'Fixa 24h'}
            </button>
          </div>
          <span className="nl-helper" style={{ fontSize: 12, color: '#a7f3d0' }}>
            Automática fica de guarda e ativa só no bloqueio da operadora. Fixa 24h mantém o túnel
            ativo continuamente apenas para o App de TV.
          </span>
        </div>

        <div className="nl-remote-vpn-actions">
          <button
            type="button"
            className="nl-btn nl-btn-vpn"
            disabled={vpnBusy !== null}
            aria-busy={vpnBusy === 'enable'}
            data-testid="remote-enable-vpn-btn"
            onClick={() => void handleEnableTvVpn()}
          >
            <Zap size={16} aria-hidden="true" />
            {vpnBusy === 'enable' ? 'Ativando VPN...' : 'Ativar VPN na TV (VPN Própria)'}
          </button>
          <button
            type="button"
            className="nl-btn nl-btn-secondary"
            disabled={vpnBusy !== null}
            aria-busy={vpnBusy === 'disable'}
            data-testid="remote-disable-vpn-btn"
            onClick={() => void handleDisableTvVpn()}
          >
            <ShieldOff size={16} aria-hidden="true" />
            {vpnBusy === 'disable' ? 'Desligando VPN...' : 'Desligar VPN'}
          </button>
        </div>
      </div>

      {/* Bloco Compacto v5.0.0: Blindagem & Acesso Remoto */}
      <div className="nl-v5-shield-box" data-testid="remote-v500-shield-box">
        <div className="nl-between" style={{ gap: 8 }}>
          <div className="nl-row" style={{ gap: 8 }}>
            <ShieldCheck size={16} aria-hidden="true" style={{ color: '#7dd3fc', flexShrink: 0 }} />
            <strong style={{ fontSize: 14, color: '#e0f2fe' }}>
              {isFireStick ? 'Blindagem de Rede (Escudo DNS)' : 'Blindagem v5.1.0 & Acesso Remoto'}
            </strong>
          </div>
          <div className="nl-row" style={{ gap: 6 }}>
            <StatusBadge tone={device.dns_shield_enabled ? 'success' : 'neutral'}>
              Escudo DNS: {device.dns_shield_enabled ? 'Ativo' : 'Off'}
            </StatusBadge>
            {!isFireStick ? (
              <StatusBadge tone={device.quarantine_enabled ? 'warning' : 'neutral'}>
                Quarentena: {device.quarantine_enabled ? 'Ativa' : 'Off'}
              </StatusBadge>
            ) : null}
          </div>
        </div>

        <div className="nl-v5-shield-actions">
          {!isFireStick && onOpenRemoteAssist ? (
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-remote-assist"
              data-testid="remote-panel-open-assist-btn"
              onClick={() => onOpenRemoteAssist(device)}
            >
              <Monitor size={14} aria-hidden="true" /> Abrir Acesso Remoto Visual
            </button>
          ) : null}

          <button
            type="button"
            className={`nl-btn nl-btn-sm ${device.dns_shield_enabled ? 'nl-btn-success' : 'nl-btn-secondary'}`}
            disabled={shieldBusy !== null}
            data-testid="remote-panel-dns-shield-btn"
            onClick={() => void handleToggleDnsShield()}
          >
            <Globe size={14} aria-hidden="true" />
            {shieldBusy === 'dns'
              ? 'Sincronizando...'
              : device.dns_shield_enabled
                ? 'Escudo DNS (10.90.1.1) Ativo'
                : 'Ativar Escudo DNS'}
          </button>

          {!isFireStick ? (
            <>
              <button
                type="button"
                className={`nl-btn nl-btn-sm ${device.quarantine_enabled ? 'nl-btn-warning' : 'nl-btn-secondary'}`}
                disabled={shieldBusy !== null}
                data-testid="remote-panel-quarantine-btn"
                onClick={() => void handleToggleQuarantine()}
              >
                <Ban size={14} aria-hidden="true" />
                {shieldBusy === 'quarantine'
                  ? 'Atualizando...'
                  : device.quarantine_enabled
                    ? 'Quarentena Ativa'
                    : 'Ligar Quarentena'}
              </button>

              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-clean"
                disabled={shieldBusy !== null}
                data-testid="remote-panel-clear-tv-cache-btn"
                onClick={() => void handleClearTvAppCache()}
              >
                <Eraser size={14} aria-hidden="true" />
                {shieldBusy === 'cache' ? 'Limpando Cache...' : 'Limpar só Cache do App de TV'}
              </button>

              <button
                type="button"
                className="nl-btn nl-btn-sm nl-btn-secondary"
                disabled={shieldBusy !== null}
                data-testid="remote-panel-guide-a11y-btn"
                onClick={() => void handleOpenAccessibilityGuide()}
              >
                <Sparkles size={14} aria-hidden="true" />
                {shieldBusy === 'a11y' ? 'Abrindo guia...' : 'Guiar Acessibilidade na TV'}
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* 3 Botões Grandes, Claros e Responsivos (exclusivos de TV Box Launcher) */}
      {isFireStick ? (
        <div className="nl-inline-note" role="note" data-testid="firestick-tvbox-actions-notice">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>
            Este aparelho usa o <strong>Fire VPN (Só VPN)</strong> mantendo a tela original da
            Amazon. Ações exclusivas de TV Box (excluir apps, instalar APK remoto, enviar login e
            atualizar Launcher TV) ficam ocultas automaticamente.
          </span>
        </div>
      ) : (
        <div className="nl-remote-actions-grid">
          <button
            type="button"
            className={`nl-remote-action-btn nl-remote-btn-danger ${currentAction === 'purge' ? 'active' : ''}`}
            aria-expanded={currentAction === 'purge'}
            aria-controls={`${idPrefix}-purge-form`}
            data-testid="remote-action-purge-btn"
            onClick={() => setAction(currentAction === 'purge' ? null : 'purge')}
          >
            <span className="nl-remote-action-title">
              <Trash2 size={17} aria-hidden="true" /> Excluir Todos os Apps
            </span>
            <span className="nl-remote-action-desc">
              Limpa apps extras à distância (NewLauncher e Wi-Fi continuam intactos).
            </span>
          </button>

          <button
            type="button"
            className={`nl-remote-action-btn nl-remote-btn-install ${currentAction === 'install' ? 'active' : ''}`}
            aria-expanded={currentAction === 'install'}
            aria-controls={`${idPrefix}-install-form`}
            data-testid="remote-action-install-btn"
            onClick={() => setAction(currentAction === 'install' ? null : 'install')}
          >
            <span className="nl-remote-action-title">
              <Download size={17} aria-hidden="true" /> Instalar Novo App / APK
            </span>
            <span className="nl-remote-action-desc">
              Envia APK do painel, cola link direto ou atualiza o NewLauncher TV.
            </span>
          </button>

          <button
            type="button"
            className={`nl-remote-action-btn nl-remote-btn-credentials ${currentAction === 'credentials' ? 'active' : ''}`}
            aria-expanded={currentAction === 'credentials'}
            aria-controls={`${idPrefix}-credentials-form`}
            data-testid="remote-action-credentials-btn"
            onClick={() => setAction(currentAction === 'credentials' ? null : 'credentials')}
          >
            <span className="nl-remote-action-title">
              <KeyRound size={17} aria-hidden="true" /> Enviar Usuário e Senha
            </span>
            <span className="nl-remote-action-desc">
              Salva no cadastro do cliente e manda direto para a tela da TV Box.
            </span>
          </button>
        </div>
      )}

      {/* Formulário 1: Excluir Todos os Apps */}
      {!isFireStick && currentAction === 'purge' ? (
        <form
          id={`${idPrefix}-purge-form`}
          onSubmit={handleConfirmPurge}
          className="nl-remote-subpanel"
          data-testid="remote-purge-form"
        >
          <div className="nl-between">
            <strong style={{ fontSize: 14.5 }}>Excluir Todos os Apps (100% à Distância)</strong>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-secondary"
              aria-label="Fechar confirmação de exclusão"
              onClick={() => setAction(null)}
            >
              <X size={14} aria-hidden="true" /> Fechar
            </button>
          </div>

          <div className="nl-banner nl-banner-info" role="note">
            <ShieldCheck size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Aviso de segurança:</strong> NewLauncher e Wi-Fi continuam intactos. Apenas os
              aplicativos extras instalados pelo usuário serão removidos da TV Box.
            </div>
          </div>

          <label
            htmlFor={`${idPrefix}-keep-youtube`}
            className="nl-checkbox-row"
          >
            <input
              id={`${idPrefix}-keep-youtube`}
              type="checkbox"
              checked={keepYoutube}
              onChange={(e) => setKeepYoutube(e.target.checked)}
            />
            <span>Manter YouTube instalado</span>
          </label>

          <div className="nl-field">
            <label htmlFor={`${idPrefix}-purge-reason`} className="nl-label">
              Observação / motivo (opcional)
            </label>
            <input
              id={`${idPrefix}-purge-reason`}
              className="nl-input"
              placeholder="Ex.: Limpeza completa antes de instalar o novo aplicativo"
              value={purgeReason}
              onChange={(e) => setPurgeReason(e.target.value)}
            />
          </div>

          <div className="nl-modal-actions">
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              onClick={() => setAction(null)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="nl-btn nl-btn-danger"
              disabled={purging}
              aria-busy={purging}
              data-testid="remote-purge-confirm-btn"
            >
              <Trash2 size={15} aria-hidden="true" />
              {purging ? 'Enviando limpeza...' : 'Confirmar Exclusão dos Apps'}
            </button>
          </div>
        </form>
      ) : null}

      {/* Formulário 2: Instalar Novo App / APK */}
      {!isFireStick && currentAction === 'install' ? (
        <form
          id={`${idPrefix}-install-form`}
          onSubmit={handleInstallApk}
          className="nl-remote-subpanel"
          data-testid="remote-install-form"
        >
          <div className="nl-between">
            <strong style={{ fontSize: 14.5 }}>Instalar Novo App / APK (100% à Distância)</strong>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-secondary"
              aria-label="Fechar instalação remota"
              onClick={() => setAction(null)}
            >
              <X size={14} aria-hidden="true" /> Fechar
            </button>
          </div>

          {/* Botão 1 clique: Atualizar o próprio NewLauncher TV */}
          <div
            className="nl-between"
            style={{
              padding: 12,
              borderRadius: 10,
              background: 'rgba(16, 185, 129, 0.1)',
              border: '1px solid rgba(16, 185, 129, 0.38)',
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                Atualizar o próprio NewLauncher TV na TV Box
              </div>
              <div className="nl-helper">
                Envia automaticamente a versão mais recente do NewLauncher TV sem precisar de pendrive.
              </div>
            </div>
            <button
              type="button"
              className="nl-btn nl-btn-success"
              disabled={updatingSelf || installing}
              data-testid="remote-update-launcher-btn"
              onClick={() => void handleUpdateLauncherSelf()}
            >
              <RefreshCw size={15} aria-hidden="true" />
              {updatingSelf ? 'Enviando atualização...' : 'Atualizar NewLauncher TV (v5.1.0)'}
            </button>
          </div>

          {/* Escolha do modo: APK do painel ou URL direta */}
          <div className="nl-row" role="tablist" aria-label="Origem do aplicativo APK" style={{ gap: 8 }}>
            <button
              type="button"
              role="tab"
              aria-selected={installMode === 'catalog'}
              className={`nl-btn nl-btn-sm ${
                installMode === 'catalog' ? 'nl-btn-primary' : 'nl-btn-secondary'
              }`}
              onClick={() => setInstallMode('catalog')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  setInstallMode('url');
                }
              }}
            >
              APK já enviado no painel ({apps.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={installMode === 'url'}
              className={`nl-btn nl-btn-sm ${
                installMode === 'url' ? 'nl-btn-primary' : 'nl-btn-secondary'
              }`}
              onClick={() => setInstallMode('url')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  setInstallMode('catalog');
                }
              }}
            >
              <Link2 size={14} aria-hidden="true" /> Colar link direto do APK
            </button>
          </div>

          {installMode === 'catalog' ? (
            apps.length > 0 ? (
              <div className="nl-grid-2">
                <div className="nl-field">
                  <label htmlFor={`${idPrefix}-install-app`} className="nl-label">
                    Escolher aplicativo do painel
                  </label>
                  <select
                    id={`${idPrefix}-install-app`}
                    className="nl-select"
                    value={selectedAppId}
                    onChange={(e) => {
                      setSelectedAppId(e.target.value);
                      setSelectedVersionId('');
                    }}
                  >
                    <option value="">Selecione um aplicativo...</option>
                    {apps.map((app) => (
                      <option key={app.id} value={app.id}>
                        {app.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="nl-field">
                  <label htmlFor={`${idPrefix}-install-version`} className="nl-label">
                    Versão do APK (opcional)
                  </label>
                  <select
                    id={`${idPrefix}-install-version`}
                    className="nl-select"
                    value={selectedVersionId}
                    onChange={(e) => setSelectedVersionId(e.target.value)}
                    disabled={!selectedCatalogApp?.versions?.length}
                  >
                    <option value="">Mais recente publicada</option>
                    {selectedCatalogApp?.versions?.map((v) => (
                      <option key={v.id} value={v.id}>
                        v{v.version_name} (código {v.version_code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="nl-banner nl-banner-warning">
                Nenhum APK cadastrado no painel ainda. Clique em{' '}
                <strong>Colar link direto do APK</strong> acima ou envie seu APK no menu{' '}
                <strong>Meu App de TV</strong>.
              </div>
            )
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="nl-field">
                <label htmlFor={`${idPrefix}-apk-url`} className="nl-label">
                  Link direto do arquivo APK (URL)
                </label>
                <input
                  id={`${idPrefix}-apk-url`}
                  type="url"
                  className="nl-input"
                  placeholder="https://meuservidor.com/app-tv.apk"
                  value={customApkUrl}
                  onChange={(e) => setCustomApkUrl(e.target.value)}
                />
              </div>
              <div className="nl-field">
                <label htmlFor={`${idPrefix}-apk-app-name`} className="nl-label">
                  Nome do app (opcional)
                </label>
                <input
                  id={`${idPrefix}-apk-app-name`}
                  className="nl-input"
                  placeholder="Ex.: UniTV VIP"
                  value={customAppName}
                  onChange={(e) => setCustomAppName(e.target.value)}
                />
              </div>
              <details
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid var(--nl-border)',
                  background: 'rgba(255, 255, 255, 0.02)',
                }}
              >
                <summary className="nl-details-summary" style={{ fontSize: 12.5 }}>
                  Avançado (identificador do App de TV — opcional)
                </summary>
                <div className="nl-field" style={{ marginTop: 10 }}>
                  <label htmlFor={`${idPrefix}-apk-pkg-name`} className="nl-label">
                    Identificador técnico do App de TV (opcional)
                  </label>
                  <input
                    id={`${idPrefix}-apk-pkg-name`}
                    className="nl-input nl-mono"
                    placeholder="Ex.: com.unitv.player"
                    value={customPackageName}
                    onChange={(e) => setCustomPackageName(e.target.value)}
                  />
                </div>
              </details>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor={`${idPrefix}-set-primary`} className="nl-checkbox-row">
              <input
                id={`${idPrefix}-set-primary`}
                type="checkbox"
                checked={setAsPrimary}
                onChange={(e) => setSetAsPrimary(e.target.checked)}
              />
              <span>Definir como App Principal (botão Assistir TV)</span>
            </label>

            <label htmlFor={`${idPrefix}-auto-open`} className="nl-checkbox-row">
              <input
                id={`${idPrefix}-auto-open`}
                type="checkbox"
                checked={autoOpenInstall}
                onChange={(e) => setAutoOpenInstall(e.target.checked)}
              />
              <span>Abrir automaticamente após instalar</span>
            </label>
          </div>

          <div className="nl-modal-actions">
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              onClick={() => setAction(null)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="nl-btn nl-btn-ai"
              disabled={
                installing ||
                updatingSelf ||
                (installMode === 'catalog' ? !selectedAppId : !customApkUrl.trim())
              }
              aria-busy={installing}
              data-testid="remote-install-submit-btn"
            >
              <Download size={15} aria-hidden="true" />
              {installing ? 'Enviando APK...' : 'Enviar e Instalar na TV Box'}
            </button>
          </div>
        </form>
      ) : null}

      {/* Formulário 3: Enviar Usuário e Senha */}
      {!isFireStick && currentAction === 'credentials' ? (
        <form
          id={`${idPrefix}-credentials-form`}
          onSubmit={handleSendCredentials}
          className="nl-remote-subpanel"
          data-testid="remote-credentials-form"
        >
          <div className="nl-between">
            <strong style={{ fontSize: 14.5 }}>Enviar Usuário e Senha para a TV</strong>
            <button
              type="button"
              className="nl-btn nl-btn-sm nl-btn-secondary"
              aria-label="Fechar envio de usuário e senha"
              onClick={() => setAction(null)}
            >
              <X size={14} aria-hidden="true" /> Fechar
            </button>
          </div>

          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor={`${idPrefix}-cred-user`} className="nl-label">
                Usuário
              </label>
              <input
                id={`${idPrefix}-cred-user`}
                required
                className="nl-input"
                placeholder="Ex.: fabio2026"
                value={credUsername}
                onChange={(e) => setCredUsername(e.target.value)}
              />
            </div>

            <div className="nl-field">
              <label htmlFor={`${idPrefix}-cred-pass`} className="nl-label">
                Senha
              </label>
              <div className="nl-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                <input
                  id={`${idPrefix}-cred-pass`}
                  required
                  type={showCredPassword ? 'text' : 'password'}
                  className="nl-input"
                  placeholder="Digite a senha do cliente"
                  value={credPassword}
                  onChange={(e) => setCredPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="nl-btn nl-btn-secondary"
                  style={{ minWidth: 44, padding: '0 12px' }}
                  aria-label={showCredPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  aria-pressed={showCredPassword}
                  data-testid="remote-cred-toggle-password"
                  onClick={() => setShowCredPassword((v) => !v)}
                >
                  {showCredPassword ? (
                    <EyeOff size={16} aria-hidden="true" />
                  ) : (
                    <Eye size={16} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="nl-grid-2">
            <div className="nl-field">
              <label htmlFor={`${idPrefix}-cred-app`} className="nl-label">
                Nome do app (opcional)
              </label>
              <input
                id={`${idPrefix}-cred-app`}
                className="nl-input"
                placeholder="Ex.: UniTV, IPTV Smarters..."
                value={credAppName}
                onChange={(e) => setCredAppName(e.target.value)}
              />
            </div>

            <div className="nl-field">
              <label htmlFor={`${idPrefix}-cred-notes`} className="nl-label">
                Observação na tela da TV (opcional)
              </label>
              <input
                id={`${idPrefix}-cred-notes`}
                className="nl-input"
                placeholder="Ex.: Seu novo login já está pronto!"
                value={credNotes}
                onChange={(e) => setCredNotes(e.target.value)}
              />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {scope === 'partner' ? (
              <label htmlFor={`${idPrefix}-cred-save-customer`} className="nl-checkbox-row">
                <input
                  id={`${idPrefix}-cred-save-customer`}
                  type="checkbox"
                  checked={saveToCustomer}
                  onChange={(e) => setSaveToCustomer(e.target.checked)}
                />
                <span>Salvar no cadastro do cliente e enviar na tela da TV</span>
              </label>
            ) : null}

            <label htmlFor={`${idPrefix}-cred-auto-open`} className="nl-checkbox-row">
              <input
                id={`${idPrefix}-cred-auto-open`}
                type="checkbox"
                checked={credAutoOpen}
                onChange={(e) => setCredAutoOpen(e.target.checked)}
              />
              <span>Abrir o aplicativo de TV automaticamente após exibir</span>
            </label>

            {scope === 'partner' && saveToCustomer && !(selectedCustomerId || device.customer_id) ? (
              <div className="nl-helper">
                Dica: vincule um cliente acima para também salvar este login criptografado no
                cadastro dele.
              </div>
            ) : null}
          </div>

          <div className="nl-modal-actions">
            <button
              type="button"
              className="nl-btn nl-btn-secondary"
              onClick={() => setAction(null)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="nl-btn nl-btn-warning"
              disabled={sendingCreds || !credUsername.trim() || !credPassword.trim()}
              aria-busy={sendingCreds}
              data-testid="remote-cred-submit-btn"
            >
              <KeyRound size={15} aria-hidden="true" />
              {sendingCreds ? 'Enviando para a TV...' : 'Enviar Login para a TV Box'}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
};
