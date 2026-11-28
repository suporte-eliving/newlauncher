"""Coleta REAL via ADB de diagnóstico de hardware, detecção de spoof e segurança."""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Final

from .adb_client import AdbClient
from .models import (
    DeviceCapabilities,
    DeviceDiagnostics,
    InstalledPackage,
    SecurityFinding,
    SpoofFinding,
)
from .policy import SUSPICIOUS_DROPPER_EXACT, SUSPICIOUS_DROPPER_KEYWORDS

# Mapeamento oficial Android API level -> versão real de mercado
API_TO_ANDROID_VERSION: Final[dict[int, str]] = {
    21: "5.0",
    22: "5.1",
    23: "6.0",
    24: "7.0",
    25: "7.1",
    26: "8.0",
    27: "8.1",
    28: "9",
    29: "10",
    30: "11",
    31: "12",
    32: "12L",
    33: "13",
    34: "14",
    35: "15",
    36: "16",
}

API_TO_MAJOR_VERSION: Final[dict[int, int]] = {
    21: 5,
    22: 5,
    23: 6,
    24: 7,
    25: 7,
    26: 8,
    27: 8,
    28: 9,
    29: 10,
    30: 11,
    31: 12,
    32: 12,
    33: 13,
    34: 14,
    35: 15,
    36: 16,
}

# Prefixo de sistema legítimo — se um pacote em `/data/app` imitar esses nomes sem ser de sistema,
# é forte indicador de dropper/adware em TV Box genérica.
IMPERSONATED_SYSTEM_PREFIXES: Final[tuple[str, ...]] = (
    "com.android.system",
    "com.android.update",
    "com.google.android.update",
    "com.rockchip.update",
    "com.softwinner.update",
)


def parse_getprop_output(raw: str) -> dict[str, str]:
    """Interpreta saída completa de `getprop` (`[chave]: [valor]`)."""
    props: dict[str, str] = {}
    pattern = re.compile(r"^\[([^\]]+)\]:\s*\[(.*)\]$")
    for line in raw.splitlines():
        m = pattern.match(line.strip())
        if m:
            props[m.group(1).strip()] = m.group(2).strip()
    return props


def parse_meminfo(raw: str) -> tuple[int, int]:
    """Interpreta `/proc/meminfo` retornando `(ram_total_mb, ram_available_mb)` reais."""
    values_kb: dict[str, int] = {}
    for line in raw.splitlines():
        m = re.match(r"^(\w+):\s+(\d+)\s*kB", line.strip(), flags=re.IGNORECASE)
        if m:
            values_kb[m.group(1)] = int(m.group(2))

    total_kb = values_kb.get("MemTotal", 0)
    if "MemAvailable" in values_kb:
        avail_kb = values_kb["MemAvailable"]
    else:
        # Android 7/kernel 3.10 antigo pode não expor MemAvailable
        avail_kb = values_kb.get("MemFree", 0) + values_kb.get("Buffers", 0) + values_kb.get("Cached", 0)
    return round(total_kb / 1024), round(avail_kb / 1024)


def parse_cpuinfo(raw: str) -> tuple[str, int]:
    """Interpreta `/proc/cpuinfo` retornando `(resumo_cpu, quantidade_nucleos)`."""
    cores = 0
    hardware = ""
    model_name = ""
    for line in raw.splitlines():
        stripped = line.strip()
        if re.match(r"^processor\s*:\s*\d+", stripped, flags=re.IGNORECASE):
            cores += 1
        elif stripped.lower().startswith("hardware") and ":" in stripped:
            hardware = stripped.split(":", 1)[1].strip()
        elif stripped.lower().startswith("model name") and ":" in stripped and not model_name:
            model_name = stripped.split(":", 1)[1].strip()
    summary = " / ".join(part for part in (hardware, model_name) if part) or "ARM/Desconhecido"
    return summary, cores


def _size_token_to_mb(token: str, default_unit_kb: bool = True) -> int:
    text = token.strip().upper()
    m = re.fullmatch(r"(\d+(?:\.\d+)?)([KMGT]?)(?:I?B)?", text)
    if not m:
        return 0
    value = float(m.group(1))
    unit = m.group(2)
    if not unit:
        return round(value / 1024) if default_unit_kb else round(value)
    multipliers = {
        "K": 1 / 1024,
        "M": 1.0,
        "G": 1024.0,
        "T": 1024.0 * 1024.0,
    }
    return round(value * multipliers[unit])


def parse_df_data(raw: str) -> tuple[int, int]:
    """Interpreta `df -k /data` ou `df /data` (Toybox/BusyBox Android 7–15) -> `(total_mb, free_mb)`."""
    lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
    if len(lines) < 2:
        return 0, 0

    header = lines[0].lower()
    is_kb_table = "1k-blocks" in header or "1024-blocks" in header

    # Junta eventuais linhas quebradas (quando nome do device é longo)
    data_rows: list[list[str]] = []
    buffer: list[str] = []
    for line in lines[1:]:
        parts = line.split()
        if len(parts) == 1:
            buffer = parts
            continue
        if buffer:
            parts = buffer + parts
            buffer = []
        data_rows.append(parts)

    target_row: list[str] | None = None
    for row in data_rows:
        if any(col == "/data" or col.endswith("/data") for col in row):
            target_row = row
            break
    if target_row is None and data_rows:
        target_row = data_rows[-1]
    if not target_row or len(target_row) < 4:
        return 0, 0

    # Formato típico: Filesystem Size Used Avail Use% Mounted
    # ou Android 7 legacy: /data 5.2G 1.4G 3.8G 4096
    size_col = target_row[1]
    avail_col = target_row[3]
    total_mb = _size_token_to_mb(size_col, default_unit_kb=is_kb_table)
    free_mb = _size_token_to_mb(avail_col, default_unit_kb=is_kb_table)
    return total_mb, free_mb


def parse_wm_size_density(size_raw: str, density_raw: str) -> tuple[str, int]:
    """Interpreta saída de `wm size` e `wm density`."""
    res_match = re.findall(r"(\d+x\d+)", size_raw)
    resolution = res_match[-1] if res_match else ""
    dens_match = re.findall(r"(\d+)", density_raw)
    dpi = int(dens_match[-1]) if dens_match else 0
    return resolution, dpi


def parse_local_ip(ip_raw: str, props: dict[str, str] | None = None) -> tuple[str, bool]:
    """Extrai IPv4 local (wlan0/eth0) e indica se há interface Ethernet (`eth0`)."""
    has_eth = False
    chosen_ip = ""
    eth_ip = ""
    wlan_ip = ""

    for line in ip_raw.splitlines():
        if "eth0" in line or "eth1" in line:
            has_eth = True
        m = re.search(r"\b(eth\d+|wlan\d+)\b.*?inet\s+(\d+\.\d+\.\d+\.\d+)", line)
        if m:
            iface, addr = m.group(1), m.group(2)
            if addr.startswith("127."):
                continue
            if iface.startswith("eth") and not eth_ip:
                eth_ip = addr
            elif iface.startswith("wlan") and not wlan_ip:
                wlan_ip = addr
            elif not chosen_ip:
                chosen_ip = addr

    if eth_ip:
        return eth_ip, True
    if wlan_ip:
        return wlan_ip, has_eth
    if chosen_ip:
        return chosen_ip, has_eth

    if props:
        for key in ("dhcp.eth0.ipaddress", "dhcp.wlan0.ipaddress", "net.dns1"):
            val = props.get(key, "").strip()
            if key.startswith("dhcp.") and re.fullmatch(r"\d+\.\d+\.\d+\.\d+", val):
                return val, has_eth or key.startswith("dhcp.eth")
    return "", has_eth


def parse_packages(list_f: str, list_s: str, list_3: str, list_d: str = "") -> list[InstalledPackage]:
    """Combina `pm list packages -f`, `-s`, `-3` e `-d` (desativados) em inventário estruturado."""
    sys_set = _extract_package_set(list_s)
    third_set = _extract_package_set(list_3)
    disabled_set = _extract_package_set(list_d)
    packages_map: dict[str, InstalledPackage] = {}

    for line in list_f.splitlines():
        line = line.strip()
        if not line.startswith("package:"):
            continue
        body = line[len("package:") :]
        if "=" in body:
            apk_path, pkg = body.rsplit("=", 1)
        else:
            apk_path, pkg = "", body
        pkg = pkg.strip()
        apk_path = apk_path.strip()
        if not pkg:
            continue
        is_sys = pkg in sys_set or apk_path.startswith(("/system/", "/vendor/", "/product/", "/system_ext/"))
        is_third = pkg in third_set or (not is_sys and apk_path.startswith("/data/"))
        packages_map[pkg] = InstalledPackage(
            package_name=pkg,
            apk_path=apk_path,
            is_system=is_sys,
            is_third_party=is_third,
            enabled=(pkg not in disabled_set),
        )

    # Garante pacotes presentes em -s ou -3 mesmo se -f falhar parcialmente
    for pkg in sys_set:
        if pkg not in packages_map:
            packages_map[pkg] = InstalledPackage(
                package_name=pkg, is_system=True, is_third_party=False, enabled=(pkg not in disabled_set)
            )
    for pkg in third_set:
        if pkg not in packages_map:
            packages_map[pkg] = InstalledPackage(
                package_name=pkg, is_system=False, is_third_party=True, enabled=(pkg not in disabled_set)
            )

    return sorted(packages_map.values(), key=lambda p: p.package_name)


def _extract_package_set(raw: str) -> set[str]:
    result: set[str] = set()
    for line in raw.splitlines():
        line = line.strip()
        if line.startswith("package:"):
            pkg = line[len("package:") :].strip()
            if "=" in pkg:
                pkg = pkg.rsplit("=", 1)[1].strip()
            if pkg:
                result.add(pkg)
    return result


def parse_current_launcher(raw: str) -> tuple[str, str]:
    """Interpreta saída de `cmd package resolve-activity --brief ... HOME` -> `(component, package)`."""
    for line in reversed(raw.splitlines()):
        stripped = line.strip()
        if "/" in stripped and not stripped.startswith(("priority=", "preferredOrder=")):
            # Ex: com.droidlogic.mboxlauncher/.Launcher
            token = stripped.split()[-1]
            if "/" in token:
                pkg = token.split("/", 1)[0]
                return token, pkg
    return "", ""


def detect_spoof_findings(
    props: dict[str, str],
    *,
    api_level: int,
    ram_total_mb: int,
    storage_total_mb: int,
    abi: str = "",
    supported_abis: list[str] | None = None,
) -> list[SpoofFinding]:
    """Detecta ROMs com versão Android, RAM ou armazenamento falsificados (ex: MXQ `rk322x`)."""
    findings: list[SpoofFinding] = []
    reported_release = props.get("ro.build.version.release", "").strip()
    real_version = API_TO_ANDROID_VERSION.get(api_level, "")
    expected_major = API_TO_MAJOR_VERSION.get(api_level)

    # 1. Spoof de versão Android vs API real (`ro.build.version.sdk`)
    if reported_release and expected_major is not None:
        m = re.match(r"^(\d+)", reported_release)
        if m:
            reported_major = int(m.group(1))
            if reported_major != expected_major:
                findings.append(
                    SpoofFinding(
                        code="SPOOF_ANDROID_VERSION",
                        severity="CRITICAL",
                        claimed_value=f"Android {reported_release}",
                        actual_value=f"Android {real_version} (API {api_level})",
                        message=(
                            f"ROM adulterada detectada: anuncia Android {reported_release}, mas "
                            f"ro.build.version.sdk={api_level} comprova Android {real_version} real."
                        ),
                    )
                )

    # 2a. Spoof de RAM no próprio kernel/meminfo em arquitetura 32-bit (ex.: MXQ rk322x reportando 255.218 MB!)
    ram_spoof_detected = False
    abi_list = [a.strip().lower() for a in (supported_abis or []) if a and a.strip()]
    primary_abi_lower = (abi or props.get("ro.product.cpu.abi", "")).strip().lower()
    if primary_abi_lower and primary_abi_lower not in abi_list:
        abi_list.insert(0, primary_abi_lower)
    has_64bit_abi = any("64" in a for a in abi_list)
    is_32bit_only = bool(abi_list) and not has_64bit_abi and any(
        a in ("armeabi-v7a", "armeabi", "x86", "mips") for a in abi_list
    )
    if is_32bit_only and ram_total_mb > 8192:
        ram_spoof_detected = True
        findings.append(
            SpoofFinding(
                code="SPOOF_RAM",
                severity="CRITICAL",
                claimed_value=f"{ram_total_mb} MB ({ram_total_mb / 1024.0:.1f} GB) em /proc/meminfo",
                actual_value=f"ABI 32-bit ({primary_abi_lower or abi_list[0]}) impossibilita > 8192 MB reais",
                message=(
                    f"RAM falsificada no próprio kernel/meminfo: arquitetura 32-bit "
                    f"({primary_abi_lower or abi_list[0]}) reporta {ram_total_mb} MB "
                    f"({ram_total_mb / 1024.0:.1f} GB), valor fisicamente impossível nesta plataforma."
                ),
            )
        )

    # 2b. Spoof de RAM (props de marketing/fake vs /proc/meminfo real)
    ram_claimed_gb = _extract_claimed_gb(
        props,
        prop_keys=(
            "ro.fake.ram",
            "ro.ramsize",
            "persist.sys.ramsize",
            "ro.product.mem.size",
            "ro.sys.ram",
        ),
        model_text=f"{props.get('ro.product.model', '')} {props.get('ro.build.display.id', '')}",
        kind="ram",
    )
    if not ram_spoof_detected and ram_claimed_gb is not None and ram_total_mb > 0:
        actual_gb = ram_total_mb / 1024.0
        if ram_claimed_gb >= actual_gb * 1.6 and (ram_claimed_gb - actual_gb) >= 1.0:
            findings.append(
                SpoofFinding(
                    code="SPOOF_RAM",
                    severity="WARNING",
                    claimed_value=f"{ram_claimed_gb:g} GB RAM",
                    actual_value=f"{ram_total_mb} MB ({actual_gb:.2f} GB) real em /proc/meminfo",
                    message=(
                        f"RAM possivelmente falsificada na ROM: anuncia {ram_claimed_gb:g} GB, "
                        f"mas /proc/meminfo confirma apenas {ram_total_mb} MB reais."
                    ),
                )
            )

    # 3. Spoof de armazenamento (props/modelo vs /data real)
    storage_claimed_gb = _extract_claimed_gb(
        props,
        prop_keys=(
            "ro.fake.rom",
            "ro.romsize",
            "persist.sys.romsize",
            "ro.product.rom.size",
            "ro.sys.storage",
        ),
        model_text=f"{props.get('ro.product.model', '')} {props.get('ro.build.display.id', '')}",
        kind="storage",
    )
    if storage_claimed_gb is not None and storage_total_mb > 0:
        actual_gb = storage_total_mb / 1024.0
        if storage_claimed_gb >= actual_gb * 2.0 and (storage_claimed_gb - actual_gb) >= 8.0:
            findings.append(
                SpoofFinding(
                    code="SPOOF_STORAGE",
                    severity="WARNING",
                    claimed_value=f"{storage_claimed_gb:g} GB",
                    actual_value=f"{storage_total_mb} MB ({actual_gb:.2f} GB) reais em /data",
                    message=(
                        f"Armazenamento possivelmente falsificado na ROM: anuncia {storage_claimed_gb:g} GB, "
                        f"mas /data real possui {storage_total_mb} MB ({actual_gb:.1f} GB)."
                    ),
                )
            )

    return findings


def _extract_claimed_gb(
    props: dict[str, str],
    *,
    prop_keys: tuple[str, ...],
    model_text: str,
    kind: str,
) -> float | None:
    for key in prop_keys:
        raw = props.get(key, "").strip()
        if not raw:
            continue
        m = re.search(r"(\d+(?:\.\d+)?)\s*(GB|G|MB|M)?", raw, flags=re.IGNORECASE)
        if m:
            val = float(m.group(1))
            unit = (m.group(2) or "GB").upper()
            return val / 1024.0 if unit.startswith("M") else val

    # Heurística comum em TV Box MXQ/TX3: ex. "MXQ Pro 5G 8GB/128GB" ou "16GB+256GB"
    pair = re.search(r"\b(\d{1,2})\s*GB?\s*[/+]\s*(\d{2,3})\s*GB?\b", model_text, flags=re.IGNORECASE)
    if pair:
        return float(pair.group(1)) if kind == "ram" else float(pair.group(2))
    return None


def analyze_security_findings(
    props: dict[str, str],
    packages: list[InstalledPackage],
) -> tuple[list[SecurityFinding], bool, list[str]]:
    """Avalia flags de firmware (`userdebug`, `ro.adb.secure`, `test-keys`) e droppers suspeitos."""
    findings: list[SecurityFinding] = []
    honest_recommendations: list[str] = []
    suspected_firmware_compromise = False

    build_type = props.get("ro.build.type", "").strip().lower()
    debuggable = props.get("ro.debuggable", "").strip()
    adb_secure = props.get("ro.adb.secure", "").strip()
    build_tags = props.get("ro.build.tags", "").strip().lower()
    tcp_port = props.get("service.adb.tcp.port", "").strip()

    if build_type in ("userdebug", "eng") or debuggable == "1":
        findings.append(
            SecurityFinding(
                code="BUILD_USERDEBUG",
                severity="WARNING",
                title=f"Firmware de desenvolvimento ({build_type or 'debuggable=1'})",
                detail=(
                    f"ro.build.type={build_type or 'desconhecido'}, ro.debuggable={debuggable or 'n/a'}. "
                    "Builds userdebug/eng reduzem o isolamento do sistema e são comuns em TV Boxes não certificadas."
                ),
                in_system_partition=True,
                recommendation="Manter o aparelho apenas em rede confiável e encerrar ADB de rede após instalar.",
            )
        )

    if adb_secure == "0":
        findings.append(
            SecurityFinding(
                code="ADB_INSECURE_NO_AUTH",
                severity="CRITICAL",
                title="ADB sem exigência de autenticação RSA (ro.adb.secure=0)",
                detail=(
                    "A ROM aceita conexões ADB sem aprovação prévia de chave criptográfica RSA na tela."
                    + (f" Porta TCP configurada: {tcp_port}." if tcp_port else "")
                ),
                in_system_partition=True,
                recommendation=(
                    "Desativar Depuração USB/Rede ao concluir a instalação e jamais expor o equipamento "
                    "ou a porta 5555 na internet pública."
                ),
            )
        )

    if "test-keys" in build_tags:
        findings.append(
            SecurityFinding(
                code="TEST_KEYS_FIRMWARE",
                severity="WARNING",
                title="Firmware assinado com chaves de teste (test-keys)",
                detail="ro.build.tags contém 'test-keys', indicando imagem sem assinatura comercial certificada.",
                in_system_partition=True,
                recommendation="Validar origem do equipamento e evitar contas pessoais sensíveis nesta TV Box.",
            )
        )

    # Inspeção transparente de pacotes suspeitos / droppers conhecidos
    for pkg in packages:
        lower = pkg.package_name.lower()
        apk_lower = pkg.apk_path.lower()
        in_sys_part = pkg.is_system or apk_lower.startswith(("/system/", "/vendor/", "/product/", "/system_ext/"))

        reason = ""
        if lower in SUSPICIOUS_DROPPER_EXACT:
            reason = f"Pacote '{pkg.package_name}' corresponde a assinatura conhecida de dropper/adware em TV Boxes."
        elif any(kw in lower for kw in SUSPICIOUS_DROPPER_KEYWORDS):
            reason = f"Pacote '{pkg.package_name}' contém padrão suspeito de adware/dropper/botnet."
        elif not pkg.is_system and apk_lower.startswith("/data/") and any(
            lower.startswith(pref) for pref in IMPERSONATED_SYSTEM_PREFIXES
        ):
            reason = (
                f"Pacote de terceiro instalado em /data ({pkg.package_name}) imita namespace de sistema Android."
            )

        if reason:
            if in_sys_part and not pkg.enabled:
                findings.append(
                    SecurityFinding(
                        code="NEUTRALIZED_FIRMWARE_DROPPER",
                        severity="INFO",
                        title=f"Dropper de firmware já neutralizado: {pkg.package_name}",
                        detail=(
                            f"{reason} Estado atual: DESATIVADO (disabled-user) — não executa em segundo plano. "
                            f"Caminho: {pkg.apk_path or 'desconhecido'}."
                        ),
                        package_name=pkg.package_name,
                        in_system_partition=True,
                        recommendation=(
                            "Pacote suspeito de fábrica já está congelado com segurança sem root "
                            "(reversível via pm enable)."
                        ),
                    )
                )
            elif in_sys_part:
                suspected_firmware_compromise = True
                rec = (
                    "Componente suspeito ATIVO na partição de firmware (/system ou /vendor). "
                    "O NewLauncher Clean NÃO utiliza root e NÃO remove arquivos de /system, mas pode "
                    "congelar/neutralizar com segurança e reversibilidade (pm disable-user --user 0 + pm clear) "
                    "no Modo Profundo; para eliminação definitiva, recomenda-se firmware oficial ou troca do aparelho."
                )
                findings.append(
                    SecurityFinding(
                        code="SUSPICIOUS_FIRMWARE_DROPPER",
                        severity="CRITICAL",
                        title=f"Aplicativo suspeito detectado: {pkg.package_name}",
                        detail=f"{reason} Caminho: {pkg.apk_path or 'desconhecido'}.",
                        package_name=pkg.package_name,
                        in_system_partition=True,
                        recommendation=rec,
                    )
                )
            else:
                rec = (
                    "Pacote suspeito em espaço de usuário (/data): revise no preview do NewLauncher Clean "
                    "(Modo Profundo) e aprove sua remoção."
                )
                findings.append(
                    SecurityFinding(
                        code="SUSPICIOUS_USER_DROPPER",
                        severity="WARNING",
                        title=f"Aplicativo suspeito detectado: {pkg.package_name}",
                        detail=f"{reason} Caminho: {pkg.apk_path or 'desconhecido'}.",
                        package_name=pkg.package_name,
                        in_system_partition=False,
                        recommendation=rec,
                    )
                )

    if suspected_firmware_compromise:
        honest_recommendations.append(
            "ALERTA HONESTO DE FIRMWARE: há indicativo de componente malicioso/dropper em partição de "
            "sistema (/system ou /vendor). Nenhum limpador sem root remove definitivamente ameaças gravadas "
            "no firmware — recomenda-se restaurar firmware oficial assinado pelo fabricante ou trocar o aparelho."
        )

    return findings, suspected_firmware_compromise, honest_recommendations


class DeviceInspector:
    """Realiza inspeção completa e real de dispositivos Android / TV Box via ADB."""

    def __init__(self, adb: AdbClient) -> None:
        self.adb = adb

    def inspect(self, serial: str) -> DeviceDiagnostics:
        """Executa a coleta completa via ADB e retorna `DeviceDiagnostics` estruturado."""
        now_iso = datetime.now(timezone.utc).isoformat()

        props_raw = self.adb.shell(serial, "getprop", timeout=15.0).stdout
        mem_raw = self.adb.shell(serial, "cat /proc/meminfo", timeout=10.0).stdout
        cpu_raw = self.adb.shell(serial, "cat /proc/cpuinfo", timeout=10.0).stdout
        df_res = self.adb.shell(serial, "df -k /data", timeout=10.0)
        df_raw = df_res.stdout if df_res.ok and "/data" in df_res.stdout else self.adb.shell(serial, "df /data").stdout
        wm_size_raw = self.adb.shell(serial, "wm size", timeout=8.0).stdout
        wm_dens_raw = self.adb.shell(serial, "wm density", timeout=8.0).stdout
        ip_raw = self.adb.shell(serial, "ip -o -4 addr show", timeout=8.0).stdout
        pkg_f = self.adb.shell(serial, "pm list packages -f", timeout=20.0).stdout
        pkg_s = self.adb.shell(serial, "pm list packages -s", timeout=15.0).stdout
        pkg_3 = self.adb.shell(serial, "pm list packages -3", timeout=15.0).stdout
        pkg_d = self.adb.shell(serial, "pm list packages -d", timeout=15.0).stdout
        launcher_raw = self.adb.shell(
            serial,
            "cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME",
            timeout=10.0,
        ).stdout
        features_raw = self.adb.shell(serial, "pm list features", timeout=12.0).stdout
        dpm_raw = self.adb.shell(serial, "dumpsys device_policy", timeout=10.0).stdout
        vpn_net_raw = self.adb.shell(serial, "ip addr show tun0", timeout=8.0).stdout

        return self.build_diagnostics_from_outputs(
            serial=serial,
            props_raw=props_raw,
            mem_raw=mem_raw,
            cpu_raw=cpu_raw,
            df_raw=df_raw,
            wm_size_raw=wm_size_raw,
            wm_dens_raw=wm_dens_raw,
            ip_raw=ip_raw,
            pkg_f=pkg_f,
            pkg_s=pkg_s,
            pkg_3=pkg_3,
            pkg_d=pkg_d,
            launcher_raw=launcher_raw,
            features_raw=features_raw,
            dpm_raw=dpm_raw,
            vpn_net_raw=vpn_net_raw,
            collected_at=now_iso,
        )

    @staticmethod
    def build_diagnostics_from_outputs(
        *,
        serial: str,
        props_raw: str,
        mem_raw: str,
        cpu_raw: str,
        df_raw: str,
        wm_size_raw: str,
        wm_dens_raw: str,
        ip_raw: str,
        pkg_f: str,
        pkg_s: str,
        pkg_3: str,
        launcher_raw: str,
        pkg_d: str = "",
        features_raw: str = "",
        dpm_raw: str = "",
        vpn_net_raw: str = "",
        collected_at: str = "",
    ) -> DeviceDiagnostics:
        """Constrói `DeviceDiagnostics` a partir das saídas brutas ADB (100% testável)."""
        props = parse_getprop_output(props_raw)
        ram_total_mb, ram_available_mb = parse_meminfo(mem_raw)
        cpu_info, cpu_cores = parse_cpuinfo(cpu_raw)
        storage_total_mb, storage_free_mb = parse_df_data(df_raw)
        resolution, dpi = parse_wm_size_density(wm_size_raw, wm_dens_raw)
        local_ip, has_eth = parse_local_ip(ip_raw, props)
        if not local_ip and ":" in serial:
            candidate_ip = serial.rsplit(":", 1)[0]
            if re.fullmatch(r"\d+\.\d+\.\d+\.\d+", candidate_ip):
                local_ip = candidate_ip

        packages = parse_packages(pkg_f, pkg_s, pkg_3, pkg_d)
        pkg_names = {p.package_name for p in packages}
        current_launcher, current_launcher_pkg = parse_current_launcher(launcher_raw)

        api_str = props.get("ro.build.version.sdk", "0")
        api_level = int(api_str) if api_str.isdigit() else 0
        reported_android = props.get("ro.build.version.release", "")
        real_android = API_TO_ANDROID_VERSION.get(api_level, reported_android)

        abilist_raw = props.get("ro.product.cpu.abilist", "")
        supported_abis = [a.strip() for a in abilist_raw.split(",") if a.strip()]
        primary_abi = props.get("ro.product.cpu.abi", "") or (supported_abis[0] if supported_abis else "")

        tcp_port_raw = props.get("service.adb.tcp.port", "").strip()
        adb_tcp_port = int(tcp_port_raw) if tcp_port_raw.isdigit() and int(tcp_port_raw) > 0 else None
        adb_secure = props.get("ro.adb.secure", "1").strip() != "0"

        spoof_findings = detect_spoof_findings(
            props,
            api_level=api_level,
            ram_total_mb=ram_total_mb,
            storage_total_mb=storage_total_mb,
            abi=primary_abi,
            supported_abis=supported_abis,
        )
        security_findings, suspected_fw_compromise, honest_recs = analyze_security_findings(props, packages)

        has_vpn_dialogs = "com.android.vpndialogs" in pkg_names
        has_gms = "com.google.android.gms" in pkg_names
        has_vpn_feature = "android.software.vpn" in features_raw or has_vpn_dialogs
        has_vpn_service = has_vpn_dialogs and api_level >= 21
        supports_per_app_vpn = has_vpn_service and api_level >= 21
        other_vpn_active = "tun0" in vpn_net_raw and "UP" in vpn_net_raw
        is_device_owner = "Device Owner:" in dpm_raw and "com.newlauncher.tv" in dpm_raw
        can_set_home_via_adb = api_level >= 24

        firmware_notes: list[str] = []
        if not has_vpn_dialogs:
            firmware_notes.append(
                "Pacote com.android.vpndialogs ausente: firmware NÃO suporta autorização padrão de VpnService."
            )
            honest_recs.append(
                "Este aparelho não possui com.android.vpndialogs: a Smart VPN ficará indisponível "
                "(estado UNSUPPORTED_DEVICE); o launcher continuará operando em conexão direta."
            )
        if not has_vpn_feature and has_vpn_dialogs:
            firmware_notes.append("Feature android.software.vpn não anunciada; testar consentimento na tela da TV.")
        if other_vpn_active:
            firmware_notes.append(
                "Interface tun0 já está ativa no aparelho (outra VPN em uso — não substituir silenciosamente)."
            )
        if ram_total_mb and ram_total_mb <= 1100:
            firmware_notes.append(
                f"Aparelho com baixa memória RAM ({ram_total_mb} MB): recomendado manter perfil enxuto e Clean ativo."
            )
        if spoof_findings:
            firmware_notes.append(
                "Divergência de especificações detectada (ROM spoofada): utilizar sempre API real e /proc/meminfo."
            )

        management_capability = "DEVICE_OWNER" if is_device_owner else ("ADB_WIRELESS_11_PLUS" if api_level >= 30 else "STANDARD_ADB")

        capabilities = DeviceCapabilities(
            has_vpn_service=has_vpn_service,
            has_vpn_dialogs=has_vpn_dialogs,
            supports_per_app_vpn=supports_per_app_vpn,
            shared_uid_risk=False,
            has_gms=has_gms,
            is_device_owner=is_device_owner,
            adb_wifi_supported=(api_level >= 30 or adb_tcp_port is not None or ":" in serial),
            ethernet_available=has_eth,
            other_vpn_active=other_vpn_active,
            can_set_default_launcher_via_adb=can_set_home_via_adb,
            management_capability=management_capability,
            firmware_notes=firmware_notes,
        )

        return DeviceDiagnostics(
            serial=serial,
            local_ip=local_ip,
            model=props.get("ro.product.model", "Desconhecido"),
            manufacturer=props.get("ro.product.manufacturer", "Desconhecido"),
            brand=props.get("ro.product.brand", ""),
            board_platform=props.get("ro.board.platform") or props.get("ro.hardware", ""),
            android_version_reported=reported_android,
            android_version_real_from_api=real_android,
            api_level=api_level,
            firmware_build=props.get("ro.build.display.id", ""),
            build_fingerprint=props.get("ro.build.fingerprint", ""),
            build_type=props.get("ro.build.type", ""),
            build_tags=props.get("ro.build.tags", ""),
            abi=primary_abi,
            supported_abis=supported_abis,
            cpu_info=cpu_info,
            cpu_cores=cpu_cores,
            ram_total_mb=ram_total_mb,
            ram_available_mb=ram_available_mb,
            storage_total_mb=storage_total_mb,
            storage_free_mb=storage_free_mb,
            resolution=resolution,
            density_dpi=dpi,
            current_launcher=current_launcher,
            current_launcher_package=current_launcher_pkg,
            adb_available=True,
            adb_secure=adb_secure,
            adb_tcp_port=adb_tcp_port,
            packages=packages,
            system_packages_count=sum(1 for p in packages if p.is_system),
            third_party_packages_count=sum(1 for p in packages if p.is_third_party),
            capabilities=capabilities,
            spoof_findings=spoof_findings,
            security_findings=security_findings,
            suspected_firmware_compromise=suspected_fw_compromise,
            honest_recommendations=honest_recs,
            collected_at=collected_at or datetime.now(timezone.utc).isoformat(),
        )
