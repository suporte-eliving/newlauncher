# Guia de Implantação em Produção — NewLauncher v5.1.0

**Versão do Documento:** 5.1.0 + **NewLauncher Fire VPN 1.0.0** *(produção real coexistente na Hostinger KVM4 `https://nossacidade.site` com 5 containers incl. `newlauncher-dns-shield` + WebSocket RFC 6455 `/api/v1/ws/` + Cloudflare R2 `https://media.nossacidade.site` + portabilidade para VPS dedicada)*  
**Escopo:** Implantação completa da Stack Central (Control Plane, Banco PostgreSQL 16 com **39 tabelas + 32 com `FORCE RLS`**, Painéis Web React 19 incl. `/firevpn`, Nginx/Traefik TLS + upgrade WebSocket RFC 6455 + redirects `/tv`, `/apk`, `/pix-apk`, `/firevpn-apk`, Armazenamento **Cloudflare R2** e Monitoramento), modo **Coexistente em Produção (`infra/hostinger-coexist/`, 5 containers incl. Escudo DNS Anti-Malware `newlauncher-dns-shield`)**, backup automático diário (`newlauncher-backup.timer` + `r2-upload.mjs`) e persistência de firewall isolado `table inet newlauncher_wg` (`newlauncher-nft.service`, **proibido `nft flush ruleset`**).  
**Referências no Repositório:** `infra/docker-compose.yml`, `infra/.env.production.example`, `infra/nginx/newlauncher.conf`, `infra/wireguard-vps/`, `infra/hostinger-coexist/` (incl. `dns-shield/`), `infra/backup/`, `infra/monitoring/`, `backend/Dockerfile`, `web/Dockerfile`, `backend/migrations/` (`001`–`011`).

---

## 1. Arquitetura Separada de Produção

O **NewLauncher v2.0** impõe separação física e de rede entre o **Control Plane + Distribuição Direta de Arquivos** e as **VPS WireGuard Brasil (São Paulo)**. Essa separação impede que downloads de APKs, imagens de banners White Label, chamadas de painel administrativo e tráfego de banco de dados consumam banda ou exponham a infraestrutura de túnel VPN.

```mermaid
flowchart TB
    subgraph Internet["Internet Pública"]
        TV["TV Box / Android TV\n(NewLauncher TV)"]
        Partner["Navegador Revendedor\n(/partner)"]
        Master["IPs Admin Autorizados\n(/master)"]
        Installer["Windows Técnico\n(NewLauncher Installer)"]
    end

    subgraph ControlPlane["Host 1 — Stack Central (Docker Compose)"]
        Nginx["Nginx 1.27.3 TLS\n(80 -> 443 | Rate Limit | HSTS)"]
        Web["newlauncher-web\n(Nginx estático :80 | read_only)"]
        API["newlauncher-backend\n(Node 26 :3333 | read_only)"]
        Storage[("private_storage / MinIO\n(APKs e Banners via URL assinada)")]
        PG[("PostgreSQL 16.6\n(39 tabelas + 32 FORCE RLS)\nRede internal: true")]
        Prom["Prometheus v2.55.1\n(127.0.0.1:9090)"]
        PGExp["postgres-exporter\n(:9187)"]
    end

    subgraph VPNFleet["Hosts 2..N — Frota Multi-VPS WireGuard Brasil (SP)"]
        VPS1["VPS SP-01 (Primária)\nwg0: 10.90.1.1/24 | fd90:4e4c::1/64\nnftables anti-proxy + wg-agent"]
        VPS2["VPS SP-02 (Failover)\nwg0: 10.90.2.1/24 | fd90:4e4c:2::1/64\nnftables anti-proxy + wg-agent"]
    end

    TV -- "HTTPS direto (config, heartbeat, APKs/banners FORA da VPN)" --> Nginx
    Partner -- "HTTPS" --> Nginx
    Master -- "HTTPS (allowlist $master_admin_allowed)" --> Nginx
    Installer -- "HTTPS (enrollment/jobs)" --> Nginx

    Nginx --> Web
    Nginx --> API
    API --> PG
    API --> Storage
    Prom --> API
    Prom --> PGExp
    PGExp --> PG

    TV -. "UDP 51820 SOMENTE sob falha comprovada de rota direta\n(allowlist estrita apenas app TV autorizado)" .-> VPS1
    TV -. "Failover automático se SP-01 degradar/lotar" .-> VPS2
    VPS1 -- "POST /api/v1/infra/wg-agent/heartbeat\n(X-VPN-Server-Key + allowlist $wg_vps_allowed)" --> Nginx
    VPS2 -- "POST /api/v1/infra/wg-agent/heartbeat" --> Nginx
```

### Garantias estruturais da topologia
- **Stack Central (`docker-compose.yml`):**
  - `postgres` (PostgreSQL 16 Alpine): isolado em rede Docker `internal: true` (`newlauncher-internal`), sem porta publicada no host.
  - `newlauncher-backend` (Node 26): API REST `/api/v1/*`, somente acessível via Nginx TLS; container `read_only`, `cap_drop: ALL`, `no-new-privileges`, `SEED_ENABLED=false`, `TRUST_PROXY_HOPS=1`, volume gravável `private_storage:/var/lib/newlauncher/storage` (`STORAGE_DIR=/var/lib/newlauncher/storage`, alinhado ao `chown -R node:node /var/lib/newlauncher` do `backend/Dockerfile`).
  - `newlauncher-web`: Painéis **Master** e **Partner White Label** (servidos na porta interna `80` via `web/Dockerfile`) atrás do Nginx TLS.
  - `nginx` (`nginx/newlauncher.conf`): único ponto público (`80 -> 443`), TLS 1.2/1.3, HSTS preload, CSP (`connect-src 'self' https: wss:;`), redirect dedicado **`location = /firevpn-apk`** (`302` + `Cache-Control: no-store` para `newlauncher-firevpn-v1.0.0-release.apk`, preservando `/firevpn` na SPA), blocos **`location ~ ^/api/v1/ws/`** dedicados a WebSocket RFC 6455 (`Upgrade $http_upgrade`, `Connection "upgrade"`, `proxy_read_timeout 900s`, `proxy_send_timeout 900s`, `proxy_buffering off`, `limit_req zone=rl_remote_assist burst=30 nodelay`) declarados **antes** dos blocos `.*/remote-assist/` tanto no vhost principal quanto no vhost Master dedicado, rate limiting granular por perfil de rota (incluindo zona dedicada `rl_remote_assist` `1800r/m` com `proxy_buffering off; proxy_request_buffering off; client_max_body_size 1m;` para `/remote-assist/`), exact match bloqueando `/metrics` e `/api/v1/infra/metrics` (`404`), upload limitado a `100m` em Partner e Master sem `^~` anulando blocos regex, separação de tráfego administrativo (`/master` e `/api/v1/master/*` com allowlist de go-live `$master_admin_allowed` e log próprio `master_access.log`), volume `private_storage:/var/lib/newlauncher/storage:ro` e **distribuição direta de APKs/banners (`/api/v1/files/*`) FORA das VPS VPN** (com bloqueio por IP de saída das VPS VPN via `geo $is_vpn_egress_ip`).
  - `private_storage` / `minio` (profile opcional `s3-storage`): armazenamento privado de APKs e assets White Label, entregue apenas por URL temporária assinada.
  - `prometheus` + `postgres-exporter` (`monitoring/prometheus.yml` + `monitoring/alert-rules.yml`): vinculado estritamente a `127.0.0.1:9090`, autenticando o scrape de `/api/v1/infra/metrics` via Bearer token montado de `./monitoring/scrape_token` (`/etc/prometheus/secrets/scrape_token:ro`).

---

## 2. Pré-Requisitos de Servidores e DNS

### 2.1. Dimensionamento mínimo recomendado (estimativa inicial de infraestrutura)
| Componente | Sistema Operacional | Recursos Mínimos | Portas Públicas | Observações |
|---|---|---|---|---|
| **Stack Central (Control Plane)** | Ubuntu 22.04 ou 24.04 LTS | 2 vCPU, 4 GB RAM, 40 GB SSD NVMe | `80/tcp`, `443/tcp`, SSH restrito | Docker Engine + Docker Compose v2 |
| **Cada VPS WireGuard (Brasil — SP)** | Ubuntu 22.04 ou 24.04 LTS | 1–2 vCPU, 1–2 GB RAM, 20 GB SSD | `51820/udp`, SSH restrito | Latência baixa SP, franquia >= 1 TB/mês, Node.js 26 LTS |

> **Nota de transparência:** Os requisitos acima representam um dimensionamento de referência compatível com os limites configurados em `infra/docker-compose.yml` (somatório de limites de memória dos 6 serviços padrão = 3.072 MB; 3.584 MB com MinIO) e em `infra/wireguard-vps/newlauncher-wg-agent.service` (`MemoryMax=256M`, `CPUQuota=40%`). Capacidade real de banda deve ser aferida no provedor escolhido após o provisionamento.

### 2.2. Registros DNS obrigatórios
Configure registros `A` (e `AAAA` se disponível) apontando para os respectivos servidores:
- `app.<seu-dominio>` e `api.<seu-dominio>` → IP público da Stack Central (Control Plane)
- `master.<seu-dominio>` → IP público da Stack Central (virtual host administrativo dedicado)
- `files.<seu-dominio>` → IP público da Stack Central ou CDN dedicada **fora** das VPS VPN
- `sp01.vpn.<seu-dominio>`, `sp02.vpn.<seu-dominio>` → IPs públicos das VPS WireGuard em São Paulo

---

## 3. Implantação da Stack Central (`infra/docker-compose.yml`)

### 3.1. Serviços orquestrados no Compose
| Serviço | Imagem / Build | Rede(s) Docker | Limite CPU / RAM | Healthcheck |
|---|---|---|---|---|
| `postgres` | `postgres:16.6-alpine` | `newlauncher-internal` (`internal: true`) | `2.0` vCPU / `1024M` | `pg_isready` a cada 10s |
| `minio` *(opcional: `--profile s3-storage`)* | `minio/minio:RELEASE.2025-02-28T09-55-16Z` | `newlauncher-internal` | `1.0` vCPU / `512M` | `mc ready local` a cada 15s |
| `newlauncher-backend` | Build de `../backend/Dockerfile` (`node:26-alpine`) | `internal`, `edge`, `monitoring` | `2.0` vCPU / `1024M` | `GET http://127.0.0.1:3333/api/v1/health` a cada 15s |
| `newlauncher-web` | Build de `../web/Dockerfile` (`node:22-alpine` → `nginx:1.27.3-alpine`) | `newlauncher-edge` | `0.5` vCPU / `128M` | `wget http://127.0.0.1:80/` a cada 20s |
| `nginx` | `nginx:1.27.3-alpine` | `newlauncher-edge`, `newlauncher-monitoring` | `1.0` vCPU / `256M` | `wget http://127.0.0.1:8081/nginx-health` a cada 15s |
| `postgres-exporter` | `prometheuscommunity/postgres-exporter:v0.16.0` | `internal`, `monitoring` | `0.25` vCPU / `128M` | Scrape `:9187` |
| `prometheus` | `prom/prometheus:v2.55.1` (`127.0.0.1:9090`) | `newlauncher-monitoring` | `0.5` vCPU / `512M` | `wget http://127.0.0.1:9090/-/healthy` a cada 20s |

### 3.2. Configuração de `.env.production` (alinhada com `backend/src/config/env.ts`)
Copie o template com permissão restrita `0600`:

```bash
cd /opt/newlauncher/infra
cp .env.production.example .env.production
chmod 600 .env.production
```

Gere chaves criptográficas independentes com `openssl rand -hex 32` para **cada** segredo. Em `NODE_ENV=production`, a função `validateProductionConfig()` em `backend/src/config/env.ts` aplica **fail-fast** na inicialização se qualquer segredo estiver ausente, possuir menos de 32 caracteres ou mantiver prefixo `nl2_dev_`.

| Variável | Uso Real no Backend / Infra | Valor Obrigatório em Produção |
|---|---|---|
| `APP_VERSION` | Tag das imagens Docker (`newlauncher/backend`, `newlauncher/web`) | `2.0.0` |
| `NODE_ENV` | Ativa fail-fast de segredos e desativa seeds por padrão | `production` |
| `TZ` | Fuso horário dos containers | `America/Sao_Paulo` |
| `PUBLIC_DOMAIN` / `ADMIN_DOMAIN` / `FILES_DOMAIN` | Domínios separados para API/Partner, Master e Arquivos | Domínios reais com TLS |
| `PUBLIC_API_BASE_URL` | Base usada pelo backend para gerar URLs assinadas `/api/v1/files/:token` | `https://app.<seu-dominio>` |
| `CORS_ORIGINS` | Origens permitidas no cabeçalho CORS | `https://app.<dom>,https://master.<dom>` |
| `TLS_CERTS_DIR` | Diretório no host montado em `/etc/nginx/certs:ro` (`fullchain.pem`, `privkey.pem`) | Ex.: `/etc/letsencrypt/live/newlauncher` |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | Credenciais do PostgreSQL 16 | Senha forte >= 32 caracteres |
| `DATABASE_URL` | String de conexão do `PostgresAdapter` | `postgres://...@postgres:5432/newlauncher` |
| `JWT_SECRET` | Assinatura HS256 dos tokens de acesso/dispositivo | `openssl rand -hex 32` (único) |
| `PASSWORD_PEPPER` | Pepper global combinado ao `scrypt` + salt por usuário | `openssl rand -hex 32` (único) |
| `POLICY_HMAC_SECRET` | Assinatura HMAC-SHA256 das políticas VPN (deve coincidir com a chave validada no app Android) | `openssl rand -hex 32` (único) |
| `COMMAND_HMAC_SECRET` | Assinatura HMAC-SHA256 dos **27 comandos remotos** (`PREDEFINED_REMOTE_COMMANDS`) | `openssl rand -hex 32` (único) |
| `FILE_URL_SECRET` | Assinatura HMAC dos links temporários `/api/v1/files/:token` | `openssl rand -hex 32` (único) |
| `FILE_TOKEN_TTL_SECONDS` | Validade do link de download direto | `900` (15 minutos; mínimo 60s) |
| `MFA_ISSUER` | Nome exibido no aplicativo autenticador TOTP | `NewLauncher Master` |
| `TRUST_PROXY_HOPS` | Permite ler `X-Real-IP` do Nginx/Traefik sem permitir spoof externo | `1` (obrigatório atrás do proxy) |
| `SEED_ENABLED` / `SEED_DEMO_RESELLERS` | Impede criação de credenciais padrão ou revendedores demo em produção | **`false` / `false`** |
| `STORAGE_DRIVER` / `R2_*` / `STORAGE_DIR` | Armazenamento **Cloudflare R2** (`r2` recomendado em produção, fail-fast se faltar `R2_ENDPOINT`/`R2_BUCKET_NAME`/`R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`) ou fallback `local` em `/var/lib/newlauncher/storage` | `r2` + `R2_REDIRECT_DOWNLOADS=true` |
| `LAUNCHER_APK_DOWNLOAD_URL` / `PIX_APP_APK_DOWNLOAD_URL` / `FIRE_VPN_APK_DOWNLOAD_URL` | URLs públicas de produção no Cloudflare R2 para NewLauncher TV (`v5.1.0`), NewLauncher PIX (`v1.0.1`) e **NewLauncher Fire VPN (`v1.0.0`)** | `https://media.nossacidade.site/releases/newlauncher-tv-v5.1.0-release.apk`, `.../newlauncher-pix-v1.0.1-release.apk` e `.../newlauncher-firevpn-v1.0.0-release.apk` |
| `DOWNLOADER_SHORT_CODE` / `FIRE_VPN_DOWNLOADER_CODE` | Códigos numéricos curtos opcionais (`4–10` dígitos) do app Downloader para TV Box (`v5.1.0`) e **Fire VPN (`v1.0.0`)** — fallbacks quando `platform_monetization_settings.{downloader_short_code,firevpn_downloader_code}` estiverem vazios | Opcionais (ex.: vazio ou 4–10 dígitos gerenciados no Painel Master) |
| `DNS_SHIELD_ENABLED` / `DNS_SHIELD_SERVER_IPV4` / `LAUNCHER_SIGNING_CERT_SHA256` | Configuração do Escudo DNS Anti-Malware (`v5.0.0+`) e cert SHA-256 oficial do QR Code Android Enterprise | `true` / `10.90.1.1` / `f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87` |
| `WG_AGENT_HMAC_PEPPER` | Segredo auxiliar de autenticação de agentes WireGuard | `openssl rand -hex 32` (único) |
| `PROMETHEUS_SCRAPE_TOKEN` / `PROMETHEUS_SCRAPE_TOKEN_FILE` | Token Bearer exigido em `GET /api/v1/infra/metrics` e arquivo montado em `/etc/prometheus/secrets/scrape_token:ro` (25 variáveis totais alinhadas ao `docker-compose.yml`) | `openssl rand -hex 24` + gravar mesmo valor em `./monitoring/scrape_token` |
| `ALERT_WEBHOOK_URL` | Webhook para alertas críticos (falha VPS, violação app protegido) | URL interna/HTTPS |

### 3.3. Migrations PostgreSQL 16 + RLS Automático (**39 Tabelas / 32 `FORCE RLS`**)
O volume `../backend/migrations:/docker-entrypoint-initdb.d:ro` e o executor idempotente `runPostgresMigrations()` em `backend/src/db/migrate.ts` aplicam as **11 migrations oficiais**:
1. `001_init_schema.sql` — cria as 31 tabelas base, constraints e chaves estrangeiras.
2. `002_rls_and_indexes.sql` — cria os índices compostos liderados por `tenant_id`, as funções `nl_is_super_admin()` e `nl_current_tenant_id()`, e ativa `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` em 22 tabelas multi-tenant e 3 tabelas híbridas (`applications`, `alerts`, `security_events`).
3. `003_seed_protected_apps.sql` — popula os **127 aplicativos protegidos imutáveis** fora da VPN (`schema_version: 2.3.0`, `ON CONFLICT (package_name) DO NOTHING`).
4. `004_commercial_v3.sql` — adiciona colunas de Plano Fixo/PIX em `tenants`, vencimento/AES-256-GCM/`pix_cent_code` em `customers`, trava/mensagem em `devices`, `short_code_hash` em `enrollment_tokens` e cria a **32ª tabela `pix_payments`** (`ENABLE + FORCE RLS`).
5. `005_monetization_ai_v4.sql` — adiciona cotas da 1ª montagem, `change_credits` e IA GPT-6 Luna em `tenants`, e cria **4 tabelas**: `platform_monetization_settings` (singleton), `reseller_upgrade_orders` (`FORCE RLS`), `reseller_quota_ledger` (`FORCE RLS`) e `ai_usage_logs` (`FORCE RLS`).
6. `006_customer_quick_link_v41.sql` — adiciona `customers.quick_install_code` + índice único parcial.
7. `007_device_ip_and_download_tracking_v41.sql` — adiciona `devices.public_ip`, `customers.last_download_ip` e `customers.last_download_at`.
8. `008_device_visual_override_and_diagnostics.sql` — adiciona `devices.visual_override` (`JSONB`), `visual_override_updated_at`, `last_config_sync_at`, `tv_app_cert_sha256`, `is_default_home`, `install_non_market_apps`, índice parcial `idx_devices_tenant_visual_override` e a **37ª tabela `device_diagnostic_snapshots`** (`ENABLE + FORCE ROW LEVEL SECURITY`).
9. `009_v500_shield_and_remote_assist.sql` — adiciona 7 colunas de blindagem/armazenamento em `devices` (`accessibility_enabled`, `usage_stats_enabled`, `quarantine_enabled`, `quarantined_packages_json`, `quarantine_blocks_count`, `dns_shield_enabled`, `storage_top_apps_json`) e a **38ª tabela `remote_assist_sessions`** (todas PKs/FKs `TEXT`, `ENABLE + FORCE ROW LEVEL SECURITY`).
10. `010_v510_help_requests_and_downloader.sql` — adiciona `downloader_short_code TEXT` em `platform_monetization_settings` e cria a **39ª tabela `device_help_requests`** (todas PKs/FKs `TEXT`, ZERO `UUID`, `ENABLE + FORCE ROW LEVEL SECURITY`) — totalizando **39 tabelas** e **32 com `FORCE ROW LEVEL SECURITY`**.
11. `011_firevpn_device_type.sql` — **ZERO novas tabelas** (mantém exatamente **39 tabelas** e **32 com `FORCE ROW LEVEL SECURITY`**); adiciona `devices.device_type` (`TV_BOX_LAUNCHER|FIRESTICK_VPN_ONLY`), `devices.vpn_operation_mode` (`AUTO_ON_BLOCK|FIXED_24H`), `CHECK` nomeados idempotentes, índice composto `idx_devices_tenant_device_type` e `platform_monetization_settings.firevpn_downloader_code`.

> **Importante:** Como `SEED_ENABLED=false` em produção, crie o primeiro usuário `super_admin` de produção via script controlado ou variável temporária de bootstrap controlada em manutenção (trocando imediatamente a senha e ativando MFA TOTP via `POST /api/v1/auth/mfa/setup` e `/verify`). Nunca deixe `SEED_ENABLED=true` com senha padrão exposto em produção.

### 3.4. Checklist Obrigatório de Go-Live no Nginx (`infra/nginx/newlauncher.conf`)
Antes de subir em produção, edite `infra/nginx/newlauncher.conf` para substituir os domínios de exemplo (`*.newlauncher.example.com`) e **fechar os 3 blocos `geo`**:

1. **`geo $master_admin_allowed`**: altere `default 1;` para **`default 0;`** e adicione exclusivamente os IPs fixos ou rede de gerência corporativa autorizada a acessar `/master`, `/api/v1/master/*` e `master.<seu-dominio>`.
2. **`geo $wg_vps_allowed`**: altere `default 1;` para **`default 0;`** e cadastre exclusivamente os IPs públicos das VPS WireGuard autorizadas a enviar `POST /api/v1/infra/wg-agent/heartbeat`.
3. **`geo $is_vpn_egress_ip`**: mantenha `default 0;` e adicione **todos os IPs públicos de saída** das VPS WireGuard (`<ip_vps>/32 1;`) para garantir HTTP `403` caso qualquer cliente tente baixar APKs/banners por dentro da VPN.
4. **Certificados TLS:** garanta `fullchain.pem` e `privkey.pem` válidos no caminho definido em `TLS_CERTS_DIR` (ex.: Let's Encrypt com renovação automática via `/.well-known/acme-challenge/` já mapeado na porta 80).

### 3.5. Subindo a Stack Central
```bash
cd /opt/newlauncher/infra

# Build e subida dos serviços padrão (storage local em volume privado)
docker compose --env-file .env.production up -d --build

# Ou, caso utilize MinIO S3 privado:
docker compose --env-file .env.production --profile s3-storage up -d --build

# Conferência de saúde dos containers
docker compose --env-file .env.production ps
```

---

## 4. Provisionamento das VPS WireGuard Brasil (São Paulo)

Cada VPS WireGuard deve rodar **dedicada e separada** da Stack Central, preferencialmente em data centers de São Paulo (baixa latência para operadoras brasileiras). O provisionamento é 100% idempotente via `infra/wireguard-vps/setup-wg-vps.sh`.

### 4.1. Esquema Determinístico de Sub-Redes por Nó
| Índice (`--node-index`) | `SERVER_ID` padrão | Sub-Rede IPv4 (`wg0`) | Sub-Rede IPv6 ULA RFC 4193 (`wg0`) | MTU | Porta UDP |
|---|---|---|---|---|---|
| `1` | `vps-sp-01` | `10.90.1.1/24` | `fd90:4e4c::1/64` *(4e4c = "NL" hex)* | `1280` | `51820` |
| `2` | `vps-sp-02` | `10.90.2.1/24` | `fd90:4e4c:2::1/64` | `1280` | `51820` |
| `N` (`3..254`) | `vps-sp-0N` | `10.90.<N>.1/24` | `fd90:4e4c:<hex(N)>::1/64` | `1280` | `51820` |

> **Consistência IPv6:** O backend (`backend/src/modules/vpn/policy.ts`) gera exatamente `fd90:4e4c::<hostHex>/128` para o nó 1 e `fd90:4e4c:<octHex>::<hostHex>/128` para os nós `2..254`, 100% alinhado com o `setup-wg-vps.sh`, `nftables-wg-hardening.conf`, `wg-agent` e `WireGuardTunnelAdapter.kt`.

### 4.2. Passo a Passo em Cada VPS Ubuntu 22.04/24.04 LTS
1. Instale **Node.js 26 LTS** na VPS (o `wg-agent` executa TypeScript nativo no Node 26 sem dependências externas).
2. Copie o diretório `infra/wireguard-vps/` para a VPS (ex.: `/root/wireguard-vps/`).
3. Opcionalmente valide o plano sem alterar o sistema com `--dry-run`:
   ```bash
   sudo ./setup-wg-vps.sh --node-index 1 --server-id vps-sp-01 --dry-run
   ```
4. Execute o provisionamento real:
   ```bash
   sudo ./setup-wg-vps.sh \
     --node-index 1 \
     --wg-port 51820 \
     --ssh-port 22 \
     --server-id vps-sp-01 \
     --api-url https://api.<seu-dominio> \
     --capacity-devices 120 \
     --capacity-mbps 250 \
     --monthly-limit-gb 1000
   ```
5. O que o script executa automaticamente:
   - Instala `wireguard-tools`, `nftables`, `iproute2`, `curl`, `ca-certificates`, `jq` e `unattended-upgrades`.
   - Aplica `/etc/sysctl.d/99-newlauncher-wg.conf` (`ip_forward=1`, IPv6 forwarding, `fq` + `bbr`, `nf_conntrack_max=65536`, `rp_filter=1`, `tcp_syncookies=1`, `vm.swappiness=10`).
   - Gera par de chaves em `/etc/wireguard/wg0.{private,public}.key` (sem sobrescrever chaves existentes) e cria `/etc/wireguard/wg0.conf` com `SaveConfig = false` e `MTU = 1280`.
   - Renderiza `nftables-wg-hardening.conf` com a interface WAN detectada, **valida sintaticamente com `nft -c -f` antes de aplicar** e habilita o serviço `nftables`.
   - Cria usuário de sistema restrito `nl-wg-agent` (`/usr/sbin/nologin`), copia o agente para `/opt/newlauncher/wg-agent`, gera `/etc/newlauncher/wg-agent.env` (`0640 root:nl-wg-agent`) e instala `/etc/systemd/system/newlauncher-wg-agent.service`.
6. **Cadastro no Painel Master e Chave Individual:**
   - Copie a **Chave Pública WG** exibida ao final do script.
   - No Painel Master (`/master/vpn-servers` ou `POST /api/v1/master/vpn-servers`), cadastre a VPS (ex.: `region: "BR-SP"`, `city: "São Paulo"`, `subnet_cidr: "10.90.1.0/24"`, `priority: 10` para SP-01 e `priority: 20` para SP-02).
   - O backend retornará a `agent_key` individual uma única vez. Grave-a em `NL_VPN_SERVER_KEY` dentro de `/etc/newlauncher/wg-agent.env` e reinicie o serviço:
     ```bash
     sudo systemctl restart newlauncher-wg-agent
     sudo journalctl -u newlauncher-wg-agent -n 50 --no-pager
     ```
7. **Atualize o Nginx da Stack Central:** inclua o IP público da nova VPS em `$wg_vps_allowed` e `$is_vpn_egress_ip` e recarregue o Nginx (`docker exec newlauncher-nginx nginx -t && docker exec newlauncher-nginx nginx -s reload`).

### 4.3. Endurecimento da Unit `newlauncher-wg-agent.service`
O agente executa sem privilégios de `root`, utilizando estritamente:
- `User=nl-wg-agent` / `Group=nl-wg-agent`
- `AmbientCapabilities=CAP_NET_ADMIN` e `CapabilityBoundingSet=CAP_NET_ADMIN` (apenas para `wg set` e transação atômica `nft -f -`)
- `NoNewPrivileges=true`, `ProtectSystem=strict`, `ProtectHome=true`, `PrivateTmp=true`, `PrivateDevices=true`, `ProtectKernelModules=true`
- `ReadWritePaths=/var/lib/newlauncher-wg-agent` (exclusivamente para persistência atômica de `traffic-state.json`)
- `MemoryMax=256M`, `CPUQuota=40%`, `TasksMax=64`, `Restart=always` (`RestartSec=5s`)

---

## 5. Backups GFS, Monitoramento e Healthcheck

### 5.1. Backup Automatizado PostgreSQL (`infra/backup/backup-pg.sh`)
- Formato: `pg_dump --format=custom --compress=9 --no-owner --no-privileges`.
- Integridade: gera automaticamente `<arquivo>.sha256` obrigatório para restauração.
- Criptografia em repouso opcional: suporta `BACKUP_ENCRYPTION_METHOD=age` ou `gpg`.
- Retenção **GFS (Grandfather-Father-Son)**: **7 diários** (`daily/`), **4 semanais** (promovidos aos domingos em `weekly/`) e **12 mensais** (promovidos no dia 01 em `monthly/`).
- Telemetria: grava métricas atômicas (`newlauncher_pg_backup_last_success_timestamp_seconds`, `newlauncher_pg_backup_last_size_bytes`, `newlauncher_pg_backup_last_status`) para o alerta `NewLauncherBackupStale` (> 26h).

Agendamento recomendado via `cron` no host da Stack Central (execução diária às 03:00):
```cron
0 3 * * * /opt/newlauncher/infra/backup/backup-pg.sh --backup-dir /var/backups/newlauncher/postgres >> /var/log/newlauncher-backup.log 2>&1
```

### 5.2. Verificação Completa da Stack (`infra/backup/healthcheck-stack.sh`)
Verifica 7 componentes (PostgreSQL + >= 31 tabelas, Backend `/api/v1/health`, Nginx TLS + headers HSTS/nosniff/DENY, Prometheus `/-/ready`, recência + SHA-256 do último backup < 26h, espaço em disco < 85%/95% e MinIO se ativo), retornando exit code `0` (`HEALTHY`), `1` (`DEGRADED`) ou `2` (`CRITICAL`):

```bash
/opt/newlauncher/infra/backup/healthcheck-stack.sh \
  --https-url https://app.<seu-dominio> \
  --backup-dir /var/backups/newlauncher/postgres \
  --json
```

### 5.3. Monitoramento Prometheus (`infra/monitoring/`)
- `prometheus.yml` coleta:
  1. `newlauncher-backend` em `newlauncher-backend:3333/api/v1/infra/metrics` (a cada 15s, autenticado com `authorization: { type: Bearer, credentials_file: /etc/prometheus/secrets/scrape_token }`; gere `./monitoring/scrape_token` antes do `docker compose up` usando `printf '%s' "$PROMETHEUS_SCRAPE_TOKEN" > ./monitoring/scrape_token`)
  2. `newlauncher-postgres` em `postgres-exporter:9187` (a cada 30s)
  3. `newlauncher-wg-vps` em `10.99.0.11:9108` / `10.99.0.12:9108` (via rede privada de gerência — **nunca** expor porta 9108 na WAN pública!)
- `alert-rules.yml` define **12 regras de alerta** distribuídas em 3 grupos:
  - *Control Plane:* `NewLauncherBackendDown`, `NewLauncherPostgresDown`, `NewLauncherPostgresConnectionsHigh` (> 80%), `NewLauncherHighHttp5xxRate` (> 5%).
  - *Frota WireGuard:* `WireGuardServerDown`, `WireGuardServerDegraded`, `WireGuardServerOverloaded`, `WireGuardBandwidthNearLimit` (>= 80%), `WireGuardMonthlyTrafficWarning` (>= 80%), `WireGuardMonthlyTrafficCritical` (>= 95%).
  - *Segurança e Backup:* `NewLauncherAuthBruteForceSpike`, `NewLauncherProtectedAppVpnViolationAttempt` (`event_type="PROTECTED_APP_VPN_VIOLATION"`), `NewLauncherBackupStale` (> 26h).

---

## 6. Implantação Real em Produção Coexistente — Hostinger KVM4 (`infra/hostinger-coexist/`)

A plataforma **NewLauncher v5.1.0** está implantada e endurecida em **produção real** na VPS Hostinger KVM4 (**5 containers**), operando de forma **100% isolada e coexistente** com os serviços pré-existentes do EasyPanel (`easypanel`, `ids-app`, `helena-automation`, `eliving-homolog`, `tvguard-server` e `wg0:51820/UDP`), sem ocupar as portas `80`, `443`, `8080`, `8081`, `51820` ou `:53` do host:

| Componente em Produção (Hostinger KVM4) | Configuração Real Validada |
|---|---|
| **Domínio Oficial & Traefik Hot-Reload** | **`https://nossacidade.site`** (`www.nossacidade.site` → apex) + coexistência legada `https://newlauncher.d9v63q.easypanel.host`, via `/etc/easypanel/traefik/config/newlauncher.yaml` (**zero alteração** em `main.yaml` ou `tvguard-vpn.yaml`) |
| **PostgreSQL 16 Real (`newlauncher-postgres`)** | `postgres:16-alpine` em rede `nl_internal` (`internal: true`), **`39` tabelas** (`001`–`011`), **`32` tabelas com `FORCE ROW LEVEL SECURITY`**, `127` apps protegidos imutáveis |
| **Backend API (`newlauncher-backend`)** | `node:26-alpine` em `127.0.0.1:3333` e `172.18.0.1:3333`, **199 rotas HTTP (`+ 4` aliases `HEAD` = `203` handlers)** em **19 módulos** (incl. `support` e `remote-assist` RAM-only) + **`2` canais WebSocket RFC 6455** (`/api/v1/ws/remote-assist/{operator|device}/:sessionId`), `DOWNLOADER_SHORT_CODE`, `FIRE_VPN_APK_DOWNLOAD_URL` e `FIRE_VPN_DOWNLOADER_CODE` opcionais, Escudo DNS (`DNS_SHIELD_ENABLED=true`, `10.90.1.1`), Provisionamento QR Code, Personalização Individual `devices.visual_override`, Raio-X Remoto v5 + Fast-Poll `5s` + `speedtest-chunk`, hardening 4 MB + magic bytes, logs estruturados, `TRUST_PROXY_HOPS=1`, **Cloudflare R2** (`STORAGE_DRIVER=r2`, `media.nossacidade.site`), IA **GPT-6 Luna**, **`SEED_ENABLED=false`** e **`SEED_DEMO_RESELLERS=false`** em `/etc/newlauncher/newlauncher.env` |
| **Painel Web + Redirects R2 (`newlauncher-web`)** | Nginx em `127.0.0.1:3334` / `172.18.0.1:3334` (`nginx.hostinger.conf` via bind-mount) servindo SPA React 19 (incl. `/firevpn`) + redirects `302` (`Cache-Control: no-store`) Cloudflare R2 (`/tv` e `/apk` → `newlauncher-tv-v5.1.0-release.apk` `7.541.335 B` SHA-256 `7da915a5...`; `/pix-apk` → `newlauncher-pix-v1.0.1-release.apk` SHA-256 `73205e90...`; **`/firevpn-apk` → `newlauncher-firevpn-v1.0.0-release.apk` `15.094.770 B` SHA-256 `4ed8166b...`**) + proxy `/b/:codigo` → `/api/v1/public/dl/:codigo` |
| **WireGuard Isolado (`wg1`) + `wg-agent` + Firewall Isolado** | Interface dedicada **`wg1`** na porta **`51821/UDP`** (`10.90.1.0/24`, `fd90:4e4c:1::/64`), tabela isolada `table inet newlauncher_wg` (`newlauncher-wg.nft` — **JAMAIS usar `nft flush ruleset`!**), `newlauncher-wg-agent` (`node:22-alpine`, ciclo **`2s`**, **`25 Mbps/peer`**, `NL_SYNC_NFTABLES=false`, métricas em `127.0.0.1:9108`) e persistência no boot via **`newlauncher-nft.service`** |
| **Escudo DNS Anti-Malware (`newlauncher-dns-shield` — `v5.0.0`)** | `alpine:3.21` + `dnsmasq` (`network_mode: host`, `read_only: true`, `tmpfs: [/tmp]`, `cap_drop: [ALL]`, `no-new-privileges:true`, usuário `dnsmasq`) escutando em `10.90.1.1:5353` e `127.0.0.1:5353` com **45 domínios / 90 regras** (`0.0.0.0` + `::`) anti-malware/FOTA/BadBox/Vo1d/adware; redirect `nftables` `dstnat` `:53 → :5353` restrito a `wg1 10.90.1.0/24 → 10.90.1.1` dentro de `table inet newlauncher_wg` (drop `:5353` fora de `lo`/`wg1`, zero toque na `:53` do host) |
| **Backup Automático Diário PG16 + R2** | **`newlauncher-backup.timer`** agendado diariamente às **`03:30 UTC`**, gravando dumps comprimidos + `.sha256` em `/var/backups/newlauncher-pg/` (retenção 14 dias) + envio opcional para bucket Cloudflare R2 via `infra/backup/r2-upload.mjs` |

> **ATENÇÃO OPERACIONAL — Bind-mount do `nginx.hostinger.conf`:** como `./nginx.hostinger.conf:/etc/nginx/nginx.conf:ro` é montado como arquivo único no container `newlauncher-web`, sempre que editar `nginx.hostinger.conf` em produção (ex.: ao atualizar `/tv`, `/apk`, `/pix-apk` ou `/firevpn-apk`), execute **`--force-recreate web`**:
> ```bash
> docker compose --env-file /etc/newlauncher/newlauncher.env \
>   -f /opt/newlauncher/infra/hostinger-coexist/docker-compose.hostinger.yml \
>   up -d --force-recreate web
> ```

### 6.1. Migração Portátil para Nova VPS + Novo Domínio (`migrate-export.sh`)
Quando desejar mover o NewLauncher da Hostinger para uma VPS dedicada com domínio próprio, execute `infra/hostinger-coexist/migrate-export.sh`:
```bash
sudo /opt/newlauncher/infra/hostinger-coexist/migrate-export.sh /var/backups/newlauncher-migration
```
O script gera um pacote `.tar.gz` + `.sha256` contendo dump lógico completo do PostgreSQL 16 (`pg_dump --clean --if-exists --no-owner`), `/var/lib/newlauncher/storage`, `/var/lib/newlauncher/downloads` e cópia `0600` de `/etc/newlauncher/newlauncher.env` (sem vazar chaves WireGuard da VPS antiga), acompanhado do roteiro `COMO_MIGRAR_PARA_NOVA_VPS.txt` (trocar apenas `PUBLIC_API_BASE_URL` e `CORS_ORIGINS`, restaurar o SQL e atualizar `endpoint_host`/`public_key` da nova VPS VPN).
