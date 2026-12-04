"""Datenabruf für Unser Jahr."""

from __future__ import annotations

from datetime import timedelta
import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

try:  # ab HA 2026.12: erste Nichterreichbarkeit nur auf Info-Level loggen
    from homeassistant.helpers.update_coordinator import UpdateFailedUnreachable  # type: ignore[attr-defined,unused-ignore]
except ImportError:  # pragma: no cover – ältere Versionen
    UpdateFailedUnreachable = UpdateFailed  # type: ignore[misc,assignment,unused-ignore]

from .api import (
    UnserJahrApi,
    UnserJahrAuthError,
    UnserJahrConnectionError,
    UnserJahrError,
    UnserJahrInvalidResponse,
    UnserJahrNotFound,
)
from .const import CONF_GROUP, DEFAULT_SCOPE, DOMAIN, OPT_EXTRAS, OPT_SCOPE, UPDATE_INTERVAL_SECONDS

_LOGGER = logging.getLogger(__name__)


class UnserJahrCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Holt Status und Bildlisten alle paar Minuten."""

    config_entry: ConfigEntry

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, api: UnserJahrApi) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=timedelta(seconds=UPDATE_INTERVAL_SECONDS),
        )
        self.api = api

    @property
    def group(self) -> str | None:
        return self.config_entry.data.get(CONF_GROUP)

    async def _async_update_data(self) -> dict[str, Any]:
        scope = self.config_entry.options.get(OPT_SCOPE, DEFAULT_SCOPE)
        extras = self.config_entry.options.get(OPT_EXTRAS, False)
        try:
            status = await self.api.status(self.group)
            year = await self.api.photos("year", self.group)
            slideshow = year if scope == "year" and not extras else await self.api.photos(scope, self.group, extras)
        except UnserJahrAuthError as err:
            raise ConfigEntryAuthFailed(translation_domain=DOMAIN, translation_key="invalid_auth") from err
        except UnserJahrNotFound as err:
            # Gruppe gelöscht oder Mitgliedschaft entfernt: Hinweis unter Reparaturen statt nur Log-Spam
            ir.async_create_issue(
                self.hass,
                DOMAIN,
                f"group_gone_{self.config_entry.entry_id}",
                is_fixable=False,
                severity=ir.IssueSeverity.ERROR,
                translation_key="group_gone",
                translation_placeholders={"title": self.config_entry.title},
            )
            raise UpdateFailed(translation_domain=DOMAIN, translation_key="group_gone") from err
        except UnserJahrInvalidResponse as err:
            raise UpdateFailed(
                translation_domain=DOMAIN, translation_key="invalid_response", translation_placeholders={"error": str(err)}
            ) from err
        except UnserJahrConnectionError as err:
            raise UpdateFailedUnreachable(
                translation_domain=DOMAIN, translation_key="update_unreachable", translation_placeholders={"error": str(err)}
            ) from err
        except UnserJahrError as err:
            raise UpdateFailed(
                translation_domain=DOMAIN, translation_key="update_failed", translation_placeholders={"error": str(err)}
            ) from err
        ir.async_delete_issue(self.hass, DOMAIN, f"group_gone_{self.config_entry.entry_id}")
        # Bild des Monats: neuestes aufgedecktes Hauptbild des aktuellen Monats, sonst das neueste des Jahres
        month_photos = [p for p in year["photos"] if p["month"] == status["month"]]
        current = (month_photos or year["photos"] or [None])[-1]
        return {"status": status, "slideshow": slideshow["photos"], "current": current}
