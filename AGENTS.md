# AGENTS.md — Guia Canônico de Engenharia para Agentes de IA (NewLauncher)

> **Fonte de verdade operacional do monorepo `newlauncher/`.**  
> **Idioma obrigatório:** Português do Brasil (`pt-BR`) em respostas, documentação, UI e mensagens de erro da API.  
> **Baseline auditado contra o código-fonte real:** release **`v5.1.0`** + **`NewLauncher Fire VPN v1.0.0`** (NewLauncher TV **`v5.1.0`** `versionCode 50100` / NewLauncher PIX **`v1.0.1`** `versionCode 10001` / NewLauncher Fire VPN **`v1.0.0`** `versionCode 10000` / `contracts/security-policy.json` **`2.3.0`** / Cleaner Policy **`4.1.0`**).

---

## 1. Mapa Real do Monorepo

| Diretório | O que é | Stack / Runtime Real | Versão / Identificador |
|---|---|---|---|
| `backend/` | Control Plane API REST multi-tenant (`199` rotas HTTP `+ 4` aliases `HEAD` = **`203` handlers** registrados no `MiniRouter`, em **`19` módulos** `src/modules/*/routes.ts` incluindo `remote-assist` e `support` + `whitelabel/override.ts`) + **`2` canais WebSocket RFC 6455** puro zero-deps (`/api/v1/ws/remote-assist/{operator|device}/:sessionId`) + migrações PG16/SQLite + logs estruturados | Node.js `>= 22.0.0` (Dockerfile `node:26-alpine`), TypeScript, HTTP nativo (`MiniRouter`), `pg` (PG16) e `node:sqlite` (dev/testes) | **`39` tabelas** (**`32` com `FORCE RLS`**), migrations `001`..`011` (`devices.device_type`, `devices.vpn_operation_mode`, `platform_monetization_settings.firevpn_downloader_code`), **`106/106`** testes (`18` suítes) |
| `web/` | Site comercial (`/` com banner `#fire-vpn`), Login (`/login`), Vitrine White-Label (`/:slug`), Download PIX (`/pix`), Download **Fire VPN (`/firevpn`)**, Painel Master (`/master`, `19` módulos, incl. Código Downloader Fire VPN isolado) e Painel Partner (`/partner`, `11` módulos) com **Cartão Ultra-Limpo** (3 botões primários + `Mais opções` + badges `Fire Stick (Só VPN)` / `Auto no Bloqueio` / `Fixa 24h`), **Botão Mestre 1-Clique (`OneClickFixModal`)**, **Banner de Pedidos SOS (`HelpRequestsBanner`)**, Personalização Individual por TV, Raio-X Remoto v5 (com seletor `AUTO_ON_BLOCK` vs `FIXED_24H`), Acesso Remoto Visual em tempo real via WebSocket RFC 6455 + fallback HTTPS (`RemoteAssistModal`), **Código Numérico Downloader (`install-kit` TV Box + Fire Stick)**, abas `TV Box (Com Launcher)` / `Fire TV Stick (Só VPN)` e Provisionamento QR Code (`QrProvisioningModal`) | React `19.1`, React Router `7.6`, Vite `6.3`, TypeScript `5.8`, Vitest `3.1` (Dockerfile `node:22-alpine` → `nginx:1.27.3-alpine`) | Build `tsc --noEmit && vite build` (**`20` suítes / `120/120` testes**) |
| `android/app/` | Aplicativo **NewLauncher TV** (`com.newlauncher.tv`) — launcher cinematográfico 16:9, **Guia Falado PT-BR (`TvVoiceGuide`)**, **Assistente de Boas-Vindas 3 Passos (`WelcomeWizardDialog`)**, **Botão SOS + Auto-Conserto 5s (`HelpSosDialog` / `TvAutoRepairEngine`)**, **Acesso Remoto Visual via WebSocket RFC 6455 (`6–8 FPS` + fallback automático HTTPS)**, personalização individual (`visual_override`), Raio-X Remoto (`COLLECT_DIAGNOSTICS` + Fast-Poll `5s` + `speedtest-chunk`), Acessibilidade opt-in segura, Quarentena Ativa, Plano B Limpeza Remota Assistida, Storage Top 15 + Watchdog Auto-Cura cache-only, Provisionamento QR Code Android Enterprise, `27` comandos remotos e Device Owner P0 | Kotlin `2.2.20`, AGP `8.7.3`, Gradle `8.9`, `minSdk 21`, `compileSdk/targetSdk 35`, Java 17 target | **`v5.1.0`** (`versionCode = 50100`), `DEFAULT_SERVER_URL = "https://nossacidade.site"`, `DEFAULT_TV_PACKAGE = "com.global.unitviptv"` (`98/98` testes) |
| `android/firestick-vpn/` | Aplicativo **NewLauncher Fire VPN** (`com.newlauncher.firevpn`) — 3º app oficial exclusivo para **Amazon Fire TV Stick** (Fire OS 6, 7 e 8); **ZERO launcher `CATEGORY_HOME`** (e zero `BIND_DEVICE_ADMIN`, `BIND_ACCESSIBILITY_SERVICE`, `SYSTEM_ALERT_WINDOW` ou `PACKAGE_USAGE_STATS`), reutiliza integralmente `:smart-vpn-core` (`STRICT_POSITIVE_ALLOWLIST_ONLY`, `127` apps + `8` prefixos fora da VPN), guardião silencioso 24h (`FireVpnGuardianService` + `FireVpnBootReceiver`), modo padrão **`AUTO_ON_BLOCK`** + opcional **`FIXED_24H`** (cortando imediatamente se licença vencer/suspender), exige **código de 6 dígitos** (`FIRESTICK_VPN_ONLY`) e **licença `ACTIVE`** | Kotlin `2.2.20`, AGP `8.7.3`, Gradle `8.9`, **`minSdk 23`**, **`compileSdk/targetSdk 35`**, Java 17 target, Leanback D-Pad 100% controle remoto | **`v1.0.0`** (`versionCode = 10000`), `DEFAULT_SERVER_URL = "https://nossacidade.site"` (`8/8` testes) |
| `android/smart-vpn-core/` | Biblioteca Android isolada de Smart VPN Seletiva (processo `:vpn`, IPC `signature`, `GoBackend` WireGuard `1.0.20260102`, reconciliação standby `onScreenOff`/`onScreenOn`, fallback direto seguro sem `NO_AUTHORIZED_ENDPOINTS`, detecção automática de bloqueio ISP DNS vs DoH + TLS/SNI reset e suporte retrocompatível a `persistentFixedMode` `FIXED_24H` com corte imediato por licença/política/app protegido) | Kotlin, `minSdk 21`, `compileSdk 35`, Java 17 target | `ProtectedAppsPolicy` `2.3.0` (`127` pacotes + `8` prefixos), `18` estados, `8` guardiões (`85/85` testes) |
| `android/pix-app/` | Aplicativo **NewLauncher PIX** (`com.newlauncher.pix`) — **fica dentro de `android/pix-app/` (NÃO na raiz!)**; captura notificações de `44` bancos/carteiras BR + `2` apps de e-mail (`46` entradas em `BrazilianBanksCatalog`) e envia baixa automática | Kotlin, `minSdk 23`, `targetSdk 35`, `FGS specialUse` Android 15, ZXing QR | **`v1.0.1`** (`versionCode = 10001`), `DEFAULT_SERVER_URL = "https://nossacidade.site"` (`27/27` testes) |
| `installer/` | Instalador Windows via Wi-Fi/ADB + módulo `NewLauncher Clean` (`CLI` + `Tkinter GUI` + PyInstaller `.exe`) | Python `>= 3.12`, zero dependências externas de runtime | `pyproject.toml`: **`v3.0.1`** |
| `infra/` | Stack central standalone (`docker-compose.yml`), produção coexistente Hostinger KVM4 (`hostinger-coexist/`, **`5` containers** incluindo `newlauncher-dns-shield`, redirect `/firevpn-apk` e envs `FIRE_VPN_*`), VPS WireGuard (`wireguard-vps/` + `wg-agent` Node `>= 22.18`, `16/16` testes), backups (`backup/` + R2) e Prometheus (`monitoring/`) | Docker Compose v2, PostgreSQL `16`, Nginx `1.27.3`, Traefik, WireGuard (`wg1:51821/UDP`), `dnsmasq` (`10.90.1.1:5353`), `nftables` | Produção real em `https://nossacidade.site` (e coexistência legada `newlauncher.d9v63q.easypanel.host`) |
| `contracts/` | Fonte única da verdade de políticas de segurança (`security-policy.json`) e contratos (`api-contract.md`, `database-entities.md`) | JSON + Markdown | `schema_version: "2.3.0"`, `on_device_cleaner_policy: "4.1.0"` |
| `releases/` | Artefatos APK locais (ignorados pelo git via `.gitignore`) e `SHA256SUMS.txt` (versionado) | APKs assinados `v1+v2+v3` + hashes SHA-256 | **`newlauncher-tv-v5.1.0-release.apk`** (`7.541.335 B`, SHA-256 `7da915a51c149016e02be75fdb7aebdff3fcf4ba09b2598555032a48405b1c76`), **`newlauncher-pix-v1.0.1-release.apk`** (`73205e90...`) e **`newlauncher-firevpn-v1.0.0-release.apk`** (`15.094.770 B`, SHA-256 `4ed8166be9c68a3f42298e766f88a7627a2d15c6ddfdde5315d20a77dfea5150`) |
| `keystore/` | Keystores de assinatura Android (**100% ignorado em `.gitignore` — JAMAIS versionar!**) | Keystore oficial de produção em `keystore/prod/newlauncher-release.jks` | **Nunca** imprimir nem commitar senhas/arquivos `.env`/`.pass`/`.jks` |

---

## 2. Regras Invioláveis (P0 — Nunca Quebrar)

### 2.1. P0 Android Device Owner (`v4.3.5+` — preservado na `v5.1.0`) — NUNCA Bloquear Atualizações de Apps de TV
- Arquivo canônico: `android/app/src/main/java/com/newlauncher/tv/NewLauncherDeviceAdminReceiver.kt` (`applyDeviceOwnerShield()`).
- **PROIBIDO** aplicar `UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES`, `UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY`, `UserManager.DISALLOW_INSTALL_APPS`, `UserManager.DISALLOW_UNINSTALL_APPS` ou `UserManager.DISALLOW_APPS_CONTROL` — inclusive durante **Provisionamento QR Code Android Enterprise (`v5.0.0+`, `ProvisioningModeActivity` / `onProfileProvisioningComplete`)**.
- Pelo contrário: `applyDeviceOwnerShield()` **limpa explicitamente (`clearUserRestriction`)** todas essas restrições (removendo inclusive qualquer bloqueio legado de versões `<= v4.3.4`) e, em Android `< 8.0`, ativa `Settings.Secure.INSTALL_NON_MARKET_APPS = "1"`.
- **Motivo:** impedir que o Android bloqueie atualizações internas do app de TV do cliente (ex.: UniTV) e atualizações oficiais fora da Play Store.
- O Device Owner protege a TV Box por:
  1. `setUninstallBlocked(admin, appCtx.packageName, true)` (impede desinstalação acidental apenas do próprio NewLauncher);
  2. `addPersistentPreferredActivity` fixando `NewLauncherActivity` como Home padrão;
  3. Escudo em Tempo Real (`ACTION_PACKAGE_ADDED`) + `neutralizeKnownSystemDroppersSilently()` no boot (v4.3.3);
  4. **NUNCA** bloqueia `com.android.settings` nem `com.android.tv.settings`.
- **Pilares Android TV `v5.0.0` + Facilidade Máxima `v5.1.0` (sempre opt-in / zero-destrutivos):**
  - **Guia Falado PT-BR (`TvVoiceGuide` — `v5.1.0`):** narração em voz PT-BR offline-safe, lazy init com `runCatching` silencioso, sanitização e fila `pendingUtterance`, integrado a `AccessibilityOnboardingDialog`, `WelcomeWizardDialog` e `HelpSosDialog` (sem chamar `stop()` ao abrir Configurações de Acessibilidade).
  - **Assistente de Boas-Vindas 3 Passos (`WelcomeWizardDialog` / `WelcomeWizardPolicy` — `v5.1.0`):** exibição única pós-ativação (`!completed && !isDeviceOwner && !isAccessibilityEnabled`), avanço automático Passo 1 → Passo 2 no retorno com Acessibilidade ativa e botão Pular definitivo.
  - **Botão SOS "Preciso de Ajuda" + Auto-Conserto 5s (`HelpSosDialog` / `TvAutoRepairEngine` / `btnDockHelpSos` — `v5.1.0`):** auto-conserto limpa **APENAS cache** (JAMAIS dados/login), testa bloqueio ISP DNS/DoH e ativa Smart VPN seletiva respeitando `STRICT_POSITIVE_ALLOWLIST_ONLY` (`127` pacotes + `8` prefixos P0); botão *"Ainda não resolveu — Chamar Suporte"* coleta Raio-X rápido, ativa Fast-Poll (`5s` por `300s`) e envia `POST /api/v1/device/help-request` (fora da VPN).
  - **Acessibilidade opt-in segura & Plano B Limpeza Remota Assistida:** `NewLauncherAccessibilityService` + `AccessibilityAutomationController` (`NO_OP` sem tarefa/timeout `30s`, lista negra absoluta contra `Limpar dados`/`Clear storage`/`Borrar datos`/`Factory reset`, bloqueio absoluto contra auto-clique em `MediaProjection`, debounce `450ms`, teto `8` cliques), limpeza de APKs vencidos preservando mídia/documentos e modal Plano B (`dialog_remote_assisted_clean.xml`).
  - **Quarentena Ativa (`QuarantineGuardPolicy`):** protege de forma absoluta NewLauncher, Settings, SystemUI, UniTV, YouTube, Netflix, anti-brick, IME e pacote em automação; cooldown `1500ms`; escalonamento `BACK → HOME`.
  - **Storage Top 15 & Watchdog Auto-Cura Cache-Only:** `AppStorageAndUsageCollector` (`StorageStatsManager` API 26+ com fallback estimado `estimated=true`, Top 15 no Raio-X e a cada `15 min` no heartbeat) + `TvAppSelfHealWatchdog` (`3× < 8s` em `90s` ou `2×` crash dialog → `CLEAR_APP_CACHE_ONLY`, cooldown `10 min`, **JAMAIS** limpa dados/login).
  - **Acesso Remoto Visual Consentido via WebSocket RFC 6455 Tempo Real (`6–8 FPS`) + Fallback Automático HTTPS (`v5.1.0`, RAM-only / Zero WebRTC / Zero Disco):** consentimento explícito na TV (`90s`, sem auto-clique em `MediaProjection`), `RemoteAssistWsClient` (codec RFC 6455 puro zero-deps via `DirectNetworkHttpClient.openDirectTcpSocket` `NOT_VPN` com TLS + `HostnameVerifier`, headers `Authorization: Bearer` + `X-Assist-Token`, frames binários JPEG mascarados `MASK=1`, close codes terminais `1000`/`4401`/`4403`/`4410`, fallback imediato e transparente para HTTPS sem derrubar `MediaProjection`), `RemoteAssistCaptureService` (ordem API 29–35 `startForeground(MEDIA_PROJECTION)` → `getMediaProjection` → `registerCallback` → `createVirtualDisplay`, resolução adaptativa `640×360` <= 1536 MB / `854×480` > 1536 MB, JPEG <= 512 KB, skip frames estáticos + keepalive `2s`), `RemoteAssistOverlay` (`TYPE_ACCESSIBILITY_OVERLAY`) e `RemoteInputDispatcher` (`KEY`/`TAP`/`SWIPE`/`INPUT_TEXT`, sigilo absoluto em logs).
  - **Provisionamento QR Code Android Enterprise (`v5.0.0+`):** checksum oficial Base64 URL-safe **`-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc`**; senha Wi-Fi de bancada é mesclada **100% client-side** no navegador e bloqueada com `400` no backend.
  - **Experiência Web Facilidade Máxima (`v5.1.0`):** **Cartão Ultra-Limpo** (`DeviceGalleryCard` com 3 botões primários `Consertar TV`, `Ver Tela`, `Raio-X` + `Mais opções`), **Botão Mestre 1-Clique** (`POST /api/v1/{partner|master}/devices/:id/one-click-fix` + `OneClickFixModal`, sem duplicar `PENDING`, movendo SOS `OPEN → IN_PROGRESS` e respeitando os `127` pacotes protegidos P0 na VPN), **Banner SOS** (`HelpRequestsBanner`) e **Código Numérico do Downloader** (`GET /api/v1/{partner|master}/install-kit`, `PATCH /api/v1/master/install-kit`, validação 4–10 dígitos ou vazio, DB com fallback `env.DOWNLOADER_SHORT_CODE`).

### 2.2. P0 Smart VPN Seletiva — Regra `STRICT_POSITIVE_ALLOWLIST_ONLY` (Anti-VPN-Global)
- Política em `contracts/security-policy.json` (`schema_version: "2.3.0"`), `android/smart-vpn-core/.../ProtectedAppsPolicy.kt` e `backend/src/modules/vpn/policy.ts`.
- **Obrigatório:** usar **exclusivamente** `VpnService.Builder.addAllowedApplication(packageName)` para o app de TV autorizado.
- **PROIBIDO:** usar `addDisallowedApplication()` como mecanismo principal, ativar VPN global, habilitar `ALWAYS_ON_VPN_DEFAULT` (`false`) ou `LOCKDOWN_VPN_DEFAULT` (`false`), ou fazer fallback silencioso se `addAllowedApplication()` falhar (deve abortar e entrar em `UNSUPPORTED_DEVICE`).
- **Os `127` pacotes protegidos + `8` prefixos** (`com.android.`, `com.google.android.`, `android.`, `com.newlauncher.`, `com.tvguard.`, `com.amazon.`, `com.apple.atve.`, `com.xiaomi.mitv.`) **JAMAIS** entram na VPN — comparação sempre **case-insensitive**. O backend bloqueia tentativas com **HTTP `422` (`PROTECTED_APP_FORBIDDEN_IN_VPN`)**.
- **Downloads de APKs, banners, telemetria, `/device/config`, `/device/heartbeat`, `/device/clean-report`, `/device/diagnostics-report`, `/device/speedtest-chunk`, `/device/help-request`, `/device/remote-assist/*` e `/api/v1/ws/remote-assist/device/*` NUNCA passam pela VPN** (`DirectNetworkHttpClient` com `NOT_VPN` + `openDirectTcpSocket`, e URLs diretas via Cloudflare R2).
- **Fallback direto seguro (`v4.4.0`) + Detecção de Bloqueio ISP DNS vs DoH & Escudo DNS (`v5.0.0`):** quando um app de TV (ex.: UniTV via `quick-upload`) não possui `diagnostic_endpoints` cadastrados, `ExternalAppDiagnosticProbe` / `SocketHttpNetworkProbe` e `vpn/policy.ts` executam sonda direta segura (`DNS + HEAD https://nossacidade.site/api/v1/health`) retornando `DIRECT_OK` — eliminando falhas `NO_AUTHORIZED_ENDPOINTS` sem ativar VPN. Na `v5.0.0`, `DnsComparisonAnalyzer` detecta automaticamente bloqueio de operadora comparando DNS local vs DoH (sinkhole/NXDOMAIN) e TLS/SNI reset (confirmando `nossacidade.site` OK, zero falso positivo GeoDNS/fallback), reportando `isp_block_probe` no Raio-X; com **Escudo DNS (`dns_shield_enabled`)** ativo, `/device/vpn/session/start` entrega exclusivamente `dns_v4 = 10.90.1.1`, `dns_v4_secondary = null` e `dns_v6 = null`. O `policy.ts` também aceita múltiplos `trusted_cert_sha256s` na reconciliação do app de TV.
- **8 Guardiões obrigatórios (`SelectiveVpnGuard.kt`):** app TV autorizado presente, instalado, certificado SHA-256 (v3 → v2 → v1) compatível, licença válida (com `ServerSyncedClockProvider` + tolerância ±5 min para TV Boxes sem bateria CMOS), assinatura HMAC-SHA256 da política válida, pacote fora dos 127 protegidos/8 prefixos, `addAllowedApplication` bem-sucedido, firmware compatível (API 23+ para `libwg-go.so`, sem `sharedUserId` compartilhado e sem conflito com VPN de terceiros).
- **NewLauncher Fire VPN (`android/firestick-vpn/` — `v1.0.0`, `FIRESTICK_VPN_ONLY`):** 3º app oficial exclusivo para **Amazon Fire TV Stick** (Fire OS 6, 7 e 8) que **NÃO** declara `CATEGORY_HOME`, `BIND_DEVICE_ADMIN`, `BIND_ACCESSIBILITY_SERVICE`, `SYSTEM_ALERT_WINDOW` nem `PACKAGE_USAGE_STATS` (jamais tenta substituir a tela inicial da Amazon). Reutiliza integralmente `:smart-vpn-core`, exigindo obrigatoriamente código de 6 dígitos (`POST /api/v1/device/enroll` ou aliases `/api/v1/enrollment/activate-code` / `/api/v1/enrollment/enroll`) e licença `ACTIVE`. Opera no modo padrão **`AUTO_ON_BLOCK`** (guardião silencioso 24h que só liga o túnel seletivo ao detectar bloqueio da operadora) ou opcional **`FIXED_24H`** (`persistentFixedMode` seletivo apenas no app de TV autorizado, preservando sempre os `127` apps + `8` prefixos fora da VPN e corte imediato se a licença vencer/suspender/revogar).

### 2.3. P0 Sincronismo de Contagens & Contratos de Segurança (Fonte Única da Verdade)
Ao alterar qualquer lista em `contracts/security-policy.json`, **sincronize obrigatoriamente** todos os espelhos abaixo e rode as suítes de contrato:
1. `contracts/security-policy.json` (`schema_version: "2.3.0"`, `on_device_cleaner_policy.policy_version: "4.1.0"`)
2. `backend/src/config/security-policy.ts`
3. `backend/migrations/003_seed_protected_apps.sql`
4. `android/smart-vpn-core/src/main/java/com/newlauncher/smartvpn/policy/ProtectedAppsPolicy.kt`
5. `android/app/src/main/java/com/newlauncher/tv/cleaner/DeviceCleanerPolicy.kt`
6. `web/src/security/protectedApps.ts`

**Contagens exatas verificadas no código real (`v5.1.0`):**
- `never_route_through_vpn_packages`: **`127`** pacotes
- `never_route_prefixes`: **`8`** prefixos
- `vpn_mandatory_preconditions`: **`8`** pré-condições
- `smart_connection_states`: **`18`** estados
- `remote_commands` (`PREDEFINED_REMOTE_COMMANDS`): **`27`** comandos *(inclui `#21 COLLECT_DIAGNOSTICS` da v4.4.0 + `#22 START_REMOTE_ASSIST`, `#23 STOP_REMOTE_ASSIST`, `#24 CLEAR_TV_APP_CACHE`, `#25 QUARANTINE_APPS`, `#26 SET_DNS_SHIELD`, `#27 OPEN_ACCESSIBILITY_GUIDE` da v5.0.0)*
- `firmware_protected_anti_brick_packages`: **`97`** pacotes (imutável, nunca sobrescrita por política remota)
- `firmware_protected_anti_brick_prefixes`: **`31`** prefixos OEM/SoC/Smart TV (sem `com.google.android.`, `com.amazon.`, `com.rockchip.` ou `com.softwinner.` abertos)
- `safe_client_whitelist_packages` (`DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES`): **`72`** pacotes
- `known_malware_and_risk_packages` (`DEFAULT_KNOWN_RISK_PACKAGES`): **`90`** assinaturas (`43` base + `42` v4.3.2 + `5` parasitas Rockchip/AirPlay/FlyMarket da v4.3.3: `com.charon.rocketfly`, `com.simple.appstore.flymarket`, `com.waxrain.airplaydmr`, `com.rockchips.mediacenter`, `com.rockchips.dlna`)
- `known_risk_prefixes` (`DEFAULT_KNOWN_RISK_PREFIXES`): **`46`** prefixos
- `high_risk_permissions` (`DEFAULT_HIGH_RISK_PERMISSIONS`): **`13`** permissões
- `CORE_PRESERVED_CLIENT_APPS` (`DeviceCleanerPolicy.kt`): **`17`** pacotes essenciais (UniTV, família YouTube/SmartTube, Netflix e plataforma NewLauncher/TVGuard) — usados em `isProtectedFromCleanerRemovalList()` (v4.3.4) para ocultar/proteger os apps essenciais no modal `DeviceCleanerDialog` enquanto todos os demais apps de usuário extras/pesados/vírus vêm **pré-marcados** para remoção em 1 clique.

### 2.4. P0 Banco PostgreSQL 16, Multi-Tenant e `FORCE ROW LEVEL SECURITY`
- **39 tabelas** totais (PG16 `backend/migrations/001`..`011` espelhadas 1:1 no SQLite em `backend/src/db/sqlite-schema.ts` + `backend/src/db/migrate.ts`). A migration `011_firevpn_device_type.sql` adiciona **0 novas tabelas**, incluindo em `devices` as colunas `device_type` (`TV_BOX_LAUNCHER|FIRESTICK_VPN_ONLY`), `vpn_operation_mode` (`AUTO_ON_BLOCK|FIXED_24H`), índice composto `idx_devices_tenant_device_type` e `platform_monetization_settings.firevpn_downloader_code`.
- **32 tabelas com `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`** (22 no `FOREACH` da `002`, `applications`, `alerts`, `security_events`, `pix_payments`, `reseller_upgrade_orders`, `reseller_quota_ledger`, `ai_usage_logs`, `device_diagnostic_snapshots` da `008`, `remote_assist_sessions` da `009` e `device_help_requests` da `010` — todas PKs/FKs `TEXT`, ZERO `UUID`). A migration `010_v510_help_requests_and_downloader.sql` também adiciona `downloader_short_code TEXT` em `platform_monetization_settings`, e a `011` adiciona `firevpn_downloader_code TEXT`.
- **Acesso Remoto Visual 100% RAM-only com WebSocket RFC 6455 + Fallback HTTPS (`v5.0.0`–`v5.1.0`):** `RemoteAssistHub` (`backend/src/modules/remote-assist/hub.ts`) + `ws-server.ts` (RFC 6455 puro zero-deps) mantêm frames JPEG (`<= 512 KB`, validação magic bytes `FF D8 FF`, backpressure `1 MB`) exclusivamente em RAM (`Map`, zero gravação em disco/R2/DB), com ticket one-time TTL `30s` (`POST .../ws-ticket`, validação `Origin`, zero JWT na URL) para operador (`/api/v1/ws/remote-assist/operator/:sessionId`), dupla auth `Bearer` + `X-Assist-Token` (`timingSafeEqualHex`) para TV Box (`/api/v1/ws/remote-assist/device/:sessionId`), interoperabilidade total WS ↔ HTTPS sem duplicação de inputs, sigilo absoluto em `INPUT_TEXT` (loga apenas `text_length`), close code `4410` no encerramento, tetos `20` globais / `3` por tenant / `1` por device e rate-limit dedicado `1800/min`.
- `parseJsonSafe()` (`backend/src/db/types.ts`) aceita tanto objetos `JSONB` (PG16) quanto strings JSON (SQLite), garantindo portabilidade para `devices.visual_override`, `devices.quarantined_packages_json`, `devices.storage_top_apps_json` e `device_diagnostic_snapshots.{payload_json,summary_json}`.
- **Hardening de upload de imagens (`v4.4.0`):** `POST /api/v1/partner/assets` e `POST /api/v1/master/assets` impõem limite rígido de **4 MB** (`IMAGE_TOO_LARGE`), validação real de **magic bytes** PNG/JPEG/WebP (`INVALID_IMAGE_MAGIC_BYTES`), bloqueio SVG XSS e rate-limit `30/min/tenant`.
- **Logs estruturados (`v4.4.0`):** `backend/src/shared/logger.ts` emite logs estruturados JSON sem jamais vazar segredos/tokens; no Android, `DiagnosticEventLog.kt` mantém ring buffer sanitizado (30 eventos) em `nl_diag_events.jsonl`.
- Toda nova tabela de revendedor **deve** ter `tenant_id TEXT NOT NULL`, índice composto liderado por `tenant_id`, `ENABLE` + `FORCE ROW LEVEL SECURITY` e política usando `nl_is_super_admin()` / `nl_current_tenant_id()`.
- No código do backend (`PostgresAdapter`), o contexto RLS é propagado por `AsyncLocalStorage` (`runWithRlsContext` / `setCurrentRlsContext`). Rotas públicas ou fluxos administrativos que consultam tabelas com `FORCE RLS` fora de sessão autenticada devem envolver explicitamente `runWithRlsContext({ role: 'super_admin', tenantId: null }, ...)`.
- `tenant_id` em rotas `/api/v1/partner/*` vem **exclusivamente do JWT validado**. Acesso cross-tenant de revendedor **sempre** retorna **HTTP `404`** (via `findTenantResourceOr404`) e grava `CROSS_TENANT_ACCESS_ATTEMPT` em `security_events`.
- **SQL portável PG16 + SQLite:** nunca usar `enabled = 1` em SQL (quebra `BOOLEAN` no PG16) — usar sempre placeholder `?` com booleano JS (`true`/`false`), `toIsoStringSafe()` ao serializar timestamps retornados pelo `pg` (`Date` vs `string`), e `Math.round()` para colunas `INTEGER`.
- **Produção segura:** `SEED_ENABLED=false` e **`SEED_DEMO_RESELLERS=false`** por padrão em `NODE_ENV=production` (`backend/src/config/env.ts` aplica fail-fast contra segredos default ou `< 32` caracteres e variáveis R2 ausentes quando `STORAGE_DRIVER=r2`).

### 2.5. P0 Infraestrutura Coexistente na Hostinger KVM4 (`infra/hostinger-coexist/`)
A produção roda na Hostinger KVM4 coexistindo com serviços pré-existentes (`easypanel`, `easypanel-traefik`, `ids-app`, `helena-automation`, `eliving-homolog`, `tvguard-server` e interface WireGuard `wg0` na porta `51820/UDP`).
- **JAMAIS executar `nft flush ruleset`!** O firewall do NewLauncher vive exclusivamente em **`table inet newlauncher_wg`** (`infra/hostinger-coexist/newlauncher-wg.nft`), isolado de `table inet tvguard`, Docker e EasyPanel.
- **JAMAIS tocar** em `/etc/easypanel/traefik/config/main.yaml`, `tvguard-vpn.yaml`, `wg0` ou portas `80`, `443`, `8080`, `8081`, `51820`.
- O NewLauncher usa **`5` containers** em `infra/hostinger-coexist/docker-compose.hostinger.yml`:
  - Traefik hot-reload dedicado: `/etc/easypanel/traefik/config/newlauncher.yaml` (`nossacidade.site` + `www.nossacidade.site` → apex + coexistência `newlauncher.d9v63q.easypanel.host`);
  - `newlauncher-postgres` (`postgres:16-alpine`), `newlauncher-backend` (`127.0.0.1:3333` e `172.18.0.1:3333`, inclui `DOWNLOADER_SHORT_CODE`, `FIRE_VPN_APK_DOWNLOAD_URL` e `FIRE_VPN_DOWNLOADER_CODE`), `newlauncher-web` (`127.0.0.1:3334` e `172.18.0.1:3334`, com redirects `/tv`, `/apk`, `/pix-apk` e `/firevpn-apk`);
  - WireGuard isolado **`wg1`** na porta **`51821/UDP`** (`10.90.1.0/24`, `fd90:4e4c:1::/64`), `newlauncher-wg-agent` em `127.0.0.1:9108` (`NL_SYNC_INTERVAL_SECONDS=2`, `NL_WG_PEER_MAX_MBPS=25`, `NL_SYNC_NFTABLES=false` no modo coexist);
  - **Escudo DNS Anti-Malware (`newlauncher-dns-shield` — `v5.0.0`):** `alpine:3.21` + `dnsmasq` escutando exclusivamente em `wg1` `10.90.1.1:5353` e `127.0.0.1:5353` (`network_mode: host`, `read_only: true`, `tmpfs: [/tmp]`, `cap_drop: [ALL]`, `no-new-privileges:true`, **45 domínios / 90 regras** IPv4 `0.0.0.0` + IPv6 `::` contra droppers FOTA, BadBox/Vo1d e adware de TV Box, zero falso positivo), com redirect `nftables` (`dstnat` porta `53` → `:5353` somente para `wg1 10.90.1.0/24 → 10.90.1.1`) 100% isolado em **`table inet newlauncher_wg`** (jamais toca `:53` do host nem `wg0`/`tvguard`);
  - Storage **Cloudflare R2** (`STORAGE_DRIVER=r2`, base pública `https://media.nossacidade.site/releases/...`, egress zero).
- **ARMADILHA DO BIND-MOUNT DO NGINX:** `docker-compose.hostinger.yml` monta arquivo único `./nginx.hostinger.conf:/etc/nginx/nginx.conf:ro`. Sempre que editar `nginx.hostinger.conf` em produção (ex.: ao subir nova versão de APK nos redirects `/tv`, `/apk`, `/pix-apk` ou `/firevpn-apk`), execute **`docker compose --env-file /etc/newlauncher/newlauncher.env -f infra/hostinger-coexist/docker-compose.hostinger.yml up -d --force-recreate web`** (um `reload` ou `restart` simples pode manter o inode antigo!).

### 2.6. P0 IA GPT-6 Luna (`backend/src/modules/ai/service.ts` e `monetization.ts`)
- Modelo padrão: **`gpt-6-luna`** (OpenAI) ou **`openai/gpt-6-luna`** (OpenRouter).
- **Regra crítica de payload:** `usesReasoningOrNextGenOpenAiParams(model)` identifica `gpt-5*`, `gpt-6*`, `o1*`, `o3*`, `o4*`. Para esses modelos, `buildAiChatPayload()` envia **`max_completion_tokens`** e **NÃO envia `temperature`** nem `max_tokens` (enviar `temperature` causa erro HTTP 400 na API). Nunca contorne `buildAiChatPayload()`.
- Transcrição de áudio (`POST /api/v1/partner/ai/transcribe`) só funciona com `ai_provider = 'openai'` (`gpt-4o-mini-transcribe` com fallback `whisper-1`).

### 2.7. P0 Segredos, Keystore Oficial e Higiene Git
- **JAMAIS** escrever, logar ou commitar senhas, tokens, chaves privadas, `keystore/`, `.env`, `.jks`, `.pass`, chaves de API OpenAI/OpenRouter ou credenciais Cloudflare R2 em nenhum arquivo versionado (incluindo `.md`).
- **Keystore oficial de produção (não versionada):** `keystore/prod/newlauncher-release.jks` (com metadados locais em `keystore/prod/keystore.env`). Todo APK oficial de produção (`newlauncher-tv`, `newlauncher-pix` e `newlauncher-firevpn`) deve ser assinado com a keystore oficial para preservar upgrade in-place (mesma assinatura SHA-256 `f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87`) e ter seu hash registrado em `releases/SHA256SUMS.txt`.

---

## 3. URLs Oficiais de Produção e Artefatos Atuais

| Rota / Recurso | Destino Real (`nginx.hostinger.conf` / `App.tsx`) | Versão / SHA-256 Atual |
|---|---|---|
| `https://nossacidade.site/` | Site comercial (Landing) | SPA Vite (`web/`) |
| `https://nossacidade.site/login` | Login / Auto-cadastro Trial (`2h` / `5` clientes) | SPA Vite (`web/`) |
| `https://nossacidade.site/master/*` | Painel Master (`19` módulos `super_admin`) | SPA Vite (`web/`) |
| `https://nossacidade.site/partner/*` | Painel Partner (`11` módulos, incl. `/partner/pix`) | SPA Vite (`web/`) |
| `https://nossacidade.site/:slug` | Vitrine pública White-Label do revendedor | `GET /api/v1/public/resellers/:slug` |
| `https://nossacidade.site/b/:codigo` | Download curto rastreado por cliente (registra IP → 302 R2) | Proxy → `GET /api/v1/public/dl/:codigo` |
| `https://nossacidade.site/tv` e `/apk` | Redirect `302` (`Cache-Control: no-store`) para Cloudflare R2 | **`newlauncher-tv-v5.1.0-release.apk`** (`7.541.335 B`, `versionCode 50100`, SHA-256 `7da915a51c149016e02be75fdb7aebdff3fcf4ba09b2598555032a48405b1c76`, `v1+v2+v3` cert `f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87`) |
| `https://nossacidade.site/pix` | Página de download do app NewLauncher PIX | `PixAppDownloadPage` (`web/`) |
| `https://nossacidade.site/pix-apk` | Redirect `302` (`Cache-Control: no-store`) para Cloudflare R2 | `newlauncher-pix-v1.0.1-release.apk` (`versionCode 10001`, SHA-256 `73205e907f4da95ebba8b585460071fb201f7f1ba6ad7308ea0035f84ea6a9da`) |
| `https://nossacidade.site/firevpn` | Página pública de download e guia Fire TV Stick do app **NewLauncher Fire VPN** | `FireVpnDownloadPage` (`web/` + `GET /api/v1/public/firevpn-info`) |
| `https://nossacidade.site/firevpn-apk` | Redirect `302` (`Cache-Control: no-store`) para Cloudflare R2 (`GET|HEAD /api/v1/public/firevpn/download`) | **`newlauncher-firevpn-v1.0.0-release.apk`** (`15.094.770 B`, `versionCode 10000`, APK SHA-256 `4ed8166be9c68a3f42298e766f88a7627a2d15c6ddfdde5315d20a77dfea5150`, `v1+v2+v3` cert `f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87`) |

---

## 4. Comandos Reais de Build e Testes por Workspace

> **Ambiente Windows (PowerShell 5.1):** use `;` (não `&&`) e verifique `$LASTEXITCODE`.

### 4.1. Backend (`backend/` — `106/106` testes em `18` suítes)
Requer Node.js `>= 22.0.0` (testado em Node `26`).
```powershell
cd d:\dev-2027\vpn\newlauncher\backend
npm run typecheck
npm run build
npm test
```

### 4.2. Web (`web/` — `120/120` testes em `20` suítes)
Requer Node.js `>= 22.0.0`.
```powershell
cd d:\dev-2027\vpn\newlauncher\web
npm run typecheck
npm test
npm run build
```

### 4.3. Android (`android/` — inclui `:smart-vpn-core`, `:firestick-vpn`, `:app` e `:pix-app` — `218/218` testes em `34` suítes)
> **ALERTA CRÍTICO DE JDK:** o Gradle **`8.9`** (`android/gradle/wrapper/gradle-wrapper.properties`) **exige JDK 21** (ou JDK 17; **FALHA com JDK 25**, incluindo o JBR 25 embutido em versões recentes do Android Studio!). Defina **`JAVA_HOME`** explicitamente para **JDK 21** antes de invocar `gradlew.bat`.

```powershell
cd d:\dev-2027\vpn\newlauncher\android
$env:JAVA_HOME = "C:\caminho\para\jdk-21"
$env:Path = "$env:JAVA_HOME\bin;$env:Path"

# Rodar todos os testes unitários (smart-vpn-core 85 + firestick-vpn 8 + app 98 + pix-app 27 = 218/218)
.\gradlew.bat :smart-vpn-core:testReleaseUnitTest :firestick-vpn:testReleaseUnitTest :app:testReleaseUnitTest :pix-app:testReleaseUnitTest --no-daemon

# Compilar APKs release (depois alinhar/assinar com zipalign + apksigner usando keystore/prod/newlauncher-release.jks)
.\gradlew.bat :app:assembleRelease :firestick-vpn:assembleRelease :pix-app:assembleRelease --no-daemon
```

### 4.4. Instalador Windows (`installer/`)
Requer Python `3.12+` (zero dependências externas de runtime). **Obrigatório definir `PYTHONPATH=src`** antes de rodar os testes:
```powershell
cd d:\dev-2027\vpn\newlauncher\installer
$env:PYTHONPATH = "src"

# Com pytest (se instalado no Python ativo):
python -m pytest -v

# Ou com unittest nativo (funciona inclusive dentro de .venv sem pytest):
python -m unittest discover -s tests -v
```
> **Defaults canônicos em `installer/src/newlauncher_installer/workflow.py`:** `DEFAULT_API_BASE_URL = "https://nossacidade.site"` e `DEFAULT_NEWLAUNCHER_APK_CANDIDATES` prioriza `releases/newlauncher-tv-v5.1.0-release.apk` (com fallback retrocompatível para `v5.0.0`, `v4.4.0`, `v4.3.5` e versões anteriores); `--api-url` e `--newlauncher-apk` continuam disponíveis para sobrescrita em campo.

### 4.5. Agente WireGuard (`infra/wireguard-vps/wg-agent/`)
Requer Node.js `>= 22.18.0` (executa TypeScript nativamente via type stripping):
```powershell
cd d:\dev-2027\vpn\newlauncher\infra\wireguard-vps\wg-agent
npm test
```

---

## 5. Checklist Rápido Antes de Publicar Nova Release de APK

1. Atualizar `versionCode` e `versionName` em `android/app/build.gradle.kts`, `android/firestick-vpn/build.gradle.kts` ou `android/pix-app/build.gradle.kts`.
2. Rodar testes unitários com **JDK 21** (`--no-daemon`) e gerar `assembleRelease`.
3. Alinhar com `zipalign -p 4` e assinar com `apksigner sign` usando a keystore oficial em `keystore/prod/newlauncher-release.jks` (`v1+v2+v3`), validar com `apksigner verify --verbose`.
4. Atualizar `releases/SHA256SUMS.txt` (e `newlauncher-pix-v*-SHA256.txt` quando for o app PIX).
5. Fazer upload do APK para o bucket Cloudflare R2 (`media.nossacidade.site/releases/...`).
6. Atualizar os redirects `/tv`, `/apk`, `/pix-apk` ou `/firevpn-apk` em `infra/hostinger-coexist/nginx.hostinger.conf` e `infra/nginx/newlauncher.conf` (e `LAUNCHER_APK_DOWNLOAD_URL`, `PIX_APP_APK_DOWNLOAD_URL` ou `FIRE_VPN_APK_DOWNLOAD_URL` no `.env` de produção se definidos).
7. Aplicar na VPS recriando o container `web` por causa do bind-mount: `docker compose --env-file /etc/newlauncher/newlauncher.env -f infra/hostinger-coexist/docker-compose.hostinger.yml up -d --force-recreate web`.
8. Validar `curl -I https://nossacidade.site/tv` (ou `/pix-apk` / `/firevpn-apk`) confirmando `HTTP 302` para o novo artefato e `GET /api/v1/health`.

---

## 6. Referências Rápidas no Repositório

- Contratos: [contracts/security-policy.json](contracts/security-policy.json), [contracts/api-contract.md](contracts/api-contract.md), [contracts/database-entities.md](contracts/database-entities.md)
- Arquitetura e segurança: [docs/MANUAL_TECNICO.md](docs/MANUAL_TECNICO.md), [docs/RELATORIO_SEGURANCA.md](docs/RELATORIO_SEGURANCA.md), [docs/PESQUISA-VPN-APPS-OFICIAIS-E-VIRUS-TVBOX-MULTIMARCA.md](docs/PESQUISA-VPN-APPS-OFICIAIS-E-VIRUS-TVBOX-MULTIMARCA.md)
- Operação e infra: [infra/README.md](infra/README.md), [docs/IMPLANTACAO.md](docs/IMPLANTACAO.md), [docs/PROCEDIMENTOS_RECUPERACAO.md](docs/PROCEDIMENTOS_RECUPERACAO.md)
- Manuais de campo e uso: [docs/MANUAL_REVENDEDOR.md](docs/MANUAL_REVENDEDOR.md), [docs/MANUAL_INSTALACAO_SIMPLIFICADO.md](docs/MANUAL_INSTALACAO_SIMPLIFICADO.md), [installer/README.md](installer/README.md)
