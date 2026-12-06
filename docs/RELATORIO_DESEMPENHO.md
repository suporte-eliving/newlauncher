# Relatório de Desempenho e Homologação — NewLauncher v5.1.0

**Versão:** NewLauncher TV **`v5.1.0`** (`versionCode 50100`) · NewLauncher PIX **`v1.0.1`** (`versionCode 10001`) · Comparativo histórico completo `v2.0.0 → v5.1.0`  
**Origem dos Dados:** Todas as métricas de tamanho, SHA-256, tempo, memória PSS e CPU abaixo são **MEDIÇÕES REAIS** extraídas de `releases/SHA256SUMS.txt`, da bancada física MXQ (`192.168.15.7:5555`), do ambiente de produção Hostinger KVM4 (`https://nossacidade.site`) e dos logs arquivados em `d:\dev-2027\vpn\newlauncher\logs\`.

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

## 2. Medições Reais do NewLauncher TV (`com.newlauncher.tv`) e NewLauncher PIX (`com.newlauncher.pix`)

### 2.1. Evolução Real dos Artefatos APK Release Assinados (`v1+v2+v3`, `releases/SHA256SUMS.txt`)
| Versão (`versionCode`) | Arquivo em `releases/` | Tamanho Real | SHA-256 Oficial (`releases/SHA256SUMS.txt`) | Marcos Arquiteturais |
|---|---|---|---|---|
| **TV v2.0.0** (`20000`) | `newlauncher-tv-v2.0.0-release.apk` | `7.158.050 B` (`6,83 MB`) | `39fb02855dc53d56993c93a3715a41620d75ebf556a061b3b32a34063e0af626` | Base Smart VPN + White Label 16:9 + 13 comandos |
| **TV v2.1.0** (`20100`) | `newlauncher-tv-v2.1.0-release.apk` | `7.236.437 B` (`6,90 MB`) | `9974fe250380102415b57d61c328198d6b741dfb87bc211f2de712c10e7f72b1` | Clean On-Device + Radar 60 FPS + 3 WebPs (`35,60 KB`) |
| **TV v3.0.1** (`30001`) | `newlauncher-tv-v3.0.1-release.apk` | `7.278.014 B` (`6,94 MB`) | `92d50c9030d16260f312f7f37f8018e5c9b17b8d9eda3b834f0bd0b869036f6c` | `signing_keys` isoladas por `device_id`, ativação Sem PC `XXXX-XXXX`, Carrossel PIX + `MiniQrEncoder` |
| **TV v4.3.0** (`40300`) | `newlauncher-tv-v4.3.0-release.apk` | `7.348.262 B` (`7,01 MB`) | `98741adfcefe497852746b0f8a96b78d1e5451cef95b08514caffd8be5f3a188` | Fluxo fácil v4.1–v4.3, controle remoto v4.2 (`20` comandos), link curto, abertura automática TV |
| **TV v4.3.3** (`40303`) | `newlauncher-tv-v4.3.3-release.apk` | `7.397.470 B` (`7,05 MB`) | `3a7f4b46567fcecf0e76558bc695cf6dd9534b045f14474dc884486f53d479f9` | Blindagem multi-marca (`127` apps fora da VPN, `97` anti-brick + `31` prefixos), **`90` assinaturas** (+5 parasitas Rockchip/AirPlay/FlyMarket) e auto-neutralização no boot |
| **TV v4.3.4** (`40304`) | `newlauncher-tv-v4.3.4-release.apk` | `7.397.470 B` (`7,05 MB`) | `8b08850251196647b8e7bd4d327f1dd1264ba36ef9d0e0b3a489d77a64d377f1` | Limpar TV Express protegendo `17` apps essenciais (`CORE_PRESERVED_CLIENT_APPS`) e pré-selecionando apps extras/pesados |
| **TV v4.3.5** (`40305`) | `newlauncher-tv-v4.3.5-release.apk` | `7.397.470 B` (`7,05 MB`) | `f31005051c403e3762fa19f47d31a92d28b1ea2ec5e2b7fe836eaf579bc44ca7` | **Regra P0 Device Owner:** remove e limpa `DISALLOW_INSTALL_UNKNOWN_SOURCES`/`DISALLOW_INSTALL_APPS` (+ `install_non_market_apps=1` em Android `< 8.0`) para nunca travar updates de apps de TV (UniTV) |
| **TV v4.4.0** (`40400`) | `newlauncher-tv-v4.4.0-release.apk` | `7.413.854 B` (`7,07 MB`) | `a47e2b7c9ea09e5958d5d4a936fa1dc6da5c490e22ccbb0ba1650dee669c4690` | Personalização Individual (`devices.visual_override`), Raio-X Remoto (`COLLECT_DIAGNOSTICS`, `speedtest-chunk`, Fast-Poll `5s`, `DiagnosticEventLog`), heartbeat/comandos em background no watchdog, reconciliação standby `onScreenOff`/`onScreenOn`, fallback Smart VPN sem `NO_AUTHORIZED_ENDPOINTS` e cache LRU 16 imagens |
| **TV v5.0.0** (`50000`) | `newlauncher-tv-v5.0.0-release.apk` | `7.500.151 B` (`7,15 MB`) | `fc92d252ae9c23b00a12dd8bf3e5b8c240f87264fc71cd5072970e3083869f5e` | Acessibilidade opt-in segura + Plano B Limpeza Assistida, Quarentena Ativa, Storage Top 15 + Watchdog Auto-Cura cache-only, Acesso Remoto Visual consentido HTTPS RAM-only (`640×360` <= 1536 MB / `854×480` > 1536 MB), Smart VPN detecção automática de bloqueio ISP (DNS vs DoH + TLS/SNI reset) + Escudo DNS `10.90.1.1`, Provisionamento QR Code Android Enterprise (`-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc`) e `27` comandos remotos |
| **TV v5.1.0** (`50100`) *(Atual em Produção)* | `newlauncher-tv-v5.1.0-release.apk` | **`7.541.335 B` (`7,19 MB`)** | **`7da915a51c149016e02be75fdb7aebdff3fcf4ba09b2598555032a48405b1c76`** | **Facilidade Máxima v5.1.0: Guia Falado PT-BR (`TvVoiceGuide`), Assistente de Boas-Vindas 3 Passos (`WelcomeWizardDialog`), Botão SOS "Preciso de Ajuda" + Auto-Conserto 5s cache-only (`HelpSosDialog` / `TvAutoRepairEngine` / `POST /device/help-request`), Acesso Remoto Visual tempo real via WebSocket RFC 6455 zero-deps (`6–8 FPS` adaptativo `854×480` 140ms/240ms ou `640×360` 280ms/420ms + fallback automático HTTPS sem derrubar `MediaProjection`)**; assinatura `v1+v2+v3` cert `f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87`; publicado em `https://nossacidade.site/tv` e `/apk` (302 → Cloudflare R2) |
| **PIX v1.0.1** (`10001`) *(Atual em Produção)* | `newlauncher-pix-v1.0.1-release.apk` | — *(R2)* | **`73205e907f4da95ebba8b585460071fb201f7f1ba6ad7308ea0035f84ea6a9da`** | App companheiro Android (`minSdk 23`, `targetSdk 35`, `FGS specialUse` Android 15, `44` bancos BR + `2` apps de e-mail); publicado em `https://nossacidade.site/pix` e `/pix-apk` (302 → Cloudflare R2) |

- **Alinhamento & Assinatura:** `zipalign -p 4` + `apksigner` (`v1+v2+v3`, keystore oficial local em `keystore/prod/newlauncher-release.jks`, cert Signer #1 SHA-256 `f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87`, 4 ABIs `arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64`).
- **Eficiência de Empacotamento:** toda a evolução da `v2.0.0` até a **`v5.1.0`** completa (Smart VPN multi-marca + detecção ISP DNS vs DoH, 127 apps protegidos, 90 assinaturas, Carrossel PIX, Limpar TV Express + Plano B Assistido, Acessibilidade segura, Quarentena Ativa, Storage Top 15 + Auto-Cura cache-only, Acesso Remoto Visual RAM-only via WebSocket RFC 6455 `6–8 FPS` + fallback HTTPS, Guia Falado PT-BR, Assistente 3 Passos, Botão SOS + Auto-Conserto 5s, Provisionamento QR Code, Personalização Individual, Raio-X Remoto e 27 comandos) acrescentou apenas **`+374,3 KB`** (+5,35%) ao APK universal — com zero dependências novas no Gradle!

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

## 4. Suítes Automatizadas e Builds do Monorepo (`v5.1.0`)

| Módulo | Comando Oficial de Verificação | Escopo Real das Suítes no Repositório |
|---|---|---|
| **Backend (`backend/`)** | `npm run typecheck`, `npm run build`, `npm test` (Node `>= 22`) | **`17` suítes (`97/97` testes `backend/tests/*.test.ts`, incl. `v510-facilidade-maxima.test.ts` com TCP RFC 6455 real)** cobrindo **195 rotas HTTP (`+ 3` aliases `HEAD` = `198` handlers)** em **19 módulos** (incl. `remote-assist` e `support`) + **`2` canais WebSocket RFC 6455**, **39 tabelas** (`32` `FORCE RLS`), migrations `001`..`010`, **127 apps protegidos**, **27 comandos**, SOS `device_help_requests` + `one-click-fix` + `install-kit`, Escudo DNS `10.90.1.1`, Provisionamento QR Code, Personalização Individual `visual_override`, Raio-X Remoto v5 + Fast-Poll `5s` + `speedtest-chunk`, hardening 4 MB + magic bytes, logs estruturados, monetização v4, IA GPT-6 Luna, R2, vitrine `/:slug`, link curto `/b/:codigo`, Smart VPN v4.3.1–v5.1.0 e NewLauncher PIX v1 |
| **Produção Real Hostinger KVM4** | `https://nossacidade.site` + Cloudflare R2 `https://media.nossacidade.site` | **5 containers** (`postgres`, `backend`, `web`, `wg-agent`, `dns-shield`), Traefik TLS coexistente (`newlauncher.yaml`), PostgreSQL 16 (`39` tabelas + `32` `FORCE RLS`), `DOWNLOADER_SHORT_CODE` opcional, `SEED_ENABLED=false` + `SEED_DEMO_RESELLERS=false`, `wg1` (`51821/UDP`) + `wg-agent` (`2s`, `25 Mbps/peer`), `newlauncher-dns-shield` (`10.90.1.1:5353`, `read_only`, `cap_drop: [ALL]`, 45 domínios / 90 regras), `table inet newlauncher_wg` (**sem `nft flush ruleset`**), `/tv` → **`v5.1.0`** e `/pix-apk` → `v1.0.1` |
| **Web (`web/`)** | `npm run typecheck`, `npm test` (Vitest), `npm run build` (Vite 6) | **`19` suítes (`113/113` testes `web/src/**/*.test.*`, incl. `v510-facilidade-maxima-ui.test.tsx`)** cobrindo React 19, 19 módulos Master, 11 módulos Partner (incl. `/partner/pix`), landing, vitrine `/:slug`, IA, controle remoto `REMOTE_COMMANDS_27`, segurança multi-marca, **Cartão Ultra-Limpo**, **`OneClickFixModal`**, **`HelpRequestsBanner`**, **Código Downloader `install-kit`**, `DeviceVisualOverrideModal`, `DeviceDiagnosticsModal` v5, **`RemoteAssistModal`** (WebSocket RFC 6455 + fallback HTTPS) e **`QrProvisioningModal`** (`v5.1.0`) |
| **Infra (`infra/wireguard-vps/wg-agent/`)** | `npm test` (`node --test`, Node `>= 22.18`) | **`6` suítes (`16/16` testes)** cobrindo parser `wg dump`, cálculo de banda/franquia, reconciliador `nft -f -`, shaping `25 Mbps/peer`, sync E2E e `POST /reconcile-now` + validação YAML/Nginx WS RFC 6455 (`location ~ ^/api/v1/ws/`, CSP `wss:`) + `dns-shield`/`newlauncher-wg.nft` |
| **Installer (`installer/`)** | `$env:PYTHONPATH="src"; python -m pytest -v` (ou `unittest`) | **`6` suítes `installer/tests/test_*.py`** (`v3.0.1`), `run_installer.bat` e build `build_exe.ps1` |
| **Android (`:smart-vpn-core`, `:app`, `:pix-app`)** | Com **JDK 21** obrigatório (Gradle 8.9 falha em JDK 25!): `gradlew.bat :smart-vpn-core:testReleaseUnitTest :app:testReleaseUnitTest :pix-app:testReleaseUnitTest --no-daemon` | **`32` suítes / `204/204` testes**: **`8` suítes `:smart-vpn-core`** (`79` testes: `T01`–`T30`, IPC, Modo Turbo v4.3.1, Resiliência v4.3.2, `DiagnosticsAndStandbyV440Test`, `SmartVpnAutoIspBlockV500Test`) + **`19` suítes `:app`** (`98` testes: Limpar TV `90` assinaturas, pré-seleção v4.3.4, Device Owner P0, `27` comandos, `DiagnosticsAndReliabilityV440Test`, `ShieldAndRemoteAssistV500Test`, **`EasyUxAndWsV510Test`** com loopback TCP RFC 6455 real) + **`5` suítes `:pix-app`** (`27` testes: `44` bancos BR + `2` apps de e-mail) |
