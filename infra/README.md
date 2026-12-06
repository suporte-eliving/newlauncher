# NewLauncher — Infraestrutura, Produção Coexistente Hostinger KVM4, R2 e Multi-VPS WireGuard

> **Baseline atual:** NewLauncher TV `v5.1.0` · **NewLauncher Fire VPN `v1.0.0`** · NewLauncher PIX `v1.0.1` · PostgreSQL 16 (`39` tabelas / `32` `FORCE RLS`, migrations `001`..`011`) · `5` containers Hostinger Coexist (incl. `newlauncher-dns-shield`) · WebSocket RFC 6455 (`/api/v1/ws/`) · Domínio oficial `https://nossacidade.site` · Mídia/APKs em Cloudflare R2 (`https://media.nossacidade.site`).

---

## 1. Modo de Produção Atual: Stack Coexistente Hostinger KVM4 (`hostinger-coexist/`)

A produção ativa roda na VPS Hostinger KVM4 em modo **100% isolado e coexistente** com os serviços pré-existentes (`easypanel`, `easypanel-traefik`, `ids-app`, `helena-automation`, `eliving-homolog`, `tvguard-server` e interface `wg0:51820/UDP`):

- **Arquivo Compose:** `infra/hostinger-coexist/docker-compose.hostinger.yml` (`name: newlauncher`, **`5` containers**)
  - `postgres` (`postgres:16-alpine`, `newlauncher-postgres`): rede `nl_internal` (`internal: true`), sem porta pública, volume `/var/lib/newlauncher/postgres`.
  - `backend` (`../../backend/Dockerfile`, `node:26-alpine`, `newlauncher-backend`): lê `/etc/newlauncher/newlauncher.env`, `NODE_ENV=production`, `TRUST_PROXY_HOPS=1`, **`SEED_ENABLED=false`**, **`SEED_DEMO_RESELLERS=false`**, `DNS_SHIELD_ENABLED=true`, `DNS_SHIELD_SERVER_IPV4=10.90.1.1`, `DOWNLOADER_SHORT_CODE`, `FIRE_VPN_APK_DOWNLOAD_URL` (`https://media.nossacidade.site/releases/newlauncher-firevpn-v1.0.0-release.apk`) e `FIRE_VPN_DOWNLOADER_CODE` (opcionais, fallback do `install-kit`), storage **Cloudflare R2** (`STORAGE_DRIVER=r2`, egress R$ 0) com fallback local `/var/lib/newlauncher/storage`, publicado apenas em `127.0.0.1:3333` e `172.18.0.1:3333`.
  - `web` (`../../web/Dockerfile`, `newlauncher-web`): Nginx estático servindo SPA React 19 (incluindo `/firevpn` via `try_files`) + redirects 302 (`Cache-Control: no-store`) para Cloudflare R2 (`/tv` e `/apk` → `newlauncher-tv-v5.1.0-release.apk`, `/pix-apk` → `newlauncher-pix-v1.0.1-release.apk`, **`/firevpn-apk` → `newlauncher-firevpn-v1.0.0-release.apk`**) + proxy `/b/:codigo` → `/api/v1/public/dl/:codigo`. Publicado apenas em `127.0.0.1:3334` e `172.18.0.1:3334`.
  - `wg-agent` (`hostinger-coexist/Dockerfile.wg-agent`, `node:22-alpine`, `newlauncher-wg-agent`): `network_mode: host`, `cap_add: [NET_ADMIN]`, gerencia exclusivamente `wg1` (`10.90.1.0/24`, `fd90:4e4c:1::/64`, porta `51821/UDP`), ciclo **`NL_SYNC_INTERVAL_SECONDS=2`**, shaping **`NL_WG_PEER_MAX_MBPS=25`**, `NL_SYNC_NFTABLES=false`, capacidade nominal `150` devices / `500 Mbps` / `4000 GB` (`85%`), métricas em `127.0.0.1:9108`.
  - `dns-shield` (`hostinger-coexist/dns-shield/Dockerfile`, `alpine:3.21` + `dnsmasq` + `bind-tools`, `newlauncher-dns-shield` — **`v5.0.0`**): `network_mode: host`, `read_only: true`, `tmpfs: [/tmp]`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, usuário não-root `dnsmasq`, escuta em `10.90.1.1:5353` e `127.0.0.1:5353` (`bind-dynamic`, upstreams `1.1.1.1`/`8.8.8.8`/`9.9.9.9`) bloqueando **45 domínios / 90 regras** (`0.0.0.0` + `::`) em `blocklist-tvbox.conf` (7 droppers FOTA chineses, 21 proxywares/botnets BadBox & Vo1d e 17 SDKs de adware/telemetria invasiva de TV Box, com zero falso positivo). Healthcheck valida resolução de `nossacidade.site` e sinkhole `adups.com -> 0.0.0.0`.
- **Traefik Hot-Reload Dedicado (`hostinger-coexist/traefik-newlauncher.yaml`):**
  - Instalado em `/etc/easypanel/traefik/config/newlauncher.yaml` (**nunca** edita `main.yaml` nem `tvguard-vpn.yaml`).
  - Roteia `https://nossacidade.site` (redirecionando `www.nossacidade.site` → apex) e preserva `https://newlauncher.d9v63q.easypanel.host` em coexistência, bloqueando `/metrics` e `/api/v1/infra/metrics` externamente.

### Regras Críticas Anti-Quebra em Produção Coexistente

1. **PROIBIDO executar `nft flush ruleset`!** O firewall do NewLauncher (`hostinger-coexist/newlauncher-wg.nft`) opera **exclusivamente** dentro de `table inet newlauncher_wg` (protege portas `3333/3334/9108` na WAN, libera `51821/UDP`, isola `wg1 <-> wg1` e `wg1 <-> wg0`, aplica TCP MSS clamping, NAT IPv4/IPv6 e — desde a `v5.0.0` — `chain prerouting` `dstnat` redirecionando exclusivamente `iifname "wg1" ip saddr 10.90.1.0/24 ip daddr 10.90.1.1` porta `53` UDP/TCP para `:5353`, dropando `:5353` fora de `lo`/`wg1` sem tocar na porta `:53` do host). Deixa `table inet tvguard` (`wg0`), Docker e EasyPanel intactos. Persistido no boot via `newlauncher-nft.service`.
2. **Bind-mount do `nginx.hostinger.conf` exige `--force-recreate web`:** em `docker-compose.hostinger.yml`, `./nginx.hostinger.conf` é montado como arquivo único em `/etc/nginx/nginx.conf:ro`. Sempre que alterar o arquivo (ex.: ao atualizar `/tv`, `/apk`, `/pix-apk` ou `/firevpn-apk`), aplique com:
   ```bash
   docker compose --env-file /etc/newlauncher/newlauncher.env \
     -f /opt/newlauncher/infra/hostinger-coexist/docker-compose.hostinger.yml \
     up -d --force-recreate web
   ```
3. **Portabilidade (`hostinger-coexist/migrate-export.sh`):** exporta dump PG16 + storage + downloads + `.env` (`0600`) com `.sha256` para migração limpa para VPS dedicada + novo domínio.

---

## 2. Arquitetura Standalone Separada (`docker-compose.yml` + `wireguard-vps/`)

Para implantações dedicadas separando fisicamente **Control Plane + Storage/CDN** das **VPS WireGuard Brasil (São Paulo)**:

- **Stack Central (`infra/docker-compose.yml`):**
  - `postgres` (`postgres:16.6-alpine`): rede `newlauncher-internal` (`internal: true`), sem porta publicada no host.
  - `newlauncher-backend` (`node:26-alpine`): container `read_only`, `cap_drop: ALL`, `no-new-privileges`, `SEED_ENABLED=false`, `SEED_DEMO_RESELLERS=false`, `TRUST_PROXY_HOPS=1`, Cloudflare R2 (`STORAGE_DRIVER=r2`) ou volume gravável `private_storage:/var/lib/newlauncher/storage`.
  - `newlauncher-web`: Painéis Master & Partner e site comercial (`nginx:1.27.3-alpine`, porta interna `80`).
  - `nginx` (`nginx/newlauncher.conf`): TLS 1.2/1.3, HSTS preload, CSP (`connect-src 'self' https: wss:;`), redirect dedicado `location = /firevpn-apk` (`302` + `Cache-Control: no-store` para `newlauncher-firevpn-v1.0.0-release.apk`, preservando `/firevpn` na SPA), blocos dedicados **`location ~ ^/api/v1/ws/`** (upgrade WebSocket RFC 6455 `Upgrade`/`Connection "upgrade"`, timeouts `900s`, `proxy_buffering off`, precedendo os blocos `.*/remote-assist/` em ambos os vhosts principal e Master), rate limiting granular (`rl_auth`, `rl_master`, `rl_api`, `rl_device`, `rl_wg_agent`, `rl_files` e `rl_remote_assist` `1800r/m` com `proxy_buffering off` + `client_max_body_size 1m` para `/remote-assist/`), upload `100m`, bloqueio exato `=` em `/api/v1/infra/metrics` (`404`), allowlists de go-live (`$master_admin_allowed`, `$wg_vps_allowed`) e bloqueio de downloads via VPN (`geo $is_vpn_egress_ip` → `403`).
  - `minio` (profile opcional `--profile s3-storage`) e `prometheus` + `postgres-exporter` (`127.0.0.1:9090` com Bearer token em `./monitoring/scrape_token`).

- **Rotas públicas do NewLauncher Fire VPN v1.0.0 (Amazon Fire TV Stick):**
  - `https://nossacidade.site/firevpn` → servida pela SPA React (`FireVpnDownloadPage`, alimentada por `GET /api/v1/public/firevpn-info`);
  - `https://nossacidade.site/firevpn-apk` → `302` (`Cache-Control: no-store`) para `https://media.nossacidade.site/releases/newlauncher-firevpn-v1.0.0-release.apk` (`15.094.770 B`, SHA-256 `4ed8166be9c68a3f42298e766f88a7627a2d15c6ddfdde5315d20a77dfea5150`, fora da VPN — egress zero via Cloudflare R2).
  - Todo tráfego VPN do Fire VPN usa a mesma infraestrutura isolada `wg1:51821/UDP` + `newlauncher-dns-shield` (`10.90.1.1:5353`), respeitando `STRICT_POSITIVE_ALLOWLIST_ONLY` (`127` apps + `8` prefixos fora da VPN).

- **Frota Multi-VPS WireGuard Brasil — São Paulo (`wireguard-vps/`):**
  - Cada VPS dedicada roda WireGuard (`wg0`, MTU `1280`, IPv4 `10.90.<X>.1/24` + IPv6 ULA `fd90:4e4c::1/64` no nó 1 e `fd90:4e4c:<hex>::1/64` nos demais), firewall `nftables` anti-proxy-público (`nftables-wg-hardening.conf`) e `newlauncher-wg-agent` sob `systemd`.
  - Provisionamento idempotente para Ubuntu 22.04/24.04 LTS:
    ```bash
    sudo ./wireguard-vps/setup-wg-vps.sh \
      --node-index 1 \
      --server-id vps-sp-01 \
      --api-url https://nossacidade.site \
      --server-key "<CHAVE_INDIVIDUAL_DA_VPS>"
    ```

## 3. Proteções Anti-Proxy-Público (`wireguard-vps/nftables-wg-hardening.conf`)

1. Política padrão `drop` em `input` e `forward`.
2. **Isolamento peer-to-peer:** `iifname wg0 oifname wg0 drop`.
3. **Bloqueio de redes privadas/metadados:** nega destino RFC1918, CGNAT `100.64.0.0/10`, link-local/cloud metadata `169.254.0.0/16`, loopback, multicast e ULA IPv6.
4. **Bloqueio de portas abusivas:** SMTP (`25, 465, 587`), NetBIOS/SMB/RPC (`135, 137-139, 445`), amplificação UDP (`17, 19, 111, 123, 161, 162, 389, 1900, 11211`), DNS externo aberto (saída restrita a resolvers confiáveis `15/s`), proxies abertos (`1080, 3128, 8118, 9050`), BitTorrent (`6881-6999`), Telnet/RDP e bancos de dados.
5. **NAT e Forward restritos a peers autenticados:** sets dinâmicos `@authorized_peers_v4` / `@authorized_peers_v6` atualizados pelo `wg-agent` via transação atômica `nft -f -`.
6. **Limites por peer:** máximo `64` conexões simultâneas (`ct count over 64`) e taxa máxima de `30 novas conexões/s` (burst `60`).

## 4. Agente de Controle WireGuard (`wireguard-vps/wg-agent/`)

- Escrito em TypeScript estrito compatível nativamente com **Node `>= 22.18.0`** (zero dependências de runtime).
- Sincroniza com `POST /api/v1/infra/wg-agent/heartbeat` via `X-VPN-Server-Key` (e expõe `POST /reconcile-now` autenticado para reconciliação instantânea ao iniciar sessão VPN):
  - Faz parser real de `wg show <iface> dump` (sem jamais vazar chaves privadas ou PSK);
  - Calcula deltas RX/TX, banda real em Mbps, consumo mensal em GB (persistido atomicamente em disco) e estado de saúde (`HEALTHY` / `DEGRADED` / `OVERLOADED` / `OFFLINE`);
  - Revoga peers expirados/suspensos antes de aplicar os autorizados e aplica shaping por peer (`25 Mbps` em produção).
- Testes automatizados locais:
  ```powershell
  cd infra\wireguard-vps\wg-agent
  npm test
  ```

## 5. Backup, Restore, Cloudflare R2 e Healthcheck (`backup/`)

- **Backup diário/semanal/mensal (GFS 7d / 4w / 12m + SHA-256 + upload opcional Cloudflare R2 via `r2-upload.mjs` + criptografia `age`/`gpg`):**
  ```bash
  ./backup/backup-pg.sh --backup-dir /var/backups/newlauncher/postgres
  ```
- **Restauração segura (exige `--confirm-restore`, valida SHA-256 e confere contagem de tabelas — no schema atual `>= 39`, default mínimo do script `--min-tables 31`):**
  ```bash
  ./backup/restore-pg.sh \
    --file /var/backups/newlauncher/postgres/daily/newlauncher_newlauncher_<TIMESTAMP>.dump \
    --min-tables 39 \
    --confirm-restore
  ```
- **Verificação completa de saúde da stack (`--json` suportado):**
  ```bash
  ./backup/healthcheck-stack.sh --https-url https://nossacidade.site --json
  ```
