"""Härtung nach Abgleich mit anderen Foto-/Kamera-Integrationen und den HA-Qualitätsregeln."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any
from unittest.mock import patch

from aiohttp import web
from homeassistant.components.camera import async_get_image
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.aiohttp_client import async_get_clientsession
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.test_util.aiohttp import AiohttpClientMocker

from custom_components.unser_jahr.api import (
    UnserJahrApi,
    UnserJahrError,
    UnserJahrInvalidResponse,
    UnserJahrNotFound,
    check_photos,
    check_status,
    is_local_host,
)
from custom_components.unser_jahr.const import CONF_GROUP, CONF_TOKEN, CONF_URL, CONF_VERIFY_SSL, DOMAIN

from .test_init import _entity, _setup

TOKEN = "uj_testtesttesttesttesttesttesttest"  # noqa: S105
APP_VERSION = json.loads((Path(__file__).resolve().parents[2] / "package.json").read_text())["version"]

STATUS = {
    "user_id": "u1",
    "year": 2026,
    "month": 12,
    "month_name": "Dezember",
    "days_left": 3,
    "missing": False,
    "others_uploaded": True,
    "complete": True,
    "year_count": 11,
    "groups": [{"id": "g1", "name": "Wir"}],
    "missing_groups": [],
}


async def _slow_server(body: bytes, content_type: str, *, pieces: int = 8, delay: float = 0.02) -> tuple[web.AppRunner, str]:
    """Echter HTTP-Server, der die Antwort in Häppchen mit Pausen schickt – wie ein langsames WLAN."""

    async def handler(_req: web.Request) -> web.StreamResponse:
        resp = web.StreamResponse(headers={"Content-Type": content_type})
        await resp.prepare(_req)
        step = max(1, len(body) // pieces)
        for i in range(0, len(body), step):
            await resp.write(body[i : i + step])
            await asyncio.sleep(delay)
        await resp.write_eof()
        return resp

    app = web.Application()
    app.router.add_get("/{tail:.*}", handler)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]  # type: ignore[union-attr]
    return runner, f"http://127.0.0.1:{port}"


async def test_image_over_slow_network_is_complete(hass: HomeAssistant) -> None:
    """Regression: content.read(n) lieferte nur den ersten Puffer – das JPEG war abgeschnitten."""
    jpeg = b"\xff\xd8" + bytes(range(256)) * 800 + b"\xff\xd9"  # ~200 KB
    runner, base = await _slow_server(jpeg, "image/jpeg")
    try:
        api = UnserJahrApi(async_get_clientsession(hass), base, TOKEN)
        assert await api.photo("abcdefgh", 480, 480, "cover") == jpeg
    finally:
        await runner.cleanup()


async def test_truncated_jpeg_rejected(hass: HomeAssistant) -> None:
    runner, base = await _slow_server(b"\xff\xd8" + b"0" * 5000, "image/jpeg")
    try:
        api = UnserJahrApi(async_get_clientsession(hass), base, TOKEN)
        with pytest.raises(UnserJahrError, match="unvollständig"):
            await api.photo("abcdefgh", 480, 480, "cover")
    finally:
        await runner.cleanup()


async def test_huge_json_rejected_without_length_header(hass: HomeAssistant) -> None:
    """Ein falscher oder bösartiger Server kann HA nicht mit riesigen Antworten fluten (chunked, ohne Content-Length)."""
    body = b'{"photos": [' + b'"x",' * 400_000 + b'"x"]}'
    runner, base = await _slow_server(body, "application/json", pieces=40, delay=0)
    try:
        api = UnserJahrApi(async_get_clientsession(hass), base, TOKEN)
        with pytest.raises(UnserJahrError, match="zu groß"):
            await api.photos("year")
    finally:
        await runner.cleanup()


async def test_huge_image_rejected_by_content_length(hass: HomeAssistant, aioclient_mock: AiohttpClientMocker) -> None:
    aioclient_mock.get(
        "http://uj.test/api/ha/photo/abcdefgh", content=b"\xff\xd8" + b"0" * (5 * 1024 * 1024), headers={"Content-Type": "image/jpeg"}
    )
    api = UnserJahrApi(async_get_clientsession(hass), "http://uj.test", TOKEN)
    with pytest.raises(UnserJahrError, match="zu groß"):
        await api.photo("abcdefgh", 480, 480, "cover")


@pytest.mark.parametrize(
    "mutate",
    [
        lambda s: s.pop("days_left"),
        lambda s: s.update(days_left="3"),
        lambda s: s.update(year_count=True),
        lambda s: s.update(missing="nein"),
        lambda s: s.update(groups={"id": "g1"}),
        lambda s: s.update(groups=[{"id": 1, "name": "x"}]),
        lambda s: s.update(user_id=None),
    ],
)
def test_status_schema(mutate: Any) -> None:
    status = {**STATUS, "groups": list(STATUS["groups"])}
    check_status(status)
    mutate(status)
    with pytest.raises(UnserJahrInvalidResponse):
        check_status(status)


@pytest.mark.parametrize(
    "photo",
    [
        {"id": 5, "year": 2026, "month": 1, "month_name": "Jan"},
        {"id": "a", "year": 2026, "month": 13, "month_name": "?"},
        {"id": "a", "year": 2026, "month": 1, "month_name": "Jan", "crop": "1"},
        {"id": "a", "year": 2026, "month": 1, "month_name": "Jan", "crop": True},
        "kein Objekt",
    ],
)
def test_photo_schema(photo: Any) -> None:
    with pytest.raises(UnserJahrInvalidResponse):
        check_photos({"photos": [photo]})


async def test_malformed_server_answer_retries_without_crash(
    hass: HomeAssistant, uj_server: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    """Eine fremde Seite (z. B. Proxy-Fehlerseite als JSON) führt zu Setup-Retry, nicht zu Tracebacks in Entitäten."""
    with patch("custom_components.unser_jahr.api.UnserJahrApi._get", return_value={"hello": "proxy"}):
        entry = MockConfigEntry(
            domain=DOMAIN,
            unique_id="x_y",
            data={CONF_URL: uj_server["base"], CONF_TOKEN: uj_server["chris"], CONF_VERIFY_SSL: True, CONF_GROUP: "g"},
        )
        entry.add_to_hass(hass)
        await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.SETUP_RETRY
    # HA loggt die Ursache nur auf DEBUG; kein ERROR/„Unexpected error“ wie bei einem KeyError in der Integration
    assert not [r for r in caplog.records if r.levelname in ("ERROR", "CRITICAL")]
    assert "Unexpected error" not in caplog.text
    assert "Unexpected answer from Unser Jahr" in caplog.text


async def test_group_gone_creates_and_clears_repair_issue(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _setup(hass, uj_server)
    coordinator = entry.runtime_data
    issue_id = f"group_gone_{entry.entry_id}"
    with patch.object(coordinator.api, "status", side_effect=UnserJahrNotFound):
        await coordinator.async_refresh()
    assert not coordinator.last_update_success
    issue = ir.async_get(hass).async_get_issue(DOMAIN, issue_id)
    assert issue is not None
    assert issue.translation_key == "group_gone"
    assert hass.states.get(_entity(hass, entry, "binary_sensor", "missing")).state == "unavailable"
    # wieder Mitglied → Hinweis verschwindet
    await coordinator.async_refresh()
    assert coordinator.last_update_success
    assert ir.async_get(hass).async_get_issue(DOMAIN, issue_id) is None


@pytest.mark.parametrize(
    ("url", "local"),
    [
        ("http://192.168.1.10:3000", True),
        ("http://10.0.0.5", True),
        ("http://[fd00::1]", True),
        ("http://127.0.0.1:3000", True),
        ("http://jahr", True),
        ("https://jahr.home.lan", True),
        ("http://jahr.fritz.box", True),
        ("http://jahr.home.arpa", True),
        ("http://jahr.example.com", False),
        ("http://8.8.8.8", False),
        ("https://jahr.duckdns.org", False),
    ],
)
def test_is_local_host(url: str, local: bool) -> None:
    assert is_local_host(url) is local


@pytest.mark.parametrize(
    ("url", "verify", "warn"),
    [
        ("http://jahr.example.com", True, True),
        ("https://jahr.example.com", False, True),
        ("https://jahr.example.com", True, False),
        ("http://192.168.1.10:3000", True, False),
        ("https://192.168.1.10", False, False),
    ],
)
async def test_insecure_connection_repair_issue(hass: HomeAssistant, url: str, verify: bool, warn: bool) -> None:
    entry = MockConfigEntry(
        domain=DOMAIN, unique_id="u_g", data={CONF_URL: url, CONF_TOKEN: TOKEN, CONF_VERIFY_SSL: verify, CONF_GROUP: "g"}
    )
    entry.add_to_hass(hass)
    with patch("custom_components.unser_jahr.api.UnserJahrApi._get", side_effect=UnserJahrError("offline")):
        await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    issue = ir.async_get(hass).async_get_issue(DOMAIN, f"insecure_connection_{entry.entry_id}")
    assert (issue is not None) is warn
    # Eintrag entfernen räumt die Hinweise mit weg
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert ir.async_get(hass).async_get_issue(DOMAIN, f"insecure_connection_{entry.entry_id}") is None


async def test_concurrent_camera_requests_fetch_once(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Tessera, Dashboard und Thumbnail gleichzeitig → nur ein Abruf beim Server."""
    entry = await _setup(hass, uj_server)
    cam = _entity(hass, entry, "camera", "current")
    api = entry.runtime_data.api
    calls = 0
    original = api.photo

    async def slow(*args: Any, **kwargs: Any) -> bytes:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.05)
        return await original(*args, **kwargs)

    with patch.object(api, "photo", slow):
        images = await asyncio.gather(*(async_get_image(hass, cam) for _ in range(6)))
    assert calls == 1
    assert len({i.content for i in images}) == 1


async def test_camera_capabilities_work(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Regression: unser Bild-Cache hieß `_cache` und überschrieb den Cache der HA-Kamera-Basisklasse.
    Dann scheitert `camera/capabilities` (Mehr-Infos-Dialog im Frontend)."""
    entry = await _setup(hass, uj_server)
    for key in ("slideshow", "current"):
        cam = _entity(hass, entry, "camera", key)
        await async_get_image(hass, cam)
        entity = hass.data["camera"].get_entity(cam)
        assert entity is not None
        assert entity.camera_capabilities.frontend_stream_types == set()
        entity._invalidate_camera_capabilities_cache()
        entity.async_write_ha_state()


async def test_private_attributes_not_recorded(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Titel, Namen und Links stehen in den Attributen, sollen aber nicht in der Recorder-Historie landen."""
    entry = await _setup(hass, uj_server)
    cam = hass.data["camera"].get_entity(_entity(hass, entry, "camera", "slideshow"))
    assert {"title", "person", "position"} <= cam._unrecorded_attributes
    sensor = hass.data["sensor"].get_entity(_entity(hass, entry, "sensor", "days_left"))
    assert {"group", "url", "missing_groups"} <= sensor._unrecorded_attributes
    assert "title" in hass.states.get(cam.entity_id).attributes, "Attribute bleiben für Karten/Automationen sichtbar"


def _device(hass: HomeAssistant, entry: MockConfigEntry) -> Any:
    from homeassistant.helpers import device_registry as dr  # noqa: PLC0415

    (device,) = dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
    return device


async def test_device_shows_app_version_and_warns_on_mismatch(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    app_version = APP_VERSION
    entry = await _setup(hass, uj_server)
    coordinator = entry.runtime_data
    assert _device(hass, entry).sw_version == app_version
    issue_id = f"version_mismatch_{entry.entry_id}"
    # gleiche Version (ein Release) → kein Hinweis
    assert ir.async_get(hass).async_get_issue(DOMAIN, issue_id) is None

    # App aktualisiert, Integration noch nicht → Hinweis; Gerät zeigt sofort die neue App-Version
    real = coordinator.api.status

    async def newer(group: str | None) -> dict[str, Any]:
        return {**(await real(group)), "version": "9.9.9"}

    with patch.object(coordinator.api, "status", side_effect=newer):
        await coordinator.async_refresh()
    issue = ir.async_get(hass).async_get_issue(DOMAIN, issue_id)
    assert issue is not None
    assert issue.translation_key == "version_mismatch"
    assert issue.translation_placeholders == {"title": entry.title, "app": "9.9.9", "integration": app_version}
    assert _device(hass, entry).sw_version == "9.9.9"

    # ältere App ohne Versionsangabe oder Unsinn → kein Absturz, Hinweis bleibt unverändert
    async def without(group: str | None) -> dict[str, Any]:
        status = await real(group)
        status.pop("version", None)
        return status

    async def garbage(group: str | None) -> dict[str, Any]:
        return {**(await real(group)), "version": ["x"] * 3}

    for fake in (without, garbage):
        with patch.object(coordinator.api, "status", side_effect=fake):
            await coordinator.async_refresh()
        assert coordinator.last_update_success

    # beide wieder gleich → Hinweis weg
    await coordinator.async_refresh()
    assert ir.async_get(hass).async_get_issue(DOMAIN, issue_id) is None
    assert _device(hass, entry).sw_version == app_version
