"""Wrapper robusto de `adb.exe`, descoberta LAN/mDNS/USB e segurança de sessão ADB."""

from __future__ import annotations

import asyncio
import ipaddress
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Sequence

from .models import DiscoveredDevice
from .policy import is_immutable_firmware_package

ANDROID_PACKAGE_RE = re.compile(r"^[A-Za-z0-9._-]+$")
ANDROID_ADMIN_COMPONENT_RE = re.compile(r"^[A-Za-z0-9._]+/[A-Za-z0-9._$]+$")
ALLOWED_DEVICE_OWNER_COMPONENT = "com.newlauncher.tv/.NewLauncherDeviceAdminReceiver"
FORBIDDEN_PRIV_ESC_RE = re.compile(r"(?:^|[\s;|&`/\\(\[\{])(?:su|sudo)(?:$|[\s;|&`'\")\]\}])", flags=re.IGNORECASE)
SHELL_CONTROL_CHARS_RE = re.compile(r"[\r\n\x00]")


class AdbError(RuntimeError):
    """Erro genérico de execução ADB."""


class AdbNotFoundError(AdbError):
    """Executável `adb.exe` não encontrado no ambiente."""


class AdbSecurityError(AdbError):
    """Bloqueio de segurança: tentativa de uso de ADB fora de rede privada/local."""


@dataclass(slots=True)
class CommandResult:
    """Resultado padronizado da execução de um comando ADB."""

    args: list[str]
    returncode: int
    stdout: str
    stderr: str

    @property
    def ok(self) -> bool:
        return self.returncode == 0

    @property
    def combined_output(self) -> str:
        return "\n".join(part for part in (self.stdout.strip(), self.stderr.strip()) if part)


def validate_private_target_host(host_or_serial: str) -> tuple[str, int | None]:
    """Valida que um endereço de rede ADB pertence a rede privada/local (RFC1918/loopback).

    Impede exposição ou conexão ADB em IPs públicos da internet.
    """
    raw = host_or_serial.strip()
    if not raw:
        raise AdbSecurityError("Endereço do dispositivo não informado.")

    # Serial USB puro (ex: R58N123456A ou emulator-5554) não possui formato IP:PORTA
    if ":" not in raw and not _looks_like_ip(raw):
        return raw, None

    host = raw
    port: int | None = None
    if ":" in raw:
        # Suporte básico a IPv4:porta e [IPv6]:porta
        if raw.startswith("[") and "]:" in raw:
            host_part, port_part = raw[1:].split("]:", 1)
            host = host_part
            port = _parse_port(port_part)
        elif raw.count(":") == 1:
            host_part, port_part = raw.rsplit(":", 1)
            host = host_part
            port = _parse_port(port_part)

    try:
        ip_obj = ipaddress.ip_address(host)
    except ValueError as exc:
        if host.lower() in ("localhost", "localhost.localdomain"):
            return host, port
        raise AdbSecurityError(
            f"Endereço '{host_or_serial}' não é um IP local válido. "
            "Use apenas IPs de rede local (ex: 192.168.x.x, 10.x.x.x, 172.16-31.x.x) ou serial USB."
        ) from exc

    if not (ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local):
        raise AdbSecurityError(
            f"Bloqueio de segurança: IP público '{ip_obj}' rejeitado. "
            "O NewLauncher Installer nunca conecta ou expõe ADB fora da rede local."
        )
    return str(ip_obj), port


def _looks_like_ip(value: str) -> bool:
    try:
        ipaddress.ip_address(value)
        return True
    except ValueError:
        return False


def _parse_port(port_text: str) -> int:
    try:
        port = int(port_text)
    except ValueError as exc:
        raise AdbSecurityError(f"Porta ADB inválida: '{port_text}'.") from exc
    if not (1 <= port <= 65535):
        raise AdbSecurityError(f"Porta ADB fora da faixa permitida (1–65535): {port}.")
    return port


def validate_android_package_name(package_name: str) -> str:
    """Valida estritamente um package name Android contra injeção de shell (`^[A-Za-z0-9._-]+$`)."""
    cleaned = package_name.strip()
    if not cleaned or not ANDROID_PACKAGE_RE.fullmatch(cleaned) or ".." in cleaned or cleaned.startswith("-"):
        raise AdbSecurityError(
            f"Nome de pacote Android inválido ou potencialmente perigoso: '{package_name}'."
        )
    return cleaned


def shell_quote(value: str) -> str:
    """Escapa com segurança qualquer valor interpolado em `adb shell` usando `shlex.quote`."""
    if SHELL_CONTROL_CHARS_RE.search(value):
        raise AdbSecurityError("Argumento ADB rejeitado por conter quebra de linha ou byte nulo.")
    return shlex.quote(value)


def validate_device_owner_component(admin_component: str) -> str:
    """Valida estritamente o componente Device Admin permitido para `dpm set-device-owner`.

    Exige regex `^[A-Za-z0-9._]+/[A-Za-z0-9._$]+$` e restringe exclusivamente ao componente
    oficial `com.newlauncher.tv/.NewLauncherDeviceAdminReceiver`.
    """
    cleaned = admin_component.strip()
    if (
        not cleaned
        or ".." in cleaned
        or not ANDROID_ADMIN_COMPONENT_RE.fullmatch(cleaned)
        or cleaned != ALLOWED_DEVICE_OWNER_COMPONENT
    ):
        raise AdbSecurityError(
            f"Componente Device Admin rejeitado por segurança: '{admin_component}'. "
            f"Apenas '{ALLOWED_DEVICE_OWNER_COMPONENT}' é permitido."
        )
    return cleaned


def locate_adb_executable(explicit_path: str | Path | None = None) -> str:
    """Localiza `adb.exe` automaticamente: explícito -> bundled -> PATH -> Android SDK local."""
    candidates: list[Path] = []

    if explicit_path:
        candidates.append(Path(explicit_path))

    env_path = os.environ.get("NEWLAUNCHER_ADB_PATH")
    if env_path:
        candidates.append(Path(env_path))

    # Bundled dentro do executável PyInstaller ou ao lado do script/exe
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(Path(meipass) / "platform-tools" / "adb.exe")
        candidates.append(Path(meipass) / "adb.exe")

    exe_dir = Path(sys.executable).resolve().parent
    candidates.append(exe_dir / "platform-tools" / "adb.exe")

    project_root = Path(__file__).resolve().parents[2]
    candidates.append(project_root / "platform-tools" / "adb.exe")

    # PATH do sistema
    in_path = shutil.which("adb") or shutil.which("adb.exe")
    if in_path:
        candidates.append(Path(in_path))

    # SDK padrão do Windows
    local_app_data = os.environ.get("LOCALAPPDATA", "")
    user_profile = os.environ.get("USERPROFILE", "")
    android_home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or ""
    if android_home:
        candidates.append(Path(android_home) / "platform-tools" / "adb.exe")
    if local_app_data:
        candidates.append(Path(local_app_data) / "Android" / "Sdk" / "platform-tools" / "adb.exe")
    if user_profile:
        candidates.append(
            Path(user_profile) / "AppData" / "Local" / "Android" / "Sdk" / "platform-tools" / "adb.exe"
        )
    candidates.append(Path(r"C:\Android\platform-tools\adb.exe"))
    candidates.append(Path(r"D:\Android\Sdk\platform-tools\adb.exe"))

    seen: set[str] = set()
    for path in candidates:
        key = str(path).lower()
        if key in seen:
            continue
        seen.add(key)
        if path.is_file():
            return str(path)

    raise AdbNotFoundError(
        "Não foi possível localizar o executável adb.exe. "
        "Instale o Android Platform-Tools, adicione adb ao PATH ou coloque em ./platform-tools/adb.exe."
    )


def detect_local_ipv4_networks() -> list[ipaddress.IPv4Network]:
    """Detecta a sub-rede /24 local principal do computador Windows para varredura LAN."""
    networks: list[ipaddress.IPv4Network] = []
    seen: set[str] = set()

    # Técnica padrão sem tráfego externo efetivo (apenas resolução de rota UDP local)
    for probe_ip in ("192.168.1.1", "10.0.0.1", "1.1.1.1"):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect((probe_ip, 80))
            local_ip = sock.getsockname()[0]
            ip_obj = ipaddress.ip_address(local_ip)
            if isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj.is_private and not ip_obj.is_loopback:
                net = ipaddress.IPv4Network(f"{local_ip}/24", strict=False)
                if str(net) not in seen:
                    seen.add(str(net))
                    networks.append(net)
        except OSError:
            continue
        finally:
            sock.close()

    # Fallback via hostname local
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip_str = str(info[4][0])
            ip_obj = ipaddress.ip_address(ip_str)
            if isinstance(ip_obj, ipaddress.IPv4Address) and ip_obj.is_private and not ip_obj.is_loopback:
                net = ipaddress.IPv4Network(f"{ip_str}/24", strict=False)
                if str(net) not in seen:
                    seen.add(str(net))
                    networks.append(net)
    except OSError:
        pass

    return networks


class AdbClient:
    """Cliente ADB seguro e reutilizável para Wi-Fi, mDNS, pareamento Android 11+ e USB."""

    def __init__(
        self,
        adb_path: str | Path | None = None,
        runner: Callable[..., CommandResult] | None = None,
        default_timeout: float = 30.0,
    ) -> None:
        self._runner = runner
        self.default_timeout = default_timeout
        self.adb_path = str(adb_path) if (adb_path and runner) else locate_adb_executable(adb_path)

    def run(
        self,
        args: Sequence[str],
        *,
        serial: str | None = None,
        timeout: float | None = None,
    ) -> CommandResult:
        """Executa um comando no `adb.exe` sem jamais abrir janela de console no Windows."""
        cmd = [self.adb_path]
        if serial:
            validate_private_target_host(serial)
            cmd.extend(["-s", serial])
        cmd.extend(args)

        effective_timeout = timeout or self.default_timeout
        if self._runner is not None:
            return self._runner(cmd, timeout=effective_timeout)

        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=effective_timeout,
                creationflags=creationflags,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            return CommandResult(
                args=cmd,
                returncode=124,
                stdout=str(exc.stdout or ""),
                stderr=f"Tempo limite excedido ({effective_timeout:.0f}s) ao executar: {' '.join(args)}",
            )
        except OSError as exc:
            raise AdbError(f"Falha ao executar adb.exe: {exc}") from exc

        return CommandResult(
            args=cmd,
            returncode=proc.returncode,
            stdout=proc.stdout or "",
            stderr=proc.stderr or "",
        )

    def shell(self, serial: str, command: str, *, timeout: float | None = None) -> CommandResult:
        """Executa comando de shell no dispositivo bloqueando qualquer invocação de `su`/`sudo`."""
        stripped = command.strip()
        if SHELL_CONTROL_CHARS_RE.search(stripped):
            raise AdbSecurityError("Comando ADB shell rejeitado por conter quebra de linha ou byte nulo.")
        if FORBIDDEN_PRIV_ESC_RE.search(stripped):
            raise AdbSecurityError(
                "Execução com root/su/sudo (em qualquer caminho ou encadeamento) é proibida pela política do NewLauncher Installer."
            )
        return self.run(["shell", stripped], serial=serial, timeout=timeout)

    def version(self) -> str:
        res = self.run(["version"], timeout=10.0)
        return res.stdout.strip() or res.stderr.strip()

    def connect(self, host_or_serial: str, port: int = 5555, *, timeout: float = 12.0) -> tuple[bool, str, str]:
        """Conecta em dispositivo na rede local via `adb connect IP:PORTA`."""
        host, parsed_port = validate_private_target_host(host_or_serial)
        if parsed_port is None and not _looks_like_ip(host) and host != "localhost":
            # Serial USB já conectado — valida se está listado em adb devices
            devices = self.list_connected_devices()
            for dev in devices:
                if dev.serial == host:
                    if dev.state == "unauthorized":
                        return (
                            False,
                            host,
                            "Dispositivo USB encontrado, mas aguardando autorização RSA na tela da TV.",
                        )
                    return True, host, f"Dispositivo USB '{host}' conectado ({dev.state})."
            return False, host, f"Dispositivo USB '{host}' não encontrado em 'adb devices'."

        effective_port = parsed_port or port
        target = f"{host}:{effective_port}"
        res = self.run(["connect", target], timeout=timeout)
        output = res.combined_output
        lower = output.lower()
        if "connected to" in lower or "already connected" in lower:
            # Confirma se não ficou unauthorized
            devices = self.list_connected_devices()
            for dev in devices:
                if dev.serial == target and dev.state == "unauthorized":
                    return (
                        False,
                        target,
                        "Conexão TCP estabelecida, mas a TV exige aprovação da chave RSA na tela "
                        "(marque 'Sempre permitir deste computador' e clique em OK).",
                    )
            return True, target, output or f"Conectado a {target}."

        guidance = self.build_connection_guidance(target, output)
        return False, target, guidance

    def pair(self, host: str, port: int, pairing_code: str, *, timeout: float = 15.0) -> tuple[bool, str]:
        """Executa pareamento oficial Android 11+ (`adb pair IP:PORTA CODIGO`)."""
        validated_host, _ = validate_private_target_host(host)
        _parse_port(str(port))
        code = re.sub(r"\s+", "", pairing_code)
        if not re.fullmatch(r"\d{6}", code):
            return False, "Código de pareamento inválido: informe exatamente os 6 dígitos exibidos na TV."

        target = f"{validated_host}:{port}"
        res = self.run(["pair", target, code], timeout=timeout)
        out = res.combined_output
        if res.ok and ("successfully paired" in out.lower() or "paired" in out.lower()):
            return True, out
        return (
            False,
            f"Falha no pareamento Android 11+ com {target}: {out or 'sem resposta'}. "
            "Verifique se o código de 6 dígitos ainda está aberto na tela 'Depuração por Wi-Fi'.",
        )

    def enable_tcpip_from_usb(self, usb_serial: str, port: int = 5555) -> tuple[bool, str]:
        """Transição guiada opcional quando o aparelho exige cabo USB inicial para abrir porta 5555."""
        _parse_port(str(port))
        res = self.run(["tcpip", str(port)], serial=usb_serial, timeout=15.0)
        if res.ok:
            return (
                True,
                f"Porta ADB local {port} ativada a partir da conexão USB. "
                "Agora você pode desconectar o cabo USB e conectar pelo IP local da TV.",
            )
        return False, f"Não foi possível ativar ADB na porta {port}: {res.combined_output}"

    def disconnect(self, target: str | None = None) -> tuple[bool, str]:
        """Encerra sessão ADB de rede para o alvo especificado (ou todas as sessões TCP)."""
        args = ["disconnect", target] if target else ["disconnect"]
        if target:
            validate_private_target_host(target)
        res = self.run(args, timeout=10.0)
        return res.ok, res.combined_output or "Sessão ADB desconectada."

    def disable_network_adb_safely(self, serial: str) -> dict[str, object]:
        """Encerra a sessão ADB de rede e tenta desativar Depuração Wi-Fi com transparência.

        Em Android 11+ desliga `adb_wifi_enabled=0`. Em TV Boxes com `service.adb.tcp.port=5555`
        fixo na ROM, desconecta a sessão e emite orientação clara caso o firmware mantenha a porta.
        """
        validate_private_target_host(serial)
        notes: list[str] = []
        wifi_setting_disabled = False

        # Tenta desativar adb_wifi_enabled (Android 11+ oficial) antes de desconectar
        res_wifi = self.shell(serial, "settings put global adb_wifi_enabled 0", timeout=8.0)
        if res_wifi.ok:
            wifi_setting_disabled = True
            notes.append("Configuração 'adb_wifi_enabled' definida como 0 (desativada).")
        else:
            notes.append("Não foi possível alterar 'adb_wifi_enabled' (normal em Android 7–10).")

        # Checa se a ROM possui service.adb.tcp.port fixo (comum em TV Boxes genéricas)
        res_prop = self.shell(serial, "getprop service.adb.tcp.port", timeout=6.0)
        tcp_prop = res_prop.stdout.strip()
        if tcp_prop and tcp_prop != "-1":
            notes.append(
                f"Atenção honesta: o firmware reporta service.adb.tcp.port={tcp_prop}. "
                "Recomenda-se desativar 'Depuração USB/Rede' nas Opções do Desenvolvedor da TV "
                "se não desejar manter a porta 5555 escutando na rede local."
            )

        disconnected, disc_msg = self.disconnect(serial if ":" in serial else None)
        notes.append(disc_msg)
        return {
            "serial": serial,
            "wifi_adb_disabled": wifi_setting_disabled,
            "session_disconnected": disconnected,
            "notes": notes,
        }

    def list_connected_devices(self) -> list[DiscoveredDevice]:
        """Interpreta `adb devices -l` retornando dispositivos USB e TCP já conectados."""
        res = self.run(["devices", "-l"], timeout=10.0)
        return self.parse_adb_devices_output(res.stdout)

    @staticmethod
    def parse_adb_devices_output(output: str) -> list[DiscoveredDevice]:
        devices: list[DiscoveredDevice] = []
        for line in output.splitlines():
            line = line.strip()
            if not line or line.startswith("List of devices") or line.startswith("*"):
                continue
            parts = line.split()
            if len(parts) < 2:
                continue
            serial = parts[0]
            state = parts[1]
            meta: dict[str, str] = {}
            for token in parts[2:]:
                if ":" in token:
                    k, v = token.split(":", 1)
                    meta[k] = v

            if ":" in serial and _looks_like_ip(serial.rsplit(":", 1)[0]):
                host, port_s = serial.rsplit(":", 1)
                port: int | None = int(port_s) if port_s.isdigit() else 5555
                transport = "tcpip"
            else:
                host = serial
                port = None
                transport = "usb"

            guidance = ""
            if state == "unauthorized":
                guidance = "Aprove a chave RSA na tela da TV ('Permitir depuração USB')."
            elif state == "offline":
                guidance = "Dispositivo offline no ADB — reconecte o cabo ou reinicie a depuração na TV."

            devices.append(
                DiscoveredDevice(
                    address=host,
                    port=port,
                    transport=transport,
                    state=state,
                    model_hint=meta.get("model", "").replace("_", " "),
                    product_hint=meta.get("product", ""),
                    needs_pairing=False,
                    guidance=guidance,
                )
            )
        return devices

    def list_mdns_services(self) -> list[DiscoveredDevice]:
        """Lista serviços mDNS anunciados por dispositivos Android 11+ (`adb mdns services`)."""
        res = self.run(["mdns", "services"], timeout=8.0)
        if not res.ok:
            return []
        return self.parse_mdns_output(res.stdout)

    @staticmethod
    def parse_mdns_output(output: str) -> list[DiscoveredDevice]:
        devices: list[DiscoveredDevice] = []
        pattern = re.compile(
            r"^(?P<name>\S+)\s+(?P<service>_adb(?:-tls-(?:connect|pairing))?\._tcp\.?)\s+(?P<ip>\d+\.\d+\.\d+\.\d+):(?P<port>\d+)"
        )
        for line in output.splitlines():
            m = pattern.match(line.strip())
            if not m:
                continue
            ip = m.group("ip")
            port = int(m.group("port"))
            service = m.group("service")
            try:
                validate_private_target_host(f"{ip}:{port}")
            except AdbSecurityError:
                continue

            is_pairing = "pairing" in service
            devices.append(
                DiscoveredDevice(
                    address=ip,
                    port=port,
                    transport="mdns_pair" if is_pairing else "mdns_connect",
                    state="mdns_advertised",
                    model_hint=m.group("name"),
                    needs_pairing=is_pairing,
                    guidance=(
                        "Serviço de pareamento Android 11+ detectado. Use 'Parear (adb pair)' com o código de 6 dígitos."
                        if is_pairing
                        else "Depuração por Wi-Fi Android 11+ detectada via mDNS."
                    ),
                )
            )
        return devices

    def discover_devices(
        self,
        *,
        subnet_cidr: str | None = None,
        port: int = 5555,
        timeout: float = 0.25,
        scan_lan: bool = True,
    ) -> list[DiscoveredDevice]:
        """Descobre dispositivos combinando `adb devices -l`, `adb mdns services` e varredura LAN rápida."""
        discovered: dict[str, DiscoveredDevice] = {}

        for dev in self.list_connected_devices():
            discovered[dev.serial] = dev

        for dev in self.list_mdns_services():
            if dev.serial not in discovered:
                discovered[dev.serial] = dev

        if scan_lan:
            networks: list[ipaddress.IPv4Network] = []
            if subnet_cidr:
                net = ipaddress.IPv4Network(subnet_cidr, strict=False)
                if not net.is_private:
                    raise AdbSecurityError(
                        f"Varredura bloqueada: a rede '{subnet_cidr}' não é privada (RFC1918)."
                    )
                networks.append(net)
            else:
                networks = detect_local_ipv4_networks()

            for net in networks:
                open_hosts = _scan_subnet_port_sync(net, port=port, timeout=timeout)
                for ip_str in open_hosts:
                    serial = f"{ip_str}:{port}"
                    if serial not in discovered:
                        discovered[serial] = DiscoveredDevice(
                            address=ip_str,
                            port=port,
                            transport="tcpip",
                            state="port_open",
                            guidance="Porta ADB 5555 aberta na rede local. Pronto para conectar.",
                        )

        return sorted(discovered.values(), key=lambda d: (d.transport != "usb", d.serial))

    def install_apk(
        self,
        serial: str,
        apk_path: str | Path,
        *,
        allow_downgrade: bool = False,
        timeout: float = 180.0,
    ) -> tuple[bool, str]:
        """Instala APK via `adb install` com fallback compatível para Android 7–15."""
        apk = Path(apk_path)
        if not apk.is_file():
            return False, f"Arquivo APK não encontrado: {apk}"

        args = ["install", "-r"]
        if allow_downgrade:
            args.append("-d")
        args.append(str(apk))

        res = self.run(args, serial=serial, timeout=timeout)
        output = res.combined_output
        if res.ok and "success" in output.lower():
            return True, output

        # Fallback sem -d caso a ROM antiga rejeite a flag
        if allow_downgrade:
            res_retry = self.run(["install", "-r", str(apk)], serial=serial, timeout=timeout)
            retry_out = res_retry.combined_output
            if res_retry.ok and "success" in retry_out.lower():
                return True, retry_out
            return False, retry_out or output

        return False, output or "Falha desconhecida ao instalar APK via ADB."

    def uninstall_package(self, serial: str, package_name: str, *, timeout: float = 30.0) -> tuple[bool, str]:
        """Remove pacote de terceiro via ADB padrão (sem root) com validação estrita do pacote."""
        safe_pkg = validate_android_package_name(package_name)
        res = self.run(["uninstall", safe_pkg], serial=serial, timeout=timeout)
        out = res.combined_output
        if res.ok and "success" in out.lower():
            return True, out
        # Fallback seguro apenas para usuário 0 em pacotes de terceiros quando `adb uninstall` falhar
        res_user = self.shell(serial, f"pm uninstall --user 0 {shell_quote(safe_pkg)}", timeout=timeout)
        out_user = res_user.combined_output
        if res_user.ok and "success" in out_user.lower():
            return True, out_user
        return False, out or out_user or f"Falha ao remover pacote {safe_pkg}."

    def clear_package_data(self, serial: str, package_name: str, *, timeout: float = 20.0) -> tuple[bool, str]:
        """Executa `pm clear` validando estritamente `package_name`."""
        safe_pkg = validate_android_package_name(package_name)
        res = self.shell(serial, f"pm clear {shell_quote(safe_pkg)}", timeout=timeout)
        return res.ok, res.combined_output

    def enable_package(self, serial: str, package_name: str, *, timeout: float = 20.0) -> tuple[bool, str]:
        """Executa `pm enable` validando estritamente `package_name`."""
        safe_pkg = validate_android_package_name(package_name)
        res = self.shell(serial, f"pm enable {shell_quote(safe_pkg)}", timeout=timeout)
        return res.ok, res.combined_output

    def disable_package_for_user(
        self,
        serial: str,
        package_name: str,
        *,
        is_system: bool = False,
        current_launcher_package: str = "",
        timeout: float = 20.0,
    ) -> tuple[bool, str]:
        """Neutraliza pacote suspeito sem root via `pm disable-user --user 0` + `pm clear`.

        100% reversível via `pm enable`. Rejeita pacotes inválidos ou da lista imutável
        anti-brick (`AdbSecurityError`), nunca toca na partição `/system`.
        """
        safe_pkg = validate_android_package_name(package_name)
        is_imm, reason = is_immutable_firmware_package(
            safe_pkg,
            is_system=is_system,
            current_launcher_package=current_launcher_package,
        )
        if is_imm:
            raise AdbSecurityError(
                f"Bloqueio anti-brick: proibido desativar pacote protegido '{safe_pkg}' ({reason})."
            )

        quoted = shell_quote(safe_pkg)
        res_disable = self.shell(serial, f"pm disable-user --user 0 {quoted}", timeout=timeout)
        out_disable = res_disable.combined_output.strip()
        if not res_disable.ok:
            return False, out_disable or f"Falha ao desativar pacote {safe_pkg}."

        res_clear = self.shell(serial, f"pm clear {quoted}", timeout=timeout)
        out_clear = res_clear.combined_output.strip()
        if res_clear.ok:
            return True, f"{out_disable} | pm clear: {out_clear or 'Success'}".strip(" |")
        return True, f"{out_disable} | pm clear ignorado: {out_clear or 'sem permissão'}".strip(" |")

    def try_set_device_owner(
        self,
        serial: str,
        admin_component: str = ALLOWED_DEVICE_OWNER_COMPONENT,
        *,
        timeout: float = 15.0,
    ) -> dict[str, object]:
        """Tenta conceder Device Owner via `dpm set-device-owner` de forma segura e não-bloqueante.

        - Valida estritamente `admin_component` (aceitando somente o receiver oficial do NewLauncher TV).
        - Executa sem root e com `shell_quote`.
        - Nunca lança exceção fatal quando o Android recusa por contas Google existentes, múltiplos
          usuários ou ausência de suporte na ROM: retorna `granted=False` com diagnóstico honesto
          para fallback de remoção guiada na TV.
        """
        safe_component = validate_device_owner_component(admin_component)
        res = self.shell(serial, f"dpm set-device-owner {shell_quote(safe_component)}", timeout=timeout)
        output = res.combined_output.strip()
        lower = output.lower()

        if res.ok and ("success" in lower or "device owner set to package" in lower):
            return {
                "granted": True,
                "component": safe_component,
                "reason": "OK",
                "note": (
                    "Device Owner concedido via dpm: limpeza silenciosa com 1 clique habilitada no NewLauncher TV."
                ),
                "raw_output": output,
            }

        if "already set" in lower and "com.newlauncher.tv" in lower:
            return {
                "granted": True,
                "component": safe_component,
                "reason": "ALREADY_SET",
                "note": "NewLauncher TV já estava configurado como Device Owner neste aparelho.",
                "raw_output": output,
            }

        if "already some accounts" in lower or "accounts on the device" in lower:
            return {
                "granted": False,
                "component": safe_component,
                "reason": "EXISTING_ACCOUNTS",
                "note": (
                    "Device Owner não concedido porque o aparelho já possui conta Google/contas cadastradas. "
                    "O NewLauncher Clean na TV operará em modo fallback guiado sem travar a instalação."
                ),
                "raw_output": output,
            }

        if "already several users" in lower or "multiple users" in lower:
            return {
                "granted": False,
                "component": safe_component,
                "reason": "MULTIPLE_USERS",
                "note": (
                    "Device Owner não concedido porque o dispositivo possui múltiplos usuários configurados. "
                    "Fallback automático para remoção guiada na TV."
                ),
                "raw_output": output,
            }

        if "unknown admin" in lower or "does not exist" in lower or "not found" in lower:
            return {
                "granted": False,
                "component": safe_component,
                "reason": "UNKNOWN_ADMIN",
                "note": (
                    "Componente Device Admin não encontrado no APK instalado (verifique versão v2.0+ do NewLauncher TV). "
                    "Fallback automático para remoção guiada na TV."
                ),
                "raw_output": output,
            }

        if "already set" in lower:
            return {
                "granted": False,
                "component": safe_component,
                "reason": "OTHER_DEVICE_OWNER",
                "note": (
                    "Outro aplicativo já está configurado como Device Owner neste dispositivo (não substituído). "
                    "Fallback automático para remoção guiada na TV."
                ),
                "raw_output": output,
            }

        short_err = output[:220] if output else f"código de saída {res.returncode}"
        return {
            "granted": False,
            "component": safe_component,
            "reason": "DPM_REJECTED",
            "note": (
                f"Device Owner não pôde ser ativado nesta ROM ({short_err}). "
                "O NewLauncher Clean na TV funcionará normalmente em modo fallback guiado."
            ),
            "raw_output": output,
        }

    @staticmethod
    def build_connection_guidance(target: str, error_output: str) -> str:
        """Gera orientação clara em PT-BR quando o aparelho recusa conexão direta Wi-Fi."""
        lower = error_output.lower()
        if "refused" in lower or "10061" in lower:
            return (
                f"Conexão recusada por {target}. Possíveis causas:\n"
                "1) Em Android TV 11+, ative 'Depuração por Wi-Fi' e use primeiro o Pareamento (adb pair IP:PORTA CODIGO).\n"
                "2) Em TV Boxes mais antigas sem ADB em rede ativo, conecte um cabo USB inicialmente, "
                "ative 'Depuração USB' nas Opções do Desenvolvedor e use a transição guiada (adb tcpip 5555) ou instale via USB.\n"
                "3) Confirme se PC e TV estão na mesma rede Wi-Fi/cabo (sem isolamento AP/rede convidados)."
            )
        if "timed out" in lower or "10060" in lower:
            return (
                f"Tempo esgotado tentando alcançar {target}. Verifique o IP exibido na TV, "
                "se a TV está ligada na mesma sub-rede e se o firewall local não bloqueia a porta."
            )
        return f"Não foi possível conectar a {target}: {error_output or 'erro desconhecido'}."


async def _probe_tcp_port(ip: str, port: int, timeout: float, sem: asyncio.Semaphore) -> str | None:
    async with sem:
        try:
            conn = asyncio.open_connection(ip, port)
            _, writer = await asyncio.wait_for(conn, timeout=timeout)
            writer.close()
            try:
                await writer.wait_closed()
            except OSError:
                pass
            return ip
        except (OSError, asyncio.TimeoutError):
            return None


async def _scan_subnet_port_async(
    network: ipaddress.IPv4Network,
    *,
    port: int = 5555,
    timeout: float = 0.25,
    concurrency: int = 64,
) -> list[str]:
    hosts = [str(h) for h in network.hosts()]
    # Evita varreduras enormes acidentais (limita a /24 = 254 hosts)
    if len(hosts) > 256:
        hosts = hosts[:254]
    sem = asyncio.Semaphore(concurrency)
    tasks = [_probe_tcp_port(ip, port, timeout, sem) for ip in hosts]
    results = await asyncio.gather(*tasks)
    return [ip for ip in results if ip is not None]


def _scan_subnet_port_sync(
    network: ipaddress.IPv4Network,
    *,
    port: int = 5555,
    timeout: float = 0.25,
) -> list[str]:
    try:
        return asyncio.run(_scan_subnet_port_async(network, port=port, timeout=timeout))
    except RuntimeError:
        # Caso já exista event loop em execução na thread chamadora
        loop = asyncio.new_event_loop()
        try:
            return loop.run_until_complete(
                _scan_subnet_port_async(network, port=port, timeout=timeout)
            )
        finally:
            loop.close()
