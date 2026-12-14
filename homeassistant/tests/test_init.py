"""Tests für Einrichtung, Entitäten, Kameras und Diagnose."""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import patch

from homeassistant.components.camera import async_get_image
from homeassistant.config_entries import SOURCE_REAUTH, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.unser_jahr.const import (
    CONF_GROUP,
    CONF_TOKEN,
    CONF_URL,
    CONF_VERIFY_SSL,
    DOMAIN,
    OPT_CAPTION,
    OPT_EXTRAS,
    OPT_FIT,
    OPT_HEIGHT,
    OPT_INTERVAL,
    OPT_SCOPE,
    OPT_WIDTH,
)
from custom_components.unser_jahr.diagnostics import async_get_config_entry_diagnostics


async def _group_id(hass: HomeAssistant, server: dict[str, Any], who: str, name: str) -> tuple[str, str]:
    from homeassistant.helpers.aiohttp_client import async_get_clientsession  # noqa: PLC0415

    from custom_components.unser_jahr.api import UnserJahrApi  # noqa: PLC0415

    status = await UnserJahrApi(async_get_clientsession(hass), server["base"], server[who]).status()
    group = next(g for g in status["groups"] if g["name"] == name)
    return status["user_id"], group["id"]


async def _setup(
    hass: HomeAssistant,
    server: dict[str, Any],
    *,
    who: str = "chris",
    group: str = "Wir zwei",
    options: dict | None = None,
    token: str | None = None,
) -> MockConfigEntry:
    user_id, gid = await _group_id(hass, server, who, group)
    entry = MockConfigEntry(
        domain=DOMAIN,
        title=group,
        unique_id=f"{user_id}_{gid}",
        data={CONF_URL: server["base"], CONF_TOKEN: token or server[who], CONF_VERIFY_SSL: True, CONF_GROUP: gid},
        options=options or {},
    )
    entry.add_to_hass(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def _entity(hass: HomeAssistant, entry: MockConfigEntry, platform: str, key: str) -> str:
    entity_id = er.async_get(hass).async_get_entity_id(platform, DOMAIN, f"{entry.unique_id}_{key}")
    assert entity_id, f"{platform}.{key} fehlt"
    return entity_id


def _jpeg_size(data: bytes) -> tuple[int, int, int]:
    """(Breite, Höhe, SOF-Marker) aus einem JPEG lesen."""
    i = 2
    while i < len(data) - 9:
        marker, length = data[i + 1], int.from_bytes(data[i + 2 : i + 4])
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            return int.from_bytes(data[i + 7 : i + 9]), int.from_bytes(data[i + 5 : i + 7]), marker
        i += 2 + length
    raise AssertionError("kein SOF")


async def test_setup_entities_and_states(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _setup(hass, uj_server)
    assert entry.state is ConfigEntryState.LOADED
    assert hass.states.get(_entity(hass, entry, "binary_sensor", "missing")).state == "off"
    assert hass.states.get(_entity(hass, entry, "binary_sensor", "others_uploaded")).state == "on"
    assert hass.states.get(_entity(hass, entry, "binary_sensor", "complete")).state == "on"
    days = hass.states.get(_entity(hass, entry, "sensor", "days_left"))
    assert int(days.state) >= 0
    assert days.attributes["unit_of_measurement"] == "d"
    assert int(hass.states.get(_entity(hass, entry, "sensor", "year_count")).state) >= 1
    assert hass.states.get(_entity(hass, entry, "sensor", "prompt")).state.endswith("?")
    # Gerät + Namen aus Übersetzungen
    slideshow = hass.states.get(_entity(hass, entry, "camera", "slideshow"))
    assert slideshow.attributes["friendly_name"].endswith("Slideshow")
    assert slideshow.attributes["count"] >= 2

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert entry.state is ConfigEntryState.NOT_LOADED


async def test_cameras_deliver_baseline_jpeg_without_hidden_photos(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _setup(hass, uj_server)
    coordinator = entry.runtime_data
    ids = {p["id"] for p in coordinator.data["slideshow"]}
    assert uj_server["hiddenPhoto"] not in ids, "verdecktes Bild in der Diashow"

    for key in ("slideshow", "current"):
        image = await async_get_image(hass, _entity(hass, entry, "camera", key))
        assert image.content_type == "image/jpeg"
        w, h, sof = _jpeg_size(image.content)
        assert (w, h) == (480, 480), "Standard für das 4″-Guition-Panel"
        assert sof == 0xC0, "Baseline-JPEG (ESP32 kann kein Progressive)"
        assert b"Exif" not in image.content[:2000]

    current = hass.states.get(_entity(hass, entry, "camera", "current"))
    assert current.attributes["month"] == uj_server["month"]
    assert current.attributes["year"] == uj_server["year"]


async def test_slideshow_rotates_with_interval(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _setup(hass, uj_server, options={OPT_INTERVAL: 60})
    cam = _entity(hass, entry, "camera", "slideshow")
    seen = set()
    for slot in range(4):
        with patch("custom_components.unser_jahr.camera.time.time", return_value=60 * slot + 1):
            img = await async_get_image(hass, cam)
            state_cam = hass.data["camera"].get_entity(cam)
            seen.add((state_cam.extra_state_attributes["position"], img.content[-64:]))
    assert len({p for p, _ in seen}) >= 2, "Diashow wechselt nicht"


async def test_options_change_size_and_scope(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _setup(
        hass, uj_server, options={OPT_SCOPE: "all", OPT_INTERVAL: 30, OPT_WIDTH: 320, OPT_HEIGHT: 240, OPT_FIT: "contain", OPT_EXTRAS: True}
    )
    image = await async_get_image(hass, _entity(hass, entry, "camera", "slideshow"))
    assert _jpeg_size(image.content)[:2] == (320, 240)
    assert uj_server["hiddenPhoto"] not in {p["id"] for p in entry.runtime_data.data["slideshow"]}


async def test_sam_sees_own_hidden_month(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _setup(hass, uj_server, who="sam", options={OPT_SCOPE: "all"})
    assert uj_server["hiddenPhoto"] in {p["id"] for p in entry.runtime_data.data["slideshow"]}


async def test_invalid_token_starts_reauth(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _setup(hass, uj_server, token="uj_widerrufenwiderrufenwiderrufen123")  # noqa: S106
    assert entry.state is ConfigEntryState.SETUP_ERROR
    flows = hass.config_entries.flow.async_progress_by_handler(DOMAIN)
    assert any(f["context"]["source"] == SOURCE_REAUTH for f in flows)


async def test_server_unreachable_retries(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    user_id, gid = await _group_id(hass, uj_server, "chris", "Wir zwei")
    entry = MockConfigEntry(
        domain=DOMAIN,
        unique_id=f"{user_id}_{gid}",
        data={CONF_URL: "http://127.0.0.1:1", CONF_TOKEN: uj_server["chris"], CONF_VERIFY_SSL: True, CONF_GROUP: gid},
    )
    entry.add_to_hass(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    assert entry.state is ConfigEntryState.SETUP_RETRY


async def test_diagnostics_redacts_secrets_and_content(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    assert await async_setup_component(hass, "diagnostics", {})
    entry = await _setup(hass, uj_server)
    diag = await async_get_config_entry_diagnostics(hass, entry)
    raw = json.dumps(diag)
    for secret in (uj_server["chris"], uj_server["base"], "Chris", "Sam", "Wir zwei"):
        assert secret not in raw, f"{secret} nicht geschwärzt"
    assert diag["entry"][CONF_TOKEN] == "**REDACTED**"


async def test_group_without_photos_cameras_unavailable(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _setup(hass, uj_server, group="Familie")
    for key in ("slideshow", "current"):
        assert hass.states.get(_entity(hass, entry, "camera", key)).state == "unavailable"
    assert hass.states.get(_entity(hass, entry, "binary_sensor", "missing")).state == "on"
    assert hass.states.get(_entity(hass, entry, "binary_sensor", "others_uploaded")).state == "off"


async def test_camera_caches_and_survives_server_errors(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _setup(hass, uj_server)
    cam = _entity(hass, entry, "camera", "current")
    first = await async_get_image(hass, cam)
    api = entry.runtime_data.api
    with patch.object(api, "photo", side_effect=AssertionError("darf nicht erneut laden")):
        assert (await async_get_image(hass, cam)).content == first.content, "Cache nicht benutzt"
    # anderes Bild + Server-Fehler → letztes Bild bleibt stehen
    entity = hass.data["camera"].get_entity(cam)
    entity._image_cache = ("anderes", first.content)
    from custom_components.unser_jahr.api import UnserJahrError  # noqa: PLC0415

    with patch.object(api, "photo", side_effect=UnserJahrError("weg")):
        assert (await async_get_image(hass, cam)).content == first.content


async def test_no_update_listener_options_reload(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Kein Update-Listener (ab HA 2026.12 Pflicht neben Reload-Methoden); Optionen laden trotzdem neu."""
    entry = await _setup(hass, uj_server)
    assert not entry.update_listeners
    result = await hass.config_entries.options.async_init(entry.entry_id)
    await hass.config_entries.options.async_configure(
        result["flow_id"],
        {OPT_SCOPE: "year", OPT_INTERVAL: 300, OPT_WIDTH: 200, OPT_HEIGHT: 100, OPT_FIT: "cover", OPT_EXTRAS: False},
    )
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    image = await async_get_image(hass, _entity(hass, entry, "camera", "slideshow"))
    assert _jpeg_size(image.content)[:2] == (200, 100), "Optionen nicht übernommen (kein Reload)"


async def test_entity_id_rename_in_place(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Umbenennen der Entity-ID (HA 2026.11+ in place) – Diashow liefert weiter Bilder."""
    entry = await _setup(hass, uj_server)
    registry = er.async_get(hass)
    old = _entity(hass, entry, "camera", "slideshow")
    registry.async_update_entity(old, new_entity_id="camera.wohnzimmer_bilderrahmen")
    await hass.async_block_till_done()
    assert hass.states.get(old) is None
    state = hass.states.get("camera.wohnzimmer_bilderrahmen")
    assert state is not None and state.state != "unavailable"
    image = await async_get_image(hass, "camera.wohnzimmer_bilderrahmen")
    assert image.content.startswith(b"\xff\xd8")


def test_manifest_and_brand() -> None:
    """Marketplace-Metadaten und eigene Brand-Bilder (HA 2026.3+)."""
    from pathlib import Path  # noqa: PLC0415

    root = Path(__file__).resolve().parents[2]
    base = root / "custom_components" / "unser_jahr"
    manifest = json.loads((base / "manifest.json").read_text())
    # HACS/Marketplace: genau eine Integration unter <Repo>/custom_components, hacs.json im Repo-Wurzelordner
    assert [d.name for d in (root / "custom_components").iterdir() if d.is_dir() and d.name != "__pycache__"] == ["unser_jahr"]
    hacs = json.loads((root / "hacs.json").read_text())
    assert hacs["name"] and hacs["homeassistant"]
    for key in ("domain", "documentation", "issue_tracker", "version"):
        assert manifest[key], key
    assert manifest["issue_tracker"] == manifest["documentation"].rstrip("/") + "/issues"

    # hassfest: keine Adressen in Übersetzungen (stattdessen description_placeholders)
    def strings(node: Any) -> list[str]:
        if isinstance(node, dict):
            return [s for v in node.values() for s in strings(v)]
        return [node] if isinstance(node, str) else []

    for f in [base / "strings.json", *(base / "translations").glob("*.json")]:
        urls = [t for t in strings(json.loads(f.read_text())) if "://" in t or "www." in t]
        assert not urls, f"{f.name}: {urls}"
    assert manifest["categories"] == ["productivity_information.documents_photos"]
    assert manifest["connectivity"] == ["network"]
    assert list(manifest)[:2] == ["domain", "name"]
    assert list(manifest)[2:] == sorted(list(manifest)[2:]), "Manifest-Schlüssel nach domain/name alphabetisch"
    for name in ("icon.png", "icon@2x.png", "logo.png", "logo@2x.png"):
        assert (base / "brand" / name).stat().st_size > 1000


def _mean_rgb(data: bytes) -> tuple[float, float, float]:
    from io import BytesIO  # noqa: PLC0415

    from PIL import Image, ImageStat  # noqa: PLC0415

    with Image.open(BytesIO(data)) as img:
        return tuple(ImageStat.Stat(img.convert("RGB")).mean)  # type: ignore[return-value]


async def test_camera_uses_own_crop(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Der in Unser Jahr gewählte Ausschnitt (rechte, blaue Hälfte) landet in der Kamera."""
    from homeassistant.helpers.aiohttp_client import async_get_clientsession  # noqa: PLC0415

    from custom_components.unser_jahr.api import UnserJahrApi  # noqa: PLC0415

    session = async_get_clientsession(hass)
    pid = uj_server["splitPhoto"]
    chris = UnserJahrApi(session, uj_server["base"], uj_server["chris"])
    r, g, b = _mean_rgb(await chris.photo(pid, 480, 480, "cover"))
    assert b > 200 and r < 40, f"Ausschnitt nicht angewendet: {(r, g, b)}"

    # nur für passendes Seitenverhältnis: 800×480 nutzt keinen 1:1-Ausschnitt
    w, h, _ = _jpeg_size(await chris.photo(pid, 800, 480, "cover"))
    assert (w, h) == (800, 480)
    # „Einpassen“ schneidet nie zu – beide Farben bleiben sichtbar
    r, g, b = _mean_rgb(await chris.photo(pid, 480, 480, "contain"))
    assert r > 60 and b > 60

    # Ausschnitte sind pro Person: Sam hat keinen gewählt und bekommt den automatischen
    sam = UnserJahrApi(session, uj_server["base"], uj_server["sam"])
    assert _mean_rgb(await sam.photo(pid, 480, 480, "cover")) != _mean_rgb(await chris.photo(pid, 480, 480, "cover"))

    # Die Kamera der Integration liefert denselben Ausschnitt, sobald dieses Bild dran ist
    entry = await _setup(hass, uj_server, options={OPT_SCOPE: "all", OPT_INTERVAL: 60})
    cam = _entity(hass, entry, "camera", "slideshow")
    slides = entry.runtime_data.data["slideshow"]
    pos = next(i for i, p in enumerate(slides) if p["id"] == pid)
    with patch("custom_components.unser_jahr.camera.time.time", return_value=60 * pos + 1):
        image = await async_get_image(hass, cam)
        assert hass.data["camera"].get_entity(cam).extra_state_attributes["position"] == pos + 1
    r, g, b = _mean_rgb(image.content)
    assert b > 200 and r < 40, f"Kamera ohne Ausschnitt: {(r, g, b)}"


async def test_crop_change_renews_camera_cache(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Die Liste meldet den Stand des eigenen Ausschnitts; ändert er sich, holt die Kamera das Bild neu."""
    entry = await _setup(hass, uj_server, options={OPT_SCOPE: "month"})
    coordinator = entry.runtime_data
    split = next(p for p in coordinator.data["slideshow"] if p["id"] == uj_server["splitPhoto"])
    assert isinstance(split["crop"], int)
    assert all(p["crop"] is None for p in coordinator.data["slideshow"] if p["id"] != uj_server["splitPhoto"])

    cam = _entity(hass, entry, "camera", "current")
    calls = 0
    original = coordinator.api.photo

    async def counting(*args: Any, **kwargs: Any) -> bytes:
        nonlocal calls
        calls += 1
        return await original(*args, **kwargs)

    coordinator.data["current"] = split
    with patch.object(coordinator.api, "photo", counting):
        await async_get_image(hass, cam)
        await async_get_image(hass, cam)
        assert calls == 1, "Cache greift nicht"
        split["crop"] += 1
        await async_get_image(hass, cam)
        assert calls == 2, "geänderter Ausschnitt wird nicht neu geholt"


async def test_camera_caption_overlay(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Beschriftung: unten dunkler Verlauf mit Text, oben unverändert; Optionswechsel holt das Bild neu."""
    plain_entry = await _setup(hass, uj_server)
    plain = (await async_get_image(hass, _entity(hass, plain_entry, "camera", "current"))).content
    assert await hass.config_entries.async_unload(plain_entry.entry_id)

    entry = await _setup(hass, uj_server, options={OPT_CAPTION: "full"})
    captioned = (await async_get_image(hass, _entity(hass, entry, "camera", "current"))).content
    assert _jpeg_size(captioned) == (480, 480, 0xC0)
    top_plain, bottom_plain = _bands(plain)
    top_cap, bottom_cap = _bands(captioned)
    assert abs(top_plain - top_cap) < 2
    assert bottom_cap < bottom_plain - 10


def _bands(data: bytes) -> tuple[float, float]:
    from io import BytesIO  # noqa: PLC0415

    from PIL import Image, ImageStat  # noqa: PLC0415

    img = Image.open(BytesIO(data)).convert("L")
    w, h = img.size
    return ImageStat.Stat(img.crop((0, 0, w, h // 2))).mean[0], ImageStat.Stat(img.crop((0, h - h // 10, w, h))).mean[0]
