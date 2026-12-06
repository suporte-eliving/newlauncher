# Manual Simplificado de Instalação — NewLauncher v5.1.0 (Sem PC na TV, QR Code ou Com PC Windows)

**Público-Alvo:** Técnicos de campo e revendedores que preparam TV Boxes / Android TV para clientes finais.  
**Download Direto do APK TV `v5.1.0` (Cloudflare R2):** **`https://nossacidade.site/tv`** (ou `https://nossacidade.site/apk`, `7,19 MB`, `7.541.335 B`, `versionCode 50100`, SHA-256 `7da915a51c149016e02be75fdb7aebdff3fcf4ba09b2598555032a48405b1c76`) · Link curto por cliente: `https://nossacidade.site/b/<CODIGO>` · Código Numérico do **Downloader** (`install-kit`, configurado no Painel Master).  
**App Oficial NewLauncher Fire VPN `v1.0.0` (Amazon Fire TV Stick — Fire OS 6, 7 e 8):** **`https://nossacidade.site/firevpn`** (página pública + guia Downloader) · APK direto: **`https://nossacidade.site/firevpn-apk`** (`15.094.770 B`, `versionCode 10000`, SHA-256 `4ed8166be9c68a3f42298e766f88a7627a2d15c6ddfdde5315d20a77dfea5150`) · Código Numérico Downloader Fire VPN (`install-kit`).  
**App Companheiro NewLauncher PIX `v1.0.1` (para o celular do revendedor):** **`https://nossacidade.site/pix`** (APK direto: `https://nossacidade.site/pix-apk`).  
**Instalador Windows (Com PC):** `d:\dev-2027\vpn\newlauncher\installer\run_installer.bat` (recomendado) ou `dist\NewLauncherInstaller.exe` (`v3.0.1`).

---

## Opção A — Instalação Rápida **SEM PC** (Direto na Própria TV Box — `v5.1.0`)

Ideal quando o técnico ou revendedor quer ativar uma TV Box usando apenas o controle remoto, sem ligar notebook nem ADB:

1. **No Painel Partner** (`https://nossacidade.site/login`), abra **Clientes** ou **Dispositivos** e clique em **`Vincular Nova TV`** / **`Link Rápido`** — o modal exibe o **Código Numérico do Downloader** (`install-kit`, quando configurado), o **Código de Ativação curto (`XXXX-XXXX`)**, o link curto **`https://nossacidade.site/b/<CODIGO>`** e o botão **`Copiar instruções pro WhatsApp`** com o passo a passo pronto para enviar ao cliente.
2. **Na TV Box**, baixe e instale o APK oficial **`newlauncher-tv-v5.1.0-release.apk`** digitando o **Código Numérico do Downloader** (ou a URL **`https://nossacidade.site/tv`**) no Downloader by AFTVnews / navegador (ou via pendrive).
3. Abra o **NewLauncher TV** e clique no botão discreto **`Vincular TV`** na barra inferior.
4. Digite o código curto no controle remoto (o campo Servidor já vem preenchido com **`https://nossacidade.site`**) e aperte **Ativar TV Agora**.
5. **Pronto!** O app vincula pela internet direta (`NOT_VPN`), baixa automaticamente as chaves seguras (`signing_keys`), aplica seu White Label, carrossel PIX, vencimento e exibe uma única vez o **Assistente de Boas-Vindas 3 Passos com Guia Falado PT-BR (`v5.1.0`)** para ativar a Acessibilidade opt-in sem complicação (ou pular). Ficam ativos o **Limpar TV Express (`v4.3.4`)**, **Auto-Cura cache-only**, **Escudo DNS** e o botão **SOS "Preciso de Ajuda" + Auto-Conserto 5s**. O botão `Vincular TV` some automaticamente após a ativação (permanecendo acessível apenas no Diagnóstico Técnico caso precise revincular no futuro).

---

## Opção A2 — Provisionamento **QR Code Android Enterprise** (TV Box Recém-Resetada — `v5.0.0+` / `v5.1.0`)

Ideal em bancada para preparar TV Boxes novas ou recém-restauradas de fábrica (Android 7 a 15) **sem PC e sem digitar códigos**:

1. **No Painel Partner/Master**, abra **`QR Code de Bancada`** (`QrProvisioningModal`), selecione o cliente (opcional) e preencha o Wi-Fi da bancada *(os dados de Wi-Fi são mesclados 100% localmente no seu navegador — a senha nunca é enviada ao servidor!)*.
2. **Na TV Box recém-resetada** (tela inicial de boas-vindas), toque ou clique **6 vezes** no mesmo ponto para abrir o leitor QR Android Enterprise e aponte para o QR gerado (checksum oficial `-JQaB1yCeWdvUsM-xyAIBiB9dYi88dLinPm5GnHWOoc`).
3. A TV Box baixa o APK **`newlauncher-tv-v5.1.0-release.apk`** diretamente do Cloudflare R2, valida a assinatura oficial, ativa **Device Owner seguro** (regra P0: **nunca** bloqueia fontes desconhecidas nem atualizações de apps de TV) e já vincula automaticamente à sua revenda!

---

## Opção A3 — Instalação no **Amazon Fire TV Stick** pelo Downloader (**NewLauncher Fire VPN `v1.0.0`** — Sem PC)

Exclusiva para **Amazon Fire TV Stick (Fire OS 6, 7 e 8)** — Lite, 3ª Gen, 4K, 4K Max (1ª e 2ª Gen) e Fire TV Cube. O **NewLauncher Fire VPN** **não altera a tela inicial da Amazon** (zero launcher) e ativa a proteção **Smart VPN Seletiva** apenas para o app de TV autorizado:

1. **No Painel Partner** (`https://nossacidade.site/login`), abra **Clientes** ou **Dispositivos**, clique em **`Vincular Nova TV`** / **`Link Rápido`** e selecione a aba **`Fire TV Stick (Só VPN)`** para obter o **Código Downloader Fire VPN** (quando configurado pelo Master), o link **`https://nossacidade.site/firevpn-apk`**, o **código de 6 dígitos** do cliente e o botão **`Copiar instruções Fire Stick pro WhatsApp`**.
2. **No Fire TV Stick, libere o Downloader:**
   - Acesse **Configurações → Meu Fire TV → Opções para desenvolvedores → Instalar aplicativos desconhecidos** e ative para o aplicativo **Downloader** *(by AFTVnews, disponível gratuitamente na loja Amazon)*.
   - *(Se **Opções para desenvolvedores** estiver oculto: entre em **Configurações → Meu Fire TV → Sobre**, destaque o nome do seu Fire TV Stick e aperte **OK 7 vezes seguidas** até aparecer a mensagem de desenvolvedor.)*
3. **Baixe e instale o APK oficial:**
   - Abra o **Downloader**, digite **`nossacidade.site/firevpn-apk`** (ou o **Código Numérico Downloader Fire VPN** informado pelo revendedor), aguarde o download (`newlauncher-firevpn-v1.0.0-release.apk`) e clique em **Instalar**.
4. **Ative com o código de 6 dígitos (obrigatório):**
   - Abra o **NewLauncher Fire VPN** na lista de aplicativos do Fire TV Stick (ícone com banner oficial), digite o **código de 6 dígitos** no controle remoto e aperte **Ativar**.
   - Quando o sistema Amazon/Android exibir a caixa única de solicitação de conexão VPN (`VpnService`), clique em **OK**.
5. **Pronto — Proteção 24h sem atrapalhar os apps oficiais:**
   - O guardião inicia silenciosamente a cada reinicialização no modo padrão **`Automática (Só no Bloqueio)`** (`AUTO_ON_BLOCK`) — ou pode ser alternado para **`Fixa 24h`** (`FIXED_24H`) direto na tela do Fire VPN ou pelo Painel Partner/Master.
   - **Isolamento P0 garantido:** YouTube, Netflix, Prime Video, Disney+, Globoplay, bancos brasileiros, serviços da Amazon (`com.amazon.*`) e todos os **127 apps oficiais + 8 prefixos** ficam **100% fora da VPN**, na internet direta.
   - **Compatibilidade transparente:** funciona em **Fire OS 6, 7 e 8** (`minSdk 23`, `targetSdk 35`); **não compatível** com **Fire OS 5 (2016 / API 22)** nem aparelhos com **Vega OS (Linux)**. Para consultar a página pública de download e compatibilidade a qualquer momento, acesse **`https://nossacidade.site/firevpn`**.

---

## Opção B — Instalação Profissional **COM PC Windows** (NewLauncher Installer + Clean)

## 1. O Que Você Precisa Antes de Começar

1. **Computador Windows 10 ou 11** conectado à **mesma rede Wi-Fi ou cabo** da TV Box.
2. **Pasta do NewLauncher Installer** com `adb.exe` disponível (o instalador detecta automaticamente `adb.exe` no pacote, no PATH ou no Android SDK do Windows).
3. **Login do Revendedor/Técnico** no servidor NewLauncher (ou os arquivos `.apk` locais caso esteja operando em bancada).
4. **TV Box ligada na TV** com o controle remoto em mãos.

> **Dica importante no Windows 11 (Smart App Control / WDAC):**  
> Use preferencialmente o atalho **`run_installer.bat`** (que executa via Python assinado do ambiente `.venv`). O executável único `NewLauncherInstaller.exe` ainda não possui assinatura digital Authenticode comercial e pode ser bloqueado pelo Controle de Aplicativo do Windows em máquinas com Smart App Control ativado.

---

## 2. Preparando a TV Box (2 Minutos)

1. Na TV Box, abra **Configurações → Preferências do dispositivo → Sobre** (ou **Sobre o tablet/TV**).
2. Desça até **Número da versão** (Build) e aperte **OK 7 vezes seguidas** até aparecer *"Você agora é um desenvolvedor"*.
3. Volte uma tela, entre em **Opções do desenvolvedor** e ative:
   - **Depuração USB** (obrigatório em Android 7 a 10 para ADB em rede porta `5555`);
   - Em **Android TV 11 ou superior**, ative também **Depuração por Wi-Fi**.
4. Anote o **IP local** da TV Box (em Configurações → Rede — ex.: `192.168.15.7`).

---

## 3. Passo a Passo no NewLauncher Installer (Interface Gráfica ou CLI)

Dê duplo clique em **`run_installer.bat`** para abrir a interface visual (tema escuro com roteiro guiado na lateral esquerda). Todos os passos também funcionam por linha de comando.

### Passo 1 — Descoberta Automática na Rede Local (LAN)
- Clique em **Descobrir TV Boxes** (CLI: `.\run_installer.bat --discover`).
- O instalador combina varredura rápida na sub-rede local (porta `5555`), descoberta oficial `adb mdns services` (Android 11+) e aparelhos ligados no cabo USB (`adb devices -l`).
- **Segurança:** o instalador **bloqueia automaticamente qualquer IP público** — só aceita IPs de rede privada (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`) ou serial USB.

### Passo 2 — Pareamento ADB Wi-Fi (Android 11+) ou Conexão Direta
- **Android 11+ (pareamento oficial com código):** na TV, acesse *Depuração por Wi-Fi → Parear dispositivo com código de pareamento*. Digite `IP:PORTA` e o código de 6 dígitos no instalador e clique em **Parear**.
  ```powershell
  .\run_installer.bat --pair 192.168.15.7:37123 482910
  ```
- **Android 7 a 10 (ex.: MXQ):** selecione o IP descoberto (porta `5555`) e aceite a janela *"Permitir depuração USB?"* na tela da TV (se a ROM solicitar).

### Passo 3 — Diagnóstico Real Anti-Spoof
- Clique em **Inspecionar Aparelho** (CLI: `.\run_installer.bat --inspect 192.168.15.7`).
- O instalador lê o hardware real diretamente do sistema (não confia no adesivo da caixa nem no menu "Sobre"):
  - Mostra a **versão real do Android pela API** (ex.: detecta se uma MXQ anuncia "Android 12" mas é **Android 7.1.2 API 25**);
  - Mostra armazenamento real em `/data`, ABI (`armeabi-v7a` ou `arm64-v8a`), resolução da TV e presença de `com.android.vpndialogs`;
  - Sinaliza honestamente se o firmware possui riscos (`userdebug`, `ro.adb.secure=0`, `test-keys` ou droppers gravados em `/system`).

### Passo 4 — Escolha do Modo do NewLauncher Clean
Antes de limpar, o instalador gera uma **Prévia Obrigatória (`CleanPreview`)** mostrando exatamente o que será mantido protegido e o que será removido (CLI: `.\run_installer.bat --clean-preview 192.168.15.7 --clean-mode DEEP`).

| Modo Clean | O Que Faz | Preserva YouTube/Netflix? | Quando Usar |
|---|---|---|---|
| **`FAST`** *(Rápido)* | Remove apenas apps de terceiros selecionados, limpa caches/APKs temporários e aplica ajustes seguros de Wi-Fi (`wifi_sleep_policy=2`, `wifi_scan_always_enabled=0`) | **Sim** (por padrão) | Instalação rápida em aparelho recém-tirado da caixa ou com poucos apps extras |
| **`DEEP`** *(Profundo)* | Faz inventário completo, identifica indicadores suspeitos/droppers em `/data`, exige revisão do técnico e confirmação criptografada (`approval_hash`) do preview antes de executar | **Sim** (só remove com autorização explícita) | Aparelhos usados, lentos ou cheios de apps indesejados (recomendado para MXQ) |
| **`FACTORY_RESET`** *(Instalação do Zero)* | Salva backup prévio do inventário (`pre_reset_inventory_*.json`), exibe avisos explícitos de perda total (contas, arquivos, Wi-Fi e desconexão ADB) e orienta a retomada pós-reset | **Não** (apaga todo o aparelho via reset de fábrica oficial) | Quando o cliente autoriza zerar totalmente a TV Box |

> **Proteção Anti-Brick Garantida (Zero Root):** em nenhum modo o instalador remove `VpnDialogs`, teclado (`LatinIME`), launcher de sistema, Configurações, instalador de pacotes, drivers de HDMI/áudio/rede ou o próprio NewLauncher. Caso exista malware gravado dentro da partição `/system` ou `/vendor`, o instalador informa com transparência que nenhuma limpeza sem root remove firmware comprometido, recomendando firmware oficial ou troca da TV Box.

### Passo 5 — Execução das 15 Etapas com Barra de Progresso e Retomada
Ao clicar em **Iniciar Instalação** (ou via CLI), o orquestrador executa as **15 etapas reais** em sequência, atualizando a barra de progresso e gravando o estado atomicamente em **`job_state.json`**:

1. Diagnóstico completo do dispositivo (`diagnose_device`)
2. Inventário de aplicativos e métricas iniciais — ANTES (`collect_inventory`)
3. Preparação do ambiente e verificação SHA-256 dos APKs (`prepare_device`)
4. Execução aprovada do NewLauncher Clean + métricas DEPOIS (`execute_clean`)
5. Instalação do **NewLauncher TV** (`install_newlauncher_tv`)
6. Instalação do aplicativo de TV comercial (`install_commercial_tv_app`)
7. Aplicação da configuração do perfil White Label (`apply_profile_config`)
8. **Cadastro automático sem código na TV** via `enrollment_token` (`auto_enroll_device`)
9. Associação e verificação da licença do cliente (`associate_license`)
10. Configuração do NewLauncher TV como Launcher padrão (`configure_default_launcher`)
11. Solicitação oficial da permissão `VpnService` — clique **OK** na tela da TV se solicitado (`request_vpn_authorization`)
12. Verificação de rede e rota direta prioritária (`verify_network`)
13. Verificação do controle remoto D-Pad / foco (`verify_remote_control`)
14. Teste de inicialização do NewLauncher TV e encerramento seguro do ADB de rede (`verify_boot_and_startup`)
15. Geração dos relatórios finais **HTML** e **JSON** (`generate_final_report`)

Exemplo via linha de comando apontando explicitamente para a produção oficial `https://nossacidade.site` e o APK **`v5.1.0`** (inclui ativação opcional segura de **Device Owner** ou `--no-device-owner` para pular):
```powershell
.\run_installer.bat --install 192.168.15.7 `
  --api-url https://nossacidade.site `
  --clean-mode FAST --approve-clean `
  --newlauncher-apk ..\releases\newlauncher-tv-v5.1.0-release.apk

# Para pular a tentativa de Device Owner (ex.: aparelho já com conta Google configurada):
.\run_installer.bat --install 192.168.15.7 `
  --api-url https://nossacidade.site `
  --clean-mode FAST --approve-clean --no-device-owner `
  --newlauncher-apk ..\releases\newlauncher-tv-v5.1.0-release.apk
```

> **Modo Device Owner Opcional Seguro (`try_set_device_owner` — Regra P0 `v4.3.5+` mantida na `v5.1.0`):** durante a configuração do launcher, o instalador pode tentar registrar `com.newlauncher.tv/.NewLauncherDeviceAdminReceiver` como Device Owner via `dpm set-device-owner`. Se o aparelho já tiver contas configuradas ou o firmware não permitir, a etapa **nunca falha nem bloqueia a instalação** — o app na TV opera em modo convencional guiado. Mesmo com Device Owner ativo, o NewLauncher **JAMAIS** aplica `DISALLOW_INSTALL_UNKNOWN_SOURCES` nem `DISALLOW_INSTALL_APPS` (limpa explicitamente bloqueios legados e mantém `install_non_market_apps = 1` em Android `< 8.0`), garantindo que o app de TV (ex.: UniTV) possa sempre atualizar normalmente!

### Passo 6 — Retomada Automática (Em Caso de Queda de Energia ou Wi-Fi)
Se o Wi-Fi cair ou a TV Box reiniciar no meio do processo (inclusive após um `FACTORY_RESET`), **não é necessário começar do zero**:
- Na interface gráfica, clique em **Retomar Instalação** e selecione o arquivo `job_state_*.json`.
- Pela linha de comando:
  ```powershell
  .\run_installer.bat --resume .\jobs\job_state_nl-....json
  ```
O instalador pula automaticamente todas as etapas já concluídas com sucesso e continua do ponto exato onde parou.

---

## 4. Experiência Final para o Cliente (Inclusive Idosos)

Ao concluir a etapa 15, o aparelho já está **100% pronto para uso imediato na casa do cliente**:
- **Zero código na TV:** o vínculo com a conta do revendedor, o tema White Label e a licença foram gravados automaticamente via `enrollment_token` — o cliente jamais precisa digitar códigos longos com controle remoto.
- **Ligar e assistir (Design Cinematográfico 16:9):** ao ligar a TV Box na tomada, ela abre direto na tela cinematográfica limpa do **NewLauncher TV `v5.1.0`** com o botão grande **`▶ Assistir TV`** já destacado no foco do controle remoto (basta apertar **OK**), já mantendo o heartbeat, os comandos remotos e o Watchdog Auto-Cura cache-only ativos em segundo plano mesmo enquanto o cliente assiste TV.
- **Guia Falado em Voz PT-BR & Assistente 3 Passos (`v5.1.0`):** o app fala instruções claras em Português do Brasil (`TvVoiceGuide`, offline-safe) durante o Assistente de Boas-Vindas de 3 passos (`WelcomeWizardDialog`), na ativação de Acessibilidade e na tela de Ajuda — ideal para idosos ou pessoas sem afinidade técnica.
- **Botão SOS "Preciso de Ajuda" + Auto-Conserto em 5 segundos (`v5.1.0`):** direto na barra inferior da TV, o cliente pode apertar **"Preciso de Ajuda"** (`HelpSosDialog`). Em 5 segundos, o **Auto-Conserto (`TvAutoRepairEngine`)** limpa **apenas o cache** (nunca apaga login/dados), verifica se a operadora bloqueou o app de TV e ativa a Smart VPN seletiva automaticamente se necessário. Se mesmo assim não resolver, basta apertar **"Ainda não resolveu — Chamar Suporte"** para enviar um pedido SOS com Raio-X rápido direto para o banner no topo do Painel do Revendedor!
- **Botão `Limpar TV` Express (`v4.3.4`) em 1 clique:** o cliente (ou o revendedor remotamente) abre o modal **`Limpar e Proteger TV`**, onde os **17 apps essenciais (`CORE_PRESERVED_CLIENT_APPS`: UniTV, YouTube/SmartTube, Netflix e NewLauncher)** + o App de TV configurado + sistema/teclados ficam **100% protegidos e ocultos da lista de remoção**, enquanto todos os apps extras/pesados/vírus já vêm **pré-marcados** para apagar em 1 clique!
- **Apps comuns sempre livres:** YouTube, Netflix, Prime Video, Globoplay, bancos brasileiros e os demais **127 apps oficiais protegidos** funcionam **100% na internet direta**, sem lentidão e sem bloqueios de VPN.
- **Mensagens humanas e simples:** em vez de códigos técnicos confusos, a tela exibe apenas o essencial (relógio, status simples de conexão, selo discreto de saúde da limpeza e contato de suporte/QR Code do revendedor caso precise de ajuda).
