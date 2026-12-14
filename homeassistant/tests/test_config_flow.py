"""Tests für Config-, Reauth-, Reconfigure- und Options-Flow."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import SOURCE_REAUTH, SOURCE_RECONFIGURE, SOURCE_USER, ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
import pytest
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


def _input(server: dict[str, Any], who: str = "chris", **over: Any) -> dict[str, Any]:
    return {CONF_URL: server["base"], CONF_TOKEN: server[who], CONF_VERIFY_SSL: True, **over}


async def _start(hass: HomeAssistant) -> dict[str, Any]:
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_USER})
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "user"
    # Beispieladresse kommt als Platzhalter (hassfest: keine URLs in Übersetzungen)
    assert result["description_placeholders"] == {"example_url": "https://jahr.home.lan"}
    return result


async def test_user_flow_single_group(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Sam ist nur in einer Gruppe → Eintrag ohne Gruppenauswahl."""
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server, "sam"))
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "Wir zwei"
    assert result["data"][CONF_URL] == uj_server["base"]
    assert result["data"][CONF_TOKEN] == uj_server["sam"]
    assert result["result"].unique_id.endswith(f"_{result['data'][CONF_GROUP]}")


async def test_user_flow_choose_group(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    """Chris hat zwei Gruppen → Auswahl, dann Eintrag; zweites Mal → already_configured."""
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server, url=uj_server["base"] + "/"))
    assert result["step_id"] == "group"
    options = result["data_schema"].schema[CONF_GROUP].config["options"]
    assert {o["label"] for o in options} == {"Wir zwei", "Familie"}
    family = next(o["value"] for o in options if o["label"] == "Familie")
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_GROUP: family})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "Familie"
    assert result["data"][CONF_URL] == uj_server["base"], "Schrägstrich am Ende wird entfernt"

    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server))
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_GROUP: family})
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "already_configured"


async def test_user_flow_unknown_group_shows_form_again(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server))
    with pytest.raises(Exception):  # noqa: B017 – Selector lehnt unbekannte Werte ab
        await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_GROUP: "erfunden"})


@pytest.mark.parametrize(
    ("url", "error"),
    [
        ("ftp://example.com", "invalid_url"),
        ("javascript:alert(1)", "invalid_url"),
        ("http://user:pass@127.0.0.1:1", "invalid_url"),
        ("http://127.0.0.1:1/?x=1", "invalid_url"),
        ("http://", "invalid_url"),
        ("http://127.0.0.1:1", "cannot_connect"),
    ],
)
async def test_user_flow_bad_url(hass: HomeAssistant, uj_server: dict[str, Any], url: str, error: str) -> None:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server, url=url))
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": error}


@pytest.mark.parametrize("token", ["", "falsch", "uj_gibtesnichtgibtesnichtgibtesnicht12345"])
async def test_user_flow_bad_token(hass: HomeAssistant, uj_server: dict[str, Any], token: str) -> None:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server, token=token))
    assert result["errors"] == {"base": "invalid_auth"}
    # Fehler sind behebbar: danach klappt es im selben Flow
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server, "sam"))
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def _reauth(hass: HomeAssistant, entry: ConfigEntry) -> dict[str, Any]:
    return await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_REAUTH, "entry_id": entry.entry_id}, data=dict(entry.data)
    )


async def _reconfigure(hass: HomeAssistant, entry: ConfigEntry) -> dict[str, Any]:
    return await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_RECONFIGURE, "entry_id": entry.entry_id})


async def _sam_entry(hass: HomeAssistant, uj_server: dict[str, Any]) -> MockConfigEntry:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server, "sam"))
    await hass.async_block_till_done()
    return hass.config_entries.async_get_entry(result["result"].entry_id)


async def test_reauth(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _sam_entry(hass, uj_server)
    result = await _reauth(hass, entry)
    assert result["step_id"] == "reauth_confirm"
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_TOKEN: "uj_falschfalschfalschfalschfalsch"})
    assert result["errors"] == {"base": "invalid_auth"}
    # Token eines anderen Kontos darf nicht übernommen werden
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_TOKEN: uj_server["chris"]})
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "wrong_account"
    assert entry.data[CONF_TOKEN] == uj_server["sam"]

    result = await _reauth(hass, entry)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_TOKEN: f"  {uj_server['sam']}  "})
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reauth_successful"
    assert entry.data[CONF_TOKEN] == uj_server["sam"]


async def test_reconfigure(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _sam_entry(hass, uj_server)
    result = await _reconfigure(hass, entry)
    assert result["step_id"] == "reconfigure"
    assert result["description_placeholders"] == {"example_url": "https://jahr.home.lan"}
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server, "sam", url="http://127.0.0.1:1"))
    assert result["errors"] == {"base": "cannot_connect"}
    result = await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server, "chris"))
    assert result["reason"] == "wrong_account"

    result = await _reconfigure(hass, entry)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], _input(uj_server, "sam", url=uj_server["base"] + "/", verify_ssl=False)
    )
    assert result["reason"] == "reconfigure_successful"
    assert entry.data[CONF_VERIFY_SSL] is False
    assert entry.data[CONF_URL] == uj_server["base"]


async def test_options_flow(hass: HomeAssistant, uj_server: dict[str, Any]) -> None:
    entry = await _sam_entry(hass, uj_server)
    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert result["step_id"] == "init"
    result = await hass.config_entries.options.async_configure(
        result["flow_id"],
        {
            OPT_SCOPE: "all",
            OPT_INTERVAL: 60.0,
            OPT_WIDTH: 320.0,
            OPT_HEIGHT: 240.0,
            OPT_FIT: "contain",
            OPT_CAPTION: "full",
            OPT_EXTRAS: True,
        },
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert entry.options == {
        OPT_SCOPE: "all",
        OPT_INTERVAL: 60,
        OPT_WIDTH: 320,
        OPT_HEIGHT: 240,
        OPT_FIT: "contain",
        OPT_CAPTION: "full",
        OPT_EXTRAS: True,
    }
    assert all(isinstance(entry.options[k], int) for k in (OPT_INTERVAL, OPT_WIDTH, OPT_HEIGHT))
    for bad in ({OPT_INTERVAL: 5}, {OPT_WIDTH: 5000}, {OPT_SCOPE: "__proto__"}, {OPT_FIT: "fill"}, {OPT_CAPTION: "svg"}):
        result = await hass.config_entries.options.async_init(entry.entry_id)
        with pytest.raises(Exception):  # noqa: B017 – Schema lehnt ab
            await hass.config_entries.options.async_configure(
                result["flow_id"],
                {OPT_SCOPE: "year", OPT_INTERVAL: 300, OPT_WIDTH: 480, OPT_HEIGHT: 480, OPT_FIT: "cover", OPT_EXTRAS: False, **bad},
            )


async def test_flows_do_not_trigger_reload_deprecation(
    hass: HomeAssistant, uj_server: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    """Reauth, Reconfigure und Optionen ohne Doppel-Reload-Warnung (ab HA 2026.12 ein Fehler)."""
    entry = await _sam_entry(hass, uj_server)
    result = await _reauth(hass, entry)
    await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_TOKEN: uj_server["sam"]})
    result = await _reconfigure(hass, entry)
    await hass.config_entries.flow.async_configure(result["flow_id"], _input(uj_server, "sam"))
    result = await hass.config_entries.options.async_init(entry.entry_id)
    await hass.config_entries.options.async_configure(
        result["flow_id"], {OPT_SCOPE: "year", OPT_INTERVAL: 300, OPT_WIDTH: 480, OPT_HEIGHT: 480, OPT_FIT: "cover", OPT_EXTRAS: False}
    )
    await hass.async_block_till_done()
    text = caplog.text.lower()
    assert "update listener" not in text and "reload" not in text.replace("reload_and_abort", ""), caplog.text
    assert "deprecat" not in text, caplog.text
