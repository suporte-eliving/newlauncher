"""Modelos de dados tipados para o NewLauncher Installer e NewLauncher Clean."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import Enum
from typing import Any


class CleanMode(str, Enum):
    """Modos suportados pelo módulo NewLauncher Clean (Seção 12)."""

    NONE = "NONE"
    FAST = "FAST"
    DEEP = "DEEP"
    FACTORY_RESET = "FACTORY_RESET"


class PackageClassification(str, Enum):
    """Classificação de segurança e elegibilidade de um aplicativo instalado."""

    PROTECTED_FIRMWARE = "PROTECTED_FIRMWARE"
    PRESERVED_CLIENT_APP = "PRESERVED_CLIENT_APP"
    PLATFORM_PROTECTED = "PLATFORM_PROTECTED"
    SUSPICIOUS_DROPPER = "SUSPICIOUS_DROPPER"
    THIRD_PARTY_CANDIDATE = "THIRD_PARTY_CANDIDATE"
    SYSTEM_UNTOUCHED = "SYSTEM_UNTOUCHED"


class JobStatus(str, Enum):
    """Estados oficiais compatíveis com `installation_jobs.status`."""

    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    RESUMED = "RESUMED"


class StepStatus(str, Enum):
    """Estado individual de cada uma das 15 etapas do fluxo."""

    PENDING = "PENDING"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    SKIPPED = "SKIPPED"
    FAILED = "FAILED"
    WAITING_MANUAL = "WAITING_MANUAL"


@dataclass(slots=True)
class DiscoveredDevice:
    """Dispositivo detectado na LAN (porta 5555, mDNS ou USB)."""

    address: str
    port: int | None = 5555
    transport: str = "tcpip"  # usb | tcpip | mdns_connect | mdns_pair
    state: str = "reachable"
    model_hint: str = ""
    product_hint: str = ""
    needs_pairing: bool = False
    guidance: str = ""

    @property
    def serial(self) -> str:
        if self.transport == "usb" or self.port is None:
            return self.address
        if ":" in self.address:
            return self.address
        return f"{self.address}:{self.port}"

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["serial"] = self.serial
        return data


@dataclass(slots=True)
class InstalledPackage:
    """Aplicativo instalado coletado via `pm list packages`."""

    package_name: str
    apk_path: str = ""
    is_system: bool = False
    is_third_party: bool = False
    enabled: bool = True

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class SpoofFinding:
    """Indicador de adulteração/spoof de hardware ou versão Android na ROM."""

    code: str
    severity: str  # INFO | WARNING | CRITICAL
    claimed_value: str
    actual_value: str
    message: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class SecurityFinding:
    """Achado de segurança no dispositivo (userdebug, ADB aberto, dropper)."""

    code: str
    severity: str  # INFO | WARNING | CRITICAL
    title: str
    detail: str
    package_name: str | None = None
    in_system_partition: bool = False
    recommendation: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class DeviceCapabilities:
    """Capacidades técnicas reais verificadas via ADB (compatível com /device/enroll)."""

    has_vpn_service: bool = False
    has_vpn_dialogs: bool = False
    supports_per_app_vpn: bool = False
    shared_uid_risk: bool = False
    has_gms: bool = False
    is_device_owner: bool = False
    adb_wifi_supported: bool = False
    ethernet_available: bool = False
    other_vpn_active: bool = False
    can_set_default_launcher_via_adb: bool = False
    management_capability: str = "STANDARD_ADB"
    firmware_notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class DeviceDiagnostics:
    """Diagnóstico completo de um dispositivo Android / TV Box."""

    serial: str
    local_ip: str = ""
    model: str = "Desconhecido"
    manufacturer: str = "Desconhecido"
    brand: str = ""
    board_platform: str = ""
    android_version_reported: str = ""
    android_version_real_from_api: str = ""
    api_level: int = 0
    firmware_build: str = ""
    build_fingerprint: str = ""
    build_type: str = ""
    build_tags: str = ""
    abi: str = ""
    supported_abis: list[str] = field(default_factory=list)
    cpu_info: str = ""
    cpu_cores: int = 0
    ram_total_mb: int = 0
    ram_available_mb: int = 0
    storage_total_mb: int = 0
    storage_free_mb: int = 0
    resolution: str = ""
    density_dpi: int = 0
    current_launcher: str = ""
    current_launcher_package: str = ""
    adb_available: bool = True
    adb_secure: bool = True
    adb_tcp_port: int | None = None
    packages: list[InstalledPackage] = field(default_factory=list)
    system_packages_count: int = 0
    third_party_packages_count: int = 0
    capabilities: DeviceCapabilities = field(default_factory=DeviceCapabilities)
    spoof_findings: list[SpoofFinding] = field(default_factory=list)
    security_findings: list[SecurityFinding] = field(default_factory=list)
    suspected_firmware_compromise: bool = False
    honest_recommendations: list[str] = field(default_factory=list)
    collected_at: str = ""

    def to_enroll_hardware_payload(self) -> dict[str, Any]:
        """Formato compatível com `POST /api/v1/device/enroll`."""
        return {
            "model": self.model,
            "manufacturer": self.manufacturer,
            "android_version": self.android_version_real_from_api or self.android_version_reported,
            "api_level": self.api_level,
            "firmware_build": self.firmware_build,
            "abi": self.abi,
            "cpu_info": self.cpu_info,
            "ram_mb": self.ram_total_mb,
            "storage_total_mb": self.storage_total_mb,
            "storage_free_mb": self.storage_free_mb,
            "resolution": self.resolution,
            "local_ip": self.local_ip,
            "current_launcher": self.current_launcher,
        }

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class CleanMetrics:
    """Medição real de estado do sistema ANTES e DEPOIS do NewLauncher Clean."""

    measured_at: str
    data_total_mb: int = 0
    data_free_mb: int = 0
    third_party_packages_count: int = 0
    active_processes_count: int = 0
    load_avg_1m: float = 0.0
    load_avg_5m: float = 0.0
    load_avg_15m: float = 0.0
    mem_available_mb: int = 0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class CleanActionItem:
    """Item avaliado pelo NewLauncher Clean para remoção, neutralização, proteção ou otimização."""

    package_name: str
    classification: PackageClassification
    action: str  # REMOVE | DISABLE_DROPPER_SAFE | ALREADY_NEUTRALIZED | KEEP_PROTECTED | KEEP_PRESERVED | WARN_FIRMWARE_ONLY | OPTIMIZE
    reason: str
    apk_path: str = ""
    removable: bool = False
    requires_explicit_user_authorization: bool = False

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["classification"] = self.classification.value
        return data


@dataclass(slots=True)
class CleanPreview:
    """Preview obrigatório gerado antes da execução do NewLauncher Clean."""

    mode: CleanMode
    device_serial: str
    generated_at: str
    approval_hash: str
    items_to_remove: list[CleanActionItem] = field(default_factory=list)
    items_to_disable: list[CleanActionItem] = field(default_factory=list)
    items_already_neutralized: list[CleanActionItem] = field(default_factory=list)
    items_protected: list[CleanActionItem] = field(default_factory=list)
    items_preserved: list[CleanActionItem] = field(default_factory=list)
    suspicious_items: list[CleanActionItem] = field(default_factory=list)
    safe_optimizations: list[dict[str, str]] = field(default_factory=list)
    cache_cleanup_actions: list[str] = field(default_factory=list)
    explicit_warnings: list[str] = field(default_factory=list)
    firmware_compromise_detected: bool = False
    honest_recovery_guidance: str = ""
    requires_factory_reset_confirmation: bool = False
    post_reset_resume_guide: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode.value,
            "device_serial": self.device_serial,
            "generated_at": self.generated_at,
            "approval_hash": self.approval_hash,
            "items_to_remove": [item.to_dict() for item in self.items_to_remove],
            "items_to_disable": [item.to_dict() for item in self.items_to_disable],
            "items_already_neutralized": [item.to_dict() for item in self.items_already_neutralized],
            "items_protected": [item.to_dict() for item in self.items_protected],
            "items_preserved": [item.to_dict() for item in self.items_preserved],
            "suspicious_items": [item.to_dict() for item in self.suspicious_items],
            "safe_optimizations": list(self.safe_optimizations),
            "cache_cleanup_actions": list(self.cache_cleanup_actions),
            "explicit_warnings": list(self.explicit_warnings),
            "firmware_compromise_detected": self.firmware_compromise_detected,
            "honest_recovery_guidance": self.honest_recovery_guidance,
            "requires_factory_reset_confirmation": self.requires_factory_reset_confirmation,
            "post_reset_resume_guide": list(self.post_reset_resume_guide),
        }


@dataclass(slots=True)
class CleanExecutionResult:
    """Resultado real da execução do NewLauncher Clean com medição antes/depois."""

    mode: CleanMode
    executed: bool
    approval_hash: str
    before_metrics: CleanMetrics | None = None
    after_metrics: CleanMetrics | None = None
    removed_packages: list[str] = field(default_factory=list)
    failed_removals: list[dict[str, str]] = field(default_factory=list)
    blocked_removals: list[dict[str, str]] = field(default_factory=list)
    disabled_droppers: list[str] = field(default_factory=list)
    failed_disables: list[dict[str, str]] = field(default_factory=list)
    blocked_disables: list[dict[str, str]] = field(default_factory=list)
    optimizations_applied: list[dict[str, str]] = field(default_factory=list)
    cache_actions_applied: list[str] = field(default_factory=list)
    inventory_backup_path: str = ""
    factory_reset_triggered: bool = False
    session_expected_to_survive: bool = True
    post_reset_resume_guide: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    deltas: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode.value,
            "executed": self.executed,
            "approval_hash": self.approval_hash,
            "before_metrics": self.before_metrics.to_dict() if self.before_metrics else None,
            "after_metrics": self.after_metrics.to_dict() if self.after_metrics else None,
            "removed_packages": list(self.removed_packages),
            "failed_removals": list(self.failed_removals),
            "blocked_removals": list(self.blocked_removals),
            "disabled_droppers": list(self.disabled_droppers),
            "failed_disables": list(self.failed_disables),
            "blocked_disables": list(self.blocked_disables),
            "optimizations_applied": list(self.optimizations_applied),
            "cache_actions_applied": list(self.cache_actions_applied),
            "inventory_backup_path": self.inventory_backup_path,
            "factory_reset_triggered": self.factory_reset_triggered,
            "session_expected_to_survive": self.session_expected_to_survive,
            "post_reset_resume_guide": list(self.post_reset_resume_guide),
            "warnings": list(self.warnings),
            "deltas": dict(self.deltas),
        }


@dataclass(slots=True)
class StepRecord:
    """Registro persistido de uma das 15 etapas do fluxo de instalação."""

    index: int
    key: str
    title: str
    status: StepStatus = StepStatus.PENDING
    started_at: str = ""
    finished_at: str = ""
    message: str = ""
    details: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "index": self.index,
            "key": self.key,
            "title": self.title,
            "status": self.status.value,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "message": self.message,
            "details": self.details,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "StepRecord":
        return cls(
            index=int(data["index"]),
            key=str(data["key"]),
            title=str(data["title"]),
            status=StepStatus(data.get("status", StepStatus.PENDING.value)),
            started_at=str(data.get("started_at", "")),
            finished_at=str(data.get("finished_at", "")),
            message=str(data.get("message", "")),
            details=dict(data.get("details", {})),
        )
