"""Cliente HTTP REST para integração real com o backend NewLauncher v2.0 (`/api/v1`)."""

from __future__ import annotations

import hashlib
import json
import ssl
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


from . import __version__

USER_AGENT = f"NewLauncherInstaller/{__version__}"


class ApiError(RuntimeError):
    """Erro padronizado retornado pela API REST NewLauncher (`/api/v1`)."""

    def __init__(self, message: str, *, status_code: int = 0, code: str = "API_ERROR") -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code


@dataclass(slots=True)
class AuthSession:
    """Sessão autenticada do técnico/revendedor."""

    access_token: str = ""
    refresh_token: str = ""
    user: dict[str, Any] = field(default_factory=dict)
    mfa_required: bool = False

    @property
    def is_authenticated(self) -> bool:
        return bool(self.access_token)


class NewLauncherApiClient:
    """Integração REST compatível com `contracts/api-contract.md` (zero dependências externas)."""

    def __init__(
        self,
        base_url: str,
        *,
        timeout: float = 20.0,
        verify_tls: bool = True,
    ) -> None:
        cleaned = base_url.strip().rstrip("/")
        if cleaned.endswith("/api/v1"):
            cleaned = cleaned[: -len("/api/v1")]
        self.base_url = cleaned
        self.timeout = timeout
        self.session = AuthSession()
        self._ssl_context = None if verify_tls else ssl._create_unverified_context()

    def _build_url(self, path: str) -> str:
        if path.startswith(("http://", "https://")):
            return path
        if not path.startswith("/"):
            path = "/" + path
        return f"{self.base_url}{path}"

    def _request(
        self,
        method: str,
        path: str,
        *,
        body: dict[str, Any] | None = None,
        auth: bool = True,
        retry_refresh: bool = True,
    ) -> dict[str, Any]:
        url = self._build_url(path)
        headers: dict[str, str] = {
            "Accept": "application/json",
            "User-Agent": USER_AGENT,
        }
        data: bytes | None = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json; charset=utf-8"

        if auth and self.session.access_token:
            headers["Authorization"] = f"Bearer {self.session.access_token}"

        req = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
        try:
            with urllib.request.urlopen(req, timeout=self.timeout, context=self._ssl_context) as resp:
                raw_bytes = resp.read()
                payload = json.loads(raw_bytes.decode("utf-8")) if raw_bytes else {}
        except urllib.error.HTTPError as exc:
            raw_err = exc.read().decode("utf-8", errors="replace")
            if exc.code == 401 and auth and retry_refresh and self.session.refresh_token:
                self.refresh_session()
                return self._request(method, path, body=body, auth=auth, retry_refresh=False)
            err_code = f"HTTP_{exc.code}"
            err_msg = f"Erro HTTP {exc.code} ao chamar {path}."
            try:
                err_json = json.loads(raw_err)
                if isinstance(err_json, dict) and isinstance(err_json.get("error"), dict):
                    err_code = str(err_json["error"].get("code") or err_code)
                    err_msg = str(err_json["error"].get("message") or err_msg)
            except json.JSONDecodeError:
                if raw_err.strip():
                    err_msg = f"{err_msg} {raw_err.strip()[:200]}"
            raise ApiError(err_msg, status_code=exc.code, code=err_code) from exc
        except urllib.error.URLError as exc:
            raise ApiError(
                f"Falha de rede ao conectar ao servidor {self.base_url}: {exc.reason}",
                status_code=0,
                code="NETWORK_ERROR",
            ) from exc
        except json.JSONDecodeError as exc:
            raise ApiError(
                f"Resposta JSON inválida do servidor em {path}.",
                status_code=0,
                code="INVALID_JSON",
            ) from exc

        if isinstance(payload, dict) and payload.get("success") is False:
            err = payload.get("error") or {}
            raise ApiError(
                str(err.get("message") or "Operação rejeitada pela API."),
                status_code=400,
                code=str(err.get("code") or "API_ERROR"),
            )

        return payload if isinstance(payload, dict) else {"success": True, "data": payload}

    # --- Saúde e Autenticação ---

    def health(self) -> dict[str, Any]:
        """`GET /api/v1/health`."""
        resp = self._request("GET", "/api/v1/health", auth=False, retry_refresh=False)
        return resp.get("data", resp)

    def login(self, email: str, password: str, *, totp_code: str | None = None) -> AuthSession:
        """`POST /api/v1/auth/login` com suporte a MFA TOTP."""
        body: dict[str, Any] = {"email": email.strip(), "password": password}
        if totp_code and totp_code.strip():
            body["totp_code"] = totp_code.strip()

        resp = self._request("POST", "/api/v1/auth/login", body=body, auth=False, retry_refresh=False)
        data = resp.get("data") or {}
        if data.get("mfa_required"):
            self.session = AuthSession(mfa_required=True)
            return self.session

        self.session = AuthSession(
            access_token=str(data.get("access_token") or ""),
            refresh_token=str(data.get("refresh_token") or ""),
            user=dict(data.get("user") or {}),
            mfa_required=False,
        )
        return self.session

    def refresh_session(self) -> AuthSession:
        """`POST /api/v1/auth/refresh` com rotação de refresh token."""
        if not self.session.refresh_token:
            raise ApiError("Nenhum refresh_token disponível para renovar a sessão.", status_code=401, code="NO_REFRESH")
        resp = self._request(
            "POST",
            "/api/v1/auth/refresh",
            body={"refresh_token": self.session.refresh_token},
            auth=False,
            retry_refresh=False,
        )
        data = resp.get("data") or {}
        self.session.access_token = str(data.get("access_token") or self.session.access_token)
        self.session.refresh_token = str(data.get("refresh_token") or self.session.refresh_token)
        return self.session

    def logout(self) -> None:
        """`POST /api/v1/auth/logout` enviando `refresh_token` para revogação efetiva no backend."""
        try:
            if self.session.access_token or self.session.refresh_token:
                body: dict[str, Any] = {}
                if self.session.refresh_token:
                    body["refresh_token"] = self.session.refresh_token
                self._request("POST", "/api/v1/auth/logout", body=body, auth=True, retry_refresh=False)
        finally:
            self.session = AuthSession()

    def get_me(self) -> dict[str, Any]:
        """`GET /api/v1/auth/me`."""
        resp = self._request("GET", "/api/v1/auth/me", auth=True)
        return resp.get("data") or {}

    # --- Recursos do Revendedor / Técnico (`/api/v1/partner/*`) ---

    def list_customers(self) -> list[dict[str, Any]]:
        resp = self._request("GET", "/api/v1/partner/customers", auth=True)
        return _extract_list(resp.get("data"), "customers", "items")

    def create_customer(
        self,
        *,
        name: str,
        phone: str = "",
        email: str = "",
        notes: str = "",
    ) -> dict[str, Any]:
        resp = self._request(
            "POST",
            "/api/v1/partner/customers",
            body={"name": name, "phone": phone, "email": email, "notes": notes},
            auth=True,
        )
        return resp.get("data") or {}

    def list_profiles(self) -> list[dict[str, Any]]:
        resp = self._request("GET", "/api/v1/partner/profiles", auth=True)
        return _extract_list(resp.get("data"), "profiles", "items")

    def list_applications(self) -> list[dict[str, Any]]:
        resp = self._request("GET", "/api/v1/partner/applications", auth=True)
        return _extract_list(resp.get("data"), "applications", "items")

    def list_licenses(self) -> list[dict[str, Any]]:
        resp = self._request("GET", "/api/v1/partner/licenses", auth=True)
        return _extract_list(resp.get("data"), "licenses", "items")

    def create_license(
        self,
        *,
        device_id: str,
        customer_id: str,
        plan_type: str = "MONTHLY",
        idempotency_key: str | None = None,
        job_id: str = "",
    ) -> dict[str, Any]:
        """`POST /api/v1/partner/licenses` com `idempotency_key` determinístico obrigatório."""
        key = (idempotency_key or "").strip()
        if not key:
            seed = f"newlauncher:license:{job_id}:{device_id}:{customer_id}:{plan_type}"
            key = str(uuid.uuid5(uuid.NAMESPACE_URL, seed))
        resp = self._request(
            "POST",
            "/api/v1/partner/licenses",
            body={
                "device_id": device_id,
                "customer_id": customer_id,
                "plan_type": plan_type,
                "idempotency_key": key,
            },
            auth=True,
        )
        return resp.get("data") or {}

    # --- Provisionamento sem código na TV ---

    def create_enrollment_token(
        self,
        *,
        customer_id: str,
        profile_id: str | None = None,
        tv_app_id: str | None = None,
        plan_type: str = "MONTHLY",
    ) -> dict[str, Any]:
        """`POST /api/v1/enrollment/tokens` -> `{ enrollment_token, expires_at }`."""
        body: dict[str, Any] = {
            "customer_id": customer_id,
            "plan_type": plan_type,
        }
        if profile_id:
            body["profile_id"] = profile_id
        if tv_app_id:
            body["tv_app_id"] = tv_app_id

        resp = self._request("POST", "/api/v1/enrollment/tokens", body=body, auth=True)
        return resp.get("data") or {}

    # --- Jobs de Instalação (progresso real e relatório) ---

    def create_installation_job(
        self,
        *,
        customer_id: str | None,
        target_ip: str,
        clean_mode: str,
        status: str = "RUNNING",
        progress_percent: int = 0,
        current_step: str = "",
        before_metrics: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """`POST /api/v1/partner/installation-jobs` (contrato canônico `before_metrics`)."""
        body: dict[str, Any] = {
            "target_ip": target_ip,
            "clean_mode": clean_mode,
            "status": status,
            "progress_percent": progress_percent,
            "current_step": current_step,
        }
        if customer_id:
            body["customer_id"] = customer_id
        if before_metrics is not None:
            body["before_metrics"] = before_metrics
        resp = self._request("POST", "/api/v1/partner/installation-jobs", body=body, auth=True)
        return resp.get("data") or {}

    def update_installation_job(
        self,
        job_id: str,
        *,
        status: str | None = None,
        progress_percent: int | None = None,
        current_step: str | None = None,
        device_id: str | None = None,
        before_metrics: dict[str, Any] | None = None,
        after_metrics: dict[str, Any] | None = None,
        report: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """`PATCH /api/v1/partner/installation-jobs/:id` (`before_metrics`, `after_metrics`, `report`)."""
        body: dict[str, Any] = {}
        if status is not None:
            body["status"] = status
        if progress_percent is not None:
            body["progress_percent"] = progress_percent
        if current_step is not None:
            body["current_step"] = current_step
        if device_id is not None:
            body["device_id"] = device_id
        if before_metrics is not None:
            body["before_metrics"] = before_metrics
        if after_metrics is not None:
            body["after_metrics"] = after_metrics
        if report is not None:
            body["report"] = report

        safe_id = urllib.parse.quote(job_id, safe="")
        resp = self._request("PATCH", f"/api/v1/partner/installation-jobs/{safe_id}", body=body, auth=True)
        return resp.get("data") or {}

    # --- Download direto de APK/Banner via URL temporária assinada ---

    def _is_same_origin(self, url: str) -> bool:
        """Verifica se `url` compartilha exatamente esquema e host:porta com `self.base_url`."""
        base_parts = urllib.parse.urlsplit(self.base_url)
        target_parts = urllib.parse.urlsplit(url)
        return (
            base_parts.scheme.lower() == target_parts.scheme.lower()
            and base_parts.netloc.lower() == target_parts.netloc.lower()
        )

    def download_signed_file(
        self,
        url_or_token: str,
        destination_path: str | Path,
        *,
        expected_sha256: str | None = None,
    ) -> tuple[Path, str]:
        """Baixa APK/banner via `GET /api/v1/files/:token` (fora da VPN) e valida SHA-256.

        Envia `Authorization: Bearer` SOMENTE quando a origem da URL coincide com `self.base_url`
        (nunca vaza credencial para CDNs ou domínios externos).
        """
        if url_or_token.startswith(("http://", "https://")):
            url = url_or_token
        elif url_or_token.startswith("/"):
            url = self._build_url(url_or_token)
        else:
            url = self._build_url(f"/api/v1/files/{urllib.parse.quote(url_or_token, safe='')}")

        dest = Path(destination_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp_dest = dest.with_suffix(dest.suffix + ".part")

        headers = {"User-Agent": USER_AGENT}
        if self.session.access_token and self._is_same_origin(url):
            headers["Authorization"] = f"Bearer {self.session.access_token}"

        req = urllib.request.Request(url, headers=headers, method="GET")
        hasher = hashlib.sha256()
        try:
            with urllib.request.urlopen(req, timeout=max(self.timeout, 120.0), context=self._ssl_context) as resp:
                with tmp_dest.open("wb") as fh:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        hasher.update(chunk)
                        fh.write(chunk)
        except Exception as exc:
            if tmp_dest.exists():
                tmp_dest.unlink(missing_ok=True)
            raise ApiError(f"Falha ao baixar arquivo assinado ({url}): {exc}", code="DOWNLOAD_ERROR") from exc

        actual_sha256 = hasher.hexdigest().lower()
        if expected_sha256 and actual_sha256 != expected_sha256.strip().lower():
            tmp_dest.unlink(missing_ok=True)
            raise ApiError(
                f"Integridade comprometida: SHA-256 esperado={expected_sha256}, obtido={actual_sha256}.",
                code="CHECKSUM_MISMATCH",
            )

        tmp_dest.replace(dest)
        return dest, actual_sha256


def _extract_list(data: Any, *keys: str) -> list[dict[str, Any]]:
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    if isinstance(data, dict):
        for key in keys:
            val = data.get(key)
            if isinstance(val, list):
                return [item for item in val if isinstance(item, dict)]
    return []
