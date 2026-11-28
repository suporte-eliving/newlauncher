# Manual do Revendedor — Painel NewLauncher Partner v3.2.0

**Público-Alvo:** Donos de revenda (`reseller_owner`) e técnicos de campo (`reseller_tech`).  
**Endereço de Acesso (Produção):** `https://newlauncher.d9v63q.easypanel.host/login` *(ou `https://app.<seu-dominio>/login` após migração de domínio)* → redirecionamento automático para `/partner`.  
**Link Direto do APK v3.0.1 para TV Box:** `https://newlauncher.d9v63q.easypanel.host/downloads/newlauncher-tv-v3.0.1-release.apk` (`6,94 MB`).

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

### 2.1. Cadastro Completo de Clientes, Vencimento Recorrente e Exclusão (`/partner/customers`)
O cadastro de clientes da versão **v3.0.0** foi desenhado para a operação comercial diária sem planilhas paralelas:
- **Vencimento Recorrente na TV:** defina o dia de vencimento (`billing_due_day`, ex.: dia 10), valor mensal (`monthly_price_brl`, padrão `R$ 35,00`) e ative **`Exibir vencimento na TV` (`show_due_date_on_tv`)** — a TV Box exibe uma pílula discreta no topo (verde em dia, âmbar vencendo em breve, vermelho vencido).
- **Dados Protegidos com Criptografia (AES-256-GCM):** armazene com segurança usuário/senha do app de TV e documento/observação confidencial do cliente (`tv_password_enc`, `protected_doc_enc`). Esses campos são criptografados em repouso no PostgreSQL 16, nunca aparecem em logs e não podem ser lidos por nenhum outro revendedor.
- **Trava Automática / Manual e Exclusão Segura:** você pode ativar bloqueio opcional por inadimplência (`auto_lock_on_overdue`), enviar mensagem em massa (`broadcast` exibindo a contagem real de TVs alcançadas) ou excluir um cliente (`DELETE /partner/customers/:id?lock_devices=true`), opcionalmente travando as TVs vinculadas.

### 2.2. Modos Comerciais: Teste Grátis 2h (`TRIAL`), Plano Fixo (`FIXED_PLAN`) ou Créditos (`CREDITS`)
O plano da sua revenda aparece no topo do painel, em **Visão Geral** (`/partner`) e em **Plano / Créditos** (`/partner/credits`, `GET /api/v1/partner/plan`):
- **Teste Grátis Automático (`TRIAL` — 2 horas · até 5 clientes · `R$ 0` — v3.1.0):**
  - Durante o período de teste, o Painel Partner exibe um **relógio regressivo ao vivo (`HH:MM:SS`)** no topo junto com o contador **`X/5 clientes usados`** (`TrialCountdownBanner`).
  - **Limite de clientes:** até **5 clientes ativos**; ao tentar cadastrar o 6º cliente, o sistema bloqueia com aviso claro (`409 PLAN_CLIENT_LIMIT_REACHED`).
  - **Expiração após 2 horas:** ao zerar o relógio, o banner passa a alerta vermelho (*"Seu teste grátis de 2 horas terminou. Fale com o administrador para ativar o Plano Fixo (R$ 100/mês · até 100 clientes)."*) e o servidor bloqueia com **`403 TRIAL_EXPIRED`** novos cadastros de clientes, criação de licenças, geração de tokens/códigos curtos, vinculação de novas TVs (`enroll`) e início de novas sessões VPN — **sem nunca bloquear a internet direta de YouTube/Netflix nas TVs**.
  - **Upgrade em 1 clique pelo Master:** assim que o administrador clicar em **`Ativar R$ 100/mês`** (ou **`+2h Teste`** para estender a avaliação) no Painel Master, sua conta migra instantaneamente para o **Plano Fixo (100 clientes)** sem perder clientes, TVs ou temas White Label já configurados.
- **Plano Fixo (`FIXED_PLAN` — Padrão Comercial):** valor fixo mensal (padrão **`R$ 100,00/mês` para até `100` clientes ativos** — configurável pelo Master). Ao atingir o limite de clientes do plano, o sistema bloqueia novos cadastros com aviso claro (`409 PLAN_CLIENT_LIMIT_REACHED`) até ampliar o plano ou remover clientes inativos.
- **Modo Créditos Atômicos (`CREDITS`):** todo crédito adquirido ou consumido é registrado no extrato (`credit_transactions`) com proteção de **idempotência (`idempotency_key`)** em transação atômica (`TRIAL = 0`, `MONTHLY = 1`, `ANNUAL = 10`, `LIFETIME = 25` créditos).

### 2.3. Cobrança PIX EMVCo, Comprovação Automática 100% Grátis (Qualquer Banco) e Destrava Automática
Configure sua chave PIX uma única vez em **Pagamentos / PIX** (`/partner/payments`, `PUT /api/v1/partner/pix-config`):
1. **QR Code PIX Padrão Banco Central (EMVCo BR Code com CRC16-CCITT):** o sistema gera cobranças escaneáveis por **qualquer banco brasileiro** (Nubank, Inter, Itaú, Bradesco, Caixa, Santander, PicPay, Mercado Pago, Banco do Brasil, C6 Bank, PagBank, Sicredi, Sicoob) tanto no carrossel lateral quanto em tela grande na tela de bloqueio da TV Box.
2. **Centavos Identificadores Automáticos (v3.2.0 — Padrão Ativo):** mantenha marcada a opção **`Usar centavos identificadores automáticos`** (`use_unique_cents = true`). Cada cliente ativo recebe automaticamente um código único de `1` a `99` centavos (`customers.pix_cent_code`, ex.: `R$ 35,01`, `R$ 35,02`), exibido discretamente em **Clientes** (`PIX TV: R$ 35,01`) e aplicado no QR Code da TV. Quando o pagamento cai na sua conta, o sistema reconhece o cliente exato sem depender de taxa nem gateway pago!
3. **Aviso Automático de PIX — 100% Grátis em 3 Passos (Qualquer Banco — v3.2.0):** no card destacado em `/partner/payments`, clique em **`Copiar Link do Webhook`** (`webhook_url_with_token`) e **`Copiar JSON`** (`{"notification_text": "{not_title} {not_text}"}`), e escolha seu celular:
   - **Android (MacroDroid Grátis na Google Play):**
     1. Baixe o aplicativo **MacroDroid** grátis na Google Play;
     2. Crie 1 macro com o gatilho **Notificação Recebida** (marque o app do seu banco: Nubank, Inter, Itaú, Caixa, PicPay, Mercado Pago, Bradesco, Santander, etc.) → ação **Solicitação HTTP (`POST`)** colando o link copiado e o corpo JSON copiável;
     3. Salve a macro e clique em **`Simular Notificação Agora`** no painel para validar instantaneamente!
   - **iPhone (app nativo Atalhos):**
     1. Abra o app nativo **Atalhos** → aba **Automação**;
     2. Escolha a notificação/mensagem do banco → adicione a ação **Obter Conteúdo do URL** (método `POST`, corpo JSON com `notification_text`);
     3. Salve e valide usando o simulador no painel!
4. **Proteção Anti-Falso-Positivo, Deduplicação e Vínculo 1-Clique (`NEEDS_REVIEW`):**
   - O servidor ignora automaticamente notificações de **PIX enviado, compras, faturas ou promoções** e descarta reenvios duplicados na janela de **180 segundos**.
   - **Simulador Ao Vivo:** teste a leitura no próprio painel clicando em **`Simular Notificação Agora`** (`dry_run: true`, sem alterar nada) ou **`Simular e Dar Baixa Real`** (`dry_run: false`).
   - **Auto-atualização a cada 20 segundos:** a tela de pagamentos atualiza silenciosamente a cada `20s`, exibe banner verde assim que um novo PIX é reconhecido e diferencia na tabela os selos **`Automático (Banco)`**, **`Manual`** e **`Chave Direta`**.
   - **PIX Ambíguo nunca baixa no cliente errado:** se um cliente pagar sem os centavos únicos e o nome não identificar univocamente um cadastro, o pagamento entra como **`PENDING`** no alerta do topo da tela — basta escolher o cliente no menu suspenso e clicar em **`Vincular e Confirmar (+1 mês)`** (`POST /api/v1/partner/payments/:id/confirm` com `customer_id`).
5. **Confirmar Pagamento Manual em 1 Clique (`Marcar como Pago`):** quando preferir dar baixa manual, clique em **Marcar como Pago** (`POST /api/v1/partner/customers/:id/mark-paid`) ou confirme em `/partner/payments` — o sistema registra `PAID`, **renova o vencimento em +1 mês** e **destrava a TV Box automaticamente** (`UNLOCK_LAUNCHER`).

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
3. **Imagens Privadas e Design Cinematográfico Padrão (v2.1):** o Editor 16:9 já inicia com o **pacote cinematográfico padrão** (3 WebPs ultraleves de `35,60 KB` no total: fundo escuro cinema, banner hero e banner promocional). Você pode manter esse visual premium ou enviar suas próprias imagens nos formatos **PNG, JPEG ou WebP** (arquivos SVG são bloqueados por segurança contra XSS). Os arquivos ficam em armazenamento privado e são entregues à TV via **URL temporária assinada diretamente pela internet do cliente — fora da VPN**.
4. **Paleta de Cores, Contraste WCAG, Carrossel Lateral (1–5 Slides) e Apps da Frente (v3.0):**
   - Escolha cor primária, cor de destaque (`accent`), fundo, superfície, texto, estilo dos ícones (`rounded`, `sharp` ou `glass`), modo de layout (`hero-cards`, `grid` ou `compact`), relógio e selo de rede. O botão principal ajusta automaticamente a cor do texto (`#FFFFFF` ou `#07111F`) para contraste WCAG.
   - **Carrossel Lateral (1 a 5 slides automáticos):** configure slides alternando entre **PIX** (exibe QR Code EMVCo real e abre ampliado ao apertar OK), **WhatsApp** (`https://wa.me/55...` escaneável) e **Banner Promocional** (imagem entregue fora da VPN), com intervalo configurável (padrão `8s`).
   - **Apps da Frente Clicáveis (`front_shortcuts[]` — até 4 cartões):** escolha quais atalhos ficam na barra principal da TV (padrão: `YouTube`, `Limpar TV` [`cleaner`] e `Mais Apps` [`more_apps`], podendo incluir Netflix, Prime Video, Globoplay, Disney+, Spotify ou apps comerciais). Apps de streaming continuam **sempre 100% fora da VPN**.
5. **Histórico e Rollback Instantâneo:** cada salvamento gera uma nova versão numerada no histórico. Caso queira desfazer uma alteração visual, basta clicar em **Restaurar versão** no painel de histórico — a versão anterior volta a ficar ativa imediatamente e é aplicada nas TVs na próxima sincronização ou via comando `APPLY_THEME`.

---

## 4. Galeria Visual de Aparelhos, Atualizações e Comandos Remotos

### 4.1. Galeria Visual de Aparelhos, Vincular Nova TV (Sem PC / Com PC) e Saúde de Limpeza (`/partner/devices`)
Na tela de dispositivos (e também em **Clientes** e **Instalações**), clique em **`Vincular Nova TV`** para abrir o **Modal de Ativação (`EnrollmentActivationModal`)** com duas opções prontas:
- **Opção 1 — Sem PC (direto na TV Box, em 1 minuto):** exibe em destaque gigante e copiável o **Código Curto de 8 caracteres (`XXXX-XXXX`, ex.: `A7K4-9M2P`)** junto com o botão **Copiar Link / Baixar APK v3.0.1** (`https://newlauncher.d9v63q.easypanel.host/downloads/newlauncher-tv-v3.0.1-release.apk`). Basta instalar o APK na TV Box, abrir **`Vincular TV`** na barra inferior, digitar o código curto e confirmar — as chaves criptográficas (`signing_keys`), tema White Label, PIX e licença são aplicados automaticamente!
- **Opção 2 — Com PC Windows (Técnico de Campo):** exibe o `enrollment_token` completo copiável para uso no **`NewLauncherInstaller.exe v3.0.1`** (já apontando para `https://newlauncher.d9v63q.easypanel.host`), que também faz limpeza profunda e diagnóstico anti-spoof.

A tela de dispositivos oferece visão em grade visual (`DeviceGalleryCard`) e tabela mostrando, para cada TV Box:
- Miniatura da interface White Label cinematográfica aplicada ao aparelho;
- **Presença Online Real (v3.1.0):** `ONLINE`, `PLAYING` (reproduzindo), `OFFLINE`, `PENDING` ou `BLOCKED`. Qualquer TV Box que ficar **mais de 5 minutos sem enviar heartbeat** é reconciliada automaticamente para **`OFFLINE`** (com `vpn_status = 'OFF'`), evitando falsos positivos de aparelhos desligados;
- **Modo de Conexão:** selo destacando **Internet Direta** (padrão saudável) ou **Smart VPN Ativa** (recuperação sob demanda);
- **Saúde de Limpeza On-Device (`clean_health_status`):** badge indicando **`CLEAN`** (TV limpa), **`ATTENTION`** (apps terceiros suspeitos pendentes) ou **`FIRMWARE_RISK`** (droppers detectados na partição de fábrica `/system`), além de botão rápido **`Limpar TV`** (dispara o comando `RUN_DEVICE_CLEAN`) e modal **`DeviceCleanHistoryModal`** (`GET /api/v1/partner/devices/:id/clean-history`) com histórico completo de varreduras, apps preservados e alertas automáticos `DEVICE_RISK_APPS_REMAINING`;
- **Remoção Segura de TV Box Antiga (`Remover TV` — v3.1.0):** ao substituir um aparelho quebrado ou trocado pelo cliente, clique no botão **`Remover TV`** no cartão ou na tabela e confirme no modal — o sistema revoga o aparelho antigo (`DELETE /api/v1/partner/devices/:id`), limpa sessões/peers VPN com segurança sem erro de integridade, preserva o histórico financeiro e libera a troca pela nova TV Box;
- Hardware real auditado (modelo, Android/API real, armazenamento livre, versão do launcher e do app de TV).

### 4.2. Catálogo de Aplicativos, Upload em 1 Clique (`quick-upload`) e Troca Segura de App TV (`/partner/apps`)
- **Upload Direto de APK em 1 Clique (`quick-upload` — v3.0):** basta arrastar ou selecionar o arquivo `.apk` (até 100 MB) sem precisar saber `package_name` nem `versionCode`. O servidor lê automaticamente o manifesto binário Android (AXML) com proteção anti-Zip-Bomb (`<= 8 MB`), extrai nome do pacote, versão, SHA-256 e certificado, e cria/atualiza o aplicativo no seu catálogo. **Regra mantida:** qualquer tentativa de marcar VPN em aplicativo protegido (Netflix, YouTube, etc.) continua bloqueada com **HTTP 422**.
- **Substituição Segura do App de TV (`replace-tv-app`):** ao trocar o aplicativo de TV principal de um aparelho, a plataforma **revoga automaticamente** a política VPN e sessões anteriores daquele aparelho e vincula o novo aplicativo com **`vpn_authorized = false`** por segurança, exigindo revisão consciente antes de habilitar VPN seletiva.

### 4.3. Envio dos 16 Comandos Remotos Assinados, Mensagem Direta e Trava/Destrava Anti-Brick
Na tela de detalhes de qualquer dispositivo, você pode enviar mensagens diretas na TV, travar/destravar a launcher em 1 clique ou disparar qualquer um dos **16 comandos remotos** protegidos por HMAC-SHA256 fail-closed e anti-replay:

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
| `RUN_DEVICE_CLEAN` | Acionar imediatamente o **NewLauncher Clean On-Device** na TV Box e enviar relatório de saúde ao painel |
| **`LOCK_LAUNCHER`** *(v3.0)* | Travar a interface do NewLauncher por inadimplência exibindo **QR Code PIX grande**, botão **`Já paguei — Verificar agora`** e botão anti-brick **`Wi-Fi / Suporte`** (nunca impede o cliente de reconectar o Wi-Fi!) |
| **`UNLOCK_LAUNCHER`** *(v3.0)* | Destravar imediatamente a tela da TV Box, devolvendo o foco ao botão **`▶ Assistir TV`** |

---

## 5. Regras Invioláveis da Smart VPN (Leitura Obrigatória)

O modelo do **NewLauncher v2.0** foi projetado para oferecer **máxima estabilidade ao cliente com mínimo custo de servidor**. Para isso, existem regras técnicas inegociáveis aplicadas simultaneamente no painel, no servidor e no aplicativo Android:

1. **Conexão Direta Sempre em Primeiro Lugar:** ligar a TV Box ou abrir o app de TV **não liga a VPN**. Se a internet do cliente estiver funcionando bem, 100% do uso ocorre direto pela operadora do cliente.
2. **VPN Seletiva Apenas Quando Comprovadamente Necessária:** a VPN só é acionada se o diagnóstico comprovar falha específica de rota do aplicativo comercial de TV autorizado — e é desligada automaticamente assim que a rota direta voltar ao normal ou quando o cliente fechar o app.
3. **Por que YouTube, Netflix, Prime Video, Disney+, Max, Globoplay, Spotify, Navegadores e Play Store NUNCA usam VPN:**
   - **Sem bloqueio de DRM ou região:** Netflix, Prime Video, Disney+, Max e Globoplay bloqueiam IPs de servidores VPS; mantê-los fora da VPN garante que continuem funcionando sem erros.
   - **Sem desperdício de banda das VPS:** vídeos 4K/HD do YouTube e downloads de atualizações/banners não sobrecarregam sua infraestrutura VPN.
   - **Proteção contra abuso e bloqueio de IP:** navegadores (Chrome, Firefox, Opera) são proibidos na VPN para impedir que o servidor seja usado como proxy aberto.
   - **Bloqueio automático no servidor:** qualquer tentativa de incluir um dos **37 aplicativos protegidos** (ou pacotes `com.android.*` / `com.google.android.*` / `android.*`) na VPN é rejeitada imediatamente com erro **HTTP 422**, gerando alerta e registro de segurança.
4. **Sem VPN Global:** o NewLauncher nunca cria túnel global para o aparelho inteiro e não ativa Always-on VPN nem Lockdown por padrão. Se outra VPN do cliente já estiver ativa no aparelho, o NewLauncher respeita e não a substitui silenciosamente.
