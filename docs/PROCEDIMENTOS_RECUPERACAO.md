# Procedimentos Operacionais de Recuperação (Runbooks) — NewLauncher v5.1.0

**Versão:** 5.1.0 *(Produção Coexistente Hostinger KVM4 `https://nossacidade.site` com 5 containers incl. `newlauncher-dns-shield` + WebSocket RFC 6455 + Cloudflare R2)*  
**Objetivo:** Guias práticos e testados para resposta rápida a incidentes no banco PostgreSQL 16 (**39 tabelas / 32 `FORCE RLS`** + backup automático diário + R2), na frota WireGuard Brasil (`wg1` coexistente + `newlauncher-dns-shield` `10.90.1.1:5353` e `wg0` dedicado — **jamais rodar `nft flush ruleset`!**), atualização segura de Nginx bind-mount (`--force-recreate web`), TV Boxes Android TV, revogação emergencial de VPN/Acesso Remoto e rollback White Label.

---

## Runbook 1 — Restauração do Banco PostgreSQL 16 (`infra/backup/restore-pg.sh` e Hostinger)

**Quando usar:** corrupção lógica de dados, falha de disco no volume `pg_data` ou migração para novo servidor de Control Plane.

### Passo a Passo
1. **Localize o artefato íntegro** junto com seu arquivo obrigatório `.sha256`:
   - Em implantações Docker Compose padrão (`infra/backup/backup-pg.sh`): `/var/backups/newlauncher/postgres/{daily,weekly,monthly}/`.
   - Na produção Hostinger KVM4 (`newlauncher-backup.timer` diário às `03:30 UTC`, retenção de 14 dias com arquivo `.sha256` por dump): `/var/backups/newlauncher-pg/`. Verifique a integridade com `sha256sum -c <arquivo>.sha256` e o agendamento com `systemctl status newlauncher-backup.timer --no-pager`.
2. **Interrompa escritas do backend** (evita concorrência durante `--clean --if-exists`):
   ```bash
   cd /opt/newlauncher/infra
   docker compose --env-file .env.production stop newlauncher-backend
   ```
3. **Execute a restauração segura** (o script exige `--confirm-restore`, valida SHA-256 antes de tocar no banco, descriptografa `.age`/`.gpg` se aplicável, verifica o índice via `pg_restore --list`, restaura em `--single-transaction` e valida a integridade das **39 tabelas** atuais — passe `--min-tables 39` — + presença das tabelas críticas):
   ```bash
   # Backup sem criptografia:
   ./backup/restore-pg.sh \
     --file /var/backups/newlauncher/postgres/daily/newlauncher_newlauncher_<TIMESTAMP>.dump \
     --min-tables 39 \
     --confirm-restore

   # Se criptografado com age:
   ./backup/restore-pg.sh \
     --file /var/backups/newlauncher/postgres/daily/newlauncher_newlauncher_<TIMESTAMP>.dump.age \
     --min-tables 39 \
     --age-identity /root/keys/newlauncher-backup.age.key \
     --confirm-restore
   ```
4. **Religue o backend e valide a saúde da stack:**
   ```bash
   docker compose --env-file .env.production start newlauncher-backend
   ./backup/healthcheck-stack.sh --https-url https://nossacidade.site --json
   ```
5. **Critério de sucesso:** exit code `0` (`HEALTHY`), `GET /api/v1/health` retornando **`tables_count: 39`** (`ok: true`) e **`protected_apps_count >= 127`**.

---

## Runbook 2 — Failover e Substituição de VPS WireGuard Brasil (São Paulo)

**Quando usar:** alertas `WireGuardServerDown`, `WireGuardServerOverloaded` ou `WireGuardMonthlyTrafficCritical` (>= 95%), manutenção programada ou queda de provedor em São Paulo.

### 2.1. Failover Automático (Sem Intervenção Manual)
- Na produção Hostinger KVM4, o `wg-agent` sincroniza a cada **`2s`** (`NL_SYNC_INTERVAL_SECONDS=2`, com acionamento imediato via `POST /reconcile-now` no `/vpn/session/start`; em VPS dedicadas o padrão do template é configurável a partir de `>= 1s`). Ao atingir `OVERLOADED` ou `OFFLINE`, `listEligibleVpnServers()` em `backend/src/modules/vpn/policy.ts` **exclui imediatamente** a VPS da seleção de novas sessões e redireciona automaticamente para a próxima VPS saudável (`priority` + bônus `BR-SP` + carga + latência).

> **REGRA CRÍTICA NA HOSTINGER KVM4:** **JAMAIS execute `nft flush ruleset`!** Para reaplicar regras de firewall do NewLauncher (incluindo o redirect `dstnat` `:53 → :5353` do `newlauncher-dns-shield` na `wg1`) sem derrubar `easypanel`, `tvguard-server` (`wg0`) ou Docker, recarregue **exclusivamente** a tabela isolada com `sudo nft -f /etc/newlauncher/newlauncher-wg.nft` (que recria apenas `table inet newlauncher_wg`). Da mesma forma, ao alterar `infra/hostinger-coexist/nginx.hostinger.conf`, recrie o container `web` com `docker compose --env-file /etc/newlauncher/newlauncher.env -f /opt/newlauncher/infra/hostinger-coexist/docker-compose.hostinger.yml up -d --force-recreate web`. Para validar o Escudo DNS na Hostinger: `docker exec newlauncher-dns-shield nslookup -port=5353 nossacidade.site 127.0.0.1` e `nslookup -port=5353 adups.com 127.0.0.1` (deve resolver `0.0.0.0`).

### 2.2. Drenagem Manual de Emergência (Forçar Failover)
1. Marque a VPS defeituosa como indisponível pelo Painel Master (`/master/vpn-servers`) ou via API:
   ```bash
   curl -X PATCH "https://master.<seu-dominio>/api/v1/master/vpn-servers/<VPS_ID>" \
     -H "Authorization: Bearer <MASTER_JWT>" \
     -H "Content-Type: application/json" \
     -d '{"health_status":"OFFLINE","enabled":false,"justification":"Failover emergencial por instabilidade de rede"}'
   ```
2. Para migrar sessões já abertas naquela VPS, dispare o comando remoto `RELOAD_VPN_POLICY` ou `DISCONNECT_VPN` nos dispositivos afetados — eles voltarão para `DIRECT_OK` e, se a rota direta ainda falhar, solicitarão sessão na VPS SP secundária saudável.
3. **Subir uma nova VPS substituta** (ex.: `--node-index 3` → sub-rede `10.90.3.1/24` e `fd90:4e4c:3::1/64`):
   ```bash
   sudo ./setup-wg-vps.sh \
     --node-index 3 \
     --server-id vps-sp-03 \
     --api-url https://api.<seu-dominio>
   ```
4. Cadastre a nova VPS no Painel Master, grave `NL_VPN_SERVER_KEY` em `/etc/newlauncher/wg-agent.env`, reinicie `newlauncher-wg-agent` e atualize `$wg_vps_allowed` e `$is_vpn_egress_ip` no `infra/nginx/newlauncher.conf` (`nginx -t && nginx -s reload`).
5. **Verificação na VPS:**
   ```bash
   sudo wg show wg0
   sudo nft list set inet newlauncher_wg authorized_peers_v4
   sudo systemctl status newlauncher-wg-agent --no-pager
   ```
   *(Na VPS de produção Hostinger KVM4, onde o túnel coexiste com containers Docker na interface `wg1`, valide também `sudo wg show wg1` e `sudo systemctl status newlauncher-nft.service --no-pager` para confirmar a reaplicação automática das regras `DOCKER-USER` após reboot.)*

---

## Runbook 3 — Recuperação de TV Box MXQ / Android TV Sem Brick

### 3.1. Reverter Pacote Desativado pelo Procedimento Reversível
Em vez de exclusões destrutivas em `/system`, neutralizações de componentes de sistema/droppers utilizam **`pm disable-user --user 0`** (100% reversível sem root):
```powershell
# Listar pacotes desativados:
adb -s <IP>:5555 shell pm list packages -d

# Reativar um pacote caso necessário:
adb -s <IP>:5555 shell pm enable <package_name>
```

### 3.2. Restaurar Launcher de Fábrica (Rollback do NewLauncher TV)
Caso precise devolver a tela inicial original do fabricante (ex.: `com.droidlogic.mboxlauncher/.Launcher` na MXQ `rk322x_box`):
```powershell
# 1. Conferir launchers HOME disponíveis na TV Box:
adb -s <IP>:5555 shell cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.HOME

# 2. Definir launcher original como padrão:
adb -s <IP>:5555 shell cmd package set-home-activity com.droidlogic.mboxlauncher/.Launcher

# 3. Retornar para a tela HOME:
adb -s <IP>:5555 shell am start -a android.intent.action.MAIN -c android.intent.category.HOME
```

### 3.3. Retomada de Instalação Interrompida (`job_state.json`)
Se a TV Box desconectar no meio da instalação (queda de luz, Wi-Fi ou reinício):
1. Reconecte a TV Box à mesma rede local e valide o IP (`.\run_installer.bat --discover`).
2. Execute a retomada apontando para o arquivo gravado atomicamente na pasta de jobs:
   ```powershell
   .\run_installer.bat --resume .\jobs\job_state_<JOB_ID>.json
   ```
3. As etapas já marcadas como `COMPLETED` são puladas automaticamente; apenas as pendentes/falhas são executadas.

### 3.4. Retomada Após `FACTORY_RESET`
Conforme `POST_RESET_RESUME_GUIDE` em `installer/src/newlauncher_installer/cleaner.py`:
1. O inventário anterior está salvo em `pre_reset_inventory_*.json`.
2. Após a TV Box reiniciar no assistente inicial, conecte novamente ao Wi-Fi/cabo, reative **Opções do Desenvolvedor** e **Depuração USB / Wi-Fi** (e refaça `adb pair` em Android 11+).
3. Execute `--resume job_state_*.json` para concluir a instalação do NewLauncher TV e do app comercial.

---

## Runbook 4 — Revogação Emergencial de VPN e Bloqueio de Acesso

**Quando usar:** suspeita de vazamento de chave, inadimplência, tentativa de abuso em uma TV Box ou necessidade de encerrar imediatamente o túnel VPN.

### Ação 1 — Desconectar Apenas a VPN (Mantendo o Launcher Ativo)
Pelo Painel Partner (`/partner/devices` → detalhes do aparelho) ou API:
```bash
curl -X POST "https://app.<seu-dominio>/api/v1/partner/devices/<DEVICE_ID>/commands" \
  -H "Authorization: Bearer <PARTNER_JWT>" \
  -H "Content-Type: application/json" \
  -d '{"command_type":"DISCONNECT_VPN","payload":{},"ttl_seconds":300}'
```

### Ação 2 — Revogação Total da Licença + Derrubada de Peer no Servidor
1. Suspenda a licença pelo Painel Partner (`/partner/licenses`) ou API:
   ```bash
   curl -X POST "https://app.<seu-dominio>/api/v1/partner/licenses/<LICENSE_ID>/suspend" \
     -H "Authorization: Bearer <PARTNER_JWT>" \
     -H "Content-Type: application/json" \
     -d '{"reason":"Revogação emergencial"}'
   ```
   Internamente, o backend aciona `revokeDeviceVpnAccess()`, que:
   - Fecha todas as `vpn_sessions` abertas;
   - Marca todos os `vpn_peers` do dispositivo como `REVOKED`;
   - Desabilita (`enabled = false`) todas as `vpn_app_policies` do dispositivo;
   - Atualiza `devices.vpn_status = 'OFF'`.
2. Para bloqueio imediato também na tela da TV, envie o comando remoto **`REVOKE_AND_LOCK`** via `POST /api/v1/partner/devices/:id/commands`.
3. **Propagação nas VPS WireGuard:** no próximo ciclo do `wg-agent` (**<= `2s` em produção Hostinger** ou ciclo configurado na VPS dedicada), o peer em `revoked_peers` é removido da interface (`wg set wg1|wg0 peer <pub> remove`) e, em VPS dedicada com `NL_SYNC_NFTABLES=true`, eliminado atomicamente dos sets `@authorized_peers_v4`/`@authorized_peers_v6` via `nft -f -`, cortando qualquer tráfego de imediato.

### Ação 3 — Bloqueio Global Emergencial de Um Pacote em Toda a Plataforma
Se um aplicativo precisar ser banido imediatamente da VPN em todos os revendedores, o Master cadastra-o via `POST /api/v1/master/protected-apps`. O backend revoga automaticamente todos os `license_entitlements`, `vpn_app_policies`, `vpn_sessions` e `vpn_peers` ativos vinculados àquele pacote.

---

## Runbook 5 — Rollback de Tema White Label

**Quando usar:** uma atualização visual (logo, banner, paleta de cores ou lista de apps) gerou problema de legibilidade na TV de um cliente ou de toda a revenda.

### Passo a Passo
1. **Pelo Painel Partner:** acesse **White Label** (`/partner/whitelabel`), abra a seção **Histórico de Versões**, identifique a versão anterior estável e clique em **Restaurar**.
2. **Ou via API REST:**
   ```bash
   # 1. Consultar histórico de versões do perfil:
   curl "https://app.<seu-dominio>/api/v1/partner/profiles/<PROFILE_ID>/history" \
     -H "Authorization: Bearer <PARTNER_JWT>"

   # 2. Restaurar versão anterior (cria nova versão ativa restaurada preservando trilha de auditoria):
   curl -X POST "https://app.<seu-dominio>/api/v1/partner/profiles/<PROFILE_ID_ANTERIOR>/restore" \
     -H "Authorization: Bearer <PARTNER_JWT>"
   ```
3. **Propagação imediata para as TVs:** dispare o comando remoto **`APPLY_THEME`** (ou **`SYNC_CONFIG`**) para os dispositivos afetados; na próxima checagem, o NewLauncher TV baixa os novos assets diretamente pela internet (fora da VPN) e restaura a aparência anterior sem reiniciar a TV Box. Caso o problema esteja restrito a uma única TV Box com personalização individual (`devices.visual_override`), execute `DELETE /api/v1/{partner|master}/devices/<DEVICE_ID>/visual-override` (ou clique em **Restaurar padrão da marca** no modal **Personalizar Tela**) para voltar imediatamente ao perfil herdado da revenda.
