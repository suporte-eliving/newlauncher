# Relatório de Análise de Segurança — NewLauncher v3.1.0

**Versão:** 3.1.0 *(Teste Grátis 2h / 5 clientes + Auto-Cadastro + Presença Real + Remoção Segura de TV Antiga sobre produção Hostinger KVM4 `https://newlauncher.d9v63q.easypanel.host`)*  
**Escopo:** Auditoria técnica dos controles de segurança implementados em `contracts/`, `backend/`, `web/`, `infra/`, `infra/hostinger-coexist/`, `installer/`, `android/smart-vpn-core/` e `android/app/`, abrangendo todas as rodadas da revisão independente até o **Selo Final v3.1.0 (`#212` — `0 BLOQUEADORES`)**.

---

## 1. Isolamento Multi-Tenant em Profundidade

O isolamento entre revendedores é aplicado em **três camadas independentes** (aplicação, banco de dados e auditoria):

1. **Identidade Exclusiva do JWT (`backend/src/modules/auth/guard.ts`):** em todas as rotas `/api/v1/partner/*`, o `tenant_id` é extraído unicamente do JWT validado e verificado contra o registro ativo do usuário/tenant no banco — nunca do corpo, query string ou cabeçalhos HTTP.
2. **Anti-Enumeração (`findTenantResourceOr404`):** toda tentativa de um revendedor consultar, alterar ou vincular um recurso pertencente a outro `tenant_id` (dispositivos, clientes, licenças, perfis White Label ou `logo_asset_id`/`banner_image_asset_id`/`background_asset_id`/`icon_asset_id`) retorna estritamente **HTTP 404** (nunca `403`, impedindo descoberta de UUIDs) e registra o evento `CROSS_TENANT_ACCESS_ATTEMPT` em `security_events`.
3. **PostgreSQL 16 com `FORCE ROW LEVEL SECURITY` (`backend/migrations/002_rls_and_indexes.sql` + `backend/src/db/adapter.ts`):**
   - **22 tabelas estritamente multi-tenant** + **3 tabelas híbridas** (`applications`, `alerts`, `security_events`) possuem `ENABLE ROW LEVEL SECURITY` **e** `FORCE ROW LEVEL SECURITY`, impedindo bypass inclusive pelo owner do schema.
   - O `PostgresAdapter` propaga automaticamente `SET LOCAL app.current_role` e `SET LOCAL app.current_tenant_id` por meio de `AsyncLocalStorage` (`runWithRlsContext` / `setCurrentRlsContext`), alimentando as funções SQL `nl_is_super_admin()` e `nl_current_tenant_id()`.
4. **Segregação de Papéis (RBAC):** `requireMaster` bloqueia não-`super_admin` com registro `MASTER_PANEL_PRIVILEGE_ESCALATION_ATTEMPT`; `requirePartnerOwner` restringe operações financeiras, créditos, licenças, White Label, APKs e substituição de app TV exclusivamente ao `reseller_owner`, impedindo ação indevida por contas `reseller_tech`.

---

## 2. Regra Absoluta Anti-VPN-Global e Aplicativos Protegidos

### 2.1. Os 37 Pacotes Protegidos + 3 Prefixos Imutáveis
Sincronizados entre `contracts/security-policy.json`, `backend/migrations/003_seed_protected_apps.sql`, `backend/src/config/security-policy.ts`, `android/smart-vpn-core/.../ProtectedAppsPolicy.kt` e `web/src/security/protectedApps.ts`:

- **3 Prefixos Imutáveis Proibidos:** `com.android.`, `com.google.android.`, `android.`
- **37 Pacotes Imutáveis Proibidos na VPN:**
  - *Streaming DRM & Vídeo (14):* `com.netflix.mediaclient`, `com.netflix.ninja`, `com.amazon.avod.thirdpartyclient`, `com.amazon.amazonvideo.livingroom`, `com.google.android.youtube`, `com.google.android.youtube.tv`, `com.google.android.youtube.tvkids`, `com.google.android.apps.youtube.kids`, `com.liskovsoft.smarttubetv`, `com.liskovsoft.smarttubetv.beta`, `com.disney.disneyplus`, `com.wbd.stream`, `com.hbo.hbonow`, `com.globo.globotv`.
  - *Áudio (2):* `com.spotify.tv.android`, `com.spotify.music`.
  - *Navegadores — Anti-Proxy (4):* `com.android.chrome`, `org.mozilla.firefox`, `com.opera.browser`, `acr.browser.barebones`.
  - *Google & Loja (4):* `com.android.vending`, `com.google.android.gms`, `com.google.android.gsf`, `com.google.android.gsf.login`.
  - *Sistema Android (11):* `android`, `com.android.systemui`, `com.android.settings`, `com.android.tv.settings`, `com.android.vpndialogs`, `com.android.packageinstaller`, `com.google.android.packageinstaller`, `com.android.providers.downloads`, `com.android.providers.settings`, `com.android.webview`, `com.google.android.webview`.
  - *Própria Plataforma (2):* `com.newlauncher.tv`, `com.tvguard.launcher`.

### 2.2. Enforcement no Backend (`HTTP 422`)
A função `enforceVpnPackageAllowed()` (`backend/src/modules/vpn/policy.ts`) intercepta criação de aplicativos elegíveis, entitlements, políticas VPN e início de sessão (`/api/v1/device/vpn/session/start`). Qualquer violação:
1. Grava `PROTECTED_APP_VPN_VIOLATION` (`severity: CRITICAL`) em `security_events` (exposto em Prometheus no `/api/v1/infra/metrics` e monitorado pela regra `NewLauncherProtectedAppVpnViolationAttempt`).
2. Cria/agrupa alerta crítico `VPN_POLICY_VIOLATION` na tabela `alerts` (com disparo opcional para `ALERT_WEBHOOK_URL`).
3. Rejeita a requisição com **HTTP 422** (`PROTECTED_APP_FORBIDDEN_IN_VPN`).
4. Quando o Master adiciona um novo pacote via `POST /api/v1/master/protected-apps`, o backend desabilita em cascata políticas VPN, revoga `license_entitlements`, fecha sessões ativas e revoga `vpn_peers` existentes para aquele pacote.

### 2.3. As 8 Pré-Condições Obrigatórias Anti-VPN-Global (`SelectiveVpnGuard.kt`)
Nenhuma chamada a `VpnService.Builder.establish()` ocorre sem aprovação integral dos **8 Guardiões** + barreira anti-conflito:

| # | Pré-Condição (Guardião) | Falha Resultante |
|---|---|---|
| 0 | Nenhuma outra VPN do proprietário ativa (`AndroidThirdPartyVpnDetector` + `capabilities.thirdPartyVpnActive`) | `POLICY_RESTRICTED` (`THIRD_PARTY_VPN_CONFLICT_AVOIDED`) |
| 1 | Existe ao menos 1 aplicativo comercial de TV com `vpnAuthorized == true` na política | `POLICY_RESTRICTED` (`AUTHORIZED_TV_APP_ABSENT`) |
| 2 | Aplicativo autorizado efetivamente instalado (`PackageInspector.isPackageInstalled`) | `POLICY_RESTRICTED` (`AUTHORIZED_TV_APP_NOT_INSTALLED`) |
| 3 | Certificado de assinatura SHA-256 instalado idêntico ao `expectedCertSha256` da política | `POLICY_RESTRICTED` (`SIGNING_CERTIFICATE_MISMATCH`) |
| 4 | Licença do dispositivo válida (não suspensa, expirada ou revogada) | `POLICY_RESTRICTED` (`VPN_DENIED_INVALID_LICENSE`) |
| 5 | Política íntegra, não expirada, não revogada e com assinatura HMAC-SHA256 válida | `POLICY_RESTRICTED` (`INVALID_VPN_POLICY_SIGNATURE`) |
| 6 | Pacote pertencente à allowlist positiva estrita e ausente dos 37 apps + 3 prefixos protegidos | `POLICY_RESTRICTED` (`PROTECTED_APP_VPN_ATTEMPT`) |
| 7 | `VpnService.Builder.addAllowedApplication(pkg)` retornou sucesso para >= 1 pacote, **zero** uso de `addDisallowedApplication()`, **zero** fallback para allowlist vazia | `UNSUPPORTED_DEVICE` / `POLICY_RESTRICTED` (`establish()` abortado) |
| 8 | Firmware suporta `VpnService` + isolamento por aplicativo **e** nenhum pacote não autorizado compartilha `sharedUserId` | `UNSUPPORTED_DEVICE` (`SHARED_UID_LEAK_BLOCKED`) |

### 2.4. Garantias Estruturais no Manifesto e Serviço Android
- **`ALWAYS_ON_VPN_DEFAULT = false`** e **`LOCKDOWN_VPN_DEFAULT = false`** (`ProtectedAppsPolicy.kt`).
- **`android.net.VpnService.SUPPORTS_ALWAYS_ON = false`** em ambos os serviços (`NewLauncherVpnService` e `GoBackend$VpnService`) no `android/smart-vpn-core/src/main/AndroidManifest.xml`.
- **Proibição de `addDisallowedApplication`:** bloqueio estrutural + verificação pós-build (`getDisallowedApplicationsSnapshot().isNotEmpty()` aborta antes de `establish()`).
- **IPC Multi-Processo Protegido (`:vpn` ↔ `:app`):** permissão `android:protectionLevel="signature"` (`${applicationId}.permission.SMART_VPN_IPC`) + teardown autônomo local no processo `:vpn` em `onRevoke()`, `packageReceiver` e `networkCallback`.

---

## 3. Hardening de Rede, Criptografia, Anti-Fraude e ADB Local

| Superfície | Controle Implementado | Referência no Código |
|---|---|---|
| **Firewall VPS Anti-Proxy-Público** | Política padrão `DROP` (`input`/`forward`), bloqueio P2P `wg0→wg0`, bloqueio RFC1918/CGNAT/metadados cloud `169.254.0.0/16`/ULA, bloqueio de SMTP (`25/465/587`), SMB/NetBIOS (`135,137-139,445`), proxies (`1080,3128,8118,9050`), bancos de dados, RDP, BitTorrent (`6881-6999`) e amplificação UDP; DNS apenas para `1.1.1.1`/`1.0.0.1`/`9.9.9.9` (15 req/s); máx. `64` conexões e `30/s` por peer; NAT restrito a `@authorized_peers_v4`/`v6` atualizados em **transação atômica `nft -f -`** | `infra/wireguard-vps/nftables-wg-hardening.conf`, `wg-agent/src/peer-reconciler.ts` |
| **Autenticação & Sessão** | `scrypt(N=16384,r=8,p=1)` + salt 24 bytes + `PASSWORD_PEPPER`; lockout após 5 falhas; MFA TOTP RFC 6238; rotação de refresh token com revogação de `jti`; fail-fast em `NODE_ENV=production` contra segredos default ou `< 32` chars; `SEED_ENABLED=false` em produção | `backend/src/shared/crypto.ts`, `backend/src/config/env.ts`, `backend/src/modules/auth/routes.ts` |
| **Comandos Remotos Anti-Replay** | Catálogo fechado de **16 comandos** (incluindo `RUN_DEVICE_CLEAN`, `LOCK_LAUNCHER` e `UNLOCK_LAUNCHER` sincronizando `devices.launcher_locked` + auditoria `MASTER_SEND_REMOTE_COMMAND`), `nonce` UUID único validado no backend e em `NonceReplayStore` no Android (marcado antes da execução), `toIsoStringSafe` compatível com PG16 e HMAC-SHA256 estritamente fail-closed (`COMMAND_HMAC_SECRET_MISSING`) em tempo constante | `backend/src/modules/commands/routes.ts`, `android/app/.../RemoteCommandExecutor.kt` |
| **Dados Protegidos AES-256-GCM & PIX Seguro (v3.0)** | Senhas e documentos de clientes (`tv_password_enc`, `protected_doc_enc`) criptografados em repouso com **AES-256-GCM** e omitidos de listagens (`GET /master/customers` retorna apenas `has_protected_data`); `pix_payments` com **`FORCE ROW LEVEL SECURITY`** e `findTenantResourceOr404`; `POST /api/v1/webhooks/pix/:tenantSlug` com validação constant-time do `webhook_token` e bloqueio cross-tenant HTTP `404` + `CROSS_TENANT_ACCESS_ATTEMPT`; parser AXML do `quick-upload` com trava anti-Zip-Bomb **`<= 8 MB`** (`MAX_APK_ENTRY_UNCOMPRESSED_BYTES`) mantendo HTTP `422` para apps protegidos na VPN | `backend/src/modules/commercial/`, `shared/apk-analyzer.ts`, `migrations/004_commercial_v3.sql` |
| **Limpeza On-Device Anti-Brick (v2.1.1 / v3.0)** | `DeviceCleanerPolicy` com whitelist inviolável (19 pacotes anti-brick + 20 pacotes safe-client incluindo TV autorizada, YouTube, Netflix e streamings oficiais + launcher/IME atuais + sistema legítimo; `unionWithDefaults = true`; guardiões lançam `SecurityException`); zero `su`/`remount`/`Runtime.exec`; diferencia droppers ativos vs neutralizados (`isEnabled == false`); overlay `lockOverlay` anti-brick preserva sempre acesso `Wi-Fi / Suporte`; telemetria `POST /api/v1/device/clean-report` exclusivamente via `DirectNetworkHttpClient` (`NOT_VPN`); `GET /partner/devices/:id/clean-history` com isolamento multi-tenant HTTP `404` | `android/app/.../cleaner/`, `NewLauncherActivity.kt`, `backend/src/modules/cleaner/` |
| **Anti-Fraude Financeira** | Remoção definitiva de `credits_override` em `POST /api/v1/partner/licenses` (custo determinado 100% pelo servidor via `computeCreditsForPlan`); `idempotency_key` atômico com guarda SQL `(credit_balance + ?) >= 0` | `backend/src/modules/licensing/routes.ts`, `licensing/service.ts` |
| **Anti-XSS em Assets & Proxy IP** | Bloqueio de upload `image/svg+xml`, cabeçalhos `Content-Security-Policy: sandbox` e `X-Content-Type-Options: nosniff` em `/api/v1/files/:token`; `extractClientIp` confia em `X-Real-IP`/`X-Forwarded-For` somente com `TRUST_PROXY_HOPS > 0` | `backend/src/modules/files/routes.ts`, `whitelabel/routes.ts`, `shared/http.ts` |
| **Segurança do Instalador ADB** | `validate_private_target_host()` bloqueia qualquer IP público (`AdbSecurityError`), aceitando apenas RFC1918/loopback/link-local ou serial USB; validação anti-brick em camada dupla; encerramento seguro de ADB de rede ao finalizar | `installer/src/newlauncher_installer/adb_client.py`, `cleaner.py` |

---

## 4. Resumo da Revisão Independente — 13 Bloqueadores e 7 Itens de Atenção Corrigidos

Uma auditoria independente somente-leitura foi conduzida sobre todos os módulos (`infra/`, `android/smart-vpn-core/`, `web/`, `backend/`) confrontando-os com `contracts/`. Todos os **13 bloqueadores** e **7 itens de atenção** identificados foram corrigidos e validados por testes automatizados:

### 4.1. Os 13 Bloqueadores Corrigidos (`B-01` a `B-13`)
| ID | Achado Original na Auditoria | Correção Aplicada |
|---|---|---|
| **B-01** | `policy.ts` gerava IPv6 inválido `fd90:nl:...` (`n`/`l` não hex), rejeitado pelo `wg-agent` e Android | Corrigido para prefixo ULA RFC 4193 válido `fd90:4e4c::<hostHex>/128` (nó 1) e `fd90:4e4c:<octHex>::<hostHex>/128` (nós 2+) |
| **B-02** | `wg-agent` enviava `peers[].client_public_key` mas backend lia apenas `pt.public_key`, descartando RX/TX | Backend passou a ler `client_public_key ?? public_key` e `wg-agent` passou a enviar ambos para compatibilidade dupla |
| **B-03** | 10 dos 13 comandos remotos no Web divergiam do backend (`400 INVALID_REMOTE_COMMAND`) | `REMOTE_COMMANDS_13` no Web e `PredefinedRemoteCommand` no Android alinhados 100% a `PREDEFINED_REMOTE_COMMANDS` do backend |
| **B-04** | Overviews Master/Partner e Métricas de Banda tinham chaves aninhadas vs planas (KPIs zerados no Web) | Backend passou a retornar campos planos na raiz preservando aninhados; Web normaliza defensivamente ambos os formatos |
| **B-05** | Editor White Label perdia `theme`/`layout`/`common_apps`, divergência de chaves de cor e histórico ausente | Backend e Web aceitam ambos formatos (`theme`/`theme_json`, `primary`/`primaryColor`), retornam URLs assinadas e enviam `?include_history=true` |
| **B-06** | Upload APK Master chamava rota Partner (`403`); mismatch `otpauth_uri`/`otpauth_url`; wrappers em mutations; `device_id`/`application_id` opcionais na UI | Criado `POST /api/v1/master/applications/:id/versions`; `otpauth_uri`+`otpauth_url`; desembrulho unificado; seletores obrigatórios na UI |
| **B-07** | Assinatura HMAC da política VPN usava 8 campos/ISO no backend vs 10 campos/epochMs no Android | `buildCanonicalVpnPolicyPayload()` no backend replicado byte-a-byte com `HmacPolicySignatureVerifier.kt` + teste unitário |
| **B-08** | Fraude de créditos: `POST /api/v1/partner/licenses` aceitava `credits_override` do body do revendedor | Removido `credits_override`; cobrança determinada exclusivamente pelo plano no servidor + teste de regressão |
| **B-09** | `enabled = 1` quebrava PostgreSQL 16 (`BOOLEAN`); RLS sem `FORCE ROW LEVEL SECURITY` e sem propagação de contexto | Substituído por parâmetro booleano `enabled = ?`, adicionado `FORCE ROW LEVEL SECURITY` e `AsyncLocalStorage` no `PostgresAdapter` |
| **B-10** | `customer_id` e `*_asset_id` gravados sem validação `findTenantResourceOr404` | Aplicado `findTenantResourceOr404` em `customer_id`, `logo_asset_id`, `banner_image_asset_id`, `background_asset_id` e `icon_asset_id` |
| **B-11** | `replace-tv-app` usava default `vpn_authorized ?? true` | Corrigido para default seguro `false` no backend e no frontend |
| **B-12** | Quebra IPC multi-processo (`:vpn` vs `:app`): `lifecycleListener` estático era `null` no processo `:vpn` | Implementado `SmartVpnIpcProtocol` com permissão `signature` (`SMART_VPN_IPC`) + teardown autônomo local do `GoBackend` em `:vpn` |
| **B-13** | `backend/Dockerfile` e `web/Dockerfile` ausentes + 6 variáveis divergentes no `docker-compose.yml` + sem fail-fast | Criados ambos Dockerfiles multi-stage `read_only`, alinhadas 100% das 24 variáveis e ativado fail-fast + `SEED_ENABLED=false` em produção |

### 4.2. Os 7 Itens de Atenção Corrigidos (`A-01` a `A-07`)
- **A-01:** `extractClientIp` passa a confiar em proxy headers apenas quando `TRUST_PROXY_HOPS > 0`.
- **A-02:** Criado `requirePartnerOwner` restringindo `reseller_tech` em rotas financeiras/comerciais/White Label/APKs.
- **A-03:** Bloqueado `image/svg+xml` e adicionado `Content-Security-Policy: sandbox` em `/api/v1/files/:token`.
- **A-04:** Corrigido `direct_ok = recoveryConfirmed` em `session/end`, consumo de `enrollment_token` tornado atomicamente condicional (`UPDATE ... WHERE id = ? AND status = 'PENDING'` rejeitando concorrência com `409 ENROLLMENT_TOKEN_USED`), deduplicação de `license_entitlements` em replay de `idempotency_key` e revogação em cascata ao cadastrar novo app protegido.
- **A-05:** Criada rota `GET /api/v1/infra/metrics` (Prometheus 0.0.4), alinhado filtro `PROTECTED_APP_VPN_VIOLATION` em `alert-rules.yml`, `client_max_body_size 100m` no Nginx, checklist explícito de go-live nos blocos `geo` e atualização atômica dos sets `nftables` via `nft -f -` no `wg-agent`.
- **A-06:** Alinhados aliases cosméticos (`tenant_name`, `alerts_count`, `launcher_profile`, `licenses_count`, `application_name`, `risk_level`, `online_status`).
- **A-07:** Conectados `AndroidThirdPartyVpnDetector` e `preflightGateway` diretamente em `SmartVpnCore.createAndroidEngine()`.

### 4.3. Rodada Final de Re-Auditoria e Hardening (`#113`–`#134` — Selo `0 BLOQUEADORES`)
A auditoria independente estendida cobriu também `installer/`, `android/app/` e verificação profunda de `infra/`, `backend/` e `:smart-vpn-core`, fechando integralmente os achados adicionais abaixo antes do selo final **`0 BLOQUEADORES` (`#134`)**:

| Ciclo / ID | Achado Auditado | Correção Verificada |
|---|---|---|
| **Backend `B-09`/`A-04` (`#118`)** | Consulta secundária de auditoria cross-tenant em `findTenantResourceOr404` sob `FORCE RLS` e race condition em `READ COMMITTED` | Consulta de auditoria executada em `runWithRlsContext({ role: 'super_admin' })` (mantendo HTTP `404` sem vazar dados) + `UPDATE enrollment_tokens ... WHERE id = ? AND status = 'PENDING'` validado por teste concorrente `Promise.all` (`1× 201`, `1× 409`) |
| **Infra `N-01..N-03` (`#119`)** | Precedência `^~` no Nginx anulando regex; divergência de caminho `/app/storage` vs `/var/lib/newlauncher/storage`; scrape Prometheus sem Bearer token | Removido `^~` de `/api/v1/` e `/api/v1/master/`; exact match `= /metrics` e `= /api/v1/infra/metrics` (`404`); uploads `100m` em Master+Partner (12/12 rotas); storage unificado em `/var/lib/newlauncher/storage` (25 variáveis); Bearer `credentials_file: /etc/prometheus/secrets/scrape_token` |
| **Installer `I-01..I-03` + MXQ (`#125`)** | Chaves `*_json` em jobs e `idempotency_key` ausente; risco de injeção de shell ADB; `logout` sem `refresh_token`; vazamento de Bearer em CDN externa; dupla chamada de enroll; `SPOOF_RAM` e 4 droppers MXQ | Alinhado `before_metrics`/`after_metrics`/`report` + `idempotency_key` UUIDv5; `validate_android_package_name()` (`^[A-Za-z0-9._-]+$`) + `shlex.quote()` + `FORBIDDEN_PRIV_ESC_RE` bloqueando `su`/`sudo` globalmente; mesma origem validada em download; `am broadcast` apenas fallback; detecção **`SPOOF_RAM`** (`CRITICAL`) e catálogo dos **5 droppers MXQ** (`23/23` `unittest` PASS) |
| **Smart VPN Core `B-12/IPC-FAIL` & `APP-A3` (`#126`)** | Falha assíncrona no `GoBackend` (`ON_TUNNEL_FAILED`) podia deixar engine preso em `VPN_ACTIVE`; stats `rx/tx` ausentes no IPC | `SmartConnectionEngine.onRemoteTunnelFailed()` transita para `VPN_FAILED` com backoff + telemetria `VALIDATION_FAILED`; `rxBytes`/`txBytes` transportados via IPC `signature` (`46/46` PASS) |
| **Android App `APP-01..03`, `APP-A1..A2` (`#131`)** | Parser `vpn_policy` divergia no HMAC com `allowed_endpoints`; executor de comandos era fail-open sem segredo; `EnrollmentReceiver` sobrescrevia `server_url`/segredos pós-enroll sem deduplicar; `RECEIVER_EXPORTED` SDK 35; `ram_mb` usando `availMem` | Parser alinhado e provado com `HmacPolicySignatureVerifier.verify()`; **`RemoteCommandExecutor` estritamente fail-closed** (`COMMAND_HMAC_SECRET_MISSING`) usando `tenant_id` raiz + `payload_json` bruto (validado ao vivo na MXQ!); `EnrollmentReceiver` bloqueia sobrescrita pós-enroll + `enrollLock`/`inFlightEnrollmentToken`; `ContextCompat.RECEIVER_EXPORTED`; `mi.totalMem` em `ram_mb` (`16/16` PASS) |

**Veredito Independente v2.0 (`#134`):** **6/6 módulos aprovados — 0 BLOQUEADORES.**

### 4.4. Auditoria Independente Final da Evolução v2.1.0 (`#149`–`#160` — Selo `0 BLOQUEADORES`)
A introdução do **NewLauncher Clean On-Device**, do 14º comando remoto `RUN_DEVICE_CLEAN`, do histórico de limpeza multi-tenant e do design cinematográfico 16:9 passou por nova auditoria independente completa:
- **Fechamentos verificados em `backend/` (`#152`):** adicionadas rotas `POST`/`GET /api/v1/master/devices/:id/commands` com `requireMaster`, HMAC + `nonce` anti-replay + `recordAuditLog(MASTER_SEND_REMOTE_COMMAND)`; endurecida a lógica de `hasDropper`/`hasRemainingRisk` considerando `systemDroppersDetected > 0`; todas as métricas de limpeza passam por `readNonNegativeMetric` (rejeitando valores `< 0` com HTTP `400`); `GET /api/v1/partner/devices/:id/clean-history` aplica `findTenantResourceOr404` (`404` cross-tenant + `CROSS_TENANT_ACCESS_ATTEMPT`).
- **Auditoria `android/app/` v2.1.0 (`#157`/`#160`):** **0 ocorrências** de `su`, `remount`, `Runtime.exec`, `ProcessBuilder`, `addDisallowedApplication` ou `excludeApplication`; whitelist inviolável com `unionWithDefaults = true` e `SecurityException`; `POST /api/v1/device/clean-report` estritamente em `DirectNetworkHttpClient` (`NOT_VPN`); `:smart-vpn-core` mantido 100% intocado desde `#134`.
- **Auditoria `installer/` (`#143`) e `web/` (`#147`):** `try_set_device_owner` opcional/seguro (`--no-device-owner`) alinhado a `com.newlauncher.tv/.NewLauncherDeviceAdminReceiver`; botão `Limpar TV` + `DeviceCleanHistoryModal` integrados sem quebrar isolamento multi-tenant.
- **Selo Independente Final v2.1.0 (`#160`):** **APROVADO — 0 BLOQUEADORES.**

### 4.5. Auditoria Independente Final da Release v3.0.0 (`#179`, `#181`, `#184`–`#187` — Selo `0 BLOQUEADORES | 0 ATENÇÕES PENDENTES`)
A auditoria independente sobre o pacote comercial v3.0 (Android `#175`/`#179`, Backend `#177`/`#185` e Web `#178`/`#184`) identificou **4 bloqueadores** (`B-01`..`B-04`) e **6 atenções** (`A-01`..`A-06`), **100% corrigidos e verificados linha a linha** antes do selo final **`#187`**:
- **`B-01` (Persistência de Trava):** `issueSignedRemoteCommand()` sincroniza `devices.launcher_locked`, `lock_message` e `locked_at` ao emitir `LOCK_LAUNCHER`/`UNLOCK_LAUNCHER`, impedindo que `/device/config` reverta a trava.
- **`B-02` (Contrato `front_shortcuts` Canônico):** unificado entre Web, Backend e Android (`cleaner`/`CLEANER`/`internal://clean` e `more_apps`/`MORE_APPS`/`internal://more_apps`).
- **`B-03` (Anti-Zip-Bomb no `quick-upload` AXML):** `readZipEntryContent()` impõe `MAX_APK_ENTRY_UNCOMPRESSED_BYTES = 8 MB` (checado antes + `maxOutputLength` no `zlib.inflateRawSync`).
- **`B-04` (Isolamento Cross-Tenant no Webhook PIX):** `POST /api/v1/webhooks/pix/:tenantSlug` valida pertencimento de `customer_id` ao `tenant.id`, rejeitando cross-tenant com **HTTP 404** + `CROSS_TENANT_ACCESS_ATTEMPT`.
- **`A-01..A-06` (Hardening & PG16):** leitura exata de `sent_devices_count` no broadcast, omissão de `*_enc` em `GET /master/customers`, `findTenantResourceOr404` em `/partner/payments/:id/confirm`, lookup dinâmico de ator sem ID hardcoded, `Math.round()` em inteiros PostgreSQL 16 (`vpn/routes.ts`) e alinhamento dos 16 comandos no painel.
- **Auditoria Android v3.0 (`#179`):** **12/12 códigos BCH** do `MiniQrEncoder` V1–V10 matematicamente validados (`MATCH=True`), `lockOverlay` anti-brick preservando `Wi-Fi / Suporte`, `android/smart-vpn-core` intocado desde v2.0 e `0` ocorrências de `su`/`Runtime.exec`/`addDisallowedApplication`.
- **Veredito Final Consolidado v3.0.0 (`#187`):** **APROVADO PARA RELEASE — `0 BLOQUEADORES | 0 ATENÇÕES PENDENTES`.**

### 4.6. Auditoria Final de Go-Live v3.0.1 (`#201` — Selo `0 BLOQUEADORES`)
Os 5 aprimoramentos de go-live da versão **v3.0.1** foram auditados independentemente nos 4 módulos alterados (`backend/` `#198`, `android/app/` `#203`, `web/` `#199`, `installer/` `#197`) com **0 BLOQUEADORES**:
1. **Chaves HMAC Isoladas por `device_id` (`signing_keys`):** derivação HMAC-SHA256 256-bit individual (`nl:device-policy-key:<id>` e `nl:device-command-key:<id>`) entregue no `POST /api/v1/device/enroll` sem jamais expor o segredo mestre global em JSON; verificação `timingSafeEqualHex` sem aceitar assinatura cruzada entre dispositivos.
2. **Código Curto de Ativação Sem PC (`XXXX-XXXX`):** 40 bits de entropia sem modulo bias (alfabeto 32 chars sem ambiguidade), persistido como SHA-256 em `short_code_hash` com índice único parcial, rate limit `15 req/min` por IP, consumo atômico `WHERE id = ? AND status = 'PENDING'` e conexão exclusiva via `DirectNetworkHttpClient` (`NOT_VPN`) no `ActivateDeviceDialog.kt`.
3. **Endurecimento de Produção na Hostinger KVM4:** `SEED_ENABLED=false` e `SEED_DEMO_RESELLERS=false` em `/etc/newlauncher/newlauncher.env`; backup diário automatizado com `.sha256` (`newlauncher-backup.timer` às `03:30 UTC`, retenção 14 dias em `/var/backups/newlauncher-pg/`); persistência de firewall `DOCKER-USER` de `wg1` no boot (`newlauncher-nft.service`).
4. **Higiene de Credenciais:** nenhuma senha de administração/root da VPS é versionada em código ou documentação.
5. **Integridade da Smart VPN:** `android/smart-vpn-core/` mantido **100% intocado** (`46/46 PASS`, `T01`–`T30`).

### 4.7. Auditoria Final v3.1.0 (`#212` — Selo `0 BLOQUEADORES`)
A auditoria independente sobre o ciclo de vida **v3.1.0** (`backend/` `#209` e `web/` `#211`) aprovou o lançamento com **`0 BLOQUEADORES`**:
1. **Auto-Cadastro Público Seguro (`POST /api/v1/auth/register` e `/register-partner`):** rate limit de `10 req/h` por IP, validação de e-mail e senha (`>= 8` caracteres), verificação de duplicidade (`409`), desduplicação de slug, **`role = 'reseller_owner'` fixo no código** (impedindo qualquer escalada de privilégio para `super_admin`), criação obrigatória em `billing_mode = 'TRIAL'` (`max_clients = 5`, `plan_price_brl = 0`, `plan_expires_at = NOW + 2h`) sob `runWithRlsContext({ role: 'super_admin', tenantId: null })` 100% compatível com `FORCE ROW LEVEL SECURITY` do PostgreSQL 16, além de trilha `SELF_REGISTER_TRIAL_PARTNER` em `audit_logs`.
2. **Enforcement de Teste Grátis (`403 TRIAL_EXPIRED`) e Cota (`409 PLAN_CLIENT_LIMIT_REACHED`):** `assertTenantPlanActive` e `assertFixedPlanHasClientSlot` aplicados em `POST /partner/customers`, `POST /partner/licenses`, `POST /enrollment/tokens`, `POST /device/enroll` (com rollback transacional) e `POST /device/vpn/session/start` — preservando **sempre** a internet direta de YouTube/Netflix mesmo com trial expirado.
3. **Presença Online Real & Integridade PG16 (`reconcileStaleDevicesOffline()`):** TVs sem heartbeat há **> 5 minutos** são reconciliadas para `online_status = 'OFFLINE'` e `vpn_status = 'OFF'` (aderente à constraint `CHECK` de `001_init_schema.sql`).
4. **Remoção Segura de TV Box Antiga (`DELETE /api/v1/{partner,master}/devices/:id`):** a rota Partner aplica `findTenantResourceOr404` (isolamento cross-tenant `404` + `CROSS_TENANT_ACCESS_ATTEMPT`); `deleteDeviceSafely()` remove `vpn_sessions` **antes** de `vpn_peers` (respeitando `ON DELETE RESTRICT` do PG16), decrementa `vpn_servers.active_devices_count`, limpa referências com segurança e grava `DELETE_DEVICE` em `audit_logs`.
5. **Segurança Frontend Web v3.1.0:** `0` ocorrências de `dangerouslySetInnerHTML`, `0` ocorrências de `transition: all`, limpeza correta de `setInterval` no `TrialCountdownBanner` e modal de confirmação obrigatório antes de `Remover TV`. *(Três notas cosméticas/polimento não-bloqueadoras registradas em `#212` para sprint futura: `Number.isFinite` no modal de edição de preço `0.00`, dependência booleana no `useEffect` do banner e simplificação de `runWithRlsContext` no-op dentro de transação.)*

---

## 5. Riscos Residuais Conhecidos e Controles Operacionais Obrigatórios

Com honestidade técnica, permanecem os seguintes itens de responsabilidade operacional no go-live e backlog pós-v2.0:
1. **Allowlists de Go-Live no Nginx e Token Prometheus:** `infra/nginx/newlauncher.conf` mantém `default 1` em `$master_admin_allowed` e `$wg_vps_allowed` no template de desenvolvimento; **é obrigatório** alterar para `default 0`, preencher `$is_vpn_egress_ip` e gravar `./monitoring/scrape_token` antes da exposição pública em produção.
2. **Assinatura Authenticode no Instalador Windows:** `dist\NewLauncherInstaller.exe` precisa ser assinado com certificado EV/OV para rodar sem restrições sob WDAC/Smart App Control (contorno oficial imediato: `run_installer.bat`).
3. **Firmwares Não Certificados em TV Boxes de Baixo Custo:** aparelhos como a MXQ `rk322x_box` vêm de fábrica com `userdebug`, `test-keys`, `ro.adb.secure=0` e 5 pacotes suspeitos/droppers na partição `/system`. O NewLauncher detecta e reporta todos com transparência, mas nenhum aplicativo sem root pode sanear uma partição `/system` adulterada pelo fabricante.
4. **Evolução Pós-v2.0 (Backlog de Hardening Recomendado):** migrar as chaves HMAC simétricas de política/comandos para assinatura assimétrica **Ed25519** (chave pública no APK, chave privada exclusiva no backend) e avaliar `EncryptedSharedPreferences` em firmwares com Keystore de hardware íntegro.
