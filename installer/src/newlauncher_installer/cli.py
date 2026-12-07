"""Interface de linha de comando (CLI) do NewLauncher Installer v2.0."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Sequence

from . import __app_name__, __version__
from .adb_client import AdbClient, AdbError
from .api_client import ApiError, NewLauncherApiClient
from .cleaner import CleanApprovalRequiredError, NewLauncherCleaner
from .device_inspector import DeviceInspector
from .models import CleanMode, JobStatus, StepRecord
from .workflow import (
    DEFAULT_API_BASE_URL,
    InstallationConfig,
    InstallationWorkflow,
    locate_default_newlauncher_apk,
)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="NewLauncherInstaller",
        description=f"{__app_name__} v{__version__} — Instalador Windows (Wi-Fi/ADB) e NewLauncher Clean.",
    )
    parser.add_argument("--version", action="version", version=f"{__app_name__} {__version__}")
    parser.add_argument("--adb-path", default=None, help="Caminho explícito para o executável adb.exe.")
    parser.add_argument("--json", action="store_true", help="Imprime saída estruturada em JSON.")

    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument("--gui", action="store_true", help="Abre a interface gráfica Desktop Windows.")
    mode_group.add_argument(
        "--discover",
        action="store_true",
        help="Descobre TV Boxes na LAN (porta 5555) + adb mdns services + dispositivos USB.",
    )
    mode_group.add_argument(
        "--pair",
        nargs=2,
        metavar=("IP:PORTA", "CODIGO"),
        help="Realiza pareamento oficial Android 11+ (adb pair IP:PORTA CODIGO).",
    )
    mode_group.add_argument(
        "--inspect",
        metavar="IP[:PORTA]",
        help="Coleta diagnóstico completo via ADB (hardware real vs spoofado, VpnService e segurança).",
    )
    mode_group.add_argument(
        "--clean-preview",
        metavar="IP[:PORTA]",
        help="Gera o preview obrigatório do NewLauncher Clean sem remover nenhum pacote.",
    )
    mode_group.add_argument(
        "--install",
        metavar="IP[:PORTA]",
        help="Executa o fluxo completo das 15 etapas reais com persistência em job_state.json.",
    )
    mode_group.add_argument(
        "--resume",
        metavar="JOB_STATE_JSON",
        help="Retoma automaticamente uma instalação interrompida a partir de job_state.json.",
    )

    # Opções auxiliares
    parser.add_argument("--subnet", default=None, help="Sub-rede privada para --discover (ex: 192.168.15.0/24).")
    parser.add_argument("--port", type=int, default=5555, help="Porta ADB TCP padrão (default: 5555).")
    parser.add_argument(
        "--clean-mode",
        choices=[m.value for m in CleanMode],
        default=CleanMode.FAST.value,
        help="Modo do NewLauncher Clean: NONE, FAST, DEEP ou FACTORY_RESET.",
    )
    parser.add_argument(
        "--approve-clean",
        action="store_true",
        help="Confirma aprovação explícita do preview de limpeza para --install.",
    )
    parser.add_argument(
        "--approval-hash",
        default=None,
        help="Hash de aprovação retornado por --clean-preview para validar consistência.",
    )
    parser.add_argument(
        "--confirm-factory-reset",
        action="store_true",
        help="Confirma perda de contas, dados, Wi-Fi e sessão ADB no modo FACTORY_RESET.",
    )
    parser.add_argument(
        "--authorize-remove",
        action="append",
        default=[],
        help="Autoriza explicitamente a remoção de um app preservado do cliente (pode repetir).",
    )
    parser.add_argument(
        "--newlauncher-apk",
        default=None,
        help=(
            "Caminho local do APK NewLauncher TV "
            "(padrão: procura releases/newlauncher-tv-v5.1.0-release.apk com fallback v5.0.0/v4.4.0/v4.3.5 e anteriores)."
        ),
    )
    parser.add_argument("--tv-app-apk", default="", help="Caminho local do APK de TV comercial.")
    parser.add_argument("--tv-app-package", default="", help="Package name do app de TV comercial.")
    parser.add_argument("--tv-app-id", default="", help="ID do app de TV no backend.")
    parser.add_argument("--customer-id", default="", help="ID do cliente no backend.")
    parser.add_argument("--profile-id", default="", help="ID do perfil White Label no backend.")
    parser.add_argument(
        "--plan-type",
        choices=["MONTHLY", "ANNUAL", "LIFETIME", "TRIAL"],
        default="MONTHLY",
        help="Plano da licença.",
    )
    parser.add_argument(
        "--api-url",
        default=DEFAULT_API_BASE_URL,
        help=f"URL base do backend NewLauncher (padrão: {DEFAULT_API_BASE_URL}; editável para qualquer VPS/domínio).",
    )
    parser.add_argument("--email", default="", help="E-mail do técnico/revendedor para autenticar no backend.")
    parser.add_argument("--password", default="", help="Senha do técnico/revendedor.")
    parser.add_argument("--totp", default="", help="Código MFA TOTP de 6 dígitos (quando exigido).")
    parser.add_argument("--enrollment-token", default="", help="Token de uso único pré-gerado (opcional).")
    parser.add_argument("--state-file", default="", help="Caminho do arquivo job_state.json.")
    parser.add_argument("--report-dir", default="jobs", help="Diretório de saída dos relatórios HTML/JSON.")
    parser.add_argument(
        "--no-device-owner",
        action="store_true",
        help="Não tenta conceder Device Owner via dpm após instalar o NewLauncher TV.",
    )
    parser.add_argument(
        "--close-adb-on-finish",
        action="store_true",
        help="Desativa Depuração Wi-Fi (se suportado) e encerra sessão ADB ao concluir.",
    )
    return parser


def _render_progress_bar(percent: int, width: int = 24) -> str:
    filled = round((max(0, min(100, percent)) / 100) * width)
    return f"[{'#' * filled}{'-' * (width - filled)}] {percent:3d}%"


def _build_api_if_configured(args: argparse.Namespace) -> NewLauncherApiClient | None:
    if not args.api_url:
        return None
    client = NewLauncherApiClient(args.api_url)
    if args.email and args.password:
        sess = client.login(args.email, args.password, totp_code=args.totp or None)
        if sess.mfa_required:
            raise ApiError("MFA TOTP obrigatório: forneça --totp com o código de 6 dígitos.", code="MFA_REQUIRED")
    return client


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    # Sem flags de ação: abre a interface gráfica Desktop Windows
    has_cli_action = any(
        [args.discover, args.pair, args.inspect, args.clean_preview, args.install, args.resume]
    )
    if args.gui or not has_cli_action:
        from .gui import launch_gui

        return launch_gui()

    try:
        adb = AdbClient(adb_path=args.adb_path)

        if args.discover:
            devices = adb.discover_devices(subnet_cidr=args.subnet, port=args.port)
            if args.json:
                print(json.dumps([d.to_dict() for d in devices], indent=2, ensure_ascii=False))
            else:
                if not devices:
                    print("Nenhum dispositivo encontrado na LAN (porta 5555), mDNS ou USB.")
                for d in devices:
                    print(f"- {d.serial:22s} | {d.transport:12s} | {d.state:15s} | {d.model_hint} {d.guidance}")
            return 0

        if args.pair:
            addr, code = args.pair
            if ":" not in addr:
                print("Erro: use formato IP:PORTA no argumento --pair.", file=sys.stderr)
                return 2
            host, port_s = addr.rsplit(":", 1)
            ok, msg = adb.pair(host, int(port_s), code)
            if args.json:
                print(json.dumps({"paired": ok, "message": msg}, indent=2, ensure_ascii=False))
            else:
                print(msg)
            return 0 if ok else 1

        if args.inspect:
            ok, serial, msg = adb.connect(args.inspect, port=args.port)
            if not ok:
                print(msg, file=sys.stderr)
                return 1
            diag = DeviceInspector(adb).inspect(serial)
            if args.json:
                print(json.dumps(diag.to_dict(), indent=2, ensure_ascii=False))
            else:
                print(f"Dispositivo : {diag.model} ({diag.manufacturer}) — IP {diag.local_ip}")
                print(
                    f"Android     : Real {diag.android_version_real_from_api} (API {diag.api_level}) "
                    f"| ROM anuncia: {diag.android_version_reported}"
                )
                print(f"Hardware    : {diag.abi} | {diag.cpu_info} ({diag.cpu_cores} cores) | RAM {diag.ram_total_mb} MB | /data {diag.storage_free_mb}/{diag.storage_total_mb} MB")
                print(f"Launcher    : {diag.current_launcher} | VpnService: {'SIM' if diag.capabilities.has_vpn_service else 'NÃO'}")
                print(f"Pacotes     : {len(diag.packages)} total ({diag.third_party_packages_count} terceiros)")
                if diag.spoof_findings:
                    print("Spoofs      :")
                    for s in diag.spoof_findings:
                        print(f"  - [{s.severity}] {s.message}")
                if diag.security_findings:
                    print("Segurança   :")
                    for f in diag.security_findings:
                        print(f"  - [{f.severity}] {f.title}")
            return 0

        if args.clean_preview:
            ok, serial, msg = adb.connect(args.clean_preview, port=args.port)
            if not ok:
                print(msg, file=sys.stderr)
                return 1
            diag = DeviceInspector(adb).inspect(serial)
            cleaner = NewLauncherCleaner(adb)
            preview = cleaner.build_preview(
                diag,
                CleanMode(args.clean_mode),
                explicitly_authorized_removals=args.authorize_remove,
                protected_extra_packages=[args.tv_app_package] if args.tv_app_package else [],
            )
            if args.json:
                print(json.dumps(preview.to_dict(), indent=2, ensure_ascii=False))
            else:
                print(f"=== NewLauncher Clean Preview ({preview.mode.value}) ===")
                print(f"Hash de aprovação: {preview.approval_hash}")
                print(f"Itens para remoção ({len(preview.items_to_remove)}):")
                for item in preview.items_to_remove:
                    print(f"  [REMOVER]   {item.package_name} — {item.reason}")
                if preview.items_to_disable:
                    print(f"Droppers de firmware para neutralização segura reversível ({len(preview.items_to_disable)}):")
                    for item in preview.items_to_disable:
                        print(f"  [CONGELAR]  {item.package_name} — {item.reason}")
                if preview.items_already_neutralized:
                    print(f"Droppers já neutralizados ({len(preview.items_already_neutralized)}):")
                    for item in preview.items_already_neutralized:
                        print(f"  [OK/CONG.]  {item.package_name} — {item.reason}")
                print(f"Preservados ({len(preview.items_preserved)}) | Protegidos anti-brick ({len(preview.items_protected)})")
                for warn in preview.explicit_warnings:
                    print(f"  [AVISO]     {warn}")
            return 0

        if args.resume:
            api = _build_api_if_configured(args)

            def _on_progress(percent: int, idx: int, total: int, step: StepRecord) -> None:
                if not args.json:
                    print(f"{_render_progress_bar(percent)} Etapa {idx:02d}/{total}: {step.title} -> {step.status.value}")

            wf = InstallationWorkflow(adb, api_client=api, on_progress=_on_progress)
            state = wf.resume(Path(args.resume))
            if args.json:
                print(json.dumps(state.to_dict(), indent=2, ensure_ascii=False))
            else:
                print(f"\nResultado final: {state.status.value} ({state.progress_percent}%)")
                if state.artifacts.get("report_html"):
                    print(f"Relatório HTML : {state.artifacts['report_html']}")
            return 0 if state.status == JobStatus.COMPLETED else 1

        if args.install:
            api = _build_api_if_configured(args)
            resolved_nl_apk = (
                args.newlauncher_apk if args.newlauncher_apk is not None else locate_default_newlauncher_apk()
            )
            cfg = InstallationConfig(
                target_address=args.install,
                port=args.port,
                clean_mode=CleanMode(args.clean_mode),
                clean_approved=args.approve_clean,
                clean_approval_hash=args.approval_hash,
                confirm_factory_reset_data_loss=args.confirm_factory_reset,
                explicitly_authorized_removals=list(args.authorize_remove),
                newlauncher_apk_path=resolved_nl_apk,
                tv_app_apk_path=args.tv_app_apk,
                tv_app_package=args.tv_app_package,
                tv_app_id=args.tv_app_id,
                customer_id=args.customer_id,
                profile_id=args.profile_id,
                plan_type=args.plan_type,
                api_base_url=args.api_url,
                enrollment_token=args.enrollment_token,
                try_grant_device_owner=not args.no_device_owner,
                close_network_adb_on_finish=args.close_adb_on_finish,
                state_file_path=args.state_file,
                report_output_dir=args.report_dir,
            )

            def _on_progress(percent: int, idx: int, total: int, step: StepRecord) -> None:
                if not args.json:
                    print(f"{_render_progress_bar(percent)} Etapa {idx:02d}/{total}: {step.title} -> {step.status.value}")

            wf = InstallationWorkflow(adb, api_client=api, on_progress=_on_progress)
            state = wf.run(cfg)
            if args.json:
                print(json.dumps(state.to_dict(), indent=2, ensure_ascii=False))
            else:
                print(f"\nStatus final   : {state.status.value} ({state.progress_percent}%)")
                print(f"Estado salvo   : {state.artifacts.get('state_file', '-')}")
                if state.artifacts.get("report_html"):
                    print(f"Relatório HTML : {state.artifacts['report_html']}")
                if state.last_error:
                    print(f"Último erro    : {state.last_error}", file=sys.stderr)
            return 0 if state.status == JobStatus.COMPLETED else 1

    except (AdbError, ApiError, CleanApprovalRequiredError, OSError, ValueError) as exc:
        if args.json:
            print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        else:
            print(f"Erro: {exc}", file=sys.stderr)
        return 1

    return 0
