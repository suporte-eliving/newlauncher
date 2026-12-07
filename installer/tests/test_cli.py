"""Testes da CLI do NewLauncher Installer (--discover, --inspect, --clean-preview, --install, --resume)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from newlauncher_installer.cli import build_parser
from newlauncher_installer.workflow import (
    DEFAULT_API_BASE_URL,
    DEFAULT_NEWLAUNCHER_APK_CANDIDATES,
    InstallationConfig,
    locate_default_newlauncher_apk,
)


class TestCliParser(unittest.TestCase):
    def test_parses_all_required_cli_modes(self) -> None:
        parser = build_parser()

        a1 = parser.parse_args(["--discover", "--subnet", "192.168.15.0/24", "--json"])
        self.assertTrue(a1.discover)
        self.assertEqual(a1.subnet, "192.168.15.0/24")
        self.assertTrue(a1.json)

        a2 = parser.parse_args(["--inspect", "192.168.15.7"])
        self.assertEqual(a2.inspect, "192.168.15.7")

        a3 = parser.parse_args(["--clean-preview", "192.168.15.7", "--clean-mode", "DEEP"])
        self.assertEqual(a3.clean_preview, "192.168.15.7")
        self.assertEqual(a3.clean_mode, "DEEP")

        a4 = parser.parse_args(
            [
                "--install",
                "192.168.15.7",
                "--clean-mode",
                "FAST",
                "--approve-clean",
                "--close-adb-on-finish",
            ]
        )
        self.assertEqual(a4.install, "192.168.15.7")
        self.assertTrue(a4.approve_clean)
        self.assertTrue(a4.close_adb_on_finish)
        self.assertEqual(a4.api_url, "https://nossacidade.site")

        a4_custom = parser.parse_args(["--install", "192.168.15.7", "--api-url", "https://vps2.exemplo.com"])
        self.assertEqual(a4_custom.api_url, "https://vps2.exemplo.com")

        a5 = parser.parse_args(["--resume", "jobs/job_state_1.json"])
        self.assertEqual(a5.resume, "jobs/job_state_1.json")

        a6 = parser.parse_args(["--pair", "192.168.15.7:37123", "482910"])
        self.assertEqual(a6.pair, ["192.168.15.7:37123", "482910"])

    def test_v510_production_default_url_and_apk_fallback_precedence(self) -> None:
        self.assertEqual(DEFAULT_API_BASE_URL, "https://nossacidade.site")
        cfg = InstallationConfig(target_address="192.168.15.7")
        self.assertEqual(cfg.api_base_url, "https://nossacidade.site")

        self.assertEqual(
            DEFAULT_NEWLAUNCHER_APK_CANDIDATES[:5],
            (
                "releases/newlauncher-tv-v5.1.0-release.apk",
                "releases/newlauncher-tv-v5.0.0-release.apk",
                "releases/newlauncher-tv-v4.4.0-release.apk",
                "releases/newlauncher-tv-v4.3.5-release.apk",
                "releases/newlauncher-tv-v4.3.2-release.apk",
            ),
        )

        help_text = build_parser().format_help()
        self.assertIn("https://nossacidade.site", help_text)
        self.assertIn("newlauncher-tv-v5.1.0-release.apk", help_text)
        self.assertNotIn("easypanel.host", help_text)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            rel = root / "releases"
            rel.mkdir(parents=True, exist_ok=True)

            # Nenhum APK presente
            self.assertEqual(locate_default_newlauncher_apk([root]), "")

            # Precedência crescente garantindo fallback retrocompatível até v5.1.0
            ordered_versions = [
                "v2.1.1",
                "v3.0.0",
                "v3.0.1",
                "v4.3.2",
                "v4.3.5",
                "v4.4.0",
                "v5.0.0",
                "v5.1.0",
            ]
            for ver in ordered_versions:
                apk = rel / f"newlauncher-tv-{ver}-release.apk"
                apk.write_bytes(f"apk-{ver}".encode("utf-8"))
                self.assertEqual(Path(locate_default_newlauncher_apk([root])), apk)


if __name__ == "__main__":
    unittest.main()
