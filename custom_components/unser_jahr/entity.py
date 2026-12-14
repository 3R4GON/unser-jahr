"""Gemeinsame Basis für alle Entitäten."""

from __future__ import annotations

from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import CONF_URL, DOMAIN
from .coordinator import UnserJahrCoordinator


class UnserJahrEntity(CoordinatorEntity[UnserJahrCoordinator]):
    _attr_has_entity_name = True

    def __init__(self, coordinator: UnserJahrCoordinator, key: str) -> None:
        super().__init__(coordinator)
        entry = coordinator.config_entry
        self._attr_unique_id = f"{entry.unique_id}_{key}"
        self._attr_translation_key = key
        group = coordinator.data["status"].get("group") or "Unser Jahr"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.unique_id or entry.entry_id)},
            name=f"Unser Jahr {group}",
            manufacturer="Unser Jahr",
            entry_type=DeviceEntryType.SERVICE,
            configuration_url=entry.data[CONF_URL],
            sw_version=coordinator.data["status"].get("version"),
        )
