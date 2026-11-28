"""Testes da CLI do NewLauncher Installer (--discover, --inspect, --clean-preview, --install, --resume)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from newlauncher_installer.cli import build_parser
from newlauncher_installer.workflow import (
    DEFAULT_API_BASE_URL,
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
        self.assertEqual(a4.api_url, "https://newlauncher.d9v63q.easypanel.host")

        a4_custom = parser.parse_args(["--install", "192.168.15.7", "--api-url", "https://vps2.exemplo.com"])
        self.assertEqual(a4_custom.api_url, "https://vps2.exemplo.com")

        a5 = parser.parse_args(["--resume", "jobs/job_state_1.json"])
        self.assertEqual(a5.resume, "jobs/job_state_1.json")

        a6 = parser.parse_args(["--pair", "192.168.15.7:37123", "482910"])
        self.assertEqual(a6.pair, ["192.168.15.7:37123", "482910"])

    def test_v301_production_default_url_and_apk_fallback_precedence(self) -> None:
        self.assertEqual(DEFAULT_API_BASE_URL, "https://newlauncher.d9v63q.easypanel.host")
        cfg = InstallationConfig(target_address="192.168.15.7")
        self.assertEqual(cfg.api_base_url, "https://newlauncher.d9v63q.easypanel.host")

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            rel = root / "releases"
            rel.mkdir(parents=True, exist_ok=True)

            # Nenhum APK presente
            self.assertEqual(locate_default_newlauncher_apk([root]), "")

            # Apenas v2.1.1 -> fallback para v2.1.1
            apk_211 = rel / "newlauncher-tv-v2.1.1-release.apk"
            apk_211.write_bytes(b"apk-211")
            self.assertEqual(Path(locate_default_newlauncher_apk([root])), apk_211)

            # v3.0.0 + v2.1.1 -> prioriza v3.0.0
            apk_300 = rel / "newlauncher-tv-v3.0.0-release.apk"
            apk_300.write_bytes(b"apk-300")
            self.assertEqual(Path(locate_default_newlauncher_apk([root])), apk_300)

            # v3.0.1 + v3.0.0 + v2.1.1 -> prioriza v3.0.1
            apk_301 = rel / "newlauncher-tv-v3.0.1-release.apk"
            apk_301.write_bytes(b"apk-301")
            self.assertEqual(Path(locate_default_newlauncher_apk([root])), apk_301)


if __name__ == "__main__":
    unittest.main()
