# NewLauncher — Plataforma White-Label para TV Box Android TV

Monorepo oficial da plataforma **NewLauncher** (`https://nossacidade.site`), reunindo backend multi-tenant, painel web Master & Partner (com **Cartão Ultra-Limpo**, **Botão Mestre 1-Clique Consertar TV**, **Banner SOS**, **Código Numérico Downloader**, Personalização Individual por TV, Raio-X Remoto v5, Acesso Remoto Visual em tempo real via WebSocket RFC 6455 + fallback HTTPS e Provisionamento QR Code), site comercial, launcher Android TV (`v5.1.0`) com **Guia Falado PT-BR**, **Assistente de Boas-Vindas 3 Passos**, **Botão SOS + Auto-Conserto 5s**, Smart VPN Seletiva + Escudo DNS Anti-Malware + Quarentena Ativa + Auto-Cura Cache-Only + Limpar TV Turbo, aplicativo companheiro **NewLauncher PIX** (`v1.0.1`) e instalador Windows via Wi-Fi/ADB.

> **Agentes de IA e engenheiros:** leia primeiro [AGENTS.md](AGENTS.md) para as regras invioláveis (P0), contagens oficiais, armadilhas de infra/JDK e checklist de release.

## Versões e Downloads Oficiais em Produção

- **NewLauncher TV (Android TV / TV Box):** `v5.1.0` (`versionCode 50100`, `7.541.335 B`, SHA-256 `7da915a51c149016e02be75fdb7aebdff3fcf4ba09b2598555032a48405b1c76`, assinatura `v1+v2+v3` cert `f8941a075c8279676f52c33ec7200806207d7588bcf1d2e29cf9b91a71d63a87`) — `https://nossacidade.site/tv` ou `https://nossacidade.site/apk` (302 → Cloudflare R2 `media.nossacidade.site`)
- **NewLauncher PIX (Android companheiro — 44 bancos BR + 2 apps de alerta por e-mail):** `v1.0.1` (`versionCode 10001`) — `https://nossacidade.site/pix` (página) ou `https://nossacidade.site/pix-apk` (302 → Cloudflare R2)
- **Política Canônica (`contracts/security-policy.json`):** `schema_version 2.3.0` (`127` apps protegidos fora da VPN + `8` prefixos, `97` anti-brick + `31` prefixos OEM, `72` whitelist segura, `90` assinaturas de malware/risco + `46` prefixos, **`27` comandos remotos** incluindo `#22..#27` da `v5.0.0`)
- **Checksums oficiais:** [releases/SHA256SUMS.txt](releases/SHA256SUMS.txt)

## Estrutura do Monorepo

- `backend/` — API REST em Node.js (`>= 22`, Dockerfile `node:26-alpine`) + TypeScript + PostgreSQL 16 (**39 tabelas**, **32 com `FORCE ROW LEVEL SECURITY`**, **195 rotas HTTP + 3 aliases `HEAD` = 198 handlers** em **19 módulos** + **2 canais WebSocket RFC 6455**, migrations `001`..`010`, módulo `support` com SOS `device_help_requests` + `one-click-fix` + `install-kit`, Acesso Remoto Visual RAM-only `remote-assist` em tempo real WS `6–8 FPS` + fallback HTTPS, Escudo DNS `10.90.1.1`, Provisionamento QR Code, Personalização Individual `devices.visual_override`, Raio-X Remoto `device_diagnostic_snapshots` + Fast-Poll `5s` + `speedtest-chunk`, hardening 4 MB + magic bytes no upload de imagem, logs estruturados, IA **GPT-6 Luna**, Cloudflare R2, PIX automático e licenciamento).
- `web/` — Site comercial (`/`), Login (`/login`), Vitrine pública White-Label (`/:slug`), Download PIX (`/pix`), Painel Master (`/master`, 19 módulos) e Painel Partner (`/partner`, 11 módulos) em React 19 + Vite 6 + TypeScript, incluindo **Cartão Ultra-Limpo** (3 botões primários + `Mais opções`), **Botão Mestre 1-Clique (`OneClickFixModal`)**, **Banner de Pedidos SOS (`HelpRequestsBanner`)**, **Código Numérico do Downloader (`install-kit`)**, modal **Personalizar Tela desta TV** (auto-compressão `<canvas>`), **Raio-X da TV v5** (Top 15 Storage, ISP Block Probe DNS vs DoH, Escudo DNS, Quarentena), **Acesso Remoto Visual tempo real via WebSocket RFC 6455 + fallback HTTPS (`RemoteAssistModal`)** e **Provisionamento QR Code (`QrProvisioningModal`)**.
- `android/app/` — Aplicativo **NewLauncher TV** (`com.newlauncher.tv`, **`v5.1.0`**, `versionCode 50100`) em Kotlin com **Guia Falado PT-BR (`TvVoiceGuide`)**, **Assistente de Boas-Vindas 3 Passos (`WelcomeWizardDialog`)**, **Botão SOS + Auto-Conserto 5s (`HelpSosDialog` / `TvAutoRepairEngine`)**, **Acesso Remoto Visual consentido via WebSocket RFC 6455 (`6–8 FPS`) + fallback automático HTTPS (RAM-only)**, **Acessibilidade opt-in segura**, **Quarentena Ativa**, **Plano B Limpeza Remota Assistida**, **Storage Top 15 + Watchdog Auto-Cura cache-only**, **Provisionamento QR Code Android Enterprise** (`-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc`), personalização individual por TV (cache LRU de 16 imagens), **Raio-X Remoto** (`COLLECT_DIAGNOSTICS`, Fast-Poll `5s` por 2 min / `300s` em SOS, `speedtest-chunk` 1 MB, `DiagnosticEventLog`), heartbeat e comandos em background no watchdog, Limpar TV Turbo (`90` assinaturas, pré-seleção rápida protegendo os `17` apps de `CORE_PRESERVED_CLIENT_APPS`), **27 comandos remotos**, Modo Turbo VPN, Carrossel PIX/Banners e Device Owner P0 (que **jamais** bloqueia `DISALLOW_INSTALL_UNKNOWN_SOURCES` nem atualizações de apps de TV).
- `android/smart-vpn-core/` — Biblioteca Android isolada de Smart VPN Seletiva (`com.newlauncher.smartvpn`, processo `:vpn`, allowlist positiva estrita `STRICT_POSITIVE_ALLOWLIST_ONLY`, `127` apps protegidos + `8` prefixos, `18` estados, `8` guardiões, reconciliação standby `onScreenOff`/`onScreenOn`, fallback direto seguro sem `NO_AUTHORIZED_ENDPOINTS` e **detecção automática de bloqueio ISP DNS vs DoH + TLS/SNI reset**).
- `android/pix-app/` — Aplicativo **NewLauncher PIX** (`com.newlauncher.pix`, `v1.0.1`) para captura automática de notificações PIX em celulares Android (44 bancos/carteiras BR + Gmail/Outlook, FGS `specialUse` Android 15).
- `installer/` — Instalador Windows (`v3.0.1`, Python 3.12 / PyInstaller) para provisionamento de TV Box via Wi-Fi/ADB e limpeza `NewLauncher Clean`.
- `infra/` — Stack Docker Compose standalone (`infra/docker-compose.yml`), produção coexistente Hostinger KVM4 (`infra/hostinger-coexist/`, **5 containers** incluindo **`newlauncher-dns-shield`** em `wg1 10.90.1.1:5353` com 45 domínios / 90 regras anti-malware), frota WireGuard (`infra/wireguard-vps/` + `wg-agent`), backups GFS/R2 e monitoramento Prometheus.
- `contracts/` — Contratos e especificação canônica compartilhados entre backend, web, installer e Android (`security-policy.json`, `api-contract.md`, `database-entities.md`).
- `docs/` — Documentação técnica, operacional, relatórios de segurança/isolamento e manuais de campo.

## Desenvolvimento Local & Testes

### Backend
```powershell
cd backend
npm ci
npm run typecheck
npm run build
npm test
```

### Painel Web & Site Comercial
```powershell
cd web
npm ci
npm run typecheck
npm test
npm run build
```

### Android (`:smart-vpn-core`, `:app` e `:pix-app`)
> **Importante:** o Gradle `8.9` exige **JDK 21** (ou JDK 17 — falha no JDK 25). Configure `JAVA_HOME` antes de rodar:
```powershell
cd android
$env:JAVA_HOME = "C:\caminho\para\jdk-21"
.\gradlew.bat :smart-vpn-core:testReleaseUnitTest :app:testReleaseUnitTest :pix-app:testReleaseUnitTest --no-daemon
.\gradlew.bat :app:assembleRelease :pix-app:assembleRelease --no-daemon
```

### Instalador Windows (Python 3.12+)
```powershell
cd installer
$env:PYTHONPATH = "src"
python -m pytest -v
# ou sem pytest instalado:
python -m unittest discover -s tests -v
```

### Agente WireGuard (`wg-agent`)
```powershell
cd infra\wireguard-vps\wg-agent
npm test
```

## Segurança
- Nunca versione arquivos `.env`, `keystore/` (`.jks`, `.pass`, `keystore.env`), senhas de produção, chaves de API ou bancos locais (`.db`/`.sqlite`).
- Em produção, mantenha sempre `NODE_ENV=production`, `SEED_ENABLED=false` e `SEED_DEMO_RESELLERS=false`.
- A keystore oficial de assinatura de produção reside localmente em `keystore/prod/newlauncher-release.jks` (fora do controle de versão).
