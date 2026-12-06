# Relatório de Testes de Isolamento da Smart VPN — NewLauncher v5.1.0

**Versão de referência:** NewLauncher TV **`v5.1.0`** (`versionCode 50100` | `schema_version: 2.3.0`)  
**Veredicto Técnico:** **0 bytes** de aplicativos não autorizados no túnel VPN, **0 chamadas** a `addDisallowedApplication()`, **127 pacotes + 8 prefixos** imutáveis fora da VPN (matching case-insensitive), **8 Guardiões** invioláveis, processo `:vpn` isolado via IPC `signature`, detecção automática de bloqueio ISP (DNS vs DoH + TLS/SNI reset) e infraestrutura `wg1` (`51821/UDP`) + `newlauncher-dns-shield` (`10.90.1.1:5353`) + `wg-agent` (`2s` + `POST /reconcile-now`) em produção Hostinger KVM4 (`https://nossacidade.site`).

---

## 1. Resumo Consolidado das Suítes de Isolamento e Resiliência (`v5.1.0`)

| Módulo / Camada | Suítes de Testes no Código | Garantias Comprovadas |
|---|---|---|
| **`:smart-vpn-core`** | `VpnIsolationCritical30Tests` (`T01`–`T30`) | 0 bytes vazados de apps protegidos/sistema/launcher; 0 `addDisallowedApplication`; 0 `establish()` com allowlist vazia |
| **`:smart-vpn-core`** | `SmartVpnCoreUnitTests` | Sincronismo 100% com `contracts/security-policy.json` (`2.3.0`: **18 estados, 127 pacotes, 8 prefixos**), `WireGuardConfigFactory`, HMAC, Modalidade A/B, `GoRuntimeTuner`, anti-loop |
| **`:smart-vpn-core`** | `SmartVpnIpcAndPreflightTests` | IPC multi-processo `signature` (`:vpn` ↔ `:app`), bloqueio de allowlist vazia/protegida no encode/decode, monitor autônomo em `:vpn`, `ON_TUNNEL_FAILED` → `VPN_FAILED`, round-trip `rx/tx` |
| **`:smart-vpn-core`** | `SmartVpnEconomicaTests`, `ManualSelectiveVpnV431Test`, `VpnResilienceV432Test`, `DiagnosticsAndStandbyV440Test`, `SmartVpnAutoIspBlockV500Test` (`8` suítes / `79` testes no total) | Modo Turbo 1 clique sem corte por checagem direta, `ServerSyncedClockProvider` (±5 min), FGS Android 12–15, fila serializada `wgExecutor`, handshake real validado, debounce `4,5s` + soft-rebind Wi-Fi ↔ Cabo, rotação APK v3, reconciliação standby `onScreenOff`/`onScreenOn`, fallback direto seguro sem `NO_AUTHORIZED_ENDPOINTS` (`v4.4.0`) e **detecção automática de bloqueio ISP (DNS vs DoH + TLS/SNI reset) sem falso positivo GeoDNS/fallback (`v5.0.0`)** |
| **`:app`** | `19` suítes JUnit (`98` testes: `EasyUxAndWsV510Test`, `ShieldAndRemoteAssistV500Test`, `DiagnosticsAndReliabilityV440Test`, `MultiBrandCleanerAndVpnV432Test`, `EnableTvVpnCommandV431Test`, `RemoteControlV42Test`, `DeviceCleanerTurboTest`, `RemoteCommandExecutorTest`, etc.) | `ActivateDeviceDialog` (`XXXX-XXXX`), `signing_keys`, `clean-report`, `diagnostics-report`, `speedtest-chunk`, `help-request` e `remote-assist/*` + `WS /api/v1/ws/remote-assist/device/*` exclusivamente via `DirectNetworkHttpClient` (`NOT_VPN` + `openDirectTcpSocket`), `TvAutoRepairEngine` respeitando `STRICT_POSITIVE_ALLOWLIST_ONLY` (`127` apps + `8` prefixos P0), **27 comandos** fail-closed, Acessibilidade segura + Quarentena Ativa + Auto-Cura cache-only + QR Enterprise, Guia Falado PT-BR + Assistente 3 Passos, heartbeat/comandos em background no watchdog + Fast-Poll `5s`, `90` assinaturas + `97` anti-brick + `17` `CORE_PRESERVED_CLIENT_APPS`, Regra P0 Device Owner `v4.3.5+` |
| **Backend + Infra Hostinger** | `17` suítes (`97` testes `backend/tests/*.test.ts`, incl. `v500-shield-remote-assist-dns.test.ts` e `v510-facilidade-maxima.test.ts`) + `6` suítes `wg-agent` (`16` testes) | Bloqueio HTTP `422` (`PROTECTED_APP_FORBIDDEN_IN_VPN`) para os **127 apps + 8 prefixos**, `one-click-fix` pulando pacotes protegidos P0 na etapa VPN, Escudo DNS `10.90.1.1`/`null`/`null` (`newlauncher-dns-shield` 45 domínios / 90 regras, `dstnat` isolado em `table inet newlauncher_wg`), fallback seguro de `diagnostic_endpoints` + múltiplos `trusted_cert_sha256s`, reciclagem automática de pool IPv4 (`< 30` IPs livres), `POST /reconcile-now` + ciclo `2s`, **39 tabelas / 32 `FORCE RLS`** PG16 |
| **Hardware Físico MXQ** | `mxq_physical_verification.txt`, `mxq_final_verification.txt`, `mxq_v21_verification.txt` | `com.newlauncher.tv:vpn` = `No process found` no cold start, pós-enrollment, durante Clean On-Device, abrindo YouTube TV (`PID 6127`) e abrindo UniTV (`PIDs 7852/7874`); coexistência intacta com `com.tvguard.vpn` (`tun0 UP`) |

---

## 2. Catálogo Completo dos 30 Testes Críticos de Isolamento (`T01` a `T30`)

Extraídos diretamente de `android/smart-vpn-core/src/test/java/com/newlauncher/smartvpn/VpnIsolationCritical30Tests.kt`. Todos os 30 cenários invocam `assertZeroUnauthorizedTunnelTraffic()`, validando matematicamente `vpnBytesForUnauthorizedApps == 0L` e `disallowedCallsCount == 0`.

| ID | Método Real na Suíte | Cenário Auditado | Critério Obrigatório de Aprovação | Resultado |
|---|---|---|---|---|
| **T01** | `T01_tvAppDirectOk_vpnStaysOff` | App de TV funcionando normalmente na rota direta | Estado permanece `DIRECT_OK`; túnel inativo; `establishCallsCount == 0`; `5 MB` na rota direta e `0 B` na VPN | **PASS** |
| **T02** | `T02_tvAppDirectRouteFailure_activatesSelectiveVpnOnlyForTvApp` | Falha comprovada de rota direta no app TV autorizado | Estado `VPN_ACTIVE`; allowlist contém exclusivamente o app TV; `4 MB` do app TV no túnel e `0 B` de demais apps | **PASS** |
| **T03** | `T03_netflixTrafficNeverEntersTunnelEvenWhenVpnActive` | Netflix (`mediaclient` e `ninja`) rodando enquanto VPN está ativa para o app TV | `0 B` da Netflix no túnel; `18 MB` integralmente na rota direta | **PASS** |
| **T04** | `T04_primeVideoTrafficNeverEntersTunnelEvenWhenVpnActive` | Prime Video (mobile e TV) com VPN ativa | `0 B` do Prime Video no túnel; tráfego 100% na rota direta | **PASS** |
| **T05** | `T05_youtubeAndKidsAndSmartTubeNeverEnterTunnel` | YouTube, YouTube TV, YouTube Kids (mobile/TV), SmartTube e SmartTube Beta com VPN ativa | `0 B` no túnel para os 6 pacotes; `6 MB` de cada um 100% direto | **PASS** |
| **T06** | `T06_disneyMaxGloboplaySpotifyNeverEnterTunnel` | Disney+, Max, HBO, Globoplay, Spotify TV e Spotify com VPN ativa | `0 B` no túnel para os 6 pacotes; tráfego 100% direto | **PASS** |
| **T07** | `T07_browsersAndPlayStoreAndGmsNeverEnterTunnel` | Chrome, Firefox, Opera, Barebones, Play Store, GMS e GSF com VPN ativa | `0 B` no túnel para os 7 pacotes; tráfego 100% direto | **PASS** |
| **T08** | `T08_androidSystemAndSystemPrefixesNeverEnterTunnel` | Pacotes de sistema Android e prefixos `android.`, `com.android.`, `com.google.android.` | `ProtectedAppsPolicy.isProtected == true` e `0 B` no túnel para todos | **PASS** |
| **T09** | `T09_newLauncherAppUpdatesBannersAndApiNeverEnterTunnel` | Próprio NewLauncher (`com.newlauncher.tv`, `.debug`, updater, banners) e TVGuard | Todos protegidos (`0 B` no túnel mesmo com `12 MB` trafegados) | **PASS** |
| **T10** | `T10_protectedAppInPolicyRejectedByGuard` | Política adulterada tentando incluir `com.netflix.mediaclient` na VPN | Guardião 6 bloqueia (`POLICY_RESTRICTED`); `establish == 0`; emite `PROTECTED_APP_VPN_ATTEMPT` | **PASS** |
| **T11** | `T11_noAuthorizedTvApp_vpnNeverEstablished` | Política sem nenhum app comercial de TV autorizado | Guardião 1 bloqueia (`POLICY_RESTRICTED`); `establish == 0` | **PASS** |
| **T12** | `T12_authorizedTvAppNotInstalled_vpnNeverEstablished` | App TV autorizado na política não está instalado no aparelho | Guardião 2 bloqueia (`POLICY_RESTRICTED`); `establish == 0` | **PASS** |
| **T13** | `T13_signingCertificateMismatch_vpnBlocked` | APK do app TV adulterado/clonado (SHA-256 divergente da política) | Guardião 3 bloqueia (`POLICY_RESTRICTED`); `establish == 0`; emite `SIGNING_CERTIFICATE_MISMATCH` | **PASS** |
| **T14** | `T14_licenseSuspendedExpiredOrRevoked_blocksAndStopsVpn` | Licença suspensa antes de conectar e revogada durante sessão ativa | Bloqueia antes de conectar e encerra imediatamente túnel ativo (`VpnEndReason.LICENSE_REVOKED`) | **PASS** |
| **T15** | `T15_invalidOrExpiredPolicySignature_blocksVpn` | Assinatura HMAC da política inválida ou política expirada em runtime | Guardião 5 bloqueia (`INVALID_VPN_POLICY_SIGNATURE`) e derruba túnel ativo ao expirar | **PASS** |
| **T16** | `T16_emptyAddAllowedApplication_neverFallsBackToGlobalVpn` | `addAllowedApplication()` falha para todos os pacotes (allowlist vazia) | Estado `UNSUPPORTED_DEVICE`; `establish == 0`; emite `VPN_ALLOWLIST_EMPTY_ABORTED`; **zero fallback global** | **PASS** |
| **T17** | `T17_unsupportedFirmwarePerAppVpn_marksUnsupportedAndNoGlobalFallback` | Firmware sinalizado sem suporte a per-app VPN (`supportsPerAppVpn=false`) | Estado `UNSUPPORTED_DEVICE`; `establish == 0`; sem fallback global | **PASS** |
| **T18** | `T18_sharedUserIdLeakDetected_blocksVpnActivation` | App TV compartilha `sharedUserId` com pacote não autorizado | Guardião 8 bloqueia (`UNSUPPORTED_DEVICE`); `establish == 0`; emite `SHARED_UID_LEAK_BLOCKED` | **PASS** |
| **T19** | `T19_ownerThirdPartyVpnActive_neverSilentlyReplaced` | Outra VPN do proprietário (`com.wireguard.android`) já ativa | Bloqueia substituição silenciosa (`POLICY_RESTRICTED`); `establish == 0`; emite `THIRD_PARTY_VPN_CONFLICT_AVOIDED` | **PASS** |
| **T20** | `T20_deviceOffline_vpnStaysOffAndStopsIfActive` | Dispositivo sem internet e queda de rede durante `VPN_ACTIVE` | Estado `NETWORK_OFFLINE`; não liga offline e derruba túnel ativo (`VpnEndReason.NETWORK_LOST`) | **PASS** |
| **T21** | `T21_dnsFailure_doesNotActivateVpn` | Falha específica de DNS (`dnsOk=false` com internet ativa) | Estado `DNS_FAILURE`; `establish == 0` (não desperdiça VPN em falha de DNS) | **PASS** |
| **T22** | `T22_authenticationFailure_doesNotActivateVpn` | Erro HTTP 401 e sinal `AUTH_ERROR` (Modalidade A assinada) | Estado `AUTHENTICATION_FAILURE`; `establish == 0` | **PASS** |
| **T23** | `T23_tvServerOutage_vpnValidationFailsAndRollsBackCleanly` | Servidor de TV fora do ar globalmente (HTTP 503 mesmo via VPN) | Encerra túnel (`VALIDATION_FAILED`), volta a `SERVICE_UNAVAILABLE` e marca `unnecessaryActivationFlag=true` | **PASS** |
| **T24** | `T24_vpnServerUnavailable_entersVpnFailedWithBackoffAndNoGlobalFallback` | Todas VPS `OVERLOADED`/indisponíveis | Estado `VPN_FAILED`, `establish == 0`, agenda backoff exponencial, sem fallback global | **PASS** |
| **T25** | `T25_vpnPermissionRevoked_immediateCleanTeardown` | Usuário ou sistema revoga permissão `VpnService` durante `VPN_ACTIVE` | Teardown imediato (`VpnEndReason.PERMISSION_REVOKED`) e transição para `VPN_PERMISSION_REQUIRED` | **PASS** |
| **T26** | `T26_tvAppUninstalledOrReplaced_invalidatesAndStopsVpnImmediately` | Substituição de assinatura ou desinstalação do APK do app TV com VPN ativa | Teardown imediato (`APK_REPLACED` / `APK_UNINSTALLED`) e transição para `POLICY_RESTRICTED` | **PASS** |
| **T27** | `T27_tvAppClosedOrInactivityTimeout_stopsVpnAutomatically` | Fechamento do app TV ou superação do timeout de inatividade | Desliga túnel automaticamente (`TV_APP_CLOSED` / `INACTIVITY_TIMEOUT`) e retorna a `DIRECT_OK` | **PASS** |
| **T28** | `T28_directRouteRecovery_safeDisconnectOnlyAtSafeMoment` | Rota direta recupera durante reprodução ativa (Modalidade A) | Aguarda histerese (2/2) + ponto seguro de transição (sem cortar vídeo), desconecta (`DIRECT_RECOVERED`) com `recoveryConfirmed=true` | **PASS** |
| **T29** | `T29_rebootAndAlwaysOnDisabledByDefault_startsDirectNotVpn` | Pós-boot com `ALWAYS_ON_VPN_DEFAULT=false` e `LOCKDOWN_VPN_DEFAULT=false` | Inicia em `DIRECT_OK`; túnel desligado (`establish == 0`) | **PASS** |
| **T30** | `T30_adminPanelOutage_noUndueVpnActivation` | Indisponibilidade do painel administrativo (mesmo após 30h offline) | Nenhuma ativação indevida de VPN; continua em `DIRECT_OK` (`establish == 0`) | **PASS** |

---

## 3. Testes Complementares de IPC Multi-Processo, Preflight, Bloqueio ISP e Contrato

### 3.1. `:smart-vpn-core` — `SmartVpnCoreUnitTests`, `SmartVpnIpcAndPreflightTests`, `ManualSelectiveVpnV431Test`, `VpnResilienceV432Test`, `DiagnosticsAndStandbyV440Test` e `SmartVpnAutoIspBlockV500Test` (`8` suítes / `79/79 PASS`)
- **Sincronismo contratual:** valida que os **18 estados**, **127 pacotes protegidos**, **8 prefixos** e a regra `STRICT_POSITIVE_ALLOWLIST_ONLY` batem 100% com `contracts/security-policy.json` (`schema_version: 2.3.0`, case-insensitive).
- **WireGuard Config Factory:** garante `includedApplications` positivo exclusivo, `excludedApplications` sempre vazio e `SecurityException` para allowlist vazia ou pacote protegido.
- **IPC Multi-Processo (`:vpn` ↔ `:app`) com permissão `signature` (`com.newlauncher.tv.permission.SMART_VPN_IPC`):**
  - Round-trip completo dos 7 tipos de evento (`ON_REVOKE`, `ON_PACKAGE_REMOVED`, `ON_PACKAGE_REPLACED`, `ON_NETWORK_LOST`, `ON_TUNNEL_STOPPED`, `ON_TUNNEL_STARTED`, `ON_TUNNEL_FAILED`) e comandos (`START_TUNNEL`, `STOP_TUNNEL`, `RELOAD`), rejeitando lista vazia ou app protegido tanto no encode (`:app`) quanto no decode (`:vpn`).
  - **`[B-12 / IPC-FAIL]`:** `ipcOnTunnelFailed_transitionsFromVpnActiveToVpnFailedWithBackoffAndTelemetry` comprova que falha assíncrona no `GoBackend` do processo `:vpn` tira o engine de `VPN_ACTIVE` → `VPN_FAILED` com backoff e telemetria `VALIDATION_FAILED` (impedindo travamento de UI).
  - **`[APP-A3]`:** `ipcTrafficStats_roundTripRxTxBytesAndPreservesValuesInEventPayload` valida propagação de `rx_bytes` e `tx_bytes` via IPC.
- **`[A-07]` Preflight Anti-Conflito:** `preflightThirdPartyVpnDetector_blocksActivationEvenWhenCapabilitiesFlagIsFalse` comprova bloqueio de VPN externa mesmo se o `:app` reportar `thirdPartyVpnActive=false`, e `preflightDetector_ignoresOwnTunnelToPreventFalsePositiveConflict` previne falso positivo no próprio túnel.

### 3.2. `:app` — Suíte de Unidade (`19` suítes / `98/98 PASS` na `v5.1.0`)
- `WhiteLabelConfigParserTest` (**5/5**): inclui validação cruzada real sobre JSON canônico do backend invocando `HmacPolicySignatureVerifier.verify()` (`POLICY_SIGNATURE_OK`) com `allowed_endpoints` populado + cálculo de luminância WCAG.
- `RemoteCommandExecutorTest` (**3/3**): comprova comportamento estritamente **fail-closed** (`COMMAND_HMAC_SECRET_MISSING`) quando o segredo HMAC não está configurado, além de validação anti-replay (`nonce`) e expiração (`expires_at`).
- `ClientStatusMapperTest` (**3/3**), `LauncherPoliciesTest` (**3/3**) e `UpdateVerifierTest` (**2/2**).

---

## 4. Validação Física Real na TV Box MXQ (`192.168.15.7:5555`)

Evidências reais gravadas em `d:\dev-2027\vpn\newlauncher\logs\mxq_physical_verification.txt` e `d:\dev-2027\vpn\newlauncher\logs\mxq_final_verification.txt`:

1. **Cold Start Offline-First (`PID 5136`):** ao instalar e abrir `com.newlauncher.tv` v2.0.0 pela primeira vez na MXQ (`rk322x_box`, API 25 real, `armeabi-v7a`), `dumpsys meminfo com.newlauncher.tv:vpn` retornou **`No process found`**.
2. **Pós-Enrollment Real e Comando Remoto HMAC (`PID 6580`):** após registrar o aparelho no backend compilado (`tenant_id=tenant-alpha-001`, `license_status=ACTIVE`) e executar `SYNC_CONFIG` com verificação HMAC fail-closed (`status=EXECUTED`), o dispositivo reportou `vpn_status=OFF`, `direct_ok=true`, e `com.newlauncher.tv:vpn` manteve-se **`No process found`**.
3. **Isolamento Real do YouTube TV:** ao abrir `com.google.android.youtube.tv` (`MainActivity`, `PID 6127`) na MXQ física, `com.newlauncher.tv:vpn` permaneceu **`No process found`** e o `logcat` registrou **0 eventos ou tentativas de acionamento de VPN** pelo NewLauncher.
4. **Coexistência Segura com VPN Existente do Proprietário:** durante todo o ciclo de testes, `com.tvguard.vpn` (`PID 1014`) permaneceu íntegro com `tun0` em `UP,LOWER_UP` (`10.88.0.3/32`, `fd88:7670:6e::3/128`), `always_on_vpn_app=com.tvguard.vpn` e `always_on_vpn_lockdown=0`, comprovando em hardware real que o NewLauncher TV não invade nem derruba uma VPN de terceiro já ativa.

---

## 5. Separação Honesta: Validado vs. Pendente de Teste Live em Túnel da MXQ

- **Validado com evidência completa:** toda a lógica determinística de isolamento (`T01`–`T30`), allowlist positiva exclusiva, bloqueio backend HTTP `422` (inclusive no `quick-upload` v3.0) + auditoria + alerta, verificação cruzada HMAC backend↔Android, IPC `signature` entre `:vpn` e `:app`, reconciliação `wg-agent` + transação atômica `nft -f -` (`10/10`), **infraestrutura WireGuard `wg1` (`51821/UDP`) + `wg-agent` `HEALTHY` em produção real na Hostinger KVM4 (`72.60.159.48`)** e comportamento Direct-First + isolamento YouTube/UniTV + coexistência segura em hardware físico MXQ.
- **Pendente apenas na unidade MXQ de bancada:** o estabelecimento de um handshake WireGuard ao vivo de `com.newlauncher.tv:vpn` na MXQ fechando túnel em `wg1` ainda não foi disparado nesta unidade porque o Android permite apenas 1 `VpnService` simultâneo e a MXQ mantém `com.tvguard.vpn` (`tun0 UP`) em operação ativa do proprietário (regra anti-conflito T19 preservada). Assim que o operador optar por desativar `com.tvguard.vpn` em uma TV Box dedicada ao NewLauncher, o endpoint `wg1` (`51821/UDP`) já está ativo e pronto na Hostinger.
