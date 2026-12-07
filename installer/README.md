# NewLauncher Installer v3.0.1 (Windows via Wi-Fi & ADB) + NewLauncher Clean

Instalador profissional Windows (Python `>= 3.12`, zero dependências externas de runtime) para provisionamento em campo de Android TV e TV Boxes com:

- **Descoberta local segura (`adb_client.py`)**: varredura assíncrona na sub-rede privada (porta `5555`), `adb mdns services` (Android 11+), `adb devices -l` (USB) e pareamento oficial `adb pair IP:PORTA CODIGO`. Bloqueia conexões para IPs públicos (`AdbSecurityError`) e oferece encerramento seguro de ADB em rede.
- **Diagnóstico real anti-spoof (`device_inspector.py`)**: identifica versão real pela API (`ro.build.version.sdk`), memória real em `/proc/meminfo` (detectando `SPOOF_RAM` em 32-bit), armazenamento real em `/data`, suporte a `VpnService` (`com.android.vpndialogs`), flags `userdebug`/`ro.adb.secure`/`test-keys` e droppers suspeitos.
- **NewLauncher Clean (`cleaner.py`)**:
  - **Lista Imutável de Proteção de Firmware** carregada de `contracts/security-policy.json` (`97` pacotes anti-brick + `31` prefixos OEM, com fallback embutido para o `.exe` standalone; zero root; preservação padrão dos apps de streaming sem autorização explícita).
  - **3 Modos obrigatórios**: `FAST` (Rápido), `DEEP` (Profundo com preview obrigatório e `approval_hash`) e `FACTORY_RESET` (Instalação do Zero com aviso explícito de perda de contas/dados/Wi-Fi/sessão ADB, backup prévio e guia de retomada).
  - **Medição real ANTES e DEPOIS** (`/data` livre, pacotes `-3`, processos ativos, `load average`, RAM disponível).
- **Orquestrador de 15 Etapas com Retomada (`workflow.py`)**: barra de progresso real, persistência atômica em `job_state.json` para retomada após interrupções, cadastro automático sem digitar código na TV (`enrollment_token`), ativação opcional e segura de **Device Owner** (`try_set_device_owner`, respeitando a regra P0 da `v4.3.5+` mantida na `v5.1.0` que nunca bloqueia atualizações de apps de TV), neutralização opcional de parasitas de fábrica (`FACTORY_PARASITE_PACKAGES_V433`), sincronização com `installation_jobs` na API REST (`/api/v1`) e relatório final HTML + JSON.
- **Interface Desktop Windows (`gui.py`)** e **CLI (`cli.py`)**.

## Execução rápida

> **Produção atual (`v5.1.0` / `https://nossacidade.site`):** os defaults internos de `workflow.py` já apontam para **`https://nossacidade.site`** e priorizam automaticamente **`releases/newlauncher-tv-v5.1.0-release.apk`** (com fallback retrocompatível para `v5.0.0`, `v4.4.0`, `v4.3.5` e versões anteriores). Informe `--api-url` ou `--newlauncher-apk` apenas se quiser sobrescrever o servidor ou APK padrão. *(Alternativamente, você também pode usar o **Código Numérico do Downloader** pelo `install-kit` da `v5.1.0` ou o **Provisionamento QR Code Android Enterprise** diretamente pelo Painel Partner/Master em TV Boxes recém-resetadas Android 7–15 sem precisar conectar o PC!)*
>
> **Para Amazon Fire TV Stick (Fire OS 6, 7 e 8):** não é necessário usar o instalador Windows via ADB nem substituir o launcher da Amazon. Instale diretamente o 3º aplicativo oficial **`NewLauncher Fire VPN v1.0.0`** (`com.newlauncher.firevpn`, zero launcher, só Smart VPN seletiva com os `127` apps + `8` prefixos fora da VPN) pelo app **Downloader** usando **`https://nossacidade.site/firevpn-apk`** (ou consulte o guia completo em **`https://nossacidade.site/firevpn`**).

```powershell
# Interface gráfica (Windows)
.\run_installer.bat

# Linha de comando
.\run_installer.bat --help
.\run_installer.bat --discover
.\run_installer.bat --pair 192.168.15.7:37123 482910
.\run_installer.bat --inspect 192.168.15.7
.\run_installer.bat --clean-preview 192.168.15.7 --clean-mode DEEP
.\run_installer.bat --install 192.168.15.7 --clean-mode FAST --approve-clean
# (Opcional) Sobrescrevendo URL ou caminho do APK explicitamente:
.\run_installer.bat --install 192.168.15.7 `
  --api-url https://nossacidade.site `
  --clean-mode FAST --approve-clean `
  --newlauncher-apk ..\releases\newlauncher-tv-v5.1.0-release.apk
.\run_installer.bat --resume .\jobs\job_state_nl-....json
```

## Testes automatizados

Defina `PYTHONPATH=src` antes de rodar `pytest` ou `unittest`:

```powershell
$env:PYTHONPATH = "src"

# Com pytest (Python global 3.12+):
python -m pytest -v

# Ou com unittest nativo (funciona em qualquer Python 3.12+ / .venv):
python -m unittest discover -s tests -v
```

## Empacotamento Windows (`.exe`)

```powershell
powershell -ExecutionPolicy Bypass -File .\build_exe.ps1
```
> **Nota Windows 11 (WDAC / Smart App Control):** o `.exe` gerado sem assinatura Authenticode pode ser bloqueado em máquinas com Smart App Control estrito; utilize `run_installer.bat` até assinar o binário com certificado EV/OV.
