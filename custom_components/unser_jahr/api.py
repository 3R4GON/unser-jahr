"""Kleiner Client für die Home-Assistant-API von Unser Jahr."""

from __future__ import annotations

import asyncio
import ipaddress
import json
from typing import Any
from urllib.parse import quote, urlsplit

import aiohttp

from .const import MAX_IMAGE_BYTES, MAX_JSON_BYTES, REQUEST_TIMEOUT


class UnserJahrError(Exception):
    """Allgemeiner Fehler."""


class UnserJahrConnectionError(UnserJahrError):
    """Server nicht erreichbar (Netzwerk, Zeitüberschreitung)."""


class UnserJahrAuthError(UnserJahrError):
    """Token fehlt oder ist ungültig."""


class UnserJahrNotFound(UnserJahrError):
    """Gruppe oder Bild nicht gefunden."""


class UnserJahrInvalidResponse(UnserJahrError):
    """Antwort passt nicht zum erwarteten Format (falscher Server, Proxy-Seite, neue Version)."""


def is_local_host(url: str) -> bool:
    """True für Adressen im Heimnetz: private/Loopback-IP, einteilige Namen, .local/.lan/.home.arpa/.internal usw."""
    host = (urlsplit(url).hostname or "").rstrip(".").lower()
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return "." not in host or host.endswith(
            (".local", ".lan", ".home", ".home.arpa", ".internal", ".localdomain", ".intranet", ".fritz.box")
        )
    return ip.is_private or ip.is_loopback or ip.is_link_local


_STATUS_FIELDS: dict[str, type | tuple[type, ...]] = {
    "user_id": str,
    "year": int,
    "month": int,
    "month_name": str,
    "days_left": int,
    "missing": bool,
    "others_uploaded": bool,
    "complete": bool,
    "year_count": int,
    "groups": list,
    "missing_groups": list,
}
_PHOTO_FIELDS: dict[str, type | tuple[type, ...]] = {"id": str, "year": int, "month": int, "month_name": str}


def _check(data: Any, fields: dict[str, type | tuple[type, ...]], what: str) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise UnserJahrInvalidResponse(f"{what}: kein Objekt")
    checked: dict[str, Any] = data
    for key, typ in fields.items():
        value = data.get(key)
        # bool ist eine Unterklasse von int – Zahlenfelder dürfen kein bool sein
        if not isinstance(value, typ) or (typ is int and isinstance(value, bool)):
            raise UnserJahrInvalidResponse(f"{what}: Feld {key!r} fehlt oder hat falschen Typ")
    return checked


def check_status(data: Any) -> dict[str, Any]:
    """Prüft die Status-Antwort, bevor Entitäten darauf zugreifen."""
    status = _check(data, _STATUS_FIELDS, "Status")
    for g in status["groups"]:
        _check(g, {"id": str, "name": str}, "Gruppe")
    return status


def check_photos(data: Any) -> dict[str, Any]:
    """Prüft die Bildliste."""
    photos = _check(data, {"photos": list}, "Bildliste")
    for p in photos["photos"]:
        _check(p, _PHOTO_FIELDS, "Bild")
        if not 1 <= p["month"] <= 12:
            raise UnserJahrInvalidResponse("Bild: Monat ungültig")
        if p.get("crop") is not None and (not isinstance(p["crop"], int) or isinstance(p["crop"], bool)):
            raise UnserJahrInvalidResponse("Bild: Feld 'crop' hat falschen Typ")
    return photos


def normalize_url(url: str) -> str:
    """Prüft und vereinheitlicht die Adresse (nur http/https, ohne Pfad-Anhängsel)."""
    url = url.strip().rstrip("/")
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("invalid_url")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("invalid_url")
    return url


async def _read_limited(resp: aiohttp.ClientResponse, limit: int, message: str) -> bytes:
    """Liest den ganzen Body, aber höchstens `limit` Bytes.

    Nicht `content.read(n)`: das liefert, was gerade im Puffer liegt – bei langsamen Netzen
    oder großen Bildern nur einen Teil (abgeschnittene JPEGs).
    """
    length = getattr(resp, "content_length", None)  # Test-Mocks kennen das Feld nicht
    if length is not None and length > limit:
        raise UnserJahrError(message)
    buf = bytearray()
    async for chunk in resp.content.iter_chunked(64 * 1024):
        buf += chunk
        if len(buf) > limit:
            raise UnserJahrError(message)
    return bytes(buf)


class UnserJahrApi:
    """Liest Status, Bildliste und Bilder. Das Token wird nur im Authorization-Header gesendet."""

    def __init__(self, session: aiohttp.ClientSession, url: str, token: str, verify_ssl: bool = True) -> None:
        self._session = session
        self._url = normalize_url(url)
        self._token = token.strip()
        # Nur bei abgeschalteter Prüfung etwas übergeben – sonst nutzt aiohttp den SSL-Kontext der HA-Session
        # (kein eigener Kontext, der im Event-Loop Zertifikate lädt)
        self._extra: dict[str, Any] = {} if verify_ssl else {"ssl": False}

    async def _get(self, path: str, params: dict[str, str] | None = None, *, image: bool = False) -> Any:
        try:
            async with asyncio.timeout(REQUEST_TIMEOUT):
                async with self._session.get(
                    f"{self._url}{path}",
                    params=params,
                    headers={"Authorization": f"Bearer {self._token}"},
                    **self._extra,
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
                        data = await _read_limited(resp, MAX_IMAGE_BYTES, "Bild zu groß")
                        if not (data.startswith(b"\xff\xd8") and data.rstrip(b"\x00").endswith(b"\xff\xd9")):
                            raise UnserJahrError("JPEG unvollständig")
                        return data
                    if resp.content_type != "application/json":
                        raise UnserJahrInvalidResponse("keine JSON-Antwort")
                    raw = await _read_limited(resp, MAX_JSON_BYTES, "Antwort zu groß")
                    try:
                        return json.loads(raw)
                    except ValueError as err:
                        raise UnserJahrInvalidResponse("ungültiges JSON") from err
        except (aiohttp.ClientError, TimeoutError) as err:
            raise UnserJahrConnectionError(str(err) or type(err).__name__) from err

    async def status(self, group: str | None = None) -> dict[str, Any]:
        return check_status(await self._get("/api/ha/status", {"group": group} if group else None))

    async def photos(self, scope: str, group: str | None = None, extras: bool = False) -> dict[str, Any]:
        params = {"scope": scope}
        if group:
            params["group"] = group
        if extras:
            params["extras"] = "1"
        return check_photos(await self._get("/api/ha/photos", params))

    async def photo(self, photo_id: str, width: int, height: int, fit: str, caption: str = "none") -> bytes:
        params = {"w": str(width), "h": str(height), "fit": fit}
        if caption != "none":  # ältere Server kennen den Parameter nicht
            params["caption"] = caption
        data: bytes = await self._get(f"/api/ha/photo/{quote(photo_id, safe='')}", params, image=True)
        return data
