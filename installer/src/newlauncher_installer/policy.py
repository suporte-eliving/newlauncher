"""Política imutável de proteção anti-brick, preservação do cliente e contratos de segurança."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Final

# Fallback embutido sincronizado com contracts/security-policy.json (v2.0.0)
# para garantir funcionamento íntegro mesmo quando empacotado em .exe standalone.
EMBEDDED_SECURITY_POLICY: Final[dict] = {
    "schema_version": "2.0.0",
    "rule": "STRICT_POSITIVE_ALLOWLIST_ONLY",
    "never_route_through_vpn_packages": [
        "com.netflix.mediaclient",
        "com.netflix.ninja",
        "com.amazon.avod.thirdpartyclient",
        "com.amazon.amazonvideo.livingroom",
        "com.google.android.youtube",
        "com.google.android.youtube.tv",
        "com.google.android.youtube.tvkids",
        "com.google.android.apps.youtube.kids",
        "com.liskovsoft.smarttubetv",
        "com.liskovsoft.smarttubetv.beta",
        "com.disney.disneyplus",
        "com.wbd.stream",
        "com.hbo.hbonow",
        "com.globo.globotv",
        "com.spotify.tv.android",
        "com.spotify.music",
        "com.android.chrome",
        "org.mozilla.firefox",
        "com.opera.browser",
        "acr.browser.barebones",
        "com.android.vending",
        "com.google.android.gms",
        "com.google.android.gsf",
        "com.google.android.gsf.login",
        "android",
        "com.android.systemui",
        "com.android.settings",
        "com.android.tv.settings",
        "com.android.vpndialogs",
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.android.providers.downloads",
        "com.android.providers.settings",
        "com.android.webview",
        "com.google.android.webview",
        "com.newlauncher.tv",
        "com.tvguard.launcher",
    ],
    "never_route_prefixes": [
        "com.android.",
        "com.google.android.",
        "android.",
    ],
    "firmware_protected_anti_brick_packages": [
        "android",
        "com.android.systemui",
        "com.android.settings",
        "com.android.tv.settings",
        "com.android.vpndialogs",
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.android.providers.settings",
        "com.android.providers.media",
        "com.android.providers.downloads",
        "com.android.webview",
        "com.google.android.webview",
        "com.android.inputmethod.latin",
        "com.droidlogic.mboxlauncher",
        "com.google.android.gms",
        "com.android.vending",
        "com.newlauncher.tv",
        "com.tvguard.launcher",
        "com.tvguard.vpn",
    ],
}

# Pacotes adicionais imutáveis de proteção de firmware, HDMI/CEC, áudio/vídeo,
# controle remoto, Wi-Fi/Ethernet, IME e launchers de sistema (Seção 12).
EXTRA_IMMUTABLE_FIRMWARE_PACKAGES: Final[frozenset[str]] = frozenset(
    {
        "com.android.bluetooth",
        "com.android.bluetoothmidiservice",
        "com.android.certinstaller",
        "com.android.defcontainer",
        "com.android.documentsui",
        "com.android.externalstorage",
        "com.android.htmlviewer",
        "com.android.inputdevices",
        "com.android.keychain",
        "com.android.launcher",
        "com.android.launcher3",
        "com.android.location.fused",
        "com.android.networkstack",
        "com.android.networkstack.inprocess",
        "com.android.permissioncontroller",
        "com.android.proxyhandler",
        "com.android.se",
        "com.android.shell",
        "com.android.statementservice",
        "com.android.tv.launcher",
        "com.android.tv.ime",
        "com.android.wifi.resources",
        "com.google.android.gsf",
        "com.google.android.gsf.login",
        "com.google.android.inputmethod.latin",
        "com.google.android.leanbacklauncher",
        "com.google.android.permissioncontroller",
        "com.google.android.tvlauncher",
        "com.google.android.tv.remote.service",
        "com.google.android.webview",
        "com.leanback.ime",
    }
)

# Prefixos críticos de sistema, drivers de TV Box (Amlogic/Rockchip/Allwinner/Realtek),
# HDMI/CEC, áudio/vídeo, Wi-Fi/Ethernet, controle remoto e IME.
IMMUTABLE_FIRMWARE_PREFIXES: Final[tuple[str, ...]] = (
    "android.",
    "com.android.providers.",
    "com.android.inputmethod.",
    "com.android.networkstack.",
    "com.android.wifi.",
    "com.android.bluetooth.",
    "com.android.server.",
    "com.google.android.inputmethod.",
    "com.google.android.tv.remote.",
    "com.droidlogic.",
    "com.amlogic.",
    "com.rockchip.",
    "com.rockchips.",
    "com.softwinner.",
    "com.allwinner.",
    "com.realtek.",
    "com.hisilicon.",
    "com.mediatek.",
)

# Palavras-chave que, quando presentes em pacotes de SISTEMA (`-s`), garantem proteção anti-brick.
IMMUTABLE_SYSTEM_KEYWORDS: Final[tuple[str, ...]] = (
    "vpndialog",
    "packageinstaller",
    "settings",
    "systemui",
    "launcher",
    "hdmi",
    "cec",
    "remote",
    "keylayout",
    "inputmethod",
    "ime",
    "wifi",
    "ethernet",
    "audio",
    "media",
    "codec",
    "webview",
    "bluetooth",
)

# Apps populares preservados por padrão (NUNCA removidos sem autorização explícita do cliente/técnico).
DEFAULT_CLIENT_PRESERVED_PACKAGES: Final[frozenset[str]] = frozenset(
    {
        "com.netflix.mediaclient",
        "com.netflix.ninja",
        "com.amazon.avod.thirdpartyclient",
        "com.amazon.amazonvideo.livingroom",
        "com.google.android.youtube",
        "com.google.android.youtube.tv",
        "com.google.android.youtube.tvkids",
        "com.google.android.apps.youtube.kids",
        "com.liskovsoft.smarttubetv",
        "com.liskovsoft.smarttubetv.beta",
        "com.disney.disneyplus",
        "com.wbd.stream",
        "com.hbo.hbonow",
        "com.globo.globotv",
        "com.spotify.tv.android",
        "com.spotify.music",
    }
)

# Pacotes da plataforma NewLauncher (sempre protegidos contra remoção pelo Clean).
PLATFORM_PROTECTED_PACKAGES: Final[frozenset[str]] = frozenset(
    {
        "com.newlauncher.tv",
        "com.tvguard.launcher",
        "com.tvguard.vpn",
    }
)

# Assinaturas conhecidas de droppers/adware/botnets em TV Boxes genéricas (análise honesta).
SUSPICIOUS_DROPPER_EXACT: Final[frozenset[str]] = frozenset(
    {
        "com.adups.fota",
        "com.adups.fota.sysoper",
        "org.adups.fota",
        "com.shzhtxcz.txbox",
        "com.shzhtxcz.txcz.test",
        "com.uv.droid.uota",
        "com.uv.droid.uotaback",
        "com.android.pandora",
        "com.pandora.service",
        "com.badbox.service",
        "com.triada.core",
        "com.vo1d.service",
        "com.android.system.update",
        "com.android.vending.billing.inappbillingservice.coin",
        "com.google.android.update.service",
        "com.system.adservice",
        "com.ott.adpush",
        "com.tvbox.pushservice",
    }
)

SUSPICIOUS_DROPPER_KEYWORDS: Final[tuple[str, ...]] = (
    "adups",
    "pandora",
    "badbox",
    "triada",
    "vo1d",
    "adpush",
    "dropper",
    "silentinstall",
    "clicker",
    "proxyd",
)


def _candidate_policy_paths() -> list[Path]:
    paths: list[Path] = []
    # 1. Caminho empacotado PyInstaller (_MEIPASS)
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        paths.append(Path(meipass) / "contracts" / "security-policy.json")
        paths.append(Path(meipass) / "security-policy.json")
    # 2. Árvore do repositório newlauncher/contracts/security-policy.json
    here = Path(__file__).resolve()
    for parent in here.parents:
        candidate = parent / "contracts" / "security-policy.json"
        if candidate not in paths:
            paths.append(candidate)
    return paths


def load_security_policy(policy_path: Path | str | None = None) -> dict:
    """Carrega `contracts/security-policy.json` com fallback imutável embutido."""
    candidates: list[Path] = []
    if policy_path:
        candidates.append(Path(policy_path))
    candidates.extend(_candidate_policy_paths())

    for path in candidates:
        if path.is_file():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict) and "firmware_protected_anti_brick_packages" in loaded:
                    return loaded
            except (OSError, json.JSONDecodeError):
                continue
    return dict(EMBEDDED_SECURITY_POLICY)


def get_immutable_firmware_packages(policy: dict | None = None) -> frozenset[str]:
    """Retorna o conjunto imutável de pacotes que JAMAIS podem ser removidos."""
    effective = policy or load_security_policy()
    from_policy = set(effective.get("firmware_protected_anti_brick_packages", ()))
    return frozenset(from_policy | EXTRA_IMMUTABLE_FIRMWARE_PACKAGES | PLATFORM_PROTECTED_PACKAGES)


def is_immutable_firmware_package(
    package_name: str,
    *,
    is_system: bool = False,
    current_launcher_package: str = "",
    protected_extra_packages: set[str] | frozenset[str] | None = None,
    policy: dict | None = None,
) -> tuple[bool, str]:
    """Verifica se um pacote pertence à lista imutável de proteção anti-brick.

    Retorna `(True, motivo)` se o pacote NÃO puder ser removido sob nenhuma hipótese.
    """
    pkg = package_name.strip().lower()
    if not pkg:
        return True, "Nome de pacote inválido/vazio."

    immutable_exact = {p.lower() for p in get_immutable_firmware_packages(policy)}
    if pkg in immutable_exact:
        return True, "Pacote listado na proteção imutável de firmware/plataforma (anti-brick)."

    if current_launcher_package and pkg == current_launcher_package.strip().lower():
        return True, "Launcher ativo do sistema protegido contra remoção (anti-brick)."

    if protected_extra_packages:
        extras = {p.strip().lower() for p in protected_extra_packages if p}
        if pkg in extras:
            return True, "Aplicativo comercial/alvo protegido durante a instalação."

    # Prefixos críticos de firmware/drivers/IME/rede (mesmo se listados sem -s)
    for prefix in IMMUTABLE_FIRMWARE_PREFIXES:
        if pkg.startswith(prefix):
            # Exceção consciente: NÃO mascara malware de terceiros em /data/app fingindo ser sistema;
            # só protege via prefixo quando for pacote de sistema ou namespace crítico do Android/IME/launcher.
            if is_system or prefix in (
                "android.",
                "com.android.providers.",
                "com.android.inputmethod.",
                "com.google.android.inputmethod.",
                "com.android.networkstack.",
                "com.android.wifi.",
                "com.android.bluetooth.",
                "com.android.server.",
                "com.google.android.tv.remote.",
            ):
                return True, f"Prefixo crítico de sistema/firmware protegido ({prefix}*)."

    # Palavras-chave críticas em pacotes de sistema (-s)
    if is_system:
        for keyword in IMMUTABLE_SYSTEM_KEYWORDS:
            if keyword in pkg:
                return True, f"Componente de sistema protegido ({keyword}) — anti-brick."

    return False, ""


def is_default_client_preserved_package(package_name: str) -> bool:
    """Retorna True se o app pertence à lista de apps populares preservados por padrão."""
    return package_name.strip().lower() in DEFAULT_CLIENT_PRESERVED_PACKAGES


def is_never_route_vpn_package(package_name: str, policy: dict | None = None) -> bool:
    """Verifica se o pacote jamais pode entrar na allowlist da Smart VPN."""
    pkg = package_name.strip().lower()
    effective = policy or load_security_policy()
    exact = {p.lower() for p in effective.get("never_route_through_vpn_packages", ())}
    if pkg in exact:
        return True
    prefixes = tuple(str(p).lower() for p in effective.get("never_route_prefixes", ()))
    return any(pkg.startswith(prefix) for prefix in prefixes)
