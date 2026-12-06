# Manual do Revendedor — Painel NewLauncher Partner v5.1.0

**Público-Alvo:** Donos de revenda (`reseller_owner`) e técnicos de campo (`reseller_tech`).  
**Endereço Oficial (Produção):** **`https://nossacidade.site/login`** *(coexistência legada: `https://newlauncher.d9v63q.easypanel.host/login`)* → redirecionamento automático para `/partner` (**11 módulos**).  
**Link Ultra-Curto do APK TV `v5.1.0` (Cloudflare R2):** **`https://nossacidade.site/tv`** (ou `/apk`, `7,19 MB`) · Link curto por cliente: `https://nossacidade.site/b/<CODIGO>` · Código numérico curto do **Downloader** configurado no Master (`install-kit`).  
**App Oficial NewLauncher Fire VPN `v1.0.0` (Amazon Fire TV Stick — Só VPN, sem Launcher):** **`https://nossacidade.site/firevpn`** (APK direto: `https://nossacidade.site/firevpn-apk`, `15.094.770 B`, `versionCode 10000`) · Código numérico Downloader Fire VPN configurável no Master (`install-kit`).  
**App Oficial NewLauncher PIX `v1.0.1` (Celular do Revendedor):** **`https://nossacidade.site/pix`** (APK direto: `https://nossacidade.site/pix-apk`).  
**Sua Vitrine Pública White-Label:** **`https://nossacidade.site/<seu-slug>`**.

---

## 1. Acesso, Teste Grátis (2h), Perfis de Permissão e Segurança (MFA)

### 1.1. Login, Auto-Cadastro (`Testar Grátis 2h`) e Proteção de Conta
- **Começar Agora com Teste Grátis (2 horas · até 5 clientes — v3.1.0):** novos vendedores podem criar a própria revenda direto na tela de login clicando na aba **`Testar Grátis (2h)`** (*"Teste grátis por 2 horas · até 5 clientes · comece agora sem cartão"*). Basta informar o nome da sua marca/revenda, seu e-mail, WhatsApp (opcional) e uma senha (mín. 8 caracteres) — o sistema aciona `POST /api/v1/auth/register`, cria sua conta isolada em modo **`TRIAL`** (`R$ 0`, **2 horas**, até **5 clientes ativos**) e já abre o Painel Partner pronto para uso. O administrador Master também pode criar novas revendas com o modo **Teste Grátis 2h** já pré-selecionado (`POST /api/v1/master/resellers`).
- **Acesso Tradicional (`Entrar`):** acesse o painel com o e-mail e a senha cadastrados.
- Por segurança, **5 tentativas incorretas de senha** ativam o bloqueio temporário (lockout) da conta.
- Sua conta opera em ambiente **multi-tenant isolado**: você visualiza e gerencia apenas seus próprios clientes, aparelhos, licenças, créditos, perfis White Label e alertas.

### 1.2. Ativação do MFA (Autenticação em Dois Fatores — TOTP)
Recomendamos ativar o MFA logo no primeiro acesso:
1. No menu lateral, abra **Suporte & Conta** (`/partner/support`).
2. Clique em **Configurar MFA (TOTP)** — o sistema exibirá a chave secreta Base32 e a URI `otpauth://` compatível com **Google Authenticator**, **Microsoft Authenticator** ou **Authy**.
3. Leia/cadastre a chave no aplicativo autenticador do seu celular.
4. Digite o código de 6 dígitos gerado e clique em **Ativar MFA**. A partir desse momento, todo novo login solicitará o código TOTP.

### 1.3. Diferença entre Dono da Revenda (`reseller_owner`) e Técnico (`reseller_tech`)
| Funcionalidade | Dono (`reseller_owner`) | Técnico (`reseller_tech`) |
|---|---|---|
| Visão Geral (`/partner`) e Alertas (`/partner/alerts`) | Sim | Sim |
| Cadastrar e gerenciar Clientes (`/partner/customers`) | Sim | Sim |
| Gerenciar Dispositivos, Galeria Visual e enviar Comandos Remotos (`/partner/devices`) | Sim | Sim |
| Gerar tokens de instalação e acompanhar Jobs do Installer (`/partner/installations`) | Sim | Sim |
| Comprar créditos e consultar extrato financeiro (`/partner/credits`) | Sim | Restrito (`requirePartnerOwner`) |
| Criar, suspender, reativar e transferir Licenças (`/partner/licenses`) | Sim | Restrito (`requirePartnerOwner`) |
| Editar temas no Editor White Label 16:9 e restaurar versões (`/partner/whitelabel`) | Sim | Restrito (`requirePartnerOwner`) |
| Cadastrar aplicativos, subir APKs e trocar app de TV (`/partner/apps`) | Sim | Restrito (`requirePartnerOwner`) |

---

## 2. Gestão de Clientes, Plano Fixo / Créditos, PIX e Licenças

### 2.1. Cadastro Completo de Clientes, IA GPT-6 Luna (Foto e Voz) e Link Curto (`/partner/customers`)
O cadastro de clientes suporta criação individual, em lote (`POST /api/v1/partner/customers/bulk`) e **Cadastro Inteligente por IA (`GPT-6 Luna`)**:
- **Cadastro por Foto (caderno/WhatsApp/planilha) ou Voz (`POST /api/v1/partner/ai/parse-customers` e `/transcribe`):** fotografe uma lista de clientes (até 10 MB JPEG/PNG/WEBP) ou dite pelo microfone — a IA extrai nome, WhatsApp, dia de vencimento, mensalidade e credenciais do app de TV para revisão e importação em lote. Inclui **7 dias grátis** ao ativar o plano base (até 150 cadastros) e renovação opcional por 30 dias (até 300 cadastros).
- **Link Rápido de Instalação do Cliente (`nossacidade.site/b/<CODIGO>`):** cada cliente recebe um `quick_install_code` único que registra o IP de download e entrega diretamente o APK `v5.1.0` via Cloudflare R2 (com card do **Código Numérico do Downloader** quando configurado e botão **`Copiar instruções pro WhatsApp`**).
- **Vencimento Recorrente na TV:** defina o dia de vencimento (`billing_due_day`, ex.: dia 10), valor mensal (`monthly_price_brl`, padrão `R$ 35,00`) e ative **`Exibir vencimento na TV` (`show_due_date_on_tv`)** — a TV Box exibe uma pílula discreta no topo (verde em dia, âmbar vencendo em breve, vermelho vencido).
- **Dados Protegidos com Criptografia (AES-256-GCM):** armazene com segurança usuário/senha do app de TV e documento/observação confidencial do cliente (`tv_password_enc`, `protected_doc_enc`). Esses campos são criptografados em repouso no PostgreSQL 16, nunca aparecem em logs e não podem ser lidos por nenhum outro revendedor.
- **Trava Automática / Manual e Exclusão Segura:** você pode ativar bloqueio opcional por inadimplência (`auto_lock_on_overdue`), enviar mensagem em massa (`broadcast` exibindo a contagem real de TVs alcançadas) ou excluir um cliente (`DELETE /partner/customers/:id?lock_devices=true`), opcionalmente travando as TVs vinculadas.

### 2.2. Modos Comerciais, 1ª Montagem Grátis e Monetização Sob Demanda (`/partner/credits`)
O plano e suas cotas aparecem em **Visão Geral** (`/partner`) e em **Plano / Créditos** (`/partner/credits`, `GET /api/v1/partner/plan` e `GET /api/v1/partner/quotas`):
- **Teste Grátis Automático (`TRIAL` — 2 horas · até 5 clientes · 3 testes demo de IA · `R$ 0`):**
  - Durante o período de teste, o Painel Partner exibe um **relógio regressivo ao vivo (`HH:MM:SS`)** junto com `X/5 clientes usados` (`TrialCountdownBanner`).
  - Ao atingir 5 clientes ativos, o sistema bloqueia com **`409 PLAN_CLIENT_LIMIT_REACHED`**; ao expirar as 2h, bloqueia novos cadastros/tokens/enroll/VPN com **`403 TRIAL_EXPIRED`** (**sem nunca bloquear a internet direta de YouTube/Netflix nas TVs**).
- **Plano Base (`FIXED_PLAN` — Padrão `R$ 100` entrada fixa para até `100` clientes ativos — valores configuráveis pelo Master):**
  - Inclui **1ª Montagem Completa Grátis** (`1` imagem/visual + `1` app/APK + `1ª` configuração PIX), **`7` dias grátis de IA GPT-6 Luna** e recursos operacionais inclusos (mensagens na TV, trava/destrava remota e Limpar TV).
  - Alterações adicionais de imagem, APK ou chave PIX consomem **créditos de alteração** (pacotes sob demanda via PIX Master em `/partner/credits`: `1` alteração `R$ 20`, `3` alterações `R$ 50`, `6` alterações `R$ 90`, expansão `+100 clientes` `R$ 50`, IA `+30 dias` `R$ 50`), com confirmação automática via `/api/v1/webhooks/pix-master`.
- **Modo Créditos Atômicos (`CREDITS`):** disponível para revendas que operam por crédito de licença (`credit_transactions` com `idempotency_key` atômico).

### 2.3. Cobrança PIX EMVCo, App Próprio **NewLauncher PIX (`v1.0.1`)** e Destrava Automática (`/partner/pix`)
Configure sua chave PIX uma única vez na rota **`/partner/pix`** (`PUT /api/v1/partner/pix-config`):
1. **QR Code PIX Padrão Banco Central (EMVCo BR Code com CRC16-CCITT):** gera cobranças escaneáveis por qualquer banco brasileiro no carrossel lateral e na tela de bloqueio da TV Box.
2. **Centavos Identificadores Automáticos (Padrão Ativo):** mantenha marcada a opção **`Usar centavos identificadores automáticos`** (`use_unique_cents = true`). Cada cliente ativo recebe um código único de `1` a `99` centavos (`customers.pix_cent_code`, ex.: `R$ 35,01`, `R$ 35,02`).
3. **Opção Recomendada — App Oficial `NewLauncher PIX v1.0.1` (Android — 1 Botão, 44 Bancos BR + Gmail/Outlook):**
   - Baixe em **`https://nossacidade.site/pix`** (APK direto: `https://nossacidade.site/pix-apk`), escaneie o QR Code de pareamento exibido em **`/partner/pix`** (ou faça login) e conceda permissão de leitura de notificações;
   - Suporta **44 bancos, carteiras e maquininhas brasileiras + alertas por e-mail (Gmail/Outlook)**, ignora automaticamente WhatsApp/Telegram/SMS/compras/PIX enviado e envia a confirmação instantânea ao painel!
4. **Alternativas sem App Próprio (iPhone Atalhos / MacroDroid):** em **`/partner/pix`**, copie `webhook_url_with_token` e o JSON `{"notification_text": "{not_title} {not_text}"}` para configurar no app nativo **Atalhos** (iPhone) ou **MacroDroid** (Android), testando no simulador ao vivo (`POST /api/v1/partner/pix/test-notification`).
5. **Proteção Anti-Falso-Positivo, Deduplicação 180s e Vínculo 1-Clique (`NEEDS_REVIEW`):**
   - Rejeita PIX enviado, compras, faturas e promoções; deduplica reenvios na janela de **180 segundos**;
   - Pagamentos ambíguos entram como **`PENDING`** no alerta do topo de **`/partner/pix`** para vínculo em 1 clique (**`Vincular e Confirmar (+1 mês)`**, `POST /api/v1/partner/payments/:id/confirm` com `customer_id`);
   - Confirmar manualmente (**`Marcar como Pago`**, `POST /api/v1/partner/customers/:id/mark-paid`) ou automaticamente registra `PAID`, **renova o vencimento em +1 mês** e **destrava a TV Box automaticamente** (`UNLOCK_LAUNCHER`).

### 2.4. Gestão de Licenças e Entitlements (`/partner/licenses`)
- **Criar Licença:** selecione obrigatoriamente o **Dispositivo** (já cadastrado via instalador) e o **Tipo de Plano**. O sistema debita os créditos automaticamente e ativa a licença.
- **Suspender / Reativar:** suspender uma licença bloqueia o dispositivo e encerra imediatamente qualquer sessão VPN ativa. Reativar restaura a operação sem precisar reinstalar a TV Box.
- **Transferir Licença:** permite migrar uma licença ativa para outro aparelho do mesmo revendedor.
- **Autorização de Aplicativos (Entitlements):** ao vincular um aplicativo comercial à licença, a opção **VPN Autorizada (`vpn_authorized`) inicia desligada (`false`) por padrão**. Ative apenas para o aplicativo comercial de TV elegível — aplicativos protegidos são bloqueados automaticamente pelo servidor.

---

## 3. Editor Visual White Label 16:9 (`/partner/whitelabel`)

Personalize 100% a aparência da tela inicial da TV do cliente com prévia interativa em tempo real no formato **16:9** (`TvLauncherPreview16x9`):

1. **Escopo de Aplicação:**
   - **Padrão da Revenda (`TENANT_DEFAULT`):** aplica-se a todos os seus aparelhos sem regra específica.
   - **Grupo (`GROUP`):** aplica-se a um conjunto específico de clientes/aparelhos.
   - **Dispositivo (`DEVICE`):** personalização exclusiva para uma única TV Box selecionada.
2. **Identidade e Textos:** nome da marca exibida (`display_brand`), rótulo do botão principal (ex.: *"Abrir TV"*), pacote do app TV principal, título e subtítulo do banner, aviso de rodapé e contato de suporte (ex.: WhatsApp).
3. **Imagens Privadas, Limite 4 MB e Design Cinematográfico Padrão:** o Editor 16:9 já inicia com o **pacote cinematográfico padrão** (3 WebPs ultraleves de `35,60 KB` no total: fundo escuro cinema, banner hero e banner promocional). Você pode manter esse visual premium ou enviar suas próprias imagens nos formatos **PNG, JPEG ou WebP** até **4 MB** (com verificação real de assinatura do arquivo e bloqueio de SVG contra XSS; o painel comprime automaticamente imagens grandes no navegador para `<= 1280×720` / `<= 1,5 MB`). Os arquivos ficam em armazenamento privado e são entregues à TV via **URL temporária assinada diretamente pela internet do cliente — fora da VPN**.
4. **Paleta de Cores, Contraste WCAG, Carrossel Lateral (1–5 Slides) e Apps da Frente (v3.0):**
   - Escolha cor primária, cor de destaque (`accent`), fundo, superfície, texto, estilo dos ícones (`rounded`, `sharp` ou `glass`), modo de layout (`hero-cards`, `grid` ou `compact`), relógio e selo de rede. O botão principal ajusta automaticamente a cor do texto (`#FFFFFF` ou `#07111F`) para contraste WCAG.
   - **Carrossel Lateral (1 a 5 slides automáticos):** configure slides alternando entre **PIX** (exibe QR Code EMVCo real e abre ampliado ao apertar OK), **WhatsApp** (`https://wa.me/55...` escaneável) e **Banner Promocional** (imagem entregue fora da VPN), com intervalo configurável (padrão `8s`).
   - **Apps da Frente Clicáveis (`front_shortcuts[]` — até 4 cartões):** escolha quais atalhos ficam na barra principal da TV (padrão: `YouTube`, `Limpar TV` [`cleaner`] e `Mais Apps` [`more_apps`], podendo incluir Netflix, Prime Video, Globoplay, Disney+, Spotify ou apps comerciais). Apps de streaming continuam **sempre 100% fora da VPN**.
5. **Histórico e Rollback Instantâneo:** cada salvamento gera uma nova versão numerada no histórico. Caso queira desfazer uma alteração visual, basta clicar em **Restaurar versão** no painel de histórico — a versão anterior volta a ficar ativa imediatamente e é aplicada nas TVs na próxima sincronização ou via comando `APPLY_THEME`.
6. **Personalização Individual por TV Box (`Personalizar Tela desta TV` — v4.4.0):** diretamente na Galeria de Dispositivos, na Tabela ou na linha do Cliente, clique em **`Personalizar Tela`** para alterar banner, fundo, logo, aviso fixo no carrossel lateral, cores ou abertura automática **exclusivamente daquela TV Box** (com prévia 16:9 ao vivo e sincronização imediata via `SYNC_CONFIG`), sem afetar as demais TVs da sua revenda. Basta clicar em restaurar padrão da marca para voltar a herdar o perfil global.

---

## 4. Galeria Visual de Aparelhos, Atualizações e Comandos Remotos

### 4.1. Galeria Visual de Aparelhos, Vincular Nova TV (Sem PC / QR Code / Fire TV Stick / Com PC) e Saúde de Limpeza (`/partner/devices`)
Na tela de dispositivos (e também em **Clientes** e **Instalações**), clique em **`Vincular Nova TV`** (ou **`Link Rápido`**) para abrir o **Modal de Ativação (`EnrollmentActivationModal` / `CustomerQuickLinkModal`)**, que traz abas dedicadas para **`TV Box (Com Launcher)`** (padrão) e **`Fire TV Stick (Só VPN)`**:
- **Opção 1 — Sem PC em TV Box (em 1 minuto):** exibe em destaque gigante o **Código Numérico do Downloader** (`install-kit`, quando configurado pelo Master), o **Código Curto (`XXXX-XXXX`)** copiável, o link ultra-curto **`https://nossacidade.site/tv`** (ou link do cliente `/b/<CODIGO>`, entregando `newlauncher-tv-v5.1.0-release.apk` via Cloudflare R2) e o botão **`Copiar instruções pro WhatsApp`** com o passo a passo pronto em linguagem simples. Basta instalar o APK na TV Box, abrir **`Vincular TV`** na barra inferior, digitar o código curto e confirmar — as chaves criptográficas (`signing_keys`), tema White Label, PIX, licença e o **Assistente de Boas-Vindas 3 Passos com Guia Falado PT-BR (`v5.1.0`)** entram em ação automaticamente!
- **Opção 1B — Sem PC no Amazon Fire TV Stick (`NewLauncher Fire VPN v1.0.0`):** na aba **`Fire TV Stick (Só VPN)`**, o painel exibe a página **`https://nossacidade.site/firevpn`**, o link direto do APK **`https://nossacidade.site/firevpn-apk`**, o **Código Downloader Fire VPN** (quando configurado pelo Master), o **código de 6 dígitos** do cliente e o botão **`Copiar instruções Fire Stick pro WhatsApp`** com roteiro pronto para instalar pelo Downloader sem tocar na tela inicial da Amazon (veja o guia completo na seção 4.4).
- **Opção 2 — Provisionamento QR Code Android Enterprise (`v5.0.0+` — Bancada em 3 Passos):** clique em **`QR Code de Bancada`** (`QrProvisioningModal`) para gerar na hora o QR Code oficial Android Enterprise (com opção de selecionar o cliente e incluir Wi-Fi da bancada **100% no seu navegador** — a senha Wi-Fi nunca é enviada ao servidor). Em uma TV Box recém-resetada, toque 6× na tela de boas-vindas, leia o QR Code e a box baixa, valida a assinatura oficial e ativa o NewLauncher TV `v5.1.0` automaticamente com Device Owner seguro (preservando sempre atualizações de apps de TV).
- **Opção 3 — Com PC Windows (Técnico de Campo):** exibe o `enrollment_token` completo copiável para uso no **`NewLauncher Installer` (`run_installer.bat`)**, que também faz limpeza profunda e diagnóstico anti-spoof.

A tela de dispositivos oferece visão em grade visual (`DeviceGalleryCard`) e tabela mostrando, para cada TV Box:
- Miniatura da interface White Label cinematográfica aplicada ao aparelho;
- **Presença Online Real (v3.1.0):** `ONLINE`, `PLAYING` (reproduzindo), `OFFLINE`, `PENDING` ou `BLOCKED`. Qualquer TV Box que ficar **mais de 5 minutos sem enviar heartbeat** é reconciliada automaticamente para **`OFFLINE`** (com `vpn_status = 'OFF'`), evitando falsos positivos de aparelhos desligados;
- **Modo de Conexão:** selo destacando **Internet Direta** (padrão saudável) ou **Smart VPN Ativa** (recuperação sob demanda);
- **Saúde de Limpeza On-Device (`clean_health_status`):** badge indicando **`CLEAN`** (TV limpa), **`ATTENTION`** (apps terceiros suspeitos pendentes) ou **`FIRMWARE_RISK`** (droppers detectados na partição de fábrica `/system`), além de botão rápido **`Limpar TV`** (dispara o comando `RUN_DEVICE_CLEAN`) e modal **`DeviceCleanHistoryModal`** (`GET /api/v1/partner/devices/:id/clean-history`) com histórico completo de varreduras, apps preservados e alertas automáticos `DEVICE_RISK_APPS_REMAINING`;
- **Banner de Pedidos de Ajuda SOS (`HelpRequestsBanner` — `v5.1.0`):** sempre que um cliente apertar o botão **"Preciso de Ajuda"** na TV Box e o Auto-Conserto de 5s não bastar, o pedido aparece automaticamente no topo de **`/partner/devices`** (atualizado a cada 20s; oculto quando não há pendências) com 3 botões de 1 clique: **Consertar**, **Ver Tela** e **Marcar como Resolvido** (`GET /api/v1/partner/help-requests`, `POST .../resolve`).
- **Cartão Ultra-Limpo (`DeviceGalleryCard` — `v5.1.0`), Botão Mestre 1-Clique, Raio-X v5, Controle Fire VPN & Acesso Remoto Visual Tempo Real:**
  - Cada cartão na galeria exibe o selo **`Modo Automático Total (Sem Clique na TV)`** (quando elegível), selo **`Tela Personalizada`** quando houver override, selos dedicados **`Fire Stick (Só VPN)`** + **`Auto no Bloqueio`** / **`Fixa 24h`** quando o dispositivo for `FIRESTICK_VPN_ONLY`, filtro **`Precisam de atenção`** (`WARNING`/`CRITICAL`) e uma linha limpa com os **3 botões primários**: **`Consertar TV`**, **`Ver Tela`** e **`Raio-X`** — mantendo os controles avançados (Personalizar Tela, Limpar TV, Trava, Remover TV, etc.) organizados no expansível **`Mais opções`** (fechado por padrão).
  - No **Botão Mestre 1-Clique (`Consertar TV` / `OneClickFixModal` — `v5.1.0`):** dispara automaticamente a sequência corretiva determinística (`POST /api/v1/partner/devices/:id/one-click-fix`) sem duplicar comandos pendentes, move pedidos SOS para `IN_PROGRESS`, pula com segurança apps protegidos P0 na etapa VPN, alerta se a TV estiver em versão antiga com atualização 1-clique, mostra o checklist do que foi feito e entrega **`Copiar Mensagem`** + **`Enviar no WhatsApp`** em PT-BR simples sem jargão técnico.
  - No **Raio-X v5 (`DeviceDiagnosticsModal`)** e no painel de controle do aparelho (`DeviceRemoteControlPanel`), a TV Box entra automaticamente em **Modo Suporte Fast-Poll (`5s` por 2 minutos)**, mede velocidade real (`speedtest-chunk`), detecta bloqueio de operadora (**ISP Block Probe DNS vs DoH**), exibe o switch do **Escudo DNS Anti-Malware (`10.90.1.1`)**, permite alternar o modo do Fire VPN entre **`Automática (Só no Bloqueio)`** e **`Fixa 24h`** (`PATCH /api/v1/partner/devices/:id/shield`), mostra o **Top 15 de Armazenamento** com limpeza de cache em 1 clique (`CLEAR_TV_APP_CACHE`, preservando login/dados), status de **Acessibilidade / Auto-Cura** e painel de **Quarentena Ativa** (com proteção anti-brick), além do botão **`Copiar dica p/ WhatsApp`**. Em aparelhos Fire TV Stick (`FIRESTICK_VPN_ONLY`), o Raio-X não emite falsos alertas de launcher padrão nem de acessibilidade.
  - No **Acesso Remoto Visual (`Ver Tela` / `RemoteAssistModal` — `v5.1.0`)**, o cliente recebe um banner de consentimento por **90 segundos** na TV e precisa aprovar explicitamente no controle remoto. Após aceitar, o painel abre conexão em tempo real via **WebSocket RFC 6455** (`6–8 FPS`, badge **`Tempo Real (WS)`**, 100% em RAM, zero gravação em disco, com **fallback automático e transparente para HTTPS** se a rede do operador/cliente bloquear WebSocket) e — com Acessibilidade opt-in ativa — permite enviar cliques (`TAP`), deslizes (`SWIPE`), teclas do Controle Remoto Virtual e digitar credenciais com máscara em 1 clique (`INPUT_TEXT`).
- **Remoção Segura de TV Box Antiga (`Remover TV` — v3.1.0):** ao substituir um aparelho quebrado ou trocado pelo cliente, clique no botão **`Remover TV`** no cartão ou na tabela e confirme no modal — o sistema revoga o aparelho antigo (`DELETE /api/v1/partner/devices/:id`), limpa sessões/peers VPN com segurança sem erro de integridade, preserva o histórico financeiro e libera a troca pela nova TV Box;
- Hardware real auditado (modelo, Android/API real, armazenamento livre, versão do launcher e do app de TV).

### 4.2. Catálogo de Aplicativos, Upload em 1 Clique (`quick-upload`) e Troca Segura de App TV (`/partner/apps`)
- **Upload Direto de APK em 1 Clique (`quick-upload` — v3.0):** basta arrastar ou selecionar o arquivo `.apk` (até 100 MB) sem precisar saber `package_name` nem `versionCode`. O servidor lê automaticamente o manifesto binário Android (AXML) com proteção anti-Zip-Bomb (`<= 8 MB`), extrai nome do pacote, versão, SHA-256 e certificado, e cria/atualiza o aplicativo no seu catálogo. **Regra mantida:** qualquer tentativa de marcar VPN em aplicativo protegido (Netflix, YouTube, etc.) continua bloqueada com **HTTP 422**.
- **Substituição Segura do App de TV (`replace-tv-app`):** ao trocar o aplicativo de TV principal de um aparelho, a plataforma **revoga automaticamente** a política VPN e sessões anteriores daquele aparelho e vincula o novo aplicativo com **`vpn_authorized = false`** por segurança, exigindo revisão consciente antes de habilitar VPN seletiva.

### 4.3. Envio dos 27 Comandos Remotos Assinados, Mensagem Direta e Trava/Destrava Anti-Brick
Na tela de detalhes de qualquer dispositivo, você pode enviar mensagens diretas na TV, travar/destravar a launcher em 1 clique, ativar o Modo Turbo VPN, abrir o Acesso Remoto Visual consentido, fazer um Raio-X completo ou disparar qualquer um dos **27 comandos remotos** protegidos por HMAC-SHA256 fail-closed e anti-replay:

| Comando | Quando Utilizar |
|---|---|
| `SYNC_CONFIG` | Forçar sincronização imediata de perfil, licença, política de limpeza, cobrança e servidores |
| `APPLY_THEME` | Aplicar na hora a última alteração salva no Editor White Label / Carrossel / Atalhos |
| `RELOAD_VPN_POLICY` | Recarregar a política assinada da Smart VPN no aparelho |
| `DISCONNECT_VPN` | Encerrar imediatamente o túnel VPN e retornar para internet direta |
| `RUN_NETWORK_DIAGNOSTIC` | Solicitar diagnóstico de DNS, internet e rota do app de TV |
| `CHECK_DIRECT_ROUTE` | Testar se a rota direta já normalizou para desligar a VPN |
| `CHECK_APP_UPDATES` | Verificar e preparar atualizações pendentes de APKs |
| `OPEN_TV_APP` | Abrir o aplicativo comercial de TV configurado |
| `REFRESH_LICENSE` | Revalidar imediatamente status e validade da licença |
| `REBOOT_LAUNCHER` | Reiniciar somente a interface do NewLauncher TV (sem reiniciar a TV Box inteira) |
| `SHOW_SUPPORT_MESSAGE` | Exibir mensagem direta em tela legível na TV (com título, texto e QR Code opcional de PIX/WhatsApp) |
| `CLEAR_LAUNCHER_CACHE` | Limpar cache temporário de banners/imagens do launcher |
| `REVOKE_AND_LOCK` | Revogar imediatamente VPN/acesso e bloquear a tela em caso de fraude ou cancelamento |
| `RUN_DEVICE_CLEAN` | Acionar imediatamente o **Limpar TV Express (`v4.3.4`)** na TV Box e enviar relatório de saúde ao painel |
| `LOCK_LAUNCHER` | Travar a interface do NewLauncher por inadimplência exibindo **QR Code PIX grande**, botão **`Já paguei — Verificar agora`** e botão anti-brick **`Wi-Fi / Suporte`** (nunca impede o cliente de reconectar o Wi-Fi!) |
| `UNLOCK_LAUNCHER` | Destravar imediatamente a tela da TV Box, devolvendo o foco ao botão **`▶ Assistir TV`** |
| **`UNINSTALL_ALL_THIRD_PARTY_APPS`** *(v4.2)* | Limpeza remota de apps de terceiros preservando estritamente anti-brick + essenciais do cliente |
| **`INSTALL_APK_REMOTE`** *(v4.2)* | Enviar instalação remota de APK autorizado (via Cloudflare R2 / fora da VPN) |
| **`DELIVER_APP_CREDENTIALS`** *(v4.2)* | Entregar com segurança as credenciais do app de TV ao dispositivo do cliente |
| **`ENABLE_TV_VPN`** *(v4.3.1)* | Acionar o Modo Turbo da Smart VPN Seletiva remotamente para o app de TV autorizado (sujeito aos 8 Guardiões e consentimento real na TV) |
| **`COLLECT_DIAGNOSTICS`** *(v4.4.0)* | Executar o **Raio-X Remoto completo** na TV Box (rede, teste de velocidade `1 MB` fora da VPN, ISP Block Probe DNS vs DoH, Top 15 Storage, RAM/disco reais/falsificados, assinatura do app de TV, parasitas e últimos 30 eventos), ativando Fast-Poll `5s` por 2 minutos |
| **`START_REMOTE_ASSIST`** *(v5.0.0 / WS na v5.1.0)* | Solicitar sessão de **Acesso Remoto Visual consentido** (exibe pedido de 90s na TV; visualização e controle em tempo real via WebSocket RFC 6455 `6–8 FPS` com fallback automático HTTPS, 100% RAM-only) |
| **`STOP_REMOTE_ASSIST`** *(v5.0.0)* | Encerrar imediatamente a sessão de Acesso Remoto Visual ativa na TV Box |
| **`CLEAR_TV_APP_CACHE`** *(v5.0.0)* | Limpar **apenas o cache** do app de TV (ou pacote selecionado) sem apagar login/dados, reabrindo o app automaticamente (`relaunch_after`) |
| **`QUARANTINE_APPS`** *(v5.0.0)* | Colocar/retirar pacotes suspeitos em **Quarentena Ativa** (impede abertura redirecionando para a Home, sempre protegendo sistema e apps essenciais) |
| **`SET_DNS_SHIELD`** *(v5.0.0)* | Ativar ou desativar o **Escudo DNS Anti-Malware (`10.90.1.1`)** no túnel VPN do aparelho (bloqueia 45 domínios de droppers/botnets/adware) |
| **`OPEN_ACCESSIBILITY_GUIDE`** *(v5.0.0)* | Abrir na tela da TV o guia ilustrado opt-in para ativar o Serviço de Acessibilidade seguro (necessário para controle remoto visual e auto-cura de cache) |

### 4.4. NewLauncher Fire VPN v1.0.0 — Guia Completo para Amazon Fire TV Stick (`/firevpn`)

Para clientes que utilizam **Amazon Fire TV Stick (Fire OS 6, 7 ou 8)**, a plataforma oferece o 3º aplicativo oficial dedicado: **`NewLauncher Fire VPN v1.0.0`** (`com.newlauncher.firevpn`), disponível em **`https://nossacidade.site/firevpn`** (APK direto: **`https://nossacidade.site/firevpn-apk`**):

- **Por que usar o Fire VPN no Fire TV Stick?** A Amazon bloqueia a troca definitiva da tela inicial no Fire OS. O **NewLauncher Fire VPN** respeita 100% a tela inicial original da Amazon (**zero launcher `CATEGORY_HOME`**, zero Device Admin e zero Acessibilidade) e entrega apenas a **Smart VPN Seletiva** com guardião silencioso 24h para o app de TV autorizado.
- **Ativação obrigatória e controle de licença:** o app **só funciona** após digitar o **código de 6 dígitos** gerado pelo revendedor no Painel Partner (aba **`Fire TV Stick (Só VPN)`**) e com **licença `ACTIVE`**. Caso a licença vença, seja suspensa ou revogada no painel, o túnel é encerrado imediatamente (inclusive no modo `Fixa 24h`).
- **2 Modos de Proteção (ajustáveis na TV ou remotamente pelo painel):**
  1. **`Automática (Só no Bloqueio)` (`AUTO_ON_BLOCK` — padrão):** fica de guarda silenciosamente no boot monitorando bloqueios da operadora (DNS vs DoH + teste direto fora da VPN) e só liga a VPN seletiva quando realmente há bloqueio no app de TV.
  2. **`Fixa 24h` (`FIXED_24H` — opcional):** mantém o túnel seletivo ativo continuamente **apenas para o app de TV autorizado**, ideal para clientes cuja operadora faz bloqueio intermitente em horário de jogos — sem jamais colocar YouTube, Netflix, Prime Video ou os demais **127 apps + 8 prefixos** na VPN.
- **Instalação rápida pelo Downloader (1-2-3-4):**
  1. No Fire TV Stick, abra **Configurações → Meu Fire TV → Opções para desenvolvedores → Instalar aplicativos desconhecidos** e ative para o app **Downloader** *(se "Opções para desenvolvedores" não aparecer, entre em **Sobre** e aperte OK **7 vezes** no nome do Fire TV Stick)*.
  2. Abra o **Downloader**, digite **`nossacidade.site/firevpn-apk`** (ou o **Código Numérico Downloader Fire VPN** enviado pelo painel) e toque em **Instalar**.
  3. Abra o **NewLauncher Fire VPN** na lista de apps, digite o **código de 6 dígitos** do cliente e confirme a permissão única do sistema (`VpnService`).
  4. Pronto: o cliente pode clicar em **`Abrir App de TV`** ou usar normalmente pela tela da Amazon com proteção automática no boot.
- **Compatibilidade transparente:** compatível com **Fire TV Stick Lite, 3ª Gen, 4K, 4K Max (1ª e 2ª Gen) e Fire TV Cube com Fire OS 6, 7 e 8**. **Não compatível** com Fire OS 5 (modelos 2016) nem dispositivos Amazon com **Vega OS (Linux)**.

---

## 5. Regras Invioláveis da Smart VPN (Leitura Obrigatória)

O modelo do **NewLauncher TV `v5.1.0`** e do **NewLauncher Fire VPN `v1.0.0`** foi projetado para oferecer **máxima estabilidade ao cliente com mínimo custo de servidor**. Para isso, existem regras técnicas inegociáveis aplicadas simultaneamente no painel, no servidor e nos aplicativos Android:

1. **Conexão Direta Sempre em Primeiro Lugar:** ligar a TV Box ou abrir o app de TV **não liga a VPN**. Se a internet do cliente estiver funcionando bem, 100% do uso ocorre direto pela operadora do cliente.
2. **VPN Seletiva Apenas Quando Necessária (Automática ou Modo Turbo 1 Clique):** a VPN só atua sobre o aplicativo comercial de TV autorizado — e no modo automático é desligada assim que a rota direta volta ao normal ou ao fechar o app.
3. **Por que os 127 Apps Oficiais (YouTube, Netflix, Prime Video, Disney+, Max, Globoplay, Spotify, Bancos BR, Navegadores e Lojas) NUNCA usam VPN:**
   - **Sem bloqueio de DRM, antifraude bancário ou região:** streamings DRM e bancos brasileiros (Nubank, Itaú, Bradesco, BB, Caixa, Santander, Inter, PicPay, Mercado Pago, C6, Gov.br) exigem IP residencial direto; mantê-los fora da VPN garante funcionamento sem bloqueios.
   - **Sem desperdício de banda das VPS:** vídeos 4K/HD do YouTube e downloads de APKs/banners (Cloudflare R2) nunca consomem banda das VPS VPN.
   - **Proteção contra abuso e bloqueio de IP:** navegadores e downloaders são proibidos na VPN para impedir que o servidor vire proxy aberto.
   - **Bloqueio automático no servidor:** qualquer tentativa de incluir qualquer um dos **127 aplicativos protegidos** (ou **8 prefixos** imutáveis: `com.android.`, `com.google.android.`, `android.`, `com.newlauncher.`, `com.tvguard.`, `com.amazon.`, `com.apple.atve.`, `com.xiaomi.mitv.`) na VPN é rejeitada imediatamente com erro **HTTP `422`**, gerando alerta e registro de segurança.
4. **Sem VPN Global:** o NewLauncher nunca cria túnel global para o aparelho inteiro e não ativa Always-on VPN nem Lockdown por padrão. Se outra VPN do cliente já estiver ativa no aparelho, o NewLauncher respeita e não a substitui silenciosamente.
