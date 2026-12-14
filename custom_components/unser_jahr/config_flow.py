"""Config flow für Unser Jahr: Adresse + Token, Gruppe wählen, Reauth, Reconfigure, Optionen."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlowWithReload
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import selector
from homeassistant.helpers.aiohttp_client import async_get_clientsession
import voluptuous as vol

from .api import UnserJahrApi, UnserJahrAuthError, UnserJahrError, normalize_url
from .const import (
    CAPTIONS,
    CONF_GROUP,
    CONF_TOKEN,
    CONF_URL,
    CONF_VERIFY_SSL,
    DEFAULT_CAPTION,
    DEFAULT_FIT,
    DEFAULT_HEIGHT,
    DEFAULT_INTERVAL,
    DEFAULT_SCOPE,
    DEFAULT_WIDTH,
    DOMAIN,
    FITS,
    MAX_INTERVAL,
    MAX_SIZE,
    MIN_INTERVAL,
    MIN_SIZE,
    OPT_CAPTION,
    OPT_EXTRAS,
    OPT_FIT,
    OPT_HEIGHT,
    OPT_INTERVAL,
    OPT_SCOPE,
    OPT_WIDTH,
    SCOPES,
)

TOKEN_SELECTOR = selector.TextSelector(selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD))
# hassfest verbietet Adressen in Übersetzungen – das Beispiel kommt als Platzhalter
URL_PLACEHOLDER = {"example_url": "https://jahr.home.lan"}
# Einrichten und Neu konfigurieren fragen dasselbe ab
CONNECTION_SCHEMA = vol.Schema(
    {
        vol.Required(CONF_URL): selector.TextSelector(selector.TextSelectorConfig(type=selector.TextSelectorType.URL)),
        vol.Required(CONF_TOKEN): TOKEN_SELECTOR,
        vol.Required(CONF_VERIFY_SSL, default=True): bool,
    }
)


async def _validate(hass: HomeAssistant, url: str, token: str, verify_ssl: bool) -> tuple[str, dict[str, Any]]:
    """Prüft Adresse und Token. Gibt (normalisierte Adresse, Status) zurück, sonst ValueError mit Fehlerschlüssel."""
    try:
        url = normalize_url(url)
    except ValueError as err:
        raise ValueError("invalid_url") from err
    if not token.strip().startswith("uj_"):
        raise ValueError("invalid_auth")
    api = UnserJahrApi(async_get_clientsession(hass, verify_ssl=verify_ssl), url, token, verify_ssl)
    try:
        status = await api.status()
    except UnserJahrAuthError as err:
        raise ValueError("invalid_auth") from err
    except UnserJahrError as err:
        raise ValueError("cannot_connect") from err
    if not status.get("groups"):
        raise ValueError("no_groups")
    return url, status


def _unique_id(status: dict[str, Any], group_id: str) -> str:
    return f"{status['user_id']}_{group_id}"


class UnserJahrConfigFlow(ConfigFlow, domain=DOMAIN):
    """Einrichtung über die Oberfläche."""

    VERSION = 1

    def __init__(self) -> None:
        self._data: dict[str, Any] = {}
        self._status: dict[str, Any] = {}

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                url, status = await _validate(self.hass, user_input[CONF_URL], user_input[CONF_TOKEN], user_input[CONF_VERIFY_SSL])
            except ValueError as err:
                errors["base"] = str(err)
            else:
                self._data = {CONF_URL: url, CONF_TOKEN: user_input[CONF_TOKEN].strip(), CONF_VERIFY_SSL: user_input[CONF_VERIFY_SSL]}
                self._status = status
                if len(status["groups"]) == 1:
                    return await self._async_create(status["groups"][0])
                return await self.async_step_group()
        return self.async_show_form(
            step_id="user",
            data_schema=self.add_suggested_values_to_schema(
                CONNECTION_SCHEMA,  # type: ignore[arg-type,unused-ignore]  # voluptuous ↔ probatio (HA 2026.9+)
                {k: v for k, v in (user_input or {}).items() if k != CONF_TOKEN},
            ),
            errors=errors,
            description_placeholders=URL_PLACEHOLDER,
        )

    async def async_step_group(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        groups = self._status["groups"]
        if user_input is not None:
            group = next((g for g in groups if g["id"] == user_input[CONF_GROUP]), None)
            if group is not None:
                return await self._async_create(group)
        return self.async_show_form(
            step_id="group",
            data_schema=vol.Schema(  # type: ignore[arg-type,unused-ignore]  # voluptuous ↔ probatio (HA 2026.9+)
                {
                    vol.Required(CONF_GROUP): selector.SelectSelector(
                        selector.SelectSelectorConfig(options=[selector.SelectOptionDict(value=g["id"], label=g["name"]) for g in groups])
                    )
                }
            ),
        )

    async def _async_create(self, group: dict[str, Any]) -> ConfigFlowResult:
        await self.async_set_unique_id(_unique_id(self._status, group["id"]))
        self._abort_if_unique_id_configured()
        return self.async_create_entry(title=group["name"], data={**self._data, CONF_GROUP: group["id"]})

    async def async_step_reauth(self, entry_data: Mapping[str, Any]) -> ConfigFlowResult:
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        entry = self._get_reauth_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                _, status = await _validate(self.hass, entry.data[CONF_URL], user_input[CONF_TOKEN], entry.data[CONF_VERIFY_SSL])
            except ValueError as err:
                errors["base"] = str(err)
            else:
                # Token muss zur selben Person gehören
                await self.async_set_unique_id(_unique_id(status, entry.data[CONF_GROUP]))
                self._abort_if_unique_id_mismatch(reason="wrong_account")
                return self.async_update_reload_and_abort(entry, data_updates={CONF_TOKEN: user_input[CONF_TOKEN].strip()})
        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=vol.Schema({vol.Required(CONF_TOKEN): TOKEN_SELECTOR}),  # type: ignore[arg-type,unused-ignore]
            errors=errors,
        )

    async def async_step_reconfigure(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        entry = self._get_reconfigure_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                url, status = await _validate(self.hass, user_input[CONF_URL], user_input[CONF_TOKEN], user_input[CONF_VERIFY_SSL])
            except ValueError as err:
                errors["base"] = str(err)
            else:
                await self.async_set_unique_id(_unique_id(status, entry.data[CONF_GROUP]))
                self._abort_if_unique_id_mismatch(reason="wrong_account")
                return self.async_update_reload_and_abort(
                    entry,
                    data_updates={CONF_URL: url, CONF_TOKEN: user_input[CONF_TOKEN].strip(), CONF_VERIFY_SSL: user_input[CONF_VERIFY_SSL]},
                )
        return self.async_show_form(
            step_id="reconfigure",
            data_schema=self.add_suggested_values_to_schema(
                CONNECTION_SCHEMA,  # type: ignore[arg-type,unused-ignore]
                {CONF_URL: entry.data[CONF_URL], CONF_VERIFY_SSL: entry.data[CONF_VERIFY_SSL]},
            ),
            errors=errors,
            description_placeholders=URL_PLACEHOLDER,
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlowWithReload:
        return UnserJahrOptionsFlow()


class UnserJahrOptionsFlow(OptionsFlowWithReload):
    """Diashow-Einstellungen."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            data = dict(user_input)
            for key in (OPT_INTERVAL, OPT_WIDTH, OPT_HEIGHT):
                data[key] = int(data[key])
            return self.async_create_entry(data=data)
        size = selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=MIN_SIZE, max=MAX_SIZE, step=1, unit_of_measurement="px", mode=selector.NumberSelectorMode.BOX
            )
        )
        schema = vol.Schema(
            {
                vol.Required(OPT_SCOPE, default=DEFAULT_SCOPE): selector.SelectSelector(
                    selector.SelectSelectorConfig(options=SCOPES, translation_key="scope")
                ),
                vol.Required(OPT_INTERVAL, default=DEFAULT_INTERVAL): selector.NumberSelector(
                    selector.NumberSelectorConfig(
                        min=MIN_INTERVAL, max=MAX_INTERVAL, step=1, unit_of_measurement="s", mode=selector.NumberSelectorMode.BOX
                    )
                ),
                vol.Required(OPT_WIDTH, default=DEFAULT_WIDTH): size,
                vol.Required(OPT_HEIGHT, default=DEFAULT_HEIGHT): size,
                vol.Required(OPT_FIT, default=DEFAULT_FIT): selector.SelectSelector(
                    selector.SelectSelectorConfig(options=FITS, translation_key="fit")
                ),
                vol.Required(OPT_CAPTION, default=DEFAULT_CAPTION): selector.SelectSelector(
                    selector.SelectSelectorConfig(options=CAPTIONS, translation_key="caption")
                ),
                vol.Required(OPT_EXTRAS, default=False): bool,
            }
        )
        return self.async_show_form(step_id="init", data_schema=self.add_suggested_values_to_schema(schema, self.config_entry.options))  # type: ignore[arg-type,unused-ignore]  # voluptuous ↔ probatio (HA 2026.9+)
