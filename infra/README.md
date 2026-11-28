# NewLauncher v2.0 — Infraestrutura, Redes Multi-VPS WireGuard e Operação (Seções 9, 10, 25 e 26)

## 1. Arquitetura Separada de Produção (Seção 9)

A plataforma separa fisicamente o **Control Plane + Distribuição de Arquivos** das **VPS WireGuard Brasil (São Paulo)**:

- **Stack Central (`docker-compose.yml`):**
  - `postgres` (PostgreSQL 16 Alpine): isolado em rede Docker `internal: true` (`newlauncher-internal`), sem porta publicada no host.
  - `newlauncher-backend` (Node 26): API REST `/api/v1/*`, somente acessível via Nginx TLS; container `read_only`, `cap_drop: ALL`, `no-new-privileges`, `SEED_ENABLED=false`, `TRUST_PROXY_HOPS=1`, volume gravável `private_storage:/var/lib/newlauncher/storage` (`STORAGE_DIR=/var/lib/newlauncher/storage`, alinhado ao `chown node:node` do `backend/Dockerfile`).
  - `newlauncher-web`: Painéis **Master** e **Partner White Label** (servidos na porta interna `80` via `web/Dockerfile`) atrás do Nginx TLS.
  - `nginx` (`nginx/newlauncher.conf`): único ponto público (`80 -> 443`), TLS 1.2/1.3, HSTS preload, CSP, rate limiting granular (`rl_auth`, `rl_master`, `rl_api`, `rl_device`, `rl_wg_agent`, `rl_files`), upload limitado a `100m` em Partner e Master alinhado ao backend, bloqueio exato `=` em `/api/v1/infra/metrics`, separação de tráfego administrativo (`/master` e `/api/v1/master/*` com allowlist de go-live `$master_admin_allowed` e log próprio `master_access.log`) e **distribuição direta de APKs/banners (`/api/v1/files/*`) FORA das VPS VPN** (com bloqueio por IP de saída das VPS VPN via `geo $is_vpn_egress_ip`).
  - `private_storage` / `minio` (profile opcional `s3-storage`): armazenamento privado de APKs e assets White Label, entregue apenas por URL temporária assinada.
  - `prometheus` + `postgres-exporter` (`monitoring/prometheus.yml` + `monitoring/alert-rules.yml`): vinculado estritamente a `127.0.0.1:9090`, autenticando no `/api/v1/infra/metrics` com `Authorization: Bearer` via `credentials_file` (`/etc/prometheus/secrets/scrape_token`, copiado de `monitoring/scrape_token.example`).

- **Frota Multi-VPS WireGuard Brasil — São Paulo (`wireguard-vps/`):**
  - Cada VPS roda apenas túnel WireGuard (`wg0`, MTU `1280`, IPv4 `10.90.<X>.1/24` + IPv6 ULA RFC 4193 `fd90:4e4c::1/64` no nó 1 — onde `4e4c` é `"NL"` em hex válido — e `fd90:4e4c:<hex>::1/64` nos demais), firewall `nftables` anti-proxy-público e o agente `newlauncher-wg-agent`.
  - Provisionamento idempotente para Ubuntu 22.04/24.04 LTS em VPS compactas (1–2 vCPU / 1–2 GB RAM):
    ```bash
    sudo ./wireguard-vps/setup-wg-vps.sh \
      --node-index 1 \
      --server-id vps-sp-01 \
      --api-url https://api.newlauncher.example.com \
      --server-key "<CHAVE_INDIVIDUAL_DA_VPS>"
    ```

## 2. Proteções Anti-Proxy-Público (`wireguard-vps/nftables-wg-hardening.conf`)

1. Política padrão `drop` em `input` e `forward`.
2. **Bloqueio de peer-to-peer:** `iifname wg0 oifname wg0 drop` (isolamento total entre TV Boxes).
3. **Bloqueio de redes privadas/metadados:** nega destino RFC1918, CGNAT `100.64.0.0/10`, link-local/cloud metadata `169.254.0.0/16`, loopback, multicast e ULA IPv6.
4. **Bloqueio de portas abusivas:** SMTP (`25, 465, 587`), NetBIOS/SMB/RPC (`135, 137-139, 445`), amplificação UDP (`17, 19, 111, 123, 161, 162, 389, 1900, 11211`), DNS aberto/externo (bloqueia porta 53 na WAN e restringe saída apenas a resolvers confiáveis com rate limit `15/s`), proxies abertos (`1080, 3128, 8118, 9050`), BitTorrent (`6881-6999`), Telnet/RDP e bancos de dados.
5. **NAT e Forward restritos a peers autenticados:** apenas IPs presentes nos sets dinâmicos `@authorized_peers_v4` / `@authorized_peers_v6` (sincronizados pelo `wg-agent`) recebem forward e `masquerade`.
6. **Limites por peer:** máximo `64` conexões simultâneas (`ct count over 64`) e taxa máxima de `30 novas conexões/s` (burst `60`).

## 3. Agente de Controle WireGuard (`wireguard-vps/wg-agent/`)

- Escrito em TypeScript estrito compatível nativamente com **Node 26** (zero dependências de runtime, baixo consumo de RAM).
- Executa sob `systemd` (`newlauncher-wg-agent.service`) com usuário restrito `nl-wg-agent` e apenas `CAP_NET_ADMIN`.
- Sincroniza com `POST /api/v1/infra/wg-agent/heartbeat` via header `X-VPN-Server-Key`:
  - Faz parser real de `wg show wg0 dump` (sem jamais vazar chaves privadas ou PSK);
  - Calcula deltas RX/TX, banda real em Mbps, consumo mensal em GB (com persistência atômica em disco) e estado de saúde (`HEALTHY` / `DEGRADED` / `OVERLOADED` / `OFFLINE`);
  - Aplica peers autorizados (`wg set wg0 peer <pub> allowed-ips <ip>`) e revoga peers expirados/suspensos automaticamente (primeiro revoga, depois aplica, e atualiza os sets `nftables` em transação atômica única via `nft -f -`).
- Executar testes automatizados localmente:
  ```bash
  cd wireguard-vps/wg-agent
  npm test
  ```

## 4. Backup, Restore e Healthcheck (`backup/`)

- **Backup diário/semanal/mensal (GFS 7d / 4w / 12m + SHA-256 + criptografia opcional `age`/`gpg`):**
  ```bash
  ./backup/backup-pg.sh --backup-dir /var/backups/newlauncher/postgres
  ```
- **Restauração segura (exige `--confirm-restore`, valida SHA-256 e confere >= 31 tabelas):**
  ```bash
  ./backup/restore-pg.sh \
    --file /var/backups/newlauncher/postgres/daily/newlauncher_newlauncher_20261127T030000Z.dump \
    --confirm-restore
  ```
- **Verificação completa de saúde da stack (`--json` suportado):**
  ```bash
  ./backup/healthcheck-stack.sh --https-url https://app.newlauncher.example.com --json
  ```
