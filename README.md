# NewLauncher — Plataforma White-Label para TV Box Android TV

Monorepo oficial da plataforma **NewLauncher**, reunindo backend, painel web Master & Partner, site comercial, launcher Android TV com Smart VPN seletiva e instalador Windows.

## Estrutura do Monorepo

- `backend/` — API REST em Node.js + TypeScript + PostgreSQL 16 (isolamento multi-tenant com RLS, gestão de revendedores, licenciamento, PIX automático grátis via notificação, controle remoto de dispositivos e catálogo de apps).
- `web/` — Site comercial de alta conversão (`/`), Login (`/login`), Painel Master (`/master`) e Painel do Revendedor (`/partner`) em React + Vite + TypeScript.
- `android/` — Aplicativo Android TV (`NewLauncher TV`) em Kotlin com módulo `vpn-engine` (Smart VPN seletiva protegida por allowlist imutável de apps bancários/streaming) e limpeza on-device.
- `installer/` — Instalador Windows (Python / PyInstaller) para provisionamento rápido de TV Box via ADB.
- `infra/` — Docker Compose, Nginx, agente WireGuard (`wg-agent`) e automação de deploy/backup em produção.
- `contracts/` — Contratos e especificações compartilhadas entre backend, painel web e app Android TV.
- `docs/` — Documentação técnica, operacional e guias de uso.

## Desenvolvimento Local

### Backend
```bash
cd backend
cp .env.example .env
npm ci
npm test
npm run build
```

### Painel Web & Site Comercial
```bash
cd web
cp .env.example .env
npm ci
npm test
npm run build
```

### Android TV
```bash
cd android
./gradlew testDebugUnitTest assembleRelease
```

## Segurança
- Nunca versione arquivos `.env`, keystores (`.jks`), senhas de produção ou bancos locais (`.db`/`.sqlite`).
- Todas as variáveis sensíveis devem ser configuradas apenas nos templates `.env.example` e injetadas no servidor de produção.
