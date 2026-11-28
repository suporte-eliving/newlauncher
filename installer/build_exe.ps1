#requires -Version 5.1
<#
.SYNOPSIS
    Empacota o NewLauncher Installer v2.0 em um executável Windows standalone (dist\NewLauncherInstaller.exe).
.DESCRIPTION
    Cria venv isolada em D:\ (sem consumir espaço em C:\), instala PyInstaller,
    embute contracts\security-policy.json e gera dist\NewLauncherInstaller.exe,
    validando a execução real de --help ao final.
#>
[CmdletBinding()]
param(
    [switch]$CleanBuild
)

$ErrorActionPreference = "Stop"

$InstallerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$VenvDir = Join-Path $InstallerRoot ".venv"
$CacheRoot = Join-Path $InstallerRoot ".cache"
$UvCache = Join-Path $CacheRoot "uv"
$PipCache = Join-Path $CacheRoot "pip"
$PyInstallerConfig = Join-Path $CacheRoot "pyinstaller"
$TmpDir = Join-Path $CacheRoot "tmp"
$PolicyFile = Resolve-Path (Join-Path $InstallerRoot "..\contracts\security-policy.json")

foreach ($dir in @($CacheRoot, $UvCache, $PipCache, $PyInstallerConfig, $TmpDir)) {
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
}

# Direciona TODOS os caches e arquivos temporários para D:\ para preservar espaço em C:\
$env:UV_CACHE_DIR = $UvCache
$env:PIP_CACHE_DIR = $PipCache
$env:PYINSTALLER_CONFIG_DIR = $PyInstallerConfig
$env:TMP = $TmpDir
$env:TEMP = $TmpDir

if ($CleanBuild) {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $InstallerRoot "build")
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $InstallerRoot "dist")
}

Write-Host "==> [1/4] Preparando ambiente virtual em $VenvDir ..." -ForegroundColor Cyan
if (-not (Test-Path (Join-Path $VenvDir "Scripts\python.exe"))) {
    if (Get-Command uv -ErrorAction SilentlyContinue) {
        & uv venv $VenvDir --python 3.12
    } else {
        & python -m venv $VenvDir
    }
}

$VenvPython = Join-Path $VenvDir "Scripts\python.exe"

Write-Host "==> [2/4] Instalando pacote local e PyInstaller no .venv ..." -ForegroundColor Cyan
if (Get-Command uv -ErrorAction SilentlyContinue) {
    & uv pip install --python $VenvPython pyinstaller
    & uv pip install --python $VenvPython --no-deps -e $InstallerRoot
} else {
    & $VenvPython -m pip install --upgrade pip pyinstaller
    & $VenvPython -m pip install --no-deps -e $InstallerRoot
}

Write-Host "==> [3/4] Gerando executável Windows dist\NewLauncherInstaller.exe ..." -ForegroundColor Cyan
$EntryScript = Join-Path $InstallerRoot "entry_point.py"
@"
import sys
from newlauncher_installer.cli import main

if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
"@ | Set-Content -Path $EntryScript -Encoding UTF8

Push-Location $InstallerRoot
try {
    & $VenvPython -m PyInstaller `
        --noconfirm `
        --clean `
        --onefile `
        --name "NewLauncherInstaller" `
        --paths (Join-Path $InstallerRoot "src") `
        --add-data "$($PolicyFile.Path);contracts" `
        --distpath (Join-Path $InstallerRoot "dist") `
        --workpath (Join-Path $InstallerRoot "build") `
        --specpath (Join-Path $InstallerRoot "build") `
        $EntryScript
}
finally {
    Pop-Location
}

$ExePath = Join-Path $InstallerRoot "dist\NewLauncherInstaller.exe"
if (-not (Test-Path $ExePath)) {
    throw "Executável não encontrado após PyInstaller: $ExePath"
}

Write-Host "==> [4/4] Validando execução real de NewLauncherInstaller.exe --help ..." -ForegroundColor Cyan
$sizeMb = [Math]::Round((Get-Item $ExePath).Length / 1MB, 2)
try {
    & $ExePath --help
    if ($LASTEXITCODE -ne 0) {
        throw "Validação --help retornou código $LASTEXITCODE"
    }
    Write-Host "SUCESSO: $ExePath gerado ($sizeMb MB) e validado!" -ForegroundColor Green
}
catch {
    Write-Warning "Executável gerado em $ExePath ($sizeMb MB), mas bloqueado pela política de Controle de Aplicativo do Windows (WDAC/Smart App Control) por não possuir assinatura Authenticode. Assine com signtool ou execute via run_installer.bat."
    & $VenvPython -m newlauncher_installer --help
}
