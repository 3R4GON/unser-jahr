"""Sensoren: Tage bis Monatsende, Monate im Jahr, Frage des Monats."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from homeassistant.components.sensor import SensorEntity, SensorEntityDescription, SensorStateClass
from homeassistant.const import UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import UnserJahrConfigEntry
from .coordinator import UnserJahrCoordinator
from .entity import UnserJahrEntity

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class UJSensorDescription(SensorEntityDescription):
    value: Callable[[dict[str, Any]], Any]


SENSORS = [
    UJSensorDescription(key="days_left", native_unit_of_measurement=UnitOfTime.DAYS, value=lambda s: s["days_left"]),
    UJSensorDescription(key="year_count", state_class=SensorStateClass.MEASUREMENT, value=lambda s: s["year_count"]),
    UJSensorDescription(key="prompt", value=lambda s: (s.get("prompt") or "")[:255] or None),
]


async def async_setup_entry(hass: HomeAssistant, entry: UnserJahrConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    async_add_entities(UJSensor(entry.runtime_data, d) for d in SENSORS)


class UJSensor(UnserJahrEntity, SensorEntity):
    entity_description: UJSensorDescription
    # Gruppennamen und Links nicht in die Datenbank
    _unrecorded_attributes = frozenset({"group", "url", "missing_groups", "month_name"})

    def __init__(self, coordinator: UnserJahrCoordinator, description: UJSensorDescription) -> None:
        super().__init__(coordinator, description.key)
        self.entity_description = description

    @property
    def native_value(self) -> Any:
        return self.entity_description.value(self.coordinator.data["status"])

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        if self.entity_description.key != "days_left":
            return None
        s = self.coordinator.data["status"]
        return {"month_name": s["month_name"], "group": s["group"], "url": s["url"], "missing_groups": s["missing_groups"]}
