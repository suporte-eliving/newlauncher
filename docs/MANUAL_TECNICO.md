# Manual Técnico e Arquitetural — NewLauncher v5.0.0

**Versão de referência:** NewLauncher TV **`v5.0.0`** (`versionCode 50000`) · NewLauncher PIX **`v1.0.1`** (`versionCode 10001`) · `contracts/security-policy.json` **`2.3.0`** · Cleaner Policy **`4.1.0`**  
**Produção oficial:** `https://nossacidade.site` (Hostinger KVM4 coexistente com **5 containers** incl. `newlauncher-dns-shield` + Cloudflare R2 `https://media.nossacidade.site` + coexistência legada `newlauncher.d9v63q.easypanel.host`).  
**Escopo:** Arquitetura real do monorepo `newlauncher/` (`v5.0.0`), os **10 módulos integrados**, schema completo (**38 tabelas** / **31 com `FORCE ROW LEVEL SECURITY`**, migrations `001`..`009`), **183 rotas HTTP (`+ 3` aliases `HEAD` = `186` handlers)** em **18 módulos** (incluindo `remote-assist`), **27 comandos remotos** (incluindo `#22..#27`), **Acesso Remoto Visual consentido 100% RAM-only**, **Escudo DNS Anti-Malware (`newlauncher-dns-shield` na `wg1 10.90.1.1:5353`, 45 domínios / 90 regras)**, **Smart VPN com detecção automática de bloqueio ISP (DNS vs DoH + TLS/SNI reset)**, **Acessibilidade opt-in segura + Quarentena Ativa + Plano B Limpeza Remota Assistida**, **Storage Top 15 + Watchdog Auto-Cura cache-only**, **Provisionamento QR Code Android Enterprise (`-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc`)**, Personalização Visual Individual por TV (`devices.visual_override`), Raio-X Remoto (`device_diagnostic_snapshots` + Fast-Poll `5s` + `speedtest-chunk`), hardening 4 MB + magic bytes no upload de imagem, logs estruturados, **127 apps protegidos + 8 prefixos** fora da VPN, Limpar TV Express (**90 assinaturas / 46 prefixos / 97 anti-brick / 31 prefixos OEM / 72 whitelist / 17 `CORE_PRESERVED_CLIENT_APPS`**), Regra P0 do Device Owner (`v4.3.5+`) e IA **GPT-6 Luna**.

---

## 1. Visão Geral do Monorepo e Produtos Integrados

| # | Produto | Diretório | Stack Real no Código | Papel Arquitetural |
|---|---|---|---|---|
| 1 | **NewLauncher Cloud API** | `backend/` | TypeScript, Node.js `>= 22` (Dockerfile `node:26-alpine`), HTTP nativo (`MiniRouter`), `pg` (PG16) + `node:sqlite` (dev/testes), Cloudflare R2 S3 client | Control plane multi-tenant (`183` rotas HTTP `+ 3` aliases `HEAD` = `186` handlers em `18` módulos incl. `remote-assist`), Acesso Remoto Visual RAM-only, Escudo DNS `10.90.1.1`, Provisionamento QR Code, Personalização Individual `visual_override`, Raio-X Remoto v5 + Fast-Poll `5s` + `speedtest-chunk`, hardening 4 MB + magic bytes, logs estruturados, licenciamento/monetização v4, IA GPT-6 Luna, PIX automático, políticas VPN assinadas e `27` comandos remotos |
| 2 | **Camada de Dados Multi-Tenant** | `backend/migrations/` (`001`..`009`) + `backend/src/db/` | PostgreSQL 16 (`FORCE ROW LEVEL SECURITY`) + espelho SQLite 1:1 | **38 entidades relacionais**, **31 tabelas com `FORCE RLS`**, índices compostos liderados por `tenant_id`, auditoria e eventos de segurança |
| 3 | **Painel Web Master** | `web/src/pages/master/` | React `19.1`, React Router `7.6`, TypeScript `5.8`, Vite `6.3` | Governança global (`super_admin`) com **19 módulos** (incluindo `/master/monetization`, Personalização Individual por TV, Raio-X da TV v5, Acesso Remoto Visual `RemoteAssistModal`, Provisionamento QR `QrProvisioningModal` e espelhos de `applications`) |
| 4 | **Painel Web Partner & Site / Vitrine** | `web/src/pages/partner/`, `landing/`, `ResellerPublicPage.tsx`, `PixAppDownloadPage.tsx` | React `19.1`, TypeScript, Vite `6.3` | Portal do revendedor (**11 módulos**, incluindo `/partner/pix`, `DeviceVisualOverrideModal` com auto-compressão `<canvas>`, `DeviceDiagnosticsModal` v5, `RemoteAssistModal` e `QrProvisioningModal`), site comercial (`/`), vitrine pública White-Label (`/:slug`) e página `/pix` |
| 5 | **NewLauncher TV (Android TV App)** | `android/app/` | Kotlin `2.2.20`, AGP `8.7.3`, Gradle `8.9` (**JDK 21** obrigatório), SDK `21–35`, ViewBinding, Coroutines, Canvas 60 FPS | **`v5.0.0`** (`versionCode 50000`): launcher cinematográfico 16:9, Acessibilidade opt-in segura + Quarentena Ativa + Plano B Limpeza Remota Assistida, Storage Top 15 + Watchdog Auto-Cura cache-only, Acesso Remoto Visual consentido HTTPS RAM-only, Provisionamento QR Code Android Enterprise, personalização individual (cache LRU 16 imagens), Raio-X Remoto (`COLLECT_DIAGNOSTICS`, `speedtest-chunk`, Fast-Poll `5s`, `DiagnosticEventLog`), heartbeat/comandos em background no watchdog, Carrossel PIX/Banners, **Limpar TV Express** (`90` assinaturas, pré-seleção `v4.3.4`, auto-neutralização no boot `v4.3.3`), **Device Owner P0** (nunca bloqueia atualizações de apps de TV) e **27 comandos** |
| 6 | **Smart VPN Core (Biblioteca Android)** | `android/smart-vpn-core/` | Kotlin, `com.wireguard.android:tunnel:1.0.20260102`, processo `:vpn` | Smart Connection Engine (**18 estados**), **8 guardiões**, allowlist positiva estrita (**127 apps + 8 prefixos**), IPC `signature`, `ServerSyncedClockProvider`, reconciliação standby `onScreenOff`/`onScreenOn`, fallback direto seguro sem `NO_AUTHORIZED_ENDPOINTS`, **detecção de bloqueio ISP DNS vs DoH + TLS/SNI reset (`DnsComparisonAnalyzer`)** e resiliência BR (`Keepalive 15s`, Escudo DNS `10.90.1.1` ou DNS duplo `1.1.1.1`/`9.9.9.9`, soft-rebind) |
| 7 | **NewLauncher PIX (Android Companheiro)** | `android/pix-app/` | Kotlin, SDK `23–35`, `FGS specialUse` Android 15, ZXing QR | **`v1.0.1`** (`versionCode 10001`): captura notificações PIX de **44 bancos/carteiras BR + 2 apps de e-mail (Gmail/Outlook)** e confirma pagamentos automaticamente via webhook |
| 8 | **Infraestrutura, Coexistência, DNS Shield & WireGuard** | `infra/` + `infra/hostinger-coexist/` | Docker Compose v2, Traefik, Nginx `1.27.3`, Cloudflare R2, WireGuard (`wg1:51821/UDP`), `dnsmasq` (`newlauncher-dns-shield`), `nftables`, `wg-agent` (Node `>= 22.18`) | Produção coexistente na Hostinger KVM4 (**5 containers**, `table inet newlauncher_wg`, **zero `nft flush ruleset`**), **`newlauncher-dns-shield`** (`10.90.1.1:5353`, `read_only`, `cap_drop: [ALL]`, 45 domínios / 90 regras anti-malware), ciclo `wg-agent` `2s`, shaping `25 Mbps/peer`, backups GFS/R2 |
| 9 | **NewLauncher Installer (Windows)** | `installer/` | Python `3.12+` (zero deps runtime), Tkinter/ttk, CLI, ADB, PyInstaller | **`v3.0.1`**: descoberta LAN/mDNS/USB, pareamento Android 11+, diagnóstico anti-spoof, 15 etapas com `job_state.json`, Device Owner opcional e relatórios HTML/JSON |
| 10 | **NewLauncher Clean (Windows)** | `installer/src/newlauncher_installer/cleaner.py` | Python `3.12+` + ADB não-root | Limpeza segura em 3 modos (`FAST`, `DEEP`, `FACTORY_RESET`) sincronizada com `contracts/security-policy.json` |

---

## 2. Arquitetura de Banco de Dados (38 Tabelas + 31 com `FORCE RLS`)

O banco de produção é **PostgreSQL 16** com **9 migrations idempotentes** (`backend/migrations/001_init_schema.sql` até `009_v500_shield_and_remote_assist.sql`). Em desenvolvimento e testes locais sem Docker, `backend/src/db/adapter.ts` utiliza `node:sqlite` mantendo o mesmo conjunto de **38 tabelas** (`sqlite-schema.ts` + `migrate.ts`).

### 2.1. Isolamento Multi-Tenant em Profundidade
1. **Identidade Exclusiva do JWT (`backend/src/modules/auth/guard.ts`):** `tenant_id` em rotas `/api/v1/partner/*` vem exclusivamente do JWT validado.
2. **Anti-Enumeração (`findTenantResourceOr404`):** acesso cross-tenant de revendedor retorna estritamente **HTTP `404`** e grava `CROSS_TENANT_ACCESS_ATTEMPT` em `security_events` (executando auditoria com `runWithRlsContext({ role: 'super_admin', tenantId: null })`).
3. **PostgreSQL 16 `FORCE ROW LEVEL SECURITY`:** ativo em **31 tabelas**:
   - `22` tabelas estritamente multi-tenant da `002_rls_and_indexes.sql` (`reseller_profiles`, `customers`, `devices`, `device_credentials`, `device_capabilities`, `device_heartbeats`, `enrollment_tokens`, `licenses`, `license_entitlements`, `credit_transactions`, `launcher_profiles`, `branding_assets`, `application_assignments`, `vpn_app_policies`, `vpn_peers`, `vpn_sessions`, `connectivity_events`, `network_diagnostics`, `traffic_metrics`, `installation_jobs`, `update_jobs`, `remote_commands`);
   - `3` tabelas híbridas da `002_rls_and_indexes.sql` (`applications`, `alerts`, `security_events`);
   - `1` tabela da `004_commercial_v3.sql` (`pix_payments`);
   - `3` tabelas da `005_monetization_ai_v4.sql` (`reseller_upgrade_orders`, `reseller_quota_ledger`, `ai_usage_logs`);
   - `1` tabela da `008_device_visual_override_and_diagnostics.sql` (`device_diagnostic_snapshots`);
   - `1` tabela da `009_v500_shield_and_remote_assist.sql` (`remote_assist_sessions`, todas PKs/FKs `TEXT`, política `rls_tenant_isolation_remote_assist_sessions`).
   - As `7` tabelas globais/estruturais restantes são: `tenants`, `users`, `vpn_servers`, `application_versions`, `protected_applications`, `audit_logs` e `platform_monetization_settings`.

*(Consulte o catálogo campo a campo em [../contracts/database-entities.md](../contracts/database-entities.md).)*

---

## 3. API REST (`/api/v1/*` — 183 Rotas HTTP + 3 Aliases `HEAD` = 186 Handlers em 18 Módulos)

Todos os endpoints estão registrados em `backend/src/app.ts` sobre `MiniRouter` nativo (`backend/src/modules/*/routes.ts` + `backend/src/modules/whitelabel/override.ts`):
- `ai` (4), `alerts` (4), `applications` (13), `auth` (8), `cleaner` (3), `commands` (5), `commercial` (21), `diagnostics` (4), `enrollment` (11), `files` (`2` + `1` `HEAD` = `3`), `licensing` (9), `master` (25), `metrics` (4), `partner` (19), `public-portal` (`10` `GET`/`PATCH` + `2` `HEAD` em `/api/v1/public/pix-app/download` e `/pix` = `12`), `remote-assist` (14), `vpn` (6), `whitelabel` (`15` em `routes.ts` + `6` em `override.ts` = `21`) → **total: `183` rotas HTTP (`+ 3` aliases `HEAD` = `186` handlers registrados no `MiniRouter`)**.

*(Consulte o mapa completo de endpoints em [../contracts/api-contract.md](../contracts/api-contract.md).)*

### 3.1. Motor de Monetização Sob Demanda & IA GPT-6 Luna (`v4.0`)
- **`platform_monetization_settings` (`backend/src/modules/commercial/monetization.ts`):** tabela singleton gerenciada pelo Master (`/master/monetization`), definindo `base_plan_price_brl` (`R$ 100` / `100` clientes), 1ª Montagem Completa Grátis (`1` imagem + `1` app + `1ª` config PIX), créditos sob demanda (`1 = R$ 20`, `3 = R$ 50`, `6 = R$ 90`), expansão `+100 clientes = R$ 50`, IA grátis por `7` dias (cap `150`) + `R$ 50/30 dias` (cap `300`), chave PIX Master e webhook `/api/v1/webhooks/pix-master`.
- **IA GPT-6 Luna (`backend/src/modules/ai/service.ts`):**
  - Provedores suportados: `openai` (modelo padrão **`gpt-6-luna`**) e `openrouter` (`openai/gpt-6-luna`), com chave de API criptografada em repouso (`ai_api_key_enc`, AES-256-GCM).
  - **Compatibilidade nativa com modelos Next-Gen (`usesReasoningOrNextGenOpenAiParams` / `buildAiChatPayload`):** para `gpt-5*`, `gpt-6*`, `o1*`, `o3*` e `o4*`, envia **`max_completion_tokens`** e **omite `temperature`** (evitando rejeição HTTP 400).
  - Modos de entrada: `PHOTO` (JPEG/PNG/WEBP até 10 MB, extração em lote de até 100 clientes), `VOICE_TEXT` (até 20.000 chars) e `AUDIO_TRANSCRIBE` (áudio até 25 MB via OpenAI `gpt-4o-mini-transcribe` com fallback `whisper-1`).

### 3.2. Storage Cloudflare R2 & Links Curtos (`v4.1`)
- `PrivateFileStorage` (`backend/src/shared/storage.ts` + `r2-s3-client.ts`) opera com `STORAGE_DRIVER=r2` (fail-fast em produção se faltar credencial R2 em `validateProductionConfig()`) e redirect `302` (`R2_REDIRECT_DOWNLOADS=true`), garantindo **egress zero** para APKs e assets White Label (`https://media.nossacidade.site`).
- Links curtos de produção (`nginx.hostinger.conf` + `public-portal/routes.ts`):
  - `/tv` e `/apk` → `302` para `newlauncher-tv-v5.0.0-release.apk`
  - `/pix-apk` → `302` para `newlauncher-pix-v1.0.1-release.apk`
  - `/b/:codigo` → proxy para `GET /api/v1/public/dl/:codigo` (grava `customers.last_download_ip`/`last_download_at` e redireciona `302` para R2)
  - `/:slug` → vitrine pública White-Label do revendedor

### 3.3. Personalização Visual Individual por TV Box, Raio-X Remoto & Logs Estruturados (`v4.4.0`)
- **Override visual por dispositivo (`devices.visual_override` + `whitelabel/override.ts`):** `GET/PATCH/DELETE /api/v1/{partner|master}/devices/:id/visual-override` permite customizar banner, fundo, logo, textos, cores, `pinned_card_message` (injetado como 1º slide fixo no carrossel lateral sem sobrescrever PIX/WhatsApp), carrossel e auto-open de uma única TV Box com merge parcial (`null` volta a herdar o perfil da marca) e `SYNC_CONFIG` automático. `POST /api/v1/{partner|master}/assets` aplica teto rígido de **4 MB** (`IMAGE_TOO_LARGE`) + validação real de **magic bytes** PNG/JPEG/WebP (`INVALID_IMAGE_MAGIC_BYTES`) + bloqueio SVG XSS + rate-limit `30/min/tenant`. No Android, `NewLauncherActivity.kt` protege contra race condition (`tag` guard em `ivBrandLogo` e `ivCustomBackground`) e aplica limpeza LRU de cache em disco (`DirectImageLoader.pruneDiskCacheLru`, mantendo os `16` arquivos mais recentes).
- **Raio-X Remoto (`diagnostics/routes.ts` + `analyzer.ts` + `fast-poll.ts` + `DeviceDiagnosticsCollector.kt`):**
  - Comando #21 **`COLLECT_DIAGNOSTICS`** (`{ include_speedtest: true }`) dispara coleta zero-root no Android (rede, latência mediana 3x, jitter, download via `GET /api/v1/device/speedtest-chunk?bytes=1048576` com `Cache-Control: no-store` e rate-limit `1/60s`, RAM/disco reais + detecção `ram_spoofed`/`storage_spoofed`, uptime, clock skew, Device Owner/Home, `tv_app_cert_sha256`, até 40 `third_party_apps`, `active_parasites`, `firmware_compromise_signals` e ring buffer `recent_events` com até 30 eventos de `DiagnosticEventLog.kt`).
  - `POST /api/v1/device/diagnostics-report` salva o snapshot em `device_diagnostic_snapshots` (`FORCE RLS`, retenção 20/device) e gera análise automática (`health_score`, `overall_status`, queda de disco 7d, `whatsapp_summary_text` e `issues[]` com ações 1-clique).
  - Abrir `GET /api/v1/{partner|master}/devices/:id/diagnostics` ou enfileirar `COLLECT_DIAGNOSTICS` ativa **Modo Suporte Fast-Poll (`5s` por 2 min)** devolvido via `recommended_heartbeat_interval_seconds` no `POST /api/v1/device/heartbeat`, retornando automaticamente a `60s`.
  - Listagens `GET /api/v1/{partner|master}/devices` são enriquecidas em lote sem N+1 (`batch-enrichment.ts`) com `has_visual_override`, `last_heartbeat`, `pending_commands_count`, `failed_commands_count`, `attention_level` e `attention_reason`; alertas proativos cobrem disco `< 300 MB`, vazamento `> 5%`, Wi-Fi `< -80 dBm` 3x seguidas, `3+` falhas de conectividade em 2h e App de TV ausente.
- **Heartbeat em background no watchdog & Logs estruturados:** `NewLauncherActivity.kt` dispara o 1º heartbeat em `1,5s` (antes do auto-open) e `NewLauncherAppRuntime.kt` drena heartbeat + comandos no `runWatchdogTickSafely()` continuamente em processo mesmo com `vpnActive == false`, `activeTvPackage == null` ou após `onStop()`. No backend, `backend/src/shared/logger.ts` grava logs estruturados JSON sem jamais expor tokens ou segredos.

### 3.4. Os 6 Pilares da Blindagem & Suporte Remoto (`v5.0.0`)
1. **Acessibilidade Opt-In Segura & Plano B Assistido:** `NewLauncherAccessibilityService` + `AccessibilityAutomationController` operam em `NO_OP` sem tarefa explícita (timeout `30s`, debounce `450ms`, teto `8` cliques), com lista negra absoluta bloqueando `Limpar dados`/`Clear storage`/`Borrar datos`/`Factory reset` e **bloqueio absoluto contra auto-clique em `MediaProjection`**. Limpa APKs vencidos preservando mídia/documentos e oferece modal Plano B (`dialog_remote_assisted_clean.xml`) + onboarding com dica API 33–35 (`#27 OPEN_ACCESSIBILITY_GUIDE`).
2. **Quarentena Ativa (`QuarantineGuardPolicy` + `PATCH /devices/:id/shield` + `#25 QUARANTINE_APPS`):** bloqueia execução de pacotes suspeitos via escalonamento `BACK → HOME` (cooldown `1500ms`), protegendo de forma inviolável NewLauncher, Settings, SystemUI, UniTV, YouTube, Netflix, lista anti-brick (`422` no backend), IME e pacote sob automação.
3. **Storage Top 15 & Watchdog Auto-Cura Cache-Only:** `AppStorageAndUsageCollector` (`StorageStatsManager` API 26+ com fallback `estimated=true`) reporta os 15 maiores consumidores de espaço no Raio-X e a cada `15 min` no heartbeat; `TvAppSelfHealWatchdog` detecta `3×` saídas `< 8s` em `90s` ou `2×` dialogs de crash e aciona `CLEAR_APP_CACHE_ONLY` (cooldown `10 min`, **jamais** apaga login/dados; comando `#24 CLEAR_TV_APP_CACHE` com `relaunch_after: true`).
4. **Acesso Remoto Visual Consentido (`remote-assist` — 14 rotas, 100% RAM-only, Zero WebRTC, Zero Disco):** fluxo iniciado por `#22 START_REMOTE_ASSIST` com consentimento explícito na TV (`90s`, dupla auth `Bearer` + `X-Assist-Token` em `timingSafeEqualHex`), captura adaptativa (`640×360` <= 1536 MB / `854×480` > 1536 MB, JPEG <= 512 KB com magic bytes `FF D8 FF`, ordem API 29–35 `startForeground(MEDIA_PROJECTION)` → `getMediaProjection` → `registerCallback` → `createVirtualDisplay`), `RemoteAssistHub` em RAM (`Map`, tetos `20` globais / `3` por tenant / `1` por device, rate-limit `1800/min`, `204`/`304`/`410`), `RemoteAssistOverlay` (`TYPE_ACCESSIBILITY_OVERLAY`) e `RemoteInputDispatcher` (`KEY`/`TAP`/`SWIPE`/`INPUT_TEXT`, logando apenas `text_length`).
5. **Smart VPN Auto Bloqueio ISP (DNS vs DoH) & Escudo DNS Anti-Malware (`10.90.1.1`):** `DnsComparisonAnalyzer` compara DNS local vs DoH e sonda TLS/SNI reset (confirmando `nossacidade.site` OK, zero falso positivo GeoDNS/fallback), reportando `isp_block_probe` no Raio-X; `newlauncher-dns-shield` (`dnsmasq` em `wg1 10.90.1.1:5353`, `read_only`, `cap_drop: [ALL]`, 45 domínios / 90 regras, redirect `nftables` isolado em `table inet newlauncher_wg`) entrega filtragem anti-malware quando `dns_shield_enabled = true` (`#26 SET_DNS_SHIELD`, `dns_v4 = 10.90.1.1`, `dns_v4_secondary = null`, `dns_v6 = null`).
6. **Provisionamento QR Code Android Enterprise (`GET /api/v1/{partner|master}/provisioning-qr`):** `ProvisioningModeActivity` (API 29–35) e `NewLauncherDeviceAdminReceiver.onProfileProvisioningComplete` (API 24–28), checksum oficial **`-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc`**, senha Wi-Fi mesclada 100% client-side no `QrProvisioningModal` (rejeitada com `400` se enviada ao backend) e catraca P0 preservando integralmente atualizações de apps de TV.

---

## 4. Criptografia, MFA TOTP e Chaves HMAC Isoladas por Dispositivo

- **Senhas:** `scrypt(N=16384, r=8, p=1)` + salt 24 bytes + `PASSWORD_PEPPER`, comparação constant-time (`timingSafeEqual`), lockout após 5 falhas.
- **JWT HS256:** `typ` segregado (`access`, `refresh`, `device`), rotação de refresh token com revogação de `jti`.
- **MFA TOTP (RFC 6238):** Base32 20 bytes, 6 dígitos, janela 30s (±1 passo).
- **Dados sensíveis em repouso:** `customers.tv_password_enc`, `customers.protected_doc_enc` e `platform_monetization_settings.ai_api_key_enc` usam **AES-256-GCM** (IV aleatório + auth tag).
- **Chaves HMAC por `device_id` (`signing_keys`):**
  - `policy_hmac_secret = HMAC-SHA256(POLICY_HMAC_SECRET, "nl:device-policy-key:" + deviceId)`
  - `command_hmac_secret = HMAC-SHA256(COMMAND_HMAC_SECRET, "nl:device-command-key:" + deviceId)`
  - O segredo mestre global nunca é enviado ao dispositivo; o Android opera estritamente fail-closed (`COMMAND_HMAC_SECRET_MISSING`) e anti-replay (`NonceReplayStore`).
- **Payload canônico da política VPN:**
  `policy_id|policy_version|device_id|tenant_id|mode|appsPart|endpointsPart|issued_at_epoch_ms|valid_until_epoch_ms|revoked`

---

## 5. Máquina de 18 Estados do Smart Connection Engine & Processo `:vpn`

O `SmartConnectionEngine.kt` (`android/smart-vpn-core/`) aplica **Direct-First** e **allowlist positiva exclusiva (`STRICT_POSITIVE_ALLOWLIST_ONLY`)** com **127 pacotes + 8 prefixos** sempre fora da VPN:

- **18 estados canônicos:** `DIRECT_OK`, `DIRECT_CHECKING`, `DIRECT_DEGRADED`, `NETWORK_OFFLINE`, `DNS_FAILURE`, `SERVICE_UNAVAILABLE`, `AUTHENTICATION_FAILURE`, `ROUTE_FAILURE_SUSPECTED`, `ROUTE_RECOVERY_ELIGIBLE`, `VPN_CONNECTING`, `VPN_VALIDATING`, `VPN_ACTIVE`, `DIRECT_RECOVERY_CHECK`, `VPN_DISCONNECTING`, `VPN_FAILED`, `VPN_PERMISSION_REQUIRED`, `POLICY_RESTRICTED`, `UNSUPPORTED_DEVICE`.
- **Isolamento `:vpn` vs `:app`:** `NewLauncherVpnService` e `GoBackend$VpnService` rodam em `android:process=":vpn"` (`SUPPORTS_ALWAYS_ON = false`), comunicando via IPC com permissão `android:protectionLevel="signature"` (`${applicationId}.permission.SMART_VPN_IPC`).
- **Blindagens de resiliência (`v4.3.1`–`v5.0.0`):** fila serializada `wgExecutor`, confirmação real `ON_TUNNEL_STARTED` + handshake WireGuard validado (`<= 5s`), `wg-agent` em `2s` + `POST /reconcile-now`, reciclagem automática de pool IPv4 (`< 30` IPs livres), `ServerSyncedClockProvider` (±5 min contra TV Boxes sem bateria CMOS), Modo Turbo preservado durante reprodução (sem corte pela checagem direta, inatividade `10 min / 5 KB/s`), `PersistentKeepalive = 15s`, Escudo DNS `10.90.1.1` (ou DNS duplo `1.1.1.1`/`9.9.9.9`), `MTU 1280`, shaping `25 Mbps/peer`, debounce `4,5s` + soft-rebind Wi-Fi ↔ Cabo, rotação de assinatura APK `v3 → v2 → v1`, `GoRuntimeTuner` adaptativo por RAM, **reconciliação de standby (`onScreenOff`/`onScreenOn`)**, **fallback direto seguro sem `NO_AUTHORIZED_ENDPOINTS`** (`DNS + HEAD https://nossacidade.site/api/v1/health` + múltiplos `trusted_cert_sha256s`) e **detecção automática de bloqueio ISP (DNS vs DoH + TLS/SNI reset)** na `v5.0.0`.

---

## 6. Limpar TV Express (`v4.3.3`–`v4.3.4`), Device Owner P0 (`v4.3.5+`) e os 27 Comandos Remotos

### 6.1. Motor `DeviceCleanerPolicy` + `DeviceCleanerEngine` + `DeviceCleanerDialog`
- **Escudo Anti-Brick Multi-Marca (imutável, case-insensitive):** **`97` pacotes exatos** (`FIRMWARE_PROTECTED_ANTI_BRICK_PACKAGES`) + **`31` prefixos OEM/SoC/Smart TV** (`FIRMWARE_PROTECTED_ANTI_BRICK_PREFIXES`). Jamais sobrescrito por política remota.
- **Whitelist Padrão Segura:** **`72` pacotes** (`DEFAULT_SAFE_CLIENT_WHITELIST_PACKAGES`) preservados quando `keep_standard_streaming_apps = true`.
- **Limpar TV Express (`v4.3.4`):** **`17` pacotes essenciais em `CORE_PRESERVED_CLIENT_APPS`** (UniTV, família YouTube/SmartTube, Netflix e plataforma NewLauncher/TVGuard) + app de TV autorizado + atalhos frontais liberados + teclados instalados + sistema legítimo ficam protegidos e ocultos em `isProtectedFromCleanerRemovalList()`; todos os demais apps de usuário (extras, pesados, lojas piratas, malwares) já aparecem **pré-marcados** no `DeviceCleanerDialog` para remoção em 1 clique.
- **Banco de Ameaças & Heurística (`v4.3.3`):** **`90` pacotes conhecidos de malware/risco** (`43` originais + `42` `v4.3.2` + `5` parasitas Rockchip/AirPlay/FlyMarket da `v4.3.3`), **`46` prefixos de risco**, **`13` permissões de alto risco**, detector zero-root de SDKs de proxyware residencial (`.so` + `services`/`receivers`), detector de app auto-oculto e varredura somente-leitura `evaluateFirmwareCompromiseSignals()` (Vo1d, BADBOX, BB2DOOR, `test-keys`, ADB TCP 5555).
- **Auto-neutralização no boot (`v4.3.3`):** em modo Device Owner, `neutralizeKnownSystemDroppersSilently()` oculta droppers conhecidos em `/system` sem tocar na partição de firmware.
- **Telemetria 100% fora da VPN:** `POST /api/v1/device/clean-report` via `DirectNetworkHttpClient` (`NOT_VPN`).

### 6.2. Regra P0 do Device Owner (`NewLauncherDeviceAdminReceiver.kt` — `v4.3.5+`)
- `applyDeviceOwnerShield()` **NUNCA** aplica `DISALLOW_INSTALL_UNKNOWN_SOURCES`, `DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY`, `DISALLOW_INSTALL_APPS`, `DISALLOW_UNINSTALL_APPS` nem `DISALLOW_APPS_CONTROL`.
- **Limpa explicitamente** (`clearUserRestriction`) todas essas restrições (inclusive legadas de `<= v4.3.4`) e define `Settings.Secure.INSTALL_NON_MARKET_APPS = "1"` em Android `< 8.0`, garantindo que atualizações internas do app de TV (ex.: UniTV) nunca travem.
- Aplica `setUninstallBlocked` apenas em `com.newlauncher.tv`, fixa `NewLauncherActivity` como Home padrão e jamais bloqueia `com.android.settings` ou `com.android.tv.settings`.

### 6.3. Catálogo Fechado dos 27 Comandos Remotos (`PREDEFINED_REMOTE_COMMANDS`)
1. `SYNC_CONFIG`
2. `APPLY_THEME`
3. `RELOAD_VPN_POLICY`
4. `DISCONNECT_VPN`
5. `RUN_NETWORK_DIAGNOSTIC`
6. `CHECK_DIRECT_ROUTE`
7. `CHECK_APP_UPDATES`
8. `OPEN_TV_APP`
9. `REFRESH_LICENSE`
10. `REBOOT_LAUNCHER`
11. `SHOW_SUPPORT_MESSAGE`
12. `CLEAR_LAUNCHER_CACHE`
13. `REVOKE_AND_LOCK`
14. `RUN_DEVICE_CLEAN`
15. `LOCK_LAUNCHER`
16. `UNLOCK_LAUNCHER`
17. `UNINSTALL_ALL_THIRD_PARTY_APPS` *(v4.2)*
18. `INSTALL_APK_REMOTE` *(v4.2)*
19. `DELIVER_APP_CREDENTIALS` *(v4.2)*
20. `ENABLE_TV_VPN` *(v4.3.1 — ativa Modo Turbo VPN sob demanda respeitando os 8 Guardiões e consentimento real)*
21. `COLLECT_DIAGNOSTICS` *(v4.4.0 — dispara Raio-X Remoto completo com `include_speedtest`, ativa Fast-Poll `5s` por 2 min e envia snapshot via `POST /api/v1/device/diagnostics-report` fora da VPN)*
22. `START_REMOTE_ASSIST` *(v5.0.0 — solicita sessão consentida de Acesso Remoto Visual via HTTPS RAM-only com banner `90s` na TV)*
23. `STOP_REMOTE_ASSIST` *(v5.0.0 — encerra imediatamente a sessão de Acesso Remoto Visual ativa e limpa buffers em RAM)*
24. `CLEAR_TV_APP_CACHE` *(v5.0.0 — limpa exclusivamente o cache do app de TV ou pacote alvo via Acessibilidade/Watchdog sem apagar dados/login, com `relaunch_after: true` e bloqueio anti-brick `422`)*
25. `QUARANTINE_APPS` *(v5.0.0 — configura Quarentena Ativa nos modos `REPLACE|ADD|REMOVE|CLEAR`, impedindo execução de pacotes suspeitos via `BACK → HOME` com proteção anti-brick `422`)*
26. `SET_DNS_SHIELD` *(v5.0.0 — ativa ou desativa o Escudo DNS Anti-Malware `10.90.1.1` na interface `wg1` para o dispositivo)*
27. `OPEN_ACCESSIBILITY_GUIDE` *(v5.0.0 — abre o guia opt-in de ativação do Serviço de Acessibilidade seguro na TV Box, com dica específica para Android 13–15)*
