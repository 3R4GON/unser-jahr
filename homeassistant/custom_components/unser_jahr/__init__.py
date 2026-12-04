"""Unser Jahr – Monatsbilder als Kameras und Status-Sensoren in Home Assistant."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import UnserJahrApi
from .const import CONF_TOKEN, CONF_URL, CONF_VERIFY_SSL
from .coordinator import UnserJahrCoordinator

PLATFORMS = [Platform.BINARY_SENSOR, Platform.CAMERA, Platform.SENSOR]

type UnserJahrConfigEntry = ConfigEntry[UnserJahrCoordinator]


async def async_setup_entry(hass: HomeAssistant, entry: UnserJahrConfigEntry) -> bool:
    verify = entry.data.get(CONF_VERIFY_SSL, True)
    api = UnserJahrApi(async_get_clientsession(hass, verify_ssl=verify), entry.data[CONF_URL], entry.data[CONF_TOKEN], verify)
    coordinator = UnserJahrCoordinator(hass, entry, api)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    # Kein Update-Listener: Reauth/Reconfigure laden über async_update_reload_and_abort neu,
    # Optionen über OptionsFlowWithReload. Listener + Reload-Methoden zusammen sind ab HA 2026.12 ein Fehler.
    return True


async def async_unload_entry(hass: HomeAssistant, entry: UnserJahrConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
