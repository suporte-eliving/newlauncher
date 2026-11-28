# Relatório de Desempenho e Homologação — NewLauncher v3.2.0

**Versão:** 3.2.0 *(PIX Automático 100% Grátis — Qualquer Banco Brasileiro, sobre base v3.1.0/v3.0.1 em produção na Hostinger KVM4 + comparativo histórico v2.0.0 → v2.1.0 → v2.1.1 → v3.0.0 → v3.0.1 → v3.1.0 → v3.2.0)*  
**Data da Medição:** 2026-11-28  
**Origem dos Dados:** Todas as métricas de tamanho, tempo, memória, CPU, produção Hostinger e suítes de testes abaixo são **MEDIÇÕES REAIS** extraídas diretamente do hardware físico MXQ (`192.168.15.7:5555`), do ambiente de produção Hostinger KVM4 (`72.60.159.48`), das execuções de build/testes do monorepo e dos logs arquivados em `d:\dev-2027\vpn\newlauncher\logs\`.

---

## 1. Hardware Real Auditado (TV Box MXQ — Bancada de Homologação)

| Atributo | Valor Real Medido | Fonte |
|---|---|---|
| **Serial ADB / Rede** | `192.168.15.7:5555` (Wi-Fi LAN) | `mxq_final_verification.txt` |
| **Modelo / Fabricante / SoC** | `TVBOX` / `rockchip` / `rk322x_box` (RK3229 ARMv7, 4 cores) | `e2e_platform_verification.txt` |
| **Android / API Real** | **Android 7.1.2 Nougat (`API 25`)** *(ROM spoofa `12.0`)* | `ro.build.version.sdk=25` |
| **ABI Real** | **`armeabi-v7a`** (32-bit; `abilist64` vazio) | `dumpsys package` |
| **Armazenamento (`/data`)** | `4.940 MB` (`4,8 GB`) total / `3.261–3.281 MB` livre | `df /data` |
| **Resolução / Densidade** | **`1280×720` @ `160 dpi`** (`1280×672` área útil) | `wm size` / `GET /partner/devices` |
| **Memória RAM Reportada** | `255.218 MB` (`249,2 GB` spoofados no kernel; hardware típico 1–2 GB) | Detectado como `SPOOF_RAM` (`CRITICAL`) |

---

## 2. Medições Reais do NewLauncher TV (`com.newlauncher.tv`) na MXQ (v2.0.0 → v2.1.0 → v3.0.0)

### 2.1. Evolução Real dos Artefatos APK Release Assinados (`v1+v2+v3`, RSA 4096-bit)
| Versão (`versionCode`) | Arquivo em `releases/` | Tamanho Real | SHA-256 Oficial (`releases/SHA256SUMS.txt`) | Marcos Arquiteturais |
|---|---|---|---|---|
| **v2.0.0** (`20000`) | `newlauncher-tv-v2.0.0-release.apk` | `7.158.050 B` (`6,83 MB`) | `39fb02855dc53d56993c93a3715a41620d75ebf556a061b3b32a34063e0af626` | Base Smart VPN + White Label 16:9 + 13 comandos |
| **v2.1.0** (`20100`) | `newlauncher-tv-v2.1.0-release.apk` | `7.236.437 B` (`6,90 MB`) | `9974fe250380102415b57d61c328198d6b741dfb87bc211f2de712c10e7f72b1` | Clean On-Device + Radar 60 FPS + 3 WebPs (`35,60 KB`) + 14 comandos |
| **v2.1.1** (`20101`) | `newlauncher-tv-v2.1.1-release.apk` | `7.240.533 B` (`6,91 MB`) | `fc9827dae38a664455e9952631c0653b435fb3cf1c62510770b0a47e1931fe91` | Droppers neutralizados vs ativos (`CLEAN` verde) + sanitização RAM spoofada 32-bit |
| **v3.0.0** (`30000`) | `newlauncher-tv-v3.0.0-release.apk` | `7.269.654 B` (`6,93 MB`) | `e50c03c6ccd51a2fbaa870d71b0ef2e65bb5c70f75b03665075fefdc3f48a5b7` | Carrossel GPU (1–5 slides), `MiniQrEncoder` V1–V10 (PIX EMV 271 B), vencimento, `front_shortcuts[]`, `lockOverlay` anti-brick + 16 comandos |
| **v3.0.1** (`30001`) *(Atual em Produção)* | `newlauncher-tv-v3.0.1-release.apk` | **`7.278.014 B` (`6,94 MB`)** | **`92d50c9030d16260f312f7f37f8018e5c9b17b8d9eda3b834f0bd0b869036f6c`** | Chaves HMAC `signing_keys` isoladas por dispositivo no enroll, URL padrão `https://newlauncher.d9v63q.easypanel.host`, ativação **Sem PC** (`Vincular TV` + `XXXX-XXXX`); publicado em `https://newlauncher.d9v63q.easypanel.host/downloads/newlauncher-tv-v3.0.1-release.apk` |

- **Alinhamento & Assinatura (todas as versões):** `zipalign -c -v -p 4` OK; `apksigner verify` (`v1=true`, `v2=true`, `v3=true`, Cert SHA-256 `62ceedfe21486bd8ef91b0a49f4198fb2d05b76de056ae8e5cd7c3b1d6443f54`, 4 ABIs `arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64`).
- **Eficiência de Empacotamento:** toda a evolução da v2.0.0 até a **v3.0.1** completa acrescentou apenas **`+119,9 KB`** (+1,68%) ao APK universal!

### 2.2. Tempos de Instalação, Upgrade In-Place, Boot e Comandos Remotos
| Métrica | Valor Real Medido | Condição da Medição | Log de Origem |
|---|---|---|---|
| **1ª Instalação limpa v2.0.0 (`adb install -r -g`)** | **`21,16 s`** (`21.155 ms`) | Streamed install via Wi-Fi LAN na MXQ | `mxq_physical_verification.txt` |
| **Atualização v2.0.0 final (`adb install -r -g`)** | **`9,38 s`** (`9.379 ms`) | Reinstalação do APK v2.0.0 | `mxq_final_verification.txt` |
| **Upgrade in-place v2.0.0 → v2.1.0 (`adb install -r -g`)** | **`12,16 s`** (`12.155 ms`) | Mesma chave de assinatura (`Success`) | `mxq_v21_verification.txt` |
| **1ª Abertura v2.0.0 pós-install (`am start -W`)** | **`9,01 s`** (`9.005 ms`, `WaitTime 11.145 ms`) | Inclui compilação ART/JIT inicial | `mxq_physical_verification.txt` |
| **Cold start v2.0.0 pós-`pm clear` (`am start -W`)** | **`2,72 s`** (`2.721 ms`) | Binário v2.0.0 já compilado | `mxq_final_verification.txt` |
| **Cold start v2.1.0 Cinematográfico (`am start -W`)** | **`2,25 s`** (`2.251 ms`, `Displayed +2s251ms`) | Binário definitivo v2.1.0 com 3 WebPs | `mxq_v21_verification.txt` |
| **Varredura NewLauncher Clean On-Device na MXQ** | **`105 ms`** (`duration_ms=105`) | 78 pacotes escaneados, 73 preservados, 5 droppers detectados | `mxq_v21_verification.txt` |
| **Comando remoto HMAC `SYNC_CONFIG` (v2.0.0)** | **`<= 6 s`** (`t+3s PENDING` → `t+6s EXECUTED`) | Backend LAN `:3345` ↔ MXQ com HMAC fail-closed | `mxq_final_verification.txt` |
| **Comando remoto Master `RUN_DEVICE_CLEAN` (v2.1.0)** | **`<= 21 s`** (`EXECUTED` + `clean-report` persistido) | `POST /api/v1/master/devices/:id/commands` → MXQ → `clean-history` (`total=1`) | `mxq_v21_verification.txt` |

### 2.3. Consumo Real de Memória RAM (PSS) e CPU na MXQ
| Processo / Cenário | TOTAL PSS Real | Quebra de Memória (KB) | CPU / Estabilidade |
|---|---|---|---|
| **v2.0.0 — `com.newlauncher.tv`** Offline-first (`PID 5136`) | **`18,43 MB`** (`18.870 KB`) | Java `3.000`, Native `5.824`, Code `4.328`, Stack `216`, SwapPss `0` | CPU **`0%`** repouso; **0 FATAL / 0 ANR** |
| **v2.0.0 — `com.newlauncher.tv`** White Label + modais / HMAC (`PID 5136`/`6580`) | **`21,26–21,65 MB`** (`21.771–22.169 KB`) | Java `3.820`, Native `6.824`, Code `5.724`, Stack `296`, SwapPss `0` | **0 FATAL / 0 ANR** |
| **v2.1.0 — `com.newlauncher.tv`** Home Cinematográfica inicial (`PID 7499`) | **`28,52 MB`** (`29.208 KB`) | Java `10.456`, Native `4.524`, Code `8.520`, Stack `216`, SwapPss `0` | **Abaixo de 30 MB mesmo com 3 WebPs!** |
| **v2.1.0 — `com.newlauncher.tv`** Estabilizado pós-Clean + Enroll + Home (`PID 7499`) | **`26,99 MB`** (`27.634 KB`) | Java `11.416`, Native `5.468`, Code `4.400`, Stack `288`, SwapPss `0` | **0 FATAL / 0 ANR**; ativado como Home padrão |
| **`com.newlauncher.tv:vpn`** — Operação Direct-First (v2.0 e v2.1) | **`0 MB`** (`No process found`) | Processo isolado nunca iniciado em rota direta ou abrindo UniTV/YouTube | Consumo zero de RAM e CPU |
| *Referência na mesma MXQ:* `com.tvguard.vpn` ativo (`PID 1014`, `tun0 UP`) | **`42,1–43,6 MB`** (`42.691–43.640 KB`) | Stack `wireguard-go`: `30.924–31.656 KB`, SwapPss `0` | Preservado intacto (`tun0 UP`) |

### 2.4. Medição Real do NewLauncher Clean On-Device na MXQ (v2.1.0) & Nota Honesta sobre RAM Spoofada
- **Execução real na MXQ (`mxq_v21_verification.txt`):** acionado tanto via controle remoto na tela (`Limpar TV Agora`) quanto remotamente via `POST /api/v1/master/devices/:id/commands` (`RUN_DEVICE_CLEAN`). Em **`105 ms`**, o motor escaneou **`78`** aplicativos, preservou integralmente **`73`** pacotes seguros (incluindo `com.global.unitviptv`, `com.google.android.youtube.tv`, `com.tvguard.vpn`, `com.tvguard.launcher`, `com.newlauncher.tv`, `com.android.vpndialogs` e `com.droidlogic.mboxlauncher`), detectou os **`5` droppers de fábrica em `/system`** (`com.adups.fota`, `com.shzhtxcz.txbox`, `com.shzhtxcz.txcz.test`, `com.uv.droid.uota`, `com.uv.droid.uotaback`) e registrou `health_status=FIRMWARE_RISK` em `GET /api/v1/{master,partner}/devices/:id/clean-history`.
- **Nota de honestidade técnica sobre o card `2651 MB Memória liberada` (screenshot `newlauncher_v21_cleaner_result.png`):** esse valor numérico alto decorre exclusivamente do delta de `ActivityManager.MemoryInfo.availMem` em um kernel adulterado que spoofa **`255.218 MB` (~249,2 GB)** de RAM total (`SPOOF_RAM`). Em hardware com RAM real não spoofada (1–4 GB), o mesmo cálculo reflete o delta efetivo real de memória disponível do sistema.
- **Botão `▶ Assistir TV` e Home Oficial v2.1.0:** pressionar `OK` no foco inicial abriu diretamente o **UniTV** (`com.global.unitviptv/.WelcomeActivity`, `PIDs 7852/7874`) sem iniciar `:vpn`; `cmd package set-home-activity com.newlauncher.tv/.NewLauncherActivity` ativou o **NewLauncher v2.1.0 como Home padrão** da MXQ preservando `com.tvguard.vpn` (`tun0 UP`) e os launchers fallback.

---

## 3. Validação Visual Real em TV `1280×720@160dpi` (11 Capturas PNG: 6 da v2.0 + 5 da v2.1)

Todas as capturas reais da tela da MXQ estão arquivadas em `d:\dev-2027\vpn\newlauncher\logs\screens\`:

### 3.1. Capturas Definitivas v2.1.0 — Design Cinematográfico & Limpeza On-Device (5 PNGs)
| # | Arquivo PNG | Tamanho | Validação Visual Realizada |
|---|---|---|---|
| 1 | `newlauncher_v21_home_cinema.png` | `525.245 B` | Home cinematográfica 16:9 (`● AO VIVO · HD`, arte de lente/vidro, `ATENDIMENTO / CENTRAL DO CLIENTE`, 3 cartões proporcionais `YouTube` · `Limpar TV` · `Mais Apps`, dock inferior completo) |
| 2 | `newlauncher_v21_cleaner_idle.png` | `201.601 B` | Modal **`Limpar e Proteger TV`** com escudo verde, selos fixos `Protegidos: ✓ TV · ✓ YouTube · ✓ Netflix · ✓ Sistema` e botão `Limpar TV Agora` focado |
| 3 | `newlauncher_v21_cleaner_scanning.png` | `204.399 B` | Radar 60 FPS animado em Canvas (`SweepGradient` verde), barra de progresso e `Analisando aplicativos instalados…` |
| 4 | `newlauncher_v21_cleaner_result.png` | `176.871 B` | Tela de resultado `TV otimizada com aviso de fábrica`: `0 Ameaças limpas`, `73 Apps preservados`, aviso transparente dos **5 pacotes suspeitos no firmware de fábrica** e botão `Concluir` |
| 5 | `newlauncher_v21_enrolled_cinema.png` | `531.353 B` | White Label `Alpha TV Smart` sobre o fundo cinematográfico (`Bem-vindo à Alpha TV Smart` em 2 linhas, botão `#0C5CAB` com texto `#FFFFFF` WCAG, `(11) 99999-0001` + QR Code) e badge dinâmico âmbar **`Ver aviso`** no cartão `Limpar TV` |

### 3.2. Capturas Históricas da Baseline v2.0.0 (6 PNGs)
- `newlauncher_mxq_home.png` (`555.467 B`), `newlauncher_mxq_enrolled.png` (`560.735 B`), `newlauncher_mxq_apps_modal.png` (`263.809 B`), `newlauncher_mxq_support.png` (`251.933 B`), `newlauncher_mxq_enrolled_v2.png` (`563.962 B` — Hero 2 linhas + WCAG `#FFFFFF` sobre `#0C5CAB`) e `newlauncher_mxq_apps_modal_v2.png` (`184.913 B` — grade 4 colunas ampliada sem truncar).

---

## 4. Desempenho das Suítes Automatizadas e Builds do Monorepo v3.2.0

Total consolidado v3.2.0: **`142/142` testes automatizados PASS nos 4 módulos de aplicação** (`Backend 16/16`, `Web 25/25`, `Android 73/73`, `Installer 28/28`) **+ `10/10` PASS no `wg-agent` de infra (`152/152` no monorepo) + `10/10` E2E HTTP real PASS + selo independente `#222` (`0 BLOQUEADORES`)**:

| Módulo | Comando / Suíte Executada | Resultado v3.2.0 | Tempo / Métrica de Artefato |
|---|---|---|---|
| **Backend (`backend/`)** | `npx tsc --noEmit`, `npm run build`, `npm test` (`node --test`) | **16/16 PASS** (0 erros TS) | **113 rotas REST**, **32 tabelas** (`FORCE RLS` PG16 + `customers.pix_cent_code`), **PIX Automático Grátis** (`pix-notification-parser.ts`, centavos únicos `1..99`, deduplicação 180s, `NEEDS_REVIEW` + `confirm` com `customer_id`, simulador `/partner/pix/test-notification`), `TRIAL` 2h/5 clientes, presença real (>5 min), `DELETE /{partner,master}/devices/:id`, `signing_keys`, `short_code`, 37 apps protegidos, **16 comandos** |
| **Produção Real Hostinger KVM4** | `https://newlauncher.d9v63q.easypanel.host` (`72.60.159.48`) | **ONLINE & HEALTHY** | Traefik TLS coexistente, PostgreSQL 16 (`32` tabelas + `FORCE RLS`), `SEED_ENABLED=false`, `newlauncher-backup.timer` (`03:30 UTC`, 14 dias), `newlauncher-nft.service` (boot `wg1`), `wg1` (`51821/UDP`) + `wg-agent` `HEALTHY`, `/downloads/newlauncher-tv-v3.0.1-release.apk` (`6,94 MB`) |
| **Web (`web/`)** | `npx tsc --noEmit`, `npm test` (Vitest), `npm run build` (Vite) | **25/25 PASS** | Build Vite com `manualChunks` (`0 warnings`, `0` `transition: all`), card **PIX Automático Grátis** (MacroDroid Android / Atalhos iPhone, link + JSON copiáveis, simulador ao vivo, revisão 1-clique, auto-refresh 20s, `PIX TV: R$ 35,01`), aba `Testar Grátis (2h)`, `TrialCountdownBanner` `HH:MM:SS`, upgrade 1-clique Master e `Remover TV` |
| **Infra (`infra/wireguard-vps/wg-agent/`)** | `npm test` (`node --test`), `sh -n` (4 scripts), YAML (3), Nginx precedência (12 rotas) | **10/10 PASS** (+ 4/4 `sh -n`) | **`520 ms`** (0 falhas), transação atômica `nft -f -` + `infra/hostinger-coexist/` (`migrate-export.sh`) |
| **Installer (`installer/`)** | `python -m unittest discover -s tests -v` + `build_exe.ps1` | **28/28 PASS** (`2,48 s`) | `dist\NewLauncherInstaller.exe` v3.0.1 = **`12.131.106 bytes` (`11,57 MB`)**, `--help` **`EXIT 0`**, URL padrão `https://newlauncher.d9v63q.easypanel.host`, SHA-256 `3877E1A51CC4A7EF283DE364112A1E43250F537519A3BBAE07D607FE8AE80016` |
| **Android `:smart-vpn-core`** | `gradlew.bat :smart-vpn-core:testReleaseUnitTest :assembleRelease` | **46/46 PASS** | `smart-vpn-core-release.aar` = **`236.914 bytes`**, 30/30 `T01`–`T30` PASS |
| **Android `:app`** | `gradlew.bat :app:testReleaseUnitTest :assembleRelease` | **27/27 PASS** | `newlauncher-tv-v3.0.1-release.apk` = **`7.278.014 bytes` (`6,94 MB`)**, `zipalign` + `apksigner v1+v2+v3` OK (total Android **`73/73 PASS`**) |
