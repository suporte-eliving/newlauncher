"""Interface gráfica Desktop Windows (tkinter/ttk) moderna para o NewLauncher Installer v2.0."""

from __future__ import annotations

import json
import os
import queue
import threading
import webbrowser
from pathlib import Path
from typing import Any, Callable

import tkinter as tk
from tkinter import filedialog, messagebox, ttk

from . import __app_name__, __version__
from .adb_client import AdbClient, AdbError
from .api_client import ApiError, NewLauncherApiClient
from .cleaner import NewLauncherCleaner
from .device_inspector import DeviceInspector
from .models import (
    CleanMode,
    CleanPreview,
    DeviceDiagnostics,
    DiscoveredDevice,
    StepRecord,
)
from .workflow import (
    DEFAULT_API_BASE_URL,
    WORKFLOW_STEP_DEFINITIONS,
    InstallationConfig,
    InstallationWorkflow,
    JobState,
    locate_default_newlauncher_apk,
)

# Paleta Dark profissional
COLORS = {
    "bg": "#0B1020",
    "surface": "#121A2F",
    "surface_alt": "#1A2542",
    "input": "#0F172A",
    "border": "#26365B",
    "text": "#F1F5F9",
    "muted": "#94A3B8",
    "accent": "#38BDF8",
    "accent_dark": "#0284C7",
    "ok": "#22C55E",
    "warn": "#F59E0B",
    "err": "#EF4444",
}

TECHNICIAN_STEPS: list[tuple[int, str]] = [
    (1, "Servidor & Login"),
    (2, "Descoberta & ADB"),
    (3, "Diagnóstico & Segurança"),
    (4, "Cliente, Perfil & APKs"),
    (5, "NewLauncher Clean"),
    (6, "Licença & Token Auto"),
    (7, "Execução (15 Etapas)"),
    (8, "VPN & Launcher"),
    (9, "Verificação & ADB"),
    (10, "Relatório Final"),
]


class NewLauncherInstallerApp:
    """Aplicativo Desktop Windows com stepper de 10 passos, preview interativo e barra real."""

    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.root.title(f"{__app_name__} v{__version__} — Wi-Fi & ADB + NewLauncher Clean")
        self.root.geometry("1220x780")
        self.root.minsize(1040, 680)
        self.root.configure(bg=COLORS["bg"])

        self._ui_queue: queue.Queue[Callable[[], None]] = queue.Queue()
        self.adb: AdbClient | None = None
        self.api_client: NewLauncherApiClient | None = None
        self.discovered_devices: list[DiscoveredDevice] = []
        self.diagnostics: DeviceDiagnostics | None = None
        self.clean_preview: CleanPreview | None = None
        self.last_job_state: JobState | None = None
        self.customers_cache: list[dict[str, Any]] = []
        self.profiles_cache: list[dict[str, Any]] = []
        self.apps_cache: list[dict[str, Any]] = []

        self.current_step_idx = 0
        self.step_buttons: list[tk.Button] = []
        self.step_frames: list[ttk.Frame] = []

        # Variáveis de formulário
        self.var_api_url = tk.StringVar(value=DEFAULT_API_BASE_URL)
        self.var_email = tk.StringVar()
        self.var_password = tk.StringVar()
        self.var_totp = tk.StringVar()
        self.var_auth_status = tk.StringVar(value="Modo local (não autenticado no backend)")

        self.var_adb_status = tk.StringVar(value="Verificando adb.exe...")
        self.var_target_ip = tk.StringVar(value="192.168.15.7")
        self.var_target_port = tk.StringVar(value="5555")
        self.var_subnet = tk.StringVar(value="")
        self.var_pair_addr = tk.StringVar(value="")
        self.var_pair_code = tk.StringVar(value="")

        self.var_customer_id = tk.StringVar(value="")
        self.var_profile_id = tk.StringVar(value="")
        self.var_tv_app_id = tk.StringVar(value="")
        self.var_tv_app_pkg = tk.StringVar(value="")
        self.var_newlauncher_apk = tk.StringVar(value=locate_default_newlauncher_apk())
        self.var_tv_app_apk = tk.StringVar(value="")
        self.var_plan_type = tk.StringVar(value="MONTHLY")
        self.var_enrollment_token = tk.StringVar(value="")

        self.var_clean_mode = tk.StringVar(value=CleanMode.FAST.value)
        self.var_clean_approved = tk.BooleanVar(value=False)
        self.var_confirm_factory = tk.BooleanVar(value=False)
        self.var_explicit_auth_pkgs = tk.StringVar(value="")
        self.var_close_adb_finish = tk.BooleanVar(value=True)
        self.var_report_dir = tk.StringVar(value=str(Path.cwd() / "jobs"))
        self.var_progress_text = tk.StringVar(value="Pronto (0%)")
        self.var_progress_val = tk.DoubleVar(value=0.0)

        self._configure_styles()
        self._build_layout()
        self._init_adb_async()
        self._poll_ui_queue()

    def _configure_styles(self) -> None:
        style = ttk.Style(self.root)
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass

        style.configure("TFrame", background=COLORS["bg"])
        style.configure("Card.TFrame", background=COLORS["surface"], relief="flat")
        style.configure("TLabel", background=COLORS["bg"], foreground=COLORS["text"], font=("Segoe UI", 10))
        style.configure("Card.TLabel", background=COLORS["surface"], foreground=COLORS["text"], font=("Segoe UI", 10))
        style.configure("Muted.TLabel", background=COLORS["surface"], foreground=COLORS["muted"], font=("Segoe UI", 9))
        style.configure("Title.TLabel", background=COLORS["surface"], foreground=COLORS["accent"], font=("Segoe UI", 13, "bold"))
        style.configure("Header.TLabel", background=COLORS["surface"], foreground=COLORS["text"], font=("Segoe UI", 14, "bold"))
        style.configure(
            "Accent.TButton",
            background=COLORS["accent_dark"],
            foreground="#FFFFFF",
            font=("Segoe UI", 10, "bold"),
            padding=(12, 7),
        )
        style.map("Accent.TButton", background=[("active", COLORS["accent"])])
        style.configure(
            "Secondary.TButton",
            background=COLORS["surface_alt"],
            foreground=COLORS["text"],
            font=("Segoe UI", 9),
            padding=(10, 6),
        )
        style.map("Secondary.TButton", background=[("active", COLORS["border"])])
        style.configure(
            "TEntry",
            fieldbackground=COLORS["input"],
            foreground=COLORS["text"],
            insertcolor=COLORS["text"],
            bordercolor=COLORS["border"],
        )
        style.configure(
            "TCombobox",
            fieldbackground=COLORS["input"],
            background=COLORS["surface_alt"],
            foreground=COLORS["text"],
        )
        style.configure(
            "TCheckbutton",
            background=COLORS["surface"],
            foreground=COLORS["text"],
            font=("Segoe UI", 10),
        )
        style.configure(
            "TRadiobutton",
            background=COLORS["surface"],
            foreground=COLORS["text"],
            font=("Segoe UI", 10),
        )
        style.configure(
            "Horizontal.TProgressbar",
            troughcolor=COLORS["input"],
            background=COLORS["ok"],
            bordercolor=COLORS["border"],
            lightcolor=COLORS["ok"],
            darkcolor=COLORS["ok"],
        )
        style.configure(
            "Treeview",
            background=COLORS["input"],
            foreground=COLORS["text"],
            fieldbackground=COLORS["input"],
            rowheight=26,
            font=("Segoe UI", 9),
        )
        style.configure(
            "Treeview.Heading",
            background=COLORS["surface_alt"],
            foreground=COLORS["accent"],
            font=("Segoe UI", 9, "bold"),
        )

    def _build_layout(self) -> None:
        # Topo
        header = tk.Frame(self.root, bg=COLORS["surface"], height=56, highlightbackground=COLORS["border"], highlightthickness=1)
        header.pack(fill="x", side="top")
        header.pack_propagate(False)

        tk.Label(
            header,
            text=f"  {__app_name__} v{__version__}",
            bg=COLORS["surface"],
            fg=COLORS["accent"],
            font=("Segoe UI", 14, "bold"),
        ).pack(side="left", padx=12)

        tk.Label(
            header,
            textvariable=self.var_adb_status,
            bg=COLORS["surface"],
            fg=COLORS["muted"],
            font=("Segoe UI", 9),
        ).pack(side="left", padx=18)

        ttk.Button(
            header,
            text="Retomar Instalação (job_state.json)",
            style="Secondary.TButton",
            command=self._on_resume_from_file,
        ).pack(side="right", padx=12, pady=10)

        # Corpo central (Stepper à esquerda + Conteúdo à direita)
        body = tk.Frame(self.root, bg=COLORS["bg"])
        body.pack(fill="both", expand=True, padx=10, pady=(10, 6))

        sidebar = tk.Frame(body, bg=COLORS["surface"], width=230, highlightbackground=COLORS["border"], highlightthickness=1)
        sidebar.pack(side="left", fill="y", padx=(0, 10))
        sidebar.pack_propagate(False)

        tk.Label(
            sidebar,
            text="FLUXO DO TÉCNICO (10 PASSOS)",
            bg=COLORS["surface"],
            fg=COLORS["muted"],
            font=("Segoe UI", 8, "bold"),
            anchor="w",
        ).pack(fill="x", padx=12, pady=(12, 8))

        for idx, (num, title) in enumerate(TECHNICIAN_STEPS):
            btn = tk.Button(
                sidebar,
                text=f"  {num:02d}. {title}",
                anchor="w",
                relief="flat",
                bd=0,
                padx=10,
                pady=8,
                cursor="hand2",
                font=("Segoe UI", 9, "bold" if idx == 0 else "normal"),
                bg=COLORS["surface_alt"] if idx == 0 else COLORS["surface"],
                fg=COLORS["accent"] if idx == 0 else COLORS["text"],
                activebackground=COLORS["surface_alt"],
                activeforeground=COLORS["accent"],
                command=lambda i=idx: self._show_step(i),
            )
            btn.pack(fill="x", padx=6, pady=2)
            self.step_buttons.append(btn)

        self.content_host = tk.Frame(
            body, bg=COLORS["surface"], highlightbackground=COLORS["border"], highlightthickness=1
        )
        self.content_host.pack(side="left", fill="both", expand=True)

        # Constrói os 10 passos
        builders = [
            self._build_step_1_login,
            self._build_step_2_adb,
            self._build_step_3_diagnostics,
            self._build_step_4_profile_apks,
            self._build_step_5_clean,
            self._build_step_6_license_token,
            self._build_step_7_execute,
            self._build_step_8_vpn_launcher,
            self._build_step_9_verify_close,
            self._build_step_10_report,
        ]
        for builder in builders:
            frame = ttk.Frame(self.content_host, style="Card.TFrame", padding=16)
            builder(frame)
            self.step_frames.append(frame)

        # Rodapé: barra de progresso real + log ao vivo + navegação
        footer = tk.Frame(self.root, bg=COLORS["surface"], highlightbackground=COLORS["border"], highlightthickness=1)
        footer.pack(fill="x", side="bottom", padx=10, pady=(0, 10))

        nav_row = tk.Frame(footer, bg=COLORS["surface"])
        nav_row.pack(fill="x", padx=12, pady=(8, 4))

        ttk.Label(nav_row, textvariable=self.var_progress_text, style="Card.TLabel").pack(side="left")
        self.progress_bar = ttk.Progressbar(
            nav_row, variable=self.var_progress_val, maximum=100.0, length=340, style="Horizontal.TProgressbar"
        )
        self.progress_bar.pack(side="left", padx=12)

        ttk.Button(nav_row, text="Próximo →", style="Accent.TButton", command=self._next_step).pack(side="right", padx=(6, 0))
        ttk.Button(nav_row, text="← Anterior", style="Secondary.TButton", command=self._prev_step).pack(side="right")

        self.log_text = tk.Text(
            footer,
            height=6,
            bg=COLORS["input"],
            fg=COLORS["text"],
            insertbackground=COLORS["text"],
            font=("Consolas", 9),
            relief="flat",
            state="disabled",
        )
        self.log_text.pack(fill="x", padx=12, pady=(4, 10))
        self.log_text.tag_config("INFO", foreground="#7DD3FC")
        self.log_text.tag_config("WARNING", foreground=COLORS["warn"])
        self.log_text.tag_config("ERROR", foreground=COLORS["err"])
        self.log_text.tag_config("OK", foreground=COLORS["ok"])

        self._show_step(0)

    def _show_step(self, idx: int) -> None:
        self.current_step_idx = max(0, min(len(self.step_frames) - 1, idx))
        for i, frame in enumerate(self.step_frames):
            frame.pack_forget()
            btn = self.step_buttons[i]
            if i == self.current_step_idx:
                btn.configure(bg=COLORS["surface_alt"], fg=COLORS["accent"], font=("Segoe UI", 9, "bold"))
            else:
                btn.configure(bg=COLORS["surface"], fg=COLORS["text"], font=("Segoe UI", 9, "normal"))
        self.step_frames[self.current_step_idx].pack(fill="both", expand=True)

    def _next_step(self) -> None:
        self._show_step(self.current_step_idx + 1)

    def _prev_step(self) -> None:
        self._show_step(self.current_step_idx - 1)

    # --- Construção dos 10 Passos ---

    def _build_step_1_login(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 1 — Conexão com o Servidor & Login do Técnico", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="Autentique-se na API NewLauncher (/api/v1) para listar clientes/perfis e gerar enrollment_token automático, ou avance em modo local.",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 14))

        grid = ttk.Frame(parent, style="Card.TFrame")
        grid.pack(fill="x")

        fields = [
            ("URL do Backend API:", self.var_api_url, False),
            ("E-mail do Técnico / Revendedor:", self.var_email, False),
            ("Senha:", self.var_password, True),
            ("Código MFA TOTP (opcional):", self.var_totp, False),
        ]
        for row, (label, var, secret) in enumerate(fields):
            ttk.Label(grid, text=label, style="Card.TLabel").grid(row=row, column=0, sticky="w", pady=6, padx=(0, 12))
            entry = ttk.Entry(grid, textvariable=var, width=46, show="•" if secret else "")
            entry.grid(row=row, column=1, sticky="w", pady=6)

        btns = ttk.Frame(parent, style="Card.TFrame")
        btns.pack(fill="x", pady=14)
        ttk.Button(btns, text="Testar /api/v1/health", style="Secondary.TButton", command=self._on_check_health).pack(side="left", padx=(0, 8))
        ttk.Button(btns, text="Entrar (Login + MFA)", style="Accent.TButton", command=self._on_login).pack(side="left")

        ttk.Label(parent, textvariable=self.var_auth_status, style="Card.TLabel").pack(anchor="w", pady=(8, 0))

    def _build_step_2_adb(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 2 — Descoberta na Rede Local, Pareamento Android 11+ & Conexão ADB", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="Escaneia porta 5555 na LAN privada + adb mdns services + dispositivos USB. Nunca conecta nem expõe ADB em IP público.",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 10))

        bar = ttk.Frame(parent, style="Card.TFrame")
        bar.pack(fill="x", pady=(0, 8))
        ttk.Label(bar, text="Sub-rede opcional (ex: 192.168.15.0/24):", style="Card.TLabel").pack(side="left")
        ttk.Entry(bar, textvariable=self.var_subnet, width=20).pack(side="left", padx=8)
        ttk.Button(bar, text="Buscar Dispositivos (LAN + mDNS + USB)", style="Accent.TButton", command=self._on_discover).pack(side="left")

        cols = ("serial", "transport", "state", "model", "guidance")
        self.devices_tree = ttk.Treeview(parent, columns=cols, show="headings", height=6)
        for col, text, w in (
            ("serial", "Endereço / Serial", 170),
            ("transport", "Transporte", 100),
            ("state", "Estado", 110),
            ("model", "Modelo", 160),
            ("guidance", "Orientação", 340),
        ):
            self.devices_tree.heading(col, text=text)
            self.devices_tree.column(col, width=w, anchor="w")
        self.devices_tree.pack(fill="x", pady=6)
        self.devices_tree.bind("<<TreeviewSelect>>", self._on_select_device_row)

        conn_box = ttk.Frame(parent, style="Card.TFrame")
        conn_box.pack(fill="x", pady=(8, 4))
        ttk.Label(conn_box, text="IP Local / Serial:", style="Card.TLabel").pack(side="left")
        ttk.Entry(conn_box, textvariable=self.var_target_ip, width=20).pack(side="left", padx=6)
        ttk.Label(conn_box, text="Porta:", style="Card.TLabel").pack(side="left")
        ttk.Entry(conn_box, textvariable=self.var_target_port, width=8).pack(side="left", padx=6)
        ttk.Button(conn_box, text="Conectar ADB", style="Accent.TButton", command=self._on_connect_adb).pack(side="left", padx=6)

        pair_box = ttk.Frame(parent, style="Card.TFrame")
        pair_box.pack(fill="x", pady=(10, 4))
        ttk.Label(pair_box, text="Pareamento Android 11+ (IP:Porta):", style="Card.TLabel").pack(side="left")
        ttk.Entry(pair_box, textvariable=self.var_pair_addr, width=22).pack(side="left", padx=6)
        ttk.Label(pair_box, text="Código 6 dígitos:", style="Card.TLabel").pack(side="left")
        ttk.Entry(pair_box, textvariable=self.var_pair_code, width=10).pack(side="left", padx=6)
        ttk.Button(pair_box, text="Parear (adb pair)", style="Secondary.TButton", command=self._on_pair_adb).pack(side="left", padx=6)

    def _build_step_3_diagnostics(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 3 — Diagnóstico Real de Hardware, Anti-Spoof & Segurança", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="Coleta real via ADB: API real (ro.build.version.sdk), /proc/meminfo, /data, VpnDialogs, flags userdebug/ro.adb.secure e droppers.",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 8))

        ttk.Button(parent, text="Executar Diagnóstico Real via ADB", style="Accent.TButton", command=self._on_inspect).pack(anchor="w", pady=(0, 8))
        self.diag_text = tk.Text(
            parent, bg=COLORS["input"], fg=COLORS["text"], font=("Consolas", 9), relief="flat", wrap="word", height=18
        )
        self.diag_text.pack(fill="both", expand=True)

    def _build_step_4_profile_apks(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 4 — Cliente, Perfil White Label & Pacotes APK", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="Informe o cliente/perfil do backend (se autenticado) e selecione os arquivos APK do NewLauncher TV e do app de TV comercial.",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 12))

        grid = ttk.Frame(parent, style="Card.TFrame")
        grid.pack(fill="x")

        ttk.Label(grid, text="ID do Cliente (customer_id):", style="Card.TLabel").grid(row=0, column=0, sticky="w", pady=6)
        self.combo_customer = ttk.Combobox(grid, textvariable=self.var_customer_id, width=42)
        self.combo_customer.grid(row=0, column=1, sticky="w", padx=8, pady=6)

        ttk.Label(grid, text="ID do Perfil White Label (profile_id):", style="Card.TLabel").grid(row=1, column=0, sticky="w", pady=6)
        self.combo_profile = ttk.Combobox(grid, textvariable=self.var_profile_id, width=42)
        self.combo_profile.grid(row=1, column=1, sticky="w", padx=8, pady=6)

        ttk.Label(grid, text="ID App TV no Backend (tv_app_id):", style="Card.TLabel").grid(row=2, column=0, sticky="w", pady=6)
        self.combo_tv_app = ttk.Combobox(grid, textvariable=self.var_tv_app_id, width=42)
        self.combo_tv_app.grid(row=2, column=1, sticky="w", padx=8, pady=6)

        ttk.Label(grid, text="Pacote do App TV Comercial (ex: com.global.unitviptv):", style="Card.TLabel").grid(row=3, column=0, sticky="w", pady=6)
        ttk.Entry(grid, textvariable=self.var_tv_app_pkg, width=45).grid(row=3, column=1, sticky="w", padx=8, pady=6)

        ttk.Label(grid, text="APK NewLauncher TV:", style="Card.TLabel").grid(row=4, column=0, sticky="w", pady=6)
        ttk.Entry(grid, textvariable=self.var_newlauncher_apk, width=45).grid(row=4, column=1, sticky="w", padx=8, pady=6)
        ttk.Button(grid, text="Procurar...", style="Secondary.TButton", command=lambda: self._browse_apk(self.var_newlauncher_apk)).grid(row=4, column=2, pady=6)

        ttk.Label(grid, text="APK App TV Comercial:", style="Card.TLabel").grid(row=5, column=0, sticky="w", pady=6)
        ttk.Entry(grid, textvariable=self.var_tv_app_apk, width=45).grid(row=5, column=1, sticky="w", padx=8, pady=6)
        ttk.Button(grid, text="Procurar...", style="Secondary.TButton", command=lambda: self._browse_apk(self.var_tv_app_apk)).grid(row=5, column=2, pady=6)

        ttk.Label(grid, text="Pasta de Saída (job_state e relatórios):", style="Card.TLabel").grid(row=6, column=0, sticky="w", pady=6)
        ttk.Entry(grid, textvariable=self.var_report_dir, width=45).grid(row=6, column=1, sticky="w", padx=8, pady=6)

    def _build_step_5_clean(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 5 — NewLauncher Clean (Proteção Imutável de Firmware + Preview Obrigatório)", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="Zero root automático. VpnDialogs, launcher, IME, drivers, YouTube e Netflix (sem autorização) são protegidos.",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 8))

        modes_row = ttk.Frame(parent, style="Card.TFrame")
        modes_row.pack(fill="x", pady=4)
        for mode_val, label in (
            (CleanMode.NONE.value, "Sem Limpeza (NONE)"),
            (CleanMode.FAST.value, "Modo Rápido (FAST)"),
            (CleanMode.DEEP.value, "Modo Profundo (DEEP)"),
            (CleanMode.FACTORY_RESET.value, "Instalação do Zero (FACTORY_RESET)"),
        ):
            ttk.Radiobutton(modes_row, text=label, value=mode_val, variable=self.var_clean_mode).pack(side="left", padx=(0, 14))

        auth_row = ttk.Frame(parent, style="Card.TFrame")
        auth_row.pack(fill="x", pady=4)
        ttk.Label(auth_row, text="Remoções de apps populares autorizadas pelo cliente (opcional, vírgula):", style="Card.TLabel").pack(side="left")
        ttk.Entry(auth_row, textvariable=self.var_explicit_auth_pkgs, width=32).pack(side="left", padx=8)
        ttk.Button(auth_row, text="Gerar Preview de Exclusões", style="Accent.TButton", command=self._on_generate_clean_preview).pack(side="left")

        cols = ("action", "classification", "package", "reason")
        self.clean_tree = ttk.Treeview(parent, columns=cols, show="headings", height=9)
        for col, text, w in (
            ("action", "Ação", 120),
            ("classification", "Classificação", 160),
            ("package", "Pacote", 240),
            ("reason", "Justificativa", 360),
        ):
            self.clean_tree.heading(col, text=text)
            self.clean_tree.column(col, width=w, anchor="w")
        self.clean_tree.pack(fill="both", expand=True, pady=6)

        self.clean_warning_label = ttk.Label(parent, text="", style="Muted.TLabel", wraplength=880)
        self.clean_warning_label.pack(anchor="w", pady=(2, 4))

        checks = ttk.Frame(parent, style="Card.TFrame")
        checks.pack(fill="x")
        ttk.Checkbutton(
            checks,
            text="Revisei o preview acima e APROVO a execução do NewLauncher Clean.",
            variable=self.var_clean_approved,
        ).pack(anchor="w")
        ttk.Checkbutton(
            checks,
            text="[Somente FACTORY_RESET] Confirmo que contas, arquivos pessoais, Wi-Fi e sessão ADB serão apagados.",
            variable=self.var_confirm_factory,
        ).pack(anchor="w")

    def _build_step_6_license_token(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 6 — Licenciamento & Cadastro Automático (Sem Digitar Código na TV)", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="O enrollment_token de uso único é gerado pelo backend e enviado diretamente via ADB ao NewLauncher TV.",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 12))

        grid = ttk.Frame(parent, style="Card.TFrame")
        grid.pack(fill="x")
        ttk.Label(grid, text="Tipo de Plano:", style="Card.TLabel").grid(row=0, column=0, sticky="w", pady=6)
        ttk.Combobox(
            grid,
            textvariable=self.var_plan_type,
            values=("MONTHLY", "ANNUAL", "LIFETIME", "TRIAL"),
            state="readonly",
            width=24,
        ).grid(row=0, column=1, sticky="w", padx=8, pady=6)

        ttk.Label(grid, text="Enrollment Token (opcional / pré-gerado):", style="Card.TLabel").grid(row=1, column=0, sticky="w", pady=6)
        ttk.Entry(grid, textvariable=self.var_enrollment_token, width=48, show="•").grid(row=1, column=1, sticky="w", padx=8, pady=6)
        ttk.Button(grid, text="Gerar Token no Backend", style="Secondary.TButton", command=self._on_generate_token).grid(row=1, column=2, padx=6)

    def _build_step_7_execute(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 7 — Execução das 15 Etapas Reais (Com Retomada Automática)", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="Cada etapa persiste atomicamente em job_state.json. Em caso de queda de energia ou Wi-Fi, retome sem repetir etapas concluídas.",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 8))

        btns = ttk.Frame(parent, style="Card.TFrame")
        btns.pack(fill="x", pady=(0, 8))
        ttk.Button(btns, text="▶ Executar Instalação Completa (15 Etapas)", style="Accent.TButton", command=self._on_run_installation).pack(side="left", padx=(0, 8))
        ttk.Button(btns, text="Retomar de job_state.json", style="Secondary.TButton", command=self._on_resume_from_file).pack(side="left")

        cols = ("idx", "title", "status", "message")
        self.steps_tree = ttk.Treeview(parent, columns=cols, show="headings", height=15)
        for col, text, w in (
            ("idx", "#", 40),
            ("title", "Etapa", 310),
            ("status", "Status", 120),
            ("message", "Resultado", 430),
        ):
            self.steps_tree.heading(col, text=text)
            self.steps_tree.column(col, width=w, anchor="w")
        self.steps_tree.pack(fill="both", expand=True)

        for idx, (key, title) in enumerate(WORKFLOW_STEP_DEFINITIONS, start=1):
            self.steps_tree.insert("", "end", iid=key, values=(idx, title, "PENDING", "Aguardando..."))

    def _build_step_8_vpn_launcher(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 8 — Autorização Oficial de VpnService & Launcher Padrão", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="A permissão VpnService do Android exige consentimento explícito na tela da TV (Always-on permanece desligado por padrão).",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 12))

        btns = ttk.Frame(parent, style="Card.TFrame")
        btns.pack(fill="x", pady=8)
        ttk.Button(btns, text="Abrir Seletor HOME na TV", style="Secondary.TButton", command=self._on_trigger_home).pack(side="left", padx=(0, 8))
        ttk.Button(btns, text="Solicitar Consentimento VPN na TV", style="Accent.TButton", command=self._on_trigger_vpn_consent).pack(side="left")

    def _build_step_9_verify_close(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 9 — Verificação Final & Encerramento Seguro de ADB em Rede", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="Ao finalizar o serviço, encerre a sessão ADB e desative a depuração em rede para proteger o cliente na LAN.",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 12))

        ttk.Checkbutton(
            parent,
            text="Desativar Depuração Wi-Fi (quando suportado) e encerrar sessão ADB automaticamente ao concluir o passo 14",
            variable=self.var_close_adb_finish,
        ).pack(anchor="w", pady=6)

        ttk.Button(
            parent,
            text="Encerrar Sessão & Desativar ADB em Rede Agora",
            style="Accent.TButton",
            command=self._on_close_adb_safely,
        ).pack(anchor="w", pady=10)

    def _build_step_10_report(self, parent: ttk.Frame) -> None:
        ttk.Label(parent, text="Passo 10 — Relatório Técnico Final (HTML & JSON)", style="Title.TLabel").pack(anchor="w")
        ttk.Label(
            parent,
            text="Visualize ou exporte o relatório completo com medições reais ANTES/DEPOIS, alertas anti-spoof e resumo das 15 etapas.",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(2, 8))

        btns = ttk.Frame(parent, style="Card.TFrame")
        btns.pack(fill="x", pady=(0, 8))
        ttk.Button(btns, text="Abrir Relatório HTML no Navegador", style="Accent.TButton", command=self._on_open_html_report).pack(side="left", padx=(0, 8))
        ttk.Button(btns, text="Abrir Pasta dos Relatórios", style="Secondary.TButton", command=self._on_open_report_folder).pack(side="left")

        self.report_summary_text = tk.Text(
            parent, bg=COLORS["input"], fg=COLORS["text"], font=("Consolas", 9), relief="flat", wrap="word", height=16
        )
        self.report_summary_text.pack(fill="both", expand=True)

    # --- Helpers Assíncronos e Logs ---

    def _enqueue(self, fn: Callable[[], None]) -> None:
        self._ui_queue.put(fn)

    def _poll_ui_queue(self) -> None:
        try:
            while True:
                fn = self._ui_queue.get_nowait()
                fn()
        except queue.Empty:
            pass
        self.root.after(100, self._poll_ui_queue)

    def _run_bg(self, task: Callable[[], None]) -> None:
        threading.Thread(target=task, daemon=True).start()

    def _log(self, level: str, msg: str) -> None:
        def _append() -> None:
            self.log_text.configure(state="normal")
            tag = level if level in ("INFO", "WARNING", "ERROR", "OK") else "INFO"
            self.log_text.insert("end", f"[{tag}] {msg}\n", tag)
            self.log_text.see("end")
            self.log_text.configure(state="disabled")

        self._enqueue(_append)

    def _init_adb_async(self) -> None:
        def _work() -> None:
            try:
                client = AdbClient()
                ver = client.version().splitlines()[0] if client.version() else "ADB pronto"
                self.adb = client
                self._enqueue(lambda: self.var_adb_status.set(f"ADB OK: {ver}"))
                self._log("OK", f"ADB localizado em: {client.adb_path}")
            except AdbError as exc:
                self._enqueue(lambda: self.var_adb_status.set("ADB não localizado"))
                self._log("ERROR", str(exc))

        self._run_bg(_work)

    def _browse_apk(self, target_var: tk.StringVar) -> None:
        chosen = filedialog.askopenfilename(
            title="Selecionar arquivo APK",
            filetypes=[("Pacotes Android APK", "*.apk"), ("Todos os arquivos", "*.*")],
        )
        if chosen:
            target_var.set(chosen)

    def _get_target_serial(self) -> str:
        ip = self.var_target_ip.get().strip()
        port = self.var_target_port.get().strip()
        if ":" in ip or not port:
            return ip
        return f"{ip}:{port}"

    # --- Ações dos Botões ---

    def _on_check_health(self) -> None:
        url = self.var_api_url.get().strip()
        def _work() -> None:
            try:
                api = NewLauncherApiClient(url)
                res = api.health()
                self._log("OK", f"Backend acessível ({url}): {json.dumps(res, ensure_ascii=False)}")
            except ApiError as exc:
                self._log("ERROR", f"Erro ao consultar /api/v1/health: {exc}")
        self._run_bg(_work)

    def _on_login(self) -> None:
        url = self.var_api_url.get().strip()
        email = self.var_email.get().strip()
        pwd = self.var_password.get()
        totp = self.var_totp.get().strip() or None

        def _work() -> None:
            try:
                api = NewLauncherApiClient(url)
                sess = api.login(email, pwd, totp_code=totp)
                if sess.mfa_required:
                    self._enqueue(lambda: self.var_auth_status.set("MFA obrigatório: informe o código TOTP de 6 dígitos."))
                    self._log("WARNING", "Servidor exigiu código MFA TOTP para concluir o login.")
                    return
                self.api_client = api
                user_email = sess.user.get("email") or email
                self._enqueue(lambda: self.var_auth_status.set(f"Autenticado como {user_email}"))
                self._log("OK", f"Login realizado com sucesso ({user_email}). Carregando clientes, perfis e apps...")
                self._load_partner_catalogs(api)
            except ApiError as exc:
                self._log("ERROR", f"Falha no login: {exc}")

        self._run_bg(_work)

    def _load_partner_catalogs(self, api: NewLauncherApiClient) -> None:
        try:
            customers = api.list_customers()
            profiles = api.list_profiles()
            apps = api.list_applications()
            self.customers_cache = customers
            self.profiles_cache = profiles
            self.apps_cache = apps
            self._enqueue(
                lambda: (
                    self.combo_customer.configure(values=[f"{c.get('id', '')}" for c in customers]),
                    self.combo_profile.configure(values=[f"{p.get('id', '')}" for p in profiles]),
                    self.combo_tv_app.configure(values=[f"{a.get('id', '')}" for a in apps]),
                )
            )
            self._log("INFO", f"Catálogo carregado: {len(customers)} cliente(s), {len(profiles)} perfil(is), {len(apps)} app(s).")
        except ApiError as exc:
            self._log("WARNING", f"Não foi possível carregar listas do revendedor: {exc}")

    def _on_discover(self) -> None:
        if not self.adb:
            self._log("ERROR", "ADB não disponível.")
            return
        subnet = self.var_subnet.get().strip() or None
        self._log("INFO", "Iniciando descoberta na LAN (porta 5555) + mDNS + USB...")

        def _work() -> None:
            assert self.adb is not None
            try:
                devices = self.adb.discover_devices(subnet_cidr=subnet)
                self.discovered_devices = devices
                def _render() -> None:
                    for item in self.devices_tree.get_children():
                        self.devices_tree.delete(item)
                    for idx, dev in enumerate(devices):
                        self.devices_tree.insert(
                            "", "end", iid=str(idx),
                            values=(dev.serial, dev.transport, dev.state, dev.model_hint, dev.guidance),
                        )
                self._enqueue(_render)
                self._log("OK", f"Descoberta concluída: {len(devices)} dispositivo(s) encontrado(s).")
            except Exception as exc:
                self._log("ERROR", f"Erro na descoberta LAN/ADB: {exc}")

        self._run_bg(_work)

    def _on_select_device_row(self, _event: Any) -> None:
        sel = self.devices_tree.selection()
        if not sel:
            return
        idx = int(sel[0])
        if 0 <= idx < len(self.discovered_devices):
            dev = self.discovered_devices[idx]
            if dev.needs_pairing:
                self.var_pair_addr.set(dev.serial)
            else:
                self.var_target_ip.set(dev.address)
                self.var_target_port.set(str(dev.port or ""))

    def _on_connect_adb(self) -> None:
        if not self.adb:
            self._log("ERROR", "ADB não disponível.")
            return
        host = self.var_target_ip.get().strip()
        port_s = self.var_target_port.get().strip()
        port = int(port_s) if port_s.isdigit() else 5555

        def _work() -> None:
            assert self.adb is not None
            try:
                ok, serial, msg = self.adb.connect(host, port=port)
                self._log("OK" if ok else "ERROR", f"[{serial}] {msg}")
            except Exception as exc:
                self._log("ERROR", str(exc))

        self._run_bg(_work)

    def _on_pair_adb(self) -> None:
        if not self.adb:
            self._log("ERROR", "ADB não disponível.")
            return
        addr = self.var_pair_addr.get().strip()
        code = self.var_pair_code.get().strip()
        if ":" not in addr:
            self._log("ERROR", "Informe IP:PORTA de pareamento exibidos na TV (ex: 192.168.15.7:37123).")
            return
        host, port_s = addr.rsplit(":", 1)
        if not port_s.isdigit():
            self._log("ERROR", "Porta de pareamento inválida.")
            return

        def _work() -> None:
            assert self.adb is not None
            try:
                ok, msg = self.adb.pair(host, int(port_s), code)
                self._log("OK" if ok else "ERROR", msg)
            except Exception as exc:
                self._log("ERROR", str(exc))

        self._run_bg(_work)

    def _on_inspect(self) -> None:
        if not self.adb:
            self._log("ERROR", "ADB não disponível.")
            return
        serial = self._get_target_serial()
        self._log("INFO", f"Coletando diagnóstico real de {serial}...")

        def _work() -> None:
            assert self.adb is not None
            try:
                inspector = DeviceInspector(self.adb)
                diag = inspector.inspect(serial)
                self.diagnostics = diag
                summary = self._format_diagnostics_text(diag)
                self._enqueue(lambda: (self.diag_text.delete("1.0", "end"), self.diag_text.insert("1.0", summary)))
                self._log("OK", f"Diagnóstico concluído: {diag.model} | API {diag.api_level} | Spoofs: {len(diag.spoof_findings)}")
            except Exception as exc:
                self._log("ERROR", f"Erro no diagnóstico ADB: {exc}")

        self._run_bg(_work)

    @staticmethod
    def _format_diagnostics_text(diag: DeviceDiagnostics) -> str:
        lines = [
            f"Dispositivo      : {diag.model} ({diag.manufacturer}) — Plataforma: {diag.board_platform}",
            f"IP Local / ADB   : {diag.local_ip} ({diag.serial}) | ro.adb.secure={diag.adb_secure}",
            f"Android Real     : Android {diag.android_version_real_from_api} (API {diag.api_level}) | ROM anuncia: {diag.android_version_reported}",
            f"Firmware         : {diag.firmware_build} ({diag.build_type} / {diag.build_tags})",
            f"Arquitetura / CPU: {diag.abi} | {diag.cpu_info} ({diag.cpu_cores} cores)",
            f"RAM Real         : {diag.ram_total_mb} MB total | {diag.ram_available_mb} MB livre",
            f"Armazenamento    : {diag.storage_total_mb} MB total | {diag.storage_free_mb} MB livre em /data",
            f"Tela / Launcher  : {diag.resolution} ({diag.density_dpi} dpi) | Launcher: {diag.current_launcher}",
            f"Pacotes          : {len(diag.packages)} total ({diag.system_packages_count} sistema, {diag.third_party_packages_count} terceiros)",
            f"VpnService       : {'SUPORTADO' if diag.capabilities.has_vpn_service else 'INDISPONÍVEL'} "
            f"(VpnDialogs={'Sim' if diag.capabilities.has_vpn_dialogs else 'Não'}, Outra VPN={'Sim' if diag.capabilities.other_vpn_active else 'Não'})",
        ]
        if diag.spoof_findings:
            lines.append("\n=== ALERTAS DE ROM SPOOFADA ===")
            for s in diag.spoof_findings:
                lines.append(f"  [{s.severity}] {s.code}: {s.message}")
        if diag.security_findings:
            lines.append("\n=== ACHADOS DE SEGURANÇA ===")
            for f in diag.security_findings:
                lines.append(f"  [{f.severity}] {f.title} — {f.detail}")
                if f.recommendation:
                    lines.append(f"     -> {f.recommendation}")
        if diag.honest_recommendations:
            lines.append("\n=== RECOMENDAÇÕES HONESTAS ===")
            for r in diag.honest_recommendations:
                lines.append(f"  * {r}")
        return "\n".join(lines)

    def _on_generate_clean_preview(self) -> None:
        if not self.adb:
            self._log("ERROR", "ADB não disponível.")
            return
        mode = CleanMode(self.var_clean_mode.get())
        explicit_auth = [p.strip() for p in self.var_explicit_auth_pkgs.get().split(",") if p.strip()]
        tv_pkg = self.var_tv_app_pkg.get().strip()
        serial = self._get_target_serial()

        def _work() -> None:
            assert self.adb is not None
            try:
                diag = self.diagnostics or DeviceInspector(self.adb).inspect(serial)
                self.diagnostics = diag
                cleaner = NewLauncherCleaner(self.adb)
                preview = cleaner.build_preview(
                    diag,
                    mode,
                    explicitly_authorized_removals=explicit_auth,
                    protected_extra_packages=[tv_pkg] if tv_pkg else [],
                )
                self.clean_preview = preview
                def _render() -> None:
                    self.var_clean_approved.set(False)
                    for item in self.clean_tree.get_children():
                        self.clean_tree.delete(item)
                    for item in preview.items_to_remove:
                        self.clean_tree.insert("", "end", values=("REMOVER", item.classification.value, item.package_name, item.reason))
                    for item in preview.items_to_disable:
                        self.clean_tree.insert("", "end", values=("CONGELAR (SEGURO)", item.classification.value, item.package_name, item.reason))
                    for item in preview.items_already_neutralized:
                        self.clean_tree.insert("", "end", values=("JÁ NEUTRALIZADO", item.classification.value, item.package_name, item.reason))
                    for item in preview.items_preserved:
                        self.clean_tree.insert("", "end", values=("PRESERVAR", item.classification.value, item.package_name, item.reason))
                    for item in preview.items_protected[:40]:
                        self.clean_tree.insert("", "end", values=("PROTEGIDO", item.classification.value, item.package_name, item.reason))
                    warn_text = " | ".join(preview.explicit_warnings[:3]) if preview.explicit_warnings else preview.honest_recovery_guidance
                    self.clean_warning_label.configure(text=f"Hash Preview: {preview.approval_hash} — {warn_text}")
                self._enqueue(_render)
                self._log(
                    "OK",
                    f"Preview NewLauncher Clean ({mode.value}) gerado: {len(preview.items_to_remove)} para remoção, "
                    f"{len(preview.items_protected)} protegidos, {len(preview.items_preserved)} preservados.",
                )
            except Exception as exc:
                self._log("ERROR", f"Erro ao gerar preview Clean: {exc}")

        self._run_bg(_work)

    def _on_generate_token(self) -> None:
        if not self.api_client or not self.api_client.session.is_authenticated:
            self._log("WARNING", "Faça login no Passo 1 para gerar enrollment_token no backend.")
            return
        customer_id = self.var_customer_id.get().strip()
        if not customer_id:
            self._log("WARNING", "Informe o customer_id no Passo 4 antes de gerar o token.")
            return
        profile_id = self.var_profile_id.get().strip() or None
        tv_app_id = self.var_tv_app_id.get().strip() or None
        plan = self.var_plan_type.get()

        def _work() -> None:
            assert self.api_client is not None
            try:
                res = self.api_client.create_enrollment_token(
                    customer_id=customer_id, profile_id=profile_id, tv_app_id=tv_app_id, plan_type=plan
                )
                tok = str(res.get("enrollment_token") or "")
                self._enqueue(lambda: self.var_enrollment_token.set(tok))
                self._log("OK", f"enrollment_token de uso único gerado (expira em {res.get('expires_at', '-')}).")
            except ApiError as exc:
                self._log("ERROR", f"Erro ao gerar enrollment_token: {exc}")

        self._run_bg(_work)

    def _on_run_installation(self) -> None:
        if not self.adb:
            self._log("ERROR", "ADB não disponível.")
            return
        mode = CleanMode(self.var_clean_mode.get())
        if mode != CleanMode.NONE and not self.var_clean_approved.get():
            messagebox.showwarning(
                "Aprovação Obrigatória",
                "Gere e revise o Preview do NewLauncher Clean no Passo 5 e marque a caixa de aprovação antes de executar.",
            )
            self._show_step(4)
            return

        port_s = self.var_target_port.get().strip()
        cfg = InstallationConfig(
            target_address=self.var_target_ip.get().strip(),
            port=int(port_s) if port_s.isdigit() else 5555,
            clean_mode=mode,
            clean_approved=self.var_clean_approved.get(),
            clean_approval_hash=self.clean_preview.approval_hash if self.clean_preview else None,
            confirm_factory_reset_data_loss=self.var_confirm_factory.get(),
            explicitly_authorized_removals=[
                p.strip() for p in self.var_explicit_auth_pkgs.get().split(",") if p.strip()
            ],
            newlauncher_apk_path=self.var_newlauncher_apk.get().strip(),
            tv_app_apk_path=self.var_tv_app_apk.get().strip(),
            tv_app_package=self.var_tv_app_pkg.get().strip(),
            tv_app_id=self.var_tv_app_id.get().strip(),
            customer_id=self.var_customer_id.get().strip(),
            profile_id=self.var_profile_id.get().strip(),
            plan_type=self.var_plan_type.get(),
            api_base_url=self.var_api_url.get().strip() or DEFAULT_API_BASE_URL,
            enrollment_token=self.var_enrollment_token.get().strip(),
            close_network_adb_on_finish=self.var_close_adb_finish.get(),
            report_output_dir=self.var_report_dir.get().strip() or str(Path.cwd() / "jobs"),
        )

        self._execute_workflow_bg(cfg, resume_path=None)

    def _on_resume_from_file(self) -> None:
        if not self.adb:
            self._log("ERROR", "ADB não disponível.")
            return
        chosen = filedialog.askopenfilename(
            title="Selecionar job_state.json para retomada",
            filetypes=[("Estado da Instalação JSON", "*.json"), ("Todos os arquivos", "*.*")],
        )
        if not chosen:
            return
        self._show_step(6)
        self._execute_workflow_bg(None, resume_path=chosen)

    def _execute_workflow_bg(self, cfg: InstallationConfig | None, resume_path: str | None) -> None:
        def _on_progress(percent: int, idx: int, total: int, step: StepRecord) -> None:
            def _update() -> None:
                self.var_progress_val.set(float(percent))
                self.var_progress_text.set(f"Etapa {idx}/{total} ({percent}%) — {step.title}")
                if self.steps_tree.exists(step.key):
                    self.steps_tree.item(step.key, values=(step.index, step.title, step.status.value, step.message))
            self._enqueue(_update)

        def _work() -> None:
            assert self.adb is not None
            wf = InstallationWorkflow(
                self.adb,
                api_client=self.api_client,
                on_progress=_on_progress,
                on_log=self._log,
            )
            state = wf.resume(resume_path) if resume_path else wf.run(cfg)  # type: ignore[arg-type]
            self.last_job_state = state

            def _finish_ui() -> None:
                self.var_progress_val.set(float(state.progress_percent))
                self.var_progress_text.set(f"{state.status.value} ({state.progress_percent}%)")
                for st in state.steps:
                    if self.steps_tree.exists(st.key):
                        self.steps_tree.item(st.key, values=(st.index, st.title, st.status.value, st.message))
                self.report_summary_text.delete("1.0", "end")
                self.report_summary_text.insert(
                    "1.0",
                    json.dumps(
                        {
                            "job_id": state.job_id,
                            "status": state.status.value,
                            "progress_percent": state.progress_percent,
                            "device_owner_granted": state.device_owner_granted,
                            "device_owner_note": state.device_owner_note,
                            "before_metrics": state.before_metrics,
                            "after_metrics": state.after_metrics,
                            "artifacts": state.artifacts,
                            "last_error": state.last_error,
                        },
                        indent=2,
                        ensure_ascii=False,
                    ),
                )
            self._enqueue(_finish_ui)

        self._run_bg(_work)

    def _on_trigger_home(self) -> None:
        if not self.adb:
            return
        serial = self._get_target_serial()
        self._run_bg(lambda: self._log("INFO", str(self.adb.shell(serial, "input keyevent KEYCODE_HOME").combined_output or "KEYCODE_HOME enviado.")))  # type: ignore[union-attr]

    def _on_trigger_vpn_consent(self) -> None:
        if not self.adb:
            return
        serial = self._get_target_serial()
        self._run_bg(
            lambda: self._log(
                "INFO",
                self.adb.shell(  # type: ignore[union-attr]
                    serial,
                    "am start -n com.newlauncher.tv/.NewLauncherActivity --ez request_vpn_permission true",
                ).combined_output
                or "Solicitação de permissão VpnService enviada à TV.",
            )
        )

    def _on_close_adb_safely(self) -> None:
        if not self.adb:
            return
        serial = self._get_target_serial()
        def _work() -> None:
            assert self.adb is not None
            info = self.adb.disable_network_adb_safely(serial)
            for note in info.get("notes", []):  # type: ignore[union-attr]
                self._log("OK", str(note))
        self._run_bg(_work)

    def _on_open_html_report(self) -> None:
        html_path = (self.last_job_state.artifacts.get("report_html") if self.last_job_state else "") or ""
        if html_path and Path(html_path).is_file():
            webbrowser.open(Path(html_path).resolve().as_uri())
        else:
            messagebox.showinfo("Relatório", "Nenhum relatório HTML gerado nesta sessão ainda.")

    def _on_open_report_folder(self) -> None:
        folder = Path(self.var_report_dir.get().strip() or Path.cwd())
        folder.mkdir(parents=True, exist_ok=True)
        if hasattr(os, "startfile"):
            os.startfile(str(folder))  # type: ignore[attr-defined]


def launch_gui() -> int:
    """Inicia a janela principal do NewLauncher Installer."""
    root = tk.Tk()
    NewLauncherInstallerApp(root)
    root.mainloop()
    return 0
