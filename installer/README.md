# NewLauncher Installer v2.0 (Windows via Wi-Fi & ADB) + NewLauncher Clean

Instalador profissional Windows para provisionamento em campo de Android TV e TV Boxes com:

- **Descoberta local segura (`adb_client.py`)**: varredura assíncrona na sub-rede privada (porta `5555`), `adb mdns services` (Android 11+), `adb devices -l` (USB) e pareamento oficial `adb pair IP:PORTA CODIGO`. Bloqueia conexões para IPs públicos e oferece encerramento seguro de ADB em rede.
- **Diagnóstico real anti-spoof (`device_inspector.py`)**: identifica versão real pela API (`ro.build.version.sdk`), memória real em `/proc/meminfo`, armazenamento real em `/data`, suporte a `VpnService` (`com.android.vpndialogs`), flags `userdebug`/`ro.adb.secure`/`test-keys` e droppers suspeitos — desmascarando ROMs spoofadas (como MXQ `rk322x`).
- **NewLauncher Clean (`cleaner.py`)**:
  - **Lista Imutável de Proteção de Firmware** sincronizada com `contracts/security-policy.json` (zero root, anti-brick para `vpndialogs`, launcher, IME, drivers HDMI/CEC/áudio/vídeo/rede, Settings, PackageInstaller e preservação padrão de YouTube/Netflix/Prime/Disney+/Max/Globoplay/Spotify sem autorização explícita).
  - **3 Modos obrigatórios**: `FAST` (Rápido), `DEEP` (Profundo com preview obrigatório e hash de aprovação) e `FACTORY_RESET` (Instalação do Zero com aviso explícito de perda de contas/dados/Wi-Fi/sessão ADB, backup prévio e guia de retomada).
  - **Medição real ANTES e DEPOIS** (`/data` livre, pacotes `-3`, processos ativos, `load average`, RAM disponível).
- **Orquestrador de 15 Etapas com Retomada (`workflow.py`)**: barra de progresso real, persistência atômica em `job_state.json` para retomada após interrupções, cadastro automático sem digitar código na TV (`enrollment_token`), sincronização com `installation_jobs` na API REST (`/api/v1`) e relatório final HTML + JSON.
- **Interface Desktop Windows (`gui.py`)** e **CLI (`cli.py`)**.

## Execução rápida

```powershell
# Interface gráfica (Windows)
.\run_installer.bat

# Linha de comando
.\run_installer.bat --help
.\run_installer.bat --discover
.\run_installer.bat --pair 192.168.15.7:37123 482910
.\run_installer.bat --inspect 192.168.15.7
.\run_installer.bat --clean-preview 192.168.15.7 --clean-mode DEEP
.\run_installer.bat --install 192.168.15.7 --clean-mode FAST --approve-clean --newlauncher-apk .\newlauncher.apk
.\run_installer.bat --resume .\jobs\job_state_nl-....json
```

## Testes automatizados

```powershell
$env:PYTHONPATH = "src"
python -m unittest discover -s tests -v
```

## Empacotamento Windows (`.exe`)

```powershell
powershell -ExecutionPolicy Bypass -File .\build_exe.ps1
```
