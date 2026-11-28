# Matriz de Compatibilidade — NewLauncher v2.0

**Versão:** 2.0.0  
**Política de Transparência:** Esta matriz distingue explicitamente o que está **validado em hardware físico real**, o que está **suportado por configuração/build e testes automatizados**, e **limitações conhecidas de ambiente ou firmware**.

---

## 1. Compatibilidade Android / Android TV / TV Box (`android/app` + `android/smart-vpn-core`)

Configuração real de compilação (`android/app/build.gradle.kts` e `android/smart-vpn-core/build.gradle.kts`):
- **`minSdk = 21`** (Android 5.0) com `coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")` e `<uses-sdk tools:overrideLibrary="com.wireguard.android.tunnel" />`
- **`compileSdk = 35`** / **`targetSdk = 35`** (Android 15)
- **Motor WireGuard nativo:** `com.wireguard.android:tunnel:1.0.20260102` (`GoBackend` + `libwg-go.so`)

| Faixa Android / API | Nível de Suporte | Detalhes Técnicos & Requisitos | Status de Validação |
|---|---|---|---|
| **Android 7.1.2 (API 25)** | **Suportado (Alvo Legado Crítico)** | Suporta `VpnService.Builder.addAllowedApplication()`, `install_non_market_apps`, `FileProvider`, `GoBackend` em processo `:vpn` e ADB TCP `5555` | **Validado em hardware físico real MXQ `rk322x_box`** (`v3.0.1` `6,94 MB` `92d50c90...` publicado em produção Hostinger + baseline física `v2.1.0` `2,25 s` cold start, `26,99–28,52 MB` PSS, Clean On-Device, `RUN_DEVICE_CLEAN` e Home padrão oficial) |
| **Android 8.0 – 10 (API 26–29)** | **Suportado** | `NotificationChannel` obrigatório para Foreground Service (`startForegroundService`), `REQUEST_INSTALL_PACKAGES` via `appops`, `addAllowedApplication()` nativo | Coberto por build SDK 35 + testes unitários JVM (`smart-vpn-core` e `app`) |
| **Android 11 – 12L (API 30–32)** | **Suportado** | Pareamento oficial `adb pair IP:PORTA CODIGO` + `adb mdns services`, visibilidade de pacotes declarada em `<queries>` no manifesto | Coberto por build SDK 35 + testes unitários do instalador e Android |
| **Android 13 (API 33)** | **Suportado** | Permissão `POST_NOTIFICATIONS` declarada em `smart-vpn-core/AndroidManifest.xml` para notificação discreta apenas quando o túnel estiver ativo | Coberto por build SDK 35 + manifesto |
| **Android 14 – 15 (API 34–35)** | **Suportado** | `FOREGROUND_SERVICE_SPECIAL_USE` e `<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" ... />` declarados no manifesto | Coberto por build `targetSdk = 35` + manifesto |
| **Android 5.0 – 7.0 (API 21–24)** | **Parcial / Dependente de Firmware** | Compila com `minSdk = 21` + desugaring, porém APIs de rede e `VpnService` variam fortemente em ROMs antigas; se `addAllowedApplication()` falhar, o motor **aborta sem VPN global** e entra em `UNSUPPORTED_DEVICE` | Sem validação em hardware físico Android 5/6 nesta entrega |

---

## 2. Arquiteturas de CPU (ABIs)

| ABI | Arquitetura | Suporte no APK / `libwg-go.so` | Observação |
|---|---|---|---|
| **`armeabi-v7a`** | ARM 32-bit | **Suportado** | ABI real da TV Box **MXQ `rk322x_box`** (`ro.product.cpu.abi=armeabi-v7a`, `abilist64` vazio) |
| **`arm64-v8a`** | ARM 64-bit | **Suportado** | Padrão em Android TV Boxes modernas (Xiaomi Mi Box, Chromecast/Google TV, Fire/Android TV certificados) |
| **`x86` / `x86_64`** | Intel/Emulador | Suportado via artefato AAR `com.wireguard.android:tunnel` | Uso em emuladores de desenvolvimento |

---

## 3. Hardware Real de Referência Auditado — TV Box MXQ (`rk322x_box`)

Dados reais coletados via ADB (`backups/audit_step1.txt` e `newlauncher/logs/_tmp_inspect.json`) na unidade física de bancada (`192.168.15.7:5555`):

| Atributo | Valor Anunciado pela ROM | Realidade Auditada via ADB | Impacto Técnico no NewLauncher v2.0 |
|---|---|---|---|
| **Modelo / Plataforma** | `TVBOX` | `rockchip` / `rk322x_box` / CPU `RK3229` ARMv7 (4 cores) | Exige binário nativo **`armeabi-v7a`** e otimização extrema de RAM |
| **Versão Android** | **`12.0`** *(spoofado)* | **Android 7.1.2 Nougat (`ro.build.version.sdk=25`)** | `device_inspector.py` detecta `SPOOF_ANDROID_VERSION` (`CRITICAL`) e guia compatibilidade pela API real (`25`) |
| **Memória RAM** | **`261.343.232 kB` (~255 GB)** *(spoofado no kernel)* | Hardware físico real típico 1–2 GB | `device_inspector.py` detecta **`SPOOF_RAM` (`CRITICAL`)** quando ABI 32-bit reporta `> 8192 MB`; `GoRuntimeTuner.kt` aplica `GOGC=20` e `GOMEMLIMIT=18MiB` no `:vpn` porque o Go dimensiona GC pelo `MemTotal` |
| **Armazenamento (`/data`)** | — | **`4,8 GB` total** (`4.940 MB`), `3,26–3,28 GB` livre | Exige APK enxuto (`6,83 MB` reais) e limpeza segura de caches/bloatwares |
| **Tela / Densidade** | — | **`1280×720` @ `160 dpi`** (`1280×672` útil; HD 720p) | Layouts calibrados e validados em 6 capturas PNG reais (incluindo v2 com Hero 2 linhas, contraste WCAG e modal ampliado) |
| **`VpnDialogs` / Split-Tunnel** | — | `/system/priv-app/VpnDialogs/VpnDialogs.apk` **presente**; `ip rule` por `uidrange` confirmado em kernel | Firmware **compatível** com isolamento seletivo por aplicativo (`addAllowedApplication`) |
| **Postura de Firmware** | `rk322x_box-userdebug 12.0 NHG47K` | `userdebug`, `test-keys`, `ro.adb.secure=0` (porta `5555` sem RSA), **5 droppers em partição de firmware** (`com.adups.fota`, `com.shzhtxcz.txbox`, `com.shzhtxcz.txcz.test`, `com.uv.droid.uota`, `com.uv.droid.uotaback`) | Todos os **5/5 droppers** detectados ao vivo por `run_installer.bat --inspect 192.168.15.7:5555 --json` (`SUSPICIOUS_FIRMWARE_DROPPER` / `WARN_FIRMWARE_ONLY`, zero toque em `/system`) |

---

## 4. Resoluções de TV, Orientação e Entrada

| Característica | Especificação Real no Código | Compatibilidade |
|---|---|---|
| **720p HD (`1280×720@160dpi`)** | Layout base em `android/app/src/main/res/values/dimens.xml` | Validado em tela real MXQ 720p |
| **1080p Full HD (`1920×1080`) e 4K escalonado** | Dimensões escalonadas em `res/values-sw700dp/dimens.xml` + `screenOrientation="landscape"` | Suportado |
| **Controle Remoto (D-Pad / OK / Voltar)** | `<uses-feature android:name="android.hardware.touchscreen" android:required="false" />`, `<uses-feature android:name="android.software.leanback" android:required="false" />`, foco explícito em todos os cartões/modais | 100% operável sem mouse e sem tela sensível ao toque |

---

## 5. Critérios Obrigatórios de Firmware para Smart VPN Seletiva

Um aparelho Android **só** é considerado compatível com a Smart VPN Seletiva quando atende **todas** as condições abaixo (verificadas em runtime pelo Guardião 8 em `SelectiveVpnGuard.kt`):
1. Possui suporte funcional a `android.net.VpnService` e `com.android.vpndialogs` íntegro no firmware.
2. O firmware aceita `VpnService.Builder.addAllowedApplication(packageName)` sem erro para o pacote comercial autorizado.
3. O pacote autorizado **não** compartilha `sharedUserId` com pacotes não autorizados ou protegidos (o que causaria vazamento de tráfego pelo túnel).
4. Não há outra VPN do proprietário ativa em conflito (`AndroidThirdPartyVpnDetector`).

> **Comportamento honesto em TV Boxes incompatíveis:** se qualquer requisito acima falhar (por exemplo, TV Box com `VpnDialogs.apk` removido pelo fabricante ou firmware que rejeita `addAllowedApplication`), o NewLauncher TV continua operando normalmente como launcher + internet direta e classifica a VPN como **`UNSUPPORTED_DEVICE`** — **nunca** faz fallback silencioso para VPN global.

---

## 6. Compatibilidade Desktop — NewLauncher Installer (Windows 10 / 11)

| Ambiente | Status | Observações Técnicas Reais |
|---|---|---|
| **Windows 10 (64-bit) via `run_installer.bat`** | **Suportado** | Executa Python 3.12 (`.venv\Scripts\python.exe`) sem dependências externas em runtime + `adb.exe` (testado com Android Platform-Tools `37.0.1`) |
| **Windows 11 (64-bit) via `run_installer.bat`** | **Suportado** | Funciona integralmente inclusive em estações com **WDAC (Windows Defender Application Control)** ou **Smart App Control** habilitado, pois utiliza o binário Python oficialmente assinado |
| **Windows 10/11 via `dist\NewLauncherInstaller.exe`** (`12.131.106 bytes` / `11,57 MB`, v3.0.1, SHA-256 `3877E1A51CC4A7EF283DE364112A1E43250F537519A3BBAE07D607FE8AE80016`) | **Validado `--help EXIT 0` localmente; Distribuição Pública sob WDAC/Smart App Control Requer Authenticode** | **Nota Honesta:** O executável standalone gerado via PyInstaller (`installer/build_exe.ps1`, v3.0.1 com URL padrão `https://newlauncher.d9v63q.easypanel.host` e `28/28` testes PASS) executou `--help` com **`EXIT 0`** na máquina de build, mas **não possui assinatura digital Authenticode comercial** nesta entrega. Em estações Windows 11 com WDAC ou Smart App Control estrito, binários `.exe` não assinados podem ser bloqueados pelo sistema operacional. Para distribuição pública em larga escala via `.exe`, assine `NewLauncherInstaller.exe` com certificado Authenticode (EV/OV) usando `signtool.exe`; enquanto não assinado, utilize oficialmente `run_installer.bat`. |

---

## 7. Compatibilidade de Servidores e Navegadores Web

| Componente | Versões Homologadas / Configuradas |
|---|---|
| **Stack Central (Docker)** | Docker Engine 24+, Docker Compose v2, `postgres:16.6-alpine`, `node:26-alpine` (backend), `node:22-alpine` build + `nginx:1.27.3-alpine` (web/gateway), `prom/prometheus:v2.55.1` |
| **VPS WireGuard Brasil** | Ubuntu `22.04 LTS` ou `24.04 LTS`, kernel Linux com módulo `wireguard` + `nftables` + `tcp_bbr`, `wireguard-tools`, Node.js `26 LTS` |
| **Painéis Web (Master & Partner)** | Google Chrome, Microsoft Edge e Mozilla Firefox atuais (desktop/notebook); acesso mobile responsivo suportado para consulta rápida |
