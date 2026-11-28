# Manual Técnico e Arquitetural — NewLauncher v3.2.0

**Versão:** 3.2.0 *(PIX Automático 100% Grátis — Qualquer Banco Brasileiro, sobre base v3.1.0/v3.0.1 em produção na Hostinger KVM4 `https://newlauncher.d9v63q.easypanel.host`)*  
**Escopo:** Arquitetura de engenharia do monorepo `newlauncher/`, os 9 produtos integrados + **Pacote Comercial v3.0** + **Go-Live v3.0.1** (`signing_keys` isoladas por `device_id` + ativação Sem PC `XXXX-XXXX`) + **Onboarding v3.1.0** (`TRIAL` 2h/5 clientes, auto-cadastro, presença real >5 min e remoção de TV antiga) + **PIX Automático Grátis v3.2.0** (centavos únicos `1..99`, parser bancário BR anti-falso-positivo, deduplicação 180s, revisão 1-clique e simulador ao vivo), schema completo (**32 tabelas + FORCE RLS**), **113 rotas REST**, máquina de 18 estados Smart VPN e **16 comandos remotos**.

---

## 1. Visão Geral do Monorepo e os 9 Produtos Integrados

O repositório `d:\dev-2027\vpn\newlauncher\` consolida todo o ecossistema em um monorepo modular com contratos canônicos compartilhados (`contracts/`):

| # | Produto | Diretório no Monorepo | Stack Principal | Papel Arquitetural |
|---|---|---|---|---|
| 1 | **NewLauncher Cloud API** | `backend/` | TypeScript, Node.js 26, HTTP nativo (`MiniRouter`), `node:sqlite` (dev/testes) + `pg` (PostgreSQL 16) | Control plane multi-tenant, licenciamento atômico, políticas VPN assinadas, comandos remotos e telemetria |
| 2 | **Camada de Dados Multi-Tenant** | `backend/migrations/` + `contracts/database-entities.md` | PostgreSQL 16 (`FORCE ROW LEVEL SECURITY`) | 31 entidades relacionais, índices compostos liderados por `tenant_id`, auditoria e eventos de segurança |
| 3 | **Painel Web Master** | `web/src/pages/master/` | React 18, TypeScript, Vite | Governança global (`super_admin`) com 18 módulos: revendedores, VPS VPN, apps protegidos, banda, auditoria e segurança |
| 4 | **Painel Web Partner (White Label)** | `web/src/pages/partner/` | React 18, TypeScript, Vite | Portal isolado do revendedor com 10 módulos, Editor Visual 16:9 ao vivo e Galeria Visual de Aparelhos |
| 5 | **NewLauncher TV (Android App)** | `android/app/` | Kotlin, Android SDK 21–35, ViewBinding, Coroutines, Canvas 60 FPS | Launcher cinematográfico 16:9 (3 WebPs = `35,60 KB`), Carrossel lateral GPU (1–5 slides PIX/WhatsApp/Banner), `MiniQrEncoder` ISO/IEC 18004 V1–V10 (PIX EMV até 271 bytes com BCH validado), pílula de vencimento, `front_shortcuts[]` clicáveis, overlay de bloqueio anti-brick, Clean On-Device v2.1.1 (droppers neutralizados vs ativos + sanitização de RAM spoofada) e **16 comandos** |
| 6 | **Smart VPN Core (Biblioteca Android)** | `android/smart-vpn-core/` | Kotlin, `com.wireguard.android:tunnel:1.0.20260102`, processo `:vpn` | Motor Smart Connection Engine (18 estados), 8 guardiões anti-VPN-global, allowlist positiva estrita e IPC multi-processo `signature` |
| 7 | **Infraestrutura & Frota Multi-VPS WireGuard** | `infra/` | Docker Compose, Nginx 1.27, Prometheus, WireGuard, `nftables`, `wg-agent` (Node 26 TS) | Separação física de arquivos vs VPN, balanceamento/failover BR-SP, firewall anti-proxy-público e backups GFS |
| 8 | **NewLauncher Installer (Windows)** | `installer/` | Python 3.12 (zero deps runtime), Tkinter/ttk, CLI, ADB, PyInstaller | Descoberta LAN/mDNS/USB, pareamento Android 11+, diagnóstico anti-spoof, 15 etapas com `job_state.json` e relatórios HTML/JSON |
| 9 | **NewLauncher Clean** | `installer/src/newlauncher_installer/cleaner.py` | Python 3.12 + ADB não-root | Limpeza segura em 3 modos (`FAST`, `DEEP`, `FACTORY_RESET`) com lista anti-brick imutável e medição antes/depois |

---

## 2. Arquitetura de Banco de Dados (32 Tabelas + PostgreSQL 16 RLS)

O banco de produção é **PostgreSQL 16** (`backend/migrations/001_init_schema.sql`, `002_rls_and_indexes.sql`, `003_seed_protected_apps.sql`, `004_commercial_v3.sql`), **validado em produção real na VPS Hostinger KVM4 (`newlauncher-postgres`)**. Para testes automatizados locais sem Docker, `backend/src/db/adapter.ts` fornece um adaptador compatível com `node:sqlite` mantendo exatamente as mesmas **32 tabelas**, FKs e transações atômicas.

### 2.1. Isolamento Multi-Tenant em Camadas (Defesa em Profundidade)
1. **Camada HTTP/JWT (`backend/src/modules/auth/guard.ts`):** `tenant_id` é sempre extraído do JWT verificado — nunca do body, query ou headers do cliente.
2. **Camada de Consulta (`findTenantResourceOr404`):** qualquer tentativa de um revendedor acessar recurso pertencente a outro `tenant_id` (incluindo `pix_payments` e webhooks PIX) retorna estritamente **HTTP 404** (nunca `403`, impedindo enumeração de IDs) e grava `CROSS_TENANT_ACCESS_ATTEMPT` em `security_events` (executando a checagem de auditoria em `runWithRlsContext({ role: 'super_admin' })` sob `FORCE RLS`).
3. **Camada de Banco (PostgreSQL 16 RLS):** `002_rls_and_indexes.sql` e `004_commercial_v3.sql` aplicam `ENABLE ROW LEVEL SECURITY` e **`FORCE ROW LEVEL SECURITY`** em **23 tabelas de negócio multi-tenant** (22 base + `pix_payments`) e **3 tabelas híbridas** (`applications`, `alerts`, `security_events`), com `nl_is_super_admin()` e `nl_current_tenant_id()` propagados via `AsyncLocalStorage` no `PostgresAdapter`.

### 2.2. Catálogo Completo das 32 Entidades
| # | Tabela | Escopo / RLS | Finalidade Principal |
|---|---|---|---|
| 1 | `tenants` | Global (Master) | Revendedores (`PENDING`/`ACTIVE`/`SUSPENDED`/`ARCHIVED`), modo comercial (`TRIAL` 2h/5 clientes, `FIXED_PLAN` padrão R$ 100/mês até 100 clientes ou `CREDITS`), `plan_expires_at` e `pix_config_json` |
| 2 | `users` | Global / `tenant_id` nullable | Contas `super_admin`, `reseller_owner`, `reseller_tech`, MFA TOTP, lockout e `token_state_json` |
| 3 | `reseller_profiles` | Multi-tenant (`FORCE RLS`) | Marca do revendedor, saldo de créditos (`credit_balance`), preço unitário e carência offline |
| 4 | `customers` | Multi-tenant (`FORCE RLS`) | Clientes finais com `billing_due_day`, `next_due_date`, `monthly_price_brl`, `pix_cent_code` (`1..99` para PIX automático v3.2.0), `show_due_date_on_tv`, `auto_lock_on_overdue`, `tv_username` e campos criptografados **AES-256-GCM** (`tv_password_enc`, `protected_doc_enc`) |
| 5 | `devices` | Multi-tenant (`FORCE RLS`) | Inventário de TV Boxes (hardware real, `online_status`, `vpn_status`, `direct_ok`, `launcher_locked`, `lock_message`, `locked_at`, `direct_message_json`) |
| 6 | `device_credentials` | Multi-tenant (`FORCE RLS`) | Chave pública Ed25519, `wg_public_key`, hash do device token e rotação/revogação |
| 7 | `device_capabilities` | Multi-tenant (`FORCE RLS`) | `has_vpn_service`, `supports_per_app_vpn`, `shared_uid_risk`, GMS, Device Owner, ADB Wi-Fi |
| 8 | `device_heartbeats` | Multi-tenant (`FORCE RLS`) | Telemetria periódica sanitizada LGPD (estado, reprodução, RSSI, RAM/storage livre, RX/TX) |
| 9 | `enrollment_tokens` | Multi-tenant (`FORCE RLS`) | Tokens temporários de uso único para cadastro automático sem código na TV |
| 10 | `licenses` | Multi-tenant (`FORCE RLS`) | Planos (`TRIAL`, `MONTHLY`, `ANNUAL`, `LIFETIME`), validade, carência offline e créditos cobrados |
| 11 | `license_entitlements` | Multi-tenant (`FORCE RLS`) | Apps vinculados à licença com `vpn_authorized` (`DEFAULT false`) |
| 12 | `credit_transactions` | Multi-tenant (`FORCE RLS`) | Ledger imutável de créditos (`idempotency_key` único, `balance_before`, `balance_after`) |
| 13 | `launcher_profiles` | Multi-tenant (`FORCE RLS`) | Perfis White Label versionados (`TENANT_DEFAULT`, `GROUP`, `DEVICE`) + histórico para rollback |
| 14 | `branding_assets` | Multi-tenant (`FORCE RLS`) | Metadados e SHA-256 de logos, banners, fundos e ícones em storage privado |
| 15 | `applications` | Híbrida (`FORCE RLS`, `tenant_id` nullable) | Catálogo global (Master) e privado (revendedor) de apps comerciais, launcher e utilitários |
| 16 | `application_versions` | Vinculada a `applications` | Versões de APK com `cert_sha256`, `file_sha256`, `min_sdk`, ABIs, canal (`TEST`/`PRODUCTION`) e risco |
| 17 | `application_assignments` | Multi-tenant (`FORCE RLS`) | Vínculo de app/versão por dispositivo (`PRIMARY_TV`, `SECONDARY_COMMERCIAL`, `LAUNCHER`) |
| 18 | `protected_applications` | Global Imutável | 37 pacotes imutáveis proibidos na VPN (sincronizados com `contracts/security-policy.json`) |
| 19 | `vpn_app_policies` | Multi-tenant (`FORCE RLS`) | Política VPN seletiva (`STRICT_ALLOWLIST_ON_DEMAND`) com `policy_version` e `policy_signature` HMAC-SHA256 |
| 20 | `vpn_servers` | Global (Master) | Frota multi-VPS WireGuard (capacidade nominal/medida, franquia GB, latência, saúde, prioridade, `agent_key_hash`) |
| 21 | `vpn_peers` | Multi-tenant (`FORCE RLS`) | Peers WireGuard (`ACTIVE`/`REVOKED`) com par IPv4 `/32` e IPv6 ULA `/128` |
| 22 | `vpn_sessions` | Multi-tenant (`FORCE RLS`) | Sessões de túnel (motivo de ativação/encerramento, RX/TX medidos, `recovery_confirmed`, `unnecessary_activation_flag`) |
| 23 | `connectivity_events` | Multi-tenant (`FORCE RLS`) | Histórico de transições da máquina de 18 estados do Smart Connection Engine |
| 24 | `network_diagnostics` | Multi-tenant (`FORCE RLS`) | Sondas de DNS, internet, endpoint TV e latência direta vs VPN |
| 25 | `traffic_metrics` | Multi-tenant (`FORCE RLS`) | Agregação diária separando `measured_vpn_rx_bytes`/`tx_bytes` de `estimated_saved_bytes` (`is_estimate_saved = true`) |
| 26 | `installation_jobs` | Multi-tenant (`FORCE RLS`) | Sessões do NewLauncher Installer com modo Clean, progresso e métricas antes/depois |
| 27 | `update_jobs` | Multi-tenant (`FORCE RLS`) | Fila de atualização de APKs (`PENDING`, `DOWNLOADING`, `VERIFIED`, `INSTALLED`, `FAILED`, `DEFERRED`) |
| 28 | `remote_commands` | Multi-tenant (`FORCE RLS`) | Comandos remotos assinados com `nonce` único, TTL `expires_at`, status e `result_json` |
| 29 | `alerts` | Híbrida (`FORCE RLS`) | Alertas operacionais/segurança agrupados por `fingerprint` com `occurrence_count` |
| 30 | `audit_logs` | Global (Master) | Trilha de auditoria administrativa com `before_json`, `after_json`, IP e justificativa |
| 31 | `security_events` | Híbrida (`FORCE RLS`) | Registro imutável de violações (cross-tenant, tentativa de app protegido na VPN, replay, chave inválida) |
| 32 | `pix_payments` *(v3.0)* | Multi-tenant (`FORCE RLS`) | Cobranças e recebimentos PIX EMVCo BR Code (`txid`, `amount_brl`, `pix_key`, `brcode_payload`, `status`: `PENDING`/`PAID`/`CANCELLED`, `source`: `DIRECT_KEY`/`WEBHOOK`/`MANUAL_CONFIRM`, `payer_name`, `paid_at`) |

---

## 3. Catálogo Real de Rotas REST (`/api/v1/*` — 113 Rotas Ativas)

Auditoria direta em `backend/src/modules/*/routes.ts` comprova **113 rotas REST ativas** na versão **v3.2.0** (`112` rotas da v3.1.0 + `1` nova rota v3.2.0: `POST /api/v1/partner/pix/test-notification`). Todas retornam envelope padrão `{ "success": true, "data": ..., "meta": ... }` ou `{ "success": false, "error": { "code", "message" } }` (exceto `/api/v1/files/:token` binário e `/api/v1/infra/metrics` texto Prometheus 0.0.4).

| Módulo | Rotas Principais & Evoluções v3.0 / v3.1 / v3.2 |
|---|---|
| **Auth & Auto-Cadastro Trial (`auth/routes.ts` — 8 rotas)** | `POST /api/v1/auth/register` e alias `/api/v1/auth/register-partner` *(v3.1.0: auto-cadastro público de novos revendedores em `TRIAL` 2h / 5 clientes, rate limit `10 req/h` por IP, `role='reseller_owner'` hardcoded, compatível com `FORCE RLS` PG16)*, login/MFA/refresh/logout |
| **Comercial v3.0–v3.2 (`commercial/routes.ts` — 15 rotas)** | `GET /api/v1/partner/plan` *(`is_trial`, `trial_expired`, `plan_expired`, `remaining_seconds`)*, `POST /api/v1/{partner,master}/devices/:id/{lock,unlock}`, `POST /api/v1/partner/devices/:id/message`, `POST /api/v1/partner/messages/broadcast`, `GET\|PUT /api/v1/partner/pix-config` *(`use_unique_cents`, `webhook_url_with_token`)*, `GET /api/v1/partner/payments`, `POST /api/v1/partner/customers/:id/{pix-charge,mark-paid}`, `POST /api/v1/partner/payments/:id/confirm` *(v3.2.0: aceita `customer_id` opcional validado via `findTenantResourceOr404` para vínculo 1-clique)*, **`POST /api/v1/partner/pix/test-notification`** *(v3.2.0: simulador `dry_run: true\|false`)*, `POST /api/v1/webhooks/pix/:tenantSlug` *(v3.2.0: JSON + `application/x-www-form-urlencoded` + parser bancário BR + deduplicação 180s)* |
| **Aplicativos & Quick-Upload (`applications/routes.ts` — 9 rotas)** | `POST /api/v1/{partner,master}/applications/quick-upload` *(parser binário AXML com proteção anti-Zip-Bomb `<= 8 MB`, extração automática de pacote/versão e bloqueio HTTP `422` para apps protegidos na VPN)*, além de CRUD de apps/versões e `replace-tv-app` |
| **Clientes, Planos & Dispositivos (`partner/routes.ts` 14 + `master/routes.ts` 16)** | `DELETE /api/v1/{partner,master}/devices/:id` *(v3.1.0: remoção segura de TV Box antiga respeitando FKs PG16 `ON DELETE RESTRICT` + `findTenantResourceOr404` no Partner)*, `DELETE /api/v1/partner/customers/:id?lock_devices=true`, `GET /api/v1/partner/customers/:id/protected-data` *(AES-256-GCM)*, `POST /api/v1/master/resellers` *(suporta `billing_mode: 'TRIAL' \| 'FIXED_PLAN' \| 'CREDITS'` e `start_as_trial`)*, `PATCH /api/v1/master/resellers/:id` *(atalhos 1-clique `activate_fixed_plan: true` → `R$ 100/mês · 100 clientes` e `extend_trial_hours`)*, enforcement `409 PLAN_CLIENT_LIMIT_REACHED` e `403 TRIAL_EXPIRED` |
| **Limpeza On-Device (`cleaner/routes.ts` — 3 rotas)** | `POST /api/v1/device/clean-report`, `GET /api/v1/{partner,master}/devices/:id/clean-history` |
| **Comandos Remotos (`commands/routes.ts` — 5 rotas)** | `GET /api/v1/partner/commands/catalog` *(16 comandos)*, `GET\|POST /api/v1/{partner,master}/devices/:id/commands` *(sincronizando `devices.launcher_locked` em `LOCK_LAUNCHER`/`UNLOCK_LAUNCHER`)* |
| **Core (Enrollment 8, Licensing 9, VPN 6, White Label 10, Alerts 4, Metrics 4, Files 2)** | `/device/{enroll,config,heartbeat,vpn/session/start|end,connectivity-events,commands/:id/ack}` *(com `tenant_trial` em `/device/config`, bloqueio `403 TRIAL_EXPIRED` em `/enrollment/tokens`, `/device/enroll` e `/device/vpn/session/start`, e `reconcileStaleDevicesOffline()` em listagens/overviews)*, créditos/licenças, servidores VPN/`wg-agent`, perfis White Label (`carousel_slides[]` e `front_shortcuts[]`), alertas, métricas Prometheus e downloads assinados `/api/v1/files/:token` |

---

## 4. Criptografia, MFA TOTP e Assinatura HMAC-SHA256 da Política VPN

### 4.1. Credenciais, JWT e MFA (`backend/src/shared/crypto.ts`)
- **Senhas:** `crypto.scryptSync("${password}:${pepper}", salt_24_bytes_hex, 64, { N: 16384, r: 8, p: 1 })` comparado com `crypto.timingSafeEqual`. Lockout automático após 5 tentativas falhas consecutivas.
- **Tokens JWT HS256:** `typ` segregado (`access`, `refresh`, `device`), identificador único `jti` rastreado em `token_state_json` (rotação de refresh token com revogação do `jti` anterior e detecção de reuso).
- **MFA TOTP (RFC 6238):** segredo aleatório de 20 bytes codificado em Base32, HMAC-SHA1, 6 dígitos, janela de 30 segundos com tolerância de relógio ±1 passo (`windowSteps = 1`), exportado como `otpauth://totp/...`.

### 4.2. Chaves HMAC Isoladas por Dispositivo (`signing_keys` — v3.0.1) & Carga Canônica da Política VPN
A partir da **v3.0.1**, o backend deriva chaves HMAC-SHA256 exclusivas de 256 bits por `device_id` (`backend/src/shared/crypto.ts`), eliminando a exposição do segredo mestre global e prevenindo qualquer divergência de assinatura em comandos remotos ou políticas VPN:
- `policy_hmac_secret = HMAC-SHA256(POLICY_HMAC_SECRET, "nl:device-policy-key:" + deviceId)` (64 hex chars)
- `command_hmac_secret = HMAC-SHA256(COMMAND_HMAC_SECRET, "nl:device-command-key:" + deviceId)` (64 hex chars)
- Entregues automaticamente no bloco `signing_keys` da resposta de `POST /api/v1/device/enroll` e salvas pelo Android (`BackendApiClient.kt` → `DeviceCredentialsStore.saveHmacSecrets(...)`) — funcionando tanto na ativação **Sem PC (`Vincular TV` + código curto `XXXX-XXXX`)** quanto na ativação **Com PC (`NewLauncherInstaller.exe v3.0.1`)**.
- O segredo mestre global **nunca** é retornado em JSON; assinaturas cruzadas entre dispositivos distintos são rejeitadas com `timingSafeEqualHex`.

O backend (`buildCanonicalVpnPolicyPayload`) e o cliente Android (`HmacPolicySignatureVerifier.canonicalPayload`) computam **byte-a-byte** o mesmo payload separado por `|`:

```text
policy_id|policy_version|device_id|tenant_id|mode|appsPart|endpointsPart|issued_at_epoch_ms|valid_until_epoch_ms|revoked
```

Onde:
- `appsPart`: lista de aplicativos ordenados por `package_name` normalizado em minúsculas, formatados como `pkg:CERT_SHA256_UPPER:vpn_authorized:is_primary_tv:diagEp1;diagEp2` e unidos por `,`.
- `endpointsPart`: lista de `allowed_endpoints` ordenada lexicograficamente e unida por `,`.
- Assinatura: `HMAC-SHA256(POLICY_HMAC_SECRET, payload)` em hexadecimal minúsculo, verificada em tempo constante.

---

## 5. Máquina de 18 Estados do Smart Connection Engine

O motor `SmartConnectionEngine.kt` (`android/smart-vpn-core/`) implementa a regra **Direct-First (Conexão Direta Prioritária)**: ligar a TV Box ou abrir o aplicativo de TV **jamais** aciona a VPN preventivamente.

```mermaid
stateDiagram-v2
    [*] --> DIRECT_OK
    DIRECT_OK --> DIRECT_CHECKING: Evento de falha / sonda
    DIRECT_CHECKING --> DIRECT_OK: Rota direta saudável
    DIRECT_CHECKING --> NETWORK_OFFLINE: Sem rede local/internet
    DIRECT_CHECKING --> DNS_FAILURE: Falha apenas DNS
    DIRECT_CHECKING --> SERVICE_UNAVAILABLE: Origem TV fora do ar
    DIRECT_CHECKING --> AUTHENTICATION_FAILURE: Credencial/conta TV inválida
    DIRECT_CHECKING --> DIRECT_DEGRADED: 1ª falha de rota (histerese)
    DIRECT_DEGRADED --> ROUTE_FAILURE_SUSPECTED: Falhas >= 2 (histerese)
    ROUTE_FAILURE_SUSPECTED --> ROUTE_RECOVERY_ELIGIBLE: Diagnóstico comprova bloqueio/rota ISP
    ROUTE_RECOVERY_ELIGIBLE --> UNSUPPORTED_DEVICE: Firmware sem per-app VPN / sharedUid leak
    ROUTE_RECOVERY_ELIGIBLE --> POLICY_RESTRICTED: Guardião 1..6 ou VPN de terceiro ativa
    ROUTE_RECOVERY_ELIGIBLE --> VPN_PERMISSION_REQUIRED: Permissão VpnService pendente
    ROUTE_RECOVERY_ELIGIBLE --> VPN_CONNECTING: 8 Guardiões aprovados
    VPN_CONNECTING --> VPN_VALIDATING: TUN seletivo estabelecido
    VPN_CONNECTING --> VPN_FAILED: Erro WireGuard / backoff exponencial
    VPN_VALIDATING --> VPN_ACTIVE: Conectividade confirmada pelo túnel
    VPN_VALIDATING --> VPN_DISCONNECTING: Falha na validação
    VPN_ACTIVE --> DIRECT_RECOVERY_CHECK: Timer 60s (sonda rota direta)
    DIRECT_RECOVERY_CHECK --> VPN_ACTIVE: Rota direta ainda degradada
    DIRECT_RECOVERY_CHECK --> VPN_DISCONNECTING: Rota direta recuperada (2 confirmações)
    VPN_ACTIVE --> VPN_DISCONNECTING: App fechado / inatividade 5m / licença ou política revogada
    VPN_DISCONNECTING --> DIRECT_OK: Túnel encerrado com segurança
    VPN_FAILED --> DIRECT_OK: Limite de reconexões / retorno direto
```

### 5.1. Tabela dos 18 Estados Canônicos (`contracts/security-policy.json`)
| Grupo | Estados | Comportamento |
|---|---|---|
| **Operação Direta** | `DIRECT_OK`, `DIRECT_CHECKING`, `DIRECT_DEGRADED` | Estado padrão da TV Box; todo tráfego flui diretamente pela operadora do cliente |
| **Diagnóstico de Falha (NÃO ativa VPN)** | `NETWORK_OFFLINE`, `DNS_FAILURE`, `SERVICE_UNAVAILABLE`, `AUTHENTICATION_FAILURE` | Isola falhas que uma VPN não resolve (sem internet, DNS, servidor de origem fora ou senha errada), evitando consumo inútil de banda VPN |
| **Elegibilidade de Recuperação** | `ROUTE_FAILURE_SUSPECTED`, `ROUTE_RECOVERY_ELIGIBLE` | Somente falha específica de rota/peering do app TV autorizado após histerese libera avaliação dos 8 Guardiões |
| **Ciclo de Vida do Túnel Seletivo** | `VPN_CONNECTING`, `VPN_VALIDATING`, `VPN_ACTIVE`, `DIRECT_RECOVERY_CHECK`, `VPN_DISCONNECTING`, `VPN_FAILED` | Túnel ativo apenas enquanto necessário; retorno automático para `DIRECT_OK` em ponto seguro de reprodução |
| **Restrições e Limites** | `VPN_PERMISSION_REQUIRED`, `POLICY_RESTRICTED`, `UNSUPPORTED_DEVICE` | Estados honestos e seguros; nunca fazem fallback silencioso para VPN global |

### 5.2. Parâmetros de Estabilidade (`SmartConnectionConfig.kt`)
| Parâmetro | Valor Padrão | Finalidade |
|---|---|---|
| `debounceMs` | `1.500 ms` | Evita disparos duplicados em rajadas de erros |
| `hysteresisFailureThreshold` | `2` falhas | Exige confirmação consecutiva antes de considerar rota falha |
| `hysteresisRecoveryThreshold` | `2` sucessos | Exige 2 sondas diretas saudáveis antes de encerrar a VPN |
| `initialBackoffMs` / `maxBackoffMs` / `backoffMultiplier` | `3.000 ms` / `60.000 ms` / `2.0x` | Backoff exponencial em falhas de conexão VPN |
| `maxReconnectAttempts` | `3` | Interrompe tentativas contínuas após 3 falhas |
| `probeCacheTtlMs` | `5.000 ms` | Reaproveita resultado recente de diagnóstico |
| `directRecoveryCheckIntervalMs` | `60.000 ms` | Testa retorno à internet direta a cada 60s durante `VPN_ACTIVE` |
| `inactivityShutdownMs` | `300.000 ms` (5 min) | Desliga a VPN automaticamente por inatividade |
| `antiLoopWindowMs` / `maxActivationsPerWindow` | `120.000 ms` / `3` ativações | Proteção anti-loop contra alternância frenética |

---

## 6. Isolamento de Processos `:vpn` vs `:app` e IPC `signature`

Para manter o launcher ultraleve em TV Boxes de baixa RAM (como a MXQ) e isolar completamente o runtime nativo `libwg-go.so`:
- **`NewLauncherVpnService` e `GoBackend$VpnService`** executam em processo dedicado **`android:process=":vpn"`** (`android/smart-vpn-core/src/main/AndroidManifest.xml`), ambos com `android.net.VpnService.SUPPORTS_ALWAYS_ON = false`.
- **Tuning de memória Go (`GoRuntimeTuner`):** aplica `GOGC=20` e `GOMEMLIMIT=18MiB` no processo `:vpn` antes de inicializar o `GoBackend`.
- **Protocolo IPC multi-processo (`SmartVpnIpcProtocol.kt`):**
  - Protegido por permissão declarada no manifesto com `android:protectionLevel="signature"` (`${applicationId}.permission.SMART_VPN_IPC`) e `Intent.setPackage(packageName)`.
  - **`:app` → `:vpn`:** comandos `START_TUNNEL`, `STOP_TUNNEL` e `RELOAD` (rejeitados na serialização e desserialização se `allowedPackages` estiver vazia ou contiver qualquer app protegido).
  - **`:vpn` → `:app`:** eventos `ON_REVOKE`, `ON_PACKAGE_REMOVED`, `ON_PACKAGE_REPLACED`, `ON_NETWORK_LOST`, `ON_TUNNEL_STOPPED`, `ON_TUNNEL_STARTED`, `ON_TUNNEL_FAILED`.
- **Teardown autônomo local:** se o sistema revogar a permissão (`onRevoke`), desinstalar/substituir o app autorizado (`packageReceiver`) ou perder a conectividade (`networkCallback`), o processo `:vpn` encerra imediatamente o `GoBackend` e o descritor TUN localmente **sem depender de o processo `:app` estar acordado**, notificando `:app` via broadcast `signature`.

---

## 7. Arquitetura Anti-Brick, NewLauncher Clean On-Device (v2.1) e Comandos Remotos

### 7.1. Proteção Anti-Brick e NewLauncher Clean On-Device (`com.newlauncher.tv.cleaner.*`)
Além do limpador técnico Windows (`installer/src/newlauncher_installer/cleaner.py`), a versão **v2.1.0** integra o módulo **NewLauncher Clean On-Device** diretamente no dashboard da TV Box com zero uso de `root`:
- **`DeviceCleanerPolicy.kt` (Whitelist Inviolável):** une os **19 pacotes anti-brick de firmware** + **20 pacotes de whitelist segura do cliente** (app comercial de TV autorizado, YouTube, YouTube TV, SmartTube, Netflix, Prime Video, Disney+, Max, HBO, Globoplay, Spotify e plataforma) + launcher atual + IME ativo + apps de sistema legítimos (`unionWithDefaults = true`, impedindo que política remota enfraqueça a proteção). Os guardiões `assertRemovable()` e `assertUninstallableUserApp()` lançam **`SecurityException`** antes de qualquer ação. Detecta 23 pacotes de malware/adware conhecidos + 10 prefixos de risco + 5 droppers de firmware MXQ (`FIRMWARE_DROPPER`) + score de 7 permissões de alto risco.
- **`DeviceCleanerEngine.kt` (2 Modos Oficiais + Telemetria Direta):**
  - **Modo Device Owner Silencioso (`DEVICE_OWNER_SILENT`):** quando o aparelho foi provisionado com `dpm set-device-owner com.newlauncher.tv/.NewLauncherDeviceAdminReceiver`, utiliza `PackageInstaller.uninstall` para ameaças de usuário e `dpm.setApplicationHidden` para ocultar droppers sem tocar em `/system`.
  - **Modo Convencional (`GUIDED_USER_UNINSTALL` / `CACHE_AND_PROCESS_ONLY`):** encerra processos não-whitelisted em segundo plano, limpa caches temporários reais, conduz uma fila sequencial guiada via `Intent.ACTION_DELETE` com re-scan automático e exibe aviso honesto para droppers em `/system`.
  - **Telemetria 100% fora da VPN:** envia `POST /api/v1/device/clean-report` exclusivamente via `DirectNetworkHttpClient` (`NOT_VPN`), disparando ou resolvendo automaticamente o alerta `DEVICE_RISK_APPS_REMAINING` no backend.
- **Interface 60 FPS & Design Cinematográfico 16:9:** `CleanRadarView` (Canvas 60 FPS com `SweepGradient`, ondas pulsantes e escudo animado via `PathMeasure`), `DeviceCleanerDialog` (fluxo de 1 clique pensado para idosos com selos fixos `✓ TV · ✓ YouTube · ✓ Netflix · ✓ Sistema`) e 3 ativos WebP padrão de baixíssimo peso (`bg_tv_cinema_default.webp` `8,44 KB`, `banner_tv_hero_default.webp` `18,35 KB`, `banner_promo_default.webp` `8,81 KB` — total `35,60 KB`) compartilhados entre APK (`drawable-nodpi/`) e Editor White Label Web (`web/dist/tv-defaults/`).

### 7.2. Protocolo Anti-Replay dos 16 Comandos Remotos (v3.0.0)
O backend (`backend/src/modules/commands/routes.ts` — rotas Partner **e** Master) e o app Android (`RemoteCommandExecutor.kt`) aceitam **estritamente** o catálogo fechado de **16 comandos** (`PREDEFINED_REMOTE_COMMANDS`):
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
14. `RUN_DEVICE_CLEAN` *(v2.1 — aciona varredura/limpeza remota e envia `clean-report`)*
15. `LOCK_LAUNCHER` *(v3.0 — ativa overlay de bloqueio anti-brick com QR PIX + botão `Wi-Fi / Suporte` e persiste `devices.launcher_locked = true`)*
16. `UNLOCK_LAUNCHER` *(v3.0 — destrava imediatamente a Home da TV Box e persiste `devices.launcher_locked = false`)*

**Segurança ponta a ponta & Alinhamento PG16:**
- Cada comando recebe `id` (UUID), `nonce` (UUID único no banco), `expires_at` normalizado via `toIsoStringSafe` (garantindo consistência entre `Date` do PostgreSQL 16 e strings ISO) e `signature = HMAC-SHA256(COMMAND_HMAC_SECRET, "id|tenant_id|device_id|command_type|payload_json|nonce|expires_at")`.
- O dispositivo opera em modo estritamente **fail-closed** (`COMMAND_HMAC_SECRET_MISSING` se segredo ausente), valida catálogo fechado, `device_id`, expiração, não reuso do `nonce` (`NonceReplayStore` marcado antes da execução) e assinatura em tempo constante (`MessageDigest.isEqual`) sobre o `payload_json` bruto exato, reportando o resultado em `POST /api/v1/device/commands/:id/ack`.

### 7.3. Recursos Comerciais v3.0 — Criptografia AES-256-GCM, PIX EMVCo e Carrossel/QR
- **Dados Protegidos de Clientes (`tv_password_enc`, `protected_doc_enc`):** criptografados em repouso no banco com **AES-256-GCM** (IV aleatório + tag de autenticação), omitidos automaticamente de listagens gerais (`GET /master/customers` retorna apenas `has_protected_data`), jamais gravados em logs nem acessíveis cross-tenant.
- **PIX EMVCo BR Code (`commercial/service.ts`):** monta payload padrão Banco Central (EMVCo) com checksum **CRC16-CCITT** válido, suportando chave direta (`DIRECT_KEY`), confirmação em 1 clique (`mark-paid` renovando `+1 mês` e disparando `UNLOCK_LAUNCHER`) e webhook opcional `POST /api/v1/webhooks/pix/:tenantSlug` com validação constant-time do `webhook_token` e bloqueio cross-tenant `404`.
- **Clean On-Device v2.1.1 (preservado na v3.0.0):** diferencia droppers de fábrica **ativos** (`isEnabled == true` → `FIRMWARE_RISK`) de droppers **já neutralizados/desativados** (`isEnabled == false` → `neutralizedFirmwareDroppers`, exibindo escudo verde `CLEAN`), e sanitiza o delta de RAM em placas 32-bit com kernel spoofado (`isRamSpoofed()` quando `SUPPORTED_64_BIT_ABIS.isEmpty()` e `totalMem > 8 GB`).
- **Atalhos Canônicos da Frente (`front_shortcuts[]`):** contrato unificado Web↔Backend↔Android usando `cleaner` (`icon_type: "CLEANER"`, `package_name: "internal://clean"`) e `more_apps` (`icon_type: "MORE_APPS"`, `package_name: "internal://more_apps"`), com até 4 cartões proporcionais e garantia de que apps de streaming nunca acionam a Smart VPN.
- **Ativação Sem PC na Própria TV Box (v3.0.1 — `ActivateDeviceDialog.kt`):** `POST /api/v1/enrollment/tokens` gera também um **`short_code`** de 8 caracteres no formato **`XXXX-XXXX`** (ex.: `A7K4-9M2P`, alfabeto 32 chars sem ambiguidade, 40 bits de entropia sem modulo bias, armazenado em `enrollment_tokens.short_code_hash` como SHA-256 com índice único parcial, rate limit de `15 req/min` por IP e consumo atômico `WHERE id = ? AND status = 'PENDING'`). Na TV Box, o botão discreto **`Vincular TV`** (exibido apenas enquanto `!isEnrolled()`, com revinculação acessível no Diagnóstico Técnico) abre o modal com `DEFAULT_SERVER_URL = "https://newlauncher.d9v63q.easypanel.host"` editável e comunica exclusivamente via `DirectNetworkHttpClient` (`NOT_VPN`), recebendo e gravando `signing_keys` automaticamente.
- **Teste Grátis Automático (`TRIAL` 2h / 5 clientes), Presença Online Real e Remoção Segura de TV Box Antiga (v3.1.0):**
  - **Motor Comercial `TRIAL` (`commercial/service.ts`):** `BillingMode = 'TRIAL' | 'FIXED_PLAN' | 'CREDITS'`, constantes `TRIAL_MAX_CLIENTS = 5`, `TRIAL_DURATION_HOURS = 2`, `TRIAL_PLAN_NAME = 'Teste Grátis 2h (até 5 clientes)'`. `getTenantPlanSummary()` calcula `is_trial`, `trial_expired`, `plan_expired` e `remaining_seconds`.
  - **Enforcement de Cota e Expiração:** `assertFixedPlanHasClientSlot` retorna **HTTP `409 PLAN_CLIENT_LIMIT_REACHED`** ao atingir `5` clientes no Trial (ou `100` no Plano Fixo). `assertTenantPlanActive` bloqueia com **HTTP `403 TRIAL_EXPIRED`** em `POST /partner/customers`, `POST /partner/licenses`, `POST /enrollment/tokens`, `POST /device/enroll` (com rollback transacional) e `POST /device/vpn/session/start` — preservando **sempre** a internet direta de YouTube/Netflix. `GET /api/v1/device/config` inclui o bloco informativo `tenant_trial`.
  - **Auto-Cadastro Público (`POST /api/v1/auth/register` e `/register-partner`):** rate limit `10 req/h` por IP, `role='reseller_owner'` hardcoded (zero escalada para `super_admin`), desduplicação de slug, criação atômica sob `runWithRlsContext({ role: 'super_admin', tenantId: null })` para compatibilidade total com `FORCE ROW LEVEL SECURITY` do PostgreSQL 16, emissão imediata de JWT `access_token` + `refresh_token` e auditoria `SELF_REGISTER_TRIAL_PARTNER`.
  - **Presença Online Real (`reconcileStaleDevicesOffline()`):** chamada automaticamente em `GET /partner/devices`, `GET /partner/customers`, `GET /master/devices`, `GET /partner/overview` e `GET /master/overview`, marcando TVs com `last_seen_at` ausente ou **> 5 minutos** para `online_status = 'OFFLINE'` e `vpn_status = 'OFF'` (aderente à constraint `CHECK` do PostgreSQL 16).
  - **Remoção Segura de TV Box Antiga (`deleteDeviceSafely()`):** exposta em `DELETE /api/v1/partner/devices/:id` (protegida por `findTenantResourceOr404`) e `DELETE /api/v1/master/devices/:id`. Em transação atômica, decrementa `vpn_servers.active_devices_count`, remove `vpn_sessions` **antes** de `vpn_peers` (respeitando `ON DELETE RESTRICT` do PostgreSQL 16), limpa referências em `enrollment_tokens`, `pix_payments`, `installation_jobs`, `alerts` e `security_events`, deleta `devices` e registra `DELETE_DEVICE` em `audit_logs`.
- **Comprovação Automática de PIX 100% Grátis — Qualquer Banco Brasileiro (v3.2.0):**
  - **Parser Bancário Anti-Falso-Positivo (`backend/src/shared/pix-notification-parser.ts`):** `parseBrazilianBankPixNotification()` mapeia 15 pacotes Android oficiais dos bancos brasileiros (Nubank, Inter, Mercado Pago, PicPay, Itaú/Empresas, Bradesco, Santander, Caixa/Caixa Tem, Banco do Brasil, C6 Bank, PagBank, Sicredi, Sicoob) e palavras-chave no texto; rejeita rigorosamente notificações de saída/fatura/compra/promoção (`enviou`, `pix enviado`, `pagou`, `compra aprovada`, `fatura`, `agendado`, `cancelado`, `cashback`), exige sinal inequívoco de recebimento, extrai valor BRL (inclusive separador de milhar `R$ 1.250,50`) e limpa `payerName`.
  - **Centavos Identificadores Automáticos (`customers.pix_cent_code` + `use_unique_cents = true`):** coluna idempotente `pix_cent_code INTEGER` (`1..99`) adicionada em `004_commercial_v3.sql` e `db/migrate.ts`; `allocateUniquePixCentCode()` e `computeCustomerEffectivePixAmount()` geram valores únicos por cliente (`R$ 35,01`, `R$ 35,02`...) aplicados automaticamente no QR Code PIX da TV (`GET /api/v1/device/config`) e em `POST /api/v1/partner/customers/:id/pix-charge`, expostos em clientes como `pix_cent_code` e `effective_pix_amount_brl`.
  - **Webhook Inteligente + Deduplicação 180s + Revisão 1-Clique + Simulador:** `parseBodyAndFiles()` em `src/shared/http.ts` suporta JSON, `application/x-www-form-urlencoded` e `text/plain` (compatível com MacroDroid Android e Atalhos iPhone). `POST /api/v1/webhooks/pix/:tenantSlug` deduplica reenvios na janela de **180s** (`duplicate_ignored: true`) e aplica matching determinístico (`UNIQUE_CENTS` → `NAME_AND_AMOUNT` → `SINGLE_AMOUNT_CANDIDATE` → `NEEDS_REVIEW`, gravando `PENDING` sem `customer_id` + alerta sem jamais baixar no cliente errado). `POST /api/v1/partner/payments/:id/confirm` aceita `customer_id` opcional (validado via `findTenantResourceOr404`) para vínculo em 1 clique + renovação `+1 mês` + destrava automática; `POST /api/v1/partner/pix/test-notification` fornece simulador ao vivo (`dry_run: true | false`).
