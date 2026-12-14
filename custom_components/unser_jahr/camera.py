"""Kameras: Diashow und Bild des Monats – z. B. für Tessera-Panels."""

from __future__ import annotations

import asyncio
from datetime import timedelta
import logging
import time
from typing import Any

from homeassistant.components.camera import Camera, CameraEntityFeature  # type: ignore[attr-defined,unused-ignore]
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.event import async_track_time_interval

from . import UnserJahrConfigEntry
from .api import UnserJahrError
from .const import (
    DEFAULT_CAPTION,
    DEFAULT_FIT,
    DEFAULT_HEIGHT,
    DEFAULT_INTERVAL,
    DEFAULT_WIDTH,
    OPT_CAPTION,
    OPT_FIT,
    OPT_HEIGHT,
    OPT_INTERVAL,
    OPT_WIDTH,
)
from .coordinator import UnserJahrCoordinator
from .entity import UnserJahrEntity

_LOGGER = logging.getLogger(__name__)

PARALLEL_UPDATES = 0


async def async_setup_entry(hass: HomeAssistant, entry: UnserJahrConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    coordinator = entry.runtime_data
    async_add_entities([SlideshowCamera(coordinator), CurrentCamera(coordinator)])


class _PhotoCamera(UnserJahrEntity, Camera):
    """Liefert das gewählte Bild als JPEG in der eingestellten Größe."""

    _attr_supported_features = CameraEntityFeature(0)
    _attr_frame_interval = 10
    # Titel/Namen nicht dauerhaft in der HA-Datenbank; „position“ ändert sich ständig (unnötige Schreibvorgänge)
    _unrecorded_attributes = frozenset({"title", "person", "month_name", "position", "count"})

    def __init__(self, coordinator: UnserJahrCoordinator, key: str) -> None:
        UnserJahrEntity.__init__(self, coordinator, key)
        Camera.__init__(self)
        self.content_type = "image/jpeg"
        self._image_cache: tuple[str, bytes] | None = None
        # Nicht `_cache` nennen: den nutzt die HA-Kamera-Basisklasse selbst (camera_capabilities)
        # Tessera, Dashboard und Thumbnails fragen oft gleichzeitig: nur ein Abruf, die anderen nutzen den Cache
        self._lock = asyncio.Lock()

    def _photo(self) -> dict[str, Any] | None:
        raise NotImplementedError

    @property
    def _options(self) -> dict[str, Any]:
        o = self.coordinator.config_entry.options
        return {
            "width": o.get(OPT_WIDTH, DEFAULT_WIDTH),
            "height": o.get(OPT_HEIGHT, DEFAULT_HEIGHT),
            "fit": o.get(OPT_FIT, DEFAULT_FIT),
            "caption": o.get(OPT_CAPTION, DEFAULT_CAPTION),
        }

    @property
    def available(self) -> bool:
        return super().available and self._photo() is not None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        p = self._photo()
        if not p:
            return {}
        return {"year": p["year"], "month": p["month"], "month_name": p["month_name"], "person": p["person"], "title": p["title"]}

    async def async_camera_image(self, width: int | None = None, height: int | None = None) -> bytes | None:
        p = self._photo()
        if not p:
            return None
        o = self._options
        # "crop": Stand des eigenen Ausschnitts – ändert er sich, wird das Bild neu geholt
        key = f"{p['id']}:{o['width']}x{o['height']}:{o['fit']}:{o['caption']}:{p.get('crop')}"
        async with self._lock:
            if self._image_cache and self._image_cache[0] == key:
                return self._image_cache[1]
            try:
                data = await self.coordinator.api.photo(p["id"], o["width"], o["height"], o["fit"], o["caption"])
            except UnserJahrError as err:
                _LOGGER.debug("Bild %s nicht abrufbar: %s", p["id"], err)
                return self._image_cache[1] if self._image_cache else None
            self._image_cache = (key, data)
            return data


class SlideshowCamera(_PhotoCamera):
    """Wechselt im eingestellten Abstand durch alle aufgedeckten Bilder."""

    def __init__(self, coordinator: UnserJahrCoordinator) -> None:
        super().__init__(coordinator, "slideshow")

    @property
    def _interval(self) -> int:
        return int(self.coordinator.config_entry.options.get(OPT_INTERVAL, DEFAULT_INTERVAL))

    def _photo(self) -> dict[str, Any] | None:
        photos = self.coordinator.data["slideshow"]
        if not photos:
            return None
        photo: dict[str, Any] = photos[int(time.time() // self._interval) % len(photos)]
        return photo

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        attrs = super().extra_state_attributes
        photos = self.coordinator.data["slideshow"]
        if attrs:
            attrs["position"] = int(time.time() // self._interval) % len(photos) + 1
            attrs["count"] = len(photos)
        return attrs

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()

        @callback
        def _tick(_now: Any) -> None:
            self.async_write_ha_state()

        self.async_on_remove(async_track_time_interval(self.hass, _tick, timedelta(seconds=self._interval)))

    @callback
    def async_entity_id_changed(self, old_entity_id: str) -> None:
        """Entity-ID-Änderung in place übernehmen (HA 2026.11+); der Timer hängt nicht an der ID."""
        parent = getattr(super(), "async_entity_id_changed", None)
        if parent is not None:
            parent(old_entity_id)


class CurrentCamera(_PhotoCamera):
    """Neuestes aufgedecktes Bild des aktuellen Monats (sonst des Jahres)."""

    def __init__(self, coordinator: UnserJahrCoordinator) -> None:
        super().__init__(coordinator, "current")

    def _photo(self) -> dict[str, Any] | None:
        current: dict[str, Any] | None = self.coordinator.data["current"]
        return current
