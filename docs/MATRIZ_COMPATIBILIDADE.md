# Matriz de Compatibilidade — NewLauncher v5.1.0

**Versão de referência:** NewLauncher TV **`v5.1.0`** (`versionCode = 50100`) · **NewLauncher Fire VPN `v1.0.0`** (`versionCode = 10000`) · NewLauncher PIX **`v1.0.1`** (`versionCode = 10001`) · Installer **`v3.0.1`**  
**Política de Transparência:** Esta matriz distingue explicitamente o que está **validado em hardware físico real**, o que está **suportado por configuração/build e testes automatizados**, e **limitações conhecidas de ambiente ou firmware**.

---

## 1. Compatibilidade Android / Android TV / TV Box (`android/app` + `android/smart-vpn-core`)

Configuração real de compilação (`android/app/build.gradle.kts` e `android/smart-vpn-core/build.gradle.kts`):
- **Versão atual:** `versionName = "5.1.0"`, `versionCode = 50100`, `DEFAULT_SERVER_URL = "https://nossacidade.site"`, `DEFAULT_TV_PACKAGE = "com.global.unitviptv"`
- **`minSdk = 21`** (Android 5.0) com `coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")` e `<uses-sdk tools:overrideLibrary="com.wireguard.android.tunnel" />`
- **`compileSdk = 35`** / **`targetSdk = 35`** (Android 15) · **Gradle `8.9` / AGP `8.7.3` / Kotlin `2.2.20` (requer JDK 21 — ou JDK 17; JDK 25 falha no Gradle 8.9)**
- **Motor WireGuard nativo:** `com.wireguard.android:tunnel:1.0.20260102` (`GoBackend` + `libwg-go.so`, exige **API 23+** / Android 6.0+ ou Fire OS 6–8 para `__register_atfork`)
- **Artefato release oficial:** `newlauncher-tv-v5.1.0-release.apk` (`7.541.335 bytes` / `~7,19 MB`, SHA-256 `7da915a51c149016e02be75fdb7aebdff3fcf4ba09b2598555032a48405b1c76`, assinatura `v1+v2+v3` cert `f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87`), distribuído via `https://nossacidade.site/tv` e `/apk` (302 → Cloudflare R2).

| Faixa Android / API | Nível de Suporte | Detalhes Técnicos & Requisitos | Status de Validação |
|---|---|---|---|
| **Android 7.1.2 (API 25)** | **Suportado (Alvo Legado Crítico)** | Suporta `VpnService.Builder.addAllowedApplication()`, `install_non_market_apps = 1` (mantido liberado pelo Device Owner desde a `v4.3.5`), `FileProvider`, `GoBackend` em processo `:vpn`, Raio-X Remoto zero-root (`v4.4.0`+), fallback Storage Top 15 (`estimated=true`), Provisionamento QR (`onProfileProvisioningComplete` API 24–28), Acesso Remoto Visual adaptativo `640×360` via WebSocket RFC 6455 (codec Base64 puro API 21–35) + fallback HTTPS, Guia Falado PT-BR offline-safe (`runCatching` silencioso sem TTS), Assistente 3 Passos, Botão SOS + Auto-Conserto 5s (`v5.1.0`) e ADB TCP `5555` | **Validado em hardware físico real MXQ `rk322x_box`** (baseline física `2,25 s` cold start, `26,99–28,52 MB` PSS, Clean On-Device, `RUN_DEVICE_CLEAN` e Home padrão oficial) + suítes unitárias até `v5.1.0` |
| **Android 8.0 – 10 (API 26–29)** | **Suportado** | `NotificationChannel` obrigatório para Foreground Service (`startForegroundService`), `StorageStatsManager` real (API 26+), `ProvisioningModeActivity` (API 29+), `REQUEST_INSTALL_PACKAGES` via `appops`, `addAllowedApplication()` nativo, `ServerSyncedClockProvider` para TV Boxes sem CMOS | Coberto por build SDK 35 + testes unitários JVM (`smart-vpn-core` e `app`) |
| **Android 11 – 12L (API 30–32)** | **Suportado** | Pareamento oficial `adb pair IP:PORTA CODIGO` + `adb mdns services`, visibilidade de pacotes declarada em `<queries>`, telemetria real `rxBytes`/`txBytes` via `GoBackend` (sem depender de `TrafficStats`), ordem estrita `startForeground(MEDIA_PROJECTION)` → `getMediaProjection` → `registerCallback` → `createVirtualDisplay` | Coberto por build SDK 35 + testes unitários do instalador e Android |
| **Android 13 (API 33)** | **Suportado** | Permissão `POST_NOTIFICATIONS` declarada em `smart-vpn-core/AndroidManifest.xml` para notificação discreta apenas quando o túnel estiver ativo + guia opt-in com dica de *Configurações Restritas* para Acessibilidade (`v5.0.0`) | Coberto por build SDK 35 + manifesto |
| **Android 14 – 15 (API 34–35)** | **Suportado** | `FOREGROUND_SERVICE_SPECIAL_USE`, `FOREGROUND_SERVICE_MEDIA_PROJECTION` e `<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" ... />` com promoção Foreground imediata na 1ª linha de `onStartCommand` (`stopWithTask="false"`) + onboarding Acessibilidade com Guia Falado PT-BR para restrição sideload API 33–35 (`v5.0.0`–`v5.1.0`) | Coberto por build `targetSdk = 35` + testes `VpnResilienceV432Test`, `ShieldAndRemoteAssistV500Test` e `EasyUxAndWsV510Test` |
| **Fire OS 6, 7 e 8 (Fire TV Stick)** | **Suportado (Recomendado: `NewLauncher Fire VPN v1.0.0`)** | No Fire TV Stick, utilize preferencialmente o app dedicado **`NewLauncher Fire VPN v1.0.0`** (`com.newlauncher.firevpn`, seção 3 abaixo), que não tenta substituir a Home da Amazon e reutiliza integralmente `:smart-vpn-core` (`127` apps + `8` prefixos fora da VPN, modos `AUTO_ON_BLOCK` e `FIXED_24H`, detecção ISP DNS vs DoH, D-Pad 100% controle remoto) | Coberto por build SDK 35 + suítes `FireVpnCoreTest` (`8/8`) e `PersistentFixedModeFireVpnTest` (`6/6`) |
| **Android 5.0 – 5.1 / Fire OS 5 (API 21–22) & Vega OS** | **TV Box Android 5: Launcher OK · VPN Incompatível / Fire OS 5 & Vega OS: Incompatíveis com Fire VPN** | `libwg-go.so` (`1.0.20260102`) exige `__register_atfork` (API 23+); Fire OS 5 (2016 / API 22) tem `VpnService` quebrado e **Vega OS** é Linux (não executa `.apk`). O motor **aborta sem VPN global** e sinaliza `UNSUPPORTED_DEVICE` | Coberto por guarda `minSdk = 23` (Fire VPN) e `supportsPerAppVpn = API 23+` |

---

## 2. Regra Crítica P0 do Modo Gerenciado / Device Owner (`v4.3.5+` — preservado na `v5.1.0`)

No modo opcional de **Device Owner** (`com.newlauncher.tv/.NewLauncherDeviceAdminReceiver`), o método `applyDeviceOwnerShield()` obedece estritamente à regra P0:
- **JAMAIS aplica** `DISALLOW_INSTALL_UNKNOWN_SOURCES`, `DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY`, `DISALLOW_INSTALL_APPS`, `DISALLOW_UNINSTALL_APPS` ou `DISALLOW_APPS_CONTROL`.
- **Limpa explicitamente (`clearUserRestriction`)** qualquer restrição legada deixada por versões `<= v4.3.4` e, em **Android `< 8.0`**, habilita `Settings.Secure.INSTALL_NON_MARKET_APPS = "1"`.
- **Objetivo:** garantir que o app de TV do cliente (ex.: UniTV) e atualizações oficiais fora da Play Store **nunca** sejam bloqueados pelo Android.
- **Proteção mantida:** impede desinstalação acidental apenas do próprio `com.newlauncher.tv` (`setUninstallBlocked`), fixa o NewLauncher como Home padrão (`addPersistentPreferredActivity`), neutraliza droppers conhecidos em `/system` no boot (`v4.3.3`) e protege contra novos malwares pelo Escudo em Tempo Real (`ACTION_PACKAGE_ADDED`), **nunca** bloqueando `com.android.settings` ou `com.android.tv.settings`.

---

## 3. Compatibilidade do App Dedicado **NewLauncher Fire VPN** (`android/firestick-vpn`)

| Atributo | Especificação Real (`android/firestick-vpn/build.gradle.kts` & `AndroidManifest.xml`) |
|---|---|
| **Package / Versão** | `com.newlauncher.firevpn` · **`v1.0.0`** (`versionCode = 10000`), **`15.094.770 bytes`** (`~14,40 MB`), APK SHA-256 `4ed8166be9c68a3f42298e766f88a7627a2d15c6ddfdde5315d20a77dfea5150`, assinatura `v1+v2+v3` cert `f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87` |
| **SDK Android** | **`minSdk = 23`** (Fire OS 6+ / Android 6.0+) · **`compileSdk / targetSdk = 35`** (`FOREGROUND_SERVICE_SPECIAL_USE`, banner Leanback 320×180) |
| **Download Oficial** | `https://nossacidade.site/firevpn` (página pública + guia Downloader) · `https://nossacidade.site/firevpn-apk` (`302`, `Cache-Control: no-store` → Cloudflare R2 `newlauncher-firevpn-v1.0.0-release.apk`) |
| **Postura Zero-Launcher (P0)** | **ZERO** `CATEGORY_HOME`, `BIND_DEVICE_ADMIN`, `BIND_ACCESSIBILITY_SERVICE`, `SYSTEM_ALERT_WINDOW` e `PACKAGE_USAGE_STATS` — mantém 100% intacta a tela inicial da Amazon |
| **Ativação, Modos e Isolamento** | Exige código de 6 dígitos (`FIRESTICK_VPN_ONLY`) e licença `ACTIVE`. Reutiliza `:smart-vpn-core` (`STRICT_POSITIVE_ALLOWLIST_ONLY`): **`127` apps oficiais + `8` prefixos** (YouTube, Netflix, Prime Video, Disney+, bancos BR, `com.amazon.*`) ficam **100% fora da VPN**. Modos **`AUTO_ON_BLOCK`** (padrão) e **`FIXED_24H`** (opcional, cortando imediatamente se licença vencer/suspender) |
| **Modelos Compatíveis** | **Fire TV Stick Lite, 3ª Gen, 4K, 4K Max (1ª e 2ª Gen) e Fire TV Cube** rodando **Fire OS 6, 7 ou 8** (instalação direta via Downloader by AFTVnews em 1 minuto) |
| **Modelos Não Compatíveis** | **Fire TV Stick Fire OS 5 (2016 / API 22)** — `VpnService` quebrado / `minSdk 23` — e novos dispositivos Amazon rodando **Vega OS (Linux)**, que não executam `.apk` Android |

---

## 4. Compatibilidade do App Companheiro **NewLauncher PIX** (`android/pix-app`)

| Atributo | Especificação Real (`android/pix-app/build.gradle.kts`) |
|---|---|
| **Package / Versão** | `com.newlauncher.pix` · **`v1.0.1`** (`versionCode = 10001`), SHA-256 `73205e907f4da95ebba8b585460071fb201f7f1ba6ad7308ea0035f84ea6a9da` |
| **SDK Android** | **`minSdk = 23`** (Android 6.0) · **`compileSdk / targetSdk = 35`** (Android 15 com `FOREGROUND_SERVICE_SPECIAL_USE`) |
| **Download Oficial** | `https://nossacidade.site/pix` (página) · `https://nossacidade.site/pix-apk` (302 → Cloudflare R2 `newlauncher-pix-v1.0.1-release.apk`) |
| **Cobertura Bancária** | **`44` bancos/carteiras/maquininhas brasileiras + `2` apps de alerta por e-mail (Gmail e Outlook)** = `46` entradas em `BrazilianBanksCatalog.kt`, pareamento por QR Code ou login do painel |
| **Plataformas Não Suportadas** | iOS/iPhone não executa `.apk` — no iPhone a automação de notificação PIX continua suportada via app nativo **Atalhos** + webhook `/api/v1/webhooks/pix/:tenantSlug` |

---

## 5. Arquiteturas de CPU (ABIs)

| ABI | Arquitetura | Suporte no APK / `libwg-go.so` | Observação |
|---|---|---|---|
| **`armeabi-v7a`** | ARM 32-bit | **Suportado** | ABI real da TV Box **MXQ `rk322x_box`** (`ro.product.cpu.abi=armeabi-v7a`, `abilist64` vazio) |
| **`arm64-v8a`** | ARM 64-bit | **Suportado** | Padrão em Android TV Boxes modernas (Xiaomi Mi Box, Chromecast/Google TV, Onn, Intelbras, Fire TV Stick recentes) |
| **`x86` / `x86_64`** | Intel/Emulador | Suportado via AAR `com.wireguard.android:tunnel` | Uso em emuladores de desenvolvimento |

*(Para compatibilidade detalhada das 18+ marcas de TV Boxes e Smart TVs — incluindo aviso transparente de incompatibilidade de Tizen, webOS, Roku OS e tvOS — consulte [PESQUISA-VPN-APPS-OFICIAIS-E-VIRUS-TVBOX-MULTIMARCA.md](PESQUISA-VPN-APPS-OFICIAIS-E-VIRUS-TVBOX-MULTIMARCA.md).)*

---

## 6. Hardware Real de Referência Auditado — TV Box MXQ (`rk322x_box`)

Dados reais coletados via ADB na unidade física de bancada (`192.168.15.7:5555`):

| Atributo | Valor Anunciado pela ROM | Realidade Auditada via ADB | Impacto Técnico no NewLauncher |
|---|---|---|---|
| **Modelo / Plataforma** | `TVBOX` | `rockchip` / `rk322x_box` / CPU `RK3229` ARMv7 (4 cores) | Exige binário nativo **`armeabi-v7a`** e otimização extrema de RAM |
| **Versão Android** | **`12.0`** *(spoofado)* | **Android 7.1.2 Nougat (`ro.build.version.sdk=25`)** | `device_inspector.py` detecta `SPOOF_ANDROID_VERSION` (`CRITICAL`) e guia compatibilidade pela API real (`25`) |
| **Memória RAM** | **`261.343.232 kB` (~255 GB)** *(spoofado no kernel)* | Hardware físico real típico 1–2 GB | `device_inspector.py` detecta **`SPOOF_RAM` (`CRITICAL`)**; `GoRuntimeTuner.kt` aplica tuning adaptativo (`<= 1,5 GB`: `GOGC=40 / 20MiB`, `>= 2 GB`: `GOGC=80 / 48MiB`, ou `GOGC=20 / 18MiB` em 32-bit spoofed) |
| **Armazenamento (`/data`)** | — | **`4,8 GB` total** (`4.940 MB`), `3,26–3,28 GB` livre | Exige APK enxuto (`7,19 MB` reais na `v5.1.0`), cache LRU de imagens (16 arquivos), Storage Top 15 + Auto-Cura cache-only e Limpar TV Express (`v4.3.4`) |
| **Tela / Densidade** | — | **`1280×720` @ `160 dpi`** (`1280×672` útil; HD 720p) | Layouts calibrados e validados em capturas PNG reais |
| **`VpnDialogs` / Split-Tunnel** | — | `/system/priv-app/VpnDialogs/VpnDialogs.apk` **presente**; `ip rule` por `uidrange` confirmado em kernel | Firmware **compatível** com isolamento seletivo (`addAllowedApplication`) |
| **Postura de Firmware** | `rk322x_box-userdebug 12.0 NHG47K` | `userdebug`, `test-keys`, `ro.adb.secure=0`, droppers em `/system` (`com.adups.fota`, `com.shzhtxcz.txbox`, `com.shzhtxcz.txcz.test`, `com.uv.droid.uota`, `com.uv.droid.uotaback`) | Todos detectados e reportados honestamente; auto-neutralizados em Device Owner sem tocar em `/system` |

---

## 7. Resoluções de TV, Orientação e Entrada

| Característica | Especificação Real no Código | Compatibilidade |
|---|---|---|
| **720p HD (`1280×720@160dpi`)** | Layout base em `android/app/src/main/res/values/dimens.xml` | Validado em tela real MXQ 720p |
| **1080p Full HD (`1920×1080`) e 4K escalonado** | Dimensões escalonadas em `res/values-sw700dp/dimens.xml` + `screenOrientation="landscape"` | Suportado |
| **Controle Remoto (D-Pad / OK / Voltar)** | `touchscreen required="false"`, `leanback required="false"`, foco explícito em todos os cartões/modais | 100% operável sem mouse e sem toque |

---

## 8. Critérios Obrigatórios de Firmware para Smart VPN Seletiva

Um aparelho Android ou Fire TV Stick **só** é considerado compatível com a Smart VPN Seletiva (tanto no **NewLauncher TV `v5.1.0`** quanto no **NewLauncher Fire VPN `v1.0.0`**) quando atende **todas** as condições abaixo (`SelectiveVpnGuard.kt` — **8 Guardiões**):
1. **API 23+ (Android 6.0+ / Fire OS 6–8)** com `android.net.VpnService` funcional (`VpnService.prepare()` + `resolveActivity`).
2. Firmware aceita `VpnService.Builder.addAllowedApplication(packageName)` sem erro para o pacote comercial autorizado.
3. O pacote autorizado **não** está nos **127 apps protegidos / 8 prefixos** e **não** compartilha `sharedUserId` com pacotes não autorizados.
4. Não há outra VPN do proprietário ativa em conflito (`AndroidThirdPartyVpnDetector`).

> **Comportamento honesto em TV Boxes incompatíveis:** se qualquer requisito falhar, o NewLauncher TV continua operando como launcher + internet direta e classifica a VPN como **`UNSUPPORTED_DEVICE`** — **nunca** faz fallback silencioso para VPN global.

---

## 9. Compatibilidade Desktop — NewLauncher Installer (`v3.0.1`, Windows 10 / 11)

| Ambiente | Status | Observações Técnicas Reais |
|---|---|---|
| **Windows 10 / 11 (64-bit) via `run_installer.bat`** | **Suportado** | Python `3.12+` sem dependências externas em runtime + `adb.exe`; funciona inclusive sob **WDAC / Smart App Control** |
| **Windows 10 / 11 via `dist\NewLauncherInstaller.exe`** | **Validado `--help EXIT 0`; distribuição pública sob WDAC exige Authenticode** | Sem assinatura Authenticode EV/OV comercial, máquinas com Smart App Control estrito podem bloquear `.exe`; use `run_installer.bat` como alternativa oficial. Ao instalar a `v5.1.0`, passe `--api-url https://nossacidade.site --newlauncher-apk ..\releases\newlauncher-tv-v5.1.0-release.apk` (ou utilize o Código Numérico do Downloader `install-kit` / QR Code Android Enterprise sem PC). |

---

## 10. Compatibilidade de Servidores, Nuvem e Navegadores Web

| Componente | Versões Homologadas / Configuradas no Código |
|---|---|
| **Stack Central / Hostinger Coexist (Docker)** | Docker Engine 24+, Docker Compose v2, `postgres:16-alpine` / `16.6-alpine` (`39` tabelas + `32` `FORCE RLS`, migrations `001`–`011`), `node:26-alpine` (backend, `engines >= 22`), `node:22-alpine` build + `nginx:1.27.3-alpine` (web/gateway com suporte WebSocket RFC 6455 `/api/v1/ws/` e redirects `/tv`, `/apk`, `/pix-apk`, `/firevpn-apk`), `node:22-alpine` (`wg-agent`), `alpine:3.21` + `dnsmasq` (`newlauncher-dns-shield`, `read_only`, `cap_drop: [ALL]`), `prom/prometheus:v2.55.1` |
| **Storage / CDN de Mídia e APKs** | **Cloudflare R2** (`STORAGE_DRIVER=r2`, `https://media.nossacidade.site`, egress zero) com fallback local `/var/lib/newlauncher/storage` |
| **VPS WireGuard Brasil** | Ubuntu `22.04 LTS` ou `24.04 LTS`, kernel Linux com `wireguard` + `nftables` + `tcp_bbr`, `wireguard-tools`, Node.js `>= 22.18` |
| **Painéis Web (React 19 + Vite 6)** | Google Chrome, Microsoft Edge e Mozilla Firefox atuais (desktop e mobile responsivo); site comercial (`/`), página Fire VPN (`/firevpn`), vitrine (`/:slug`), Master (`/master`, 19 módulos) e Partner (`/partner`, 11 módulos) |
