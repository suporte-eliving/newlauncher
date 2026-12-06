# Estimativa de Custos Operacionais — NewLauncher v5.1.0 (Brasil / São Paulo)

**Versão de referência:** NewLauncher **`v5.1.0`**  
**AVISO TRANSPARENTE DE NATUREZA DOS DADOS:** Todos os valores monetários, consumos médios por aparelho e taxas de acionamento da VPN neste documento são **ESTIMATIVAS DE PLANEJAMENTO OPERACIONAL**, construídas com base em faixas públicas usuais de provedores de nuvem/VPS e no modelo técnico implementado no código. **Não representam faturas medidas em produção.** Valores reais dependem de câmbio USD/BRL, impostos locais (IOF/ISS/PIS/COFINS), descontos contratuais e da taxa real de degradação de rota dos ISPs dos clientes finais.

---

## 1. Premissas Técnicas do Modelo de Custos

A estrutura de custos do **NewLauncher** divide-se em blocos independentes (`infra/hostinger-coexist/` ou `infra/docker-compose.yml` + `infra/wireguard-vps/` + Cloudflare R2):

### 1.1. Bloco A — Custos Fixos (Control Plane + Banco + Cloudflare R2 + IA Opcional)
- Hospeda PostgreSQL 16 (**39 tabelas / 32 `FORCE RLS`**), Backend API (`node:26-alpine`), Painéis Web React 19, Escudo DNS Anti-Malware (`newlauncher-dns-shield`, `alpine:3.21` + `dnsmasq` com consumo mínimo de RAM), Nginx/Traefik TLS (com upgrade WebSocket RFC 6455 zero-deps) e Prometheus.
- **Mídia, APKs e Backups em Cloudflare R2 (`STORAGE_DRIVER=r2`, `media.nossacidade.site`):** entrega de APKs (`v5.1.0`, `v1.0.1`) e banners White Label (incluindo overrides individuais por TV) com **custo de egress zero (`R$ 0` por GB transferido)** e 100% fora das VPS VPN. O Acesso Remoto Visual via WebSocket RFC 6455 + fallback HTTPS (`v5.0.0`–`v5.1.0`) opera 100% em RAM (`RemoteAssistHub`), com **custo zero de disco/R2**.
- **IA GPT-6 Luna (Opcional / Sob Demanda):** consumo por tokens monitorado em `ai_usage_logs` (`ai_estimated_brl_per_1k_tokens`, coberto pelas cotas/assinaturas de IA dos revendedores).
- **Independe** de quantas sessões de vídeo estão rodando nos aplicativos de TV ou no YouTube/Netflix.

### 1.2. Bloco B — Custos Variáveis de Rede (Frota Multi-VPS WireGuard em São Paulo)
Parâmetros de engenharia definidos em `infra/wireguard-vps/setup-wg-vps.sh` e `wg-agent/src/metrics-calculator.ts`:
- **VPS Compacta Padrão (São Paulo — BR):** 1–2 vCPU, 1–2 GB RAM, capacidade nominal de referência **`120` dispositivos simultâneos ativos na VPN** (limite operacional **`80%`** = `96` peers ativos confortáveis por VPS), banda medida alvo **`250 Mbps`** (limite operacional 80% = `200 Mbps`) e franquia de **`1.000 GB` a `2.000 GB`/mês** por nó (variando conforme provedor).
- **Redundância N+1:** sempre manter pelo menos **+1 VPS reserva/failover** em São Paulo (`vps-sp-01` + `vps-sp-02` no mínimo).
- **Taxa Estimada de Acionamento Simultâneo da Smart VPN (Cenário Base):** estima-se que, graças ao modelo **Direct-First** + **Desligamento Automático ao Recuperar Rota Direta** + **0% de tráfego de YouTube/Netflix/updates/banners**, apenas **`5% a 10%`** das TV Boxes ativas no horário de pico precisem do túnel WireGuard simultaneamente, com consumo médio estimado de **`~4 Mbps`** por túnel ativo (`~16 GB/mês` de VPN por TV Box na média da base, contra `~297 GB/mês` se fosse VPN global contínua).

---

## 2. Comparativo Honesto de Provedores para VPS no Brasil (São Paulo)

Nem todos os provedores internacionais populares possuem datacenter físico em São Paulo. A tabela abaixo indica com transparência a localização real e o perfil de custo de egress (banda de saída), que é o fator mais caro no Brasil:

| Provedor | Datacenter em São Paulo (BR)? | Perfil de Preço Estimado (1–2 vCPU / 1–2 GB RAM) | Franquia / Egress Típico em SP | Indicação no NewLauncher v2.0 |
|---|---|---|---|---|
| **Oracle Cloud (OCI `sa-saopaulo-1`)** | **Sim — São Paulo** | ~US$ 10 – US$ 25/mês *(instâncias pagas Flex ARM/AMD; Always Free existe mas tem limites rígidos e risco de reclamação por ociosidade)* | **10 TB/mês de egress incluídos** por conta (excedente ~US$ 0,0085/GB fora de região especial; confirmar tabela vigente BR) | **Excelente custo-benefício** para nós VPN SP com tráfego moderado/alto |
| **Vultr (São Paulo)** | **Sim — São Paulo** | ~US$ 6 – US$ 12/mês (1–2 vCPU / 1–2 GB RAM) | ~1 TB a 2 TB/mês incluídos (excedente por GB em SP) | **Ótimo** para escalar múltiplos nós SP-01, SP-02, SP-03 com baixa latência |
| **Hostinger Brasil (VPS KVM SP)** | **Sim — São Paulo** | ~R$ 30 – R$ 65/mês (1–2 vCPU / 4–8 GB RAM) | 4 TB a 8 TB/mês incluídos (porta compartilhada — **aferir Mbps reais pós-contratação**) | Muito competitivo em BRL; ideal validar throughput real em horário de pico |
| **Locaweb / Magalu Cloud / Provedores BR** | **Sim — São Paulo** | ~R$ 50 – R$ 140/mês | Planos em BRL com nota fiscal nacional e peering IX.br (PTT-SP) | Recomendado para operação 100% faturada no Brasil e baixa latência em ISPs regionais |
| **AWS (`sa-east-1` Lightsail / EC2)** | **Sim — São Paulo** | Instância baixa (~US$ 10–20/mês), **porém egress adicional em SP é caro** (~US$ 0,11–0,15/GB no EC2) | Lightsail inclui franquia reduzida em SP; EC2 cobra cada GB de saída | Excelente para o **Control Plane** (baixo egress); **desaconselhado** para VPN de alto volume de vídeo |
| **DigitalOcean / Contabo** | **Não (DigitalOcean sem nó em SP; Contabo focada em US/EU)** | ~US$ 6 – US$ 12/mês | Franquias altas fora do Brasil, mas latência `+110–160 ms` (EUA/Europa) | Não recomendados como nó primário BR-SP (maior latência); usar apenas como backup secundário se necessário |

> *Referência cambial adotada apenas para conversão ilustrativa nas tabelas abaixo: **US$ 1,00 ≈ R$ 5,80** (estimativa sujeita à cotação vigente).*

---

## 3. Cenários de Custo Mensal Estimado (500, 2.000 e 10.000 TV Boxes Ativas)

### Premissas usadas nos 3 cenários *(ESTIMATIVA)*
- **Simultaneidade em horário de pico na TV:** ~`45%` da base ligada no mesmo instante.
- **Taxa de falha de rota ISP exigindo Smart VPN (Cenário Base):** `10%` das TV Boxes assistindo TV no pico (ou seja, `~4,5%` da base total em túnel simultâneo; na média mensal, `~16 GB/mês` por TV Box total).
- **Tráfego de streaming externo (YouTube/Netflix/etc.) + updates/banners na VPN:** **`0%`** (garantido arquiteturalmente).
- **Margem de segurança:** limite operacional de `80%` por VPS + no mínimo `+1` nó de failover.

### 3.1. Resumo Comparativo — Modelo NewLauncher Smart VPN Seletiva
| Métrica / Item *(ESTIMATIVA)* | Cenário 1: **500 TV Boxes** | Cenário 2: **2.000 TV Boxes** | Cenário 3: **10.000 TV Boxes** |
|---|---|---|---|
| **Peers VPN simultâneos estimados no pico (4,5% da base)** | ~23 peers | ~90 peers | ~450 peers |
| **Banda VPN estimada no pico (~4 Mbps/peer)** | ~92 Mbps | ~360 Mbps | ~1.800 Mbps (1,8 Gbps) |
| **Volume mensal estimado na frota VPN (~16 GB/box)** | ~8 TB/mês | ~32 TB/mês | ~160 TB/mês |
| **Control Plane (API + PG 16 + Web + Nginx + Prom)** *(Custo Fixo)* | 1× VPS 2 vCPU / 4 GB RAM (~R$ 90 – R$ 150/mês) | 1× VPS 4 vCPU / 8 GB RAM (~R$ 180 – R$ 300/mês) | 1× App 4–8 vCPU + PG dedicado + Storage S3/CDN (~R$ 750 – R$ 1.400/mês) |
| **Backup Offsite + Domínio/Monitoramento** *(Custo Fixo)* | ~R$ 30 – R$ 60/mês | ~R$ 60 – R$ 120/mês | ~R$ 180 – R$ 350/mês |
| **Frota VPS WireGuard SP (com failover N+1)** *(Variável)* | **2× VPS SP** (SP-01 + SP-02) *(~R$ 120 – R$ 260/mês)* | **4× VPS SP** (3 ativas + 1 failover) *(~R$ 320 – R$ 700/mês)* | **12× a 16× VPS SP** ou **2–3 Bare-Metal SP 1–10 Gbps** *(~R$ 2.800 – R$ 5.800/mês)* |
| **Custo Mensal Total Estimado (BRL)** | **R$ 240 – R$ 470 / mês** | **R$ 560 – R$ 1.120 / mês** | **R$ 3.730 – R$ 7.550 / mês** |
| **Custo Mensal Total Estimado (USD)** | **US$ 41 – US$ 81 / mês** | **US$ 97 – US$ 193 / mês** | **US$ 643 – US$ 1.302 / mês** |
| **Custo Unitário Estimado por TV Box / Mês** | **R$ 0,48 – R$ 0,94** | **R$ 0,28 – R$ 0,56** | **R$ 0,37 – R$ 0,76** |

---

## 4. Comparativo: Smart VPN Seletiva vs. VPN Global Contínua *(ESTIMATIVA)*

Para ilustrar o impacto financeiro da **Regra Absoluta** (Direct-First + bloqueio dos **127 apps + 8 prefixos protegidos** + APKs/banners em Cloudflare R2 fora da VPN), comparamos o volume estimado de tráfego VPN nos mesmos 3 cenários:

| Cenário | Banda Mensal Estimada — **VPN Global** (~297 GB/box) | Banda Mensal Estimada — **NewLauncher Smart VPN** (~16 GB/box) | Economia Estimada de Banda VPN | Custo Infra Estimado — **VPN Global em SP** | Custo Infra Estimado — **NewLauncher Smart VPN** |
|---|---|---|---|---|---|
| **500 TV Boxes** | ~148 TB/mês | ~8 TB/mês | **~94,5%** | ~R$ 2.400 – R$ 4.800/mês | **R$ 240 – R$ 470/mês** |
| **2.000 TV Boxes** | ~594 TB/mês | ~32 TB/mês | **~94,5%** | ~R$ 9.000 – R$ 18.000/mês | **R$ 560 – R$ 1.120/mês** |
| **10.000 TV Boxes** | ~2.970 TB/mês (~3 PB) | ~160 TB/mês | **~94,5%** | ~R$ 42.000 – R$ 85.000+/mês | **R$ 3.730 – R$ 7.550/mês** |

---

## 5. Análise de Sensibilidade (Cenário de Estresse — Alta Taxa de Bloqueio ISP)

Caso um revendedor atue em regiões onde **25%** (em vez de 10%) das sessões de TV precisem da Smart VPN simultaneamente:
- O volume mensal estimado na frota VPN sobe ~`2,5×` (~`40 GB/box/mês`).
- Para **500 TV Boxes** (~20 TB/mês): escala de 2 para **3× VPS SP** (~R$ 350 – R$ 680/mês; ~R$ 0,70–R$ 1,36/box).
- Para **2.000 TV Boxes** (~80 TB/mês): escala de 4 para **8× VPS SP** ou **2× servidores dedicados/bare-metal SP com porta 1 Gbps unmetered/alta franquia** (~R$ 1.200 – R$ 2.500/mês; ~R$ 0,60–R$ 1,25/box).
- Para **10.000 TV Boxes** (~400 TB/mês): recomenda-se migrar a frota de VPS individuais para **servidores bare-metal em São Paulo (IX.br/PTT-SP)** com link dedicado de 10 Gbps, mantendo o custo unitário estimado abaixo de ~**R$ 1,40/box/mês** mesmo em cenário de estresse severo.

---

## 6. Recomendações Práticas de Controle de Custos Pós-Go-Live
1. **Aferir capacidade real:** após subir cada nova VPS SP, medir throughput real em horário de pico e preencher `measured_capacity_mbps` e `monthly_traffic_limit_gb` no Painel Master para que o `wg-agent` dispare `WireGuardMonthlyTrafficWarning` (80%) e `WireGuardMonthlyTrafficCritical` (95%) antes de qualquer cobrança de excedente.
2. **Acompanhar `unnecessary_activation_flag`:** revisar sessões encerradas em `vpn_sessions` para detectar acionamentos desnecessários e ajustar diagnósticos sem inflar uso da VPS.
3. **Separar mídia em CDN/Storage econômico:** manter `files.<seu-dominio>` (APKs e banners) fora das VPS VPN para que nunca consumam a franquia nobre de São Paulo.
