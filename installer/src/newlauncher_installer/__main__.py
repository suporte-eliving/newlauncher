"""Ponto de entrada de execução via `python -m newlauncher_installer`."""

from __future__ import annotations

import sys

from .cli import main

if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
