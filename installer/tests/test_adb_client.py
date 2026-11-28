"""Testes do wrapper ADB (descoberta, mDNS, pair Android 11+, bloqueio de IP público)."""

from __future__ import annotations

import unittest
from pathlib import Path

from newlauncher_installer.adb_client import (
    ALLOWED_DEVICE_OWNER_COMPONENT,
    AdbClient,
    AdbSecurityError,
    CommandResult,
    locate_adb_executable,
    shell_quote,
    validate_android_package_name,
    validate_device_owner_component,
    validate_private_target_host,
)


class TestAdbClient(unittest.TestCase):
    def test_blocks_public_ip_for_adb_security(self) -> None:
        for public_target in ("8.8.8.8:5555", "200.150.10.25:5555", "1.1.1.1"):
            with self.assertRaises(AdbSecurityError):
                validate_private_target_host(public_target)

        for private_target in ("192.168.15.7:5555", "10.0.0.15:5555", "172.16.5.9:5555", "127.0.0.1:5555", "R58N123ABC"):
            host, _ = validate_private_target_host(private_target)
            self.assertTrue(bool(host))

    def test_parses_adb_devices_and_mdns_services(self) -> None:
        devices_out = (
            "List of devices attached\n"
            "192.168.15.7:5555      device product:rk322x model:MXQ_Pro device:rk322x\n"
            "R58N999888             unauthorized usb:1-1\n"
        )
        parsed = AdbClient.parse_adb_devices_output(devices_out)
        self.assertEqual(len(parsed), 2)
        self.assertEqual(parsed[0].serial, "192.168.15.7:5555")
        self.assertEqual(parsed[0].transport, "tcpip")
        self.assertEqual(parsed[1].transport, "usb")
        self.assertEqual(parsed[1].state, "unauthorized")

        mdns_out = (
            "List of discovered mdns services\n"
            "adb-XYZ123-abc  _adb-tls-pairing._tcp.  192.168.15.22:37891\n"
            "adb-XYZ123-def  _adb-tls-connect._tcp.  192.168.15.22:41235\n"
        )
        mdns = AdbClient.parse_mdns_output(mdns_out)
        self.assertEqual(len(mdns), 2)
        self.assertTrue(mdns[0].needs_pairing)
        self.assertEqual(mdns[0].transport, "mdns_pair")
        self.assertFalse(mdns[1].needs_pairing)

    def test_pair_android_11_plus_and_safe_network_adb_shutdown(self) -> None:
        calls: list[list[str]] = []

        def fake_runner(cmd: list[str], timeout: float = 30.0) -> CommandResult:
            calls.append(list(cmd))
            joined = " ".join(cmd)
            if "pair" in cmd:
                return CommandResult(cmd, 0, "Successfully paired to 192.168.15.22:37891", "")
            if "getprop service.adb.tcp.port" in joined:
                return CommandResult(cmd, 0, "5555\n", "")
            return CommandResult(cmd, 0, "disconnected 192.168.15.22:5555\n", "")

        adb = AdbClient(adb_path="adb.exe", runner=fake_runner)

        # Código inválido (< 6 dígitos) é rejeitado antes de chamar adb
        ok_bad, _ = adb.pair("192.168.15.22", 37891, "123")
        self.assertFalse(ok_bad)

        ok_pair, msg = adb.pair("192.168.15.22", 37891, "482910")
        self.assertTrue(ok_pair)
        self.assertIn("Successfully paired", msg)

        shutdown = adb.disable_network_adb_safely("192.168.15.22:5555")
        self.assertTrue(shutdown["session_disconnected"])
        self.assertTrue(any("5555" in str(n) for n in shutdown["notes"]))  # type: ignore[union-attr]

    def test_locates_real_local_adb_executable(self) -> None:
        path = locate_adb_executable()
        self.assertTrue(Path(path).is_file())

    def test_i02_shell_injection_and_priv_esc_hardening(self) -> None:
        adb = AdbClient(adb_path="adb.exe", runner=lambda cmd, timeout=30.0: CommandResult(cmd, 0, "Success", ""))

        # Bloqueio de su/sudo em qualquer posição ou caminho absoluto
        for dangerous_cmd in (
            "su -c id",
            "/system/xbin/su -c 'rm -rf /system'",
            "/sbin/su",
            "echo ok; su",
            "echo ok && sudo id",
            "$(su)",
            "`su`",
            "echo ok\nid",
        ):
            with self.assertRaises(AdbSecurityError, msg=f"Deveria bloquear: {dangerous_cmd}"):
                adb.shell("192.168.15.7:5555", dangerous_cmd)

        # Validação estrita de package_name em wrappers de alto nível
        self.assertEqual(validate_android_package_name("com.global.unitviptv"), "com.global.unitviptv")
        for bad_pkg in (
            "com.foo;reboot",
            "com.foo && id",
            "com.foo | cat",
            "com.foo`id`",
            "../etc/passwd",
            "-flag",
            "com.foo bar",
        ):
            with self.assertRaises(AdbSecurityError, msg=f"Deveria rejeitar pacote: {bad_pkg}"):
                adb.uninstall_package("192.168.15.7:5555", bad_pkg)
            with self.assertRaises(AdbSecurityError):
                adb.clear_package_data("192.168.15.7:5555", bad_pkg)
            with self.assertRaises(AdbSecurityError):
                adb.enable_package("192.168.15.7:5555", bad_pkg)

        # shell_quote neutraliza aspas simples/metacaracteres (1 único argumento literal em POSIX sh)
        import shlex

        payload = "tok'; reboot; #"
        quoted = shell_quote(payload)
        self.assertEqual(shlex.split(f"cmd {quoted}"), ["cmd", payload])
        with self.assertRaises(AdbSecurityError):
            shell_quote("linha1\nlinha2")

    def test_try_set_device_owner_success_fallback_and_injection_rejection(self) -> None:
        # 1. Sucesso real via dpm set-device-owner
        executed: list[list[str]] = []

        def ok_runner(cmd: list[str], timeout: float = 30.0) -> CommandResult:
            executed.append(list(cmd))
            return CommandResult(
                cmd,
                0,
                "Success: Device owner set to package ComponentInfo{com.newlauncher.tv/com.newlauncher.tv.NewLauncherDeviceAdminReceiver}\n",
                "",
            )

        adb_ok = AdbClient(adb_path="adb.exe", runner=ok_runner)
        res_ok = adb_ok.try_set_device_owner("192.168.15.7:5555", ALLOWED_DEVICE_OWNER_COMPONENT)
        self.assertTrue(res_ok["granted"])
        self.assertEqual(res_ok["reason"], "OK")
        self.assertTrue(any("dpm set-device-owner com.newlauncher.tv/.NewLauncherDeviceAdminReceiver" in " ".join(c) for c in executed))

        # 2. Fallback limpo quando já existem contas Google logadas (NÃO lança exceção!)
        adb_accounts = AdbClient(
            adb_path="adb.exe",
            runner=lambda cmd, timeout=30.0: CommandResult(
                cmd,
                1,
                "",
                "java.lang.IllegalStateException: Not allowed to set the device owner because there are already some accounts on the device",
            ),
        )
        res_acc = adb_accounts.try_set_device_owner("192.168.15.7:5555")
        self.assertFalse(res_acc["granted"])
        self.assertEqual(res_acc["reason"], "EXISTING_ACCOUNTS")
        self.assertIn("fallback guiado", str(res_acc["note"]).lower())

        # 3. Fallback limpo para múltiplos usuários e admin desconhecido
        adb_users = AdbClient(
            adb_path="adb.exe",
            runner=lambda cmd, timeout=30.0: CommandResult(
                cmd, 1, "", "IllegalStateException: Not allowed because there are already several users on the device"
            ),
        )
        res_users = adb_users.try_set_device_owner("192.168.15.7:5555")
        self.assertFalse(res_users["granted"])
        self.assertEqual(res_users["reason"], "MULTIPLE_USERS")

        adb_unknown = AdbClient(
            adb_path="adb.exe",
            runner=lambda cmd, timeout=30.0: CommandResult(
                cmd, 1, "", "java.lang.IllegalArgumentException: Unknown admin: ComponentInfo{...}"
            ),
        )
        res_unknown = adb_unknown.try_set_device_owner("192.168.15.7:5555")
        self.assertFalse(res_unknown["granted"])
        self.assertEqual(res_unknown["reason"], "UNKNOWN_ADMIN")

        # 4. Rejeição estrita de componentes não autorizados ou com injeção de shell
        self.assertEqual(validate_device_owner_component(ALLOWED_DEVICE_OWNER_COMPONENT), ALLOWED_DEVICE_OWNER_COMPONENT)
        for bad_component in (
            "com.outro.app/.AdminReceiver",
            "com.newlauncher.tv/.NewLauncherDeviceAdminReceiver;reboot",
            "com.newlauncher.tv/.NewLauncherDeviceAdminReceiver && su",
            "com.newlauncher.tv/.NewLauncherDeviceAdminReceiver`id`",
            "../evil/.Admin",
            "com.newlauncher.tv/.OtherReceiver",
            "",
        ):
            with self.assertRaises(AdbSecurityError, msg=f"Deveria rejeitar admin_component: {bad_component}"):
                adb_ok.try_set_device_owner("192.168.15.7:5555", bad_component)

    def test_disable_package_for_user_safe_and_anti_brick_rejection(self) -> None:
        executed: list[list[str]] = []

        def ok_runner(cmd: list[str], timeout: float = 30.0) -> CommandResult:
            executed.append(list(cmd))
            joined = " ".join(cmd)
            if "pm disable-user" in joined:
                return CommandResult(cmd, 0, "Package com.adups.fota new state: disabled-user\n", "")
            if "pm clear" in joined:
                return CommandResult(cmd, 0, "Success\n", "")
            return CommandResult(cmd, 0, "Success\n", "")

        adb = AdbClient(adb_path="adb.exe", runner=ok_runner)
        ok, msg = adb.disable_package_for_user("192.168.15.7:5555", "com.adups.fota")
        self.assertTrue(ok)
        self.assertIn("disabled-user", msg)
        cmds_text = "\n".join(" ".join(c) for c in executed)
        self.assertIn("pm disable-user --user 0 com.adups.fota", cmds_text)
        self.assertIn("pm clear com.adups.fota", cmds_text)
        self.assertNotIn("su", cmds_text)
        self.assertNotIn("/system", cmds_text)

        # Rejeição anti-brick obrigatória (vpndialogs, mboxlauncher, IME, Settings, NewLauncher, launcher ativo)
        for protected_pkg in (
            "com.android.vpndialogs",
            "com.droidlogic.mboxlauncher",
            "com.android.inputmethod.latin",
            "com.android.settings",
            "com.newlauncher.tv",
            "com.adups.fota;reboot",
        ):
            with self.assertRaises(AdbSecurityError, msg=f"Deveria bloquear disable de: {protected_pkg}"):
                adb.disable_package_for_user("192.168.15.7:5555", protected_pkg)

        with self.assertRaises(AdbSecurityError):
            adb.disable_package_for_user(
                "192.168.15.7:5555",
                "com.fabricante.home",
                current_launcher_package="com.fabricante.home",
            )


if __name__ == "__main__":
    unittest.main()
