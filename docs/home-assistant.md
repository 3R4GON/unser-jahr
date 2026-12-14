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

Die Integration liegt in [`custom_components/unser_jahr`](../custom_components/unser_jahr) im Wurzelordner des Repos – so findet der Marketplace (früher HACS) sie direkt im GitHub-Repo. Das Repo muss **öffentlich** sein.

**Marketplace (HA 2026.11+):** Einstellungen → Marketplace → **Aus Link hinzufügen** → `https://github.com/3R4GON/unser-jahr` (Typ Integration) → Installieren → Neustart über **Einstellungen → System → Reparaturen**. Updates erscheinen danach unter Einstellungen → Updates, sobald es ein neues GitHub-Release gibt.

**HACS (bis HA 2026.10):** HACS → ⋮ → Benutzerdefinierte Repositories → dieselbe Adresse, Typ „Integration“ → installieren → neu starten.

**Manuell:** `unser_jahr.zip` aus dem GitHub-Release (oder den Ordner `custom_components/unser_jahr`) nach `/config/custom_components/unser_jahr` entpacken/kopieren und Home Assistant neu starten.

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
| Beschriftung | Keine | **Titel** blendet den Titel aus Unser Jahr unten über einem dunklen Verlauf ein, **Titel, Monat und Name** zusätzlich z. B. „Juli 2026 · Sam“. Ohne Titel bleibt das Bild bei „Titel“ unverändert. Emoji werden weggelassen, lange Titel verkleinert bzw. gekürzt |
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
- Weiterleitungen werden nicht verfolgt. Antworten werden auf Typ, Größe (Bilder max. 4 MB, JSON max. 1 MB, auch ohne `Content-Length`), Vollständigkeit (JPEG-Endmarke) und Aufbau (Pflichtfelder und Typen) geprüft – ein falscher Server oder eine Proxy-Fehlerseite führt zu „nicht verfügbar“, nicht zu Abstürzen.
- Für selbstsignierte Zertifikate lässt sich die Prüfung abschalten – besser ist ein Zertifikat, dem Home Assistant vertraut.
- Bildtitel, Namen und Links stehen als Attribute zur Verfügung, werden aber **nicht in der Verlaufs-Datenbank** (Recorder) gespeichert.
- Zeigt die Adresse ins Internet (keine private IP, kein `.lan`/`.local`/`.home.arpa`/`.fritz.box` …) und läuft ohne HTTPS oder ohne Zertifikatsprüfung, erscheint unter **Einstellungen → Reparaturen** eine Warnung.

## Aktualisierung & Reparaturen

- Status und Bildlisten alle 5 Minuten, Bilder erst, wenn eine Kamera abgefragt wird (dann zwischengespeichert, bis Bild, Größe oder Ausschnitt wechseln). Gleichzeitige Abrufe (Tessera, Dashboard, Vorschaubild) lösen nur einen Download aus.
- Server nicht erreichbar → Entitäten „nicht verfügbar“, einmal im Log; die Kamera zeigt das letzte Bild weiter.
- Token widerrufen → Home Assistant fragt nach einem neuen (Reauth).
- Gruppe gelöscht oder du wurdest entfernt → Hinweis unter **Reparaturen**; er verschwindet von selbst, wenn du wieder Mitglied bist.

## Fehlersuche

| Problem | Lösung |
| --- | --- |
| „Kann Unser Jahr nicht erreichen“ beim Einrichten | Adresse im Browser von HA aus prüfen (gleiches Netz/VLAN), bei eigenem Zertifikat „Zertifikat prüfen“ aus oder CA in HA hinterlegen |
| Kamera „nicht verfügbar“ | In der Gruppe gibt es (für dich) noch kein aufgedecktes Bild – lade selbst hoch |
| Bild auf Tessera falsch beschnitten | Integration auf genau 480 × 480 + „Zuschneiden“, Ausschnitt unter Bilderrahmen festlegen |
| Neuer Ausschnitt erscheint nicht | Bis zu 5 Minuten warten oder Integration neu laden |
| Mehr Details | Diagnose herunterladen (Token, Adresse, Namen sind geschwärzt) oder Debug-Log für `custom_components.unser_jahr` aktivieren |

## Bekannte Grenzen

- Nur lesend; Hochladen geht nur in der App.
- Kein Live-Stream – die Kameras liefern Standbilder.
- Ein Eintrag pro Gruppe und Konto; für die Bilder der Partnerin/des Partners mit deren Ausschnitten deren Token verwenden.
- Bilder werden für die eingestellte Größe auf dem Server berechnet (max. 1280 px).

## Entfernen

1. **Einstellungen → Geräte & Dienste → Unser Jahr** → Eintrag ⋮ → **Löschen** (Hinweise unter Reparaturen werden mit entfernt).
2. Optional über HACS/Marketplace deinstallieren und Home Assistant neu starten.
3. In Unser Jahr unter **Konto → Home Assistant** das Token widerrufen.

## Kompatibilität (Stand HA 2026.12)

Beim Abgleich mit Issues und HACS-Reviews anderer Integrationen wurden diese Punkte umgesetzt:

- **Kein Update-Listener neben Reload-Methoden:** Reauth/Reconfigure laden über `async_update_reload_and_abort`, Optionen über `OptionsFlowWithReload`. Die Kombination mit einem Listener ist ab HA 2026.12 ein Fehler (Reauth würde scheitern).
- **`UpdateFailedUnreachable`** (HA 2026.12+) für Verbindungsfehler: erste Nichterreichbarkeit nur auf Info-Level; ältere Versionen fallen auf `UpdateFailed` zurück.
- **Entity-ID-Änderung in place** (HA 2026.11+): die Diashow-Kamera implementiert `async_entity_id_changed`.
- **Marketplace-Metadaten:** `categories` und `connectivity` im Manifest, eigene Brand-Bilder in `brand/` (HA 2026.3+).
- Reauth ersetzt nur das Token (übrige Daten bleiben), kein eigener SSL-Kontext im Event-Loop (HA-Session mit `verify_ssl`), Options-Flow ohne explizites `config_entry`.

Zweite Runde (Version 1.3) nach Issues von Foto-/Kamera-Integrationen und den Regeln der Integration Quality Scale:

- **Abgeschnittene Bilder:** `content.read(n)` liefert nur, was gerade im Puffer liegt. Über langsames WLAN kamen große JPEGs unvollständig an. Jetzt wird bis zum Ende gelesen (mit Obergrenze) und die JPEG-Endmarke geprüft.
- **Kamera-Cache kollidierte mit HA:** Der Bild-Cache hieß `_cache` – den Namen nutzt die Kamera-Basisklasse selbst für `camera_capabilities`, Attribute nicht im Recorder. Folge: Fehler im Mehr-Infos-Dialog/WebSocket `camera/capabilities`. Umbenannt, Regressionstest vorhanden.
- **Antworten prüfen:** Pflichtfelder und Typen werden vor der Verwendung geprüft (statt `KeyError` mit Traceback in Entitäten); JSON-Größe begrenzt.
- **Reparaturen:** Hinweise für „Gruppe weg“ und „Token ungeschützt über das Internet“.
- **Gleichzeitige Kamera-Abrufe** teilen sich einen Download (Lock).
- **Datenschutz:** Titel, Namen, Gruppen und Links per `_unrecorded_attributes` aus dem Recorder ausgeschlossen.
- `quality_scale.yaml` mit Selbsteinschätzung bis Platin, `mypy --strict` ohne Fehler; HA 2026.9+ nutzt Probatio statt voluptuous – der Import `voluptuous` funktioniert weiter.

## API (für eigene Automationen)

Grundlage ist eine Lese-API mit Token (**Konto → Home Assistant**, Header `Authorization: Bearer uj_…`):

| Endpunkt | Inhalt |
| --- | --- |
| `GET /api/ha/status?group=` | Monatsstatus: Tage übrig, eigenes Bild fehlt, andere hochgeladen, komplett, Jahresstand, Frage, Mitglieder |
| `GET /api/ha/photos?scope=year\|month\|year_ago\|all&group=&extras=1` | Liste der aufgedeckten Bilder (ID, Monat, Person, Titel, Stand des eigenen Ausschnitts) |
| `GET /api/ha/photo/<id>?w=480&h=480&fit=cover\|contain&bg=000000&crop=auto` | Bild als Baseline-JPEG (32–1280 px), ohne Metadaten; bei `cover` mit dem eigenen Ausschnitt (s. u.), `crop=auto` ignoriert ihn |

- Aufdecken-Regel wie in der App; verdeckte, fremde und unbekannte Bilder antworten gleich (404).
- Tokens werden nur gehasht gespeichert, max. 5 pro Person, jederzeit widerrufbar; kein Zugriff per Sitzungscookie. Ungültige Tokens: 20 Versuche in 15 Minuten pro IP. Bilder: 1200 pro 10 Minuten und Person, höchstens 3 Umrechnungen gleichzeitig.
- **Ohne Integration:** [`homeassistant/unser_jahr.yaml`](../homeassistant/unser_jahr.yaml) als Paket mit REST-Sensoren und zwei Beispiel-Automationen (nur Sensoren, keine Bilder).

### Bilderrahmen: Ausschnitt selbst festlegen

Damit auf dem Display nicht die falschen Enden abgeschnitten werden: **Jahr → Bilderrahmen**. Dort Display-Format wählen (4″ Guition 480 × 480, 800 × 480, 1024 × 600, 1280 × 800), ein Bild antippen und den Rahmen verschieben bzw. an den Ecken größer/kleiner ziehen (Tastatur: Pfeile, `+`/`−`, mit Umschalt in großen Schritten). Die Vorschau zeigt genau das, was später auf dem Display erscheint.

- Gilt **pro Person und Format**: Home Assistant nutzt den Ausschnitt der Person, der das Token gehört, sobald Größe (±1,5 %) und Anpassung **Zuschneiden** passen. Bei **Einpassen** wird nie zugeschnitten.
- Ohne eigenen Ausschnitt wählt Unser Jahr automatisch den interessantesten Bereich. „Automatisch verwenden“ setzt zurück.
- Nur aufgedeckte Bilder; Ausschnitte verschwinden mit dem Bild bzw. dem Konto.

## Entwicklung & Tests

```bash
pip install -r homeassistant/requirements_test.txt
npm run build && cd homeassistant   # Tests liegen in homeassistant/tests, die Integration in custom_components/
python -m pytest -q --cov=custom_components.unser_jahr   # startet dafür einen echten Unser-Jahr-Server (Node)
ruff check ..   # Regeln in ruff.toml im Repo-Wurzelordner
mypy --strict --ignore-missing-imports --follow-imports=silent ../custom_components/unser_jahr
```

88 Tests (98 % Abdeckung, geprüft gegen HA 2026.2 und 2026.10): Config-, Reauth-, Reconfigure- und Options-Flow inkl. aller Fehlerfälle, Entitäten und Zustände, Kamerabilder (Größe, Baseline-JPEG, ohne EXIF, ohne verdeckte Bilder), Diashow-Wechsel, Cache und Verhalten bei Serverfehlern, Setup-Retry, Diagnose-Schwärzung, API-Client gegen gemockte Fehlerantworten, keine Reload-Doppelung (HA 2026.12), Entity-ID-Umbenennung in place, eigener Bildausschnitt landet in der Kamera (per Pixel-Farbe geprüft, nur für eigenes Token und „Zuschneiden“, Cache erneuert sich nach Änderung), Manifest/Brand; Härtung: Bild über langsames Netz (echter Server, häppchenweise – alte Fassung schlägt fehl), abgeschnittenes JPEG, übergroße Antworten mit/ohne `Content-Length`, Antwort-Schema (Pflichtfelder, Typen, `bool` statt Zahl), fremde Antwort → Setup-Retry ohne ERROR-Log, Reparatur-Hinweise anlegen/entfernen, lokale vs. öffentliche Adressen, sechs gleichzeitige Kamera-Abrufe → ein Download, `camera_capabilities`, Attribute nicht im Recorder.
