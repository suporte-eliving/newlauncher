"""Gerador de relatório técnico final em JSON e HTML profissional (escape XSS garantido)."""

from __future__ import annotations

import html
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import __version__


def generate_reports(
    report_data: dict[str, Any],
    output_dir: str | Path,
    *,
    basename: str | None = None,
) -> tuple[Path, Path]:
    """Gera e salva os arquivos `<basename>.json` e `<basename>.html` em `output_dir`."""
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    job_id = str(report_data.get("job_id") or "instalacao")
    safe_base = basename or f"relatorio_{job_id}"
    json_path = out_dir / f"{safe_base}.json"
    html_path = out_dir / f"{safe_base}.html"

    json_path.write_text(json.dumps(report_data, indent=2, ensure_ascii=False), encoding="utf-8")
    html_content = render_html_report(report_data)
    html_path.write_text(html_content, encoding="utf-8")
    return json_path, html_path


def _esc(value: Any) -> str:
    return html.escape(str(value if value is not None else ""))


def _status_badge(status: str) -> str:
    upper = status.upper()
    css = {
        "COMPLETED": "badge-ok",
        "OK": "badge-ok",
        "RUNNING": "badge-info",
        "RESUMED": "badge-info",
        "SKIPPED": "badge-muted",
        "WAITING_MANUAL": "badge-warn",
        "WARNING": "badge-warn",
        "FAILED": "badge-err",
        "CRITICAL": "badge-err",
    }.get(upper, "badge-muted")
    return f'<span class="badge {css}">{_esc(upper)}</span>'


def render_html_report(data: dict[str, Any]) -> str:
    """Renderiza HTML autocontido com diagnóstico, spoof, antes/depois e 15 etapas."""
    generated_at = data.get("generated_at") or datetime.now(timezone.utc).isoformat()
    job_id = data.get("job_id", "-")
    status = str(data.get("status", "UNKNOWN"))
    progress = int(data.get("progress_percent", 0))
    target = data.get("target_serial") or data.get("target_address") or "-"
    clean_mode = data.get("clean_mode", "NONE")
    device_owner_granted = bool(data.get("device_owner_granted", False))
    device_owner_note = str(data.get("device_owner_note") or "")

    device = data.get("device_diagnostics") or {}
    caps = device.get("capabilities") or {}
    spoof_list = device.get("spoof_findings") or []
    sec_list = device.get("security_findings") or []
    honest_recs = device.get("honest_recommendations") or []
    steps = data.get("steps") or []
    clean_res = data.get("clean_result") or {}
    before = clean_res.get("before_metrics") or data.get("before_metrics") or {}
    after = clean_res.get("after_metrics") or data.get("after_metrics") or {}
    deltas = clean_res.get("deltas") or {}

    spoof_html = ""
    if spoof_list:
        rows = "".join(
            f"<tr><td>{_status_badge(s.get('severity', 'WARNING'))}</td>"
            f"<td><code>{_esc(s.get('code'))}</code></td>"
            f"<td>{_esc(s.get('claimed_value'))}</td>"
            f"<td><strong>{_esc(s.get('actual_value'))}</strong></td>"
            f"<td>{_esc(s.get('message'))}</td></tr>"
            for s in spoof_list
        )
        spoof_html = f"""
        <section class="card alert-card">
          <h2>Alertas de Especificação Falsificada (Anti-Spoof)</h2>
          <table>
            <thead><tr><th>Severidade</th><th>Código</th><th>Anunciado pela ROM</th><th>Real Medido</th><th>Detalhes</th></tr></thead>
            <tbody>{rows}</tbody>
          </table>
        </section>
        """

    sec_html = ""
    if sec_list or honest_recs:
        sec_rows = "".join(
            f"<tr><td>{_status_badge(f.get('severity', 'WARNING'))}</td>"
            f"<td>{_esc(f.get('title'))}</td>"
            f"<td>{_esc(f.get('detail'))}</td>"
            f"<td>{_esc(f.get('recommendation'))}</td></tr>"
            for f in sec_list
        )
        rec_items = "".join(f"<li>{_esc(r)}</li>" for r in honest_recs)
        sec_html = f"""
        <section class="card">
          <h2>Análise de Segurança e Integridade do Firmware</h2>
          {"<table><thead><tr><th>Nível</th><th>Achado</th><th>Detalhe</th><th>Recomendação</th></tr></thead><tbody>" + sec_rows + "</tbody></table>" if sec_rows else "<p class='muted'>Nenhum achado crítico registrado.</p>"}
          {"<div class='honest-box'><strong>Recomendações Honestas:</strong><ul>" + rec_items + "</ul></div>" if rec_items else ""}
        </section>
        """

    metrics_rows = ""
    if before or after:
        metric_specs = [
            ("Espaço livre em /data (MB)", before.get("data_free_mb", "-"), after.get("data_free_mb", "-"), deltas.get("freed_storage_mb", "-")),
            ("Aplicativos de terceiros (-3)", before.get("third_party_packages_count", "-"), after.get("third_party_packages_count", "-"), deltas.get("third_party_packages_delta", "-")),
            ("Processos ativos", before.get("active_processes_count", "-"), after.get("active_processes_count", "-"), deltas.get("active_processes_delta", "-")),
            ("Load Average (1m)", before.get("load_avg_1m", "-"), after.get("load_avg_1m", "-"), deltas.get("load_avg_1m_delta", "-")),
            ("RAM disponível (MB)", before.get("mem_available_mb", "-"), after.get("mem_available_mb", "-"), deltas.get("mem_available_delta_mb", "-")),
        ]
        metrics_rows = "".join(
            f"<tr><td>{_esc(label)}</td><td>{_esc(b)}</td><td>{_esc(a)}</td><td><strong>{_esc(d)}</strong></td></tr>"
            for label, b, a, d in metric_specs
        )

    removed_pkgs = clean_res.get("removed_packages") or []
    removed_html = (
        "<ul>" + "".join(f"<li><code>{_esc(p)}</code></li>" for p in removed_pkgs) + "</ul>"
        if removed_pkgs
        else "<p class='muted'>Nenhum pacote removido nesta execução.</p>"
    )
    disabled_droppers = clean_res.get("disabled_droppers") or []
    disabled_html = (
        "<ul>"
        + "".join(
            f"<li><code>{_esc(p)}</code> <span class='badge badge-ok'>NEUTRALIZADO (REVERSÍVEL)</span></li>"
            for p in disabled_droppers
        )
        + "</ul><p class='muted'>Congelados sem root via <code>pm disable-user --user 0</code> + <code>pm clear</code> (sem escrita em <code>/system</code>, sem risco de brick).</p>"
        if disabled_droppers
        else "<p class='muted'>Nenhum dropper de firmware congelado nesta execução.</p>"
    )

    steps_rows = "".join(
        f"<tr><td>{_esc(st.get('index'))}</td>"
        f"<td><strong>{_esc(st.get('title'))}</strong><br><span class='muted'><code>{_esc(st.get('key'))}</code></span></td>"
        f"<td>{_status_badge(str(st.get('status', 'PENDING')))}</td>"
        f"<td>{_esc(st.get('message'))}</td>"
        f"<td class='muted'>{_esc(st.get('finished_at') or st.get('started_at') or '-')}</td></tr>"
        for st in steps
    )

    return f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Relatório de Instalação NewLauncher — {_esc(job_id)}</title>
  <style>
    :root {{
      --bg: #0b1020; --card: #121a2f; --border: #233152;
      --text: #f1f5f9; --muted: #94a3b8; --accent: #38bdf8;
      --ok: #22c55e; --warn: #f59e0b; --err: #ef4444;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0; padding: 24px; background: var(--bg); color: var(--text);
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; line-height: 1.5;
    }}
    .container {{ max-width: 1120px; margin: 0 auto; }}
    header {{
      display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap;
      gap: 12px; padding: 20px 24px; background: var(--card);
      border: 1px solid var(--border); border-radius: 12px; margin-bottom: 18px;
    }}
    h1 {{ margin: 0; font-size: 22px; color: var(--accent); }}
    h2 {{ margin: 0 0 12px 0; font-size: 16px; color: #e2e8f0; border-bottom: 1px solid var(--border); padding-bottom: 6px; }}
    .card {{
      background: var(--card); border: 1px solid var(--border);
      border-radius: 12px; padding: 18px 20px; margin-bottom: 16px;
    }}
    .alert-card {{ border-color: var(--warn); }}
    .grid {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }}
    .kv {{ background: #0f172a; padding: 10px 12px; border-radius: 8px; border: 1px solid #1e293b; }}
    .kv span {{ display: block; font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }}
    .kv strong {{ font-size: 14px; color: var(--text); word-break: break-word; }}
    table {{ width: 100%; border-collapse: collapse; font-size: 13px; }}
    th, td {{ text-align: left; padding: 8px 10px; border-bottom: 1px solid #1e293b; vertical-align: top; }}
    th {{ color: var(--muted); font-weight: 600; font-size: 12px; text-transform: uppercase; }}
    code {{ background: #0f172a; padding: 2px 5px; border-radius: 4px; font-size: 12px; color: #7dd3fc; }}
    .muted {{ color: var(--muted); font-size: 12px; }}
    .badge {{ display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }}
    .badge-ok {{ background: rgba(34,197,94,.18); color: #86efac; border: 1px solid rgba(34,197,94,.4); }}
    .badge-info {{ background: rgba(56,189,248,.18); color: #7dd3fc; border: 1px solid rgba(56,189,248,.4); }}
    .badge-warn {{ background: rgba(245,158,11,.18); color: #fcd34d; border: 1px solid rgba(245,158,11,.4); }}
    .badge-err {{ background: rgba(239,68,68,.18); color: #fca5a5; border: 1px solid rgba(239,68,68,.4); }}
    .badge-muted {{ background: rgba(148,163,184,.16); color: #cbd5e1; border: 1px solid rgba(148,163,184,.3); }}
    .honest-box {{ margin-top: 12px; padding: 12px; border-radius: 8px; background: rgba(245,158,11,.12); border: 1px solid rgba(245,158,11,.35); }}
    .progress-bar {{ width: 220px; height: 10px; background: #0f172a; border-radius: 999px; overflow: hidden; border: 1px solid var(--border); }}
    .progress-fill {{ height: 100%; background: linear-gradient(90deg, #0284c7, #22c55e); width: {max(0, min(100, progress))}%; }}
    @media print {{
      body {{ background: #fff; color: #0f172a; padding: 10px; }}
      .card, header, .kv {{ background: #fff; border-color: #cbd5e1; color: #0f172a; }}
      code {{ background: #f1f5f9; color: #0369a1; }}
    }}
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>NewLauncher Installer v{_esc(__version__)} — Relatório Técnico</h1>
        <div class="muted">Job: <code>{_esc(job_id)}</code> · Gerado em: {_esc(generated_at)}</div>
      </div>
      <div>
        <div>{_status_badge(status)} <strong>{progress}%</strong></div>
        <div class="progress-bar"><div class="progress-fill"></div></div>
      </div>
    </header>

    <section class="card">
      <h2>Resumo do Equipamento e Diagnóstico Real</h2>
      <div class="grid">
        <div class="kv"><span>Alvo ADB / IP Local</span><strong>{_esc(target)} / {_esc(device.get("local_ip", "-"))}</strong></div>
        <div class="kv"><span>Modelo / Fabricante</span><strong>{_esc(device.get("model", "-"))} ({_esc(device.get("manufacturer", "-"))})</strong></div>
        <div class="kv"><span>Android Real (API)</span><strong>Android {_esc(device.get("android_version_real_from_api", "-"))} (API {_esc(device.get("api_level", 0))}) · ROM diz: {_esc(device.get("android_version_reported", "-"))}</strong></div>
        <div class="kv"><span>Arquitetura / CPU</span><strong>{_esc(device.get("abi", "-"))} · {_esc(device.get("cpu_info", "-"))} ({_esc(device.get("cpu_cores", 0))} cores)</strong></div>
        <div class="kv"><span>RAM Real (/proc/meminfo)</span><strong>{_esc(device.get("ram_total_mb", 0))} MB total · {_esc(device.get("ram_available_mb", 0))} MB livre</strong></div>
        <div class="kv"><span>Armazenamento /data</span><strong>{_esc(device.get("storage_total_mb", 0))} MB total · {_esc(device.get("storage_free_mb", 0))} MB livre</strong></div>
        <div class="kv"><span>Resolução / DPI</span><strong>{_esc(device.get("resolution", "-"))} · {_esc(device.get("density_dpi", 0))} dpi</strong></div>
        <div class="kv"><span>Launcher Atual</span><strong>{_esc(device.get("current_launcher", "-"))}</strong></div>
        <div class="kv"><span>VpnService / Per-App VPN</span><strong>{"Disponível" if caps.get("has_vpn_service") else "Indisponível"} · VpnDialogs: {"Sim" if caps.get("has_vpn_dialogs") else "Não"}</strong></div>
        <div class="kv"><span>Modo NewLauncher Clean</span><strong>{_esc(clean_mode)}</strong></div>
        <div class="kv"><span>Device Owner (Limpeza Silenciosa)</span><strong>{_status_badge("OK" if device_owner_granted else "WARNING")} {"Ativo (1 clique sem popups)" if device_owner_granted else "Fallback guiado"}</strong>{f'<div class="muted" style="margin-top:4px;">{_esc(device_owner_note)}</div>' if device_owner_note else ""}</div>
      </div>
    </section>

    {spoof_html}
    {sec_html}

    <section class="card">
      <h2>NewLauncher Clean — Medição Real ANTES e DEPOIS</h2>
      {"<table><thead><tr><th>Métrica</th><th>Antes</th><th>Depois</th><th>Variação</th></tr></thead><tbody>" + metrics_rows + "</tbody></table>" if metrics_rows else "<p class='muted'>Sem medições comparativas registradas.</p>"}
      <h3 style="font-size:14px;margin-top:14px;">Pacotes Removidos</h3>
      {removed_html}
      <h3 style="font-size:14px;margin-top:14px;">Droppers de Firmware Neutralizados com Segurança (Reversível)</h3>
      {disabled_html}
    </section>

    <section class="card">
      <h2>Execução das 15 Etapas de Instalação</h2>
      <table>
        <thead><tr><th>#</th><th>Etapa</th><th>Status</th><th>Resultado</th><th>Horário</th></tr></thead>
        <tbody>{steps_rows}</tbody>
      </table>
    </section>
  </div>
</body>
</html>
"""
