"""Fixtures: echter Unser-Jahr-Server mit Testdaten (Node) + HA-Testumgebung."""

from __future__ import annotations

from collections.abc import Generator
import json
from pathlib import Path
import subprocess
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations: None) -> None:
    """Custom-Integrationen in jedem Test laden."""


@pytest.fixture(autouse=True)
def _allow_local_server(socket_enabled: None) -> None:
    """Die Tests sprechen mit einem echten Unser-Jahr-Server auf 127.0.0.1 (statt Mocks)."""


@pytest.fixture(scope="session")
def uj_server() -> Generator[dict[str, Any]]:
    """Startet Unser Jahr (Build muss existieren) mit Testdaten; liefert Adresse und Tokens."""
    proc = subprocess.Popen(  # noqa: S603
        ["node", str(ROOT / "tests" / "ha-fixture.mjs")],  # noqa: S607
        cwd=ROOT,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    line = proc.stdout.readline()
    if not line:
        proc.kill()
        pytest.fail("Unser-Jahr-Testserver ist nicht gestartet (npm run build vergessen?)")
    data = json.loads(line)
    yield data
    proc.stdin.close()
    proc.wait(timeout=20)
