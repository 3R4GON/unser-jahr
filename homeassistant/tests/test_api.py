"""Unit-Tests für den API-Client mit gemockten Antworten (Fehlerfälle)."""

from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession
import pytest
from pytest_homeassistant_custom_component.test_util.aiohttp import AiohttpClientMocker

from custom_components.unser_jahr.api import (
    UnserJahrApi,
    UnserJahrAuthError,
    UnserJahrError,
    UnserJahrNotFound,
    normalize_url,
)

BASE = "http://uj.test"
TOKEN = "uj_testtesttesttesttesttesttesttest"  # noqa: S105


@pytest.fixture
async def api(hass: HomeAssistant, aioclient_mock: AiohttpClientMocker) -> UnserJahrApi:
    return UnserJahrApi(async_get_clientsession(hass), BASE, TOKEN)


@pytest.mark.parametrize(
    "url",
    ["https://jahr.home.lan/", " http://10.0.0.5:3000 "],
)
def test_normalize_url_ok(url: str) -> None:
    assert normalize_url(url) == url.strip().rstrip("/")


@pytest.mark.parametrize("url", ["file:///etc/passwd", "jahr.home.lan", "https://a:b@x", "https://x/?q", "https://x/#f", "https://"])
def test_normalize_url_rejects(url: str) -> None:
    with pytest.raises(ValueError, match="invalid_url"):
        normalize_url(url)


async def test_sends_bearer_and_parses(api: UnserJahrApi, aioclient_mock: AiohttpClientMocker) -> None:
    aioclient_mock.get(f"{BASE}/api/ha/photos", json={"photos": []}, headers={"Content-Type": "application/json"})
    assert await api.photos("year", "Wir zwei", extras=True) == {"photos": []}
    _, url, _, headers = aioclient_mock.mock_calls[0]
    assert headers["Authorization"] == f"Bearer {TOKEN}"
    assert url.query == {"scope": "year", "group": "Wir zwei", "extras": "1"}
    assert TOKEN not in str(url), "Token nie in der URL"


@pytest.mark.parametrize(
    ("status", "exc"),
    [(401, UnserJahrAuthError), (404, UnserJahrNotFound), (429, UnserJahrError), (500, UnserJahrError), (302, UnserJahrError)],
)
async def test_http_errors(api: UnserJahrApi, aioclient_mock: AiohttpClientMocker, status: int, exc: type[Exception]) -> None:
    aioclient_mock.get(f"{BASE}/api/ha/status", status=status, headers={"Location": "http://169.254.169.254/"})
    with pytest.raises(exc):
        await api.status()


async def test_rejects_non_json(api: UnserJahrApi, aioclient_mock: AiohttpClientMocker) -> None:
    aioclient_mock.get(f"{BASE}/api/ha/status", text="<html>", headers={"Content-Type": "text/html"})
    with pytest.raises(UnserJahrError):
        await api.status()


async def test_connection_error(api: UnserJahrApi, aioclient_mock: AiohttpClientMocker) -> None:
    aioclient_mock.get(f"{BASE}/api/ha/status", exc=TimeoutError())
    with pytest.raises(UnserJahrError):
        await api.status()


async def test_image_checks(api: UnserJahrApi, aioclient_mock: AiohttpClientMocker) -> None:
    aioclient_mock.get(
        f"{BASE}/api/ha/photo/abc", content=b"\xff\xd8\xff" + b"0" * 10 + b"\xff\xd9", headers={"Content-Type": "image/jpeg"}
    )
    assert (await api.photo("abc", 480, 480, "cover")).startswith(b"\xff\xd8")
    aioclient_mock.clear_requests()
    aioclient_mock.get(f"{BASE}/api/ha/photo/abc", content=b"<svg/>", headers={"Content-Type": "image/svg+xml"})
    with pytest.raises(UnserJahrError, match="kein JPEG"):
        await api.photo("abc", 480, 480, "cover")
    aioclient_mock.clear_requests()
    aioclient_mock.get(f"{BASE}/api/ha/photo/abc", content=b"0" * (4 * 1024 * 1024 + 10), headers={"Content-Type": "image/jpeg"})
    with pytest.raises(UnserJahrError, match="zu groß"):
        await api.photo("abc", 480, 480, "cover")


async def test_photo_id_is_escaped(api: UnserJahrApi, aioclient_mock: AiohttpClientMocker) -> None:
    aioclient_mock.get(f"{BASE}/api/ha/photo/..%2F..%2Fstatus", content=b"\xff\xd8\xff\xd9", headers={"Content-Type": "image/jpeg"})
    await api.photo("../../status", 480, 480, "cover")
    assert "%2F" in str(aioclient_mock.mock_calls[0][1])
