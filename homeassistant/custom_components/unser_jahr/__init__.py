"""Unser Jahr – Monatsbilder als Kameras und Status-Sensoren in Home Assistant."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import UnserJahrApi, is_local_host
from .const import CONF_TOKEN, CONF_URL, CONF_VERIFY_SSL, DOMAIN
from .coordinator import UnserJahrCoordinator

PLATFORMS = [Platform.BINARY_SENSOR, Platform.CAMERA, Platform.SENSOR]

type UnserJahrConfigEntry = ConfigEntry[UnserJahrCoordinator]


async def async_setup_entry(hass: HomeAssistant, entry: UnserJahrConfigEntry) -> bool:
    verify = entry.data.get(CONF_VERIFY_SSL, True)
    _check_transport(hass, entry, verify)
    api = UnserJahrApi(async_get_clientsession(hass, verify_ssl=verify), entry.data[CONF_URL], entry.data[CONF_TOKEN], verify)
    coordinator = UnserJahrCoordinator(hass, entry, api)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    # Kein Update-Listener: Reauth/Reconfigure laden über async_update_reload_and_abort neu,
    # Optionen über OptionsFlowWithReload. Listener + Reload-Methoden zusammen sind ab HA 2026.12 ein Fehler.
    return True


def _check_transport(hass: HomeAssistant, entry: UnserJahrConfigEntry, verify: bool) -> None:
    """Warnt unter Reparaturen, wenn das Token ungeschützt übers Internet ginge (http oder ohne Zertifikatsprüfung)."""
    url: str = entry.data[CONF_URL]
    issue_id = f"insecure_connection_{entry.entry_id}"
    if (url.startswith("http://") or not verify) and not is_local_host(url):
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="insecure_connection",
            translation_placeholders={"title": entry.title},
        )
    else:
        ir.async_delete_issue(hass, DOMAIN, issue_id)


async def async_remove_entry(hass: HomeAssistant, entry: UnserJahrConfigEntry) -> None:
    """Hinweise des Eintrags unter Reparaturen mit entfernen."""
    for prefix in ("insecure_connection", "group_gone"):
        ir.async_delete_issue(hass, DOMAIN, f"{prefix}_{entry.entry_id}")


async def async_unload_entry(hass: HomeAssistant, entry: UnserJahrConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
