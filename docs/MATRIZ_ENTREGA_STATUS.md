# Matriz Oficial de Entrega e Status — NewLauncher v4.4.0

**Versão de referência:** NewLauncher TV **`v4.4.0`** (`versionCode 40400`) · NewLauncher PIX **`v1.0.1`** (`versionCode 10001`) · Installer **`v3.0.1`**  
**Produção Oficial:** **`https://nossacidade.site`** (Hostinger KVM4 coexistente + Cloudflare R2 `https://media.nossacidade.site` + coexistência legada `newlauncher.d9v63q.easypanel.host`).

---

## 1. Legenda Oficial de Classificação (Honestidade Técnica Absoluta)

| Classificação | Definição Estrita Utilizada Nesta Matriz |
|---|---|
| **`Testada`** | Implementada em código real **e** coberta por suítes automatizadas de testes unitários/integração e/ou validada em produção real / hardware físico MXQ |
| **`Implementada`** | Entregue completa em código/configuração/documentação e revisada |
| **`Parcialmente Suportada`** | Código e testes concluídos, porém dependente de recurso externo ou certificação comercial (ex.: certificado Authenticode EV/OV do `.exe` Windows ou hardware Android 5.0–6.0 não testado fisicamente) |
| **`Bloqueada por limitações técnicas`** | Impossibilitada por restrição real de sistema operacional/firmware/ambiente físico, com contorno transparente documentado |

---

## 2. Status Consolidado dos 10 Produtos do Ecossistema (`v4.4.0`)

| # | Produto | Classificação | Evidência Real no Código / Observação Honesta |
|---|---|---|---|
| 1 | **NewLauncher Cloud API (`backend/`)** | **`Testada`** | **163 rotas HTTP (`+ 2` aliases `HEAD` = `165` handlers)** em **17 módulos**, **21 comandos remotos** (incl. `COLLECT_DIAGNOSTICS`), Personalização Individual (`devices.visual_override`), Raio-X Remoto (`device_diagnostic_snapshots` + Fast-Poll `5s` + `speedtest-chunk`), hardening 4 MB + magic bytes, logs estruturados, alertas proativos, fallback Smart VPN sem `NO_AUTHORIZED_ENDPOINTS`, monetização sob demanda v4, **IA GPT-6 Luna**, **Cloudflare R2** (`STORAGE_DRIVER=r2`), vitrine pública `/:slug`, link curto `/b/:codigo`, PIX automático, `SEED_ENABLED=false` & `SEED_DEMO_RESELLERS=false`, `15` suítes de integração (`84` testes `backend/tests/*.test.ts`) |
| 2 | **Camada de Dados 37 Entidades + PostgreSQL 16 `FORCE RLS` (`backend/migrations/` `001`–`008`)** | **`Testada`** | **37 tabelas** (`31` base + `pix_payments` + `4` monetização/IA + `device_diagnostic_snapshots`), **30 tabelas com `ENABLE + FORCE ROW LEVEL SECURITY`**, colunas `devices.visual_override` + telemetria de saúde `v4.4.0`, **127 apps protegidos imutáveis**, espelho 1:1 `node:sqlite`, backup diário `newlauncher-backup.timer` + R2 |
| 3 | **Painel Web Master (`web/src/pages/master/`)** | **`Testada`** | **19 módulos** React 19 + Vite 6 (incluindo `/master/monetization`, Personalização Individual por TV, galeria/upload de assets por tenant, Raio-X da TV `DeviceDiagnosticsModal`), gestão de revendedores, VPS VPN, 127 apps protegidos, 21 comandos, auditoria e segurança |
| 4 | **Painel Web Partner, Site Comercial & Vitrine `/:slug` (`web/`)** | **`Testada`** | **11 módulos** Partner (incluindo `/partner/pix` com pareamento QR para **NewLauncher PIX v1.0.1**, cadastro por IA Foto/Voz, quotas sob demanda, Editor 16:9, **Personalizar Tela desta TV** com auto-compressão `<canvas>` e **Raio-X da TV** com WhatsApp 1-clique e filtro `Precisam de atenção`), landing flagship (`/`), vitrine pública (`/:slug`), página `/pix` e `17` suítes Vitest (`101` testes `web/src/**/*.test.*`) |
| 5 | **NewLauncher TV Android (`android/app/`)** | **`Testada`** | **`v4.4.0`** (`versionCode 40400`, `7.413.854 B` / `~7,07 MB`, SHA-256 `a47e2b7c...`) via `https://nossacidade.site/tv` e `/apk` (Cloudflare R2). Inclui **Raio-X Remoto** (`COLLECT_DIAGNOSTICS`, `speedtest-chunk`, Fast-Poll `5s`, `DiagnosticEventLog`), **heartbeat/comandos em background no watchdog** (fim do "falso offline"), personalização individual (cache LRU 16 imagens + `tag` guard), **Regra P0 Device Owner** (nunca bloqueia `DISALLOW_INSTALL_UNKNOWN_SOURCES` nem updates de apps de TV como UniTV), **Limpar TV Express `v4.3.4`** (`90` assinaturas, `97` anti-brick + `31` prefixos OEM, `72` whitelist, `17` `CORE_PRESERVED_CLIENT_APPS`, auto-neutralização de droppers no boot `v4.3.3`), **21 comandos**, Modo Turbo VPN e `17` suítes JUnit (`82` testes em `android/app/src/test/`) |
| 6 | **Smart VPN Core (`android/smart-vpn-core/`)** | **`Testada`** | Allowlist positiva estrita (`STRICT_POSITIVE_ALLOWLIST_ONLY`), **127 pacotes + 8 prefixos** protegidos (case-insensitive), **18 estados**, **8 guardiões**, processo `:vpn` + IPC `signature`, `ServerSyncedClockProvider` (±5 min), `Keepalive 15s`, DNS duplo `1.1.1.1`/`9.9.9.9`, soft-rebind Wi-Fi ↔ Cabo, reconciliação standby `onScreenOff`/`onScreenOn`, fallback direto seguro sem `NO_AUTHORIZED_ENDPOINTS`, rotação APK `v3 → v2 → v1` e `7` suítes JUnit (`73` testes, incl. `DiagnosticsAndStandbyV440Test`) |
| 7 | **NewLauncher PIX (`android/pix-app/`)** | **`Testada`** | **`v1.0.1`** (`versionCode 10001`, `minSdk 23`, `targetSdk 35`, `FGS specialUse` Android 15, SHA-256 `73205e90...`), publicado em `https://nossacidade.site/pix` e `/pix-apk`. Cobre **44 bancos/carteiras BR + 2 apps de alerta por e-mail (Gmail/Outlook)** com pareamento QR/login, exclusão universal de apps sociais/mensageria e `5` suítes JUnit |
| 8 | **Infraestrutura Coexistente Hostinger + Cloudflare R2 + WireGuard (`infra/`)** | **`Testada`** | Produção ativa em `https://nossacidade.site` (Traefik hot-reload dedicado sem alterar `main.yaml`/`tvguard-vpn.yaml`), `table inet newlauncher_wg` isolada (**zero `nft flush ruleset`**), `wg1:51821/UDP`, `wg-agent` em **`2s` / `25 Mbps/peer`** + `POST /reconcile-now` (`6` suítes de teste), backups GFS + R2 e `migrate-export.sh` |
| 9 | **NewLauncher Installer Windows (`installer/`)** | **`Testada`** *(CLI/GUI + `run_installer.bat`)* / **`Parcialmente Suportada`** *(`.exe` sob WDAC)* | **`v3.0.1`** (`6` suítes `unittest`/`pytest` com `PYTHONPATH=src`). Nota técnica: o `.exe` sem Authenticode pode sofrer bloqueio sob WDAC/Smart App Control (usar `run_installer.bat`), e para instalar a `v4.4.0` na `nossacidade.site` informe `--api-url` e `--newlauncher-apk` explicitamente |
| 10 | **NewLauncher Clean (Windows + On-Device Express)** | **`Testada`** | Windows: 3 modos (`FAST`, `DEEP`, `FACTORY_RESET`). On-Device (`v4.3.3`–`v4.4.0`): `97` pacotes + `31` prefixos anti-brick, `90` assinaturas + `46` prefixos + `13` permissões + detector de SDK proxyware, `17` `CORE_PRESERVED_CLIENT_APPS`, pré-seleção rápida `v4.3.4`, auto-neutralização no boot `v4.3.3`, persistência de `firmware_compromise_signals` (`v4.4.0`) e telemetria `NOT_VPN` |

---

## 3. Limitações Técnicas Conhecidas (Transparência)

| Item | Classificação | Explicação Honesta e Contorno Oficial |
|---|---|---|
| **Assinatura Authenticode Comercial do `NewLauncherInstaller.exe` sob WDAC/Smart App Control** | **`Parcialmente Suportada`** | Binário PyInstaller sem certificado EV/OV comercial pode ser bloqueado no Windows 11 com Smart App Control estrito; contorno oficial: `run_installer.bat` |
| **Android 5.0–5.1 / Fire OS 5 (API 21–22)** | **`Parcialmente Suportada`** | Launcher + Limpador funcionam normalmente, porém `libwg-go.so` (`1.0.20260102`) exige `__register_atfork` (API 23+); VPN bloqueia de forma honesta (`UNSUPPORTED_DEVICE`) sem VPN global |
| **Smart TVs não-Android (Samsung Tizen, LG webOS, Roku OS, Apple tvOS)** | **`Bloqueada por limitações técnicas`** | Sistemas fechados que não executam `.apk` nem expõem `VpnService`; contorno oficial: conectar Stick/Box Android certificado em porta HDMI |
| **Remoção de Binários Nativos / Droppers em `/system` Sem Root (Vo1d / BADBOX / Keenadu)** | **`Bloqueada por limitações técnicas`** | Sem root, nenhum app apaga arquivos em `/system`. APKs em `/system` são ocultados com segurança em Device Owner (`setApplicationHidden`, sem bloquear atualizações de apps de TV desde a `v4.3.5`); binários nativos ELF são reportados honestamente e persistidos em `firmware_compromise_signals` recomendando troca da ROM/TV Box |
| **Transporte `adb reverse` via TCP/IP no `adbd` Android 7.1.2 (MXQ)** | **`Bloqueada por limitações técnicas`** | Bug do `adbd` 7.1.2 sobre TCP/IP; contornado conectando diretamente à API HTTPS em produção (`https://nossacidade.site`) ou via LAN |
