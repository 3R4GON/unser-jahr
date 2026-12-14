"""Konstanten für Unser Jahr."""

from __future__ import annotations

DOMAIN = "unser_jahr"

CONF_URL = "url"
CONF_TOKEN = "token"  # noqa: S105 – Name des Feldes, kein Geheimnis
CONF_VERIFY_SSL = "verify_ssl"
CONF_GROUP = "group"

OPT_SCOPE = "scope"
OPT_INTERVAL = "interval"
OPT_WIDTH = "width"
OPT_HEIGHT = "height"
OPT_FIT = "fit"
OPT_CAPTION = "caption"
OPT_EXTRAS = "extras"

SCOPES = ["year", "month", "year_ago", "all"]
FITS = ["cover", "contain"]
CAPTIONS = ["none", "title", "full"]

# Guition ESP32-S3-4848S040 (4") hat 480 × 480 Pixel
DEFAULT_SCOPE = "year"
DEFAULT_INTERVAL = 300
DEFAULT_WIDTH = 480
DEFAULT_HEIGHT = 480
DEFAULT_FIT = "cover"
DEFAULT_CAPTION = "none"

MIN_INTERVAL = 30
MAX_INTERVAL = 86400
MIN_SIZE = 32
MAX_SIZE = 1280

UPDATE_INTERVAL_SECONDS = 300
REQUEST_TIMEOUT = 20
MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_JSON_BYTES = 1024 * 1024
