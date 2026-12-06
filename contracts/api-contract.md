# NewLauncher — Contrato Canônico de API REST (`/api/v1` — 195 Rotas HTTP + 3 Aliases `HEAD` = 198 Handlers em 19 Módulos + 2 Canais WebSocket RFC 6455)

> **Auditado contra o código real (`backend/src/modules/*/routes.ts` + `backend/src/modules/whitelabel/override.ts` + `backend/src/modules/remote-assist/ws-server.ts`, release `v5.1.0`).**  
> **Domínio de produção:** `https://nossacidade.site` (coexistência legada `https://newlauncher.d9v63q.easypanel.host`).

Envelope padrão de sucesso:
```json
{ "success": true, "data": {}, "meta": {} }
```
Envelope padrão de erro:
```json
{ "success": false, "error": { "code": "ERROR_CODE", "message": "Mensagem em PT-BR" } }
```
*(Exceções: `GET /api/v1/files/:token` retorna binário ou `302` R2; `GET /api/v1/device/speedtest-chunk` retorna `application/octet-stream` com `Cache-Control: no-store`; `GET /api/v1/{partner|master}/devices/:id/remote-assist/:sessionId/frame` retorna `image/jpeg` (`200`), `204` ou `304`; `GET /api/v1/infra/metrics` retorna texto Prometheus 0.0.4; `/api/v1/public/dl*`, `/api/v1/public/pix-app/download` e `/pix` podem retornar `302`.)*

---

## 1. Autenticação, Auto-Cadastro Trial, MFA e Sessão (`auth` — 8 rotas)
- `POST /api/v1/auth/register` e `POST /api/v1/auth/register-partner` — auto-cadastro público de novo revendedor em `TRIAL` (`2h`, até `5` clientes, `role='reseller_owner'` fixo, rate limit `10 req/h` por IP)
- `POST /api/v1/auth/login` — `{ email, password, totp_code? }` → `{ access_token, refresh_token, user, mfa_required? }` (lockout após 5 falhas)
- `POST /api/v1/auth/refresh` — rotação de refresh token + revogação do `jti` anterior
- `POST /api/v1/auth/logout` — revoga `jti`
- `POST /api/v1/auth/mfa/setup` — gera segredo TOTP Base32 + `otpauth://` URI
- `POST /api/v1/auth/mfa/verify` — ativa MFA TOTP RFC 6238
- `GET /api/v1/auth/me` — perfil autenticado + permissões + `tenant_id`

## 2. Provisionamento, Telemetria, Suporte SOS & Diagnóstico de Dispositivo (`enrollment` — 9 rotas + `cleaner` — 1 rota + `diagnostics` — 2 rotas + `support` — 1 rota)
- `POST /api/v1/enrollment/tokens` — cria token de uso único + código curto `XXXX-XXXX` (`short_code_hash` SHA-256)
- `POST /api/v1/device/enroll` — vincula TV Box via `enrollment_token` ou `short_code`, retorna `device_id`, `device_token`, `signing_keys` isoladas por `device_id`, `launcher_profile` (já com merge de `visual_override` quando existir), `vpn_policy`, `assigned_apps`, `license` e `server_time` / `server_time_epoch_ms`
- `GET /api/v1/device/config` (`Bearer <device_token>`) — perfil white-label efetivo (global + `devices.visual_override` com URLs assinadas e `pinned_card_message`), atualiza `last_config_sync_at`, carrossel PIX/banners, política VPN assinada (`policy_signature`, com fallback seguro de `diagnostic_endpoints` e múltiplos `trusted_cert_sha256s`), servidores VPN elegíveis, política Limpar TV Turbo (`4.1.0`), bloco `shield_v5` (`quarantine_enabled`, `quarantined_packages`, `dns_shield_enabled`, `dns_shield_ipv4`, `dns_shield_server_ready`, `tv_app_self_heal_cache_only`, `remote_assist_enabled`), `tenant_trial`, atualizações e `server_time_epoch_ms`
- `POST /api/v1/device/heartbeat` (`Bearer <device_token>`) — estado operacional, métricas sanitizadas LGPD (v5.0.0 aceita campos extras opcionais: `accessibility_enabled`, `usage_stats_enabled`, `quarantine_enabled`, `quarantine_blocks_count`, `dns_shield_enabled`/`dns_shield_active`, `tv_app_crash_restarts_24h`, `storage_top_apps`), `public_ip`, entrega de comandos remotos assinados pendentes e **Modo Suporte Fast-Poll** (`recommended_heartbeat_interval_seconds`: `5` por 2 min ou `60` normal, `support_fast_poll_active`)
- `POST /api/v1/device/vpn/probe-upstream` (`Bearer <device_token>`) — sonda upstream inteligente para diagnóstico de bloqueio de operadora (ISP)
- `POST /api/v1/device/vpn/session/start` (`Bearer <device_token>`) — provisiona peer WireGuard em VPS saudável (rejeita licença/política inválida ou qualquer dos **127 apps protegidos / 8 prefixos**; quando `dns_shield_enabled && DNS_SHIELD_ENABLED`, envia `dns_v4 = 10.90.1.1`, `dns_v4_secondary = null`, `dns_v6 = null`, `dns_shield_active = true`; recicla pool IPv4 se `< 30` IPs livres; aciona `POST /reconcile-now` no `wg-agent`)
- `POST /api/v1/device/vpn/session/end` (`Bearer <device_token>`) — encerra sessão com `rx_bytes`, `tx_bytes`, `recovery_confirmed`, `unnecessary_activation_flag`
- `POST /api/v1/device/connectivity-events` — registra transições da máquina de **18 estados** do Smart Connection Engine
- `POST /api/v1/device/commands/:id/ack` — confirma execução/rejeição de comando remoto com anti-replay
- `POST /api/v1/device/clean-report` (`cleaner`) — recebe relatório do **Limpar TV Turbo** (`90` assinaturas, droppers neutralizados vs ativos, `firmware_compromise_signals` elevando para `FIRMWARE_RISK` + alerta `CRITICAL`) exclusivamente fora da VPN (`NOT_VPN`)
- `GET /api/v1/device/speedtest-chunk` (`diagnostics`, `Bearer <device_token>`) — retorna chunk binário bruto (`application/octet-stream`, `Cache-Control: no-store`, `bytes` entre `16384` e `1048576`, default `1048576`, rate-limit `1 req / 60s` por aparelho, `429` se exceder) exclusivamente fora da VPN (`NOT_VPN`)
- `POST /api/v1/device/diagnostics-report` (`diagnostics`, `Bearer <device_token>`) — recebe snapshot plano completo do **Raio-X Remoto v5.0.0/v5.1.0** (rede, velocidade, RAM/disco reais e spoofed, `isp_block_probe` DNS vs DoH, `storage_top_apps` Top 15, `tv_app_self_heal_events`, flags `accessibility_enabled`/`usage_stats_enabled`/`quarantine_*`/`dns_shield_enabled`, apps de terceiros, parasitas, `firmware_compromise_signals` e até 30 `recent_events`), persiste em `device_diagnostic_snapshots` (retenção `20`/device), atualiza `devices`/`network_diagnostics` e retorna `201 { ok, snapshot_id, summary }`
- `POST /api/v1/device/help-request` (`support`, `Bearer <device_token>`, rate-limit `6/min/device`) — botão **"Preciso de Ajuda" (SOS na TV v5.1.0)**: recebe `reason`, resumo do auto-reparo (`auto_repair_attempted`, `auto_repair_resolved`, `auto_repair_steps[]`) e `diagnostics_report` opcional (persistido em modo best-effort via `persistDeviceDiagnosticsReport`), cria registro `OPEN` em `device_help_requests`, emite alerta `CRITICAL` (`SOS_HELP_REQUEST`), ativa Fast-Poll (`5s` por `300s`) e retorna `201 { id, device_id, customer_id, status, diagnostics_snapshot_id, fast_poll_active, support_message, created_at }`
- **Acesso Remoto Visual TV Box (`remote-assist` — 4 rotas HTTPS + 1 canal WebSocket RFC 6455, dupla auth `Bearer <device_token>` + `X-Assist-Token`, 100% RAM / ZERO disco):**
  - `POST /api/v1/device/remote-assist/:sessionId/consent` — aceita ou recusa consentimento explícito na TV (`ACCEPTED|DENIED`, `control_capable`); faz broadcast `STATUS` aos operadores WS
  - `POST /api/v1/device/remote-assist/:sessionId/frame` — recebe frame `image/jpeg` (`<= 512 KB`, magic bytes `FF D8 FF`, `410 Gone` se encerrada) exclusivamente em RAM e faz push imediato Binary `0x2` aos operadores WS conectados (interop HTTPS → WS)
  - `GET /api/v1/device/remote-assist/:sessionId/inputs?wait_ms=1500&after_seq=N` — long-poll curto (até `1500 ms`) que drena fila FIFO de inputs (`KEY|TAP|SWIPE|INPUT_TEXT`) no modo fallback HTTPS
  - `POST /api/v1/device/remote-assist/:sessionId/ended` — encerra sessão iniciada na TV, fecha sockets WS com close code `4410` e libera Buffer JPEG da RAM
  - `WS /api/v1/ws/remote-assist/device/:sessionId` *(v5.1.0 — RFC 6455 puro zero-deps)* — canal bidirecional tempo real da TV Box: recebe Binary `0x2` (JPEG `<= 512 KB`, `FF D8 FF`), Text `0x1` (`META`, `PING`, `ENDED`) e entrega instantaneamente Text `0x1` `{ type: "INPUT", input }` sem duplicar na fila HTTP; close code `4410` ao encerrar sessão; fallback automático para HTTPS em queda de rede

## 3. Portal Público, Vitrine `/:slug`, Links Curtos e App NewLauncher PIX (`public-portal` — 10 rotas `GET`/`PATCH` + 2 aliases `HEAD` = 12 handlers + `commercial` — 1 rota)
- `GET /api/v1/public/slug-availability/:slug` — checa disponibilidade de slug (rejeita reservados e puramente numéricos)
- `GET /api/v1/public/resellers/:slug` — dados públicos seguros da vitrine White-Label `https://nossacidade.site/:slug` (zero dados privados/clientes)
- `GET /api/v1/public/install/:code` — página/metadados de instalação rápida por código do cliente (`quick_install_code`)
- `GET /api/v1/public/dl` e `GET /api/v1/public/dl/:code` — download direto do APK (usado pelo proxy Nginx `/b/:codigo`; registra `last_download_ip`/`last_download_at` e redireciona 302 para Cloudflare R2)
- `GET|HEAD /api/v1/public/pix-app/download`, `GET|HEAD /pix`, `GET /api/v1/public/pix-app/meta` — download (incluindo os 2 aliases `HEAD` registrados via `router.add('HEAD', ...)`) e metadados do app **NewLauncher PIX `v1.0.1`**
- `GET /api/v1/pix-app/bootstrap` (`commercial`) — pareamento/bootstrap autenticado do app NewLauncher PIX com a conta do revendedor
- `GET /api/v1/partner/slug` e `PATCH /api/v1/partner/slug` — consulta e alteração de slug da vitrine do revendedor

## 4. Painel Master (`/api/v1/master/*` — `super_admin` + `audit_logs` obrigatório)
- **Visão Geral & Métricas (`metrics`):** `GET /api/v1/master/overview`, `GET /api/v1/master/metrics/bandwidth` (separa `measured_*` vs `estimated_saved_bytes` com `is_estimate_saved: true`)
- **Revendedores / Tenants (`master`):** `GET|POST /api/v1/master/resellers`, `GET|POST /api/v1/master/tenants`, `PATCH /api/v1/master/resellers/:id`, `PATCH /api/v1/master/tenants/:id`, `POST /api/v1/master/resellers/:id/quota-action`, `POST /api/v1/master/tenants/:id/quota-action`
- **Monetização Sob Demanda & Pedidos PIX Master (`master`):** `GET /api/v1/master/monetization`, `GET|PUT /api/v1/master/monetization/settings`, `GET /api/v1/master/upgrade-orders`, `POST /api/v1/master/upgrade-orders/:id/confirm`, `POST /api/v1/master/upgrade-orders/:id/cancel`
- **IA GPT-6 Luna (`ai`):** `POST /api/v1/master/ai/test-connection` (envia `max_completion_tokens` e omite `temperature` para `gpt-5*`/`gpt-6*`/`o1/o3/o4`), `GET /api/v1/master/ai/metrics`
- **Infra VPN & Apps Protegidos (`vpn`):** `GET|POST /api/v1/master/vpn-servers`, `PATCH /api/v1/master/vpn-servers/:id`, `GET|POST /api/v1/master/protected-apps` (lista imutável base de **127 pacotes + 8 prefixos**; adicionar novo app revoga políticas/peers em cascata)
- **Dispositivos, Clientes, Licenças, Créditos & Operações (`master`, `licensing`, `applications`, `commands`, `cleaner`, `commercial`, `whitelabel`, `diagnostics`):**
  - `GET /api/v1/master/devices` *(enriquecido em lote sem N+1 na v4.4.0 com `has_visual_override`, `visual_override_banner_url`, `last_heartbeat`, `pending_commands_count`, `failed_commands_count`, `attention_level` e `attention_reason`)*, `DELETE /api/v1/master/devices/:id`, `POST /api/v1/master/devices/:id/{lock,unlock}`
  - `GET|PATCH|DELETE /api/v1/master/devices/:id/visual-override` *(v4.4.0 — personalização visual individual da TV Box com merge parcial, reset para herdar da marca, `SYNC_CONFIG` e `audit_logs`)*
  - `GET|POST /api/v1/master/assets` *(v4.4.0 — galeria/upload de imagens por `tenant_id`, teto **4 MB** + magic bytes PNG/JPEG/WebP + bloqueio SVG XSS)*
  - `GET /api/v1/master/devices/:id/diagnostics` *(Raio-X Remoto v5.0.0 completo + ativação automática do Modo Suporte Fast-Poll `5s` por 2 min)*
  - `PATCH /api/v1/master/devices/:id/shield` *(v5.0.0 — configura `dns_shield_enabled`, `quarantine_enabled`, `quarantined_packages` com validação anti-brick `422` + sincronismo imediato)*
  - `POST /api/v1/master/devices/:id/remote-assist`, `GET /api/v1/master/devices/:id/remote-assist/:sessionId`, `GET /api/v1/master/devices/:id/remote-assist/:sessionId/frame`, `POST /api/v1/master/devices/:id/remote-assist/:sessionId/input`, `POST /api/v1/master/devices/:id/remote-assist/:sessionId/stop`, `POST /api/v1/master/devices/:id/remote-assist/:sessionId/ws-ticket` *(v5.0.0/v5.1.0 — Acesso Remoto Visual consentido 100% em RAM + ticket one-time 30s para `WS /api/v1/ws/remote-assist/operator/:sessionId?ticket=...`, zero JWT na URL, sigilo absoluto `INPUT_TEXT`, close code `4410`)*
  - `GET /api/v1/master/help-requests`, `POST /api/v1/master/help-requests/:id/resolve`, `POST /api/v1/master/devices/:id/one-click-fix` *(v5.1.0 — gestão de pedidos SOS das TVs e botão "Consertar TV Agora (1 Clique)" determinístico sem duplicatas)*
  - `GET /api/v1/master/install-kit`, `PATCH /api/v1/master/install-kit` *(v5.1.0 — código numérico curto do Downloader 4–10 dígitos em `platform_monetization_settings.downloader_short_code` com fallback `env.DOWNLOADER_SHORT_CODE` e template WhatsApp)*
  - `GET /api/v1/master/provisioning-qr` *(v5.0.0/v5.1.0 — payload QR Code Android Enterprise `5.1.0` com checksum oficial Base64 URL-safe, sem senha Wi-Fi no servidor)*
  - `GET|POST /api/v1/master/devices/:id/commands`, `GET /api/v1/master/devices/:id/clean-history`
  - `GET /api/v1/master/customers` (omite campos `*_enc`), `GET /api/v1/master/licenses`, `GET /api/v1/master/credits/transactions`, `POST /api/v1/master/credits/grant` (`idempotency_key` obrigatório)
  - `GET|POST /api/v1/master/applications`, `PATCH /api/v1/master/applications/:id`, `POST /api/v1/master/applications/test-endpoint`, `POST /api/v1/master/applications/:id/versions`, `POST /api/v1/master/applications/quick-upload`
  - `GET /api/v1/master/profiles`, `GET /api/v1/master/installation-jobs`, `GET /api/v1/master/update-jobs`
- **Governança (`alerts`, `master`):** `GET /api/v1/master/alerts`, `PATCH /api/v1/master/alerts/:id`, `GET /api/v1/master/audit-logs`, `GET /api/v1/master/security-events`

## 5. Painel Revendedor Multi-Tenant (`/api/v1/partner/*` — `tenant_id` exclusivamente do JWT; cross-tenant = HTTP `404`)
- **Visão Geral & Plano (`metrics`, `commercial`):** `GET /api/v1/partner/overview`, `GET /api/v1/partner/plan`, `GET /api/v1/partner/quotas`, `GET|POST /api/v1/partner/upgrade-orders`, `GET /api/v1/partner/upgrade-orders/:id`
- **Cadastro por IA GPT-6 Luna (`ai`):**
  - `POST /api/v1/partner/ai/parse-customers` — extração de clientes em lote por `PHOTO` (até 10 MB JPEG/PNG/WEBP) ou `VOICE_TEXT` (até 20.000 chars)
  - `POST /api/v1/partner/ai/transcribe` — transcrição de áudio (até 25 MB; OpenAI `gpt-4o-mini-transcribe` → fallback `whisper-1`)
- **Clientes (`partner`, `commercial`):** `GET|POST /api/v1/partner/customers`, `POST /api/v1/partner/customers/bulk`, `GET|PATCH|DELETE /api/v1/partner/customers/:id`, `POST /api/v1/partner/customers/:id/pix-charge`, `POST /api/v1/partner/customers/:id/mark-paid`
- **PIX Automático & Webhooks (`commercial`):**
  - `GET|PUT /api/v1/partner/pix-config` (chave PIX real, `use_unique_cents`, `webhook_url_with_token`)
  - `GET /api/v1/partner/payments`, `POST /api/v1/partner/payments/:id/confirm` (aceita `customer_id` para vínculo 1-clique), `POST /api/v1/partner/pix/test-notification` (`dry_run: true|false`)
  - `POST /api/v1/webhooks/pix/:tenantSlug` (recebe notificações do **NewLauncher PIX v1.0.1**, MacroDroid ou Atalhos iPhone; parser bancário BR + deduplicação 180s)
  - `POST /api/v1/webhooks/pix-master` (confirmação automática de pedidos de upgrade PIX Master)
- **Dispositivos, Controle Remoto, Raio-X & Limpeza (`partner`, `commands`, `cleaner`, `commercial`, `applications`, `whitelabel`, `diagnostics`):**
  - `GET /api/v1/partner/devices` *(enriquecido em lote sem N+1 na v4.4.0 com `has_visual_override`, `visual_override_banner_url`, `last_heartbeat`, `pending_commands_count`, `failed_commands_count`, `attention_level` e `attention_reason`)*, `GET|PATCH|DELETE /api/v1/partner/devices/:id`
  - `GET|PATCH|DELETE /api/v1/partner/devices/:id/visual-override` *(v4.4.0 — personalização visual individual desta TV Box; `PATCH` faz merge parcial e `null` volta a herdar da marca; dispara `SYNC_CONFIG`)*
  - `GET /api/v1/partner/devices/:id/diagnostics` *(Raio-X Remoto v5.0.0 com `health_score`, `overall_status`, `isp_block_probe`, `storage_top_apps`, `whatsapp_summary_text`, `issues[]` e Fast-Poll `5s`)*
  - `PATCH /api/v1/partner/devices/:id/shield` *(v5.0.0 — Escudo DNS e Quarentena Ativa com proteção anti-brick `422`)*
  - `POST /api/v1/partner/devices/:id/remote-assist`, `GET /api/v1/partner/devices/:id/remote-assist/:sessionId`, `GET /api/v1/partner/devices/:id/remote-assist/:sessionId/frame`, `POST /api/v1/partner/devices/:id/remote-assist/:sessionId/input`, `POST /api/v1/partner/devices/:id/remote-assist/:sessionId/stop`, `POST /api/v1/partner/devices/:id/remote-assist/:sessionId/ws-ticket` *(v5.0.0/v5.1.0 — Acesso Remoto Visual consentido 100% em RAM + ticket one-time 30s para `WS /api/v1/ws/remote-assist/operator/:sessionId?ticket=...`, cross-tenant = `404`, close code `4410`)*
  - `GET /api/v1/partner/help-requests`, `POST /api/v1/partner/help-requests/:id/resolve`, `POST /api/v1/partner/devices/:id/one-click-fix`, `GET /api/v1/partner/install-kit` *(v5.1.0 — pedidos SOS com isolamento `404`, botão "Consertar TV Agora (1 Clique)" determinístico com `whatsapp_message` sem emojis/jargão e Kit de Instalação com código Downloader + `?customer_id`)*
  - `GET /api/v1/partner/provisioning-qr` *(v5.0.0/v5.1.0 — payload QR Code Android Enterprise `5.1.0` com `customer_id` opcional, sem senha Wi-Fi no servidor)*
  - `POST /api/v1/partner/devices/:id/{lock,unlock,message}`, `POST /api/v1/partner/messages/broadcast`
  - `POST /api/v1/partner/devices/:id/{purge-apps,install-apk,send-credentials,replace-tv-app}`
  - `GET /api/v1/partner/commands/catalog` (**27 comandos** predefinidos de `PREDEFINED_REMOTE_COMMANDS`, incluindo #22..#27 da v5.0.0), `GET|POST /api/v1/partner/devices/:id/commands`
  - `GET /api/v1/partner/devices/:id/clean-history`
- **Licenças & Créditos (`licensing`):** `GET /api/v1/partner/credits/transactions`, `POST /api/v1/partner/credits/purchase`, `GET|POST /api/v1/partner/licenses`, `POST /api/v1/partner/licenses/:id/{suspend,reactivate,transfer,entitlements}` (bloqueia VPN para os 127 apps protegidos com HTTP `422`)
- **White Label & Assets (`whitelabel`):** `GET|POST /api/v1/partner/profiles`, `PATCH /api/v1/partner/profiles/:id`, `GET /api/v1/partner/profiles/:id/history`, `POST /api/v1/partner/profiles/:id/restore`, `GET|POST /api/v1/partner/assets` *(v4.4.0: teto rígido **4 MB** `IMAGE_TOO_LARGE` + validação de **magic bytes** PNG/JPEG/WebP `INVALID_IMAGE_MAGIC_BYTES` + bloqueio SVG XSS + rate-limit `30/min/tenant`)*, `DELETE /api/v1/partner/assets/:id`, `POST /api/v1/partner/white-label/preview-cost`, `GET|POST|PUT|PATCH /api/v1/partner/white-label`
- **Aplicativos, Jobs & Alertas (`applications`, `partner`, `alerts`):** `GET|POST /api/v1/partner/applications`, `POST /api/v1/partner/applications/test-endpoint`, `PATCH /api/v1/partner/applications/:id`, `POST /api/v1/partner/applications/:id/versions`, `POST /api/v1/partner/applications/quick-upload`, `GET|POST /api/v1/partner/installation-jobs`, `PATCH /api/v1/partner/installation-jobs/:id`, `GET|POST /api/v1/partner/update-jobs`, `GET /api/v1/partner/alerts`, `PATCH /api/v1/partner/alerts/:id`

## 6. Arquivos Assinados, Saúde & Infraestrutura (`files`, `vpn`, `metrics`)
- `GET /api/v1/health` — saúde do backend (`version: "5.1.0"`) + contagem de tabelas do banco (`39`)
- `GET /api/v1/files/:token` — download direto via URL temporária assinada ou redirect `302` Cloudflare R2 (APKs e banners — **nunca** passa pela VPN)
- `POST /api/v1/infra/wg-agent/heartbeat` — autenticação por `X-VPN-Server-Key` para sincronizar peers ativos e métricas reais de tráfego WireGuard
- `GET /api/v1/infra/metrics` — métricas Prometheus 0.0.4 (bloqueado externamente via Traefik/Nginx; acesso restrito à rede interna/Bearer token)
