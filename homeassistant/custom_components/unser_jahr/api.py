"""Kleiner Client für die Home-Assistant-API von Unser Jahr."""

from __future__ import annotations

import asyncio
from typing import Any
from urllib.parse import quote, urlsplit

import aiohttp

from .const import MAX_IMAGE_BYTES, REQUEST_TIMEOUT


class UnserJahrError(Exception):
    """Allgemeiner Fehler."""


class UnserJahrConnectionError(UnserJahrError):
    """Server nicht erreichbar (Netzwerk, Zeitüberschreitung)."""


class UnserJahrAuthError(UnserJahrError):
    """Token fehlt oder ist ungültig."""


class UnserJahrNotFound(UnserJahrError):
    """Gruppe oder Bild nicht gefunden."""


def normalize_url(url: str) -> str:
    """Prüft und vereinheitlicht die Adresse (nur http/https, ohne Pfad-Anhängsel)."""
    url = url.strip().rstrip("/")
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("invalid_url")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("invalid_url")
    return url


class UnserJahrApi:
    """Liest Status, Bildliste und Bilder. Das Token wird nur im Authorization-Header gesendet."""

    def __init__(self, session: aiohttp.ClientSession, url: str, token: str, verify_ssl: bool = True) -> None:
        self._session = session
        self._url = normalize_url(url)
        self._token = token.strip()
        self._ssl = None if verify_ssl else False

    async def _get(self, path: str, params: dict[str, str] | None = None, *, image: bool = False) -> Any:
        try:
            async with asyncio.timeout(REQUEST_TIMEOUT):
                async with self._session.get(
                    f"{self._url}{path}",
                    params=params,
                    headers={"Authorization": f"Bearer {self._token}"},
                    ssl=self._ssl,
                    allow_redirects=False,
                ) as resp:
                    if resp.status == 401:
                        raise UnserJahrAuthError
                    if resp.status == 404:
                        raise UnserJahrNotFound
                    if resp.status != 200:
                        raise UnserJahrError(f"HTTP {resp.status}")
                    if image:
                        if resp.content_type != "image/jpeg":
                            raise UnserJahrError("kein JPEG")
                        data = await resp.content.read(MAX_IMAGE_BYTES + 1)
                        if len(data) > MAX_IMAGE_BYTES:
                            raise UnserJahrError("Bild zu groß")
                        return data
                    if resp.content_type != "application/json":
                        raise UnserJahrError("keine JSON-Antwort")
                    return await resp.json()
        except (aiohttp.ClientError, TimeoutError) as err:
            raise UnserJahrConnectionError(str(err) or type(err).__name__) from err

    async def status(self, group: str | None = None) -> dict[str, Any]:
        return await self._get("/api/ha/status", {"group": group} if group else None)

    async def photos(self, scope: str, group: str | None = None, extras: bool = False) -> dict[str, Any]:
        params = {"scope": scope}
        if group:
            params["group"] = group
        if extras:
            params["extras"] = "1"
        return await self._get("/api/ha/photos", params)

    async def photo(self, photo_id: str, width: int, height: int, fit: str) -> bytes:
        return await self._get(
            f"/api/ha/photo/{quote(photo_id, safe='')}",
            {"w": str(width), "h": str(height), "fit": fit},
            image=True,
        )
