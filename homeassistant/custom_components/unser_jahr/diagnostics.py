"""Diagnose-Daten (Token und Adresse geschwärzt)."""

from __future__ import annotations

from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.core import HomeAssistant

from . import UnserJahrConfigEntry
from .const import CONF_TOKEN, CONF_URL

REDACT = {CONF_TOKEN, CONF_URL, "url", "title", "person", "user", "prompt", "groups", "name", "missing_groups", "group"}


async def async_get_config_entry_diagnostics(hass: HomeAssistant, entry: UnserJahrConfigEntry) -> dict[str, Any]:
    data = entry.runtime_data.data or {}
    return {
        "entry": async_redact_data(dict(entry.data), REDACT),
        "options": dict(entry.options),
        "status": async_redact_data(data.get("status", {}), REDACT),
        "slideshow_count": len(data.get("slideshow", [])),
    }
