# Relatório de Análise de Segurança — NewLauncher v5.1.0

**Versão de referência:** NewLauncher TV **`v5.1.0`** (`versionCode 50100`) · NewLauncher PIX **`v1.0.1`** · `contracts/security-policy.json` **`2.3.0`** · Cleaner Policy **`4.1.0`**  
**Escopo:** Auditoria técnica dos controles de segurança reais implementados em `contracts/`, `backend/`, `web/`, `infra/`, `infra/hostinger-coexist/`, `installer/`, `android/smart-vpn-core/`, `android/app/` e `android/pix-app/`.

---

## 1. Isolamento Multi-Tenant em Profundidade (PostgreSQL 16 + `FORCE RLS`)

O isolamento entre revendedores é aplicado em **três camadas independentes**:

1. **Identidade Exclusiva do JWT (`backend/src/modules/auth/guard.ts`):** em todas as rotas `/api/v1/partner/*`, `tenant_id` é extraído unicamente do JWT validado — nunca de body, query ou headers do cliente.
2. **Anti-Enumeração (`findTenantResourceOr404`):** toda tentativa de um revendedor consultar, alterar ou vincular recurso de outro `tenant_id` retorna estritamente **HTTP `404`** (nunca `403`) e registra `CROSS_TENANT_ACCESS_ATTEMPT` em `security_events`.
3. **PostgreSQL 16 com `FORCE ROW LEVEL SECURITY` (`002`, `004`, `005`, `008`, `009`, `010` + `backend/src/db/adapter.ts`):**
   - **32 das 39 tabelas** (`22` multi-tenant base + `3` híbridas `applications`/`alerts`/`security_events` + `pix_payments` + `reseller_upgrade_orders` + `reseller_quota_ledger` + `ai_usage_logs` + `device_diagnostic_snapshots` + `remote_assist_sessions` + **`device_help_requests`**) possuem `ENABLE ROW LEVEL SECURITY` **e** `FORCE ROW LEVEL SECURITY`, impedindo bypass inclusive pelo owner do schema (todas PKs/FKs `TEXT`, ZERO tipo `UUID`).
   - `PostgresAdapter` propaga `SET LOCAL app.current_role` e `SET LOCAL app.current_tenant_id` por `AsyncLocalStorage` (`runWithRlsContext` / `setCurrentRlsContext`), alimentando `nl_is_super_admin()` e `nl_current_tenant_id()`.
4. **RBAC rigoroso:** `requireMaster` bloqueia não-`super_admin` gravando `MASTER_PANEL_PRIVILEGE_ESCALATION_ATTEMPT`; `requirePartnerOwner` restringe operações comerciais/financeiras, créditos, licenças, White Label, APKs e troca de app TV ao `reseller_owner`.

---

## 2. Regra Absoluta Anti-VPN-Global e os 127 Aplicativos Protegidos

### 2.1. Os 127 Pacotes Protegidos + 8 Prefixos Imutáveis (`schema_version: 2.3.0`)
Sincronizados entre `contracts/security-policy.json`, `backend/migrations/003_seed_protected_apps.sql`, `backend/src/config/security-policy.ts`, `android/smart-vpn-core/.../ProtectedAppsPolicy.kt` e `web/src/security/protectedApps.ts`, com comparação **case-insensitive** em todas as camadas:

- **8 Prefixos Imutáveis Proibidos na VPN:** `com.android.`, `com.google.android.`, `android.`, `com.newlauncher.`, `com.tvguard.`, `com.amazon.`, `com.apple.atve.`, `com.xiaomi.mitv.`
- **127 Pacotes Imutáveis Proibidos na VPN:**
  - *Streaming Vídeo Global, YouTube/SmartTube, Fire TV & Players (35)*
  - *Streaming & TV por Assinatura no Brasil (17)*
  - *Streaming de Áudio (10)*
  - *Bancos Brasileiros, Carteiras Digitais & Gov.br — Antifraude (12)*
  - *Navegadores, Downloaders & Transferência Local — Anti-Proxy Aberto (16)*
  - *Ecossistema Google, Amazon, Xiaomi, Lojas & Sistema Android (30)*
  - *Plataforma Própria NewLauncher / TVGuard (7)*

### 2.2. Enforcement no Backend (`HTTP 422`)
`enforceVpnPackageAllowed()` (`backend/src/modules/vpn/policy.ts`) intercepta criação/upload de aplicativos (incluindo `quick-upload`), entitlements, políticas VPN e início de sessão (`/api/v1/device/vpn/session/start`). Qualquer violação grava `PROTECTED_APP_VPN_VIOLATION` (`CRITICAL`) em `security_events`, gera alerta `VPN_POLICY_VIOLATION` e retorna **HTTP `422` (`PROTECTED_APP_FORBIDDEN_IN_VPN`)**.

### 2.3. As 8 Pré-Condições Obrigatórias Anti-VPN-Global (`SelectiveVpnGuard.kt`)
Nenhuma chamada a `VpnService.Builder.establish()` ocorre sem aprovação integral dos **8 Guardiões** + barreira anti-conflito:

| # | Pré-Condição (Guardião) | Falha Resultante |
|---|---|---|
| 0 | Nenhuma outra VPN do proprietário ativa (`AndroidThirdPartyVpnDetector`, ignorando o próprio processo `:vpn`) | `POLICY_RESTRICTED` (`THIRD_PARTY_VPN_CONFLICT_AVOIDED`) |
| 1 | Existe ao menos 1 aplicativo comercial de TV com `vpnAuthorized == true` na política | `POLICY_RESTRICTED` (`AUTHORIZED_TV_APP_ABSENT`) |
| 2 | Aplicativo autorizado efetivamente instalado (`PackageInspector.isPackageInstalled`) | `POLICY_RESTRICTED` (`AUTHORIZED_TV_APP_NOT_INSTALLED`) |
| 3 | Certificado de assinatura SHA-256 (suporte `APK v3 → v2 → v1` e `signingCertificateHistory`) compatível com a política | `POLICY_RESTRICTED` (`SIGNING_CERTIFICATE_MISMATCH`) |
| 4 | Licença do dispositivo válida (usando `ServerSyncedClockProvider` com tolerância ±5 min para TV Boxes sem CMOS) | `POLICY_RESTRICTED` (`VPN_DENIED_INVALID_LICENSE`) |
| 5 | Política íntegra, não expirada, não revogada e com assinatura HMAC-SHA256 válida | `POLICY_RESTRICTED` (`INVALID_VPN_POLICY_SIGNATURE`) |
| 6 | Pacote na allowlist positiva estrita e ausente dos **127 apps + 8 prefixos protegidos** | `POLICY_RESTRICTED` (`PROTECTED_APP_VPN_ATTEMPT`) |
| 7 | `VpnService.Builder.addAllowedApplication(pkg)` retornou sucesso para >= 1 pacote, **zero** uso de `addDisallowedApplication()`, **zero** fallback para allowlist vazia | `UNSUPPORTED_DEVICE` / `POLICY_RESTRICTED` (`establish()` abortado) |
| 8 | Firmware suporta `VpnService` seletivo (**API 23+** para `libwg-go.so`) **e** nenhum pacote não autorizado compartilha `sharedUserId` | `UNSUPPORTED_DEVICE` (`SHARED_UID_LEAK_BLOCKED`) |

### 2.4. Garantias Estruturais Android
- `ALWAYS_ON_VPN_DEFAULT = false`, `LOCKDOWN_VPN_DEFAULT = false` e `android.net.VpnService.SUPPORTS_ALWAYS_ON = false` no processo isolado `:vpn`.
- IPC multi-processo (`:vpn` ↔ `:app`) protegido por permissão `android:protectionLevel="signature"` (`${applicationId}.permission.SMART_VPN_IPC`) + fila serializada `wgExecutor` + teardown autônomo local em `onRevoke`/`onLost`/remoção do app.

---

## 3. Regra Crítica P0 de Segurança no Device Owner (`v4.3.5+` — preservado na `v5.1.0`)

Em `android/app/src/main/java/com/newlauncher/tv/NewLauncherDeviceAdminReceiver.kt` (`applyDeviceOwnerShield()` — incluindo ativação via Provisionamento QR Code Android Enterprise `v5.0.0+`):
- **Proibição absoluta de bloqueio de atualizações de apps de TV:** **JAMAIS** aplica `UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES`, `UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY`, `UserManager.DISALLOW_INSTALL_APPS`, `UserManager.DISALLOW_UNINSTALL_APPS` nem `UserManager.DISALLOW_APPS_CONTROL`.
- **Limpeza ativa de restrições legadas (`<= v4.3.4`):** chama `clearUserRestriction(...)` para todas essas chaves e, em Android `< 8.0`, habilita `Settings.Secure.INSTALL_NON_MARKET_APPS = "1"`.
- **Defesa sem quebrar apps legítimos:** aplica `setUninstallBlocked` apenas no próprio `com.newlauncher.tv`, fixa o NewLauncher como Home padrão, neutraliza droppers conhecidos em `/system` no boot (`v4.3.3`), monitora novas instalações via Escudo em Tempo Real (`ACTION_PACKAGE_ADDED`) e **jamais** bloqueia `com.android.settings` ou `com.android.tv.settings`.

---

## 4. Superfície de Hardening de Rede, Criptografia, Limpador, PIX App e Produção

| Superfície | Controle Real Implementado | Referência no Código |
|---|---|---|
| **Firewall Hostinger Coexistente & DNS Shield (`v5.0.0`)** | Tabela isolada `table inet newlauncher_wg` (protege `3333/3334/9108` na WAN, libera `wg1:51821/UDP`, isola `wg1 <-> wg1` e `wg1 <-> wg0`, aplica `dstnat` `:53 → :5353` apenas em `wg1 10.90.1.0/24 → 10.90.1.1` e dropa `:5353` fora de `lo`/`wg1`). Container `newlauncher-dns-shield` roda `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges`, usuário não-root `dnsmasq` com **45 domínios / 90 regras** anti-malware/FOTA/BadBox/Vo1d. **JAMAIS executa `nft flush ruleset`** | `infra/hostinger-coexist/newlauncher-wg.nft`, `infra/hostinger-coexist/dns-shield/` |
| **Firewall VPS WireGuard Dedicada** | Política `DROP` (`input`/`forward`), bloqueio P2P, bloqueio RFC1918/CGNAT/`169.254.0.0/16`/ULA, bloqueio SMTP/SMB/proxies/BitTorrent/DBs, DNS limitado a `15/s`, `ct count over 64`, sets dinâmicos `@authorized_peers_v4`/`v6` via `nft -f -` | `infra/wireguard-vps/nftables-wg-hardening.conf`, `wg-agent/` |
| **Autenticação, Fail-Fast & Seeds** | `scrypt(N=16384,r=8,p=1)` + salt 24B + `PASSWORD_PEPPER`; lockout 5 falhas; MFA TOTP RFC 6238; fail-fast em `NODE_ENV=production` para segredos default/`< 32` chars e variáveis R2 ausentes; **`SEED_ENABLED=false`** e **`SEED_DEMO_RESELLERS=false`** por padrão em produção | `backend/src/shared/crypto.ts`, `backend/src/config/env.ts` |
| **Comandos Remotos Anti-Replay** | Catálogo fechado de **27 comandos** (`PREDEFINED_REMOTE_COMMANDS`, incluindo `COLLECT_DIAGNOSTICS` e `#22..#27` da `v5.0.0`), validações anti-brick HTTP `422` em `CLEAR_TV_APP_CACHE`/`QUARANTINE_APPS`, chaves HMAC derivadas por `device_id` (`signing_keys`), `nonce` único em banco + `NonceReplayStore` no Android, `toIsoStringSafe` PG16 e verificação fail-closed em tempo constante | `backend/src/modules/commands/routes.ts`, `RemoteCommandExecutor.kt` |
| **Acesso Remoto Visual Consentido + WebSocket RFC 6455 (`v5.0.0`–`v5.1.0`)** | 100% RAM-only (`RemoteAssistHub` `Map`, zero escrita em disco/R2/DB), consentimento humano explícito na TV (`90s`, bloqueio absoluto de auto-clique em `MediaProjection` pela Acessibilidade), **WebSocket RFC 6455 puro zero-deps** (`/api/v1/ws/remote-assist/{operator|device}/:sessionId`, ticket one-time TTL `30s` via `POST .../ws-ticket`, zero JWT na URL, validação `Origin` → `403`, close code `4410`, backpressure `1 MB`, socket TV via `DirectNetworkHttpClient.openDirectTcpSocket` `NOT_VPN` com TLS + `HostnameVerifier` e fallback automático transparente para HTTPS), dupla auth `Bearer` + `X-Assist-Token` (`timingSafeEqualHex`), magic bytes JPEG (`FF D8 FF`), teto `512 KB` (`413`), sigilo absoluto em `INPUT_TEXT` (loga apenas `text_length`), cross-tenant `404` + `CROSS_TENANT_ACCESS_ATTEMPT`, `FORCE RLS` em `remote_assist_sessions`, tetos `20` globais / `3` por tenant / `1` por device e rate-limit `1800/min` | `backend/src/modules/remote-assist/{routes,hub,ws-server}.ts`, `RemoteAssistWsClient.kt`, `RemoteAssistCaptureService.kt`, `AccessibilityAutomationController.kt` |
| **Suporte SOS, Auto-Conserto 5s, Botão Mestre 1-Clique & Kit Downloader (`v5.1.0`)** | `POST /api/v1/device/help-request` (rate-limit `6/min/device`, transporte `NOT_VPN`), tabela `device_help_requests` (`32ª` com `FORCE RLS`, PKs/FKs `TEXT`, isolamento cross-tenant `404` via `findTenantResourceOr404`), `TvAutoRepairEngine` estritamente cache-only (JAMAIS apaga login/dados) respeitando os `127` pacotes + `8` prefixos P0, `one-click-fix` determinístico sem duplicar `PENDING` que pula graciosamente pacotes protegidos na etapa VPN e validação rígida `4–10` dígitos/vazio em `PATCH /api/v1/master/install-kit` | `backend/src/modules/support/routes.ts`, `TvAutoRepairEngine.kt`, `HelpSosDialog.kt`, `WelcomeWizardPolicy.kt` |
| **Acessibilidade Opt-In, Quarentena & QR Provisioning (`v5.0.0`)** | `AccessibilityAutomationController` em `NO_OP` sem tarefa (timeout `30s`, debounce `450ms`, teto `8` cliques), lista negra absoluta bloqueando `Limpar dados`/`Clear storage`/`Borrar datos`/`Factory reset` e `MediaProjection`; `QuarantineGuardPolicy` protege sistema, Settings, NewLauncher, UniTV/YouTube/Netflix, anti-brick e IME; `GET /provisioning-qr` rejeita com `400` qualquer senha Wi-Fi enviada ao servidor (Wi-Fi mesclado 100% client-side) e valida checksum `-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc` | `NewLauncherAccessibilityService.kt`, `QuarantineGuardPolicy.kt`, `ProvisioningExtrasParser.kt`, `backend/src/modules/enrollment/routes.ts` |
| **Dados Protegidos & IA GPT-6 Luna** | `customers.tv_password_enc`, `protected_doc_enc` e `platform_monetization_settings.ai_api_key_enc` criptografados com **AES-256-GCM**; omissão de campos `*_enc` em listagens; máscara de API key (`ai_api_key_mask`); proteção anti-Zip-Bomb `<= 8 MB` no `quick-upload` AXML; SSRF/rate-limit no portal público e webhooks | `backend/src/modules/commercial/`, `ai/service.ts`, `shared/apk-analyzer.ts` |
| **Limpar TV Express (`v4.3.3`–`v5.1.0`) & Raio-X Remoto** | Whitelist anti-brick imutável (**97 pacotes + 31 prefixos OEM**), **72 pacotes safe-client**, **17 essenciais `CORE_PRESERVED_CLIENT_APPS`** ocultos da remoção rápida, **90 assinaturas de malware/risco + 46 prefixos + 13 permissões** + detector zero-root de proxyware SDK, limpeza de APKs vencidos preservando mídia/documentos, Watchdog Auto-Cura e Auto-Conserto 5s estritamente cache-only (nunca apaga dados/login) e persistência de `firmware_compromise_signals` (`FIRMWARE_RISK` + alerta `CRITICAL`); Raio-X Remoto zero-root com `device_diagnostic_snapshots` (`FORCE RLS`), `isp_block_probe` DNS vs DoH, Top 15 Storage, rate-limit `1/60s` em `speedtest-chunk` (cap `1 MB`, `no-store`) e `DiagnosticEventLog` sanitizado (30 eventos); zero `su`/`Runtime.exec`; telemetria estritamente via `NOT_VPN` | `android/app/.../cleaner/`, `DeviceDiagnosticsCollector.kt`, `backend/src/modules/diagnostics/`, `contracts/security-policy.json` |
| **NewLauncher PIX (`v1.0.1`)** | App companheiro dedicado (`minSdk 23`, `targetSdk 35`, `FGS specialUse` Android 15), lista de exclusão universal (`UNIVERSAL_EXCLUDED_PACKAGES` bloqueando WhatsApp, Telegram, SMS, redes sociais), filtro anti-falso-positivo para **44 bancos BR + 2 e-mails** e fila local de retry | `android/pix-app/` |
| **Hardening de Imagens, Anti-XSS, Storage R2 & Logs Estruturados (`v4.4.0`)** | Teto rígido de **4 MB** (`IMAGE_TOO_LARGE`) + validação real de **magic bytes** PNG/JPEG/WebP (`INVALID_IMAGE_MAGIC_BYTES`) + bloqueio de `image/svg+xml` + rate-limit `30/min/tenant` em `POST /api/v1/{partner|master}/assets`; validação cross-tenant (`404`) de todos `*_asset_id` em `devices.visual_override`; `CSP: sandbox` + `nosniff` em `/api/v1/files/:token`; logs estruturados JSON (`backend/src/shared/logger.ts`) sem vazar tokens/segredos; `extractClientIp` só confia em proxy headers com `TRUST_PROXY_HOPS > 0` | `backend/src/modules/files/`, `whitelabel/{routes,override}.ts`, `shared/{http,logger}.ts` |
| **Instalador ADB Windows** | `validate_private_target_host()` bloqueia IPs públicos (`AdbSecurityError`), `validate_android_package_name()` + `shlex.quote()` + bloqueio de `su`/`sudo` | `installer/src/newlauncher_installer/` |
| **Higiene de Segredos e Keystore** | `.gitignore` bloqueia `.env`, `keystore/`, `*.jks`, `*.pass`, `*.key`, `*.pem`, `*.sqlite`; keystore oficial de produção reside exclusivamente fora do Git em `keystore/prod/newlauncher-release.jks` | `.gitignore` |

---

## 5. Marcos Históricos de Auditorias Independentes

Todas as rodadas independentes anteriores (`v2.0` `#134` — 13 bloqueadores + 7 atenções fechados; `v2.1.0` `#160`; `v3.0.0` `#187`; `v3.0.1` `#201`; `v3.1.0` `#212`; `v3.2.0` `#222`) e os ciclos subsequentes de hardening (`2c7a9ea` PG16 FORCE RLS / MFA AOSP / FGS specialUse PIX v1.0.1; `01a598e` hardening PG16/RBAC/pool + `SEED_DEMO_RESELLERS=false`; `1f662dd` liberação P0 de atualizações no Device Owner v4.3.5; `v4.4.0` com `FORCE RLS` na 30ª tabela `device_diagnostic_snapshots`, hardening 4 MB + magic bytes em imagens, validação cross-tenant de `visual_override`, sanitização de logs estruturados e `speedtest-chunk` com rate-limit; `v5.0.0` com `FORCE RLS` na 31ª tabela `remote_assist_sessions`, Acesso Remoto Visual consentido 100% RAM-only + dupla auth `Bearer`/`X-Assist-Token` + sigilo `INPUT_TEXT`, Escudo DNS `newlauncher-dns-shield` `read_only`/`cap_drop: [ALL]` isolado em `table inet newlauncher_wg`, bloqueio de auto-clique em `MediaProjection` e lista negra anti-Factory-Reset na Acessibilidade, bloqueio `400` de senha Wi-Fi no servidor em `/provisioning-qr` e catraca P0 preservada no QR Enterprise; e **`v5.1.0`** com `FORCE RLS` na 32ª tabela `device_help_requests`, WebSocket RFC 6455 puro zero-deps com ticket one-time 30s + validação `Origin` + close code `4410` + `openDirectTcpSocket` `NOT_VPN` + fallback automático HTTPS, CSP `wss:` e blocos `/api/v1/ws/` no Nginx, rate-limit `6/min/device` em `/device/help-request`, `TvAutoRepairEngine` estritamente cache-only e `one-click-fix` respeitando integralmente os 127 pacotes protegidos P0) foram consolidados na base atual com **0 bloqueadores abertos**.

---

## 6. Riscos Residuais Conhecidos e Controles Operacionais

1. **Allowlists no template standalone (`infra/nginx/newlauncher.conf`):** ao implantar em servidor dedicado com Nginx standalone, alterar `default 1` → `default 0` em `$master_admin_allowed` e `$wg_vps_allowed`, preencher `$is_vpn_egress_ip` e criar `./monitoring/scrape_token`.
2. **Assinatura Authenticode no `NewLauncherInstaller.exe`:** o binário Windows sem certificado EV/OV pode sofrer alerta de WDAC/Smart App Control (contorno oficial: `run_installer.bat`).
3. **Firmwares Não Certificados em TV Boxes de Baixo Custo:** nenhum aplicativo sem root pode apagar binários ELF em `/system` (ex.: Vo1d/BADBOX/Keenadu); o NewLauncher detecta e reporta honestamente os sinais em `firmwareCompromiseSignals` orientando troca de ROM ou aparelho certificado.
4. **Backlog de Hardening Futuro:** migração das chaves HMAC simétricas por dispositivo para assinatura assimétrica **Ed25519**.
