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

1. Tessera Screen Manager öffnen, den Bildschirm wählen und eine **Kamera-Kachel** hinzufügen.
2. Als Entität `camera.…_diashow` (oder `…_bild_des_monats`) wählen und **Speichern & senden**.
3. Die Kachel zeigt das Bild klein, ein Tippen öffnet es im Vollbild.

Für das 4″-Panel (480 × 480) passen die Standardwerte. Wer mehr vom Bild sehen will, stellt die Anpassung auf „Einpassen“.

## Datenschutz & Sicherheit

- Das Token ist ein Lese-Token: Es kann nichts hochladen, ändern oder löschen und gibt nur frei, was die Person in der App auch sieht.
- Es wird nur im `Authorization`-Header gesendet (nie in der URL) und in Home Assistant wie bei Core-Integrationen im Config-Entry gespeichert. In der Diagnose sind Token, Adresse, Namen und Titel geschwärzt.
- Weiterleitungen werden nicht verfolgt, Antworten werden auf Typ und Größe (max. 4 MB) geprüft.
- Für selbstsignierte Zertifikate lässt sich die Prüfung abschalten – besser ist ein Zertifikat, dem Home Assistant vertraut.

## Entwicklung & Tests

```bash
pip install -r requirements_test.txt
cd .. && npm run build && cd homeassistant
python -m pytest -q --cov=custom_components.unser_jahr   # startet dafür einen echten Unser-Jahr-Server (Node)
ruff check custom_components tests
```

43 Tests (99 % Abdeckung): Config-, Reauth-, Reconfigure- und Options-Flow inkl. aller Fehlerfälle, Entitäten und Zustände, Kamerabilder (Größe, Baseline-JPEG, ohne EXIF, ohne verdeckte Bilder), Diashow-Wechsel, Cache und Verhalten bei Serverfehlern, Setup-Retry, Diagnose-Schwärzung, API-Client gegen gemockte Fehlerantworten.
