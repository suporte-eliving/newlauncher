"""Testes do parser de diagnóstico ADB, incluindo ROM spoofada (MXQ rk322x) e segurança."""

from __future__ import annotations

import unittest

from newlauncher_installer.device_inspector import DeviceInspector


MXQ_SPOOFED_PROPS = """
[ro.product.model]: [MXQ Pro 5G 8GB/128GB]
[ro.product.manufacturer]: [Rockchip]
[ro.product.brand]: [rk322x]
[ro.board.platform]: [rk322x]
[ro.build.version.release]: [13]
[ro.build.version.sdk]: [25]
[ro.build.display.id]: [rk322x-userdebug 7.1.2 NHG47K test-keys]
[ro.build.fingerprint]: [rockchip/rk322x_box/rk322x_box:7.1.2/NHG47K/20230510:userdebug/test-keys]
[ro.build.type]: [userdebug]
[ro.build.tags]: [test-keys]
[ro.debuggable]: [1]
[ro.adb.secure]: [0]
[service.adb.tcp.port]: [5555]
[ro.product.cpu.abi]: [armeabi-v7a]
[ro.product.cpu.abilist]: [armeabi-v7a,armeabi]
[ro.ramsize]: [8GB]
[ro.romsize]: [128GB]
"""

MXQ_MEMINFO = """
MemTotal:         985412 kB
MemFree:           82140 kB
Buffers:           16200 kB
Cached:           240000 kB
"""

MXQ_CPUINFO = """
processor       : 0
model name      : ARMv7 Processor rev 5 (v7l)
processor       : 1
model name      : ARMv7 Processor rev 5 (v7l)
processor       : 2
model name      : ARMv7 Processor rev 5 (v7l)
processor       : 3
model name      : ARMv7 Processor rev 5 (v7l)
Hardware        : Rockchip RK3229
"""

MXQ_DF_DATA = """
Filesystem               1K-blocks     Used Available Use% Mounted on
/dev/block/mmcblk0p14      5380096  3200000   2180096  60% /data
"""

MXQ_IP = """
2: eth0    inet 192.168.15.7/24 brd 192.168.15.255 scope global eth0
3: wlan0   inet 192.168.15.9/24 brd 192.168.15.255 scope global wlan0
"""

MXQ_PKG_F = """
package:/system/framework/framework-res.apk=android
package:/system/priv-app/VpnDialogs/VpnDialogs.apk=com.android.vpndialogs
package:/system/app/MBoxLauncher/MBoxLauncher.apk=com.droidlogic.mboxlauncher
package:/system/priv-app/AdupsFota/AdupsFota.apk=com.adups.fota
package:/data/app/com.global.unitviptv-1/base.apk=com.global.unitviptv
package:/data/app/com.android.system.update-1/base.apk=com.android.system.update
"""

MXQ_PKG_S = """
package:android
package:com.android.vpndialogs
package:com.droidlogic.mboxlauncher
package:com.adups.fota
"""

MXQ_PKG_3 = """
package:com.global.unitviptv
package:com.android.system.update
"""


class TestDeviceInspector(unittest.TestCase):
    def test_detects_mxq_rk322x_spoofed_android_ram_storage_and_security_issues(self) -> None:
        diag = DeviceInspector.build_diagnostics_from_outputs(
            serial="192.168.15.7:5555",
            props_raw=MXQ_SPOOFED_PROPS,
            mem_raw=MXQ_MEMINFO,
            cpu_raw=MXQ_CPUINFO,
            df_raw=MXQ_DF_DATA,
            wm_size_raw="Physical size: 1280x720\n",
            wm_dens_raw="Physical density: 160\n",
            ip_raw=MXQ_IP,
            pkg_f=MXQ_PKG_F,
            pkg_s=MXQ_PKG_S,
            pkg_3=MXQ_PKG_3,
            launcher_raw="priority=0 preferredOrder=0\n  com.droidlogic.mboxlauncher/.Launcher\n",
            features_raw="feature:android.software.vpn\nfeature:android.software.leanback\n",
        )

        # Valores reais apurados
        self.assertEqual(diag.api_level, 25)
        self.assertEqual(diag.android_version_reported, "13")
        self.assertEqual(diag.android_version_real_from_api, "7.1")
        self.assertEqual(diag.board_platform, "rk322x")
        self.assertEqual(diag.abi, "armeabi-v7a")
        self.assertEqual(diag.cpu_cores, 4)
        self.assertEqual(diag.ram_total_mb, 962)
        self.assertEqual(diag.storage_total_mb, 5254)
        self.assertEqual(diag.storage_free_mb, 2129)
        self.assertEqual(diag.resolution, "1280x720")
        self.assertEqual(diag.density_dpi, 160)
        self.assertEqual(diag.local_ip, "192.168.15.7")
        self.assertTrue(diag.capabilities.ethernet_available)
        self.assertTrue(diag.capabilities.has_vpn_dialogs)
        self.assertTrue(diag.capabilities.has_vpn_service)
        self.assertEqual(diag.current_launcher_package, "com.droidlogic.mboxlauncher")

        # Detecção de spoof (Android 13 fake sendo API 25, 8GB RAM fake, 128GB ROM fake)
        spoof_codes = {s.code for s in diag.spoof_findings}
        self.assertIn("SPOOF_ANDROID_VERSION", spoof_codes)
        self.assertIn("SPOOF_RAM", spoof_codes)
        self.assertIn("SPOOF_STORAGE", spoof_codes)

        # Segurança: userdebug, ro.adb.secure=0, test-keys, dropper em /system e em /data
        sec_codes = {f.code for f in diag.security_findings}
        self.assertIn("BUILD_USERDEBUG", sec_codes)
        self.assertIn("ADB_INSECURE_NO_AUTH", sec_codes)
        self.assertIn("TEST_KEYS_FIRMWARE", sec_codes)
        self.assertIn("SUSPICIOUS_FIRMWARE_DROPPER", sec_codes)
        self.assertIn("SUSPICIOUS_USER_DROPPER", sec_codes)
        self.assertTrue(diag.suspected_firmware_compromise)
        self.assertTrue(any("firmware oficial" in r.lower() for r in diag.honest_recommendations))

    def test_clean_certified_android_tv_without_spoof_or_vpndialogs_missing(self) -> None:
        props = """
[ro.product.model]: [Chromecast HD]
[ro.product.manufacturer]: [Google]
[ro.build.version.release]: [12]
[ro.build.version.sdk]: [31]
[ro.build.type]: [user]
[ro.build.tags]: [release-keys]
[ro.adb.secure]: [1]
[ro.product.cpu.abi]: [armeabi-v7a]
"""
        diag = DeviceInspector.build_diagnostics_from_outputs(
            serial="192.168.1.50:5555",
            props_raw=props,
            mem_raw="MemTotal: 2048000 kB\nMemAvailable: 1120000 kB\n",
            cpu_raw="processor : 0\nprocessor : 1\nHardware : Amlogic\n",
            df_raw="Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/data 8388608 2097152 6291456 25% /data\n",
            wm_size_raw="Physical size: 1920x1080\n",
            wm_dens_raw="Physical density: 320\n",
            ip_raw="3: wlan0 inet 192.168.1.50/24 brd 192.168.1.255 scope global wlan0\n",
            pkg_f="package:/system/framework/framework-res.apk=android\n",
            pkg_s="package:android\n",
            pkg_3="",
            launcher_raw="com.google.android.tvlauncher/.MainActivity\n",
            features_raw="",
        )
        self.assertEqual(diag.spoof_findings, [])
        self.assertEqual(diag.security_findings, [])
        self.assertFalse(diag.suspected_firmware_compromise)
        self.assertFalse(diag.capabilities.has_vpn_dialogs)
        self.assertFalse(diag.capabilities.has_vpn_service)
        self.assertTrue(any("UNSUPPORTED_DEVICE" in r for r in diag.honest_recommendations))

    def test_detects_real_mxq_32bit_kernel_ram_spoof_and_4_firmware_droppers(self) -> None:
        """Valida achados reais da MXQ física (#110): 255.218 MB RAM em armeabi-v7a + 4 droppers de firmware."""
        props = """
[ro.product.model]: [TVBOX]
[ro.product.manufacturer]: [rockchip]
[ro.board.platform]: [rk322x]
[ro.build.version.release]: [12.0]
[ro.build.version.sdk]: [25]
[ro.build.type]: [userdebug]
[ro.build.tags]: [test-keys]
[ro.adb.secure]: [0]
[ro.product.cpu.abi]: [armeabi-v7a]
[ro.product.cpu.abilist]: [armeabi-v7a,armeabi]
"""
        real_mxq_droppers = (
            "com.adups.fota",
            "com.shzhtxcz.txbox",
            "com.shzhtxcz.txcz.test",
            "com.uv.droid.uota",
            "com.uv.droid.uotaback",
        )
        pkg_f = "\n".join(f"package:/system/priv-app/{p}/{p}.apk={p}" for p in real_mxq_droppers)
        pkg_s = "\n".join(f"package:{p}" for p in real_mxq_droppers)

        diag = DeviceInspector.build_diagnostics_from_outputs(
            serial="192.168.15.7:5555",
            props_raw=props,
            mem_raw="MemTotal: 261343232 kB\nMemAvailable: 250000000 kB\n",
            cpu_raw="processor : 0\nHardware : RK3229\n",
            df_raw="Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/data 5242880 1000000 4242880 20% /data\n",
            wm_size_raw="Physical size: 1280x720\n",
            wm_dens_raw="Physical density: 160\n",
            ip_raw="2: wlan0 inet 192.168.15.7/24 scope global wlan0\n",
            pkg_f=pkg_f,
            pkg_s=pkg_s,
            pkg_3="",
            launcher_raw="com.tvguard.launcher/.ui.DashboardActivity\n",
        )

        # SPOOF_RAM CRITICAL detectado mesmo sem ro.ramsize (255.218 MB em ABI 32-bit!)
        ram_spoofs = [s for s in diag.spoof_findings if s.code == "SPOOF_RAM"]
        self.assertEqual(len(ram_spoofs), 1)
        self.assertEqual(ram_spoofs[0].severity, "CRITICAL")
        self.assertEqual(diag.ram_total_mb, 255218)

        # Todos os 5 droppers reais detectados como SUSPICIOUS_FIRMWARE_DROPPER
        fw_dropper_pkgs = {
            f.package_name for f in diag.security_findings if f.code == "SUSPICIOUS_FIRMWARE_DROPPER"
        }
        for pkg in real_mxq_droppers:
            self.assertIn(pkg, fw_dropper_pkgs)
        self.assertTrue(diag.suspected_firmware_compromise)

    def test_64bit_device_with_12gb_ram_has_no_false_ram_spoof(self) -> None:
        props = """
[ro.product.model]: [Shield Pro]
[ro.product.manufacturer]: [NVIDIA]
[ro.build.version.release]: [12]
[ro.build.version.sdk]: [31]
[ro.build.type]: [user]
[ro.build.tags]: [release-keys]
[ro.adb.secure]: [1]
[ro.product.cpu.abi]: [arm64-v8a]
[ro.product.cpu.abilist]: [arm64-v8a,armeabi-v7a]
"""
        diag = DeviceInspector.build_diagnostics_from_outputs(
            serial="192.168.15.20:5555",
            props_raw=props,
            mem_raw="MemTotal: 12582912 kB\nMemAvailable: 8000000 kB\n",
            cpu_raw="processor : 0\nHardware : Tegra\n",
            df_raw="Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/data 33554432 4194304 29360128 12% /data\n",
            wm_size_raw="Physical size: 3840x2160\n",
            wm_dens_raw="Physical density: 320\n",
            ip_raw="2: eth0 inet 192.168.15.20/24 scope global eth0\n",
            pkg_f="package:/system/framework/framework-res.apk=android\n",
            pkg_s="package:android\n",
            pkg_3="",
            launcher_raw="com.google.android.tvlauncher/.MainActivity\n",
        )
        self.assertEqual(diag.spoof_findings, [])

    def test_pm_list_packages_d_distinguishes_neutralized_vs_active_droppers(self) -> None:
        """Verifica leitura de `pm list packages -d` populando `enabled=False` para droppers congelados."""
        props = """
[ro.product.model]: [TVBOX]
[ro.product.manufacturer]: [rockchip]
[ro.board.platform]: [rk322x]
[ro.build.version.release]: [7.1.2]
[ro.build.version.sdk]: [25]
[ro.build.type]: [user]
[ro.build.tags]: [release-keys]
[ro.adb.secure]: [1]
[ro.product.cpu.abi]: [armeabi-v7a]
"""
        droppers = (
            "com.adups.fota",
            "com.shzhtxcz.txbox",
            "com.shzhtxcz.txcz.test",
            "com.uv.droid.uota",
            "com.uv.droid.uotaback",
        )
        pkg_f = "\n".join(f"package:/system/priv-app/{p}/{p}.apk={p}" for p in droppers)
        pkg_s = "\n".join(f"package:{p}" for p in droppers)
        pkg_d_all = "\n".join(f"package:{p}" for p in droppers)

        # Todos os 5 já desativados em pm list packages -d
        diag_all_disabled = DeviceInspector.build_diagnostics_from_outputs(
            serial="192.168.15.7:5555",
            props_raw=props,
            mem_raw="MemTotal: 1024000 kB\nMemAvailable: 500000 kB\n",
            cpu_raw="processor : 0\nHardware : RK3229\n",
            df_raw="Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/data 5242880 1000000 4242880 20% /data\n",
            wm_size_raw="Physical size: 1280x720\n",
            wm_dens_raw="Physical density: 160\n",
            ip_raw="2: wlan0 inet 192.168.15.7/24 scope global wlan0\n",
            pkg_f=pkg_f,
            pkg_s=pkg_s,
            pkg_3="",
            pkg_d=pkg_d_all,
            launcher_raw="com.newlauncher.tv/.NewLauncherActivity\n",
        )
        pkg_map = {p.package_name: p for p in diag_all_disabled.packages}
        for p in droppers:
            self.assertFalse(pkg_map[p].enabled)
        self.assertFalse(diag_all_disabled.suspected_firmware_compromise)
        neutralized = {
            f.package_name for f in diag_all_disabled.security_findings if f.code == "NEUTRALIZED_FIRMWARE_DROPPER"
        }
        self.assertEqual(neutralized, set(droppers))

        # Cenário misto: 3 congelados + 2 ativos
        pkg_d_partial = "\n".join(f"package:{p}" for p in droppers[:3])
        diag_mixed = DeviceInspector.build_diagnostics_from_outputs(
            serial="192.168.15.7:5555",
            props_raw=props,
            mem_raw="MemTotal: 1024000 kB\nMemAvailable: 500000 kB\n",
            cpu_raw="processor : 0\nHardware : RK3229\n",
            df_raw="Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/data 5242880 1000000 4242880 20% /data\n",
            wm_size_raw="Physical size: 1280x720\n",
            wm_dens_raw="Physical density: 160\n",
            ip_raw="2: wlan0 inet 192.168.15.7/24 scope global wlan0\n",
            pkg_f=pkg_f,
            pkg_s=pkg_s,
            pkg_3="",
            pkg_d=pkg_d_partial,
            launcher_raw="com.newlauncher.tv/.NewLauncherActivity\n",
        )
        self.assertTrue(diag_mixed.suspected_firmware_compromise)
        active_fw = {f.package_name for f in diag_mixed.security_findings if f.code == "SUSPICIOUS_FIRMWARE_DROPPER"}
        neut_fw = {f.package_name for f in diag_mixed.security_findings if f.code == "NEUTRALIZED_FIRMWARE_DROPPER"}
        self.assertEqual(active_fw, set(droppers[3:]))
        self.assertEqual(neut_fw, set(droppers[:3]))


if __name__ == "__main__":
    unittest.main()
