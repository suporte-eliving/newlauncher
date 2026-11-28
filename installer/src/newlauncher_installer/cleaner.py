"""Módulo NewLauncher Clean (Seção 12) — limpeza segura não-root com proteção imutável de firmware."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Final, Iterable

from .adb_client import AdbClient, shell_quote, validate_android_package_name
from .device_inspector import parse_df_data, parse_meminfo
from .models import (
    CleanActionItem,
    CleanExecutionResult,
    CleanMetrics,
    CleanMode,
    CleanPreview,
    DeviceDiagnostics,
    InstalledPackage,
    PackageClassification,
)
from .policy import (
    PLATFORM_PROTECTED_PACKAGES,
    SUSPICIOUS_DROPPER_EXACT,
    is_default_client_preserved_package,
    is_immutable_firmware_package,
    load_security_policy,
)


class CleanApprovalRequiredError(RuntimeError):
    """Lançada quando se tenta executar limpeza sem revisão e aprovação explícita do preview."""


class CleanProtectedPackageError(RuntimeError):
    """Lançada quando uma operação tenta violar a lista imutável anti-brick."""


# Otimizações seguras não-root compatíveis com Android TV / TV Box (verificadas sem risco de brick)
SAFE_WIFI_OPTIMIZATIONS: Final[list[dict[str, str]]] = [
    {
        "namespace": "global",
        "key": "wifi_sleep_policy",
        "value": "2",
        "description": "Manter Wi-Fi ativo durante inatividade (evita quedas de rede na TV Box).",
    },
    {
        "namespace": "global",
        "key": "wifi_scan_always_enabled",
        "value": "0",
        "description": "Desativar varredura Wi-Fi em segundo plano (reduz jitter e consumo de CPU/RAM).",
    },
]

FACTORY_RESET_EXPLICIT_WARNINGS: Final[list[str]] = [
    "AVISO CRÍTICO: o Modo Instalação do Zero (Redefinição de Fábrica) APAGA TODAS as contas Google/serviços configuradas.",
    "AVISO CRÍTICO: TODOS os arquivos pessoais, downloads, mídias e dados de aplicativos serão apagados permanentemente.",
    "AVISO CRÍTICO: TODAS as redes Wi-Fi salvas e credenciais serão apagadas.",
    "AVISO CRÍTICO DE SESSÃO ADB: a autorização RSA e a conexão ADB de rede NÃO sobrevivem ao reset de fábrica — a sessão será encerrada e o técnico precisará reconectar o aparelho após a reinicialização.",
    "O NewLauncher Clean NÃO usa root e NÃO promete eliminar malware embutido na partição de firmware (/system ou /vendor).",
]

POST_RESET_RESUME_GUIDE: Final[list[str]] = [
    "1. Aguarde a TV Box concluir a redefinição de fábrica oficial e inicializar o assistente inicial do Android.",
    "2. Conecte a TV Box novamente à mesma rede Wi-Fi ou cabo Ethernet do computador técnico.",
    "3. Ative novamente 'Opções do Desenvolvedor' (7 cliques em Número da Versão) e habilite 'Depuração USB' ou 'Depuração por Wi-Fi'.",
    "4. Em Android TV 11+, refaça o pareamento oficial ('adb pair IP:PORTA CODIGO') antes de conectar.",
    "5. Retome automaticamente o fluxo no NewLauncher Installer usando o botão 'Retomar Instalação' ou o comando '--resume job_state.json'.",
]


def parse_loadavg(raw: str) -> tuple[float, float, float]:
    """Interpreta `/proc/loadavg` -> `(1m, 5m, 15m)`."""
    parts = raw.strip().split()
    if len(parts) < 3:
        return 0.0, 0.0, 0.0
    try:
        return float(parts[0]), float(parts[1]), float(parts[2])
    except ValueError:
        return 0.0, 0.0, 0.0


def parse_active_processes_count(raw: str) -> int:
    """Conta processos ativos a partir da saída de `ps -A` ou `ps` (Android 7–15)."""
    lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
    if not lines:
        return 0
    # Descarta cabeçalho USER PID PPID ...
    if lines[0].upper().startswith(("USER", "UID", "PID")):
        return max(0, len(lines) - 1)
    return len(lines)


def compute_preview_approval_hash(
    *,
    mode: CleanMode,
    device_serial: str,
    packages_to_remove: Iterable[str],
    packages_to_disable: Iterable[str] | None = None,
) -> str:
    """Gera hash determinístico vinculando a aprovação do técnico exatamente às ações listadas."""
    payload: dict[str, object] = {
        "mode": mode.value,
        "device_serial": device_serial,
        "packages_to_remove": sorted(set(packages_to_remove)),
    }
    disable_list = sorted(set(packages_to_disable or ()))
    if disable_list:
        payload["packages_to_disable"] = disable_list
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()[:16]


class NewLauncherCleaner:
    """Motor do NewLauncher Clean (Seção 12) com 3 modos, preview obrigatório e medição real."""

    def __init__(self, adb: AdbClient, *, policy_path: Path | str | None = None) -> None:
        self.adb = adb
        self.policy = load_security_policy(policy_path)

    def measure_metrics(self, serial: str) -> CleanMetrics:
        """Coleta medição REAL via ADB de `/data`, pacotes `-3`, processos ativos e `load average`."""
        now_iso = datetime.now(timezone.utc).isoformat()
        df_res = self.adb.shell(serial, "df -k /data", timeout=10.0)
        df_raw = df_res.stdout if df_res.ok and "/data" in df_res.stdout else self.adb.shell(serial, "df /data").stdout
        data_total_mb, data_free_mb = parse_df_data(df_raw)

        pkg3_raw = self.adb.shell(serial, "pm list packages -3", timeout=15.0).stdout
        third_party_count = sum(1 for ln in pkg3_raw.splitlines() if ln.strip().startswith("package:"))

        ps_res = self.adb.shell(serial, "ps -A", timeout=10.0)
        ps_raw = ps_res.stdout if ps_res.ok and len(ps_res.stdout.splitlines()) > 2 else self.adb.shell(serial, "ps").stdout
        active_procs = parse_active_processes_count(ps_raw)

        load_raw = self.adb.shell(serial, "cat /proc/loadavg", timeout=8.0).stdout
        l1, l5, l15 = parse_loadavg(load_raw)

        mem_raw = self.adb.shell(serial, "cat /proc/meminfo", timeout=8.0).stdout
        _, mem_avail_mb = parse_meminfo(mem_raw)

        return CleanMetrics(
            measured_at=now_iso,
            data_total_mb=data_total_mb,
            data_free_mb=data_free_mb,
            third_party_packages_count=third_party_count,
            active_processes_count=active_procs,
            load_avg_1m=l1,
            load_avg_5m=l5,
            load_avg_15m=l15,
            mem_available_mb=mem_avail_mb,
        )

    def classify_package(
        self,
        pkg: InstalledPackage,
        *,
        diagnostics: DeviceDiagnostics,
        explicitly_authorized_removals: set[str],
        protected_extra_packages: set[str],
        suspicious_packages: set[str],
    ) -> CleanActionItem:
        """Classifica um pacote respeitando rigorosamente a hierarquia de proteção anti-brick."""
        name = pkg.package_name.strip()
        lower = name.lower()

        # 1. Proteção absoluta da plataforma NewLauncher
        if lower in PLATFORM_PROTECTED_PACKAGES or lower in {p.lower() for p in protected_extra_packages}:
            return CleanActionItem(
                package_name=name,
                classification=PackageClassification.PLATFORM_PROTECTED,
                action="KEEP_PROTECTED",
                reason="Aplicativo da plataforma NewLauncher ou app comercial alvo (protegido).",
                apk_path=pkg.apk_path,
                removable=False,
            )

        # 2. Lista Imutável de Proteção de Firmware (JAMAIS removível — nem com autorização!)
        is_immutable, immutable_reason = is_immutable_firmware_package(
            name,
            is_system=pkg.is_system,
            current_launcher_package=diagnostics.current_launcher_package,
            protected_extra_packages=protected_extra_packages,
            policy=self.policy,
        )
        if is_immutable:
            return CleanActionItem(
                package_name=name,
                classification=PackageClassification.PROTECTED_FIRMWARE,
                action="KEEP_PROTECTED",
                reason=immutable_reason,
                apk_path=pkg.apk_path,
                removable=False,
            )

        # 3. Indicadores de dropper/adware suspeito (já passou pelas barreiras 1 e 2 anti-brick!)
        if lower in suspicious_packages:
            if pkg.is_system or pkg.apk_path.startswith(("/system/", "/vendor/", "/product/", "/system_ext/")):
                if not pkg.enabled:
                    return CleanActionItem(
                        package_name=name,
                        classification=PackageClassification.SUSPICIOUS_DROPPER,
                        action="ALREADY_NEUTRALIZED",
                        reason=(
                            "Dropper de firmware já neutralizado/desativado (disabled-user) — sem risco ativo "
                            "(arquivo em /system permanece congelado sem root e sem brick)."
                        ),
                        apk_path=pkg.apk_path,
                        removable=False,
                    )
                return CleanActionItem(
                    package_name=name,
                    classification=PackageClassification.SUSPICIOUS_DROPPER,
                    action="DISABLE_DROPPER_SAFE",
                    reason=(
                        "Dropper ativo em partição de firmware (/system ou /vendor): NÃO removível de /system "
                        "sem root, mas elegível para neutralização segura e reversível via pm disable-user --user 0 "
                        "+ pm clear (sem brick; reversível via pm enable)."
                    ),
                    apk_path=pkg.apk_path,
                    removable=False,
                )
            return CleanActionItem(
                package_name=name,
                classification=PackageClassification.SUSPICIOUS_DROPPER,
                action="REMOVE",
                reason="Indicador de aplicativo suspeito/dropper em espaço de usuário (/data).",
                apk_path=pkg.apk_path,
                removable=True,
            )

        # 4. Outros pacotes de sistema nunca são removidos automaticamente (zero root / anti-brick)
        if pkg.is_system or not pkg.is_third_party:
            return CleanActionItem(
                package_name=name,
                classification=PackageClassification.SYSTEM_UNTOUCHED,
                action="KEEP_PROTECTED",
                reason="Pacote de sistema preservado por segurança (política zero-root anti-brick).",
                apk_path=pkg.apk_path,
                removable=False,
            )

        # 5. Apps populares do cliente (YouTube, Netflix, Prime, Disney+, Max, Globoplay, Spotify)
        if is_default_client_preserved_package(name):
            if lower in explicitly_authorized_removals:
                return CleanActionItem(
                    package_name=name,
                    classification=PackageClassification.PRESERVED_CLIENT_APP,
                    action="REMOVE",
                    reason="App popular do cliente com remoção EXPLICITAMENTE autorizada pelo operador/cliente.",
                    apk_path=pkg.apk_path,
                    removable=True,
                    requires_explicit_user_authorization=True,
                )
            return CleanActionItem(
                package_name=name,
                classification=PackageClassification.PRESERVED_CLIENT_APP,
                action="KEEP_PRESERVED",
                reason=(
                    "App popular preservado por padrão (ex: YouTube/Netflix). "
                    "Somente pode ser removido com autorização explícita do cliente."
                ),
                apk_path=pkg.apk_path,
                removable=False,
                requires_explicit_user_authorization=True,
            )

        # 6. Demais pacotes de terceiros (-3)
        return CleanActionItem(
            package_name=name,
            classification=PackageClassification.THIRD_PARTY_CANDIDATE,
            action="REMOVE",
            reason="Aplicativo de terceiro elegível para limpeza padronizada.",
            apk_path=pkg.apk_path,
            removable=True,
        )

    def build_preview(
        self,
        diagnostics: DeviceDiagnostics,
        mode: CleanMode,
        *,
        selected_packages: Iterable[str] | None = None,
        explicitly_authorized_removals: Iterable[str] | None = None,
        protected_extra_packages: Iterable[str] | None = None,
    ) -> CleanPreview:
        """Gera o preview obrigatório do NewLauncher Clean antes de qualquer execução."""
        now_iso = datetime.now(timezone.utc).isoformat()
        explicit_auth = {p.strip().lower() for p in (explicitly_authorized_removals or ()) if p and p.strip()}
        extra_protected = {p.strip().lower() for p in (protected_extra_packages or ()) if p and p.strip()}
        selected_set = (
            {p.strip().lower() for p in selected_packages if p and p.strip()}
            if selected_packages is not None
            else None
        )
        suspicious_pkgs = {
            f.package_name.lower()
            for f in diagnostics.security_findings
            if f.package_name
        } | set(SUSPICIOUS_DROPPER_EXACT)

        items_to_remove: list[CleanActionItem] = []
        items_to_disable: list[CleanActionItem] = []
        items_already_neutralized: list[CleanActionItem] = []
        items_protected: list[CleanActionItem] = []
        items_preserved: list[CleanActionItem] = []
        suspicious_items: list[CleanActionItem] = []
        warnings: list[str] = []

        if diagnostics.suspected_firmware_compromise:
            warnings.append(
                "FIRMWARE POSSIVELMENTE COMPROMETIDO: existem indícios de dropper/adware ATIVO em partição "
                "de sistema (/system ou /vendor). O NewLauncher Clean NÃO usa root e NÃO remove arquivos de /system, "
                "mas oferece neutralização segura reversível (pm disable-user --user 0 + pm clear) no Modo Profundo; "
                "para eliminação definitiva, recomenda-se regravação oficial de fábrica ou substituição do aparelho."
            )

        for pkg in diagnostics.packages:
            item = self.classify_package(
                pkg,
                diagnostics=diagnostics,
                explicitly_authorized_removals=explicit_auth,
                protected_extra_packages=extra_protected,
                suspicious_packages=suspicious_pkgs,
            )

            if item.classification == PackageClassification.SUSPICIOUS_DROPPER:
                suspicious_items.append(item)

            if item.classification in (
                PackageClassification.PROTECTED_FIRMWARE,
                PackageClassification.PLATFORM_PROTECTED,
                PackageClassification.SYSTEM_UNTOUCHED,
            ):
                items_protected.append(item)
                # Se o operador tentou incluir um pacote imutável em selected_packages ou explicit_auth, avisa explicitamente!
                if pkg.package_name.lower() in explicit_auth or (
                    selected_set is not None and pkg.package_name.lower() in selected_set
                ):
                    warnings.append(
                        f"Bloqueio anti-brick: '{pkg.package_name}' pertence à lista imutável de proteção "
                        "e foi recusado para remoção/desativação."
                    )
                continue

            if item.action == "ALREADY_NEUTRALIZED":
                items_already_neutralized.append(item)
                continue

            if item.action == "DISABLE_DROPPER_SAFE":
                if mode in (CleanMode.DEEP, CleanMode.FACTORY_RESET) and (
                    selected_set is None or pkg.package_name.lower() in selected_set
                ):
                    items_to_disable.append(item)
                else:
                    items_protected.append(item)
                continue

            if item.action == "WARN_FIRMWARE_ONLY":
                items_protected.append(item)
                continue

            if item.action == "KEEP_PRESERVED":
                items_preserved.append(item)
                continue

            # Decisão conforme modo
            if mode == CleanMode.NONE:
                items_preserved.append(
                    CleanActionItem(
                        package_name=item.package_name,
                        classification=item.classification,
                        action="KEEP_PRESERVED",
                        reason="Modo NONE selecionado: nenhuma remoção programada.",
                        apk_path=item.apk_path,
                        removable=False,
                    )
                )
            elif mode == CleanMode.FAST:
                # Modo Rápido: remove apenas terceiros explicitamente selecionados (ou droppers de usuário),
                # preservando os demais apps e dados importantes.
                if selected_set is not None:
                    if pkg.package_name.lower() in selected_set:
                        items_to_remove.append(item)
                    else:
                        items_preserved.append(
                            CleanActionItem(
                                package_name=item.package_name,
                                classification=item.classification,
                                action="KEEP_PRESERVED",
                                reason="Modo Rápido: não selecionado para remoção.",
                                apk_path=item.apk_path,
                                removable=True,
                            )
                        )
                elif item.classification == PackageClassification.SUSPICIOUS_DROPPER:
                    items_to_remove.append(item)
                else:
                    items_preserved.append(
                        CleanActionItem(
                            package_name=item.package_name,
                            classification=item.classification,
                            action="KEEP_PRESERVED",
                            reason="Modo Rápido: aplicativo de terceiro preservado (selecione explicitamente para remover).",
                            apk_path=item.apk_path,
                            removable=True,
                        )
                    )
            elif mode == CleanMode.DEEP:
                # Modo Profundo: inclui todos os terceiros elegíveis (ou o subconjunto revisado pelo técnico),
                # exceto protegidos e preservados sem autorização.
                if selected_set is None or pkg.package_name.lower() in selected_set:
                    items_to_remove.append(item)
                else:
                    items_preserved.append(
                        CleanActionItem(
                            package_name=item.package_name,
                            classification=item.classification,
                            action="KEEP_PRESERVED",
                            reason="Desmarcado pelo técnico na revisão do Modo Profundo.",
                            apk_path=item.apk_path,
                            removable=True,
                        )
                    )
            elif mode == CleanMode.FACTORY_RESET:
                # Reset de fábrica apaga tudo via fluxo oficial do Android (não remove pacote por pacote).
                items_preserved.append(
                    CleanActionItem(
                        package_name=item.package_name,
                        classification=item.classification,
                        action="KEEP_PRESERVED",
                        reason="Será removido pelo reset oficial de fábrica do Android (backup de inventário será salvo).",
                        apk_path=item.apk_path,
                        removable=False,
                    )
                )

        safe_optimizations: list[dict[str, str]] = []
        cache_actions: list[str] = []
        post_reset_guide: list[str] = []
        requires_factory_confirm = False

        if mode in (CleanMode.FAST, CleanMode.DEEP):
            safe_optimizations = [dict(opt) for opt in SAFE_WIFI_OPTIMIZATIONS]
            cache_actions = [
                "pm trim-caches (liberação segura de caches acessíveis sem root)",
                "Remoção de APKs temporários órfãos em /data/local/tmp/*.apk e /sdcard/Download/*.apk (se acessíveis)",
            ]
        elif mode == CleanMode.FACTORY_RESET:
            warnings.extend(FACTORY_RESET_EXPLICIT_WARNINGS)
            post_reset_guide = list(POST_RESET_RESUME_GUIDE)
            requires_factory_confirm = True

        honest_guidance = (
            "Recomendação honesta: suspeita de malware/dropper em firmware (/system ou /vendor). "
            "Restaure o firmware oficial do fabricante ou substitua o dispositivo antes de entregar ao cliente."
            if diagnostics.suspected_firmware_compromise
            else "Firmware sem indícios conhecidos de dropper na partição /system (análise não substitui auditoria binária de fábrica)."
        )

        if items_to_disable:
            warnings.append(
                f"Neutralização segura reversível preparada para {len(items_to_disable)} dropper(s) de firmware "
                "via pm disable-user --user 0 + pm clear (sem root, sem escrita em /system, sem risco de brick)."
            )

        approval_hash = compute_preview_approval_hash(
            mode=mode,
            device_serial=diagnostics.serial,
            packages_to_remove=[i.package_name for i in items_to_remove],
            packages_to_disable=[i.package_name for i in items_to_disable],
        )

        return CleanPreview(
            mode=mode,
            device_serial=diagnostics.serial,
            generated_at=now_iso,
            approval_hash=approval_hash,
            items_to_remove=items_to_remove,
            items_to_disable=items_to_disable,
            items_already_neutralized=items_already_neutralized,
            items_protected=items_protected,
            items_preserved=items_preserved,
            suspicious_items=suspicious_items,
            safe_optimizations=safe_optimizations,
            cache_cleanup_actions=cache_actions,
            explicit_warnings=warnings,
            firmware_compromise_detected=diagnostics.suspected_firmware_compromise,
            honest_recovery_guidance=honest_guidance,
            requires_factory_reset_confirmation=requires_factory_confirm,
            post_reset_resume_guide=post_reset_guide,
        )

    def execute(
        self,
        diagnostics: DeviceDiagnostics,
        preview: CleanPreview,
        *,
        approved: bool,
        approval_hash: str | None = None,
        confirm_factory_reset_data_loss: bool = False,
        backup_dir: Path | str | None = None,
        protected_extra_packages: Iterable[str] | None = None,
    ) -> CleanExecutionResult:
        """Executa o plano do NewLauncher Clean após validação estrita de aprovação e anti-brick."""
        if preview.mode == CleanMode.NONE:
            before = self.measure_metrics(diagnostics.serial)
            return CleanExecutionResult(
                mode=CleanMode.NONE,
                executed=False,
                approval_hash=preview.approval_hash,
                before_metrics=before,
                after_metrics=before,
                deltas=self._compute_deltas(before, before),
                warnings=["Limpeza ignorada (CleanMode.NONE)."],
            )

        if not approved:
            raise CleanApprovalRequiredError(
                "Aprovação explícita obrigatória: apresente o preview das exclusões ao técnico/cliente antes de executar."
            )

        if approval_hash is not None and approval_hash != preview.approval_hash:
            raise CleanApprovalRequiredError(
                "Hash de aprovação divergente do preview gerado. Gere e aprove novamente a lista de exclusões."
            )

        # Medição real ANTES
        before_metrics = self.measure_metrics(diagnostics.serial)
        extra_protected = {p.strip().lower() for p in (protected_extra_packages or ()) if p and p.strip()}

        # MODO INSTALAÇÃO DO ZERO (FACTORY_RESET)
        if preview.mode == CleanMode.FACTORY_RESET:
            if not confirm_factory_reset_data_loss:
                raise CleanApprovalRequiredError(
                    "Modo Instalação do Zero exige confirmação explícita de perda de dados, contas, Wi-Fi e sessão ADB "
                    "(confirm_factory_reset_data_loss=True)."
                )
            backup_path = self._save_pre_reset_inventory_backup(diagnostics, before_metrics, backup_dir)
            # Abre a tela oficial de Redefinição de Fábrica do Android (sem root e sem presumir sobrevivência da sessão ADB)
            open_res = self.adb.shell(
                diagnostics.serial,
                "am start -a android.settings.PRIVACY_SETTINGS",
                timeout=10.0,
            )
            warnings = list(preview.explicit_warnings)
            if not open_res.ok:
                self.adb.shell(diagnostics.serial, "am start -a android.settings.SETTINGS", timeout=10.0)
                warnings.append(
                    "Não foi possível abrir diretamente PRIVACY_SETTINGS; abra Configurações -> Sistema -> Redefinir na TV."
                )
            warnings.append(
                "A sessão ADB será perdida ao confirmar a redefinição na TV. Siga o guia de retomada pós-reset."
            )
            return CleanExecutionResult(
                mode=CleanMode.FACTORY_RESET,
                executed=True,
                approval_hash=preview.approval_hash,
                before_metrics=before_metrics,
                after_metrics=None,  # Sessão ADB não sobrevive ao reset!
                inventory_backup_path=str(backup_path),
                factory_reset_triggered=True,
                session_expected_to_survive=False,
                post_reset_resume_guide=list(POST_RESET_RESUME_GUIDE),
                warnings=warnings,
                deltas={},
            )

        # MODOS FAST E DEEP — revalida barreira imutável pacote por pacote antes de cada uninstall/disable
        removed: list[str] = []
        failed: list[dict[str, str]] = []
        blocked: list[dict[str, str]] = []
        disabled_droppers: list[str] = []
        failed_disables: list[dict[str, str]] = []
        blocked_disables: list[dict[str, str]] = []
        sys_pkg_set = {p.package_name.lower() for p in diagnostics.packages if p.is_system}

        for item in preview.items_to_remove:
            pkg_name = validate_android_package_name(item.package_name)
            is_imm, reason = is_immutable_firmware_package(
                pkg_name,
                is_system=pkg_name.lower() in sys_pkg_set,
                current_launcher_package=diagnostics.current_launcher_package,
                protected_extra_packages=extra_protected,
                policy=self.policy,
            )
            if is_imm:
                blocked.append({"package": pkg_name, "reason": reason})
                continue

            ok, out = self.adb.uninstall_package(diagnostics.serial, pkg_name)
            if ok:
                removed.append(pkg_name)
            else:
                failed.append({"package": pkg_name, "error": out})

        # Neutralização segura reversível de droppers de firmware (sem root, sem tocar em /system)
        for item in preview.items_to_disable:
            pkg_name = validate_android_package_name(item.package_name)
            is_imm, reason = is_immutable_firmware_package(
                pkg_name,
                is_system=pkg_name.lower() in sys_pkg_set,
                current_launcher_package=diagnostics.current_launcher_package,
                protected_extra_packages=extra_protected,
                policy=self.policy,
            )
            if is_imm:
                blocked_disables.append({"package": pkg_name, "reason": reason})
                continue

            ok, out = self.adb.disable_package_for_user(
                diagnostics.serial,
                pkg_name,
                is_system=pkg_name.lower() in sys_pkg_set,
                current_launcher_package=diagnostics.current_launcher_package,
            )
            if ok:
                disabled_droppers.append(pkg_name)
            else:
                failed_disables.append({"package": pkg_name, "error": out})

        # Limpeza segura de caches e APKs temporários acessíveis (sem root)
        cache_applied: list[str] = []
        trim_res = self.adb.shell(diagnostics.serial, "pm trim-caches 1024M", timeout=20.0)
        if trim_res.ok:
            cache_applied.append("pm trim-caches 1024M executado com sucesso.")
        else:
            cache_applied.append(f"pm trim-caches indisponível nesta ROM ({trim_res.combined_output[:120]}).")

        tmp_res = self.adb.shell(
            diagnostics.serial,
            "rm -f /data/local/tmp/*.apk /sdcard/Download/*.apk 2>/dev/null || true",
            timeout=10.0,
        )
        if tmp_res.ok:
            cache_applied.append("Limpeza de APKs temporários órfãos em /data/local/tmp e /sdcard/Download concluída.")

        # Otimizações seguras não-root (wifi_sleep_policy e wifi_scan_always_enabled)
        optimizations_applied: list[dict[str, str]] = []
        for opt in preview.safe_optimizations:
            ns = opt["namespace"]
            key = opt["key"]
            val = opt["value"]
            res = self.adb.shell(
                diagnostics.serial,
                f"settings put {shell_quote(ns)} {shell_quote(key)} {shell_quote(val)}",
                timeout=8.0,
            )
            optimizations_applied.append(
                {
                    "key": f"{ns}.{key}",
                    "value": val,
                    "status": "APPLIED" if res.ok else "UNSUPPORTED",
                    "description": opt.get("description", ""),
                }
            )

        # Medição real DEPOIS
        after_metrics = self.measure_metrics(diagnostics.serial)
        deltas = self._compute_deltas(before_metrics, after_metrics)

        exec_warnings = list(preview.explicit_warnings)
        if disabled_droppers:
            exec_warnings.append(
                f"Neutralização segura concluída: {len(disabled_droppers)} dropper(s) de firmware "
                "foram congelados/neutralizados sem brick via pm disable-user --user 0 + pm clear "
                "(reversível via pm enable; arquivos em /system permanecem inativos sem root)."
            )

        return CleanExecutionResult(
            mode=preview.mode,
            executed=True,
            approval_hash=preview.approval_hash,
            before_metrics=before_metrics,
            after_metrics=after_metrics,
            removed_packages=removed,
            failed_removals=failed,
            blocked_removals=blocked,
            disabled_droppers=disabled_droppers,
            failed_disables=failed_disables,
            blocked_disables=blocked_disables,
            optimizations_applied=optimizations_applied,
            cache_actions_applied=cache_applied,
            session_expected_to_survive=True,
            warnings=exec_warnings,
            deltas=deltas,
        )

    @staticmethod
    def _compute_deltas(before: CleanMetrics, after: CleanMetrics) -> dict[str, int | float]:
        return {
            "freed_storage_mb": after.data_free_mb - before.data_free_mb,
            "third_party_packages_delta": after.third_party_packages_count - before.third_party_packages_count,
            "active_processes_delta": after.active_processes_count - before.active_processes_count,
            "load_avg_1m_delta": round(after.load_avg_1m - before.load_avg_1m, 2),
            "mem_available_delta_mb": after.mem_available_mb - before.mem_available_mb,
        }

    @staticmethod
    def _save_pre_reset_inventory_backup(
        diagnostics: DeviceDiagnostics,
        before_metrics: CleanMetrics,
        backup_dir: Path | str | None,
    ) -> Path:
        target_dir = Path(backup_dir) if backup_dir else Path.cwd() / "backups"
        target_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        safe_serial = re.sub(r"[^A-Za-z0-9._-]+", "_", diagnostics.serial)
        path = target_dir / f"pre_reset_inventory_{safe_serial}_{stamp}.json"
        payload = {
            "backup_type": "NEWLAUNCHER_CLEAN_PRE_FACTORY_RESET_INVENTORY",
            "created_at": datetime.now(timezone.utc).isoformat(),
            "device": diagnostics.to_dict(),
            "before_metrics": before_metrics.to_dict(),
            "post_reset_resume_guide": list(POST_RESET_RESUME_GUIDE),
        }
        path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        return path
