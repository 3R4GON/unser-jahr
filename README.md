# Unser Jahr

[![GitHub Release](https://img.shields.io/github/v/release/3R4GON/unser-jahr?style=flat-square)](https://github.com/3R4GON/unser-jahr/releases)
[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5.svg?style=flat-square)](https://hacs.xyz/docs/faq/custom_repositories)
[![CI](https://img.shields.io/github/actions/workflow/status/3R4GON/unser-jahr/ci.yml?branch=main&label=CI&style=flat-square)](https://github.com/3R4GON/unser-jahr/actions/workflows/ci.yml)
[![Lizenz](https://img.shields.io/github/license/3R4GON/unser-jahr?style=flat-square)](LICENSE)

**Ein Bild pro Monat – am Ende ein gemeinsamer Jahresrückblick.** Selbst gehostet, für Pärchen (und Freundesgruppen).

Jede Person lädt pro Monat ein Foto hoch. Die Bilder der anderen werden erst sichtbar, wenn man selbst für den Monat hochgeladen hat. Am Jahresende gibt es den Rückblick als Story, PDF-Album und Wandkalender – und mit der Home-Assistant-Integration landen die Bilder auf eurem Display.

- 📷 Monatsbild plus bis zu 3 Extras, auch HEIC vom iPhone – oder direkt aus Immich übernehmen
- 🙈 Aufdecken-Regel: erst hochladen, dann die Bilder der anderen sehen
- 🔔 Erinnerungen über ntfy, Gotify, E-Mail, Webhook oder Web Push
- 💬 Reaktionen, Kommentare und eine „Frage des Monats“
- 🎞️ Jahresrückblick als Story und PDF, Karte des Jahres, Wandkalender
- 📱 Als App installierbar (PWA), Login lokal oder per OIDC (z. B. Authentik)
- 🏠 Home-Assistant-Integration mit Kameras für Bilderrahmen wie Tessera auf einem Guition-Display

## Installation

Unser Jahr besteht aus zwei Teilen: der **App** (Docker-Container) und optional der **Home-Assistant-Integration**.

### 1. App (Docker)

```bash
mkdir -p unser-jahr/data && cd unser-jahr
sudo chown 1000:1000 data
curl -fLO https://raw.githubusercontent.com/3R4GON/unser-jahr/main/docker-compose.yml
```

In `docker-compose.yml` mindestens `ORIGIN` auf die Adresse setzen, unter der die App im Browser erreichbar ist (z. B. `https://jahr.home.lan`). Dann:

```bash
docker compose up -d
```

Beim ersten Aufruf legst du unter `/setup` dein Konto und die erste Gruppe an und lädst danach über **Gruppe → Einladen** deine Partnerin oder deinen Partner ein.

Für HTTPS (nötig für App-Installation und Push) einen Reverse Proxy davorschalten, z. B. Nginx Proxy Manager mit `client_max_body_size 250m;`. Alle Einstellungen: [docs/betrieb.md](docs/betrieb.md).

### 2. Home-Assistant-Integration

**Über den Marketplace / HACS (empfohlen)**

[![In Home Assistant öffnen](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=3R4GON&repository=unser-jahr&category=integration)

Oder von Hand: Einstellungen → **Marketplace** (bis HA 2026.10: HACS → ⋮ → Benutzerdefinierte Repositories) → `https://github.com/3R4GON/unser-jahr` als **Integration** hinzufügen → installieren → Home Assistant neu starten.

**Manuell**

`unser_jahr.zip` aus dem [neuesten Release](https://github.com/3R4GON/unser-jahr/releases/latest) nach `config/custom_components/unser_jahr/` entpacken und Home Assistant neu starten.

### 3. Integration einrichten

[![Integration einrichten](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=unser_jahr)

1. In Unser Jahr unter **Konto → Home Assistant** ein Token erstellen.
2. In Home Assistant **Einstellungen → Geräte & Dienste → Integration hinzufügen → Unser Jahr**.
3. Adresse der App und Token eintragen, Gruppe wählen.

## Entitäten

| Entität | Inhalt |
| --- | --- |
| Kamera „Diashow“ | wechselt durch alle aufgedeckten Bilder des Jahres |
| Kamera „Bild des Monats“ | neuestes Bild des aktuellen Monats |
| Binärsensoren | Bild fehlt · Partner hat hochgeladen · Monat komplett |
| Sensoren | Tage bis Monatsende · Monate im Jahr · Frage des Monats |

Unter **Konfigurieren** wählst du Bildauswahl, Wechselintervall, Bildgröße (Standard 480 × 480 für das 4″-Guition-Display) und ob zugeschnitten oder eingepasst wird. Welcher Teil eines Bildes zu sehen ist, legst du in der App unter **Jahr → Bilderrahmen** fest.

## Dokumentation

- [Funktionen](docs/funktionen.md) – Regeln, Story, PDF, Karte, Wandkalender, Erinnerungen, Gruppen
- [Betrieb & Konfiguration](docs/betrieb.md) – Umgebungsvariablen, Proxy, OIDC, Backup, Updates
- [Home Assistant](docs/home-assistant.md) – Integration im Detail, Tessera, API, Fehlersuche
- [Entwicklung, Sicherheit & Tests](docs/entwicklung.md)

Fehler gefunden oder eine Idee? [Issue öffnen](https://github.com/3R4GON/unser-jahr/issues).

## Lizenz

[MIT](LICENSE)
