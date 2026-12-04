# Unser Jahr

Self-hosted Jahresrückblick für Pärchen und Freundesgruppen: Jede:r lädt pro Monat ein Bild hoch (plus bis zu 3 Extras). Die Bilder der anderen werden erst sichtbar, wenn man selbst für den Monat hochgeladen hat.

**Stand: Meilenstein 8.** Login (lokal + OIDC), Gruppen und Gruppenverwaltung, Papierkorb, Einladungen, Upload inkl. HEIC, Jahres- und Monatsansicht, Detail-Overlay am Desktop, Lightbox, Reaktionen und Kommentare, Erinnerungen über ntfy, Gotify, E-Mail, Webhook und Web Push, Jahresrückblick als Story und PDF, installierbar als App (PWA), Frage des Monats, Pärchen-Nachrichten, Home-Assistant-API, Karte des Jahres, Wandkalender und Home-Assistant-Integration mit Bildern (z. B. für Tessera-Displays).

## Schnellstart (Docker)

```bash
mkdir -p data && sudo chown 1000:1000 data   # Container läuft als User "node" (UID 1000)
# ORIGIN in docker-compose.yml auf deine Adresse setzen
docker compose up -d          # holt das fertige Image von ghcr.io (oder: build: . einschalten und --build)
```

### Auf GitHub bereitstellen

Ein **öffentliches** Repo enthält beides: die App (Image wird beim Release nach `ghcr.io` gebaut) und die Home-Assistant-Integration in `custom_components/` (holt sich der Marketplace/HACS direkt aus dem Release).

```bash
scripts/github-setup.sh <dein-github-name>     # Links, Codeowner, Image-Name eintragen
git remote add origin git@github.com:<dein-github-name>/unser-jahr.git && git push -u origin main
git tag -a v1.3.0 -m "Unser Jahr 1.3.0"           # erste Version – manifest und package.json stehen schon auf 1.3.0
git push --tags                                 # dann auf GitHub aus dem Tag ein Release veröffentlichen
```

- `.github/workflows/ci.yml`: Tests (Node, pytest, ruff, mypy), HACS- und hassfest-Prüfung bei jedem Push
- `.github/workflows/release.yml`: prüft Versionen, baut das Image (`:1.3.0`, `:1.3`, `:latest`), hängt `unser_jahr.zip` ans Release
- Nächste Version: `scripts/release.sh 1.3.1`, pushen, Release veröffentlichen

Beim ersten Aufruf landest du auf `/setup`. Dort legst du den Admin-Account und die erste Gruppe an. Danach unter **Gruppe → Einladen** einen Link erstellen und weitergeben.

### Hinter Nginx Proxy Manager

- Proxy-Host auf `http://<docker-host>:3000`, SSL mit lokalem Zertifikat
- In NPM unter *Advanced* für große Uploads: `client_max_body_size 250m;`
- `ORIGIN` muss exakt der Adresse entsprechen, die im Browser steht (z. B. `https://jahr.home.lan`). Sonst schlagen Formulare mit „Cross-site POST form submissions are forbidden“ fehl.

### Login mit Authentik (OIDC)

1. In Authentik einen **OAuth2/OpenID Provider** anlegen (Client-Typ *Confidential*).
2. Redirect-URI: `<ORIGIN>/auth/oidc/callback`
3. Scopes: `openid`, `profile`, `email`
4. In `docker-compose.yml` `OIDC_ISSUER` (die *OpenID Configuration Issuer*-URL, endet auf `/application/o/<slug>/`), `OIDC_CLIENT_ID` und `OIDC_CLIENT_SECRET` setzen.

Neue SSO-User brauchen einen Einladungslink, außer `OIDC_AUTO_REGISTER=true`. Bestehende lokale Accounts werden beim ersten SSO-Login über die E-Mail verknüpft, aber nur, wenn der Provider die Adresse als verifiziert meldet (`email_verified` ist nicht `false`). Bei Authentik ist das je nach Version und Scope-Mapping nicht immer der Fall. Dann einfach über einen Einladungslink per SSO beitreten.

## Konfiguration

| Variable | Standard | Bedeutung |
|---|---|---|
| `ORIGIN` | – | Öffentliche URL (Pflicht hinter Proxy) |
| `TZ` | `Europe/Berlin` | Zeitzone für „aktueller Monat“ |
| `DATA_DIR` | `/data` | Basisordner für DB und Fotos |
| `BODY_SIZE_LIMIT` | `250M` | Max. Größe eines Upload-Requests (alle Bilder zusammen) |
| `MAX_UPLOAD_MB` | `60` | Max. Größe pro Bild |
| `INVITE_VALID_DAYS` | `7` | Gültigkeit von Einladungslinks |
| `UPLOAD_NOTIFY_DELAY_SECONDS` | `120` | Wartezeit vor „… hat hochgeladen“ (bündelt nachgetragene Monate) |
| `TRASH_RETENTION_DAYS` | `30` | Wie lange von Admins entfernte Einträge im Papierkorb bleiben (wiederherstellbar) |
| `ALLOW_LOCAL_LOGIN` | `true` | `false` = nur SSO |
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | – | OIDC aktivieren |
| `OIDC_BUTTON_LABEL` | `Mit SSO anmelden` | Text des Login-Buttons |
| `OIDC_AUTO_REGISTER` | `false` | SSO-User ohne Einladung zulassen |
| `OIDC_ALLOW_HTTP` | `false` | IdP ohne HTTPS erlauben |
| `REMINDER_DAYS_BEFORE` | `7` | Erinnern ab so vielen Tagen vor Monatsende |
| `REMINDER_HOUR` | `18` | Uhrzeit, ab der am ersten Tag erinnert wird |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | – | E-Mail-Versand (ohne `SMTP_HOST` kein E-Mail-Kanal) |
| `VAPID_SUBJECT` | `ORIGIN` | Absenderkennung für Web Push. Schlüssel werden automatisch erzeugt (`data/db/vapid.json`) oder über `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` gesetzt |
| `NOTIFY_ALLOWED_HOSTS` | – | Optional: nur diese Hosts als Ziel für ntfy/Gotify/Webhook erlauben |
| `MAP_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Kachel-Server für die Karte (wird vom Container abgerufen und zwischengespeichert). `off` = Karte ohne Hintergrund |
| `MAP_ATTRIBUTION` | `© OpenStreetMap-Mitwirkende` | Quellenangabe unter der Karte |
| `MAP_TILE_CACHE_MB` | `300` | Größe des Kachel-Caches in `data/tiles` |
| `ADDRESS_HEADER` / `XFF_DEPTH` | – | Echte Client-IP hinter dem Proxy (`X-Forwarded-For` / `1`), wichtig für das Login-Rate-Limit |

## Daten & Backup

```
data/
├── db/app.sqlite              # Datenbank (WAL-Modus: app.sqlite-wal/-shm mitsichern)
└── photos/
    ├── originals/<gruppe>/<jahr>/<monat>/   # unveränderte Originale (auch HEIC)
    ├── derived/                             # WebP-Varianten, regenerierbar
    └── trash/                               # von Admins entfernte Bilder (30 Tage)
```

Für ein konsistentes DB-Backup: `sqlite3 data/db/app.sqlite ".backup app-backup.sqlite"` oder den Container kurz stoppen.

## Regeln

- Pro Person, Gruppe und Monat genau ein Eintrag: Hauptbild, bis zu 3 Extras, Titel und Notiz.
- Hochladen ist jederzeit möglich, auch nachträglich. Zukünftige Monate sind gesperrt.
- Nach dem Hochladen kann man den Eintrag selbst nicht mehr ändern oder löschen.
- Admins (Gruppen-Ersteller:in und Instanz-Admin) können Einträge entfernen. Danach ist der Monat für die Person wieder offen, und die Bilder der anderen sind für sie wieder verdeckt. Entfernte Einträge landen im Papierkorb (siehe unten).
- Originale bleiben unverändert, inklusive Aufnahmeort (GPS). Die Vorschaubilder enthalten keine Metadaten.
- Formate: JPEG, PNG, WebP, HEIC/HEIF. HEIC wird per `heic-convert` (WASM) dekodiert, das Original bleibt erhalten.

## Gruppen verwalten

Unter **Gruppe → Einstellungen**:

- **Rollen:** Admins können andere zu Admins machen oder herabstufen. Es bleibt immer mindestens ein Admin.
- **Mitglied entfernen:** Der Zugriff endet sofort. Die Bilder bleiben standardmäßig in der Gruppe und werden als „Name (ehemalig)“ angezeigt. Optional wandern sie in den Papierkorb.
- **Gruppe verlassen:** Die eigenen Bilder bleiben, oder werden auf Wunsch sofort endgültig gelöscht. Ein alleiniger Admin muss vorher die Rolle übergeben. Das letzte Mitglied löscht stattdessen die Gruppe.
- **Gruppe löschen:** Nur nach Eingabe des Gruppennamens. Löscht alle Einträge und Dateien endgültig.
- **Papierkorb (nur Admins):** Entfernte Einträge samt Reaktionen und Kommentaren bleiben `TRASH_RETENTION_DAYS` Tage wiederherstellbar. Inhalte werden dort nicht angezeigt, damit die Aufdecken-Regel auch für Admins gilt. Wiederherstellen klappt nicht, wenn die Person inzwischen neu hochgeladen hat oder nicht mehr in der Gruppe ist.

## Passwort vergessen & Account löschen

- **Mit `SMTP_HOST`:** „Passwort vergessen?“ auf der Login-Seite schickt einen Link, der 1 Stunde und nur einmal gilt. Die Antwort ist für bekannte und unbekannte Adressen gleich.
- **Ohne SMTP:** Der Instanz-Admin erzeugt unter **Gruppe → Einstellungen** bei einem Mitglied einen Link (24 Stunden gültig) und gibt ihn weiter.
- **Notfall (z. B. für den Admin selbst):**
  ```bash
  docker exec unser-jahr node scripts/reset-password.mjs chris@example.com
  ```
- Nach dem Zurücksetzen werden alle Sitzungen beendet.
- **Account löschen** unter **Konto**: Bestätigung per Passwort (bei reinen SSO-Accounts durch Eintippen von „LÖSCHEN“). Eigene Bilder werden endgültig gelöscht. Gruppen ohne weitere Mitglieder verschwinden mit. Warst du einziger Admin, wird das am längsten dabei gebliebene Mitglied Admin. Der Instanz-Admin kann sich erst löschen, wenn er allein ist.

## Bedienung

- **Desktop:** Ein Klick auf einen aufgedeckten Monat öffnet ihn als Overlay über der Jahresansicht. `←` und `→` wechseln den Monat, `Esc` oder Browser-Zurück schließen es. Monate, für die du noch nichts hochgeladen hast, öffnen sich als normale Seite mit Upload.
- **Bilder:** Ein Klick öffnet die Lightbox mit allen Bildern des Monats. Blättern geht mit `←` und `→` oder per Wischen, das Original lässt sich dort herunterladen.
- **Handy:** Monate öffnen sich als eigene Seite.
- **Vor einem Jahr:** In der Jahres- und Monatsansicht erscheint eine Karte mit dem gleichen Monat des Vorjahres, wenn du ihn damals aufgedeckt hast.

## Jahresrückblick: Story & PDF

In der Jahresübersicht gibt es zwei Knöpfe, sobald du mindestens einen Monat aufgedeckt hast:

- **Rückblick abspielen:** Vollbild-Story wie bei Instagram. Intro, ein Bild pro Monat mit allen Polaroids, Notizen und Reaktionen, dann ein Abschluss. Sie läuft automatisch weiter (7 s pro Monat). Bedienung: Tippen rechts/links oder `→`/`←`, Gedrückthalten oder `Leertaste` pausiert, `Esc` schließt. Bei „Bewegung reduzieren“ startet sie pausiert.
- **PDF:** A4-Album mit Deckblatt (Collage) und einer Seite pro Monat mit Polaroids, Notizen, Extras, Reaktionen und Kommentaren. Die Schriften sind eingebettet; Emojis entfallen im PDF, weil die Schriften sie nicht enthalten.

Beides folgt der Aufdecken-Regel: Monate, für die dein eigenes Bild fehlt, sind nicht enthalten, nur ihre Anzahl wird genannt. Jede Person bekommt also ihren eigenen Rückblick.

## Als App installieren (PWA)

Über HTTPS lässt sich Unser Jahr wie eine App installieren:

- **Android/Chrome/Edge:** „App installieren“ unter **Konto → Als App nutzen** oder im Browsermenü
- **iPhone/iPad:** In Safari **Teilen → Zum Home-Bildschirm**. Erst danach funktionieren dort auch Push-Benachrichtigungen.

Ohne Verbindung (z. B. unterwegs ohne VPN) zeigt die App eine Offline-Seite statt eines Browserfehlers. Gecacht werden nur Programmdateien, Schriften und Icons, keine Fotos oder anderen privaten Inhalte.

## Karte des Jahres

Unter **Jahr → Karte** zeigt eine Karte, wo eure Bilder entstanden sind – je Person in ihrer Akzentfarbe, mit gestrichelter Route durch das Jahr, Popup mit Vorschaubild und einer Liste nach Monaten.

- Der Ort kommt aus den EXIF-Daten der Originale (JPEG und HEIC). Ältere Fotos werden beim ersten Start automatisch nachgetragen.
- Aufdecken-Regel gilt: Orte anderer erscheinen erst, wenn du für den Monat selbst hochgeladen hast.
- Kacheln holt der **Container** (nicht der Browser) über `/api/tiles/…` und speichert sie in `data/tiles`. Der Kachel-Server sieht also nur deinen Server, nicht eure Handys, und die CSP bleibt bei `'self'`. Neue Kacheln sind pro Person begrenzt (400 je 10 Minuten).
- Der Container braucht dafür Internetzugang zum Kachel-Server. Ohne ihn – oder mit `MAP_TILE_URL=off` – zeigt die Karte die Punkte ohne Hintergrund.
- Das Jahres-PDF enthält eine Seite „Unsere Orte“.

## Wandkalender

Unter **Jahr → Wandkalender** entsteht aus den Monatsbildern ein Kalender-PDF – standardmäßig für das Folgejahr („Januar 2027 zeigt euren Januar 2026“).

- Formate: A4 oder A3, hoch oder quer
- Bilder: beide nebeneinander, abwechselnd oder nur die eigenen; Druck aus den Originalen (HEIC: aus der 2000-px-Variante), ohne Metadaten
- Feiertage bundesweit oder für ein Bundesland, Kalenderwochen, Wochenenden hervorgehoben
- Besondere Tage als Freitext („14.02. Unser Jahrestag“), höchstens 30
- Optional Rückseite mit der Karte und 3 mm Beschnitt mit Schnittmarken für Druckereien
- Höchstens 3 Kalender pro Minute und Person, 2 gleichzeitig auf dem Server

## Reaktionen & Kommentare

Unter jedem aufgedeckten Bild der anderen gibt es fünf Reaktionen (❤️ 🥹 😂 😮 👍, eine pro Person) und ein Feld für einen kurzen Kommentar (max. 280 Zeichen, einer pro Person und Bild, änderbar). Auf das eigene Bild kann man antworten, aber nicht reagieren. Eigene Kommentare lassen sich löschen, Admins können jeden Kommentar in ihrer Gruppe entfernen (wird protokolliert). Auch hier gilt die Aufdecken-Regel: Wer für den Monat noch nichts hochgeladen hat, sieht weder Reaktionen noch Kommentare.

## Für Pärchen

- **Frage des Monats:** Beim Hochladen und in der Erinnerung steht eine kleine Anregung, z. B. „Was hat euch diesen Monat zum Lachen gebracht?“. Alle in der Gruppe sehen dieselbe Frage. Sie wird mit dem Eintrag gespeichert und erscheint später auch in der Story. Abschaltbar unter **Gruppe → Einstellungen**.
- **„Sam hat hochgeladen“:** Nachricht, sobald der oder die andere hochlädt – nur Name und Monat, kein Titel und kein Bild. Wer mehrere Monate nachträgt, löst nur eine gebündelte Nachricht aus (`UPLOAD_NOTIFY_DELAY_SECONDS`, Standard 120).
- **Vor einem Jahr:** In den ersten Tagen eines Monats (ab `REMINDER_HOUR` am 1.) ein Blick auf denselben Monat im Vorjahr, mit dem eigenen Titel von damals. Standardmäßig aus.
- **Euer Jahr ist fertig:** Im Januar, sobald alle ihr Dezember-Bild haben, spätestens am 15. – mit Link zur Story.

Jede Person wählt unter **Konto → Benachrichtigungen**, welche Nachrichten sie bekommt.

## Home Assistant

**Empfohlen: die Integration** in [`custom_components/unser_jahr`](custom_components/unser_jahr) (Anleitung: [`homeassistant/README.md`](homeassistant/README.md)) – Einrichtung per Oberfläche (Adresse + Token), mit Kameras für eure Bilder (Diashow, Bild des Monats) und Sensoren. Die Kameras lassen sich z. B. mit **Tessera** als Kachel auf einem Guition-Touchscreen anzeigen; Standardgröße 480 × 480 passt zum 4″-Panel.

Grundlage ist eine Lese-API mit Token (**Konto → Home Assistant**, Header `Authorization: Bearer uj_…`):

| Endpunkt | Inhalt |
| --- | --- |
| `GET /api/ha/status?group=` | Monatsstatus: Tage übrig, eigenes Bild fehlt, andere hochgeladen, komplett, Jahresstand, Frage, Mitglieder |
| `GET /api/ha/photos?scope=year\|month\|year_ago\|all&group=&extras=1` | Liste der aufgedeckten Bilder (ID, Monat, Person, Titel, Stand des eigenen Ausschnitts) |
| `GET /api/ha/photo/<id>?w=480&h=480&fit=cover\|contain&bg=000000&crop=auto` | Bild als Baseline-JPEG (32–1280 px), ohne Metadaten; bei `cover` mit dem eigenen Ausschnitt (s. u.), `crop=auto` ignoriert ihn |

- Aufdecken-Regel wie in der App; verdeckte, fremde und unbekannte Bilder antworten gleich (404).
- Tokens werden nur gehasht gespeichert, max. 5 pro Person, jederzeit widerrufbar; kein Zugriff per Sitzungscookie. Ungültige Tokens: 20 Versuche in 15 Minuten pro IP. Bilder: 1200 pro 10 Minuten und Person, höchstens 3 Umrechnungen gleichzeitig.
- **Ohne Integration:** [`homeassistant/unser_jahr.yaml`](homeassistant/unser_jahr.yaml) als Paket mit REST-Sensoren und zwei Beispiel-Automationen (nur Sensoren, keine Bilder).

### Bilderrahmen: Ausschnitt selbst festlegen

Damit auf dem Display nicht die falschen Enden abgeschnitten werden: **Jahr → Bilderrahmen**. Dort Display-Format wählen (4″ Guition 480 × 480, 800 × 480, 1024 × 600, 1280 × 800), ein Bild antippen und den Rahmen verschieben bzw. an den Ecken größer/kleiner ziehen (Tastatur: Pfeile, `+`/`−`, mit Umschalt in großen Schritten). Die Vorschau zeigt genau das, was später auf dem Display erscheint.

- Gilt **pro Person und Format**: Home Assistant nutzt den Ausschnitt der Person, der das Token gehört, sobald Größe (±1,5 %) und Anpassung **Zuschneiden** passen. Bei **Einpassen** wird nie zugeschnitten.
- Ohne eigenen Ausschnitt wählt Unser Jahr automatisch den interessantesten Bereich. „Automatisch verwenden“ setzt zurück.
- Nur aufgedeckte Bilder; Ausschnitte verschwinden mit dem Bild bzw. dem Konto.

## Erinnerungen

Unter **Konto → Erinnerungen** richtet jede Person ihre Kanäle ein:

| Kanal | Einrichtung |
|---|---|
| **ntfy** | Server (Standard `https://ntfy.sh`), Topic, optional Access-Token. Klick auf die Nachricht öffnet den Monat |
| **Gotify** | Server-URL und App-Token |
| **E-Mail** | nur wenn `SMTP_HOST` gesetzt ist |
| **Webhook** | POST mit JSON `{ app, event, title, message, url, sentAt }`. Mit Secret zusätzlich `X-UnserJahr-Signature: sha256=<HMAC>`. Für Home Assistant: Automation mit Webhook-Trigger |
| **Push im Browser** | Button „Push auf diesem Gerät einschalten“ (nur über HTTPS; auf dem iPhone erst nach „Zum Home-Bildschirm“) |

Jeder Kanal hat einen **Test**-Button. Erinnert wird `REMINDER_DAYS_BEFORE` Tage vor Monatsende ab `REMINDER_HOUR` Uhr, einmal pro Gruppe und Monat, nur wenn das eigene Bild fehlt. Schlägt jeder Kanal fehl, wird es beim nächsten Lauf (alle 10 Minuten) erneut versucht. Abgemeldete Push-Geräte werden automatisch entfernt.

## Sicherheit

- Sichtbarkeit wird serverseitig geprüft: Bilder, Titel und Notizen der anderen werden erst nach dem eigenen Upload ausgeliefert. Vorher gibt es nur eine 32-px-Unschärfe-Vorschau.
- CSRF-Schutz über Origin-Prüfung (SvelteKit), Content-Security-Policy mit Nonces, `X-Frame-Options: DENY`, `nosniff`
- Passwörter mit scrypt; Sessions als zufälliges Token, in der DB nur als SHA-256 gespeichert
- Login-Rate-Limit (8 Fehlversuche pro IP + E-Mail bzw. 40 pro IP in 15 Minuten), gleiche Antwortzeit für unbekannte Accounts
- Uploads: Formaterkennung über die Datei-Signatur statt über den Dateinamen, Größen- und Pixel-Limit (100 MP) gegen Dekompressionsbomben, keine Dateireste bei Fehlern
- Einladungen und Setup sind gegen gleichzeitige Requests abgesichert (Transaktionen)
- Kein Open Redirect über `?next=`; Pfade mit `//` werden zusätzlich abgewiesen (SvelteKit-Advisory GHSA-pfhg-q3qv-9q6r ist in SvelteKit 3 behoben). Externe Weiterleitungen sind nur zum OIDC-Anbieter freigegeben
- Reaktionen, Kommentare, Story und PDF prüfen dieselbe Sichtbarkeitsregel wie die Bilder; PDF-Erzeugung ist auf 6 pro Minute und Person begrenzt
- Benachrichtigungen: nur `http(s)`-Ziele ohne Zugangsdaten in der URL, 10 s Timeout, keine Weiterleitungen, Tokens und Secrets werden nie wieder angezeigt, Push-API mit eigener Origin-Prüfung
- Varianten (thumb/large/blur) enthalten keine EXIF-Daten. Originale bleiben bewusst unverändert (inkl. Aufnahmeort) und sind nur für Gruppenmitglieder abrufbar
- Passwort-Links: zufälliges Token, in der DB nur als SHA-256, einmalig, zeitlich begrenzt; Rate-Limit pro IP und Adresse. Admin-Links darf nur der Instanz-Admin erzeugen (sonst könnte ein Gruppen-Admin fremde Accounts übernehmen)
- Verwaltungsaktionen (Rollen, Entfernen, Wiederherstellen, Passwort-Links) werden im Admin-Log protokolliert
- Karte: Kachel-Proxy nur für Angemeldete, Koordinaten streng geprüft (keine Pfade, keine beliebigen Ziele), Upstream ohne Weiterleitungen, max. 1 MB und nur echte PNG/JPEG/WebP, Antwort mit `nosniff`. Popup-Texte werden als Text gesetzt, nie als HTML
- Wandkalender: nur POST mit CSRF-Prüfung, Optionen nur aus festen Listen (eigene Eigenschaften, keine Prototyp-Namen), Dateiname nur aus `[A-Za-z0-9_-]`, eingebettete Bilder ohne Metadaten

## Tests

```bash
npm test          # Build + tests/e2e.mjs (Sicherheit & Funktion) + tests/notify.mjs (Kanäle & Erinnerungen) + tests/review.mjs (Story, PDF, PWA) + tests/manage.mjs (Verwaltung) + tests/couples.mjs (Pärchen-Funktionen, Home Assistant) + tests/pentest-map.mjs (Karte, Kacheln, Kalender) + tests/pentest-ha.mjs (Bild-API für Home Assistant)
npm run test:ui   # Build + tests/ui.mjs (Barrierefreiheit & Bedienung im Browser, braucht Chrome/Chromium; Pfad über CHROME_PATH)
```

Alle Suites starten einen eigenen Server mit temporären Daten:

- **e2e.mjs** (71 Tests): Zugriffsrechte zwischen Gruppen, Aufdecken-Regel inkl. Reaktionen/Kommentare, CSRF (Formular, multipart, text/plain, ohne Origin), Open Redirects, Host-Header, Rate-Limits, Timing, Session-Handling, Secure-Cookie hinter HTTPS, Upload-Validierung und Pixel-Bomben, parallele Uploads/Einladungen/Setups, Admin-Rechte, EXIF-Entfernung, XSS
- **notify.mjs** (19 Tests): Kanal-Validierung, Versand an Mock-Server für ntfy/Gotify/Webhook (HMAC)/SMTP/Web Push (verschlüsselt, HTTPS), IDOR auf fremde Kanäle, Push-API-Absicherung, Erinnerungs-Zeitfenster, keine Doppelversände
- **review.mjs** (16 Tests): Story und PDF zeigen nur aufgedeckte Monate (PDF-Text per `pdftotext` geprüft), Zugriffsschutz, fehlende Bildvarianten, sichere Dateinamen, Rate-Limit, volles Jahr in < 15 s, Manifest/Icons/Offline-Seite, Service Worker cacht keine Fotos
- **manage.mjs** (26 Tests): Rollen und Letzter-Admin-Schutz, Entfernen/Verlassen inkl. sofortigem Zugriffsverlust, Papierkorb (keine Inhalte sichtbar, Wiederherstellen mit Dateien, Reaktionen und Kommentaren, Konflikte, automatisches Aufräumen), Passwort-Reset per Mail (keine Enumeration, gehashtes Token, einmalig, Ablauf, Rate-Limit, Sitzungen beendet), Admin-Link nur für Instanz-Admin, Notfall-Skript, Account löschen (Dateien weg, Admin-Übergabe), „Vor einem Jahr“ nur wenn aufgedeckt, Gruppe löschen
- **couples.mjs** (20 Tests): Monatsfrage (gleich für alle, gespeichert, abschaltbar, in der Erinnerung), „… hat hochgeladen“ an Webhook-Senke (ohne Inhalt, gebündelt, nicht nach Entfernen, abbestellbar), „Vor einem Jahr“ und Jahresrückblick-Nachricht mit fester Testzeit (Zeitfenster, keine Doppelten, Opt-out), Home-Assistant-API (401 ohne Token, kein Cookie-Zugriff, Token nur gehasht, keine Inhalte, nur eigene Gruppen, Widerruf, Limits)
- **pentest-map.mjs** (23 Tests): Ort aus EXIF und Nachtrag, kein Ort in Vorschaubildern und PDF-Bildern, Aufdecken-Regel auf Karte, `__data.json`, Jahres-PDF und Kalender (verdecktes Bild per Farbe im PDF gesucht), Zugriff Fremder/Abgemeldeter, XSS über Titel im Karten-Popup, keine externen Requests im Browser; Kachel-Proxy: Auth, Pfad-/Zahlen-Manipulation, nur feste Upstream-URL, bösartiger Kachel-Server (HTML als PNG, 3 MB, Weiterleitung auf Metadaten-IP), Cache, Limits, abgeschaltete Karte; Kalender: nur POST, CSRF, Eingabeprüfung inkl. `__proto__`/`constructor`, Header-Injection im Dateinamen, Rate-Limit
- **pentest-ha.mjs** (11 Tests): Bild-API ohne/mit falschem Token und per Cookie, Aufdecken-Regel in Liste und Bild, keine Ortsdaten/Pfade in der Liste, gleiche 404-Antwort für verdeckt/fremd/unbekannt, manipulierte IDs (Pfade, Prototyp-Namen, SQL) und Parameter, Baseline-JPEG ohne EXIF/GPS, parallele Abrufe, entferntes Mitglied, widerrufenes Token, Rate-Limit
- **pentest-crop.mjs** (11 Tests): Bildausschnitt per Pixel-Farbe geprüft (wird angewendet, nur passendes Format, nur „Zuschneiden“, `crop=auto`), pro Person getrennt, Vorschau und Zurücksetzen, Randbegrenzung, Zugriff auf verdeckte/fremde Bilder und Gruppen, ungültige Rechtecke und Formate (`__proto__`, `constructor`, NaN, Unendlich), CSRF, Rate-Limit, Löschen mit Eintrag und Konto
- **fuzz.mjs** (5 Tests, reproduzierbar, `node tests/fuzz.mjs <Runden>`): ~1000 Anfragen pro Runde an alle Seiten, APIs und Formular-Aktionen mit bösartigen Werten (Pfad-Traversal, kaputte Prozent-Kodierung, Prototyp-Namen, SQL, XSS, 5000 Zeichen, Steuerzeichen, kaputte/riesige Bilddateien) – kein 5xx, keine Stacktraces, Datenbank danach konsistent
- **Home-Assistant-Integration** (`npm run test:ha`, Python): 86 Tests mit dem offiziellen HA-Testframework gegen einen echten Server (HA 2026.2 und 2026.10), 98 % Abdeckung – siehe [`homeassistant/README.md`](homeassistant/README.md)
- **ui.mjs** (75 Tests): axe-core auf allen Seiten (Desktop + Handy, Overlay, Lightbox, Story), kein horizontales Scrollen von 320 bis 1440 px, Touch-Ziele, reine Tastaturbedienung, Fokus-Rückgabe nach dem Overlay, Größenprüfung vor dem Upload, „Bewegung reduzieren“, Story-Steuerung (Tastatur, Tippen, Autoplay), Installierbarkeit laut Chrome, Offline-Seite über den Service Worker, Gruppen-Einstellungen mit Papierkorb und Gefahrenzone, Passwort-Seiten, Karte und Wandkalender, Bilderrahmen (Dialog, Tastatur, Ziehen mit der Maus, Formatwechsel), Konsolenfehler

## Entwicklung

```bash
npm install
npm run dev          # http://localhost:5173, Daten unter ./data
npm run check        # Typprüfung
npm run db:generate  # nach Änderungen an src/lib/server/db/schema.ts
```

Stack: SvelteKit 3 (adapter-node 6, Vite 8), Svelte 5, TypeScript 6, SQLite (better-sqlite3 + Drizzle ORM), sharp, heic-convert, exifr, openid-client.

## Roadmap

- **M2:** ✅ Detail-Overlay am Desktop, Tastatur-Navigation, Lightbox
- **M3:** ✅ Reaktionen und Kommentare, Erinnerungen 7 Tage vor Monatsende (ntfy, Gotify, E-Mail, Webhook, Web Push)
- **M4:** ✅ Jahresend-Story, PDF-Export, PWA
- **M5:** ✅ Gruppen verwalten, Papierkorb, Passwort vergessen, Account löschen, „Vor einem Jahr“
- **M8:** ✅ Home-Assistant-Integration (Kameras für Tessera/Guition, Sensoren, Config-/Reauth-/Reconfigure-Flow), Bild-API, Pentests
- **M7:** ✅ Karte des Jahres, Wandkalender, Pentests dazu
- **M6:** ✅ Pärchen-Funktionen (Frage des Monats, „… hat hochgeladen“, Vor-einem-Jahr- und Jahresrückblick-Nachricht), Home-Assistant-API
