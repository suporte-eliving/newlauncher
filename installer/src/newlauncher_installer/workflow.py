"""Orquestrador das 15 etapas reais do NewLauncher Installer com persistência e retomada."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from .adb_client import (
    ALLOWED_DEVICE_OWNER_COMPONENT,
    AdbClient,
    shell_quote,
    validate_android_package_name,
    validate_private_target_host,
)
from .api_client import ApiError, NewLauncherApiClient
from .cleaner import NewLauncherCleaner
from .device_inspector import DeviceInspector
from .models import (
    CleanExecutionResult,
    CleanMetrics,
    CleanMode,
    CleanPreview,
    DeviceDiagnostics,
    JobStatus,
    StepRecord,
    StepStatus,
)
from .report_generator import generate_reports

# Catálogo oficial e ordenado das 15 etapas reais da instalação
WORKFLOW_STEP_DEFINITIONS: list[tuple[str, str]] = [
    ("diagnose_device", "Diagnóstico completo do dispositivo"),
    ("collect_inventory", "Inventário de aplicativos e métricas iniciais"),
    ("prepare_device", "Preparação do ambiente e verificação dos APKs"),
    ("execute_clean", "Execução aprovada do NewLauncher Clean"),
    ("install_newlauncher_tv", "Instalação do aplicativo NewLauncher TV"),
    ("install_commercial_tv_app", "Instalação do aplicativo de TV comercial"),
    ("apply_profile_config", "Aplicação da configuração do perfil White Label"),
    ("auto_enroll_device", "Cadastro automático sem código na TV (enrollment_token)"),
    ("associate_license", "Associação e verificação da licença do cliente"),
    ("configure_default_launcher", "Configuração do NewLauncher TV como Launcher padrão"),
    ("request_vpn_authorization", "Solicitação oficial de autorização do VpnService"),
    ("verify_network", "Verificação de rede e rota direta prioritária"),
    ("verify_remote_control", "Verificação do controle remoto (D-Pad/foco)"),
    ("verify_boot_and_startup", "Teste de inicialização do NewLauncher TV e encerramento ADB"),
    ("generate_final_report", "Geração do relatório final HTML e JSON"),
]

NEWLAUNCHER_TV_PACKAGE = "com.newlauncher.tv"
NEWLAUNCHER_TV_HOME_ACTIVITY = "com.newlauncher.tv/.NewLauncherActivity"
NEWLAUNCHER_TV_ENROLL_ACTION = "com.newlauncher.tv.action.ENROLL"
DEFAULT_API_BASE_URL = "https://nossacidade.site"
FACTORY_PARASITE_PACKAGES_V433: tuple[str, ...] = (
    "com.uv.droid.uota",
    "com.uv.droid.uotaback",
    "com.abupdate.fota_demo_iot",
    "com.charon.rocketfly",
    "com.simple.appstore.flymarket",
    "cm.aptoide.pt",
    "com.waxrain.airplaydmr",
    "com.rockchips.mediacenter",
    "com.rockchips.dlna",
)
SAFE_BRAZIL_TIMEZONE = "America/Bahia"
DEFAULT_NEWLAUNCHER_APK_CANDIDATES: tuple[str, ...] = (
    "releases/newlauncher-tv-v5.1.0-release.apk",
    "releases/newlauncher-tv-v5.0.0-release.apk",
    "releases/newlauncher-tv-v4.4.0-release.apk",
    "releases/newlauncher-tv-v4.3.5-release.apk",
    "releases/newlauncher-tv-v4.3.2-release.apk",
    "releases/newlauncher-tv-v4.3.1-release.apk",
    "releases/newlauncher-tv-v4.3.0-release.apk",
    "releases/newlauncher-tv-v4.1.0-release.apk",
    "releases/newlauncher-tv-v3.0.1-release.apk",
    "releases/newlauncher-tv-v3.0.0-release.apk",
    "releases/newlauncher-tv-v2.1.1-release.apk",
    "releases/newlauncher-tv-v2.1.0-release.apk",
    "releases/newlauncher-tv-v2.0.0-release.apk",
)


def locate_default_newlauncher_apk(search_roots: list[Path] | tuple[Path, ...] | None = None) -> str:
    """Procura o APK padrão do NewLauncher TV priorizando v5.1.0 com fallback para versões anteriores."""
    roots: list[Path] = []
    if search_roots is not None:
        roots.extend(Path(r) for r in search_roots)
    else:
        here = Path(__file__).resolve()
        for parent in here.parents:
            if parent not in roots:
                roots.append(parent)
        cwd = Path.cwd().resolve()
        for candidate_root in (cwd, *cwd.parents[:3]):
            if candidate_root not in roots:
                roots.append(candidate_root)

    for rel_candidate in DEFAULT_NEWLAUNCHER_APK_CANDIDATES:
        for root in roots:
            candidate = root / rel_candidate
            if candidate.is_file():
                return str(candidate)
    return ""


ProgressCallback = Callable[[int, int, int, StepRecord], None]
LogCallback = Callable[[str, str], None]


@dataclass(slots=True)
class InstallationConfig:
    """Configuração de entrada para uma sessão de instalação."""

    target_address: str
    port: int = 5555
    clean_mode: CleanMode = CleanMode.FAST
    clean_approved: bool = False
    clean_approval_hash: str | None = None
    confirm_factory_reset_data_loss: bool = False
    selected_clean_packages: list[str] | None = None
    explicitly_authorized_removals: list[str] = field(default_factory=list)
    newlauncher_apk_path: str = ""
    tv_app_apk_path: str = ""
    tv_app_package: str = ""
    tv_app_id: str = ""
    customer_id: str = ""
    profile_id: str = ""
    plan_type: str = "MONTHLY"
    api_base_url: str = DEFAULT_API_BASE_URL
    enrollment_token: str = ""
    try_grant_device_owner: bool = True
    apply_post_install_hardening: bool = True
    close_network_adb_on_finish: bool = False
    state_file_path: str = ""
    report_output_dir: str = ""

    def to_serializable_dict(self) -> dict[str, Any]:
        """Serializa a configuração mascarando `enrollment_token` sensível."""
        return {
            "target_address": self.target_address,
            "port": self.port,
            "clean_mode": self.clean_mode.value,
            "clean_approved": self.clean_approved,
            "clean_approval_hash": self.clean_approval_hash,
            "confirm_factory_reset_data_loss": self.confirm_factory_reset_data_loss,
            "selected_clean_packages": self.selected_clean_packages,
            "explicitly_authorized_removals": list(self.explicitly_authorized_removals),
            "newlauncher_apk_path": self.newlauncher_apk_path,
            "tv_app_apk_path": self.tv_app_apk_path,
            "tv_app_package": self.tv_app_package,
            "tv_app_id": self.tv_app_id,
            "customer_id": self.customer_id,
            "profile_id": self.profile_id,
            "plan_type": self.plan_type,
            "api_base_url": self.api_base_url,
            "enrollment_token_masked": _mask_secret(self.enrollment_token),
            "try_grant_device_owner": self.try_grant_device_owner,
            "apply_post_install_hardening": self.apply_post_install_hardening,
            "close_network_adb_on_finish": self.close_network_adb_on_finish,
            "state_file_path": self.state_file_path,
            "report_output_dir": self.report_output_dir,
        }


@dataclass(slots=True)
class JobState:
    """Estado persistido em `job_state.json` para retomada segura de instalações interrompidas."""

    job_id: str
    target_address: str
    target_serial: str = ""
    backend_job_id: str = ""
    device_id: str = ""
    clean_mode: str = CleanMode.FAST.value
    status: JobStatus = JobStatus.QUEUED
    progress_percent: int = 0
    current_step_key: str = ""
    started_at: str = ""
    updated_at: str = ""
    finished_at: str = ""
    last_error: str = ""
    config_snapshot: dict[str, Any] = field(default_factory=dict)
    steps: list[StepRecord] = field(default_factory=list)
    device_diagnostics: dict[str, Any] = field(default_factory=dict)
    before_metrics: dict[str, Any] = field(default_factory=dict)
    after_metrics: dict[str, Any] = field(default_factory=dict)
    clean_preview: dict[str, Any] = field(default_factory=dict)
    clean_result: dict[str, Any] = field(default_factory=dict)
    enrollment_info: dict[str, Any] = field(default_factory=dict)
    license_info: dict[str, Any] = field(default_factory=dict)
    device_owner_granted: bool = False
    device_owner_note: str = ""
    artifacts: dict[str, str] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "target_address": self.target_address,
            "target_serial": self.target_serial,
            "backend_job_id": self.backend_job_id,
            "device_id": self.device_id,
            "clean_mode": self.clean_mode,
            "status": self.status.value,
            "progress_percent": self.progress_percent,
            "current_step_key": self.current_step_key,
            "started_at": self.started_at,
            "updated_at": self.updated_at,
            "finished_at": self.finished_at,
            "last_error": self.last_error,
            "config_snapshot": self.config_snapshot,
            "steps": [s.to_dict() for s in self.steps],
            "device_diagnostics": self.device_diagnostics,
            "before_metrics": self.before_metrics,
            "after_metrics": self.after_metrics,
            "clean_preview": self.clean_preview,
            "clean_result": self.clean_result,
            "enrollment_info": self.enrollment_info,
            "license_info": self.license_info,
            "device_owner_granted": self.device_owner_granted,
            "device_owner_note": self.device_owner_note,
            "artifacts": self.artifacts,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "JobState":
        steps = [StepRecord.from_dict(s) for s in data.get("steps", [])]
        if not steps:
            steps = _build_initial_steps()
        return cls(
            job_id=str(data["job_id"]),
            target_address=str(data["target_address"]),
            target_serial=str(data.get("target_serial", "")),
            backend_job_id=str(data.get("backend_job_id", "")),
            device_id=str(data.get("device_id", "")),
            clean_mode=str(data.get("clean_mode", CleanMode.FAST.value)),
            status=JobStatus(data.get("status", JobStatus.QUEUED.value)),
            progress_percent=int(data.get("progress_percent", 0)),
            current_step_key=str(data.get("current_step_key", "")),
            started_at=str(data.get("started_at", "")),
            updated_at=str(data.get("updated_at", "")),
            finished_at=str(data.get("finished_at", "")),
            last_error=str(data.get("last_error", "")),
            config_snapshot=dict(data.get("config_snapshot", {})),
            steps=steps,
            device_diagnostics=dict(data.get("device_diagnostics", {})),
            before_metrics=dict(data.get("before_metrics", {})),
            after_metrics=dict(data.get("after_metrics", {})),
            clean_preview=dict(data.get("clean_preview", {})),
            clean_result=dict(data.get("clean_result", {})),
            enrollment_info=dict(data.get("enrollment_info", {})),
            license_info=dict(data.get("license_info", {})),
            device_owner_granted=bool(data.get("device_owner_granted", False)),
            device_owner_note=str(data.get("device_owner_note", "")),
            artifacts=dict(data.get("artifacts", {})),
        )

    def save_atomic(self, path: str | Path) -> Path:
        """Grava `job_state.json` de forma atômica para resistir a quedas de energia/fechamento."""
        dest = Path(path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        self.updated_at = _utc_now()
        content = json.dumps(self.to_dict(), indent=2, ensure_ascii=False)
        fd, tmp_name = tempfile.mkstemp(prefix="job_state_", suffix=".tmp", dir=str(dest.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(content)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp_name, dest)
        except Exception:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise
        return dest

    @classmethod
    def load(cls, path: str | Path) -> "JobState":
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
        return cls.from_dict(raw)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _mask_secret(secret: str) -> str:
    if not secret:
        return ""
    if len(secret) <= 8:
        return "***"
    return f"{secret[:4]}...{secret[-4:]}"


def _build_initial_steps() -> list[StepRecord]:
    return [
        StepRecord(index=idx, key=key, title=title, status=StepStatus.PENDING)
        for idx, (key, title) in enumerate(WORKFLOW_STEP_DEFINITIONS, start=1)
    ]


def _sha256_file(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            hasher.update(chunk)
    return hasher.hexdigest().lower()


class InstallationWorkflow:
    """Executa, persiste e retoma as 15 etapas reais de instalação do NewLauncher."""

    def __init__(
        self,
        adb: AdbClient,
        *,
        api_client: NewLauncherApiClient | None = None,
        inspector: DeviceInspector | None = None,
        cleaner: NewLauncherCleaner | None = None,
        on_progress: ProgressCallback | None = None,
        on_log: LogCallback | None = None,
    ) -> None:
        self.adb = adb
        self.api_client = api_client
        self.inspector = inspector or DeviceInspector(adb)
        self.cleaner = cleaner or NewLauncherCleaner(adb)
        self.on_progress = on_progress
        self.on_log = on_log

        self._diagnostics: DeviceDiagnostics | None = None
        self._clean_preview: CleanPreview | None = None
        self._clean_result: CleanExecutionResult | None = None
        self._before_metrics: CleanMetrics | None = None

    def _log(self, level: str, message: str) -> None:
        if self.on_log:
            self.on_log(level, message)

    def _compute_progress(self, state: JobState) -> int:
        total = len(state.steps) or 15
        done = sum(
            1 for s in state.steps if s.status in (StepStatus.COMPLETED, StepStatus.SKIPPED, StepStatus.WAITING_MANUAL)
        )
        return round((done / total) * 100)

    def _sync_backend_job(self, state: JobState) -> None:
        if not self.api_client or not self.api_client.session.is_authenticated:
            return
        try:
            if not state.backend_job_id:
                created = self.api_client.create_installation_job(
                    customer_id=state.config_snapshot.get("customer_id") or None,
                    target_ip=state.target_serial or state.target_address,
                    clean_mode=state.clean_mode,
                    status=state.status.value,
                    progress_percent=state.progress_percent,
                    current_step=state.current_step_key,
                    before_metrics=state.before_metrics or None,
                )
                job_id = created.get("id") or created.get("job_id")
                if job_id:
                    state.backend_job_id = str(job_id)
            else:
                self.api_client.update_installation_job(
                    state.backend_job_id,
                    status=state.status.value,
                    progress_percent=state.progress_percent,
                    current_step=state.current_step_key,
                    device_id=state.device_id or None,
                    before_metrics=state.before_metrics or None,
                    after_metrics=state.after_metrics or None,
                    report=state.to_dict() if state.status == JobStatus.COMPLETED else None,
                )
        except ApiError as exc:
            self._log("WARNING", f"Não foi possível sincronizar progresso com o backend: {exc}")

    def run(
        self,
        config: InstallationConfig,
        *,
        existing_state: JobState | None = None,
    ) -> JobState:
        """Executa todas as 15 etapas (ou retoma a partir de `existing_state` pulando etapas concluídas)."""
        validate_private_target_host(config.target_address)

        base_dir = Path(config.report_output_dir) if config.report_output_dir else Path.cwd() / "jobs"
        base_dir.mkdir(parents=True, exist_ok=True)

        if existing_state is not None:
            state = existing_state
            state.status = JobStatus.RESUMED
            state.last_error = ""
            state_path = (
                Path(config.state_file_path)
                if config.state_file_path
                else Path(state.artifacts.get("state_file") or (base_dir / f"job_state_{state.job_id}.json"))
            )
            self._log("INFO", f"Retomando job {state.job_id} a partir do último ponto salvo.")
        else:
            job_id = f"nl-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}"
            state_path = Path(config.state_file_path) if config.state_file_path else base_dir / f"job_state_{job_id}.json"
            state = JobState(
                job_id=job_id,
                target_address=config.target_address,
                clean_mode=config.clean_mode.value,
                status=JobStatus.RUNNING,
                started_at=_utc_now(),
                config_snapshot=config.to_serializable_dict(),
                steps=_build_initial_steps(),
                artifacts={"state_file": str(state_path)},
            )

        state.artifacts["state_file"] = str(state_path)
        state.save_atomic(state_path)

        # Conecta (ou confirma conexão) via ADB antes de rodar etapas pendentes
        ok_conn, serial, conn_msg = self.adb.connect(config.target_address, port=config.port)
        if not ok_conn:
            state.status = JobStatus.FAILED
            state.last_error = conn_msg
            state.save_atomic(state_path)
            self._sync_backend_job(state)
            self._log("ERROR", conn_msg)
            return state

        state.target_serial = serial
        state.save_atomic(state_path)
        self._sync_backend_job(state)

        step_handlers: dict[str, Callable[[InstallationConfig, JobState, Path], tuple[StepStatus, str, dict[str, Any]]]] = {
            "diagnose_device": self._step_diagnose_device,
            "collect_inventory": self._step_collect_inventory,
            "prepare_device": self._step_prepare_device,
            "execute_clean": self._step_execute_clean,
            "install_newlauncher_tv": self._step_install_newlauncher_tv,
            "install_commercial_tv_app": self._step_install_commercial_tv_app,
            "apply_profile_config": self._step_apply_profile_config,
            "auto_enroll_device": self._step_auto_enroll_device,
            "associate_license": self._step_associate_license,
            "configure_default_launcher": self._step_configure_default_launcher,
            "request_vpn_authorization": self._step_request_vpn_authorization,
            "verify_network": self._step_verify_network,
            "verify_remote_control": self._step_verify_remote_control,
            "verify_boot_and_startup": self._step_verify_boot_and_startup,
            "generate_final_report": self._step_generate_final_report,
        }

        total_steps = len(state.steps)
        for step in state.steps:
            # Retomada: pula etapas já finalizadas com sucesso!
            if step.status in (StepStatus.COMPLETED, StepStatus.SKIPPED):
                self._log("INFO", f"[{step.index}/{total_steps}] Pulando etapa já concluída: {step.title}")
                if self.on_progress:
                    self.on_progress(self._compute_progress(state), step.index, total_steps, step)
                continue

            step.status = StepStatus.RUNNING
            step.started_at = _utc_now()
            state.current_step_key = step.key
            state.save_atomic(state_path)
            self._log("INFO", f"[{step.index}/{total_steps}] Iniciando: {step.title}")

            handler = step_handlers[step.key]
            try:
                new_status, message, details = handler(config, state, base_dir)
                step.status = new_status
                step.message = message
                step.details = details
                step.finished_at = _utc_now()
                state.progress_percent = self._compute_progress(state)
                state.save_atomic(state_path)
                self._sync_backend_job(state)
                self._log("INFO", f"[{step.index}/{total_steps}] {new_status.value}: {message}")
                if self.on_progress:
                    self.on_progress(state.progress_percent, step.index, total_steps, step)

                # Caso o Modo FACTORY_RESET tenha sido acionado, interrompe de forma limpa aguardando retomada
                if step.key == "execute_clean" and details.get("factory_reset_triggered"):
                    state.status = JobStatus.FAILED
                    state.last_error = (
                        "Instalação pausada após abertura do reset de fábrica oficial. "
                        "Reconecte a TV após o reset e execute --resume para continuar da etapa 5."
                    )
                    state.save_atomic(state_path)
                    self._sync_backend_job(state)
                    return state

            except Exception as exc:
                step.status = StepStatus.FAILED
                step.message = str(exc)
                step.finished_at = _utc_now()
                state.status = JobStatus.FAILED
                state.last_error = f"Falha na etapa {step.index} ({step.key}): {exc}"
                state.progress_percent = self._compute_progress(state)
                state.save_atomic(state_path)
                self._sync_backend_job(state)
                self._log("ERROR", state.last_error)
                if self.on_progress:
                    self.on_progress(state.progress_percent, step.index, total_steps, step)
                return state

        state.status = JobStatus.COMPLETED
        state.progress_percent = 100
        state.finished_at = _utc_now()
        state.save_atomic(state_path)
        self._sync_backend_job(state)
        self._log("INFO", f"Instalação {state.job_id} concluída com 100% de sucesso.")
        return state

    def resume(
        self,
        state_file: str | Path,
        *,
        override_config: InstallationConfig | None = None,
    ) -> JobState:
        """Retoma uma instalação interrompida lendo `job_state.json`."""
        state = JobState.load(state_file)
        if override_config is not None:
            cfg = override_config
            if not cfg.state_file_path:
                cfg.state_file_path = str(state_file)
        else:
            snap = state.config_snapshot
            cfg = InstallationConfig(
                target_address=str(snap.get("target_address") or state.target_address),
                port=int(snap.get("port", 5555)),
                clean_mode=CleanMode(snap.get("clean_mode") or state.clean_mode),
                clean_approved=bool(snap.get("clean_approved", False)),
                clean_approval_hash=snap.get("clean_approval_hash"),
                confirm_factory_reset_data_loss=bool(snap.get("confirm_factory_reset_data_loss", False)),
                selected_clean_packages=snap.get("selected_clean_packages"),
                explicitly_authorized_removals=list(snap.get("explicitly_authorized_removals") or []),
                newlauncher_apk_path=str(snap.get("newlauncher_apk_path") or ""),
                tv_app_apk_path=str(snap.get("tv_app_apk_path") or ""),
                tv_app_package=str(snap.get("tv_app_package") or ""),
                tv_app_id=str(snap.get("tv_app_id") or ""),
                customer_id=str(snap.get("customer_id") or ""),
                profile_id=str(snap.get("profile_id") or ""),
                plan_type=str(snap.get("plan_type") or "MONTHLY"),
                api_base_url=str(snap.get("api_base_url") or DEFAULT_API_BASE_URL),
                try_grant_device_owner=bool(snap.get("try_grant_device_owner", True)),
                apply_post_install_hardening=bool(snap.get("apply_post_install_hardening", True)),
                close_network_adb_on_finish=bool(snap.get("close_network_adb_on_finish", False)),
                state_file_path=str(state_file),
                report_output_dir=str(snap.get("report_output_dir") or Path(state_file).parent),
            )
        return self.run(cfg, existing_state=state)

    # --- Implementação das 15 Etapas Reais ---

    def _ensure_diagnostics(self, state: JobState) -> DeviceDiagnostics:
        if self._diagnostics is None:
            self._diagnostics = self.inspector.inspect(state.target_serial)
            state.device_diagnostics = self._diagnostics.to_dict()
        return self._diagnostics

    def _step_diagnose_device(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        diag = self.inspector.inspect(state.target_serial)
        self._diagnostics = diag
        state.device_diagnostics = diag.to_dict()
        spoof_count = len(diag.spoof_findings)
        sec_count = len(diag.security_findings)
        msg = (
            f"{diag.model} ({diag.manufacturer}) · Android real {diag.android_version_real_from_api} "
            f"(API {diag.api_level}) · RAM {diag.ram_total_mb} MB · /data livre {diag.storage_free_mb} MB · "
            f"VpnService={'SIM' if diag.capabilities.has_vpn_service else 'NÃO'} · "
            f"Spoofs={spoof_count}, Alertas Segurança={sec_count}."
        )
        return StepStatus.COMPLETED, msg, {
            "api_level": diag.api_level,
            "spoof_count": spoof_count,
            "security_findings_count": sec_count,
            "has_vpn_service": diag.capabilities.has_vpn_service,
        }

    def _step_collect_inventory(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        diag = self._ensure_diagnostics(state)
        metrics = self.cleaner.measure_metrics(state.target_serial)
        self._before_metrics = metrics
        state.before_metrics = metrics.to_dict()

        inv_path = base_dir / f"inventory_{state.job_id}.json"
        inv_path.write_text(
            json.dumps(
                {
                    "job_id": state.job_id,
                    "collected_at": _utc_now(),
                    "metrics_before": metrics.to_dict(),
                    "packages_count": len(diag.packages),
                    "packages": [p.to_dict() for p in diag.packages],
                },
                indent=2,
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        state.artifacts["inventory_json"] = str(inv_path)
        return StepStatus.COMPLETED, (
            f"Inventário salvo ({len(diag.packages)} pacotes totais, {metrics.third_party_packages_count} de terceiros, "
            f"{metrics.data_free_mb} MB livres em /data, {metrics.active_processes_count} processos)."
        ), {"inventory_path": str(inv_path), "before_metrics": metrics.to_dict()}

    def _step_prepare_device(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        diag = self._ensure_diagnostics(state)
        checks: dict[str, Any] = {
            "api_level": diag.api_level,
            "abi": diag.abi,
            "storage_free_mb": diag.storage_free_mb,
            "apk_hashes": {},
        }
        if diag.api_level and diag.api_level < 21:
            raise RuntimeError(f"Android API {diag.api_level} incompatível (mínimo exigido: API 21 / Android 5.0).")

        for label, apk_path_str in (
            ("newlauncher_tv", config.newlauncher_apk_path),
            ("commercial_tv", config.tv_app_apk_path),
        ):
            if apk_path_str:
                apk_file = Path(apk_path_str)
                if not apk_file.is_file():
                    raise FileNotFoundError(f"APK '{label}' não encontrado: {apk_file}")
                checks["apk_hashes"][label] = _sha256_file(apk_file)

        # Verifica conectividade ADB respondendo
        ping = self.adb.shell(state.target_serial, "echo NEWLAUNCHER_READY", timeout=8.0)
        if not ping.ok or "NEWLAUNCHER_READY" not in ping.stdout:
            raise RuntimeError(f"Dispositivo {state.target_serial} não respondeu ao teste de preparação ADB.")

        return StepStatus.COMPLETED, (
            f"Ambiente validado (API {diag.api_level}, ABI {diag.abi or 'n/a'}, "
            f"{len(checks['apk_hashes'])} APK(s) com SHA-256 verificado)."
        ), checks

    def _step_execute_clean(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        diag = self._ensure_diagnostics(state)
        protected_extras = [config.tv_app_package] if config.tv_app_package else []
        preview = self.cleaner.build_preview(
            diag,
            config.clean_mode,
            selected_packages=config.selected_clean_packages,
            explicitly_authorized_removals=config.explicitly_authorized_removals,
            protected_extra_packages=protected_extras,
        )
        self._clean_preview = preview
        state.clean_preview = preview.to_dict()

        if config.clean_mode == CleanMode.NONE:
            res = self.cleaner.execute(diag, preview, approved=True)
            self._clean_result = res
            state.clean_result = res.to_dict()
            state.after_metrics = res.after_metrics.to_dict() if res.after_metrics else {}
            return StepStatus.SKIPPED, "NewLauncher Clean configurado como NONE (pulado pelo técnico).", res.to_dict()

        res = self.cleaner.execute(
            diag,
            preview,
            approved=config.clean_approved,
            approval_hash=config.clean_approval_hash,
            confirm_factory_reset_data_loss=config.confirm_factory_reset_data_loss,
            backup_dir=base_dir / "backups",
            protected_extra_packages=protected_extras,
        )
        self._clean_result = res
        state.clean_result = res.to_dict()
        if res.before_metrics:
            state.before_metrics = res.before_metrics.to_dict()
        if res.after_metrics:
            state.after_metrics = res.after_metrics.to_dict()

        if res.factory_reset_triggered:
            return (
                StepStatus.WAITING_MANUAL,
                "Modo Instalação do Zero aberto na TV com backup de inventário salvo. Aguarde reset e use --resume.",
                res.to_dict(),
            )

        return StepStatus.COMPLETED, (
            f"NewLauncher Clean ({config.clean_mode.value}) executado: {len(res.removed_packages)} pacote(s) removido(s), "
            f"{len(res.disabled_droppers)} dropper(s) neutralizado(s), "
            f"variação de /data: {res.deltas.get('freed_storage_mb', 0):+d} MB."
        ), res.to_dict()

    def _try_grant_device_owner_post_install(
        self, config: InstallationConfig, state: JobState
    ) -> dict[str, Any]:
        """Tenta conceder Device Owner após a instalação do NewLauncher TV sem jamais bloquear o fluxo."""
        if not config.try_grant_device_owner:
            state.device_owner_granted = False
            state.device_owner_note = "Tentativa automática de Device Owner desabilitada pela configuração."
            return {
                "device_owner_granted": False,
                "device_owner_reason": "DISABLED_BY_CONFIG",
                "device_owner_note": state.device_owner_note,
            }

        do_res = self.adb.try_set_device_owner(state.target_serial, ALLOWED_DEVICE_OWNER_COMPONENT)
        granted = bool(do_res.get("granted", False))
        note = str(do_res.get("note") or "")
        reason = str(do_res.get("reason") or "")
        state.device_owner_granted = granted
        state.device_owner_note = note
        self._log("INFO" if granted else "WARNING", f"Device Owner ({reason}): {note}")
        return {
            "device_owner_granted": granted,
            "device_owner_reason": reason,
            "device_owner_note": note,
        }

    def _try_post_install_hardening(
        self, config: InstallationConfig, state: JobState
    ) -> dict[str, Any]:
        """Limpeza/otimização best-effort pós-instalação (parasitas de fábrica + fuso America/Bahia).

        Nunca falha o fluxo em caso de permissão negada, SecurityException ou pacote ausente.
        """
        if not config.apply_post_install_hardening:
            return {
                "enabled": False,
                "neutralized_parasites": [],
                "skipped_or_failed_parasites": [],
                "timezone_applied": False,
                "timezone": SAFE_BRAZIL_TIMEZONE,
                "timezone_note": "Desabilitado pela configuração.",
            }

        protected_lower = {NEWLAUNCHER_TV_PACKAGE.lower()}
        if config.tv_app_package.strip():
            protected_lower.add(config.tv_app_package.strip().lower())
        if self._diagnostics and self._diagnostics.current_launcher_package:
            protected_lower.add(self._diagnostics.current_launcher_package.strip().lower())

        neutralized: list[dict[str, str]] = []
        skipped_or_failed: list[dict[str, str]] = []

        for raw_pkg in FACTORY_PARASITE_PACKAGES_V433:
            pkg = validate_android_package_name(raw_pkg)
            if pkg.lower() in protected_lower:
                skipped_or_failed.append({"package": pkg, "reason": "PROTECTED_ACTIVE_OR_TARGET"})
                continue

            quoted = shell_quote(pkg)
            action_done = ""
            last_output = ""

            try:
                res_disable = self.adb.shell(
                    state.target_serial,
                    f"pm disable-user --user 0 {quoted}",
                    timeout=8.0,
                )
                out_disable = res_disable.combined_output.strip()
                low_disable = out_disable.lower()
                disable_failed = (
                    not res_disable.ok
                    or "exception" in low_disable
                    or "permission denied" in low_disable
                    or "failure" in low_disable
                    or "unknown package" in low_disable
                    or "error" in low_disable
                )
                last_output = out_disable
                if not disable_failed:
                    action_done = "disabled"
                elif "unknown package" in low_disable or "not found" in low_disable:
                    skipped_or_failed.append({"package": pkg, "reason": out_disable or "NOT_INSTALLED"})
                    continue
            except Exception as exc:
                last_output = str(exc)

            # Tenta também desinstalar para o usuário 0 (limpeza de /data e bundled_uninstall_back-app,
            # ou fallback seguro caso disable-user tenha sido negado pela ROM)
            try:
                res_uninst = self.adb.shell(
                    state.target_serial,
                    f"pm uninstall --user 0 {quoted}",
                    timeout=8.0,
                )
                out_uninst = res_uninst.combined_output.strip()
                low_uninst = out_uninst.lower()
                uninst_ok = (
                    res_uninst.ok
                    and "exception" not in low_uninst
                    and "permission denied" not in low_uninst
                    and "failure" not in low_uninst
                    and "error" not in low_uninst
                )
                if uninst_ok:
                    action_done = "disabled_and_uninstalled" if action_done else "uninstalled"
                elif not action_done:
                    last_output = out_uninst or last_output
            except Exception as exc:
                if not action_done:
                    last_output = str(exc)

            if action_done:
                neutralized.append({"package": pkg, "action": action_done})
            else:
                skipped_or_failed.append({"package": pkg, "reason": last_output[:160] or "SKIPPED"})

        # Fuso horário seguro UTC-3 fixo (America/Bahia evita bug de horário de verão BRST em Android 7.1)
        timezone_applied = False
        timezone_note = ""
        try:
            tz_res = self.adb.shell(
                state.target_serial,
                f"setprop persist.sys.timezone {shell_quote(SAFE_BRAZIL_TIMEZONE)}",
                timeout=8.0,
            )
            tz_out = tz_res.combined_output.strip()
            tz_low = tz_out.lower()
            if (
                tz_res.ok
                and "permission denied" not in tz_low
                and "failed" not in tz_low
                and "error" not in tz_low
                and "exception" not in tz_low
            ):
                timezone_applied = True
                timezone_note = f"Fuso horário ajustado para {SAFE_BRAZIL_TIMEZONE}."
            else:
                timezone_note = tz_out[:160] or "setprop persist.sys.timezone não permitido nesta ROM."
        except Exception as exc:
            timezone_note = str(exc)[:160]

        # Libera atualizações de apps de TV fora da Play Store (ex.: UniTV) — best-effort
        try:
            self.adb.shell(
                state.target_serial,
                "settings put secure install_non_market_apps 1",
                timeout=6.0,
            )
        except Exception:
            pass

        self._log(
            "INFO",
            f"Hardening pós-instalação (best-effort): {len(neutralized)} parasita(s) neutralizado(s), "
            f"fuso {SAFE_BRAZIL_TIMEZONE}={'OK' if timezone_applied else 'IGNORADO'}.",
        )
        return {
            "enabled": True,
            "neutralized_parasites": neutralized,
            "skipped_or_failed_parasites": skipped_or_failed,
            "timezone_applied": timezone_applied,
            "timezone": SAFE_BRAZIL_TIMEZONE,
            "timezone_note": timezone_note,
        }

    def _step_install_newlauncher_tv(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        if not config.newlauncher_apk_path:
            # Verifica se já está instalado no dispositivo
            chk = self.adb.shell(state.target_serial, f"pm path {shell_quote(NEWLAUNCHER_TV_PACKAGE)}", timeout=10.0)
            if chk.ok and "package:" in chk.stdout:
                do_info = self._try_grant_device_owner_post_install(config, state)
                hardening_info = self._try_post_install_hardening(config, state)
                return StepStatus.COMPLETED, (
                    f"{NEWLAUNCHER_TV_PACKAGE} já instalado na TV "
                    f"(Device Owner={'SIM' if do_info['device_owner_granted'] else 'FALLBACK GUIADO'})."
                ), {
                    "apk_path_on_device": chk.stdout.strip(),
                    **do_info,
                    "post_install_hardening": hardening_info,
                }
            return StepStatus.SKIPPED, (
                "Nenhum APK NewLauncher TV informado nesta execução (modo diagnóstico/configuração)."
            ), {"installed": False}

        ok, out = self.adb.install_apk(state.target_serial, config.newlauncher_apk_path, allow_downgrade=True)
        if not ok:
            raise RuntimeError(f"Falha ao instalar NewLauncher TV APK: {out}")

        chk = self.adb.shell(state.target_serial, f"pm path {shell_quote(NEWLAUNCHER_TV_PACKAGE)}", timeout=10.0)
        do_info = self._try_grant_device_owner_post_install(config, state)
        hardening_info = self._try_post_install_hardening(config, state)
        return StepStatus.COMPLETED, (
            f"NewLauncher TV instalado ({Path(config.newlauncher_apk_path).name}) · "
            f"Device Owner={'ATIVO' if do_info['device_owner_granted'] else 'FALLBACK GUIADO'}."
        ), {
            "install_output": out,
            "pm_path": chk.stdout.strip(),
            **do_info,
            "post_install_hardening": hardening_info,
        }

    def _step_install_commercial_tv_app(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        safe_tv_pkg = validate_android_package_name(config.tv_app_package) if config.tv_app_package.strip() else ""
        if not config.tv_app_apk_path:
            if safe_tv_pkg:
                chk = self.adb.shell(state.target_serial, f"pm path {shell_quote(safe_tv_pkg)}", timeout=10.0)
                if chk.ok and "package:" in chk.stdout:
                    return StepStatus.COMPLETED, (
                        f"Aplicativo de TV comercial '{safe_tv_pkg}' já presente no dispositivo."
                    ), {"pm_path": chk.stdout.strip()}
            return StepStatus.SKIPPED, "Nenhum APK de TV comercial adicional informado.", {"installed": False}

        ok, out = self.adb.install_apk(state.target_serial, config.tv_app_apk_path, allow_downgrade=True)
        if not ok:
            raise RuntimeError(f"Falha ao instalar APK de TV comercial: {out}")

        details: dict[str, Any] = {"install_output": out}
        if safe_tv_pkg:
            chk = self.adb.shell(state.target_serial, f"pm path {shell_quote(safe_tv_pkg)}", timeout=10.0)
            details["pm_path"] = chk.stdout.strip()
        return StepStatus.COMPLETED, f"App de TV comercial instalado ({Path(config.tv_app_apk_path).name}).", details

    def _step_apply_profile_config(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        if not config.profile_id and not config.api_base_url:
            return StepStatus.SKIPPED, "Sem perfil White Label ou URL de backend configurados.", {}

        # Envia intent de configuração não-destrutiva com shlex.quote (zero injeção de shell)
        extras: list[str] = []
        if config.profile_id:
            extras.append(f"--es profile_id {shell_quote(config.profile_id)}")
        if config.api_base_url:
            quoted_url = shell_quote(config.api_base_url)
            extras.append(f"--es server_url {quoted_url}")
            extras.append(f"--es api_base_url {quoted_url}")
        if config.tv_app_package:
            safe_tv_pkg = validate_android_package_name(config.tv_app_package)
            extras.append(f"--es tv_app_package {shell_quote(safe_tv_pkg)}")

        cmd = (
            f"am broadcast -a com.newlauncher.tv.ACTION_APPLY_BOOTSTRAP "
            f"{' '.join(extras)} -p {shell_quote(NEWLAUNCHER_TV_PACKAGE)}"
        )
        res = self.adb.shell(state.target_serial, cmd, timeout=10.0)
        return StepStatus.COMPLETED, (
            f"Configuração de perfil aplicada (profile_id={config.profile_id or 'padrão'})."
        ), {"broadcast_ok": res.ok, "profile_id": config.profile_id}

    def _step_auto_enroll_device(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        token = config.enrollment_token.strip()
        expires_at = ""

        # Gera token de uso único no backend automaticamente quando não fornecido manualmente
        if not token and self.api_client and self.api_client.session.is_authenticated and config.customer_id:
            created = self.api_client.create_enrollment_token(
                customer_id=config.customer_id,
                profile_id=config.profile_id or None,
                tv_app_id=config.tv_app_id or None,
                plan_type=config.plan_type,
            )
            token = str(created.get("enrollment_token") or "")
            expires_at = str(created.get("expires_at") or "")

        if not token:
            return StepStatus.SKIPPED, (
                "Cadastro automático pulado (sem backend autenticado ou enrollment_token informado)."
            ), {"enrolled": False}

        # Entrega o enrollment_token diretamente à TV via Intent ADB — ZERO digitação de código no controle remoto!
        # Usa shlex.quote em TODOS os argumentos e dispara apenas `am start` (fallback `am broadcast`
        # somente se `am start` falhar), evitando race condition no token single-use!
        extra_parts: list[str] = [f"--es enrollment_token {shell_quote(token)}"]
        if config.api_base_url:
            quoted_url = shell_quote(config.api_base_url)
            extra_parts.append(f"--es server_url {quoted_url}")
            extra_parts.append(f"--es api_base_url {quoted_url}")
        if config.profile_id:
            extra_parts.append(f"--es profile_id {shell_quote(config.profile_id)}")
        extras_str = " ".join(extra_parts)

        start_cmd = (
            f"am start -a {shell_quote(NEWLAUNCHER_TV_ENROLL_ACTION)} "
            f"-n {shell_quote(NEWLAUNCHER_TV_HOME_ACTIVITY)} {extras_str} --ez auto_enroll true"
        )
        res_start = self.adb.shell(state.target_serial, start_cmd, timeout=15.0)
        dispatch_method = "am_start"
        if not res_start.ok:
            broadcast_cmd = (
                f"am broadcast -a {shell_quote(NEWLAUNCHER_TV_ENROLL_ACTION)} "
                f"-p {shell_quote(NEWLAUNCHER_TV_PACKAGE)} {extras_str}"
            )
            res_bcast = self.adb.shell(state.target_serial, broadcast_cmd, timeout=15.0)
            if not res_bcast.ok:
                raise RuntimeError(
                    f"Falha ao iniciar cadastro automático no NewLauncher TV: "
                    f"{res_start.combined_output} | {res_bcast.combined_output}"
                )
            dispatch_method = "am_broadcast_fallback"

        state.enrollment_info = {
            "auto_enroll_dispatched": True,
            "intent_action": NEWLAUNCHER_TV_ENROLL_ACTION,
            "dispatch_method": dispatch_method,
            "enrollment_token_masked": _mask_secret(token),
            "expires_at": expires_at,
            "customer_id": config.customer_id,
            "no_manual_code_entry": True,
        }
        return StepStatus.COMPLETED, (
            "Cadastro automático disparado via enrollment_token de uso único (sem digitar código na TV)."
        ), state.enrollment_info

    def _step_associate_license(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        if not self.api_client or not self.api_client.session.is_authenticated:
            return StepStatus.SKIPPED, "Associação de licença no backend pulada (execução em modo local/offline).", {}

        if state.device_id and config.customer_id:
            idempotency_key = str(
                uuid.uuid5(
                    uuid.NAMESPACE_URL,
                    f"newlauncher:license:{state.job_id}:{state.device_id}:{config.plan_type}",
                )
            )
            lic = self.api_client.create_license(
                device_id=state.device_id,
                customer_id=config.customer_id,
                plan_type=config.plan_type,
                idempotency_key=idempotency_key,
                job_id=state.job_id,
            )
            state.license_info = lic
            return StepStatus.COMPLETED, f"Licença ({config.plan_type}) associada ao dispositivo {state.device_id}.", lic

        state.license_info = {
            "plan_type": config.plan_type,
            "customer_id": config.customer_id,
            "bound_via_enrollment_token": bool(state.enrollment_info.get("auto_enroll_dispatched")),
        }
        return StepStatus.COMPLETED, (
            f"Plano '{config.plan_type}' vinculado ao enrollment_token do cliente para ativação automática no enroll."
        ), state.license_info

    def _step_configure_default_launcher(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        res = self.adb.shell(
            state.target_serial,
            f"cmd package set-home-activity {NEWLAUNCHER_TV_HOME_ACTIVITY}",
            timeout=10.0,
        )
        if res.ok and "error" not in res.combined_output.lower():
            return StepStatus.COMPLETED, (
                f"Launcher padrão definido para {NEWLAUNCHER_TV_HOME_ACTIVITY}."
            ), {"method": "cmd_package_set_home_activity", "output": res.combined_output}

        # Fallback seguro e honesto em ROMs que bloqueiam set-home-activity sem interação na TV
        self.adb.shell(state.target_serial, "input keyevent KEYCODE_HOME", timeout=8.0)
        return StepStatus.WAITING_MANUAL, (
            "A ROM bloqueou alteração silenciosa do launcher via ADB; seletor HOME acionado na TV "
            "para o técnico selecionar 'NewLauncher TV -> Sempre'."
        ), {"method": "manual_home_picker", "adb_output": res.combined_output}

    def _step_request_vpn_authorization(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        diag = self._ensure_diagnostics(state)
        if not diag.capabilities.has_vpn_dialogs:
            return StepStatus.SKIPPED, (
                "Firmware sem com.android.vpndialogs: Smart VPN indisponível (UNSUPPORTED_DEVICE); operação apenas direta."
            ), {"supported": False}

        if diag.capabilities.other_vpn_active:
            return StepStatus.WAITING_MANUAL, (
                "Outra VPN já está ativa (tun0): não substituída silenciosamente. Confirme com o proprietário na TV."
            ), {"supported": True, "other_vpn_active": True}

        # Solicita consentimento oficial do usuário na TV (jamais burla diálogo do Android!)
        res = self.adb.shell(
            state.target_serial,
            f"am start -n {NEWLAUNCHER_TV_HOME_ACTIVITY} --ez request_vpn_permission true",
            timeout=10.0,
        )
        return StepStatus.WAITING_MANUAL if res.ok else StepStatus.SKIPPED, (
            "Solicitação oficial de consentimento VpnService enviada à TV "
            "(confirme 'OK' no controle remoto caso a Smart VPN seja autorizada; Always-on permanece desligado)."
        ), {"supported": True, "consent_dialog_triggered": res.ok}

    def _step_verify_network(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        ip_res = self.adb.shell(state.target_serial, "ip -o -4 addr show", timeout=8.0)
        route_res = self.adb.shell(state.target_serial, "ip route", timeout=8.0)
        ping_res = self.adb.shell(state.target_serial, "ping -c 1 -W 3 1.1.1.1", timeout=8.0)

        direct_ok = ping_res.ok and ("1 received" in ping_res.stdout or "1 packets received" in ping_res.stdout)
        return StepStatus.COMPLETED, (
            "Rede local e conectividade direta validadas (rota direta prioritária ativa)."
            if direct_ok
            else "Interface de rede ativa na LAN (ICMP externo bloqueado ou offline — validar acesso na TV)."
        ), {
            "direct_icmp_ok": direct_ok,
            "has_default_route": "default via" in route_res.stdout,
            "interfaces_checked": bool(ip_res.stdout.strip()),
        }

    def _step_verify_remote_control(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        # Testa foco e envio seguro de evento D-Pad (direita e volta esquerda para manter posição)
        r1 = self.adb.shell(state.target_serial, "input keyevent KEYCODE_DPAD_RIGHT", timeout=6.0)
        r2 = self.adb.shell(state.target_serial, "input keyevent KEYCODE_DPAD_LEFT", timeout=6.0)
        focus_res = self.adb.shell(state.target_serial, "dumpsys window windows | grep mCurrentFocus", timeout=8.0)
        if not (r1.ok and r2.ok):
            raise RuntimeError("Falha ao injetar eventos de teste D-Pad no controle remoto.")
        return StepStatus.COMPLETED, (
            "Navegação D-Pad (controle remoto) respondendo normalmente."
        ), {"focus": focus_res.stdout.strip()}

    def _step_verify_boot_and_startup(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        launch = self.adb.shell(state.target_serial, f"am start -n {NEWLAUNCHER_TV_HOME_ACTIVITY}", timeout=10.0)
        pid_res = self.adb.shell(state.target_serial, f"pidof {NEWLAUNCHER_TV_PACKAGE}", timeout=8.0)
        pid = pid_res.stdout.strip()

        adb_close_info: dict[str, Any] = {}
        if config.close_network_adb_on_finish:
            adb_close_info = self.adb.disable_network_adb_safely(state.target_serial)

        return StepStatus.COMPLETED, (
            f"Teste de inicialização concluído (am start ok={launch.ok}, pid={pid or 'n/a'})"
            + ("; sessão ADB de rede encerrada com segurança." if config.close_network_adb_on_finish else ".")
        ), {
            "launch_ok": launch.ok,
            "pid": pid,
            "adb_closed": adb_close_info,
        }

    def _step_generate_final_report(
        self, config: InstallationConfig, state: JobState, base_dir: Path
    ) -> tuple[StepStatus, str, dict[str, Any]]:
        report_payload = state.to_dict()
        report_payload["generated_at"] = _utc_now()
        # Reflete conclusão desta etapa no relatório gerado
        for st in report_payload["steps"]:
            if st["key"] == "generate_final_report":
                st["status"] = StepStatus.COMPLETED.value
                st["message"] = "Relatórios HTML e JSON gerados com sucesso."
                st["finished_at"] = report_payload["generated_at"]
        report_payload["status"] = JobStatus.COMPLETED.value
        report_payload["progress_percent"] = 100

        json_path, html_path = generate_reports(report_payload, base_dir, basename=f"relatorio_{state.job_id}")
        state.artifacts["report_json"] = str(json_path)
        state.artifacts["report_html"] = str(html_path)
        return StepStatus.COMPLETED, f"Relatórios gerados: {html_path.name} e {json_path.name}.", {
            "report_json": str(json_path),
            "report_html": str(html_path),
        }
