# Relatório de Arquitetura e Medição de Consumo de Banda — NewLauncher v5.1.0

**Versão de referência:** NewLauncher TV **`v5.1.0`** (`schema_version: 2.3.0`)  
**Princípio de Honestidade Metrológica:** Este documento e todos os endpoints da plataforma separam estritamente **Medições Reais de Banda** (coletadas diretamente dos contadores do kernel WireGuard e de sessões encerradas) de **Economia Estimada** (projeção marcada explicitamente com `is_estimate_saved: true`). **Os dois números nunca são misturados nem apresentados como equivalentes.**

---

## 1. Arquitetura de Economia Extrema de Banda VPN

O **NewLauncher `v5.1.0`** elimina o principal gargalo financeiro e operacional das VPNs tradicionais em TV Boxes: o roteamento indiscriminado de tráfego pesado pelas VPS.

### 1.1. Matriz de Classificação de Tráfego
| Tipo de Tráfego / Aplicativo | Rota Efetiva | Passa pela VPS VPN? | Mecanismo de Garantia |
|---|---|---|---|
| **YouTube, YouTube TV, SmartTube, YouTube Kids** | Internet direta do cliente | **NUNCA (0%)** | Lista imutável de **127 pacotes + 8 prefixos** protegidos + allowlist positiva exclusiva |
| **Netflix, Prime Video, Disney+, Max, HBO, Globoplay, Apple TV, Paramount+, Claro tv+, Vivo Play, SKY+, Spotify, Deezer** | Internet direta do cliente | **NUNCA (0%)** | Lista imutável de **127 pacotes + 8 prefixos** protegidos + bloqueio HTTP `422` |
| **Bancos Brasileiros, Carteiras Digitais & Gov.br (12 pacotes)** | Internet direta do cliente | **NUNCA (0%)** | Lista imutável antifraude fora da VPN |
| **Navegadores, Downloaders (Downloader/Send Files/X-plore) & Lojas** | Internet direta do cliente | **NUNCA (0%)** | Lista imutável + 8 prefixos (`com.android.`, `com.google.android.`, `android.`, `com.newlauncher.`, `com.tvguard.`, `com.amazon.`, `com.apple.atve.`, `com.xiaomi.mitv.`) |
| **Download de APKs (`/tv`, `/apk`, `/pix-apk`, `/b/:codigo`) e Banners/Logos White Label** | Internet direta via **Cloudflare R2** (`media.nossacidade.site`) / `/api/v1/files/:token` | **NUNCA (0%)** | `com.newlauncher.tv` protegido + entrega R2 (egress zero) + bloqueio `geo $is_vpn_egress_ip` (`403`) no Nginx standalone |
| **Telemetria, Heartbeats, Licenças, Clean Report, Raio-X (`diagnostics-report` + `speedtest-chunk`), SOS (`help-request`), Acesso Remoto Visual (`remote-assist/*` e `WS /api/v1/ws/remote-assist/device/*` RAM-only) e Comandos (`/api/v1/device/*`)** | Internet direta do cliente | **NUNCA (0%)** | `DirectNetworkHttpClient` (`NOT_VPN` + `openDirectTcpSocket`) e processo `:app` fora de `addAllowedApplication()` |
| **App Comercial de TV Autorizado — rota direta saudável** | Internet direta do cliente (`DIRECT_OK`) | **NÃO (0%)** | Política **Direct-First**: abrir o app de TV não ativa VPN |
| **App Comercial de TV Autorizado — falha de rota ISP (DNS vs DoH / TLS reset) ou Modo Turbo** | Túnel WireGuard seletivo (`wg1`/`wg0`, `25 Mbps/peer`, `Keepalive 15s`, `MTU 1280`, Escudo DNS `10.90.1.1`) | **SIM (somente durante a falha / Modo Turbo)** | 8 Guardiões + checagem de retorno direto no modo automático + desligamento por inatividade (`5 min` automático / `10 min` no Modo Turbo com piso `5 KB/s`) |

---

## 2. Instrumentação Real e Endpoints de Telemetria

### 2.1. Cadeia de Coleta de Medições Reais
```mermaid
flowchart LR
    WG["Kernel WireGuard (wg0)\n`wg show wg0 dump`\n(rx_bytes / tx_bytes reais)"] --> Agent["wg-agent (Node 26)\nTrafficTracker + evaluateServerHealth"]
    Agent -- "1) GET :9108/metrics\n(Prometheus texto)" --> Prom["Prometheus Stack Central"]
    Agent -- "2) POST /api/v1/infra/wg-agent/heartbeat\n(X-VPN-Server-Key | a cada 30s)" --> API["NewLauncher Backend"]
    TV["NewLauncher TV (:app)\nPOST /api/v1/device/vpn/session/end"] --> API
    API --> DB[("PostgreSQL 16\n`vpn_servers`, `vpn_sessions`,\n`traffic_metrics`")]
    API -- "GET /api/v1/infra/metrics" --> Prom
    API -- "GET /api/v1/master/metrics/bandwidth\nGET /api/v1/master/overview\nGET /api/v1/partner/overview" --> Web["Painéis Master e Partner"]
```

> **Nota transparente sobre o schema de banco de dados:** Na implementação real (`backend/migrations/001`–`010`, **39 entidades** / **32 com `FORCE RLS`**), os snapshots periódicos de uso de banda por servidor, revendedor, dispositivo e dia (`period_bucket = YYYY-MM-DD`) residem na tabela **`traffic_metrics`** (além do histórico por sessão em **`vpn_sessions`**, snapshots de Raio-X em **`device_diagnostic_snapshots`**, pedidos SOS em **`device_help_requests`**, metadados de sessões de suporte visual em **`remote_assist_sessions`** e acumulados instantâneos por servidor em **`vpn_servers`**).

### 2.2. Cálculo Exato no `wg-agent` (`infra/wireguard-vps/wg-agent/src/metrics-calculator.ts`)
A cada ciclo de sincronização (`NL_SYNC_INTERVAL_SECONDS=2` na produção Hostinger KVM4 sobre `wg1`, com reconciliação imediata `POST /reconcile-now`; configurável `>= 1s` em VPS dedicadas):
1. O agente executa `wg show wg0 dump` via `execFile` (sem shell) e extrai os contadores cumulativos reais `rx_bytes` e `tx_bytes` por `client_public_key`.
2. `TrafficTracker.recordSample()` calcula os deltas por peer tratando corretamente reinicializações da interface (`delta = atual >= anterior ? atual - anterior : atual`).
3. **Banda instantânea real (Mbps):**
   $$\text{current\_bandwidth\_mbps} = \frac{(\Delta\text{RX}_{\text{bytes}} + \Delta\text{TX}_{\text{bytes}}) \times 8}{\Delta t_{\text{segundos}} \times 1{.}000{.}000}$$
4. **Consumo mensal acumulado real (GB decimal):**
   $$\text{monthly\_traffic\_used\_gb} = \frac{\sum (\Delta\text{RX}_{\text{bytes}} + \Delta\text{TX}_{\text{bytes}})}{1{.}000{.}000{.}000}$$
   *(Base decimal $1\text{ GB} = 10^9\text{ bytes}$, padrão de cobrança de franquias de VPS, persistido atomicamente em `/var/lib/newlauncher-wg-agent/traffic-state.json` com virada automática no mês UTC.)*
5. **Saúde automática da VPS (`evaluateServerHealth`):** classifica a VPS em `HEALTHY`, `DEGRADED` (uso >= limite operacional − 15% ou franquia >= 80% ou latência > 120 ms) ou **`OVERLOADED`** (dispositivos ou banda >= limite operacional padrão de 80%/85%, franquia >= 95%, CPU/core >= 0,95 ou RAM >= 95%), bloqueando novos peers e acionando failover automático.

### 2.3. Endpoints de Consulta e Métricas
| Endpoint | Autenticação | Dados Retornados |
|---|---|---|
| `GET /api/v1/infra/metrics` | Rede privada `newlauncher-monitoring` (+ `PROMETHEUS_SCRAPE_TOKEN` opcional; bloqueado `404` no Nginx público) | Formato Prometheus 0.0.4: `http_requests_total`, `newlauncher_security_events_total`, `newlauncher_devices_total`, `newlauncher_vpn_active_devices`, `newlauncher_vpn_servers_total`, `newlauncher_vpn_servers_healthy` |
| `GET http://<mgmt_vps>:9108/metrics` | Rede privada de gerência da VPS (`wg-agent`) | `newlauncher_wg_health_state`, `newlauncher_wg_active_devices`, `newlauncher_wg_configured_peers`, `newlauncher_wg_current_bandwidth_mbps`, `newlauncher_wg_measured_capacity_mbps`, `newlauncher_wg_monthly_traffic_used_gb`, `newlauncher_wg_monthly_traffic_limit_gb`, `newlauncher_wg_peers_reconciled_total` |
| `POST /api/v1/infra/wg-agent/heartbeat` | `X-VPN-Server-Key` + `geo $wg_vps_allowed` | Recebe métricas reais da VPS e `peers[].client_public_key` (e alias `public_key`) com `rx_bytes`/`tx_bytes` reais, atualizando `vpn_servers` e `traffic_metrics` |
| `GET /api/v1/master/metrics/bandwidth` | JWT `super_admin` | Totais globais + quebra `by_server`, `by_reseller` e `by_device` (top 100), separando explicitamente campos `measured_*` vs `estimated_saved_bytes` + `is_estimate_saved: true` + `estimation_disclaimer` |
| `GET /api/v1/master/overview` e `GET /api/v1/partner/overview` | JWT Master / Partner | Resumo de dispositivos diretos vs VPN, `measured_vpn_rx_bytes`, `measured_vpn_tx_bytes`, `measured_vpn_total_bytes` e `estimated_saved_bytes` com flag `is_estimate_saved: true` |

---

## 3. Separação Rigorosa: Medições Reais vs. Economia Estimada

### 3.1. O Que É **Medição Real** (Fato Observado)
- **`measured_vpn_rx_bytes` e `measured_vpn_tx_bytes`:** bytes efetivamente transportados pelo túnel WireGuard, coletados via `wg show wg0 dump` (enviado pelo `wg-agent`) e via encerramento de sessão (`POST /api/v1/device/vpn/session/end`).
- **`current_bandwidth_mbps` e `monthly_traffic_used_gb`:** taxa de transferência e volume mensal calculados sobre os deltas reais dos contadores da interface `wg0`.
- **`vpn_sessions_count` e `direct_sessions_count`:** contagem efetiva de sessões VPN encerradas/observadas e heartbeats de reprodução direta recebidos pelo backend.
- **Nota de estágio atual:** Em ambiente de bancada local pré-produção (sem frota de clientes reais conectada às VPS em São Paulo), os valores medidos em banco refletem exclusivamente testes sintéticos/E2E de validação. Métricas de produção só existem após o go-live com TV Boxes reais.

### 3.2. O Que É **Economia Estimada** (Projeção Declarada)
- **Implementação no código (`backend/src/modules/enrollment/routes.ts:681-709`):** quando uma TV Box reporta heartbeat com `isPlaying === true && directOk === true && vpnActive === false`, o backend registra `direct_sessions_count + 1` e soma um incremento conservador explícito de:
  $$\Delta\text{estimated\_saved\_bytes} = 15 \times 1024 \times 1024 = 15{.}728{.}640\text{ bytes} \approx 15\text{ MiB por intervalo de reprodução direta}$$
- Todo registro e toda resposta JSON carregam obrigatoriamente **`"is_estimate_saved": true`** e o aviso textual (`estimation_disclaimer`):
  > *"measured_vpn_rx_bytes e measured_vpn_tx_bytes são bytes reais medidos no túnel WireGuard; estimated_saved_bytes é uma estimativa de economia por reprodução em internet direta."*

### 3.3. Simulação Paramétrica Ilustrativa (ESTIMATIVA — Não É Medição Real)
Para dimensionamento preliminar de capacidade (considerando um perfil ilustrativo de vídeo HD de ~`4 Mbps` = `~1,8 GB/hora` de consumo médio durante 3 horas/dia por TV Box ativa, mais ~`2 horas/dia` de YouTube/Netflix a `5 Mbps` = `~2,25 GB/hora` e `150 MB/mês` de updates/banners):

| Componente de Tráfego por TV Box / Mês *(Estimativa)* | Modelo VPN Global Contínua | Modelo NewLauncher Smart VPN Seletiva (ex.: 10% do tempo de TV em falha de rota ISP) | Redução Estimada de Banda na VPS |
|---|---|---|---|
| Streaming terceiro (YouTube/Netflix/etc.) | ~`135 GB/mês` pela VPN | **`0 GB/mês`** (100% fora da VPN) | **100%** |
| Updates de APK, banners e API | ~`0,15 GB/mês` pela VPN | **`0 GB/mês`** (100% fora da VPN) | **100%** |
| App comercial de TV (3h/dia × 30d = 90h) | ~`162 GB/mês` pela VPN | **~`16,2 GB/mês`** pela VPN *(somente 10% com falha de rota)* | **90%** |
| **Total Estimado na Infraestrutura VPN / TV Box** | **~`297 GB/mês`** | **~`16,2 GB/mês`** | **~94,5%** *(estimativa)* |

> **Ressalva obrigatória:** A tabela acima é uma **modelagem estimativa** para planejamento de capacidade. A taxa real de acionamento da Smart VPN depende da qualidade de peering das operadoras locais (ISPs) dos clientes finais e deverá ser acompanhada após a implantação pelos contadores reais em `GET /api/v1/master/metrics/bandwidth`.
