# NewLauncher — Plataforma White-Label para TV Box Android TV

Monorepo oficial da plataforma **NewLauncher** (`https://nossacidade.site`), reunindo backend multi-tenant, painel web Master & Partner (com Personalização Individual por TV e Raio-X Remoto), site comercial, launcher Android TV (`v4.4.0`) com Smart VPN Seletiva + Limpar TV Turbo + Raio-X Remoto, aplicativo companheiro **NewLauncher PIX** (`v1.0.1`) e instalador Windows via Wi-Fi/ADB.

> **Agentes de IA e engenheiros:** leia primeiro [AGENTS.md](AGENTS.md) para as regras invioláveis (P0), contagens oficiais, armadilhas de infra/JDK e checklist de release.

## Versões e Downloads Oficiais em Produção

- **NewLauncher TV (Android TV / TV Box):** `v4.4.0` (`versionCode 40400`, `7.413.854 B`, SHA-256 `a47e2b7c9ea09e5958d5d4a936fa1dc6da5c490e22ccbb0ba1650dee669c4690`) — `https://nossacidade.site/tv` ou `https://nossacidade.site/apk` (302 → Cloudflare R2 `media.nossacidade.site`)
- **NewLauncher PIX (Android companheiro — 44 bancos BR + 2 apps de alerta por e-mail):** `v1.0.1` (`versionCode 10001`) — `https://nossacidade.site/pix` (página) ou `https://nossacidade.site/pix-apk` (302 → Cloudflare R2)
- **Política Canônica (`contracts/security-policy.json`):** `schema_version 2.3.0` (`127` apps protegidos fora da VPN + `8` prefixos, `97` anti-brick + `31` prefixos OEM, `72` whitelist segura, `90` assinaturas de malware/risco + `46` prefixos, `21` comandos remotos incluindo `COLLECT_DIAGNOSTICS`)
- **Checksums oficiais:** [releases/SHA256SUMS.txt](releases/SHA256SUMS.txt)

## Estrutura do Monorepo

- `backend/` — API REST em Node.js (`>= 22`, Dockerfile `node:26-alpine`) + TypeScript + PostgreSQL 16 (**37 tabelas**, **30 com `FORCE ROW LEVEL SECURITY`**, **163 rotas HTTP + 2 aliases `HEAD` = 165 handlers** em 17 módulos, Personalização Individual `devices.visual_override`, Raio-X Remoto `device_diagnostic_snapshots` + Fast-Poll `5s` + `speedtest-chunk`, hardening 4 MB + magic bytes no upload de imagem, logs estruturados, IA **GPT-6 Luna**, Cloudflare R2, PIX automático e licenciamento).
- `web/` — Site comercial (`/`), Login (`/login`), Vitrine pública White-Label (`/:slug`), Download PIX (`/pix`), Painel Master (`/master`, 19 módulos) e Painel Partner (`/partner`, 11 módulos) em React 19 + Vite 6 + TypeScript, incluindo modal **Personalizar Tela desta TV** (auto-compressão `<canvas>`) e **Raio-X da TV**.
- `android/app/` — Aplicativo **NewLauncher TV** (`com.newlauncher.tv`, `v4.4.0`, `versionCode 40400`) em Kotlin com personalização individual por TV (cache LRU de 16 imagens), **Raio-X Remoto** (`COLLECT_DIAGNOSTICS`, Fast-Poll `5s` por 2 min, `speedtest-chunk` 1 MB, `DiagnosticEventLog` ring buffer 30 eventos), heartbeat e comandos em background no watchdog (eliminando "falso offline"), Limpar TV Turbo (`90` assinaturas, pré-seleção rápida protegendo os `17` apps de `CORE_PRESERVED_CLIENT_APPS`), Modo Turbo VPN, Carrossel PIX/Banners e Device Owner seguro (que **jamais** bloqueia `DISALLOW_INSTALL_UNKNOWN_SOURCES` nem atualizações de apps de TV).
- `android/smart-vpn-core/` — Biblioteca Android isolada de Smart VPN Seletiva (`com.newlauncher.smartvpn`, processo `:vpn`, allowlist positiva estrita, `127` apps protegidos + `8` prefixos, `18` estados, `8` guardiões, reconciliação standby `onScreenOff`/`onScreenOn` e fallback direto seguro eliminando `NO_AUTHORIZED_ENDPOINTS`).
- `android/pix-app/` — Aplicativo **NewLauncher PIX** (`com.newlauncher.pix`, `v1.0.1`) para captura automática de notificações PIX em celulares Android (44 bancos/carteiras BR + Gmail/Outlook, FGS `specialUse` Android 15).
- `installer/` — Instalador Windows (`v3.0.1`, Python 3.12 / PyInstaller) para provisionamento de TV Box via Wi-Fi/ADB e limpeza `NewLauncher Clean`.
- `infra/` — Stack Docker Compose standalone (`infra/docker-compose.yml`), produção coexistente Hostinger KVM4 (`infra/hostinger-coexist/`), frota WireGuard (`infra/wireguard-vps/` + `wg-agent`), backups GFS/R2 e monitoramento Prometheus.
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
> **Importante:** o Gradle `8.9` exige **JDK 17 ou JDK 21** (falha no JDK 25). Configure `JAVA_HOME` antes de rodar:
```powershell
cd android
$env:JAVA_HOME = "C:\caminho\para\jdk-17-ou-21"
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
