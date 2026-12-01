"""Testes do workflow de 15 etapas, persistência/retomada de job_state.json e relatórios HTML/JSON."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from newlauncher_installer.adb_client import AdbClient, CommandResult
from newlauncher_installer.models import CleanMode, JobStatus, StepStatus
from newlauncher_installer.workflow import InstallationConfig, InstallationWorkflow, JobState


class FakeWorkflowAdb(AdbClient):
    """Fake ADB auditável com suporte a injeção de falha controlada em etapa específica."""

    def __init__(self, *, fail_install_substring: str = "") -> None:
        self.fail_install_substring = fail_install_substring
        self.commands: list[list[str]] = []
        self.getprop_calls = 0
        super().__init__(adb_path="adb.exe", runner=self._fake_run)

    def _fake_run(self, cmd: list[str], timeout: float = 30.0) -> CommandResult:
        self.commands.append(list(cmd))
        joined = " ".join(cmd)

        if "connect" in cmd:
            return CommandResult(cmd, 0, f"connected to {cmd[-1]}\n", "")
        if "devices" in cmd:
            return CommandResult(cmd, 0, "List of devices attached\n192.168.15.7:5555\tdevice\n", "")
        if "install" in cmd and "shell" not in cmd:
            apk_arg = cmd[-1]
            if self.fail_install_substring and self.fail_install_substring in apk_arg:
                return CommandResult(cmd, 1, "", "INSTALL_FAILED_INSUFFICIENT_STORAGE")
            return CommandResult(cmd, 0, "Success\n", "")
        if "uninstall" in cmd and "shell" not in cmd:
            return CommandResult(cmd, 0, "Success\n", "")
        if "getprop" in joined and "service.adb.tcp.port" not in joined:
            self.getprop_calls += 1
            return CommandResult(
                cmd,
                0,
                "[ro.product.model]: [MXQ Pro 5G 8GB/128GB]\n"
                "[ro.product.manufacturer]: [Rockchip]\n"
                "[ro.build.version.release]: [13]\n"
                "[ro.build.version.sdk]: [25]\n"
                "[ro.build.type]: [userdebug]\n"
                "[ro.adb.secure]: [0]\n"
                "[ro.product.cpu.abi]: [armeabi-v7a]\n",
                "",
            )
        if "cat /proc/meminfo" in joined:
            return CommandResult(cmd, 0, "MemTotal: 985412 kB\nMemAvailable: 350000 kB\n", "")
        if "cat /proc/cpuinfo" in joined:
            return CommandResult(cmd, 0, "processor : 0\nprocessor : 1\nHardware : Rockchip RK3229\n", "")
        if "df -k /data" in joined:
            return CommandResult(cmd, 0, "Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/data 5242880 3145728 2097152 60% /data\n", "")
        if "wm size" in joined:
            return CommandResult(cmd, 0, "Physical size: 1280x720\n", "")
        if "wm density" in joined:
            return CommandResult(cmd, 0, "Physical density: 160\n", "")
        if "ip -o -4 addr show" in joined:
            return CommandResult(cmd, 0, "2: eth0 inet 192.168.15.7/24 scope global eth0\n", "")
        if "pm list packages -f" in joined:
            return CommandResult(
                cmd,
                0,
                "package:/system/priv-app/VpnDialogs/VpnDialogs.apk=com.android.vpndialogs\n"
                "package:/data/app/junk/base.apk=com.bloat.junk\n",
                "",
            )
        if "pm list packages -s" in joined:
            return CommandResult(cmd, 0, "package:com.android.vpndialogs\n", "")
        if "pm list packages -3" in joined:
            return CommandResult(cmd, 0, "package:com.bloat.junk\n", "")
        if "resolve-activity" in joined:
            return CommandResult(cmd, 0, "com.droidlogic.mboxlauncher/.Launcher\n", "")
        if "ps -A" in joined:
            return CommandResult(cmd, 0, "USER PID NAME\nu0 1 init\nu0 2 launcher\n", "")
        if "cat /proc/loadavg" in joined:
            return CommandResult(cmd, 0, "0.60 0.50 0.45 1/120 500\n", "")
        if "echo NEWLAUNCHER_READY" in joined:
            return CommandResult(cmd, 0, "NEWLAUNCHER_READY\n", "")
        if "pm path" in joined:
            return CommandResult(cmd, 0, "package:/data/app/app/base.apk\n", "")
        if "ping -c 1" in joined:
            return CommandResult(cmd, 0, "1 packets transmitted, 1 received, 0% packet loss\n", "")
        if "ip route" in joined:
            return CommandResult(cmd, 0, "default via 192.168.15.1 dev eth0\n", "")
        if "pidof" in joined:
            return CommandResult(cmd, 0, "2450\n", "")
        return CommandResult(cmd, 0, "Success\n", "")


class TestWorkflowAndReports(unittest.TestCase):
    def test_failure_persistence_and_automatic_resume_plus_html_json_reports(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            nl_apk = tmp_dir / "newlauncher_tv.apk"
            tv_apk = tmp_dir / "unitv_commercial.apk"
            nl_apk.write_bytes(b"PK\x03\x04newlauncher-tv")
            tv_apk.write_bytes(b"PK\x03\x04unitv-tv")
            state_path = tmp_dir / "job_state.json"

            # 1ª Execução: falha simulada na etapa 6 (instalação do APK TV comercial)
            adb_fail = FakeWorkflowAdb(fail_install_substring="unitv_commercial.apk")
            wf_fail = InstallationWorkflow(adb_fail)
            cfg = InstallationConfig(
                target_address="192.168.15.7",
                clean_mode=CleanMode.FAST,
                clean_approved=True,
                selected_clean_packages=["com.bloat.junk"],
                newlauncher_apk_path=str(nl_apk),
                tv_app_apk_path=str(tv_apk),
                tv_app_package="com.global.unitviptv",
                profile_id="prof-whitelabel-1",
                api_base_url="http://127.0.0.1:3000",
                enrollment_token="enr_token_super_secreto_998877",
                close_network_adb_on_finish=True,
                state_file_path=str(state_path),
                report_output_dir=str(tmp_dir),
            )
            failed_state = wf_fail.run(cfg)

            self.assertEqual(failed_state.status, JobStatus.FAILED)
            self.assertTrue(state_path.is_file())
            self.assertEqual(failed_state.steps[4].status, StepStatus.COMPLETED)  # Etapa 5 concluída
            self.assertEqual(failed_state.steps[5].status, StepStatus.FAILED)     # Etapa 6 falhou
            self.assertEqual(failed_state.steps[6].status, StepStatus.PENDING)    # Etapa 7 pendente
            # Token sensível não deve vazar em texto puro no job_state.json!
            raw_state_text = state_path.read_text(encoding="utf-8")
            self.assertNotIn("enr_token_super_secreto_998877", raw_state_text)

            # 2ª Execução (Retomada): agora instalação do APK TV comercial funciona!
            adb_ok = FakeWorkflowAdb(fail_install_substring="")
            progress_events: list[int] = []
            wf_resume = InstallationWorkflow(
                adb_ok,
                on_progress=lambda pct, _i, _t, _s: progress_events.append(pct),
            )
            cfg.enrollment_token = "enr_token_super_secreto_998877"
            resumed_state = wf_resume.resume(state_path, override_config=cfg)

            self.assertEqual(resumed_state.status, JobStatus.COMPLETED)
            self.assertEqual(resumed_state.progress_percent, 100)
            self.assertEqual(len(resumed_state.steps), 15)
            # Etapas 1..5 foram PULADAS (diagnose_device não foi reexecutado na etapa 1; só carregado sob demanda se necessário)
            self.assertEqual(resumed_state.steps[0].status, StepStatus.COMPLETED)
            self.assertEqual(resumed_state.steps[5].status, StepStatus.COMPLETED)
            self.assertEqual(resumed_state.steps[7].key, "auto_enroll_device")
            self.assertEqual(resumed_state.steps[7].status, StepStatus.COMPLETED)
            self.assertTrue(resumed_state.enrollment_info.get("no_manual_code_entry"))
            self.assertEqual(resumed_state.enrollment_info.get("intent_action"), "com.newlauncher.tv.action.ENROLL")
            self.assertEqual(resumed_state.enrollment_info.get("dispatch_method"), "am_start")
            joined_cmds = "\n".join(" ".join(c) for c in adb_ok.commands)
            self.assertIn("com.newlauncher.tv.action.ENROLL", joined_cmds)
            self.assertIn("--es server_url http://127.0.0.1:3000", joined_cmds)
            self.assertIn("com.newlauncher.tv/.NewLauncherActivity", joined_cmds)
            # [I-03] Garante que o enrollment_token single-use NÃO é disparado duas vezes simultâneas!
            enroll_dispatches = [c for c in adb_ok.commands if "com.newlauncher.tv.action.ENROLL" in " ".join(c)]
            self.assertEqual(len(enroll_dispatches), 1)
            self.assertTrue(progress_events and progress_events[-1] == 100)

            # Verifica relatórios HTML e JSON gerados na etapa 15
            report_json_path = Path(resumed_state.artifacts["report_json"])
            report_html_path = Path(resumed_state.artifacts["report_html"])
            self.assertTrue(report_json_path.is_file())
            self.assertTrue(report_html_path.is_file())

            report_json = json.loads(report_json_path.read_text(encoding="utf-8"))
            self.assertEqual(report_json["status"], "COMPLETED")
            self.assertEqual(len(report_json["steps"]), 15)

            report_html = report_html_path.read_text(encoding="utf-8")
            self.assertIn("NewLauncher Installer v3.0.1", report_html)
            self.assertIn("SPOOF_ANDROID_VERSION", report_html)
            self.assertIn("NewLauncher Clean", report_html)
            self.assertIn("Cadastro automático sem código na TV", report_html)

            # Garante que job_state recarregado preserva 100% da integridade
            reloaded = JobState.load(state_path)
            self.assertEqual(reloaded.status, JobStatus.COMPLETED)

    def test_html_report_escapes_untrusted_device_fields(self) -> None:
        from newlauncher_installer.report_generator import render_html_report

        html_out = render_html_report(
            {
                "job_id": "nl-xss-test",
                "status": "COMPLETED",
                "progress_percent": 100,
                "device_diagnostics": {
                    "model": "<script>alert('xss')</script>MXQ",
                    "manufacturer": "Rockchip & Co",
                },
                "steps": [],
            }
        )
        self.assertNotIn("<script>alert", html_out)
        self.assertIn("&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;MXQ", html_out)

    def test_i02_and_i03_workflow_shell_quoting_and_fallback_broadcast(self) -> None:
        """Valida escape shlex.quote no workflow, rejeição de tv_app_package malicioso e fallback broadcast."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            # 1. tv_app_package malicioso falha na etapa 6 sem executar shell inseguro
            adb_bad = FakeWorkflowAdb()
            wf_bad = InstallationWorkflow(adb_bad)
            cfg_bad = InstallationConfig(
                target_address="192.168.15.7",
                clean_mode=CleanMode.NONE,
                tv_app_package="com.evil;reboot",
                report_output_dir=str(tmp_dir),
            )
            st_bad = wf_bad.run(cfg_bad)
            self.assertEqual(st_bad.status, JobStatus.FAILED)
            self.assertEqual(st_bad.steps[5].status, StepStatus.FAILED)
            self.assertFalse(any("com.evil;reboot" in " ".join(c) for c in adb_bad.commands))

            # 2. Fallback para am broadcast SOMENTE se am start falhar + shlex.quote em profile_id/token com apóstrofo
            class StartFailsAdb(FakeWorkflowAdb):
                def _fake_run(self, cmd: list[str], timeout: float = 30.0) -> CommandResult:
                    joined = " ".join(cmd)
                    if "am start -a com.newlauncher.tv.action.ENROLL" in joined:
                        self.commands.append(list(cmd))
                        return CommandResult(cmd, 1, "", "Error: Activity not started")
                    return super()._fake_run(cmd, timeout=timeout)

            adb_fb = StartFailsAdb()
            wf_fb = InstallationWorkflow(adb_fb)
            cfg_fb = InstallationConfig(
                target_address="192.168.15.7",
                clean_mode=CleanMode.NONE,
                profile_id="prof'injection;id",
                api_base_url="http://127.0.0.1:3333",
                enrollment_token="tok'abc;id",
                report_output_dir=str(tmp_dir / "fb"),
            )
            st_fb = wf_fb.run(cfg_fb)
            self.assertEqual(st_fb.status, JobStatus.COMPLETED)
            self.assertEqual(st_fb.enrollment_info.get("dispatch_method"), "am_broadcast_fallback")
            # Confirma que os argumentos com apóstrofo foram escapados via shlex.quote
            all_cmds = "\n".join(" ".join(c) for c in adb_fb.commands)
            self.assertIn("--es server_url http://127.0.0.1:3333", all_cmds)
            self.assertIn("'prof'\"'\"'injection;id'", all_cmds)
            self.assertIn("'tok'\"'\"'abc;id'", all_cmds)

    def test_v21_device_owner_workflow_success_fallback_and_html_report_xss_safety(self) -> None:
        """Valida Device Owner v2.1 no workflow (sucesso + fallback sem travar + HTML escapado)."""
        from newlauncher_installer.report_generator import render_html_report

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            nl_apk = tmp_dir / "newlauncher_tv.apk"
            nl_apk.write_bytes(b"PK\x03\x04newlauncher-tv-v2.1")

            # Cenário 1: Device Owner concedido com sucesso
            class DeviceOwnerOkAdb(FakeWorkflowAdb):
                def _fake_run(self, cmd: list[str], timeout: float = 30.0) -> CommandResult:
                    if "dpm set-device-owner" in " ".join(cmd):
                        self.commands.append(list(cmd))
                        return CommandResult(cmd, 0, "Success: Device owner set to package com.newlauncher.tv\n", "")
                    return super()._fake_run(cmd, timeout=timeout)

            state_ok = InstallationWorkflow(DeviceOwnerOkAdb()).run(
                InstallationConfig(
                    target_address="192.168.15.7",
                    clean_mode=CleanMode.NONE,
                    newlauncher_apk_path=str(nl_apk),
                    report_output_dir=str(tmp_dir / "do_ok"),
                )
            )
            self.assertEqual(state_ok.status, JobStatus.COMPLETED)
            self.assertTrue(state_ok.device_owner_granted)
            self.assertIn("limpeza silenciosa", state_ok.device_owner_note.lower())
            reloaded_ok = JobState.load(state_ok.artifacts["state_file"])
            self.assertTrue(reloaded_ok.device_owner_granted)
            html_ok = Path(state_ok.artifacts["report_html"]).read_text(encoding="utf-8")
            self.assertIn("Device Owner (Limpeza Silenciosa)", html_ok)
            self.assertIn("Ativo (1 clique sem popups)", html_ok)

            # Cenário 2: Aparelho com contas Google -> fallback limpo sem travar instalação!
            class DeviceOwnerAccountsAdb(FakeWorkflowAdb):
                def _fake_run(self, cmd: list[str], timeout: float = 30.0) -> CommandResult:
                    if "dpm set-device-owner" in " ".join(cmd):
                        self.commands.append(list(cmd))
                        return CommandResult(
                            cmd,
                            1,
                            "",
                            "java.lang.IllegalStateException: Not allowed to set the device owner because there are already some accounts on the device",
                        )
                    return super()._fake_run(cmd, timeout=timeout)

            state_fb = InstallationWorkflow(DeviceOwnerAccountsAdb()).run(
                InstallationConfig(
                    target_address="192.168.15.7",
                    clean_mode=CleanMode.NONE,
                    newlauncher_apk_path=str(nl_apk),
                    report_output_dir=str(tmp_dir / "do_fb"),
                )
            )
            self.assertEqual(state_fb.status, JobStatus.COMPLETED)
            self.assertEqual(state_fb.progress_percent, 100)
            self.assertFalse(state_fb.device_owner_granted)
            self.assertIn("fallback guiado", state_fb.device_owner_note.lower())
            html_fb = Path(state_fb.artifacts["report_html"]).read_text(encoding="utf-8")
            self.assertIn("Fallback guiado", html_fb)

            # Cenário 3: Garante escape XSS em device_owner_note no HTML
            xss_html = render_html_report(
                {
                    "job_id": "nl-do-xss",
                    "status": "COMPLETED",
                    "progress_percent": 100,
                    "device_owner_granted": False,
                    "device_owner_note": "<img src=x onerror=alert('xss')> conta existente",
                    "steps": [],
                }
            )
            self.assertNotIn("<img src=x", xss_html)
            self.assertIn("&lt;img src=x onerror=alert(&#x27;xss&#x27;)&gt;", xss_html)

    def test_v433_post_install_hardening_parasites_timezone_and_permission_denied_resilience(self) -> None:
        """Valida limpeza best-effort pós-instalação dos 9 parasitas Rockchip + fuso America/Bahia (nunca falha)."""
        from newlauncher_installer.workflow import FACTORY_PARASITE_PACKAGES_V433, SAFE_BRAZIL_TIMEZONE

        expected_parasites = {
            "com.uv.droid.uota",
            "com.uv.droid.uotaback",
            "com.abupdate.fota_demo_iot",
            "com.charon.rocketfly",
            "com.simple.appstore.flymarket",
            "cm.aptoide.pt",
            "com.waxrain.airplaydmr",
            "com.rockchips.mediacenter",
            "com.rockchips.dlna",
        }
        self.assertEqual(set(FACTORY_PARASITE_PACKAGES_V433), expected_parasites)
        self.assertEqual(SAFE_BRAZIL_TIMEZONE, "America/Bahia")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            nl_apk = tmp_dir / "newlauncher_tv.apk"
            nl_apk.write_bytes(b"PK\x03\x04newlauncher-tv-v4.3.3")

            # Cenário 1: Sucesso total (disable + uninstall + setprop timezone)
            adb_ok = FakeWorkflowAdb()
            st_ok = InstallationWorkflow(adb_ok).run(
                InstallationConfig(
                    target_address="192.168.15.7",
                    clean_mode=CleanMode.NONE,
                    newlauncher_apk_path=str(nl_apk),
                    report_output_dir=str(tmp_dir / "ok"),
                )
            )
            self.assertEqual(st_ok.status, JobStatus.COMPLETED)
            hardening_ok = st_ok.steps[4].details.get("post_install_hardening", {})
            self.assertTrue(hardening_ok.get("enabled"))
            self.assertTrue(hardening_ok.get("timezone_applied"))
            self.assertEqual(hardening_ok.get("timezone"), "America/Bahia")
            self.assertEqual(len(hardening_ok.get("neutralized_parasites", [])), 9)
            cmds_ok = "\n".join(" ".join(c) for c in adb_ok.commands)
            for pkg in expected_parasites:
                self.assertIn(f"pm disable-user --user 0 {pkg}", cmds_ok)
                self.assertIn(f"pm uninstall --user 0 {pkg}", cmds_ok)
            self.assertIn("setprop persist.sys.timezone America/Bahia", cmds_ok)

            # Cenário 2: Permissão negada em TUDO (disable, uninstall, setprop) -> workflow NUNCA falha!
            class PermissionDeniedHardeningAdb(FakeWorkflowAdb):
                def _fake_run(self, cmd: list[str], timeout: float = 30.0) -> CommandResult:
                    joined = " ".join(cmd)
                    if "pm disable-user --user 0" in joined or "pm uninstall --user 0" in joined:
                        self.commands.append(list(cmd))
                        return CommandResult(cmd, 1, "", "SecurityException: Permission denied")
                    if "setprop persist.sys.timezone" in joined:
                        self.commands.append(list(cmd))
                        return CommandResult(cmd, 1, "", "setprop: failed to set property 'persist.sys.timezone'")
                    return super()._fake_run(cmd, timeout=timeout)

            st_denied = InstallationWorkflow(PermissionDeniedHardeningAdb()).run(
                InstallationConfig(
                    target_address="192.168.15.7",
                    clean_mode=CleanMode.NONE,
                    newlauncher_apk_path=str(nl_apk),
                    report_output_dir=str(tmp_dir / "denied"),
                )
            )
            self.assertEqual(st_denied.status, JobStatus.COMPLETED)
            self.assertEqual(st_denied.progress_percent, 100)
            hardening_denied = st_denied.steps[4].details.get("post_install_hardening", {})
            self.assertFalse(hardening_denied.get("timezone_applied"))
            self.assertEqual(hardening_denied.get("neutralized_parasites"), [])
            self.assertEqual(len(hardening_denied.get("skipped_or_failed_parasites", [])), 9)

            # Cenário 3: Opcional desabilitado (apply_post_install_hardening=False) -> não dispara comandos
            adb_off = FakeWorkflowAdb()
            st_off = InstallationWorkflow(adb_off).run(
                InstallationConfig(
                    target_address="192.168.15.7",
                    clean_mode=CleanMode.NONE,
                    newlauncher_apk_path=str(nl_apk),
                    apply_post_install_hardening=False,
                    report_output_dir=str(tmp_dir / "off"),
                )
            )
            self.assertEqual(st_off.status, JobStatus.COMPLETED)
            cmds_off = "\n".join(" ".join(c) for c in adb_off.commands)
            self.assertNotIn("setprop persist.sys.timezone", cmds_off)
            self.assertNotIn("com.charon.rocketfly", cmds_off)


if __name__ == "__main__":
    unittest.main()
