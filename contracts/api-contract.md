# NewLauncher v2.0 — Contrato Canônico de API REST (`/api/v1`)

Envelope padrão de sucesso:
```json
{ "success": true, "data": {}, "meta": {} }
```
Envelope padrão de erro:
```json
{ "success": false, "error": { "code": "ERROR_CODE", "message": "Mensagem em PT-BR" } }
```

## 1. Autenticação, MFA e Sessão
- `POST /api/v1/auth/login` — `{ email, password, totp_code? }` -> retorna `{ access_token, refresh_token, user, mfa_required? }` (lockout após 5 falhas!)
- `POST /api/v1/auth/refresh` — `{ refresh_token }` -> rotação de refresh token + revogação do `jti` anterior
- `POST /api/v1/auth/logout` — revoga `jti`
- `POST /api/v1/auth/mfa/setup` — gera segredo TOTP + `otpauth://` URI
- `POST /api/v1/auth/mfa/verify` — ativa MFA TOTP
- `GET /api/v1/auth/me` — perfil autenticado + permissões + `tenant_id`

## 2. Provisionamento & Dispositivo (NewLauncher TV + Installer)
- `POST /api/v1/enrollment/tokens` (auth técnico/revendedor) — cria sessão temporária de registro sem código na TV `{ customer_id, profile_id?, tv_app_id?, plan_type }` -> retorna `{ enrollment_token, expires_at }`
- `POST /api/v1/device/enroll` (sem código manual na TV — usa `enrollment_token` de uso único!) — `{ enrollment_token, device_public_key, wg_public_key, hardware: { model, manufacturer, android_version, api_level, firmware_build, abi, cpu_info, ram_mb, storage_total_mb, storage_free_mb, resolution, local_ip, current_launcher }, capabilities: { has_vpn_service, supports_per_app_vpn, shared_uid_risk, has_gms, is_device_owner } }` -> retorna `{ device_id, device_token, launcher_profile, vpn_policy, assigned_apps, license }`
- `GET /api/v1/device/config` (`Authorization: Bearer <device_token>`) — retorna perfil white-label, política VPN assinada (com `policy_signature`), servidores VPN elegíveis ordenados por balanceamento/failover, atualizações disponíveis e licença atual
- `POST /api/v1/device/heartbeat` (`Authorization: Bearer <device_token>`) — envia estado operacional (online vs playing, direct_ok, vpn_active, métricas sanitizadas LGPD) e recebe comandos remotos pendentes assinados!
- `POST /api/v1/device/vpn/session/start` (`Authorization: Bearer <device_token>`) — solicita peer WireGuard em servidor saudável (rejeita se licença inválida, política inválida ou app protegido!) -> retorna `{ session_id, server: { id, endpoint, port, public_key }, peer: { address_v4, address_v6, dns_v4, dns_v6, mtu } }`
- `POST /api/v1/device/vpn/session/end` (`Authorization: Bearer <device_token>`) — encerra sessão e registra `{ session_id, end_reason, rx_bytes, tx_bytes, recovery_confirmed, unnecessary_activation_flag }`
- `POST /api/v1/device/connectivity-events` — registra transições de estado do Smart Connection Engine e diagnósticos leves
- `POST /api/v1/device/commands/:id/ack` — confirma execução/rejeição de comando remoto com anti-replay

## 3. Painel Master (`/api/v1/master/*` — `super_admin` + auditoria obrigatória)
- `GET /api/v1/master/overview` — KPIs reais (total/online/playing/offline/pendentes/bloqueados/direto vs VPN/banda medida vs economia estimada/receita/alertas/falhas)
- `GET|POST /api/v1/master/resellers`, `PATCH /api/v1/master/resellers/:id` (criar, preços, bloquear/desbloquear, distribuir créditos atômicos!)
- `POST /api/v1/master/credits/grant` — com `idempotency_key` obrigatório
- `GET|POST|PATCH /api/v1/master/vpn-servers` — CRUD múltiplas VPS BR (São Paulo prioridade), failover, status saúde, sobrecarga
- `GET|POST /api/v1/master/protected-apps` — lista de aplicativos protegidos que NUNCA podem entrar na VPN
- `GET /api/v1/master/devices` — visão global + filtros + galeria visual
- `GET /api/v1/master/alerts`, `PATCH /api/v1/master/alerts/:id`
- `GET /api/v1/master/audit-logs`, `GET /api/v1/master/security-events`
- `GET /api/v1/master/metrics/bandwidth` — métricas por servidor/revendedor/dispositivo (separando `measured` vs `estimated_saved`)

## 4. Painel Revendedor Multi-Tenant (`/api/v1/partner/*` — `tenant_id` sempre do JWT!)
- `GET /api/v1/partner/overview` — KPIs isolados do revendedor + saldo de créditos
- `GET|POST|PATCH /api/v1/partner/customers`
- `GET|PATCH /api/v1/partner/devices`, `GET /api/v1/partner/devices/:id`, `POST /api/v1/partner/devices/:id/commands` (13 comandos predefinidos com assinatura e anti-replay!), `POST /api/v1/partner/devices/:id/replace-tv-app` (substituição segura invalidando VPN anterior!)
- `GET|POST /api/v1/partner/licenses`, `POST /api/v1/partner/licenses/:id/suspend`, `POST /api/v1/partner/licenses/:id/reactivate`, `POST /api/v1/partner/licenses/:id/entitlements` (rejeita VPN para apps protegidos!)
- `GET|POST /api/v1/partner/credits/transactions`, `POST /api/v1/partner/credits/purchase` (idempotência atômica)
- `GET|POST|PATCH /api/v1/partner/profiles` (White Label: todos/grupo/dispositivo + histórico + `POST /api/v1/partner/profiles/:id/restore`)
- `POST /api/v1/partner/assets` (upload de logo/banner/fundo com armazenamento privado + URL temporária assinada!)
- `GET|POST /api/v1/partner/applications`, `POST /api/v1/partner/applications/:id/versions` (upload real de APK com extração de metadados, SHA-256, análise de risco e bloqueio de pacotes protegidos para VPN!)
- `GET|POST /api/v1/partner/installation-jobs`, `PATCH /api/v1/partner/installation-jobs/:id` (usado pelo NewLauncher Installer Windows!)
- `GET|POST /api/v1/partner/update-jobs`
- `GET /api/v1/partner/alerts`, `PATCH /api/v1/partner/alerts/:id`

## 5. Arquivos Assinados & Saúde
- `GET /api/v1/health` — saúde do backend + banco
- `GET /api/v1/files/:token` — download direto via URL temporária assinada (APKs e banners — nunca passa pela VPN!)
- `POST /api/v1/infra/wg-agent/heartbeat` — autenticação por chave da VPS para sincronizar peers ativos e métricas reais de tráfego WireGuard!
