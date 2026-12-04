"""Binärsensoren: eigenes Bild fehlt, Partner hat hochgeladen, Monat komplett."""

from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorEntity, BinarySensorEntityDescription
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import UnserJahrConfigEntry
from .coordinator import UnserJahrCoordinator
from .entity import UnserJahrEntity

PARALLEL_UPDATES = 0

BINARY_SENSORS = [
    BinarySensorEntityDescription(key="missing"),
    BinarySensorEntityDescription(key="others_uploaded"),
    BinarySensorEntityDescription(key="complete"),
]


async def async_setup_entry(hass: HomeAssistant, entry: UnserJahrConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    async_add_entities(UJBinarySensor(entry.runtime_data, d) for d in BINARY_SENSORS)


class UJBinarySensor(UnserJahrEntity, BinarySensorEntity):
    def __init__(self, coordinator: UnserJahrCoordinator, description: BinarySensorEntityDescription) -> None:
        super().__init__(coordinator, description.key)
        self.entity_description = description

    @property
    def is_on(self) -> bool:
        return bool(self.coordinator.data["status"][self.entity_description.key])
