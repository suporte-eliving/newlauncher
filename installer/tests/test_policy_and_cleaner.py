"""Testes da Lista Imutável Anti-Brick e do módulo NewLauncher Clean (3 modos + antes/depois)."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from newlauncher_installer.adb_client import AdbClient, AdbSecurityError, CommandResult
from newlauncher_installer.cleaner import CleanApprovalRequiredError, NewLauncherCleaner
from newlauncher_installer.models import (
    CleanActionItem,
    CleanMode,
    DeviceDiagnostics,
    InstalledPackage,
    PackageClassification,
    SecurityFinding,
)
from newlauncher_installer.policy import is_immutable_firmware_package, load_security_policy


class FakeCleanerAdb(AdbClient):
    """Simula respostas ADB reais de métricas ANTES/DEPOIS e comandos do Clean."""

    def __init__(self) -> None:
        self.commands: list[list[str]] = []
        self.uninstalled: list[str] = []
        self.measure_call = 0
        super().__init__(adb_path="adb.exe", runner=self._fake_run)

    def _fake_run(self, cmd: list[str], timeout: float = 30.0) -> CommandResult:
        self.commands.append(list(cmd))
        joined = " ".join(cmd)

        if "uninstall" in cmd and "shell" not in cmd:
            pkg = cmd[-1]
            self.uninstalled.append(pkg)
            return CommandResult(cmd, 0, "Success\n", "")

        if "df -k /data" in joined:
            self.measure_call += 1
            if self.measure_call == 1:
                # ANTES: 5242880 KB total (~5120 MB), 1048576 KB livre (~1024 MB)
                out = "Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/block/data 5242880 4194304 1048576 80% /data\n"
            else:
                # DEPOIS: +400 MB livres
                out = "Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/block/data 5242880 3784704 1458176 72% /data\n"
            return CommandResult(cmd, 0, out, "")

        if "pm list packages -3" in joined:
            if self.measure_call <= 1:
                out = (
                    "package:com.google.android.youtube.tv\n"
                    "package:com.netflix.ninja\n"
                    "package:com.bloat.junkapp\n"
                    "package:com.android.system.update\n"
                )
            else:
                out = "package:com.google.android.youtube.tv\npackage:com.netflix.ninja\n"
            return CommandResult(cmd, 0, out, "")

        if "ps -A" in joined:
            count = 95 if self.measure_call <= 1 else 78
            lines = ["USER PID PPID VSZ RSS WCHAN ADDR S NAME"] + [f"u0_a1 {i} 1 0 0 0 0 S proc{i}" for i in range(count)]
            return CommandResult(cmd, 0, "\n".join(lines) + "\n", "")

        if "cat /proc/loadavg" in joined:
            val = "2.45 2.10 1.80 3/210 1024\n" if self.measure_call <= 1 else "0.75 1.15 1.40 1/180 1099\n"
            return CommandResult(cmd, 0, val, "")

        if "cat /proc/meminfo" in joined:
            avail = 210000 if self.measure_call <= 1 else 380000
            out = f"MemTotal: 1024000 kB\nMemAvailable: {avail} kB\n"
            return CommandResult(cmd, 0, out, "")

        return CommandResult(cmd, 0, "Success\n", "")


def _build_sample_diagnostics(*, with_firmware_compromise: bool = False) -> DeviceDiagnostics:
    pkgs = [
        InstalledPackage("android", "/system/framework/framework-res.apk", is_system=True, is_third_party=False),
        InstalledPackage("com.android.vpndialogs", "/system/priv-app/VpnDialogs/VpnDialogs.apk", is_system=True),
        InstalledPackage("com.droidlogic.mboxlauncher", "/system/app/MBoxLauncher/MBoxLauncher.apk", is_system=True),
        InstalledPackage("com.android.inputmethod.latin", "/system/app/LatinIME/LatinIME.apk", is_system=True),
        InstalledPackage("com.android.settings", "/system/priv-app/Settings/Settings.apk", is_system=True),
        InstalledPackage("com.android.packageinstaller", "/system/priv-app/PackageInstaller.apk", is_system=True),
        InstalledPackage("com.rockchips.mediacenter", "/system/app/MediaCenter/MediaCenter.apk", is_system=True),
        InstalledPackage("com.newlauncher.tv", "/data/app/com.newlauncher.tv/base.apk", is_system=False, is_third_party=True),
        InstalledPackage("com.google.android.youtube.tv", "/data/app/yt/base.apk", is_system=False, is_third_party=True),
        InstalledPackage("com.netflix.ninja", "/data/app/nf/base.apk", is_system=False, is_third_party=True),
        InstalledPackage("com.bloat.junkapp", "/data/app/junk/base.apk", is_system=False, is_third_party=True),
        InstalledPackage("com.android.system.update", "/data/app/fakeupd/base.apk", is_system=False, is_third_party=True),
    ]
    sec_findings = [
        SecurityFinding(
            code="SUSPICIOUS_USER_DROPPER",
            severity="WARNING",
            title="Dropper usuário",
            detail="Fake updater em /data",
            package_name="com.android.system.update",
            in_system_partition=False,
        )
    ]
    if with_firmware_compromise:
        pkgs.append(
            InstalledPackage("com.adups.fota", "/system/priv-app/AdupsFota/AdupsFota.apk", is_system=True, is_third_party=False)
        )
        sec_findings.append(
            SecurityFinding(
                code="SUSPICIOUS_FIRMWARE_DROPPER",
                severity="CRITICAL",
                title="Dropper em firmware",
                detail="com.adups.fota em /system",
                package_name="com.adups.fota",
                in_system_partition=True,
            )
        )
    return DeviceDiagnostics(
        serial="192.168.15.7:5555",
        local_ip="192.168.15.7",
        model="MXQ Pro",
        manufacturer="Rockchip",
        api_level=25,
        current_launcher="com.droidlogic.mboxlauncher/.Launcher",
        current_launcher_package="com.droidlogic.mboxlauncher",
        packages=pkgs,
        security_findings=sec_findings,
        suspected_firmware_compromise=with_firmware_compromise,
    )


class TestPolicyAndCleaner(unittest.TestCase):
    def test_loads_canonical_security_policy(self) -> None:
        policy = load_security_policy()
        self.assertEqual(policy["rule"], "STRICT_POSITIVE_ALLOWLIST_ONLY")
        self.assertIn("com.android.vpndialogs", policy["firmware_protected_anti_brick_packages"])

    def test_immutable_firmware_protection_never_allows_removal(self) -> None:
        adb = FakeCleanerAdb()
        cleaner = NewLauncherCleaner(adb)
        diag = _build_sample_diagnostics()

        # Mesmo que tentem forçar pacotes críticos em selected_packages e explicitly_authorized_removals
        forced_dangerous = [
            "com.android.vpndialogs",
            "com.droidlogic.mboxlauncher",
            "com.android.inputmethod.latin",
            "com.android.settings",
            "com.android.packageinstaller",
            "com.rockchips.mediacenter",
            "com.newlauncher.tv",
        ]
        preview = cleaner.build_preview(
            diag,
            CleanMode.DEEP,
            selected_packages=forced_dangerous + ["com.bloat.junkapp"],
            explicitly_authorized_removals=forced_dangerous,
        )
        to_remove = {i.package_name for i in preview.items_to_remove}
        for critical in forced_dangerous:
            self.assertNotIn(critical, to_remove, f"Pacote imutável {critical} JAMAIS pode ser removido!")
        self.assertIn("com.bloat.junkapp", to_remove)
        self.assertTrue(any("Bloqueio anti-brick" in w for w in preview.explicit_warnings))

        # Barreira secundária no execute(): mesmo com preview adulterado manualmente, bloqueia!
        preview.items_to_remove.append(
            CleanActionItem(
                package_name="com.android.vpndialogs",
                classification=PackageClassification.THIRD_PARTY_CANDIDATE,
                action="REMOVE",
                reason="injeção simulada",
                removable=True,
            )
        )
        res = cleaner.execute(diag, preview, approved=True)
        self.assertNotIn("com.android.vpndialogs", res.removed_packages)
        self.assertNotIn("com.android.vpndialogs", adb.uninstalled)
        self.assertTrue(any(b["package"] == "com.android.vpndialogs" for b in res.blocked_removals))

    def test_youtube_and_netflix_preserved_without_explicit_authorization(self) -> None:
        adb = FakeCleanerAdb()
        cleaner = NewLauncherCleaner(adb)
        diag = _build_sample_diagnostics()

        preview_default = cleaner.build_preview(diag, CleanMode.DEEP)
        to_remove_default = {i.package_name for i in preview_default.items_to_remove}
        self.assertNotIn("com.google.android.youtube.tv", to_remove_default)
        self.assertNotIn("com.netflix.ninja", to_remove_default)
        self.assertIn("com.bloat.junkapp", to_remove_default)

        # Agora com autorização explícita apenas para Netflix
        preview_auth = cleaner.build_preview(
            diag,
            CleanMode.DEEP,
            explicitly_authorized_removals=["com.netflix.ninja"],
        )
        to_remove_auth = {i.package_name for i in preview_auth.items_to_remove}
        self.assertIn("com.netflix.ninja", to_remove_auth)
        self.assertNotIn("com.google.android.youtube.tv", to_remove_auth)

    def test_deep_mode_requires_approval_and_measures_before_after(self) -> None:
        adb = FakeCleanerAdb()
        cleaner = NewLauncherCleaner(adb)
        diag = _build_sample_diagnostics()

        preview = cleaner.build_preview(diag, CleanMode.DEEP)
        # Sem aprovação -> erro obrigatório
        with self.assertRaises(CleanApprovalRequiredError):
            cleaner.execute(diag, preview, approved=False)

        # Hash divergente -> erro obrigatório
        with self.assertRaises(CleanApprovalRequiredError):
            cleaner.execute(diag, preview, approved=True, approval_hash="0000000000000000")

        # Execução aprovada -> mede antes e depois reais
        res = cleaner.execute(diag, preview, approved=True, approval_hash=preview.approval_hash)
        self.assertTrue(res.executed)
        self.assertIsNotNone(res.before_metrics)
        self.assertIsNotNone(res.after_metrics)
        assert res.before_metrics is not None and res.after_metrics is not None
        self.assertEqual(res.before_metrics.data_free_mb, 1024)
        self.assertEqual(res.after_metrics.data_free_mb, 1424)
        self.assertEqual(res.deltas["freed_storage_mb"], 400)
        self.assertEqual(res.deltas["third_party_packages_delta"], -2)
        self.assertEqual(res.deltas["active_processes_delta"], -17)
        self.assertLess(res.deltas["load_avg_1m_delta"], 0)
        # Verifica otimizações seguras não-root
        opt_keys = {o["key"] for o in res.optimizations_applied}
        self.assertIn("global.wifi_sleep_policy", opt_keys)
        self.assertIn("global.wifi_scan_always_enabled", opt_keys)
        # Confirma ZERO comando root/su
        for cmd in adb.commands:
            self.assertNotIn("root", cmd)
            self.assertNotIn("remount", cmd)

    def test_fast_mode_preserves_unselected_third_party_apps(self) -> None:
        adb = FakeCleanerAdb()
        cleaner = NewLauncherCleaner(adb)
        diag = _build_sample_diagnostics()

        preview = cleaner.build_preview(diag, CleanMode.FAST, selected_packages=["com.bloat.junkapp"])
        to_remove = [i.package_name for i in preview.items_to_remove]
        self.assertEqual(to_remove, ["com.bloat.junkapp"])
        res = cleaner.execute(diag, preview, approved=True)
        self.assertEqual(res.removed_packages, ["com.bloat.junkapp"])
        self.assertTrue(res.session_expected_to_survive)

    def test_factory_reset_mode_warns_backs_up_and_does_not_assume_adb_survives(self) -> None:
        adb = FakeCleanerAdb()
        cleaner = NewLauncherCleaner(adb)
        diag = _build_sample_diagnostics()

        preview = cleaner.build_preview(diag, CleanMode.FACTORY_RESET)
        self.assertTrue(preview.requires_factory_reset_confirmation)
        self.assertTrue(any("ADB" in w for w in preview.explicit_warnings))
        self.assertTrue(any("Wi-Fi" in w for w in preview.explicit_warnings))
        self.assertGreaterEqual(len(preview.post_reset_resume_guide), 4)

        # Sem dupla confirmação -> bloqueia
        with self.assertRaises(CleanApprovalRequiredError):
            cleaner.execute(diag, preview, approved=True, confirm_factory_reset_data_loss=False)

        with tempfile.TemporaryDirectory() as tmp:
            res = cleaner.execute(
                diag,
                preview,
                approved=True,
                confirm_factory_reset_data_loss=True,
                backup_dir=tmp,
            )
            self.assertTrue(res.factory_reset_triggered)
            self.assertFalse(res.session_expected_to_survive)
            self.assertIsNone(res.after_metrics)
            backup_file = Path(res.inventory_backup_path)
            self.assertTrue(backup_file.is_file())
            saved = json.loads(backup_file.read_text(encoding="utf-8"))
            self.assertEqual(saved["backup_type"], "NEWLAUNCHER_CLEAN_PRE_FACTORY_RESET_INVENTORY")

    def test_honest_firmware_compromise_warning_and_zero_root(self) -> None:
        adb = FakeCleanerAdb()
        cleaner = NewLauncherCleaner(adb)
        diag = _build_sample_diagnostics(with_firmware_compromise=True)

        preview = cleaner.build_preview(diag, CleanMode.DEEP)
        self.assertTrue(preview.firmware_compromise_detected)
        self.assertIn("firmware oficial", preview.honest_recovery_guidance.lower())
        to_remove = {i.package_name for i in preview.items_to_remove}
        self.assertNotIn("com.adups.fota", to_remove)

        # Garante bloqueio absoluto de shell com su/sudo
        with self.assertRaises(AdbSecurityError):
            adb.shell("192.168.15.7:5555", "su -c 'rm -rf /system/app/AdupsFota'")

    def test_custom_active_launcher_is_immutable(self) -> None:
        is_imm, _ = is_immutable_firmware_package(
            "com.fabricante.tvhome",
            is_system=False,
            current_launcher_package="com.fabricante.tvhome",
        )
        self.assertTrue(is_imm)

    def test_real_mxq_firmware_droppers_disable_safe_and_already_neutralized(self) -> None:
        adb = FakeCleanerAdb()
        cleaner = NewLauncherCleaner(adb)
        mxq_droppers = [
            "com.shzhtxcz.txbox",
            "com.shzhtxcz.txcz.test",
            "com.uv.droid.uota",
            "com.uv.droid.uotaback",
            "com.adups.fota",
        ]

        # 1. Droppers ATIVOS (enabled=True) no Modo DEEP -> DISABLE_DROPPER_SAFE (reversível sem root)
        diag_active = _build_sample_diagnostics(with_firmware_compromise=True)
        for pkg in mxq_droppers:
            if pkg != "com.adups.fota":
                diag_active.packages.append(
                    InstalledPackage(
                        pkg,
                        f"/system/priv-app/{pkg}/{pkg}.apk",
                        is_system=True,
                        is_third_party=False,
                        enabled=True,
                    )
                )
                diag_active.security_findings.append(
                    SecurityFinding(
                        code="SUSPICIOUS_FIRMWARE_DROPPER",
                        severity="CRITICAL",
                        title=f"Dropper firmware {pkg}",
                        detail=f"{pkg} em /system",
                        package_name=pkg,
                        in_system_partition=True,
                    )
                )

        preview_deep = cleaner.build_preview(diag_active, CleanMode.DEEP, selected_packages=mxq_droppers)
        to_remove = {i.package_name for i in preview_deep.items_to_remove}
        to_disable = {i.package_name for i in preview_deep.items_to_disable}
        suspicious_map = {i.package_name: i for i in preview_deep.suspicious_items}
        for pkg in mxq_droppers:
            self.assertNotIn(pkg, to_remove)
            self.assertIn(pkg, to_disable)
            self.assertEqual(suspicious_map[pkg].action, "DISABLE_DROPPER_SAFE")
            self.assertFalse(suspicious_map[pkg].removable)

        # Também oferece DISABLE_DROPPER_SAFE no preview de FACTORY_RESET
        preview_fr = cleaner.build_preview(diag_active, CleanMode.FACTORY_RESET, selected_packages=mxq_droppers)
        self.assertEqual({i.package_name for i in preview_fr.items_to_disable}, set(mxq_droppers))

        # Dupla barreira anti-brick no execute(): injeta vpndialogs em items_to_disable -> bloqueia!
        preview_deep.items_to_disable.append(
            CleanActionItem(
                package_name="com.android.vpndialogs",
                classification=PackageClassification.SUSPICIOUS_DROPPER,
                action="DISABLE_DROPPER_SAFE",
                reason="injeção simulada",
                removable=False,
            )
        )
        exec_res = cleaner.execute(diag_active, preview_deep, approved=True)
        self.assertEqual(set(exec_res.disabled_droppers), set(mxq_droppers))
        self.assertTrue(any(b["package"] == "com.android.vpndialogs" for b in exec_res.blocked_disables))
        joined_cmds = "\n".join(" ".join(c) for c in adb.commands)
        for pkg in mxq_droppers:
            self.assertIn(f"pm disable-user --user 0 {pkg}", joined_cmds)
            self.assertIn(f"pm clear {pkg}", joined_cmds)
        self.assertNotIn("pm disable-user --user 0 com.android.vpndialogs", joined_cmds)
        self.assertNotIn("rm -rf /system", joined_cmds)
        self.assertTrue(any("sem brick" in w.lower() for w in exec_res.warnings))

        # 2. Droppers JÁ DESATIVADOS (enabled=False) -> ALREADY_NEUTRALIZED (0 ações pendentes)
        diag_neutralized = _build_sample_diagnostics(with_firmware_compromise=False)
        for pkg in mxq_droppers:
            diag_neutralized.packages.append(
                InstalledPackage(
                    pkg,
                    f"/system/priv-app/{pkg}/{pkg}.apk",
                    is_system=True,
                    is_third_party=False,
                    enabled=False,
                )
            )
        preview_neut = cleaner.build_preview(diag_neutralized, CleanMode.DEEP)
        self.assertEqual({i.package_name for i in preview_neut.items_already_neutralized}, set(mxq_droppers))
        self.assertEqual(preview_neut.items_to_disable, [])
        for item in preview_neut.items_already_neutralized:
            self.assertEqual(item.action, "ALREADY_NEUTRALIZED")


if __name__ == "__main__":
    unittest.main()
