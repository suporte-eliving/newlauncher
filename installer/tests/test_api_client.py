"""Testes reais de integração HTTP do cliente API contra servidor local compatível com api-contract.md."""

from __future__ import annotations

import hashlib
import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from newlauncher_installer.api_client import ApiError, NewLauncherApiClient


class _MockNewLauncherApiHandler(BaseHTTPRequestHandler):
    state: dict[str, Any] = {}

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/api/v1/health":
            self._send_json(200, {"success": True, "data": {"status": "ok", "db": "ready"}})
            return

        if self.path == "/api/v1/files/tok-apk-1":
            blob = self.state["apk_bytes"]
            self.send_response(200)
            self.send_header("Content-Type", "application/vnd.android.package-archive")
            self.send_header("Content-Length", str(len(blob)))
            self.end_headers()
            self.wfile.write(blob)
            return

        auth = self.headers.get("Authorization", "")
        if auth == "Bearer expired-token":
            self._send_json(401, {"success": False, "error": {"code": "TOKEN_EXPIRED", "message": "Token expirado"}})
            return
        if auth != f"Bearer {self.state['valid_access']}":
            self._send_json(401, {"success": False, "error": {"code": "UNAUTHORIZED", "message": "Não autorizado"}})
            return

        if self.path == "/api/v1/partner/customers":
            self._send_json(200, {"success": True, "data": [{"id": "cust-1", "name": "João da Silva"}]})
        elif self.path == "/api/v1/partner/profiles":
            self._send_json(200, {"success": True, "data": [{"id": "prof-1", "name": "Perfil Padrão"}]})
        elif self.path == "/api/v1/partner/applications":
            self._send_json(200, {"success": True, "data": [{"id": "app-1", "package_name": "com.global.unitviptv"}]})
        else:
            self._send_json(404, {"success": False, "error": {"code": "NOT_FOUND", "message": "Rota não encontrada"}})

    def do_POST(self) -> None:  # noqa: N802
        body = self._read_json()
        if self.path == "/api/v1/auth/login":
            if not body.get("totp_code"):
                self._send_json(200, {"success": True, "data": {"mfa_required": True}})
                return
            self._send_json(
                200,
                {
                    "success": True,
                    "data": {
                        "access_token": self.state["valid_access"],
                        "refresh_token": "ref-1",
                        "user": {"id": "u-1", "email": body.get("email"), "role": "reseller_tech"},
                    },
                },
            )
            return

        if self.path == "/api/v1/auth/refresh":
            self.state["valid_access"] = "acc-refreshed"
            self._send_json(
                200,
                {"success": True, "data": {"access_token": "acc-refreshed", "refresh_token": "ref-2"}},
            )
            return

        if self.path == "/api/v1/enrollment/tokens":
            self._send_json(
                201,
                {
                    "success": True,
                    "data": {
                        "enrollment_token": "enr_single_use_secret_12345",
                        "expires_at": "2026-11-27T23:59:59Z",
                    },
                },
            )
            return

        if self.path == "/api/v1/partner/installation-jobs":
            self.state["created_jobs"].append(body)
            self._send_json(201, {"success": True, "data": {"id": "job-srv-42", "status": body.get("status")}})
            return

        if self.path == "/api/v1/partner/licenses":
            if not body.get("idempotency_key"):
                self._send_json(
                    400,
                    {"success": False, "error": {"code": "MISSING_IDEMPOTENCY_KEY", "message": "idempotency_key obrigatório"}},
                )
                return
            self.state["created_licenses"].append(body)
            self._send_json(201, {"success": True, "data": {"id": "lic-1", **body}})
            return

        if self.path == "/api/v1/auth/logout":
            self.state["logout_bodies"].append(body)
            self._send_json(200, {"success": True, "data": {"revoked": True}})
            return

        self._send_json(404, {"success": False, "error": {"code": "NOT_FOUND", "message": "Não encontrado"}})

    def do_PATCH(self) -> None:  # noqa: N802
        body = self._read_json()
        if self.path == "/api/v1/partner/installation-jobs/job-srv-42":
            self.state["patched_jobs"].append(body)
            self._send_json(200, {"success": True, "data": {"id": "job-srv-42", **body}})
            return
        self._send_json(404, {"success": False, "error": {"code": "NOT_FOUND", "message": "Não encontrado"}})


class _ExternalCdnHandler(BaseHTTPRequestHandler):
    received_auth_headers: list[str] = []

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def do_GET(self) -> None:  # noqa: N802
        self.received_auth_headers.append(self.headers.get("Authorization", ""))
        blob = b"PK\x03\x04external-cdn-apk"
        self.send_response(200)
        self.send_header("Content-Length", str(len(blob)))
        self.end_headers()
        self.wfile.write(blob)


class TestApiClient(unittest.TestCase):
    def setUp(self) -> None:
        _MockNewLauncherApiHandler.state = {
            "valid_access": "acc-initial",
            "apk_bytes": b"PK\x03\x04fake-apk-binary-content-newlauncher",
            "created_jobs": [],
            "patched_jobs": [],
            "created_licenses": [],
            "logout_bodies": [],
        }
        _ExternalCdnHandler.received_auth_headers = []
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _MockNewLauncherApiHandler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.client = NewLauncherApiClient(f"http://127.0.0.1:{self.port}")

        self.cdn_server = ThreadingHTTPServer(("127.0.0.1", 0), _ExternalCdnHandler)
        self.cdn_port = self.cdn_server.server_address[1]
        self.cdn_thread = threading.Thread(target=self.cdn_server.serve_forever, daemon=True)
        self.cdn_thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.cdn_server.shutdown()
        self.cdn_server.server_close()

    def test_full_api_contract_flow(self) -> None:
        # 1. Health
        h = self.client.health()
        self.assertEqual(h["status"], "ok")

        # 2. Login exigindo MFA + segundo envio com TOTP
        s1 = self.client.login("tech@revenda.com", "segredo123")
        self.assertTrue(s1.mfa_required)
        self.assertFalse(s1.is_authenticated)

        s2 = self.client.login("tech@revenda.com", "segredo123", totp_code="654321")
        self.assertTrue(s2.is_authenticated)

        # 3. Listagens do revendedor + refresh automático em 401
        self.client.session.access_token = "expired-token"
        customers = self.client.list_customers()
        self.assertEqual(customers[0]["id"], "cust-1")
        self.assertEqual(self.client.session.access_token, "acc-refreshed")

        # 4. Enrollment token de uso único
        tok = self.client.create_enrollment_token(customer_id="cust-1", profile_id="prof-1", tv_app_id="app-1")
        self.assertEqual(tok["enrollment_token"], "enr_single_use_secret_12345")

        # 5. [I-01] Installation jobs POST + PATCH com chaves canônicas (before_metrics, after_metrics, report)
        created = self.client.create_installation_job(
            customer_id="cust-1",
            target_ip="192.168.15.7:5555",
            clean_mode="FAST",
            progress_percent=10,
            before_metrics={"data_free_mb": 1024},
        )
        self.assertEqual(created["id"], "job-srv-42")
        created_body = _MockNewLauncherApiHandler.state["created_jobs"][-1]
        self.assertIn("before_metrics", created_body)
        self.assertNotIn("before_metrics_json", created_body)

        patched = self.client.update_installation_job(
            "job-srv-42",
            status="COMPLETED",
            progress_percent=100,
            before_metrics={"data_free_mb": 1024},
            after_metrics={"data_free_mb": 1424},
            report={"summary": "ok"},
        )
        self.assertEqual(patched["progress_percent"], 100)
        patched_body = _MockNewLauncherApiHandler.state["patched_jobs"][-1]
        self.assertIn("before_metrics", patched_body)
        self.assertIn("after_metrics", patched_body)
        self.assertIn("report", patched_body)
        self.assertNotIn("before_metrics_json", patched_body)
        self.assertNotIn("after_metrics_json", patched_body)
        self.assertNotIn("report_json", patched_body)

        # 6. [I-01] create_license envia idempotency_key determinístico obrigatório
        lic1 = self.client.create_license(device_id="dev-1", customer_id="cust-1", plan_type="ANNUAL", job_id="job-1")
        lic2 = self.client.create_license(device_id="dev-1", customer_id="cust-1", plan_type="ANNUAL", job_id="job-1")
        self.assertTrue(bool(lic1["idempotency_key"]))
        self.assertEqual(lic1["idempotency_key"], lic2["idempotency_key"])

        # 7. Download assinado com verificação SHA-256 + [I-03] sem vazar Authorization para origem externa
        expected_sha = hashlib.sha256(_MockNewLauncherApiHandler.state["apk_bytes"]).hexdigest()
        with tempfile.TemporaryDirectory() as tmp:
            dest, actual_sha = self.client.download_signed_file(
                "tok-apk-1", Path(tmp) / "app.apk", expected_sha256=expected_sha
            )
            self.assertTrue(dest.is_file())
            self.assertEqual(actual_sha, expected_sha)

            cdn_dest, _ = self.client.download_signed_file(
                f"http://127.0.0.1:{self.cdn_port}/cdn/app.apk",
                Path(tmp) / "cdn.apk",
            )
            self.assertTrue(cdn_dest.is_file())
            self.assertEqual(_ExternalCdnHandler.received_auth_headers[-1], "")

            with self.assertRaises(ApiError):
                self.client.download_signed_file(
                    "tok-apk-1", Path(tmp) / "bad.apk", expected_sha256="deadbeef" * 8
                )

        # 8. [I-03] Logout envia refresh_token no body para revogação real
        self.client.logout()
        self.assertEqual(_MockNewLauncherApiHandler.state["logout_bodies"][-1], {"refresh_token": "ref-2"})
        self.assertFalse(self.client.session.is_authenticated)


if __name__ == "__main__":
    unittest.main()
