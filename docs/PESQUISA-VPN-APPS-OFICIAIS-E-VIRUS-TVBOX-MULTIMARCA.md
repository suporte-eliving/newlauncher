# Guia Técnico Multi-Marca — Compatibilidade, Vírus em TV Boxes, Apps Oficiais e Arquitetura "Zero Erros de VPN" (NewLauncher v4.4.0)

**Versão de referência:** NewLauncher TV `v4.4.0` (`versionCode 40400` | `schema_version: 2.3.0` | `on_device_cleaner_policy: 4.1.0`)  
**Público-alvo:** Revendedores, técnicos de campo, equipe de suporte e engenharia  
**Escopo:** Compatibilidade universal de aparelhos no Brasil, enciclopédia de ameaças em TV Boxes (2023–2026), proteção dos 127 apps oficiais fora da VPN, Limpar TV Express (`90` assinaturas + pré-seleção rápida `v4.3.4`), regra P0 do Modo Gerenciado (`v4.3.5+`, atualizações de apps de TV sempre liberadas), **Raio-X Remoto (`v4.4.0` — `COLLECT_DIAGNOSTICS`, Fast-Poll `5s`, `speedtest-chunk`, persistência de `firmware_compromise_signals`)**, heartbeat em background no watchdog e blindagens de estabilidade da Smart VPN Seletiva nas operadoras brasileiras (incluindo fallback seguro sem `NO_AUTHORIZED_ENDPOINTS` e reconciliação de standby).

---

## Resumo Executivo em Números (`v4.4.0`)

| Pilar Técnico | Especificação na `v4.4.0` | Impacto Prático em Campo |
|---|---|---|
| **Compatibilidade Multi-Marca** | **18+ marcas/famílias** Android TV, Google TV, Fire OS 6–8, TV Boxes AOSP e Smart TVs Android | Roda de Mi Box, Fire TV Stick e Chromecast até Intelbras, Aquário, HTV, BTV, TX3, X96, MXQ e Smart TVs TCL/Philips/Sony |
| **Apps Oficiais Fora da VPN** | **127 pacotes exatos + 8 prefixos** (verificação *case-insensitive*) | Streaming DRM, bancos brasileiros, lojas e navegadores **nunca** entram no túnel VPN |
| **Apps Preservados na Limpeza** | **72 apps legítimos** (`safe_client_whitelist_packages`) + **17 essenciais (`CORE_PRESERVED_CLIENT_APPS`)** ocultos da remoção rápida (`v4.3.4`) | Preserva sempre App de TV autorizado, UniTV, YouTube/SmartTube, Netflix e NewLauncher; demais apps extras/pesados já vêm pré-marcados para limpeza em 1 clique |
| **Escudo Anti-Brick Multi-Marca** | **97 pacotes exatos + 31 prefixos OEM** (verificação *case-insensitive*) | Limpeza profunda com **0% de risco** de travar tela, controle remoto, HDMI-CEC ou sistema |
| **Banco de Ameaças & Heurística** | **90 pacotes + 46 prefixos de risco + 13 permissões + detector de SDK proxy** | Detecta BADBOX, Vo1d, XCPE, Keenadu, Kimwolf, proxyware oculto, droppers FOTA e os 5 parasitas Rockchip/AirPlay/FlyMarket (`v4.3.3`) |
| **Regra P0 Device Owner (`v4.3.5+`)** | **Atualizações de apps de TV SEMPRE liberadas** (`clearUserRestriction` em `DISALLOW_INSTALL_UNKNOWN_SOURCES` / `DISALLOW_INSTALL_APPS` + `install_non_market_apps = 1` em Android `< 8.0`) | **Nunca** bloqueia atualização interna do UniTV ou do app de TV; proteção contra ameaças atua via Escudo em Tempo Real (`ACTION_PACKAGE_ADDED`) e auto-neutralização de droppers `/system` no boot (`v4.3.3`) |
| **Raio-X Remoto & Watchdog (`v4.4.0`)** | **Comando #21 `COLLECT_DIAGNOSTICS`**, **Fast-Poll `5s` por 2 min**, **`speedtest-chunk` 1 MB (`NOT_VPN`)**, heartbeat em background no watchdog e reconciliação standby `onScreenOff`/`onScreenOn` | Elimina "falso offline" enquanto assiste TV, revela Android/RAM/disco falsificados, queda de armazenamento 7d, `tv_app_cert_sha256` e `firmware_compromise_signals` com ações em 1 clique no painel |
| **Blindagem VPN no Brasil** | **`wg-agent <= 2s`**, **`Keepalive 15s`**, **DNS duplo `1.1.1.1`/`9.9.9.9`**, **`25 Mbps/peer`**, fallback direto seguro sem `NO_AUTHORIZED_ENDPOINTS` (`v4.4.0`) | Conexão quase instantânea, imune a CGNAT BR, troca Wi-Fi/Cabo, relógio 1970/2015 e apps cadastrados via `quick-upload` sem endpoints explícitos |

## Sumário

1. [Seção 1 — Compatibilidade Multi-Marca Universal (Não é só MXQ!)](#seção-1--compatibilidade-multi-marca-universal-não-é-só-mxq)
2. [Seção 2 — Enciclopédia de Vírus, Botnets, Proxyware e Droppers em TV Boxes (2023–2026)](#seção-2--enciclopédia-de-vírus-botnets-proxyware-e-droppers-em-tv-boxes-20232026)
3. [Seção 3 — Os 127 Apps Oficiais Protegidos (Brasil + Global)](#seção-3--os-127-apps-oficiais-protegidos-brasil--global)
4. [Seção 4 — Arquitetura "Zero Erros de VPN" no Brasil (Operadoras Claro, Vivo, Oi, TIM & CGNAT)](#seção-4--arquitetura-zero-erros-de-vpn-no-brasil-operadoras-claro-vivo-oi-tim--cgnat)

---

## Seção 1 — Compatibilidade Multi-Marca Universal (Não é só MXQ!)

O NewLauncher foi projetado para ser **Multi-Marca Universal**: ele não é um aplicativo feito "só para caixinha MXQ antiga". O mesmo APK roda leve tanto em **aparelhos certificados modernos** (Xiaomi, Amazon Fire TV, Chromecast com Google TV, Onn, Intelbras, Elsys e Smart TVs Android) quanto em **TV Boxes AOSP populares no Brasil** (Aquário, Mecool, HTV, BTV, TX3/TX6/TX9, X96, H96, Tanix, T95, HK1 e MXQ), compilando suporte nativo para processadores **ARM 32-bit (`armeabi-v7a`)** e **ARM 64-bit (`arm64-v8a`)**.

> **Regra simples de versão de sistema:**
> - **Launcher + Modo Fácil + Limpador:** funciona do **Android 5.0 ao Android 15** (API 21–35).
> - **Smart VPN Seletiva (Modo Turbo):** exige **Android 6.0+ (API 23+) ou Fire OS 6, 7 e 8** com suporte funcional a `VpnService` seletivo (`addAllowedApplication`).

### 1.1 Tabela Completa de Marcas e Plataformas Suportadas

| Marca / Linha de Aparelhos | Sistema / API Típicos | APK + VPN Seletiva | Pontos de Atenção Reais em Campo | Status na `v4.4.0` |
|---|---|---|---|---|
| **Xiaomi Mi Box / Mi Box S (1ª e 2ª Gen) & Mi TV Stick (FHD / 4K)** | Android TV 9, 11, 12, 14 (API 28–34) | **Total** (`arm64-v8a` / `armeabi-v7a`) | O Mi TV Stick FHD tem **1 GB de RAM** e mata apps em segundo plano com agressividade. A `v4.3.2` aplica tuning adaptativo de memória, protege `com.xiaomi.mitv.*` / `com.mitv.*` no anti-brick e evita falso alerta de "outra VPN ativa". | **100% Compatível** |
| **Amazon Fire TV Stick (Lite, HD, 4K, 4K Max)** | **Fire OS 6** (API 25), **Fire OS 7** (API 28), **Fire OS 8** (API 30) | **Alto** (suporta `VpnService` seletivo) | Não tem Google Play Services (sonda de internet multi-endpoint evita falso "Sem internet"); permissão VPN exige confirmação no controle (D-Pad); sem Always-on; proteção anti-brick `com.amazon.tv.*`, `com.amazon.device.*` e `com.amazon.webview.*`. *(Ver aviso sobre Fire OS 5 abaixo.)* | **Compatível (Fire OS 6–8)** |
| **Chromecast com Google TV (HD / 4K) & Google TV Streamer** | Android TV / Google TV 12–14 (API 31–34) | **Total** (`arm64-v8a` / `armeabi-v7a`) | Regras rígidas de serviço em segundo plano (FGS) no Android 12–15 e bloqueio de leitura `TrafficStats` de outros apps — ambos 100% resolvidos na `v4.3.2`. | **100% Compatível** |
| **Onn 4K / Onn 4K Pro (Walmart)** | Google TV / Android TV 12–14 (API 31–34) | **Total** (`arm64-v8a` / `armeabi-v7a`) | Excelente estabilidade de `VpnDialogs` e adaptadores Ethernet USB; protegido pela mesma blindagem FGS Android 12–15 do Chromecast. | **100% Compatível** |
| **Intelbras Izy Play / Izy Stick** | Android TV 9, 10, 11 (API 28–30) | **Total** (homologado Google/Anatel) | Padrão Android TV completo; modelos com 1–2 GB RAM beneficiam-se do tuning de RAM e da troca rápida Wi-Fi ↔ Cabo. Anti-brick `com.intelbras.`. | **100% Compatível** |
| **Aquário STV-2000 / STV-3000 / STV-3000 Plus** | AOSP Android 7.1, 9, 10, 11 (API 25–30) | **Alto** (AOSP) | Alguns firmwares perdem a hora ao desligar da tomada — resolvido pelo relógio sincronizado com o servidor (`ServerSyncedClockProvider`). Anti-brick `com.aquario.`. | **Compatível** |
| **Elsys Smarty** | Android TV 9, 10, 11 (API 28–30) | **Total** (homologado Google) | Gerações iniciais têm 1 GB de RAM; com o ajuste adaptativo do motor Go e anti-brick `com.elsys.`, opera leve e estável. | **100% Compatível** |
| **Mecool (KM2, KM6, KM7, M8S e linha Amlogic)** | Android TV / AOSP 9–12 (API 28–31) | **Total / Alto** | Combina ótimo suporte a `VpnService` com ecossistema Amlogic. Anti-brick `com.mecool.`, `com.droidlogic.` e `com.amlogic.`. | **100% Compatível** |
| **HTV (HTV 5, 6, 7, 8, H8)** | AOSP Amlogic 7.1–11 (API 25–30) | **Alto** | Relógio sem bateria CMOS em alguns lotes e alternância Wi-Fi/Cabo tratados na `v4.3.2`. Anti-brick `com.htv.` + `com.droidlogic.`. | **Compatível** |
| **BTV (B11, B13, BX, Express, BTV Stick)** | AOSP Amlogic 7.1–11 (API 25–30) | **Alto** | Comportamento similar ao HTV; proteção automática de launcher atual e app de TV autorizado + anti-brick `com.btv.` e `com.droidlogic.`. | **Compatível** |
| **TX3 / TX6 / TX9 (Tanix / Alice)** | AOSP Amlogic / Allwinner 7.1–12 (API 25–31) | **Alto** (Amlogic) / **Médio–Alto** (Allwinner) | Muito comum perder a hora (1970/2015) ao tirar da tomada e ter 1–2 GB RAM reais. Anti-brick `com.tanix.` + `com.droidlogic.`. | **Compatível** |
| **X96 / X96 Mini / X96Q / X96 Max** | AOSP Amlogic S905 / Allwinner H313/H616 (API 25–31) | **Alto** (Amlogic) / **Médio** (Allwinner) | Lotes baratos exigem auditoria de vírus de fábrica (BADBOX/Vo1d) e checagem real de `VpnDialogs`. | **Compatível (se ROM tiver `VpnDialogs`)** |
| **H96 / H96 Max** | AOSP Rockchip RK3318 / Allwinner H616 (API 25–31) | **Médio–Alto** | Frequente anúncio de "Android 13 / 8 GB RAM" sendo Android 10 e 1–2 GB reais; limpador trata RAM falsa e protege HAL Rockchip/Allwinner. | **Compatível (se ROM tiver `VpnDialogs`)** |
| **Tanix (linha completa TX / W2)** | AOSP Amlogic / Allwinner 7.1–12 (API 25–31) | **Alto** | Protegida por `com.tanix.` e `com.droidlogic.`; atenção a modelos Allwinner sem `VpnDialogs`. | **Compatível** |
| **T95 / T95 Max / T95H / T95Q** | AOSP Allwinner H616/H618 / Amlogic (API 25–31) | **Médio** | Linha historicamente visada por firmware infectado de fábrica (BADBOX). A `v4.3.2` roda varredura zero-root de sinais de comprometimento de firmware. | **Compatível (verificar integridade da ROM)** |
| **HK1 / HK1 Box / HK1 RBOX** | AOSP Amlogic S905X3/X4 / Rockchip RK3318 (API 28–31) | **Alto** | Boa performance em 64-bit (`arm64-v8a`); blindagem de troca Wi-Fi/Cabo e relógio garante estabilidade. | **Compatível** |
| **MXQ / MXQ Pro 4K** | Rockchip RK3229/RK3318 e Allwinner H3/H6 (API 25–33; vários spoofed) | **Médio–Alto** (API 23+ com `VpnDialogs`) | Validado em bancada física (`rk322x_box`, Android 7.1.2 real). ROMs baratas costumam perder relógio, mentir RAM/Android e remover `VpnDialogs`. Unidades muito antigas em Android 5.x não suportam a VPN nativa. | **Compatível em API 23+ com `VpnDialogs`** |
| **Smart TVs Android TV / Google TV (TCL, Philips, Sony, Philco, Hisense, Semp, Skyworth, Aiwa)** | Android TV / Google TV 9–14 (API 28–34) | **Total** | Escudo anti-brick dedicado protege controle remoto IR/BT, sintonizador DTV, HDMI-CEC, backlight e Ambilight (`com.tcl.`, `com.semp.`, `org.droidtv.`, `com.tpv.`, `com.sony.dtv.`, `com.hisense.`, `com.philco.`, `com.skyworth.`, `com.mediatek.`, `com.realtek.`). | **100% Compatível** |

> **Outras marcas Amlogic/Certificadas também cobertas no escudo anti-brick:** Beelink (`com.beelink.`), Ugoos (`com.ugoos.`), Homatics / SEI Robotics (`com.homatics.`, `com.seirobotics.`) e NVIDIA Shield (`com.nvidia.shieldtech`).

### 1.2 Aviso Honesto: Dispositivos Não-Android e Limitações Reais de Sistema

A política do NewLauncher é **transparência absoluta** com o revendedor e o cliente final — nunca prometemos suporte onde existe barreira física ou de sistema operacional:

| Plataforma / Cenário | Compatibilidade | Motivo Técnico Claro (Sem Jargão) | Solução Prática Recomendada |
|---|---|---|---|
| **Apple TV (`tvOS`)** | **Incompatível com APK Android** | Sistema fechado da Apple: não instala arquivos `.apk` e não possui `android.net.VpnService`. Exigiria aplicativo nativo Swift (`NEPacketTunnelProvider`) aprovado na App Store. | Conectar um **Stick/Box Android** compatível em outra porta HDMI da TV ou configurar VPN no roteador da casa. |
| **Roku (`Roku OS`)** | **Incompatível com APK Android** | Sistema proprietário sem suporte a APKs Android e **sem API de VPN seletiva** para aplicativos de terceiros. | Usar um **Stick/Box Android** (Fire TV Stick, Mi TV Stick, Chromecast, Onn 4K ou Intelbras Izy Play) na entrada HDMI. |
| **Smart TVs Samsung (`Tizen OS`)** | **Incompatível com APK Android** | Tizen não é Android, não executa `.apk` e não libera API de túnel VPN por aplicativo. | Conectar um **Stick/Box Android** na entrada HDMI da TV Samsung. |
| **Smart TVs LG (`webOS`)** | **Incompatível com APK Android** | webOS não é Android, não executa `.apk` e não libera API de túnel VPN por aplicativo. | Conectar um **Stick/Box Android** na entrada HDMI da TV LG. |
| **Amazon Fire OS 5 e Android 5.0 / 5.1 (API 21–22)** | **Launcher OK • VPN Incompatível** | A biblioteca nativa oficial do WireGuard (`libwg-go.so`, versão `1.0.20260102`) exige o recurso nativo `__register_atfork`, que só passou a existir no **Android 6.0 (API 23)**; além disso, o **Fire OS 5** possui `VpnService` quebrado de fábrica. | Na `v4.3.2`, o NewLauncher continua rodando como **Launcher + Limpador** sem travar (`UnsatisfiedLinkError`), mas bloqueia a VPN de forma honesta (`supportsPerAppVpn = API 23+`). Para usar Modo Turbo, atualizar para Fire OS 6–8 ou Android 6.0+. |
| **TV Boxes genéricas com ROM capada (sem `VpnDialogs` ou sem módulo `tun`)** | **Launcher OK • VPN Bloqueada pela ROM** | Alguns fabricantes baratos (principalmente lotes Allwinner H3/H6 e Rockchip de baixo custo) apagam o componente de confirmação de VPN (`VpnDialogs.apk`) ou removem o driver `tun` do sistema. | O NewLauncher testa o recurso de verdade, avisa claramente que o firmware não suporta VPN seletiva e **nunca** faz fallback silencioso para VPN global. Alternativa: VPN no roteador ou troca do aparelho. |

### 1.3 Dica Prática de Recomendação para Revendedores

- **Melhor custo-benefício com 0 dor de cabeça (homologados):** Intelbras Izy Play, Chromecast com Google TV, Onn 4K, Xiaomi Mi Box S (2ª Gen) e Fire TV Stick (Fire OS 7/8).
- **Atenção em aparelhos de 1 GB de RAM (Mi TV Stick FHD, Elsys antigos, MXQ/TX3):** sempre rodar o **Limpar TV Turbo** na entrega e deixar apenas o app de TV e os streamings que o cliente realmente usa.
- **Evitar revender boxes genéricas "Android 13 / 8 GB RAM" ultrabaratos sem procedência:** além de mentirem memória e versão do Android, são o principal alvo dos malwares de fábrica listados na Seção 2.

---

## Seção 2 — Enciclopédia de Vírus, Botnets, Proxyware e Droppers em TV Boxes (2023–2026)

Grande parte das reclamações de *"TV Box lenta"*, *"internet travando só na TV"*, *"box esquentando sozinha"* ou *"IP do cliente bloqueado em sites e bancos"* no Brasil **não é defeito do aplicativo de TV** — é resultado de **vírus pré-instalados de fábrica, lojas piratas ou SDKs de proxy residencial** escondidos em TV Boxes sem certificação.

Esses programas transformam a caixinha ligada 24 horas na sala do cliente em um **ponto de passagem de tráfego criminoso** (vendendo o IP residencial da família), rodam propagandas invisíveis consumindo RAM/CPU ou participam de ataques em massa (DDoS) pela internet.

### 2.1 Enciclopédia das Principais Ameaças Reais (2023–2026)

| Família / Campanha | Aparelhos e Sistemas Mais Afetados | Como Age na Prática | Sinais Reais (Pacotes, Arquivos e Portas) | Onde Fica / Fontes |
|---|---|---|---|---|
| **BADBOX 1.0 / 2.0 / 3.0** *(+ Peachpit, SalesTracker e BB2DOOR)* | **10M+ aparelhos no mundo:** T95, T95 Max, X96, X96Q, TX3, TX6, H96 Max, Tanix, X88-Pro-10, X12-Plus, MXQ e boxes AOSP não certificadas (Allwinner, Rockchip, Amlogic) | Backdoor injetado na linha de montagem da fábrica. Abre proxy residencial (`IpMoYu`/`PXYEDGE`), gera fraude de anúncios em abas invisíveis, rouba contas/códigos SMS/OTP e roda em firmware não certificado (`test-keys`). | **Pacotes:** `com.debby.devour`, `com.asshow.asshow`, `com.mozgame.atask.task.ltask`, `com.abc.nexus`, `com.mz.sdk`, `com.hs.cld.Main`, `com.oem.qa`, `com.shzhtxcz.txbox`, prefixo falso `com.google.system.*`. **Arquivos:** `/data/system/Corejava`, `/system/lib(64)/libanl.so`, `/data/system/shared_prefs/open_preference.xml`. | **Gravado na ROM (`/system`):** reset de fábrica NÃO apaga. Fontes: HUMAN Satori (2023–2026), FBI PSA, processo federal Google (2025). |
| **Vo1d (`Android.Vo1d`)** | **Brasil lidera entre os mais afetados (~28% das infecções globais; 1,3M–1,6M de TV Boxes)** em Android 7.1.2, 10.1 e 12.1 não homologados | Backdoor nativo que baixa módulos maliciosos sob demanda, usa a internet da casa como proxy residencial e gera fraude publicitária; persiste na inicialização (`install-recovery.sh` e `daemonsu`). | **NÃO é um APK comum!** São binários nativos ELF em `/system`: `/system/xbin/vo1d`, `/system/xbin/wd` e `/system/bin/debuggerd` adulterado (o original é movido para `/system/bin/debuggerd_real`). Disfarce citado: `com.android.vo1d`. | **Binário nativo em `/system`:** impossível apagar por app comum; exige alerta honesto e troca de ROM/aparelho. Fontes: Doctor Web, Kaspersky, Darktrace, Anatel. |
| **XCPE (Videostrong)** | **1,3M+ TV Boxes** OEM/ODM Videostrong e modelos white-label Amlogic/Rockchip/Allwinner | Porta dos fundos embutida na partição de sistema/fabricante que baixa e instala APKs silenciosamente, executa comandos internos e vende tráfego proxy residencial. | **Pacotes:** `x.cpe` (`X.CPE`), `com.oemservice`. | **Em `/system` ou `/vendor`:** neutralizável ocultando via Device Owner ou trocando ROM. Fontes: Google Threat Intelligence, McAfee, CSA. |
| **Keenadu** | **220 mil+ dispositivos** AOSP chineses (TV Boxes e tablets) | Backdoor enxertado diretamente na biblioteca principal do Android (`libandroid_runtime.so` com `libVndxUtils.a`), prendendo-se ao `Zygote`. Fica **dormente por ~2,5 meses** antes de ativar fraude de anúncios e sequestro de buscas. | `/system/lib/libandroid_runtime.so` adulterada + `Build.TAGS=test-keys`. | **Biblioteca nativa de `/system`:** exige reflash limpo ou substituição do aparelho. Fonte: Kaspersky Securelist (2025–2026). |
| **Kimwolf (Aisuru)** | **2M+ TV Boxes e dispositivos IoT** AOSP não certificados (2025–2026) | Espalha automaticamente pela internet explorando **porta ADB TCP `5555` deixada aberta** e redes de proxy residencial (IPIDEA). Recruta a box para ataques massivos de DDoS HTTP/2. | **Sinal local crítico:** `ADB_ENABLED=1` combinado com `service.adb.tcp.port=5555` ou `ro.adb.secure=0`. | **Prevenível fechando ADB TCP 5555** e removendo proxies; se contaminou a ROM, exige wipe/troca. Fontes: Palo Alto Unit 42, Synthient, KrebsOnSecurity. |
| **Lemon Group / Guerrilla** *(+ Konfety e EagerFonts)* | TV Boxes AOSP baratas e APKs baixados fora da loja oficial | `Guerrilla` injeta código em `libandroid_runtime.so` + plugin Sloth (fraude SMS/OTP/proxy); `Konfety` cria apps "gêmeos malignos" com o mesmo pacote de apps legítimos; `EagerFonts` carrega código malicioso oculto em tempo de execução. | Apps piratas/clones sem ícone visível ou pedindo permissões de SMS, Sobreposição de Tela e Instalação de APKs fora da Play Store. | Exige **análise heurística comportamental** além de listas fixas. Fontes: Trend Micro, HUMAN Satori. |
| **Proxyware Residencial (Apps & SDKs Embutidos)** | **TODAS as marcas** — inclusive aparelhos certificados quando o cliente instala apps "grátis"/piratas | Vende a internet da casa como proxy residencial, devora upload e RAM, trava o streaming de TV e coloca o IP do cliente em listas negras. Muitas vezes vem escondido dentro de apps de filmes/jogos piratas via SDKs. | **Apps reais:** Honeygain (`com.honeygain.make.money`), EarnApp/Bright Data (`com.brd.earnrewards`), Pawns/IPRoyal (`com.iproyal.android`, `com.free.iproyal`, `com.pawns.app`), Repocket (`com.app.repocket`), Traffmonetizer (`com.traffmonetizer.client`), Peer2Profit (`com.peer2profit.app`, `com.peer2profit.bagent`), PacketShare (`com.packetshare.app`, `com.packetshare.appv2`), EarnFM (`com.earn_fm.app`), ByteLixir (`com.bytelixir.blapp`), Grass (`io.getgrass.www`), UpRock (`com.uprock.mining`), Wipter (`com.bytecrafted.wipter`), ProxyLite (`com.proxylite.app`), Mysterium (`com.mysterium.node`, `network.mysterium.vpn`).<br>**SDKs embutidos:** BrightSDK (`com.luminati.*`, `com.brightdata.*`, `liblum_sdk`, `libbright_sdk`), PacketSDK (`com.packet.sdk.*`, `libpacket_sdk`, `libpacketsdk`), CastarSDK (`com.castar.*`, `libcastar`), IPIDEA (`com.ipidea.*`, `libipidea`), Infatica (`com.infatica.*`, `libinfatica`). | **Apps de usuário: 100% removíveis** no aparelho! Fontes: Google Threat Intelligence, Synthient, Sophos. |
| **FOTA Droppers, Adware, Fake Cleaners, Parasitas Rockchip/AirPlay e Lojas Piratas** | MXQ, TX3/6/9, X96, H96, T95, HK1 (Rockchip, Allwinner e Amlogic) | Atualizadores falsos ("Wireless Update") que instalam propaganda/vírus sem permissão, somados a "limpadores mágicos", lojas paralelas e serviços AirPlay/DLNA parasitas que inundam a TV Box de anúncios e consumo em segundo plano. | **FOTA:** Adups (`com.adups.fota`, `com.adups.fota.sysoper`), Redstone (`com.redstone.ota`), Sunvov (`com.sunvov.ota`, `com.sunvov.*`), Abupdate (`com.abupdate.fota_demo_iot`), Wireless Update (`com.fota.wirelessupdate`), NB FOTA (`com.nb.fota`), UV Droid (`com.uv.droid.*`), `com.fw.upgrade`, `com.rockchip.update`, `com.softwinner.update`.<br>**Lojas/Adware/Cleaners/Parasitas (`v4.3.3`):** Aptoide (`cm.aptoide.pt`, `cm.aptoidetv.pt`), HappyMod (`com.happymod.apk`), 9Apps (`com.mobile.indiapp`), ES File Explorer (`com.estrongs.android.pop`, `com.es.file.explorer`), Clean Master (`com.cleanmaster.*`), Nox Cleaner (`com.noxgroup.app.cleaner`), One Booster (`com.cleanteam.oneboost`), Qihoo 360 (`com.qihoo360.*`), VidMate (`com.video.fun.app`), Mobdro (`com.mobdro.android`), KingRoot, UC Browser, Baidu, RocketFly (`com.charon.rocketfly`), FlyMarket (`com.simple.appstore.flymarket`), AirPin/AirPlay (`com.waxrain.airplaydmr`), `com.rockchips.mediacenter`, `com.rockchips.dlna`. | Apps de usuário são removidos; OTAs e parasitas em `/system` são ocultados com segurança em Device Owner (incluindo auto-neutralização no boot na `v4.3.3`), sem tocar em drivers de tela/vídeo. Fontes: Malwarebytes, Google, EFF e auditoria de bancada. |

### 2.2 O que é Removível no Aparelho vs. O que está Gravado em `/system`

Entender essa diferença evita promessas falsas e explica como o NewLauncher atua com segurança máxima em cada cenário:

| Camada onde a Ameaça Vive | Exemplos | Reset de Fábrica Resolve? | O que o NewLauncher `v4.4.0` Faz |
|---|---|---|---|
| **1. Aplicativos instalados pelo usuário (`/data/app`)** | Honeygain, EarnApp, Pawns, Repocket, Traffmonetizer, apps piratas com BrightSDK/PacketSDK/CastarSDK, fake cleaners, HappyMod, ES File Explorer, FlyMarket, adware auto-oculto | Sim (mas o usuário pode reinstalar) | **Remove 100% no próprio aparelho:** desinstalação silenciosa automática em modo *Device Owner* ou limpeza expressa em 1 clique no **Limpar TV Turbo** (`v4.3.4`: todos os apps extras/pesados/vírus já vêm pré-marcados enquanto os **17 apps essenciais de `CORE_PRESERVED_CLIENT_APPS`** + app de TV autorizado ficam intocáveis), somado ao **Escudo em Tempo Real (`ACTION_PACKAGE_ADDED`)**. |
| **2. Aplicativos pré-instalados na partição de sistema (`/system` ou `/vendor`)** | Adups FOTA, Redstone, Sunvov, `com.shzhtxcz.txbox`, XCPE (`x.cpe`, `com.oemservice`), `com.rockchip.update`, `com.softwinner.update`, `com.waxrain.airplaydmr`, `com.rockchips.mediacenter`, `com.rockchips.dlna` | **NÃO** — voltam imediatamente após o reset | **Neutraliza sem mexer na partição `/system` e SEM bloquear atualizações de apps de TV (Regra P0 `v4.3.5+`):** em modo *Device Owner*, congela/oculta o pacote via `setApplicationHidden` (inclusive com auto-neutralização silenciosa no boot em `v4.3.3`), protege apenas o próprio `com.newlauncher.tv` contra desinstalação e mantém o NewLauncher como Home padrão. **REGRA CRÍTICA P0:** `NewLauncherDeviceAdminReceiver.applyDeviceOwnerShield()` **JAMAIS** aplica `DISALLOW_INSTALL_UNKNOWN_SOURCES`, `DISALLOW_INSTALL_UNKNOWN_SOURCES_GLOBALLY`, `DISALLOW_INSTALL_APPS`, `DISALLOW_UNINSTALL_APPS` ou `DISALLOW_APPS_CONTROL` — pelo contrário, limpa explicitamente qualquer restrição legada deixada por versões `<= v4.3.4` e ativa `install_non_market_apps = 1` em Android `< 8.0`, garantindo que apps de TV (ex.: UniTV) possam sempre se atualizar sem travamento. Sem *Device Owner*, conduz guia passo a passo para desativação segura nas Configurações e sinaliza alerta ao técnico. |
| **3. Binários nativos ELF, bibliotecas adulteradas e ADB 5555 exposto** | Vo1d (`/system/xbin/vo1d`, `/system/bin/debuggerd_real`), BADBOX (`/data/system/Corejava`, `libanl.so`), Keenadu (`libandroid_runtime.so`), Kimwolf (porta ADB 5555 aberta) | **NÃO** — nenhum app Android consegue apagar arquivos em `/system` sem root/troca de ROM | **Varredura honesta Zero-Root (`scanFirmwareCompromiseSignals()` + Raio-X Remoto `v4.4.0`):** faz leitura somente-consulta (**0 risco de brick**), verifica existência desses rastros, `Build.TAGS=test-keys` e porta ADB 5555 exposta, persiste `firmware_compromise_signals` em `clean-report` (elevando para `FIRMWARE_RISK` + alerta `CRITICAL`) e no snapshot do **Raio-X Remoto (`device_diagnostic_snapshots`)**, orientando o técnico a fechar o ADB ou substituir a TV Box comprometida na fábrica. |

### 2.3 Motor Heurístico, Pré-Seleção Expressa (`v4.3.4`), Device Owner P0 (`v4.3.5+`) e Raio-X Remoto (`v4.4.0`)

As evoluções `v4.3.2` → `v4.4.0` corrigiram falhas históricas de assinaturas genéricas (como detectar o pacote real do EarnApp `com.brd.earnrewards`, do Repocket `com.app.repocket`, do Pawns `com.iproyal.android`/`com.pawns.app` e do Aptoide TV `cm.aptoidetv.pt`), incorporaram os 5 parasitas reais de fábrica da `v4.3.3`, introduziram a limpeza expressa com pré-seleção automática na `v4.3.4`, garantiram atualizações internas de apps de TV sempre liberadas no Device Owner na `v4.3.5` e entregaram o **Raio-X Remoto completo (`COLLECT_DIAGNOSTICS`)** com persistência de `firmware_compromise_signals`, detecção de RAM/disco falsificados e alertas proativos na **`v4.4.0`**:

#### Melhorias de Detecção, Limpeza e Diagnóstico (`v4.3.2` – `v4.4.0`)
- **Banco sincronizado (`contracts/security-policy.json` + `DeviceCleanerPolicy.kt`):** **90 pacotes conhecidos de malware/risco** (`43` base + `42` `v4.3.2` + `5` parasitas Rockchip/AirPlay/FlyMarket da `v4.3.3`) + **46 prefixos de risco** + **13 permissões de alto risco** (com bônus `+8` quando a permissão sensível está **efetivamente concedida**, como Acessibilidade ou Sobreposição de Tela ativa).
- **Limpar TV Express (`v4.3.4` — `CORE_PRESERVED_CLIENT_APPS` + `isProtectedFromCleanerRemovalList`):** no modal `DeviceCleanerDialog`, os **17 pacotes essenciais do cliente** (`com.global.unitviptv`, família YouTube/SmartTube, Netflix `ninja`/`mediaclient` e a própria plataforma NewLauncher/TVGuard) + app de TV autorizado + atalhos frontais liberados + teclados + sistema/anti-brick ficam **intocáveis e ocultos da lista de remoção rápida**, enquanto todos os apps extras/pesados/vírus de usuário já aparecem **pré-selecionados** para remoção em 1 clique.
- **Auto-neutralização silenciosa no boot (`v4.3.3`):** em modo *Device Owner*, `DeviceCleanerEngine.neutralizeKnownSystemDroppersSilently()` oculta automaticamente no boot os droppers conhecidos em `/system` sem afetar drivers nem o app de TV.
- **Proteção P0 de Atualizações no Device Owner (`v4.3.5`):** `NewLauncherDeviceAdminReceiver.applyDeviceOwnerShield()` garante que atualizações fora da Play Store (como updates internos do UniTV) **jamais** sejam bloqueadas, limpando restrições `DISALLOW_INSTALL_*` herdadas de versões anteriores e mantendo a defesa ativa por meio do **Escudo em Tempo Real (`ACTION_PACKAGE_ADDED`)**.
- **Detector Zero-Root de Proxyware SDK Embutido (Score 97):** para apps de usuário fora da lista segura, o limpador inspeciona bibliotecas `.so` nativas (`liblum_sdk`, `libbright_sdk`, `libpacket_sdk`, `libpacketsdk`, `libcastar`, `libipidea`, `libinfatica`, `libhoneygain`, `libanl`) e `services`/`receivers` de SDKs proxy (`com.packet.sdk.`, `com.castar.`, `com.luminati.`, `com.brightdata.`, `com.ipidea.`, `com.infatica.`, `com.honeygain.`, `com.traffmonetizer.`, `com.peer2profit.`). Pega clones e apps piratas mesmo que troquem o nome do pacote!
- **Detector de App Auto-Oculto (Score 98):** identifica apps de usuário que esconderam propositalmente o próprio ícone da tela inicial (`hasDisabledLauncherActivity`), técnica clássica de adware e BADBOX.
- **3 Combos Comportamentais (+10 pontos cada):**
  1. **Combo Dropper:** `INTERNET` + instalação de pacotes (`INSTALL_PACKAGES` / `REQUEST_INSTALL_PACKAGES`) + início automático no boot (`RECEIVE_BOOT_COMPLETED`).
  2. **Combo Ad-Fraud Oculto:** `INTERNET` + janela flutuante ou acessibilidade (`SYSTEM_ALERT_WINDOW` / `BIND_ACCESSIBILITY_SERVICE`) + sem ícone na tela.
  3. **Combo Proxy Residencial 24/7:** `INTERNET` + boot automático + ignorar economia de bateria + serviço contínuo (`FOREGROUND_SERVICE`/`WAKE_LOCK`) + sem ícone na tela.
- **Zero Falso Positivo em Teclados Extras (`isInstalledIme`):** teclados alternativos instalados pelo cliente (ex.: LeanKey Keyboard) não são confundidos com "vírus oculto" mesmo quando não estão selecionados no momento.

#### Como o Escudo Anti-Brick Protege Todas as Marcas (0% Risco de Travar o Aparelho)

Para limpar fundo sem jamais deixar uma TV Box ou Smart TV em tela preta ou sem controle remoto, o NewLauncher aplica uma trava imutável **case-insensitive** de **97 pacotes exatos (`firmware_protected_anti_brick_packages`) + 31 prefixos OEM (`firmware_protected_anti_brick_prefixes`)**, somada à proteção dinâmica do launcher ativo (`isCurrentLauncher`) e do app de TV autorizado:

| Ecossistema / Fabricante | O que Fica Intocável (Exemplos dos 97 Pacotes + 31 Prefixos) | O que Isso Protege na Prática |
|---|---|---|
| **Núcleo Android / Android TV / Google TV** | `android`, `com.android.systemui`, `com.android.settings`, `com.android.tv.settings`, `com.android.vpndialogs`, `com.android.bluetooth`, `com.android.networkstack`, `com.android.permissioncontroller`, `com.google.android.gms`, `com.android.vending`, `com.google.android.apps.tv.launcherx`, `com.google.android.tvlauncher`, `com.google.android.leanbacklauncher`, `com.google.android.apps.mediashell`, `com.google.android.katniss`, `com.google.android.tv.remote.service` | Tela inicial, Wi-Fi/Cabo, Bluetooth, controle remoto, Chromecast built-in, permissões e diálogo de VPN. |
| **Xiaomi Mi Box / Mi TV Stick** | `com.xiaomi.mitv.*`, `com.xiaomi.tv.*`, `com.mitv.*`, `com.xiaomi.bluetooth`, `com.mitv.codec.update` | PatchWall, pareamento do controle Bluetooth Xiaomi, codecs e configurações da Mi Box. |
| **Amazon Fire TV Stick (Fire OS)** | `com.amazon.tv.*`, `com.amazon.device.*`, `com.amazon.webview.*`, `com.amazon.firehomestarter`, `com.amazon.dcp`, `com.amazon.imp`, `com.amazon.venezia` | Home do Fire OS, teclado nativo, configurações, WebView e estabilidade do controle Alexa. |
| **Intelbras, Elsys, Aquário, HTV, BTV, Homatics** | `com.intelbras.`, `com.elsys.`, `com.seirobotics.`, `com.homatics.`, `com.aquario.`, `com.btv.`, `com.htv.` | Menus de fábrica, drivers de controle e componentes proprietários de cada marca brasileira/parceira. |
| **Chipsets & TV Boxes Genéricas (MXQ, TX, X96, H96, Tanix, T95, HK1, Mecool, Beelink, Ugoos, Shield)** | `com.droidlogic.*`, `com.amlogic.*`, `android.rockchip.*`, `com.mediatek.*`, `com.realtek.`, `com.tanix.`, `com.ugoos.`, `com.beelink.`, `com.mecool.`, `com.nvidia.shieldtech` + pacotes exatos `com.rockchip.launcher/settings/drmservice/gpu/usb.bridge/accessory` e `com.softwinner.launcher/remotelauncher/settings/display/TvdVideo` | Saída HDMI, aceleração de vídeo/GPU, DRM de hardware, controle Bluetooth/IR (inclusive pacotes com letras maiúsculas como `com.droidlogic.BluetoothRemote` e `com.softwinner.TvdVideo`). |
| **Smart TVs Android (TCL, Semp, Philips/TPV, Sony, Hisense, Philco, Skyworth)** | `com.tcl.`, `com.semp.`, `org.droidtv.`, `com.tpv.`, `com.sony.dtv.`, `com.hisense.`, `com.philco.`, `com.skyworth.` | Sintonizador de TV aberta (DTV), HDMI-CEC, controle de brilho/backlight, som e Ambilight. |
| **Plataforma NewLauncher / TVGuard** | `com.newlauncher.tv`, `com.tvguard.launcher`, `com.tvguard.vpn` | Garante que o próprio launcher e o núcleo VPN nunca sejam removidos durante a limpeza. |

> **Duas regras de ouro preservadas no anti-brick:**
> 1. **Não usamos prefixos genéricos abertos `com.google.android.` ou `com.amazon.` no anti-brick** — usamos apenas pacotes exatos de sistema e sub-prefixos (`com.amazon.tv.`, `com.amazon.device.`, `com.amazon.webview.`). Assim, o **Modo Fábrica Enxuto** continua podendo remover YouTube ou Prime Video caso o revendedor escolha esse perfil restrito.
> 2. **Não usamos prefixos abertos `com.rockchip.` ou `com.softwinner.` acima da lista de riscos** — protegemos os pacotes exatos de vídeo/GPU/launcher/settings, mantendo os atualizadores droppers `com.rockchip.update` e `com.softwinner.update` passíveis de neutralização.

---

## Seção 3 — Os 127 Apps Oficiais Protegidos (Brasil + Global)

### 3.1 Como Funciona a Proteção Dupla (Nunca é VPN Global!)

A Smart VPN Seletiva do NewLauncher obedece à regra inviolável **`STRICT_POSITIVE_ALLOWLIST_ONLY`** (`schema_version: 2.3.0`):

1. **Lista Positiva Única:** o túnel só aceita o tráfego do **único aplicativo de TV autorizado** pelo revendedor via `VpnService.Builder.addAllowedApplication(tvPackage)`. Nenhum outro app do aparelho entra no túnel por padrão.
2. **Trava Negativa de Segurança (127 Apps + 8 Prefixos):** mesmo que alguém tente cadastrar manualmente um streaming oficial, um banco ou um navegador como "app de TV", o painel Web, o Backend e o núcleo Android bloqueiam imediatamente.
3. **Comparação *Case-Insensitive* (`v4.3.2`):** corrigida em todos os módulos (Android, Backend e Web) para que pacotes oficiais com letras maiúsculas — como **`com.lonelycatgames.Xplore`**, **`com.cloudmosa.puffinTV`** e **`br.com.gabba.Caixa`** — sejam sempre bloqueados fora da VPN, independentemente de como forem digitados.

### 3.2 Por que Cada Categoria NUNCA Passa pela VPN

| Categoria | Por que Fica 100% na Internet Direta da Casa |
|---|---|
| **Streaming de Vídeo & TV por Assinatura (Global + Brasil)** | Serviços como Netflix, Prime Video, Disney+, Max, Globoplay, Apple TV, Paramount+, Claro tv+, Vivo Play, SKY+/DGO e Premiere usam **DRM Widevine + bloqueio anti-VPN/geolocalização**. Passar pela VPN gera erro de proxy/região, derruba 4K e desperdiça banda da VPS à toa, já que eles já têm servidores locais dentro da própria operadora do cliente. |
| **Streaming de Áudio & Players de Mídia (Plex, Kodi, Stremio)** | Áudio (Spotify, Deezer, Amazon Music, YouTube Music, TIDAL, Apple Music) funciona direto sem bloqueio. Já **Plex** e **Kodi** dependem da rede local (LAN), e **Stremio** possui risco de tráfego P2P/torrent — proibido para proteger a reputação do IP da VPS. |
| **Bancos Brasileiros, Carteiras Digitais & Gov.br** | Nubank, Itaú, Bradesco, Banco do Brasil, Caixa, CAIXA Tem, Santander, Inter, Mercado Pago, PicPay, C6 Bank e Gov.br usam **antifraude estrito por IP residencial**. Acessar banco por IP de datacenter/VPN dispara bloqueio de conta e, por privacidade e segurança jurídica, dados bancários nunca atravessam túnel de terceiros. |
| **Navegadores, Downloaders & Transferência Local** | Bloquear navegadores (Chrome, Firefox, Edge, Brave, Opera, TV Bro, BrowseHere, Puffin TV, Amazon Silk) e **Downloader** impede que a VPN vire um **proxy aberto** (abuso para navegação ou downloads pesados). Já **Send Files to TV** e **X-plore** precisam enxergar o celular e os equipamentos na rede local (LAN) da casa. |
| **Lojas, Sistema Android & Ecossistemas Oficiais** | Play Store, Amazon Appstore, Aptoide, Google TV/Android TV Home, Chromecast built-in, Fire TV Home, Xiaomi PatchWall e o próprio NewLauncher/TVGuard precisam ficar fora do túnel para evitar **loop de roteamento**, preservar espelhamento Cast na LAN e não drenar banda da VPS baixando atualizações de apps e firmware. |

### 3.3 Inventário Completo: Os 8 Prefixos e os 127 Apps Oficiais Protegidos

#### Os 8 Prefixos Sempre Fora da VPN (`never_route_prefixes`)
`com.android.` • `com.google.android.` • `android.` • `com.newlauncher.` • `com.tvguard.` • `com.amazon.` • `com.apple.atve.` • `com.xiaomi.mitv.`

#### Distribuição Exata dos 127 Pacotes (`never_route_through_vpn_packages`)

| Grupo | Qtd. | Aplicativos e Pacotes Protegidos (100% Internet Direta) |
|---|---|---|
| **1. Streaming de Vídeo Global, YouTube/SmartTube, Fire TV & Players** | **35** | **Netflix** (`com.netflix.mediaclient`, `com.netflix.ninja`); **YouTube & Kids** (`com.google.android.youtube`, `com.google.android.youtube.tv`, `com.google.android.youtube.tvkids`, `com.google.android.apps.youtube.kids`, `com.amazon.firetv.youtube`); **SmartTube** (`com.liskovsoft.smarttubetv`, `com.liskovsoft.smarttubetv.beta`, `org.smarttube.stable`, `org.smarttube.beta`, `com.teamsmart.videomanager.tv`); **Prime Video** (`com.amazon.avod.thirdpartyclient`, `com.amazon.amazonvideo.livingroom`, `com.amazon.avod`, `com.amazon.firebat`); **Disney+ & Star+** (`com.disney.disneyplus`, `com.disney.starplus`); **Max / HBO** (`com.wbd.stream`, `com.hbo.hbonow`); **Apple TV** (`com.apple.atve.androidtv.appletv`, `com.apple.atve.amazon.appletv`, `com.apple.atve.android.appletv`, `com.apple.atve.sony.appletv`); **Paramount+** (`com.cbs.ca`, `com.cbs.app`, `com.cbs.ott`); **Crunchyroll** (`com.crunchyroll.crunchyroid`); **Pluto TV** (`tv.pluto.android`); **Rakuten Viki** (`com.viki.android`); **Twitch** (`tv.twitch.android.app`); **Samsung TV Plus** (`com.samsung.android.tvplus`); **Players** (`com.plexapp.android`, `org.xbmc.kodi`, `com.stremio.one`). |
| **2. Streaming & TV por Assinatura no Brasil** | **17** | **Globoplay** (`com.globo.globotv`); **Premiere** (`br.tv.horizonte.android.premierefc`); **Canais Globo** (`com.globo.muuandroidv1`); **Telecine** (`br.telecine.androidtv`, `br.com.telecineplay.android`); **Claro tv+ / NOW** (`br.com.claro.now.smarttvclient`, `br.com.netcombo.now`); **Vivo Play** (`com.tid.enjoy`); **SKY+ & DGO** (`br.com.skymais`, `com.directv.dtvlatam`); **Mercado Play / Mercado Livre** (`com.mercadolibre.android.mplay_tv`, `com.mercadolibre`); **RecordPlus / PlayPlus** (`com.mobilus.recordplay.tv`, `com.mobilus.recordplay`); **+SBT** (`br.com.sbt.mais`); **Bandplay** (`br.com.band.guiatv`); **Looke** (`br.com.encripta.looke`). |
| **3. Streaming de Áudio** | **10** | **Spotify** (`com.spotify.tv.android`, `com.spotify.music`); **Deezer** (`deezer.android.tv`, `deezer.android.app`); **Amazon Music** (`com.amazon.music.tv`, `com.amazon.mp3`); **YouTube Music** (`com.google.android.youtube.tvmusic`, `com.google.android.apps.youtube.music`); **TIDAL** (`com.aspiro.tidal`); **Apple Music** (`com.apple.android.music`). |
| **4. Bancos Brasileiros, Carteiras Digitais & Gov.br** | **12** | **Nubank** (`com.nu.production`); **Itaú** (`com.itau`); **Bradesco** (`com.bradesco`); **Banco do Brasil** (`br.com.bb.android`); **Caixa** (`br.com.gabba.Caixa`); **CAIXA Tem** (`br.gov.caixa.tem`); **Santander** (`com.santander.app`); **Banco Inter** (`br.com.intermedium`); **Mercado Pago** (`com.mercadopago.wallet`); **PicPay** (`com.picpay`); **C6 Bank** (`com.c6bank.app`); **Gov.br** (`br.gov.meugovbr`). |
| **5. Navegadores, Downloaders & Transferência Local** | **16** | **Navegadores:** Chrome (`com.android.chrome`), Firefox (`org.mozilla.firefox`, `org.mozilla.tv.firefox`), Edge (`com.microsoft.emmx`), Brave (`com.brave.browser`), Opera (`com.opera.browser`, `com.opera.mini.native`, `com.opera.gx`), Lightning (`acr.browser.barebones`), TV Bro (`com.phlox.tvwebbrowser`), BrowseHere (`com.tcl.browser`), Puffin TV (`com.cloudmosa.puffinTV`), Amazon Silk (`com.amazon.cloud9`).<br>**Utilitários:** **Downloader by AFTVnews** (`com.esaba.downloader`), **Send Files to TV** (`com.yablio.sendfilestotv`), **X-plore File Manager** (`com.lonelycatgames.Xplore`). |
| **6. Ecossistema Google, Amazon, Xiaomi, Lojas & Sistema Android** | **30** | **Lojas:** Play Store (`com.android.vending`), Amazon Appstore (`com.amazon.venezia`), Aptoide TV (`cm.aptoidetv.pt`), Aptoide (`cm.aptoide.pt`).<br>**Google TV / Android TV:** `com.google.android.gms`, `com.google.android.gsf`, `com.google.android.gsf.login`, `com.google.android.apps.tv.launcherx`, `com.google.android.tvlauncher`, `com.google.android.leanbacklauncher`, `com.google.android.tvrecommendations`, `com.google.android.apps.mediashell` (Chromecast built-in), `com.google.android.katniss` (Google Assistant).<br>**OEMs & Sistema:** `com.amazon.tv.launcher`, `com.amazon.tv.settings.v2`, `com.xiaomi.mitv.tvhome`, `com.droidlogic.mboxlauncher`, `android`, `com.android.systemui`, `com.android.settings`, `com.android.tv.settings`, `com.android.vpndialogs`, `com.android.packageinstaller`, `com.google.android.packageinstaller`, `com.android.providers.downloads`, `com.android.providers.settings`, `com.android.providers.media`, `com.android.inputmethod.latin`, `com.android.webview`, `com.google.android.webview`. |
| **7. Plataforma Própria (NewLauncher / TVGuard)** | **7** | `com.newlauncher.tv`, `com.newlauncher.tv.debug`, `com.newlauncher.updater`, `com.newlauncher.banners`, `com.tvguard.launcher`, `com.tvguard.launcher.debug`, `com.tvguard.vpn`. |
| **TOTAL SINCRONIZADO** | **127** | **100% espelhado em `contracts/security-policy.json`, Backend, Banco SQL, Web e Android (`ProtectedAppsPolicy.kt`).** |

### 3.4 O que é Preservado na Limpeza Turbo (`72` Apps) vs. Anti-Brick

Para não confundir o técnico, o NewLauncher separa claramente **três listas independentes**:

1. **Fora da VPN (`127` pacotes + `8` prefixos):** apps que **nunca** podem passar pelo túnel VPN.
2. **Intocáveis Anti-Brick (`97` pacotes + `31` prefixos):** peças vitais do aparelho que **nunca** são apagadas nem no Modo Fábrica Enxuto.
3. **Preservados na Limpeza Turbo Padrão (`safe_client_whitelist_packages` — `72` pacotes quando `keep_standard_streaming_apps = true`):**
   - App de TV autorizado do revendedor + módulos NewLauncher/TVGuard;
   - **Todos os grandes streamings de vídeo e áudio** (Netflix, YouTube, SmartTube atual/legado, Prime Video Android/Fire TV, Disney+, Star+, Max, Globoplay, Apple TV, Paramount+, Claro tv+, Vivo Play, SKY+, DGO, Premiere, Canais Globo, Telecine, Mercado Play, RecordPlus, +SBT, Bandplay, Looke, Crunchyroll, Pluto TV, Viki, Twitch, Samsung TV Plus, Spotify, Deezer, Amazon Music, YouTube Music, TIDAL, Apple Music, Plex, Kodi e Stremio);
   - **6 utilitários e navegadores legítimos de TV essenciais para instalação e suporte:**
     - **`com.esaba.downloader` (Downloader by AFTVnews)** — padrão mundial para técnicos instalarem APKs em Fire TV e Android TV;
     - **`com.yablio.sendfilestotv` (Send Files to TV)** — envio rápido de arquivos do celular para a TV pela rede local;
     - **`com.lonelycatgames.Xplore` (X-plore File Manager)** — gerenciador de arquivos seguro e confiável *(diferente do ES File Explorer `com.estrongs.android.pop`, que continua classificado como adware/risco!)*;
     - **`com.phlox.tvwebbrowser` (TV Bro)**, **`com.tcl.browser` (BrowseHere)** e **`com.amazon.cloud9` (Amazon Silk)**.

> **E quanto ao Aptoide?**
> - **`cm.aptoide.pt` (Aptoide comum):** fica **fora da VPN** e permanece na **lista de risco** do limpador (histórico de adware em TV Boxes genéricas).
> - **`cm.aptoidetv.pt` (Aptoide TV):** fica **fora da VPN** (para não gastar banda da VPS baixando APKs) e **não entra na whitelist automática** — se o revendedor quiser mantê-lo visível, basta liberá-lo explicitamente em `allowed_front_shortcut_packages`.

---

## Seção 4 — Arquitetura "Zero Erros de VPN" no Brasil (Operadoras Claro, Vivo, Oi, TIM & CGNAT)

Rodar VPN seletiva de forma estável em TV Boxes no Brasil é muito mais desafiador do que em celulares nos EUA ou Europa. Em campo, enfrentamos simultaneamente cinco inimigos reais:

1. **Bloqueios seletivos das operadoras (Claro/NET, Vivo, Oi, TIM e ISPs regionais):** muitas vezes o site/portal de login responde normalmente pela internet direta, mas a rota dos servidores de vídeo é derrubada ou estrangulada (principalmente em horários de jogo ao vivo).
2. **CGNAT agressivo (IPv4 compartilhado):** grandes operadoras e provedores regionais expiram mapeamentos UDP inativos em apenas **20 a 30 segundos** — se o túnel ficar mudo por esse tempo, a conexão cai silenciosamente.
3. **TV Boxes sem bateria interna (CMOS):** ao tirar da tomada ou piscar a luz, a box liga achando que está em **1970 ou 2015**, quebrando certificados HTTPS, validação de licença, comandos assinados e proteção anti-replay do WireGuard.
4. **Restrições severas do Android 12–15 (`targetSdk 35`):** o Android moderno bloqueia serviços iniciados em segundo plano, mata apps que demoram a subir notificação Foreground e bloqueia leitura de tráfego (`TrafficStats`) de outros aplicativos.
5. **Hardware de entrada (1 GB de RAM) + trocas entre Wi-Fi e Cabo Ethernet:** o sistema fecha o processo da interface enquanto o túnel ainda está ligado ou troca de interface de rede no meio da transmissão.

### 4.1 Mapa Completo das Blindagens da `v4.3.2`

| # | Problema Real Antes da `v4.3.2` | Solução Definitiva na `v4.3.2` | Benefício Direto para o Cliente |
|---|---|---|---|
| **1** | Crash `ForegroundServiceDidNotStartInTimeException` e falha silenciosa de FGS no Android 12–15 (Chromecast, Onn, Xiaomi) | Promoção Foreground imediata na 1ª linha de `onStartCommand` (`runCatching`, `specialUse`, `stopWithTask="false"`), fim do erro engolido (`VPN_BACKGROUND_START_BLOCKED`) e espera real por confirmação IPC (`ON_TUNNEL_STARTED`, 8s) | Zero crash e zero falso status de "VPN conectada" em Google TV e Android 12–15 |
| **2** | Loop infinito do popup de permissão VPN ao cancelar + bloqueio falso em Device Owner por checar apenas `com.android.vpndialogs` | Remoção do re-disparo automático ao cancelar; `VpnService.prepare()` protegido em `runCatching` + verificação real via `resolveActivity(pm)`; comando remoto guarda `pendingRemoteVpnConsentPkg` sem mentir `EXECUTED` | Acaba o travamento de popup em loop e diagnostica honestamente boxes sem `VpnDialogs` |
| **3** | Notificação zumbi e túnel travado em `VPN_ACTIVE` quando o Android revogava a VPN + condição de corrida no `GoBackend` | Todas as operações (`START`, `RELOAD`, `STOP`, `onRevoke`, `onLost`, soft-rebind) serializadas em um único `wgExecutor`; `onStateChange(DOWN)` encerra Foreground (`stopForeground` + `stopSelf`), emite `ON_REVOKE` e fecha sessão no servidor | Zero vazamento de túnel, zero notificação presa e desligamento sempre limpo |
| **4** | Janela morta de 5–10s ao abrir o app (piso artificial de 5s no `wg-agent`) + túnel "buraco negro" marcado como ativo sem handshake | `wg-agent` com piso corrigido para `>= 1s` (produção em **`2s`**) + endpoint autenticado **`POST /reconcile-now`** no `/vpn/session/start` + validação real de handshake (`latestHandshakeEpochMillis > 0` ou `rxBytes > 0` em até 5s) | Modo Turbo abre conectando de primeira; se a porta estiver bloqueada, detecta na hora |
| **5** | Erro permanente `422 VPN_SUBNET_EXHAUSTED` após 252 TV Boxes históricas usarem o servidor | Reciclagem automática da pool IPv4 (`vpn_peers`) quando restam `< 30` IPs livres (ou ao lotar), revogando apenas peers antigos sem sessão ativa (`> 24h` inativos ou o inativo mais antigo) | Servidor nunca esgota IPs por aparelhos antigos que já saíram do ar |
| **6** | TV Box sem bateria CMOS (1970/2015) falhando licença, comandos HMAC, HTTPS e WireGuard TAI64N | Backend envia `server_time` e `server_time_epoch_ms` em `/enroll`, `/device/config` e `/heartbeat` (fallback HTTP `Date`); Android usa `ServerSyncedClockProvider` (relógio monotônico) + tolerância de skew de **±5 min** na licença | Mesmo se a TV Box ligar em 1970 depois de sair da tomada, continua operando normalmente |
| **7** | Modo Turbo desligado sozinho após 2–3 min no meio do filme/jogo (checagem direta + falha de `TrafficStats` no Android 10–15) | Sessão manual (Modo Turbo) **nunca** é cortada pela checagem automática de rota direta; processo `:vpn` envia `rxBytes`/`txBytes` reais do `GoBackend` a cada 30s por IPC; inatividade ampliada para **10 min (`5 KB/s`)**; se falhar ao abrir o app de TV, desliga a VPN | Pode pausar o filme ou navegar no guia de canais sem a VPN cair de surpresa |
| **8** | Quedas em CGNAT brasileiro (20–30s), DNS único (`1.1.1.1`) e gargalo de 12 Mbps em 4K | **DNS duplo** Cloudflare (`1.1.1.1`) + Quad9 (`9.9.9.9`), **`Keepalive 15s`** para CGNAT Claro/Vivo/TIM/Oi, **`MTU 1280`**, shaping elevado para **`25 Mbps/peer`** e postura IPv4-only quando sem egress IPv6 verificado | Túnel firme em CGNAT agressivo, sem engasgo em 4K e sem travamento de IPv6 blackhole |
| **9** | Troca Wi-Fi ↔ Cabo Ethernet ou piscada de 2s matando a VPN ou deixando túnel congelado durante o uso | Observador de rede movido para `NewLauncherAppRuntime` (escopo de processo); **debounce de 4,5s** em micro-quedas; **soft-rebind** automático no `wgExecutor` ao trocar Wi-Fi ↔ Cabo; watchdog recupera automaticamente de `NETWORK_OFFLINE` / `VPN_FAILED` | Trocar do Wi-Fi para o cabo (ou oscilar o roteador) não congela mais a transmissão |
| **10** | Falso erro de certificado em apps com rotação APK v3 + falso "Sem internet" no Fire TV | Backend (`apk-analyzer.ts`) prioriza assinatura **APK v3** antes de v2/v1; Android valida `signingCertificateHistory.lastOrNull()` e todos os signers ativos; auto-cura de `signing_keys` e pacote TV em `/device/config`; sonda multi-endpoint (`gstatic` → `1.1.1.1` → `nossacidade.site`, `HEAD -> GET`) | Apps que atualizam assinatura não quebram a VPN; Fire TV sem Google funciona sem falso offline |
| **11** | Lentidão ao clicar no Modo Turbo e falso `"Outra VPN já está ativa"` em aparelhos de 1 GB RAM | Separação de filas `vpnControlExecutor` vs `telemetryExecutor`; detecção inteligente que reconhece o próprio processo `:vpn` se `:app` for reiniciado pelo Android; `GoRuntimeTuner` adaptativo por RAM (`<= 1,5 GB`: `GOGC=40 / 20MiB`; `>= 2 GB`: `GOGC=80 / 48MiB`) | Resposta imediata no controle remoto e estabilidade prolongada em Mi TV Stick e TV Boxes 1 GB |
| **12** *(v4.4.0)* | "Falso offline" / comandos travados enquanto assiste TV, estado congelado `PLAYING + DIRECT_DEGRADED` no standby e falhas `NO_AUTHORIZED_ENDPOINTS` em apps de `quick-upload` | 1º heartbeat em `1,5s` (antes do auto-open), drenagem contínua de heartbeat + comandos no watchdog em processo (`runWatchdogTickSafely`) mesmo com `vpnActive == false` ou após `onStop()`, reconciliação standby `onScreenOff`/`onScreenOn`, e fallback direto seguro (`DNS + HEAD https://nossacidade.site/api/v1/health`) + múltiplos `trusted_cert_sha256s` na política VPN | TV Box permanece sempre alcançável no painel, executa comandos em segundos (Fast-Poll `5s` no Raio-X) e não gera falsos erros `NO_AUTHORIZED_ENDPOINTS` |

### 4.2 Explicação Prática das Principais Blindagens

#### 1. Fim dos Erros no Android 12–15 (`targetSdk 35`) e Confirmação Real de Conexão
No Android 12 em diante (Google TV, Chromecast, Onn, Xiaomi e Smart TVs recentes), o sistema encerra o app com crash se um serviço Foreground não se registrar imediatamente ou se for disparado de forma irregular em segundo plano. Na `v4.3.2`:
- O serviço `:vpn` executa `promoteToForeground` **na primeira linha** assim que acorda (mesmo antes de validar parâmetros, evitando `ForegroundServiceDidNotStartInTimeException`).
- Se o Android bloquear a subida em segundo plano, o erro não é mais escondido: o sistema retorna `VPN_BACKGROUND_START_BLOCKED` com orientação clara ao usuário.
- O botão Modo Turbo só marca `VPN_ACTIVE` depois de receber a confirmação real `ON_TUNNEL_STARTED` do processo `:vpn` (com espera máxima de 8 segundos).

#### 2. Detecção Real de `VpnDialogs` Sem Loop de Permissão
Antes, testar apenas se o pacote `com.android.vpndialogs` estava instalado causava dois problemas opostos: bloqueava aparelhos configurados em *Device Owner* e deixava passar TV Boxes chinesas que tinham um arquivo "oco" (stub) sem tela funcional. Agora o app testa diretamente `VpnService.prepare()` (protegido contra exceções) e verifica se existe uma tela real capaz de responder (`resolveActivity`). E se o cliente apertar "Cancelar" no popup, o NewLauncher respeita a decisão e **não reabre o diálogo em loop**.

#### 3. Fila Única no `GoBackend` (Zero Serviço Zumbi)
Como o motor WireGuard (`GoBackend`) mantém um `VpnService` interno no processo `:vpn`, misturar comandos na tela principal com a thread do túnel podia vazar a interface TUN ou deixar a notificação presa quando outra VPN assumia o controle. Na `v4.3.2`, **todas** as ações do túnel passam pela mesma fila ordenada (`wgExecutor`), e qualquer queda ou revogação encerra a notificação e avisa o servidor (`/vpn/session/end`) automaticamente.

#### 4. Sincronismo `wg-agent <= 2s` + Handshake Real Validado
Quando o cliente aperta Modo Turbo, o servidor cria o peer no banco e o `wg-agent` aplica na placa WireGuard (`wg1`) da VPS. Antes, um piso interno segurava essa sincronização em **5 segundos**, fazendo o primeiro pacote do cliente ser descartado e atrasando a abertura da TV em até 10 segundos. Na `v4.3.2`:
- O piso artificial foi removido (`Math.max(1, ...)`), com ciclo padrão de **`2 segundos`** em produção;
- O backend chama **`POST /reconcile-now`** (autenticado com `X-VPN-Server-Key`) no próprio `wg-agent` já durante o início da sessão, provisionando o peer praticamente em tempo real;
- O processo `:vpn` confere o **handshake real do WireGuard** (`latestHandshakeEpochMillis > 0` ou `rxBytes > 0`, em até 5s) antes de liberar o status `VPN_ACTIVE`. Se a operadora bloquear a porta UDP, o erro `WG_HANDSHAKE_TIMEOUT` é detectado na hora em vez de deixar o cliente olhando tela preta.

#### 5. Pool IPv4 Auto-Reciclável (Adeus `VPN_SUBNET_EXHAUSTED`)
Em uma sub-rede `/24` (`10.90.1.2` até `10.90.1.253`), cabem 252 peers simultâneos. Antes, como peers antigos nunca eram revogados após o fim da sessão, o servidor travava no 253º aparelho histórico mesmo com quase ninguém assistindo. Na `v4.3.2`, quando restam menos de 30 IPs livres (ou ao lotar), o backend recicla automaticamente peers antigos **sem sessão ativa** (priorizando inativos há mais de 24 horas), mantendo a operação infinita sem interromper quem está assistindo.

#### 6. Relógio Blindado Contra TV Box Sem Bateria CMOS (1970 / 2015)
TV Boxes de entrada não têm bateria interna para segurar data e hora quando faltam energia ou saem da tomada. Na `v4.3.2`, toda comunicação de `/enroll`, `/device/config` e `/heartbeat` devolve a hora exata do servidor (`server_time` e `server_time_epoch_ms`, com fallback no cabeçalho HTTP `Date`). O `ServerSyncedClockProvider` combina esse carimbo com o cronômetro interno monotônico do aparelho (`elapsedRealtime`), e a licença aceita até **±5 minutos** de variação. Resultado: licença, políticas e comandos remotos não quebram mais por causa do relógio da caixinha.

#### 7. Modo Turbo Intacto Durante Todo o Filme ou Jogo
Nas operadoras brasileiras, é muito comum o menu/portal do app abrir fora da VPN enquanto o fluxo de vídeo precisa do túnel. Por isso, na `v4.3.2`:
- Quando o cliente liga o **Modo Turbo manualmente**, a verificação automática de retorno à rota direta **não desconecta mais** a VPN após 2 minutos;
- O tráfego real (`rxBytes`/`txBytes`) é lido diretamente dentro do `GoBackend` e enviado a cada 30 segundos para o app (não depende mais de `TrafficStats`, bloqueado no Android 10–15);
- O desligamento por inatividade no Modo Turbo subiu para **10 minutos** com piso de **5 KB/s**, permitindo pausar um filme ou navegar no guia sem sustos.

#### 8. Ajustes Finos para Claro, Vivo, Oi, TIM & CGNAT
- **`PersistentKeepalive = 15s`:** envia um pulso minúsculo a cada 15 segundos, abaixo da janela de corte de 20–30s dos roteadores CGNAT das operadoras brasileiras.
- **DNS Duplo (`1.1.1.1` + `9.9.9.9`):** se um servidor DNS oscilar na rota da operadora, o secundário responde imediatamente sem congelar o app de TV.
- **`MTU = 1280` e Shaping `25 Mbps/peer`:** evita fragmentação em conexões fibra PPPoE/CGNAT e garante folga para transmissões Full HD e 4K sem estrangulamento.
- **Proteção contra IPv6 Blackhole:** só anuncia tráfego IPv6 dentro do túnel quando a VPS tiver saída IPv6 verificada; caso contrário opera limpo em IPv4-only sem travamentos de 5–15s em redes Dual-Stack Claro/Vivo.

#### 9. Troca Wi-Fi ↔ Cabo Ethernet e Micro-Quedas
O observador de internet (`ConnectivityManager`) agora vive no `NewLauncherAppRuntime` (escopo de processo inteiro) e **não é desativado quando o cliente entra no app de TV**:
- Se o Wi-Fi piscar por 2 ou 3 segundos, o **debounce de 4,5s** segura a sessão sem derrubar o túnel;
- Se o cliente plugar o cabo de rede ou o aparelho alternar entre Wi-Fi e Cabo com a VPN ativa, o motor executa um **soft-rebind** na fila `wgExecutor` para reconectar o socket UDP na nova interface sem criar túnel zumbi;
- Se a internet da casa cair por completo e voltar depois, o watchdog retoma o controle automaticamente sem obrigar o cliente a reiniciar a TV Box.

#### 10. Rotação de Certificado APK v3 e Sonda Multi-Endpoint
- **Certificado APK v3:** evita o erro `SIGNING_CERTIFICATE_MISMATCH` quando um desenvolvedor de app de TV atualiza a chave de assinatura do APK — o backend lê **v3 antes de v2/v1**, e o Android valida `signingCertificateHistory.lastOrNull()` e todos os signers ativos.
- **Sonda Multi-Endpoint:** substitui a dependência exclusiva do Google (`clients3.google.com`) pela sequência **`connectivitycheck.gstatic.com/generate_204` → `1.1.1.1/cdn-cgi/trace` → `nossacidade.site/api/v1/health`** (com fallback automático de `HEAD` para `GET`), garantindo funcionamento liso em **Fire TV Stick** (sem serviços Google) e redes restritivas.

### 4.3 Os 8 Guardiões Invioláveis da Smart VPN Seletiva

Nenhuma atualização ou falha de rede pode transformar o NewLauncher em uma VPN global. Antes de abrir qualquer túnel, o `SelectiveVpnGuard` exige que **todos os 8 guardiões** passem:

1. Existe um aplicativo de TV autorizado configurado para o aparelho;
2. Esse aplicativo está realmente instalado no aparelho;
3. A assinatura digital (certificado SHA-256 v1/v2/v3) corresponde à política;
4. A licença do dispositivo está válida (usando relógio sincronizado com tolerância de ±5 min);
5. A assinatura HMAC da política recebida do servidor é autêntica;
6. O pacote **não** está na lista dos **127 apps protegidos** nem nos **8 prefixos bloqueados**;
7. A chamada `addAllowedApplication(tvPackage)` foi aceita com sucesso pelo Android;
8. O firmware suporta isolamento real por aplicativo (API 23+, sem `sharedUserId` compartilhado vazando tráfego e sem VPN de terceiro em conflito).

### 4.4 Guia Prático de Diagnóstico Rápido em Campo

| Sintoma Relatado pelo Cliente | Causa Provável | O que Conferir / Como Resolver |
|---|---|---|
| *"Minha TV é Samsung / LG / Roku / Apple TV e não consigo instalar"* | Sistema não-Android (Tizen, webOS, Roku OS, tvOS) | Explicar com transparência que essas TVs não rodam APK Android; recomendar um Stick/TV Box Android (Fire TV Stick, Mi TV Stick, Chromecast, Onn 4K ou Intelbras Izy Play) na entrada HDMI. |
| *"O Launcher abriu, mas o Modo Turbo diz dispositivo não suportado"* | Aparelho em **Android 5.x / Fire OS 5 (API 21–22)** ou TV Box genérica sem `VpnDialogs`/driver `tun` | Conferir versão real do Android no Diagnóstico. Se for API 21–22 ou ROM sem `VpnDialogs`, é limitação de firmware (o launcher funciona, mas a VPN exige Android 6.0+ / Fire OS 6–8 com `VpnDialogs`). |
| *"Modo Turbo deu timeout de handshake (`WG_HANDSHAKE_TIMEOUT`)"* | Roteador/ISP bloqueando porta UDP da VPN ou internet instável | Testar reinício do roteador / cabo de rede; verificar se o servidor WireGuard está saudável no painel Master e conferir firewall UDP da rede do cliente. |
| *"TV Box esquenta muito, trava e o IP do cliente vive bloqueado"* | Vírus de proxy residencial (Proxyware, BADBOX, Vo1d) ou ADB 5555 aberto (Kimwolf) | Abrir o **Raio-X da TV (`COLLECT_DIAGNOSTICS`)** no painel para checar RAM/disco reais (e queda em 7 dias), parasitas e `firmware_compromise_signals`, rodar **Limpar TV Turbo** e, se acusar rastro em `/system` (Vo1d/BADBOX) ou ROM comprometida de fábrica, orientar fechamento do ADB e substituição da TV Box por modelo certificado. |
| *"Netflix, Globoplay ou Banco pediu pra desligar VPN"* | Outra VPN pessoal do cliente instalada no aparelho | Os **127 apps oficiais nunca passam pela VPN do NewLauncher**. Conferir nas configurações do Android se há outro aplicativo de VPN de terceiros ligado. |
| *"A TV Box ligou sem internet / data de 1970 após faltar luz"* | Falta de bateria CMOS em TV Box de entrada | Na `v4.3.2`, assim que o Wi-Fi/Cabo reconectar, o `ServerSyncedClockProvider` sincroniza automaticamente com o servidor sem derrubar a licença nem os comandos. |
