# Unser Jahr für Home Assistant

Custom Integration für [Unser Jahr](../README.md): eure Monatsbilder als **Kamera-Entitäten** – zum Beispiel auf einem Guition-Touchscreen mit [Tessera](https://github.com/MaxGramser/homeassistant_espscreen) – plus Status-Sensoren für Automationen.

## Was du bekommst

| Entität | Inhalt |
| --- | --- |
| `camera.…_diashow` | wechselt im eingestellten Abstand durch alle aufgedeckten Bilder |
| `camera.…_bild_des_monats` | neuestes aufgedecktes Bild des aktuellen Monats (sonst des Jahres) |
| `binary_sensor.…_bild_fehlt` | dein Bild für den aktuellen Monat fehlt |
| `binary_sensor.…_partner_hochgeladen` | alle anderen in der Gruppe haben hochgeladen |
| `binary_sensor.…_monat_komplett` | alle Bilder des Monats sind da |
| `sensor.…_tage_offen` | Tage bis Monatsende |
| `sensor.…_monate_im_jahr` | Monate dieses Jahres mit deinem Bild |
| `sensor.…_frage_des_monats` | die Frage des Monats |

Die genauen Entitäts-IDs hängen vom Gruppennamen ab (z. B. `camera.unser_jahr_wir_zwei_diashow`) und stehen unter Einstellungen → Geräte & Dienste → Unser Jahr.

Es gilt dieselbe Regel wie in der App: Du siehst nur Bilder aus Monaten, für die du selbst hochgeladen hast. Die Bilder kommen als Baseline-JPEG ohne Metadaten (kein Ort), passend für ESP32-Displays.

## Installation

**HACS (benutzerdefiniertes Repository):** Diesen Ordner als eigenes Git-Repository veröffentlichen, in HACS → ⋮ → Benutzerdefinierte Repositories → Typ „Integration“ hinzufügen, installieren, Home Assistant neu starten.

**Manuell:** `custom_components/unser_jahr` nach `/config/custom_components/unser_jahr` kopieren (z. B. mit dem Add-on File editor, Samba oder Studio Code Server) und Home Assistant neu starten.

## Einrichten

1. In Unser Jahr unter **Konto → Home Assistant** ein Token erstellen.
2. In Home Assistant **Einstellungen → Geräte & Dienste → Integration hinzufügen → Unser Jahr**.
3. Adresse (z. B. `https://jahr.home.lan`) und Token eintragen. Bei mehreren Gruppen die Gruppe wählen – pro Gruppe eine Einrichtung.
4. Unter **Konfigurieren** die Diashow einstellen:

| Option | Standard | Bedeutung |
| --- | --- | --- |
| Bilder | Dieses Jahr | Dieses Jahr, dieser Monat, vor einem Jahr oder alle Jahre |
| Wechsel alle … Sekunden | 300 | 30 s bis 24 h |
| Breite × Höhe | 480 × 480 | Pixel des Bildes – 480 × 480 passt zum 4″-Guition (ESP32-S3-4848S040) |
| Anpassung | Zuschneiden | Zuschneiden füllt das Bild (Motiv-Erkennung), Einpassen zeigt alles mit schwarzem Rand |
| Extrabilder | aus | auch die bis zu drei Extras pro Monat |

Ändern sich Adresse oder Token, geht das über **⋮ → Neu konfigurieren**. Wird das Token widerrufen, fragt Home Assistant automatisch nach einem neuen (Reauth).

## Auf dem Guition-Display mit Tessera

Tessera holt das Kamerabild selbst aus Home Assistant und rechnet es für das Display um (beim 4″-Guition auf 480 × 480). Es gibt zwei Wege, das Bild dauerhaft groß zu zeigen:

**A. Bilderrahmen im Standby (empfohlen)** – ab Tessera-App 0.4.48 / Firmware 0.29.0
1. Im Tessera Screen Manager unter **Settings → Screensaver** die Kamera `camera.…_diashow` wählen und in der Reihenfolge nach vorn setzen (Tessera zeigt im Standby das erste von Cover, Kamera oder Uhr, das gerade verfügbar ist).
2. Auf dem Display den Standby einschalten (obere Leiste gedrückt halten → Standby, z. B. nach 1–5 Minuten).
3. Ohne Berührung wechselt das Panel dann statt gedimmter Kacheln auf euer Bild. Antippen weckt es wieder auf.

**B. Kachel über die ganze Seite** – ab App 0.3.13 / Firmware 0.3.7
1. Eine eigene Seite anlegen, darauf eine **Kamera-Kachel** mit `camera.…_diashow`, Option **Ganze Seite**.
2. Unter **Display → Live picture** einen Takt wählen (5–30 s); das Bild füllt die Kachel.
3. Speichern & senden. Ein Tippen öffnet das Bild zusätzlich im Vollbild (lädt alle 4 s neu).

### Eigener Bildausschnitt

Den sichtbaren Teil jedes Bildes legst du in **Unser Jahr → Jahr → Bilderrahmen** fest (Format „Guition 4″ (480 × 480)“). Die Integration übernimmt ihn automatisch, wenn:

- **Anpassung = Zuschneiden** und **Breite/Höhe = 480 × 480** (bzw. dasselbe Seitenverhältnis wie das gewählte Format),
- der Ausschnitt mit **deinem** Konto angelegt wurde (das Token in der Integration gehört dir).

Die Kamera liefert dann bereits 480 × 480 – Tessera muss nichts mehr abschneiden. Bilder ohne eigenen Ausschnitt werden wie bisher automatisch zugeschnitten. Geänderte Ausschnitte übernimmt die Kamera bei der nächsten Aktualisierung (spätestens nach 5 Minuten).

Tipp: Den Wechsel in der Integration (Konfigurieren → „Wechsel alle … Sekunden“) deutlich länger als den Tessera-Takt einstellen, z. B. 300 s. Die Integration merkt sich das aktuelle Bild, häufiges Abfragen durch Tessera belastet Unser Jahr nicht.

## Datenschutz & Sicherheit

- Das Token ist ein Lese-Token: Es kann nichts hochladen, ändern oder löschen und gibt nur frei, was die Person in der App auch sieht.
- Es wird nur im `Authorization`-Header gesendet (nie in der URL) und in Home Assistant wie bei Core-Integrationen im Config-Entry gespeichert. In der Diagnose sind Token, Adresse, Namen und Titel geschwärzt.
- Weiterleitungen werden nicht verfolgt, Antworten werden auf Typ und Größe (max. 4 MB) geprüft.
- Für selbstsignierte Zertifikate lässt sich die Prüfung abschalten – besser ist ein Zertifikat, dem Home Assistant vertraut.

## Kompatibilität (Stand HA 2026.12)

Beim Abgleich mit Issues und HACS-Reviews anderer Integrationen wurden diese Punkte umgesetzt:

- **Kein Update-Listener neben Reload-Methoden:** Reauth/Reconfigure laden über `async_update_reload_and_abort`, Optionen über `OptionsFlowWithReload`. Die Kombination mit einem Listener ist ab HA 2026.12 ein Fehler (Reauth würde scheitern).
- **`UpdateFailedUnreachable`** (HA 2026.12+) für Verbindungsfehler: erste Nichterreichbarkeit nur auf Info-Level; ältere Versionen fallen auf `UpdateFailed` zurück.
- **Entity-ID-Änderung in place** (HA 2026.11+): die Diashow-Kamera implementiert `async_entity_id_changed`.
- **Marketplace-Metadaten:** `categories` und `connectivity` im Manifest, eigene Brand-Bilder in `brand/` (HA 2026.3+).
- Reauth ersetzt nur das Token (übrige Daten bleiben), kein eigener SSL-Kontext im Event-Loop (HA-Session mit `verify_ssl`), Options-Flow ohne explizites `config_entry`.

## Entwicklung & Tests

```bash
pip install -r requirements_test.txt
cd .. && npm run build && cd homeassistant
python -m pytest -q --cov=custom_components.unser_jahr   # startet dafür einen echten Unser-Jahr-Server (Node)
ruff check custom_components tests
```

49 Tests (98 % Abdeckung, geprüft gegen HA 2026.2 und 2026.10): Config-, Reauth-, Reconfigure- und Options-Flow inkl. aller Fehlerfälle, Entitäten und Zustände, Kamerabilder (Größe, Baseline-JPEG, ohne EXIF, ohne verdeckte Bilder), Diashow-Wechsel, Cache und Verhalten bei Serverfehlern, Setup-Retry, Diagnose-Schwärzung, API-Client gegen gemockte Fehlerantworten, keine Reload-Doppelung (HA 2026.12), Entity-ID-Umbenennung in place, eigener Bildausschnitt landet in der Kamera (per Pixel-Farbe geprüft, nur für eigenes Token und „Zuschneiden“, Cache erneuert sich nach Änderung), Manifest/Brand.
